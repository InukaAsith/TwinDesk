// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files dragged here from another computer (dragin.cpp) against today's {windows,linux}/dragrecv.js, with the helper, the
// pointer and the file manager played by this program: random drags and pastes, and after every step what was said to the
// device and the helper, what's shown, and what's on the disk has to be the same. Then what a hostile or slow one could do.
// Off Windows the file manager's piece too (fm.cpp against linux/fm.js), with a python3 and a gdbus of our own.
// node engine/test/dragin.js <program> [scripts] [seed]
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
const [program, scripts = 40, seed = Date.now() % 1000000] = process.argv.slice(2);
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tddrag-')));
const D = { js: path.join(base, 'jsc'), cpp: path.join(base, 'cpp') };
process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));
const log = console.log;
let said = [], set = {};
console.warn = console.error = () => {};
console.log = (...l) => { if (/^\[drag\]/.test(l[0])) said.push(['log', l.join(' ')]); else if (!/^\[/.test(l[0])) log(...l); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const MB = 1 << 20;

// ---- today's ----

const load = Module._load;
const electron = { app: { getPath: (n) => path.join(D.js, n === 'downloads' ? 'in' : '') }, shell: { showItemInFolder: (p) => said.push(['reveal', p]) } };
Module._load = function (id, parent, ...rest) {
  if (id === 'electron') return electron;
  if (id === './fm' && /dragrecv\.js$/.test(parent.filename)) return { at: async () => { const s = { ...set }; await sleep(5); return { folder: s.under || '', desktop: !!s.desktop }; }, showItems: (l) => said.push(['show', l.slice()]) };
  return load.call(this, id, parent, ...rest);
};
const Classes = { windows: require(path.join(ROOT, 'windows/dragrecv.js')), linux: require(path.join(ROOT, 'linux/dragrecv.js')) };

class Today {
  constructor(name) {
    this.name = name;
    this.sent = [];
    this.link = new EventEmitter();
    this.link.send = (m) => { this.sent.push(m); };
    this.link.fx = { pressure() {}, receiver: (h) => { this.fx = h; } };
    this.helper = new EventEmitter();
    this.helper.send = (cmd, m) => { if (!this.dead) said.push([cmd, JSON.parse(JSON.stringify(m))]); };
    this.helper.request = async () => { const s = { ...set }; await sleep(5); return { path: s.under || '' }; };
    this.r = new Classes[name]({ link: this.link, helper: this.helper, settings: { files: { get edgeDrag() { return set.edge; }, get acceptFromMac() { return set.accepts; }, receivedFolder: '' } },
      isDriven: () => set.driven, onChange() {}, popup: (k, t) => said.push(['popup', /^Drop (.*) on a folder or the desktop$/s.exec(t)[1]]) });
    this.r.onPasted = (b) => said.push(['pasted', b.batch, b.files, b.count, b.ok]);
  }

  do(op, o) {
    const { r, link } = this;
    switch (op) {
      case 'set': set[o.k] = o.v; break;
      case 'drag': link.emit('drag.start', o.m); break;
      case 'dragCancel': link.emit('drag.cancel', o.m); break;
      case 'offer': link.emit('file.offer', o.m); break;
      case 'chunk': case 'end': case 'cancel': link.emit(`file.${op}`, o.m); break;
      case 'closed': link.emit('closed'); break;
      case 'target': return this.fx.target(o.id, o.size, o.rs);
      case 'untarget': this.fx.untarget(o.id); break;
      case 'moved': this.fx.progress(o.id, o.n); break;
      case 'adopt': this.fx.adopt(o.id); break;
      case 'fail': this.fx.fail(o.id, o.why); break;
      case 'expectHome': r.expectHome(); break;
      case 'release': r.onRelease(); break;
      case 'home': r.onHome(); break;
      case 'helper': this.helper.emit('event', o.name, o.m); break;
      case 'helperGone': this.dead = true; this.helper.emit('exit'); this.dead = false; break;
      case 'paste': return r.startPaste({ batch: o.batch, ...o.m, dir: o.dir });
      default: throw new Error(op);
    }
    return undefined;
  }

  state() { return { sent: this.sent, said, view: this.r.view(), dragging: this.r.dragging }; }
}

// ---- the C++ ----

const bin = path.join(base, 'bin'), calls = path.join(base, 'calls'), answerFile = path.join(base, 'answer');
fs.mkdirSync(bin);
for (const n of ['python3', 'gdbus']) {
  fs.writeFileSync(path.join(bin, n), `#!${process.execPath}\nconst fs = require('fs'); const a = JSON.parse(fs.readFileSync(${JSON.stringify(answerFile)}));\n` +
    `fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(['${n}', ...process.argv.slice(2)]) + '\\n'); process.stdout.write(a.out || ''); process.exitCode = a.code || 0;\n`, { mode: 0o755 });
}
if (process.platform !== 'win32') process.env.PATH = `${bin}:${process.env.PATH}`;
const child = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'pipe'] });
let err = '', rest = '', ending = false;
const waits = [];
child.stderr.on('data', (b) => { err = (err + b).slice(-6000); });
child.stdout.setEncoding('utf8').on('data', (b) => { const l = (rest + b).split('\n'); rest = l.pop(); for (const s of l) waits.shift()(JSON.parse(s)); });
child.on('exit', (c, s) => { if (!ending || c) { log(`FAIL it ended: ${s || c}\n${err}`); process.exit(1); } });
const ask = (op, o = {}) => new Promise((ok) => { waits.push(ok); child.stdin.write(`${JSON.stringify({ op, ...o })}\n`); });

