// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ scrcpy session against today's {linux,windows,mac}/scrcpy.js, and the C++ android-keys, phoneinput and phonemodes against
// theirs. Each session runs twice, once each way, with the same options against the same made-up phone: a stand-in for adb that
// keeps every command, and a server that speaks as scrcpy's does (or as the relay does, sealed), well or badly. Compared: the
// commands, everything said, every byte the phone was sent, and how it ended.
// node scrcpy.js <program> [sessions] [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '60', seed = '1'] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { for (const t = Date.now(); !fn() && Date.now() - t < ms;) await wait(15); };
function dice(seed) {
  let s = seed >>> 0;
  const any = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = (k) => Math.floor(any() * k);
  return { any, n, chance: (p) => any() < p, pick: (l) => l[n(l.length)], bytes: (k) => { const b = Buffer.alloc(k); for (let i = 0; i < k; i++) b[i] = n(256); return b; } };
}

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'scrcpy-'));
process.on('exit', () => fs.rmSync(top, { recursive: true, force: true }));
const print = console.log;
const failed = (what, js, ours) => {
  console.error(`FAIL ${what}\n js  ${JSON.stringify(js).slice(0, 3000)}\n cpp ${JSON.stringify(ours).slice(0, 3000)}`);
  process.exit(1);
};
let checked = 0;
const same = (js, ours, what) => { checked++; try { assert.deepStrictEqual(ours, js); } catch { failed(what, js, ours); } };
const plain = (x) => JSON.parse(JSON.stringify(x));

// ---- the C++ ----
const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let next = 0, rest = '';
const waits = new Map();
child.stdout.on('data', (d) => {
  rest += d;
  const l = rest.split('\n');
  rest = l.pop();
  for (const x of l) { const m = JSON.parse(x); const fn = waits.get(m.id); if (fn) fn(m.r); }
});
child.on('exit', (c, sig) => { if (c || sig) { console.error(`the program ended: ${c} ${sig}`); process.exit(1); } });
const cpp = (op, m = {}, fn) => new Promise((done) => {
  const id = ++next;
  waits.set(id, fn || ((r) => { waits.delete(id); done(r); }));
  child.stdin.write(JSON.stringify({ op, id, ...m }) + '\n');
});

// ---- the made-up phone ----
// Answers are in files; what a command says otherwise is nothing, and it went well.
const FAKE = `#!/bin/sh
d=\${0%/*}
case "$*" in *'scrcpy.Server 5'*scid*) [ -e $d/server.out ] && cat $d/server.out; [ -e $d/server.err ] && cat $d/server.err >&2;; esac
printf '%s\\n' "$*" >>$d/log
ans() { [ -e $d/$1.out ] && cat $d/$1.out; [ -e $d/$1.err ] && cat $d/$1.err >&2; [ -e $d/$1.code ] && exit $(cat $d/$1.code); exit 0; }
case "$*" in
  *' push '*relay.jar) ans relaypush;;
  *' push '*) [ -e $d/slow ] && sleep 0.4; ans push;;
  *'forward --remove'*) exit 0;;
  *' forward '*) ans forward;;
  *'relay.Relay'*) read k; echo $k >$d/key; [ -e $d/relay.out ] && cat $d/relay.out; [ -e $d/relay.stop ] && exit 1; exec cat >/dev/null;;
  *list_cameras*) ans cameras;;
  *'scrcpy.Server'*) [ -e $d/server.stop ] && { sleep 0.3; exit 1; }; exec sleep 60;;
  *'shell cp '*) ans cp;;
esac
`;
function folder(files) {
  const dir = fs.mkdtempSync(path.join(top, 'd'));
  fs.mkdirSync(path.join(dir, 'vendor'));
  for (const [f, v] of Object.entries({ adb: FAKE, log: '', 'vendor/scrcpy-server': 'x', 'vendor/twindesk-relay.jar': 'x', ...files })) if (v != null) fs.writeFileSync(path.join(dir, f), String(v), { mode: 0o755 });
  return dir;
}
const nonce = (dir, k) => { const b = Buffer.alloc(12); b[0] = dir; b.writeBigUInt64BE(BigInt(k), 4); return b; };

