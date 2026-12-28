// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick on a real screen (shared/flick.js, flick-window.js, flick.html): what is told to the other device, what is let
// in, that nothing exists before the first animation, with it off, or after one, that the window takes no focus, and how
// smoothly it runs.
// Run: <electron> shared/test/flick-window.js   (SHOTS=<folder> keeps pictures, over a blue picture; SCENE=<plugin folder>/
// <page.html>, STYLE=<json> draws a plugin's scene instead)
'use strict';
if (!process.versions.electron) { console.log('flick-window: run with Electron to check the animation'); return; }
const { app, BrowserWindow, nativeImage, screen, desktopCapturer } = require('electron');
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Flick, clean } = require('../flick.js');
const { event } = require('../flick-window.js');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-flick-'));
app.setPath('userData', temp);
app.on('window-all-closed', () => {});
if (!process.env.SEE) app.on('browser-window-created', (_e, w) => w.setOpacity(0)); // not over someone's work; SEE=1 shows it
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error('flick-window timed out'); app.exit(1); }, 90000).unref();
const until = async (fn, what) => { for (let i = 0; i < 160; i++) { if (fn()) return; await wait(25); } assert.fail('never: ' + what); };

function picture() {
  const w = 320, h = 240, b = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; b[i] = 255 - y; b[i + 1] = 90 + x / 3; b[i + 2] = x / 1.4; b[i + 3] = 255; }
  return nativeImage.createFromBitmap(b, { width: w, height: h });
}

