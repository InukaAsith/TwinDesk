// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Names of files that come in, their places, and half-received files (places.cpp, partials.cpp) against today's
// (shared/received.js, shared/partials.js, */filerecv.js, mac/drop.js): each on a folder of its own, asked the same, and
// after every step what's in the folder has to be the same too.
// node engine/test/keeping.js <program> [scripts] [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const R = require(path.join(ROOT, 'shared/received.js')), Q = require(path.join(ROOT, 'shared/partials.js'));
const { segSize, segCount } = require(path.join(ROOT, 'shared/fx2-engine.js'));
const [program, scripts = 60, seed = Date.now() % 1000000] = process.argv.slice(2);
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdkeep-')));
const win = process.platform === 'win32', MB = 1 << 20;
console.log = ((log) => (...l) => { if (!/^\[files\]/.test(l[0])) log(...l); })(console.log);
console.warn = console.error = () => {};
process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));

// The names' functions aren't exported: taken out of the files, with the paths of either system.
function from(file, names, p) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const out = names.map((n) => { const a = src.indexOf(`\nfunction ${n}(`); return src.slice(a, src.indexOf('\n}\n', a) + 2); }).join('\n');
  return new Function('path', 'capName', 'Received', `${out}\nreturn { ${names} };`)(p, R.capName, R);
}
const LIN = from('linux/filerecv.js', ['safeName', 'safeRel'], path.posix), WIN = from('windows/filerecv.js', ['safeName', 'safeRel'], path.win32), MAC = from('mac/drop.js', ['cleanName'], path.posix);

const child = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'pipe'] });
let err = '', rest = '';
const waits = [];
child.stderr.on('data', (b) => { err = (err + b).slice(-5000); });
child.stdout.setEncoding('utf8').on('data', (b) => { const l = (rest + b).split('\n'); rest = l.pop(); for (const x of l) waits.shift()(JSON.parse(x)); });
let ending = false;
child.on('exit', (c, s) => { if (!ending || c) { console.log(`FAIL it ended: ${s || c}\n${err}`); process.exit(1); } });
const ask = (op, o = {}) => new Promise((ok) => { waits.push(ok); child.stdin.write(`${JSON.stringify({ op, ...o })}\n`); });

let x = Number(seed) * 7919 + 17;
const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
const pick = (l) => l[rnd(l.length)];

// ---- names ----

const BITS = ['a', 'B', 'photo', '.', '..', '...', ' ', '  ', '/', '\\', ':', 'C:', '*', '?', '"', '<', '>', '|', '\n', '\x00', '\x1f', '\x7f', 'con', 'CON', 'nul', 'Aux', 'com1', 'LPT9', 'com0', 'com', '.txt', '.tar.gz', '.jpeg', 'é', 'É', 'Ñ', 'ß', 'Ω', 'Я', 'Ё', 'ğ', 'Ğ', '漢字', '😀', '\u00a0', '\u2028', '\ufeff', '\u3000', '\u202e', '-', '_', '$', '%2e%2e', '~', 'x'.repeat(60), '漢'.repeat(70), '😀'.repeat(60), `.${'e'.repeat(18)}`, `.${'e'.repeat(21)}`, '1', '(1)'];
const HARD = ['', '/', '//', '\\', '..', '../..', '../../etc/passwd', '..\\..\\x', 'C:\\Windows\\x.dll', 'C:x', 'C:', '\\\\srv\\share\\x', '//srv/share/x', '/etc/passwd', 'a/../b', 'a/./b', 'a//b', 'a/', '/a', 'a/b/c.txt', 'con', 'CON.txt', 'con.', 'con..txt', 'nul.tar.gz', 'aux/x', 'x/aux', 'com1.', 'com10', 'lpt0', 'conin', '. .', '...', '.bashrc', '..a', 'a.', 'a. ', ' a', '.', 'file', `${'d/'.repeat(31)}x`, `${'d/'.repeat(32)}x`, 'x'.repeat(4000), 'x'.repeat(4001), `${'é'.repeat(4000)}`, `${'😀'.repeat(2000)}`, `${'😀'.repeat(2001)}`, 'a:b', 'x.txt:stream', 'x.', 'x .txt', '😀'];
// Windows takes these for its own names too; today's doesn't know.
const OURS = ['com¹', 'COM².txt', 'lpt³', 'con .txt', 'nul  .x.y', 'CONIN$', 'conout$.txt', 'com1 .log'];
const own = (s) => /^(con|prn|aux|nul|com\d|lpt\d|com[¹²³]|lpt[¹²³]|conin\$|conout\$)[. ]*(\.[^]*)?$/i.test(s) && !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s);
const lowerKnown = (s) => s.toLowerCase();

