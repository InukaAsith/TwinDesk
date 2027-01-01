; TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
; NSIS hooks for electron-builder (installer/build.js). The installer runs elevated (per-machine),
; so it adds the same firewall rules the app's Fix button would (firewall.js), for every network
; profile so a standard account on a Public network never needs Fix; the uninstaller removes them. A helper (or our adb server) left running would lock its .exe, so it is stopped first.
; Stopped while it drove another computer, its pointer would stay blank (HideCursor.cs): the
; recovery reloads the user's cursors only if a transparent replacement remains.

; The installed helper does it, where it is: a copy put in the temp folder and run from there is what
; droppers do, and antivirus flagged it (TwinDesk-CursorRecovery.exe, a trojan by its name). A first
; install has no pointer of ours to bring back. An old helper that doesn't know the word is stopped.
!macro RecoverCursor
  ${If} ${FileExists} "$INSTDIR\resources\app\windows-helper\bin\macshare-winhelper.exe"
    nsExec::Exec /TIMEOUT=3000 '"$INSTDIR\resources\app\windows-helper\bin\macshare-winhelper.exe" --recover-cursor'
    Pop $R9
  ${EndIf}
!macroend

!macro customInit
  nsExec::Exec 'taskkill /f /im macshare-winhelper.exe'
  nsExec::Exec 'taskkill /f /im macshare-winhelper-multi.exe'
  nsExec::Exec 'taskkill /f /im twindesk-cursor.exe'
  nsExec::Exec 'taskkill /f /im macshare-calls.exe'
  !insertmacro RecoverCursor
  nsExec::Exec '"$INSTDIR\resources\app\windows\vendor\adb\adb.exe" kill-server'
  !ifmacrodef fullKvmInit
    !insertmacro fullKvmInit
  !endif
!macroend

!macro customUnInit
  nsExec::Exec 'taskkill /f /im "TwinDesk Engine.exe"'
  nsExec::Exec 'taskkill /f /im tdscreen.exe'
  nsExec::Exec 'taskkill /f /im tdsound.exe'
  nsExec::Exec 'taskkill /f /im macshare-winhelper.exe'
  nsExec::Exec 'taskkill /f /im macshare-winhelper-multi.exe'
  nsExec::Exec 'taskkill /f /im twindesk-cursor.exe'
  nsExec::Exec 'taskkill /f /im macshare-calls.exe'
  !insertmacro RecoverCursor
  nsExec::Exec '"$INSTDIR\resources\app\windows\vendor\adb\adb.exe" kill-server'
!macroend

; In place of electron-builder's "TwinDesk is running, close it" check, before the old version's
; uninstaller and the file copy: a running TwinDesk is closed rather than asked about, and the old
; app folder goes, so every file is the new version's (none left over from earlier releases).
!macro customCheckAppRunning
  nsExec::Exec 'taskkill /f /t /im TwinDesk.exe'
  nsExec::Exec 'taskkill /f /im "TwinDesk Engine.exe"'
  nsExec::Exec 'taskkill /f /im tdscreen.exe'
  nsExec::Exec 'taskkill /f /im tdsound.exe'
  nsExec::Exec 'taskkill /f /im macshare-winhelper.exe'
  nsExec::Exec 'taskkill /f /im macshare-winhelper-multi.exe'
  nsExec::Exec 'taskkill /f /im twindesk-cursor.exe'
  nsExec::Exec 'taskkill /f /im macshare-calls.exe'
  ; Windows 11's first-level menu (shellmenu.js): Explorer's COM surrogate holds its DLL; removing
  ; the package lets it go (the app registers it again when it starts).
  nsExec::Exec 'powershell -NoProfile -NonInteractive -Command "Get-AppxPackage -Name TwinDesk.Shell | Remove-AppxPackage"'
  !insertmacro RecoverCursor
  Sleep 500
  RMDir /r "$INSTDIR\resources\app"
!macroend

