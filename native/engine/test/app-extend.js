// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Extend on Linux in the app without Node.js: the extra monitor comes with Extend and goes with it, with the app, and after a crash.
// Nobody is connected (there's no screen picker here: one that gives nothing ends Extend). Sway's swaymsg is a stand-in here; engine/test/vdd-sway.sh has the real one.
//   node native/engine/test/app-extend.js [twindesk-engine]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine'), app = path.join(ROOT, 'linux');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdext-')), bin = path.join(home, 'bin'), outs = path.join(home, 'outs.json');
let bad = 0;
const step = async (what, fn) => { try { await fn(); console.log('ok   ' + what); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
fs.mkdirSync(bin);
fs.writeFileSync(outs, JSON.stringify([{ name: 'DP-1', active: true, rect: { x: 0, y: 0, width: 1280, height: 800 }, current_mode: { width: 1280, height: 800 } }]));
fs.writeFileSync(path.join(bin, 'swaymsg'), `#!${process.execPath}
const fs = require('fs'), f = ${JSON.stringify(outs)}, l = JSON.parse(fs.readFileSync(f)), a = process.argv.slice(2).filter((x) => x !== '-q').join(' ');
let m;
if (a.startsWith('-t get_outputs')) console.log(JSON.stringify(l));
else if (a.startsWith('-t get_version')) console.log('{}');
else if (a === 'create_output') l.push({ name: 'HEADLESS-' + (l.length + 1), active: true, rect: { x: 1280, y: 0, width: 1920, height: 1080 }, current_mode: { width: 1920, height: 1080 } });
else if ((m = /^output (\\S+) mode --custom (\\d+)x(\\d+)/.exec(a))) { const o = l.find((x) => x.name === m[1]); Object.assign(o.rect, { width: +m[2], height: +m[3] }); o.current_mode = { width: +m[2], height: +m[3] }; }
else if ((m = /^output (\\S+) unplug/.exec(a))) l.splice(l.findIndex((x) => x.name === m[1]), 1);
if (!a.startsWith('-t')) fs.writeFileSync(f + process.pid, JSON.stringify(l)), fs.renameSync(f + process.pid, f);
`, { mode: 0o755 });
const extra = () => JSON.parse(fs.readFileSync(outs)).filter((x) => x.name.startsWith('HEADLESS'));
const start = (name, port, env) => {
  const data = path.join(home, name);
  fs.mkdirSync(data, { recursive: true });
  if (!fs.existsSync(path.join(data, 'settings.json'))) fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false } }));
  return new Win(exe, app, data, { TWINDESK_SHELL_QUIET: '1', DISPLAY: '', WAYLAND_DISPLAY: '', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', PATH: bin + ':' + process.env.PATH, ...env });
};
const sway = { XDG_SESSION_TYPE: 'wayland', SWAYSOCK: path.join(home, 'sock') };
(async () => {
  let a = start('a', 47960, sway);
  const b = start('b', 47970, { XDG_SESSION_TYPE: 'x11', SWAYSOCK: '' });
  const on = () => a.state.pcScreen.vdd.on;
  setTimeout(() => { console.log('FAIL it took too long\n' + a.log.slice(-3000)); process.exit(2); }, 100000).unref();
  try {
    await Promise.all([a.up(), b.up()]);
    await step('the page: this desktop can add one, and the other cannot', async () => {
      await until('looked: ' + JSON.stringify(a.state.pcScreen.vdd), () => a.state.pcScreen.vdd.checked && b.state.pcScreen.vdd.checked);
      if (!a.state.pcScreen.vdd.installed || a.state.pcScreen.vdd.kind !== 'sway' || b.state.pcScreen.vdd.installed) throw new Error(JSON.stringify([a.state.pcScreen.vdd, b.state.pcScreen.vdd]));
    });
    await step('Extend: the monitor is there, and gone after it', async () => {
      await a.call('setPcScreenMode', 'extend');
      await until('on: ' + JSON.stringify(a.state.pcScreen), () => extra().length === 1 && on());
      if (a.state.pcScreen.mode !== 'extend') throw new Error(a.state.pcScreen.mode);
      await until('not busy', () => !a.state.pcScreen.busy);
      await a.call('setPcScreenMode', 'off');
      await until('off', () => !extra().length && !on());
    });
    await step('Extend where no monitor can be added: Mirror, and the page with Install opens', async () => {
      await b.call('setPcScreenMode', 'extend');
      await until('mirror', () => b.state.pcScreen.mode === 'mirror');
      await b.call('setPcScreenMode', 'off');
    });
    await step('Quit with Extend on: the monitor goes too', async () => {
      await a.call('setPcScreenMode', 'extend');
      await until('on', () => extra().length === 1 && on() && !a.state.pcScreen.busy);
      const c = await a.quit();
      if (c !== 0 || extra().length) throw new Error(`${c}, ${JSON.stringify(extra())}`);
    });
    await step('killed with Extend on: the next start takes it away', async () => {
      a = start('a', 47960, sway); await a.up();
      await until('looked', () => a.state.pcScreen.vdd.checked);
      await a.call('setPcScreenMode', 'extend');
      await until('on', () => extra().length === 1 && on());
      a.p.kill('SIGKILL'); await sleep(300);
      if (extra().length !== 1) throw new Error('it was gone already');
      a = start('a', 47960, sway); await a.up();
      await until('gone', () => !extra().length);
    });
    const c = await Promise.all([a.quit(), b.quit()]); if (c.some((x) => x !== 0)) throw new Error('they ended with ' + c);
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(a.log.slice(-4000) + '\n---- the other\n' + b.log.slice(-1500));
  for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL');
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
