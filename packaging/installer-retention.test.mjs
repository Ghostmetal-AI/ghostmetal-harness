import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {
  patchInstallerRetention, retainedUninstallSource, RETENTION_SOURCE_SHA256,
  patchInstallerConfiguration, patchInstallerEntry, patchInstallerLocale, retentionNotices,
} from '../scripts/desktop/installer-retention.mjs';

const original = await fs.readFile(new URL('./fixtures/installer-retention/upstream-uninstall.nsh', import.meta.url));
const pins = JSON.parse(await fs.readFile(new URL('./upstream-source-files.json', import.meta.url)));

test('standalone uninstaller preserves default and custom homes without environment-dependent cleanup', () => {
  assert.equal(createHash('sha256').update(original).digest('hex'), RETENTION_SOURCE_SHA256);
  assert.equal(pins.files['apps/desktop/installer/uninstall.nsh'], RETENTION_SOURCE_SHA256);
  assert.match(original.toString(), /ReadEnvStr \$UnHome DSH_HOME/);
  assert.match(original.toString(), /Call un\.RemoveData/);
  const patched = patchInstallerRetention(original);
  const executable = patched.split('\n').map(line => line.replace(/;.*/, '').trim()).filter(Boolean);
  assert.deepEqual(executable, ['Function un.CleanData', 'Return', 'FunctionEnd']);
  assert.equal(patched, retainedUninstallSource);
  assert.doesNotMatch(patched, /ReadEnvStr|RemoveData|RMDir|DeleteFile|RemoveDirectory|--delete-app-data/);
});

test('unknown upstream or already patched cleanup bytes fail closed', () => {
  for (const changed of [Buffer.from(''), Buffer.concat([original, Buffer.from('\n')]), retainedUninstallSource,
    original.toString().replace('ReadEnvStr', 'ReadOther')]) {
    assert.throws(() => patchInstallerRetention(changed), /INSTALLER_RETENTION_PREIMAGE_MISMATCH/);
  }
});

test('builder config explicitly retains profile while preserving other installer options', () => {
  const before = 'export default {\n    nsis: {\n      perMachine: false,\n      allowElevation: false,\n    },\n};\n';
  const after = patchInstallerConfiguration(before);
  assert.equal(after.replace('      deleteAppDataOnUninstall: false,\n      packElevateHelper: false,\n', ''), before);
  assert.match(after, /packElevateHelper: false/);
  assert.throws(() => patchInstallerConfiguration(after), /CONTEXT_MISMATCH/);
  assert.throws(() => patchInstallerConfiguration(before + before), /CONTEXT_MISMATCH/);
  assert.throws(() => patchInstallerConfiguration('unrecognized config'), /PER_USER_CONFIGURATION_REQUIRED/);
  for (const changed of [before.replace('perMachine: false', 'perMachine: true'), before.replace('allowElevation: false', 'allowElevation: true')]) {
    assert.throws(() => patchInstallerConfiguration(changed), /PER_USER_CONFIGURATION_REQUIRED/);
  }
});

test('existing uninstaller welcome receives retention notice before the removal callback', () => {
  const existing = '!macro customUnInstall\n  Call un.CleanData\n!macroend\n';
  const result = patchInstallerEntry(existing);
  assert(result.endsWith(existing));
  assert.match(result, /!macro customUnWelcomePage\n  !define MUI_WELCOMEPAGE_TEXT "\$\(INSTALLER_PROFILE_RETAINED\)"\n  !insertmacro MUI_UNPAGE_WELCOME\n!macroend/);
  assert.doesNotMatch(result.replace(/^;.*$/gm, ''), /Checkbox|delete-app-data/i);
  assert.throws(() => patchInstallerEntry(existing + existing), /CONTEXT_MISMATCH/);
});

test('all shipped languages retain existing strings and add one non-destructive notice', () => {
  assert.equal(Object.keys(retentionNotices).length, 8);
  for (const locale of Object.keys(retentionNotices)) {
    const before = {nsisLanguage: 'FIXTURE', strings: {INSTALLER_TITLE: 'DeepSeek Harness'}, uninstaller: {welcome: 'fixture', finished: 'fixture'}};
    const after = JSON.parse(patchInstallerLocale(JSON.stringify(before), locale));
    assert.deepEqual(after.uninstaller, before.uninstaller);
    assert.equal(after.strings.INSTALLER_TITLE, 'GhostMetal Preview');
    assert.equal(after.strings.INSTALLER_PROFILE_RETAINED, retentionNotices[locale]);
    assert(!/\$|"|\r|\n|--delete-app-data/.test(retentionNotices[locale]));
    assert.throws(() => patchInstallerLocale(JSON.stringify(after), locale), /CONTEXT_MISMATCH/);
  }
  assert.throws(() => patchInstallerLocale('{}', 'unrecognized'), /LOCALE_UNKNOWN/);
});

test('public source patch actually wires retention into installer, configuration and locales', async () => {
  const source = await fs.readFile(new URL('../scripts/desktop/patch-source.mjs', import.meta.url), 'utf8');
  assert.match(source, /'apps\/desktop\/installer\/uninstall\.nsh':patchInstallerRetention/);
  assert.match(source, /'apps\/desktop\/scripts\/installer\.nsh':.*patchInstallerEntry/);
  assert.match(source, /s=patchInstallerConfiguration\(s\)/);
  assert.match(source, /patchInstallerLocale\(s,locale\)/);
});
