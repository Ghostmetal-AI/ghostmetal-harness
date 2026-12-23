import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { MemoryStore } from '../../plugins/ghostmetal-memory/store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MEMORY_APPLICATION_ID = 1196240205;
const EXPECTED_RETIRED_GATES = Object.freeze({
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

function sha256Bytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function roundMb(bytes) {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

async function verifyArtifactAndOverlayIntegrity(releaseDir, resourcesDir) {
  const checksumPath = path.join(releaseDir, 'SHA256SUMS.txt');
  const receiptPath = path.join(releaseDir, 'tauri-build-receipt.json');
  const stagingReceiptPath = path.join(resourcesDir, 'tauri-staging-receipt.json');

  const checksumMap = new Map();
  const checksumText = await fs.readFile(checksumPath, 'utf8');
  for (const rawLine of checksumText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-f0-9]{64})\s+(.+)$/i.exec(line);
    if (!match) {
      throw new Error(`INVALID_CHECKSUM_LINE: ${line}`);
    }
    checksumMap.set(match[2].replaceAll('\\', '/'), match[1].toLowerCase());
  }

  const checksumChecks = [];
  for (const [relFile, expectedHash] of checksumMap.entries()) {
    const full = path.resolve(releaseDir, relFile);
    const rel = path.relative(releaseDir, full);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      throw new Error(`CHECKSUM_PATH_OUTSIDE_RELEASE: ${relFile}`);
    }
    const stat = await fs.lstat(full);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`CHECKSUM_TARGET_NOT_REGULAR_FILE: ${relFile}`);
    }
    const actualHash = await sha256File(full);
    if (actualHash !== expectedHash) {
      throw new Error(`CHECKSUM_MISMATCH: ${relFile} (${actualHash} !== ${expectedHash})`);
    }
    checksumChecks.push({ file: relFile, sha256: actualHash, verified: true });
  }

  const requiredChecksumFiles = [
    'ghostmetal-desktop.exe',
    'gm.exe',
    'resources/runtime/node/node.exe',
    'resources/scripts/tauri/sidecar-entry.mjs',
    'resources/scripts/tauri/cli-entry.mjs',
    'resources/scripts/tauri/cli-bridge-plugin.mjs',
    'resources/scripts/tauri/esm-resolve-hook.mjs',
    'resources/scripts/tauri/fast-realpath.mjs',
    'resources/scripts/tauri/boot-prefetch.mjs',
    'resources/scripts/tauri/boot-files.json',
  ];
  for (const reqFile of requiredChecksumFiles) {
    if (!checksumMap.has(reqFile)) {
      throw new Error(`REQUIRED_CHECKSUM_MISSING: ${reqFile}`);
    }
  }

  const nsisInstallers = [];
  for (const entry of await fs.readdir(releaseDir, { withFileTypes: true })) {
    const lowerName = entry.name.toLowerCase();
    if (entry.isFile() && /\.exe$/i.test(entry.name) && lowerName !== 'ghostmetal-desktop.exe' && lowerName !== 'gm.exe') {
      const inSums = checksumMap.has(entry.name);
      const actualHash = await sha256File(path.join(releaseDir, entry.name));
      nsisInstallers.push({
        file: entry.name,
        sha256: actualHash,
        bytes: (await fs.stat(path.join(releaseDir, entry.name))).size,
        inSha256Sums: inSums,
      });
      if (!inSums) {
        throw new Error(`NSIS_INSTALLER_MISSING_FROM_SHA256SUMS: ${entry.name}`);
      }
    }
  }

  let resourceFileCount = 0;
  let asarCount = 0;
  let pycCount = 0;
  let symlinkCount = 0;
  const nodePtyPaths = [];

  async function walkResources(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(resourcesDir, full).replaceAll('\\', '/');
      if (entry.isSymbolicLink()) {
        symlinkCount++;
        continue;
      }
      if (/\.asar(?:\.unpacked)?$/i.test(entry.name)) {
        asarCount++;
      }
      if (entry.isDirectory()) {
        if (entry.name === '__pycache__') {
          pycCount++;
        }
        if (entry.name === 'node-pty' && rel.includes('node_modules/')) {
          nodePtyPaths.push(rel);
        }
        await walkResources(full);
      } else if (entry.isFile()) {
        resourceFileCount++;
        if (/\.(?:pyc|pyo)$/i.test(entry.name)) {
          pycCount++;
        }
      }
    }
  }
  await walkResources(resourcesDir);

  const overlayManifest = JSON.parse(await fs.readFile(path.join(ROOT, 'patches/runtime-overlay.json'), 'utf8'));
  const verifiedOverlayFiles = [];
  for (const pkg of overlayManifest.packages) {
    const pkgDir = path.join(resourcesDir, 'runtime/node_modules', pkg.name);
    const pkgJson = JSON.parse(await fs.readFile(path.join(pkgDir, 'package.json'), 'utf8'));
    if (pkgJson.name !== pkg.name || pkgJson.version !== pkg.version) {
      throw new Error(`OVERLAY_PACKAGE_VERSION_MISMATCH: ${pkg.name}`);
    }
    for (const fileEntry of pkg.files) {
      const filePath = path.join(pkgDir, fileEntry.path);
      const stat = await fs.lstat(filePath);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error(`OVERLAY_FILE_INVALID: ${pkg.name}/${fileEntry.path}`);
      }
      const actualSha = await sha256File(filePath);
      if (actualSha !== fileEntry.afterSha256) {
        throw new Error(`OVERLAY_HASH_MISMATCH: ${pkg.name}/${fileEntry.path}`);
      }
      verifiedOverlayFiles.push({
        package: pkg.name,
        path: fileEntry.path,
        sha256: actualSha,
      });
    }
  }

  const buildReceipt = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
  const stagingReceipt = existsSync(stagingReceiptPath)
    ? JSON.parse(await fs.readFile(stagingReceiptPath, 'utf8'))
    : null;

  const retiredMatchBuild = JSON.stringify(buildReceipt.retiredElectronGates) === JSON.stringify(EXPECTED_RETIRED_GATES);
  const retiredMatchStaging = !stagingReceipt
    || JSON.stringify(stagingReceipt.retiredElectronGates) === JSON.stringify(EXPECTED_RETIRED_GATES);

  const asarPresent = asarCount > 0;
  const nodePtyAbsent = nodePtyPaths.length === 0;
  const overlayOk = overlayManifest.packages.length === 15 && verifiedOverlayFiles.length === 20;

  const passed = checksumChecks.length >= requiredChecksumFiles.length
    && !asarPresent
    && pycCount === 0
    && symlinkCount === 0
    && nodePtyAbsent
    && overlayOk
    && retiredMatchBuild
    && retiredMatchStaging;

  return {
    passed,
    checksumsVerified: checksumChecks.length,
    nsisInstallers,
    resourceFileCount,
    asarPresent,
    pycCount,
    symlinkCount,
    nodePtyAbsent,
    nodePtyPaths,
    overlayPackages: overlayManifest.packages.length,
    overlayFiles: verifiedOverlayFiles.length,
    retiredElectronGates: buildReceipt.retiredElectronGates ?? null,
    retiredGatesRecorded: retiredMatchBuild && retiredMatchStaging,
  };
}