// plan: {streams: {video: [Buffer…], …} (the pieces, in order), closes (connections turned away first), relay, one, cut ('kind' that hangs up when its pieces are out), spoil}
function phone(plan, kinds, dir) {
  const got = { control: Buffer.alloc(0), others: 0 };
  let turned = 0, made = 0, going = !plan.held, waiting = [];
  const go = () => { going = true; for (const fn of waiting) fn(); waiting = []; };
  const speak = async (kind, first, write, end) => {
    if (first) await until(() => fs.readFileSync(path.join(dir, 'log'), 'utf8').split('scrcpy.Server').length > (plan.after || 1)); // not before it's started
    if (first) write(Buffer.concat([Buffer.from([0]), plan.glued ? plan.streams[kind][0] : Buffer.alloc(0)]));
    let k = first && plan.glued ? 1 : 0;
    for (const piece of plan.streams[kind].slice(first && plan.glued ? 1 : 0)) {
      if (k++ === (kind === 'video' && !['video', 'both'].includes(plan.ends) ? 2 : 1) && !going) await new Promise((r) => waiting.push(r));
      write(piece);
      if (piece.length % 3 === 0) await wait(piece.length % 7);
    }
    // Through the relay not before it's up: today's doesn't notice until then.
    if (plan.cut === kind) { if (plan.relay) await until(() => got.up); if (!going) await new Promise((r) => waiting.push(r)); end(); }
  };
  const heard = (kind, b) => { if (kind === 'control') got.control = Buffer.concat([got.control, b]); else got.others += b.length; };
  const socks = new Set();
  const server = net.createServer((c) => {
    socks.add(c);
    c.on('error', () => {});
    c.on('close', () => socks.delete(c));
    const accept = () => {
      if (plan.dead || turned < (plan.closes || 0)) { turned++; return void c.end(); }
      const kind = kinds[made++];
      if (!kind) return void c.destroy();
      if (plan.one) server.close();
      return kind;
    };
    if (!plan.relay) {
      const kind = accept();
      if (!kind) return;
      c.on('data', (b) => heard(kind, b));
      return void speak(kind, made === 1, (b) => c.write(b), () => c.end());
    }
    const salt = crypto.randomBytes(16);
    c.write(salt);
    let key = null, tx = 0, rx = 0, buf = Buffer.alloc(0), kind = null;
    const write = (b) => {
      if (plan.spoil && tx === plan.spoil) b = Buffer.from('zz');
      const x = crypto.createCipheriv('aes-128-gcm', key, nonce(1, plan.spoil && tx === plan.spoil ? 999 : tx)); tx++;
      const ct = Buffer.concat([x.update(b), x.final(), x.getAuthTag()]), h = Buffer.alloc(4);
      h.writeUInt32BE(ct.length);
      c.write(h); c.write(ct);
    };
    c.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 4 || buf.length < 4 + buf.readUInt32BE(0)) return;
        const ct = buf.subarray(4, 4 + buf.readUInt32BE(0));
        buf = buf.subarray(4 + ct.length);
        if (!key) key = crypto.createHmac('sha256', Buffer.from(fs.readFileSync(path.join(dir, 'key'), 'latin1').trim(), 'hex')).update(salt).digest().subarray(0, 16);
        const x = crypto.createDecipheriv('aes-128-gcm', key, nonce(0, rx++));
        x.setAuthTag(ct.subarray(ct.length - 16));
        const p = Buffer.concat([x.update(ct.subarray(0, ct.length - 16)), x.final()]);
        if (rx === 1) {
          assert.strictEqual(String(p), 'TDR1');
          kind = accept();
          if (kind) speak(kind, made === 1, write, () => c.end());
        } else heard(kind, p);
      }
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ port: server.address().port, got, go, stop: () => { server.close(); for (const c of socks) c.destroy(); } })));
}

