// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Receive AirPlay's window, music and switches (engine/airplayhost.cpp) against today's (shared/airplay/viewer.js), and the whole of it for real:
// a sender's side over loopback, its picture and sound out at the page. node airplayhost.js airplayhost-test [scenes] [seed]
'use strict';
const { EventEmitter } = require('events'), Module = require('module'), cp = require('child_process'), path = require('path'), readline = require('readline'), fs = require('fs'), os = require('os'), net = require('net'), crypto = require('crypto');
const S = path.join(__dirname, '../../../shared');
const [exe, scenes = 100, seed = 1] = [path.resolve(process.argv[2]), +(process.argv[3] || 100), +(process.argv[4] || Date.now() % 1e6)];
let s = seed >>> 0 || 1;
const rnd = (n) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; };
const chance = (p) => rnd(1000) < p * 1000, pick = (l) => l[rnd(l.length)];
let said = [], env, wins = 0, now = 1000000, timers = new Map(), ids = 0, far = null, win = null, ipc;
const say = (...l) => said.push(l);
const realNow = Date.now, T = { setInterval: global.setInterval, clearInterval: global.clearInterval };
class Win extends EventEmitter {
  constructor(o) { super(); win = this; this.id = ++wins; this.f = !!o.fullscreen; this.b = { x: 100, y: 50, width: 420, height: 890 }; say('open', this.id, o.title, o.show, !o.skipTaskbar, !!o.fullscreen); this.webContents = Object.assign(new EventEmitter(), { send: (_c, m) => { const out = {}; for (const [k, v] of Object.entries(m)) out[k] = Buffer.isBuffer(v) ? { $b: v.toString('base64') } : v; say('in', this.id, out); } }); }
  loadFile() {} isDestroyed() { return !!this.over; }
  destroy() { if (this.over) return; this.over = true; say('destroy', this.id); this.emit('closed'); }
  setTitle(t) { say('title', this.id, t); } show() { say('show', this.id); } isFullScreen() { return this.f; } setFullScreen(f) { this.f = !!f; say('full', this.id, !!f); }
  getBounds() { return { ...this.b }; } setAspectRatio(r) { say('ratio', this.id, r); }
  setContentSize(w, h) { this.b.width = w; this.b.height = h + 30; say('content', this.id, w, h); } setPosition(x, y) { this.b.x = x; this.b.y = y; say('position', this.id, x, y); }
}
class Rx extends EventEmitter {
  constructor(o) { super(); far = this; this.allow = o.allowMusic; this.active = null; say('make', o.name, o.display.width, o.display.height); say('allow', o.allowMusic); }
  set allowMusic(v) { this.allow = v; say('allow', v); } get allowMusic() { return this.allow; }
  start() { this.emit('change'); return { then: (fn) => fn() }; }
  overs() { this.active = null; this.emit('end'); this.emit('change'); }
  stop() { say('stop'); if (this.active) this.overs(); say('gone'); } end() { say('end'); if (this.active) this.overs(); }
  view() { return { on: true, error: '', port: 7000, name: 'PC', session: this.active ? this.active.info : null }; }
}
const electron = { BrowserWindow: Win, get ipcMain() { return ipc; }, screen: { getPrimaryDisplay: () => ({ size: { width: env.screen[0], height: env.screen[1] }, scaleFactor: 1 }), getDisplayMatching: () => ({ workArea: { x: env.area[0], y: env.area[1], width: env.area[2], height: env.area[3] } }) },
  nativeImage: { createFromBuffer: (b) => ({ isEmpty: () => b[0] === 0x78, resize: () => ({ toDataURL: () => 'url:' + b.toString('hex') }) }) } };
