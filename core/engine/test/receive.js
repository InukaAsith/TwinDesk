// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The receivers (receive.cpp) against today's: windows/filerecv.js, linux/filerecv.js and mac/drop.js, each with a folder of
// its own and Electron, the helper and the file manager played by this program. Random conversations; after every step what
// was said to the device, shown, listed and left on the disk has to be the same. Then storms, where the two may differ in
// who's first: whatever happens no file is written over, none is half there under its own name, nothing is left lying about.
// node engine/test/receive.js <program> [scripts] [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [program, scripts = 30, seed = Date.now() % 1000000] = process.argv.slice(2);
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdrecv-')));
const D = { js: path.join(base, 'jsc'), cpp: path.join(base, 'cpp') };
const HOME = { js: path.join(D.js, 'home'), cpp: path.join(D.cpp, 'home') };
process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));
fs.mkdirSync(HOME.js, { recursive: true });
process.env.HOME = process.env.USERPROFILE = HOME.js;
process.env.TMPDIR = process.env.TEMP = process.env.TMP = D.js;
const log = console.log;
console.warn = console.error = () => {};
console.log = (...l) => { if (!/^\[/.test(l[0])) log(...l); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const MB = 1 << 20;

// ---- today's ----

let said = [], set = {}, opts = {};
const shell = { showItemInFolder: (p) => said.push(['show', [p], false]) };
const fakes = {
  electron: { app: { getPath: (n) => (n === 'downloads' ? path.join(D.js, 'in') : D.js) }, shell, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } },
  './fm': { front: async () => (set.front ? { folder: set.front } : set.app ? { app: set.app.name } : null), at: async () => ({ folder: set.under || '' }), showItems: (l) => said.push(['show', l.slice(), false]) },
  '../shared/pastefiles.js': { toClipboard: async (l) => { said.push(['clip', l.slice()]); }, pasteInto: async (h, l) => { said.push(['into', l.slice(), set.app]); } },
  './dragin': { DragIn: class { holdOffer() { return false; } tmpFor(m) { return typeof m.rel === 'string' ? path.join(D.js, 'drag', m.rel) : ''; } arrived(t, ok) { said.push(['arrived', t.id, ok]); } } },
  './fclip.js': { finderFolder: async () => set.front },
};
const load = Module._load;
let which = '';
Module._load = function (id, parent, ...rest) {
  if (fakes[id] && /filerecv\.js$|drop\.js$/.test(parent.filename)) return fakes[id];
  if (id === 'electron') return fakes.electron;
  if (id === 'child_process' && which === 'windows') return { spawn: (exe, args) => { said.push(['show', [args[1]], false]); return { unref() {} }; } };
  return load.call(this, id, parent, ...rest);
};
const Classes = {};
for (const n of ['windows', 'linux', 'mac']) { which = n; Classes[n] = require(path.join(ROOT, n === 'mac' ? 'mac/drop.js' : `${n}/filerecv.js`)); }
const { Partials } = require(path.join(ROOT, 'shared/partials.js')), { Transfers } = require(path.join(ROOT, 'shared/transfers.js'));
const Flick = require(path.join(ROOT, 'shared/flick-land.js'));

const helper = {
  request: async (what, o) => {
    if (what === 'folderAt') return { path: set.under || '' };
    if (what === 'frontFolder') return set.front ? { path: set.front } : set.app ? { app: true, pid: 1, hwnd: set.app.hwnd } : {};
    if (what === 'fileSource') return { front: set.front ? 'com.apple.finder' : set.app ? set.app.name : '' };
    if (what === 'selectItems') said.push(o.dir === set.front && set.flick ? ['flickShow', o.dir, o.names.map((n) => path.join(o.dir, n))] : ['show', o.names.map((n) => path.join(o.dir, n)), true]);
    if (what === 'pasteFiles') said.push(['into', o.paths.slice(), set.app]);
    if (what === 'clipFiles') said.push(['clip', o.paths.slice()]);
    return {};
  },
};

class Today {
  constructor(name) {
    this.name = name;
    this.mac = name === 'mac';
    this.sent = [];
    this.up = true;
    this.link = new EventEmitter();
    this.partials = new Partials({ file: path.join(D.js, 'partials.json'), room: () => (set.room === undefined ? Infinity : set.room) });
    this.tx = new Transfers();
    const relayDir = (to, batch) => (to === 'phone' ? path.join(D.js, `relay-${batch}`) : '');
    const common = { helper, tx: this.tx, partials: this.partials, relayDir, accepts: () => set.accepts };
    this.link.fx = { pressure: (fn) => { this.pressure = fn; }, receiver: (h) => { this.fx = h; } };
    this.files = { get receivedFolder() { return ''; }, get folder() { return path.join(D.js, 'in'); }, get reveal() { return !!set.reveal; }, get clipReceived() { return !!set.clip; }, get flickOpen() { return set.flick === true; } };
    if (this.mac) {
      this.sock();
      this.link.sendToClient = (m) => { this.sent.push(m); };
      this.r = new Classes.mac.Drop({ ...common, server: this.link, displays: {}, getSettings: () => ({ files: this.files }) });
      this.r._destination = async () => path.join(D.js, 'point');
      this.r._destAt = async () => set.under || path.join(D.js, 'in');
      this.r.on('batch', (b) => this.over('batch', b));
      this.r.on('backup', (b) => this.over('backup', b));
    } else {
      this.link.send = (m) => { this.sent.push(m); };
      this.link.id = 'PC';
      this.link.status = { state: 'connected' };
      this.r = new Classes[name]({ ...common, link: this.link, settings: { files: this.files }, onChange() {}, peer: () => ({ id: 'PC', name: 'Pé' }), onBatch: (b) => this.over('batch', b), onBackup: (b) => this.over('backup', b) });
    }
  }

  sock() { this.ws = { readyState: 1 }; this.ctx = { authed: true, deviceId: 'PC', name: 'Pé', ws: this.ws }; this.link.current = this.ctx; }

  over(what, b) { said.push([what, b.batch || '?', b.kind || 'backup', b.to || '', !!b.flick, b.ok, b.files === undefined ? '?' : b.files, b.count || '?', b.placed.slice()]); }

  do(op, o) {
    const { r, link, mac } = this;
    switch (op) {
      case 'set': set[o.k] = o.v; break;
      case 'offer': link.emit('t:file.offer', o.m, this.ctx, this.ws); if (!mac) link.emit('file.offer', o.m); break;
      case 'chunk': case 'end': case 'cancel': link.emit(mac ? `t:file.${op}` : `file.${op}`, o.m); break;
      case 'bytes': r._chunk({ id: o.id, seq: o.seq, data: Buffer.alloc(o.n, o.c) }); break;
      case 'closed': if (mac) { this.ws.readyState = 3; link.current = null; } else link.status.state = 'x'; link.emit('closed', this.ctx); break;
      case 'open': if (mac) this.sock(); else link.status.state = 'connected'; break;
      case 'target': return this.fx.target(o.id, o.size, o.rs).then((t) => (t ? (typeof t === 'string' ? { path: t, rs: null } : { path: t.path, rs: t.rs }) : null));
      case 'untarget': this.fx.untarget(o.id); break;
      case 'moved': this.fx.progress(o.id, o.n); break;
      case 'adopt': this.fx.adopt(o.id); break;
      case 'fail': this.fx.fail(o.id, o.why); break;
      case 'release': if (mac) r.release(); else r.onRelease(); break;
      case 'arm': if (mac) r.armDrag(); break;
      case 'cancelDrag': if (mac) r.cancelDrag(); break;
      case 'abortDrag': if (mac) r.dragIn.onAbort(o.id); break;
      case 'asked': if (mac) r.allowAsked(this.ctx); else r.askedSends(); break;
      case 'expect': {
        const on = o.on ? (b) => this.over('on', b) : null;
        if (o.backup) r.expectBackup(o.batch, o.dir, on);
        else if (mac) r.expectBatch(o.batch, o.dir, o.quiet);
        else r.expectBatch(o.batch, o.dir, o.bytes, this.name === 'windows' ? o.quiet : !o.quiet);
        break;
      }
      case 'progress': return r.progress(o.batch);
      case 'stopBatch': r.stopBatch(o.batch); break;
      case 'cancelIn': r.cancelIn(o.id); break;
      case 'clearRecent': r.clearRecent(); break;
      case 'reveal': r.reveal(o.n); break;
      default: throw new Error(op);
    }
    return undefined;
  }

  state() {
    this.partials.save();
    const live = [...this.tx.live.values()].map((t) => { const p = this.tx.progress(t.key); return [t.key, t.dir, t.kind, t.peer, t.peerName, t.name, t.root, !!t.ctl, t.files, t.bytes, t.filesDone, t.bytesDone, p.moved, p.now]; });
    const over = this.tx.finished.map((f) => [f.dir, f.peer, f.peerName, f.name, f.files, f.bytes, f.moved, f.filesDone, f.state, f.error, f.path]);
    return { sent: this.sent, said, view: this.mac ? this.r.view : this.r.view(), recent: this.r.recent.map((x) => [x, x.all || []]), live, over, busy: this.r.busy() };
  }
}

// ---- the C++ ----

const child = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'pipe'] });
let err = '', rest = '', ending = false;
const waits = [];
child.stderr.on('data', (b) => { err = (err + b).slice(-6000); });
child.stdout.setEncoding('utf8').on('data', (b) => { const l = (rest + b).split('\n'); rest = l.pop(); for (const s of l) waits.shift()(JSON.parse(s)); });
child.on('exit', (c, s) => { if (!ending || c) { log(`FAIL it ended: ${s || c}\n${err}`); process.exit(1); } });
const ask = (op, o = {}) => new Promise((ok) => { waits.push(ok); child.stdin.write(`${JSON.stringify({ op, ...o })}\n`); });

