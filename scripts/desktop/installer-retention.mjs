import {createHash} from 'node:crypto';

// Keep this boundary independent of process environment. A standalone uninstaller
// does not inherit DSH_HOME assigned inside Electron, and the default home lives
// inside Electron userData. Application removal must not imply profile removal.
export const RETENTION_SOURCE_SHA256 = 'f9d9884ba9e9a5cdddb89f70c59b84982364f3098f680c3f1cee59c8b615f0d4';
export const retainedUninstallSource = `; GhostMetal keeps chats, attachments, settings and credentials on uninstall.
; The default Harness home is inside Electron userData. Do not infer permission
; to delete it from an absent environment variable in this separate process.
Function un.CleanData
  Return
FunctionEnd
`;

export function patchInstallerRetention(source) {
  if (createHash('sha256').update(source).digest('hex') !== RETENTION_SOURCE_SHA256) {
    throw new Error('INSTALLER_RETENTION_PREIMAGE_MISMATCH');
  }
  return retainedUninstallSource;
}

function once(source, before, after) {
  if (source.split(before).length !== 2) throw new Error('INSTALLER_RETENTION_CONTEXT_MISMATCH');
  return source.replace(before, after);
}

export function patchInstallerConfiguration(source) {
  const start = source.indexOf('    nsis: {\n');
  const end = source.indexOf('    },\n', start);
  const options = start >= 0 && end > start ? source.slice(start, end) : '';
  if (!/^      perMachine: false,$/m.test(options) || !/^      allowElevation: false,$/m.test(options)) {
    throw new Error('INSTALLER_PER_USER_CONFIGURATION_REQUIRED');
  }
  if (/\b(?:deleteAppDataOnUninstall|packElevateHelper)\s*:/.test(options)) {
    throw new Error('INSTALLER_RETENTION_CONTEXT_MISMATCH');
  }
  // Normal fixed per-user installation does not require the elevation helper.
  // Elevated updater fallback and migration to per-machine mode are not offered.
  // This also keeps NSIS from adding a file to a qualified portable tree.
  return once(source, '    nsis: {\n', '    nsis: {\n      deleteAppDataOnUninstall: false,\n      packElevateHelper: false,\n');
}

export function patchInstallerEntry(source) {
  return once(source, '!macro customUnInstall\n', `; Show retention before any uninstall action; no data-removal checkbox is added.
!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TEXT "$(INSTALLER_PROFILE_RETAINED)"
  !insertmacro MUI_UNPAGE_WELCOME
!macroend

!macro customUnInstall
`);
}

export const retentionNotices = Object.freeze({
  en_US: 'This will uninstall GhostMetal Preview. Your chats, attachments, settings and saved credentials will stay on this computer.',
  ru_RU: 'Приложение GhostMetal Preview будет удалено. История чатов, вложения, настройки и сохранённые ключи доступа останутся на компьютере.',
  de_DE: 'GhostMetal Preview wird deinstalliert. Ihre Chats, Anhänge, Einstellungen und gespeicherten Zugangsdaten bleiben auf diesem Computer erhalten.',
  es_ES: 'Se desinstalará GhostMetal Preview. Tus chats, archivos adjuntos, ajustes y credenciales guardadas permanecerán en este equipo.',
  fr_FR: 'GhostMetal Preview sera désinstallé. Vos conversations, pièces jointes, paramètres et identifiants enregistrés resteront sur cet ordinateur.',
  ja_JP: 'GhostMetal Preview をアンインストールします。チャット履歴、添付ファイル、設定、保存済みの認証情報はこのコンピューターに残ります。',
  pt_BR: 'O GhostMetal Preview será desinstalado. Seus chats, anexos, configurações e credenciais salvas permanecerão neste computador.',
  zh_CN: '将卸载 GhostMetal Preview。聊天记录、附件、设置和已保存的凭据将保留在此计算机上。',
});

export function patchInstallerLocale(source, locale) {
  if (!Object.hasOwn(retentionNotices, locale)) throw new Error('INSTALLER_RETENTION_LOCALE_UNKNOWN');
  const value = JSON.parse(source.replaceAll('DeepSeek Harness', 'GhostMetal Preview'));
  if (!value.strings || Object.hasOwn(value.strings, 'INSTALLER_PROFILE_RETAINED')) throw new Error('INSTALLER_RETENTION_LOCALE_CONTEXT_MISMATCH');
  value.strings.INSTALLER_PROFILE_RETAINED = retentionNotices[locale];
  return JSON.stringify(value, null, 2) + '\n';
}
