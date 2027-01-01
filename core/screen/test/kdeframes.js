// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// screen/kdeframes.cpp against linux/kde/{frames,layers}.js: a window's pictures with its menus over it, in pieces, before and
// after KWin says how they're laid out, of the wrong size, opened again; every stream's pictures to the last byte.
// node kdeframes.js <program> [seed] [scripts]
'use strict';
const assert = require('assert'), path = require('path');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 300;
const T = require('../../engine/test/pretend.js')(seed), { r, int, pick, many, w, say, quiet } = T;
const { capture } = require(path.join(__dirname, '../../../linux/kde/frames.js'));
console.warn = () => {};
T.clock();
const lines = [], want = [], seen = {};
let x;
const hash = (b) => { let h = 2166136261; for (const v of b) h = Math.imul(h ^ v, 16777619); return h >>> 0; };
// A page takes the next picture when it's done with one; here it always is.
const pulls = (feed, n) => { const next = () => feed.pull((f) => { say('picture', n, f.width, f.height, hash(f.data)); next(); }); next(); };
const DO = {
  new() { T.fresh(); const y = x = { opened: 0, menus: {} }; x.feed = capture('it', 60, () => {}, (_, _fps, _fail, frames) => { const n = ++y.opened; y.frames = frames; say('open', n); return () => say('close', n); }); pulls(x.feed, 0); },
  bytes(width, height, s, piece, head) {
    const len = width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2), b = Buffer.alloc(8 + (head ? 0 : len));
    b.writeUInt32LE(width >>> 0, 0); b.writeUInt32LE(height >>> 0, 4);
    for (let k = 8; k < b.length; k++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; b[k] = s >>> 16; }
    const f = x.frames;
    try { for (let at = 0; at < b.length; at += piece) f.push(b.subarray(at, at + piece)); } catch (_) { say('bad'); }
  },
  geometry(i) { x.feed.geometry(i); },
  popup(n, uuid, now) { x.menus[n] = x.feed.popup(uuid, (why) => say('failed', n, why)); if (now) pulls(x.menus[n], n); },
  pull(n) { pulls(x.menus[n], n); }, refresh(n) { (n ? x.menus[n] : x.feed).refresh(); }, sent(n) { x.menus[n].sent(); }, stop(n) { x.menus[n].stop(); }, over() { x.feed.stop(); }, tick: T.tick,
};
async function step(...q) {
  q = JSON.parse(JSON.stringify(q));
  w.log = [];
  lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1));
  await quiet();
  for (const [a, n] of w.log) { const k = a + (a === 'picture' ? (n ? ' of a menu' : ' of the window') : ''); seen[k] = (seen[k] || 0) + 1; }
  want.push(w.log);
}
(async () => {
  for (let n = 0; n < count; n++) {
    let info = null, menus = 0, last = null;
    const running = new Map(), scale = pick([1, 1, 1.25, 1.5, 2]);
    const g = { width: int(8, 60), height: int(8, 50), scale, menus: [] };
    const px = (v) => Math.max(1, Math.round(v * scale));
    // What KWin draws them all on.
    const lay = () => {
      if (r() < 0.05) { delete g.capture; return; }
      const a = [{ x: 0, y: 0, width: g.width, height: g.height }, ...g.menus], left = Math.min(...a.map((m) => m.x)), top = Math.min(...a.map((m) => m.y));
      g.capture = { x: left, y: top, width: Math.max(...a.map((m) => m.x + m.width)) - left, height: Math.max(...a.map((m) => m.y + m.height)) - top };
    };
    const size = () => { const c = (r() < 0.12 && last) || g.capture || g; return [px(c.width) + pick([0, 0, 0, 0, 1, -1, 2, 3]), px(c.height) + pick([0, 0, 0, 1, -2])].map((v) => Math.max(1, v)); };
    await step('new');
    lay();
    for (let k = int(20, 70); k--;) {
      const c = r();
      if (c < 0.4) { const s = size(); await step('bytes', ...s, int(0, 3), pick([1, 7, 97, 4096, 65536, 1 << 20])); }
      else if (c < 0.62) {
        last = g.capture || last;
        const d = r();
        if (d < 0.45 && g.menus.length < 5) { const near = r() < 0.3 && g.menus.length ? g.menus[g.menus.length - 1] : { x: 0, y: 0 }; g.menus.push({ uuid: 'm' + pick([1, 2, 3, 4, 5, 6].filter((v) => !g.menus.some((m) => m.uuid === 'm' + v))), x: near.x + int(-9, 40) + pick([0, 0.5]), y: near.y + int(-9, 30), width: int(0, 40), height: int(1, 40), ...(r() < 0.08 ? { excluded: true } : {}) }); }
        else if (d < 0.75) g.menus.splice(r() < 0.5 ? 0 : -1, r() < 0.5 ? 9 : 1);
        else if (d < 0.9) { g.width = int(8, 60); g.height = int(8, 50); }
        else g.scale = pick([1, scale]);
        lay();
        const tell = async () => { info = JSON.parse(JSON.stringify(g)); await step('geometry', info); };
        const draw = async () => { const s = size(); await step('bytes', ...s, int(0, 3), 4096); };
        if (r() < 0.3) await draw();
        if (r() < 0.9) await tell();
        for (const m of g.menus) if (r() < 0.9 && ![...running.values()].includes(m.uuid)) { running.set(++menus, m.uuid); await step('popup', menus, m.uuid, r() < 0.8); }
        if (r() < 0.7) await draw();
      } else if (c < 0.82) await step('tick', pick([1, 85, 86, 180, 220, 350, 1800, 2800]));
      else if (c < 0.87) await step('refresh', r() < 0.4 || !menus ? 0 : int(1, menus));
      else if (menus && c < 0.92) await step(pick(['sent', 'pull']), pick([...running.keys(), 1]));
      else if (menus && c < 0.96) { const m = pick([...running.keys(), 1]); running.delete(m); await step('stop', m); }
      else if (c < 0.965) await step('popup', ++menus, 'm1', true);
      else if (c < 0.97) { await step('bytes', ...pick([[0, 5], [8193, 1], [8192, 8192], [5, 0]]), 0, 8, true); break; }
      else if (g.menus.length) await step('geometry', info || g);
    }
    if (r() < 0.8) { await step('over'); await step('tick', 5000); }
  }
  T.compare(process.argv[2], lines, want);
  for (const k of ['picture of the window', 'picture of a menu', 'failed', 'open', 'close', 'bad']) assert.ok(seen[k] > 0, `never: ${k}`);
  assert.ok(seen.open > count, 'never opened again');
  console.log(`kdeframes: ${count} scripts, ${lines.length} lines the same (seed ${seed})`, process.env.SEEN ? seen : '');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