// ---- the same? ----

const TEMP = /drag(\/|\\+)[0-9a-f]{12}/g;
function plain(v, side) {
  const s = JSON.stringify(v, (k, x) => (k === 'at' ? undefined : x === undefined ? null : x)).split(JSON.stringify(D[side]).slice(1, -1)).join('<d>').replace(TEMP, 'drag/<r>');
  return JSON.parse(s);
}
function disk(side) {
  const o = {};
  const walk = (p) => {
    let l = [];
    try { l = fs.readdirSync(p, { withFileTypes: true }); } catch (_) { return; } // it went meanwhile
    for (const e of l) {
      const q = path.join(p, e.name), n = path.relative(D[side], q).replace(/\\/g, '/');
      if (n === 'drag') continue; // temp ones: looked at when all is over
      if (e.isDirectory()) { o[n] = 'folder'; walk(q); } else try { const b = fs.readFileSync(q); o[n] = [b.length, sha(b)]; } catch (_) { /* it went */ }
    }
  };
  walk(D[side]);
  return o;
}
function talk(l) { // files are whole, and come to their place, in any order; what's said of one is in order
  const o = {};
  for (const m of l) { const k = m.id !== undefined ? `file ${m.id}` : `${m.drag || ''}|${m.batch || ''}`; (o[k] = o[k] || []).push(m.error && !/^(size|checksum|cancelled|failed|dropped|transfer)/.test(m.error) ? { ...m, error: m.error.slice(0, 6) } : m); }
  return o;
}
function orders(l) {
  const o = {};
  for (const x of l) { const k = x[0] === 'dragFile' ? `${x[1].drag} ${x[1].index}` : 'rest'; (o[k] = o[k] || []).push(x[0] === 'show' ? ['show', x[1].slice().sort()] : x); }
  return o;
}
const shown = (st, side) => { const s = plain(st, side); delete s.went; s.sent = talk(s.sent); s.said = orders(s.said); return s; };

let x = 0, bad = 0, steps = 0;
const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
const pick = (l) => l[rnd(l.length)];

