// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Builds the Windows installer (npm run dist): the helper, a staging folder with the same layout
// as the repo (windows/, shared/protocol.js, windows-helper/bin/), then electron-builder → NSIS.
// For a phone as the peer it also carries adb (downloaded, scripts/fetch-adb.js) and the
// scrcpy server (mac/vendor/scrcpy-server) in windows/vendor/.
// The layout is kept so '../shared/protocol.js' and the helper path work unchanged; no asar, so
// the helper .exe and the .ps1 scripts are real files Windows can run.
// `node installer/build.js [x64] [arm64]`: one installer per architecture, x64 when none is named.
// `node installer/build.js store [x64] [arm64]`: the Microsoft Store's MSIX instead (one per
// architecture, for Partner Center; installer/store-manifest.xml, windows/storepkg.js). It leaves
// out the calls' sparse package and its certificate, and refuses an iOS signer built with any-ipa.
// The x64 one keeps the name every release has used; arm64 gets -arm64 (the update check picks by
// that). One AnyCPU helper .exe serves both (build.cmd).
// `node installer/build.js portable [x64] [arm64]`: TwinDesk Portable (windows/portable.js), one .exe that
// runs without installing: the normal build, without the calls' sound package (it needs an install).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const builder = process.argv.includes('native') ? null : require('electron-builder');
const { fetchAdb } = require('../scripts/fetch-adb');

const WIN = path.join(__dirname, '..');
const ROOT = path.join(WIN, '..');
const STAGE = path.join(WIN, 'dist', 'stage');
const pkg = require(path.join(WIN, 'package.json'));
// `release`: TwinDesk 4 as the installer everybody gets: this app with the native window and engine in place of Electron and
// Node.js, in the same installer (the same id, folder and rules), so it goes over the one that's installed.
// The programs are x64, on ARM too (Windows 11 runs them); what loads into Windows itself is there for both.
const RELEASE = process.argv.includes('release');
const VERSION = process.env.TWINDESK_VERSION || pkg.version;
const electronVersion = process.argv.includes('native') || RELEASE ? '' : require(path.join(WIN, 'node_modules', 'electron', 'package.json')).version;

// The Full KVM build (docs/full-kvm.md, TWINDESK_EDITION=full-kvm): windows/fullkvm and shared/fullkvm
// (the service, its agent and the tab); the normal installers have none of it, and the
// Full KVM one is named apart. Never the Store's (its MSIX can't carry services).
const FULL_KVM = process.env.TWINDESK_EDITION === 'full-kvm';
const SKIP = new Set(['node_modules', 'dist', 'installer', 'docker', 'test', 'package-lock.json', ...(FULL_KVM ? ['service', 'build.cmd'] : ['fullkvm'])]); // tests (mesh/test) stay out of the package
const STORE = process.argv.includes('store');
const PORTABLE = process.argv.includes('portable') || process.argv.includes('native'); // native: no packages to install either
if (PORTABLE && (FULL_KVM || STORE)) throw new Error('TwinDesk Portable is the normal build only (no Full KVM, no Store)');
// `native`: TwinDesk 4's preview, a folder: this app under the native shell (core/shell/build-windows.cmd) and Node.js in
// place of Electron, with settings and ports of its own. x64 only.
const NATIVE = process.argv.includes('native');
const ARGS = process.argv.slice(2).filter((a) => a !== 'store' && a !== 'portable' && a !== 'native' && a !== 'release');
const ARCHS = ARGS.length ? ARGS : ['x64'];
// Partner Center › TwinDesk › Product identity.
const STORE_ID = { identityName: 'InukaAsith.TwinDesk', publisher: 'CN=C369DC02-ED00-44E8-B6A6-C553635C0E0D', publisherDisplayName: 'Inuka Asith' };
for (const a of ARCHS) if (a !== 'x64' && a !== 'arm64') throw new Error('Unknown architecture ' + a + ' (x64 or arm64)');

function copy(from, to, filter = () => true) {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) if (filter(name)) copy(path.join(from, name), path.join(to, name));
  } else {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
}