// ---- what it says, and what it's told ----
const u32 = (...l) => { const b = Buffer.alloc(4 * l.length); l.forEach((v, i) => b.writeUInt32BE(v >>> 0, 4 * i)); return b; };
const TEXTS = ['Hello', '', 'é ü 漢字', '👍 yes', 'a\nb\tc', 'x'.repeat(700), 'ß'.repeat(300), 'com.example.app'];
function frame(r, flags, big) {
  const b = Buffer.alloc(12);
  b.writeBigUInt64BE((flags << 61n) | BigInt(r.n(2 ** 31)) * BigInt(r.n(2 ** 20) + 1), 0);
  const d = r.bytes(r.chance(0.1) ? 0 : r.n(big ? 200000 : 900));
  b.writeUInt32BE(d.length, 8);
  return Buffer.concat([b, d]);
}
function streams(r, kinds, plan) {
  const out = {};
  kinds.forEach((kind, i) => {
    const l = [];
    if (i === 0) { const b = Buffer.alloc(64); (r.chance(0.2) ? r.bytes(64) : Buffer.from(r.pick(['Pixel 9', 'Galaxy A05\0junk', 'Größe', '', 'x'.repeat(64)]))).copy(b); l.push(b); }
    let events = i === 0 ? 1 : 0;
    if (kind === 'video') {
      const codec = r.chance(0.06) ? r.pick([0, 1, 0x68323635, 7]) : 0x68323634;
      l.push(u32(codec));
      if (codec === 0x68323634) for (let k = 0, m = 2 + r.n(8); k < m; k++) { events++; l.push(k === 0 || r.chance(0.2) ? u32(0x80000000 | r.n(4), r.n(4000), r.n(4000)) : frame(r, BigInt(k === 1 ? 2 : r.n(4)), r.chance(0.2))); }
      else plan.ends = kind;
    } else if (kind === 'audio') {
      const codec = r.chance(0.15) ? r.pick([0, 1]) : r.pick([0x6f707573, 0x00726177]);
      l.push(u32(codec)); events++;
      if (codec > 1) for (let k = r.n(9); k > 0; k--) { events++; l.push(frame(r, BigInt(r.pick([0, 0, 2])), false)); }
    } else {
      for (let k = r.n(6); k > 0; k--) {
        const what = r.n(3), t = Buffer.from(r.pick(TEXTS));
        if (what === 0) { events++; l.push(Buffer.concat([Buffer.from([0]), u32(t.length), t])); }
        else if (what === 1) l.push(Buffer.concat([Buffer.from([1]), r.bytes(8)]));
        else l.push(Buffer.concat([Buffer.from([2]), r.bytes(2), Buffer.from([0, 5]), r.bytes(5)]));
      }
      if (r.chance(0.05)) { l.push(Buffer.from([r.pick([3, 9, 255])])); plan.ends = plan.ends ? 'both' : kind; }
    }
    // Cut anywhere, not where they begin; the first piece stays whole, for what's glued to the first byte.
    const all = Buffer.concat(l), cut = [];
    for (let at = 0; at < all.length;) { const k = 1 + r.n(r.chance(0.5) ? 40 : 60000); cut.push(all.subarray(at, at + k)); at += k; }
    out[kind] = plan.held ? [Buffer.concat(l.slice(0, i === 0 ? 1 : 0)), ...(kind === 'video' ? [l[i === 0 ? 1 : 0]] : []), Buffer.concat(l.slice((i === 0 ? 1 : 0) + (kind === 'video' ? 1 : 0)))] : cut.length ? cut : [Buffer.alloc(0)];
    out[`${kind}#`] = events;
  });
  return out;
}
const at = (r) => r.pick([r.n(3000), r.any() * 3000, -r.any() * 50, r.n(100) + 0.5, 'NaN']);
function calls(r, m) {
  const size = () => r.pick([r.n(4000), r.any() * 4000, 70000]), notch = () => r.pick([r.n(9) - 4, r.any() * 40 - 20, 0.5, -0.03]), button = () => r.pick([0, 1, 2, 4]);
  return Array.from({ length: m }, () => r.pick([
    () => ['touch', [r.pick([0, 1, 2, 7, 10]), r.pick([-1, -2, r.n(10)]), at(r), at(r), size(), size(), r.pick([0, 1, r.any() * 0.99, 2]), button(), button()]],
    () => ['mouse', [r.pick([0, 1, 2, 7]), at(r), at(r), size(), size(), button(), button()]],
    () => ['scroll', [at(r), at(r), size(), size(), notch(), notch(), button()]],
    () => ['key', [r.n(2), r.n(300), r.n(0x400000)]],
    () => ['tap', [r.n(300), r.n(0x1000)]],
    () => ['text', [r.pick(TEXTS)]],
    () => ['uhidCreate', [r.n(9), r.n(65536), r.n(65536), r.pick([...TEXTS]), r.bytes(r.n(200)).toString('hex')]],
    () => ['uhidInput', [r.n(9), r.bytes(r.n(20)).toString('hex')]],
    () => ['uhidDestroy', [r.n(9)]],
    () => ['backOrScreenOn', [r.n(2)]],
    () => ['setClipboard', [r.chance(0.05) ? 'é'.repeat(r.pick([131064, 131066])) : r.pick(TEXTS), r.chance(0.5)]],
    () => ['getClipboard', []],
    () => ['startApp', [r.pick(TEXTS)]],
    () => ['resizeDisplay', [r.pick([r.n(4000), 0, -4, 70000]), r.n(4000)]],
    () => ['setDisplayPower', [r.chance(0.5)]],
    () => ['scanFile', [r.pick(TEXTS)]],
    () => ['setTorch', [r.chance(0.5)]],
    () => ['zoomIn', []], () => ['zoomOut', []],
    () => ['simple', [r.pick([5, 6, 7, 11, 17])]],
  ])());
}
function options(r) {
  const o = {};
  const may = (p, k, v) => { if (r.chance(p)) o[k] = v; };
  may(0.4, 'video', r.chance(0.5)); may(0.5, 'audio', r.chance(0.8)); may(0.3, 'control', r.chance(0.6));
  if (o.video === false && !o.audio && o.control === false) delete o.control;
  may(0.4, 'maxSize', r.pick([1280, 0, 1920])); may(0.3, 'maxFps', r.pick([60, 59.94, 0])); may(0.3, 'videoBitRate', 8000000);
  may(0.2, 'newDisplay', r.pick(['1080x1920/320', ''])); may(0.2, 'flex', true); may(0.1, 'displayId', r.n(3));
  may(0.4, 'clipboardAutosync', true); may(0.4, 'opus', true); may(0.3, 'powerOn', r.chance(0.5)); may(0.2, 'stayAwake', true); may(0.2, 'keepActive', true);
  may(0.3, 'lowLatency', true); may(0.3, 'audioSource', r.pick(['output', 'playback', 'mic'])); may(0.2, 'videoSource', r.pick(['camera', 'display']));
  may(0.1, 'cameraFacing', 'front'); may(0.1, 'cameraId', '0'); may(0.1, 'cameraSize', '1920x1080'); may(0.1, 'cameraFps', 30); may(0.1, 'cameraHighSpeed', true); may(0.1, 'cameraAspectRatio', '16:9'); may(0.1, 'cameraTorch', true);
  return o;
}