// ---- the same? ----

const RANDOM = /\.[0-9a-f]{32}(?=\.(log\.)?macshare-part)|(?<=\.)[0-9a-f]{8}(?=\.macshare-part)|\b[0-9a-f]{32}(?=\.part)/g;
const TAKEN = /^(already there: |EEXIST: file already exists)/; // the second is Windows' own words for it
function plain(v, side) { // without what's never the same: folders, times, random names
  const d = JSON.stringify(D[side]).slice(1, -1);
  const s = JSON.stringify(v, (k, x) => (k === 'at' || k === 'ino' ? undefined : x === undefined ? null : typeof x === 'string' && TAKEN.test(x) ? 'taken' : x)).split(d).join('<d>').replace(/(?<!\.log)(?<!\.[0-9a-f]{32})(?<!\.[0-9a-f]{8})\.macshare-part/g, '.<r>.macshare-part').replace(RANDOM, (m) => (m[0] === '.' ? '.<r>' : '<r>'));
  // Taken in the very moment between looking and moving: the same refusal, in the words of whoever noticed.
  return JSON.parse(s.replace(/EEXIST: file already exists, \w+ '[^']*' -> '(?:[^']*[\\/])?([^'\\/]*)'/g, 'EEXIST: already there: $1'));
}
function disk(side) {
  const o = {};
  const walk = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const q = path.join(p, e.name), n = plain(path.relative(D[side], q), side).replace(/\\/g, '/');
      if (e.isDirectory()) { o[n] = 'folder'; walk(q); } else {
        let b, size;
        try { size = fs.statSync(q).size; b = size > 4 * MB ? '' : fs.readFileSync(q); } catch (_) { continue; } // it went meanwhile
        const what = e.name === 'partials.json' ? kept(plain(JSON.parse(b), side)) : /\.log\./.test(e.name) ? plain(JSON.parse(String(b).split('\n')[0]), side) : [size, b && sha(b)];
        (o[n] = o[n] || []).push(JSON.stringify(what));
        o[n].sort();
      }
    }
  };
  walk(D[side]);
  for (const l of Object.values(o)) if (Array.isArray(l)) for (let k = 0; k < l.length; k++) if (l[k].length > 400) l[k] = JSON.parse(l[k]);
  return o;
}
const kept = (j) => { j.batches = j.batches.map((q) => ({ name: '', peerName: '', files: 0, bytes: 0, ctl: false, ...q })); return j; }; // one made anew from a batch that was let go has only what's known of it
function talk(l) { // what was said, by whom it's about: files end in any order
  const o = {};
  for (const m of l) { const k = `${m.id || ''}|${m.batch || ''}|${m.root || ''}`; (o[k] = o[k] || []).push(m.error && !/^(size|checksum|cancelled|stopped|Not|the transfer|more|chunks|boom|ECONN|EIO)/.test(m.error) ? { ...m, error: m.error.slice(0, 5) } : m); }
  return o;
}
const byText = (l) => l.map((x) => JSON.stringify(x)).sort();
function shown(st, side, name) {
  const s = plain(st, side);
  s.sent = talk(s.sent);
  s.said = byText(s.said.map((x) => {
    if (x[0] === 'show' && !x[2] && name === 'windows') return ['show', x[1].slice(0, 1)]; // Explorer selects one
    if (x[0] === 'show') return ['show', x[1]];
    return x;
  }));
  const wild = (l) => l.map((y) => { const z = JSON.parse(y); if (z.length === 9) { z[1] = '*'; if (z[0] !== 'batch') { z[2] = z[4] = z[6] = z[7] = '*'; } } return JSON.stringify(z); });
  s.said = wild(s.said).sort();
  delete s.went;
  if (s.view.last) delete s.view.last.at;
  s.recent = s.recent.map((r) => { if (r[1].length < 2) r[1] = []; return r; });
  return s;
}

