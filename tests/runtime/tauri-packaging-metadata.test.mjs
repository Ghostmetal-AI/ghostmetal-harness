import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isPosixExecutablePath } from '../../scripts/tauri/stage-resources.mjs';
import {
  buildReleaseReceipt,
  buildRetentionSafeNsisTemplate,
  buildTarHeaderBlock,
  copyTree,
  packResourcesTar,
  packResourcesTarGz,
  resolveReleaseTarget,
  resolveRustTarget,
} from '../../scripts/tauri/build.mjs';
import { assembleRelease } from '../../scripts/desktop/assemble-release.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('Cargo.toml and tauri.conf.json carry complete package metadata and deb config', async () => {
  const cargoToml = await fs.readFile(path.join(ROOT, 'src-tauri/Cargo.toml'), 'utf8');
  assert.match(cargoToml, /authors\s*=\s*\["GhostMetal <support@ghostmetal\.io>"\]/);
  assert.match(cargoToml, /homepage\s*=\s*"https:\/\/ghostmetal\.io"/);
  assert.match(cargoToml, /description\s*=\s*"GhostMetal Desktop - Private AI workspace and coding agent"/);

  const conf = JSON.parse(await fs.readFile(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
  assert.equal(conf.productName, 'GhostMetal');
  assert.equal(conf.mainBinaryName, 'ghostmetal-desktop');
  assert.equal(conf.bundle?.publisher, 'GhostMetal');
  assert.equal(conf.bundle?.homepage, 'https://ghostmetal.io');
  assert.equal(conf.bundle?.copyright, 'Copyright (c) 2026 GhostMetal');
  assert.equal(conf.bundle?.category, 'DeveloperTool');
  assert.ok((conf.bundle?.shortDescription || '').length > 10);
  assert.ok((conf.bundle?.longDescription || '').length > 20);
  assert.equal(conf.bundle?.linux?.deb?.section, 'devel');
  assert.equal(conf.bundle?.linux?.deb?.priority, 'optional');
  assert.equal(conf.bundle?.linux?.deb?.desktopTemplate, './linux/ghostmetal.desktop');
  assert.equal(conf.bundle?.linux?.deb?.postInstallScript, './linux/postinst.sh');
  assert.equal(conf.bundle?.linux?.deb?.preRemoveScript, './linux/prerm.sh');
  assert.equal(conf.bundle?.windows?.nsis?.installerIcon, './icons/icon.ico');
});

