; The Windows installer. packaging/build.py calls this with SOURCE (the unpacked app), OUT, ICON, VERSION and SIZE_KB.
; An update is the same installer, started by the app with /S /UPDATE. It moves the whole version before to the folder
; "before" and then opens the app again. The app goes back with uninstall.exe /S /BACK.
Unicode true
SetCompressor /SOLID lzma
!define NAME "Nijesho Harness"
Name "${NAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\${NAME}"
InstallDirRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NAME}" "InstallLocation"
RequestExecutionLevel user   ; installs for this user only, so no administrator password is needed
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "FileDescription" "${NAME} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Nijesho Solutions"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NAME}"
!define DATA "$LOCALAPPDATA\${NAME}"
!define APP "$INSTDIR\${NAME}.exe"

!include MUI2.nsh
!include x64.nsh
!include FileFunc.nsh
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_WELCOMEPAGE_TEXT "This installs ${NAME} for you on this PC.$\r$\n$\r$\nWhen it opens for the first time, it helps you choose an AI: a small one on this PC, an online service, or one you already have."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open ${NAME} now"
!define MUI_FINISHPAGE_RUN_FUNCTION Open
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Update

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "${NAME} needs 64-bit Windows 10 or 11." /SD IDOK
    Abort
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPDATE" $1
  StrCpy $Update 1
  IfErrors 0 +2
    StrCpy $Update 0
FunctionEnd

; Windows refuses to delete a program that is running, so this both tests for an open app and stops before anything is half
; replaced. An app that was just closed needs a moment to end, so this waits up to 15 seconds first.
!macro CloseFirst FILE
  StrCpy $R9 0
  ClearErrors
  Delete "${FILE}"
  ${While} ${FileExists} "${FILE}"
    ${If} $R9 < 30
      IntOp $R9 $R9 + 1
      Sleep 500
    ${Else}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${NAME} is open. Close its window. If its icon is near the clock, right-click that and choose Stop Nijesho. Then choose Retry." /SD IDCANCEL IDRETRY +3
      SetErrorLevel 2
      Quit
    ${EndIf}
    Delete "${FILE}"
  ${EndWhile}
!macroend

!macro Helpers UN
Function ${UN}Open
  SetOutPath "$INSTDIR"
  Exec '"${APP}"'
FunctionEnd

; Move all files from $R0 to $R1. $R9 is 0 when everything was moved. A file that is still in use gets 15 seconds.
Function ${UN}MoveAll
  StrCpy $R9 0
  CreateDirectory "$R1"
  FindFirst $R2 $R3 "$R0\*.*"
  ${DoWhile} $R3 != ""
    ${If} $R3 != "."
    ${AndIf} $R3 != ".."
    ${AndIf} $R3 != "before"
    ${AndIf} $R3 != "old"
      StrCpy $R4 0
      ${Do}
        ClearErrors
        Rename "$R0\$R3" "$R1\$R3"
        ${IfNot} ${Errors}
          ${Break}
        ${EndIf}
        IntOp $R4 $R4 + 1
        ${If} $R4 > 30
          StrCpy $R9 1
          ${Break}
        ${EndIf}
        Sleep 500
      ${Loop}
      ${If} $R9 = 1
        ${Break}
      ${EndIf}
    ${EndIf}
    FindNext $R2 $R3
  ${Loop}
  FindClose $R2
FunctionEnd

; Wait up to 30 seconds until the app has ended. Windows lets nobody write to a program that is running.
Function ${UN}WaitForEnd
  StrCpy $R9 0
  ${Do}
    ClearErrors
    FileOpen $R2 "${APP}" a
    ${IfNot} ${Errors}
      FileClose $R2
      ${Break}
    ${EndIf}
    IntOp $R9 $R9 + 1
    Sleep 500
  ${LoopUntil} $R9 > 60
FunctionEnd
!macroend
!insertmacro Helpers ""
!insertmacro Helpers "un."

; Put the version before in its place again.
Function Restore
  StrCpy $R0 "$INSTDIR\before"
  StrCpy $R1 "$INSTDIR"
  Call MoveAll
  RMDir "$INSTDIR\before"
  Call Open
FunctionEnd

Function .onInstFailed
  ${If} $Update == 1
    Call Restore
  ${EndIf}
FunctionEnd

Section
  ${If} $Update == 1
    Call WaitForEnd
    ${If} $R9 > 60
      Call Open
      SetErrorLevel 2
      Quit
    ${EndIf}
    RMDir /r "$INSTDIR\before"
    StrCpy $R0 "$INSTDIR"
    StrCpy $R1 "$INSTDIR\before"
    Call MoveAll
    ${If} $R9 = 1
      Call Restore
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${Else}
    !insertmacro CloseFirst "${APP}"
    RMDir /r "$INSTDIR\before"
    Delete "$INSTDIR\version.txt"
  ${EndIf}
  SetOutPath "$INSTDIR"
  ClearErrors
  File /r "${SOURCE}\*.*"
  ${If} ${Errors}
  ${AndIf} $Update == 1
    Abort
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "${APP}"
  ${If} $Update == 0
    CreateShortcut "$DESKTOP\${NAME}.lnk" "${APP}"
  ${EndIf}
  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "Nijesho Solutions"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "${APP}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${If} $Update == 1
    Call Open
  ${EndIf}
SectionEnd

Function un.onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/BACK" $1
  ${If} ${Errors}
    Return
  ${EndIf}
  Call un.WaitForEnd
  ${If} $R9 <= 60
  ${AndIf} ${FileExists} "$INSTDIR\before\${NAME}.exe"
    StrCpy $R0 "$INSTDIR"
    StrCpy $R1 "$INSTDIR\old"
    Call un.MoveAll
    ${If} $R9 = 0
      StrCpy $R0 "$INSTDIR\before"
    ${Else}
      StrCpy $R0 "$INSTDIR\old"
    ${EndIf}
    StrCpy $R1 "$INSTDIR"
    Call un.MoveAll
    RMDir "$INSTDIR\before"
    RMDir /r "$INSTDIR\old"
    ClearErrors
    FileOpen $R2 "$INSTDIR\version.txt" r
    ${IfNot} ${Errors}
      FileRead $R2 $R3
      FileClose $R2
      WriteRegStr HKCU "${KEY}" "DisplayVersion" "$R3"
    ${EndIf}
  ${EndIf}
  Call un.Open
  Quit
FunctionEnd

Section "Uninstall"
  !insertmacro CloseFirst "${APP}"
  !include "${FILES}"
  RMDir /r "$INSTDIR\before"
  RMDir /r "$INSTDIR\old"
  Delete "$INSTDIR\version.txt"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  Delete "$DESKTOP\${NAME}.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${NAME}"
  DeleteRegKey HKCU "${KEY}"
  RMDir /r "${DATA}\window"
  RMDir /r "${DATA}\browser"
  Delete "${DATA}\session"
  Delete "${DATA}\window.json"
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your chats, settings, skills and memory in ${NAME}?$\r$\n$\r$\nThis cannot be undone. Your own documents always stay." /SD IDNO IDNO keep
    RMDir /r "${DATA}"
  keep:
SectionEnd
