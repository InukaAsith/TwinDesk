// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The file managers' menus and what they start (filemenu.h) against today's: linux/sendto.js, windows/{sendto,explorer,shellmenu}.js,
// shared/{foldermenu,phonelinks,menuitems}.js. Both write into folders of their own; Windows' programs are only noted.
//   node test/filemenu.js out/filemenu-test [seed]
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const { spawnSync } = require('child_process');
const seed = Number(process.argv[3] || Date.now() % 1e6);
let r = seed; const rnd = (n) => { r = (r * 1103515245 + 12345) % 2147483648; return Math.floor(r / 2147483648 * n); };
const pick = (l) => l[rnd(l.length)];
const top = path.resolve(__dirname, '../../..'), root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-menu-')));
const at = (...p) => path.join(root, ...p);

// ---- today's, with Electron and the programs in place of the real ones ----
const exe = '/opt/Twin "Desk`/twin\'desk', appPath = '/src/app x';
let packaged = true, did = [], items = {}, classic = false, pack = { ok: true };
const app = { get isPackaged() { return packaged; }, getAppPath: () => appPath, getPath: () => at('appdata') };
const load = Module._load;
Module._load = function (name, from, ...x) {
  if (name === 'electron') return { app, shell: {
    writeShortcutLink: (f, how, o) => { did.push({ link: path.basename(f), how, o }); fs.writeFileSync(f, o.args); return true; }, readShortcutLink: (f) => ({ args: fs.readFileSync(f, 'utf8') }) } };
  if (name === './storepkg' || name === './storepkg.js') return { launcher: () => exe, STORE: false };
  if (name === './portable') return { ON: false, EXE: '' };
  if (name === './ps') return { script: (n, a) => { const { Name, Version, Msix, Root, ...rest } = a; did.push({ package: rest }); return Promise.resolve(JSON.stringify(pack)); } };
  if (name === 'child_process' && /windows/.test(from.filename)) return { execFile: (p, a, o, done) => {
    if (a[0] === 'query') return done(classic ? null : new Error('no'));
    did.push(a[0] === 'import' ? { import: fs.readFileSync(a[1]).toString('base64') } : { reg: a }); setImmediate(done, null); } };
  if (name === 'os' && /shellmenu/.test(from.filename)) return { release: () => '10.0.22631' };
  return load.call(this, name, from, ...x);
};
console.log = () => {}; const say = process.stdout.write.bind(process.stdout);
const home = at('js'), dirs = (h) => ({ data: path.join(h, 'data'), config: path.join(h, 'config') });
Object.assign(process.env, { XDG_DATA_HOME: dirs(home).data, XDG_CONFIG_HOME: dirs(home).config }); delete process.env.APPIMAGE; delete process.env.TWINDESK_PREVIEW;
const PATH = process.env.PATH, execPath = process.execPath;
const LinuxSendTo = require(top + '/linux/sendto.js'), Folder = require(top + '/shared/foldermenu.js'), Links = require(top + '/shared/phonelinks.js'), Items = require(top + '/shared/menuitems.js');
const was = Object.getOwnPropertyDescriptor(process, 'platform'), argv1 = process.argv[1];

// ---- the script: both sides' steps ----
const lines = [], wants = [];
const step = (m, want) => { lines.push(JSON.stringify(m)); wants.push(want); };
const tree = (d) => { const o = {}; const go = (p, rel) => { for (const e of fs.existsSync(p) ? fs.readdirSync(p, { withFileTypes: true }) : []) { const a = path.join(p, e.name); if (e.isDirectory()) go(a, rel + e.name + '/'); else o[rel + e.name] = [(fs.statSync(a).mode & 0o777).toString(8), fs.readFileSync(a, 'utf8')]; } }; go(d, ''); return o; };
const names = ['Büro', 'büro', 'a/b\\c', '..x', '', '😀'.repeat(90), 'The "Mac" & <co>', "it's", 'Share by QR code', 'x\ny', 'PC. .', 'a  b', 'con:*?', '\u0001'];
const some = () => Array.from({ length: rnd(4) }, (_, k) => ({ id: pick(['', 'mac-1', 'a b/c', 'x'.repeat(80), 'id' + k]), name: pick(names) }));

