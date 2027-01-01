// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An app's window from this computer into another's viewer, through WebRTC: X11's, also under others, resized and without its
// border; KDE's with a menu over it, from a stand-in for kde-capture. Shown on a second X11 screen and read back from there.
// KDE's once with the program by itself and once behind the engine (both.cpp).
// node screen/test/windows.js <tdscreen> <pixels> <both-test>   Linux, needs Xvfb.
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const [program, pixels, engine] = process.argv.slice(2).map((p) => path.resolve(p));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const started = [], top = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-'));
process.on('exit', () => { for (const p of started) p.kill('SIGKILL'); fs.rmSync(top, { recursive: true, force: true }); });
const run = (file, args, display, stdio = 'ignore') => { const p = cp.spawn(file, args, { stdio, env: { ...process.env, DISPLAY: display } }); started.push(p); return p; };
const x = (display, ...a) => cp.spawnSync(pixels, a.map(String), { encoding: 'utf8', env: { ...process.env, DISPLAY: display } }).stdout.trim();
async function until(what, fn, ms = 15000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) if ((last = await fn()) === true) return;
  throw new Error(`never ${what}: ${JSON.stringify(last)}`);
}
async function screenOf(size) {
  const p = run('Xvfb', ['-displayfd', '3', '-screen', '0', `${size}x24`, '-nolisten', 'tcp'], '', ['ignore', 'ignore', 'ignore', 'pipe']);
  return `:${await new Promise((ok, no) => { p.stdio[3].once('data', (d) => ok(String(d).trim())); p.once('exit', () => no(new Error('no Xvfb'))); })}`;
}
class Program {
  constructor(what, display, args = [what], file = program) {
    this.said = []; this.err = '';
    this.p = run(file, args, display, 'pipe');
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.gone = new Promise((ok) => this.p.on('close', (c, s) => { this.over = true; ok(s || c); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => { const m = this.told(JSON.parse(l)); if (m) { this.said.push(m); this.on?.(m); } });
  }
  told(m) { return m; }
  say(m) { this.p.stdin.write(`${JSON.stringify(m)}\n`); }
}
// The engine, as if it were its program.
class Engine extends Program {
  constructor(display) { super('', display, ['alone', '-', program], engine); this.say({ op: 'welcome' }); }
  told([what, m]) { if (what === 'sent' && m.t.startsWith('rtc2')) assert.strictEqual(m.win, 'send'); return what === 'started' ? null : m; }
  say(m) {
    const { t, ...o } = m;
    super.say(m.op ? m : t === 'start' ? { op: 'window', o } : t.startsWith('rtc2') ? { op: 'hear', m } : { op: t, ...o });
  }
}
// A viewer for one session of a sharer's.
async function watch(from, display, start) {
  const to = new Program('view', display), s = start.session, title = `v${s}`;
  await until('a window', () => to.said.some((m) => m.what === 'shown'));
  to.say({ op: 'title', title });
  to.on = (m) => { if (m.t === 'rtc.answer') from.say({ ...m, t: 'rtc2.answer' }); else if (m.t === 'rtc.ice') from.say({ ...m, t: 'rtc2.ice' }); };
  const was = from.on;
  from.on = (m) => { was?.(m); if (m.session === s && (m.t === 'rtc2.offer' || m.t === 'rtc2.ice')) to.say({ ...m, t: m.t.replace('rtc2', 'rtc') }); };
  from.say({ t: 'start', mbps: 20, fps: 60, width: 3840, height: 2160, follow: true, codec: 'h264', offer: { kind: 'window', wid: s }, ...start });
  to.size = () => { const m = from.said.filter((v) => v.session === s && v.width).pop(); return m ? [m.width, m.height] : null; };
  to.state = () => from.said.filter((v) => v.session === s && v.status).pop();
  to.shows = (colours) => { const [, , ...c] = x(display, 'look', title).split(' '); return (c.length === 4 && c.every((v, k) => colours[k].every((o, i) => Math.abs(o - parseInt(v.slice(i * 2, i * 2 + 2), 16)) < 26))) || c; };
  return to;
}
const same = (a, b) => (a && a[0] === b[0] && a[1] === b[1]) || a;
const COLOURS = [[0xc0, 0x20, 0x20], [0x20, 0xa0, 0x40], [0x20, 0x40, 0xc0], [0xd0, 0xc0, 0x20]];

async function x11(a, b) {
  const app = run(pixels, ['window', 'the app', '641', '433', '10', '13', '6', '21'], a);
  await until('the app', () => Number(x(a, 'id', 'the app')) > 0);
  const id = x(a, 'id', 'the app');
  run(pixels, ['cover'], a);
  await sleep(300);
  const from = new Program('share', a);
  const to = await watch(from, b, { session: 1, sourceId: `window:${id}:0`, inset: [10, 13, 6, 21] });
  await until('its colours', () => to.shows(COLOURS)).catch((e) => { throw new Error(`${e.message}\n${from.said.slice(-5).map((m) => JSON.stringify(m)).join('\n')}\n${from.err}\n${to.err}`); });
  await until('its size', () => same(to.size(), [618, 406]));
  assert.strictEqual(to.state().status, 'live');
  // At its edge there's nothing of the border.
  const [w, h, corner] = x(b, 'look', 'v1', 1, 50).split(' ');
  assert.notStrictEqual(corner, '000000', `${w} × ${h}`);
  for (const [w, h] of [[900, 500], [333, 222], [700, 700]]) {
    x(a, 'resize', 'the app', w, h);
    await until(`${w} × ${h}`, () => same(to.size(), [(w - 23) & ~1, (h - 27) & ~1]));
    await until('its colours', () => to.shows(COLOURS));
  }
  from.say({ t: 'inset', session: 1, inset: null });
  await until('all of it', () => same(to.size(), [700, 700]));
  app.kill();
  await until('ended', () => to.state().status === 'ended' && to.state().error === 'The captured window went away');
  to.p.stdin.end();
  const none = new Program('share', a);
  none.say({ t: 'start', session: 2, sourceId: 'window:99999999:0', mbps: 5, fps: 30, width: 100, height: 100, offer: { kind: 'window', wid: 2 } });
  await until('failed', () => none.said.some((m) => m.status === 'failed' && m.error.startsWith('Capturing: ')));
  console.log('an X11 window: covered, resized, without its border, closed; one that isn’t there');
}

async function kde(a, b, c, how, from) {
  const dir = fs.mkdtempSync(path.join(top, how));
  // The window's colours and, over it to the right and below, a menu's: those the other way round.
  const program = path.join(dir, 'kde-capture'), size = path.join(dir, 'size');
  const lay = (m) => { fs.writeFileSync(`${size}.new`, JSON.stringify(m)); fs.renameSync(`${size}.new`, size); };
  lay({ w: 400, h: 300, parts: [[0, 0, 400, 300, 0]] });
  fs.writeFileSync(program, `#!${process.execPath}
const fs = require('fs');
if (process.argv[2] === 'broken') { console.error('no such window'); process.exit(1); }
fs.appendFileSync(${JSON.stringify(path.join(dir, 'runs'))}, process.argv.slice(2).join(' ') + '\\n');
const C = ${JSON.stringify(COLOURS)}.map(([r, g, b]) => { const y = 0.299 * r + 0.587 * g + 0.114 * b; return [16 + y * 219 / 255, 128 + (b - y) / 1.772 * 224 / 255, 128 + (r - y) / 1.402 * 224 / 255].map(Math.round); });
let last = '', bytes;
const go = () => {
  const text = fs.readFileSync(${JSON.stringify(size)}, 'utf8');
  if (text !== last) {
    last = text;
    const { w, h, parts } = JSON.parse(text), cw = (w + 1) >> 1, ch = (h + 1) >> 1;
    bytes = Buffer.alloc(8 + w * h + 2 * cw * ch, 16); bytes.writeUInt32LE(w, 0); bytes.writeUInt32LE(h, 4);
    for (const [x, y, pw, ph, flip] of parts) for (let j = y; j < y + ph; j++) for (let i = x; i < x + pw; i++) {
      const q = (i - x >= pw / 2) + 2 * (j - y >= ph / 2), c = C[flip ? 3 - q : q];
      bytes[8 + j * w + i] = c[0];
      if (!(i & 1) && !(j & 1)) { const k = 8 + w * h + (j >> 1) * cw + (i >> 1); bytes[k] = c[1]; bytes[k + cw * ch] = c[2]; }
    }
  }
  process.stdout.write(bytes, () => setTimeout(go, 16));
};
go();
`, { mode: 0o755 });
  const kdeCapture = program;
  const to = await watch(from, b, { session: 1, kdeWindow: 'a-window', kdeCapture });
  const lying = (menus, w, h) => from.say({ t: 'geometry', session: 1, info: { width: 400, height: 300, scale: 1, capture: { x: 0, y: 0, width: w, height: h }, menus } });
  lying([], 400, 300);
  await until('its colours', () => to.shows(COLOURS)).catch((e) => { throw new Error(`${e.message}\n${from.said.slice(-5).map((m) => JSON.stringify(m)).join('\n')}\n${from.err}\n${to.err}`); });
  await until('its size', () => same(to.size(), [400, 300]));
  lay({ w: 520, h: 420, parts: [[0, 0, 400, 300, 0], [320, 220, 200, 200, 1]] });
  lying([{ uuid: 'a-menu', x: 320, y: 220, width: 200, height: 200 }], 520, 420);
  const menu = await watch(from, c, { session: 2, kdeWindow: 'a-menu', kdeParent: 1, kdeCapture });
  await until('the menu', () => menu.shows([...COLOURS].reverse()));
  await until('its size', () => same(menu.size(), [200, 200]));
  await until('the window as it was', () => to.shows(COLOURS));
  assert.deepStrictEqual(to.size(), [400, 300]);
  await sleep(3000); // longer than a menu without a picture may stay
  assert.strictEqual(menu.state().status, 'live');
  from.say({ t: 'stop', session: 2 });
  lay({ w: 400, h: 300, parts: [[0, 0, 400, 300, 0]] });
  lying([], 400, 300);
  await sleep(400);
  assert.strictEqual(to.shows(COLOURS), true);
  assert.strictEqual(to.state().status, 'live');
  // A menu KWin never gives a picture of goes; its window stays.
  from.say({ t: 'start', session: 3, kdeWindow: 'never', kdeParent: 1, kdeCapture, mbps: 5, fps: 30, offer: { kind: 'window', wid: 3 } });
  await until('given up', () => from.said.some((m) => m.session === 3 && m.status === 'failed' && m.error === 'KWin did not provide a popup frame'));
  from.say({ t: 'start', session: 4, kdeWindow: 'broken', kdeCapture, mbps: 5, fps: 30, offer: { kind: 'window', wid: 4 } });
  await until('its word', () => from.said.some((m) => m.session === 4 && m.status === 'failed' && m.error.trim() === 'no such window'));
  from.say({ t: 'start', session: 5, kdeWindow: 'x', kdeCapture: path.join(dir, 'none'), mbps: 5, fps: 30, offer: { kind: 'window', wid: 5 } });
  await until('no program', () => from.said.some((m) => m.session === 5 && m.status === 'failed'));
  assert.strictEqual(to.state().status, 'live');
  assert.strictEqual(from.over, undefined);
  assert.ok(fs.readFileSync(path.join(dir, 'runs'), 'utf8').startsWith('a-window 60\n'));
  from.p.stdin.end();
  assert.strictEqual(await from.gone, 0, from.err);
  await until('its programs gone', () => !cp.spawnSync('pgrep', ['-f', program], { encoding: 'utf8' }).stdout.trim());
  to.p.stdin.end(); menu.p.stdin.end();
  console.log(`${how}: KDE’s window and its menu, one capture for both; a menu without a picture, and captures that fail`);
}

(async () => {
  const [a, b, c, d, e, f] = await Promise.all([1, 2, 3, 4, 5, 6].map(() => screenOf('1280x800')));
  await Promise.all([x11(a, b), kde(a, c, d, 'alone', new Program('share', a)), kde(a, e, f, 'engine', new Engine(a))]);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
