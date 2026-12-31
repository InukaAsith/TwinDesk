// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What waits to go and the Files page's list (outbox.cpp) against shared/outbox.js and the TransferQueue of
// shared/transfers.js: random scripts of sending, going away, pausing, moving, ending and starting again (from the file that
// either of them wrote), with three devices. After every step both lists have to be the same.
// node engine/test/outbox.js <program> [scripts] [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const shared = path.join(__dirname, '../../../shared');
const [program, scripts = 100, seed = Date.now() % 1000000] = process.argv.slice(2);
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tdoutbox-')));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const { Outbox } = require(path.join(shared, 'outbox.js'));
const { Transfers, TransferQueue } = require(path.join(shared, 'transfers.js'));
const { Partials } = require(path.join(shared, 'partials.js'));

const child = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', ending = false;
const waits = [];
child.stdout.setEncoding('utf8').on('data', (b) => { const l = (rest + b).split('\n'); rest = l.pop(); for (const s of l) waits.shift()(JSON.parse(s)); });
child.on('exit', (c, s) => { if (!ending || c) { console.log(`FAIL it ended: ${s || c}`); process.exit(1); } });
const ask = (op, o = {}) => new Promise((ok) => { waits.push(ok); child.stdin.write(`${JSON.stringify({ op, ...o })}\n`); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

let x = 0;
const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
const pick = (l) => l[rnd(l.length)];

const T0 = 1700000000000;
let clock = T0, set = {}, up = new Map(), selected = '', n = {}, said = [], box, tx, partials, queue;
const now = () => clock;
const peer = (d) => { const id = d || selected; return up.has(id) ? { id, name: up.get(id) } : null; };
let forId = '', later = false, resumed = false;
const at = (id, fn) => { const was = forId; forId = id; try { return fn(); } finally { forId = was; } }; // MeshOutbox's with()
const look = (p) => { try { const s = fs.lstatSync(p); return s.isFile() ? s : null; } catch (_) { return null; } };
function send(e) {
  const to = peer(forId);
  if (!to || set.busy || later) return false;
  const list = (e.list || e.paths.map((p) => ({ path: p, rel: path.basename(p) }))).filter((f) => look(f.path)).map((f) => ({ ...f, size: look(f.path).size }));
  if (!list.length) return false;
  const batch = `${to.id}${n[to.id] = (n[to.id] || 0) + 1}`; // devices don't wait for each other
  const b = box.began(batch, { list, cont: e.cont, name: e.name, peer: to });
  tx.start(batch, { dir: 'out', kind: 'send', peer: to.id, peerName: to.name, name: b.name, root: b.cont || batch, files: b.files, bytes: b.bytes, filesDone: b.doneFiles, bytesDone: b.doneBytes });
  said.push(['send', batch, to.id]);
  return true;
}
function start(file) {
  if (tx) clearTimeout(tx.timer);
  partials = new Partials({ now });
  tx = new Transfers({ now });
  box = new Outbox({ file, now, hours: () => set.hours, paired: () => (set.paired ? { id: 'P', name: 'Paired' } : null), peer: () => peer(forId), send });
  const say = (what) => (a, b = '') => { said.push([what, a || '', b]); };
  queue = new TransferQueue({
    tx, partials, show: say('show'), open: say('open'),
    drop: { outbox: box, pause: (b, why = 'paused') => say('pause')(b, why), cancelBatch: say('cancel'), reorder: say('reorder'), abandon: say('abandon'), resume: (id) => resume(id) },
    recv: () => ['A', 'B'].map((d) => ({ from: () => d, connected: () => up.has(d), ctl: (r, op) => say('ctl')(d, r + op), cancelIn: (r) => say('cancelIn')(d, r) })),
  });
}
const flushAll = () => { for (const d of [...up.keys()].sort()) at(d, () => box.flush()); };
function resume(id) { if (box.resume(id)) { if (later) resumed = true; else flushAll(); } }

function shown(s) { // ids are random
  const ids = new Map();
  const r = JSON.parse(JSON.stringify(s), (k, v) => (typeof v === 'string' ? v.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (u) => { if (!ids.has(u)) ids.set(u, `#${ids.size}`); return ids.get(u); }) : v));
  r.said = r.said.map((s) => s.join()).sort();
  for (const q of r.queue) { delete q.path; delete q.speed; q.at = q.state === 'done' || q.id[0] === 'b' || (q.dir === 'in') ? 0 : q.at; q.now = q.now.length; q.can.sort(); }
  return r;
}
const mine = () => ({ said, view: box.view, queue: queue.view, last: box.last ? [box.last.id, box.last.name] : ['', ''] });
const file = (side) => path.join(dir, `${side}.json`);
function stored(side) {
  let j;
  try { j = JSON.parse(fs.readFileSync(file(side), 'utf8')); } catch (_) { return null; }
  const e = (l) => (l || []).map((o) => ({ doneFiles: 0, doneBytes: 0, files: 0, bytes: 0, cont: '', error: '', ...o, id: '' })).sort((a, b) => a.order - b.order);
  let arrived = '';
  try { arrived = fs.readFileSync(`${file(side)}.arrived`, 'utf8'); } catch (_) { /* none */ }
  const all = [...e(j.entries), ...e(j.going)].map((o) => o.order).sort((a, b) => a - b); // today's skips numbers
  const at = (l) => l.map((o) => ({ ...o, order: all.indexOf(o.order) }));
  return { entries: at(e(j.entries)), going: at(e(j.going)), last: j.last || null, arrived };
}

async function same(what) {
  let a, b, err;
  for (const end = Date.now() + 3000; ;) {
    a = shown({ ...mine(), looking: 0 }); b = shown(await ask('state')); err = null;
    try { assert.deepStrictEqual(b, a); break; } catch (e) { err = e; }
    if (Date.now() > end) break;
    await sleep(2);
  }
  if (err) { console.log(`FAIL ${what}: ${err.message.slice(0, 3000)}`); process.exit(1); }
}

(async () => {
  let steps = 0;
  for (let k = 0; k < Number(scripts); k++) {
    x = (Number(seed) + k) * 7919 + 3;
    await ask('stop');
    if (box) { while (box.arrivals.busy) await sleep(1); box.arrivals.clear(); }
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true });
    const names = [];
    for (let i = 0; i < 12; i++) { names.push(path.join(dir, `f${i}.txt`)); fs.writeFileSync(names[i], 'x'.repeat(i * 7)); }
    clock = T0; set = { hours: 24 }; up = new Map(); selected = ''; n = {}; said = [];
    const both = async (op, o, fn) => { fn(); return ask(op, o); };
    for (const [a, v] of [['hours', 24], ['paired', false], ['busy', false]]) await ask('set', { k: a, v });
    await ask('reset');
    await ask('select', { id: '' });
    await ask('clock', { at: clock });
    start(file('js')); await ask('start', { file: file('cpp') });
    for (let s = 0; s < 45; s++) {
      clock += pick([10, 1000, 60000, 3600000, rnd(20) ? 5 : 90000000]);
      await ask('clock', { at: clock });
      const op = rnd(18), d = pick(['A', 'B', 'C']), going = [...box.going.keys()], batch = pick(going.length ? going : ['no']);
      let what = '';
      if (op < 3) { const paths = Array.from({ length: 1 + rnd(4) }, () => pick(names)).filter((p, i, l) => l.indexOf(p) === i); const id = rnd(2) ? d : ''; what = `add ${paths.map((p) => path.basename(p))} ${id}`; await both('add', { paths, id }, () => { said.push(['add', at(id, () => box.add(paths)) || '', '']); }); } else if (op < 6) { what = `up ${d}`; const name = pick(['One', 'Twoé']); await both('up', { id: d, name }, () => { up.set(d, name); at(d, () => box.connected()); }); } else if (op === 6) { what = `down ${d}`; await both('down', { id: d }, () => up.delete(d)); } else if (op === 7) { selected = pick(['', d]); what = `select ${selected}`; await ask('select', { id: selected }); } else if (op < 11 && going.length) {
        const e = box.going.get(batch), rests = e.list.filter(() => rnd(3)), why = pick(['paused', 'stopped', 'cut', 'failed']), was = e.cont || batch, error = why === 'failed' ? 'boom' : undefined;
        if (rnd(2)) for (const f of e.list) if (!rests.includes(f)) await both('arrived', { batch, rel: f.rel }, () => box.arrived(batch, f.rel));
        what = `keep ${batch} ${why} ${rests.length}`;
        await both('keep', { batch, list: rests, why, cont: was, name: 'n', error }, () => { tx.stop(batch); box.keep(rests, { why, cont: was, name: 'n', batch, error }); });
      } else if (op === 11 && going.length) { what = `ended ${batch}`; const p = pick(['', '/there']); await both('ended', { batch, path: p }, () => { box.ended(batch); tx.finish(batch, 'done', { path: p }); }); } else if (op === 12) {
        const list = [{ path: names[1], rel: 'q/1', size: 5 }], why = pick(['cut', 'paused']), to = pick(['', 'B']);
        what = `keep ${why} ${to}`;
        await both('keep', { list, why, cont: 'z', name: '', peer: to }, () => box.keep(list, { why, cont: 'z', name: '', peer: to ? { id: to, name: to } : null }));
      } else if (op === 13) { const [a, v] = pick([['hours', 0], ['hours', 24], ['hours', 'x'], ['paired', true], ['paired', false], ['busy', true], ['busy', false], ['busy', false]]); what = `${a} ${v}`; await both('set', { k: a, v }, () => { set[a] = v; }); } else if (op === 14) { const f = pick(names); what = 'a file goes or comes'; if (fs.existsSync(f)) fs.rmSync(f); else fs.writeFileSync(f, 'abc'); } else if (op === 15) {
        const id = `r${rnd(3)}`, ctl = !!rnd(2), live = !!rnd(2), kind = pick(['send', 'backup', 'paste']);
        what = `in ${id} ${live} ${kind}`;
        await both('in', { id, ctl, live, kind, name: 'In' }, () => {
          partials.keepBatch('A', id, { dir: 'd', tops: new Map(), placed: [], name: 'In', peerName: 'Aé', ctl, files: 3, bytes: 99, moved: 7, live });
          if (live) tx.start(`in|${id}`, { dir: 'in', kind, peer: 'A', peerName: 'Aé', name: 'in', root: id, ctl, files: 1, bytes: 5 }); else tx.stop(`in|${id}`);
        });
      } else if (op === 16) { // it starts again, from its own file or from the other's
        const swap = !!rnd(2);
        what = `again ${swap ? 'with the other’s file' : ''}`;
        while (box.arrivals.busy) await sleep(1);
        box.arrivals.flush();
        await same('before the end');
        await ask('stop');
        assert.deepStrictEqual(stored('cpp'), stored('js'), `${Number(seed) + k}: the files`);
        if (swap) for (const e of ['', '.arrived']) { const p = file('js') + e, q = file('cpp') + e; if (fs.existsSync(p)) { fs.renameSync(p, `${p}.t`); fs.renameSync(q, p); fs.renameSync(`${p}.t`, q); } }
        start(file('js')); await ask('start', { file: file('cpp') });
      }
      if (!what || !rnd(3)) {
        await same(`${Number(seed) + k}, ${what}`); // what it's about is looked at on a thread
        const len = queue.view.length, i = len ? rnd(len) : -1;
        let act = pick(['up', 'down', 'top', 'pause', 'stop', 'resume', 'resume', 'cancel', 'remove', 'open', 'show', ...(rnd(4) ? [] : ['pauseAll', 'resumeAll', 'cancelAll', 'clear'])]);
        if (act === 'resumeAll' && box.entries.some((e) => e.state === 'waiting')) act = 'pauseAll'; // which of them goes first is chance then
        what += `; ${act} ${i}`;
        const e = i >= 0 ? queue.view[i].id : '';
        await both('act', { what: act, n: i }, () => {
          later = act === 'resumeAll'; // the C++ has looked at none of them by the time all are resumed
          queue.act(act, e);
          if (later) { later = false; if (resumed) flushAll(); resumed = false; }
        });
      }
      steps++;
      await same(`${Number(seed) + k}, ${what}`);

    }
  }
  console.log(`outbox: ${scripts} scripts from seed ${seed}, ${steps} steps the same`);
  ending = true;
  child.stdin.end();
  child.on('exit', () => process.exit(0));
})().catch((e) => { console.log(`FAIL ${String(e.stack).slice(0, 3000)}`); process.exit(1); });
