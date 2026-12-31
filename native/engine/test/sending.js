// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The senders (drop.cpp) against today's: windows/filedrop.js, linux/filedrop.js and mac/filesend.js. This program is the
// other device and the fast files: random sends, drags, answers of every kind, cuts, pauses, moves in the queue. After every
// step what was said to the device, the views, the queue and the results have to be the same.
// node engine/test/sending.js <program> [scripts] [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [program, scripts = 30, seed = Date.now() % 1000000] = process.argv.slice(2);
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdsend-')));
process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));
const log = console.log;
console.log = (...l) => { if (!/^\[/.test(l[0])) log(...l); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const FileDrops = { windows: require(path.join(ROOT, 'windows/filedrop.js')), linux: require(path.join(ROOT, 'linux/filedrop.js')) };
const { FileSend } = require(path.join(ROOT, 'mac/filesend.js'));
const { Outbox } = require(path.join(ROOT, 'shared/outbox.js'));
const { Transfers, TransferQueue } = require(path.join(ROOT, 'shared/transfers.js'));
const MB = 1 << 20;

const child = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'pipe'] });
let err = '', rest = '', ending = false;
const waits = [];
child.stderr.on('data', (b) => { err = (err + b).slice(-6000); });
child.stdout.setEncoding('utf8').on('data', (b) => { const l = (rest + b).split('\n'); rest = l.pop(); for (const s of l) waits.shift()(JSON.parse(s)); });
child.on('exit', (c, s) => { if (!ending || c) { log(`FAIL it ended: ${s || c}\n${err}`); process.exit(1); } });
const ask = (op, o = {}) => new Promise((ok) => { waits.push(ok); child.stdin.write(`${JSON.stringify({ op, ...o })}\n`); });

let x = 0;
const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
const pick = (l) => l[rnd(l.length)];

// ---- today's ----

class Today {
  constructor(name) {
    this.mac = name === 'mac'; this.linux = name === 'linux';
    this.sent = []; this.said = []; this.set = { allowed: true };
    this.going = new Map();
    this.tx = new Transfers();
    const set = this.set, link = this.link = new EventEmitter();
    link.fx = {
      usable: () => !!set.fast, resumable: () => !!set.resume, parallelFor: (n) => (!set.fast ? 1 : n < MB ? 5 : 2),
      send: (id, p, size, bytes, rs) => new Promise((ok, no) => { this.going.set(id, { bytes, ok, no }); this.sent.push({ t: 'fx', id, size, rs: rs ? rs.have : null }); }),
      cancel: (id) => { const g = this.going.get(id); this.going.delete(id); if (g) g.no(new Error('Cancelled')); },
      endFields: () => (set.resume ? { segs: 3 } : {}),
    };
    this.up = false;
    const say = (m) => { this.sent.push(m.t === 'file.chunk' ? { ...m, data: crypto.createHash('sha256').update(m.data).digest('hex') } : m); return true; }; // a chunk by its hash: they'd be long lines
    const peer = () => (this.up ? { id: 'PC', name: 'Pé' } : null);
    this.box = new Outbox({ peer, hours: () => (set.hours === undefined ? 24 : set.hours), send: (e) => this.up && !!(e.list ? this.s.sendList(e.list, 'send', crypto.randomUUID(), { cont: e.cont, name: e.name }) : this.s.sendBatch(e.paths, 'send')) });
    const over = (b, ok) => this.said.push(['batch', b.name, b.kind, b.files, b.bytes, b.items === undefined ? b.itemCount : b.items, b.flick, ok]);
    if (this.mac) {
      link.current = null;
      link.sendToClient = (m) => { if (this.up) say(m); };
      this.s = new FileSend(link, () => ({ files: { dragEdge: set.allowed } }), { outbox: this.box, tx: this.tx });
      this.s.on('batchDone', (b) => over(b, b.ok));
      this.s.on('dragEnd', (d) => this.said.push(['drag', d]));
    } else {
      link.status = { state: '' };
      link.send = (m) => this.up && say(m);
      Object.defineProperty(link, 'bufferedAmount', { get: () => (set.behind ? 2 * MB : 0) });
      this.s = new FileDrops[name]({ link, settings: { files: { get dropToMac() { return set.allowed; } } }, onProgress() {}, peer, outbox: this.box, tx: this.tx, onBatchProgress: (b) => { if (b.done) over(b, b.ok); } });
    }
    this.queue = new TransferQueue({ tx: this.tx, drop: this.s, recv: () => [], partials: null });
  }

