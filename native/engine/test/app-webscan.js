// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share to a browser in TwinDesk without Node.js: a real browser opens what the QR code says, and this screen plays there with nothing
// pressed: no pairing page, no Open. Again with the same browser, and after it was removed here.
//   node native/engine/test/app-webscan.js [twindesk-engine]   Linux; needs Xvfb, native/screen built, and playwright
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('playwright');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine'), PORT = 48570;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdscan-')), data = path.join(home, 'data');
fs.mkdirSync(data);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { await fn(); console.log(`ok   ${what}, ${Date.now() - at} ms`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };

(async () => {
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48560, udpPort: 48561 }, updates: { auto: false }, setup: { done: true, skipped: [] }, web: { on: false, port: PORT } }));
  const x = cp.spawn('Xvfb', [':97', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const w = new Win(exe, path.join(ROOT, 'linux'), data, { TWINDESK_SHELL_QUIET: '1', DISPLAY: ':97', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' });
  let b;
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 80000).unref();
  const web = () => w.state.web;
  try {
    await w.up();
    await w.call('webSet', { on: true, screen: true });
    await until('running', () => web().running && web().links, 15000);
    b = await chromium.launch();
    const phone = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' });
    const scan = async () => {
      const p = await phone.newPage(), seen = [];
      p.on('pageerror', (e) => seen.push(e.message));
      await p.goto(`${web().links.qr.replace(web().links.ip, "127.0.0.1")}&go=screen`); // the QR code, on an address no proxy takes
      try {
        await until('a picture', async () => {
          const f = p.frames().find((y) => /\/td\/viewer/.test(y.url()));
          return f && f.evaluate(() => [...document.querySelectorAll('video')].some((v) => v.videoWidth > 0 && v.currentTime > 0)).catch(() => false);
        }, 20000);
      } catch (e) {
        throw new Error(`${e.message}: ${JSON.stringify(web().screen)} ${seen.join('; ')} ${(await p.evaluate(() => document.body.innerText)).slice(0, 300)}`);
      }
      if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
      if (await p.locator('.opening').count()) throw new Error('still covered');
      if (await p.locator('.code-boxes').count()) throw new Error('the pairing page');
      if (seen.length) throw new Error(seen.join('; '));
      return p;
    };
    let p;
    await step('scanned: this screen plays there', async () => { p = await scan(); });
    await step('the same browser scans again', async () => { await p.close(); p = await scan(); if (web().devices.length !== 1) throw new Error(`${web().devices.length} devices`); });
    await step('removed here, and scanned again', async () => { await p.close(); await w.call('webForget', web().devices[0].id); await until('gone', () => !web().devices.length); p = await scan(); });
  } catch (e) { bad++; console.log('FAIL ' + e.message + '\n' + w.log.slice(-2500)); }
  if (b) await b.close();
  clean();
  process.exit(bad ? 1 : 0);
})();
