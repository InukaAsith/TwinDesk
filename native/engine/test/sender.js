// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's linux/sender.js, protocol.js swapRole and screencodec.js detailSizes against sender.cpp, role.h and
// screencodec.h: the same random scripts, what they say compared line by line. node sender.js <sender-test> [seed] [scripts]
'use strict';

const { EventEmitter } = require('events');
const Module = require('module');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const [program, seed0 = Date.now() % 1e6, count = 400] = process.argv.slice(2);
delete process.env.TWINDESK_SCREEN_CODEC;

const ipcMain = new EventEmitter(), load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { BrowserWindow: class {}, ipcMain } : load.call(this, n, ...r); };
const Sender = require(path.join(ROOT, 'linux/sender.js')), P = require(path.join(ROOT, 'shared/protocol.js')), Codec = require(path.join(ROOT, 'shared/screencodec.js'));
Module._load = load;

function today(script) {
  const out = [], say = (...m) => out.push(JSON.stringify(m)), sockets = [null, { n: 1 }, { n: 2 }];
  let s, link, e, swap;
  for (const o of script) {
    out.push(JSON.stringify(o));
    if (o.op === 'new') {
      ipcMain.removeAllListeners();
      e = {}; swap = P.newRoleSwapState('N');
      link = Object.assign(new EventEmitter(), { status: { get state() { return e.connected ? 'connected' : 'off'; } }, screenSocket: () => sockets[e.socket || 0], send: (m) => say('send', m) });
      Object.defineProperty(link, 'peerOs', { get: () => e.os });
      s = new Sender(link);
      s._toWin = (m) => say('win', m); s._fromWin = () => true; s._ice = () => e.ice || null; s.codec = () => e.codec;
      s.on('state', (n, x) => say('state', n, x.status, x.error)); s.on('stats', (n, x) => say('stats', n, x));
    } else if (o.op === 'set') Object.assign(e, o.v);
    else if (o.op === 'start') { const n = s.start(o.o); s.kdeFeeds.set(n, { geometry: (info) => say('win', { t: 'geometry', session: n, info }), stop() {}, refresh() {}, sent() {} }); say('session', n); }
    else if (o.op === 'stop') s.stop(o.session, o.tell);
    else if (o.op === 'inset') s.inset(o.session, o.inset);
    else if (o.op === 'geometry') s.windowGeometry(o.session, o.info);
    else if (o.op === 'message') link.emit(o.m.t, o.m, sockets[o.ws || 0]);
    else if (o.op === 'closed') link.emit('closed');
    else if (o.op === 'out') ipcMain.emit(o.m.t ? 'sender-out' : 'status' in o.m ? 'sender-state' : 'sender-stats', {}, o.m);
    else if (o.op === 'swap') for (const m of P.swapRole(o.m, swap)) say('swapped', m);
    else if (o.op === 'sizes') say('sizes', Codec.detailSizes({ width: o.w, height: o.h }, o.width, o.height));
  }
  return out;
}