async function same(today, what) {
  let e;
  for (const end = Date.now() + 5000; ;) {
    const c = today.r.cur, st = await ask('state');
    if (!c || ![...c.files.values()].some((f) => f.state === 'closing') || Date.now() > end) {
      const a = { ...shown(today.state(), 'js'), disk: disk('js') }, b = { ...shown(st, 'cpp'), disk: disk('cpp') };
      try { assert.deepStrictEqual(b, a); return true; } catch (er) { e = er; }
    }
    if (Date.now() > end) break;
    await sleep(6);
  }
  bad++;
  log(`FAIL ${what}: ${String(e && e.message).slice(0, 2500)}`);
  return false;
}
async function fresh(name) {
  await ask('stop');
  for (const d of Object.values(D)) { fs.rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); for (const n of ['in', 'under', 'Desktop']) fs.mkdirSync(path.join(d, n), { recursive: true }); }
  said = []; set = { accepts: true, edge: true, driven: true };
  await ask('start', { os: name, dir: D.cpp });
  return new Today(name);
}
const both = (t) => async (op, o = {}) => {
  const mine = JSON.parse(JSON.stringify(o).split(JSON.stringify(D.js).slice(1, -1)).join(JSON.stringify(D.cpp).slice(1, -1)));
  const a = t.do(op, o), b = ask(op, mine);
  return [await a, await b];
};

const NAMES = ['a.txt', 'b.bin', 'photo é.jpg', 'x', '.hid', 'tar.tar.gz', '名.txt', '😀'], WIN = ['c?.txt', 'nul', 'COM1.txt', 'dot.', 'a:b', 'q\u0001'];
function tree(name) {
  const list = [], dirs = [], used = new Set(), n = rnd(6);
  const names = process.platform === 'win32' && name === 'linux' ? NAMES : [...NAMES, ...WIN];
  for (let k = 0; k < n; k++) {
    const rel = pick(['', '', 'Photos/', 'Photos/2024/', 'dir/', 'Ünder/z/']) + pick(names) + (rnd(3) ? '' : rnd(9));
    if (used.has(rel) || (rnd(20) && used.has(rel.toLowerCase()))) continue;
    used.add(rel); used.add(rel.toLowerCase());
    list.push({ rel, size: pick([0, 1, 700, 60000, 200000]) });
  }
  for (const d of ['Photos', 'Photos/2024', 'dir', 'Ünder', 'empty', 'empty/in', 'Zed']) if (!rnd(3)) dirs.push(d);
  if (!rnd(25)) list.push({ rel: pick(['../x', 'a//b', '/abs', '', '.', 'a/../b', 5, null]), size: 1 });
  if (!rnd(25) && list.length) list[0].size = pick([-1, 2e13, name === 'windows' ? null : -3]);
  if (!rnd(40)) dirs.push(pick(['..', '', 'x/../y', 7]));
  const items = rnd(2) ? undefined : [...new Set([...list.map((f) => String(f.rel).split('/')[0]), ...dirs.map((d) => String(d).split('/')[0])])].map((q) => ({ name: q, dir: dirs.includes(q) }));
  return { list, dirs, items };
}

