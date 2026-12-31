// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phoneapps.cpp against shared/{phoneusers,appsize,appturn,appstart}.js, and nativescreen.cpp against shared/nativescreen.js with the
// real phoneinput.js under it: phones' answers whole, cut off and odd, pictures in pieces, sessions that end anywhere.
// node phoneapps.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const path = require('path');
const S = path.join(__dirname, '../../../shared');
const [bin, count = '300', seed = '1'] = process.argv.slice(2);
const immediate = setImmediate;
let now = 1000000, ids = 0, timers = [];
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + Math.max(ms || 0, 1), id: ++ids, fn, unref() {} }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
const settle = () => new Promise((r) => immediate(r));
const pass = async (ms) => { const to = now + ms; for (;;) { const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t || t.at > to) break; timers.shift(); now = t.at; t.fn(); await settle(); } now = to; };

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;
const many = (n, fn) => Array.from({ length: int(0, n) }, fn);
const whole = (t) => t.replace(/\\ud[89ab][0-9a-f]{2}/g, ''); // ours never cuts an emoji in half
const plain = (x) => JSON.parse(whole(JSON.stringify(x === undefined ? null : x)));
const cutUp = (t) => { if (!chance(0.15) || !t) return t; let k = int(0, t.length); if (/[\udc00-\udfff]/.test(t[k] || '')) k++; return chance(0.5) ? t.slice(0, k) : t.slice(0, k) + pick(['{', ':', '@', '/', '.', '9', ' ', 'x', '\r', '=']) + t.slice(k); };

const Users = require(path.join(S, 'phoneusers.js')), { appSize } = require(path.join(S, 'appsize.js')), Turn = require(path.join(S, 'appturn.js')), Start = require(path.join(S, 'appstart.js'));
const Native = require(path.join(S, 'nativescreen.js')), { NativeScreen } = Native;
const secret = crypto.randomBytes;
let secrets = 0;
crypto.randomBytes = (n) => (n === 16 ? Buffer.from(String(++secrets).padStart(32, '0'), 'hex') : secret(n));

let said = [];
const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '';
const lines = [], wakes = [];
child.stdout.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (c || sig) console.log(`FAIL phoneapps: the program ended: ${c} ${sig} (seed ${seed})`); process.exit(c || sig ? 1 : 0); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));
let steps = 0, things = 0;
const past = [];
async function same(op, js) { // js: what the JavaScript says to it
  child.stdin.write(`${JSON.stringify(op)}\n`);
  const want = JSON.stringify(plain(js)), got = await line();
  steps++; things += js.length; past.push(op);
  if (want === got) return;
  console.log(`FAIL phoneapps: step ${steps}, seed ${seed}: ${JSON.stringify(op).slice(0, 1500)}\n  js  ${want.slice(0, 2000)}\n  c++ ${got.slice(0, 2000)}\n  before: ${past.slice(-8, -1).map((x) => JSON.stringify(x).slice(0, 300)).join(' ')}`);
  process.exit(1);
}

