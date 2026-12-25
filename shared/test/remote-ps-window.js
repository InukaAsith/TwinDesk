// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's Remote page as a DualShock (android/…/web/remote.js), in a window with the app's side made up: the look follows
// the computer's controller, its own places, the PS button, the touchpad, the gyro, and an Xbox one as it was.
// Under plain node: skipped. SHOTS=<folder>: a picture of each look.
'use strict';

if (!process.versions.electron) { console.log('remote-ps-window: skipped (needs Electron)'); process.exit(0); }
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'td-ps-')));
app.disableHardwareAcceleration();
const PRE = path.join(app.getPath('userData'), 'td.js');
fs.writeFileSync(PRE, `const log = []; window.__log = log;
window.TD = { lang: () => 'en', post: (s) => log.push(typeof s === 'string' ? JSON.parse(s) : s), send: (s) => log.push(typeof s === 'string' ? JSON.parse(s) : s), event: (n) => log.push({ event: n }), ready() {}, tick() {}, haptic() {}, setPad() {}, setLayout: (s) => log.push({ layout: JSON.parse(s) }), motion: (on) => log.push({ motion: on }), pad: (...a) => log.push({ hid: a }) };`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const end = setTimeout(() => { console.error('remote-ps-window: too long'); app.exit(1); }, 50000);

app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 860, height: 400, useContentSize: true, show: true, webPreferences: { preload: PRE, contextIsolation: false, nodeIntegration: false, sandbox: false, backgroundThrottling: false } });
  const errors = [];
  w.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  await w.loadFile(path.join(__dirname, '../../android/app/src/main/assets/web/remote.html'));
  const js = (s) => w.webContents.executeJavaScript(s);
  const recv = (m) => js(`tdRecv(${JSON.stringify(m)}); undefined`);
  const log = async () => { await wait(60); return js('__log.splice(0)'); };
  const at = (sel) => js(`(() => { const e = document.querySelector('${sel}'), r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), l: r.left, t: r.top, r: r.right, b: r.bottom, text: e.textContent }; })()`);
  const touch = (sel, type, dx = 0) => js(`(() => { const e = document.querySelector('${sel}'), r = e.getBoundingClientRect(); e.setPointerCapture = () => {}; e.dispatchEvent(new PointerEvent('${type}', { pointerId: 5, bubbles: true, cancelable: true, clientX: r.left + r.width / 2 + ${dx}, clientY: r.top + r.height / 2 })); })()`);
  const shot = async (n) => { if (process.env.SHOTS) { await wait(150); fs.writeFileSync(path.join(process.env.SHOTS, `${n}.png`), (await w.webContents.capturePage()).toPNG()); } };
  const pads = (l) => l.filter((m) => m.t === 'remote.pad');
  const opts = { t: 'opts', mode: 'gamepad', name: 'PC', me: 'Phone', connected: true, os: 'win', pad: { a: 'Space' }, layout: { items: { ls: { x: 0.2, y: 0.5 } }, custom: [] } };

  // An older computer's Xbox controller, as before: 12 bytes' worth and nothing more.
  await recv(opts);
  await recv({ t: 'remote.state', allowed: true, pad: true });
  assert.deepStrictEqual([(await at('#g-lt')).text, (await at('#touchpad')).w, (await at('#g-ps')).w, (await at('.face.a')).text], ['LT', 0, 0, 'A']);
  const xbox = await at('#ls');
  await log();
  await touch('.face.a', 'pointerdown'); await touch('.face.a', 'pointerup');
  assert.deepStrictEqual(pads(await log()).map((m) => Object.keys(m).join()), ['t,b,lx,ly,rx,ry,lt,rt', 't,b,lx,ly,rx,ry,lt,rt']);
  await shot('xbox');

  // A DualShock with its motion there: the look follows, the gyro is read.
  await recv({ t: 'remote.state', allowed: true, pad: true, padKind: 'ds4', padKinds: ['xbox', 'ds4'], gyro: true });
  assert.deepStrictEqual([(await at('#g-lt')).text, (await at('#g-back')).text, (await at('.face.a')).text], ['L2', 'Share', '']);
  assert.ok((await at('#touchpad')).w > 100 && (await at('#g-ps')).w > 20 && (await at('#b-gyro')).w > 0);
  assert.notStrictEqual((await at('#ls')).x, xbox.x, 'its own places');
  assert.deepStrictEqual((await log()).filter((m) => 'motion' in m), [{ motion: true }]);
  await shot('ps');
  // Nothing lies on anything else.
  const boxes = await Promise.all(['#ls', '#rs', '#dpad', '#abxy', '#touchpad', '#g-ps', '#g-back', '#g-start', '#g-l3', '#g-r3', '#g-lb', '#g-rb', '#top'].map(async (s) => [s, await at(s)]));
  for (const [a, p] of boxes) {
    assert.ok(p.l >= -1 && p.t >= -1 && p.r <= 861 && p.b <= 401, `${a} is on the screen`);
    for (const [b, q] of boxes) if (a < b) assert.ok(p.r <= q.l + 3 || q.r <= p.l + 3 || p.b <= q.t + 3 || q.b <= p.t + 3, `${a} over ${b}`);
  }

  // PS, a finger on the touchpad, a tap on it.
  await touch('#g-ps', 'pointerdown'); await touch('#g-ps', 'pointerup');
  assert.deepStrictEqual(pads(await log()).map((m) => m.b), [1 << 14, 0]);
  await touch('#touchpad', 'pointerdown'); await touch('#touchpad', 'pointermove', 40);
  let l = pads(await log());
  assert.ok(Math.abs(l[0].tp[0] - 0.5) < 0.01 && l.at(-1).tp[0] > 0.55 && l.every((m) => m.b === 0));
  await touch('#touchpad', 'pointerup', 40);
  assert.ok(!('tp' in pads(await log()).at(-1)));
  await touch('#touchpad', 'pointerdown'); await touch('#touchpad', 'pointerup');
  await wait(120);
  l = pads(await log());
  assert.ok(l.some((m) => m.b === 1 << 15) && l.at(-1).b === 0 && !l.at(-1).tp, 'a tap clicks it');

  // The gyro: 0.01 radians in 10 ms about the screen's normal is 57.3 degrees a second about the controller's y.
  await js('tdMotion(0, 0, 0.01, 0, 0, 1, 0.01)');
  l = pads(await log());
  assert.deepStrictEqual([l.length, l[0].g[1], l[0].a[1]], [1, 57.3, 1]);
  assert.ok(Math.abs(l[0].g[0]) === 0 && Math.abs(l[0].g[2]) === 0);
  const angle = await js('screen.orientation.angle');
  await js('tdMotion(0.01, 0, 0, 0, 0, 1, 0.01)');
  if (angle === 0) assert.deepStrictEqual(pads(await log())[0].g.map((v) => v + 0), [57.3, 0, 0], 'about its right: pitch');
  await js('tdMotion(0, 0, 0, 0, 0, 1, 0.01)'); await log();
  await js('tdMotion(0, 0, 0.00001, 0, 0, 1, 0.01)');
  assert.deepStrictEqual(pads(await log()), [], 'a still phone sends nothing');
  await js("document.getElementById('b-gyro').click()");
  assert.ok((await log()).some((m) => m.motion === false), 'off: the sensor is let go');
  await js("document.getElementById('b-gyro').click()");

  // The other controller, asked of the computer; its answer changes the look back, each with its own places.
  await log();
  await js("document.getElementById('b-look').click()");
  assert.deepStrictEqual((await log()).filter((m) => m.t === 'remote.padKind'), [{ t: 'remote.padKind', kind: 'xbox' }]);
  await recv({ t: 'remote.state', allowed: true, pad: true, padKind: 'xbox', padKinds: ['xbox', 'ds4'], gyro: false });
  assert.deepStrictEqual([(await at('#ls')).x, (await at('.face.a')).text, (await at('#touchpad')).w], [xbox.x, 'A', 0]);
  assert.ok((await log()).some((m) => m.motion === false));

  // As keys, the DualShock's look too: its touchpad is the mouse, A still presses its key.
  await recv({ t: 'remote.state', allowed: true, pad: false });
  await js("document.body.classList.contains('ps') || document.getElementById('b-look').click()");
  assert.deepStrictEqual([(await at('#g-lt')).text, (await at('#g-ps')).w], ['L2', 0]);
  await log();
  await touch('#touchpad', 'pointerdown'); await touch('#touchpad', 'pointermove', 30); await touch('#touchpad', 'pointerup', 30);
  await touch('.face.a', 'pointerdown'); await touch('.face.a', 'pointerup');
  l = await log();
  assert.ok(l.some((m) => m.t === 'remote.mm' && m.dx > 0) && l.some((m) => m.t === 'remote.kd' && m.code === 'Space') && !pads(l).length);

  assert.deepStrictEqual(errors, []);
  console.log('remote-ps-window: ok');
  clearTimeout(end);
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