async function script(k, name) {
  x = (Number(seed) + k) * 7919 + 17;
  const t = await fresh(name), go = both(t), done = [];
  const dir = (n) => path.join(D.js, n);
  // What's there already: nothing may be written over.
  for (const s of ['js', 'cpp']) for (const w of ['in', 'under', 'Desktop']) { fs.writeFileSync(path.join(D[s], w, 'a.txt'), 'mine'); fs.mkdirSync(path.join(D[s], w, 'Photos')); fs.writeFileSync(path.join(D[s], w, 'Photos', 'x'), 'mine too'); }
  let n = 0, files = [], drag = '', batch = '';
  for (let step = 0; step < 34; step++) {
    const op = rnd(24), cur = t.r.cur, open = files.filter((f) => f.id && !f.over);
    let what = '';
    if (op < 3 || !cur) {
      const m = tree(name), paste = name === 'windows' && rnd(2);
      files = m.list.map((f) => ({ ...f, data: crypto.randomBytes(f.size > 0 && f.size < MB ? f.size : 0), seq: 0, at: 0 }));
      if (!rnd(8)) { const q = pick(['accepts', 'edge', 'driven']); what = `no ${q} `; await go('set', { k: q, v: !set[q] }); }
      if (!set.driven && rnd(2)) { what += 'home '; await go('expectHome'); }
      if (paste) {
        batch = `b${k}-${n++}`, drag = `paste-${batch}`;
        const [a, b] = await go('paste', { batch, m, dir: dir(pick(['under', 'Desktop'])) });
        what += `paste ${batch} ${a}`;
        if (a !== b) { bad++; log(`FAIL ${what}: ${b}`); return; }
      } else {
        batch = '', drag = `d${n++}`;
        what += `drag ${drag}`;
        await go('drag', { m: { t: 'drag.start', drag, ...m } });
      }
      what += ` ${JSON.stringify(m)}`;
    } else if (op < 9) {
      const f = files.find((q) => !q.id);
      if (f) {
        const id = f.id = `f${k}-${n++}`;
        const m = { t: 'file.offer', id, name: path.basename(String(f.rel)), rel: f.rel, size: f.size, ...(batch ? { drop: 'paste', batch } : { drop: 'drag', drag }) };
        const odd = rnd(14);
        if (odd === 0) m.size = f.size + 1;
        if (odd === 1) m.rel = 'not/told.txt';
        if (odd === 2) m[batch ? 'batch' : 'drag'] = 'another';
        if (odd < 3) f.over = true;
        what = `offer ${id} ${m.rel} ${m.size}${odd < 3 ? ' odd' : ''}`;
        await go('offer', { m });
      }
    } else if (op < 17 && open.length) {
      const f = pick(open), how = rnd(12);
      what = `${f.id} ${how}`;
      const some = async (all) => {
        while (f.at < f.data.length) {
          const c = f.data.subarray(f.at, f.at + 1 + rnd(50000));
          await go('chunk', { m: { t: 'file.chunk', id: f.id, seq: f.seq++, data: c.toString('base64') } });
          f.at += c.length;
          if (!all) break;
        }
      };
      if (how === 0) await some(false);
      else if (how === 1) { await go('chunk', { m: { id: f.id, seq: f.seq, data: Buffer.alloc(f.data.length - f.at + 1).toString('base64') } }); f.over = true; } else if (how === 2) { await go('chunk', { m: { id: f.id, seq: f.seq + 5, data: 'aaaa' } }); await go('chunk', { m: { id: f.id, seq: f.seq, data: 5 } }); } else if (how === 3) { await go('cancel', { m: { t: 'file.cancel', id: f.id } }); f.over = true; } else if (how === 4) { await go('end', { m: { id: f.id, sha256: sha('no') } }); f.over = true; } else if (how < 7 && !f.at) { // in ranges
        f.over = true;
        const rs = !rnd(8), [a] = await go('target', { id: f.id, size: f.size, rs });
        let b;
        for (let q = 0; q < 500 && !(b = (await ask('told'))[0]); q++) await sleep(4);
        what += ` ranges ${a}`;
        if (!b || plain(b.path, 'cpp') !== plain(a || '', 'js')) { bad++; log(`FAIL ${what}: ${JSON.stringify(b)}`); return; }
        if (a) {
          for (const p of [a, b.path]) fs.writeFileSync(p, f.data);
          await go('moved', { id: f.id, n: f.size + 5 });
          if (rnd(4)) await go('adopt', { id: f.id }); else await go('fail', { id: f.id, why: pick(['ECONNRESET: read', 'boom']) });
        }
      } else { await some(true); await go('end', { m: { t: 'file.end', id: f.id, sha256: sha(f.data) } }); f.over = true; }
    } else if (op === 17 || op === 18) {
      await go('set', { k: 'under', v: pick(['', dir('under'), dir('Desktop'), dir('none')]) });
      await go('set', { k: 'desktop', v: set.under.endsWith('Desktop') });
      what = `release over ${set.under}`;
      const was = t.r.dragging;
      await go('release');
      if (was && name === 'windows') for (const end = Date.now() + 3000; Date.now() < end;) { // dragDrop, 0.4 s later
        await sleep(20);
        const l = (await ask('state')).said;
        if (l.some((q) => q[0] === 'dragDrop' && q[1].drag === drag) && said.some((q) => q[0] === 'dragDrop' && q[1].drag === drag)) break;
      } else await sleep(15);
    } else if (op === 19 && name === 'windows') {
      const e = pick([['dragState', { drag, result: 'dropped' }], ['dragState', { drag, result: 'dropped' }], ['dragState', { drag, result: 'cancelled' }], ['dragState', { drag, result: 'failed' }], ['dragState', { drag: 'x', result: 'failed' }]]);
      what = `helper ${JSON.stringify(e)}`;
      await go('helper', { name: e[0], m: e[1] });
    } else if (op === 20 && name === 'windows') {
      const m = { drag, ok: !!rnd(4) };
      what = `dragDone ${m.ok}`;
      await go('helper', { name: 'dragDone', m });
    } else if (op === 21) {
      const [w, m] = pick([['home'], ['home'], ['closed'], ['dragCancel', { drag }], ['dragCancel', { drag: 'x' }], ['helperGone']]);
      if (w === 'helperGone' && name === 'linux') continue;
      what = w;
      await go(w, { m });
    } else continue;
    done.push(what); steps++;
    if (!await same(t, `script ${k} ${name}, step ${step}: ${done.slice(-6).join('; ')}`)) return;
  }
  await go('closed');
  if (!await same(t, `script ${k} ${name}, at the end`)) return;
  for (const s of ['js', 'cpp']) for (const w of ['in', 'under', 'Desktop']) if (fs.readFileSync(path.join(D[s], w, 'a.txt'), 'utf8') !== 'mine' || fs.readFileSync(path.join(D[s], w, 'Photos', 'x'), 'utf8') !== 'mine too') { bad++; log(`FAIL script ${k}: ${s} wrote over a file`); }
  // Nothing of ours stays behind (2 s on Windows: who took it has read it by then).
  for (const end = Date.now() + 8000; ;) {
    let l = [];
    try { l = fs.readdirSync(path.join(D.cpp, 'drag')); } catch (_) { /* none */ }
    if (!l.length) break;
    if (Date.now() > end) { bad++; log(`FAIL script ${k}: left ${l}`); break; }
    await sleep(30);
  }
}

