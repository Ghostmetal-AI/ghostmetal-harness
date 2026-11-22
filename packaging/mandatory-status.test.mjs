import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {patchMandatoryStatus, absentMandatoryStatusRegistration} from '../scripts/desktop/mandatory-status.mjs';

test('absent policy returns undefined only after main-renderer authorization, with no action handler', () => {
  const handlers = new Map(), owner = {};
  let checks = 0;
  vm.runInNewContext(absentMandatoryStatusRegistration, {
    policyConfig: undefined, MANDATORY_IPC: {status: 'status', action: 'action'},
    ipcMain: {handle: (name, fn) => handlers.set(name, fn)},
    assertMainApplication(event) { checks++; if (event !== owner) throw new Error('unowned renderer'); },
  });
  assert.deepEqual([...handlers.keys()], ['status']);
  assert.equal(handlers.get('status')(owner), undefined);
  assert.throws(() => handlers.get('status')({}), /unowned renderer/);
  assert.equal(checks, 2);
});

test('configured policy retains its own status/action registration unchanged', () => {
  for (const policyConfig of [{origin: 'https://policy.invalid'}, null]) {
    let calls = 0;
    vm.runInNewContext(absentMandatoryStatusRegistration, {
      policyConfig, MANDATORY_IPC: {status: 'status'},
      ipcMain: {handle: () => { calls++; }},
      assertMainApplication() { throw new Error('must not run'); },
    });
    assert.equal(calls, 0);
  }
});

test('guarded patch preserves the configured branch and rejects duplicate or missing contexts', () => {
  const branch = '  if (policyConfig !== undefined) {\n    keepRealPolicyAndAuthorization()\n  }';
  const input = "import { DesktopMandatoryUpdateWindow } from './mandatory-update-window.ts'\n" +
    '  const policyConfig = resolveDesktopPolicyConfig(policyInput, !app.isPackaged)\n' + branch;
  const output = patchMandatoryStatus(input);
  assert(output.endsWith(branch));
  assert.equal(output.split(absentMandatoryStatusRegistration).length, 2);
  assert.match(output, /import \{ MANDATORY_IPC \} from '\.\/mandatory-update-ipc\.ts'/);
  assert.throws(() => patchMandatoryStatus(output), /CONTEXT_MISMATCH/);
  assert.throws(() => patchMandatoryStatus(input + input), /CONTEXT_MISMATCH/);
  assert.throws(() => patchMandatoryStatus(input.replace('resolveDesktopPolicyConfig', 'changedUpstream')), /CONTEXT_MISMATCH/);
});