!macro customInstall
  ; Renamed from MacShare: its rules (and its Program Files folder's exe) go.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="MacShare"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="MacShare (TCP 47800)"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk" program="$INSTDIR\TwinDesk.exe"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="TwinDesk" dir=in action=allow program="$INSTDIR\TwinDesk.exe" profile=any enable=yes'
  ; This PC also listens (PC ↔ PC host), so the port gets its own rule.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk (TCP 47800)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="TwinDesk (TCP 47800)" dir=in action=allow protocol=TCP localport=47800 program="$INSTDIR\TwinDesk.exe" profile=any enable=yes'
  ; TwinDesk 4: the connections are its engine's, the picture and the sound their own programs'.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk Engine"'
  ${If} ${FileExists} "$INSTDIR\TwinDesk Engine.exe"
    nsExec::Exec 'netsh advfirewall firewall add rule name="TwinDesk Engine" dir=in action=allow program="$INSTDIR\TwinDesk Engine.exe" profile=any enable=yes'
    nsExec::Exec 'netsh advfirewall firewall add rule name="TwinDesk Engine" dir=in action=allow program="$INSTDIR\resources\app\native\screen\out\tdscreen.exe" profile=any enable=yes'
    nsExec::Exec 'netsh advfirewall firewall add rule name="TwinDesk Engine" dir=in action=allow program="$INSTDIR\resources\app\native\screen\out\tdsound.exe" profile=any enable=yes'
    ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      nsExec::Exec '"$INSTDIR\resources\app\windows\MicrosoftEdgeWebview2Setup.exe" /silent /install'
    ${EndIf}
  ${EndIf}
  ; A phone: adb finds its wireless debugging over mDNS (phone-bridge.js).
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk (adb)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="TwinDesk (adb)" dir=in action=allow program="$INSTDIR\resources\app\windows\vendor\adb\adb.exe" profile=any enable=yes'
  ; The input lane in the helper (native/tdfast, Lane.cs): its UDP socket is the helper's.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk (input lane)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="TwinDesk (input lane)" dir=in action=allow protocol=UDP program="$INSTDIR\resources\app\windows-helper\bin\macshare-winhelper.exe" profile=any enable=yes'
  ; The phone as a drive goes through Windows' WebDAV client (phonedrive.js), which refuses files
  ; over 50 MB unless this says otherwise: 4 GB, its maximum (read when WebClient next starts).
  nsExec::Exec 'reg add HKLM\SYSTEM\CurrentControlSet\Services\WebClient\Parameters /v FileSizeLimitInBytes /t REG_DWORD /d 4294967295 /f'
  ; Calls on this PC (callaudio.js): Windows adds the calls' sparse package (an identity for
  ; macshare-calls.exe) only when it trusts its certificate, self-signed: trusted for app packages
  ; only (TrustedPeople, not a root). The app registers the package per user when Calls needs it.
  IfFileExists "$INSTDIR\resources\app\windows-helper\bin\twindesk-calls.cer" 0 +2
  nsExec::Exec 'certutil -f -addstore TrustedPeople "$INSTDIR\resources\app\windows-helper\bin\twindesk-calls.cer"'
  !ifmacrodef fullKvmInstall
    !insertmacro fullKvmInstall
  !endif
!macroend

!macro customUnInstall
  ; Camera › Virtual camera (vcam.js): the camera and its media source, but not on an update (the
  ; new version keeps them, so it needs no administrator prompt again).
  ${ifNot} ${isUpdated}
    nsExec::Exec '"$INSTDIR\resources\app\windows-helper\bin\twindesk-vcam.exe" remove'
    nsExec::Exec 'cmd /c for %f in ("%ProgramData%\TwinDesk\vcam\twindesk-vcam-*.dll") do "%SystemRoot%\System32\regsvr32.exe" /u /s "%f"'
    ; $APPDATA for all users: ProgramData
    SetShellVarContext all
    RMDir /r "$APPDATA\TwinDesk\vcam"
  ${endIf}
  ; Calls on this PC: its package (this user's) and its certificate.
  nsExec::Exec 'powershell -NoProfile -NonInteractive -Command "Get-AppxPackage -Name TwinDesk.Calls | Remove-AppxPackage"'
  ; Windows 11's first-level menu (shellmenu.js): its package and what the app wrote for it.
  nsExec::Exec 'powershell -NoProfile -NonInteractive -Command "Get-AppxPackage -Name TwinDesk.Shell | Remove-AppxPackage"'
  DeleteRegKey HKCU "Software\TwinDesk\ShellMenu"
  nsExec::Exec 'certutil -delstore TrustedPeople TwinDesk'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk" program="$INSTDIR\TwinDesk.exe"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk (TCP 47800)"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk Engine"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk (adb)"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TwinDesk (input lane)"'
  ; The pinned Mac apps' Start menu folder is per user (the app makes it in Roaming).
  SetShellVarContext current
  RMDir /r "$APPDATA\Microsoft\Windows\Start Menu\Programs\TwinDesk Apps"
  RMDir /r "$APPDATA\Microsoft\Windows\Start Menu\Programs\MacShare Apps"
  ; Explorer › Send to › "<peer> (TwinDesk)" (sendto.js).
  Delete "$APPDATA\Microsoft\Windows\SendTo\* (TwinDesk).lnk"
  Delete "$APPDATA\Microsoft\Windows\SendTo\* (MacShare).lnk"
  ; Explorer's right-click › TwinDesk (explorer.js) and the twindesk: links (a toast's Copy)
  DeleteRegKey HKCU "Software\Classes\*\shell\TwinDesk"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\TwinDesk"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\TwinDesk"
  DeleteRegKey HKCU "Software\Classes\twindesk"
  SetShellVarContext all
  !ifmacrodef fullKvmUnInstall
    !insertmacro fullKvmUnInstall
  !endif
!macroend