const load = Module._load;
const viewer = require.resolve(S + '/airplay/viewer.js');
Module._load = function (r, p, m) {
  if (p && p.filename === viewer) {
    if (r === 'electron') return electron;
    if (r === './receiver.js') return { AirPlayReceiver: Rx };
    if (r === './dacp.js') return { dacpSend: (to, cmd) => { say('dacp', to.ip, to.id, to.remote, cmd); return cmd !== 'previtem'; } };
    if (r === '../lantype.js') return { lanType: (ip) => ({ '10.0.0.1': 'Ethernet', '10.0.0.2': 'Wi-Fi' }[ip] || '') };
  }
  return load.call(this, r, p, m);
};
ipc = new EventEmitter();
const { airplayHost } = require(viewer);
const fail = (what, a, b) => { console.log(`FAIL airplayhost, seed ${seed}: ${what}\n  js  ${JSON.stringify(a).slice(0, 1500)}\n  c++ ${JSON.stringify(b).slice(0, 1500)}`); process.exit(1); };
// How often the pages are told in one go is no matter; a push is a push. A window that goes is let go of once.
const tidy = (l) => { const pushed = l.some((x) => x[0] === 'push'); return [...l.filter((x) => x[0] !== 'push'), ...(pushed ? [['push']] : [])]; };

async function same() {
  const p = cp.spawn(exe, [], { stdio: ['pipe', 'pipe', 'inherit'] }), lines = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  p.on('exit', (c, sig) => { if (c || sig) fail('it stopped', 0, c || sig); });
  const put = (m) => p.stdin.write(JSON.stringify(m) + '\n');
  let steps = 0;
  const tick = (ms) => { for (const until = now + ms; ;) { let n = null; for (const t of timers.values()) if (t.at <= until && (!n || t.at < n.at)) n = t; if (!n) { now = until; return; } now = n.at; n.at += n.ms; n.fn(); } };
  for (let k = 0; k < scenes; k++) {
    ipc.removeAllListeners(); timers = new Map(); said = []; wins = 0; now = 1000000; far = win = null;
    env = { opts: { music: true, sound: true, full: false }, screen: pick([[1920, 1080], [3840, 2160], [1080, 2400], [1366, 768]]), area: pick([[0, 0, 1920, 1040], [-1280, 20, 1280, 700]]) };
    const a = airplayHost({ dir: '/x', name: () => 'PC', pushState: () => say('push'), say: (x, y) => say('say', x, y), opts: () => env.opts });
    put(['new']); put(['env', env]); await lines.next();
    const before = [];
    for (let n = 0; n < 60; n++) {
      const live = win && !win.over, active = far && far.on && far.active, on = a.view().on;
      const m = pick([
        () => ['set', chance(0.85)], () => ['env', { ...env, opts: { music: chance(0.8), sound: chance(0.7), full: chance(0.3) } }], () => ['options'], () => ['end'], () => ['ctl', pick(['toggle', 'next', 'prev', 'stop', 'x'])], () => ['pass', pick([100, 600, 1300])],
        ...(live ? [() => ['ready'], () => ['ready'], () => ['control', pick(['full', 'stop', 'full'])], () => ['size', pick([1170, 2532, 0]), pick([2532, 1170])], () => ['wentFull', chance(0.5)], () => ['key', pick(['Escape', 'F11', 'a'])], () => (chance(0.3) ? ['closed'] : ['ready'])] : []),
        ...(on ? [() => ['rx', ['session', 's' + rnd(1000), pick(['Ann', 'Bo']), pick(['10.0.0.1', '10.0.0.2', '10.0.0.3']), chance(0.5)]]] : []),
        ...(on && active ? [() => ['rx', ['config', '0164001f', pick([1170, 2532, 0]), pick([2532, 1170])]], () => ['rx', ['frame', '00000001', chance(0.5)]], () => ['rx', ['audio', pick([2, 4, 8, 1]), 'aabb', rnd(9)]], () => ['rx', ['audio', 2, 'cc', 3]], () => ['rx', ['volume', pick([-144, -12.5, 0])]], () => ['rx', ['meta', pick(['T', '']), 'A', 'B']],
          () => ['rx', ['art', pick(['', '78aa', 'ffd8'])]], () => ['rx', ['progress', rnd(100), 200]], () => ['rx', ['flush']], () => ['rx', ['remote']], () => ['rx', ['over']]] : []),
      ])();
      before.push(m); said = []; steps++;
      const [op, x, y] = m, e = { sender: win && win.webContents };
      if (op === 'env') { env = x; a.options(); } // the app always says so
      else if (op === 'pass') tick(x);
      else if (op === 'set') { a.set(x); if (!x) said = said.filter((q) => q[0] !== 'end'); } // its window, going, ends what's stopped anyway
      else if (op === 'end') a.end(); else if (op === 'options') a.options();
      else if (op === 'ctl') { const r = a.ctl(x); say('ctl', !!(await r)); }
      else if (op === 'ready') ipc.emit('airplay:ready', e); else if (op === 'control') ipc.emit('airplay:control', e, x); else if (op === 'size') ipc.emit('airplay:size', e, { w: x, h: y });
      else if (op === 'wentFull') win.emit(x ? 'enter-full-screen' : 'leave-full-screen');
      else if (op === 'key') { let t = false; win.webContents.emit('before-input-event', { preventDefault: () => { t = true; } }, { type: 'keyDown', key: x }); say('key', t); }
      else if (op === 'closed') win.destroy();
      else if (op === 'rx') {
        const [what, ...v] = x;
        if (what === 'session') { if (far.active) far.overs(); far.active = { info: { id: v[0], name: v[1], model: 'iPhone', ip: v[2], since: 5, mirroring: v[3] }, ip: v[2], dacp: null, close() { far.overs(); } }; far.emit('session', far.active.info); far.emit('change'); }
        else if (what === 'config') far.emit('config', { avcC: Buffer.from(v[0], 'hex'), codec: 'avc1.x', width: v[1], height: v[2] });
        else if (what === 'frame') far.emit('frame', { data: Buffer.from(v[0], 'hex'), key: v[1] });
        else if (what === 'audio') far.emit('audio', { ct: v[0], spf: 352, data: Buffer.from(v[1], 'hex'), seq: v[2] });
        else if (what === 'volume') far.emit('volume', v[0]); else if (what === 'meta') far.emit('meta', { title: v[0], artist: v[1], album: v[2] });
        else if (what === 'art') far.emit('art', v[0] ? { data: Buffer.from(v[0], 'hex'), type: 'image/jpeg' } : null); else if (what === 'progress') far.emit('progress', { position: v[0], duration: v[1] });
        else if (what === 'flush') far.emit('flush'); else if (what === 'remote') far.active.dacp = { id: 'ID', remote: 'R' }; else if (what === 'over') far.overs();
      }
      put(m);
      const c = JSON.parse((await lines.next()).value), js = [tidy(said), a.view()], cc = [tidy(c.said), c.view];
      const norm = (z) => JSON.parse(JSON.stringify(z));
      try { require('assert').deepStrictEqual(norm(cc), norm(js)); } catch (_) { fail(`scene ${k}, step ${n}: ${JSON.stringify(m)}\n  before ${before.slice(-8).map((q) => JSON.stringify(q)).join(' ')}`, js, cc); }
    }
  }
  p.stdin.end();
  return steps;
}

