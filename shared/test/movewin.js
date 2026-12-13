// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/movewin.js (Apps › Move windows): a grabbed window goes over (listed `moved`,
// parked here), comes back where it was or under the pointer, and is forgotten when it closes; with
// the switch off nothing moves. Run with: node shared/test/movewin.js
'use strict';

const assert = require('assert');
const MW = require('../movewin.js');
// The log lines (which window went where and came back), kept for the checks and out of the output.
const logged = [];
const log0 = console.log;
console.log = (...a) => { if (/^\[apps\]/.test(String(a[0]))) logged.push(String(a[0])); else log0(...a); };

function fakePc(over = {}) {
  const sent = [];
  const pc = {
    settings: { pcApps: { moveWindows: true } },
    macAccepts: true,
    link: { current: { transport: 'ip' } },
    moved: new Map(),
    stopped: false,
    polls: 0,
    changes: 0,
    sent,
    helper: {
      send: (cmd, args) => sent.push([cmd, args]),
      request: async () => ({ windows: [{ wid: 7, pid: 70, x: 100, y: 50, w: 800, h: 600, title: 'Notes', scale: 1 }, { wid: 9, pid: 70, x: 150, y: 90, w: 120, h: 200, popup: true, scale: 1 }] }),
    },
    _mine: () => false,
    _poll() { this.polls++; },
    onChange() { this.changes++; },
    _cursorPx: () => ({ x: 1000, y: 300 }),
    _movedExtra: () => ({ maxW: 1920, maxH: 1040 }),
    ...over,
  };
  return pc;
}

