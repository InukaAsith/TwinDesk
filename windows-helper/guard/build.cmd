@echo off
rem TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
rem Builds bin\twindesk-cursor.exe (guard.cpp): it gives the pointer back if the helper ends with it hidden. x64:
rem Windows 11 on ARM runs it too, elsewhere the helper guards itself. Without Visual Studio's C++ tools nothing is built and it does so as well.
setlocal
set VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe
if not exist "%VSWHERE%" goto none
set VS=
for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set VS=%%i
if not defined VS goto none
set BIN=%~dp0..\bin
if not exist "%BIN%" mkdir "%BIN%"
call "%VS%\VC\Auxiliary\Build\vcvarsall.bat" x64 >nul || exit /b 1
cl /nologo /O1 /MT /W4 /WX /std:c++17 /DUNICODE /D_UNICODE /Fo"%BIN%\guard.obj" "%~dp0guard.cpp" ^
  /link /SUBSYSTEM:WINDOWS /OUT:"%BIN%\twindesk-cursor.new.exe" user32.lib gdi32.lib || exit /b 1
del /q "%BIN%\guard.obj" "%BIN%\twindesk-cursor.old*.exe" 2>nul
if exist "%BIN%\twindesk-cursor.exe" ren "%BIN%\twindesk-cursor.exe" twindesk-cursor.old-%RANDOM%.exe
ren "%BIN%\twindesk-cursor.new.exe" twindesk-cursor.exe
echo built twindesk-cursor.exe
exit /b 0

:none
echo note: no Visual Studio C++ tools: twindesk-cursor.exe isn't built, the helper guards the pointer itself
exit /b 0
