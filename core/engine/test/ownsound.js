// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ownsound.cpp against shared/own-sound.js: what's captured and when, what goes to the speakers, and what the page is shown.
//   node ownsound.js <program> [seed] [computers]
'use strict';
const path = require('path'), { EventEmitter } = require('events');
const count = Number(process.argv[3]) || 400, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, many, w, say, quiet } = T, pick = (...l) => T.pick(l);
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v)), ipcMain = new EventEmitter();
let x;
class BrowserWindow extends EventEmitter {
  constructor() { super(); this.webContents = { send: (_c, m) => { x.playing = m.outs; } }; }
  loadFile() { setImmediate(() => ipcMain.emit('own-sound-ready', { sender: this.webContents })); }
  isDestroyed() { return !!this.gone; }
  destroy() { this.gone = true; x.playing = null; }
}
T.stand({ electron: { BrowserWindow, ipcMain } });
const { OwnSound } = require(path.join(__dirname, '../../../shared/own-sound.js'));

const lines = [], want = [], seen = {};
const DO = {
  new(audio) {
    T.fresh(); ipcMain.removeAllListeners(); x = { s: { audio }, playing: null };
    x.o = new OwnSound({ settings: () => x.s, dir: '/', unsupported: 'It can’t', capture: { source: 'S', acquire: () => T.ask('acquire'), release: () => say('release') } });
    x.o.apply();
  },
  call(v) { if (Array.isArray(v) && v.length <= 8) x.o.set(v); else if (v && typeof v === 'object' && typeof v.mode === 'string') x.o.mode(v.mode); else if (v && typeof v === 'object' && typeof v.def === 'string') x.o.setDefault(v.def); },
  apply() { x.o.apply(); },
  answer(k, ok) { const a = w.asked.get(k); w.asked.delete(k); a.ok(ok); },
};
async function step(...q) {
  q = J(q); w.log = []; lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1)); await quiet();
  const v = x.o.view(), playing = v.playing ? x.playing : null;
  seen[v.playing ? 'playing' : v.unsupported ? 'unsupported' : v.mode] = true;
  want.push(J({ log: w.log, v, playing, audio: [x.s.audio.ownMode, x.s.audio.ownOuts] }));
}
const ID = () => pick('a', 'b', 'b', 'c', 'default', '', 5, 'x'.repeat(210));
const outs = () => many(int(0, pick(3, 3, 9)), () => pick(null, 5, ...Array(8).fill(0).map(() => ({ id: ID(), vol: pick(0, 1, 0.5, 3, -1, '0.3', null), delay: pick(0, 20.5, 1000, 5000, -3, '40', undefined) }))));
(async () => {
  for (let k = 0; k < count; k++) {
    await step('new', { ...(r() < 0.7 ? { ownMode: pick('custom', 'custom', 'system', 5) } : {}), ...(r() < 0.7 ? { ownOuts: outs() } : {}) });
    for (let n = int(5, 25); n > 0; n--) {
      const open = [...w.asked.keys()];
      if (open.length) await step('answer', open[0], r() < 0.85);
      else await step(...pick(['call', outs()], ['call', outs()], ['call', { mode: pick('custom', 'custom', 'system', 'x') }], ['call', { def: pick('a', 'b', 'c') }], ['call', pick(null, 5, {}, { mode: 5 })], ['apply']));
    }
  }
  T.compare(process.argv[2], lines, want);
  for (const k of ['playing', 'unsupported', 'custom', 'system']) if (!seen[k]) { console.error(`never: ${k}`); process.exit(1); }
  console.log(`ownsound: ok, ${count} computers, ${lines.length} steps (seed ${seed})`);
})();
