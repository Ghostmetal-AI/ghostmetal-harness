import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { npmCli } from '../runtime/npm.mjs';
import { isPosixExecutablePath, normalizePosixPermissions, stageTauriResources } from './stage-resources.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TAURI_DIR = path.join(ROOT, 'src-tauri');
const TAURI_CLI_DIR = path.join(ROOT, '.build/tools/tauri-cli');
const DIRECT_NSIS_RESOURCE_FILE_LIMIT = 2000;
const RETIRED_ELECTRON_GATES = Object.freeze({
  'narb-source.json': 'retired_in_tauri_v2',
  'office-asar-compat.json': 'retired_in_tauri_v2',
});

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function resolveCargoEnv() {
  const env = { ...process.env };
  const cargoHome = env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const cargoBin = path.join(cargoHome, 'bin');
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') || 'PATH';
  const currentPath = env[pathKey] || '';
  if (existsSync(cargoBin) && !currentPath.split(path.delimiter).includes(cargoBin)) {
    env[pathKey] = [cargoBin, currentPath].filter(Boolean).join(path.delimiter);
  }
  return env;
}

function resolveNode24Binary(explicitPath = null) {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    if (!existsSync(resolved)) {
      throw new Error(`NODE_RUNTIME_BINARY_NOT_FOUND: ${resolved}`);
    }
    return resolved;
  }
  const candidates = process.platform === 'win32'
    ? [
        path.join(ROOT, '.build/tools/node-v24.21.0-win-x64/node.exe'),
        process.execPath,
      ]
    : [process.execPath];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  throw new Error('NODE_RUNTIME_BINARY_NOT_FOUND');
}

