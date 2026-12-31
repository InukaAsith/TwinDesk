// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/flick.js and flick.cpp by the same script: what goes to the other device, what's drawn, and where on the screen.
//   node native/engine/test/flick.js out/flick-test [steps] [seed]
'use strict';
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process'), Module = require('node:module'), { EventEmitter } = require('node:events');
const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { screen: {}, nativeImage: {} } : load.call(this, n, ...r); };
const { Flick } = require('../../../shared/flick.js'), { event, small } = require('../../../shared/flick-window.js');
const steps = +process.argv[3] || 1500, seed = +process.argv[4] || 1;
let state = seed;
const rand = (n) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n), pick = (a) => a[rand(a.length)], unit = () => rand(1001) / 1000;
const SIDES = ['left', 'right', 'top', 'bottom'], peers = ['', 'a', 'b'], ids = ['1', '2', 'x'.repeat(80)];
const files = () => pick([undefined, 'no', [], [{ name: 'a.txt' }], [{ name: 'Grüße\n.jpg', thumb: pick(['QUJD', 'QUI=', 'no!', '=', 'A'.repeat(65537)]) }, { name: 5, dir: true }, null, { name: 'x' }], [{ name: 'd', dir: 1 }]]);
const told = () => pick([null, 'x', { do: 'at', id: pick(ids), at: pick([unit(), -1, 7, 'a', undefined]) }, { do: 'off', id: pick(ids) }, { do: 'pics', id: pick(ids), files: files() },
  ...Array.from({ length: 5 }, () => ({ do: pick(['hold', 'go', 'go', 'no']), id: pick(ids), side: pick([...SIDES, 'up']), at: unit(), count: pick([0, 1, 5, 2.5, -3, 1e9, undefined, null]), files: files(), drag: pick([true, false, 1]), flick: pick([true, undefined]) }))]);
const script = [];
for (let k = 0; k < steps; k++) {
  const n = rand(100);
  if (n < 8) script.push({ do: 'set', settings: { flick: pick(['none', 'glow', undefined, 'glow']), dragShow: pick([true, false, undefined]), dragStyle: pick(['edge', 'glow']) }, ble: !rand(4), takes: !!rand(4), why: rand(5) ? '' : 'It can’t', holding: !rand(2) });
  else if (n < 45) script.push({ do: 'told', m: told(), from: pick(peers), may: !rand(4) });
  else if (n < 50) script.push({ do: 'closed', from: pick(peers) });
  else if (n < 60) script.push({ do: 'cross', e: { side: pick([...SIDES, 'in']), at: pick([unit(), null]), to: pick(peers), toSide: pick([...SIDES, undefined]), toAt: pick([unit(), undefined]), paths: pick([[], ['/tmp', '/nowhere/a.txt'], ['/a', '/b', '/c', '/d']]) } });
  else if (n < 82) script.push({ do: 'strip', m: pick([{ do: 'thrown' }, { do: 'hold', side: pick(SIDES), offset: unit(), paths: pick([[], ['/tmp', 7], ['/x/y.z']]) }, { do: 'at', offset: unit() }, { do: 'at', offset: unit() }, { do: 'off' }, { do: 'drop' }]), r: pick([null, { to: pick(peers), toSide: pick(SIDES) }, { to: '', toSide: 'left' }]) });
  else if (n < 86) script.push({ do: 'scene', id: pick(['p', 'q']), scene: pick([null, { html: 'a.html', data: { k: 1 }, light: pick([undefined, '#ffaa00']) }]), drag: !rand(2) });
  else if (n < 95) script.push({ do: 'event', b: [rand(3000) - 1000, rand(2000) - 500, 100 + rand(3000), 100 + rand(2000)], e: { side: pick(SIDES), at: unit(), leaving: !rand(2), drag: !rand(2), flick: !rand(2), count: 1 + rand(9), files: [{ name: 'a.jpg', dir: false, thumb: pick([undefined, 'QUJD']) }], light: pick([undefined, '#fff000']), soft: !rand(2) } });
  else if (n < 100) script.push({ do: 'wait', ms: pick([10, 40, 100, 300, 2000]) });
}
const mine = spawnSync(process.argv[2], [], { input: script.map((x) => JSON.stringify(x)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 256 << 20 });
assert.equal(mine.status, 0, mine.stderr);
const got = mine.stdout.trim().split('\n').map((s) => JSON.parse(s));
assert.equal(got.length, script.length);
(async () => {
  let out = [], cfg = {}, holding = false, now = 1e6;
  const real = Date.now, bus = Object.assign(new EventEmitter(), { onPeer() {}, send: (to, m) => out.push({ to, m }) });
  let n = 0, set = { takes: true, ble: false, why: '' };
  const f = new Flick({ hub: { bus, sessions: new Map() }, settings: () => ({ files: cfg }), takes: () => set.takes, why: () => set.why, layer: () => ({ get holding() { return holding; }, show: async (m, scene) => { out.push({ show: m, scene }); }, close: () => out.push({ close: true }) }) });
  f._ble = () => set.ble;
  f._pictures = async () => null;
  require('node:crypto').randomBytes = () => ({ toString: () => 'id' + ++n });
  const where = (r) => (side, at) => (r ? { ...r, toAt: at } : null);
  const tidy = (v) => JSON.parse(JSON.stringify(v, (k, x) => (x === false && ['drag', 'flick', 'dir', 'leaving', 'edge'].includes(k) ? undefined : x === null && (k === 'scene') ? undefined : x)));
  Date.now = () => now;
  let same = 0;
  for (const [k, x] of script.entries()) {
    out = [];
    if (x.do === 'wait') now += x.ms;
    else if (x.do === 'set') { cfg = x.settings; set = x; holding = x.holding; }
    else if (x.do === 'told') f._told(x.m, x.from, x.may);
    else if (x.do === 'closed') f._gone(x.from);
    else if (x.do === 'cross') { f.cross(x.e); await new Promise((r) => setImmediate(r)); }
    else if (x.do === 'strip') f.strip(x.m, where(x.r), (l, to) => out.push({ files: l.length, on: to }));
    else if (x.do === 'scene') f.setScene(x.id, x.scene, x.drag);
    else { const b = { x: x.b[0], y: x.b[1], width: x.b[2], height: x.b[3] }, p = small(x.e, b); out.push(event(x.e, b), [p.x, p.y, p.width, p.height]); }
    try { assert.deepEqual(tidy(got[k]), tidy(out)); same++; } catch (e) { console.log(`step ${k}, seed ${seed}: ${JSON.stringify(x)}\n` + e.message); process.exitCode = 1; break; }
  }
  Date.now = real;
  console.log(`${same} steps of Flick the same, seed ${seed}`);
})();