(async () => {
  fs.mkdirSync(at('files/dir'), { recursive: true }); fs.writeFileSync(at('files/a b.txt'), ''); fs.writeFileSync(at('files/ü'), '');
  // A command line.
  { const args = ['--send-files', '--send-to=mac-1', '--send-to=qr', '--td', 'share', 'import', at('files/a b.txt'), at('files/ü'), at('files/dir'), at('files/dir') + '/', at('files/dir') + '"', at('files/dir/../dir'), at('gone'), 'relative', '--hidden', exe, appPath, appPath + '/',
      'sms:+1 (555)', 'SMS://+49%20171?body=a+b%26c&x=1&body=2=2', 'tel:+1;ext=2', 'sms:a,b', 'callto:%zz12', 'sms:?body=%', 'tel:', 'http://x', 'smsto:1&body=h%C3%A9%0Ay#z', '-tel:1', ' tel:5 ', 'mms:7?BODY=%00x', 'xsms:1', 'sms:1#a?body=2'];
    const st = new LinuxSendTo({ link: { on() {}, status: { state: 'connected' } }, peerName: () => 'x', popup() {}, fileDrop: {} });
    st._send = (paths) => { st.got = paths; };
    const skip = [exe, appPath];
    process.execPath = exe;
    for (let k = 0; k < 600; k++) {
      const argv = Array.from({ length: rnd(7) }, () => pick(args)); st.got = [];
      const toArg = argv.find((a) => a.startsWith('--send-to='));
      const save = argv.filter((a) => a !== '--send-to=qr' || toArg !== '--send-to=qr'); // its window isn't opened here
      const ours = st.handle(save), td = Folder.fromArgv(argv);
      step({ op: 'argv', argv, self: skip }, { ours, to: ours && toArg ? toArg.slice(10) : '', paths: st.got, td: td === null ? null : { what: 'share', folder: td }, link: Links.fromArgv(argv) });
    }
  }
  for (let k = 0; k < 60; k++) { const m = pick([undefined, 1, null, {}, { on: pick([false, 0, true]), [pick(Items.ITEMS)]: pick([false, null, true]), [pick(Items.ITEMS)]: false }]); step({ op: 'clean', m }, { clean: Items.clean(m), names: Items.names(m) }); }

  // Linux' file managers: ones that come and go, over what's there already.
  const bin = (l, d) => { fs.rmSync(at(d), { recursive: true, force: true }); fs.mkdirSync(at(d)); for (const x of l) fs.writeFileSync(at(d, x), '', { mode: 0o755 }); return at(d); };
  const all = ['nautilus', 'caja', 'nemo', 'dolphin', 'thunar'], trees = [];
  for (const h of [home, at('cpp')]) for (const [f, t] of [['config/Thunar/uca.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<actions>\n<action>\n\t<name>Mine</name>\n\t<unique-id>1-1</unique-id>\n</action>\n\n<action><unique-id>twindesk-send-files-3</unique-id>x</action><action><unique-id>twindesk-send-files-x</unique-id></action>\n</actions>\n'],
    ['data/nautilus/scripts/Old (TwinDesk)', '--send-files'], ['data/nautilus/scripts/Theirs (TwinDesk)', 'not'], ['data/nautilus/scripts/Share with phone (TwinDesk)', '--td share'], ['data/nemo/actions/twindesk-send-9.nemo_action', '--send-files'], ['data/nemo/actions/twindesk-send-x.nemo_action', '--send-files']]) {
    fs.mkdirSync(path.dirname(path.join(h, f)), { recursive: true }); fs.writeFileSync(path.join(h, f), t); }
  for (let run = 0; run < 12; run++) {
    const l = run === 1 ? all : all.filter(() => rnd(3)), p = bin(l, 'bin' + run);
    packaged = !!rnd(2); process.execPath = exe; process.env.PATH = p;
    const st = new LinuxSendTo({ link: { on() {} }, peerName: () => '', popup() {}, fileDrop: {} });
    step({ op: 'linux', launcher: packaged ? [exe] : [exe, appPath], ...dirs(at('cpp')), path: p });
    for (let k = 0; k < 3; k++) { const peers = some(), key = st.key; st.sync(peers.length === 1 && !peers[0].id ? peers[0].name : peers); step({ op: 'sync', peers }, { why: '', wrote: st.key !== key }); trees.push([lines.length - 1, tree(home)]); }
  }
  process.env.PATH = PATH;

  // Windows' Explorer.
  fs.mkdirSync(at('windows'), { recursive: true });
  const shell = require(top + '/windows/shellmenu.js'), Explorer = require(top + '/windows/explorer.js').Explorer, WinSendTo = require(top + '/windows/sendto.js');
  const real = fs.existsSync; Object.defineProperty(process, 'platform', { value: 'win32' });
  const settle = async () => { for (let k = 0; k < 30; k++) await new Promise(setImmediate); const o = did; did = []; return o; };
  const sorts = (l) => ({ reg: l.filter((x) => x.reg).map((x) => x.reg), files: l.filter((x) => x.import).map((x) => x.import).slice(-1), links: l.filter((x) => x.link).sort((a, b) => (a.link < b.link ? -1 : 1)), package: l.filter((x) => x.package) });
  for (let run = 0; run < 25; run++) {
    packaged = !!rnd(2); classic = !rnd(3); pack = pick([{ ok: true }, { error: 'no' }, { ok: true }]); items = rnd(2) ? {} : { on: !!rnd(5), [pick(Items.ITEMS)]: false, [pick(Items.ITEMS)]: false };
    const h = (w) => at('w' + run, w); for (const w of ['js', 'cpp']) { fs.mkdirSync(h(w) + '/Microsoft/Windows/SendTo', { recursive: true }); for (const [f, t] of [['Old (TwinDesk).lnk', 'x --send-files'], ['Theirs (TwinDesk).lnk', 'x'], ['Mac (MacShare).lnk', '--send-files'], ['Büro (TwinDesk).lnk', '--send-files'], ['z.lnk', '--send-files']]) fs.writeFileSync(h(w) + '/Microsoft/Windows/SendTo/' + f, t); }
    const has = !!rnd(3), mark = pick(['', '{"classic":true}', JSON.stringify({ version: '1.0.0.0', root: path.join(top, 'windows', '..'), arch: 'x64' }), '{']);
    for (const w of ['js', 'cpp']) fs.writeFileSync(h(w) + '/mark', mark);
    app.getPath = () => h('js'); fs.existsSync = (p) => (/twindesk-shell-/.test(p) ? has : real(p)); process.execPath = exe; process.argv[1] = appPath;
    const t = (k, v) => 'T:' + k.replace('{name}', v ? v.name : '');
    const ex = new Explorer({ on() {}, phoneOn: () => true, send() {}, goTab() {}, popup() {}, onChange() {}, items: () => items });
    const sh = new shell.ShellMenu({ t, markFile: h('js') + '/mark', items: () => items, onClassic: (on) => ex.install(on) });
    const st = new WinSendTo({ link: { on() {} }, fileDrop: {}, peerName: () => '', popup() {}, shown: () => Items.names(items).includes('sendto') });
    process.arch !== 'x64' || await sh.start(); await settle.call(null).then((l) => { did = l; });
    const note = async (m, extra) => { const l = await settle(); step({ ...m, mark: h('cpp') + '/mark' }, { win: sorts(l), sendTo: h('cpp') + '/Microsoft/Windows/SendTo', tree: tree(h('js') + '/Microsoft/Windows/SendTo'), mark: fs.readFileSync(h('js') + '/mark', 'utf8'), at: lines.length, ...extra }); };
    await note({ op: 'windows', items, classic, args: packaged ? [] : [appPath], package: pack, exe, sendTo: h('cpp') + '/Microsoft/Windows/SendTo', temp: os.tmpdir(), root: path.join(top, 'windows', '..'), msix: has ? 'x.msix' : '' }, { first: true });
    for (let k = 0; k < 5; k++) {
      const what = rnd(3);
      if (what === 0) { items = { on: !!rnd(6), [pick(Items.ITEMS)]: false }; sh.apply(); ex.apply(); if (st.peers) st.sync(st.peers); await note({ op: 'apply', items }); }
      else if (what === 1) { sh.labels(); await note({ op: 'labels' }); }
      else { const peers = some(); st.peers = peers; sh.devices(peers); st.sync(peers); await note({ op: 'devices', peers }); }
    }
  }
  fs.existsSync = real; Object.defineProperty(process, 'platform', was); process.argv[1] = argv1; process.execPath = execPath;

  // ---- ours ----
  const p = require('child_process').spawn(path.resolve(process.argv[2]), [], { stdio: ['pipe', 'pipe', 'inherit'] });
  p.stdout.setEncoding('utf8');
  let rest = '', next = null; const ready = [];
  p.stdout.on('data', (b) => { rest += b; const l = rest.split('\n'); rest = l.pop(); for (const x of l) next ? next(x) : ready.push(x); });
  p.on('close', (c) => next && next(JSON.stringify({ ended: c })));
  for (let k = 0; k < lines.length; k++) {
    const got = JSON.parse(await new Promise((d) => { next = d; p.stdin.write(lines[k] + '\n'); }));
    const want = wants[k];
    try {
      if (!want) continue;
      if (!want.win) { assert.deepStrictEqual(got, JSON.parse(JSON.stringify(want))); const x = trees.find((y) => y[0] === k); if (x) assert.deepStrictEqual(tree(at('cpp')), x[1]); continue; }
      assert.deepStrictEqual(sorts(got.did), sorts([...want.win.reg.map((reg) => ({ reg })), ...want.win.files.map((i) => ({ import: i })), ...want.win.links, ...want.win.package]));
      assert.deepStrictEqual(tree(want.sendTo), want.tree); assert.strictEqual(got.mark, want.mark);
    } catch (e) { console.error(`FAIL filemenu, seed ${seed}, step ${k}: ${lines[k]}\n${e.message.slice(0, 2500)}`); fs.rmSync(root, { recursive: true, force: true }); process.exit(1); }
  }
  p.stdin.end();
  say(`the file managers' menus: ${lines.length} steps the same, seed ${seed}\n`);
  fs.rmSync(root, { recursive: true, force: true });
})();
