@echo off
rem The Windows shell: out\twindesk-shell.exe. In a Visual Studio x64 prompt. WebView2's kit comes from NuGet; what it opens
rem pages with is part of Windows 11 and comes with Edge.
setlocal
cd /d "%~dp0"
set WV=1.0.4443.33
if not exist out mkdir out
if not exist out\webview2-%WV%\build (
  curl -sSLf -o out\webview2.zip https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/%WV%/microsoft.web.webview2.%WV%.nupkg || exit /b 1
  mkdir out\webview2-%WV% 2>nul
  "%SystemRoot%\System32\tar.exe" -xf out\webview2.zip -C out\webview2-%WV% || exit /b 1
)
set K=out\webview2-%WV%\build\native
rc /nologo /fo out\shell.res windows\shell.rc || exit /b 1
cl /nologo /MP /std:c++17 /O2 /GL /EHsc /MT /W4 /WX /wd4100 /wd4324 /utf-8 /permissive- /D_CRT_SECURE_NO_WARNINGS /DUNICODE /D_UNICODE /DNOMINMAX /D_WIN32_WINNT=0x0A00 /external:W0 /external:I%K%\include /Foout\ ^
  windows\main.cpp windows\window.cpp windows\drawn.cpp windows\behind.cpp windows\system.cpp windows\shelf.cpp windows\picture.cpp windows\toast.cpp windows\plugin.cpp out\shell.res ^
  /link /LTCG /OPT:REF,ICF /MANIFEST:NO /SUBSYSTEM:WINDOWS /OUT:out\twindesk-shell.exe %K%\x64\WebView2LoaderStatic.lib ^
  user32.lib gdi32.lib ole32.lib oleaut32.lib shell32.lib shlwapi.lib advapi32.lib crypt32.lib dwmapi.lib d2d1.lib dwrite.lib comctl32.lib windowscodecs.lib wtsapi32.lib propsys.lib runtimeobject.lib uuid.lib version.lib ws2_32.lib winhttp.lib || exit /b 1
