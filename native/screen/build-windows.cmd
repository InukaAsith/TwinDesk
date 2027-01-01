@echo off
rem Windows' native capture, encoder, decoder and viewer with TdStream: tdloop, which measures them, and tdscreen, which the
rem app starts.
rem In a Visual Studio x64 (or arm64) prompt, with cargo and OpenSSL in %OPENSSL% (else where its installer puts it).
setlocal
cd /d "%~dp0"
if not defined OPENSSL set "OPENSSL=%ProgramFiles%\OpenSSL"
set "RUSTFLAGS=-C target-feature=+crt-static"
cargo build --release --lib --manifest-path ..\tdstream\Cargo.toml || exit /b 1
set "ssl=/LIBPATH:"%OPENSSL%\lib\VC\x64\MT" libssl_static.lib libcrypto_static.lib iphlpapi.lib crypt32.lib"
if not exist out\obj mkdir out\obj
set "cc=cl /nologo /c /MP /std:c++17 /O2 /EHsc /MT /W3 /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_CRT_SECURE_NO_WARNINGS /I..\tdstream\include /I"%OPENSSL%\include""
set "libs=..\tdstream\target\release\tdstream.lib d3d11.lib dxgi.lib dxguid.lib d3dcompiler.lib mfplat.lib mf.lib mfuuid.lib strmiids.lib ole32.lib oleaut32.lib user32.lib gdi32.lib winmm.lib ws2_32.lib ntdll.lib userenv.lib bcrypt.lib advapi32.lib synchronization.lib dwmapi.lib runtimeobject.lib"
rem Opus: %OPUS%, else vcpkg's.
if not defined OPUS if defined VCPKG_INSTALLATION_ROOT (
  if not exist "%VCPKG_INSTALLATION_ROOT%\installed\x64-windows-static\lib\opus.lib" call "%VCPKG_INSTALLATION_ROOT%\vcpkg" install opus:x64-windows-static || exit /b 1
  set "OPUS=%VCPKG_INSTALLATION_ROOT%\installed\x64-windows-static"
)
if not defined OPUS echo No Opus& exit /b 1
set "cc=%cc% /I"%OPUS%\include" /I"%OPUS%\include\opus""
%cc% /Fo"out\obj\\" windows\share.cpp windows\wgc.cpp windows\view.cpp windows\fonts.cpp overlay.cpp windows\loop.cpp windows\program.cpp tdscreen.cpp rtc.cpp ..\tdrtc\peer.cpp ..\tdrtc\relay.cpp ..\tdrtc\sdp.cpp ..\tdrtc\rtp.cpp ..\tdrtc\srtp.cpp ..\tdrtc\stun.cpp || exit /b 1
link /nologo /OUT:out\tdloop.exe out\obj\share.obj out\obj\wgc.obj out\obj\view.obj out\obj\fonts.obj out\obj\overlay.obj out\obj\loop.obj %libs% || exit /b 1
%cc% /Fo"out\obj\engine-loop.obj" ..\engine\loop.cpp || exit /b 1
%cc% /Fo"out\obj\\" sound.cpp soundouts.cpp screensound.cpp tdsound.cpp test\soundreal.cpp || exit /b 1
%cc% /Fo"out\obj\wasapi.obj" windows\sound.cpp || exit /b 1
set "sound=out\obj\sound.obj out\obj\wasapi.obj "%OPUS%\lib\opus.lib" ole32.lib oleaut32.lib mmdevapi.lib avrt.lib propsys.lib user32.lib uuid.lib runtimeobject.lib"
link /nologo /OUT:out\tdscreen.exe out\obj\share.obj out\obj\wgc.obj out\obj\view.obj out\obj\fonts.obj out\obj\overlay.obj out\obj\program.obj out\obj\tdscreen.obj out\obj\rtc.obj out\obj\peer.obj out\obj\relay.obj out\obj\sdp.obj out\obj\rtp.obj out\obj\srtp.obj out\obj\stun.obj out\obj\engine-loop.obj out\obj\screensound.obj out\obj\soundouts.obj %sound% %libs% %ssl% || exit /b 1
rem The sound's program, and what tries this PC's sound.
link /nologo /OUT:out\tdsound.exe out\obj\tdsound.obj out\obj\soundouts.obj out\obj\peer.obj out\obj\relay.obj out\obj\sdp.obj out\obj\rtp.obj out\obj\srtp.obj out\obj\stun.obj out\obj\engine-loop.obj %sound% ws2_32.lib winmm.lib bcrypt.lib advapi32.lib ntdll.lib %ssl% || exit /b 1
link /nologo /OUT:out\soundreal.exe out\obj\soundreal.obj %sound% || exit /b 1
