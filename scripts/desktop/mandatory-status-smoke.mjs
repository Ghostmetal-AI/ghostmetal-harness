import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {absentMandatoryStatusRegistration} from './mandatory-status.mjs';

// Exercise the actual patched shell authorization and registration. This is
// separate from the later packaged-window startup check; it performs no IPC or
// update network requests and does not start a user profile.
const source = path.resolve(process.argv[2]);
const main = await fs.readFile(path.join(source, 'apps/desktop/src/main.ts'), 'utf8');
const start = main.indexOf('  const assertMainApplication = (event: IpcMainInvokeEvent): BrowserWindow => {');
const end = main.indexOf('  installFileActions(assertMainApplication, () => hostUrl)', start);
assert(start >= 0 && end > start, 'UPSTREAM_MAIN_AUTHORIZATION_CONTEXT_MISSING');
assert.equal(main.split(absentMandatoryStatusRegistration).length, 2, 'ABSENT_POLICY_REGISTRATION_REQUIRED');
assert(main.includes("import { MANDATORY_IPC } from './mandatory-update-ipc.ts'"));
const authorize = stripTypeScriptTypes(main.slice(start, end));
const mainFrame = {url: 'dsh-app://app/'}, webContents = {mainFrame};
const owner = {webContents}, valid = {sender: webContents, senderFrame: mainFrame};
function evaluate(policyConfig, mainWindow) {
  const handlers = new Map();
  vm.runInNewContext(authorize + absentMandatoryStatusRegistration, {
    policyConfig, mainWindow, MANDATORY_IPC: {status: 'status', action: 'action'},
    ipcMain: {handle: (name, fn) => { assert(!handlers.has(name)); handlers.set(name, fn); }},
  });
  return handlers;
}
const handlers = evaluate(undefined, owner);
assert.deepEqual([...handlers.keys()], ['status']);
assert.equal(handlers.get('status')(valid), undefined);
for (const event of [{sender: {}, senderFrame: mainFrame}, {sender: webContents, senderFrame: {url: mainFrame.url}}, {sender: webContents, senderFrame: null}]) {
  assert.throws(() => handlers.get('status')(event), /Rejected Platform command/);
}
mainFrame.url = 'https://untrusted.invalid/';
assert.throws(() => handlers.get('status')(valid), /Rejected Platform command/);
mainFrame.url = 'dsh-app://app/';
assert.throws(() => evaluate(undefined, undefined).get('status')(valid), /Rejected Platform command/);
assert.equal(evaluate({origin: 'https://policy.invalid'}, owner).size, 0);
console.log(JSON.stringify({status: 'ABSENT_MANDATORY_POLICY_AUTHORIZATION_PASSED',
  scope: 'Actual source registration and main-frame validator; no live IPC or update request', checks: 8}));
