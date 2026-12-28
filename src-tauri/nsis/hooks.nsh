; GhostMetal NSIS installer hooks
; Retention contract: packaging/installer-retention.json
; Uninstall removes only application binaries, PATH entry, and app registration.
; User data (DSH_HOME, %LOCALAPPDATA%\GhostMetal, %USERPROFILE%\.ghostmetal,
; sessions, attachments, memory.sqlite, credentials) MUST ALWAYS be preserved.
; No data-deletion flags or prompts are exposed.

!macro NSIS_HOOK_PREINSTALL
  ; Preserve existing user profile directories across upgrades/reinstalls.
  ; Detect and silently remove legacy Electron GhostMetal (never passing any
  ; data-removal flag and never terminating an active running process).
  nsExec::ExecToLog `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$ErrorActionPreference = 'Stop'; $$instDir = '$INSTDIR'.TrimEnd('\'); $$q = [string][char]34; $$seen = @{}; $$regPaths = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'); foreach ($$rp in $$regPaths) { $$keys = @(Get-ItemProperty -Path $$rp -ErrorAction SilentlyContinue); foreach ($$k in $$keys) { $$mainBin = ([string]$$k.MainBinaryName).Trim(); if ($$mainBin -and $$mainBin.Equals('ghostmetal-desktop.exe', 'OrdinalIgnoreCase')) { continue }; $$name = ([string]$$k.DisplayName).Trim(); if ($$name -notmatch '^GhostMetal(?:\s+\d[\w.\-]*)?$$') { continue }; $$raw = ([string]$$k.UninstallString).Trim(); if (-not $$raw) { continue }; $$exe = $$null; $$rest = [string]::Empty; if ($$raw.StartsWith($$q)) { $$end = $$raw.IndexOf($$q, 1); if ($$end -gt 1) { $$exe = $$raw.Substring(1, $$end - 1); $$rest = $$raw.Substring($$end + 1) } } elseif ($$raw -match '^(.+?\.exe)(?:\s|$$)') { $$exe = $$Matches[1]; $$rest = $$raw.Substring($$exe.Length) }; if (-not $$exe) { continue }; $$uninstExe = $$null; try { $$uninstExe = [System.IO.Path]::GetFullPath($$exe) } catch { continue }; if (-not (Test-Path -LiteralPath $$uninstExe -PathType Leaf)) { continue }; $$legacyDir = [System.IO.Path]::GetDirectoryName($$uninstExe).TrimEnd('\'); if ($$legacyDir.Equals($$instDir, 'OrdinalIgnoreCase')) { continue }; if (-not [System.IO.Path]::GetFileName($$uninstExe).Equals('Uninstall GhostMetal.exe', 'OrdinalIgnoreCase')) { continue }; if (-not (Test-Path -LiteralPath (Join-Path $$legacyDir 'GhostMetal.exe') -PathType Leaf)) { continue }; if (-not (Test-Path -LiteralPath (Join-Path $$legacyDir 'resources\app.asar') -PathType Leaf)) { continue }; if (Test-Path -LiteralPath (Join-Path $$legacyDir 'ghostmetal-desktop.exe')) { continue }; $$key = $$legacyDir.ToLowerInvariant(); if ($$seen.ContainsKey($$key)) { continue }; $$seen[$$key] = $$true; $$legacyPrefix = $$legacyDir + '\'; $$procs = @(Get-Process -Name 'GhostMetal' -ErrorAction SilentlyContinue); foreach ($$p in $$procs) { $$pPath = $$null; try { $$pPath = $$p.Path } catch {}; if (-not $$pPath -or $$pPath.StartsWith($$legacyPrefix, 'OrdinalIgnoreCase')) { Write-Output 'Legacy GhostMetal is running; aborting installer without terminating active task.'; exit 42 } }; $$uArgs = @(); if ($$rest -match '(?i)(?:^|\s)/currentuser(?:\s|$$)') { $$uArgs += '/currentuser' } elseif ($$rest -match '(?i)(?:^|\s)/allusers(?:\s|$$)') { $$uArgs += '/allusers' }; $$uArgs += '/S'; Write-Output ('Uninstalling legacy Electron GhostMetal from ' + $$legacyDir); try { $$proc = Start-Process -FilePath $$uninstExe -ArgumentList $$uArgs -Wait -PassThru -WindowStyle Hidden; if ($$proc -and $$proc.ExitCode -ne 0) { Write-Output ('Legacy uninstaller exited with code ' + $$proc.ExitCode) }; for ($$i = 0; $$i -lt 80; $$i++) { if (-not (Test-Path -LiteralPath $$uninstExe)) { break }; Start-Sleep -Milliseconds 250 } } catch { Write-Output ('Failed to run legacy uninstaller: ' + $$_.Exception.Message) } } }; exit 0"`
  Pop $0
  ${If} $0 == 42
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONEXCLAMATION "Legacy GhostMetal (Electron) is currently running. Please close it and run this installer again."
    ${EndIf}
    Abort "Legacy GhostMetal is still running."
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Idempotently add $INSTDIR to User PATH so `gm` works from any terminal.
  nsExec::ExecToLog `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$dir = '$INSTDIR'.TrimEnd('\'); $$cur = [Environment]::GetEnvironmentVariable('Path', 'User'); $$parts = @(); if ($$cur) { $$parts = @($$cur -split ';' | Where-Object { $$_.Trim() }) }; $$exists = $$parts | Where-Object { $$_.Trim().TrimEnd('\').Equals($$dir, 'OrdinalIgnoreCase') }; if (-not $$exists) { $$next = (@($$parts) + @($$dir)) -join ';'; [Environment]::SetEnvironmentVariable('Path', $$next, 'User') }"`
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Do NOT delete $LOCALAPPDATA\GhostMetal, $PROFILE\.ghostmetal, or DSH_HOME.
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Explicitly retain user sessions, attachments, memory.sqlite, and credentials.
  ; Remove only $INSTDIR from User PATH on full uninstall (skip on upgrade).
  ${If} $UpdateMode <> 1
    nsExec::ExecToLog `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$dir = '$INSTDIR'.TrimEnd('\'); $$cur = [Environment]::GetEnvironmentVariable('Path', 'User'); if ($$cur) { $$parts = @($$cur -split ';' | Where-Object { $$_.Trim() -and -not $$_.Trim().TrimEnd('\').Equals($$dir, 'OrdinalIgnoreCase') }); [Environment]::SetEnvironmentVariable('Path', ($$parts -join ';'), 'User') }"`
    Pop $0
  ${EndIf}
!macroend