test('Linux .deb desktop template and maintainer scripts are LF-only, permission-safe, and preserve user data', async () => {
  const desktop = await fs.readFile(path.join(ROOT, 'src-tauri/linux/ghostmetal.desktop'), 'utf8');
  const postinst = await fs.readFile(path.join(ROOT, 'src-tauri/linux/postinst.sh'), 'utf8');
  const prerm = await fs.readFile(path.join(ROOT, 'src-tauri/linux/prerm.sh'), 'utf8');

  for (const [label, body] of [['ghostmetal.desktop', desktop], ['postinst.sh', postinst], ['prerm.sh', prerm]]) {
    assert.equal(body.includes('\r'), false, `${label} must be LF-only`);
  }

  assert.match(desktop, /^Exec=\/usr\/bin\/ghostmetal %U$/m);
  assert.match(desktop, /^Icon=ghostmetal-desktop$/m);
  assert.match(desktop, /^Type=Application$/m);

  assert.match(postinst, /ln -sf \/usr\/bin\/ghostmetal-desktop \/usr\/bin\/ghostmetal/);
  assert.match(postinst, /chmod -R a\+rX "\$LIB_DIR"/);
  assert.match(postinst, /chmod 0644 "\$DESKTOP_FILE"/);
  assert.match(postinst, /chmod 0755 \/usr\/bin\/gm/);
  assert.match(postinst, /tar -xJf "\$LIB_DIR\/resources\.tar\.xz" -C "\$LIB_DIR"/);
  assert.match(postinst, /tar -xzf "\$LIB_DIR\/resources\.tar\.gz" -C "\$LIB_DIR"/);

  assert.equal(/DSH_HOME|\/home\/|\.ghostmetal|\.local\/share/.test(postinst), false);
  assert.equal(/DSH_HOME|\/home\/|\.ghostmetal|\.local\/share|rm -rf "\$HOME/i.test(prerm), false);
});

test('isPosixExecutablePath and packResourcesTarGz preserve 0755 for dirs/executables and 0644 for normal files', async (t) => {
  assert.equal(isPosixExecutablePath('runtime/node/bin/node', 0o644), true);
  assert.equal(isPosixExecutablePath('runtime/node_modules/.bin/dsh', 0o644), true);
  assert.equal(isPosixExecutablePath('scripts/linux-session.sh', 0o644), true);
  assert.equal(isPosixExecutablePath('plugins/ghostmetal-account/index.js', 0o644), false);

  const dirHeader = buildTarHeaderBlock('resources/', { typeFlag: '5' });
  assert.equal(dirHeader.subarray(100, 108).toString('ascii'), '0000755\0');
  const execHeader = buildTarHeaderBlock('resources/runtime/node/bin/node', { executable: true });
  assert.equal(execHeader.subarray(100, 108).toString('ascii'), '0000755\0');
  const fileHeader = buildTarHeaderBlock('resources/plugins/index.js', { executable: false });
  assert.equal(fileHeader.subarray(100, 108).toString('ascii'), '0000644\0');

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-tar-mode-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const resDir = path.join(tmp, 'resources');
  await fs.mkdir(path.join(resDir, 'runtime/node/bin'), { recursive: true });
  await fs.mkdir(path.join(resDir, 'plugins'), { recursive: true });
  await fs.writeFile(path.join(resDir, 'runtime/node/bin/node'), '#!/bin/sh\n', 'utf8');
  await fs.writeFile(path.join(resDir, 'plugins/app.js'), 'export const ok = true;\n', 'utf8');

  const tarGzPath = path.join(tmp, 'resources.tar.gz');
  await packResourcesTarGz(resDir, tarGzPath);
  const tarBuf = zlib.gunzipSync(await fs.readFile(tarGzPath));

  const modes = new Map();
  let off = 0;
  while (off + 512 <= tarBuf.length) {
    const hdr = tarBuf.subarray(off, off + 512);
    if (hdr.every((b) => b === 0)) break;
    const name = hdr.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const mode = hdr.subarray(100, 108).toString('ascii').replace(/\0.*$/, '');
    const size = Number.parseInt(hdr.subarray(124, 136).toString('ascii').replace(/\0.*$/, ''), 8) || 0;
    modes.set(name, mode);
    off += 512 + Math.ceil(size / 512) * 512;
  }

  assert.equal(modes.get('resources/runtime/node/bin/node'), '0000755');
  assert.equal(modes.get('resources/plugins/app.js'), '0000644');

  const rawTarPath = path.join(tmp, 'resources.tar');
  await packResourcesTar(resDir, rawTarPath);
  const rawTarBuf = await fs.readFile(rawTarPath);
  const rawModes = new Map();
  let rawOff = 0;
  while (rawOff + 512 <= rawTarBuf.length) {
    const hdr = rawTarBuf.subarray(rawOff, rawOff + 512);
    if (hdr.every((b) => b === 0)) break;
    const name = hdr.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const mode = hdr.subarray(100, 108).toString('ascii').replace(/\0.*$/, '');
    const size = Number.parseInt(hdr.subarray(124, 136).toString('ascii').replace(/\0.*$/, ''), 8) || 0;
    rawModes.set(name, mode);
    rawOff += 512 + Math.ceil(size / 512) * 512;
  }
  assert.equal(rawModes.get('resources/runtime/node/bin/node'), '0000755');
  assert.equal(rawModes.get('resources/plugins/app.js'), '0000644');
});

test('GitHub preview workflow builds Linux --bundle-deb and macOS --bundle-dmg and enforces deb permission check', async () => {
  const wf = await fs.readFile(path.join(ROOT, '.github/workflows/tauri-preview.yml'), 'utf8');
  assert.match(wf, /--bundle-deb --install-cli/);
  assert.match(wf, /--bundle-dmg --install-cli/);
  assert.match(wf, /dpkg-deb -I "\$DEB_FILE"/);
  assert.match(wf, /dpkg-deb -c "\$DEB_FILE"/);
  assert.match(wf, /drwx------/);
});

test('desktop-alpha-release workflow targets Tauri v2 across Windows, Linux, and macOS without Electron', async () => {
  const wf = await fs.readFile(path.join(ROOT, '.github/workflows/desktop-alpha-release.yml'), 'utf8');
  assert.match(wf, /scripts\/tauri\/build\.mjs/);
  assert.match(wf, /--bundle-nsis/);
  assert.match(wf, /--bundle-deb/);
  assert.match(wf, /--bundle-dmg/);
  assert.match(wf, /\*-setup\.exe/);
  assert.match(wf, /scripts\/desktop\/assemble-release\.mjs/);
  assert.doesNotMatch(wf, /scripts\/desktop\/ci\.mjs/);
  assert.doesNotMatch(wf, /packaging\/electron-candidate/);
});

test('buildReleaseReceipt produces canonical build.json accepted by assembleRelease for all platforms', async (t) => {
  assert.equal(resolveReleaseTarget('win32', 'x64'), 'win-x64');
  assert.equal(resolveReleaseTarget('linux', 'x64'), 'linux-x64');
  assert.equal(resolveReleaseTarget('darwin', 'arm64'), 'mac-arm64');
  assert.equal(resolveReleaseTarget('darwin', 'x64'), 'mac-x64');
  assert.equal(resolveReleaseTarget('freebsd', 'x64'), null);
  assert.equal(resolveRustTarget('darwin', 'x64', 'x64'), null);
  assert.equal(resolveRustTarget('darwin', 'arm64', 'arm64'), null);
  assert.equal(resolveRustTarget('darwin', 'arm64', 'x64'), 'aarch64-apple-darwin');
  assert.equal(resolveRustTarget('darwin', 'x64', 'arm64'), 'x86_64-apple-darwin');
  assert.throws(() => resolveRustTarget('linux', 'arm64', 'x64'), /UNSUPPORTED_CROSS_TARGET/);
  assert.throws(() => resolveRustTarget('win32', 'arm64', 'x64'), /UNSUPPORTED_CROSS_TARGET/);

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-tauri-assemble-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const inputDir = path.join(tmp, 'in');
  const outputDir = path.join(tmp, 'out');

  const cases = [
    { dir: 'win-x64', platform: 'win32', arch: 'x64', file: 'GhostMetal_0.2.2-alpha.8_x64-setup.exe', content: 'WIN_TAURI_' },
    { dir: 'linux-x64', platform: 'linux', arch: 'x64', file: 'GhostMetal_0.2.2-alpha.8_amd64.deb', content: 'DEB_TAURI_' },
    { dir: 'mac-arm64', platform: 'darwin', arch: 'arm64', file: 'GhostMetal_0.2.2-alpha.8_aarch64.dmg', content: 'DMG_ARM_' },
    { dir: 'mac-x64', platform: 'darwin', arch: 'x64', file: 'GhostMetal_0.2.2-alpha.8_x64.dmg', content: 'DMG_X64_' },
  ];

  const { createHash } = await import('node:crypto');
  for (const item of cases) {
    const dirPath = path.join(inputDir, item.dir);
    await fs.mkdir(dirPath, { recursive: true });
    const bytes = Buffer.from(item.content.repeat(200));
    await fs.writeFile(path.join(dirPath, item.file), bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const receipt = buildReleaseReceipt({
      candidate: `rel-${item.dir}`,
      platform: item.platform,
      arch: item.arch,
      artifacts: [{ file: item.file, sha256, bytes: bytes.length }],
      builtAt: '2026-12-21T12:00:00.000Z',
    });
    assert.ok(receipt);
    await fs.writeFile(path.join(dirPath, 'build.json'), JSON.stringify(receipt, null, 2));
  }

  const res = await assembleRelease({
    inputDir,
    outputDir,
    tag: 'v0.2.2-alpha.8',
    repository: 'Ghostmetal-AI/ghostmetal-harness',
    commit: 'abc1234',
    requireTargets: ['win-x64', 'linux-x64', 'mac-arm64', 'mac-x64'],
  });
  assert.equal(res.status, 'RELEASE_ASSEMBLED');
  assert.equal(res.assetCount, 4);

  const sums = await fs.readFile(path.join(outputDir, 'SHA256SUMS.txt'), 'utf8');
  assert.equal(sums.trim().split('\n').length, 4);
  for (const expected of [
    'GhostMetal-Alpha-win-x64-setup.exe',
    'GhostMetal-Alpha-linux-amd64.deb',
    'GhostMetal-Alpha-mac-arm64.dmg',
    'GhostMetal-Alpha-mac-x64.dmg',
  ]) {
    assert.ok(sums.includes(expected), `SHA256SUMS.txt missing ${expected}`);
  }

  const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'release-manifest.json'), 'utf8'));
  assert.equal(manifest.tag, 'v0.2.2-alpha.8');
  assert.equal(manifest.assets.length, 4);
});