// Runtime dependencies (and theirs) from windows/node_modules.
function copyDeps(names, seen = new Set()) {
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const dir = path.join(WIN, 'node_modules', name);
    copy(dir, path.join(STAGE, 'node_modules', name));
    copyDeps(Object.keys(require(path.join(dir, 'package.json')).dependencies || {}), seen);
  }
}

async function main() {
  // ios-signer/build.cmd: any IPA the person picks in the Full KVM build only (it isn't signed); in the installer,
  // TwinDesk Portable and the Store's copy, TwinDesk's own only.
  if (FULL_KVM && !STORE) process.env.TWINDESK_SIGNER_ANY_IPA = '1'; else delete process.env.TWINDESK_SIGNER_ANY_IPA;
  // The helper needs Windows' C# compiler; elsewhere (a Mac) the installer reuses the .exe already
  // in windows-helper/bin/, e.g. one taken from the last release.
  if (process.platform === 'win32') {
    console.log('Building the helper…');
    execFileSync('cmd.exe', ['/c', path.join(ROOT, 'windows-helper', 'build.cmd')], { stdio: 'inherit' });
  } else if (!fs.existsSync(path.join(ROOT, 'windows-helper', 'bin', 'macshare-winhelper.exe'))) {
    throw new Error('Not on Windows: put a built macshare-winhelper.exe in windows-helper/bin/ first');
  } else {
    console.log('Not on Windows: using the helper already in windows-helper/bin/');
  }

  console.log('Staging…');
  fs.rmSync(STAGE, { recursive: true, force: true });
  copy(WIN, path.join(STAGE, 'windows'), (name) => !SKIP.has(name));
  // Every shared module (a list missed new ones: the app then failed on its first require), and the
  // pages' styles and the call window (phonehub.css, callpop.html).
  copy(path.join(ROOT, 'shared'), path.join(STAGE, 'shared'), (name) => name === 'ui' || name === 'lang' || name === 'gi' || name === 'web' || name === 'airplay' || name === 'playfair.wasm' || /\.webp$/.test(name) || (FULL_KVM && name === 'fullkvm') || /\.(js|css|html)$/.test(name)); // airplay: the AirPlay receiver
  if (FULL_KVM) {
    for (const f of [path.join('windows-helper', 'bin', 'macshare-winhelper-agent.exe'), path.join('windows', 'fullkvm', 'bin', 'twindesk-fullkvm.exe')]) {
      if (!fs.existsSync(path.join(ROOT, f))) throw new Error('The Full KVM build needs ' + f + ' (windows-helper\\build.cmd with TWINDESK_EDITION=full-kvm, on Windows)');
      copy(path.join(ROOT, f), path.join(STAGE, f));
    }
  }
  // TwinDesk Web (shared/web/webwire.js): its server pieces, the page a browser loads (web/), and the
  // phone app's viewer and remote it reuses (android-web/).
  copy(path.join(ROOT, 'web'), path.join(STAGE, 'web'), (name) => name !== 'shortcuts-src');
  copy(path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'web'), path.join(STAGE, 'android-web'));
  copy(path.join(ROOT, 'windows-helper', 'bin', 'macshare-winhelper.exe'),
    path.join(STAGE, 'windows-helper', 'bin', 'macshare-winhelper.exe'));
  // iPhone app signing's helper (ios-signer/, shared/iossign.js): optional, built with cargo.
  if (process.platform === 'win32') {
    try { execFileSync('cmd.exe', ['/c', path.join(ROOT, 'ios-signer', 'build.cmd')], { stdio: 'inherit' }); } catch { console.log('note: the iOS signing helper didn’t build'); }
  }
  if (STORE) checkSigner();
  if (fs.existsSync(path.join(ROOT, 'ios-signer', 'bin'))) copy(path.join(ROOT, 'ios-signer', 'bin'), path.join(STAGE, 'ios-signer', 'bin'));
  else console.log('note: no ios-signer/bin — iPhone app signing is left out (ios-signer/build.cmd, with cargo)');
  // An iPhone's screen and input through the USB cable (ios-control/, shared/iosusb.js; Apple Devices or
  // iTunes there for its USB): optional too, built by windows/docker/inside.sh (cargo-xwin) or ios-control/build.cmd.
  if (process.platform === 'win32') {
    try { execFileSync('cmd.exe', ['/c', path.join(ROOT, 'ios-control', 'build.cmd')], { stdio: 'inherit' }); } catch { console.log('note: the iOS control helper didn’t build'); }
  }
  // Its own .exe only: Linux's is built in the same folder.
  const iosControl = ['x64', 'arm64'].filter((a) => fs.existsSync(path.join(ROOT, 'ios-control', 'bin', a, 'twindesk-ios-control.exe')));
  for (const a of iosControl) copy(path.join(ROOT, 'ios-control', 'bin', a, 'twindesk-ios-control.exe'), path.join(STAGE, 'ios-control', 'bin', a, 'twindesk-ios-control.exe'));
  if (!iosControl.length) console.log('note: no ios-control/bin/*/twindesk-ios-control.exe — an iPhone on the cable shows nothing (ios-control/build.cmd, with cargo)');
  // Multi-device's helper (several watched sides, docs/multi-device.md): the same sources built with MULTI.
  const multiHelper = path.join(ROOT, 'windows-helper', 'bin', 'macshare-winhelper-multi.exe');
  if (fs.existsSync(multiHelper)) copy(multiHelper, path.join(STAGE, 'windows-helper', 'bin', 'macshare-winhelper-multi.exe'));
  else console.log('note: no windows-helper/bin/macshare-winhelper-multi.exe — Multi-device uses the one-to-one helper (one edge)');
  for (const a of ARCHS) {
    const from = path.join(ROOT, 'windows-helper', 'bin', 'twindesk-capture-' + a + '.exe');
    if (fs.existsSync(from)) copy(from, path.join(STAGE, 'windows-helper', 'bin', path.basename(from)));
    else console.log('note: no twindesk-capture for ' + a + ' — Share screen › Capture offers Original (Chromium) only');
  }
  // The calls' sound on this PC (callaudio.js): its .exe, its signed package and that certificate.
  // Not in the Store's MSIX: it has no phone line capabilities (store-manifest.xml).
  for (const f of STORE || PORTABLE ? [] : ['macshare-calls.exe', 'twindesk-calls.msix', 'twindesk-calls.cer']) { // not portable: a package to install
    const from = path.join(ROOT, 'windows-helper', 'bin', f);
    if (fs.existsSync(from)) copy(from, path.join(STAGE, 'windows-helper', 'bin', f));
    else console.log('note: no windows-helper/bin/' + f + ' — calls won’t play on the PC (build the helper on Windows)');
  }
  // Windows 11's first-level right-click menu (shellmenu.js): the menu's DLL and its signed sparse
  // package for each architecture, trusted by the calls' certificate above. Not in the Store's MSIX
  // or the portable build (each a package of its own to register).
  for (const a of STORE || PORTABLE ? [] : ['x64', 'arm64']) {
    for (const f of [`twindesk-shell-${a}.dll`, `twindesk-shell-${a}.msix`]) {
      const from = path.join(ROOT, 'windows-helper', 'bin', f);
      if (fs.existsSync(from)) copy(from, path.join(STAGE, 'windows-helper', 'bin', f));
      else console.log('note: no windows-helper/bin/' + f + ' — on Windows 11 TwinDesk stays under Show more options there (build the helper with Visual Studio’s C++ tools)');
    }
  }
  // Camera › Virtual camera (vcam.js): its media source for each Windows architecture and the .exe
  // that adds and feeds it (built when Visual Studio's C++ tools are there).
  for (const f of ['twindesk-vcam.exe', 'twindesk-vcam-x64.dll', 'twindesk-vcam-arm64.dll']) {
    const from = path.join(ROOT, 'windows-helper', 'bin', f);
    if (fs.existsSync(from)) copy(from, path.join(STAGE, 'windows-helper', 'bin', f));
    else console.log('note: no windows-helper/bin/' + f + ' — no virtual camera there (build the helper with Visual Studio’s C++ tools)');
  }
  // The input lane in the helper (core/tdfast, Lane.cs): tdfast.dll for each Windows architecture
  // (Lane.cs loads its own); without it the helper says so and Node keeps its own lane.
  for (const a of ['x64', 'arm64']) {
    const from = path.join(ROOT, 'windows-helper', 'bin', a, 'tdfast.dll');
    if (fs.existsSync(from)) copy(from, path.join(STAGE, 'windows-helper', 'bin', a, 'tdfast.dll'));
    else console.log('note: no windows-helper/bin/' + a + '/tdfast.dll — the input lane stays in Node there (build the helper with cargo)');
  }
  // Remote › Real gamepad (gamepad.js): the Xbox 360 controller's feeder, likewise C++.
  // The pointer back if the helper ends with it hidden (windows-helper/guard): without it the helper does that itself.
  const guard = path.join(ROOT, 'windows-helper', 'bin', 'twindesk-cursor.exe');
  if (fs.existsSync(guard)) copy(guard, path.join(STAGE, 'windows-helper', 'bin', 'twindesk-cursor.exe'));
  const pad = path.join(ROOT, 'windows-helper', 'bin', 'twindesk-pad.exe');
  if (fs.existsSync(pad)) copy(pad, path.join(STAGE, 'windows-helper', 'bin', 'twindesk-pad.exe'));
  else console.log('note: no windows-helper/bin/twindesk-pad.exe — no Real gamepad there (build the helper with Visual Studio’s C++ tools)');
  // A phone: its screen, apps and input go through adb and scrcpy-server (phone-bridge.js).
  if (!fs.existsSync(path.join(WIN, 'vendor', 'scrcpy-server'))) {
    copy(path.join(ROOT, 'mac', 'vendor', 'scrcpy-server'), path.join(STAGE, 'windows', 'vendor', 'scrcpy-server'));
  }
  // Mirroring › Skip adbd: the relay on the phone beside it (core/adb-relay).
  copy(path.join(ROOT, 'mac', 'vendor', 'twindesk-callsound.jar'), path.join(STAGE, 'windows', 'vendor', 'twindesk-callsound.jar')); // a call's sound (shared/callsound.js)
  if (!fs.existsSync(path.join(WIN, 'vendor', 'twindesk-relay.jar'))) {
    copy(path.join(ROOT, 'mac', 'vendor', 'twindesk-relay.jar'), path.join(STAGE, 'windows', 'vendor', 'twindesk-relay.jar'));
  }
  await fetchAdb(path.join(STAGE, 'windows', 'vendor', 'adb'));
  // TwinDesk for Android with notification access isn't packaged: Install downloads it from the
  // release (shared/androidfull.js).
  for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES', 'README.md', 'licenses']) {
    if (fs.existsSync(path.join(ROOT, f))) copy(path.join(ROOT, f), path.join(STAGE, f));
  }
  copyDeps(Object.keys(pkg.dependencies || {}));
  fs.writeFileSync(path.join(STAGE, 'package.json'), JSON.stringify({
    name: pkg.name, productName: pkg.productName, version: pkg.version, description: pkg.description,
    license: pkg.license, author: 'inukaasith', main: 'windows/main.js', dependencies: pkg.dependencies,
  }, null, 2));

  if (PORTABLE && !NATIVE) require('./portable-launcher').install(); // never deletes a running TwinDesk's files
  for (const p of ['windows/app.html', 'windows/mesh/app.html']) require('../../tools/join-scripts').join(STAGE, p); // a window reads a few files, not a hundred
  if (NATIVE) return packNative();
  if (RELEASE) return packRelease();
  const packed = await require('../../tools/make-apppack').make(STAGE);
  console.log(`app.pack: ${packed.count} modules`); // a start reads one file, not hundreds (shared/apppack.js)

  for (const arch of ARCHS) await (STORE ? packStore(arch) : PORTABLE ? packPortable(arch) : pack(arch));
}

