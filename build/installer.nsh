!macro customHeader
  !ifndef BUILD_UNINSTALLER
    Function FinemchiCheckAppRunning
      !insertmacro CHECK_APP_RUNNING
    FunctionEnd
  !endif
!macroend

!macro customInit
  ReadRegStr $R2 HKCU "${UNINSTALL_REGISTRY_KEY}" UninstallString
  StrCmp $R2 "" 0 finemchi_found
  ReadRegStr $R2 HKCU "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString
  StrCmp $R2 "" 0 finemchi_found

  ReadRegStr $R2 HKLM "${UNINSTALL_REGISTRY_KEY}" UninstallString
  StrCmp $R2 "" 0 finemchi_machine
  ReadRegStr $R2 HKLM "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString
  StrCmp $R2 "" finemchi_done
  finemchi_machine:
    StrCpy $R3 "/allusers"
    Goto finemchi_confirm
  finemchi_found:
    StrCpy $R3 "/currentuser"
  finemchi_confirm:
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Une ancienne version de Finemchi Local est installée. La supprimer et installer la nouvelle ? Ton profil et tes réglages sont conservés." /SD IDYES IDYES +2
    Quit
    Call FinemchiCheckAppRunning

    Push $R2
    Call GetInQuotes
    Pop $R2
    IfFileExists "$R2" 0 finemchi_failed
    ${StdUtils.GetParentPath} $R4 "$R2"
    # _?= empêche le désinstalleur de se détacher avant la fin.
    StrCpy $R5 '/S /KEEP_APP_DATA --updated $R3 _?=$R4'
    ${If} $R3 == "/allusers"
      ${StdUtils.ExecShellWaitEx} $R6 $R7 "$R2" "runas" "$R5"
      StrCmp $R6 "ok" 0 finemchi_failed
      ${StdUtils.WaitForProcEx} $R6 $R7
    ${Else}
      InitPluginsDir
      ClearErrors
      CopyFiles /SILENT "$R2" "$PLUGINSDIR\old-uninstaller.exe"
      IfErrors finemchi_failed
      ExecWait '"$PLUGINSDIR\old-uninstaller.exe" $R5' $R6
      IfErrors finemchi_failed
    ${EndIf}
    StrCmp $R6 "0" finemchi_done
  finemchi_failed:
    MessageBox MB_OK|MB_ICONSTOP "Impossible de supprimer l’ancienne version de Finemchi Local." /SD IDOK
    SetErrorLevel 2
    Quit
  finemchi_done:
!macroend