// ---- one session, either way ----
const { Adb } = require(path.join(ROOT, 'linux/adb.js'));
const logs = new Map(); // by a session's id
console.log = (...a) => { const s = a.join(' '), m = /^\[scrcpy (\w+)\]/.exec(s); if (m && logs.has(m[1])) logs.get(m[1]).push(s); else print(...a); };
let numbers = 0;
async function today(sys, dir, serial, opts, on) {
  const adb = new Adb();
  adb.bin = path.join(dir, 'adb'), adb.server = path.join(dir, 'vendor/scrcpy-server');
  const { Session } = require(path.join(ROOT, sys, 'scrcpy.js'));
  const s = new Session(adb, serial, opts);
  const lines = [];
  lines.push = (x) => { on('log', x); return 0; };
  logs.set(s.scid, lines);
  const f = (k) => (p) => on(k, { config: p.config, key: !!p.key, pts: p.pts, size: p.data.length, sum: crypto.createHash('sha256').update(p.data).digest('hex') });
  const why = (w, m) => ({ why: w, key: (m && m.messageKey) || '', vars: (m && m.messageVars) || null });
  s.on('ready', () => on('ready', null)).on('name', (x) => on('name', x)).on('clipboard', (x) => on('clipboard', x)).on('size', (x) => on('size', [x.width, x.height]))
    .on('video', f('video')).on('audio', f('audio')).on('audioCodec', (c) => on('audioCodec', c)).on('closed', (w, m) => on('closed', why(w, m)));
  const arg = { uhidCreate: 4, uhidInput: 1 };
  return {
    id: s.scid,
    start: () => s.start().then(() => true, (e) => why(e.message, e)),
    tell: async (l) => { for (const [k, a] of l) s[k](...a.map((x, i) => (x === 'NaN' ? NaN : arg[k] === i ? Buffer.from(x, 'hex') : x))); },
    stop: async () => s.stop(),
  };
}
const known = new Set();
async function ours(sys, dir, serial, opts, on) {
  if (!known.has(dir)) { known.add(dir); await new Promise((r) => cpp('adb', { dir }, r)); }
  const k = ++numbers;
  const id = await new Promise((r) => cpp('make', { n: k, dir, serial, opts }, ([what, v]) => (what === 'id' ? r(v) : on(what, v))));
  return { id, start: () => cpp('start', { n: k }), tell: (l) => cpp('tell', { n: k, calls: l }), stop: () => cpp('stop', { n: k }), drop: () => cpp('drop', { n: k }) };
}

const clean = (x, dir, id) => JSON.parse(JSON.stringify(x).split(dir).join('DIR').split(id).join('ID').replace(/127\.0\.0\.1:\d+/g, 'ADDR').replace(/tcp:[1-9]\d*/g, 'tcp:PORT').replace(/TDRELAY \d+/g, 'TDRELAY'));
const words = (w) => (w === true || !w ? w : { ...w, vars: w.key ? w.vars : null }); // vars go with a key

