// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The monitors, told to Linux's helper (#183): on Wayland it knows no others, and the pointer would stay on one of 1920 × 1080. When it's ready,
// when they change, and again when it started anew. The helper is a stand-in that writes down what it's told; as on X11 (where the real one lets
// this go), for on Wayland it isn't started without access to /dev/uinput.
//   node native/engine/test/app-screens.js [twindesk-engine]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { Win, until } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdscreens-')), heard = path.join(home, 'heard'), data = path.join(home, 'data'), app = path.join(home, 'linux');
// The app's folder, with this helper beside it.
for (const d of [app, data, path.join(home, 'linux-helper/bin')]) fs.mkdirSync(d, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'linux'))) fs.symlinkSync(path.join(ROOT, 'linux', f), path.join(app, f));
for (const f of ['shared', 'native', 'package.json']) if (fs.existsSync(path.join(ROOT, f))) fs.symlinkSync(path.join(ROOT, f), path.join(home, f));
fs.writeFileSync(heard, '');
fs.writeFileSync(path.join(home, 'linux-helper/bin/macshare-linuxhelper'), `#!${process.execPath}
const fs = require('fs'), say = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.cmd === 'screens') fs.appendFileSync(${JSON.stringify(heard)}, process.pid + ' ' + m.list + '\\n');
  if (m.id) say({ id: m.id, ok: true });
}).on('close', () => process.exit(0));
say({ event: 'ready' });
`, { mode: 0o755 });
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47980, udpPort: 47981 }, updates: { auto: false } }));
const told = () => fs.readFileSync(heard, 'utf8').split('\n').filter(Boolean).map((l) => l.split(' ')), last = () => (told().pop() || [])[1];
const at = (id, x, y, width, height, primary) => { const r = { x, y, width, height }; return { id, label: 'M' + id, bounds: r, workArea: r, native: r, scaleFactor: 1, primary, rotation: 0 }; };
(async () => {
  const a = new Win(exe, app, data, { TWINDESK_SHELL_QUIET: '1', DISPLAY: ':77', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' });
  setTimeout(() => { console.log('FAIL it took too long\n' + a.log.slice(-3000)); process.exit(2); }, 90000).unref();
  let bad = 0;
  try {
    await a.up();
    await until(() => 'told at the start: ' + JSON.stringify(told()) + a.log.slice(-1500), () => last() === '0,0,1280,800,1');
    a.event({ e: 'displays', list: [at(1, -2560, 0, 2560, 1440, false), at(2, 0, 0, 1920, 1200, true)] });
    await until(() => 'told of two: ' + JSON.stringify(told()), () => last() === '-2560,0,2560,1440,0;0,0,1920,1200,1');
    const was = told().pop()[0];
    process.kill(Number(was)); // the helper's own, started by this test
    await until(() => 'told the new one: ' + JSON.stringify(told()), () => told().pop()[0] !== was && last() === '-2560,0,2560,1440,0;0,0,1920,1200,1');
    console.log('the monitors: told to the helper at the start, when they change, and when it started anew');
  } catch (e) { bad = 1; console.log('FAIL ' + e.message); }
  const c = await a.quit();
  if (c !== 0) bad = 1, console.log('FAIL it ended with ' + c);
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad);
})();
