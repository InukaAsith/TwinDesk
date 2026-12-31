// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web in TwinDesk without Node.js, for real: its page in Chromium watches this screen, listens to this sound, moves the pointer here and
// sends its camera, which the Camera page shows; and an AirPlay sender mirrors to it. How long the main thread takes to answer meanwhile is measured.
//   node native/engine/test/app-webreal.js [twindesk-engine]   Linux; needs Xvfb, pulseaudio, pactl, paplay, xterm, xdotool, Playwright, native/screen built
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { chromium } = require('playwright');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), SH = path.join(ROOT, 'shared'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine'), PORT = 48470, D = ':94';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdwebreal-')), data = path.join(home, 'data');
fs.mkdirSync(data);
const env = { ...process.env, DISPLAY: D, XDG_RUNTIME_DIR: home, PULSE_SERVER: `unix:${home}/sound.sock`, HOME: home, WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent' };
const kids = [], run = (c, a) => { const k = cp.spawn(c, a, { env, stdio: 'ignore' }); k.on('error', () => {}); kids.push(k); return k; };
let bad = 0, browser = null, w = null;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const over = (code) => { if (w && w.code === null) w.p.kill('SIGKILL'); for (const k of kids) k.kill('SIGKILL'); setTimeout(() => { try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }); } catch {} process.exit(code); }, 300); };
setTimeout(() => { console.log('FAIL it took too long\n' + (w ? w.log.slice(-2500) : '')); over(2); }, 110000).unref();

// An iPhone's screen, as test/airplayhost.js sends it.
async function mirror(port) {
  const bplist = require(SH + '/airplay/bplist.js'), { FairPlay } = require(SH + '/airplay/fairplay.js'), sha512 = (...l) => { const h = crypto.createHash('sha512'); for (const x of l) h.update(x); return h.digest(); };
  const sock = net.connect(port, '127.0.0.1'); let buf = Buffer.alloc(0);
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); }); sock.on('error', () => {});
  const req = async (m, u, b) => {
    buf = Buffer.alloc(0);
    sock.write(Buffer.concat([Buffer.from(`${m} ${u} RTSP/1.0\r\nCSeq: 1\r\nDACP-ID: AB\r\nActive-Remote: 5\r\nContent-Length: ${b.length}\r\n\r\n`), b]));
    return until(u, () => { const e = buf.indexOf('\r\n\r\n'); return e > 0 && buf.length >= e + 4 + Number((/content-length: *(\d+)/i.exec(buf.subarray(0, e)) || [0, 0])[1]) && buf.subarray(e + 4); }, 5000);
  };
  const msg = crypto.randomBytes(164); msg[4] = 3; msg[12] = 1;
  const ekey = crypto.randomBytes(72), eiv = crypto.randomBytes(16), f = new FairPlay(); f.setup(msg);
  await req('POST', '/fp-setup', msg);
  await req('SETUP', '/1', bplist.build({ ekey, eiv, timingPort: 0, name: 'Ann', isScreenMirroringSession: true }));
  const key = f.decrypt(ekey), dp = bplist.parse(await req('SETUP', '/1', bplist.build({ streams: [{ type: 110, streamConnectionID: 77 }] }))).streams[0].dataPort;
  const enc = crypto.createCipheriv('aes-128-ctr', sha512('AirPlayStreamKey77', key).subarray(0, 16), sha512('AirPlayStreamIV77', key).subarray(0, 16)), ms = net.connect(dp, '127.0.0.1'); ms.on('error', () => {});
  const pkt = (t, b) => { const h = Buffer.alloc(128); h.writeUInt32LE(b.length, 0); h[4] = t; h.writeFloatLE(1170, 56); h.writeFloatLE(2532, 60); return Buffer.concat([h, t ? b : enc.update(b)]); };
  return { config: () => ms.write(pkt(1, Buffer.from('0164001fffe1000467640000', 'hex'))), frame: (b) => ms.write(pkt(0, b)), end: () => { sock.destroy(); ms.destroy(); } };
}