  do(op, o) {
    const { s, link, mac, set } = this;
    switch (op) {
      case 'set': set[o.k] = o.v; break;
      case 'up':
        this.up = true;
        if (mac) { link.current = { deviceId: 'PC', name: 'Pé', ws: { readyState: 1, OPEN: 1, get bufferedAmount() { return set.behind ? 2 * MB : 0; } } }; link.emit('client'); } else { link.status.state = 'connected'; link.current = {}; link.emit('welcome'); }
        break;
      case 'closed': this.up = false; if (mac) { link.current.ws.readyState = 3; link.current = null; } else link.status.state = 'x'; if (this.linux) for (const id of [...this.going.keys()]) link.fx.cancel(id); link.emit('closed'); break;
      case 'message': link.emit(mac ? `t:${o.m.t}` : o.m.t, o.m); break;
      case 'batch': { const r = this.up ? s.sendBatch(o.paths, o.kind, o.id) : null; this.said.push(['sent', r ? r.name : '', r ? r.files : 0, r ? r.bytes : 0]); break; }
      case 'send': this.said.push(['send', s.send(o.paths) || '']); break;
      case 'drop': s.drop(o.paths, o.at && o.at.x, o.at && o.at.y, o.release); break;
      case 'drag': if (mac) s.startDrag(s.planDrag(o.paths)); else { const d = s.prepareDrag(o.paths); if (d) s.beginDrag(d); else this.said.push('no drag'); } break;
      case 'cancelRelease': s.cancelRelease(); break;
      case 'cancelDrag': s.cancelDrag(o.id, o.tell); break;
      case 'forgetDrag': s.forgetDrag(o.id); break;
      case 'cancel': if (mac) s.cancelSending(); else s.cancel(); break;
      case 'act': this.queue.act(o.what, o.n >= 0 ? this.queue.view[o.n].id : undefined); break;
      case 'fx': {
        const g = this.going.get(o.id);
        if (!g) return false;
        if (o.n) { g.bytes(o.n); return true; }
        this.going.delete(o.id);
        if (o.error) g.no(Object.assign(new Error(o.error), { early: o.early })); else g.ok(o.sha);
        return true;
      }
      default: throw new Error(op);
    }
    return undefined;
  }

  state() {
    const live = [...this.tx.live.values()].map((t) => { const p = this.tx.progress(t.key); return [t.key, t.dir, t.kind, t.peer, t.peerName, t.name, t.root, t.files, t.bytes, t.filesDone, t.bytesDone, p.moved, p.now]; });
    const over = this.tx.finished.map((f) => [f.name, f.files, f.bytes, f.moved, f.filesDone, f.state, f.error]);
    return { sent: this.sent, said: this.said, view: this.mac ? this.s.view : this.s.view(), live, over, queue: this.queue.view };
  }
}

// ---- the same? ----

// What each calls its files, batches and drags, by a name for both.
class Names {
  constructor() { this.files = new Map(); this.ids = new Map(); this.batches = new Map(); this.n = new Map(); this.seen = 0; }

  one(id) { // a batch, or a drag
    if (!/^[0-9a-f]{8}-|^[0-9a-f]{16}$/.test(id)) return id;
    if (!this.batches.has(id)) { this.batches.set(id, `u${this.batches.size}`); this.ids.set(`u${this.batches.size - 1}`, id); }
    return this.batches.get(id);
  }

  read(sent) {
    for (; this.seen < sent.length; this.seen++) {
      const m = sent[this.seen];
      if (m.t === 'drag.start') this.one(m.drag);
      if (m.t !== 'file.offer') continue;
      const k = `${m.batch ? this.one(m.batch) : m.drag ? this.one(m.drag) : 'single'}/${m.rel || m.name}`, n = (this.n.get(k) || 0) + 1;
      this.n.set(k, n);
      this.files.set(m.id, `${k}#${n}`);
      this.ids.set(`${k}#${n}`, m.id);
    }
  }