async function real() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-aph-')), p = cp.spawn(exe, [dir], { stdio: ['pipe', 'pipe', 'inherit'] }), lines = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  const exit = new Promise((r) => p.on('exit', (c, sig) => r(c || sig || 0)));
  const all = [], wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const put = async (m) => { p.stdin.write(JSON.stringify(m) + '\n'); const r = JSON.parse((await lines.next()).value); all.push(...r.said); return r.view; };
  const until = async (what, fn) => { for (let k = 0; k < 400; k++) { const v = await put(['x']); if (fn(v)) return v; await wait(10); } fail('for real: ' + what, 0, all.slice(-6)); };
  await put(['env', { opts: { music: true, sound: true, full: false }, screen: [1920, 1080], area: [0, 0, 1920, 1040] }]);
  await put(['set', true]);
  const { port } = await until('a port', (v) => v.port > 0);
  const bplist = require(S + '/airplay/bplist.js'), { FairPlay } = require(S + '/airplay/fairplay.js'), sha512 = (...l) => { const h = crypto.createHash('sha512'); for (const x of l) h.update(x); return h.digest(); };
  const sock = net.connect(port, '127.0.0.1'); let buf = Buffer.alloc(0);
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); }); sock.on('error', () => {});
  const req = async (m, u, b) => { buf = Buffer.alloc(0); sock.write(Buffer.concat([Buffer.from(`${m} ${u} RTSP/1.0\r\nCSeq: 1\r\nDACP-ID: AB\r\nActive-Remote: 5\r\nContent-Length: ${b.length}\r\n\r\n`), b])); for (let k = 0; k < 500; k++) { const e = buf.indexOf('\r\n\r\n'); if (e > 0 && buf.length >= e + 4 + Number(/content-length: (\d+)/i.exec(buf.toString('latin1'))[1])) return buf.subarray(e + 4); await wait(5); } return fail('for real: no answer', m, u); };
  const msg = crypto.randomBytes(164); msg[4] = 3; msg[12] = 1;
  const ekey = crypto.randomBytes(72), eiv = crypto.randomBytes(16), f = new FairPlay(); f.setup(msg);
  await req('POST', '/fp-setup', msg);
  await req('SETUP', '/1', bplist.build({ ekey, eiv, timingPort: 0, name: 'Ann', isScreenMirroringSession: true }));
  const key = f.decrypt(ekey), dp = bplist.parse(await req('SETUP', '/1', bplist.build({ streams: [{ type: 110, streamConnectionID: 77 }] }))).streams[0].dataPort;
  await until('its window', (v) => v.session && all.some((x) => x[0] === 'open'));
  const enc = crypto.createCipheriv('aes-128-ctr', sha512('AirPlayStreamKey77', key).subarray(0, 16), sha512('AirPlayStreamIV77', key).subarray(0, 16)), ms = net.connect(dp, '127.0.0.1'); ms.on('error', () => {});
  const pkt = (t, b) => { const h = Buffer.alloc(128); h.writeUInt32LE(b.length, 0); h[4] = t; h.writeFloatLE(1170, 56); h.writeFloatLE(2532, 60); return Buffer.concat([h, t ? b : enc.update(b)]); };
  const frames = Array.from({ length: 120 }, (_, k) => { const b = crypto.randomBytes(k % 30 ? 3000 : 90000); b.writeUInt32BE(b.length - 4, 0); b[4] = k % 30 ? 0x41 : 0x65; return b; });
  ms.write(pkt(1, Buffer.from('0164001fffe1000467640000', 'hex')));
  await until('its shape', () => all.some((x) => x[0] === 'ratio'));
  await put(['ready']); await until('its page', () => all.some((x) => x[0] === 'in' && x[2].t === 'config'));
  for (const b of frames) ms.write(pkt(0, b));
  await until('all frames', () => all.filter((x) => x[0] === 'in' && x[2].t === 'frame').length === frames.length);
  all.filter((x) => x[0] === 'in' && x[2].t === 'frame').forEach((x, k) => { if (x[2].data.$b !== frames[k].toString('base64') || x[2].key !== !(k % 30)) fail('for real: frame ' + k, 0, 0); });
  await put(['closed']);
  await until('its end', (v) => !v.session);
  sock.destroy(); ms.destroy();
  await put(['set', false]); await put(['set', true]); await until('it again', (v) => v.port > 0);
  p.stdin.end();
  const code = await exit; if (code) fail('for real: it stopped', 0, code);
  fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  Date.now = () => now;
  global.setInterval = (fn, ms) => { timers.set(++ids, { at: now + ms, ms, fn }); return ids; }; global.clearInterval = (id) => timers.delete(id);
  const steps = await same();
  Date.now = realNow; Object.assign(global, T);
  await real();
  console.log(`airplayhost: ${scenes} scenes the same, ${steps} steps, and for real (seed ${seed})`);
  process.exit(0);
})().catch((e) => { console.log('FAIL airplayhost', seed, e); process.exit(1); });
