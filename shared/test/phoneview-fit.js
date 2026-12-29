// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux: the phone's window fitted to its picture ends, also under a window manager that gives another
// size than asked (#750: it never did, and the window flickered).
'use strict';
const assert = require('assert');
const Module = require('module');
const load = Module._load;
Module._load = function (n, ...a) { return n === 'electron' ? { app: { on() {}, getLocale: () => 'en' }, BrowserWindow: class {}, ipcMain: { on() {}, handle() {} }, screen: {} } : load.call(this, n, ...a); };
const { PhoneViews } = require('../../linux/phoneview.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function view(answer) {
  const self = Object.create(PhoneViews.prototype);
  const v = { size: { width: 1080, height: 2400 }, sets: 0, ratios: 0 };
  let b = { x: 0, y: 0, width: 400, height: 832 };
  v.win = {
    isDestroyed: () => false, isMaximized: () => false, isFullScreen: () => false, getContentBounds: () => ({ ...b }),
    setContentBounds(n) { v.sets++; const g = answer(n, v.sets); setTimeout(() => { b = { ...b, ...g }; self._resized(v); }, 5); },
    setAspectRatio() { v.ratios++; },
  };
  v.drag = (width, height) => { b = { ...b, width, height }; self._resized(v); };
  v.at = () => b;
  return v;
}

(async () => {
  const exact = view((n) => ({ width: n.width, height: n.height }));
  const off = view((n, i) => ({ width: n.width + (i % 2 ? 4 : 3), height: n.height })); // a few pixels off each time
  const stubborn = view((n, i) => ({ width: 500 + i * 30, height: n.height })); // never what was asked
  for (const v of [exact, off, stubborn]) v.drag(500, 900);
  await wait(1500);
  assert.strictEqual(exact.sets, 1);
  assert.strictEqual(exact.at().width, Math.round((900 - 32) * 0.45));
  assert.strictEqual(off.sets, 1);
  assert(stubborn.sets <= 3, `resized ${stubborn.sets} times`);
  const n = exact.ratios;
  exact.drag(700, 700); // a later drag is fitted again
  await wait(400);
  assert.strictEqual(exact.sets, 2);
  assert(exact.ratios <= n + 1);
  console.log('phoneview-fit: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
