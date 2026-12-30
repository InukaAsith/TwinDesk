@echo off
rem Windows' native capture, encoder, decoder and viewer with TdStream: tdloop, which measures them, and tdscreen, which the
rem app starts (no WebRTC in it yet).
rem In a Visual Studio x64 (or arm64) prompt, with cargo.
setlocal
cd /d "%~dp0"
set "RUSTFLAGS=-C target-feature=+crt-static"
cargo build --release --lib --manifest-path ..\tdstream\Cargo.toml || exit /b 1
if not exist out\obj mkdir out\obj
set "cc=cl /nologo /c /MP /std:c++17 /O2 /EHsc /MT /W3 /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_CRT_SECURE_NO_WARNINGS /DTD_NO_RTC /I..\tdstream\include"
set "libs=..\tdstream\target\release\tdstream.lib d3d11.lib dxgi.lib dxguid.lib d3dcompiler.lib mfplat.lib mf.lib mfuuid.lib strmiids.lib ole32.lib oleaut32.lib user32.lib gdi32.lib winmm.lib ws2_32.lib ntdll.lib userenv.lib bcrypt.lib advapi32.lib synchronization.lib"
%cc% /Fo"out\obj\\" windows\share.cpp windows\view.cpp windows\loop.cpp windows\program.cpp tdscreen.cpp || exit /b 1
link /nologo /OUT:out\tdloop.exe out\obj\share.obj out\obj\view.obj out\obj\loop.obj %libs% || exit /b 1
link /nologo /OUT:out\tdscreen.exe out\obj\share.obj out\obj\view.obj out\obj\program.obj out\obj\tdscreen.obj %libs% || exit /b 1