  text(s) { return s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}|\b[0-9a-f]{16}\b/g, (u) => JSON.stringify(this.files.get(u) || (this.batches.has(u) ? this.batches.get(u) : '?')).slice(1, -1)); }
}
function shown(st, names, name, changed) {
  names.read(st.sent);
  const s = JSON.parse(names.text(JSON.stringify(st)), (k, v) => (k === 'at' || k === 'speed' || k === 'left' && v === null ? undefined : v));
  const by = {};
  for (const m of s.sent) { // files go side by side: each one's in order
    if (m.rs && m.t === 'file.offer') m.rs = m.rs.m;
    if (changed && m.t === 'file.offer') delete m.bytes; // the batch's: ours looks at several files at once, so an offer may have the new sum sooner
    if (m.t === 'fx' && !m.rs) delete m.rs;
    const k = (m.id && m.id !== '?' ? m.id : `${m.batch || ''}`) || m.t;
    (by[k] = by[k] || []).push(m);
  }
  s.sent = by;
  s.said = s.said.map((l) => JSON.stringify(l[0] === 'sent' ? l.slice(0, 4) : l)).sort();
  const byName = (l) => l.sort((p, q) => (JSON.stringify([p.name, p.moved, p.size]) < JSON.stringify([q.name, q.moved, q.size]) ? -1 : 1)); // several go at once
  for (const l of s.live) byName(l[12]);
  for (const q of s.queue) if (q.now) byName(q.now);
  for (const q of [...s.live.map((l) => [l, 12]), ...s.queue.map((o) => [o, 'now'])]) if (q[0][q[1]] && q[0][q[1]].length > 3) q[0][q[1]] = 'the last four'; // which: by when each was let through
  s.view.outbox.forEach((e) => { delete e.id; });
  for (const q of s.queue) { delete q.id; delete q.path; delete q.left; q.can.sort(); }
  if (s.view.last && s.view.last.messageVars && !Object.keys(s.view.last.messageVars).length) s.view.last.messageVars = null;
  for (const r of s.view.sent) for (const k of ['where', 'error']) if (!r[k]) delete r[k];
  if (name === 'linux') { // Windows' way for both: these say more than today's on Linux
    for (const k of Object.keys(by)) { by[k] = by[k].filter((m) => m.t !== 'file.cancel'); if (!by[k].length) delete by[k]; }
  }
  return s;
}

let bad = 0, steps = 0;
async function same(t, names, what, name) {
  let a, b, e, before = '', still = 0;
  for (let end = Date.now() + 15000, most = end + 60000; ;) {
    a = shown(t.state(), names.js, name, t.changed); b = shown(await ask('state'), names.cpp, name, t.changed);
    // Not while a file goes in chunks, and twice the same.
    const goes = !t.set.behind && Object.values(a.sent).some((l) => l[l.length - 1].t === 'file.chunk'), at = JSON.stringify(a);
    try { assert.deepStrictEqual(b, a); if (at === before && (!goes || Date.now() - still > 2000)) return a; /* one that shrank stops after a chunk */ e = new Error('it never ends'); } catch (er) { e = er; }
    if (at !== before) still = Date.now(), end = Math.min(Date.now() + 15000, most); // 40 MB in chunks take a small computer longer
    before = at;
    if (Date.now() > end) break;
    await sleep(before.length > 1e5 ? 40 : 8);
  }
  bad++;
  if (process.env.KEEP) for (const [n, v] of [['today', a], ['cpp', b]]) fs.writeFileSync(`${process.env.KEEP}.${n}`, JSON.stringify(v, (k, o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort()) : o), 1));
  log(`FAIL ${what}: ${String(e.message).slice(0, 2600)}`);
  return null;
}

// ---- files to send ----