// ---- what it's for, and what could go wrong ----

const check = (what, ok, more = '') => { steps++; if (!ok) { bad++; log(`FAIL ${what} ${typeof more === 'string' ? more : JSON.stringify(more)}`); } };
async function until(fn, ms = 8000) { for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (await fn()) return true; return false; }

async function alone() {
  // A big one that goes in ranges is read by the helper while it comes: never zeros, only when it's whole.
  await fresh('windows');
  const data = crypto.randomBytes(3 * MB + 7);
  await ask('drag', { m: { drag: 'd', list: [{ rel: 'big', size: data.length }] } });
  await until(async () => (await ask('state')).said.some((q) => q[0] === 'dragStart'));
  const temp = (await ask('state')).said.find((q) => q[0] === 'dragStart')[1].entries[0].temp;
  check('the temp file is there, empty, when the helper hears of it', fs.statSync(temp).size === 0);
  await ask('offer', { m: { id: 'f', drop: 'drag', drag: 'd', rel: 'big', size: data.length } });
  await ask('target', { id: 'f', size: data.length, rs: false });
  let to;
  await until(async () => { to = (await ask('told'))[0]; return to; });
  check('ranges are written beside it', to.path === `${temp}.fx`, to);
  fs.writeFileSync(to.path, Buffer.alloc(data.length));
  check('the helper sees no bytes meanwhile', fs.statSync(temp).size === 0);
  const reader = fs.openSync(temp, 'r'); // the helper has it open, as while Explorer asks
  fs.writeFileSync(to.path, data);
  await ask('adopt', { id: 'f' });
  check('then the whole file is in its place', await until(async () => (await ask('state')).said.some((q) => q[0] === 'dragFile' && q[1].state === 'ok')) && fs.readFileSync(temp).equals(data), (await ask('state')).said);
  fs.closeSync(reader);

  // Bytes faster than the disk: whoever sends waits.
  await fresh('linux');
  await ask('drag', { m: { drag: 'd', list: [{ rel: 'big', size: 64 * MB }] } });
  await ask('offer', { m: { id: 'f', drop: 'drag', drag: 'd', rel: 'big', size: 64 * MB } });
  const before = (await ask('state')).went;
  const orders1 = [];
  for (let k = 0; k < 16; k++) orders1.push(ask('bytes', { id: 'f', seq: k, n: 4 * MB, c: k }), ask('pressure', { id: 'f' }));
  const held = (await Promise.all(orders1)).filter((q) => q === true).length;
  check('it holds the sender', held > 0, String(held));
  check('and lets it go on', await until(async () => (await ask('state')).went === before + held));
  await ask('release');
  const h = crypto.createHash('sha256');
  for (let k = 0; k < 16; k++) h.update(Buffer.alloc(4 * MB, k));
  await ask('end', { m: { id: 'f', sha256: h.digest('hex') } });
  check('64 MB came whole', await until(async () => (await ask('state')).sent.some((m) => m.t === 'drag.end' && m.result === 'dropped')) && fs.statSync(path.join(D.cpp, 'in', 'big')).size === 64 * MB, (await ask('state')).sent);

  // A link out of the folder isn't written through, a folder that can't be made says so.
  if (process.platform !== 'win32') {
    await fresh('linux');
    fs.symlinkSync(path.join(D.cpp, 'elsewhere'), path.join(D.cpp, 'in', 'a.txt'));
    await ask('drag', { m: { drag: 'd', list: [{ rel: 'a.txt', size: 2 }] } });
    await ask('offer', { m: { id: 'f', drop: 'drag', drag: 'd', rel: 'a.txt', size: 2 } });
    await ask('chunk', { m: { id: 'f', seq: 0, data: Buffer.from('hi').toString('base64') } });
    await ask('end', { m: { id: 'f', sha256: sha('hi') } });
    await ask('release');
    check('beside a link, not through it', await until(async () => fs.existsSync(path.join(D.cpp, 'in', 'a 2.txt'))) && !fs.existsSync(path.join(D.cpp, 'elsewhere')));
  }
  await ask('stop');
  fs.mkdirSync(path.join(D.cpp, 'drag', 'old', 'in'), { recursive: true });
  await ask('clean', { dir: D.cpp });
  check('an earlier run’s go at the start', await until(() => !fs.readdirSync(path.join(D.cpp, 'drag')).length));
}