let x = 0;
const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
const pick = (l) => l[rnd(l.length)];
let bad = 0, steps = 0, mixes = 0;

async function same(today, what) {
  let a, b, e;
  for (const end = Date.now() + 5000; ;) {
    const { r } = today, l = [...(r.active || r.files).values(), ...(r.bfiles || new Map()).values()]; // nothing on its way to its place, there
    if (l.some((f) => f.placing || ((f.done || f.ending) && !f.complete)) && Date.now() < end) { await sleep(4); continue; }
    const st = await ask('state');
    a = { ...shown(today.state(), 'js', today.name), disk: disk('js') };
    b = { ...shown(st, 'cpp', today.name), disk: disk('cpp') };
    // Let go at once, today's come to their places in any order: the same ones then, whichever was last.
    if (/^release/.test(String(what).split('; ').pop())) today.any = true;
    if (today.any) for (const s of [a, b]) { s.recent = byText(s.recent); if (s.view.recent) s.view.recent = byText(s.view.recent); if (s.view.last) s.view.last = 'one of them'; s.said = byText(s.said.map((l) => JSON.parse(l)).map((l) => (l[0] === 'show' && l[1].length === 1 ? ['show', path.win32.dirname(l[1][0])] : l))); }
    try { assert.deepStrictEqual(b, a); return true; } catch (er) { e = er; }
    if (Date.now() > end) break;
    await sleep(8);
  }
  bad++;
  log(`FAIL ${what}: ${String(e.message).slice(0, 2500)}`);
  return false;
}
let before = null;
async function fresh(name) {
  await ask('stop');
  if (before) { clearTimeout(before.partials.timer); before.partials.timer = 1; clearTimeout(before.tx.timer); }
  for (const d of Object.values(D)) { fs.rmSync(d, { recursive: true, force: true }); for (const n of ['in', 'home', 'under', 'front', 'paste']) fs.mkdirSync(path.join(d, n), { recursive: true }); }
  said = []; set = { accepts: true };
  const t = before = new Today(name);
  await ask('start', { os: name, dir: D.cpp });
  return t;
}

