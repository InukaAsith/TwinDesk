// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// windows/vpark.js (Move windows' parking screen) and its use in shared/movewin.js: a moved window waits on a hidden
// virtual monitor put at a corner of the real screens, left out of Electron's screen list and the helpers' edges,
// with the pointer taken back when it wanders there; off, Extend's, or no driver: past the edge as before.
// Run with: node shared/test/vpark.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { vpark } = require('../../windows/vpark.js');
const MW = require('../movewin.js');

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const VMON = { name: '\\\\.\\DISPLAY4', adapter: 'Virtual Display Driver', x: 1920, y: 0, width: 1920, height: 1080 };

function fakes({ installed = true, extend = false } = {}) {
  const sent = [];
  const placed = [];
  let vOn = false;
  let vPos = { x: VMON.x, y: VMON.y };
  const real = [{ name: '\\\\.\\DISPLAY1', adapter: 'Intel', x: 0, y: 0, width: 1920, height: 1080 }];
  const vmon = () => ({ ...VMON, ...vPos });
  const helper = {
    send: (cmd, args) => sent.push([cmd, args]),
    request: async (cmd, args) => {
      if (cmd === 'displays') return { displays: [...real, ...(vOn ? [vmon()] : [])] };
      if (cmd === 'displayPlace') { placed.push(args); vPos = { x: args.x, y: args.y }; return { placed: true }; }
      return {};
    },
  };
  const vdd = {
    state: { installed }, wanted: extend, extras: [], parking: false, holds: [],
    async hold(on) { this.holds.push(on); this.parking = on; vOn = on; return on ? vmon() : true; },
    async parkMon() { return vOn ? vmon() : null; },
  };
  let cursor = { x: 100, y: 100 };
  const displays = () => [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, nativeOrigin: { x: 0, y: 0 } },
    ...(vOn ? [{ id: 2, bounds: { x: vPos.x, y: vPos.y, width: 1920, height: 1080 }, nativeOrigin: { x: vPos.x, y: vPos.y } }] : [])];
  const screen = { getAllDisplays: displays, getCursorScreenPoint: () => cursor, dipToScreenPoint: (p) => p };
  let applied = 0;
  const kvm = { applyConfig: () => { applied++; } };
  return { sent, placed, helper, vdd, screen, kvm, setCursor: (p) => { cursor = p; }, applied: () => applied };
}