const PK = ['com.whatsapp', 'org.x_y.Z9', 'com.a', 'com', 'com.9gag.app', '9.a', 'com..a', 'com.a.', 'com.é', 'a.b.c.d', `com.${'x'.repeat(200)}`, ''];
const pkg = () => pick(PK);
const key = () => pkg() + pick(['', '', '@10', '@999', '@95', '@150', '@0', '@123456', '@', '@1a']);
const NAMES = ['Work profile', 'XSpace', 'Dual Messenger', 'Secure Folder', 'Knox dual', 'multi app', 'Multiapp', 'multi-app', 'multi--app', 'multi’app', 'Ann', ' spaced ', 'a:1f}b', 'x'.repeat(80), '👩'.repeat(40), ''];
const userLine = () => cutUp(`${pick(['', '\t', '  '])}UserInfo{${pick([0, 10, 11, 95, 150, 159, 160, 999, 7])}:${pick(NAMES)}:${pick(['1030', '30', '20', '10a0', '80', 'c13', '4010', 'ffffffffff', '1000a0'])}}${pick([' running', '', 'running', ' stopped'])}`);
const dump = () => many(12, () => cutUp(pick([userLine(), userLine(), `    Type: ${pick(['android.os.usertype.profile.MANAGED', 'android.os.usertype.profile.CLONE', 'android.os.usertype.profile.PRIVATE', 'android.os.usertype.full.SECONDARY', 'android.os.usertype.full.system.HEADLESS', 'com.x'])}`, `    State: ${pick(['RUNNING_LOCKED', 'RUNNING_UNLOCKED', 'STOPPING', '-1'])}`, 'other', `  Type:`]))).join('\n');
const icon = () => pick([`data:image/png;base64,${'A'.repeat(int(0, 9))}`, 'data:image/jpeg;base64,A', '', 5, `data:image/png;base64,${'A'.repeat(chance(0.02) ? 60000 : 5)}`]);
const app = () => pick([null, 5, { id: pkg() }, { id: pkg(), name: pick(NAMES), icon: icon() }, { id: pkg(), name: 'WhatsApp', icon: icon() }]);
const profile = () => pick([null, 'x', { user: pick([10, 999, 0, -1, 1.5, 100000, '10', 95]), quiet: pick([true, false, 1]), apps: pick([null, 'x', many(5, app), many(5, app)]) }]);
const pure = {
  key: () => { const k = pick([key(), key(), cutUp(key())]); return [['key', k], [Users.parseKey(k)]]; },
  users: () => { const l = many(6, userLine).join(pick(['\n', '\n', '\r\n'])), d = chance(0.3) ? '' : dump(); return [['users', l, d], [Users.parseUsers(l, d)]]; },
  activities: () => { const t = many(6, () => cutUp(`${pick(['', '  '])}${pkg()}/${pick(['.Main', 'com.a.B$C', '', 'a b'])}${pick(['', ' ', '\r'])}`)).join('\n'); return [['activities', t], Users.parseActivities(t)]; },
  profiles: () => { const l = pick([null, 5, many(10, profile), many(4, profile), many(4, profile)]); return [['profiles', l], [Users.cleanProfiles(l)]]; },
  find: () => {
    const phone = { apps: many(6, () => ({ id: pkg(), name: pick(NAMES) || 'x', icon: pick(['', 'data:a']) })), users: many(3, () => ({ id: pick([10, 95, 999]), kind: pick(['work', 'clone', 'secure', 'private']) })), profiles: Users.cleanProfiles(many(4, profile)) };
    const k = key();
    return [['find', phone, k], [Users.find(phone, k, (x) => `<${x}>`)]];
  },
  size: () => { const w = pick([int(1, 5000), int(300, 900), 0, -5, 320.5]), h = pick([int(1, 5000), int(300, 900), 0]); return [['size', w, h], [appSize(w, h)]]; },
  display: () => { const l = cutUp(pick(['[server] INFO: New display: 1080x2400/440 (id=12)', 'New display: 1x1 (id=3) (id=44) x', 'New display: (id=)', 'New display (id=4)', '(id=5) New display: a'])); return [['display', l], [Start.displayIdOf([l])]]; },
};

async function turns() {
  const v = { stage: { w: int(200, 900), h: int(200, 900) } };
  await same(['shape', v.stage.w, v.stage.h], []);
  for (let k = 0; k < 12; k++) {
    if (chance(0.5)) {
      const w = int(1, 2000), h = chance(0.1) ? w : int(1, 2000), auto = chance(0.8), box = chance(0.85) ? [int(-50, 900), int(0, 900), int(200, 1500), int(200, 1500)] : null;
      let to = null;
      v.win = box && { isDestroyed: () => false, isFullScreen: () => false, isMaximized: () => false, getContentBounds: () => ({ x: box[0], y: box[1], width: box[2], height: box[3] }), setContentBounds: (b) => { to = [b.x, b.y, b.width, b.height]; } };
      Turn.appSized(v, { width: w, height: h }, auto);
      await same(['sized', w, h, auto, box], [to]);
    } else {
      const m = { w: int(51, 3000), h: int(51, 3000) };
      if (chance(0.7)) Object.assign(m, { cw: pick([int(1, 900), 0, 412.5, null]), ch: int(1, 900) });
      await same(['resized', m], [Turn.appResized(v, m)]);
    }
  }
}