async function manager() {
  const helper = { request: async (cmd) => { said.push(['helper', cmd]); return helper.window; }, send() {} };
  const windows = [null, {}, { wid: 5, cls: 'Org.gnome.Nautilus', app: 'nautilus', title: 'Pictures' }, { wid: 6, cls: 'firefox', title: 'é' }, { wid: 7, cls: 'Caja', desktop: true }, { wid: 8, cls: 'x', app: 'org.gnome.Files' }];
  const outs = [{ out: JSON.stringify({ app: 'nautilus', title: 'Pictures', fm: true, desktop: false, folder: '/home/é/Pictures' }) + '\n' }, { out: 'null\n' }, { out: '' }, { out: 'no json' }, { out: '{"app":"x"}', code: 1 }, { code: 1 }];
  const took = () => { let l = []; try { l = fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map((q) => JSON.parse(q)); } catch (_) { /* none */ } fs.rmSync(calls, { force: true }); return l; };
  const asWindow = (w) => (w ? { app: w.app || '', title: w.title || '', fm: !!w.fm, desktop: !!w.desktop, folder: w.folder || '' } : null);
  for (const desktop of ['GNOME', 'KDE', 'X-Cinnamon', 'MATE']) {
    process.env.XDG_CURRENT_DESKTOP = desktop;
    const file = path.join(ROOT, 'linux/fm.js');
    delete require.cache[file];
    const fm = require(file);
    for (const x11 of [true, false]) for (const w of x11 ? windows : [null]) for (const out of outs) for (const at of [false, true]) {
      if (desktop !== 'GNOME' && rnd(4)) continue;
      fs.writeFileSync(answerFile, JSON.stringify(out));
      helper.backend = x11 ? 'x11' : 'wayland', helper.window = w, said = [];
      const a = asWindow(await fm[at ? 'at' : 'front'](helper)), ca = took(), sa = said;
      await ask('fm', { desktop, x11, window: w }); await ask('look', { at });
      let b;
      await until(async () => { b = await ask('told'); return b.length; });
      const cb = took(), sb = await ask('said');
      steps++;
      try { assert.deepStrictEqual({ w: b[0], calls: cb, said: sb }, { w: a, calls: ca, said: sa }); } catch (e) { bad++; log(`FAIL the window, ${desktop} ${x11} ${JSON.stringify([w, out, at])}: ${e.message.slice(0, 900)}`); }
    }
    // Shown: gathered, and not the same folder again.
    for (const code of { GNOME: [1], MATE: [0] }[desktop] || []) {
      delete require.cache[file];
      const f2 = require(file);
      fs.writeFileSync(answerFile, JSON.stringify({ code }));
      said = [];
      await ask('fm', { desktop, x11: true });
      const groups = [['/tmp/a b/it\'s é?#%[1].txt', '/tmp/a b/2\\x'], ['/tmp/a b/3']], many = Array.from({ length: 120 }, (_, k) => `/tmp/many/${k}`);
      let ca = [], cb = [];
      const turn = async (l, n) => {
        f2.showItems([]); for (const g of l) f2.showItems(g);
        await sleep(1650); if (n) await until(() => fs.existsSync(calls), 3000); await sleep(100); ca.push(took());
        for (const g of l) await ask('show', { paths: g });
        await sleep(1650); if (n) await until(() => fs.existsSync(calls), 3000); await sleep(100); cb.push(took());
      };
      await turn(groups, 1); await turn([['/tmp/a b/4']], 0); await turn([many], 1);
      steps++;
      try { assert.deepStrictEqual({ calls: cb, said: await ask('said') }, { calls: ca, said }); check('it did ask', ca[0].length === 1 && ca[1].length === 0 && ca[2].length === 1, ca.map((q) => q.length)); } catch (e) { bad++; log(`FAIL shown, ${desktop} ${code}: ${e.message.slice(0, 1500)}`); }
    }
  }
}

(async () => {
  for (let k = 0; k < Number(scripts) && !bad; k++) await script(k, k % 2 ? 'linux' : 'windows');
  if (!bad) await alone();
  if (!bad && process.platform !== 'win32') await manager();
  await ask('stop');
  ending = true;
  child.stdin.end();
  await new Promise((ok) => child.on('exit', ok));
  if (err.trim()) { bad++; log(`FAIL it said: ${err}`); }
  log(bad ? `seed ${seed}: ${bad} different` : `ok, files dragged here: ${scripts} scripts, ${steps} steps, seed ${seed}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { log(`FAIL ${e.stack}`); process.exit(1); });
