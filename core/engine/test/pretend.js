// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the tests against today's code share: made-up chance, a clock they move, questions they answer, and the C++ program beside.
'use strict';
const assert = require('assert'), cp = require('child_process'), Module = require('module');

module.exports = function pretend(seed) {
  let s = seed;
  const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const pick = (l) => l[int(0, l.length - 1)];
  const many = (n, f) => Array.from({ length: n }, (_, k) => f(k));
  const soon = setImmediate, START = 1700000000000;
  const w = { log: [], timers: [], clock: START, next: 1, calls: 0, asked: new Map() };
  const say = (...m) => w.log.push(JSON.parse(JSON.stringify(m)));
  const quiet = async () => { for (let k = 0; k < 6; k++) await new Promise((ok) => soon(ok)); };
  const P = {
    r, int, pick, many, w, say, quiet,
    fresh() { Object.assign(w, { log: [], timers: [], clock: START, next: 1, calls: 0, asked: new Map() }); },
    ask: (what, args = null) => new Promise((ok, no) => { say('ask', ++w.calls, what, args); w.asked.set(w.calls, { what, args, ok, no }); }),
    answer(k, why, v) { const a = w.asked.get(k); w.asked.delete(k); if (why) a.no(new Error(why)); else a.ok(v); },
    async tick(ms) {
      const to = w.clock + ms;
      for (;;) {
        const t = w.timers.filter((x) => x.at <= to).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!t) break;
        w.timers.splice(w.timers.indexOf(t), 1);
        w.clock = t.at; t.f(); await quiet();
      }
      w.clock = to;
    },
    clock() { // the program's own from here on
      Date.now = () => w.clock;
      global.setTimeout = (f, ms) => { const id = w.next++; w.timers.push({ at: w.clock + Math.max(ms || 0, 1), id, f }); return { id, unref() {} }; };
      global.clearTimeout = (t) => { if (t) w.timers = w.timers.filter((x) => x.id !== t.id); };
      global.setInterval = (f, ms) => { // the next one is set before this one's work
        const h = { unref() {} }, again = () => { h.id = w.next++; w.timers.push({ at: w.clock + ms, id: h.id, f: () => { again(); f(); } }); };
        return again(), h;
      };
      global.clearInterval = global.clearTimeout;
    },
    stand(names) { // modules that stand in for others
      const load = Module._load;
      Module._load = function (id, ...a) { return Object.prototype.hasOwnProperty.call(names, id) ? names[id] : load.call(this, id, ...a); };
      return () => { Module._load = load; };
    },
    // Every question to the C++ program at once, its answers against today's.
    compare(program, lines, want, same = (v) => v) {
      const run = cp.spawnSync(program, { input: lines.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 30 });
      const got = run.stdout.split('\n');
      if (run.stderr) process.stderr.write(run.stderr.slice(0, 6000));
      for (let k = 0; k < want.length; k++) {
        let g; try { g = JSON.parse(got[k]); } catch (_) { g = `(nothing: ${run.status} ${run.signal})`; }
        try { assert.deepStrictEqual(same(g), same(JSON.parse(JSON.stringify(want[k])))); } catch (e) {
          console.error(`FAIL seed ${seed}, line ${k + 1}\n${lines.slice(Math.max(0, k - 14), k + 1).map((l) => l.slice(0, 1200)).join('\n')}\n${e.message.slice(0, 3000)}`);
          process.exit(1);
        }
      }
      assert.strictEqual(run.status, 0);
    },
  };
  return P;
};