test('esm-resolve-hook resolves bare ESM imports from isolated installed resources layout', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-esm-hook-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));

  const pluginDir = path.join(tmp, 'resources/plugins/test-plugin');
  const pkgDir = path.join(tmp, 'resources/runtime/node_modules/synthetic-zod-like');
  await fs.mkdir(pluginDir, { recursive: true });
  await fs.mkdir(pkgDir, { recursive: true });

  await fs.writeFile(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({ name: 'synthetic-zod-like', version: '1.0.0', type: 'module', exports: './index.js' }),
    'utf8',
  );
  await fs.writeFile(path.join(pkgDir, 'index.js'), 'export const marker = "resolved-via-hook";\n', 'utf8');
  const pluginEntry = path.join(pluginDir, 'index.mjs');
  await fs.writeFile(
    pluginEntry,
    'import { marker } from "synthetic-zod-like";\nconsole.log(marker);\n',
    'utf8',
  );

  // Without hook, isolated installed layout must fail with ERR_MODULE_NOT_FOUND.
  const withoutHook = spawnSync(process.execPath, [pluginEntry], {
    cwd: tmp,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, NODE_PATH: path.join(tmp, 'resources/runtime/node_modules') },
  });
  assert.notEqual(withoutHook.status, 0);
  assert.match(withoutHook.stderr, /ERR_MODULE_NOT_FOUND/);

  // With hook, bare ESM import resolves cleanly from GM_RUNTIME_NODE_MODULES.
  const hookUrl = pathToFileURL(path.join(ROOT, 'scripts/tauri/esm-resolve-hook.mjs')).href;
  const withHook = spawnSync(process.execPath, ['--import', hookUrl, pluginEntry], {
    cwd: tmp,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      GM_RUNTIME_NODE_MODULES: path.join(tmp, 'resources/runtime/node_modules'),
    },
  });
  assert.equal(withHook.status, 0, withHook.stderr);
  assert.equal(withHook.stdout.trim(), 'resolved-via-hook');
});

