// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The queue of what's sent: shared/outbox.js and outbox.cpp do the same with random orders, restarts and hours that pass.
//   node test/outbox.js <outbox-test> [scripts] [seed]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const [exe, scripts = 200, first = Date.now() % 1e6] = process.argv.slice(2);
let ids = 0;
crypto.randomUUID = () => `id${++ids}`;
const { Outbox } = require('../../../shared/outbox.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-'));
const c = cp.spawn(exe, { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = require('readline').createInterface({ input: c.stdout })[Symbol.asyncIterator]();
const real = [];
for (let i = 0; i < 12; i++) { const f = path.join(dir, `f${i}`).replace(/\\/g, '/'); fs.writeFileSync(f, ''); real.push(f); }

(async () => {
  let steps = 0;
  for (let s = 0; s < Number(scripts); s++) {
    let seed = Number(first) + s;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; }, pick = (l) => l[rnd(l.length)];
    let t = 1.8e12, hours = 24, peer = null, can = true, batches = 0, went = [], timers = [], box;
    ids = 0;
    const file = path.join(dir, `${s}-js.json`), mine = path.join(dir, `${s}-cpp.json`), log = [];
    // The lines of what arrived are written a second later: by the test's clock, and at once.
    const make = () => {
      box = new Outbox({ file, hours: () => hours, now: () => t, peer: () => peer,
        send: (e) => { if (!can) return false; if (e.paths && !box.taking) return false; const batch = `b${++batches}`; went.push(batch); const list = e.list || e.paths.map((p) => ({ path: p, rel: p.split('/').pop(), size: 7 })); box.began(batch, { list, cont: e.cont, name: e.name }); return true; } });
      timers = [];
      const { began } = Outbox.prototype; // for one that waited it takes an id and a place it doesn't use
      box.began = (...a) => { const was = [ids, box.order], taking = box.taking, e = began.apply(box, a); if (taking) [ids, box.order] = was; return e; };
      box.arrivals.add = function (batch, rel) { this.lines.push([batch, rel]); if (!timers.length) timers.push(t + 1000); };
      box.arrivals.clear = function () { this.lines = []; timers = []; this._rm(); };
    };
    const pass = () => { if (timers.length && timers[0] <= t) { timers = []; box.arrivals.any = true; box.arrivals.flush(); } };
    make();
    const list = () => { const n = 1 + rnd(5), at = rnd(8); return real.slice(at, at + n).map((p) => ({ path: p, rel: `d/${p.split('/').pop()}`, size: 1 + rnd(1000) })); };
    const order = async (o, fn) => {
      went = [];
      if (o.t) { t = o.t; pass(); }
      const r = fn ? fn() : undefined;
      const view = box.view;
      const js = [r === undefined ? null : r, box.all.map((e) => [e.id, e.state, e.name, e.cont || '', e.peer, e.peerName, e.error || '', e.batch || '', e.at, (e.list || []).map((f) => f.rel), (e.paths || []).length, e.files || 0, e.bytes || 0, e.doneFiles || 0, e.doneBytes || 0, e.order]), view, went, box.last ? box.last.id : ''];
      log.push(JSON.stringify(o)), c.stdin.write(`${JSON.stringify(o)}\n`), steps++;
      const cpp = JSON.parse((await lines.next()).value);
      if (JSON.stringify(js) !== JSON.stringify(cpp)) {
        console.log(`FAIL seed ${Number(first) + s}, after\n${log.slice(-12).join('\n')}\njs  ${JSON.stringify(js)}\ncpp ${JSON.stringify(cpp)}`);
        process.exit(1);
      }
    };
    await order({ op: 'start', file: mine, t });
    for (let k = 0; k < 60; k++) {
      const all = box.all, some = all.length ? pick(all) : null, going = [...box.going.values()], g = going.length ? pick(going) : null;
      const at = t + pick([10, 400, 1100, 60000, 3600000, 3600000 * 9]);
      switch (rnd(15)) {
        case 0: { const to = pick([null, 'A', 'A', 'B']); await order({ op: 'peer', to, t: at }, () => { peer = to && { id: to, name: `N${to}` }; if (peer) box.connected(); }); break; }
        case 1: await order({ op: 'hours', n: hours = pick([0, 1, 24, 24, 24, 168]), t: at }); break;
        case 2: await order({ op: 'can', on: can = rnd(3) > 0 }); break;
        // Connected, it goes at once and isn't kept: the sender's part (sending.cpp). Here it's what waits.
        case 3: case 4: { const paths = list().map((f) => f.path); await order({ op: 'wait', paths, t: at }, () => box.add(paths) === 'queued'); break; }
        case 5: case 6: { if (!peer) break; const l = list(), batch = `n${k}`, name = pick(['', 'Photos']); await order({ op: 'began', batch, list: l, name, t: at }, () => { box.began(batch, { list: l, name }); }); break; }
        case 7: case 8: if (g) { const { rel } = pick(g.list); await order({ op: 'arrived', batch: g.batch, rel, t: t + 300 }, () => { box.arrived(g.batch, rel); }); } break;
        case 9: if (g) await order({ op: 'ended', batch: g.batch, t: at }, () => { box.ended(g.batch); }); break;
        case 10: if (g) { const l = g.list.slice(rnd(g.list.length + 1)), why = pick(['paused', 'stopped', 'cut', 'failed']), error = 'why'; await order({ op: 'keep', batch: g.batch, list: l, why, error, t: at }, () => !!box.keep(l, { why, batch: g.batch, error })); } break;
        case 11: if (some) { const how = pick(['up', 'down', 'top']); await order({ op: 'move', id: some.id, how }, () => box.move(some.id, how)); } break;
        case 12: if (some) await order({ op: 'hold', id: some.id, t: at }, () => box.hold(some.id)); break;
        case 13: if (some) await order({ op: 'resume', id: some.id, t: at }, () => box.resume(some.id)); break;
        default: if (rnd(2) && some) await order({ op: 'remove', id: some.id }, () => { box.remove(some.id); }); else { box.arrivals.flush(); if (box.arrivals.file && fs.existsSync(box.arrivals.file)) box.arrivals.any = true; make(); await order({ op: 'again' }); }
      }
    }
  }
  c.stdin.end();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`outbox: ${scripts} scripts from seed ${first}, ${steps} steps the same`);
})();
