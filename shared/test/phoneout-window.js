// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Dragging out of Photos and Phone Files and playing a video, on the real pages (Windows' or Linux's,
// one-to-one and Multi-device) with the real PhoneHub and shared/phoneout.js: the phone is made up.
// A drag begun with the mouse fetches the item and hands the system a real file; let go early, nothing is
// dropped; let go on the item, it isn't a click; a video plays, one that can't says so; Files › Recent.
// Run: <electron> shared/test/phoneout-window.js   (TWINDESK_PLATFORM=linux; SHOTS=<folder> keeps pictures;
// VIDEO=<file> plays that one; ONLY=one or ONLY=mesh: that mode alone)
'use strict';
if (!process.versions.electron) {
  console.log('phoneout-window: run with Electron to check the actual pages');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');
const T = P.T;
const ROOT = path.resolve(__dirname, '../..');
const PLATFORM = process.env.TWINDESK_PLATFORM === 'linux' ? 'linux' : 'windows';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-phoneout-'));
app.setPath('userData', temp);
app.setPath('temp', temp);
if (!process.env.VIDEO) app.commandLine.appendSwitch('disable-gpu'); // an iPhone's HEVC needs the graphics card
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
setTimeout(() => { console.error('phoneout-window timed out'); app.exit(1); }, 90000).unref();
const JPG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const MP4 = Buffer.from('AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAANYbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAoN0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAAAkAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAQAAABAAAAAAH7bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAKABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABpm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAWZzdGJsAAAAwnN0c2QAAAAAAAAAAQAAALJhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAJABIAAAASAAAAAAAAAABFUxhdmM2MS4xOS4xMDAgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAAOGF2Y0MBZAAK/+EAGmdkAAqscgREf58BEAAAAwAQAAADAKDxIlhGAQAHaOhDgTSyLP34+AAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAALAAAACwAAAAAYc3R0cwAAAAAAAAABAAAABQAACAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABhjdHRzAAAAAAAAAAEAAAAFAAAQAAAAABxzdHNjAAAAAAAAAAEAAAABAAAABQAAAAEAAAAoc3RzegAAAAAAAAAAAAAABQAAAOgAAAAZAAAAIgAAAB8AAAAeAAAAFHN0Y28AAAAAAAAAAQAAA4gAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYxLjcuMTAwAAAACGZyZWUAAAFobWRhdAAAAORliIEAE/9dl439xBX5aUbJZPPTAQLNjfyHPRwhUiZAP19YkN0d4kjeBF0o7psLCZLomv/BWRu3VXZ3nNGe5siCYTeWJ3tGB7P8jy2TPi5PynP3XBVEwyRvxEalGmY+cp7yT2JGnppUzwXhqe0IVpBHDrCUrR2n14LbN/pgEqxDBANzYxCzJVVQx4CCm/DHWYBSRkej4PfdJQ6X17eALPMaZh0xK7EIWBQWS/KabxglmPTPF80Vm7+d+QrBg6p9Qyq52iWteYrxGp5dXxopTrgk2yI/xV6X3ep4pWeVP0fbz/BP5eEAAAAVQZoILYk/skZkvvOIodGFvUnOWviqAAAAHkGaEEvwIGTKYTe5kQ0IGnmvhEVlge5PKnMjAOzY+QAAABtBmhhpPAgeTKYER7uHassmdzryyVlZnyKT74AAAAAaQZogiXwIH5MpgEZ/xO6YrcvtiwDSTkBGNYE=', 'base64'); // 64 × 36, one second
const until = async (fn, what) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await delay(50); } assert.fail(`never: ${what}`); };