test('custom dark GhostMetal NSIS assets, rasterizer, and template preserve retention contract', async () => {
  for (const asset of ['brand-dark.png', 'brand-dark-2x.png', 'header-dark.png', 'uninstaller-sidebar.png']) {
    const st = await fs.stat(path.join(ROOT, 'src-tauri/nsis/assets', asset));
    assert.ok(st.size > 100, `${asset} must be non-empty`);
  }
  const raster = await fs.readFile(path.join(ROOT, 'scripts/tauri/nsis-raster.ps1'), 'utf8');
  assert.match(raster, /brand-dark/);
  assert.match(raster, /uninstaller-sidebar/);

  const template = buildRetentionSafeNsisTemplate({
    useArchiveExtract: true,
    nsisAssetsDir: 'C:/tmp/nsis-assets',
  });
  assert.match(template, /DwmSetWindowAttribute/);
  assert.match(template, /AutoCloseWindow true/);
  assert.match(template, /SetAutoClose true/);
  assert.match(template, /StrCpy \$GmTmpHwnd/);
  assert.match(template, /uxtheme::SetWindowTheme/);
  assert.match(template, /SendMessage \$GmInstBar 0x2001 0/);
  assert.match(template, /SendMessage \$GmInstBar 0x0409 0/);
  assert.match(template, /SendMessage \$HWNDPARENT 0x0408 1 0/);
  assert.match(template, /Page custom GmPageWelcome GmPageWelcomeLeave/);
  assert.match(template, /Page custom GmPageFinish GmPageFinishLeave/);
  assert.match(template, /Function GmDrawBrand/);
  assert.match(template, /nsis_tauri_utils::RunAsUser/);
  assert.match(template, /preserve DSH_HOME user data/);
});