function script(seed) {
  let x = seed * 2654435761 >>> 0 || 1;
  const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const pick = (...a) => a[Math.floor(r() * a.length)], yes = (p = 0.5) => r() < p;
  const session = () => pick(1, 1, 2, 2, 3, 4, 5, 1.5, '1', null, -1), tag = () => (yes(0.2) ? { win: pick('send', 'x') } : {});
  const set = () => ({ op: 'set', v: { connected: yes(0.85), os: pick('android', 'android', 'linux', 'mac'), socket: pick(0, 1, 1, 2), codec: pick('h264', 'h265', 'auto', ''), ice: pick(null, { iceServers: [] }) } });
  const all = [
    set, set, () => ({ op: 'closed' }),
    () => ({ op: 'start', o: { sourceId: 'screen:1', width: 1920, height: 1080, ...(yes(0.7) ? { detailSource: pick(null, { width: 3840, height: 2160 }) } : {}), mbps: 20, fps: 60, steady: yes(), offer: yes(0.7) ? { kind: 'screen', width: 1920, height: 1080 } : { kind: 'window', wid: 7 } } }),
    () => ({ op: 'start', o: { sourceId: 'screen:1', offer: { kind: 'screen' } } }),
    () => ({ op: 'stop', session: pick(1, 2, 3, 4), tell: yes(0.7) }), () => ({ op: 'inset', session: pick(1, 2, 3), inset: pick(null, [1, 2, 3, 4]) }), () => ({ op: 'geometry', session: pick(1, 2, 3), info: { width: 5 } }),
    () => ({ op: 'message', m: { t: 'rtc2.answer', session: session(), ...(yes(0.8) ? { sdp: pick('v=0', 'v=0', 5) } : {}), ...tag() }, ws: 1 }),
    () => ({ op: 'message', m: { t: 'rtc2.ice', session: session(), candidate: pick(null, { candidate: 'c' }), ...tag() }, ws: 1 }),
    () => ({ op: 'message', m: { t: 'rtc.detail', session: session(), ...(yes(0.9) ? { height: pick(0, 1440, 2160, 'x') } : {}) }, ws: pick(0, 1, 1, 2) }),
    () => ({ op: 'out', m: { t: pick('rtc2.offer', 'rtc2.ice', 'x'), session: session(), sdp: 'v=0', kind: 'screen' } }),
    () => ({ op: 'out', m: { session: session(), status: pick('live', 'connecting', 'failed', 'ended'), error: pick('', 'why') } }), () => ({ op: 'out', m: { session: session(), fps: 60 } }),
    () => ({ op: 'swap', m: { ...(yes(0.95) ? { t: pick('rtc.offer', 'rtc2.offer', 'rtc2.offer', 'rtc.answer', 'rtc2.answer', 'rtc.ice', 'rtc2.ice', 'stream.stop', 'rtc2.stop', 'stream.info', 'stream.info', 'audio.offer', 'screen.state') } : {}), session: 3, ...(yes() ? { kind: pick('screen', 'screen+audio', 'window') } : {}), ...(yes(0.2) ? { win: pick('send', '') } : {}), ...(yes(0.4) ? { dir: pick('m2w', 'w2m', 'x') } : {}), ...(yes() ? { width: pick(1920, 1.7, -3.5, 'x', null), height: 1080 } : {}), ...(yes() ? { audio: pick(true, false, 1) } : {}), sdp: 'v=0' } }),
    () => ({ op: 'sizes', w: pick(3840, 5120, 2560, 1920, 1080, 3440, 0, Math.floor(r() * 8000)), h: pick(2160, 1440, 1080, 1920, 2880, 0, Math.floor(r() * 5000)), width: pick(1920, 1280, 720, 608), height: pick(1080, 720, 1280, 1440) }),
  ];
  return [{ op: 'new' }, set(), all[3](), ...Array.from({ length: 80 }, () => pick(...all)())];
}

const scripts = Array.from({ length: Number(count) }, (_, k) => script(Number(seed0) + k)), whole = scripts.flat();
const r = require('child_process').spawnSync(program, { input: `${whole.map((o) => JSON.stringify(o)).join('\n')}\n`, encoding: 'utf8', maxBuffer: 1 << 30 });
if (r.status !== 0) { console.error(`C++ ended with ${r.status} ${r.signal || r.error || ''}\n${(r.stderr || '').slice(-3000)}`); process.exit(1); }
const a = today(whole), b = r.stdout.trimEnd().split('\n');
const k = a.findIndex((l, i) => l !== b[i]);
if (k >= 0 || a.length !== b.length) { console.error(`seed ${seed0}, line ${k}\n${a.slice(Math.max(0, k - 6), k).join('\n')}\n  JavaScript: ${a[k]}\n  C++:        ${b[k]}`); process.exit(1); }
console.log(`sender: ${count} random scripts from seed ${seed0}, ${a.length} lines the same`);
