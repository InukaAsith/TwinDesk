// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two real engines with a stand-in window and a stand-in helper (mac-drag-helper.js): the mouse and keys over and back, both ways; the same while
// both main threads are stuck; the other computer gone with keys held; asleep in the middle of it; the clipboard, each with one of its own.
//   node native/engine/test/app-mactwo.js   on a Mac. On Linux, without the clipboard, with out/mac-files-engine (mac-linux-files.sh)
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), cp = require('child_process');
const { Win, until: slow, sleep } = require('./app-window.js');
let every = 20; // ms between two looks
const until = async (what, fn, ms = 20000) => { if (every > 10) return slow(what, fn, ms); for (const end = Date.now() + ms; ; await sleep(every)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + (typeof what === 'function' ? what() : what)); } };
const mac = process.platform === 'darwin', root = path.join(__dirname, '../../..');
const exe = path.join(__dirname, '../out', mac ? 'twindesk-engine' : 'mac-files-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmactwo-')), app = path.join(home, 'mac');
fs.mkdirSync(app);
for (const name of ['native', 'shared']) fs.symlinkSync(path.join(root, name), path.join(home, name));
for (const name of fs.readdirSync(path.join(root, 'mac'))) fs.symlinkSync(path.join(root, 'mac', name), path.join(app, name));
const helper = path.join(home, mac ? 'mac-helper/.build/release/macshare-helper' : 'linux-helper/bin/macshare-linuxhelper');
fs.mkdirSync(path.dirname(helper), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'mac-drag-helper.js'), helper);
fs.chmodSync(helper, 0o755);
const send = (w, name, ...args) => w.event({ e: 'page', id: w.id, m: JSON.stringify(['send', name, args]) });
const all = [];
let bad = 0;

function start(port, multi) {
  const data = path.join(home, String(port)), fresh = !fs.existsSync(data);
  if (fresh) {
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
      rev: 99, app: { tcpPort: port, udpPort: port + 1, inputProtocol: 'udp' }, updates: { auto: false }, ui: { setupDone: true },
      clipboard: { enabled: mac, send: true, receive: true, mode: 'instant', images: true },
      kvm: { pcSide: 'right', mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true },
    }));
    if (multi) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  }
  const w = new Win(exe, app, data, { MACSHARE_PROFILE: data, TD_DRAG_DIR: data, TWINDESK_SHELL_QUIET: '1', TWINDESK_TEST_STALL: '1', TWINDESK_PASTEBOARD: 'twindesk-test-' + process.pid + '-' + port });
  const from = fresh ? 0 : fs.readFileSync(path.join(data, 'commands'), 'utf8').length;
  Object.assign(w, { data, port, board: 'twindesk-test-' + process.pid + '-' + port });
  w.cmds = () => { try { return fs.readFileSync(path.join(data, 'commands'), 'utf8').slice(from).split('\n').slice(0, -1).map((x) => JSON.parse(x)); } catch (_) { return []; } };
  w.emit = (...events) => { fs.writeFileSync(path.join(data, 'next'), JSON.stringify(events)); fs.renameSync(path.join(data, 'next'), path.join(data, 'event')); };
  w.emitted = () => until('read by the helper', () => !fs.existsSync(path.join(data, 'event')), 3000);
  w.command = (cmd, after = 0, check = () => true, ms = 6000) => until(() => `${cmd} at ${port}; ${JSON.stringify(w.cmds().slice(after).slice(-6))}`, () => w.cmds().slice(after).find((m) => m.cmd === cmd && check(m)), ms);
  all.push(w);
  return w;
}
const mode = (w) => (mac ? w.state.input : w.state.kvmState).where;
const where = (a, x, b, y) => until(() => `${x}, ${y}: ${mode(a)}, ${mode(b)}`, () => mode(a) === x && mode(b) === y, 6000);
const linked = (a, b) => (mac ? a.state.client && b.state.guest.status.state === 'connected' : [a, b].every((w) => /Connected:/.test(w.log.slice(w.from || 0))));
const anew = (...l) => { for (const w of l) w.from = w.log.length; }; // only what it says from now on
const ev = (l) => l.map((x) => ({ event: 'ev', ev: x }));
const injected = (w, after) => w.cmds().slice(after).filter((m) => m.cmd === 'inject').map((m) => m.ev);
const sum = (l) => l.filter((x) => x.t === 'k.mm').reduce(([x, y], m) => [x + m.dx, y + m.dy], [0, 0]);

