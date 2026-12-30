@echo off
rem Windows' native capture, encoder, decoder and viewer with TdStream, and tdloop, which measures them.
rem In a Visual Studio x64 (or arm64) prompt, with cargo.
setlocal
cd /d "%~dp0"
set "RUSTFLAGS=-C target-feature=+crt-static"
cargo build --release --lib --manifest-path ..\tdstream\Cargo.toml || exit /b 1
if not exist out\obj mkdir out\obj
cl /nologo /std:c++17 /O2 /EHsc /MT /W3 /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /I..\tdstream\include /Fo"out\obj\\" ^
  windows\share.cpp windows\view.cpp windows\loop.cpp ..\tdstream\target\release\tdstream.lib ^
  /link /OUT:out\tdloop.exe d3d11.lib dxgi.lib dxguid.lib d3dcompiler.lib mfplat.lib mf.lib mfuuid.lib strmiids.lib ^
  ole32.lib oleaut32.lib user32.lib gdi32.lib winmm.lib ws2_32.lib ntdll.lib userenv.lib bcrypt.lib advapi32.lib synchronization.lib || exit /b 1
