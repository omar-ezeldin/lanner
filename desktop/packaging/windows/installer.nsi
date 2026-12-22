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
!define MUI_ICON "..\icon.ico"
!define MUI_UNICON "..\icon.ico"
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
  SetOutPath "$INSTDIR"
  ; The new one lies beside the old one until it is complete: a computer that is
  ; switched off in the middle still has a whole program
  File "/oname=${NAME}.exe.new" "${EXE}"
  StrCpy $1 0
  again:
    ClearErrors
    Delete "$INSTDIR\${NAME}.exe"
    IfErrors 0 free
    ; Still open: it gets 15 seconds to end
    IntOp $1 $1 + 1
    ; It may run without a window, beside the clock: a second one asks it to end
    ${If} $1 == 20
      Exec '"$INSTDIR\${NAME}.exe" --quit'
    ${EndIf}
    ${If} $1 < 60
      Sleep 250
      Goto again
    ${EndIf}
    Delete "$INSTDIR\${NAME}.exe.new"
    MessageBox MB_OK|MB_ICONEXCLAMATION "Close ${NAME} and start this again." /SD IDOK
    SetErrorLevel 2
    Quit
  free:
  Rename "$INSTDIR\${NAME}.exe.new" "$INSTDIR\${NAME}.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${NAME}.exe"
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
    Exec '"$INSTDIR\${NAME}.exe"'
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
