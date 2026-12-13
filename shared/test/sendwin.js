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
  const e = { held: new Map(), wins: [], taken: new Set() };
  e.globalShortcut = {
    register: (k, fn) => { if (e.taken.has(k)) return false; e.held.set(k, fn); return true; },
    unregister: (k) => e.held.delete(k),
  };
  e.screen = {
    getCursorScreenPoint: () => ({ x: 1800, y: 300 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
  };
  e.BrowserWindow = class {
    constructor(o) {
      this.o = o; this.ev = {}; this.wc = {}; this.gone = false; this.shown = false; e.wins.push(this);
      this.webContents = { on: (n, fn) => { this.wc[n] = fn; }, setWindowOpenHandler: (fn) => { this.openHandler = fn; } };
    }
    loadFile(file, o) { this.file = file; this.query = o.query; }
    once(n, fn) { this.ev['once:' + n] = fn; }
    on(n, fn) { this.ev[n] = fn; }
    show() { this.shown = true; }
    focus() {}
    isVisible() { return this.shown && !this.gone; }
    isDestroyed() { return this.gone; }
    destroy() { this.gone = true; if (this.ev.closed) this.ev.closed(); }
    static getAllWindows() { return e.wins.filter((w) => !w.gone); }
  };
  e.app = { hide() {} };
  return e;
}
// The menu window answering through its address, as shared/sendwin-page.js does.
const answer = (w, hash) => w.wc['did-navigate-in-page']({}, 'file:///x/sendwin.html?items=#' + hash);
const pickOf = (w, label) => JSON.parse(w.query.items).find((x) => x.label === label).pick;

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
  const raised = [];
  const logs = [];
  const sw = sendWin({
    electron: e, front: async () => win, devices: () => devs, accepts: (id) => id === 'a', raise: (x) => raised.push(x), log: (m) => logs.push(m),
    send: async (id, w, o) => { sent.push([id, w.wid, o.show]); return ok; }, say: (x) => said.push(x),
  });
  assert.strictEqual(e.held.size, 0, 'nothing held until asked');
  sw.sync(true);
  assert.ok(e.held.has(KEY), 'held');
  sw.sync(true);
  assert.strictEqual(e.held.size, 1);

  // Pressed: the window in front is told first, then the menu opens at the pointer, kept on the display.
  e.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(e.wins.length, 1);
  const w = e.wins[0];
  assert.ok(/sendwin\.html$/.test(w.file), 'our own small window, not the system menu (that holds Windows’ main process up)');
  assert.strictEqual(w.o.x + w.o.width <= 1920, true, 'kept on the display');
  assert.strictEqual(w.o.y, 300);
  assert.deepStrictEqual(JSON.parse(w.query.items).filter((x) => x.pick !== undefined).map((x) => [x.label, x.pick]), [['Move to Ryzen9', 0], ['Show on Ryzen9', 1]]);
  assert.strictEqual(w.query.dir, 'ltr');
  w.ev['once:ready-to-show']();
  assert.strictEqual(w.shown, true);
  assert.deepStrictEqual(raised, [w], 'brought in front past the system’s focus rule');
  assert.ok(/menu open: 1 computer/.test(logs.at(-1)), 'said in the log');
  w.ev.blur(); // Windows kept it in the back: it never had the focus, so this isn't a click elsewhere
  assert.strictEqual(w.gone, false, 'not closed by a blur before it had the focus');
  w.ev.focus();
  // It may go nowhere else.
  let stopped = false;
  w.wc['will-navigate']({ preventDefault: () => { stopped = true; } }, 'https://example.com');
  assert.ok(stopped, 'no navigation away');
  assert.deepStrictEqual(w.openHandler(), { action: 'deny' });
  answer(w, 'nothing'); // an address it doesn't use: nothing
  assert.strictEqual(w.gone, false);

  // Show on Ryzen9 picked: that window, shown; the menu gone.
  answer(w, 'pick-' + pickOf(w, 'Show on Ryzen9'));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(sent, [['a', 7, true]]);
  assert.strictEqual(w.gone, true, 'gone once picked');
  w.ev.blur(); // blurred as it went: nothing more
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(logs.filter((m) => /closed/.test(m)).length, 1, 'closed once');
  assert.ok(/closed: show/.test(logs.at(-1)));

  // It didn't go: said.
  ok = false;
  e.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  const w2 = e.wins[1];
  answer(w2, 'pick-' + pickOf(w2, 'Move to Ryzen9'));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(sent.at(-1), ['a', 7, false]);
  assert.strictEqual(said.length, 1, 'a notification when it didn’t go');

  // Esc, or another window clicked: closed, nothing sent.
  e.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  answer(e.wins[2], 'close');
  assert.strictEqual(e.wins[2].gone, true);
  e.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  e.wins[3].ev['once:ready-to-show']();
  e.wins[3].ev.focus();
  e.wins[3].ev.blur();
  assert.strictEqual(e.wins[3].gone, true);
  assert.ok(/closed: another window/.test(logs.at(-1)));
  answer(e.wins[3], 'pick-0'); // a late answer from a closed menu: nothing
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(sent.length, 2, 'nothing sent by a closed menu');

  // The shortcut again while it's open closes it; one never used goes by itself.
  e.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  const w5 = e.wins.at(-1);
  e.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(w5.gone, true, 'the shortcut again closes it');
  assert.strictEqual(e.wins.at(-1), w5, 'and opens no other');
  const src = fs.readFileSync(path.join(__dirname, '../sendwin.js'), 'utf8');
  assert.ok(/OPEN_MS = 20000/.test(src) && /setTimeout\(\(\) => close\(w, 'not used'\), OPEN_MS\)/.test(src), 'one never used goes after 20 s');

  // A window that can't be told: the menu says why, nothing to send.
  const e2 = fakeElectron();
  const sw2 = sendWin({ log: () => {}, electron: e2, front: async () => { throw new Error('helper gone'); }, devices: () => devs, accepts: () => true, send: async () => assert.fail('nothing sent'), say: () => {} });
  sw2.sync(true);
  e2.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(JSON.parse(e2.wins[0].query.items).map((x) => [x.label, x.head, x.pick]), [['No window in front to send', true, undefined]]);

  // Right to left: the menu too.
  const e4 = fakeElectron();
  const sw4 = sendWin({ log: () => {}, electron: e4, rtl: () => true, front: async () => win, devices: () => devs, accepts: () => true, send: async () => true, say: () => {} });
  sw4.sync(true);
  e4.held.get(KEY)();
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(e4.wins[0].query.dir, 'rtl');

  // The page: answers only through its address, needs nothing of the app, and works from the keyboard.
  const page = fs.readFileSync(path.join(__dirname, '../sendwin-page.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../sendwin.html'), 'utf8');
  assert.ok(/default-src 'none'; script-src 'self'/.test(html), 'a tight CSP');
  assert.ok(/role="menu"/.test(html) && /'menuitem'/.test(page), 'a menu to a screen reader');
  for (const k of ['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End']) assert.ok(page.includes(`'${k}'`), k);
  assert.ok(!/require\(|ipcRenderer/.test(page), 'nothing of the app');

  // Let go: off, or no computer connected.
  sw.sync(false);
  assert.strictEqual(e.held.size, 0, 'let go');
  const e3 = fakeElectron();
  e3.taken.add(KEY);
  const sw3 = sendWin({ log: () => {}, electron: e3, front: async () => win, devices: () => devs, accepts: () => true, send: async () => true, say: () => {} });
  sw3.sync(true);
  assert.ok(/taken by another app/.test(sw3.error), 'a shortcut another app holds: said');

  // Each Multi-device main holds it with Move windows on and a computer connected (Linux: not on Wayland).
  const root = path.join(__dirname, '../..');
  for (const f of ['windows/mesh/main.js', 'linux/mesh/main.js', 'mac/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/require\('\.\.\/\.\.\/shared\/sendwin\.js'\)\.sendWin\(/.test(src), f + ' makes it');
    if (f.startsWith('windows')) assert.ok(/raise: \(w\) => \{[^\n]*winRaise/.test(src), 'Windows: the helper raises the menu');
    assert.ok(/sendWin\.sync\([^\n]*moveWindows[^\n]*connectedIds\(\)\.length > 0\)/.test(src), f + ' holds it while Move windows is on and a computer is connected');
  }
  assert.ok(/sendWin\.sync\(process\.env\.XDG_SESSION_TYPE !== 'wayland'/.test(fs.readFileSync(path.join(root, 'linux/mesh/main.js'), 'utf8')), 'Linux: not on Wayland');
  console.log('sendwin: ok');
})().catch((e) => { console.error(e); process.exit(1); });