app.whenReady().then(async () => {
  // Told by another device: only what can be drawn, and nothing that isn't a picture.
  for (const bad of [null, 5, {}, { do: 'hold', side: 'middle' }, { do: 'run' }, { side: 'left' }]) assert.equal(clean(bad), null);
  const c = clean({ do: 'go', side: 'left', at: 7, count: 1e9, drag: 1, files: [{ name: 'a\nb', thumb: '"><script>' }, null, { name: 5 }, {}, {}] });
  assert.deepEqual([c.at, c.count, c.drag, c.files.length, c.files[0].name, 'thumb' in c.files[0]], [1, 99999, false, 3, 'a b', false]);
  assert.equal(clean({ do: 'at', at: NaN }).at, 0.5);
  const e = event({ side: 'right', at: 0.75, files: [] }, { width: 1600, height: 800 });
  assert.deepEqual([e.x, e.y, e.dx, e.land.y], [1600, 600, -1, 600]);

  const link = Object.assign(new EventEmitter(), { sent: [], send(m) { this.sent.push(m); }, current: { transport: 'wifi' } });
  const said = (what) => link.sent.filter((m) => m.do === what);
  const files = { flick: 'none', dragShow: false, acceptFromMac: true };
  let held = false;
  const f = new Flick({ settings: () => ({ files }), link, language: () => 'en', dragging: () => held, still: async () => shot });
  // A still to bend: this screen's own, taken once up front (WARP=0: none, the light alone).
  let shot = '';
  if (process.env.WARP !== '0') { const d = screen.getPrimaryDisplay().size, [src] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: d }); shot = 'data:image/jpeg;base64,' + src.thumbnail.toJPEG(85).toString('base64'); if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'still.jpg'), src.thumbnail.toJPEG(90)); }
  const pic = path.join(temp, 'Beach.jpg'), doc = path.join(temp, 'Report.pdf');
  fs.writeFileSync(pic, picture().toJPEG(85));
  fs.writeFileSync(doc, 'x');
  const none = (what) => { assert.equal(f.win, null, what); assert.equal(BrowserWindow.getAllWindows().length, 0, what); };

  // Off: no window, but the other device still hears of it (it has its own switch).
  link.emit('flick', { do: 'hold', side: 'left', at: 0.5 });
  f.cross({ side: 'right', at: 0.3, toAt: 0.6, paths: [pic, doc] });
  await until(() => said('pics').length, 'told, with pictures');
  const m = said('go')[0];
  assert.deepEqual([m.side, m.at, m.count, m.drag, m.files.map((x) => x.name)], ['left', 0.6, 2, true, ['Beach.jpg', 'Report.pdf']]);
  assert(said('pics')[0].files[0].thumb && !said('pics')[0].files[1].thumb);
  none('off');
  assert(f.preview(true));
  link.current = { transport: 'ble' };
  f.cross({ side: 'top', at: 0.3, paths: [pic] });
  await wait(400);
  assert.equal(said('go')[1].side, 'bottom');
  assert.equal(said('pics').length, 1, 'no picture over Bluetooth');
  link.current = { transport: 'wifi' };

  // The strip where the mouse isn't shared: held, moved, taken back; then dropped: sent.
  const sent = [], find = (side, at) => (side === 'left' ? { to: '', toSide: 'right', toAt: at } : null), send = (p, to) => sent.push([p, to]);
  link.sent.length = 0;
  f.strip({ do: 'hold', side: 'top', offset: 0.2, paths: [pic] }, find, send);
  f.strip({ do: 'drop' }, find, send);
  assert.deepEqual([link.sent.length, sent.length], [0, 0], 'no device there');
  f.strip({ do: 'hold', side: 'left', offset: 0.2, paths: [pic] }, find, send);
  f.strip({ do: 'at', offset: 0.3 }, find, send);
  f.strip({ do: 'off' }, find, send);
  f.strip({ do: 'drop' }, find, send);
  assert.deepEqual([link.sent.map((x) => x.do), sent.length], [['hold', 'at', 'off'], 0]);
  f.strip({ do: 'hold', side: 'left', offset: 0.2, paths: [pic, doc] }, find, send);
  f.strip({ do: 'drop' }, find, send);
  assert.deepEqual(sent, [[[pic, doc], '']]);
  assert.equal(said('go')[0].side, 'right');
  none('still off');

  // Files aren't let in: nothing is drawn either.
  files.flick = 'glow';
  files.dragShow = true;
  files.acceptFromMac = false;
  link.emit('flick', { do: 'hold', side: 'left', at: 0.5 });
  none('not let in');
  files.acceptFromMac = true;

  if (process.env.SCENE) {
    const dir = path.dirname(process.env.SCENE);
    f.windows = () => ({ scene: (_id, html) => ({ file: path.join(dir, html), webPreferences: { preload: path.join(__dirname, '../plugin-page-preload.js'), contextIsolation: true, sandbox: true } }) });
    f.setScene('test', { html: path.basename(process.env.SCENE), data: JSON.parse(process.env.STYLE || '{}') });
  }
  await until(() => said('pics').length, 'pictures of the last');
  const pics = said('pics')[0].files, one = [{ name: 'Beach.jpg', dir: false }], tell = (x) => link.emit('flick', x);
  const phone = [[0, { do: 'hold', side: 'right', at: 0.42, count: 1, files: one }], [120, { do: 'pics', files: pics.slice(0, 1) }], [900, { do: 'at', at: 0.5 }], [1000, { do: 'at', at: 0.58 }], [1700, { do: 'go', side: 'right', at: 0.58, count: 1, files: pics.slice(0, 1) }]];
  const runs = {
    'in-right': phone,
    'in-corner': [[0, { do: 'hold', side: 'right', at: 0.97, count: 2, files: pics }], [1500, { do: 'go', side: 'right', at: 0.97, count: 2, files: pics }]],
    'in-bottom': [[0, { do: 'go', side: 'bottom', at: 0.3, count: 3, files: [...pics, { name: 'Trip', dir: true }] }]],
    'taken-back': [[0, { do: 'hold', side: 'left', at: 0.5, count: 1, files: pics.slice(0, 1) }], [700, { do: 'off' }]],
    'carried': [[0, { do: 'go', side: 'left', at: 0.5, count: 1, drag: true, files: pics.slice(0, 1) }], [1300, () => { held = false; }]],
    // Let go, or taken back, before the first picture is up: over like any other, never held on the screen.
    'thrown-quick': [[0, { do: 'hold', side: 'left', at: 0.5, count: 1, files: one }], [15, { do: 'go', side: 'left', at: 0.5, count: 1, files: one }]],
    'out-left': [[0, () => f.cross({ side: 'left', at: 0.6, paths: [pic, doc] })]],
  };
  const shoot = !!process.env.SHOTS, only = process.env.ONLY && process.env.ONLY.split(',');
  for (const [name, steps] of Object.entries(runs)) {
    if (only && !only.includes(name)) continue;
    await wait(300);
    held = name === 'carried';
    const id = name, t0 = Date.now(), shots = [];
    for (const [ms, what] of steps) setTimeout(() => (typeof what === 'function' ? what() : tell({ id, ...what })), ms);
    await until(() => f.win && f.win.w && f.win.w.isVisible(), 'shown ' + name);
    const w = f.win.w, came = Date.now() - t0;
    assert(!w.isFocused() && !w.isFocusable(), 'takes no focus');
    await w.webContents.executeJavaScript('{const l=window.seen=[];(function f(n){if(l!==window.seen)return;l.push(n);requestAnimationFrame(f)})(performance.now())}0');
    app.getAppMetrics();
    while (!w.isDestroyed() && w.isVisible() && Date.now() - t0 < 9500) {
      if (shoot) { const i = await w.webContents.capturePage(); if (!w.isDestroyed() && w.isVisible()) shots.push([Date.now() - t0, i]); }
      await wait(shoot ? 25 : 20);
    }
    const ms = Date.now() - t0, cpu = app.getAppMetrics().map((x) => `${x.type} ${x.cpu.percentCPUUsage.toFixed(1)}%`).join(', ');
    assert(ms < 8800, `${name} ends by itself: ${ms} ms`);
    for (const [t, i] of shots) fs.writeFileSync(path.join(process.env.SHOTS, `${name}-${String(t).padStart(5, '0')}.png`), i.resize({ width: Number(process.env.WIDE) || 640 }).toPNG());
    const seen = w.isDestroyed() ? [] : await w.webContents.executeJavaScript('window.seen');
    const gaps = seen.slice(1).map((v, i) => v - seen[i]).sort((a, b) => a - b), q = (k) => (gaps.length ? gaps[Math.floor((gaps.length - 1) * k)].toFixed(1) : '?');
    console.log(`  ${name}: shown after ${came} ms, ${ms} ms in all; frames ${q(0.5)} ms, 95% ${q(0.95)}, 99% ${q(0.99)}, worst ${q(1)}; ${cpu}`);
  }
  // Taken back before anything shows: nothing does. Held with nothing more heard: it goes by itself.
  if (!only || only.includes('ends')) {
    await wait(300);
    tell({ id: 'gone', do: 'hold', side: 'left', at: 0.5, count: 1, files: one });
    tell({ id: 'gone', do: 'off' });
    await wait(700);
    assert(!f.win.w || !f.win.w.isVisible(), 'taken back at once: not shown');
    tell({ id: 'silent', do: 'hold', side: 'left', at: 0.5, count: 1, files: one });
    await until(() => f.win.w && f.win.w.isVisible(), 'shown silent');
    const t0 = Date.now();
    while (f.win.w && f.win.w.isVisible() && Date.now() - t0 < 14000) await wait(50);
    assert(Date.now() - t0 < 12500, 'held for good: ' + (Date.now() - t0) + ' ms');
  }
  // A scene with a light: our own page under it, that alone gets the still of the screen, and neither is left behind.
  if (!only || only.includes('light')) {
    fs.writeFileSync(path.join(temp, 'scene.html'), '<script>TwinDesk.onMessage((m) => { (window.got ||= []).push(m); if (m.do === "go") setTimeout(() => TwinDesk.close(), 1500); });</script>');
    f.windows = () => ({ scene: () => ({ file: path.join(temp, 'scene.html'), webPreferences: { preload: path.join(__dirname, '../plugin-page-preload.js'), contextIsolation: true, sandbox: true } }) });
    f.setScene('test', { html: 'scene.html', light: '#ff3326' });
    tell({ id: 'light', do: 'hold', side: 'left', at: 0.4, count: 1, files: one });
    await until(() => f.win.w && f.win.w.isVisible(), 'shown light');
    const below = f.win.under.w;
    await wait(150);
    assert(below.isVisible() && !below.isFocusable(), 'the light is under it');
    const told = await f.win.w.webContents.executeJavaScript('window.got');
    assert.deepEqual([told[0].do, told[0].screen, told[0].light], ['hold', undefined, undefined], 'the scene never gets the screen');
    assert.deepEqual(await below.webContents.executeJavaScript('[s.tint[0], s.phase, pile.style.display]'), [1, 'hold', 'none'], 'red, and no files in it');
    await wait(900);
    if (shoot) fs.writeFileSync(path.join(process.env.SHOTS, 'light-held.png'), (await below.webContents.capturePage()).toPNG());
    tell({ id: 'light', do: 'go', side: 'left', at: 0.4, count: 1, files: one });
    await wait(260);
    if (shoot) fs.writeFileSync(path.join(process.env.SHOTS, 'light-go.png'), (await below.webContents.capturePage()).toPNG());
    assert.equal(await below.webContents.executeJavaScript('s.phase'), 'go');
  }
  await until(() => !f.win.w && !BrowserWindow.getAllWindows().length, 'its window goes');
  console.log('flick-window: ok');
  app.exit(0);
}).catch((err) => { console.error(err); app.exit(1); });