// The Store's copy signs TwinDesk for iPhone only (ios-signer/build.cmd without
// TWINDESK_SIGNER_ANY_IPA, unset for it in main()): the signer this PC can run is asked what it does.
function checkSigner() {
  const bin = path.join(ROOT, 'ios-signer', 'bin');
  if (!fs.existsSync(bin)) return;
  for (const a of fs.readdirSync(bin)) {
    const exe = path.join(bin, a, 'twindesk-ios-signer.exe');
    if (a !== process.arch) continue; // the other architecture's can't run here: built in the same run, same features
    if (!fs.existsSync(exe)) continue;
    if (process.platform !== 'win32') throw new Error('Not on Windows: can’t check ' + exe + ' is built without any-ipa (build the Store package on Windows)');
    const out = execFileSync(exe, [], { input: '{"op":"info"}\n', timeout: 20000 }).toString();
    const info = out.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m && m.ev === 'info');
    if (!info) throw new Error(exe + ' didn’t say what it does');
    if (info.anyIpa !== false) throw new Error(exe + ' is built with any-ipa: rebuild it without TWINDESK_SIGNER_ANY_IPA for the Store');
  }
}

// electron-builder's makeappx and makepri (winCodeSign 2.6.0) are from 2017's SDK and refuse the
// newer parts of store-manifest.xml (uap13: the calls): the installed Windows SDK's, newest first,
// go in their place in its cache (the same tools windows-helper/calls/pack.ps1 uses).
let toolsDone = false;
async function newerAppxTools() {
  if (toolsDone || process.platform !== 'win32') return;
  toolsDone = true;
  const vendor = await require('app-builder-lib/out/binDownload').getBin('winCodeSign');
  const kits = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  const vers = fs.existsSync(kits) ? fs.readdirSync(kits).filter((v) => /^10\./.test(v))
    .sort((a, b) => b.split('.').map(Number).reduce((r, x, i) => r || x - Number(a.split('.')[i]), 0)) : [];
  for (const a of ['x64', 'x86', 'arm64']) {
    const dest = path.join(vendor, 'windows-10', a === 'x86' ? 'ia32' : a);
    if (!fs.existsSync(dest)) continue;
    const from = vers.map((v) => path.join(kits, v, a)).find((d) => fs.existsSync(path.join(d, 'makeappx.exe')));
    if (!from) throw new Error('No Windows SDK makeappx.exe for ' + a + ': install the Windows 10/11 SDK');
    for (const f of ['makeappx.exe', 'makepri.exe']) if (fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(dest, f));
    console.log('appx tools from ' + from);
  }
}