async function names() {
  const l = HARD.concat(Array.from({ length: 12000 }, () => Array.from({ length: 1 + rnd(6) }, () => pick(BITS)).join('')));
  const macRel = (s) => s.split('/').filter(Boolean).map(MAC.cleanName);
  const rel = (fn, s) => { const o = fn(s); return o === null ? [] : o.split('/'); };
  let bad = 0, skipped = 0;
  for (let k = 0; k < l.length; k += 200) {
    const some = l.slice(k, k + 200), got = await ask('names', { l: some });
    some.forEach((s, i) => {
      const want = [LIN.safeName(s), WIN.safeName(s), MAC.cleanName(s), R.capName(s), rel(LIN.safeRel, s), rel(WIN.safeRel, s), macRel(s),
        path.posix.basename(s), path.win32.basename(s), path.posix.dirname(s), path.win32.dirname(s), path.posix.extname(s), path.posix.isAbsolute(s), path.win32.isAbsolute(s), lowerKnown(s)];
      const g = got[i];
      if (/^[\\/]{2}/.test(s)) want[9] = g[9], want[10] = g[10]; // a share's folder: only asked of what we made ourselves
      if (/[\\/]/.test(s)) want[3] = g[3]; // only names come to it
      want.forEach((w, n) => {
        if (JSON.stringify(w) === JSON.stringify(g[n])) return;
        const one = [].concat(w), two = [].concat(g[n]);
        if (n <= 6 && one.length === two.length && one.every((a, j) => a === two[j] || (two[j].startsWith('_') && (own(a) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(a))) /* "con  ." gets through today's */)) return skipped++;
        if (bad++ < 12) console.log(`FAIL name ${JSON.stringify(s).slice(0, 120)}, ${n}: js ${JSON.stringify(w).slice(0, 160)}, now ${JSON.stringify(g[n]).slice(0, 160)}`);
      });
      // Whatever today's does: never out of the folder, never one of Windows' names.
      for (const [n, y] of [...g.slice(0, 3), ...g[4], ...g[5], ...g[6]].entries()) {
        if (!y || y === '.' || y === '..' || /[/\\:\x00-\x1f]/.test(y) || Buffer.byteLength(y) > 201 || /^(con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³]|conin\$|conout\$) *(\.|$)/i.test(y)) if (bad++ < 12) console.log(`FAIL not safe, ${n}: ${JSON.stringify(s).slice(0, 100)} -> ${JSON.stringify(y).slice(0, 100)}`);
      }
    });
  }
  for (const g of await ask('names', { l: OURS })) if (!g.slice(0, 3).every((n) => n.startsWith('_'))) { bad++; console.log(`FAIL Windows' own: ${JSON.stringify(g.slice(0, 3))}`); }
  console.log(`names: ${l.length} ${bad ? `with ${bad} wrong` : 'the same'}, ${skipped} more of Windows’ own kept off`);
  return bad;
}

// ---- places ----