async function verifyNsisRetentionPolicy(releaseDir) {
  const hooksPath = path.join(ROOT, 'src-tauri/nsis/hooks.nsh');
  const tauriConfPath = path.join(ROOT, 'src-tauri/tauri.conf.json');
  const retentionPolicyPath = path.join(ROOT, 'packaging/installer-retention.json');
  const generatedTemplatePath = path.join(releaseDir, 'installer-template.nsi');

  const hooksText = await fs.readFile(hooksPath, 'utf8');
  const tauriConf = JSON.parse(await fs.readFile(tauriConfPath, 'utf8'));
  const retentionPolicy = JSON.parse(await fs.readFile(retentionPolicyPath, 'utf8'));

  const referencesRetentionGuard = /GhostMetal/i.test(hooksText)
    && /\.ghostmetal/i.test(hooksText)
    && /DSH_HOME/.test(hooksText)
    && /NSIS_HOOK_PREUNINSTALL/.test(hooksText)
    && /NSIS_HOOK_POSTUNINSTALL/.test(hooksText);

  const hooksHasRmDir = /\bRMDir\b/i.test(hooksText);
  const hooksHasDeleteFlag = /--delete-app-data|\/DELETEAPPDATA|deleteAppDataOnUninstall/i.test(hooksText);
  const confInstallerHooks = tauriConf?.bundle?.windows?.nsis?.installerHooks ?? null;
  const confHasDeleteFlag = /--delete-app-data|\/DELETEAPPDATA|deleteAppDataOnUninstall/i.test(JSON.stringify(tauriConf));

  let templateSafe = true;
  let templateChecked = false;
  if (existsSync(generatedTemplatePath)) {
    templateChecked = true;
    const tplText = await fs.readFile(generatedTemplatePath, 'utf8');
    const badRmDir = /RMDir\s+\/r[^\r\n]*(?:DSH_HOME|\$LOCALAPPDATA|\$APPDATA|\$PROFILE|\.ghostmetal)/i.test(tplText);
    const hasDeleteAppData = /\/DELETEAPPDATA|DeleteAppDataCheckboxState/i.test(tplText);
    templateSafe = !badRmDir && !hasDeleteAppData;
  }

  const policyOk = retentionPolicy?.deleteAppDataOnUninstall === false
    && retentionPolicy?.dataDeletionChoiceAdded === false;

  const passed = referencesRetentionGuard
    && !hooksHasRmDir
    && !hooksHasDeleteFlag
    && confInstallerHooks === './nsis/hooks.nsh'
    && !confHasDeleteFlag
    && policyOk
    && templateSafe;

  return {
    passed,
    hooksPath: 'src-tauri/nsis/hooks.nsh',
    referencesRetentionGuard,
    hooksHasRmDir,
    hooksHasDeleteFlag,
    confInstallerHooks,
    confHasDeleteFlag,
    policyDeleteAppDataOnUninstall: retentionPolicy?.deleteAppDataOnUninstall ?? null,
    policyDataDeletionChoiceAdded: retentionPolicy?.dataDeletionChoiceAdded ?? null,
    templateChecked,
    templateSafe,
  };
}