// The Microsoft Store's MSIX (appx target): unsigned, Partner Center signs it.
async function packStore(arch) {
  await newerAppxTools();
  if (FULL_KVM) throw new Error('No Store package for the Full KVM build');
  const name = 'TwinDesk-Store-' + pkg.version + '-' + arch + '.msix';
  console.log('Packaging the Store MSIX for ' + arch + '…');
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('appx', builder.Arch[arch]),
    projectDir: WIN,
    config: {
      appId: 'org.macshare.windows',
      productName: 'TwinDesk',
      copyright: 'Copyright (C) 2026 inukaasith',
      electronVersion,
      // installer/appx: the Store's logos (from icon.png).
      directories: { app: STAGE, output: path.join(WIN, 'dist'), buildResources: __dirname },
      asar: false,
      npmRebuild: false,
      win: { icon: path.join(__dirname, 'icon.ico'), executableName: 'TwinDesk' },
      appx: {
        ...STORE_ID,
        applicationId: 'TwinDesk', // windows/storepkg.js AUMID
        displayName: 'TwinDesk',
        backgroundColor: 'transparent',
        languages: ['en-US', 'pt-BR', 'ru-RU', 'tr-TR', 'zh-CN'],
        customManifestPath: path.join(__dirname, 'store-manifest.xml'),
        artifactName: name,
      },
    },
  });
  console.log('Done: ' + path.join(WIN, 'dist', name));
}