async function session(which, sys, serial, sc) {
  const { opts, plan, files } = sc;
  const kinds = ['video', 'audio', 'control'].filter((k) => (k === 'audio' ? opts.audio : opts[k] !== false));
  const dir = sc.dir ? sc.dir[which] : folder(files);
  plan.after = fs.readFileSync(path.join(dir, 'log'), 'utf8').split('scrcpy.Server').length;
  const p = await phone(plan, kinds, dir);
  // A port nobody has: the relay's when it can't be reached.
  if (plan.relay) fs.writeFileSync(path.join(dir, 'relay.out'), `starting\nTDRELAY ${p.port}\n`);
  if (plan.lost) fs.writeFileSync(path.join(dir, 'relay.out'), 'TDRELAY 1\n');
  if (!fs.existsSync(path.join(dir, 'forward.out')) || sc.dir) fs.writeFileSync(path.join(dir, 'forward.out'), `${p.port}\n`);
  const said = { video: [], audio: [], control: [], log: [], closed: [], ready: 0 };
  const where = { size: 'video', video: 'video', audio: 'audio', audioCodec: 'audio', clipboard: 'control', log: 'log', closed: 'closed' };
  let early = 0;
  const s = await (which === 'js' ? today : ours)(sys, dir, serial, opts, (k, v) => {
    if (k === 'ready') { said.ready++; return; }
    if (!said.ready && !['log', 'closed'].includes(k)) early++;
    said[k === 'name' ? kinds[0] : where[k]].push(k === 'closed' ? words(v) : [k, v]);
  });
  const starting = s.start();
  if (sc.stopAt != null) { await wait(sc.stopAt); await s.stop(); }
  const started = await starting;
  if (started === true) {
    p.got.up = true;
    if (sc.first) await s.tell(sc.first);
    p.go();
    if (plan.ends || plan.cut || files['server.stop'] || plan.spoil) await until(() => said.closed.length, plan.spoil && which === 'js' ? 1500 : 20000);
    else {
      await until(() => kinds.every((k) => said[k].length >= plan.streams[`${k}#`]));
      await s.tell(sc.then);
      await until(() => p.got.control.length >= sc.sent.bytes, sc.sent.bytes == null ? 0 : 20000);
      for (let was = -1; was !== p.got.control.length;) { was = p.got.control.length; await wait(120); }
    }
  }
  await s.stop();
  await s.tell(sc.then); // it's over: nothing more
  await until(() => said.closed.length);
  if (s.drop) await s.drop();
  p.stop();
  // What it cleans up afterwards.
  const log = () => fs.readFileSync(path.join(dir, 'log'), 'utf8').split('\n').filter(Boolean);
  if (sc.dir) await wait(500);
  else if (/cp \//.test(log().join())) await until(() => /shell rm -f/.test(log().join()) && (!log().some((l) => / forward tcp:0/.test(l)) || files['forward.code'] || files['forward.bad'] || /--remove/.test(log().join())), 5000);
  await wait(60);
  if (sc.sent.bytes == null) sc.sent.bytes = p.got.control.length;
  return clean({ started: words(started), said, early, control: p.got.control.toString('hex'), others: p.got.others, commands: log().sort(), ran: s.id.length }, dir, s.id);
}

function scenario(k) {
  const r = dice(Number(seed) * 1000 + k);
  const sys = r.pick(['linux', 'windows', 'mac']);
  const opts = options(r), files = {}, plan = { closes: r.chance(0.4) ? r.n(4) : 0, glued: r.chance(0.5), held: !!opts.newDisplay || r.chance(0.3) };
  const kinds = ['video', 'audio', 'control'].filter((x) => (x === 'audio' ? opts.audio : opts[x] !== false));
  let serial = `S${seed}x${k}`;
  plan.streams = streams(r, kinds, plan);
  if (r.chance(0.35)) { opts.direct = true; if (r.chance(0.8)) serial = `127.0.0.1:${10000 + k}`; }
  let bad = r.n(18);
  if (opts.direct && serial.includes(':')) {
    const how = r.n(8);
    if (how === 0) plan.lost = true;
    else if (how === 1) { files['relaypush.code'] = 1; files['relaypush.err'] = 'adb: error: no space\n'; }
    else if (how === 2) files['relay.stop'] = 1;
    else { plan.relay = true; if (how === 3 && !plan.ends && !plan.held && plan.streams[kinds[0]].length > 5) plan.spoil = 3; }
  }
  if (plan.spoil) bad = 17; // alone
  if (bad === 0) { files['push.code'] = 1; files['push.err'] = r.pick(['', ' adb: no devices \n']); files['push.out'] = 'said here\n'; }
  else if (bad === 1) { files['cp.code'] = 1; files['cp.err'] = 'cp: No space left\n'; }
  else if (bad === 2 && !plan.relay) { files['forward.out'] = r.pick(['', 'x']); files['forward.err'] = 'error: device offline\n'; files['forward.code'] = 1; files['forward.bad'] = 1; }
  else if (bad === 3) { files['server.stop'] = 1; files['server.err'] = 'Aborted \n'; plan.dead = !plan.relay && !plan.lost && r.chance(0.5); if (plan.dead) plan.dead = true; }
  else if (bad === 4 && kinds.length > 1 && !plan.relay) plan.one = true;
  else if (bad <= 7) plan.cut = r.pick(kinds);
  files['server.out'] = r.pick(['', '[server] INFO: Device: x\n', '[server] ERROR: Encoding error\n  java.lang.IllegalStateException: x\n\nmore\n']);
  const sc = { opts, plan, files, sent: { bytes: null }, first: plan.held ? calls(r, 6) : null, then: calls(r, 25), serial, sys };
  return sc;
}

(async () => {
  const jobs = [];
  const open = new Set();
  setTimeout(() => { console.error('FAIL still waiting for', [...open].join('; ')); process.exit(1); }, 240000).unref();
  const run = async (name, sc) => {
    open.add(name + ' ' + JSON.stringify({ opts: sc.opts, files: sc.files, plan: { ...sc.plan, streams: 0 } }));
    // The phone's program quits while it connects: either may be heard first, each way (one time in four). Again until both had the same.
    let js, cp;
    for (let tries = 0; tries < 8; tries++) {
      const one = { ...sc, sent: { ...sc.sent } };
      js = await session('js', sc.sys, sc.serial, one);
      cp = await session('cpp', sc.sys, sc.serial, one);
      if (!sc.files['server.stop'] || (js.started === true) === (cp.started === true)) break;
    }
    const what = `${name} ${sc.sys} ${JSON.stringify({ opts: sc.opts, files: sc.files, plan: { ...sc.plan, streams: 0 } })}`;
    // Which stream ended it, if one did: the others may have been heard to anywhere by then, today too.
    const { plan } = sc, over = plan.spoil || plan.one || sc.files['server.stop'] || plan.ends === 'both' || (plan.ends && plan.cut && plan.ends !== plan.cut) ? 'any' : plan.cut || plan.ends;
    for (const k of ['video', 'audio', 'control', 'log']) if (over && over !== k) for (const [a, b] of [[js, cp]]) { const m = Math.min(a.said[k].length, b.said[k].length); a.said[k].length = m, b.said[k].length = m; }
    // Spoiled while it still starts, today's never notices, and waits until it's stopped.
    if (plan.spoil) assert.strictEqual(cp.said.closed[0].key, 'the connection closed', what), js.said.closed = cp.said.closed = 0;
    else if (over === 'any') js.said.closed = js.said.closed.map((x) => x.key), cp.said.closed = cp.said.closed.map((x) => x.key);
    if (over) { const m = Math.min(js.control.length, cp.control.length); js.control = js.control.slice(0, m), cp.control = cp.control.slice(0, m); }
    // Ended while it connects, today's Mac says only that.
    if (sc.files['server.stop'] && js.started.key === 'closed' && sc.sys === 'mac') js.started = cp.started;
    if (over === 'any' && plan.ends && !plan.spoil) assert(js.said.closed.length === 1 && cp.said.closed.length === 1, what), js.said.closed = cp.said.closed = 0;
    same(js.started, cp.started, `started: ${what}`);
    for (const part of Object.keys(js.said)) same(js.said[part], cp.said[part], `${part}: ${what}`);
    same(js, cp, `the rest: ${what}`);
    for (const x of open) if (x.startsWith(name + ' ')) open.delete(x);
    return js;
  };
  // Several at a time, as many as this computer does well.
  let k = 0;
  const lane = async () => { while (k < Number(count)) { const me = k++; await run(`session ${me}`, scenario(me)); } };
  for (let i = 0; i < 10; i++) jobs.push(lane());

  // By name: what chance seldom brings.
  const quiet = (more = {}) => { const r = dice(7), plan = { closes: 0 }, opts = { video: false, audio: false, control: true, ...more }; plan.streams = streams(r, ['video', 'audio', 'control'].filter((x) => opts[x]), plan); plan.ends = false; plan.streams.control = [Buffer.concat([Buffer.alloc(64)])]; plan.streams['control#'] = 1; return { opts, plan, files: {}, sent: { bytes: null }, then: calls(r, 5), first: null, serial: `N${seed}x${++numbers}`, sys: 'mac' }; };
  jobs.push((async () => { const sc = quiet(); sc.plan.dead = true; await run('never starts', sc); })());
  jobs.push((async () => { const sc = quiet(); sc.plan.dead = true; sc.files['server.out'] = 'a\nlast words\n'; await run('never starts, but says', sc); })());
  jobs.push((async () => { const sc = quiet({ direct: true }); sc.serial = '127.0.0.1:9001'; await run('a relay that says nothing', sc); })());
  for (const ms of [0, 25, 60, 150, 400]) jobs.push((async () => { const sc = quiet(); sc.stopAt = ms, sc.plan.dead = true, sc.files.slow = 1; const js = await session('js', 'mac', sc.serial, sc), cp = await session('cpp', 'mac', sc.serial, sc); same(js.said.closed, cp.said.closed, `stopped after ${ms}`); assert(['closed', 'stopped'].includes(cp.started.key) && cp.started.key, `stopped after ${ms}: ${JSON.stringify(cp.started)}`); })());
  // Two at once push the server once; a phone without Opus is asked for raw sound from then on.
  jobs.push((async () => {
    const dir = { js: folder({ slow: 1 }), cpp: folder({ slow: 1 }) }, all = {};
    for (const which of ['js', 'cpp']) {
      const serial = `T${seed}`;
      const l = [quiet(), quiet()].map((sc) => ({ ...sc, dir, serial }));
      l[1].files = l[0].files;
      const port = l.map((sc) => sc.plan);
      port[0].streams = port[1].streams;
      await session(which, 'mac', serial, l[0]).then(() => session(which, 'mac', serial, l[1]));
      for (const codec of [0, 0x00726177]) {
        const sc = { ...quiet({ audio: true, opus: true }), dir, serial };
        sc.plan.streams = { audio: [Buffer.alloc(64), u32(codec)], control: [Buffer.alloc(0)], 'audio#': 2, 'control#': 0 };
        await session(which, 'mac', serial, sc);
      }
      all[which] = fs.readFileSync(path.join(dir[which], 'log'), 'utf8').split('\n').map((x) => x.replace(/[0-9a-f]{8}/g, 'ID').replace(/tcp:\d+/, 'tcp').split(dir[which]).join('DIR')).sort();
    }
    assert.strictEqual(all.js.filter((x) => / push /.test(x)).length, 1);
    assert.strictEqual(all.js.filter((x) => /audio_codec=raw/.test(x)).length, 1);
    same(all.js, all.cpp, 'one phone, several sessions');
  })());
  // Two started together: neither pushes over the other's.
  jobs.push((async () => {
    const d = folder({ slow: 1 }), l = [quiet(), quiet()].map((sc) => ({ ...sc, dir: { cpp: d }, serial: `B${seed}` }));
    for (const sc of l) sc.plan.dead = true, sc.stopAt = 900;
    await Promise.all(l.map((sc) => session('cpp', 'mac', sc.serial, sc)));
    assert.strictEqual(fs.readFileSync(path.join(d, 'log'), 'utf8').split('\n').filter((x) => / push /.test(x)).length, 1, 'two together push once');
    checked++;
  })());

  // Cameras.
  const { Session } = require(path.join(ROOT, 'windows/scrcpy.js'));
  const r = dice(Number(seed));
  const LINES = ['[server] INFO: List of cameras:', '    --camera-id=0    (back, 4000x3000, fps=[15, 30])', '    --camera-id=1    (front, 2560x1440, fps=[15, 30, 60])', '--camera-id=x (External, 1x1 10x10 123456x12 640x480)', '--camera-id=', '--camera-id=3 (backs, 12x34)', 'x --camera-id=2 9(BACK', '\r', ''];
  for (let i = 0; i < 400; i++) { const text = Array.from({ length: r.n(8) }, () => r.pick(LINES)).join('\n'); same(Session.parseCameras(text), await cpp('cameras', { text }), 'cameras ' + text); }
  {
    const files = { 'cameras.out': LINES.slice(0, 3).join('\n'), 'cameras.err': LINES[3] };
    const dir = folder(files), adb = new Adb();
    adb.bin = path.join(dir, 'adb'), adb.server = path.join(dir, 'vendor/scrcpy-server');
    known.add(dir); await new Promise((d) => cpp('adb', { dir }, d));
    same(await Session.listCameras(adb, `C${seed}`), await cpp('listCameras', { dir, serial: `C${seed}` }), 'listCameras');
  }

  // Its keys, and what's sent to TwinDesk on the phone.
  const { KEYCODE, META, KeyState } = require(path.join(ROOT, 'linux/android-keys.js'));
  const codes = [...Object.keys(KEYCODE), 'Fn', 'F13', 'KeyÄ', 'Numpad', 'NumpadComma', ''];
  for (let i = 0; i < 300; i++) {
    const l = Array.from({ length: 60 }, () => [r.chance(0.3) ? r.pick(Object.keys(META)) : r.pick(codes), r.chance(0.6)]);
    if (!i) l.push(...codes.map((c) => [c, true]));
    const state = new KeyState();
    same(l.map(([c, down]) => { if (!c) state.clear(); const e = state.event(c, down); return [e ? e.keycode : 0, e ? e.meta : 0, state.meta()]; }), await cpp('keys', { steps: l }), 'keys');
  }
  const { PhoneInput } = require(path.join(ROOT, 'shared/phoneinput.js'));
  const byHand = (steps) => {
    const was = { now: Date.now, set: global.setTimeout, clear: global.clearTimeout }, out = [];
    let t = 1000000, id = 0;
    const timers = new Map();
    Date.now = () => t;
    global.setTimeout = (fn, ms) => { timers.set(++id, [t + ms, fn]); return id; };
    global.clearTimeout = (x) => timers.delete(x);
    try {
      const p = new PhoneInput((m) => out.push(plain(m)));
      for (const [op, ...a] of steps) {
        if (op === 'pass') { const end = t + a[0]; for (;;) { const d = [...timers].filter((x) => x[1][0] <= end).sort((x, y) => x[1][0] - y[1][0])[0]; if (!d) break; t = d[1][0]; timers.delete(d[0]); d[1][1](); } t = end; }
        else if (op === 'closed') p.closed = a[0];
        else p[op === 'back' ? 'backOrScreenOn' : op](...a.map((x) => (['NaN', 'Infinity'].includes(x) ? Number(x) : x)));
      }
    } finally { Date.now = was.now; global.setTimeout = was.set; global.clearTimeout = was.clear; }
    return out;
  };
  const any = () => r.pick([at(r), at(r), at(r), 'Infinity']), size = () => r.pick([1080, 2400, 0.5, 1920, 0]), turn = () => r.pick([1, -1, 0.25, 600, -900, 0]);
  for (let i = 0; i < 600; i++) {
    const steps = Array.from({ length: 50 }, () => r.pick([
      () => ['pass', r.pick([1, 10, 29, 30, 60, 200])], () => ['pass', r.n(50)],
      () => ['mouse', r.pick([0, 1, 2, 2, 7, 10]), any(), any(), size(), size(), r.n(3), r.n(3)], () => ['mouse', 2, r.n(900), r.n(900), 1080, 2400, 0, 1],
      () => ['scroll', any(), any(), size(), size(), turn(), turn()], () => ['scroll', 5, 5.5, 1080, 2400, 0, turn()],
      () => ['pinch', any(), any(), any(), any(), r.chance(0.5)],
      () => ['key', r.n(2), r.pick([r.n(300), 'NaN']), r.n(9999), r.pick(['', 'a', 'é漢', '👍👍👍👍', 'x'.repeat(20)])], () => ['tap', r.n(300), r.n(99)],
      () => ['system', r.pick(['back', 'home', 'recents', 'prevApp', 'notifications', 'quickSettings', 'reboot', ''])], () => ['back', r.n(2)], () => ['stop'], () => ['closed', r.chance(0.3)],
    ])());
    same(byHand(steps), await cpp('hand', { steps }), 'phoneinput ' + JSON.stringify(steps));
  }
  const M = require(path.join(ROOT, 'shared/phonemodes.js'));
  for (let i = 0; i < 1500; i++) {
    const v = () => r.pick(['adb', 'native', 'auto', 'phone', '', null, 3, undefined]);
    const ph = r.chance(0.05) ? null : { input: v(), inputPicked: r.pick([true, false, 1, 0, '', undefined]), mirror: v(), soundVia: v() };
    const info = r.pick([null, {}, { caps: 'x' }, { caps: Array.from({ length: r.n(70) }, (_, j) => r.pick([`c${j}`, 'mirror.native', 4, null])) }]);
    const o = { known: r.chance(0.5), setup: r.chance(0.2), adbOnly: r.chance(0.2) }, q = { adbReady: r.chance(0.5), nativeOk: r.chance(0.5) };
    const js = [M.need({ ph, ...o }), [...M.caps(info)].sort()];
    for (const m of [M.inputPicked(ph), M.picked(ph, 'mirror'), M.picked(ph, 'soundVia')]) js.push(m, M.resolve(m, q));
    same(js, await cpp('modes', { ph, info, ...o, ready: q.adbReady, nativeOk: q.nativeOk }), `modes ${JSON.stringify({ ph, info, o, q })}`);
  }
  await Promise.all(jobs);
  print(`scrcpy: ${count} sessions from seed ${seed} and the named ones, ${checked} answers the same`);
  child.stdin.end();
  setTimeout(() => process.exit(0), 500);
})().catch((e) => { console.error(e); process.exit(1); });
