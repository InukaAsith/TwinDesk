// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The On-screen gamepad (#776): the phone's Remote gamepad (android/…/web/remote.html) over the computer's screen.
// See-through, the person's own layout and buttons, the empty places a touchpad, its controls hidden while a
// controller is used, and the Remote page itself as it was. Under plain node: skipped. SHOTS=<folder>: a picture.
'use strict';

if (!process.versions.electron) { console.log('remote-over-window: skipped (needs Electron)'); process.exit(0); }
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'td-over-')));
app.disableHardwareAcceleration();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const end = setTimeout(() => { console.error('remote-over-window: too long'); app.exit(1); }, 40000);
const PAGE = path.join(__dirname, '../../android/app/src/main/assets/web/remote.html');

async function open(over) {
  const pre = path.join(app.getPath('userData'), `td-${over}.js`);
  fs.writeFileSync(pre, `const log = []; window.__log = log;
window.TD = { lang: () => 'en', over: () => ${over}, send: (s) => log.push(JSON.parse(s)), event: (n) => log.push({ event: n }), ready() {}, tick() {}, haptic() {}, setPad() {}, setOpacity: (v) => log.push({ opacity: v }), setLayout: (s) => log.push({ layout: JSON.parse(s) }), motion() {}, pad() {} };`);
  const w = new BrowserWindow({ width: 800, height: 360, useContentSize: true, show: true, frame: false, transparent: true, webPreferences: { preload: pre, contextIsolation: false, nodeIntegration: false, sandbox: false, backgroundThrottling: false } });
  const errors = [];
  w.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  await w.loadFile(PAGE);
  const js = (s) => w.webContents.executeJavaScript(s);
  await js('Element.prototype.setPointerCapture = () => {}; undefined');
  return {
    w, js, errors,
    recv: (m) => js(`tdRecv(${JSON.stringify(m)}); undefined`),
    log: async () => { await wait(60); return js('__log.splice(0)'); },
    // What a finger at x, y is on, and the event sent there.
    hit: (x, y) => js(`(() => { const e = document.elementFromPoint(${x}, ${y}); return e ? e.id || e.dataset.id || e.tagName : ''; })()`),
    touch: (type, x, y) => js(`document.elementFromPoint(${x}, ${y}).dispatchEvent(new PointerEvent('${type}', { pointerId: 7, bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y} })); undefined`),
    vis: (sel) => js(`(() => { const s = getComputedStyle(document.querySelector('${sel}')); return s.display !== 'none' && s.visibility !== 'hidden'; })()`),
  };
}