async function script(k, name) {
  x = (Number(seed) + k) * 7919 + 17;
  const t = await fresh(name), steps1 = [];
  const both = async (op, o = {}) => { // paths in o are ours: the C++ has its own
    const mine = JSON.parse(JSON.stringify(o).split(JSON.stringify(D.js).slice(1, -1)).join(JSON.stringify(D.cpp).slice(1, -1)));
    const a = t.do(op, o), b = ask(op, mine);
    return [await a, await b];
  };
  const dir = (n) => path.join(D.js, n);
  const files = new Map(), batches = new Map(), roots = [];
  let n = 0, up = true;
  const NAMES = ['a.txt', 'b.bin', 'photo é.jpg', 'x', '.hid', 'tar.tar.gz', 'c?.txt', 'nul'], TOPS = ['', '', 'Photos/', 'Photos/2024/', 'dir/'];
  // Today's Linux and Mac write two files of the same name that come at once into one temp file: no more to compare then.
  let mixed = false;
  const claimed = () => {
    // … nor does a dragged file keep off a name that a batch's file is on its way to.
    const taken = new Set([...t.r.batches.values()].flatMap((b) => b.placed.map((p) => path.basename(p).toLowerCase())));
    if (name !== 'windows' && [...(t.r.active || t.r.files).values(), ...((t.r.drag && t.r.drag.waiting) || [])].some((g) => !g.batch && taken.has(g.name.toLowerCase()))) mixed = true;
  };
  const offer = async (f) => {
    await both('offer', { m: f.m });
    files.set(f.m.id, f);
    const now = [...(t.r.bfiles || t.r.active).values()], l = now.map((g) => g.tmp), g = now.find((v) => v.id === f.m.id);
    if (name !== 'windows' && new Set(l).size < l.length) mixed = true;
    // Nor when one is there already (the rest of a batch that was resumed under another number): they write over it, Windows' and ours don't.
    if (name !== 'windows' && g && g.final && fs.existsSync(g.final)) mixed = true;
    claimed(); // here too: a small one is there before the step is over
  };
  const whole = async (f, how) => {
    const l = [];
    for (let at = 0; at < f.data.length || (!l.length && how === 'empty chunk');) { const c = f.data.subarray(at, at + 1 + rnd(40000)); l.push(c); at += c.length || 1; }
    for (const c of l.slice(0, how === 'half' ? 1 : l.length)) await both('chunk', { m: { t: 'file.chunk', id: f.m.id, seq: f.seq++, data: c.toString('base64') } });
    f.got = how !== 'half' || l.length < 2;
    if (how !== 'half') await both('end', { m: { t: 'file.end', id: f.m.id, sha256: how === 'wrong' ? sha('x') : sha(f.data) } });
  };
  for (let step = 0; step < 40; step++) {
    const live = [...files.values()], f = live.length ? pick(live) : null, op = rnd(26);
    let what = '';
    if (op < 8) {
      // A batch: offered with some of its files, the rest later.
      const id = `${rnd(6) ? '' : 'flick-'}${rnd(9)}${step}`, kind = pick(['send', 'send', 'send', 'send', 'paste', 'rezume', 'backup']), count = 1 + rnd(3);
      const cont = kind === 'send' && roots.length && rnd(2) ? pick(roots) : undefined;
      if (kind !== 'send' && rnd(5)) await both('expect', { batch: id, dir: pick([dir('paste'), dir('front')]), bytes: kind === 'backup' ? 0 : 5000, quiet: !!rnd(2), backup: kind === 'backup', on: kind === 'backup' && !!rnd(2) });
      const b = { id, kind, count, cont, q: rnd(2), to: rnd(9) ? undefined : pick(['phone', 'nobody']), bytes: rnd(4) ? 1000 * (1 + rnd(90)) : undefined, left: count, used: new Set() };
      batches.set(id, b);
      what = `batch ${kind} ${id} ${count} cont ${cont} q ${b.q} to ${b.to}`;
      if (kind === 'send' && !cont) roots.push(id);
    }
    const open = [...batches.values()].filter((b) => b.left > 0);
    if (op < 13 && open.length) {
      const b = op < 8 ? open[open.length - 1] : pick(open);
      const big = b.kind === 'send' && !rnd(4);
      const size = big ? pick([9 * MB, 20 * MB + 3]) : pick([0, 1, 700, 60000]), id = `f${n++}`;
      let rel; do rel = pick(TOPS) + pick(NAMES) + (rnd(3) ? '' : rnd(20)); while (b.used.has(rel.toLowerCase()) || b.used.has(rel.replace('?', '_')));
      b.used.add(rel.toLowerCase()); b.left--;
      if (!rel.includes('/') && [...b.used].filter((u) => u.split('/')[0] === rel.toLowerCase()).length > 1) rel += 'z';
      const m = { t: 'file.offer', id, name: path.basename(rel), rel, size, drop: b.kind, batch: b.id, count: b.count, ...(b.bytes ? { bytes: b.bytes } : {}), ...(b.cont ? { cont: b.cont } : {}), ...(b.q ? { q: 1 } : {}), ...(b.to ? { to: b.to } : {}), ...(rnd(3) ? { rs: { id: Q.fileId(b.cont || b.id, rel), m: 5 } } : {}) };
      if (!rnd(25)) m.size = pick([-1, 'x', 2e13, name === 'windows' ? 1.5 : -7]);
      if (!rnd(25)) m.count = pick([0, 'x', 1.5]);
      what += ` offer ${id} ${rel} ${size} ${m.rs ? 'rs' : ''}`;
      const file = { m, data: big ? null : crypto.randomBytes(typeof m.size === 'number' && m.size < MB && m.size >= 0 ? Math.floor(m.size) : 0), seq: 0 };
      await offer(file);
      if (!big && rnd(4)) { const how = pick(['all', 'all', 'all', 'all', 'half', 'wrong', 'empty chunk']); what += ` ${how}`; await whole(file, how); files.delete(id); if (how === 'half') files.set(id, file); }
    } else if (op === 13) {
      const id = `s${n++}`, size = pick([0, 10, 50000]), drop = name === 'mac' ? pick(['release', 'release', 'point', 'drag', undefined]) : pick(['release', 'release', undefined, 'drag']);
      const file = { m: { t: 'file.offer', id, name: pick(NAMES), size, ...(drop ? { drop } : {}), ...(drop === 'drag' ? { drag: 'D', rel: `d/${id}` } : { x: 0.5, y: 0.5 }) }, data: crypto.randomBytes(size), seq: 0 };
      what = `single ${id} ${drop} ${file.m.name}`;
      await offer(file);
      if (name === 'mac') await sleep(5);
      const how = pick(['all', 'all', 'half', 'wrong']);
      if (rnd(5)) { what += ` ${how}`; await whole(file, how); }
    } else if (op === 14) { set.under = undefined; await both('set', { k: 'under', v: pick(['', dir('under'), dir('none')]) }); what = `release ${set.under}`; if (name === 'mac' && set.under.endsWith('none')) await both('set', { k: 'under', v: dir('under') }); await both('release'); } else if (op === 15 && f && f.data) {
      let how = pick(['seq', 'more', 'end', 'text']);
      if (how === 'more' && !f.seq && name === 'linux') how = 'seq'; // today's leaves an empty file behind then
      what = `odd ${how} ${f.m.id}`;
      if (how === 'seq') await both('chunk', { m: { id: f.m.id, seq: 77, data: 'aaaa' } });
      else if (how === 'more') await both('chunk', { m: { id: f.m.id, seq: f.seq, data: Buffer.alloc(f.data.length + 1).toString('base64') } });
      else if (how === 'text') await both('chunk', { m: { id: f.m.id, seq: String(f.seq), data: 5 } });
      else await both('end', { m: { id: f.m.id, sha256: sha('') } });
      files.delete(f.m.id);
    } else if (op < 18 && f && f.m.size > 8 * MB) { // in ranges
      const rs = !!f.m.rs && !f.plain, how = rnd(5);
      const [a, b] = await both('target', { id: f.m.id, size: f.m.size, rs });
      what = `ranges ${f.m.id} rs ${rs} ${how} ${!!a}`;
      try { const s = (v) => v && { path: v.path, rs: v.rs && { ...v.rs, log: path.basename(v.rs.log), have: v.rs.have } }; assert.deepStrictEqual(plain(s(b), 'cpp'), plain(s(a), 'js')); } catch (e) { bad++; log(`FAIL target: ${e.message.slice(0, 900)}`); return; }
      if (a) {
        for (const p of [a.path, b.path]) { const fd = fs.openSync(p, 'r+'); fs.ftruncateSync(fd, f.m.size); fs.closeSync(fd); }
        if (a.rs) for (const p of [a.rs.log, b.rs.log]) fs.appendFileSync(p, `0 ${sha('0')}\n`);
        await both('moved', { id: f.m.id, n: pick([5, 4 * MB, 5 * MB, 30 * MB]) });
        if (how < 2) await both('adopt', { id: f.m.id });
        else if (how === 2) await both('fail', { id: f.m.id, why: pick(['ECONNRESET: read', 'boom', 'EIO: i/o error', 'ENOSPC: no space left on device', '']) });
        else if (how === 3) await both('untarget', { id: f.m.id });
        if (how < 4) files.delete(f.m.id);
      }
    } else if (op === 18 && f) {
      const b = f.m.batch ? { batch: f.m.batch, root: f.m.cont || f.m.batch } : {};
      const m = { t: 'file.cancel', ...(rnd(4) ? { id: f.m.id } : {}), ...b, ...pick([{}, { pause: 1 }, { pause: 1, stop: 1 }, { end: 1 }, { hold: 1 }, { skip: 1 }]) };
      what = `cancel ${JSON.stringify(m)}`;
      await both('cancel', { m });
      if (m.id) files.delete(m.id);
    } else if (op === 19) { what = up ? 'closed' : 'open'; await both(what); up = !up; if (!up) { files.clear(); batches.clear(); await same(t, `${name} ${Number(seed) + k}, closed`); await both('open'); up = true; } } else if (op === 20) {
      const [k1, v] = pick([['accepts', false], ['accepts', true], ['reveal', true], ['clip', true], ['clip', false], ['flick', true], ['flick', false], ['front', dir('front')], ['front', ''], ['app', { name: 'org.app', hwnd: 7 }], ['app', null], ['room', 0], ['room', 1e12]]);
      what = `set ${k1} ${JSON.stringify(v)}`;
      await both('set', { k: k1, v });
    } else if (op === 21) { what = 'asked'; await both('asked'); } else if (op === 22 && batches.size) { const b = pick([...batches.values()]); what = `stop ${b.id}`; const [p, q] = await both('progress', { batch: b.id }); assert.deepStrictEqual(q, p); if (rnd(2)) await both('stopBatch', { batch: b.id }); } else if (op === 23 && roots.length) { const id = pick(roots); what = `cancelIn ${id}`; await both('cancelIn', { id }); } else if (op === 24) { const o = pick([['arm'], ['cancelDrag'], ['abortDrag', { id: 'D' }], ['clearRecent']]); what = o[0]; await both(...o); } else if (op === 25) { what = 'reveal'; await both('reveal', { n: rnd(5) - 1 }); } else continue;
    claimed();
    if (mixed) { mixes++; return; }
    steps1.push(what);
    steps++;
    if (!await same(t, `${name} ${Number(seed) + k}, ${steps1.slice(-7).join('; ')}`)) return;
  }
}
const Q = Partials ? require(path.join(ROOT, 'shared/partials.js')) : null;