const dirs = { js: path.join(base, 'jsc'), cpp: path.join(base, 'cpp') };
const shown = (v, d) => JSON.parse(JSON.stringify(v === undefined ? null : v).split(JSON.stringify(d).slice(1, -1)).join('<d>').replace(/\b[0-9a-f]{32}\b(?=\.(log\.)?macshare)/g, '<r>'));
function inside(d) { // everything there: what it is, its size, what's in it
  const o = {};
  const walk = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const q = path.join(p, e.name), name = path.relative(d, q).replace(/\\/g, '/').replace(/[0-9a-f]{32}(?=\.(log\.)?macshare)/, '<r>');
      if (e.isDirectory()) { o[name] = 'folder'; walk(q); } else if (e.isSymbolicLink()) (o[name] = o[name] || []).push('link');
      else if (e.name === 'partials.json') { const j = JSON.parse(fs.readFileSync(q, 'utf8')); for (const x1 of j.parts) if ('ino' in x1) x1.ino = !!x1.ino; o[name] = shown(j, d); } else {
        const st = fs.statSync(q), b = st.size < 4 * MB ? fs.readFileSync(q, 'latin1') : '';
        (o[name] = o[name] || []).push([st.size, /log\.macshare/.test(e.name) ? b.split('\n').map((s) => (s[0] === '{' ? shown(JSON.parse(s), d) : s)) : b.slice(0, 200)]);
      }
    }
  };
  walk(d);
  const text = (v) => JSON.stringify(v);
  for (const l of Object.values(o)) if (Array.isArray(l)) l.sort((a, b) => (text(a) < text(b) ? -1 : 1)); // two parts of the same name
  return o;
}
const fresh = () => { for (const d of Object.values(dirs)) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); } };
let bad = 0;
function check(what, a, b) {
  try { assert.deepStrictEqual(shown(b, dirs.cpp), shown(a, dirs.js)); assert.deepStrictEqual(inside(dirs.cpp), inside(dirs.js)); return true; } catch (e) { bad++; console.log(`FAIL ${what}: ${String(e.message).slice(0, 1800)}`); return false; }
}
const code = (fn) => { try { fn(); return ''; } catch (e) { return e.code === 'EEXIST' ? 'alread' : `${e.code}: `.slice(0, 6); } }; // alread: places' words for it, "already there"