async function page(mode, phoneOs) {
  const dir = path.join(ROOT, mode);
  const settings = require(path.join(dir, 'settings.js')).normalize({ ui: { tab: 'connection', language: 'en' }, setup: { done: true }, hub: { media: true, files: true } });
  const conn = { id: 'ph', name: 'Phone', os: phoneOs };
  // The phone, and the receiver its files come through.
  const asked = [], waiting = [], drags = [];
  let auto = true;
  const bodies = { v2: process.env.VIDEO ? fs.readFileSync(process.env.VIDEO) : MP4, v3: Buffer.from('no video at all') };
  const give = () => { for (const w of waiting.splice(0)) w(); };
  const expected = new Map();
  const server = Object.assign(new EventEmitter(), { current: { deviceId: 'ph', os: phoneOs, name: 'Phone', transport: 'wifi' }, sendToClient(m) {
    asked.push(m);
    const reply = (o) => setImmediate(() => server.emit(`t:${o.t}`, o, server.current));
    if (m.t === T.MEDIA_ALBUMS) reply({ t: T.MEDIA_ALBUMS, items: [] });
    if (m.t === T.MEDIA_LIST) reply({ t: T.MEDIA_LIST, kind: m.kind, before: m.before, more: false, items: [
      { id: 'i1', name: 'IMG_1.jpg', size: 7, at: 3 }, { id: 'v2', name: 'IMG_2.mov', size: 0, at: 2, video: true, dur: 1000 }, { id: 'v3', name: 'IMG_3.mov', size: 5, at: 1, video: true, dur: 1000 }, { id: 'i4', name: 'IMG_4.jpg', size: 7, at: 1 }] });
    if (m.t === T.MEDIA_THUMB) for (const id of m.ids) reply({ t: T.MEDIA_THUMB, id, data: JPG });
    if (m.t === T.MEDIA_VIEW) reply({ t: T.MEDIA_VIEW, id: m.id, data: JPG });
    if (m.t === T.FS_LIST) reply({ t: T.FS_LIST, path: m.path, items: [{ name: 'DCIM', dir: true, at: 1, n: 2 }, { name: 'a b.pdf', dir: false, size: 7, at: 1 }] });
    if (m.batch && (m.t === T.MEDIA_BACKUP || m.t === T.FS_SAVE)) {
      waiting.push(() => {
        const e = expected.get(m.batch);
        if (!e) return;
        const name = m.id ? { i1: 'IMG_1.jpg', v2: process.env.VIDEO ? path.basename(process.env.VIDEO) : 'IMG_2.mp4', v3: 'IMG_3.mp4', i4: 'IMG_4.jpg' }[m.id] : path.basename(m.paths[0]);
        const to = path.join(e.to, name);
        if (name === 'DCIM') { fs.mkdirSync(to); fs.writeFileSync(path.join(to, 'x.jpg'), 'picture'); } else fs.writeFileSync(to, bodies[m.id] || 'picture');
        e.on({ ok: true, placed: [to] });
      });
      if (auto) setTimeout(give, 60);
    }
  } });
  const receiver = { expectBackup: (b, to, on) => expected.set(b, { to, on }), stopBatch: (b) => expected.delete(b), progress: () => ({ got: 3, total: 10 }), recentOf: () => [] };
  const hub = new PhoneHub({ server, getSettings: () => settings, save() {}, backup: { file: path.join(temp, 'none.json'), receiver: () => receiver } });
  const saved = path.join(temp, 'Saved.txt');
  fs.writeFileSync(saved, 'hello');
  const recent = [{ name: 'Saved.txt', path: saved, at: 5, ok: true, from: 'ph' }, { name: 'lost', path: '', at: 4, ok: false }];
  const build = () => ({
    ...settings, device: { id: 'local', name: 'This PC' }, peer: conn, peers: [{ ...conn, connected: true, selected: true, state: 'connected' }], mesh: { selectedId: 'ph' },
    link: { state: 'connected', macName: 'Phone', rtt: 3 }, session: { ...conn, role: 'guest' }, peerSession: { ...conn, role: 'guest' }, paired: null, guests: [], found: [], addresses: [], discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' },
    clipboard: { ...settings.clipboard, history: [] }, camera: { on: false }, vcam: {}, pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '/tmp', recent, smb: {}, incoming: {}, drag: {}, clip: {} }, notifs: { ...settings.notifs, history: [], apps: [] },
    phone: { nearby: [{ ...conn, connected: true }], connected: { ...conn, rttMs: 4 }, assets: 1, settings: settings.phone, info: { battery: 65 }, bridge: { state: 'off', windows: [] }, ctl: { can: {} }, top: [] },
    setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' }, web: { cfg: { ...settings.web }, devices: [] }, hub: hub.view, about: { app: { name: 'TwinDesk', version: '1' }, pc: {} }, updates: {},
  });
  const win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: { preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  win.webContents.on('console-message', ({ message }) => { if (/Uncaught|render .*:|build .*:|hub .*:|Refused to|violates/.test(message) && !/remote method 'soundSpeakers'/.test(message)) errors.push(`${mode}: ${message}`); });
  win.webContents.startDrag = (d) => drags.push(d); // the system's drag would wait for a real mouse
  const push = () => win.webContents.send('state', build());
  hub.on('change', push);
  hub.on('data', (m) => win.webContents.send('hub', m));
  hub.on('drag', (d) => win.webContents.startDrag(d));
  require(path.join(dir, 'ipc.js'))({
    settings, buildState: build, save() {}, push, onLanguage() {}, phone: { assetsView: () => ({}) }, phoneViews: {}, fileRecv: { recent },
    link: { peerOs: 'win' }, peerApps: { refresh() {} }, apps: { refresh() {} }, hub: Object.assign(() => hub, { bus: { onPeer() {}, on() {} } }), phoneHub: () => hub,
  });
  const read = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => { if (!process.env.SHOTS) return; await delay(700); fs.writeFileSync(path.join(process.env.SHOTS, `${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  const at = (sel) => read(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'nearest', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.left + Math.min(60, r.width / 2)), y: Math.round(r.top + r.height / 2) }; })()`);
  const mouse = (type, p, held = true) => win.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1, modifiers: held ? ['leftButtonDown'] : [] });
  const press = async (sel) => { const p = await at(sel); mouse('mouseMove', p, false); mouse('mouseDown', p); await delay(30); for (const d of [4, 9, 15]) { mouse('mouseMove', { x: p.x + d, y: p.y }); await delay(20); } return p; };
  const names = (d) => (d.files || [d.file]).map((f) => path.basename(f));
  try {
    await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en' } });
    await until(() => read('!!UI.state'), 'the window');
    hub.started();
    const files = phoneOs === 'ios' ? { perm: 'ok', one: true } : { perm: 'ok', one: true, folders: true };
    server.emit(`t:${T.HUB_STATE}`, { media: { perm: 'ok', backup: true }, files }, server.current);
    push();
    await delay(150);

    // ---- Photos ----
    win.webContents.send('go', 'media');
    await until(() => read(`document.querySelectorAll('.hub-tile img[src]').length === 4`), 'the tiles');
    await delay(400);
    let p = await press('.hub-tile[data-id="i1"]');
    await until(() => drags.length === 1, 'the photo’s drag');
    assert.deepStrictEqual(names(drags[0]), ['IMG_1.jpg']);
    assert.strictEqual(fs.readFileSync(drags[0].file, 'utf8'), 'picture');
    assert.ok(!drags[0].icon.isEmpty(), 'macOS refuses a drag without a picture');
    mouse('mouseUp', p, false);
    await delay(60);
    assert.ok(await read(`document.querySelector('.hub-viewer').hidden`), 'let go on the tile: not a click');
    // Let go before it's here: kept, nothing dropped; the next drag starts at once.
    auto = false;
    p = await press('.hub-tile[data-id="i4"]');
    await until(() => waiting.length === 1, 'asked for');
    await until(() => read(`/Fetching/.test(document.querySelector('.hub-media-status').textContent)`), 'its progress');
    mouse('mouseUp', p, false);
    await delay(60);
    give();
    await until(() => read(`document.querySelector('.hub-media-status').textContent === 'Ready to drag'`), 'ready');
    assert.strictEqual(drags.length, 1);
    p = await press('.hub-tile[data-id="i4"]');
    await until(() => drags.length === 2, 'at once');
    mouse('mouseUp', p, false);
    assert.strictEqual(asked.filter((m) => m.id === 'i4' && m.t === T.MEDIA_BACKUP).length, 1, 'fetched once');
    auto = true;
    // Several selected: all of them.
    await read(`[...document.querySelectorAll('.hub-media-bar button')].find((b) => b.textContent === 'Select').click(); for (const id of ['i1', 'v3']) document.querySelector('.hub-tile[data-id="' + id + '"]').click()`);
    p = await press('.hub-tile[data-id="i1"]');
    await until(() => drags.length === 3, 'both');
    assert.deepStrictEqual(names(drags[2]), ['IMG_1.jpg', 'IMG_3.mp4']);
    mouse('mouseUp', p, false);
    await read(`[...document.querySelectorAll('.hub-media-bar button')].find((b) => b.textContent === 'Done').click()`);

    // ---- a video ----
    await delay(60);
    await read(`document.querySelector('.hub-tile[data-id="v2"]').click()`);
    assert.ok(await read(`!document.querySelector('.hub-play').hidden`), 'Play over its still');
    assert.ok(!asked.some((m) => m.t === T.MEDIA_BACKUP && m.id === 'v2'), 'nothing fetched before Play');
    await shot('video');
    auto = false;
    await read(`document.querySelector('.hub-play').click()`);
    await until(() => read(`/30%/.test(document.querySelector('.hub-play-label').textContent)`), 'how far it is');
    await shot('video-fetching');
    give();
    auto = true;
    await until(() => read(`(() => { const v = document.querySelector('video.hub-big'); return !v.hidden && v.currentTime > 0.2 && v.videoWidth > 0; })()`), 'the video playing');
    assert.strictEqual(await read(`document.querySelector('.hub-play').hidden`), true);
    assert.ok(fs.existsSync(fileURLToPath(await read(`document.querySelector('video.hub-big').src`))));
    await shot('video-playing');
    await read(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`); // the next: a file no player reads
    assert.ok(await read(`document.querySelector('video.hub-big').hidden && !document.querySelector('.hub-play').hidden`));
    await read(`document.querySelector('.hub-play').click()`);
    await until(() => read(`/can’t be played here/.test(document.querySelector('.hub-play-label').textContent)`), 'it says so');
    await shot('video-cannot');
    await read(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    assert.ok(await read(`document.querySelector('.hub-play').hidden && document.querySelector('.hub-play-label').hidden`), 'a photo: no Play');
    p = await press('img.hub-big');
    await until(() => drags.length === 4, 'the big picture');
    assert.deepStrictEqual(names(drags[3]), ['IMG_4.jpg']);
    mouse('mouseUp', p, false);
    await read(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

    // ---- Phone Files ----
    win.webContents.send('go', 'pfiles');
    await until(() => read(`document.querySelectorAll('.hub-fs-row').length === 2`), 'the rows');
    await delay(400);
    await read(`document.querySelectorAll('.hub-fs-row').forEach((r, i) => { r.id = 'fs' + i; })`);
    p = await press('#fs1');
    await until(() => drags.length === 5, 'the file’s drag');
    assert.deepStrictEqual(names(drags[4]), ['a b.pdf']);
    mouse('mouseUp', p, false);
    p = await press('#fs0');
    if (files.folders) {
      await until(() => drags.length === 6, 'the folder’s drag');
      assert.ok(fs.existsSync(path.join(drags[5].file, 'x.jpg')), 'with what’s in it');
    } else {
      await until(() => read(`/Update TwinDesk/.test(document.querySelector('.hub-fs-status').textContent)`), 'an older app: it says so');
      assert.strictEqual(drags.length, 5);
    }
    mouse('mouseUp', p, false);
    await delay(60);
    await hub.upload('', [drags[4].file]); // dropped back on the page
    assert.ok(!asked.some((m) => m.t === T.FS_EXPECT), 'not sent back to the phone');

    // ---- Files › Recent ----
    win.webContents.send('go', 'files');
    const row = `[...document.querySelectorAll('#page-files .row')].filter((r) => r.draggable)`;
    await until(async () => (await read(`${row}.length`)) === 1, 'the received file');
    await read(`${row}[0].id = 'got'`);
    await shot('files');
    const n = drags.length;
    p = await press('#got');
    await until(() => drags.length === n + 1, 'its drag');
    assert.strictEqual(drags[n].file, saved);
    mouse('mouseUp', p, false);

    // The phone goes away in the middle of one.
    hub.stopped();
    assert.strictEqual(hub.out.items.size, 0);
    await delay(700);
    assert.strictEqual(hub.out.tick, null, 'nothing runs');
  } finally {
    if (hub.out) hub.out.close();
    win.destroy();
    ipcMain.removeAllListeners();
    for (const ch of [...(ipcMain._invokeHandlers ? ipcMain._invokeHandlers.keys() : [])]) ipcMain.removeHandler(ch);
  }
}

app.whenReady().then(async () => {
  if (process.env.ONLY !== 'mesh') await page(PLATFORM, 'android');
  if (process.env.ONLY !== 'one') await page(path.posix.join(PLATFORM, 'mesh'), 'ios');
  assert.deepStrictEqual(errors, []);
  console.log('phoneout-window: ok');
  app.exit(0);
}).catch((e) => { console.error(e, errors); app.exit(1); });
app.on('quit', () => { try { fs.rmSync(temp, { recursive: true, force: true }); } catch (_) {} });