const F = path.join(base, 'files');
function tree() {
  fs.rmSync(F, { recursive: true, force: true });
  fs.mkdirSync(path.join(F, 'Photos/2024/é'), { recursive: true });
  fs.mkdirSync(path.join(F, 'empty'));
  const put = (n, size) => fs.writeFileSync(path.join(F, n), crypto.randomBytes(size));
  put('a.txt', 10); put('b.bin', 200000); put('zero', 0); put('exact', 65536); put('Photos/1.jpg', 70000); put('Photos/2.jpg', 1); put('Photos/2024/é/x', 5); put('Photos/.DS_Store', 3); put('Photos/10.jpg', 1000);
  if (process.platform !== 'win32') { put('Photos/a:b\\c', 7); fs.symlinkSync(path.join(F, 'a.txt'), path.join(F, 'Photos/link')); fs.symlinkSync(path.join(F, 'Photos'), path.join(F, 'linked')); }
  for (const n of ['big1', 'big2']) { fs.writeFileSync(path.join(F, n), ''); fs.truncateSync(path.join(F, n), 40 * MB + (n === 'big1' ? 0 : 7)); }
}
const TOPS = ['a.txt', 'b.bin', 'zero', 'exact', 'Photos', 'empty', 'big1', 'big2', 'gone', ...(process.platform === 'win32' ? [] : ['linked'])];
const some = (n) => { const l = []; for (let k = 1 + rnd(n); k; k--) { const t = pick(TOPS); if (!l.includes(t)) l.push(t); } return l.map((t) => path.join(F, t)); };