async function pack(arch, prepackaged) {
  const name = (FULL_KVM ? 'TwinDesk-FullKVM-Setup-' : 'TwinDesk-Setup-') + VERSION + (arch === 'x64' ? '' : '-' + arch) + '.exe';
  console.log('Packaging ' + arch + '…');
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch[arch]),
    projectDir: WIN,
    ...(prepackaged ? { prepackaged } : {}),
    config: {
      appId: 'org.macshare.windows',
      productName: 'TwinDesk',
      copyright: 'Copyright (C) 2026 inukaasith',
      electronVersion: electronVersion || '44.0.0', // release: has none, electron-builder only asks
      ...(prepackaged ? { extraMetadata: { version: VERSION } } : {}),
      directories: { app: prepackaged ? path.join(prepackaged, 'resources', 'app') : STAGE, output: path.join(WIN, 'dist') },
      asar: false,
      npmRebuild: false,
      win: {
        icon: path.join(__dirname, 'icon.ico'),
        executableName: 'TwinDesk',
        // electron-builder signs with WIN_CSC_LINK when supplied. Don't silently release an
        // unsigned installer after the signing secret has been configured.
        forceCodeSigning: Boolean(process.env.WIN_CSC_LINK),
      },
      nsis: {
        oneClick: false,
        perMachine: true,
        allowElevation: true,
        allowToChangeInstallationDirectory: true,
        installerIcon: path.join(__dirname, 'icon.ico'),
        uninstallerIcon: path.join(__dirname, 'icon.ico'),
        license: path.join(ROOT, 'LICENSE'),
        include: path.join(__dirname, FULL_KVM ? 'installer-fullkvm.nsh' : 'installer.nsh'),
        shortcutName: 'TwinDesk',
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        runAfterFinish: true,
        artifactName: name,
      },
    },
  });
  console.log('Done: ' + path.join(WIN, 'dist', name));
}