async function pair(a, b) {
  await Promise.all([a.up(), b.up()]);
  if (mac) {
    b.call('pair', '127.0.0.1:' + a.port);
    const code = await until('pair request', () => a.state.pairing?.code);
    await until('code', () => b.state.guest.pairing?.code === code);
    send(b, 'confirmGuestCode'), send(a, 'pairRespond', true);
  } else {
    await b.call('connectAddress', '127.0.0.1:' + a.port);
    const code = await until('pair request', () => a.state.pairing?.code);
    await until('code', () => b.state.pairing?.code === code);
    await b.call('confirmCode'), await a.call('respondPair', true);
  }
  await until('connected', () => linked(a, b));
  await ready(a, b);
}
const ready = (...l) => Promise.all(l.map((w) => w.command('kvmConfig', 0, (m) => m.driveOther)));

// Over the edge, where the helper has taken the mouse by itself. there, here: how many commands each had before.
async function over(from, to) {
  const c = from.cmds().filter((m) => m.cmd === 'kvmConfig').pop(), there = to.cmds().length, here = from.cmds().length;
  from.emit({ event: 'edge', side: c.side, offset: 0.25 });
  const place = await to.command('place', there);
  assert(Math.abs(place.offset - 0.25) < 1e-6, JSON.stringify(place));
  return { there, here };
}
async function back(from, to) {
  const here = from.cmds().length;
  to.emit({ event: 'return', offset: 0.75 });
  await from.command('capture', here, (m) => m.on === false);
  await where(from, 'home', to, 'home');
}
const WORK = [{ t: 'k.mm', dx: 3, dy: -2 }, { t: 'k.mm', dx: 4, dy: 5 }, { t: 'k.md', b: 0, n: 1 }, { t: 'k.mm', dx: 1, dy: 1 }, { t: 'k.mu', b: 0, n: 1 }, { t: 'k.kd', code: 'KeyA' }, { t: 'k.ku', code: 'KeyA' }, { t: 'k.wh', dx: 0, dy: 12 }];
async function work(from, to, there) {
  from.emit(...ev(WORK));
  await until(() => 'all of it there: ' + JSON.stringify(injected(to, there)), () => injected(to, there).some((m) => m.t === 'k.wh'), 3000);
  const l = injected(to, there), what = l.filter((m) => m.t !== 'k.mm').map((m) => m.t + (m.code || m.b || ''));
  assert.deepStrictEqual(what, ['k.md', 'k.mu', 'k.kdKeyA', 'k.kuKeyA', 'k.wh']);
  await until(() => 'the way: ' + sum(injected(to, there)), () => { const [x, y] = sum(injected(to, there)); return x === 8 && y === 4; }, 2000);
  const before = (t, n) => { const i = l.findIndex((m) => m.t === t); assert.deepStrictEqual(sum(l.slice(0, i)), n, 'where it was pressed'); };
  before('k.md', [7, 3]), before('k.mu', [8, 4]);
}

