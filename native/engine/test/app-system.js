// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js: its tray's menu and what a click in it does, starting at login, the firewall and what Setup asks for. The words and rules
// themselves are held against today's by tray.js, startlogin.js, firewall.js and inputaccess.js; here is that they're joined.
//   node native/engine/test/app-system.js [twindesk-engine]   on Linux: needs Xvfb and the helper built
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), WINDOWS = process.platform === 'win32';
const exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine' + (WINDOWS ? '.exe' : '')), app = path.join(ROOT, WINDOWS ? 'windows' : 'linux');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdsystem-')), bin = path.join(home, 'bin'), said = path.join(home, 'root.txt');
let bad = 0;
const ok = (x, why) => { if (!x) throw new Error(typeof why === 'string' ? why : JSON.stringify(why)); };
const step = async (what, fn) => { try { await fn(); console.log('ok   ' + what); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
fs.mkdirSync(bin);
const fake = (name, text) => fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + text + '\n', { mode: 0o755 });
fake('systemctl', '[ "$2" = ufw ] && { echo active; exit 0; }; exit 3'); // ufw is on; the password prompt is answered
fake('pkexec', `echo "$@" >> "${said}"; exit 0`);
for (const p of ['pw-play', 'paplay']) fake(p, 'exec sleep 30');

class Tray extends Win {
  _on(m) {
    if (m.op.startsWith('tray.')) {
      const t = (this.trays = this.trays || new Map());
      if (m.op === 'tray.gone') t.delete(m.id);
      else { if (m.op === 'tray.new') t.set(m.id, {}); const x = t.get(m.id); if (x) { if (m.items) x.items = m.items; if (m.text) x.tip = m.text; if (m.icon) x.icon = m.icon; } }
    }
    super._on(m);
  }
  own() { return [...(this.trays || new Map())][0]; }
  find(label) { const go = (l) => { for (const i of l || []) { if (i.label === label) return i; const x = go(i.items); if (x) return x; } return null; }; return go((this.own() || [0, {}])[1].items); }
  async click(label) { const i = await until('in the menu: ' + label, () => this.find(label)); ok(i.id, i); this.event({ e: 'tray', id: this.own()[0], item: i.id }); }
}
const start = (name, port, env, set = {}) => {
  const data = path.join(home, name); fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, ...set }));
  return new Tray(exe, app, data, { TWINDESK_SHELL_QUIET: '1', TWINDESK_SHELL: '/opt/Twin Desk/twindesk', TWINDESK_BIN: '', APPIMAGE: '', ...env });
};
(async () => {
  let x;
  const env = WINDOWS ? {} : { PATH: bin + ':' + process.env.PATH, XDG_CONFIG_HOME: path.join(home, 'config'), DISPLAY: ':93', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' };
  if (!WINDOWS) x = cp.spawn('Xvfb', [':93', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }), await sleep(1200);
  const a = start('a', 47880, env), b = start('b', 47890, WINDOWS ? {} : { ...env, XDG_CONFIG_HOME: path.join(home, 'configb') }, { ui: { language: 'de' } });
  setTimeout(() => { console.log('FAIL it took too long\n' + a.log.slice(-2500)); process.exit(2); }, 80000).unref();
  try {
    await Promise.all([a.up(), b.up()]);
    await step('its menu while nothing is connected, and in German', async () => {
      await until('a menu', () => a.find('Open TwinDesk…'));
      ok(a.find('Not connected') && !a.find('Not connected').enabled && a.find('Quit TwinDesk') && !a.find('Cursor Sharing'), a.own()[1].items);
      ok(/^TwinDesk: Not paired$/.test(a.own()[1].tip), a.own()[1].tip);
      const de = Object.values((() => { const m = {}; new Function('module', 'exports', 'window', fs.readFileSync(path.join(ROOT, 'shared/lang/de.js'), 'utf8')).call({}, m, {}, m); return m.exports || m; })())[0];
      const word = typeof de === 'string' ? null : de && de['Quit TwinDesk'];
      await until('a menu there', () => (b.own() || [0, {}])[1].items);
      ok(!b.find('Not connected') && (!word || b.find(word)), b.own()[1].items);
    });
    if (!WINDOWS) {
      await step('the firewall: ufw may block it, Setup says so, Fix asks for the password and it’s kept', async () => {
        await until('looked at', () => a.state.firewall && a.state.firewall.checking === false);
        ok(a.state.firewall.ok === false && a.state.firewall.tool === 'ufw', a.state.firewall);
        ok(a.state.setup.missing.includes('firewall') && a.state.setup.show === true, a.state.setup);
        await a.call('fixFirewall');
        await until('fixed', () => a.state.firewall.ok === true && !a.state.firewall.checking);
        const r = fs.readFileSync(said, 'utf8');
        ok(r.includes('ufw allow 47880/tcp') && r.includes('ufw allow 47881/udp'), r);
        ok(JSON.parse(fs.readFileSync(path.join(home, 'a/firewall.json'), 'utf8')).ports === '47880/47881', 'not kept');
        await until('Setup is over', () => a.state.setup.show === false && !a.state.setup.missing.includes('firewall'));
      });
      await step('Setup skipped: it asks no more', async () => {
        await until('it asks', () => b.state.setup.show === true);
        await b.call('skipSetup');
        await until('no more', () => b.state.setup.show === false && b.state.setup.done === true);
        ok(b.state.setup.skipped.includes('firewall'), b.state.setup);
      });
      await step('starting at login: on, with what starts it, and off; an installed TwinDesk’s entry stays', async () => {
        const at = path.join(home, 'config/autostart'), mine = path.join(at, 'twindesk-4-native.desktop');
        fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, 'twindesk.desktop'), 'theirs');
        ok(a.state.startup === false, 'on at first');
        await a.call('setStartup', true); await until('on', () => a.state.startup === true);
        const t = fs.readFileSync(mine, 'utf8'); ok(t.includes('Twin Desk/twindesk') && t.includes('--hidden'), t);
        await a.call('setStartup', false); await until('off', () => a.state.startup === false);
        ok(!fs.existsSync(mine) && fs.readFileSync(path.join(at, 'twindesk.desktop'), 'utf8') === 'theirs', 'the files');
      });
      await step('the session: X11, whose helper may run', () => { const s = a.state.session; ok(s.type === 'x11' && s.input === 'x11' && s.access === null && s.helperError === '', s); });
    }
    await step('connected: today’s menu, and its switches do what they say', async () => {
      b.call('connectAddress', '127.0.0.1:47880');
      await until('a request', () => a.state.pairing && a.state.pairing.phase === 'request'); await until('the code there', () => b.state.pairing && b.state.pairing.code);
      await b.call('confirmCode'); await a.call('respondPair', true);
      await until('connected', () => a.state.link.state === 'connected');
      const name = a.state.link.macName;
      await until('its name', () => a.find('Cursor Sharing') && a.own()[1].tip === 'TwinDesk: Connected to ' + name);
      for (const l of ['Clipboard and Sound', 'Files', 'Connection', 'Extend', 'Mirror', 'Receive Screen', 'Disconnect ' + name]) ok(a.find(l), 'not there: ' + l);
      const was = a.state.clipboard.enabled;
      await a.click('Share Clipboard'); await until('the clipboard switched', () => a.state.clipboard.enabled === !was);
      await until('ticked so', () => a.find('Share Clipboard').checked === !was);
      const linked = a.find('Cursor Sharing').checked;
      await a.click('Cursor Sharing'); await until('sharing switched', () => a.find('Cursor Sharing').checked === !linked);
      const hud = a.state.app.hud;
      a.event({ e: 'tray', id: a.own()[0], item: 999999 }); // of a menu long gone: nothing
      await a.click('Disconnect ' + name); await until('let go of', () => a.state.link.state !== 'connected' && a.find('Not connected'));
      ok(a.state.app.hud === hud, 'something else changed');
    });
    await step('a click on it opens the window; Quit ends it', async () => {
      const was = a.id; a.event({ e: 'close', id: a.id }); await sleep(150);
      a.event({ e: 'tray', id: a.own()[0], what: 'click' }); await until('a new window', () => a.id !== was);
      await a.click('Quit TwinDesk'); await until('it ended', () => a.code !== null); ok(a.code === 0, String(a.code));
    });
  } catch (e) { bad++; console.log('FAIL ' + e.message); }
  if (bad) console.log(a.log.slice(-2500));
  await Promise.all([a.quit(), b.quit()]);
  if (x) x.kill();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  console.log(bad ? `${bad} failed` : 'all passed');
  process.exit(bad ? 1 : 0);
})();
