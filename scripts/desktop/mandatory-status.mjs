// Unsigned previews deliberately have no mandatory-update policy. The upstream
// Windows preload still asks for its initial state; return absence, not a fake
// policy, and retain the shell's existing main-frame authorization.
export const absentMandatoryStatusRegistration = `  if (policyConfig === undefined) {
    ipcMain.handle(MANDATORY_IPC.status, (event) => {
      assertMainApplication(event)
      return undefined
    })
  }
`;

function once(source, before, after) {
  if (source.split(before).length !== 2) throw new Error('MANDATORY_STATUS_PATCH_CONTEXT_MISMATCH');
  return source.replace(before, after);
}

export function patchMandatoryStatus(source) {
  source = once(source,
    "import { DesktopMandatoryUpdateWindow } from './mandatory-update-window.ts'",
    "import { DesktopMandatoryUpdateWindow } from './mandatory-update-window.ts'\nimport { MANDATORY_IPC } from './mandatory-update-ipc.ts'");
  return once(source,
    '  const policyConfig = resolveDesktopPolicyConfig(policyInput, !app.isPackaged)\n  if (policyConfig !== undefined) {',
    '  const policyConfig = resolveDesktopPolicyConfig(policyInput, !app.isPackaged)\n' + absentMandatoryStatusRegistration + '  if (policyConfig !== undefined) {');
}
