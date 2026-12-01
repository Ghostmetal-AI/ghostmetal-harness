// A packaged preview without an update feed must not run ordinary checks or
// present an action that can only fail. Configured policies remain independent.
function once(source, before, after) {
 if (source.split(before).length !== 2) throw Error('UPDATE_SOURCE_PATCH_CONTEXT_MISMATCH');
 return source.replace(before, after);
}

export function patchAbsentUpdateSource(source) {
 source=once(source,"import { access, readFile, writeFile } from 'node:fs/promises'",
  "import { access, readFile, writeFile } from 'node:fs/promises'\nimport { existsSync } from 'node:fs'");
 source=once(source,
  '  const updateSchedule = new DesktopUpdateSchedule(updates, resolveDesktopUpdateScheduleConfig(process.env))',
  "  const hasOrdinaryUpdateSource = (): boolean => !app.isPackaged || existsSync(join(process.resourcesPath, 'app-update.yml'))\n  const updateSchedule = new DesktopUpdateSchedule(updates, resolveDesktopUpdateScheduleConfig(process.env))");
 source=once(source,'  const openUpdatePrompt = (manual = false): Promise<void> => {',
  '  const openUpdatePrompt = (manual = false): Promise<void> => {\n    if (!hasOrdinaryUpdateSource() && mandatoryPolicy === undefined) return Promise.resolve()');
 source=once(source,
  "    if (!quitting) void updateSchedule.check().catch((error: unknown) => { console.error(error) })",
  "    if (!quitting && hasOrdinaryUpdateSource()) void updateSchedule.check().catch((error: unknown) => { console.error(error) })");
 source=once(source,
  "    { label: currentDesktopLocale().messages.checkUpdatesMenu, click: () => { void openUpdatePrompt(true) } },",
  "    { label: currentDesktopLocale().messages.checkUpdatesMenu, visible: hasOrdinaryUpdateSource() || mandatoryPolicy !== undefined, click: () => { void openUpdatePrompt(true) } },");
 return once(source,"    void mandatoryPolicy.check('launch').then((state) => {",
  "    refreshApplicationMenu()\n    void mandatoryPolicy.check('launch').then((state) => {");
}
