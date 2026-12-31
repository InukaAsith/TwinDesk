// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js in its real windows, and a made-up Android phone (native/engine/test/fakephone.js) whose screen is a real
// H.264 picture, half red and half green: it's shown in a window, in its colors. Linux: ffmpeg makes the picture and looks at the screen.
//   xvfb-run -a node native/shell/test/native-android.js <twindesk-shell> <twindesk-engine> [a picture to save]
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Phone } = require('../../engine/test/fakephone.js');
const [shell, engine, save] = process.argv.slice(2), ID = 'c'.repeat(32), TOKEN = 'cd'.repeat(32), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 20000) => { for (const end = Date.now() + ms; ; await sleep(100)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdphone-')), data = path.join(home, 'TwinDesk 4 Native'), now = Date.now(), W = 270, H = 600;
fs.mkdirSync(data);
const ff = (...a) => { const r = cp.spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...a], { maxBuffer: 1e8 }); if (r.status !== 0) throw new Error('ffmpeg: ' + (r.error || r.stderr)); return r.stdout; };
function film() {
  const b = ff('-f', 'lavfi', '-i', `color=red:s=${W}x${H / 2}:r=25:d=0.4,format=yuv420p,pad=${W}:${H}:0:0:lime`, '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-profile:v', 'baseline', '-x264-params', 'sliced-threads=0:slices=1:aud=0:sei=0', '-f', 'h264', '-');
  const units = []; // each with its 00 00 01
  for (let at = b.indexOf('\0\0\x01', 0, 'latin1'); at >= 0;) { const next = b.indexOf('\0\0\x01', at + 3, 'latin1'); units.push(Buffer.concat([Buffer.from([0]), b.subarray(at, next < 0 ? b.length : next)])); at = next; }
  const kind = (u) => u[4] & 31;
  return { config: Buffer.concat(units.filter((u) => kind(u) === 7 || kind(u) === 8)), frames: units.filter((u) => kind(u) === 5 || kind(u) === 1).map((u) => ({ key: kind(u) === 5, data: u })) };
}
(async () => {
  const phone = new Phone(home, film()); await phone.up();
  // The app's page, which opens the phone's screen by itself once it's there.
  const js = path.join(phone.app, 'app.js'), was = fs.readFileSync(js, 'utf8');
  const page = path.join(phone.app, 'app.html'), html = fs.readFileSync(page); fs.unlinkSync(page); fs.writeFileSync(page, html); // not a link: its scripts are found beside it
  fs.unlinkSync(js); fs.writeFileSync(js, was + `\n;{ let done = false; window.macshare.onState((s) => { if (!done && s.phone && s.phone.bridge && s.phone.bridge.state === 'ready') { done = true; window.macshare.phoneScreen(); } }); }\n`);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Pixel', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48280, udpPort: 48281 }, updates: { auto: false }, phone: { mirror: 'adb', wallpaper: false }, clipboard: { enabled: false } }));
  const p = cp.spawn(shell, ['--app=' + phone.app, '--engine=' + engine], { env: { ...process.env, XDG_CONFIG_HOME: home, TWINDESK_SHELL_QUIET: '1', ...phone.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', bad = 0;
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  try {
    const ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:48280'); s.onopen = () => ok(s); s.onerror = () => ok(null); }), 30000);
    const heard = [], send = (m) => ws.send(JSON.stringify(m));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); };
    send({ t: 'hello', v: 1, id: ID, name: 'Pixel', os: 'android', token: TOKEN });
    await until('a welcome', () => heard.find((m) => m.t === 'welcome'));
    send({ t: 'phone.info', model: 'Pixel 9', maker: 'Google', sdk: 35, battery: 80, display: { w: 1080, h: 2400, dpi: 420 }, caps: ['mirror'] });
    send({ t: 'adb.state', devOptions: true, wifi: true, canEnable: true, address: '', port: 0 });
    await until('its pointer', () => phone.control());
    await until('its window', () => phone.find((q) => q.kinds.includes('video')), 15000);
    const look = () => {
      const b = ff('-f', 'x11grab', '-draw_mouse', '0', '-i', process.env.DISPLAY, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
      let red = 0, green = 0; for (let k = 0; k < b.length; k += 3) { if (b[k] > 220 && b[k + 1] < 50 && b[k + 2] < 50) red++; if (b[k + 1] > 190 && b[k] < 60 && b[k + 2] < 60) green++; }
      return { red, green };
    };
    let l; const at = Date.now();
    await until('its picture', () => { l = look(); return l.red > 20000 && l.green > 20000 && Math.abs(l.red / l.green - 1) < 0.2; }, 15000).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(l)}`); });
    console.log(`ok   its screen in a real window, ${Date.now() - at} ms, ${l.red} red and ${l.green} green pixels`);
  } catch (e) { bad = 1; console.log('FAIL ' + e.message + '\n' + log.slice(-2500)); }
  if (save) ff('-y', '-f', 'x11grab', '-i', process.env.DISPLAY, '-frames:v', '1', save);
  p.kill(); phone.stop(); await sleep(500); fs.rmSync(home, { recursive: true, force: true }); process.exit(bad);
})();