const jxa = (code, ...args) => new Promise((ok, no) => cp.execFile('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); function run(a) { const b = $.NSPasteboard.pasteboardWithName(a[0]); ${code} }`, ...args], { encoding: 'utf8', timeout: 8000 }, (e, out, err) => (e ? no(new Error(err || e.message)) : ok(out.trim()))));
const comes = async (w, get, want) => { let last; await until(() => `there: ${last} (copied within ${copied.join(', ')} ms)`, async () => (last = await get(w)) === want, 10000); };
// macOS counts the clearing of a clipboard, not what's put on it after. A look between the two (every 250 ms, today's too) sees an empty
// one and nothing of the rest. Programs do both at once; on a Mac that stands still meanwhile it's copied again, as somebody would.
let copied = [];
async function copy(code, ...args) {
  copied = [];
  do copied.push(Number(await jxa(`const at = Date.now(); b.clearContents; ${code}; return String(Date.now() - at)`, ...args))); while (copied[copied.length - 1] > 200 && copied.length < 6);
}
const textOf = (w) => jxa('return ObjC.unwrap(b.stringForType($.NSPasteboardTypeString)) || ""', w.board);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mP436BAEmIY1TCqYfhqAAB/VJ8Q/1k3SQAAAABJRU5ErkJggg==';

async function run(multi, port) {
  const name = multi ? 'several: ' : '';
  const step = async (what, fn) => { const at = Date.now(); try { await fn(); console.log(`ok   ${name}${what}, ${Date.now() - at} ms`); } catch (e) { bad++; console.log(`FAIL ${name}${what}: ${e.stack.split('\n').slice(0, 12).join('\n')}`); throw e; } };
  let a = start(port, multi), b = start(port + 10, multi);
  await step('paired', () => pair(a, b));
  for (const [x, y, way] of [[a, b, 'over'], [b, a, 'the other way']]) await step(`mouse and keys, ${way}`, async () => {
    const { there } = await over(x, y);
    await where(x, 'driving', y, 'driven');
    await work(x, y, there);
    await back(x, y);
  });
  // Neither the mouse and keys nor the crossing wait for them.
  const stall = () => { const at = Date.now(); for (const w of [a, b]) w.event({ e: 'stall' }); return { since: () => Date.now() - at, over: Promise.all([a, b].map((w) => w.call('getState'))).then(() => Date.now() - at) }; };
  await step('both main threads stuck for 300 ms while it’s over there', async () => {
    const { there } = await over(a, b);
    await work(a, b, there);
    await sleep(100);
    const s = stall(), from = b.cmds().length;
    await sleep(20);
    every = 2;
    await work(a, b, from).finally(() => { every = 20; });
    const took = s.since(), main = await s.over;
    assert(main >= 290, `the main threads answered after ${main} ms`);
    assert(took < main - 20, `it took ${took} ms, the main threads ${main}`);
    await back(a, b);
  });
  await step('both main threads stuck for 300 ms: over, worked with, and back meanwhile', async () => {
    const s = stall(), c = a.cmds().filter((m) => m.cmd === 'kvmConfig').pop();
    await sleep(20);
    every = 2;
    const there = b.cmds().length, here = a.cmds().length;
    try {
      a.emit({ event: 'edge', side: c.side, offset: 0.25 });
      await b.command('place', there);
      await work(a, b, there);
      b.emit({ event: 'return', offset: 0.75 });
      await a.command('capture', here, (m) => m.on === false);
    } finally { every = 20; }
    const took = s.since(), main = await s.over;
    assert(main >= 290, `the main threads answered after ${main} ms`);
    assert(took < main - 20, `it took ${took} ms, the main threads ${main}`);
    const l = b.cmds().slice(there).map((m) => m.cmd);
    assert(l.indexOf('place') < l.indexOf('inject'), l.join());
    await sleep(300); // what the session brings late changes nothing
    await where(a, 'home', b, 'home');
    assert.strictEqual(b.cmds().slice(there).filter((m) => m.cmd === 'place').length, 1);
  });
  await step('asleep in the middle of it: awake, nothing is held and it goes on', async () => {
    const { there } = await over(a, b);
    a.emit(...ev([{ t: 'k.kd', code: 'KeyS' }]));
    await until('the key there', () => injected(b, there).some((m) => m.code === 'KeyS'), 3000);
    a.event({ e: 'power', what: 'suspend' });
    await sleep(100);
    anew(a, b);
    a.p.kill('SIGSTOP');
    await sleep(9000);
    a.p.kill('SIGCONT');
    a.event({ e: 'power', what: 'resume' });
    await b.command('releaseAll', there + 1);
    await until(() => 'home: ' + mode(a) + mode(b), () => mode(a) === 'home' && mode(b) === 'home', 15000);
    await until('connected again', () => linked(a, b), 15000);
    await until('it goes over again', async () => { try { const o = await over(a, b); await work(a, b, o.there); return true; } catch (e) { if (e instanceof assert.AssertionError) throw e; return false; } }, 15000);
    await back(a, b);
  });
  if (mac) {
    await step('the clipboard: a text, both ways', async () => {
      for (const [x, y, t] of [[a, b, 'Grüße 漢 1'], [b, a, 'zurück 2']]) {
        await copy('b.setStringForType($(a[1]), $.NSPasteboardTypeString)', x.board, t);
        await comes(y, textOf, t);
      }
    });
    await step('the clipboard: a formatted text goes as its text', async () => {
      await copy('b.setStringForType($("{\\\\rtf1 \\\\b fat}"), $.NSPasteboardTypeRTF); b.setStringForType($("<b>fat 3</b>"), $.NSPasteboardTypeHTML); b.setStringForType($(a[1]), $.NSPasteboardTypeString)', a.board, 'fat 3');
      await comes(b, textOf, 'fat 3');
    });
    await step('the clipboard: a picture', async () => {
      await copy('b.setDataForType($.NSData.alloc.initWithBase64EncodedStringOptions($(a[1]), 0), $.NSPasteboardTypePNG)', b.board, PNG);
      const size = (w) => jxa('const i = $.NSBitmapImageRep.imageRepWithData(b.dataForType($.NSPasteboardTypePNG) || $.NSData.data); return i.isNil() ? "" : i.pixelsWide + "x" + i.pixelsHigh', w.board);
      await comes(a, size, '16x16');
    });
  }
  await step('the other computer gone, with a key and a button held: all let go, both home', async () => {
    const { there } = await over(a, b);
    a.emit(...ev([{ t: 'k.kd', code: 'ShiftLeft' }, { t: 'k.kd', code: 'KeyA' }, { t: 'k.md', b: 0, n: 1 }]));
    await until('held there', () => injected(b, there).some((m) => m.t === 'k.md'), 3000);
    const held = b.cmds().length;
    anew(b);
    a.p.kill('SIGKILL');
    await b.command('releaseAll', held, undefined, 15000);
    await until(() => 'home: ' + mode(b), () => mode(b) === 'home', 15000);
    a = start(port, multi);
    await a.up(), await until('connected again', () => linked(a, b), 20000), await ready(a);
    // … and the one that's driven: the mouse is here again.
    let o;
    await until('over', async () => { try { o = await over(a, b); return true; } catch (e) { if (e instanceof assert.AssertionError) throw e; return false; } }, 15000);
    a.emit(...ev([{ t: 'k.kd', code: 'KeyA' }]));
    await until('held there', () => injected(b, o.there).some((m) => m.code === 'KeyA'), 3000);
    const before = a.cmds().length;
    b.p.kill('SIGKILL');
    await a.command('capture', before, (m) => m.on === false, 15000);
    await until(() => 'home: ' + mode(a), () => mode(a) === 'home', 6000);
  });
  assert.strictEqual(await a.quit(), 0);
}
const clean = () => { for (const w of all) if (w.code === null) w.p.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); };
const say = () => { for (const w of all) if (w.state) console.log(`---- ${w.port}\n${w.log.split('\n').slice(-25).join('\n')}\n${JSON.stringify(w.state.input || w.state.kvmState)}\n${w.cmds().slice(-8).map((m) => JSON.stringify(m)).join('\n')}`); };
setTimeout(() => { console.log('FAIL it took too long'); say(); clean(); process.exit(2); }, 170000).unref();
(async () => {
  // At once: each waits most of its time.
  const done = await Promise.allSettled([run(false, 48710), run(true, 48750)]);
  for (const d of done) if (d.status === 'rejected' && !bad) bad++, console.log('FAIL', d.reason);
  if (bad) say();
  clean();
  process.exit(bad ? 1 : 0);
})();