let before = null;
async function script(k, name) {
  x = (Number(seed) + k) * 7919 + 29;
  tree();
  const mac = name === 'mac', names = { js: new Names(), cpp: new Names() };
  if (before) { clearTimeout(before.tx.timer); clearTimeout(before.s._changeTimer); before.up = false; }
  await ask('start', { os: name });
  const t = before = new Today(name), did = [];
  const both = async (op, o = {}) => { // o: {id, m: {id, batch, …}} by the names for both
    const mine = (n, v) => (typeof v === 'string' && n.ids.has(v) ? n.ids.get(v) : v);
    const put = (n) => { const c = JSON.parse(JSON.stringify(o)); for (const q of [c, c.m || {}]) for (const f of ['id', 'batch', 'drag', 'root']) if (f in q) q[f] = mine(n, q[f]); return c; };
    const a = t.do(op, put(names.js)), b = await ask(op, put(names.cpp));
    return [a, b];
  };
  for (const [a, v] of [['fast', !!rnd(3)], ['resume', !!rnd(4)]]) await both('set', { k: a, v });
  const loose = rnd(2); // loose files among pastes: today's order isn't settled
  let up = false, n = 0;
  const files = new Map(); // offered -> how far: 'offered', 'accepted', 'ended'
  const drags = new Set(), batches = new Set();
  let seen = {};
  const older = () => name === 'linux' && now('offered', 'accepted', 'fx', 'ended').length; // what today's Linux does its own, older way (a drag or its end stops everything else; other words after a cut): Windows' is taken for both
  const now = (...s) => [...files].filter(([, at]) => s.includes(at)).map(([id]) => id);
  const from = Date.now();
  for (let step = 0; step < 45 && Date.now() - from < 11000; step++) { // an offer nobody answers ends after 15 s: see silent()
    // Where each file is, from what was said.
    for (const [id, l] of Object.entries(seen)) {
      if (!l.some((m) => m.t === 'file.offer')) continue;
      const m = l[l.length - 1], at = files.get(id);
      if (at === undefined) files.set(id, 'offered');
      if (m.t === 'file.end' && at !== 'over') files.set(id, 'ended');
      if (m.t === 'fx' && at !== 'over') files.set(id, 'fx');
      if (m.t === 'file.cancel') files.set(id, 'over');
      for (const o of l) if (o.t === 'file.offer') { if (o.batch) batches.add(o.batch); if (o.drag) drags.add(o.drag); }
    }
    const op = rnd(30);
    let what = '';
    if (!up && op < 24) { what = 'up'; up = true; await both('up'); } else if (op < 4) {
      const paths = some(4), kind = pick(['send', 'send', 'send', 'paste', 'backup']), id = `${rnd(5) ? '' : 'flick-'}b${n++}`;
      if ((mac && kind === 'backup') || (loose && !mac && kind !== 'send')) continue;
      what = `batch ${kind} ${id} ${paths.map((p) => path.basename(p))}`;
      await both('batch', { paths, kind, id });
    } else if (op < 6) { const paths = some(3); what = `send ${paths.map((p) => path.basename(p))}`; await both('send', { paths }); } else if (op === 6) {
      const paths = some(3).filter((p) => !/gone|linked/.test(p));
      if (!paths.length) continue;
      what = `drag ${paths.map((p) => path.basename(p))}`;
      if (older()) continue;
      await both('drag', { paths });
    } else if (op === 7 && !mac && loose) { const release = name !== 'linux' && !!rnd(2), paths = some(3); what = `drop ${paths.map((p) => path.basename(p))} ${release}`; await both('drop', { paths, release, at: rnd(2) ? { x: 0.5, y: 0.25 } : {} }); } else if (op < 16 && now('offered').length) {
      const l = now('offered'), many = rnd(3) ? 1 : l.length;
      what = 'answer';
      for (const id of l.slice(0, many)) {
        const offer = seen[id].find((m) => m.t === 'file.offer'), how = many > 1 ? 0 : rnd(12);
        const m = how < 8 ? { t: 'file.accept', id } : how < 10 ? { t: 'file.refuse', id, why: pick(['not_allowed', 'too_big', 'busy', 'no_space', 'x', undefined]) } : how === 10 ? { t: 'file.cancel', id } : { t: 'file.accept', id };
        if (m.t === 'file.accept' && offer.rs !== undefined && rnd(3)) m.rs = rnd(5) ? { have: pick([[], [[0, 0]], [[0, 1], [3, 3]], 'x']) } : { done: true };
        files.set(id, m.t === 'file.accept' ? (m.rs && m.rs.done ? 'over' : 'accepted') : 'over');
        what += ` ${id} ${m.t} ${m.why || ''} ${JSON.stringify(m.rs || '')}`;
        await both('message', { m });
      }
    } else if (op < 20 && now('fx').length) {
      const id = pick(now('fx')), how = rnd(9), offer = seen[id].find((m) => m.t === 'file.offer');
      what = `fx ${id} ${how}`;
      const o = how < 3 ? { n: Math.max(1, Math.floor(offer.size / (1 + rnd(4)))) } : how < 7 ? { sha: 'ab' } : how === 7 ? { error: 'it broke', early: true } : { error: 'cut off' };
      const again = o.error && !o.early && seen[id].some((m) => m.t === 'fx' && m.rs);
      if (o.early) files.set(id, 'accepted'); else if (o.error) files.set(id, 'over');
      const [p, q] = await both('fx', { id, ...o });
      assert.strictEqual(q, p);
      if (again && p) await sleep(560); // it goes again half a second later
    } else if (op < 25 && now('ended').length) {
      const id = pick(now('ended')), how = rnd(9);
      const m = how < 6 ? { t: 'file.done', id, ok: true, path: pick(['~/Downloads/x', undefined]) } : how === 6 ? { t: 'file.done', id, ok: false, error: pick(['checksum mismatch', undefined]) } : how === 7 ? { t: 'file.done', id, ok: false, error: 'segment', again: true } : { t: 'file.cancel', id };
      what = JSON.stringify(m);
      files.set(id, 'over');
      const again = seen[id].some((o) => o.t === 'fx' && o.rs) && !m.ok && (m.again || (m.t === 'file.cancel' && 0));
      await both('message', { m });
      if (again) await sleep(560);
    } else if (op === 25 && batches.size) {
      const batch = pick([...batches]), m = pick([{ t: 'files.done', batch, ok: true, where: 'Downloads' }, { t: 'files.done', batch, ok: false }, { t: 'files.ctl', root: batch, op: pick(['pause', 'stop', 'cancel', 'resume']) }, { t: 'files.ctl', root: batch, op: pick(['pause', 'resume']) }]);
      what = JSON.stringify(m);
      await both('message', { m });
    } else if (op === 26 && drags.size) {
      const drag = pick([...drags]), how = rnd(5);
      if (older()) continue;
      what = `drag ${drag} ${how}`;
      if (how < 3) await both('message', { m: { t: 'drag.end', drag, result: pick(['dropped', 'cancelled', 'failed']), ...(rnd(2) ? { where: 'Desk' } : {}) } });
      else if (!mac) await both('cancelRelease');
      else await both(how === 3 ? 'cancelDrag' : 'forgetDrag', { id: drag, tell: true });
    } else if (op === 27) { const [a, v] = pick([['fast', true], ['fast', false], ['resume', true], ['resume', false], ['allowed', false], ['allowed', true], ['allowed', true], ['behind', true], ['behind', false], ['behind', false], ['hours', 0], ['hours', 24]]); if (name !== 'windows' && a === 'behind') continue; /* today's Linux too: a cancelled file still waits for the line in today's */ what = `${a} ${v}`; await both('set', { k: a, v }); } else if (op === 28) {
      const l = t.queue.view.length, act = pick(['up', 'down', 'top', 'top', 'pause', 'stop', 'resume', 'resume', 'cancel', 'all']);
      what = `${act}`;
      if (act === 'all') { if (rnd(2) || name === 'linux') continue; await both('cancel'); } else { const i = l ? rnd(l) : -1; what += ` ${i}`; await both('act', { what: act, n: i }); }
    } else if (op === 29) {
      if (rnd(2) && up) { if (older()) continue; what = 'closed'; up = false; await both('closed'); for (const id of files.keys()) files.set(id, 'over'); } else { const f = pick(['a.txt', 'b.bin', 'big1', 'Photos/1.jpg']); what = `${f} changes`; t.changed = true; if (/big/.test(f)) { const d = new Date(1e12 + rnd(1e6) * 1000); fs.utimesSync(path.join(F, f), d, d); } else fs.writeFileSync(path.join(F, f), crypto.randomBytes(rnd(90000))); }
    } else continue;
    did.push(what);
    steps++;
    const st = await same(t, names, `${name} ${Number(seed) + k}, ${did.slice(-6).join('; ')}`, name);
    if (!st) return;
    seen = st.sent;
  }
}

