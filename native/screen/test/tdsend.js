// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/tdsend.js, by which today's app sends its screen, against a real viewer (tdscreen view) on this computer: through
// TdStream the picture comes and stops when it's told; a device that doesn't get it, or hasn't TdStream, gets it through
// WebRTC; and what the program can't do is left to the page.
// node tdsend.js <tdscreen>   Linux: under xvfb-run.
'use strict';

const assert = require('assert');
const cp = require('child_process');
const path = require('path');
const { EventEmitter } = require('events');
const program = path.resolve(process.argv[2]);
process.env.TWINDESK_TDSCREEN = program;
const TdSend = require('../../../shared/tdsend.js');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 25000) => { for (const end = Date.now() + ms; !fn(); await sleep(20)) if (Date.now() > end) throw new Error(`never ${what}`); };
const lines = (p, fn) => require('readline').createInterface({ input: p.stdout }).on('line', (l) => fn(JSON.parse(l)));

// Moves to the middle of the window, a right click, one step of the wheel down, and the key A.
function onX() {
  const run = (...a) => cp.execFileSync('xdotool', a, { encoding: 'utf8' }).trim(), id = run('search', '--name', '^TwinDesk$').split('\n').pop();
  const [, w, h] = /Geometry: (\d+)x(\d+)/.exec(run('getwindowgeometry', id));
  run('windowfocus', '--sync', id, 'mousemove', '--window', id, String((w >> 1) - 9), String(h >> 1), 'sleep', '0.1', 'mousemove', '--window', id, String(w >> 1), String(h >> 1), 'sleep', '0.1', 'click', '3', 'click', '5', 'key', 'a');
}
onX.there = () => cp.spawnSync('xdotool', ['version']).status === 0 || (console.log('     no xdotool here: the mouse and keys over it are not tried'), false);
function onWindows() {
  const code = `Add-Type @"
using System; using System.Runtime.InteropServices;
public static class U {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowW(string c, string t);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr w, int[] r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr w, int[] p);
  static IntPtr At(int x, int y) { return (IntPtr)(((y & 0xffff) << 16) | (x & 0xffff)); }
  public static void Go() {
    IntPtr w = FindWindowW("TwinDeskStream", null); int[] r = new int[4];
    if (w == IntPtr.Zero || !GetClientRect(w, r)) throw new Exception("no window");
    int x = r[2] / 2, y = r[3] / 2; int[] p = { x, y }; ClientToScreen(w, p);
    PostMessageW(w, 0x200, IntPtr.Zero, At(x - 9, y)); PostMessageW(w, 0x200, IntPtr.Zero, At(x, y));
    PostMessageW(w, 0x204, (IntPtr)2, At(x, y)); PostMessageW(w, 0x205, IntPtr.Zero, At(x, y));
    PostMessageW(w, 0x20a, (IntPtr)(-120 << 16), At(p[0], p[1]));
    PostMessageW(w, 0x100, (IntPtr)0x41, (IntPtr)0x1e0001); PostMessageW(w, 0x101, (IntPtr)0x41, (IntPtr)0x1e0001);
  }
}
"@
[U]::Go()`;
  cp.execFileSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(`$ErrorActionPreference = 'Stop'\n${code}`, 'utf16le').toString('base64')], { stdio: ['ignore', 'inherit', 'inherit'] });
}
onWindows.there = () => true;

