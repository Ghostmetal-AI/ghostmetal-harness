; GhostMetal NSIS installer hooks
; Retention contract: packaging/installer-retention.json
; Uninstall removes only application binaries, PATH entry, and app registration.
; User data (DSH_HOME, %LOCALAPPDATA%\GhostMetal, %USERPROFILE%\.ghostmetal,
; sessions, attachments, memory.sqlite, credentials) MUST ALWAYS be preserved.
; No data-deletion flags or prompts are exposed.

!macro NSIS_HOOK_PREINSTALL
  ; Preserve existing user profile directories across upgrades/reinstalls.
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Idempotently add $INSTDIR to User PATH so `gm` works from any terminal.
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$dir = ''$INSTDIR''.TrimEnd(''\''); $$cur = [Environment]::GetEnvironmentVariable(''Path'', ''User''); $$parts = @(); if ($$cur) { $$parts = @($$cur -split '';'' | Where-Object { $$_.Trim() }) }; $$exists = $$parts | Where-Object { $$_.Trim().TrimEnd(''\'').Equals($$dir, ''OrdinalIgnoreCase'') }; if (-not $$exists) { $$next = (@($$parts) + @($$dir)) -join '';''; [Environment]::SetEnvironmentVariable(''Path'', $$next, ''User'') }"'
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Do NOT delete $LOCALAPPDATA\GhostMetal, $PROFILE\.ghostmetal, or DSH_HOME.
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Explicitly retain user sessions, attachments, memory.sqlite, and credentials.
  ; Remove only $INSTDIR from User PATH on full uninstall (skip on upgrade).
  ${If} $UpdateMode <> 1
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$dir = ''$INSTDIR''.TrimEnd(''\''); $$cur = [Environment]::GetEnvironmentVariable(''Path'', ''User''); if ($$cur) { $$parts = @($$cur -split '';'' | Where-Object { $$_.Trim() -and -not $$_.Trim().TrimEnd(''\'').Equals($$dir, ''OrdinalIgnoreCase'') }); [Environment]::SetEnvironmentVariable(''Path'', ($$parts -join '';''), ''User'') }"'
    Pop $0
  ${EndIf}
!macroend