(async () => {
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48460, udpPort: 48461 }, updates: { auto: false }, setup: { done: true, skipped: [] }, web: { on: true, port: PORT } }));
  run('Xvfb', [D, '-screen', '0', '1280x800x24', '-nolisten', 'tcp']);
  run('pulseaudio', ['-n', '--exit-idle-time=-1', '--daemonize=no', '-L', `module-native-protocol-unix socket=${home}/sound.sock auth-anonymous=1`, '-L', 'module-null-sink sink_name=out']);
  await sleep(1500);
  cp.execFileSync('pactl', ['set-default-sink', 'out'], { env });
  run('xterm', ['-geometry', '150x50+0+0', '-e', 'sh', '-c', 'while :; do date +%N; sleep 0.02; done']);
  const tone = path.join(home, 'tone.wav'), n = 48000 * 100, v = Buffer.alloc(44 + n * 2);
  v.write('RIFF', 0), v.writeUInt32LE(36 + n * 2, 4), v.write('WAVEfmt ', 8), v.writeUInt32LE(16, 16), v.writeUInt16LE(1, 20), v.writeUInt16LE(1, 22), v.writeUInt32LE(48000, 24), v.writeUInt32LE(96000, 28), v.writeUInt16LE(2, 32), v.writeUInt16LE(16, 34), v.write('data', 36), v.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) v.writeInt16LE(Math.round(8000 * Math.sin((i * 440 * 2 * Math.PI) / 48000)), 44 + i * 2);
  fs.writeFileSync(tone, v); run('sh', ['-c', 'paplay "$0" &', tone]); // not a child of ours: those are taken for TwinDesk's own, which aren't sent
  w = new Win(exe, path.join(ROOT, 'linux'), data, { ...env, TWINDESK_SHELL_QUIET: '1', GDK_BACKEND: 'x11' });
  const web = () => w.state.web;
  let page;
  // The longest the main thread took to answer, asked 50 times.
  const slowest = async () => { let most = 0; for (let k = 0; k < 50; k++) { const at = performance.now(); await w.call('mustBeAnswered').catch(() => {}); most = Math.max(most, performance.now() - at); await sleep(20); } return Math.round(most); };
  try {
    await w.up();
    browser = await chromium.launch({ headless: false, env, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--window-position=640,0', '--window-size=640,700'] });
    await step('its page pairs', async () => {
      await until('running', () => web().running && web().links && web().links.qr, 15000);
      page = await (await browser.newContext({ serviceWorkers: 'block', viewport: null })).newPage();
      await page.route('**/app.js*', async (r) => {
        const q = await r.fetch(), b = await q.text(), at = '  async function startCam() {';
        if (!b.includes(at)) throw new Error('app.js is another now');
        await r.fulfill({ response: q, body: b.replace(at, `  window.T = { S, startCam, stopCam, startListen, stopListen, view: () => openViewer(), laudio };\n${at}`) });
      });
      await page.goto(`http://localhost:${PORT + 1}/${new URL(web().links.qr).hash}`);
      await until('paired', () => web().devices.length === 1);
      await page.evaluate(() => { T.S.secure = true; }); // a page at localhost is
    });
    await step('its camera on the Camera page', async () => {
      await page.evaluate(() => T.startCam());
      await until('live', () => page.evaluate(() => T.S.cam.status === 'live'));
      const pics = () => w.said.filter((x) => x.c === 'vcam:preview').length;
      await until('pictures', () => pics() > 5);
      const a = pics(), slow = await slowest(), b = pics();
      if (w.state.web.cam.cam.status !== 'live' || b - a < 5) throw new Error(JSON.stringify(web().cam));
      await page.evaluate(() => T.stopCam()); await until('over', () => !web().cam.cam.dev);
      return `answers in ${slow} ms at most`;
    });
    await step('this sound there', async () => {
      await page.evaluate(() => T.startListen());
      return until('440 Hz', () => page.evaluate(async () => {
        if (!T.laudio.srcObject) return false;
        const a = new AudioContext(), s = a.createMediaStreamSource(T.laudio.srcObject), f = a.createAnalyser();
        f.fftSize = 4096, s.connect(f), await new Promise((r) => setTimeout(r, 600));
        const b = new Float32Array(f.frequencyBinCount); f.getFloatFrequencyData(b);
        let m = 0; for (let k = 1; k < b.length; k++) if (b[k] > b[m]) m = k;
        const hz = m * a.sampleRate / f.fftSize; a.close();
        return Math.abs(hz - 440) < 15 && `${Math.round(hz)} Hz`;
      }), 25000);
    });
    await step('this screen there', async () => {
      await page.evaluate(() => { T.stopListen(); T.view(); });
      const pics = () => Promise.all(page.frames().slice(1).map((f) => f.evaluate(() => { const x = [...document.querySelectorAll('video')].find((y) => y.videoWidth); return x ? [x.videoWidth, x.videoHeight, x.getVideoPlaybackQuality().totalVideoFrames] : null; }).catch(() => null))).then((l) => l.find(Boolean));
      await until('pictures', async () => { const p = await pics(); return p && p[2] > 30; }, 25000);
      const a = await pics(), at = Date.now(), slow = await slowest(), b = await pics();
      if (!web().devices[0].watching) throw new Error('not seen here');
      return `${b[0]} × ${b[1]}, ${Math.round((b[2] - a[2]) * 1000 / (Date.now() - at))} pictures a second, answers in ${slow} ms at most`;
    });
    await step('it moves the pointer here', async () => {
      const at = () => cp.spawnSync('xdotool', ['getmouselocation'], { encoding: 'utf8', timeout: 1500, env }).stdout, was = at();
      const box = await (await page.frames().find((f) => f !== page.mainFrame()).frameElement()).boundingBox();
      let k = 0;
      await until('moved', async () => { await page.frames().slice(1)[0].evaluate((q) => { const v = [...document.querySelectorAll('video')].find((y) => y.videoWidth) || document.body, r = v.getBoundingClientRect(); for (const el of [v, document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) || v]) el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: r.x + r.width * (0.3 + (q % 5) / 20), clientY: r.y + r.height * 0.4 })); }, k++); await sleep(150); const x = at(); return x && x !== was; }, 8000);
      return box ? undefined : 'no frame';
    });
    await step('AirPlay: a phone mirrors here', async () => {
      await w.call('webAirplaySet', true);
      const port = await until('on: ' + JSON.stringify(web().airplay), () => web().airplay && web().airplay.on && web().airplay.port);
      const m = await mirror(port);
      const win = await until('its window', () => [...w.small.values()].find((x) => /viewer\.html/.test(x.url)));
      if (!/Ann/.test(win.m.title)) throw new Error(win.m.title);
      win.say('airplay:ready'), m.config();
      const got = (t) => win.said.filter((x) => x.c === 'airplay:in' && x.a[0].t === t);
      await until('its codec', () => got('config').length);
      await until('its shape', () => win.did.some((x) => x.op === 'win.set' && x.k === 'aspect') && win.did.some((x) => x.op === 'win.set' && x.k === 'bounds'));
      const frames = Array.from({ length: 150 }, (_, k) => { const b = crypto.randomBytes(k % 30 ? 20000 : 200000); b.writeUInt32BE(b.length - 4, 0); b[4] = k % 30 ? 0x41 : 0x65; return b; });
      const slow = slowest();
      for (const b of frames) { m.frame(b); await sleep(8); }
      await until('all its pictures', () => got('frame').length === frames.length);
      if (got('frame').some((x, k) => x.a[0].data.$b !== frames[k].toString('base64'))) throw new Error('another picture');
      win.say('airplay:control', 'full'); await until('full screen', () => win.did.some((x) => x.op === 'win.set' && x.k === 'full' && x.v === true));
      win.say('airplay:control', 'stop'); await until('its window gone', () => win.gone); await until('over', () => !web().airplay.session);
      m.end();
      await w.call('webAirplaySet', false); await until('off', () => !web().airplay.on);
      return `answers in ${await slow} ms at most`;
    });
    await browser.close(); browser = null;
    await step('it quits', async () => { const c = await w.quit(); if (c !== 0) throw new Error(String(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(w.log.split('\n').slice(-30).join('\n'));
  if (browser) await browser.close().catch(() => {});
  over(bad ? 1 : 0);
})();
