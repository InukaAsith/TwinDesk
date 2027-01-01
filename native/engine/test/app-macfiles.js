// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files copied on one Mac engine and pasted on another with the shortcuts, and thrown with Flick into what's open. On a real
// pasteboard (what's on it is lost), read back by the real helper, with the real osascript: where Automation of Finder is
// refused, today's fallbacks have to come. Who's in front and the keys are a stand-in's (mac-files-helper.js).
//   node native/engine/test/app-macfiles.js   on a Mac, the helper and the engine built
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = path.join(ROOT, 'native/engine/out/twindesk-engine');
const realHelper = path.join(ROOT, 'mac-helper/.build/release/macshare-helper');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdmacfiles-'))), app = path.join(home, 'mac'), all = [], made = [];
fs.mkdirSync(app);
for (const name of ['native', 'shared']) fs.symlinkSync(path.join(ROOT, name), path.join(home, name));
for (const name of fs.readdirSync(path.join(ROOT, 'mac'))) fs.symlinkSync(path.join(ROOT, 'mac', name), path.join(app, name));
const helper = path.join(home, 'mac-helper/.build/release/macshare-helper');
fs.mkdirSync(path.dirname(helper), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'mac-files-helper.js'), helper), fs.chmodSync(helper, 0o755);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}${x ? ': ' + x : ''}, ${Date.now() - at} ms`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (x, why) => { if (!x) throw new Error(typeof why === 'string' ? why : JSON.stringify(why)); };
const send = (w, name, ...a) => w.event({ e: 'page', id: w.id, m: JSON.stringify(['send', name, a]) });
const script = (s) => { const r = cp.spawnSync('/usr/bin/osascript', ['-e', s], { timeout: 3000, encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };

function start(port, multi) {
  const data = path.join(home, String(port));
  fs.mkdirSync(path.join(data, 'in'), { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
    rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, ui: { setupDone: true }, clipboard: { enabled: false },
    files: { acceptDrops: true, folder: path.join(data, 'in'), reveal: false, flickOpen: true, flickThrow: true, shortcuts: true },
    kvm: { pcSide: 'right', mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true },
  }));
  if (multi) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  const w = new Win(exe, app, data, { MACSHARE_PROFILE: data, MACSHARE_DEV_NAME: 'Mac ' + port, TD_FILES_DIR: data, TD_REAL_HELPER: realHelper, TWINDESK_SHELL_QUIET: '1' });
  w.data = data, w.into = path.join(data, 'in');
  w.front = (id) => fs.writeFileSync(path.join(data, 'front'), id);
  w.cmds = () => { try { return fs.readFileSync(path.join(data, 'commands'), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)); } catch { return []; } };
  w.keys = (from) => w.cmds().slice(from).filter((m) => m.cmd === 'inject').map((m) => `${m.ev.t} ${m.ev.code}`).join(', ');
  w.emit = (...l) => { fs.writeFileSync(path.join(data, 'next'), JSON.stringify(l)); fs.renameSync(path.join(data, 'next'), path.join(data, 'event')); };
  w.press = (which) => w.event({ e: 'key', a: which === 'copy' ? 'Control+Alt+C' : 'Control+Alt+V' });
  all.push(w);
  return w;
}
// What another app would get with Command+V now.
async function pasteboard() {
  const p = cp.spawn(realHelper, [], { stdio: ['pipe', 'pipe', 'ignore'] });
  let out = '', got;
  p.stdout.on('data', (d) => { out += d; });
  p.stdin.write('{"id":77,"cmd":"fileSource"}\n');
  try {
    await until('the pasteboard', () => (got = out.split('\n').slice(0, -1).map((l) => { try { return JSON.parse(l); } catch { return {}; } }).find((m) => m.id === 77)), 8000);
  } finally { p.kill(); }
  return got.files || [];
}
const V = 'k.kd MetaLeft, k.kd KeyV, k.ku KeyV, k.ku MetaLeft';

async function pair(multi, port) {
  const what = multi ? 'several: ' : '';
  const a = start(port, multi), b = start(port + 10, multi);
  await Promise.all([a.up(), b.up()]);
  a.front('com.apple.mail'), b.front('com.apple.mail');
  await step(what + 'paired', async () => {
    b.call('pair', '127.0.0.1:' + port);
    const code = await until('a request', () => a.state.pairing && a.state.pairing.code);
    await until('the code', () => b.state.guest.pairing && b.state.guest.pairing.code === code);
    send(b, 'confirmGuestCode'), send(a, 'pairRespond', true);
    await until('connected', () => a.state.client && b.state.guest.status.state === 'connected');
  });
  const file = (name) => { const p = path.join(a.data, name); fs.writeFileSync(p, crypto.randomBytes(200001)); return p; };
  const nfc = (p) => String(p).normalize('NFC'); // the pasteboard gives a file's name as the disk has it: ü in two parts
  const same = (x, y) => fs.existsSync(x) && fs.readFileSync(x).equals(fs.readFileSync(y));
  const clip = (w) => w.state.files.clip || {};
  const put = (p) => { const r = cp.spawnSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); const b=$.NSPasteboard.generalPasteboard; b.clearContents; b.writeObjects($([$.NSURL.fileURLWithPath(${JSON.stringify(p)})]))`], { timeout: 8000, encoding: 'utf8' }); is(r.status === 0, r.stderr); };

  const doc = file('Grüße an #1.pdf');
  await step(what + 'copied from the pasteboard, pasted into a mail draft with Command+V', async () => {
    let l0 = [];
    for (let k = 0; k < 5 && nfc(l0[0]) !== nfc(doc); k++) put(doc), l0 = await pasteboard(); // macOS' own: on a Mac that just started it may come to nothing
    is(nfc(l0[0]) === nfc(doc), l0);
    a.press('copy');
    await until(() => 'offered: ' + JSON.stringify([clip(a), clip(b)]), () => clip(b).incoming && nfc(clip(b).incoming.name) === nfc(path.basename(doc)));
    const from = b.cmds().length;
    b.press('paste');
    await until(() => 'pasted: ' + b.keys(from), () => b.keys(from) === V);
    const l = await pasteboard();
    is(l.length === 1 && /TwinDesk Paste\/paste-/.test(l[0]) && nfc(path.basename(l[0])) === nfc(path.basename(doc)) && same(l[0], doc), l);
    is(!fs.existsSync(path.join(b.into, path.basename(doc))), 'it went into the received files too');
  });
  await step(what + 'another copy, another app in front when it is pasted', async () => {
    const other = file('second.txt');
    put(other), a.front('com.apple.TextEdit'), a.press('copy');
    await until('offered', () => clip(b).incoming && clip(b).incoming.name === 'second.txt');
    b.front('org.macshare.mac');
    const from = b.cmds().length, to = path.join(os.homedir(), 'Desktop', 'second.txt');
    made.push(to);
    b.press('paste'); // TwinDesk itself in front: the Desktop
    await until('on the Desktop', () => same(to, other));
    await sleep(900);
    is(!b.keys(from), b.keys(from));
    fs.rmSync(to);
  });
  const dir = path.join(b.data, 'Finder, é'), docs = path.join(a.data, 'picked');
  fs.mkdirSync(dir), fs.mkdirSync(docs);
  await step(what + 'from Finder, to Finder', async () => {
    const picked = path.join(docs, multi ? 'picked-m.txt' : 'picked.txt'), copied = file(multi ? 'copied-m.txt' : 'copied.txt');
    fs.writeFileSync(picked, crypto.randomBytes(1000)), put(copied);
    script(`tell application "Finder" to reveal (POSIX file ${JSON.stringify(picked)} as alias)`);
    script(`tell application "Finder" to open (POSIX file ${JSON.stringify(docs)} as alias)`);
    script(`tell application "Finder" to select (POSIX file ${JSON.stringify(picked)} as alias)`);
    const sel = script('tell application "Finder"\nset out to ""\nrepeat with i in (get selection)\nset out to out & POSIX path of (i as alias) & linefeed\nend repeat\nreturn out\nend tell');
    const want = sel ? path.basename(sel.split('\n')[0].replace(/\/$/, '')) : path.basename(copied), source = want === path.basename(copied) ? copied : picked;
    a.front('com.apple.finder'), a.press('copy');
    await until(() => `${want} offered: ${JSON.stringify(clip(b))}`, () => clip(b).incoming && clip(b).incoming.name === want);
    script(`tell application "Finder" to open (POSIX file ${JSON.stringify(dir)} as alias)`);
    await sleep(500);
    const open = script('tell application "Finder" to if (count of Finder windows) > 0 then return POSIX path of (target of front Finder window as alias)');
    const to = path.join(open || path.join(os.homedir(), 'Desktop'), want);
    made.push(to);
    b.front('com.apple.finder'), b.press('paste');
    await until(() => 'there: ' + to, () => same(to, source));
    fs.rmSync(to);
    return `selection ${sel === null ? 'refused' : sel ? 'read' : 'empty'}, folder ${open === null ? 'refused' : open ? 'read' : 'none'}`;
  });
  const flick = async (p) => {
    const side = a.cmds().filter((m) => m.cmd === 'kvmConfig' && m.side).pop().side; // where the other one is
    a.emit({ event: 'flick', do: 'hold', side, offset: 0.5, paths: [p] });
    await sleep(150);
    a.emit({ event: 'flick', do: 'drop', side, offset: 0.5 });
  };
  await step(what + 'Flick into the app in front', async () => {
    const p = file('flicked.txt'), to = path.join(b.into, 'flicked.txt'), from = b.cmds().length;
    b.front('com.tinyspeck.slackmacgap');
    await flick(p);
    await until('saved as ever', () => same(to, p));
    await until(() => 'pasted: ' + b.keys(from), () => b.keys(from) === V);
    const l = await pasteboard();
    is(l.length === 1 && l[0] === to, l);
  });
  await step(what + 'Flick with TwinDesk in front: only saved', async () => {
    const p = file('flicked2.txt'), from = b.cmds().length;
    b.front('org.macshare.mac');
    await flick(p);
    await until('saved', () => same(path.join(b.into, 'flicked2.txt'), p));
    await sleep(900);
    is(!b.keys(from), b.keys(from));
  });
  await step(what + 'Universal Control as today’s app reads it', async () => {
    const on = await new Promise((ok) => require('../../../shared/universalcontrol.js').read(ok));
    if (on !== null) await until(() => `${on}: ${a.state.universalControl} ${b.state.universalControl}`, () => a.state.universalControl === on && b.state.universalControl === on, 8000);
    return String(on);
  });
  await step(what + 'no folder set: into Downloads', async () => {
    const p = file(`nowhere ${port}.txt`), to = path.join(os.homedir(), 'Downloads', path.basename(p));
    made.push(to);
    b.event({ e: 'page', id: b.id, m: JSON.stringify(['send', 'resetDropFolder', []]) }); // as the page does
    await until('no folder', () => !(JSON.parse(fs.readFileSync(path.join(b.data, 'settings.json'), 'utf8')).files || {}).receivedFolder);
    b.front('org.macshare.mac');
    await flick(p);
    await until('there', () => same(to, p));
    fs.rmSync(to);
  });
  await step(what + 'they quit', async () => { const c = await Promise.all([a.quit(), b.quit()]); is(c.every((x) => x === 0), c); });
}
const clean = () => { for (const w of all) if (w.code === null) w.p.kill('SIGKILL'); for (const p of made) fs.rmSync(p, { force: true }); fs.rmSync(home, { recursive: true, force: true }); };
setTimeout(() => { console.log('FAIL it took too long'); for (const w of all) console.log(w.log.slice(-1500)); clean(); process.exit(2); }, 110000).unref();
(async () => {
  try { await pair(false, 48710); await pair(true, 48750); } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) for (const w of all) console.log(`---- ${path.basename(w.data)}\n${w.log.split('\n').slice(-25).join('\n')}\n${w.cmds().slice(-8).map((x) => JSON.stringify(x).slice(0, 300)).join('\n')}`);
  clean();
  process.exit(bad ? 1 : 0);
})();
