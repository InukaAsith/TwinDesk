; TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
; TwinDesk 4 without Node.js as an installer, for whoever tries it: for this user alone (no administrator), beside an installed TwinDesk,
; whose name, settings and ports it doesn't use. FROM: the folder `node installer/build.js native` made; VERSION; OUT: the .exe.
;   makensis -DFROM="…\TwinDesk 4 Preview" -DVERSION=4.0.0 -DOUT=TwinDesk-4-Setup.exe installer\native.nsi
Unicode true
!include MUI2.nsh
!define NAME "TwinDesk 4 Native"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NAME}"
Name "${NAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\${NAME}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ManifestDPIAware true
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${NAME}.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Running ones would hold their files. Only ours: an installed TwinDesk has the helper too, under the same name.
!macro Stop
  nsExec::Exec 'taskkill /f /t /im "${NAME}.exe"'
  Pop $0
  nsExec::Exec 'taskkill /f /t /im "${NAME} Engine.exe"'
  Pop $0
  nsExec::Exec `powershell -NoProfile -NonInteractive -Command "Get-Process | Where-Object { $$_.Path -like '$INSTDIR\*' } | Stop-Process -Force"`
  Pop $0
  Sleep 500
!macroend

Section
  !insertmacro Stop
  RMDir /r "$INSTDIR\app"
  SetOutPath "$INSTDIR"
  File "${FROM}\${NAME}.exe"
  File "${FROM}\${NAME} Engine.exe"
  File /nonfatal "${FROM}\twindesk-machine.exe"
  File /r "${FROM}\app"
  WriteUninstaller "$INSTDIR\Uninstall ${NAME}.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${NAME}.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "inukaasith"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\${NAME}.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall ${NAME}.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${NAME}.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section Uninstall ; the settings stay, as an uninstalled TwinDesk's do
  !insertmacro Stop
  Delete "$SMPROGRAMS\${NAME}.lnk"
  RMDir /r "$INSTDIR\app"
  Delete "$INSTDIR\${NAME}.exe"
  Delete "$INSTDIR\${NAME} Engine.exe"
  Delete "$INSTDIR\twindesk-machine.exe"
  Delete "$INSTDIR\Uninstall ${NAME}.exe"
  RMDir "$INSTDIR"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${NAME}"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
