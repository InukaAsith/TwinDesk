// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The screen window's toolbar on the side chosen (Receive screen › Toolbar), in the real windows of Windows, Linux and
// the Mac: out of sight until the pointer reaches its edge, in at that edge and at no other; None: never; a change is live.
// Run with Electron: electron shared/test/screen-bar-window.js   (TWINDESK_SHOTS=<folder>: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('screen-bar-window: run with Electron to check the actual windows');
  return;
}
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');
const ROOT = path.join(__dirname, '..', '..');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'td-bar-')));
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 900, H = 600;
const AT = { top: [450, 5], bottom: [450, H - 5], left: [5, 300], right: [W - 5, 300], none: [450, 300] };

async function one([os_, page, preload, say]) {
  const win = new BrowserWindow({ show: false, width: W, height: H, useContentSize: true, webPreferences: { preload: path.join(ROOT, os_, preload), sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
  await win.loadFile(path.join(ROOT, os_, page));
  await win.webContents.insertCSS('#bar { transition: none !important; }');
  const js = (c) => win.webContents.executeJavaScript(c);
  const move = async ([x, y]) => { win.webContents.sendInputEvent({ type: 'mouseMove', x, y }); await delay(80); };
  // Where it is: '' out of the window (or not there), else the edge it stands at.
  const where = () => js(`(() => { const r = document.getElementById('bar').getBoundingClientRect();
    if (!r.width || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return '';
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return 'cut off';
    const gaps = { top: r.top, bottom: innerHeight - r.bottom, left: r.left, right: innerWidth - r.right };
    return Object.keys(gaps).sort((a, b) => gaps[a] - gaps[b])[0]; })()`);
  await move(AT.none);
  for (const side of [undefined, 'bottom', 'left', 'right', 'none', 'top']) {
    say(win.webContents, side);
    await delay(50);
    const at = side || 'top';
    await js(`document.getElementById('bar').classList.remove('show')`);
    for (const edge of ['top', 'bottom', 'left', 'right'].filter((x) => x !== at)) { await move(AT[edge]); assert.strictEqual(await where(), '', `${os_}: ${at}, pointer at the ${edge}`); }
    if (at !== 'none') {
      await move(AT[at]);
      assert.strictEqual(await where(), at, `${os_}: ${at}`);
      if (process.env.TWINDESK_SHOTS) { await delay(120); fs.writeFileSync(path.join(process.env.TWINDESK_SHOTS, `bar-${os_}-${at}.png`), (await win.webContents.capturePage()).toPNG()); }
    }
    await move(AT.none);
  }
  win.destroy();
}

app.whenReady().then(async () => {
  const pc = (c, bar) => { c.send('remote', { on: true, remote: true, mode: 'extend', modes: ['extend', 'mirror'] }); c.send('pacing', { pacing: 'fast', framegen: false, bar }); };
  const mac = (c, bar) => { c.send('pcview', { t: 'remote', on: true, remote: true, mode: 'extend', modes: ['extend', 'mirror'] }); c.send('pcview', { t: 'pacing', pacing: 'fast', framegen: false, bar }); };
  await Promise.all([['windows', 'monitor.html', 'preload-monitor.js', pc], ['linux', 'monitor.html', 'preload-monitor.js', pc], ['mac', 'pcview.html', 'preload-pcview.js', mac]].map(one));
  for (const o of ['windows', 'linux']) {
    const S = require(path.join(ROOT, o, 'settings.js'));
    assert.deepStrictEqual([undefined, 'left', 'none', 'middle'].map((bar) => S.normalize({ monitor: { bar } }).monitor.bar), ['top', 'left', 'none', 'top']);
  }
  console.log('screen-bar-window: windows, linux, mac: ok');
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