test('copyTree copies directory contents into destination without double-nesting', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-copy-tree-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const src = path.join(tmp, 'src/runtime');
  const dst = path.join(tmp, 'dst/runtime');
  await fs.mkdir(path.join(src, 'nested'), { recursive: true });
  await fs.writeFile(path.join(src, 'nested/file.txt'), 'flat-copy-ok', 'utf8');

  await copyTree(src, dst);

  const copied = await fs.readFile(path.join(dst, 'nested/file.txt'), 'utf8');
  assert.equal(copied, 'flat-copy-ok');
  await assert.rejects(() => fs.stat(path.join(dst, 'runtime')));
});

test('NSIS hooks.nsh uses backtick quoting and valid PowerShell preinstall/PATH commands', async () => {
  const hooks = await fs.readFile(path.join(ROOT, 'src-tauri/nsis/hooks.nsh'), 'utf8');
  assert.equal(hooks.includes("''"), false, 'hooks.nsh must not use doubled single quotes inside NSIS strings');
  assert.equal(/\bRMDir\b/i.test(hooks), false, 'hooks.nsh must never contain RMDir');
  assert.equal(/--delete-app-data|\/DELETEAPPDATA|deleteAppDataOnUninstall/i.test(hooks), false, 'hooks.nsh must never expose data deletion flags');
  assert.match(hooks, /Abort "Legacy GhostMetal is still running\."/);
  const matches = [...hooks.matchAll(/nsExec::ExecToLog `([^`]+)`/g)];
  assert.equal(matches.length, 3, 'Expected PREINSTALL, POSTINSTALL, and POSTUNINSTALL backtick-quoted nsExec::ExecToLog hooks');
  matches.forEach(([, rawLine], index) => {
    const cmdMatch = /-Command "([^"]+)"/.exec(rawLine);
    assert.ok(cmdMatch, `Missing -Command payload in: ${rawLine}`);
    const psScript = cmdMatch[1].replaceAll('$$', '$').replaceAll('$INSTDIR', 'C:\\Test Dir\\GhostMetal');
    if (index === 0) {
      assert.match(psScript, /HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\\*/);
      assert.match(psScript, /ghostmetal-desktop\.exe/);
      assert.match(psScript, /Uninstall GhostMetal\.exe/);
      assert.match(psScript, /resources\\app\.asar/);
      assert.match(psScript, /Get-Process -Name 'GhostMetal'/);
      assert.match(psScript, /exit 42/);
      assert.match(psScript, /\/S/);
      assert.match(psScript, /Test-Path -LiteralPath \$uninstExe/);
    } else {
      assert.match(psScript, /GetEnvironmentVariable\('Path', 'User'\)/);
      assert.match(psScript, /SetEnvironmentVariable\('Path',/);
    }
    if (process.platform === 'win32') {
      const check = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:GM_PS_CHECK, [ref]$null, [ref]$errors); if ($errors -and $errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`,
        ],
        {
          encoding: 'utf8',
          windowsHide: true,
          env: { ...process.env, GM_PS_CHECK: psScript },
        },
      );
      assert.equal(check.status, 0, `PowerShell parse failed: ${check.stderr || check.stdout}`);
    }
  });
});