async function starts() {
  const waits = [];
  let live = true;
  const o = { app: pick([key(), 'com.whatsapp', 'com.whatsapp@10']), maker: pick(['Xiaomi', 'POCO', 'redmi', 'Google', '']), display: chance(0.85) ? int(1, 40) : null, adb: chance(0.92) };
  const session = { log: ['x', ...(o.display === null ? [] : [`New display: 1x1/1 (id=${o.display})`]), 'y'], startApp: (a) => said.push(['scrcpy', a]) };
  const adb = o.adb && { shell: (serial, l, { timeout }) => { said.push(['shell', l, timeout]); return new Promise((done) => waits.push(done)); } };
  said = [];
  Start.startApp(session, { adb, serial: 'S', maker: o.maker, app: o.app, live: () => live, fail: (k) => said.push(['fail', k]) });
  await settle();
  await same(['start', o], said);
  const base = o.app.split('@')[0];
  while (waits.length) {
    if (chance(0.06)) { live = !live; await same(['live', live], []); }
    const a = { code: 0, out: cutUp(pick([`priority=0\n${base}/.Main\n`, `${base}/.Main`, `${base}/.Main\n`, `${base}/a b\n`, 'No activity found', 'RUNNING_UNLOCKED', 'RUNNING_LOCKED', 'User is not started', 'Starting: Intent', 'Error type 3', ''])), err: pick(['', '', '', '', 'java.lang.SecurityException: x', 'Error: Activity not found', 'Exception: quiet mode', 'does not have permission INTERACT_ACROSS_USERS']) };
    said = [];
    waits.shift()(a);
    await settle();
    await same(['answer', a], said);
  }
}

