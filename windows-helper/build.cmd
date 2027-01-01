@echo off
rem TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
rem Builds bin\macshare-winhelper.exe with the .NET Framework C# compiler (C# 5 only).
rem AnyCPU: 64-bit on x64 PCs, native on Windows 11 on ARM (it has .NET Framework 4.8.1).
rem Works while TwinDesk is running: a running .exe can be renamed, so the new build is swapped
rem in and the app picks it up the next time it starts the helper.
setlocal
set CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe
set BIN=%~dp0bin
rem Bluetooth LE and Wi-Fi Direct (Ble.cs, Wfd.cs) are WinRT: the Windows SDK's Windows.winmd (the one
rem .NET's WinRT bridge is built against; System32\WinMetadata's split files don't work with it).
set UM=
for /d %%d in ("%ProgramFiles(x86)%\Windows Kits\10\UnionMetadata\10.*") do if exist "%%d\Windows.winmd" set UM=%%d
if not defined UM (
  echo The Windows 10/11 SDK is needed ^(Windows Kits\10\UnionMetadata^): install it with Visual Studio Build Tools or the SDK installer.
  exit /b 1
)
set FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319
rem ReZume reads browsers' address bars with UI Automation (Activity.cs), WPF's assemblies in the Framework.
set UIA=/r:"%FW%\WPF\UIAutomationClient.dll" /r:"%FW%\WPF\UIAutomationTypes.dll" /r:"%FW%\WPF\WindowsBase.dll"
set WINRT=/r:"%UM%\Windows.winmd" /r:"%FW%\System.Runtime.WindowsRuntime.dll" /r:"%FW%\System.Runtime.dll" ^
  /r:"%FW%\System.Threading.Tasks.dll" /r:"%FW%\System.Runtime.InteropServices.WindowsRuntime.dll" /r:System.Security.dll
if not exist "%BIN%" mkdir "%BIN%"
"%CSC%" /nologo /optimize+ /platform:anycpu /target:exe /out:"%BIN%\macshare-winhelper.new.exe" ^
  /r:System.Web.Extensions.dll /r:System.Management.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll %UIA% %WINRT% "%~dp0src\*.cs" || exit /b 1
rem The previous build may still be running (old.exe): then park the current one under another name.
del /q "%BIN%\macshare-winhelper.old*.exe" 2>nul
set OLD=macshare-winhelper.old.exe
if exist "%BIN%\%OLD%" set OLD=macshare-winhelper.old-%RANDOM%.exe
if exist "%BIN%\macshare-winhelper.exe" ren "%BIN%\macshare-winhelper.exe" %OLD%
ren "%BIN%\macshare-winhelper.new.exe" macshare-winhelper.exe
rem Multi-device's helper (docs/multi-device.md): the same sources with MULTI, several watched sides
rem (CaptureMulti.cs); only windows/mesh starts it. Without MULTI the code above is the one-to-one helper's.
"%CSC%" /nologo /optimize+ /platform:anycpu /target:exe /define:MULTI /out:"%BIN%\macshare-winhelper-multi.new.exe" ^
  /r:System.Web.Extensions.dll /r:System.Management.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll %UIA% %WINRT% "%~dp0src\*.cs" || exit /b 1
del /q "%BIN%\macshare-winhelper-multi.old*.exe" 2>nul
set OLD=macshare-winhelper-multi.old.exe
if exist "%BIN%\%OLD%" set OLD=macshare-winhelper-multi.old-%RANDOM%.exe
if exist "%BIN%\macshare-winhelper-multi.exe" ren "%BIN%\macshare-winhelper-multi.exe" %OLD%
ren "%BIN%\macshare-winhelper-multi.new.exe" macshare-winhelper-multi.exe
rem The calls' sound on this PC (windows/callaudio.js): its own .exe with its own manifest (calls\),
rem and the signed sparse package that gives it an identity (pack.ps1). A Windows app, not a console
rem one: Windows starts it by itself on a call (phoneCallActivation), and a console app opened a terminal.
"%CSC%" /nologo /optimize+ /platform:anycpu /target:winexe /out:"%BIN%\macshare-calls.new.exe" ^
  /win32manifest:"%~dp0calls\macshare-calls.manifest" /r:System.Web.Extensions.dll %WINRT% ^
  "%~dp0calls\Calls.cs" "%~dp0src\Json.cs" || exit /b 1
del /q "%BIN%\macshare-calls.old*.exe" 2>nul
set OLD=macshare-calls.old.exe
if exist "%BIN%\%OLD%" set OLD=macshare-calls.old-%RANDOM%.exe
if exist "%BIN%\macshare-calls.exe" ren "%BIN%\macshare-calls.exe" %OLD%
ren "%BIN%\macshare-calls.new.exe" macshare-calls.exe
rem Without PowerShell 7's module path (a pwsh terminal, CI): Windows PowerShell then loads its own PKI.
set PSModulePath=
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0calls\pack.ps1" -Bin "%BIN%" || exit /b 1
rem The input lane in the helper (native/tdfast, Lane.cs): tdfast.dll per architecture, with cargo.
call "%~dp0tdfast.cmd"
rem The virtual camera (windows/vcam.js), C++: built when Visual Studio's C++ tools are there.
call "%~dp0vcam\build.cmd" || exit /b 1
rem Real gamepad (windows/gamepad.js: Remote), C++ likewise.
call "%~dp0pad\build.cmd" || exit /b 1
rem The pointer back if the helper ends with it hidden (Program.cs: StartCursorGuard): C++ likewise.
call "%~dp0guard\build.cmd" || exit /b 1
rem The shared screen with Windows' own pointer (windows/native-screen.js): C++ likewise.
call "%~dp0capture\build.cmd" || exit /b 1
rem Windows 11's first-level right-click menu (windows/shellmenu.js): C++ likewise, and its sparse packages.
call "%~dp0shellmenu\build.cmd" || exit /b 1
rem The Full KVM build only (docs/full-kvm.md, TWINDESK_EDITION=full-kvm): the agent the service runs
rem on every desktop (Agent.cs, FULLKVM) and the service itself (windows\fullkvm\build.cmd).
if /i not "%TWINDESK_EDITION%"=="full-kvm" exit /b 0
"%CSC%" /nologo /optimize+ /platform:anycpu /target:exe /define:MULTI;FULLKVM /out:"%BIN%\macshare-winhelper-agent.exe" ^
  /r:System.Web.Extensions.dll /r:System.Management.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll %UIA% %WINRT% "%~dp0src\*.cs" || exit /b 1
call "%~dp0..\windows\fullkvm\build.cmd" || exit /b 1