// Many files at once, cancelled and cut anywhere, and others' files that turn up under the same names: only the C++.
async function storm(k, name) {
  x = (Number(seed) + k) * 104729 + 5;
  await fresh(name);
  const good = new Set(), theirs = new Map(), said1 = [];
  const came = async () => (await ask('state')).sent.filter((m) => m.t === 'file.done' && m.ok).length;
  for (let round = 0; round < 6 || (round < 14 && await came() <= 20); round++) { // more rounds where a slow disk brought little
    const files = [];
    for (let b = 0; b < 4; b++) {
      const count = 1 + rnd(12), single = !rnd(4);
      for (let i = 0; i < count; i++) {
        const data = crypto.randomBytes(pick([0, 1, 5000, 300000]));
        good.add(sha(data));
        files.push({ data, seq: 0, at: 0, m: single ? { id: `${round}s${b}.${i}`, name: 'same.txt', size: data.length, drop: 'release' } : { id: `${round}b${b}.${i}`, name: 'x', rel: pick(['same.txt', 'S/same.txt', `S/${i}`, 'a?.txt', 'a*.txt']), size: data.length, drop: 'send', batch: `${round}b${b}`, count, rs: { id: Q.fileId(`${round}${b}`, String(i)), m: 1 } } });
      }
    }
    for (const f of files) ask('offer', { m: f.m });
    const going = files.slice();
    while (going.length) {
      const f = pick(going), r = rnd(60);
      if (r === 0) { ask('cancel', { m: { id: f.m.id, batch: f.m.batch, ...pick([{}, { pause: 1 }, { end: 1 }]) } }); going.splice(going.indexOf(f), 1); } else if (r === 1) {
        const p = path.join(D.cpp, 'in', pick(['same.txt', 'same 2.txt', 'same 3.txt', 'a_.txt', 'a_ 2.txt']));
        const b = crypto.randomBytes(9);
        try { fs.writeFileSync(p, b, { flag: 'wx' }); theirs.set(p, sha(b)); good.add(sha(b)); } catch (_) { /* taken */ }
      } else if (r === 2 && !rnd(6)) { ask('closed'); ask('open'); going.length = 0; } else if (f.at < f.data.length) { const c = f.data.subarray(f.at, f.at + 1 + rnd(100000)); f.at += c.length; ask('chunk', { m: { id: f.m.id, seq: f.seq++, data: c.toString('base64') } }); } else { ask('end', { m: { id: f.m.id, sha256: sha(f.data) } }); going.splice(going.indexOf(f), 1); if (!rnd(9)) ask('cancel', { m: { id: f.m.id, batch: f.m.batch } }); }
      if (!rnd(40)) ask('release');
      if (!rnd(200)) await ask('progress', { batch: 'x' });
    }
    await ask('release');
    // Every other round a slow disk gets to its end; the others, and mostly the last, are cut off with files still on their way.
    if (round % 2 === 0 || round > 5) for (const end = Date.now() + 10000; Date.now() < end && Object.keys(disk('cpp')).some((p) => /part$/.test(p)); await sleep(20));
  }
  await ask('closed');
  await ask('cancelDrag');
  let left;
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(20)) { left = Object.keys(disk('cpp')).filter((p) => /part$/.test(p)); if (!left.length) break; }
  const st = await ask('state');
  const wrong = [];
  let n = 0;
  const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const q = path.join(p, e.name); if (e.isDirectory()) walk(q); else if (e.name !== 'partials.json') { n++; if (!good.has(sha(fs.readFileSync(q)))) wrong.push(q); } } };
  walk(D.cpp);
  const full = (p) => p.replace(/^~/, HOME.cpp);
  const okd = st.sent.filter((m) => m.t === 'file.done' && m.ok);
  const why = {};
  for (const m of st.sent) if (m.t === 'file.done' && !m.ok) { const w = String(m.error).replace(/'[^']*'/g, '…'); why[w] = (why[w] || 0) + 1; }
  const paths = okd.map((m) => full(m.path));
  try {
    assert.deepStrictEqual([left, wrong], [[], []], 'left lying, or half there');
    assert.strictEqual(new Set(paths).size, paths.length, 'two files in one place');
    for (const p of paths) assert.ok(fs.existsSync(p), `${p} was said to be there`);
    for (const [p, h] of theirs) assert.strictEqual(sha(fs.readFileSync(p)), h, `${p} was written over`);
    assert.ok(okd.length > 20, `only ${okd.length} arrived: ${JSON.stringify(why)}`);
    assert.strictEqual(st.live.length, 0);
  } catch (e) { bad++; log(`FAIL storm ${name} ${Number(seed) + k}: ${e.message.slice(0, 1500)}`); }
  if (process.env.WHY) log(name, Number(seed) + k, okd.length, 'arrived', JSON.stringify(why), (st.sent.find((m) => m.t === 'file.done' && !m.ok && !/cancel|disconnect|paused/.test(m.error)) || {}).error);
  return [okd.length, n, said1.length];
}