function buildIsolatedEnv(tmpRoot, dshHome, resourcesDir) {
  const osHome = path.join(tmpRoot, 'os-home');
  const appData = path.join(osHome, 'AppData', 'Roaming');
  const localAppData = path.join(osHome, 'AppData', 'Local');
  const tempDir = path.join(tmpRoot, 'tmp');
  const webview2Dir = path.join(localAppData, 'GhostMetal.WebView2');
  const xdgData = path.join(osHome, 'data');
  const xdgConfig = path.join(osHome, 'config');
  const xdgCache = path.join(osHome, 'cache');

  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/(?:API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(key)) {
      delete env[key];
    }
  }
  Object.assign(env, {
    DSH_HOME: dshHome,
    GM_STATE_DIR: dshHome,
    GM_RESOURCES_DIR: resourcesDir,
    GM_DESKTOP_RUNTIME: 'tauri',
    DSH_TELEMETRY_DISABLED: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    HOME: osHome,
    USERPROFILE: osHome,
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    WEBVIEW2_USER_DATA_FOLDER: webview2Dir,
    XDG_DATA_HOME: xdgData,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_CACHE_HOME: xdgCache,
    TEMP: tempDir,
    TMP: tempDir,
    TMPDIR: tempDir,
  });

  return {
    env,
    dirs: [dshHome, osHome, appData, localAppData, tempDir, webview2Dir, xdgData, xdgConfig, xdgCache],
  };
}