// TwinDesk Portable: electron-builder's portable .exe, which unpacks the app each run (as the user:
// Run as administrator gives it its full level, windows/portable.js).
// The folder electron-builder would have made, with our own programs: TwinDesk.exe, its engine, and resources\\app.
function packRelease() {
  const out = path.join(WIN, 'dist', 'release-unpacked'), app = path.join(out, 'resources', 'app'), native = path.join(ROOT, 'core');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(app), { recursive: true });
  fs.renameSync(STAGE, app);
  // The engine is x64 on every PC and starts its own kind (iossignhost.cpp, iosusb.cpp); AirPlay's playfair is built into it.
  for (const d of ['ios-signer', 'ios-control']) fs.rmSync(path.join(app, d, 'bin', 'arm64'), { recursive: true, force: true });
  const fair = path.join(app, 'shared', 'airplay', 'playfair');
  if (fs.existsSync(fair)) for (const f of fs.readdirSync(fair)) if (f !== 'LICENSE.md') fs.rmSync(path.join(fair, f), { recursive: true, force: true });
  for (const f of ['package.json', path.join('windows', 'package.json')]) {
    const m = JSON.parse(fs.readFileSync(path.join(app, f), 'utf8'));
    fs.writeFileSync(path.join(app, f), JSON.stringify({ ...m, version: VERSION }, null, 2));
  }
  const unused = require('../../tools/leave-unused').leave(app); // the engine runs none of them
  console.log(`${unused.gone.length} scripts of Node's left out, ${unused.left} stay`);
  fs.writeFileSync(path.join(app, 'release'), VERSION); // the app's own name, ports and settings (core/engine/app.cpp)
  copy(path.join(native, 'shell', 'page'), path.join(app, 'core', 'shell', 'page'));
  copy(path.join(native, 'engine', 'page-state.json'), path.join(app, 'core', 'engine', 'page-state.json'));
  for (const f of ['tdscreen.exe', 'tdsound.exe']) copy(path.join(native, 'screen', 'out', f), path.join(app, 'core', 'screen', 'out', f));
  fs.copyFileSync(path.join(native, 'shell', 'out', 'twindesk-shell.exe'), path.join(out, 'TwinDesk.exe'));
  fs.copyFileSync(path.join(native, 'engine', 'out', 'twindesk-engine.exe'), path.join(out, 'TwinDesk Engine.exe'));
  if (FULL_KVM) copy(path.join(native, 'engine', 'out', 'twindesk-machine.exe'), path.join(app, 'windows', 'fullkvm', 'bin', 'twindesk-machine.exe'));
  // Microsoft's own WebView2 installer, for a Windows 10 without it (installer.nsh): the pages open in it.
  const web = path.join(WIN, 'dist', 'MicrosoftEdgeWebview2Setup.exe');
  if (!fs.existsSync(web)) throw new Error('Needs ' + web + ' (https://go.microsoft.com/fwlink/p/?LinkId=2124703)');
  fs.copyFileSync(web, path.join(app, 'windows', 'MicrosoftEdgeWebview2Setup.exe'));
  return (async () => { for (const a of ARCHS) await (PORTABLE ? packPortable(a, out) : pack(a, out)); })();
}