// Nobody answers an offer: today's gives up after 15 s.
async function silent() {
  tree();
  const names = { js: new Names(), cpp: new Names() }, t = new Today('windows');
  await ask('start', { os: 'windows' });
  t.do('up'); await ask('up');
  for (const o of [{ paths: [path.join(F, 'a.txt'), path.join(F, 'zero')], kind: 'send', id: 'b0' }]) { t.do('batch', o); await ask('batch', o); }
  await sleep(15500);
  const st = await same(t, names, 'nobody answers', 'windows');
  if (st) assert(JSON.stringify(st.sent).includes('file.cancel'));
}

async function plans() {
  tree();
  const m = { js: FileSend.prototype.planDrag, pc: FileDrops.windows.prototype.plan };
  for (const paths of [TOPS, ['Photos'], ['Photos', 'Photos'], ['gone'], ['zero']].map((l) => l.map((t) => path.join(F, t)))) for (const mac of [true, false]) {
    const p = (mac ? m.js : m.pc)(paths);
    const w = p ? [p.items.map((i) => [i.name, i.dir, i.size]), p.dirs, (mac ? p.list : p.jobs).map((f) => [f.path, f.rel, f.size]), p.bytes] : [[], [], [], 0];
    assert.deepStrictEqual(await ask('plan', { paths, mac }), w);
  }
}

(async () => {
  await plans();
  const all = process.env.OS1 ? [process.env.OS1] : { win32: ['windows'], darwin: ['mac'] }[process.platform] || ['windows', 'linux', 'mac'];
  for (let k = 0; k < Number(scripts) && bad < 3; k++) for (const name of all) {
    // Two of its timers can end in the same moment, in either order: one that isn't the same goes again.
    for (let t = 1, was = bad; ; t++) { await script(k, name); if (bad === was || t === 3) break; bad = was; log(`${name} ${k}: again`); }
  }
  if (all.includes('windows')) await silent();
  log(`sending: ${scripts} conversations each as ${all.join(', ')} from seed ${seed}, ${steps} steps ${bad ? `with ${bad} wrong` : 'the same'}`);
  ending = true;
  child.stdin.end();
  child.on('exit', () => process.exit(bad ? 1 : 0));
})().catch((e) => { log(`FAIL ${e.stack}\n${err}`); process.exit(1); });
