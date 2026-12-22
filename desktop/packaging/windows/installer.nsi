; Lanner's installer: for this person only, so Windows asks for no administrator.
; build.sh gives NAME, ID, VERSION, NUMBERS, EXE and OUT. "/S" is quiet, "/RESTART" starts the app afterwards.
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

Name "${NAME}"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\${NAME}"
SetCompressor /SOLID lzma
BrandingText " "
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${NUMBERS}"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "FileDescription" "${NAME} installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Lanner"

!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "${NAME} is installed"
!define MUI_FINISHPAGE_TEXT "It is in the Start menu, and keeps itself up to date."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${NAME}.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open ${NAME}"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ; Windows 11 and an updated Windows 10 have it already
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    MessageBox MB_YESNO|MB_ICONINFORMATION "${NAME} needs Microsoft's WebView2, and this computer doesn't have it. Open its download page?" /SD IDNO IDNO +2
    ExecShell "open" "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
    Abort
  ${EndIf}
FunctionEnd

Section
  ; One at a time: two installers would take the file away from each other
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "${ID}.installer") p .r9'
  System::Call 'kernel32::WaitForSingleObject(p r9, i 60000)'

  ; Between the old window and the new one there would be nothing to see, and with a slow
  ; virus scanner for long. Only for who pressed "Restart to update"
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/RESTART" $1
  ${IfNot} ${Errors}
    StrCpy $6 1
    Banner::show /NOUNLOAD /set 76 "Updating ${NAME}" /set 1030 "It opens again by itself." "Updating ${NAME}"
    Banner::getWindow
    Pop $7
    ; On top of the others (-1), and the keyboard stays where it is (0x13)
    System::Call 'user32::SetWindowPos(p r7, p -1, i 0, i 0, i 0, i 0, i 0x13)'
  ${EndIf}

  SetOutPath "$INSTDIR"
  ; The new one lies beside the old one until it is complete, and then takes its place in
  ; one step. Whatever goes wrong, there is always a whole program under the right name.
  SetOverwrite try
  ClearErrors
  File "/oname=${NAME}.exe.new" "${EXE}"
  ${If} ${Errors}
    StrCpy $5 "There is no room for the new ${NAME}, or something keeps it from being written. Nothing was changed."
    Goto failed
  ${EndIf}
  SetOverwrite on
  StrCpy $1 0
  StrCpy $4 0
  again:
    ; 9: take the place of the old one, and be on the disk before going on. It says no
    ; while ${NAME} runs, or while a virus scanner still reads the new file.
    System::Call 'kernel32::MoveFileExW(w "$INSTDIR\${NAME}.exe.new", w "$INSTDIR\${NAME}.exe", i 9) i .r2'
    ${If} $2 <> 0
      Goto swapped
    ${EndIf}
    IntOp $1 $1 + 1
    ; After 5 seconds: does it run without a window, beside the clock, or was it opened again?
    ${If} $1 == 20
      System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "wails-app-${ID}-sim") p .r3'
      ${If} $3 P<> 0
        System::Call 'kernel32::CloseHandle(p r3)'
        StrCpy $4 1
        Exec '"$INSTDIR\${NAME}.exe" --quit'
      ${EndIf}
    ${EndIf}
    ${If} $1 < 120
      Sleep 250
      Goto again
    ${EndIf}
    StrCpy $5 "Something keeps the old ${NAME} open. Close it, or restart the computer, and start this again. Nothing was changed."
  failed:
    Delete "$INSTDIR\${NAME}.exe.new"
    ; Who pressed "Restart to update" gets the old one back rather than nothing
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/RESTART" $1
    ${IfNot} ${Errors}
    ${AndIf} ${FileExists} "$INSTDIR\${NAME}.exe"
      Exec '"$INSTDIR\${NAME}.exe"'
    ${EndIf}
    ${If} $6 == 1
      Banner::destroy
    ${EndIf}
    MessageBox MB_OK|MB_ICONEXCLAMATION "$5" /SD IDOK
    SetErrorLevel 2
    Quit
  swapped:
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${NAME}.exe"
  ; Windows keeps old pictures of programs until somebody says that they changed (SHCNE_ASSOCCHANGED)
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  WriteRegStr HKCU "${REG}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${REG}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REG}" "Publisher" "Lanner"
  WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\${NAME}.exe"
  WriteRegStr HKCU "${REG}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${REG}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${REG}" "NoModify" 1
  WriteRegDWORD HKCU "${REG}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${REG}" "EstimatedSize" $0
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/RESTART" $1
  ${IfNot} ${Errors}
  ${OrIf} $4 == 1 ; it was open and had to go: it comes back
    Exec '"$INSTDIR\${NAME}.exe"'
  ${EndIf}
  ${If} $6 == 1
    ; Until the new window is there, but never for long
    ${For} $1 1 40
      FindWindow $2 "" "${NAME}"
      ${If} $2 <> 0
        ${ExitFor}
      ${EndIf}
      Sleep 200
    ${Next}
    Banner::destroy
  ${EndIf}
SectionEnd

Section "Uninstall"
  StrCpy $1 0
  again:
    ClearErrors
    Delete "$INSTDIR\${NAME}.exe"
    IfErrors 0 gone
    ${If} $1 == 0
      Exec '"$INSTDIR\${NAME}.exe" --quit'
    ${EndIf}
    IntOp $1 $1 + 1
    ${If} $1 < 40
      Sleep 250
      Goto again
    ${EndIf}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Close ${NAME} first, then uninstall it again." /SD IDOK
    SetErrorLevel 2
    Quit
  gone:
  Delete "$INSTDIR\${NAME}.exe.new"
  ; What Windows needs for the notifications
  ReadRegStr $0 HKCU "Software\Classes\AppUserModelId\${NAME}" "CustomActivator"
  ${If} $0 != ""
    DeleteRegKey HKCU "Software\Classes\CLSID\$0"
  ${EndIf}
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\${NAME}"
  DeleteRegKey HKCU "Software\${NAME}\NotificationCategories"
  DeleteRegKey /ifempty HKCU "Software\${NAME}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  DeleteRegKey HKCU "${REG}"
SectionEnd
