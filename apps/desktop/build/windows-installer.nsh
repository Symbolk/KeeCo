!define KEECO_PROCESS_QUERY `$$root = $$env:KEECO_NSIS_INSTALL_DIR; \
  $$app = [IO.Path]::Combine($$root, '${APP_EXECUTABLE_FILENAME}'); \
  $$node = [IO.Path]::Combine($$root, 'resources\node\node.exe'); \
  $$names = @([IO.Path]::GetFileNameWithoutExtension($$app), 'node'); \
  $$running = @(Get-Process -Name $$names -ErrorAction SilentlyContinue | \
    Where-Object { $$_.Id -ne $1 -and ($$_.Path -eq $$app -or $$_.Path -eq $$node) });`

!macro keecoProcessCommand ACTION
  nsExec::Exec /TIMEOUT=5000 `"$PowerShellPath" -NoLogo -NoProfile -NonInteractive -Command "& { ${KEECO_PROCESS_QUERY} ${ACTION} }"`
  Pop $0
!macroend

!macro customCheckAppRunning
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${OrIf} ${FileExists} "$INSTDIR\resources\node\node.exe"
    ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
      StrCpy $PowerShellPath "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    ${EndIf}
    System::Call 'kernel32::GetCurrentProcessId() i.r1'
    System::Call 'kernel32::SetEnvironmentVariableW(w "KEECO_NSIS_INSTALL_DIR", w "$INSTDIR") i.r0'
    ${If} $0 != 0
      !insertmacro keecoProcessCommand `if ($$running.Count -gt 0) { exit 0 }; exit 1`
      ${If} $0 == 0
        ${IfNot} ${isUpdated}
          MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK keecoClose
          SetErrorLevel 2
          Quit
        ${EndIf}
        keecoClose:
        DetailPrint "$(appClosing)"
        !insertmacro keecoProcessCommand `$$running | ForEach-Object { [void] $$_.CloseMainWindow() }; exit 0`
        Sleep 2000
        !insertmacro keecoProcessCommand `$$running | Stop-Process -Force -ErrorAction SilentlyContinue; exit 0`
        Sleep 300
        keecoVerifyClosed:
        !insertmacro keecoProcessCommand `if ($$running.Count -gt 0) { exit 0 }; exit 1`
        ${If} $0 == 0
          MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY keecoVerifyClosed
          SetErrorLevel 2
          Quit
        ${EndIf}
      ${EndIf}
      System::Call 'kernel32::SetEnvironmentVariableW(w "KEECO_NSIS_INSTALL_DIR", p 0)'
    ${Else}
      StrCpy $0 "error"
    ${EndIf}
    ${If} $0 != 1
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(keecoProcessCheckFailed)" /SD IDCANCEL IDOK keecoProcessCheckDone
      SetErrorLevel 2
      Quit
    ${EndIf}
    keecoProcessCheckDone:
  ${EndIf}
!macroend