app.whenReady().then(async () => {
  const layout = { items: { ls: { x: 0.3, y: 0.6 }, r3: { hide: true } }, custom: [{ id: 'cmine', label: 'Map', key: 'KeyM', x: 0.5, y: 0.75, s: 1 }] };
  const opts = { t: 'opts', mode: 'gamepad', name: 'PC', me: 'Phone', connected: true, os: 'win', speed: 1, tap: true, pad: { a: 'Space' }, layout, opacity: 0.5 };
  const p = await open(true);
  await p.recv(opts);
  await p.recv({ t: 'remote.state', allowed: true, pad: true });
  await wait(200);
  const img = await p.w.webContents.capturePage();
  if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'over.png'), img.toPNG());
  const { width, height } = img.getSize(), bits = img.toBitmap();
  const alpha = (x, y) => bits[(Math.round(y * height / 360) * width + Math.round(x * width / 800)) * 4 + 3];
  assert.strictEqual(alpha(400, 200), 0, 'the picture shows where there is no control');
  const lt = alpha(60, 20);
  assert.ok(lt > 90 && lt < 170, `a control is half see-through (${lt})`);
  await p.recv({ ...opts, opacity: 1 });
  assert.strictEqual(await p.js("getComputedStyle(document.getElementById('game')).opacity"), '1', 'as solid as chosen');

  // The person's own layout and button.
  const ls = await p.js("(() => { const r = document.getElementById('ls').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()");
  assert.deepStrictEqual(ls, [240, 216]);
  assert.strictEqual(await p.vis('#g-r3'), false);
  assert.strictEqual(await p.hit(400, 270), 'cmine');
  await p.log();
  await p.touch('pointerdown', 400, 270); await p.touch('pointerup', 400, 270);
  assert.deepStrictEqual((await p.log()).map((m) => [m.t, m.code]), [['remote.kd', 'KeyM'], ['remote.ku', 'KeyM']]);

  // An empty place is the touchpad: a tap clicks, a slide moves. Under the viewer's handle the bar starts lower.
  assert.strictEqual(await p.hit(400, 150), 'pad');
  await p.touch('pointerdown', 400, 150); await p.touch('pointerup', 400, 150);
  assert.deepStrictEqual((await p.log()).map((m) => m.t), ['remote.md', 'remote.mu']);
  await p.touch('pointerdown', 400, 150); await p.touch('pointermove', 420, 150); await p.touch('pointerup', 420, 150);
  assert.ok((await p.log()).every((m) => m.t === 'remote.mm' && m.dx > 0));
  assert.ok(await p.js("document.getElementById('top').getBoundingClientRect().top >= 24"));

  // A controller the app itself sends (iPhone): the touch controls hide until a touch.
  await p.recv({ ...opts, nativePad: true });
  assert.strictEqual(await p.vis('#g-lt'), false);
  await p.touch('pointerdown', 400, 150); await p.touch('pointerup', 400, 150);
  assert.strictEqual(await p.vis('#g-lt'), true);
  await p.log();

  // Edit works there too, and its close only closes the gamepad.
  await p.js("document.getElementById('b-edit').click()");
  assert.strictEqual(await p.hit(400, 150), 'game', 'no clicks on the computer while editing');
  await p.js("(() => { const o = document.getElementById('edit-opacity'); o.value = '30'; o.oninput(); o.onchange(); })()");
  assert.strictEqual(await p.js("getComputedStyle(document.getElementById('game')).opacity"), '0.3', 'seen as it is dragged');
  assert.ok((await p.log()).some((m) => m.opacity === 30), 'and kept');
  if (process.env.SHOTS) { await wait(150); fs.writeFileSync(path.join(process.env.SHOTS, 'edit.png'), (await p.w.webContents.capturePage()).toPNG()); }
  await p.js("document.getElementById('edit-fold').click()");
  assert.deepStrictEqual([await p.vis('#edit-done'), await p.vis('#edit-fold')], [false, true], 'the edit bar folds away');
  await p.js("document.getElementById('edit-fold').click()");
  assert.strictEqual(await p.vis('#edit-done'), true);
  await p.js("document.getElementById('edit-done').click(); document.getElementById('b-close').click()");
  assert.ok((await p.log()).some((m) => m.event === 'close'));

  // Its bar folds to the arrow, and stays so.
  await p.js("document.getElementById('b-bar').click()");
  assert.deepStrictEqual([await p.vis('#b-edit'), await p.vis('#b-close'), await p.vis('#b-bar')], [false, false, true]);
  assert.strictEqual((await p.log()).find((m) => m.layout).layout.bar, false);
  if (process.env.SHOTS) { await wait(150); fs.writeFileSync(path.join(process.env.SHOTS, 'folded.png'), (await p.w.webContents.capturePage()).toPNG()); }
  await p.js("document.getElementById('b-bar').click()");
  assert.strictEqual(await p.vis('#b-edit'), true);
  await p.log();

  // The Remote page itself: not see-through, no touchpad under it.
  const q = await open(false);
  await q.recv(opts);
  assert.strictEqual(await q.js("getComputedStyle(document.body).backgroundColor"), 'rgb(11, 11, 13)');
  assert.deepStrictEqual([await q.vis('#pad-view'), await q.vis('#b-bar')], [false, false]);
  assert.strictEqual(await q.js("getComputedStyle(document.getElementById('game')).opacity"), '1');
  assert.deepStrictEqual([...p.errors, ...q.errors], []);
  console.log('remote-over-window: ok');
  clearTimeout(end);
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
