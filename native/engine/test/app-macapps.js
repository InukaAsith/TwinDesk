// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js and a Mac, whose side is made up here: its apps in the list, one opened from here, its window cut out of the
// Mac's shared screen while Monitor 2 stays away, clicked and typed into, moved over there, closed on either side; from its launcher.
//   node native/engine/test/app-macapps.js [twindesk-engine] [several]   Linux; needs Xvfb, openbox, xdotool, wmctrl, ffmpeg and native/screen built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const args = process.argv.slice(2), several = args.includes('several'), ROOT = path.join(__dirname, '../../..'), SCREEN = path.join(ROOT, 'native/screen/out/tdscreen');
const exe = args.find((a) => a !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmac-')), data = path.join(home, 'data'), ID = 'a'.repeat(32), TOKEN = 'cd'.repeat(32), port = several ? 48472 : 48470, HERE = several ? ':143' : ':141', THERE = several ? ':144' : ':142';
const others = [], ICON = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const xdo = (...a) => String(cp.spawnSync('xdotool', a.map(String), { env: { ...process.env, DISPLAY: HERE } }).stdout).trim();
const find = (name) => Number(xdo('search', '--onlyvisible', '--name', name).split('\n').pop());
const place = (wid) => Object.fromEntries(xdo('getwindowgeometry', '--shell', wid).split('\n').map((l) => l.split('=')).map(([k, v]) => [k, Number(v)]));
const colour = (x, y) => [...(cp.spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'x11grab', '-draw_mouse', '0', '-video_size', '4x4', '-i', `${HERE}+${Math.max(0, x)},${Math.max(0, y)}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).stdout || [])].slice(0, 3);
const near = (a, b) => a.length === 3 && a.every((v, k) => Math.abs(v - b[k]) < 40);
const BLUE = [32, 64, 192], RED = [192, 32, 32];

(async () => {
  fs.mkdirSync(data); fs.mkdirSync(path.join(home, 'share'));
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'MacBook', os: 'mac', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false }, macApps: { on: true } }));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  for (const d of [HERE, THERE]) others.push(cp.spawn('Xvfb', [d, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  await sleep(800);
  others.push(cp.spawn('openbox', [], { env: { ...process.env, DISPLAY: HERE }, stdio: 'ignore' }));
  // The Mac's screen: two apps on it, a blue one at 200,100 and a red one at 700,300.
  const paint = (c, w, h, x, y) => others.push(cp.spawn('xterm', ['-bg', c, '-fg', c, '-b', '0', '-bw', '0', '-geometry', `${w}x${h}+${x}+${y}`, '-e', 'sleep', '1000'], { env: { ...process.env, DISPLAY: THERE }, stdio: 'ignore' }));
  paint('#2040c0', 100, 30, 200, 100);
  const env = { TWINDESK_SHELL_QUIET: '1', DISPLAY: HERE, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: '1', XDG_DATA_HOME: path.join(home, 'share') };
  const w = new Win(exe, path.join(ROOT, 'linux'), data, env);
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); for (const o of others.reverse()) o.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 80000).unref();

  // The Mac.
  let ws, heard = [], sharer = null, session = 100;
  const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn, ms = 8000) => until(`${what}: ${JSON.stringify(heard.slice(-6)).slice(0, 700)}`, () => heard.find(fn), ms);
  const share = () => {
    if (sharer) return;
    const s = ++session, key = crypto.randomBytes(32).toString('hex');
    sharer = cp.spawn(SCREEN, ['share'], { env: { ...process.env, DISPLAY: THERE, WAYLAND_DISPLAY: '' }, stdio: ['pipe', 'pipe', 'ignore'] }); others.push(sharer);
    sharer.say = (m) => sharer.stdin.write(JSON.stringify(m) + '\n'); sharer.stdin.on('error', () => {});
    let b = '';
    sharer.stdout.on('data', (d) => { b += d; for (let i; (i = b.indexOf('\n')) >= 0; b = b.slice(i + 1)) { const m = JSON.parse(b.slice(0, i)); if (m.say === 'ready') send({ t: 'tds.offer', session: s, port: m.port, key, width: 1280, height: 800 }); } });
    sharer.say({ op: 'share', session: s, key, x: 0, y: 0, w: 1280, h: 800, width: 1280, height: 800, fps: 30, mbps: 20 });
  };
  const connect = async () => {
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:' + port); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    heard = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data); heard.push(m);
      if (m.t === 'ping') send({ t: 'pong', ts: m.ts });
      if (m.t === 'apps.list') send({ t: 'apps.result', apps: [{ id: 'com.apple.Notes', name: 'Notes', icon: ICON }, { id: 'com.apple.TextEdit', name: 'TextEdit', icon: '' }] });
      if (m.t === 'screen.policy' && m.accept) share();
      if (m.t === 'screen.policy' && !m.accept && sharer) { sharer.kill(); sharer = null; }
      if (m.t === 'tds.answer' && sharer) sharer.say({ op: 'peer', ip: '127.0.0.1', port: m.port });
    };
    send({ t: 'hello', v: 1, id: ID, name: 'MacBook', os: 'mac', token: TOKEN, tds: 1, mesh: several ? 1 : undefined });
    await told('welcomed', (m) => m.t === 'welcome');
  };
  const rect = (wid, title, x, y, cw, ch, id = 'com.apple.Notes') => ({ wid, id, title, x: x / 1280, y: y / 800, w: cw / 1280, h: ch / 800 });
  const windows = (...l) => send({ t: 'app.windows', windows: l, pw: 1280, ph: 800 });
  const viewers = () => String(cp.spawnSync('pgrep', ['-P', String(w.p.pid), '-f', 'tdscreen view']).stdout).trim().split('\n').filter(Boolean);
  try {
    await w.up(); await connect();
    if (several) { await until('it’s there', () => w.state.mesh.connectedIds.includes(ID)); await w.call('setConsent', ID, 'apps', 'in', true); }
    await step('its apps are listed', async () => { await w.call('listApps'); await until('two: ' + JSON.stringify(w.state.apps), () => w.state.apps.list.length === 2 && w.state.apps.list[0].icon === ICON && !w.state.apps.loading); });
    await step('one is opened: asked for, a button for it at once, its screen wanted', async () => {
      await w.call('launchApp', 'com.apple.Notes'); await told('asked', (m) => m.t === 'app.launch' && m.id === 'com.apple.Notes');
      await until('a window that waits', () => [...w.small.values()].find((s) => /^Opening Notes/.test(s.m.title))); await told('the screen', (m) => m.t === 'screen.policy' && m.accept);
    });
    let wid = 0;
    await step('its window, cut out of the screen, and nothing else', async () => {
      send({ t: 'app.launched', id: 'com.apple.Notes', ok: true }); windows(rect(7, 'My note', 220, 120, 400, 300));
      wid = await until('a window', () => find('^My note$'), 8000);
      const p = () => place(wid); await until('its size: ' + JSON.stringify(p()), () => p().WIDTH === 400 && p().HEIGHT === 300, 3000);
      await until('its picture: ' + colour(p().X + 200, p().Y + 150), () => near(colour(p().X + 200, p().Y + 150), BLUE), 10000);
      is(![...w.small.values()].some((s) => /^Opening/.test(s.m.title)), 'the waiting one is still there'); is(!find('MacBook'), 'Monitor 2 is open'); is(viewers().length === 1, viewers()); is(w.state.apps.open === 1, w.state.apps);
    });
    await step('its launcher in the app menu', async () => {
      const dir = path.join(home, 'share', 'applications'), f = await until('a file', () => fs.existsSync(dir) && fs.readdirSync(dir).find((n) => /^twindesk-mac-/.test(n))), t = fs.readFileSync(path.join(dir, f), 'utf8');
      is(/\nName=Notes\n/.test(t) && /\nExec=.*--mac-app=com\.apple\.Notes"?\n/.test(t) && /\nComment=Notes on MacBook \(TwinDesk\)\n/.test(t), t);
    });
    await step('a click and keys in it are where they are on the Mac', async () => {
      heard = []; xdo('mousemove', '--window', wid, 100, 60); await sleep(150); xdo('click', 1); await sleep(100); xdo('key', 'a');
      const d = await told('a press', (m) => m.t === 'in.md'); is(Math.abs(d.x * 1280 - 320) < 1.5 && Math.abs(d.y * 800 - 180) < 1.5 && d.b === 0, d);
      await told('let go', (m) => m.t === 'in.mu'); await told('a key', (m) => m.t === 'in.kd' && m.code === 'KeyA'); await told('and up', (m) => m.t === 'in.ku' && m.code === 'KeyA');
    });
    await step('dragged past its edge, it goes on over there', async () => {
      heard = []; xdo('mousemove', '--window', wid, 390, 100); await sleep(80); xdo('mousedown', 1); await sleep(80); xdo('mousemove', '--window', wid, 450, 100); await sleep(150); xdo('mouseup', 1);
      const u = await told('let go', (m) => m.t === 'in.mu'); is(Math.abs(u.x * 1280 - 670) < 1.5, u);
    });
    await step('a second one: which has the keys is said', async () => {
      paint('#c02020', 60, 20, 700, 300); await sleep(300); heard = [];
      windows(rect(7, 'My note', 220, 120, 400, 300), rect(9, 'Letter', 710, 310, 300, 200, 'com.apple.TextEdit'));
      const l = await until('a window', () => find('^Letter$'), 8000), p = () => place(l); await until('its picture: ' + colour(p().X + 150, p().Y + 100), () => near(colour(p().X + 150, p().Y + 100), RED), 8000);
      await told('it has them', (m) => m.t === 'app.focus' && m.wid === 9);
      cp.spawnSync('wmctrl', ['-i', '-c', String(l)], { env: { ...process.env, DISPLAY: HERE } });
      await told('closed there too', (m) => m.t === 'app.close' && m.wid === 9); windows(rect(7, 'My note', 220, 120, 400, 300)); await until('gone', () => !find('^Letter$'), 3000); is(find('^My note$') === wid, 'the other went too');
    });
    await step('moved and renamed over there', async () => {
      windows(rect(7, 'Shopping', 710, 310, 300, 200)); await until('its title', () => find('^Shopping$') === wid, 3000);
      const p = place(wid); await until('its picture: ' + colour(p.X + 200, p.Y + 150), () => near(colour(p.X + 200, p.Y + 150), RED), 3000);
    });
    await step('Monitor 2 opened over it, and closed: the app stays', async () => {
      await w.call('openMonitor'); await until('the screen: ' + w.log.slice(-300), () => find('MacBook'), 6000); is(viewers().length === 1, viewers());
      cp.spawnSync('wmctrl', ['-i', '-c', String(find('MacBook'))], { env: { ...process.env, DISPLAY: HERE } }); await until('gone', () => !find('MacBook'), 4000); await sleep(300); is(find('^Shopping$') === wid && viewers().length === 1, 'the app went too');
    });
    await step('closed over there: its window goes, and the screen isn’t wanted any more', async () => {
      heard = []; windows(); await until('gone', () => !find('^Shopping$'), 4000); await told('not wanted', (m) => m.t === 'screen.policy' && !m.accept); await until('no program', () => !viewers().length, 4000);
    });
    await step('from its launcher while the Mac is away: opened when it comes', async () => {
      if (sharer) { sharer.kill(); sharer = null; }
      ws.close(); await until('it’s away', () => /Disconnected/.test(w.log)); w.event({ e: 'second', argv: ['twindesk', '--mac-app=com.apple.TextEdit'], cwd: '/' }); await sleep(300);
      await connect(); await told('asked', (m) => m.t === 'app.launch' && m.id === 'com.apple.TextEdit');
    });
    await step('it ends', async () => is(await w.quit() === 0, w.code));
  } catch (e) { bad++; console.log('FAIL ' + e.message); }
  if (bad) console.log(w.log.split('\n').slice(-30).join('\n'));
  clean();
  process.exit(bad ? 1 : 0);
})();
