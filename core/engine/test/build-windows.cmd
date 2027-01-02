@echo off
rem The engine's pieces and their test programs with Microsoft's compiler, into out\. In a Visual Studio x64 prompt, with cargo
rem and OpenSSL in %OPENSSL% (else where its installer puts it). `build-windows.cmd engine`: only out\engine.exe (engine.cpp) and
rem out\twindesk-engine.exe (app.cpp).
setlocal enabledelayedexpansion
cd /d "%~dp0\.."
if not defined OPENSSL set "OPENSSL=%ProgramFiles%\OpenSSL"
for %%d in (out out\e out\t) do if not exist %%d mkdir %%d
set "RUSTFLAGS=-C target-feature=+crt-static"
cargo build --release --lib --manifest-path ..\tdfast\Cargo.toml || exit /b 1
set "cc=cl /nologo /c /MP /std:c++17 /O2 /EHsc /MT /W3 /WX /utf-8 /DUNICODE /D_UNICODE /DNOMINMAX /DWIN32_LEAN_AND_MEAN /D_CRT_SECURE_NO_WARNINGS /D_CRT_NONSTDC_NO_WARNINGS /D_SILENCE_CXX17_CODECVT_HEADER_DEPRECATION_WARNING"
set e=alerts phonestate appguard apppcapps terminals smb appcable apptools appairplay phonepicture webhost webcap webrecv pcmedia mpris unlockkeys unlockhost unlockclient proximitylock locksync svclink svclink_win fullkvmhelper fullkvm applockprompt iossign iossignhost nfc desktopinput appcam adb drive drivelink drivehost phonebackup vcard phoneout phonetray sockets tetherrelay tether weburl phonenet shareserver mounter foldershare mirrorsave androidfull usbadb phonemount vcam camdriver camshare phonephoto wired iosnet iosusb phonerelay androidrelay iosmesh airplay airplaynet airplaykeys playfair airplayhost appandroid appapi appdebug appwindows kdemoves tray words pads phoneremote firewall startlogin paddriver applaser ancs ancscall ancspeople apphud appcallaudio appcallwin appiphone appnear appnotifs apppairs appphone apppanel appseveral appsystem appremote appweb appplug ble callaudio callsound child_win clip clipone cliprules deck deckagents deckhere deckhost deckmodel decksys discovery disk displayshots dragin drop fclip filebox files filesmesh front fm fx2 fx2engine helper http https hub identity input keys kvm kvminput kvmmap kvmparts lane lantype layout layoutsync link links localapi loop loopback maclink macspaces meshedges meshkvm meshpairing meshserver meshstore netlink obs notifpop notifrules notifs notifylinux outbox pairing pairsync partials pastefiles pcscreen nativescreen phoneapps phonebridge phonehub phoneinput phonekeys phonekvm phonelock phoneshow phoneview places plugmodel plugstore portals presets program quiet receive remoteinput safe scrcpy screen screens sender server settings sound soundlocal soundmesh soundroute transfers turn upgrade web fetch fetch_win selfupdate updates wifiwin chats history applog debugdesk debuglocal meshdebug peerlogs watchdog devctl devlocal perf plughost plugins plugrun plugapp plugfiles plugsys plugwatch mdnshost webcert webhttp webhub webpush webserver
set list=
set e=%e% peerapps apppeerapps
set e=%e% macapps appmacapps
set e=%e% rzsolo apprzsolo
set e=%e% mediapos appmediapos
set e=%e% rzpick apprzpick
set e=%e% plays wakes appplays
set e=%e% screenset textfield textfield_win
set e=%e% screenlook
set e=%e% vddwin
set e=%e% clipact modules
set e=%e% btaudio
set e=%e% ownsound
set e=%e% mic appmic
set e=%e% appfullkvm
set e=%e% plugstream
set e=%e% plugwins
set e=%e% relay
set e=%e% phonetake
set e=%e% enginesview
set e=%e% iphonebt
set e=%e% phonemanage
set e=%e% phonekey
set e=%e% rezume rzlive rzshelf apprezume
set e=%e% sysapps appsysapps appkeep phoneterm pty_win
set e=%e% meshmgr appmeshmgr
set e=%e% appmac appmacdrag
set e=%e% flick appflick wallpaper appprogress fileshelf appshelf zipstream qrshare filemenu apphand
rem What a mouse's move, a sound, a picture or a file goes through is built for speed (quick.txt); the rest, two thirds, for size.
set /p quick=<quick.txt
set "quick= %quick% "
set fast=
for %%f in (%e%) do if exist %%f.cpp if "!quick: %%f =!"=="!quick!" (set list=!list! %%f.cpp) else set fast=!fast! %%f.cpp
set list=!list! board_win.cpp windows\png_win.cpp
%cc% /I"%OPENSSL%\include" /Foout\e\ !fast! png.cpp || exit /b 1
%cc:/O2=/O1% /I"%OPENSSL%\include" /Foout\e\ !list! || exit /b 1
rem The plugins' script engine, as its makers build it.
cl /nologo /c /MP /std:c11 /experimental:c11atomics /O2 /MT /w /utf-8 /DWIN32_LEAN_AND_MEAN /D_WIN32_WINNT=0x0601 /D_CRT_SECURE_NO_WARNINGS /Foout\e\ quickjs\quickjs.c quickjs\libregexp.c quickjs\libunicode.c quickjs\dtoa.c || exit /b 1
rem Node's address parser, as its makers wrote it.
%cc:/W3 /WX=/w% /Foout\e\ada.obj ..\ada\ada.cpp || exit /b 1
rc /nologo /fo out\engine.res windows\engine.rc || exit /b 1
rem The engine as a library: each program takes what it needs.
lib /nologo /out:out\engine.lib out\e\*.obj ..\tdfast\target\release\tdfast.lib || exit /b 1
set "libs=/LIBPATH:"%OPENSSL%\lib\VC\x64\MT" libssl_static.lib libcrypto_static.lib ws2_32.lib iphlpapi.lib crypt32.lib bcrypt.lib gdi32.lib advapi32.lib user32.lib ntdll.lib userenv.lib winmm.lib qwave.lib winhttp.lib shell32.lib synchronization.lib ole32.lib windowscodecs.lib"
%cc% /I"%OPENSSL%\include" /Foout\engine.obj engine.cpp || exit /b 1
link /nologo /MANIFEST:NO /OUT:out\engine.exe out\engine.obj out\engine.res out\engine.lib %libs% || exit /b 1
%cc% /bigobj /I"%OPENSSL%\include" /Foout\app.obj app.cpp || exit /b 1
link /nologo /MANIFEST:NO /MAP:out\twindesk-engine.map /OUT:out\twindesk-engine.exe out\app.obj out\engine.res out\engine.lib %libs% || exit /b 1
rem The login screen's program (machine.cpp), which the Full KVM service starts.
%cc% /I"%OPENSSL%\include" /Foout\machine.obj machine.cpp || exit /b 1
link /nologo /MANIFEST:NO /OUT:out\twindesk-machine.exe out\machine.obj out\engine.res out\engine.lib %libs% || exit /b 1
if "%1"=="engine" exit /b 0
set list=
for %%f in (peerapps) do set list=!list! test\%%f.cpp
for %%f in (macapps) do set list=!list! test\%%f.cpp
for %%f in (rzsolo) do set list=!list! test\%%f.cpp
for %%f in (mediapos) do set list=!list! test\%%f.cpp
for %%f in (plays) do set list=!list! test\%%f.cpp
for %%f in (screenset) do set list=!list! test\%%f.cpp
for %%f in (screenlook) do set list=!list! test\%%f.cpp
for %%f in (vddwin) do set list=!list! test\%%f.cpp
for %%f in (small) do set list=!list! test\%%f.cpp
for %%f in (btaudio) do set list=!list! test\%%f.cpp
for %%f in (ownsound) do set list=!list! test\%%f.cpp
for %%f in (mic) do set list=!list! test\%%f.cpp
for %%f in (plugstream) do set list=!list! test\%%f.cpp
for %%f in (relay) do set list=!list! test\%%f.cpp
for %%f in (enginesview) do set list=!list! test\%%f.cpp
for %%f in (iphonebt) do set list=!list! test\%%f.cpp
for %%f in (phonemanage) do set list=!list! test\%%f.cpp
for %%f in (phonekey) do set list=!list! test\%%f.cpp
for %%f in (rezume) do set list=!list! test\%%f.cpp
for %%f in (rzpick) do set list=!list! test\%%f.cpp
for %%f in (sysapps phoneterm) do set list=!list! test\%%f.cpp
for %%f in (flick fileshelf qrshare) do set list=!list! test\%%f.cpp
for %%f in (meshmgr) do set list=!list! test\%%f.cpp
for %%f in (alerts smb phonepicture webhost unlocks fullkvm iossign drive phonebackup phoneout tether phonenet foldershare phonesave phonemount cameras wired iosmesh airplay airplayhost chats debug debugdesk history searchindex ancs binmode board callaudio clip clipone deck deckagents deckhere deckmodel decksys dragging fclip finder guest host input joined json keeper keeping keys lane layout layoutsync localapi meshhost meshmover meshpair mover netwifi obs notifs pairing pairsync pcscreen pcwifi plugmodel queueing phoneapps phonebridge phonehub phonekvm phoneview radio receiving remoteinput safe sender sending solo sound soundmesh turn updates appwindows front spaces tray pads plughost plugins webhub) do set list=!list! test\%%f.cpp
%cc% /I"%OPENSSL%\include" /Foout\t\ !list! || exit /b 1
for %%p in (peerapps:peerapps) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (macapps:macapps) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (rzsolo:rzsolo) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (mediapos:mediapos) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (plays:plays) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (screenset:screenset) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (screenlook:screenlook) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (vddwin:vddwin) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (small:small) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (btaudio:btaudio) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (ownsound:ownsound) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (mic:mic) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (plugstream:plugstream) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (relay:relay) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (enginesview:enginesview) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (iphonebt:iphonebt) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (phonemanage:phonemanage) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (phonekey:phonekey) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (rezume:rezume) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (rzpick:rzpick) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (sysapps:sysapps phoneterm:phoneterm) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (flick:flick fileshelf:fileshelf qrshare:qrshare) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (meshmgr:meshmgr) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
for %%p in (alerts:alerts smb:smb phonepicture:phonepicture webhost:webhost unlocks:unlocks fullkvm:fullkvm iossign:iossign drive:drive phonebackup:phonebackup phoneout:phoneout tether:tether phonenet:phonenet foldershare:foldershare phonesave:phonesave phonemount:phonemount cameras:cameras wired:wired iosmesh:iosmesh airplay:airplay airplayhost:airplayhost chats:chats debug:debug debugdesk:debugdesk history:history searchindex:searchindex json:json remoteinput:remoteinput board:board sender:sender safe:safe pairsync:pairsync clip:clip clipone:clipone fclip:fclip deckmodel:deckmodel deck:deck decksys:decksys deckagents:deckagents obs:obs webhub:webhub deckhere:deckhere spaces:spaces appwindows:appwindows front:front layout:layout keys:keys layoutsync:layoutsync pairing:pairing meshpair:meshpair lane:lane input:input guest:guest keeper:keeper solo:solo sound:sound soundmesh:soundmesh finder:finder radio:ble netwifi:netlink pcwifi:wifiwin pcscreen:pcscreen phonekvm:phonekvm phonebridge:phonebridge phoneapps:phoneapps phoneview:phoneview phonehub:phonehub ancs:ancs callaudio:callaudio notifs:notifs turn:turn host:host meshhost:meshhost mover:mover meshmover:meshmover keeping:keeping receiving:receiving updates:updates queueing:outbox dragging:dragin sending:sending joined:joined plugmodel:plugmodel localapi:localapi tray:tray pads:pads plughost:plughost plugins:plugins) do for /f "tokens=1,2 delims=:" %%a in ("%%p") do (
  link /nologo /MANIFEST:NO /OUT:out\%%b-test.exe out\t\%%a.obj out\t\binmode.obj out\engine.res out\engine.lib %libs% || exit /b 1
)