(async () => {
  const mon = await new Promise((ok) => lines(cp.spawn(program, ['monitors'], { stdio: ['pipe', 'pipe', 'inherit'] }), (m) => ok(m.monitors)));
  console.log('monitors:', JSON.stringify(mon));
  assert.ok(mon.length && mon[0].primary && mon[0].w > 0);
  const { x, y, w, h } = mon[0], rect = { x, y, width: w, height: h };

  const link = new EventEmitter(), sent = [], said = [], stats = [];
  Object.assign(link, { current: { tds: 1, address: '::ffff:127.0.0.1', transport: 'wifi', name: 'the tablet' }, status: { state: 'connected' }, send: (m) => { sent.push(m); link.emit('sent', m); return true; } });
  const live = new Set(), t = new TdSend(link, { live: (s) => live.has(s), state: (s, m) => said.push([s, m.status, m.error]), stats: (s, m) => stats.push([s, m]) });
  const opts = { rect, width: w, height: h, fps: 60, mbps: 20, offer: { kind: 'screen' } };

  // Not through a relay without TdStream, over Bluetooth, or a window.
  for (const [c, o] of [[{ tds: 0 }, { relay: true }], [{ transport: 'ble' }, {}], [{}, { offer: { kind: 'window' } }]]) {
    const was = link.current;
    link.current = { ...was, ...c };
    assert.strictEqual(t.start(1, { ...opts, ...o }), false);
    link.current = was;
  }

  const view = cp.spawn(program, ['view'], { stdio: ['pipe', 'pipe', 'inherit'] }), seen = [];
  lines(view, (m) => { seen.push(m); if (m.t === 'rtc.answer' || m.t === 'rtc.ice') t.tell({ ...m, t: m.t.replace('rtc.', 'rtc2.') }); if (m.say === 'ready') link.emit('tds.answer', { session: m.session, port: m.port }); });
  const join = (m) => m.t === 'tds.offer' && view.stdin.write(JSON.stringify({ op: 'join', session: m.session, key: m.key, ip: '127.0.0.1', port: m.port }) + '\n');
  link.on('sent', join);
  await until('a window', () => seen.some((m) => m.what === 'shown'));
  const began = Date.now();
  assert.ok(t.start(2, opts));
  await until('showing', () => seen.some((m) => m.say === 'showing'));
  const took = Date.now() - began, got = seen.find((m) => m.say === 'showing');
  assert.ok(got.width === (w & ~1) && got.height === (h & ~1), JSON.stringify(got));
  await until('live, with numbers', () => said.some((s) => s[0] === 2 && s[1] === 'live') && stats.length > 1);
  console.log(`ok   the picture, ${got.width}x${got.height}, ${took} ms after it was asked for: ${JSON.stringify(stats[stats.length - 1][1])}`);

  const last = stats[stats.length - 1][1];
  assert.ok(last.encoder === 'TdStream' && typeof last.hw === 'boolean' && last.rttMs >= 0 && last.dropped <= 60 * stats.length, JSON.stringify(last)); // pictures that never went, not each time one was tried
  assert.ok(t.stop(2, true) && !t.stop(2, true));
  assert.deepStrictEqual(sent[sent.length - 1], { t: 'tds.stop', session: 2 });
  assert.strictEqual(said.filter((s) => s[1] === 'failed').length, 0, JSON.stringify(said));
  assert.ok(t.start(3, opts)); // again at once
  await until('showing again', () => seen.some((m) => m.say === 'showing' && m.session === 3));
  console.log('ok   stopped, and shared again');

  // The mouse and keys over the picture: said while they're wanted, and let go of when they aren't.
  const hands = () => seen.filter((m) => m.t && m.t.startsWith('in.')), tell = (m) => view.stdin.write(JSON.stringify(m) + '\n');
  const does = process.platform === 'win32' ? onWindows : onX;
  if (does.there()) {
    tell({ op: 'input', on: true }), tell({ op: 'front' });
    await sleep(500);
    does('use');
    await until('the wheel and a key', () => hands().some((m) => m.t === 'in.wh') && hands().some((m) => m.t === 'in.ku')).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(hands())}`); });
    const l = hands(), one = (t) => l.find((m) => m.t === t), near = (v) => Math.abs(v - 0.5) < 0.03;
    const down = one('in.md'), up = one('in.mu');
    assert.ok(down.b === 1 && near(down.x) && near(down.y) && up.b === 1 && l.indexOf(up) > l.indexOf(down), JSON.stringify(l));
    assert.ok(one('in.mm') && one('in.wh').dy === 100 && one('in.kd').code === 'KeyA' && one('in.ku').code === 'KeyA', JSON.stringify(l));
    tell({ op: 'input', on: false });
    await sleep(300);
    const n = hands().length;
    does('use');
    await sleep(500);
    assert.strictEqual(hands().length, n, 'it still says them');
    console.log(`ok   the mouse and keys over it: ${l.map((m) => m.t.slice(3) + (m.code || '')).join(' ')}`);
  }
  t.stop(3, true);

  link.off('sent', join); // nobody answers: its firewall, say
  assert.ok(t.start(4, opts));
  await until('given up', () => said.some((s) => s[0] === 4 && s[1] === 'failed'));
  t.stop(4, true);
  assert.strictEqual(t.start(5, { ...opts, relay: true }), false, 'only the page can through a relay');

  const watch = async (session, what) => {
    const from = seen.length;
    const on = (m) => { if (m.session === session && /^rtc2\.(offer|ice)$/.test(m.t)) view.stdin.write(JSON.stringify({ ...m, t: m.t.replace('rtc2.', 'rtc.') }) + '\n'); };
    link.on('sent', on);
    const began = Date.now();
    assert.ok(t.start(session, { ...opts, ...what }));
    const got = () => seen.slice(from).find((m) => m.say === 'stats' && m.session === session && m.width === (w & ~1) && m.fps > 0);
    await until('a picture through WebRTC', got);
    assert.ok(said.some((x) => x[0] === session && x[1] === 'live'));
    console.log(`ok   through WebRTC, ${got().width}x${got().height} ${got().codec} within ${Date.now() - began} ms`);
    await until('numbers of it', () => stats.some((x) => x[0] === session && x[1].videoSent));
    link.off('sent', on);
    assert.ok(t.stop(session, true));
    assert.deepStrictEqual(sent[sent.length - 1], { t: 'rtc2.stop', session });
    view.stdin.write(JSON.stringify({ t: 'stream.stop' }) + '\n');
  };
  await watch(50, { codec: 'auto' }); // TdStream's packets didn't come: the same device this way
  link.current.tds = 0;
  await watch(51, { codec: 'h264' }); // one that never had it
  link.current.tds = 1;

  link.emit('welcome');
  assert.ok(t.start(6, opts), 'a new session: TdStream again');
  await until('an offer', () => sent.some((m) => m.t === 'tds.offer' && m.session === 6));
  link.emit('tds.leave', { session: 6, why: 'no way for it here' });
  assert.deepStrictEqual(said[said.length - 1].slice(0, 2), [6, 'failed']);
  t.stop(6, true);
  assert.strictEqual(t.start(7, { ...opts, relay: true }), false);
  console.log('ok   a device that doesn’t get it is given WebRTC, until the next session');
  view.stdin.end();
  await until('no program left', () => view.exitCode !== null, 5000);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