function packNative() {
  const out = path.join(WIN, 'dist', 'TwinDesk 4 Preview'), shell = path.join(ROOT, 'core', 'shell');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.renameSync(STAGE, path.join(out, 'app'));
  for (const d of ['node', 'page']) copy(path.join(shell, d), path.join(out, 'app', 'core', 'shell', d));
  fs.copyFileSync(path.join(shell, 'out', 'twindesk-shell.exe'), path.join(out, 'TwinDesk 4 Preview.exe'));
  for (const f of ['tdscreen.exe', 'tdsound.exe']) copy(path.join(ROOT, 'core', 'screen', 'out', f), path.join(out, 'app', 'core', 'screen', 'out', f)); // shared/tdsend.js; the sound of the app without Node.js
  copy(path.join(ROOT, 'core', 'screen', 'out', 'tdscreen.exe'), path.join(out, 'app', 'native', 'screen', 'out', 'tdscreen.exe')); // the old app's shared/tdsend.js looks there
  const engine = path.join(ROOT, 'core', 'engine', 'out', 'engine.exe');
  if (fs.existsSync(engine)) fs.copyFileSync(engine, path.join(out, 'TwinDesk 4 Engine.exe')); // the C++ engine by itself (core/engine/engine.cpp)
  // The same app without Node.js, beside it: its own name, folder and ports (core/engine/app.cpp).
  const own = path.join(ROOT, 'core', 'engine', 'out', 'twindesk-engine.exe');
  if (fs.existsSync(own)) {
    fs.copyFileSync(path.join(shell, 'out', 'twindesk-shell.exe'), path.join(out, 'TwinDesk 4 Test.exe'));
    fs.copyFileSync(own, path.join(out, 'TwinDesk 4 Test Engine.exe'));
    const login = path.join(ROOT, 'core', 'engine', 'out', 'twindesk-machine.exe'); // Full KVM's, at the login screen
    if (FULL_KVM && fs.existsSync(login)) fs.copyFileSync(login, path.join(out, 'twindesk-machine.exe'));
    copy(path.join(ROOT, 'core', 'engine', 'page-state.json'), path.join(out, 'app', 'core', 'engine', 'page-state.json'));
  }
  fs.copyFileSync(process.execPath, path.join(out, 'node.exe'));
  fs.writeFileSync(path.join(out, 'app', 'preview.json'), JSON.stringify({ name: 'TwinDesk 4 Preview', settings: { app: { tcpPort: 47810, udpPort: 47811, menu: { on: false } } } }, null, 2));
  console.log('Done: ' + out);
}

async function packPortable(arch, prepackaged) {
  const name = 'TwinDesk-Portable-' + VERSION + (arch === 'x64' ? '' : '-' + arch) + '.exe';
  console.log('Packaging TwinDesk Portable for ' + arch + '…');
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('portable', builder.Arch[arch]),
    projectDir: WIN,
    ...(prepackaged ? { prepackaged } : {}),
    config: {
      appId: 'org.macshare.windows',
      productName: 'TwinDesk',
      copyright: 'Copyright (C) 2026 inukaasith',
      electronVersion: electronVersion || '44.0.0',
      ...(prepackaged ? { extraMetadata: { version: VERSION } } : {}),
      directories: { app: prepackaged ? path.join(prepackaged, 'resources', 'app') : STAGE, output: path.join(WIN, 'dist') },
      asar: false,
      npmRebuild: false,
      win: { icon: path.join(__dirname, 'icon.ico'), executableName: 'TwinDesk', forceCodeSigning: Boolean(process.env.WIN_CSC_LINK) },
      portable: { artifactName: name, requestExecutionLevel: 'user', unpackDirName: 'TwinDesk-Portable' },
    },
  });
  console.log('Done: ' + path.join(WIN, 'dist', name));
}

main().catch((e) => { console.error(e); process.exit(1); });