async function places() {
  fresh();
  const both = (fn) => { for (const d of Object.values(dirs)) fn(d); };
  const at = (d, ...l) => path.join(d, ...l);
  both((d) => {
    for (const n of ['a.txt', 'a 2.txt', 'b', '.hid', 'x.tar.gz', 'd/in.txt', 't1', 't2', 't3', 'old.part', 'old.macshare-part', 'new.macshare-part', 'kept.macshare-part']) { fs.mkdirSync(path.dirname(at(d, n)), { recursive: true }); fs.writeFileSync(at(d, n), `<${n}>`); }
    fs.mkdirSync(at(d, 'dir.macshare-part'));
    if (!win) { fs.symlinkSync('nowhere', at(d, 'dangling')); fs.symlinkSync('a.txt', at(d, 'link.macshare-part')); fs.symlinkSync('d', at(d, 'dlink')); }
  });
  let n = 0;
  for (const name of ['a.txt', 'a', 'b', '.hid', 'x.tar.gz', 'new.txt', 'dangling', 'd', 'A.TXT']) for (const fold of [false, true]) for (const r of [[], ['b 2', 'NEW.txt'], ['new.txt', 'new 2.txt', 'a 3.txt']]) {
    const got = await ask('unique', { p: dirs.cpp, name, fold, reserved: r.map((q) => at(dirs.cpp, q)) });
    check(`unique ${name}`, R.uniquePath(dirs.js, name, new Set(r.map((q) => (fold ? at(dirs.js, q).toLowerCase() : at(dirs.js, q)))), fold), got), n++;
  }
  const seen = new Set();
  for (const rel of [['d', 'in.txt'], ['d', 'in.txt'], ['q', 'a_.txt'], ['q', 'a_.txt'], ['q', 'A_.txt'], ['q', 'a_ 2.txt']]) check(`inBatch ${rel}`, R.batchPath(dirs.js, rel, seen, true), await ask('inBatch', { p: dirs.cpp, rest: rel, fold: true })), n++;
  for (const [a, b] of [['t1', 'a.txt'], ['t1', 'dangling'], ['t1', 'moved'], ['t2', 'd'], ['t2', 'no/where'], ['gone', 'x']]) {
    if (win && b === 'dangling') continue;
    check(`place ${a} ${b}`, code(() => R.placeFile(at(dirs.js, a), at(dirs.js, b))), await ask('place', { p: at(dirs.cpp, a), to: at(dirs.cpp, b) })), n++;
  }
  // Another disk: a copy, and the first one goes.
  const shm = '/dev/shm';
  if (process.platform === 'linux' && fs.existsSync(shm) && fs.statSync(shm).dev !== fs.statSync(base).dev) {
    const far = path.join(shm, `tdkeep-${process.pid}`), b = crypto.randomBytes(3 * MB + 5);
    fs.writeFileSync(far, b);
    assert.strictEqual(await ask('place', { p: far, to: at(dirs.cpp, 'a.txt') }), 'alread');
    assert.strictEqual(await ask('place', { p: far, to: at(dirs.cpp, 'far') }), '');
    assert.ok(!fs.existsSync(far) && fs.readFileSync(at(dirs.cpp, 'far')).equals(b));
    fs.rmSync(at(dirs.cpp, 'far'));
    n += 2;
  }
  both((d) => { for (const f of ['old.part', 'old.macshare-part', 'kept.macshare-part']) fs.utimesSync(at(d, f), 1000, 1000); });
  const now = Date.now();
  for (const plain of [false, true]) check('sweep', R.sweepParts(dirs.js, { plainPart: plain, now, keep: new Set([at(dirs.js, 'kept.macshare-part')]) }), await ask('sweep', { p: dirs.cpp, plain, now, keep: [at(dirs.cpp, 'kept.macshare-part')] })), n++;
  check('sweep nothing', R.sweepParts(at(dirs.js, 'no')), await ask('sweep', { p: at(dirs.cpp, 'no'), plain: false, now })), n++;
  require(path.join(ROOT, 'shared/atomicfile.js')).write(at(dirs.js, 'b'), 'héllo');
  check('write', '', await ask('write', { p: at(dirs.cpp, 'b'), text: 'héllo' })), n++;
  for (const chosen of ['', 'd', at(dirs.cpp, 'd'), at(dirs.cpp, 'a.txt'), at(dirs.cpp, 'gone')]) {
    const want = R.receivedDir({ files: { receivedFolder: chosen } }, 'down');
    assert.deepStrictEqual(await ask('received', { chosen }), [want, want]);
    assert.deepStrictEqual(await ask('received', { chosen, redirect: at(dirs.cpp, 'd'), until: 2000 }), [at(dirs.cpp, 'd'), want]);
    n += 2;
  }
  for (let k = 0; k < 400; k++) {
    const size = pick([0, 1, 8 * MB, 8 * MB + 1, 20 * MB, 9e9, 5e12]), bit = () => pick([rnd(6), rnd(6), rnd(40), -1, 1.5, 'x', null]);
    const ranges = pick([null, 'x', {}, Array.from({ length: rnd(4) }, () => pick([[bit(), bit()], [rnd(3), 3 + rnd(4)], [rnd(9)], 5])), [[0, 0], [1, 2], [4, 4]]]);
    const why = pick(['ENOSPC: no space', 'write EDQUOT', 'EIO: x', 'ECONNRESET: x', 'EPIPE: x', 'ETIMEDOUT: x', 'EHOSTDOWN: x', 'ENETUNREACH: x', 'E: x', 'EX', 'stopped', 'EACCES: a', '', 'eio: x', 'E1: x']);
    const root = pick(['', 'r', 'é']), rel = pick(['', 'a/b', 'é/😀']);
    const got = await ask('small', { size, ranges, why, root, rel });
    try { assert.deepStrictEqual(got, [Q.fileId(root, rel), Q.unpack(ranges, size), Q.whyFailed(why), Q.big(size)]); n++; } catch (e) { bad++; console.log(`FAIL small ${JSON.stringify([size, ranges, why])}: ${e.message.slice(0, 500)}`); }
  }
  console.log(`places: ${n} the same`);
}

// ---- half-received files ----

