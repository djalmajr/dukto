; On Windows for Arm, the system service XtaCache keeps the executable of an x64
; app open while the app runs. Before it copies the files, the installer asks
; Windows to close everything that has dukto.exe open. With that service in the
; list, Windows answers with an error and the installer gives up. The service
; lets go of the file by itself less than a second after Dukto ends, so close
; only Dukto first, and wait until nothing has the file open.

; Sets $R2 to 0 when nothing has dukto.exe open.
!macro FindUsersOfDukto
  StrCpy $R2 0
  !insertmacro RestartManager_StartSession $R0
  ${If} $R0 != ""
    !insertmacro RestartManager_RegisterFile $R0 "$INSTDIR\${MAINBINARYNAME}.exe"
    System::Call 'RSTRTMGR::RmGetList(p R0, *i .r1, *i .r3, p 0, *i .r4) i .r2'
    StrCpy $R2 $2
    !insertmacro RestartManager_EndSession $R0
  ${EndIf}
!macroend

!macro CloseDuktoOnArm
  ${If} ${IsNativeARM64}
    !insertmacro FindUsersOfDukto
    ${If} $R2 <> 0
      ; Dukto can already be gone, as in its own update, with the file still open.
      nsis_tauri_utils::FindProcessCurrentUser "${MAINBINARYNAME}.exe"
      Pop $R0
      ${If} $R0 = 0
        ${IfNot} ${Silent}
        ${AndIf} $PassiveMode <> 1
          ; The same question that the installer asks on other computers.
          nsis_tauri_utils::StrReplace "$(appRunningOkKill)" "{{product_name}}" "${PRODUCTNAME}"
          Pop $R1
          ${If} ${Cmd} `MessageBox MB_OKCANCEL $R1 IDCANCEL`
            nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${PRODUCTNAME}"
            Pop $R1
            Abort $R1
          ${EndIf}
        ${EndIf}

        nsis_tauri_utils::KillProcessCurrentUser "${MAINBINARYNAME}.exe"
        Pop $R0
      ${EndIf}

      ; If something still has the file open after 15 seconds, the check of the
      ; installer that comes next shows its message.
      ${For} $R1 1 60
        !insertmacro FindUsersOfDukto
        ${If} $R2 = 0
          ${ExitFor}
        ${EndIf}
        Sleep 250
      ${Next}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CloseDuktoOnArm
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CloseDuktoOnArm
!macroend