let shown = 0;
async function screens() {
  const server = { current: null, sendToClient: (m) => said.push(['send', m]) };
  let peer = null, n = shown;
  NativeScreen.airplay = () => peer.airplay || '';
  const all = new Map(), streams = new Map();
  for (let k = 0; k < 60; k++) {
    let op;
    said = [];
    const id = all.size ? pick([...all.keys()]) : 0, v = all.get(id), x = r();
    if (!k || x < 0.04) { op = ['peer', peer = pick([null, { os: 'android', transport: 'wifi' }, { os: 'android', transport: 'wifi' }, { os: 'android', transport: 'wifi' }, { os: 'ios', transport: 'wifi', airplay: pick(['', 'My PC', 'n'.repeat(150)]) }, { os: 'mac' }, { os: 'android', transport: 'ble' }])]; server.current = peer; }
    else if (!v || x < 0.1) {
      const opts = pick([{}, { maxSize: 1280, videoBitRate: 4000000, maxFps: 30 }]), me = ++n;
      const c = new NativeScreen(server, opts);
      op = ['open', me, opts, c.secret];
      all.set(me, c); shown = me;
      c.on('waiting', () => said.push([me, 'waiting']));
      c.on('size', (z) => said.push([me, 'size', z.width, z.height]));
      c.on('video', (f) => said.push([me, 'video', f.config, f.key, f.pts, f.data.toString('base64')]));
      c.on('closed', (why, m) => said.push([me, 'closed', why, (m && m.messageKey) || '']));
      c.start().then(() => said.push([me, 'started']), (e) => said.push([me, 'failed', e.message]));
    } else if (x < 0.25) { op = ['all', { t: 'phone.mirror.state', on: chance(0.6), ...(chance(0.7) ? { key: chance(0.8) ? v.secret : 'x' } : {}), ...(chance(0.5) ? { sw: pick([1080, 0, -4, 1e6, '7']), sh: 2400.4 } : {}), ...(chance(0.2) ? { waiting: true } : {}), ...(chance(0.1) ? { error: pick(['no', 'e'.repeat(300), 5, '']) } : {}), ...(chance(0.05) ? { airplay: true } : {}) }]; NativeScreen.state(op[1]); }
    else if (x < 0.27) { op = ['closeAll']; NativeScreen.closeAll(); }
    else if (x < 0.3) { op = ['stop', id]; v.stop(); }
    else if (x < 0.4) { op = ['pass', pick([1, 20, 100, 1000, 130000])]; await pass(op[1]); }
    else if (x < 0.5) {
      op = ['stream', id, chance(0.95) ? v.secret : 'x'];
      const req = Object.assign(new EventEmitter(), { url: '/twindesk/mirror', method: 'POST', headers: { 'x-twindesk-mirror': op[2] }, destroyed: false, destroy() { if (this.destroyed) return; this.destroyed = true; said.push([id, 'dropped']); this.emit('close'); } });
      NativeScreen.request(req, { writeHead: (c) => c === 403 && said.push(403), end() {} });
      if (!said.includes(403)) streams.set(id, { req, rest: Buffer.alloc(0) });
    } else if (x < 0.75) {
      const t = streams.get(id);
      if (!t || v.closed || t.req.destroyed || v.req !== t.req) continue;
      while (t.rest.length < 40 || chance(0.3)) t.rest = Buffer.concat([t.rest, packet()]);
      const piece = t.rest.subarray(0, int(1, pick([5, 30, t.rest.length])));
      t.rest = t.rest.subarray(piece.length);
      op = ['feed', id, piece.toString('base64')];
      t.req.emit('data', piece);
    } else if (x < 0.77) {
      const t = streams.get(id);
      if (!t || v.req !== t.req) continue;
      op = ['end', id]; t.req.emit('end');
    } else if (x < 0.85) { op = ['touch', id, [pick([0, 1, 2, 7, 10]), pick([-1, 0, 1, -2]), int(0, 500), int(0, 900), pick([500, 0]), 900]]; v.touch(...op[2]); }
    else if (x < 0.9) { op = ['mouse', id, [pick([0, 1, 2, 7, 10]), int(0, 500), int(0, 900), 500, 900, 1, pick([0, 1])]]; v.mouse(...op[2]); }
    else if (x < 0.94) { op = ['scroll', id, [int(0, 500), int(0, 900), 500, 900, pick([0, 1]), pick([1, -1, 0.5])]]; v.scroll(...op[2]); }
    else if (x < 0.96) { op = ['tap', id, pick([3, 4, 187, 26, 66]), pick([0, 1])]; v.tap(op[2], op[3]); }
    else if (x < 0.98) { op = ['back', id, pick([0, 1])]; v.backOrScreenOn(op[2]); }
    else { op = ['simple', id, pick([5, 6, 11, 17])]; v.simple(op[2]); }
    await settle();
    await same(op, said);
  }
  said = [];
  NativeScreen.closeAll();
  await settle();
  await same(['closeAll'], said);
  said = [];
  await pass(200000);
  await same(['pass', 200000], said);
}
function packet() {
  const h = Buffer.alloc(12);
  if (chance(0.25)) { h.writeUInt32BE(0x80000000, 0); h.writeUInt32BE(pick([1080, 720, 0, 16384]), 4); h.writeUInt32BE(pick([2400, 1280, 70000]), 8); return h; }
  const d = Buffer.alloc(pick([0, 1, int(2, 60)]), int(0, 255));
  h.writeBigUInt64BE(BigInt(int(0, 1e9)) | (chance(0.2) ? 1n << 62n : 0n) | (chance(0.3) ? 1n << 61n : 0n), 0);
  h.writeUInt32BE(chance(0.03) ? 9 << 20 : d.length, 8);
  return Buffer.concat([h, d]);
}

(async () => {
  for (let n = 0; n < Number(count); n++) {
    for (let k = 0; k < 40; k++) await same(...pure[pick(Object.keys(pure))]());
    await turns();
    await starts(); await starts();
    await screens();
  }
  console.log(`phoneapps: ${count} scenes the same, ${steps} steps, ${things} things said (seed ${seed})`);
  child.stdin.end();
})().catch((e) => { console.log(e); process.exit(1); });