const WIN32_CYCLE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class GmWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    public static IntPtr FindMain(int targetPid, string titleContains) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((hWnd, lParam) => {
            uint winPid = 0;
            GetWindowThreadProcessId(hWnd, out winPid);
            if ((int)winPid != targetPid) return true;
            if (!IsWindowVisible(hWnd)) return true;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString();
            if (title.IndexOf(titleContains, StringComparison.OrdinalIgnoreCase) >= 0) {
                found = hWnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
"@

$exePath = $env:GM_QUAL_EXE
$expectedNode = [System.IO.Path]::GetFullPath($env:GM_QUAL_NODE)
$dshHome = [System.IO.Path]::GetFullPath($env:DSH_HOME)
$webviewDir = $env:WEBVIEW2_USER_DATA_FOLDER
$stdoutLog = $env:GM_QUAL_STDOUT
$stderrLog = $env:GM_QUAL_STDERR
$launchTimeoutMs = [int]$env:GM_QUAL_LAUNCH_TIMEOUT_MS
$closeTimeoutMs = [int]$env:GM_QUAL_CLOSE_TIMEOUT_MS
$WM_CLOSE = 0x0010

function Get-TreeSnapshot([int]$rootPid, [string]$webviewFolder) {
    $all = @(Get-CimInstance Win32_Process)
    $byParent = @{}
    $byPid = @{}
    foreach ($p in $all) {
        $procId = [int]$p.ProcessId
        $parentId = [int]$p.ParentProcessId
        $byPid[$procId] = $p
        if (-not $byParent.ContainsKey($parentId)) {
            $byParent[$parentId] = New-Object System.Collections.Generic.List[int]
        }
        $byParent[$parentId].Add($procId)
    }

    $visited = New-Object System.Collections.Generic.HashSet[int]
    $queue = New-Object System.Collections.Generic.Queue[int]
    if ($byPid.ContainsKey($rootPid)) {
        [void]$visited.Add($rootPid)
        $queue.Enqueue($rootPid)
    }
    while ($queue.Count -gt 0) {
        $curr = $queue.Dequeue()
        if ($byParent.ContainsKey($curr)) {
            foreach ($childPid in $byParent[$curr]) {
                if ($visited.Add($childPid)) {
                    $queue.Enqueue($childPid)
                }
            }
        }
    }

    if ($webviewFolder) {
        foreach ($p in $all) {
            if ($p.Name -ieq 'msedgewebview2.exe' -and $p.CommandLine -and $p.CommandLine.IndexOf($webviewFolder, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
                $wvPid = [int]$p.ProcessId
                if ($visited.Add($wvPid)) {
                    $queue.Enqueue($wvPid)
                    while ($queue.Count -gt 0) {
                        $curr = $queue.Dequeue()
                        if ($byParent.ContainsKey($curr)) {
                            foreach ($childPid in $byParent[$curr]) {
                                if ($visited.Add($childPid)) {
                                    $queue.Enqueue($childPid)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    $rows = @()
    foreach ($procId in $visited) {
        if ($byPid.ContainsKey($procId)) {
            $rows += $byPid[$procId]
        }
    }
    return $rows
}

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $exePath
$psi.WorkingDirectory = [System.IO.Path]::GetDirectoryName($exePath)
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true

$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi

$stdoutBuilder = New-Object System.Text.StringBuilder
$stderrBuilder = New-Object System.Text.StringBuilder
$stdoutEvt = Register-ObjectEvent -InputObject $proc -EventName OutputDataReceived -Action {
    if ($EventArgs.Data -ne $null) { [void]$Event.MessageData.AppendLine($EventArgs.Data) }
} -MessageData $stdoutBuilder
$stderrEvt = Register-ObjectEvent -InputObject $proc -EventName ErrorDataReceived -Action {
    if ($EventArgs.Data -ne $null) { [void]$Event.MessageData.AppendLine($EventArgs.Data) }
} -MessageData $stderrBuilder

$trackedPids = New-Object System.Collections.Generic.HashSet[int]
$hwnd = [IntPtr]::Zero
$hwndReadyMs = $null
$startMs = $null
$closeMs = $null
$cleanExit = $false
$exitCode = $null
$sidecarPid = $null
$dshPid = $null
$bundledNodeVerified = $false
$ramRows = @()
$leftoverDesktopCount = 0
$leftoverNodeCount = 0
$failureReason = $null

try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    [void]$proc.Start()
    $proc.BeginOutputReadLine()
    $proc.BeginErrorReadLine()
    [void]$trackedPids.Add($proc.Id)

    while ($sw.ElapsedMilliseconds -lt $launchTimeoutMs) {
        if ($proc.HasExited) {
            $failureReason = "Process exited early during startup with code $($proc.ExitCode)"
            break
        }

        if ($hwnd -eq [IntPtr]::Zero) {
            $candidateHwnd = [GmWin32]::FindMain($proc.Id, "GhostMetal")
            if ($candidateHwnd -eq [IntPtr]::Zero -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
                $proc.Refresh()
                if ($proc.MainWindowTitle -like '*GhostMetal*') {
                    $candidateHwnd = $proc.MainWindowHandle
                }
            }
            if ($candidateHwnd -ne [IntPtr]::Zero) {
                $hwnd = $candidateHwnd
                $hwndReadyMs = [int]$sw.ElapsedMilliseconds
            }
        }

        $tree = Get-TreeSnapshot -rootPid $proc.Id -webviewFolder $webviewDir
        foreach ($row in $tree) {
            [void]$trackedPids.Add([int]$row.ProcessId)
        }

        $sidecarProc = $tree | Where-Object {
            $_.Name -ieq 'node.exe' -and $_.CommandLine -and $_.CommandLine -like '*sidecar-entry.mjs*'
        } | Select-Object -First 1

        $dshProc = $tree | Where-Object {
            $_.Name -ieq 'node.exe' -and $_.CommandLine -and $_.CommandLine -like '*dsh*' -and $_.CommandLine -like '*bin.js*'
        } | Select-Object -First 1

        if ($hwnd -ne [IntPtr]::Zero -and $sidecarProc -and $dshProc) {
            $startMs = [int]$sw.ElapsedMilliseconds
            $sidecarPid = [int]$sidecarProc.ProcessId
            $dshPid = [int]$dshProc.ProcessId
            $sidecarExe = if ($sidecarProc.ExecutablePath) { [System.IO.Path]::GetFullPath($sidecarProc.ExecutablePath) } else { '' }
            $dshExe = if ($dshProc.ExecutablePath) { [System.IO.Path]::GetFullPath($dshProc.ExecutablePath) } else { '' }
            $bundledNodeVerified = ($sidecarExe -ieq $expectedNode) -and ($dshExe -ieq $expectedNode)
            break
        }

        Start-Sleep -Milliseconds 50
    }

    if ($startMs -eq $null -and -not $failureReason) {
        $failureReason = "Timed out after $launchTimeoutMs ms waiting for GhostMetal HWND + bundled node.exe + dsh child"
    }

    if ($startMs -ne $null) {
        # Allow WebView2 renderer/GPU and dsh UI boot to settle before sampling RAM.
        $settleDeadline = $sw.ElapsedMilliseconds + 1500
        while ($sw.ElapsedMilliseconds -lt $settleDeadline) {
            $tree = Get-TreeSnapshot -rootPid $proc.Id -webviewFolder $webviewDir
            if (@($tree | Where-Object { $_.Name -ieq 'msedgewebview2.exe' }).Count -ge 2) {
                Start-Sleep -Milliseconds 350
                break
            }
            Start-Sleep -Milliseconds 100
        }

        $finalTree = Get-TreeSnapshot -rootPid $proc.Id -webviewFolder $webviewDir
        foreach ($row in $finalTree) {
            [void]$trackedPids.Add([int]$row.ProcessId)
            $liveProc = Get-Process -Id ([int]$row.ProcessId) -ErrorAction SilentlyContinue
            $wsBytes = if ($liveProc) { [int64]$liveProc.WorkingSet64 } else { [int64]$row.WorkingSetSize }
            $pmBytes = if ($liveProc) { [int64]$liveProc.PrivateMemorySize64 } else { [int64]$row.PrivatePageCount }
            $ramRows += [pscustomobject]@{
                pid = [int]$row.ProcessId
                name = [string]$row.Name
                workingSetBytes = $wsBytes
                privateMemoryBytes = $pmBytes
            }
        }

        $closeSw = [System.Diagnostics.Stopwatch]::StartNew()
        [void][GmWin32]::PostMessage($hwnd, $WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)

        while ($closeSw.ElapsedMilliseconds -lt $closeTimeoutMs) {
            $desktopAlive = -not $proc.HasExited
            $remainingTree = Get-TreeSnapshot -rootPid $proc.Id -webviewFolder $webviewDir
            $nodeRemaining = @($remainingTree | Where-Object { $_.Name -ieq 'node.exe' })
            $trackedNodesAlive = @(
                Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
                    $trackedPids.Contains([int]$_.ProcessId) -or
                    ($_.CommandLine -and $_.CommandLine.IndexOf($dshHome, [StringComparison]::OrdinalIgnoreCase) -ge 0)
                }
            )
            if (-not $desktopAlive -and $nodeRemaining.Count -eq 0 -and $trackedNodesAlive.Count -eq 0) {
                $closeMs = [int]$closeSw.ElapsedMilliseconds
                $cleanExit = $true
                break
            }
            Start-Sleep -Milliseconds 50
        }

        if (-not $cleanExit) {
            $closeMs = [int]$closeSw.ElapsedMilliseconds
        }
        if ($proc.HasExited) {
            $exitCode = [int]$proc.ExitCode
        }
    }
} finally {
    # Ensure zero leaked processes from this qualification launch cycle.
    if (-not $proc.HasExited) {
        try { $proc.Kill() } catch {}
        try { $proc.WaitForExit(2000) | Out-Null } catch {}
    }

    $afterAll = @(Get-CimInstance Win32_Process)
    $leftoverDesktop = @($afterAll | Where-Object {
        $_.Name -ieq 'ghostmetal-desktop.exe' -and (
            $trackedPids.Contains([int]$_.ProcessId) -or
            ($_.ExecutablePath -and ([System.IO.Path]::GetFullPath($_.ExecutablePath) -ieq [System.IO.Path]::GetFullPath($exePath)))
        )
    })
    $leftoverNode = @($afterAll | Where-Object {
        $_.Name -ieq 'node.exe' -and (
            $trackedPids.Contains([int]$_.ProcessId) -or
            ($_.ExecutablePath -and ([System.IO.Path]::GetFullPath($_.ExecutablePath) -ieq $expectedNode)) -or
            ($_.CommandLine -and $_.CommandLine.IndexOf($dshHome, [StringComparison]::OrdinalIgnoreCase) -ge 0)
        )
    })
    $leftoverDesktopCount = $leftoverDesktop.Count
    $leftoverNodeCount = $leftoverNode.Count

    foreach ($p in @($leftoverDesktop + $leftoverNode)) {
        try { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction SilentlyContinue } catch {}
    }
    foreach ($p in @($afterAll | Where-Object {
        $_.Name -ieq 'msedgewebview2.exe' -and $webviewDir -and $_.CommandLine -and $_.CommandLine.IndexOf($webviewDir, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })) {
        try { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction SilentlyContinue } catch {}
    }

    Unregister-Event -SourceIdentifier $stdoutEvt.Name -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier $stderrEvt.Name -ErrorAction SilentlyContinue
    [System.IO.File]::WriteAllText($stdoutLog, $stdoutBuilder.ToString(), [System.Text.Encoding]::UTF8)
    [System.IO.File]::WriteAllText($stderrLog, $stderrBuilder.ToString(), [System.Text.Encoding]::UTF8)
    $proc.Dispose()
}

$stderrText = [System.IO.File]::ReadAllText($stderrLog, [System.Text.Encoding]::UTF8)
[pscustomobject]@{
    failureReason = $failureReason
    startMs = $startMs
    hwndReadyMs = $hwndReadyMs
    closeMs = $closeMs
    cleanExit = $cleanExit
    exitCode = $exitCode
    stderrBytes = [System.Text.Encoding]::UTF8.GetByteCount($stderrText)
    stderrPreview = if ($stderrText.Length -gt 500) { $stderrText.Substring(0, 500) } else { $stderrText }
    bundledNodeVerified = $bundledNodeVerified
    sidecarPid = $sidecarPid
    dshPid = $dshPid
    processes = $ramRows
    leftoverDesktopCount = $leftoverDesktopCount
    leftoverNodeCount = $leftoverNodeCount
} | ConvertTo-Json -Depth 5 -Compress
`;

function summarizeRam(processes) {
  const groups = {
    desktop: { count: 0, workingSetBytes: 0, privateMemoryBytes: 0 },
    webview2: { count: 0, workingSetBytes: 0, privateMemoryBytes: 0 },
    nodeSidecar: { count: 0, workingSetBytes: 0, privateMemoryBytes: 0 },
    other: { count: 0, workingSetBytes: 0, privateMemoryBytes: 0 },
  };
  for (const proc of processes ?? []) {
    const lower = String(proc.name || '').toLowerCase();
    const bucket = lower === 'ghostmetal-desktop.exe'
      ? groups.desktop
      : lower === 'msedgewebview2.exe'
        ? groups.webview2
        : lower === 'node.exe'
          ? groups.nodeSidecar
          : groups.other;
    bucket.count++;
    bucket.workingSetBytes += Number(proc.workingSetBytes || 0);
    bucket.privateMemoryBytes += Number(proc.privateMemoryBytes || 0);
  }
  const totalWorkingSetBytes = groups.desktop.workingSetBytes
    + groups.webview2.workingSetBytes
    + groups.nodeSidecar.workingSetBytes
    + groups.other.workingSetBytes;
  const totalPrivateMemoryBytes = groups.desktop.privateMemoryBytes
    + groups.webview2.privateMemoryBytes
    + groups.nodeSidecar.privateMemoryBytes
    + groups.other.privateMemoryBytes;

  return {
    desktopWorkingSetMb: roundMb(groups.desktop.workingSetBytes),
    desktopPrivateMemoryMb: roundMb(groups.desktop.privateMemoryBytes),
    webview2ProcessCount: groups.webview2.count,
    webview2WorkingSetMb: roundMb(groups.webview2.workingSetBytes),
    webview2PrivateMemoryMb: roundMb(groups.webview2.privateMemoryBytes),
    nodeProcessCount: groups.nodeSidecar.count,
    nodeWorkingSetMb: roundMb(groups.nodeSidecar.workingSetBytes),
    nodePrivateMemoryMb: roundMb(groups.nodeSidecar.privateMemoryBytes),
    totalWorkingSetMb: roundMb(totalWorkingSetBytes),
    totalPrivateMemoryMb: roundMb(totalPrivateMemoryBytes),
  };
}

function runLaunchCycle({ exePath, expectedNodePath, dshHome, isolatedEnv, tmpRoot, cycleName }) {
  const psScriptPath = path.join(tmpRoot, `${cycleName}.ps1`);
  const stdoutLog = path.join(tmpRoot, `${cycleName}-stdout.log`);
  const stderrLog = path.join(tmpRoot, `${cycleName}-stderr.log`);
  const psPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

  return fs.writeFile(psScriptPath, WIN32_CYCLE_SCRIPT, 'utf8').then(() => {
    const res = spawnSync(psPath, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psScriptPath], {
      env: {
        ...isolatedEnv,
        GM_QUAL_EXE: exePath,
        GM_QUAL_NODE: expectedNodePath,
        GM_QUAL_STDOUT: stdoutLog,
        GM_QUAL_STDERR: stderrLog,
        GM_QUAL_LAUNCH_TIMEOUT_MS: '90000',
        GM_QUAL_CLOSE_TIMEOUT_MS: '8000',
      },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 120000,
    });
    if (res.error) {
      throw new Error(`WIN32_LAUNCH_SCRIPT_ERROR (${cycleName}): ${res.error.message}`);
    }
    const rawLine = (res.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
    if (!rawLine) {
      throw new Error(`WIN32_LAUNCH_NO_OUTPUT (${cycleName}): status=${res.status} stderr=${res.stderr}`);
    }
    const parsed = JSON.parse(rawLine);
    const ramSummary = summarizeRam(parsed.processes);
    const stderrClean = parsed.stderrBytes === 0;
    const passed = parsed.failureReason === null
      && Number.isInteger(parsed.startMs)
      && parsed.bundledNodeVerified === true
      && parsed.cleanExit === true
      && parsed.closeMs <= 8000
      && stderrClean
      && parsed.leftoverDesktopCount === 0
      && parsed.leftoverNodeCount === 0;

    return {
      passed,
      startMs: parsed.startMs,
      hwndReadyMs: parsed.hwndReadyMs,
      closeMs: parsed.closeMs,
      cleanExit: parsed.cleanExit,
      exitCode: parsed.exitCode,
      stderrBytes: parsed.stderrBytes,
      stderrClean,
      stderrPreview: parsed.stderrPreview,
      bundledNodeVerified: parsed.bundledNodeVerified,
      sidecarPid: parsed.sidecarPid,
      dshPid: parsed.dshPid,
      leftoverDesktopCount: parsed.leftoverDesktopCount,
      leftoverNodeCount: parsed.leftoverNodeCount,
      ramSummary,
      failureReason: parsed.failureReason,
    };
  });
}

async function seedSyntheticProfile(dshHome, workspaceDir) {
  await fs.mkdir(workspaceDir, { recursive: true });
  const sessionsDir = path.join(dshHome, 'sessions');
  const attachmentsDir = path.join(dshHome, 'attachments');
  const credentialsDir = path.join(dshHome, 'credentials');
  const memoryDbPath = path.join(dshHome, 'memory', 'memory.sqlite');

  await Promise.all([
    fs.mkdir(sessionsDir, { recursive: true }),
    fs.mkdir(attachmentsDir, { recursive: true }),
    fs.mkdir(credentialsDir, { recursive: true }),
  ]);

  const sessionFile = path.join(sessionsDir, 'synthetic-chat.jsonl');
  const sessionLines = [
    JSON.stringify({ type: 'session', id: 'synthetic-win-qual', createdAt: '2026-12-16T00:00:00.000Z' }),
    JSON.stringify({ type: 'user', seq: 1, text: 'Synthetic qualification prompt with attachment reference.' }),
    JSON.stringify({ type: 'assistant', seq: 2, text: 'Synthetic qualification response preserved across restart.' }),
  ].join('\n') + '\n';
  await fs.writeFile(sessionFile, sessionLines, 'utf8');

  const attachmentFile = path.join(attachmentsDir, 'sample.bin');
  const attachmentBytes = Buffer.concat([
    Buffer.from('GHOSTMETAL_SYNTHETIC_ATTACHMENT_V1\n', 'utf8'),
    Buffer.from([0x00, 0x01, 0x02, 0x7f, 0x80, 0xff, 0x10, 0x20]),
  ]);
  await fs.writeFile(attachmentFile, attachmentBytes);

  const dpapiFile = path.join(credentialsDir, 'ghostmetal.dpapi');
  const dpapiBytes = Buffer.from('GM_SYNTHETIC_DPAPI_MARKER_V1_NOT_A_SECRET\n', 'utf8');
  await fs.writeFile(dpapiFile, dpapiBytes);

  const store = new MemoryStore({ databasePath: memoryDbPath });
  const seededMemory = store.put({
    key: 'win-qualification-seed',
    text: 'Synthetic Windows qualification memory record for preservation verification.',
    category: 'project',
    scope: 'project',
    project: workspaceDir,
    keywords: ['windows', 'qualification', 'preservation'],
    source: {
      sessionId: 'synthetic-win-qual',
      eventId: 'evt-seed-1',
      quote: 'Synthetic qualification seed quote',
    },
    confidence: 1,
  });
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  store.close();

  const rawDb = new DatabaseSync(memoryDbPath);
  const seededAppId = rawDb.prepare('PRAGMA application_id').get().application_id;
  rawDb.close();
  if (seededAppId !== MEMORY_APPLICATION_ID) {
    throw new Error(`SEEDED_MEMORY_APP_ID_MISMATCH: ${seededAppId}`);
  }

  return {
    sessionFile,
    sessionSha256: sha256Bytes(Buffer.from(sessionLines, 'utf8')),
    attachmentFile,
    attachmentSha256: sha256Bytes(attachmentBytes),
    dpapiFile,
    dpapiSha256: sha256Bytes(dpapiBytes),
    memoryDbPath,
    seededMemoryId: seededMemory.id,
    workspaceDir,
  };
}

async function verifyDataPreservation(dshHome, seed) {
  const actualSessionSha = await sha256File(seed.sessionFile);
  const actualAttachmentSha = await sha256File(seed.attachmentFile);
  const actualDpapiSha = await sha256File(seed.dpapiFile);

  const sessionPreserved = actualSessionSha === seed.sessionSha256;
  const attachmentPreserved = actualAttachmentSha === seed.attachmentSha256;
  const dpapiPreserved = actualDpapiSha === seed.dpapiSha256;

  const sessionText = await fs.readFile(seed.sessionFile, 'utf8');
  const newCompactions = sessionText
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((line) => {
      try {
        const evt = JSON.parse(line);
        return evt?.type === 'compaction' || evt?.type === 'session/compaction';
      } catch {
        return false;
      }
    }).length;

  let memoryApplicationId = null;
  let memoryReadable = false;
  let memoryRecordFound = false;
  const rawDb = new DatabaseSync(seed.memoryDbPath, { readOnly: true });
  try {
    memoryApplicationId = rawDb.prepare('PRAGMA application_id').get().application_id;
    const row = rawDb.prepare('SELECT id, key FROM memories WHERE id = ?').get(seed.seededMemoryId);
    memoryReadable = memoryApplicationId === MEMORY_APPLICATION_ID;
    memoryRecordFound = Boolean(row && row.key === 'win-qualification-seed');
  } finally {
    rawDb.close();
  }

  let earlyCompactionEnabled = false;
  const distCordisPath = path.join(dshHome, 'profiles/web/node_modules/@ghostmetal/distribution/cordis.yml');
  if (existsSync(distCordisPath)) {
    const entries = JSON.parse(await fs.readFile(distCordisPath, 'utf8'));
    const compactionEntry = Array.isArray(entries)
      ? entries.find((item) => item && item.id === 'compaction-basic')
      : null;
    if (compactionEntry?.config) {
      const ratio = compactionEntry.config.thresholdRatio;
      const headroom = compactionEntry.config.headroomTokens;
      if (typeof ratio === 'number' && ratio < 0.7) earlyCompactionEnabled = true;
      if (typeof headroom === 'number' && headroom !== 0) earlyCompactionEnabled = true;
    }
  }

  const passed = sessionPreserved
    && attachmentPreserved
    && dpapiPreserved
    && memoryReadable
    && memoryRecordFound
    && memoryApplicationId === MEMORY_APPLICATION_ID
    && earlyCompactionEnabled === false
    && newCompactions === 0;

  return {
    passed,
    sessionPreserved,
    sessionSha256: actualSessionSha,
    attachmentPreserved,
    attachmentSha256: actualAttachmentSha,
    dpapiPreserved,
    dpapiSha256: actualDpapiSha,
    memoryReadable,
    memoryRecordFound,
    memoryApplicationId,
    earlyCompactionEnabled,
    newCompactions,
  };
}

async function verifyCliQualification(releaseDir, resourcesDir) {
  const gmExe = path.join(releaseDir, 'gm.exe');
  if (!existsSync(gmExe)) {
    return { passed: false, reason: 'GM_EXE_MISSING', binary: 'gm.exe' };
  }
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-cli-qual-'));
  try {
    const cliHome = path.join(tmp, 'home');
    const cliWorkspace = path.join(tmp, 'workspace');
    await fs.mkdir(cliHome, { recursive: true });
    await fs.mkdir(cliWorkspace, { recursive: true });
    await fs.writeFile(path.join(cliWorkspace, 'probe.rs'), 'pub const QUAL_SENTINEL: &str = "ok";\n', 'utf8');

    const { env: isolatedEnv } = buildIsolatedEnv(tmp, cliHome, resourcesDir);

    const verRes = spawnSync(gmExe, ['--version'], { env: isolatedEnv, encoding: 'utf8', windowsHide: true, timeout: 10000 });
    const helpRes = spawnSync(gmExe, ['--help'], { env: isolatedEnv, encoding: 'utf8', windowsHide: true, timeout: 10000 });
    const searchRes = spawnSync(gmExe, ['--cwd', cliWorkspace, '--json', 'search', 'QUAL_SENTINEL'], { env: isolatedEnv, encoding: 'utf8', windowsHide: true, timeout: 10000 });
    const memRes = spawnSync(gmExe, ['--home', cliHome, '--cwd', cliWorkspace, '--json', 'memory', 'stats'], { env: isolatedEnv, encoding: 'utf8', windowsHide: true, timeout: 10000 });

    let searchMatches = 0;
    try {
      searchMatches = JSON.parse(searchRes.stdout || '{}').matches?.length || 0;
    } catch {}

    let memoryAppId = null;
    try {
      memoryAppId = JSON.parse(memRes.stdout || '{}').applicationId ?? null;
    } catch {}

    const versionOk = verRes.status === 0;
    const helpOk = helpRes.status === 0 && /GhostMetal/i.test(helpRes.stdout || '');
    const searchOk = searchRes.status === 0 && searchMatches === 1;
    const memoryOk = memRes.status === 0 && memoryAppId === MEMORY_APPLICATION_ID;

    return {
      passed: versionOk && helpOk && searchOk && memoryOk,
      versionOk,
      helpOk,
      searchOk,
      searchMatches,
      memoryOk,
      memoryAppId,
    };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }).catch(() => {});
  }
}

export async function qualifyWindows({ candidate = 'tauri-p1-smoke', keepTemp = false } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('WINDOWS_QUALIFICATION_REQUIRES_WIN32');
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(candidate)) {
    throw new Error('INVALID_CANDIDATE_ID');
  }

  const releaseDir = path.join(ROOT, '.build/tauri-release', candidate);
  const exePath = path.join(releaseDir, 'ghostmetal-desktop.exe');
  const resourcesDir = path.join(releaseDir, 'resources');
  const expectedNodePath = path.join(resourcesDir, 'runtime/node/node.exe');

  if (!existsSync(exePath) || !existsSync(resourcesDir)) {
    throw new Error(`TAURI_RELEASE_ARTIFACT_MISSING: ${releaseDir}`);
  }

  const psPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const preflight = spawnSync(
    psPath,
    ['-NoProfile', '-NonInteractive', '-Command', '@(Get-Process -Name "ghostmetal-desktop" -ErrorAction SilentlyContinue).Count'],
    { encoding: 'utf8', windowsHide: true, timeout: 10000 },
  );
  if (!preflight.error && preflight.status === 0 && Number.parseInt((preflight.stdout || '0').trim(), 10) > 0) {
    throw new Error('EXISTING_GHOSTMETAL_DESKTOP_RUNNING: close existing ghostmetal-desktop.exe before running live single-instance benchmark');
  }

  const gate1 = await verifyArtifactAndOverlayIntegrity(releaseDir, resourcesDir);
  const gate2 = await verifyNsisRetentionPolicy(releaseDir);

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-tauri-qual-'));
  const dshHome = path.join(tmpRoot, 'dsh-home');
  const workspaceDir = path.join(tmpRoot, 'workspace');
  const { env: isolatedEnv, dirs } = buildIsolatedEnv(tmpRoot, dshHome, resourcesDir);
  await Promise.all(dirs.map((d) => fs.mkdir(d, { recursive: true })));

  let launch1;
  let launch2;
  let gate4;
  try {
    launch1 = await runLaunchCycle({
      exePath,
      expectedNodePath,
      dshHome,
      isolatedEnv,
      tmpRoot,
      cycleName: 'launch1-cold',
    });

    const seed = await seedSyntheticProfile(dshHome, workspaceDir);

    launch2 = await runLaunchCycle({
      exePath,
      expectedNodePath,
      dshHome,
      isolatedEnv,
      tmpRoot,
      cycleName: 'launch2-warm',
    });

    gate4 = await verifyDataPreservation(dshHome, seed);
  } finally {
    if (!keepTemp) {
      await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch(() => {});
    }
  }

  const gate5 = await verifyCliQualification(releaseDir, resourcesDir);

  const gate3 = {
    passed: Boolean(launch1?.passed && launch2?.passed),
    coldStartMs: launch1.startMs,
    warmStartMs: launch2.startMs,
    launch1,
    launch2,
  };

  const overallPassed = gate1.passed && gate2.passed && gate3.passed && gate4.passed && gate5.passed;
  const report = {
    schema: 1,
    status: overallPassed ? 'WINDOWS_QUALIFICATION_PASSED' : 'WINDOWS_QUALIFICATION_FAILED',
    carrier: 'tauri-v2',
    candidate,
    platform: process.platform,
    arch: process.arch,
    qualifiedAt: new Date().toISOString(),
    isolatedDshHome: keepTemp ? dshHome : 'ephemeral-temp-cleaned',
    overallPassed,
    gates: {
      artifactAndOverlayIntegrity: gate1,
      nsisRetentionPolicyAudit: gate2,
      liveLaunchBenchmark: gate3,
      dataPreservationAndRollback: gate4,
      cliQualification: gate5,
    },
  };

  const reportPath = path.join(releaseDir, 'win-qualification-report.json');
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  return { report, reportPath };
}

async function runCli() {
  const { values } = parseArgs({
    options: {
      candidate: { type: 'string', default: 'tauri-p1-smoke' },
      'keep-temp': { type: 'boolean', default: false },
    },
    strict: true,
  });
  const { report } = await qualifyWindows({
    candidate: values.candidate,
    keepTemp: values['keep-temp'],
  });
  console.log(JSON.stringify(report, null, 2));
  if (!report.overallPassed) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.stack || err.message : String(err));
    process.exitCode = 1;
  });
}