(async () => {
  // Off: nothing happens, the window parks past the edge.
  {
    const f = fakes();
    const vp = vpark({ vdd: f.vdd, helper: f.helper, screen: f.screen, on: () => false, log: () => {} });
    assert.strictEqual(await vp.spot(7), null, 'off: no spot');
    assert.deepStrictEqual(f.vdd.holds, [], 'the driver left alone');
  }
  // Extend has the monitor, added monitors are set, no driver: no spot either.
  for (const o of [{ extend: true }, { installed: false }]) {
    const f = fakes(o);
    const vp = vpark({ vdd: f.vdd, helper: f.helper, screen: f.screen, on: () => true, log: () => {} });
    assert.strictEqual(await vp.spot(7), null, JSON.stringify(o));
  }

  // On: the screen comes up once, goes to the bottom right corner of the real screens, and leaves every list.
  const f = fakes();
  const logs = [];
  const vp = vpark({ vdd: f.vdd, helper: f.helper, screen: f.screen, on: () => true, kvm: () => f.kvm, log: (m) => logs.push(m) });
  assert.strictEqual(f.screen.getAllDisplays().length, 1, 'nothing hidden before');
  const [a, b] = await Promise.all([vp.spot(7), vp.spot(8)]);
  assert.deepStrictEqual(f.vdd.holds, [true], 'switched on once for both');
  assert.deepStrictEqual(f.placed, [{ name: VMON.name, x: 1920, y: 1080 }], 'touching the real screen only at its corner');
  assert.deepStrictEqual(a, { x: 1960, y: 1120 });
  assert.deepStrictEqual(b, a);
  assert.deepStrictEqual(vp.hidden(), { x: 1920, y: 1080, w: 1920, h: 1080 });
  assert.strictEqual(f.screen.getAllDisplays().length, 1, 'left out of Electron’s list (Mouse map, layout, Share screen)');
  assert.deepStrictEqual(f.sent.find(([c]) => c === 'parkScreen'), ['parkScreen', { hidden: { x: 1920, y: 1080, w: 1920, h: 1080 } }], 'out of our helper’s edges');
  assert.ok(f.applied() >= 1, 'and the Full KVM service’s, through kvmConfig');
  assert.ok(/parking screen on at 1920,1080/.test(logs[0]));
  assert.strictEqual(vp.count, 2);

  // The pointer: taken back from there when it goes by itself, left alone while a copy's input goes there.
  f.setCursor({ x: 500, y: 500 });
  await wait(300);
  f.setCursor({ x: 2500, y: 1500 });
  await wait(300);
  assert.deepStrictEqual(f.sent.filter(([c]) => c === 'moveTo').at(-1), ['moveTo', { x: 500, y: 500 }], 'back where it was on a real screen');
  const n = f.sent.length;
  vp.used();
  await wait(300);
  assert.ok(!f.sent.slice(n).some(([c]) => c === 'moveTo'), 'not while input from a copy goes there');

  // The last one back: the screen goes, the lists are whole again.
  await vp.free(7);
  assert.deepStrictEqual(f.vdd.holds, [true], 'one still waits there');
  await vp.free(8);
  assert.deepStrictEqual(f.vdd.holds, [true, false], 'the last one lets it go');
  assert.strictEqual(vp.hidden(), null);
  assert.deepStrictEqual(f.sent.filter(([c]) => c === 'parkScreen').at(-1), ['parkScreen', { hidden: null }]);
  await vp.free(9); // never there: nothing
  assert.deepStrictEqual(f.vdd.holds, [true, false]);

  // Extend takes the monitor while a window waits there: that window goes past the edge.
  {
    const g = fakes();
    const vp2 = vpark({ vdd: g.vdd, helper: g.helper, screen: g.screen, on: () => true, log: () => {} });
    let gone = 0;
    await vp2.spot(5, () => { gone++; });
    g.vdd.onEvict();
    assert.strictEqual(gone, 1, 'told to go past the edge');
    assert.strictEqual(vp2.hidden(), null);
    assert.strictEqual(g.vdd.parking, false, 'Extend’s now: its own end switches it off');
  }

  // shared/movewin.js with it: parked there (not past the edge), never placed back while used, freed when back.
  {
    const g = fakes();
    const park = vpark({ vdd: g.vdd, helper: g.helper, screen: g.screen, on: () => true, log: () => {} });
    const sent = [];
    const pc = {
      settings: { pcApps: { moveWindows: true } }, macAccepts: true, link: { current: { transport: 'ip' } }, moved: new Map(), park,
      helper: { send: (c, x) => sent.push([c, x]), request: async () => ({ windows: [{ wid: 7, pid: 70, x: 100, y: 50, w: 800, h: 600, title: 'Teams', scale: 1 }] }) },
      _mine: () => false, _poll() {}, onChange() {}, _cursorPx: () => ({ x: 0, y: 0 }), _movedExtra: () => ({}),
    };
    const log0 = console.log;
    console.log = () => {};
    try {
      assert.strictEqual(await MW.moveOut(pc, 7), true);
      await wait(100);
      assert.deepStrictEqual(sent.filter(([c]) => c === 'winPark').at(-1), ['winPark', { wid: 7, x: 1960, y: 1120 }], 'on the parking screen');
      const k = sent.length;
      MW.touch(pc, 7);
      assert.ok(!sent.slice(k).some(([c]) => c === 'winPlace' || c === 'winRaise'), 'used from its copy: it stays there, not forward here');
      MW.bringBack(pc, 7);
      assert.deepStrictEqual(sent.at(-1), ['winPlace', { wid: 7, x: 100, y: 50 }], 'back where it was');
      await wait(10);
      assert.deepStrictEqual(g.vdd.holds, [true, false], 'the screen let go');
    } finally { console.log = log0; }
  }

  // The helper and the mains: the screen is left out of the helper's edges (both helpers), placed by displayPlace,
  // and moved windows park at x, y; the Windows Multi-device main and kvm wire it.
  const root = path.join(__dirname, '../..');
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  assert.ok(/public static Rectangle Hidden/.test(read('windows-helper/src/Screens.cs')) && /IntersectsWith\(Hidden\)/.test(read('windows-helper/src/Screens.cs')), 'Screens.All leaves it out');
  const prog = read('windows-helper/src/Program.cs');
  assert.ok(/case "parkScreen"/.test(prog) && /case "displayPlace"/.test(prog) && /Json\.Has\(c, "hidden"\)\) Screens\.SetHidden/.test(prog), 'helper commands, and kvmConfig for the service');
  assert.ok(/AppWindows\.ParkAt\(/.test(prog));
  assert.ok(/hidden: this\.parkScreen\(\)/.test(read('windows/mesh/kvm.js')), 'kvmConfig carries it');
  const main = read('windows/mesh/main.js');
  assert.ok(/require\('\.\.\/vpark\.js'\)\.vpark\(/.test(main) && /park: vparkU/.test(main) && /kvm\.parkScreen = /.test(main));
  assert.ok(/parkVirtual: bool\(pca\.parkVirtual, false\)/.test(read('windows/settings.js')), 'off until switched on');
  console.log('vpark: ok');
})().catch((e) => { console.error(e); process.exit(1); });