async function script(k) {
  fresh();
  const steps = [];
  let clock = 1e12, room = Infinity, js = null, n = 0;
  const parts = new Map(), moves = new Map(), was = new Map();
  const start = async () => {
    parts.clear(); moves.clear();
    if (js) js.save();
    js = new Q.Partials({ file: path.join(dirs.js, 'partials.json'), now: () => clock, room: () => room });
    await ask('start', { p: path.join(dirs.cpp, 'partials.json') });
  };
  const view = (p) => (p ? [p.tmp, p.held, p.accept, p.need] : null);
  await ask('clock', { at: clock });
  await ask('room', { free: -1 });
  await start();
  const IDS = ['a', 'b', 'c', 'd'].map((c) => c.repeat(32)), FROM = ['PC', 'Mäc'];
  const put = (d, f) => path.join(d, f);
  for (let step = 0; step < 45; step++) {
    const id = pick(IDS), from = pick(FROM), key = `${from}|${id}`, size = pick([9 * MB, 9 * MB, 20 * MB + 1, 9 * MB + 5]), rs = { id, m: rnd(8) ? 5 : 6 }, final = pick(['one.bin', 'sub/two é.bin', 'three']);
    const on = [...parts].filter(([, p]) => p), one = on.length ? pick(on) : null;
    let what, a, b;
    const op = rnd(20);
    if (op < 6) {
      what = `offer ${key} ${size} ${rs.m} ${final}`;
      const r = rnd(12) ? rs : pick([null, {}, { id: 'no', m: 5 }, { id, m: 'x' }, { id }]), s = rnd(12) ? size : 8 * MB;
      if (js.busy.has(key)) { a = js.offer(from, r, s, { final: put(dirs.js, final), name: path.basename(final), root: 'r' }); b = await ask('offer', { id: 'other', from, rs: r, size: s, final: put(dirs.cpp, final), name: path.basename(final), root: 'r' }); assert.ok(!a); } else {
        for (const d of Object.values(dirs)) fs.mkdirSync(path.dirname(put(d, final)), { recursive: true });
        const p = js.offer(from, r, s, { final: put(dirs.js, final), name: path.basename(final), root: `r${rnd(2)}` });
        const root = p ? p.e.root : 'r';
        b = await ask('offer', { id: key, from, rs: r, size: s, final: put(dirs.cpp, final), name: path.basename(final), root });
        if (p) parts.set(key, p);
        a = view(p);
        // C++ has no `opened`: what's taken of the disk is the same either way.
      }
    } else if (op < 9 && one) {
      what = `open ${one[0]}`;
      const o = one[1].open(), g = await ask('open', { id: one[0] });
      a = o && [o.path, { ...o.rs, have: o.rs.have.sort((q, w) => q[0] - w[0]) }]; b = g;
      if (o && g) { // some segments come, as the engine notes them; sometimes the app dies in the middle of a line
        was.set(one[0], [o.path, g[0]]);
        const { size: s } = one[1].e, m = segCount(s), lines = Array.from({ length: rnd(m + 1) }, () => { const i = rnd(m + 1); return `${i} ${crypto.createHash('sha256').update(`${i}`).digest('hex')}\n`; }).join('') + pick(['', '', '', '1 ab', 'junk\n', '99999 \n', 'x 0\n', '0\n', '1  \n', '000001 x\n', `${'0'.repeat(6)} ${'a'.repeat(64)}\n`]);
        fs.appendFileSync(o.rs.log, lines); fs.appendFileSync(g[1].log, lines);
      }
    } else if (op === 9 && one && one[1].opened) { what = `bad ${one[0]}`; const l = [rnd(3), rnd(3)].slice(rnd(3)); one[1].bad(l); await ask('bad', { id: one[0], l }); } else if (op === 10 && one) {
      what = `keep ${one[0]}`; one[1].keep(); await ask('keep', { id: one[0] }); parts.delete(one[0]);
    } else if (op === 11 && one) { what = `discard ${one[0]}`; one[1].discard(); await ask('discard', { id: one[0] }); parts.delete(one[0]); } else if (op === 12 && one && was.has(one[0]) && js.parts.has(one[0]) && fs.existsSync(one[1].tmp)) {
      // To its place; now and then the app ends before that's noted.
      const [pj, pc] = [one[1].tmp, was.get(one[0])[1]], fj = one[1].e.final, fc = fj.replace(dirs.js, dirs.cpp), crash = !rnd(3);
      what = `place ${one[0]} crash ${crash}`;
      a = code(() => R.placeFile(pj, fj)); b = await ask('place', { p: pc, to: fc });
      if (!a && !crash) { one[1].placing = true; one[1].done(fj); await ask('done', { id: one[0], final: fc }); parts.delete(one[0]); } else if (crash) { one[1].keep(); await ask('keep', { id: one[0] }); parts.delete(one[0]); }
    } else if (op === 13) { what = `whole ${key}`; const r = pick([rs, rs, null, { id }]); a = js.whole(from, r, size); b = await ask('whole', { from, rs: r, size }); } else if (op === 14) {
      what = 'small';
      const f = pick(['one.bin', 'none', 'tiny']); for (const d of Object.values(dirs)) if (f === 'tiny') fs.writeFileSync(put(d, f), 'tiny');
      js.arrived(from, rs, 4, put(dirs.js, f)); await ask('arrived', { from, rs, size: 4, final: put(dirs.cpp, f) }); a = js.whole(from, rs, 4); b = await ask('whole', { from, rs, size: 4 });
    } else if (op === 15) {
      what = 'time goes';
      clock += pick([1000, 3600000, 86400001, 5 * 86400000]); await ask('clock', { at: clock }); js.prune(); await ask('prune');
    } else if (op === 16) {
      what = 'batches';
      const root = `r${rnd(3)}`, q = rnd(4);
      if (!q) { js.dropBatch(from, root); await ask('dropBatch', { from, root }); } else if (q === 1) { js.forget(from, root); await ask('forget', { from, root }); } else {
        const more = { state: 'waiting', error: '', live: !!rnd(2), moved: rnd(100), filesDone: rnd(5) }, old = js.batch(from, root), was2 = old || { tops: new Map(), placed: [] }, t = `t${step}`;
        was2.tops.set(t, `${t} 2`); was2.placed.push(`${t} 2`);
        const all = old ? more : { ...more, name: 'n', ctl: true, files: 3, bytes: 9, peerName: 'P' };
        js.keepBatch(from, root, { ...all, dir: dirs.js, tops: was2.tops, placed: was2.placed });
        await ask('keepBatch', { from, root, b: { ...(old ? {} : { ...all, dir: dirs.cpp }), ...more, tops: [[t, `${t} 2`]] } });
      }
    } else if (op === 17) {
      what = 'start again';
      await start();
      await ask('save');
    } else if (op === 18) {
      what = 'room';
      room = pick([Infinity, 0, 70 * MB, 1e12]); await ask('room', { free: room === Infinity ? -1 : room });
      const need = pick([0, 5 * MB, 100 * MB]); a = js.fits(dirs.js, need, key); b = await ask('fits', { p: dirs.cpp, need, but: key });
    } else { // someone else changes them
      what = 'spoilt';
      const l = [...js.parts.values()].filter((e) => !e.done && fs.existsSync(e.part)), e = l.length && pick(l), g = e && was.get(`${e.from}|${e.id}`), how = rnd(4);
      if (e && g && g[0] === e.part) for (const p of [e.part, g[1]]) { const log = p.replace(/\.macshare-part$/, '.log.macshare-part'); if (how === 0) fs.rmSync(p); else if (how === 1) fs.truncateSync(p, 77); else if (how === 2 && !win) { fs.rmSync(p); fs.symlinkSync(path.join(path.dirname(p), 'aim'), p); } else fs.writeFileSync(log, '{"id":1}\n'); }
      what += ` ${how}`;
    }
    js.save(); await ask('save');
    steps.push(what);
    n++;
    a = [a === undefined ? null : a, [...js.paths].sort(), [...js.batches.values()].map((q) => [q.from, q.root, q.dir, q.tops.size, q.placed, q.name, q.state, q.error, q.filesDone, q.moved, !!q.live, q.at]), !!js.moving(from, rs)];
    b = [b === undefined ? null : b, (await ask('paths')).sort(), await ask('batches'), await ask('moving', { from, rs })];
    if (!check(`script ${k}, ${steps.slice(-6).join('; ')}`, a, b)) break;
    if (!rnd(5) && !js.moves.has(key)) { moves.set(key, js.move(from, rs)); await ask('move', { id: key, from, rs }); } else if (moves.has(key)) { moves.get(key)(); await ask('moved', { id: key }); moves.delete(key); }
  }
  return n;
}

(async () => {
  bad += await names();
  await places();
  let n = 0;
  for (let k = 0; k < Number(scripts) && bad < 5; k++) { x = (Number(seed) + k) * 7919 + 17; n += await script(Number(seed) + k); }
  console.log(`half-received files: ${scripts} scripts from seed ${seed}, ${n} steps ${bad ? `with ${bad} wrong` : 'the same'}`);
  ending = true;
  child.stdin.end();
  child.on('exit', () => process.exit(bad ? 1 : 0));
})().catch((e) => { console.log(`FAIL ${e.stack}\n${err}`); process.exit(1); });
