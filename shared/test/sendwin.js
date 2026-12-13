// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/sendwin.js (Send window): the shortcut is held only while asked, the menu at the pointer offers Move to and
// Show on for each connected computer that takes windows (greyed, saying so, for one that doesn't), and its items
// send the window that was in front before the menu opened. Run with: node shared/test/sendwin.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { sendWin, items, KEY } = require('../sendwin.js');

// Electron's parts, as far as the module uses them.
function fakeElectron() {
  const e = { held: new Map(), menus: [], hosts: [], taken: new Set() };
  e.globalShortcut = {
    register: (k, fn) => { if (e.taken.has(k)) return false; e.held.set(k, fn); return true; },
    unregister: (k) => e.held.delete(k),
  };
  e.screen = { getCursorScreenPoint: () => ({ x: 400, y: 300 }) };
  e.Menu = { buildFromTemplate: (tpl) => { const m = { tpl, popup: (o) => { m.opened = o; } }; e.menus.push(m); return m; } };
  e.BrowserWindow = class {
    constructor(o) { this.o = o; this.ev = {}; this.gone = false; e.hosts.push(this); }
    loadURL() {}
    once(n, fn) { this.ev[n] = fn; }
    on(n, fn) { this.ev['on:' + n] = fn; }
    show() { this.shown = true; }
    focus() {}
    isDestroyed() { return this.gone; }
    destroy() { this.gone = true; }
    static getAllWindows() { return []; }
  };
  e.app = { hide() {} };
  return e;
}

(async () => {
  // The menu's items.
  const devs = [{ id: 'a', name: 'Ryzen9' }, { id: 'b', name: 'Mac' }];
  const win = { wid: 7, x: 10, y: 20, title: 'Notes' };
  let list = items(win, devs, (id) => id === 'a');
  assert.strictEqual(list[0].label, 'Send “Notes”');
  assert.strictEqual(list[0].enabled, false, 'the heading is no item');
  const acts = list.filter((x) => x.id);
  assert.deepStrictEqual(acts.map((x) => [x.label, x.id, x.show]), [['Move to Ryzen9', 'a', false], ['Show on Ryzen9', 'a', true]]);
  assert.ok(list.some((x) => x.label === 'Mac: turn on Move windows there' && x.enabled === false), 'one that doesn’t take windows says so');
  assert.ok(items(win, [], () => true).some((x) => x.label === 'No other computer is connected'));
  assert.deepStrictEqual(items(null, devs, () => true).map((x) => x.label), ['No window in front to send']);
  assert.deepStrictEqual(items({ error: 'Wayland' }, devs, () => true).map((x) => [x.label, x.enabled]), [['Wayland', false]]);
  assert.ok(items({ ...win, title: 'x'.repeat(200) }, devs, () => true)[0].label.length < 70, 'a long title is cut');
  const tr = (s, v) => '«' + s.replace(/\{(\w+)\}/g, (m, k) => v[k]) + '»';
  assert.strictEqual(items(win, devs, () => true, tr)[2].label, '«Move to Ryzen9»', 'its words through the app’s translation');

  // The shortcut: held only while asked; one taken by another app says so.
  const e = fakeElectron();
  const sent = [];
  const said = [];
  let ok = true;
  const sw = sendWin({
    electron: e, front: async () => win, devices: () => devs, accepts: (id) => id === 'a',
    send: async (id, w, o) => { sent.push([id, w.wid, o.show]); return ok; }, say: (x) => said.push(x),
  });
  assert.strictEqual(e.held.size, 0, 'nothing held until asked');
  sw.sync(true);
  assert.ok(e.held.has(KEY), 'held');
  sw.sync(true);
  assert.strictEqual(e.held.size, 1);

  // Pressed: the window in front is told first, then the menu opens on a 1-pixel window at the pointer.
  e.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(e.menus.length, 1);
  const host = e.hosts[0];
  assert.deepStrictEqual([host.o.x, host.o.y, host.o.width, host.o.height], [400, 300, 1, 1]);
  host.ev['ready-to-show']();
  const m = e.menus[0];
  assert.strictEqual(m.opened.window, host);
  e.held.get(KEY)(); // pressed again while it's open: one menu
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(e.menus.length, 1, 'one menu at a time');

  // Show on Ryzen9 clicked: that window, shown.
  m.tpl.find((x) => x.label === 'Show on Ryzen9').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(sent, [['a', 7, true]]);
  assert.strictEqual(m.tpl.find((x) => x.label === 'Mac: turn on Move windows there').enabled, false);
  m.opened.callback();
  assert.strictEqual(host.gone, true, 'its window goes with the menu');

  // It didn't go: said.
  ok = false;
  e.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  e.hosts[1].ev['ready-to-show']();
  e.menus[1].tpl.find((x) => x.label === 'Move to Ryzen9').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(sent.at(-1), ['a', 7, false]);
  assert.strictEqual(said.length, 1, 'a notification when it didn’t go');
  e.menus[1].opened.callback();

  // A window that can't be told: the menu says why, nothing to send.
  const e2 = fakeElectron();
  const sw2 = sendWin({ electron: e2, front: async () => { throw new Error('helper gone'); }, devices: () => devs, accepts: () => true, send: async () => assert.fail('nothing sent'), say: () => {} });
  sw2.sync(true);
  e2.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(e2.menus[0].tpl.map((x) => [x.label, x.enabled]), [['No window in front to send', false]]);

  // Let go: off, or no computer connected.
  sw.sync(false);
  assert.strictEqual(e.held.size, 0, 'let go');
  const e3 = fakeElectron();
  e3.taken.add(KEY);
  const sw3 = sendWin({ electron: e3, front: async () => win, devices: () => devs, accepts: () => true, send: async () => true, say: () => {} });
  sw3.sync(true);
  assert.ok(/taken by another app/.test(sw3.error), 'a shortcut another app holds: said');

  // Each Multi-device main holds it with Move windows on and a computer connected (Linux: not on Wayland).
  const root = path.join(__dirname, '../..');
  for (const f of ['windows/mesh/main.js', 'linux/mesh/main.js', 'mac/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/require\('\.\.\/\.\.\/shared\/sendwin\.js'\)\.sendWin\(/.test(src), f + ' makes it');
    assert.ok(/sendWin\.sync\([^\n]*moveWindows[^\n]*connectedIds\(\)\.length > 0\)/.test(src), f + ' holds it while Move windows is on and a computer is connected');
  }
  assert.ok(/sendWin\.sync\(process\.env\.XDG_SESSION_TYPE !== 'wayland'/.test(fs.readFileSync(path.join(root, 'linux/mesh/main.js'), 'utf8')), 'Linux: not on Wayland');
  console.log('sendwin: ok');
})().catch((e) => { console.error(e); process.exit(1); });