export async function copyTree(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  if (process.platform === 'win32') {
    const res = spawnSync(
      'robocopy',
      [src, dst, '/E', '/MT:16', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NC', '/NS', '/NP'],
      { stdio: 'pipe', windowsHide: true },
    );
    if (!res.error && res.status !== null && res.status < 8) {
      return;
    }
  } else {
    // Keep trailing '/.' literally; path.join(src, '.') normalizes it away and nests src inside dst.
    const res = spawnSync('cp', ['-a', `${src.replace(/[\\/]+$/, '')}/.`, dst], {
      stdio: 'pipe',
      windowsHide: true,
    });
    if (!res.error && res.status === 0) {
      return;
    }
  }
  await fs.cp(src, dst, {
    recursive: true,
    dereference: false,
    force: true,
    errorOnExist: false,
  });
}

function runCommand(command, args, { cwd, env, label }) {
  const res = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (res.error) {
    throw new Error(`${label} failed to launch: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`${label} exited with code ${res.status}`);
  }
}

export function resolveTauriCli(env = process.env) {
  const binName = process.platform === 'win32' ? 'tauri.cmd' : 'tauri';
  const scriptCandidates = [
    path.join(ROOT, 'node_modules/@tauri-apps/cli/tauri.js'),
    path.join(TAURI_CLI_DIR, 'node_modules/@tauri-apps/cli/tauri.js'),
  ];
  for (const script of scriptCandidates) {
    if (existsSync(script)) {
      return { command: process.execPath, prefixArgs: [script], source: script };
    }
  }

  const binCandidates = [
    path.join(ROOT, 'node_modules/.bin', binName),
    path.join(TAURI_CLI_DIR, 'node_modules/.bin', binName),
  ];
  for (const bin of binCandidates) {
    if (existsSync(bin)) {
      return { command: bin, prefixArgs: [], source: bin };
    }
  }

  const cargoCheck = spawnSync('cargo', ['tauri', '--version'], {
    cwd: TAURI_DIR,
    env,
    stdio: 'ignore',
    windowsHide: true,
  });
  if (!cargoCheck.error && cargoCheck.status === 0) {
    return { command: 'cargo', prefixArgs: ['tauri'], source: 'cargo-tauri' };
  }
  return null;
}

async function installTauriCli(env) {
  await fs.mkdir(TAURI_CLI_DIR, { recursive: true });
  const toolPkgPath = path.join(TAURI_CLI_DIR, 'package.json');
  if (!existsSync(toolPkgPath)) {
    await fs.writeFile(
      toolPkgPath,
      JSON.stringify({ name: 'gm-tauri-cli-tool', private: true }, null, 2) + '\n',
      'utf8',
    );
  }
  const npmCliPath = await npmCli();
  const installEnv = { ...env };
  delete installEnv.npm_config_ignore_scripts;
  runCommand(
    process.execPath,
    [
      npmCliPath,
      'install',
      '--no-save',
      '--no-audit',
      '--no-fund',
      '--prefix',
      TAURI_CLI_DIR,
      '@tauri-apps/cli@2',
    ],
    {
      cwd: TAURI_CLI_DIR,
      env: installEnv,
      label: 'npm install @tauri-apps/cli@2 into .build/tools/tauri-cli',
    },
  );
}

async function countFilesRecursive(rootDir) {
  let count = 0;
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        count++;
      }
    }
  }
  await walk(rootDir);
  return count;
}

function encodeTarOctal(value, width) {
  return Math.floor(value).toString(8).padStart(width - 1, '0') + '\0';
}

export function buildTarHeaderBlock(tarPath, { size = 0, mtimeSec = 0, typeFlag = '0', prefix = '', executable = false } = {}) {
  const buf = Buffer.alloc(512, 0);
  buf.write(tarPath, 0, 100, 'utf8');
  buf.write(typeFlag === '5' || executable ? '0000755\0' : '0000644\0', 100, 8, 'ascii');
  buf.write('0000000\0', 108, 8, 'ascii');
  buf.write('0000000\0', 116, 8, 'ascii');
  buf.write(encodeTarOctal(size, 12), 124, 12, 'ascii');
  buf.write(encodeTarOctal(mtimeSec, 12), 136, 12, 'ascii');
  buf.fill(0x20, 148, 156);
  buf.write(typeFlag, 156, 1, 'ascii');
  buf.write('ustar\0', 257, 6, 'ascii');
  buf.write('00', 263, 2, 'ascii');
  if (prefix) {
    buf.write(prefix, 345, 155, 'utf8');
  }
  let checksum = 0;
  for (let i = 0; i < 512; i++) {
    checksum += buf[i];
  }
  buf.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return buf;
}

function buildPaxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  const bodyBytes = Buffer.byteLength(body, 'utf8');
  let len = bodyBytes + String(bodyBytes).length;
  while (Buffer.byteLength(`${len}${body}`, 'utf8') !== len) {
    len = Buffer.byteLength(`${len}${body}`, 'utf8');
  }
  return Buffer.from(`${len}${body}`, 'utf8');
}

function encodeTarEntryHeaders(relPath, size, mtimeSec, isDir, executable = false) {
  const typeFlag = isDir ? '5' : '0';
  const totalBytes = Buffer.byteLength(relPath, 'utf8');
  if (totalBytes <= 100) {
    return buildTarHeaderBlock(relPath, { size, mtimeSec, typeFlag, executable });
  }

  let split = relPath.lastIndexOf('/');
  while (split > 0 && Buffer.byteLength(relPath.slice(0, split), 'utf8') > 155) {
    split = relPath.lastIndexOf('/', split - 1);
  }
  if (split > 0) {
    const prefix = relPath.slice(0, split);
    const name = relPath.slice(split + 1);
    if (Buffer.byteLength(prefix, 'utf8') <= 155 && Buffer.byteLength(name, 'utf8') <= 100) {
      return buildTarHeaderBlock(name, { size, mtimeSec, typeFlag, prefix, executable });
    }
  }

  // Fallback to POSIX PAX extended header ('x') for >255-byte or deep Windows paths.
  const paxPayload = buildPaxRecord('path', relPath);
  const safeBase = relPath.replace(/[^A-Za-z0-9._/-]/g, '_').slice(-90);
  const paxName = `PaxHeader/${safeBase}`.slice(0, 99);
  const paxHeader = buildTarHeaderBlock(paxName, {
    size: paxPayload.length,
    mtimeSec,
    typeFlag: 'x',
  });
  const paxPadLen = (512 - (paxPayload.length % 512)) % 512;
  const paxPad = paxPadLen > 0 ? Buffer.alloc(paxPadLen, 0) : Buffer.alloc(0);
  const entryHeader = buildTarHeaderBlock(safeBase.slice(0, 99), { size, mtimeSec, typeFlag, executable });
  return Buffer.concat([paxHeader, paxPayload, paxPad, entryHeader]);
}

async function writeResourcesTarToStream(resourcesDir, targetStream, finished) {
  const entries = [];
  async function walk(dir, rel) {
    const items = await fs.readdir(dir, { withFileTypes: true });
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const full = path.join(dir, item.name);
      const nextRel = `${rel}/${item.name}`;
      if (item.isDirectory()) {
        entries.push({ full, rel: `${nextRel}/`, isDir: true, executable: true, mtimeSec: 0 });
        await walk(full, nextRel);
      } else if (item.isFile()) {
        const st = await fs.stat(full);
        const relInsideResources = path.relative(resourcesDir, full).replaceAll('\\', '/');
        const executable = isPosixExecutablePath(relInsideResources, st.mode);
        entries.push({ full, rel: nextRel, isDir: false, executable, mtimeSec: st.mtimeMs / 1000 });
      }
    }
  }
  await walk(resourcesDir, 'resources');

  async function writeBuf(buf) {
    if (!targetStream.write(buf)) {
      await new Promise((resolve) => targetStream.once('drain', resolve));
    }
  }

  const batchSize = 32;
  for (let i = 0; i < entries.length; i += batchSize) {
    const slice = entries.slice(i, i + batchSize);
    const payloads = await Promise.all(
      slice.map((entry) => (entry.isDir ? Promise.resolve(null) : fs.readFile(entry.full))),
    );
    for (let j = 0; j < slice.length; j++) {
      const entry = slice[j];
      const payload = payloads[j];
      const size = entry.isDir ? 0 : payload.length;
      await writeBuf(encodeTarEntryHeaders(entry.rel, size, entry.mtimeSec, entry.isDir, entry.executable));
      if (payload && payload.length > 0) {
        await writeBuf(payload);
        const pad = (512 - (payload.length % 512)) % 512;
        if (pad > 0) {
          await writeBuf(Buffer.alloc(pad, 0));
        }
      }
    }
  }

  await writeBuf(Buffer.alloc(1024, 0));
  targetStream.end();
  await finished;
}

export async function packResourcesTar(resourcesDir, outTarPath) {
  const out = createWriteStream(outTarPath);
  const finished = new Promise((resolve, reject) => {
    out.on('finish', resolve);
    out.on('error', reject);
  });
  await writeResourcesTarToStream(resourcesDir, out, finished);
}

export async function packResourcesTarGz(resourcesDir, outTarGzPath) {
  const gzip = zlib.createGzip({ level: 1 });
  const out = createWriteStream(outTarGzPath);
  const finished = new Promise((resolve, reject) => {
    out.on('finish', resolve);
    out.on('error', reject);
    gzip.on('error', reject);
  });
  gzip.pipe(out);
  await writeResourcesTarToStream(resourcesDir, gzip, finished);
}

export async function packResourcesTarXz(resourcesDir, outTarXzPath) {
  const xzCheck = spawnSync('xz', ['--version'], { stdio: 'ignore', windowsHide: true });
  if (xzCheck.error || xzCheck.status !== 0) {
    throw new Error('XZ_UNAVAILABLE');
  }
  const rawTarPath = outTarXzPath.replace(/\.xz$/i, '');
  if (rawTarPath === outTarXzPath) {
    throw new Error(`INVALID_TAR_XZ_PATH: ${outTarXzPath}`);
  }
  try {
    await packResourcesTar(resourcesDir, rawTarPath);
    runCommand('xz', ['-T0', '-6', '-z', '-f', rawTarPath], {
      cwd: path.dirname(rawTarPath),
      env: process.env,
      label: 'xz -T0 -6 resources.tar',
    });
  } catch (err) {
    await fs.rm(rawTarPath, { force: true }).catch(() => {});
    throw err;
  }
}

export function buildRetentionSafeNsisTemplate({ useArchiveExtract, nsisAssetsDir = null }) {
  const hasDarkAssets = Boolean(nsisAssetsDir);
  const brandDarkBmp = hasDarkAssets ? path.join(nsisAssetsDir, 'brand-dark.bmp').replaceAll('/', '\\') : '';
  const brandDark2xBmp = hasDarkAssets ? path.join(nsisAssetsDir, 'brand-dark-2x.bmp').replaceAll('/', '\\') : '';
  const nsdIncludes = hasDarkAssets
    ? `!include nsDialogs.nsh\n!include WinMessages.nsh\n`
    : '';
  const resourceInstallBlock = useArchiveExtract
    ? [
        '  ; Extract staged resources archive into $INSTDIR\\resources',
        '  {{#each resources}}',
        '    File /a "/oname={{this.[1]}}" "{{no-escape @key}}"',
        '  {{/each}}',
        '  DetailPrint "Extracting GhostMetal runtime resources..."',
        '  nsExec::ExecToLog \'"$SYSDIR\\tar.exe" -xf "$INSTDIR\\resources.tar" -C "$INSTDIR"\'',
        '  Pop $0',
        '  Delete "$INSTDIR\\resources.tar"',
        '  ${If} $0 != 0',
        '    ${IfNot} ${Silent}',
        '      MessageBox MB_ICONSTOP "Failed to extract GhostMetal runtime resources (tar exit code $0)."',
        '    ${EndIf}',
        '    Abort "Failed to extract GhostMetal runtime resources (tar exit code $0)."',
        '  ${EndIf}',
      ].join('\r\n')
    : [
        '  ; Copy resources',
        '  {{#each resources_dirs}}',
        '    CreateDirectory "$INSTDIR\\\\{{this}}"',
        '  {{/each}}',
        '  {{#each resources}}',
        '    File /a "/oname={{this.[1]}}" "{{no-escape @key}}"',
        '  {{/each}}',
      ].join('\r\n');

  const resourceUninstallBlock = useArchiveExtract
    ? '  ; Remove only GhostMetal application binaries & resources; preserve DSH_HOME user data\r\n  Delete "$INSTDIR\\gm.exe"\r\n  RMDir /r /REBOOTOK "$INSTDIR\\resources"'
    : [
        '  ; Delete resources',
        '  {{#each resources}}',
        '    Delete "$INSTDIR\\\\{{this.[1]}}"',
        '  {{/each}}',
      ].join('\r\n');

  const ancestorCleanupBlock = useArchiveExtract
    ? ''
    : [
        '  {{#each resources_ancestors}}',
        '  RMDir /REBOOTOK "$INSTDIR\\\\{{this}}"',
        '  {{/each}}',
      ].join('\r\n');

  return `Target {{installer_target}}
Unicode {{unicode}}
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2

!if "{{compression}}" == "none"
  SetCompress off
!else
  SetCompressor /SOLID "{{compression}}"
!endif

{{#if signed_plugins_path}}
!addplugindir "{{signed_plugins_path}}"
{{else}}
{{#each additional_plugins_paths}}
!addplugindir "{{this}}"
{{/each}}
{{/if}}

!include MUI2.nsh
${nsdIncludes}!include FileFunc.nsh
!include x64.nsh
!include WordFunc.nsh
!include "FileAssociation.nsh"
!include "Win\\COM.nsh"
!include "Win\\Propkey.nsh"
!include "Win\\RestartManager.nsh"
!include "StrFunc.nsh"
\${StrCase}
\${StrLoc}

{{#if tauri_dir}}
!define TAURIDIR "{{tauri_dir}}"
{{/if}}

{{#if installer_hooks}}
!include "{{installer_hooks}}"
{{/if}}

!define MANUFACTURER "{{manufacturer}}"
!define PRODUCTNAME "{{product_name}}"
!define VERSION "{{version}}"
!define VERSIONWITHBUILD "{{version_with_build}}"
!define HOMEPAGE "{{homepage}}"
!define INSTALLMODE "{{install_mode}}"
!define LICENSE "{{license}}"
!define INSTALLERICON "{{installer_icon}}"
!define SIDEBARIMAGE "{{sidebar_image}}"
!define HEADERIMAGE "{{header_image}}"
!define UNINSTALLERICON "{{uninstaller_icon}}"
!define UNINSTALLERHEADERIMAGE "{{uninstaller_header_image}}"
!define MAINBINARYNAME "{{main_binary_name}}"
!define MAINBINARYSRCPATH "{{main_binary_path}}"
!define BUNDLEID "{{bundle_id}}"
!define COPYRIGHT "{{copyright}}"
!define OUTFILE "{{out_file}}"
!define ARCH "{{arch}}"
!define ALLOWDOWNGRADES "{{allow_downgrades}}"
!define DISPLAYLANGUAGESELECTOR "{{display_language_selector}}"
!define INSTALLWEBVIEW2MODE "{{install_webview2_mode}}"
!define WEBVIEW2INSTALLERARGS "{{webview2_installer_args}}"
!define WEBVIEW2BOOTSTRAPPERPATH "{{webview2_bootstrapper_path}}"
!define WEBVIEW2INSTALLERPATH "{{webview2_installer_path}}"
!define MINIMUMWEBVIEW2VERSION "{{minimum_webview2_version}}"
!define WINDOWSUNINSTKEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall"
!define UNINSTKEY "\${WINDOWSUNINSTKEY}\\\${PRODUCTNAME}"
!define MANUKEY "Software\\\${MANUFACTURER}"
!define MANUPRODUCTKEY "\${MANUKEY}\\\${PRODUCTNAME}"
!define UNINSTALLERSIGNCOMMAND "{{uninstaller_sign_cmd}}"
!define ESTIMATEDSIZE "{{estimated_size}}"
!define STARTMENUFOLDER "{{start_menu_folder}}"

!addplugindir "\${ADDITIONALPLUGINSPATH}"

Var InstallerArgs
Var PassiveMode
Var UpdateMode
Var NoShortcutMode
Var AppStartMenuFolder
Var WixUninstallKey
Var PreviousInstallDir
Var OldMainBinaryName
Var CmdLineInstallDir
Var ExistingVersion
Var VersionCompareResult

!include "console.nsh"
!include "context.nsh"
!include "dpi.nsh"
!include "process.nsh"
!include "shell.nsh"
!include "shortcuts.nsh"

Name "\${PRODUCTNAME}"
BrandingText "\${COPYRIGHT}"
OutFile "\${OUTFILE}"

!define PLACEHOLDER_INSTALL_DIR "placeholder\\\${PRODUCTNAME}"
InstallDir "\${PLACEHOLDER_INSTALL_DIR}"

VIProductVersion "\${VERSIONWITHBUILD}"
VIAddVersionKey "ProductName" "\${PRODUCTNAME}"
VIAddVersionKey "FileDescription" "\${PRODUCTNAME}"
VIAddVersionKey "LegalCopyright" "\${COPYRIGHT}"
VIAddVersionKey "FileVersion" "\${VERSION}"
VIAddVersionKey "ProductVersion" "\${VERSION}"

!if "\${UNINSTALLERSIGNCOMMAND}" != ""
  !uninstfinalize '\${UNINSTALLERSIGNCOMMAND}'
!endif

!if "\${INSTALLMODE}" == "perMachine"
  RequestExecutionLevel admin
!endif

!if "\${INSTALLMODE}" == "currentUser"
  RequestExecutionLevel user
!endif

!if "\${INSTALLMODE}" == "both"
  !define MULTIUSER_MUI
  !define MULTIUSER_INSTALLMODE_INSTDIR "\${PRODUCTNAME}"
  !define MULTIUSER_INSTALLMODE_COMMANDLINE
  !if "\${ARCH}" == "x64"
    !define MULTIUSER_USE_PROGRAMFILES64
  !else if "\${ARCH}" == "arm64"
    !define MULTIUSER_USE_PROGRAMFILES64
  !endif
  !define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_KEY "\${UNINSTKEY}"
  !define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_VALUENAME "CurrentUser"
  !define MULTIUSER_INSTALLMODEPAGE_SHOWUSERNAME
  !define MULTIUSER_INSTALLMODE_FUNCTION SetMultiUserInstallLocation
  !define MULTIUSER_EXECUTIONLEVEL Highest
  !include MultiUser.nsh
!endif

!if "\${INSTALLERICON}" != ""
  !ifndef MUI_ICON
    !define MUI_ICON "\${INSTALLERICON}"
  !endif
!endif

!if "\${SIDEBARIMAGE}" != ""
  !define MUI_WELCOMEFINISHPAGE_BITMAP "\${SIDEBARIMAGE}"
!endif

!if "\${HEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE
!else if "\${UNINSTALLERHEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE
!endif

!if "\${HEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE_BITMAP "\${HEADERIMAGE}"
!endif

!if "\${UNINSTALLERHEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE_UNBITMAP "\${UNINSTALLERHEADERIMAGE}"
!endif

!if "\${UNINSTALLERICON}" != ""
  !ifndef MUI_UNICON
    !define MUI_UNICON "\${UNINSTALLERICON}"
  !endif
!endif

!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "\${MANUPRODUCTKEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Installer Language"

${hasDarkAssets ? `
; GhostMetal Obsidian Matte dark NSIS installer UI (ported from Electron custom installer)
!define GM_COLOR_BG_HEX 0x111111
!define GM_COLOR_SURFACE_HEX 0x191919
!define GM_COLOR_FG_HEX 0xECEAE4
!define GM_COLOR_MUTED_HEX 0x828282
!define GM_COLOR_SUB_HEX 0xA3A3A3
!define GM_COLOR_BG_COLORREF 0x00111111
!define GM_COLOR_FG_COLORREF 0x00E4EAEC
!define GM_COLOR_TRACK_COLORREF 0x00232323
!define GM_COLOR_ACCENT_COLORREF 0x00EFAD29
!define GM_COLOR_BG_ARGB 0xFF111111
!define GM_WIN_W 600
!define GM_WIN_H 400
!define GM_BRAND_H 196
!define GM_BTN_MIN_W 168
!define GM_BTN_H 36
!define GM_BTN_Y 268
AutoCloseWindow true

Var GmDpi
Var GmClientW
Var GmClientH
Var GmGdiToken
Var GmBrandImg
Var GmInstBrandImg
Var GmDialog
Var GmPathVisible
Var GmPathEdit
Var GmPathBrowse
Var GmPathToggle
Var GmInstallBtn
Var GmVersionLabel
Var GmDesktopCheck
Var GmLaunchBtn
Var GmCloseBtn
Var GmCreateDesktop
Var GmFontBody
Var GmFontBtn
Var GmFontSmall
Var GmMeasuredW
Var GmBtnW
Var GmBtnX
Var GmChooseW
Var GmChooseX
Var GmFinishChoice
Var GmTmpHwnd
Var GmTmpX
Var GmTmpW
Var GmInstDialog
Var GmInstStatus
Var GmInstBar
Var GmFinishLabel

!macro GmPlace HWND X Y W H
  StrCpy $GmTmpHwnd \${HWND}
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  System::Call 'kernel32::MulDiv(i \${X}, i $GmDpi, i 96) i.R0'
  System::Call 'kernel32::MulDiv(i \${Y}, i $GmDpi, i 96) i.R1'
  System::Call 'kernel32::MulDiv(i \${W}, i $GmDpi, i 96) i.R2'
  System::Call 'kernel32::MulDiv(i \${H}, i $GmDpi, i 96) i.R3'
  System::Call 'user32::MoveWindow(p $GmTmpHwnd, i R0, i R1, i R2, i R3, i 1)'
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

!macro GmPlacePhysXW HWND X Y W H
  StrCpy $GmTmpHwnd \${HWND}
  StrCpy $GmTmpX \${X}
  StrCpy $GmTmpW \${W}
  Push $R1
  Push $R3
  System::Call 'kernel32::MulDiv(i \${Y}, i $GmDpi, i 96) i.R1'
  System::Call 'kernel32::MulDiv(i \${H}, i $GmDpi, i 96) i.R3'
  System::Call 'user32::MoveWindow(p $GmTmpHwnd, i $GmTmpX, i R1, i $GmTmpW, i R3, i 1)'
  Pop $R3
  Pop $R1
!macroend

!macro GmThemeDarkControl HWND
  System::Call 'uxtheme::SetWindowTheme(p \${HWND}, w "DarkMode_Explorer", p 0)'
!macroend

!macro GmApplyDarkTitlebar TARGET
  System::Call 'dwmapi::DwmSetWindowAttribute(p \${TARGET}, i 20, *i 1, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p \${TARGET}, i 35, *i \${GM_COLOR_BG_COLORREF}, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p \${TARGET}, i 36, *i \${GM_COLOR_FG_COLORREF}, i 4)'
!macroend

Function GmMeasureWidth
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  System::Call 'user32::GetDC(p $HWNDPARENT) p.r4'
  System::Call 'gdi32::SelectObject(p r4, p r1) p.r5'
  StrLen $2 $0
  System::Alloc 8
  Pop $6
  System::Call 'gdi32::GetTextExtentPoint32W(p r4, w r0, i r2, p r6)'
  System::Call '*$6(i .r3)'
  System::Free $6
  System::Call 'gdi32::SelectObject(p r4, p r5)'
  System::Call 'user32::ReleaseDC(p $HWNDPARENT, p r4)'
  StrCpy $GmMeasuredW $3
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
FunctionEnd

Function GmMeasureBtn
  Push $0
  Push $1
  Push $7
  Push $8
  StrCpy $1 $GmFontBtn
  Call GmMeasureWidth
  StrCpy $7 $GmMeasuredW
  System::Call 'kernel32::MulDiv(i 48, i $GmDpi, i 96) i.r8'
  IntOp $7 $7 + $8
  System::Call 'kernel32::MulDiv(i \${GM_BTN_MIN_W}, i $GmDpi, i 96) i.r8'
  \${If} $7 < $8
    StrCpy $7 $8
  \${EndIf}
  System::Call 'kernel32::MulDiv(i 280, i $GmDpi, i 96) i.r8'
  \${If} $7 > $8
    StrCpy $7 $8
  \${EndIf}
  StrCpy $GmBtnW $7
  IntOp $GmBtnX $GmClientW - $7
  IntOp $GmBtnX $GmBtnX / 2
  Pop $8
  Pop $7
  Pop $1
  Pop $0
FunctionEnd

Function GmMeasureChooseBtn
  Push $0
  Push $1
  Push $7
  Push $8
  StrCpy $0 "Choose install location..."
  StrCpy $1 $GmFontSmall
  Call GmMeasureWidth
  System::Call 'kernel32::MulDiv(i 36, i $GmDpi, i 96) i.r8'
  IntOp $7 $GmMeasuredW + $8
  System::Call 'kernel32::MulDiv(i 172, i $GmDpi, i 96) i.r8'
  \${If} $7 < $8
    StrCpy $7 $8
  \${EndIf}
  System::Call 'kernel32::MulDiv(i 320, i $GmDpi, i 96) i.r8'
  \${If} $7 > $8
    StrCpy $7 $8
  \${EndIf}
  StrCpy $GmChooseW $7
  IntOp $GmChooseX $GmClientW - $7
  IntOp $GmChooseX $GmChooseX / 2
  Pop $8
  Pop $7
  Pop $1
  Pop $0
FunctionEnd

; Resample brand artwork with GDI+ HighQualityBicubic for crisp HiDPI rendering.
Function GmDrawBrand
  Exch $4
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  \${If} $GmDpi <= 96
    StrCpy $R0 "$PLUGINSDIR\\brand-dark.bmp"
  \${Else}
    StrCpy $R0 "$PLUGINSDIR\\brand-dark-2x.bmp"
  \${EndIf}
  StrCpy $R6 0
  System::Call 'kernel32::MulDiv(i \${GM_WIN_W}, i $GmDpi, i 96) i.R7'
  System::Call 'kernel32::MulDiv(i \${GM_BRAND_H}, i $GmDpi, i 96) i.R8'
  System::Call 'gdiplus::GdipLoadImageFromFile(w R0, *p .R1) i.R2'
  \${If} $R2 == 0
    System::Call 'gdiplus::GdipCreateBitmapFromScan0(i R7, i R8, i 0, i 0x26200A, p 0, *p .R5) i.R2'
    \${If} $R2 == 0
      System::Call 'gdiplus::GdipGetImageGraphicsContext(p R5, *p .R4) i.R2'
      \${If} $R2 == 0
        System::Call 'gdiplus::GdipGraphicsClear(p R4, i \${GM_COLOR_BG_ARGB})'
        System::Call 'gdiplus::GdipSetSmoothingMode(p R4, i 4)'
        System::Call 'gdiplus::GdipSetInterpolationMode(p R4, i 7)'
        System::Call 'gdiplus::GdipSetPixelOffsetMode(p R4, i 4)'
        System::Call 'gdiplus::GdipDrawImageRectI(p R4, p R1, i 0, i 0, i R7, i R8)'
        System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p R5, *p .R3, i \${GM_COLOR_BG_ARGB}) i.R2'
        \${If} $R2 == 0
          StrCpy $R6 $R3
          SendMessage $4 \${STM_SETIMAGE} \${IMAGE_BITMAP} $R6
        \${EndIf}
        System::Call 'gdiplus::GdipDeleteGraphics(p R4)'
      \${EndIf}
      System::Call 'gdiplus::GdipDisposeImage(p R5)'
    \${EndIf}
    System::Call 'gdiplus::GdipDisposeImage(p R1)'
  \${EndIf}
  \${If} $R6 == 0
    \${NSD_SetStretchedImage} $4 $R0 $R6
  \${EndIf}
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  Pop $4
FunctionEnd

Function GmHideOuterChrome
  GetDlgItem $0 $HWNDPARENT 1
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1028
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1034
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1035
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1036
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1037
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1038
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1039
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1045
  ShowWindow $0 0
  GetDlgItem $0 $HWNDPARENT 1256
  ShowWindow $0 0
FunctionEnd

Function GmOnGuiInit
  InitPluginsDir
  File /oname=$PLUGINSDIR\\brand-dark.bmp "${brandDarkBmp}"
  File /oname=$PLUGINSDIR\\brand-dark-2x.bmp "${brandDark2xBmp}"

  StrCpy $GmCreateDesktop 1
  StrCpy $GmPathVisible 0
  StrCpy $GmFinishChoice 0

  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i.r0'
  \${If} $0 < 72
    StrCpy $0 96
  \${EndIf}
  StrCpy $GmDpi $0

  !insertmacro GmApplyDarkTitlebar $HWNDPARENT
  SetCtlColors $HWNDPARENT \${GM_COLOR_FG_HEX} \${GM_COLOR_BG_HEX}

  System::Call 'kernel32::MulDiv(i -13, i $GmDpi, i 96) i.r1'
  System::Call 'gdi32::CreateFontW(i r1, i 0, i 0, i 0, i 400, i 0, i 0, i 0, i 1, i 0, i 0, i 0, i 0, w "Segoe UI") p.r2'
  StrCpy $GmFontBody $2
  System::Call 'kernel32::MulDiv(i -14, i $GmDpi, i 96) i.r1'
  System::Call 'gdi32::CreateFontW(i r1, i 0, i 0, i 0, i 600, i 0, i 0, i 0, i 1, i 0, i 0, i 0, i 0, w "Segoe UI") p.r2'
  StrCpy $GmFontBtn $2
  System::Call 'kernel32::MulDiv(i -12, i $GmDpi, i 96) i.r1'
  System::Call 'gdi32::CreateFontW(i r1, i 0, i 0, i 0, i 400, i 0, i 0, i 0, i 1, i 0, i 0, i 0, i 0, w "Segoe UI") p.r2'
  StrCpy $GmFontSmall $2

  System::Alloc 24
  Pop $1
  System::Call '*$1(i 1, p 0, i 0, i 0)'
  System::Call 'gdiplus::GdiplusStartup(*p .r0, p r1, p 0) i.r2'
  System::Free $1
  \${If} $2 == 0
    StrCpy $GmGdiToken $0
  \${Else}
    StrCpy $GmGdiToken 0
  \${EndIf}

  \${IfNot} \${Silent}
  \${AndIf} $PassiveMode != 1
    System::Call 'kernel32::MulDiv(i \${GM_WIN_W}, i $GmDpi, i 96) i.r1'
    System::Call 'kernel32::MulDiv(i \${GM_WIN_H}, i $GmDpi, i 96) i.r2'
    StrCpy $GmClientW $1
    StrCpy $GmClientH $2
    System::Alloc 16
    Pop $3
    System::Call '*$3(i 0, i 0, i r1, i r2)'
    System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i.r4'
    System::Call 'user32::AdjustWindowRectEx(p r3, i r4, i 0, i 0)'
    System::Call '*$3(i .r5, i .r6, i .r7, i .r8)'
    System::Free $3
    IntOp $7 $7 - $5
    IntOp $8 $8 - $6
    System::Call 'user32::GetSystemMetrics(i 0) i.r5'
    System::Call 'user32::GetSystemMetrics(i 1) i.r6'
    IntOp $5 $5 - $7
    IntOp $5 $5 / 2
    IntOp $6 $6 - $8
    IntOp $6 $6 / 2
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r5, i r6, i r7, i r8, i 0x0004)'
    Call GmHideOuterChrome
  \${EndIf}
FunctionEnd

Function un.GmOnGuiInit
  !insertmacro GmApplyDarkTitlebar $HWNDPARENT
  SetCtlColors $HWNDPARENT \${GM_COLOR_FG_HEX} \${GM_COLOR_BG_HEX}
FunctionEnd

Function .onGUIEnd
  \${If} $GmBrandImg != 0
    System::Call 'gdi32::DeleteObject(p $GmBrandImg)'
    StrCpy $GmBrandImg 0
  \${EndIf}
  \${If} $GmInstBrandImg != 0
    System::Call 'gdi32::DeleteObject(p $GmInstBrandImg)'
    StrCpy $GmInstBrandImg 0
  \${EndIf}
  \${If} $GmFontBody != 0
    System::Call 'gdi32::DeleteObject(p $GmFontBody)'
  \${EndIf}
  \${If} $GmFontBtn != 0
    System::Call 'gdi32::DeleteObject(p $GmFontBtn)'
  \${EndIf}
  \${If} $GmFontSmall != 0
    System::Call 'gdi32::DeleteObject(p $GmFontSmall)'
  \${EndIf}
  \${If} $GmGdiToken != 0
    System::Call 'gdiplus::GdiplusShutdown(p $GmGdiToken)'
    StrCpy $GmGdiToken 0
  \${EndIf}
FunctionEnd

Function GmExpandPath
  ShowWindow $GmPathToggle 0
  ShowWindow $GmPathEdit 1
  ShowWindow $GmPathBrowse 1
  System::Call 'user32::SetFocus(p $GmPathEdit)'
FunctionEnd

Function GmBrowsePath
  \${NSD_GetText} $GmPathEdit $0
  nsDialogs::SelectFolderDialog "Select GhostMetal install folder" "$0"
  Pop $0
  \${If} $0 != "error"
    \${NSD_SetText} $GmPathEdit "$0"
  \${EndIf}
FunctionEnd

Function GmClickInstall
  \${If} $GmPathEdit != 0
    \${NSD_GetText} $GmPathEdit $0
    \${If} $0 != ""
      StrCpy $INSTDIR "$0"
    \${EndIf}
  \${EndIf}
  GetDlgItem $0 $HWNDPARENT 1
  EnableWindow $0 1
  SendMessage $HWNDPARENT 0x0408 1 0
FunctionEnd

Function GmPageWelcome
  \${If} \${Silent}
  \${OrIf} $PassiveMode = 1
    Abort
  \${EndIf}

  Call GmHideOuterChrome
  nsDialogs::Create 1018
  Pop $GmDialog
  \${If} $GmDialog == error
    Abort
  \${EndIf}
  System::Call 'user32::MoveWindow(p $GmDialog, i 0, i 0, i $GmClientW, i $GmClientH, i 1)'
  SetCtlColors $GmDialog \${GM_COLOR_FG_HEX} \${GM_COLOR_BG_HEX}

  \${NSD_CreateBitmap} 0 0 0 0 ""
  Pop $4
  !insertmacro GmPlace $4 0 28 \${GM_WIN_W} \${GM_BRAND_H}
  Push $4
  Call GmDrawBrand

  \${NSD_CreateLabel} 0 0 0 0 "Version \${VERSION}"
  Pop $GmVersionLabel
  !insertmacro GmPlace $GmVersionLabel 0 226 \${GM_WIN_W} 22
  SendMessage $GmVersionLabel \${WM_SETFONT} $GmFontSmall 1
  SetCtlColors $GmVersionLabel \${GM_COLOR_MUTED_HEX} \${GM_COLOR_BG_HEX}
  System::Call 'user32::SetWindowLongW(p $GmVersionLabel, i -16, i 0x50000001)'

  StrCpy $0 "Install"
  Call GmMeasureBtn
  \${NSD_CreateButton} 0 0 0 0 "Install"
  Pop $GmInstallBtn
  SendMessage $GmInstallBtn \${WM_SETFONT} $GmFontBtn 1
  !insertmacro GmPlacePhysXW $GmInstallBtn $GmBtnX \${GM_BTN_Y} $GmBtnW \${GM_BTN_H}
  !insertmacro GmThemeDarkControl $GmInstallBtn
  \${NSD_OnClick} $GmInstallBtn GmClickInstall

  Call GmMeasureChooseBtn
  \${NSD_CreateButton} 0 0 0 0 "Choose install location..."
  Pop $GmPathToggle
  SendMessage $GmPathToggle \${WM_SETFONT} $GmFontSmall 1
  !insertmacro GmPlacePhysXW $GmPathToggle $GmChooseX 322 $GmChooseW 28
  !insertmacro GmThemeDarkControl $GmPathToggle
  \${NSD_OnClick} $GmPathToggle GmExpandPath

  \${NSD_CreateText} 0 0 0 0 "$INSTDIR"
  Pop $GmPathEdit
  !insertmacro GmPlace $GmPathEdit 74 324 366 26
  SendMessage $GmPathEdit \${WM_SETFONT} $GmFontSmall 1
  SetCtlColors $GmPathEdit \${GM_COLOR_FG_HEX} \${GM_COLOR_SURFACE_HEX}
  !insertmacro GmThemeDarkControl $GmPathEdit
  ShowWindow $GmPathEdit 0

  \${NSD_CreateButton} 0 0 0 0 "Browse..."
  Pop $GmPathBrowse
  !insertmacro GmPlace $GmPathBrowse 448 323 78 28
  SendMessage $GmPathBrowse \${WM_SETFONT} $GmFontSmall 1
  !insertmacro GmThemeDarkControl $GmPathBrowse
  \${NSD_OnClick} $GmPathBrowse GmBrowsePath
  ShowWindow $GmPathBrowse 0

  nsDialogs::Show
FunctionEnd

Function GmPageWelcomeLeave
  \${If} $GmPathEdit != 0
    \${NSD_GetText} $GmPathEdit $0
    \${If} $0 != ""
      StrCpy $INSTDIR "$0"
    \${EndIf}
  \${EndIf}
FunctionEnd

Function GmStyleInstFiles
  \${If} \${Silent}
  \${OrIf} $PassiveMode = 1
    Return
  \${EndIf}
  Call GmHideOuterChrome
  FindWindow $GmInstDialog "#32770" "" $HWNDPARENT
  \${If} $GmInstDialog != 0
    System::Call 'user32::MoveWindow(p $GmInstDialog, i 0, i 0, i $GmClientW, i $GmClientH, i 1)'
    SetCtlColors $GmInstDialog \${GM_COLOR_FG_HEX} \${GM_COLOR_BG_HEX}

    GetDlgItem $1 $GmInstDialog 1027
    ShowWindow $1 0
    GetDlgItem $1 $GmInstDialog 1016
    ShowWindow $1 0

    System::Call 'kernel32::MulDiv(i \${GM_WIN_W}, i $GmDpi, i 96) i.r5'
    System::Call 'kernel32::MulDiv(i \${GM_BRAND_H}, i $GmDpi, i 96) i.r6'
    System::Call 'kernel32::MulDiv(i 28, i $GmDpi, i 96) i.r7'
    System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x5000000E, i 0, i r7, i r5, i r6, p $GmInstDialog, p 0, p 0, p 0) p.r4'
    \${If} $4 != 0
      Push $4
      Call GmDrawBrand
    \${EndIf}

    GetDlgItem $GmInstStatus $GmInstDialog 1006
    \${If} $GmInstStatus != 0
      !insertmacro GmPlace $GmInstStatus 74 260 452 24
      SendMessage $GmInstStatus \${WM_SETFONT} $GmFontBody 1
      SetCtlColors $GmInstStatus \${GM_COLOR_SUB_HEX} \${GM_COLOR_BG_HEX}
      System::Call 'user32::SetWindowLongW(p $GmInstStatus, i -16, i 0x50000081)'
    \${EndIf}

    GetDlgItem $GmInstBar $GmInstDialog 1004
    \${If} $GmInstBar != 0
      !insertmacro GmPlace $GmInstBar 96 296 408 8
      System::Call 'uxtheme::SetWindowTheme(p $GmInstBar, w "", w "")'
      System::Call 'user32::GetWindowLongW(p $GmInstBar, i -16) i.r0'
      IntOp $0 $0 | 0x00000001
      IntOp $0 $0 & 0xFF7FFFFF
      System::Call 'user32::SetWindowLongW(p $GmInstBar, i -16, i r0)'
      System::Call 'user32::GetWindowLongW(p $GmInstBar, i -20) i.r0'
      IntOp $0 $0 & 0xFFFDFFFF
      IntOp $0 $0 & 0xFFFFFDFF
      System::Call 'user32::SetWindowLongW(p $GmInstBar, i -20, i r0)'
      SendMessage $GmInstBar 0x2001 0 \${GM_COLOR_TRACK_COLORREF}
      SendMessage $GmInstBar 0x0409 0 \${GM_COLOR_ACCENT_COLORREF}
      System::Call 'user32::SetWindowPos(p $GmInstBar, p 0, i 0, i 0, i 0, i 0, i 0x0027)'
    \${EndIf}

    System::Call 'user32::InvalidateRect(p $GmInstDialog, p 0, i 1)'
  \${EndIf}
FunctionEnd

Function GmClickLaunch
  \${NSD_GetState} $GmDesktopCheck $GmCreateDesktop
  \${If} $GmCreateDesktop = 1
    Call CreateOrUpdateDesktopShortcut
  \${EndIf}
  StrCpy $GmFinishChoice 1
  nsis_tauri_utils::RunAsUser "$INSTDIR\\\${MAINBINARYNAME}.exe" ""
  GetDlgItem $0 $HWNDPARENT 1
  EnableWindow $0 1
  SendMessage $HWNDPARENT 0x0408 1 0
FunctionEnd

Function GmClickClose
  \${NSD_GetState} $GmDesktopCheck $GmCreateDesktop
  \${If} $GmCreateDesktop = 1
    Call CreateOrUpdateDesktopShortcut
  \${EndIf}
  StrCpy $GmFinishChoice 0
  GetDlgItem $0 $HWNDPARENT 1
  EnableWindow $0 1
  SendMessage $HWNDPARENT 0x0408 1 0
FunctionEnd

Function GmPageFinish
  \${If} \${Silent}
  \${OrIf} $PassiveMode = 1
    Abort
  \${EndIf}

  Call GmHideOuterChrome
  nsDialogs::Create 1018
  Pop $GmDialog
  \${If} $GmDialog == error
    Abort
  \${EndIf}
  System::Call 'user32::MoveWindow(p $GmDialog, i 0, i 0, i $GmClientW, i $GmClientH, i 1)'
  SetCtlColors $GmDialog \${GM_COLOR_FG_HEX} \${GM_COLOR_BG_HEX}

  \${NSD_CreateBitmap} 0 0 0 0 ""
  Pop $4
  !insertmacro GmPlace $4 0 28 \${GM_WIN_W} \${GM_BRAND_H}
  Push $4
  Call GmDrawBrand

  \${NSD_CreateLabel} 0 0 0 0 "GhostMetal is installed and ready."
  Pop $GmFinishLabel
  !insertmacro GmPlace $GmFinishLabel 0 226 \${GM_WIN_W} 24
  SendMessage $GmFinishLabel \${WM_SETFONT} $GmFontBody 1
  SetCtlColors $GmFinishLabel \${GM_COLOR_FG_HEX} \${GM_COLOR_BG_HEX}
  System::Call 'user32::SetWindowLongW(p $GmFinishLabel, i -16, i 0x50000001)'

  StrCpy $0 "Launch GhostMetal"
  Call GmMeasureBtn
  \${NSD_CreateButton} 0 0 0 0 "Launch GhostMetal"
  Pop $GmLaunchBtn
  SendMessage $GmLaunchBtn \${WM_SETFONT} $GmFontBtn 1
  !insertmacro GmPlacePhysXW $GmLaunchBtn $GmBtnX \${GM_BTN_Y} $GmBtnW \${GM_BTN_H}
  !insertmacro GmThemeDarkControl $GmLaunchBtn
  \${NSD_OnClick} $GmLaunchBtn GmClickLaunch

  \${NSD_CreateCheckbox} 0 0 0 0 "Create desktop shortcut"
  Pop $GmDesktopCheck
  !insertmacro GmPlace $GmDesktopCheck 218 318 184 22
  SendMessage $GmDesktopCheck \${WM_SETFONT} $GmFontSmall 1
  SetCtlColors $GmDesktopCheck \${GM_COLOR_SUB_HEX} \${GM_COLOR_BG_HEX}
  !insertmacro GmThemeDarkControl $GmDesktopCheck
  \${NSD_SetState} $GmDesktopCheck 1

  \${NSD_CreateButton} 0 0 0 0 "Close"
  Pop $GmCloseBtn
  !insertmacro GmPlace $GmCloseBtn 250 352 100 26
  SendMessage $GmCloseBtn \${WM_SETFONT} $GmFontSmall 1
  !insertmacro GmThemeDarkControl $GmCloseBtn
  \${NSD_OnClick} $GmCloseBtn GmClickClose

  nsDialogs::Show
FunctionEnd

Function GmPageFinishLeave
  ; Launch already happens inside GmClickLaunch before closing the dialog.
FunctionEnd

!define MUI_CUSTOMFUNCTION_GUIINIT GmOnGuiInit
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.GmOnGuiInit

Page custom GmPageWelcome GmPageWelcomeLeave

!define MUI_PAGE_CUSTOMFUNCTION_SHOW GmStyleInstFiles
!insertmacro MUI_PAGE_INSTFILES

Page custom GmPageFinish GmPageFinishLeave
` : `!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!insertmacro MUI_PAGE_WELCOME

!if "\${LICENSE}" != ""
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !insertmacro MUI_PAGE_LICENSE "\${LICENSE}"
!endif

!if "\${INSTALLMODE}" == "both"
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !insertmacro MULTIUSER_PAGE_INSTALLMODE
!endif

!include "pages\\reinstall.nsh"
Page custom PageReinstall PageLeaveReinstall

!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!insertmacro MUI_PAGE_DIRECTORY

!if "\${STARTMENUFOLDER}" != ""
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !define MUI_STARTMENUPAGE_DEFAULTFOLDER "\${STARTMENUFOLDER}"
!else
  !define MUI_PAGE_CUSTOMFUNCTION_PRE Skip
!endif
!insertmacro MUI_PAGE_STARTMENU Application $AppStartMenuFolder

!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_NOAUTOCLOSE
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(createDesktop)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateOrUpdateDesktopShortcut
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION RunMainBinary
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!ifmacrodef NSIS_HOOK_PREFINISHPAGE
  !insertmacro NSIS_HOOK_PREFINISHPAGE
!endif
!insertmacro MUI_PAGE_FINISH

Function RunMainBinary
  nsis_tauri_utils::RunAsUser "$INSTDIR\\\${MAINBINARYNAME}.exe" ""
FunctionEnd`}

; Uninstaller keeps user data intact with no deletion checkbox or flag.
!define MUI_PAGE_CUSTOMFUNCTION_PRE un.SkipIfPassive
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

{{#each languages}}
!insertmacro MUI_LANGUAGE "{{this}}"
LangString choowHowToInstall 0 ""
{{/each}}
!insertmacro MUI_RESERVEFILE_LANGDLL
{{#each language_files}}
  !include "{{this}}"
{{/each}}

Function .onInit
  \${GetParameters} $InstallerArgs
  \${GetOptions} $InstallerArgs "/P" $PassiveMode
  \${IfNot} \${Errors}
    StrCpy $PassiveMode 1
  \${EndIf}

  \${GetOptions} $InstallerArgs "/NS" $NoShortcutMode
  \${IfNot} \${Errors}
    StrCpy $NoShortcutMode 1
  \${EndIf}

  \${GetOptions} $InstallerArgs "/UPDATE" $UpdateMode
  \${IfNot} \${Errors}
    StrCpy $UpdateMode 1
  \${EndIf}

  !if "\${DISPLAYLANGUAGESELECTOR}" == "true"
    !insertmacro MUI_LANGDLL_DISPLAY
  !endif

  !insertmacro SetContext

  \${If} $INSTDIR != "\${PLACEHOLDER_INSTALL_DIR}"
    StrCpy $CmdLineInstallDir $INSTDIR
  \${Else}
    !if "\${INSTALLMODE}" == "perMachine"
      \${If} \${RunningX64}
        !if "\${ARCH}" == "x64"
          StrCpy $INSTDIR "$PROGRAMFILES64\\\${PRODUCTNAME}"
        !else if "\${ARCH}" == "arm64"
          StrCpy $INSTDIR "$PROGRAMFILES64\\\${PRODUCTNAME}"
        !else
          StrCpy $INSTDIR "$PROGRAMFILES32\\\${PRODUCTNAME}"
        !endif
      \${Else}
        StrCpy $INSTDIR "$PROGRAMFILES\\\${PRODUCTNAME}"
      \${EndIf}
    !else if "\${INSTALLMODE}" == "currentUser"
      StrCpy $INSTDIR "$LOCALAPPDATA\\\${PRODUCTNAME}"
    !endif

    Call RestorePreviousInstallLocation
  \${EndIf}

  !if "\${INSTALLMODE}" == "both"
    !insertmacro MULTIUSER_INIT
  !endif

  !if "\${ALLOWDOWNGRADES}" == "false"
  \${If} \${Silent}
  \${OrIf} $PassiveMode = 1
  \${OrIf} $UpdateMode = 1
    Call FindWixInstall
    \${If} $WixSearchResult != ""
      ReadRegStr $ExistingVersion HKLM "$WixSearchResult" "DisplayVersion"
    \${Else}
      ReadRegStr $ExistingVersion SHCTX "\${UNINSTKEY}" "DisplayVersion"
    \${EndIf}
    nsis_tauri_utils::SemverCompare "\${VERSION}" $ExistingVersion
    Pop $VersionCompareResult
    \${If} $VersionCompareResult = -1
      \${If} \${Silent}
        !insertmacro WriteErrorToConsole "$(silentDowngrades)"
      \${Else}
        MessageBox MB_ICONSTOP "$(silentDowngrades)"
      \${EndIf}
      Abort
    \${EndIf}
  \${EndIf}
  !endif
FunctionEnd

!include "webview2.nsh"

Var InstalledSize
Var InstalledFileCount
Var InstalledDirCount

Section Install
  SetOutPath $INSTDIR

  !ifmacrodef NSIS_HOOK_PREINSTALL
    !insertmacro NSIS_HOOK_PREINSTALL
  !endif

  !insertmacro CheckIfAppIsRunning "$INSTDIR\\\${MAINBINARYNAME}.exe" "\${PRODUCTNAME}"

  File "\${MAINBINARYSRCPATH}"

${resourceInstallBlock}

  {{#each binaries}}
    File /a "/oname={{this}}" "{{no-escape @key}}"
  {{/each}}

  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
      {{#with (association-description association.description ext) as |description| ~}}
         !insertmacro APP_ASSOCIATE "{{ext}}" "{{or association.name ext}}" "{{description}}" "$\\"$INSTDIR\\\${MAINBINARYNAME}.exe$\\\",0" "Open with \${PRODUCTNAME}" "$\\"$INSTDIR\\\${MAINBINARYNAME}.exe$\\" $\\"%1$\\""
      {{/with}}
    {{/each}}
  {{/each}}

  {{#each deep_link_protocols as |protocol| ~}}
    WriteRegStr SHCTX "Software\\Classes\\\\{{protocol}}" "URL Protocol" ""
    WriteRegStr SHCTX "Software\\Classes\\\\{{protocol}}" "" "URL:\${BUNDLEID} protocol"
    WriteRegStr SHCTX "Software\\Classes\\\\{{protocol}}\\DefaultIcon" "" "$\\"$INSTDIR\\\${MAINBINARYNAME}.exe$\\\",0"
    WriteRegStr SHCTX "Software\\Classes\\\\{{protocol}}\\shell\\open\\command" "" "$\\"$INSTDIR\\\${MAINBINARYNAME}.exe$\\" $\\"%1$\\""
  {{/each}}

  WriteUninstaller "$INSTDIR\\uninstall.exe"

  WriteRegStr SHCTX "\${MANUPRODUCTKEY}" "" $INSTDIR

  !if "\${INSTALLMODE}" == "both"
    WriteRegStr SHCTX "\${UNINSTKEY}" $MultiUser.InstallMode 1
  !endif

  ReadRegStr $OldMainBinaryName SHCTX "\${UNINSTKEY}" "MainBinaryName"
  \${If} $OldMainBinaryName != ""
  \${AndIf} $OldMainBinaryName != "\${MAINBINARYNAME}.exe"
    Delete "$INSTDIR\\$OldMainBinaryName"
  \${EndIf}

  WriteRegStr SHCTX "\${UNINSTKEY}" "MainBinaryName" "\${MAINBINARYNAME}.exe"
  WriteRegStr SHCTX "\${UNINSTKEY}" "DisplayName" "\${PRODUCTNAME}"
  WriteRegStr SHCTX "\${UNINSTKEY}" "DisplayIcon" "$\\"$INSTDIR\\\${MAINBINARYNAME}.exe$\\""
  WriteRegStr SHCTX "\${UNINSTKEY}" "DisplayVersion" "\${VERSION}"
  WriteRegStr SHCTX "\${UNINSTKEY}" "Publisher" "\${MANUFACTURER}"
  WriteRegStr SHCTX "\${UNINSTKEY}" "InstallLocation" "$\\"$INSTDIR$\\""
  WriteRegStr SHCTX "\${UNINSTKEY}" "UninstallString" "$\\"$INSTDIR\\uninstall.exe$\\""
  WriteRegDWORD SHCTX "\${UNINSTKEY}" "NoModify" "1"
  WriteRegDWORD SHCTX "\${UNINSTKEY}" "NoRepair" "1"

  \${GetSize} "$INSTDIR" "/M=uninstall.exe /S=0K /G=0" $InstalledSize $InstalledFileCount $InstalledDirCount
  IntOp $InstalledSize $InstalledSize + \${ESTIMATEDSIZE}
  IntFmt $InstalledSize "0x%08X" $InstalledSize
  WriteRegDWORD SHCTX "\${UNINSTKEY}" "EstimatedSize" "$InstalledSize"

  !if "\${HOMEPAGE}" != ""
    WriteRegStr SHCTX "\${UNINSTKEY}" "URLInfoAbout" "\${HOMEPAGE}"
    WriteRegStr SHCTX "\${UNINSTKEY}" "URLUpdateInfo" "\${HOMEPAGE}"
    WriteRegStr SHCTX "\${UNINSTKEY}" "HelpLink" "\${HOMEPAGE}"
  !endif

${hasDarkAssets ? `  StrCpy $AppStartMenuFolder "\${STARTMENUFOLDER}"
  Call CreateOrUpdateStartMenuShortcut` : `  !insertmacro MUI_STARTMENU_WRITE_BEGIN Application
    Call CreateOrUpdateStartMenuShortcut
  !insertmacro MUI_STARTMENU_WRITE_END`}

  \${If} $PassiveMode = 1
  \${OrIf} \${Silent}
    Call CreateOrUpdateDesktopShortcut
  \${EndIf}

  !ifmacrodef NSIS_HOOK_POSTINSTALL
    !insertmacro NSIS_HOOK_POSTINSTALL
  !endif

${hasDarkAssets ? `  SetAutoClose true` : `  \${If} $PassiveMode = 1
    SetAutoClose true
  \${EndIf}`}
SectionEnd

Var LaunchArgs

Function .onInstSuccess
  \${If} $PassiveMode = 1
  \${OrIf} \${Silent}
    \${GetParameters} $InstallerArgs
    \${GetOptions} $InstallerArgs "/R" $LaunchArgs
    \${IfNot} \${Errors}
      \${GetOptions} $InstallerArgs "/ARGS" $LaunchArgs
      nsis_tauri_utils::RunAsUser "$INSTDIR\\\${MAINBINARYNAME}.exe" "$LaunchArgs"
    \${EndIf}
  \${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro SetContext

  !if "\${INSTALLMODE}" == "both"
    !insertmacro MULTIUSER_UNINIT
  !endif

  !insertmacro MUI_UNGETLANGUAGE

  \${un.GetParameters} $InstallerArgs
  \${GetOptions} $InstallerArgs "/P" $PassiveMode
  \${IfNot} \${Errors}
    StrCpy $PassiveMode 1
  \${EndIf}

  \${GetOptions} $InstallerArgs "/UPDATE" $UpdateMode
  \${IfNot} \${Errors}
    StrCpy $UpdateMode 1
  \${EndIf}
FunctionEnd

{{#if deep_link_protocols}}
Var DeepLinkCommand
{{/if}}

Section Uninstall
  !ifmacrodef NSIS_HOOK_PREUNINSTALL
    !insertmacro NSIS_HOOK_PREUNINSTALL
  !endif

  !insertmacro CheckIfAppIsRunning "$INSTDIR\\\${MAINBINARYNAME}.exe" "\${PRODUCTNAME}"

  Delete "$INSTDIR\\\${MAINBINARYNAME}.exe"

${resourceUninstallBlock}

  {{#each binaries}}
    Delete "$INSTDIR\\\\{{this}}"
  {{/each}}

  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
      !insertmacro APP_UNASSOCIATE "{{ext}}" "{{or association.name ext}}"
    {{/each}}
  {{/each}}

  {{#each deep_link_protocols as |protocol| ~}}
    ReadRegStr $DeepLinkCommand SHCTX "Software\\Classes\\\\{{protocol}}\\shell\\open\\command" ""
    \${If} $DeepLinkCommand == "$\\"$INSTDIR\\\${MAINBINARYNAME}.exe$\\" $\\"%1$\\""
      DeleteRegKey SHCTX "Software\\Classes\\\\{{protocol}}"
    \${EndIf}
  {{/each}}

  Delete "$INSTDIR\\uninstall.exe"

${ancestorCleanupBlock}
  RMDir "$INSTDIR"

  \${If} $UpdateMode <> 1
    !insertmacro DeleteAppUserModelId

${hasDarkAssets ? `    StrCpy $AppStartMenuFolder "\${STARTMENUFOLDER}"` : `    !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder`}
    !insertmacro IsShortcutTarget "$SMPROGRAMS\\$AppStartMenuFolder\\\${PRODUCTNAME}.lnk" "$INSTDIR\\\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    \${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\\$AppStartMenuFolder\\\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\\$AppStartMenuFolder\\\${PRODUCTNAME}.lnk"
      RMDir "$SMPROGRAMS\\$AppStartMenuFolder"
    \${EndIf}
    !insertmacro IsShortcutTarget "$SMPROGRAMS\\\${PRODUCTNAME}.lnk" "$INSTDIR\\\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    \${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\\\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\\\${PRODUCTNAME}.lnk"
    \${EndIf}

    !insertmacro IsShortcutTarget "$DESKTOP\\\${PRODUCTNAME}.lnk" "$INSTDIR\\\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    \${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$DESKTOP\\\${PRODUCTNAME}.lnk"
      Delete "$DESKTOP\\\${PRODUCTNAME}.lnk"
    \${EndIf}
  \${EndIf}

  !if "\${INSTALLMODE}" == "both"
    DeleteRegKey SHCTX "\${UNINSTKEY}"
  !else if "\${INSTALLMODE}" == "perMachine"
    DeleteRegKey HKLM "\${UNINSTKEY}"
  !else
    DeleteRegKey HKCU "\${UNINSTKEY}"
  !endif

  \${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "\${PRODUCTNAME}"
  \${EndIf}

  !ifmacrodef NSIS_HOOK_POSTUNINSTALL
    !insertmacro NSIS_HOOK_POSTUNINSTALL
  !endif

  \${If} $PassiveMode = 1
  \${OrIf} $UpdateMode = 1
    SetAutoClose true
  \${EndIf}
SectionEnd

!if "\${INSTALLMODE}" == "both"
Function SetMultiUserInstallLocation
  !if "\${ARCH}" == "x86"
    \${If} $MultiUser.InstallMode == "AllUsers"
      StrCpy $INSTDIR "$PROGRAMFILES32\\\${PRODUCTNAME}"
    \${EndIf}
  !endif

  Call RestorePreviousInstallLocation
FunctionEnd
!endif

Function RestorePreviousInstallLocation
  \${If} $CmdLineInstallDir != ""
    StrCpy $INSTDIR $CmdLineInstallDir
    Return
  \${EndIf}

  Call GetPreviousInstallLocation
  StrCmp $PreviousInstallDir "" +2 0
    StrCpy $INSTDIR $PreviousInstallDir
FunctionEnd

Function GetPreviousInstallLocation
  ReadRegStr $PreviousInstallDir SHCTX "\${UNINSTKEY}" "UninstallString"
  StrCpy $PreviousInstallDir $PreviousInstallDir -1 1
  \${GetParent} $PreviousInstallDir $PreviousInstallDir
FunctionEnd

Function Skip
  Abort
FunctionEnd

Function SkipIfPassive
  \${IfThen} $PassiveMode = 1  \${|} Abort \${|}
FunctionEnd
Function un.SkipIfPassive
  \${IfThen} $PassiveMode = 1  \${|} Abort \${|}
FunctionEnd
`.replace(/\n/g, '\r\n');
}

export function resolveRustTarget(platform = process.platform, targetArch = process.arch, hostArch = process.arch) {
  if (targetArch === hostArch) return null;
  if (platform === 'darwin' && targetArch === 'arm64') return 'aarch64-apple-darwin';
  if (platform === 'darwin' && targetArch === 'x64') return 'x86_64-apple-darwin';
  throw new Error(`UNSUPPORTED_CROSS_TARGET:${platform}:${hostArch}->${targetArch}`);
}

export function resolveReleaseTarget(platform = process.platform, arch = process.arch) {
  const key = `${platform}:${arch}`;
  if (key === 'win32:x64') return 'win-x64';
  if (key === 'darwin:arm64') return 'mac-arm64';
  if (key === 'darwin:x64') return 'mac-x64';
  if (key === 'linux:x64') return 'linux-x64';
  return null;
}

export function buildReleaseReceipt({
  candidate,
  platform = process.platform,
  arch = process.arch,
  artifacts = [],
  builtAt = new Date().toISOString(),
}) {
  const target = resolveReleaseTarget(platform, arch);
  if (!target || !Array.isArray(artifacts) || artifacts.length === 0) {
    return null;
  }
  return {
    schema: 1,
    id: candidate,
    target,
    carrier: 'tauri-v2',
    status: 'UNSIGNED_PREVIEW_PACKAGED',
    artifacts: artifacts.map(({ file, sha256, bytes }) => ({ file, sha256, bytes })),
    builtAt,
  };
}

export async function buildTauriRelease({
  candidate = 'tauri-p1-smoke',
  skipStage = false,
  skipCargo = false,
  bundleNsis = false,
  bundleDeb = false,
  bundleDmg = false,
  installCli = false,
  noInstallCli = false,
  targetArch = process.arch,
  nodeBinary = null,
} = {}) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(candidate)) {
    throw new Error('INVALID_CANDIDATE_ID');
  }
  if (!['x64', 'arm64'].includes(targetArch)) {
    throw new Error('INVALID_TARGET_ARCH');
  }
  const rustTarget = resolveRustTarget(process.platform, targetArch, process.arch);
  if (rustTarget && !nodeBinary) {
    throw new Error('CROSS_ARCH_REQUIRES_NODE_BINARY');
  }

  const stagedDir = path.join(ROOT, '.build/tauri-resources', candidate);
  if (!skipStage) {
    await stageTauriResources(candidate, { force: true });
  } else if (!existsSync(stagedDir)) {
    throw new Error(`TAURI_STAGED_RESOURCES_MISSING: ${stagedDir}`);
  }

  // Embed Node 24 binary into <staged>/runtime/node/ so the bundle is self-contained.
  const srcNode = resolveNode24Binary(nodeBinary);
  const nodeRel = process.platform === 'win32' ? 'runtime/node/node.exe' : 'runtime/node/bin/node';
  const stagedNode = path.join(stagedDir, nodeRel);
  await fs.mkdir(path.dirname(stagedNode), { recursive: true });
  await fs.copyFile(srcNode, stagedNode);
  if (process.platform !== 'win32') {
    await fs.chmod(stagedNode, 0o755);
  }
  const nodeBinarySha256 = await sha256File(stagedNode);

  const cargoEnv = resolveCargoEnv();
  if (!skipCargo) {
    const cargoArgs = ['build', '--release', '--bins', ...(rustTarget ? ['--target', rustTarget] : [])];
    runCommand('cargo', cargoArgs, {
      cwd: TAURI_DIR,
      env: cargoEnv,
      label: cargoArgs.join(' '),
    });
  }

  const cargoReleaseDir = rustTarget
    ? path.join(TAURI_DIR, 'target', rustTarget, 'release')
    : path.join(TAURI_DIR, 'target/release');
  const binaryName = process.platform === 'win32' ? 'ghostmetal-desktop.exe' : 'ghostmetal-desktop';
  const targetBinary = path.join(cargoReleaseDir, binaryName);
  const binaryPresent = existsSync(targetBinary);
  if (!skipCargo && !binaryPresent) {
    throw new Error(`TAURI_RELEASE_BINARY_MISSING: ${targetBinary}`);
  }

  const cliBinaryName = process.platform === 'win32' ? 'gm.exe' : 'gm';
  const targetCliBinary = path.join(cargoReleaseDir, cliBinaryName);
  const cliBinaryPresent = existsSync(targetCliBinary);
  if (!skipCargo && !cliBinaryPresent) {
    throw new Error(`TAURI_CLI_BINARY_MISSING: ${targetCliBinary}`);
  }

  const releaseBase = path.join(ROOT, '.build/tauri-release');
  const releaseDir = path.join(releaseBase, candidate);
  const rel = path.relative(releaseBase, releaseDir);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error('TAURI_RELEASE_DIR_OUTSIDE_SCOPE');
  }
  await fs.rm(releaseDir, { recursive: true, force: true });
  const releaseResourcesDir = path.join(releaseDir, 'resources');
  await fs.mkdir(releaseResourcesDir, { recursive: true });

  let binarySha256 = null;
  let binaryBytes = null;
  let cliBinarySha256 = null;
  let cliBinaryBytes = null;
  const checksumEntries = [];

  if (binaryPresent) {
    const dstBinary = path.join(releaseDir, binaryName);
    await fs.copyFile(targetBinary, dstBinary);
    if (process.platform !== 'win32') {
      await fs.chmod(dstBinary, 0o755);
    }
    binarySha256 = await sha256File(dstBinary);
    binaryBytes = (await fs.stat(dstBinary)).size;
    checksumEntries.push({ file: binaryName, sha256: binarySha256 });
  }

  let releaseCliBinary = null;
  if (cliBinaryPresent) {
    const dstCli = path.join(releaseDir, cliBinaryName);
    await fs.copyFile(targetCliBinary, dstCli);
    if (process.platform !== 'win32') {
      await fs.chmod(dstCli, 0o755);
    }
    cliBinarySha256 = await sha256File(dstCli);
    cliBinaryBytes = (await fs.stat(dstCli)).size;
    checksumEntries.push({ file: cliBinaryName, sha256: cliBinarySha256 });
    releaseCliBinary = dstCli;
  }

  // Copy staged resource tree into <releaseDir>/resources/
  for (const folder of ['runtime', 'plugins', 'skills', 'agents']) {
    const srcFolder = path.join(stagedDir, folder);
    if (existsSync(srcFolder)) {
      await copyTree(srcFolder, path.join(releaseResourcesDir, folder));
    }
  }
  if (!existsSync(path.join(releaseResourcesDir, nodeRel))) {
    throw new Error(`TAURI_RELEASE_NODE_MISSING: ${path.join(releaseResourcesDir, nodeRel)}`);
  }
  if (!existsSync(path.join(releaseResourcesDir, 'runtime/node_modules'))) {
    throw new Error(`TAURI_RELEASE_NODE_MODULES_MISSING: ${path.join(releaseResourcesDir, 'runtime/node_modules')}`);
  }
  if (
    existsSync(path.join(releaseResourcesDir, 'runtime/runtime'))
    || existsSync(path.join(releaseResourcesDir, 'plugins/plugins'))
  ) {
    throw new Error(`TAURI_RELEASE_NESTED_COPY_BUG: ${releaseResourcesDir}`);
  }

  for (const scriptName of ['sidecar-entry.mjs', 'cli-entry.mjs', 'cli-bridge-plugin.mjs', 'esm-resolve-hook.mjs', 'fast-realpath.mjs', 'boot-prefetch.mjs', 'boot-files.json', 'legacy-migration.mjs']) {
    const stagedScript = path.join(stagedDir, 'scripts/tauri', scriptName);
    const fallbackScript = path.join(ROOT, 'scripts/tauri', scriptName);
    const srcScript = existsSync(stagedScript) ? stagedScript : fallbackScript;
    if (existsSync(srcScript)) {
      const releaseScript = path.join(releaseResourcesDir, 'scripts/tauri', scriptName);
      await fs.mkdir(path.dirname(releaseScript), { recursive: true });
      await fs.copyFile(srcScript, releaseScript);
      checksumEntries.push({
        file: `resources/scripts/tauri/${scriptName}`,
        sha256: await sha256File(releaseScript),
      });
    }
  }

  // Include runtime distribution helpers so the portable bundle boots standalone.
  for (const helper of ['distribution.mjs', 'gm-defaults.mjs']) {
    const srcHelper = path.join(ROOT, 'scripts/runtime', helper);
    const dstHelper = path.join(releaseResourcesDir, 'scripts/runtime', helper);
    await fs.mkdir(path.dirname(dstHelper), { recursive: true });
    await fs.copyFile(srcHelper, dstHelper);
    checksumEntries.push({
      file: `resources/scripts/runtime/${helper}`,
      sha256: await sha256File(dstHelper),
    });
  }

  checksumEntries.push({
    file: `resources/${nodeRel}`,
    sha256: nodeBinarySha256,
  });

  const pythonRel = `runtime/primary-runtime/dependencies/python/${process.platform === 'win32' ? 'python.exe' : 'bin/python3'}`;
  const pythonFullPath = path.join(releaseResourcesDir, pythonRel);
  let pythonBinarySha256 = null;
  if (existsSync(pythonFullPath)) {
    pythonBinarySha256 = await sha256File(pythonFullPath);
    checksumEntries.push({
      file: `resources/${pythonRel}`,
      sha256: pythonBinarySha256,
    });
  }

  let stagingReceiptSha256 = null;
  const stagedReceiptPath = path.join(stagedDir, 'tauri-staging-receipt.json');
  if (existsSync(stagedReceiptPath)) {
    const dstStagingReceipt = path.join(releaseResourcesDir, 'tauri-staging-receipt.json');
    await fs.copyFile(stagedReceiptPath, dstStagingReceipt);
    stagingReceiptSha256 = await sha256File(dstStagingReceipt);
    checksumEntries.push({
      file: 'resources/tauri-staging-receipt.json',
      sha256: stagingReceiptSha256,
    });
  }

  await normalizePosixPermissions(releaseResourcesDir);

  if (installCli && !resolveTauriCli(cargoEnv)) {
    await installTauriCli(cargoEnv);
  }

  const nsisBundles = [];
  let nsisStatus = 'not_requested';
  let nsisResourceMode = null;
  const debBundles = [];
  let debStatus = 'not_requested';
  let debResourceMode = null;
  const dmgBundles = [];
  let dmgStatus = 'not_requested';
  if (bundleNsis) {
    let cli = resolveTauriCli(cargoEnv);
    if (!cli && !noInstallCli) {
      await installTauriCli(cargoEnv);
      cli = resolveTauriCli(cargoEnv);
    }
    if (!cli) {
      nsisStatus = 'skipped_cli_unavailable';
      console.warn('Skipping --bundle-nsis: @tauri-apps/cli / cargo-tauri is not installed.');
    } else if (skipCargo && !binaryPresent) {
      nsisStatus = 'skipped_binary_missing';
      console.warn('Skipping --bundle-nsis: --skip-cargo passed and target binary is missing.');
    } else if (process.platform === 'win32') {
      const resourceFileCount = await countFilesRecursive(releaseResourcesDir);
      const useArchiveExtract = resourceFileCount > DIRECT_NSIS_RESOURCE_FILE_LIMIT;
      nsisResourceMode = useArchiveExtract ? 'tar-lzma-extract' : 'direct-bundle-resources';

      const bundleConfigPath = path.join(releaseDir, 'tauri-bundle-config.json');
      const templatePath = path.join(releaseDir, 'installer-template.nsi');
      const resourcesArchivePath = path.join(releaseDir, 'resources.tar');
      const noopRunnerPath = path.join(releaseDir, 'noop-runner.cmd');
      const nsisAssetsSrcDir = path.join(TAURI_DIR, 'nsis/assets');
      const nsisAssetsOutDir = path.join(releaseDir, 'nsis-assets');
      const rasterScriptPath = path.join(ROOT, 'scripts/tauri/nsis-raster.ps1');

      let activeNsisAssetsDir = null;
      if (existsSync(nsisAssetsSrcDir) && existsSync(rasterScriptPath)) {
        runCommand(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            rasterScriptPath,
            '-AssetsDirectory',
            nsisAssetsSrcDir,
            '-OutputDirectory',
            nsisAssetsOutDir,
          ],
          { cwd: ROOT, env: cargoEnv, label: 'rasterize GhostMetal NSIS dark brand assets' },
        );
        activeNsisAssetsDir = nsisAssetsOutDir;
      }

      await fs.writeFile(
        templatePath,
        buildRetentionSafeNsisTemplate({ useArchiveExtract, nsisAssetsDir: activeNsisAssetsDir }),
        'utf8',
      );

      const nsisBrandingFields = {
        installerIcon: path.join(TAURI_DIR, 'icons/icon.ico').replaceAll('\\', '/'),
        ...(activeNsisAssetsDir
          ? {
              headerImage: path.join(activeNsisAssetsDir, 'header-dark.bmp').replaceAll('\\', '/'),
              sidebarImage: path.join(activeNsisAssetsDir, 'uninstaller-sidebar.bmp').replaceAll('\\', '/'),
            }
          : {}),
      };

      let bundleConfig;
      if (useArchiveExtract) {
        console.log(
          `NSIS fallback (${resourceFileCount} resource files > ${DIRECT_NSIS_RESOURCE_FILE_LIMIT}): packing resources.tar for solid LZMA NSIS bundling.`,
        );
        await packResourcesTar(releaseResourcesDir, resourcesArchivePath);
        bundleConfig = {
          bundle: {
            resources: {
              [resourcesArchivePath.replaceAll('\\', '/')]: 'resources.tar',
              ...(releaseCliBinary ? { [releaseCliBinary.replaceAll('\\', '/')]: cliBinaryName } : {}),
            },
            windows: {
              nsis: {
                template: templatePath.replaceAll('\\', '/'),
                compression: 'lzma',
                ...nsisBrandingFields,
              },
            },
          },
        };
      } else {
        bundleConfig = {
          bundle: {
            resources: {
              [releaseResourcesDir.replaceAll('\\', '/') + '/']: 'resources/',
              ...(releaseCliBinary ? { [releaseCliBinary.replaceAll('\\', '/')]: cliBinaryName } : {}),
            },
            windows: {
              nsis: {
                template: templatePath.replaceAll('\\', '/'),
                ...nsisBrandingFields,
              },
            },
          },
        };
      }

      await fs.writeFile(bundleConfigPath, JSON.stringify(bundleConfig, null, 2) + '\n', 'utf8');

      const bundleArgs = [
        ...cli.prefixArgs,
        'build',
        '--bundles',
        'nsis',
        '--ci',
        '--config',
        bundleConfigPath,
      ];
      if (skipCargo) {
        await fs.writeFile(noopRunnerPath, '@echo off\r\nexit /b 0\r\n', 'utf8');
        bundleArgs.push('--runner', noopRunnerPath);
      }

      try {
        runCommand(cli.command, bundleArgs, {
          cwd: TAURI_DIR,
          env: cargoEnv,
          label: 'tauri build --bundles nsis',
        });
      } finally {
        await fs.rm(resourcesArchivePath, { force: true }).catch(() => {});
        await fs.rm(noopRunnerPath, { force: true }).catch(() => {});
        await fs.rm(nsisAssetsOutDir, { recursive: true, force: true }).catch(() => {});
      }

      const nsisDir = path.join(TAURI_DIR, 'target/release/bundle/nsis');
      if (existsSync(nsisDir)) {
        for (const entry of await fs.readdir(nsisDir, { withFileTypes: true })) {
          if (!entry.isFile() || !/\.exe$/i.test(entry.name)) continue;
          const srcInstaller = path.join(nsisDir, entry.name);
          const dstInstaller = path.join(releaseDir, entry.name);
          await fs.copyFile(srcInstaller, dstInstaller);
          const sha = await sha256File(dstInstaller);
          nsisBundles.push({ file: entry.name, sha256: sha, bytes: (await fs.stat(dstInstaller)).size });
          checksumEntries.push({ file: entry.name, sha256: sha });
        }
      }
      nsisStatus = nsisBundles.length > 0 ? 'built' : 'completed_no_installer';
    } else {
      runCommand(cli.command, [...cli.prefixArgs, 'build', '--ci'], {
        cwd: TAURI_DIR,
        env: cargoEnv,
        label: 'tauri build',
      });
      nsisStatus = 'non_win32_built';
    }
  }

  if (bundleDeb) {
    let cli = resolveTauriCli(cargoEnv);
    if (!cli && !noInstallCli) {
      await installTauriCli(cargoEnv);
      cli = resolveTauriCli(cargoEnv);
    }
    if (!cli) {
      debStatus = 'skipped_cli_unavailable';
      console.warn('Skipping --bundle-deb: @tauri-apps/cli / cargo-tauri is not installed.');
    } else if (skipCargo && !binaryPresent) {
      debStatus = 'skipped_binary_missing';
      console.warn('Skipping --bundle-deb: --skip-cargo passed and target binary is missing.');
    } else if (process.platform === 'linux') {
      const resourceFileCount = await countFilesRecursive(releaseResourcesDir);
      const useArchiveExtract = resourceFileCount > DIRECT_NSIS_RESOURCE_FILE_LIMIT;
      debResourceMode = useArchiveExtract ? 'tar-xz-extract' : 'direct-bundle-resources';

      const bundleConfigPath = path.join(releaseDir, 'tauri-deb-bundle-config.json');
      const resourcesRawTarPath = path.join(releaseDir, 'resources.tar');
      const resourcesTarXzPath = path.join(releaseDir, 'resources.tar.xz');
      const resourcesTarGzPath = path.join(releaseDir, 'resources.tar.gz');

      let resourcesConfig;
      if (useArchiveExtract) {
        try {
          console.log(
            `DEB fallback (${resourceFileCount} resource files > ${DIRECT_NSIS_RESOURCE_FILE_LIMIT}): packing resources.tar.xz (LZMA2) for compact .deb bundling.`,
          );
          await packResourcesTarXz(releaseResourcesDir, resourcesTarXzPath);
          resourcesConfig = {
            [resourcesTarXzPath.replaceAll('\\', '/')]: 'resources.tar.xz',
          };
          debResourceMode = 'tar-xz-extract';
        } catch (err) {
          if (err?.message !== 'XZ_UNAVAILABLE') throw err;
          console.warn('xz not available; falling back to resources.tar.gz for .deb bundling.');
          await packResourcesTarGz(releaseResourcesDir, resourcesTarGzPath);
          resourcesConfig = {
            [resourcesTarGzPath.replaceAll('\\', '/')]: 'resources.tar.gz',
          };
          debResourceMode = 'tar-gz-extract';
        }
      } else {
        resourcesConfig = {
          [releaseResourcesDir.replaceAll('\\', '/') + '/']: 'resources/',
        };
      }

      const bundleConfig = {
        bundle: {
          resources: resourcesConfig,
          linux: {
            deb: {
              ...(releaseCliBinary
                ? { files: { '/usr/bin/gm': releaseCliBinary.replaceAll('\\', '/') } }
                : {}),
            },
          },
        },
      };
      await fs.writeFile(bundleConfigPath, JSON.stringify(bundleConfig, null, 2) + '\n', 'utf8');

      try {
        runCommand(
          cli.command,
          [...cli.prefixArgs, 'build', '--bundles', 'deb', '--ci', '--config', bundleConfigPath],
          {
            cwd: TAURI_DIR,
            env: cargoEnv,
            label: 'tauri build --bundles deb',
          },
        );
      } finally {
        await fs.rm(resourcesRawTarPath, { force: true }).catch(() => {});
        await fs.rm(resourcesTarXzPath, { force: true }).catch(() => {});
        await fs.rm(resourcesTarGzPath, { force: true }).catch(() => {});
      }

      const debDir = path.join(TAURI_DIR, 'target/release/bundle/deb');
      if (existsSync(debDir)) {
        for (const entry of await fs.readdir(debDir, { withFileTypes: true })) {
          if (!entry.isFile() || !/\.deb$/i.test(entry.name)) continue;
          const srcDeb = path.join(debDir, entry.name);
          const dstDeb = path.join(releaseDir, entry.name);
          await fs.copyFile(srcDeb, dstDeb);
          const sha = await sha256File(dstDeb);
          debBundles.push({ file: entry.name, sha256: sha, bytes: (await fs.stat(dstDeb)).size });
          checksumEntries.push({ file: entry.name, sha256: sha });
        }
      }
      debStatus = debBundles.length > 0 ? 'built' : 'completed_no_deb';
    } else {
      debStatus = 'skipped_non_linux';
    }
  }

  if (bundleDmg) {
    let cli = resolveTauriCli(cargoEnv);
    if (!cli && !noInstallCli) {
      await installTauriCli(cargoEnv);
      cli = resolveTauriCli(cargoEnv);
    }
    if (!cli) {
      dmgStatus = 'skipped_cli_unavailable';
      console.warn('Skipping --bundle-dmg: @tauri-apps/cli / cargo-tauri is not installed.');
    } else if (skipCargo && !binaryPresent) {
      dmgStatus = 'skipped_binary_missing';
      console.warn('Skipping --bundle-dmg: --skip-cargo passed and target binary is missing.');
    } else if (process.platform === 'darwin') {
      const bundleConfigPath = path.join(releaseDir, 'tauri-dmg-bundle-config.json');
      const bundleConfig = {
        bundle: {
          resources: {
            [releaseResourcesDir.replaceAll('\\', '/') + '/']: 'resources/',
            ...(releaseCliBinary ? { [releaseCliBinary.replaceAll('\\', '/')]: 'gm' } : {}),
          },
        },
      };
      await fs.writeFile(bundleConfigPath, JSON.stringify(bundleConfig, null, 2) + '\n', 'utf8');

      runCommand(
        cli.command,
        [
          ...cli.prefixArgs,
          'build',
          '--bundles',
          'app',
          ...(rustTarget ? ['--target', rustTarget] : []),
          '--ci',
          '--config',
          bundleConfigPath,
        ],
        {
          cwd: TAURI_DIR,
          env: cargoEnv,
          label: rustTarget ? `tauri build --bundles app --target ${rustTarget}` : 'tauri build --bundles app',
        },
      );

      // Package the DMG directly with hdiutil create to avoid bundle_dmg.sh DiskArbitration detach races.
      const tauriConf = JSON.parse(await fs.readFile(path.join(TAURI_DIR, 'tauri.conf.json'), 'utf8'));
      const productName = tauriConf.productName || 'GhostMetal';
      const appVersion = tauriConf.version || '0.0.0';
      const srcAppPath = path.join(cargoReleaseDir, 'bundle/macos', `${productName}.app`);
      if (!existsSync(srcAppPath)) {
        throw new Error(`TAURI_MACOS_APP_BUNDLE_MISSING: ${srcAppPath}`);
      }
      const dmgStageDir = path.join(releaseDir, 'dmg-stage');
      const dmgArch = targetArch === 'arm64' ? 'aarch64' : 'x64';
      const dmgFileName = `${productName}_${appVersion}_${dmgArch}.dmg`;
      const dstDmg = path.join(releaseDir, dmgFileName);
      try {
        await fs.rm(dmgStageDir, { recursive: true, force: true });
        await fs.mkdir(dmgStageDir, { recursive: true });
        runCommand('ditto', [srcAppPath, path.join(dmgStageDir, `${productName}.app`)], {
          cwd: releaseDir,
          env: cargoEnv,
          label: `ditto ${productName}.app into dmg-stage`,
        });
        await fs.symlink('/Applications', path.join(dmgStageDir, 'Applications'));
        runCommand(
          'hdiutil',
          ['create', '-volname', productName, '-srcfolder', dmgStageDir, '-ov', '-format', 'UDZO', dstDmg],
          {
            cwd: releaseDir,
            env: cargoEnv,
            label: `hdiutil create ${dmgFileName}`,
          },
        );
      } finally {
        await fs.rm(dmgStageDir, { recursive: true, force: true }).catch(() => {});
      }
      const sha = await sha256File(dstDmg);
      dmgBundles.push({ file: dmgFileName, sha256: sha, bytes: (await fs.stat(dstDmg)).size });
      checksumEntries.push({ file: dmgFileName, sha256: sha });
      dmgStatus = 'built';
    } else {
      dmgStatus = 'skipped_non_darwin';
    }
  }

  checksumEntries.sort((a, b) => a.file.localeCompare(b.file));
  const checksumPath = path.join(releaseDir, 'SHA256SUMS.txt');
  await fs.writeFile(
    checksumPath,
    checksumEntries.map((item) => `${item.sha256}  ${item.file}`).join('\n') + '\n',
    'utf8',
  );

  const receipt = {
    schema: 1,
    status: binaryPresent ? 'TAURI_PORTABLE_BUILT' : 'TAURI_PORTABLE_STAGED_SKIP_CARGO',
    carrier: 'tauri-v2',
    candidate,
    platform: process.platform,
    arch: targetArch,
    ...(rustTarget ? { hostArch: process.arch, rustTarget } : {}),
    binary: binaryPresent ? binaryName : null,
    binarySha256,
    binaryBytes,
    cliBinary: cliBinaryPresent ? cliBinaryName : null,
    cliBinarySha256,
    cliBinaryBytes,
    nodeBinary: nodeRel,
    nodeBinarySha256,
    ...(pythonBinarySha256 ? { pythonBinary: pythonRel, pythonBinarySha256 } : {}),
    stagingReceiptSha256,
    retiredElectronGates: RETIRED_ELECTRON_GATES,
    nsisStatus,
    ...(nsisResourceMode ? { nsisResourceMode } : {}),
    nsisBundles,
    debStatus,
    ...(debResourceMode ? { debResourceMode } : {}),
    debBundles,
    dmgStatus,
    dmgBundles,
    checksumsFile: 'SHA256SUMS.txt',
    builtAt: new Date().toISOString(),
    releaseQualified: false,
  };

  const receiptPath = path.join(releaseDir, 'tauri-build-receipt.json');
  await fs.writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8');

  const installerArtifacts = [...nsisBundles, ...debBundles, ...dmgBundles];
  if (installerArtifacts.length > 0) {
    const releaseReceipt = buildReleaseReceipt({
      candidate,
      platform: process.platform,
      arch: targetArch,
      artifacts: installerArtifacts,
      builtAt: receipt.builtAt,
    });
    if (releaseReceipt) {
      await fs.writeFile(path.join(releaseDir, 'build.json'), JSON.stringify(releaseReceipt, null, 2) + '\n', 'utf8');
    }
  }

  return { releaseDir, releaseResourcesDir, checksumPath, receiptPath, receipt };
}

async function runCli() {
  const { values } = parseArgs({
    options: {
      candidate: { type: 'string', default: 'tauri-p1-smoke' },
      'skip-stage': { type: 'boolean', default: false },
      'skip-cargo': { type: 'boolean', default: false },
      'bundle-nsis': { type: 'boolean', default: false },
      'bundle-deb': { type: 'boolean', default: false },
      'bundle-dmg': { type: 'boolean', default: false },
      'install-cli': { type: 'boolean', default: false },
      'no-install-cli': { type: 'boolean', default: false },
      'target-arch': { type: 'string' },
      'node-binary': { type: 'string' },
    },
    strict: true,
  });
  const result = await buildTauriRelease({
    candidate: values.candidate,
    skipStage: values['skip-stage'],
    skipCargo: values['skip-cargo'],
    bundleNsis: values['bundle-nsis'],
    bundleDeb: values['bundle-deb'],
    bundleDmg: values['bundle-dmg'],
    installCli: values['install-cli'],
    noInstallCli: values['no-install-cli'],
    targetArch: values['target-arch'] || process.arch,
    nodeBinary: values['node-binary'] || null,
  });
  console.log(JSON.stringify(result.receipt, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