// A disk that can't follow: the transfer is told to wait, and then to go on.
async function behind() {
  await fresh('linux');
  await ask('offer', { m: { id: 'big', name: 'big', size: 64 * MB, drop: 'send', batch: 'big', count: 1 } });
  let held = 0;
  for (let k = 0; k < 64; k++) { ask('bytes', { id: 'big', seq: k, n: MB, c: k }); if (await ask('pressure', { id: 'big' })) held++; }
  const h = crypto.createHash('sha256');
  for (let k = 0; k < 64; k++) h.update(Buffer.alloc(MB, k));
  await ask('end', { m: { id: 'big', sha256: h.digest('hex') } });
  let st;
  for (const end = Date.now() + 20000; Date.now() < end; await sleep(20)) { st = await ask('state'); if (st.sent.some((m) => m.t === 'files.done')) break; }
  try { assert.ok(st.sent.some((m) => m.t === 'files.done' && m.ok)); assert.strictEqual(st.went, held); assert.strictEqual(fs.statSync(path.join(D.cpp, 'in', 'big')).size, 64 * MB); } catch (e) { bad++; log(`FAIL behind: ${e.message}`); }
  return held;
}

(async () => {
  const names = process.env.OS1 ? [process.env.OS1] : { win32: ['windows'], darwin: ['mac'] }[process.platform] || ['windows', 'linux', 'mac']; // the disks of the others compare names in their own way
  for (let k = 0; k < Number(scripts) && bad < 4; k++) for (const name of names) await script(k, name);
  log(`receive: ${scripts} conversations each as ${names.join(', ')} from seed ${seed}, ${steps} steps (${mixes} ended where today’s mixes two files up) ${bad ? `with ${bad} wrong` : 'the same'}`);
  let came = 0;
  const storms = Math.max(1, Math.floor(scripts / 10));
  for (let k = 0; k < storms && bad < 6; k++) for (const name of names) came += (await storm(k, name))[0];
  log(`receive: ${storms * names.length} storms, ${came} files came, ${bad ? 'some' : 'nothing'} wrong; held up ${await behind()} times by a slow disk`);
  ending = true;
  child.stdin.end();
  child.on('exit', () => process.exit(bad ? 1 : 0));
})().catch((e) => { log(`FAIL ${e.stack}\n${err}`); process.exit(1); });