(async () => {
  const pc = fakePc();
  assert.strictEqual(await MW.moveOut(pc, 7), true, 'moved');
  assert.deepStrictEqual(pc.moved.get(7), { x: 100, y: 50, w: 800, h: 600, pid: 70, show: false, title: 'Notes', max: false }, 'where it was is kept');
  assert.strictEqual(logged.at(-1), '[apps] window 7 “Notes” moved there', 'said in the log');
  await new Promise((r) => setTimeout(r, 80));
  assert.deepStrictEqual(pc.sent.find(([c]) => c === 'winPark'), ['winPark', { wid: 7 }], 'parked once the grab let go');
  assert.strictEqual(await MW.moveOut(pc, 7), false, 'already there');

  // The list over there: that window, `moved`, with its process's pop-up.
  const all = [{ wid: 7, pid: 70, x: 5000, y: 50, w: 800, h: 600, title: 'Notes', scale: 1 }, { wid: 9, pid: 70, x: 5050, y: 90, w: 120, h: 200, popup: true, title: '', scale: 1 }];
  const taken = new Set(), out = [], pops = [];
  MW.list(pc, all, taken, out, pops);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].moved, true);
  assert.strictEqual(out[0].shown, false, 'moved, not only shown');
  assert.strictEqual(out[0].maxW, 1920);
  assert.strictEqual(pops.length, 1);
  assert.deepStrictEqual([pops[0].owner, pops[0].x, pops[0].y], [7, 50, 40], 'the pop-up over its owner');
  assert.ok(taken.has(7) && taken.has(9));

  // Used from its copy: back where it was (once, not per input), parked again when the input stops.
  const before = pc.sent.length;
  MW.touch(pc, 7);
  MW.touch(pc, 7);
  assert.deepStrictEqual(pc.sent.slice(before), [['winPlace', { wid: 7, x: 100, y: 50 }]], 'placed on a screen once');
  await new Promise((r) => setTimeout(r, 2700));
  assert.deepStrictEqual(pc.sent.at(-1), ['winPark', { wid: 7 }], 'parked again after the input');
  MW.touch(pc, 123); // not moved: nothing
  assert.deepStrictEqual(pc.sent.at(-1), ['winPark', { wid: 7 }]);

  // Dragged back: under the pointer, title bar under it.
  MW.bringBack(pc, 7, true);
  assert.deepStrictEqual(pc.sent.at(-1), ['winPlace', { wid: 7, x: 600, y: 288 }]);
  assert.strictEqual(logged.at(-1), '[apps] window 7 “Notes” back here, dragged home');
  assert.strictEqual(pc.moved.size, 0);

  // Closed or tray: back where it was.
  await MW.moveOut(pc, 7);
  MW.bringBack(pc);
  assert.deepStrictEqual(pc.sent.at(-1), ['winPlace', { wid: 7, x: 100, y: 50 }]);

  // Grabbed somewhere else and dragged to the edge: it comes back where it was grabbed, used from its copy or closed.
  await MW.moveOut(pc, 7, { x: 300, y: 200 });
  assert.deepStrictEqual([pc.moved.get(7).x, pc.moved.get(7).y], [300, 200], 'where it was grabbed, not where it crossed');
  MW.touch(pc, 7);
  assert.deepStrictEqual(pc.sent.at(-1), ['winPlace', { wid: 7, x: 300, y: 200 }]);
  MW.bringBack(pc);
  assert.deepStrictEqual(pc.sent.at(-1), ['winPlace', { wid: 7, x: 300, y: 200 }]);
  await MW.moveOut(pc, 7, { x: NaN, y: NaN }); // a helper without it: where it crossed
  assert.deepStrictEqual([pc.moved.get(7).x, pc.moved.get(7).y], [100, 50]);
  MW.bringBack(pc);

  // Maximized when it left: maximized again when it comes back (its copy may have asked for a smaller size).
  {
    const mp = fakePc({ helper: { send: (c, a) => mp.sent.push([c, a]), request: async () => ({ windows: [{ wid: 7, pid: 70, x: 0, y: 0, w: 1920, h: 1032, title: 'Teams', scale: 1, max: true }] }) } });
    await MW.moveOut(mp, 7);
    MW.bringBack(mp, 7);
    assert.deepStrictEqual(mp.sent.slice(-2), [['winPlace', { wid: 7, x: 0, y: 0 }], ['winMax', { wid: 7 }]], 'back, then maximized');
  }

  // A moved window that closed here is forgotten.
  await MW.moveOut(pc, 7);
  MW.list(pc, [], new Set(), [], []);
  assert.strictEqual(pc.moved.size, 0);

  // Shown there (Send window's Show on, shared/sendwin.js): listed there, never parked, raised (not placed) while used
  // from its copy, and nothing to place when it's done.
  {
    const sp = fakePc();
    assert.strictEqual(await MW.moveOut(sp, 7, undefined, { show: true }), true);
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(!sp.sent.some(([c]) => c === 'winPark'), 'a shown window stays here');
    const out2 = [];
    MW.list(sp, [{ wid: 7, pid: 70, x: 100, y: 50, w: 800, h: 600, title: 'Notes', scale: 1 }], new Set(), out2, []);
    assert.strictEqual(out2[0].moved, true, 'its copy there, as a moved one');
    assert.strictEqual(out2[0].shown, true, 'that says it’s only shown, so the other side logs it so');
    assert.strictEqual(logged.at(-1), '[apps] window 7 “Notes” shown there');
    MW.touch(sp, 7);
    assert.deepStrictEqual(sp.sent.at(-1)[0], 'winRaise', 'in front for the input, not placed');
    await new Promise((r) => setTimeout(r, 2700));
    assert.ok(!sp.sent.some(([c]) => c === 'winPark'), 'not parked after the input either');
    const n = sp.sent.length;
    MW.bringBack(sp);
    assert.strictEqual(sp.sent.length, n, 'its copy closed: nothing to put back');
    assert.strictEqual(logged.at(-1), '[apps] window 7 “Notes” no longer shown there');
    assert.strictEqual(sp.moved.size, 0);
    assert.strictEqual(await MW.moveOut(fakePc({ macAccepts: false }), 7, undefined, { show: true }), false, 'shown only where windows are taken');
  }

  // Nothing moves: switch off, the other side doesn't take windows, Bluetooth, a window that isn't there.
  assert.strictEqual(await MW.moveOut(fakePc({ settings: { pcApps: { moveWindows: false } } }), 7), false);
  assert.strictEqual(await MW.moveOut(fakePc({ macAccepts: false }), 7), false);
  assert.strictEqual(await MW.moveOut(fakePc({ link: { current: { transport: 'ble' } } }), 7), false);
  assert.strictEqual(await MW.moveOut(fakePc(), 123), false);

  // pcapps.js loads it only when used: off, no require.
  const pcSrc = require('fs').readFileSync(require('path').join(__dirname, '../../windows/pcapps.js'), 'utf8');
  assert.ok(!/^const .*movewin/m.test(pcSrc), 'not required at the top of pcapps.js');
  // The receiving sides log the copy arriving (moved or shown) and going.
  for (const f of ['windows/peerapps.js', 'linux/peerapps.js', 'mac/pcapps.js']) {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../..', f), 'utf8');
    assert.ok(/shown: raw\.shown === true/.test(src), f + ' reads shown');
    assert.ok(/arrived: \$\{info\.shown \? 'shown' : 'moved'\} here/.test(src) && /gone from here/.test(src), f + ' logs its copy');
  }
  // A moved copy too big for the room there asks for the size that fits (drawn pixel for pixel, not squeezed);
  // a window only shown there keeps its size. The helper restores a maximized one first, keeping its place.
  for (const f of ['windows/peerapps.js', 'linux/peerapps.js', 'mac/pcapps.js']) {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../..', f), 'utf8');
    assert.ok(/this\._limit\(w\);\n    this\._fit\(w\);/.test(src), f + ' fits a new copy');
    assert.ok(/_fit\(w\) \{\n    if \(!w\.info\.moved \|\| w\.info\.shown/.test(src), f + ': moved ones only, not shown ones');
  }
  const cs = require('fs').readFileSync(require('path').join(__dirname, '../../windows-helper/src/AppWindows.cs'), 'utf8');
  assert.ok(/bool zoomed = IsZoomed\(hw\);\n            if \(zoomed\) ShowWindow\(hw, SW_RESTORE\);/.test(cs) && /d\["max"\] = /.test(cs), 'restored before resizing; the list says maximized');
  // App windows are sent sharp first: detail, keeping their resolution (screens keep motion).
  for (const f of ['windows/sender-renderer.js', 'linux/sender-renderer.js']) {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../..', f), 'utf8');
    assert.ok(/track\.contentHint = appWindow \? 'detail' : 'motion'/.test(src) && /appWindow \? 'maintain-resolution' : 'maintain-framerate'/.test(src), f);
  }
  assert.ok(/track\.contentHint = 'detail'/.test(require('fs').readFileSync(require('path').join(__dirname, '../../mac/appsend-renderer.js'), 'utf8')), 'the Mac’s app windows too');
  console.log = log0;
  console.log('movewin: ok');
})().catch((e) => { console.error(e); process.exit(1); });
