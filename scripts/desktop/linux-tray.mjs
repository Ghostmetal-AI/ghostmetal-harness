// Linux system tray support (hide-to-tray on close, click/menu toggle, clean quit).
// Uses app-level lifecycle hooks so it stays resilient across upstream main.ts edits
// and degrades gracefully when no StatusNotifier/AppIndicator daemon is present.
export const linuxTraySnippet = `// GhostMetal Linux system tray: hide main window to tray on close instead of exiting.
if (process.platform === 'linux' && process.env.GM_DISABLE_LINUX_TRAY !== '1') {
  let gmLinuxTray: import('electron').Tray | null = null
  let gmLinuxQuitting = false
  let gmPrimaryWindow: import('electron').BrowserWindow | null = null

  const gmToggleWindow = (): void => {
    const win = gmPrimaryWindow
    if (!win || win.isDestroyed()) return
    if (win.isVisible()) {
      win.hide()
    } else {
      win.show()
      win.focus()
    }
  }

  app.on('before-quit', () => {
    gmLinuxQuitting = true
    try { gmLinuxTray?.destroy() } catch {}
    gmLinuxTray = null
  })

  app.on('browser-window-created', (_event, win) => {
    if (gmPrimaryWindow && !gmPrimaryWindow.isDestroyed()) return
    gmPrimaryWindow = win
    win.on('close', (closeEvent) => {
      if (!gmLinuxQuitting && gmLinuxTray) {
        closeEvent.preventDefault()
        win.hide()
      }
    })
  })

  void app.whenReady().then(async () => {
    try {
      const electron = await import('electron')
      const { existsSync } = await import('node:fs')
      const iconCandidates = [
        join(process.resourcesPath ?? '', 'icon-windows.png'),
        join(process.resourcesPath ?? '', 'app.asar.unpacked', 'resources', 'icon-windows.png'),
      ]
      const iconPath = iconCandidates.find((p) => p && existsSync(p))
      const icon = iconPath
        ? electron.nativeImage.createFromPath(iconPath).resize({ width: 22, height: 22 })
        : electron.nativeImage.createEmpty()
      const tray = new electron.Tray(icon)
      tray.setToolTip('GhostMetal')
      tray.setContextMenu(electron.Menu.buildFromTemplate([
        { label: 'Show / Hide GhostMetal', click: gmToggleWindow },
        { type: 'separator' },
        { label: 'Quit', click: () => { gmLinuxQuitting = true; app.quit() } },
      ]))
      tray.on('click', gmToggleWindow)
      gmLinuxTray = tray
    } catch {
      gmLinuxTray = null
    }
  })
}
`;

export function patchLinuxTray(source) {
  const anchor = 'let focusPrimaryWindow = (): void => {}';
  if (source.split(anchor).length !== 2) {
    throw new Error('LINUX_TRAY_PATCH_CONTEXT_MISMATCH');
  }
  return source.replace(anchor, anchor + '\n' + linuxTraySnippet);
}
