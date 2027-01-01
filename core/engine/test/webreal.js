// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web for real, on Linux: the page in Chromium at the C++ server, with tdscreen and tdsound: it watches this screen, listens
// to this sound, and sends its camera, microphone and screen. Needs Xvfb, pulseaudio, xterm and Playwright.
// node test/webreal.js out/webhost-test ../screen/out/tdscreen ../screen/out/tdsound
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const { chromium } = require('playwright');
const repo = path.join(__dirname, '..', '..', '..'), [program, tdscreen, tdsound] = process.argv.slice(2).map((p) => path.resolve(p));
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webreal-')), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const D = ':' + (100 + (process.pid % 400)), PORT = 20000 + (process.pid % 9000) * 3;
const env = { ...process.env, DISPLAY: D, XDG_RUNTIME_DIR: top, PULSE_SERVER: `unix:${top}/sound.sock`, HOME: top, WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11' };
const kids = [];
const run = (c, a, o = {}) => { const k = spawn(c, a, { env, stdio: 'ignore', ...o }); kids.push(k); return k; };
const pactl = (...a) => execFileSync('pactl', a, { env, encoding: 'utf8' });
let what = '';
const over = (code, why) => { if (why) console.error('FAIL', what, why); for (const k of kids) k.kill('SIGKILL'); setTimeout(() => { try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }); } catch {} process.exit(code); }, 200); };
setTimeout(() => over(1, 'too slow'), 110000).unref();

(async () => {
  run('Xvfb', [D, '-screen', '0', '1280x720x24']), run('pulseaudio', ['-n', '--exit-idle-time=-1', '--daemonize=no', '-L', `module-native-protocol-unix socket=${top}/sound.sock auth-anonymous=1`, '-L', 'module-null-sink sink_name=out sink_properties=device.description=Speakers', '-L', 'module-null-sink sink_name=cable sink_properties=device.description=BlackHole', '-L', 'module-remap-source master=out.monitor source_name=twindesk_sound source_properties=device.description=twindesk_sound']);
  await sleep(1500);
  pactl('set-default-sink', 'out');
  run('xterm', ['-geometry', '150x50+0+0', '-e', 'sh', '-c', 'while :; do date +%N; sleep 0.02; done']);
  const tone = path.join(top, 'tone.wav'), n = 48000 * 60, w = Buffer.alloc(44 + n * 2);
  w.write('RIFF', 0), w.writeUInt32LE(36 + n * 2, 4), w.write('WAVEfmt ', 8), w.writeUInt32LE(16, 16), w.writeUInt16LE(1, 20), w.writeUInt16LE(1, 22), w.writeUInt32LE(48000, 24), w.writeUInt32LE(96000, 28), w.writeUInt16LE(2, 32), w.writeUInt16LE(16, 34), w.write('data', 36), w.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) w.writeInt16LE(Math.round(8000 * Math.sin((i * 440 * 2 * Math.PI) / 48000)), 44 + i * 2);
  fs.writeFileSync(tone, w);
  run('paplay', ['--device=out', tone]);
  for (const d of ['web', 'received']) fs.mkdirSync(path.join(top, d));
  const got = [], host = run(program, [path.join(top, 'web'), path.join(top, 'received'), path.join(repo, 'android/app/src/main/assets/web'), repo, '--real', tdscreen, tdsound, 'twindesk_sound'], { stdio: ['pipe', 'pipe', process.env.SHOW ? 'inherit' : 'ignore'] });
  let rest = '';
  host.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) got.push(JSON.parse(x)); });
  host.on('exit', (c) => over(1, `the server ended (${c})`));
  const op = (...a) => host.stdin.write(JSON.stringify(a) + '\n');
  const until = async (name, fn, ms = 12000) => { what = name; for (const end = Date.now() + ms; ; await sleep(100)) { const v = await fn(); if (v) { console.log(`${name}: ${typeof v === 'string' ? v : 'yes'}`); return v; } if (Date.now() > end) throw new Error('never\n' + JSON.stringify([await page.evaluate(() => ({ cam: T.S.cam.status, mic: T.S.mic.status, scr: T.S.scr.status, screen: T.S.screen })).catch(String), got.slice(-6)])); } };
  const view = async () => { op('view'); for (;;) { const v = got.findLast((x) => x[0] === 'view'); if (v) { got.splice(got.indexOf(v), 1); return v[1]; } await sleep(20); } };
  op('cfg', { on: true, port: PORT }), op('screens', [{ id: '0', label: 'X', x: 0, y: 0, w: 1280, h: 720, scale: 1, main: true }]), op('begin');
  let page;
  await sleep(600);
  const browser = await chromium.launch({ headless: false, env, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required', '--window-position=700,300', '--window-size=560,400'] });
  page = await (await browser.newContext({ serviceWorkers: 'block', viewport: null })).newPage();
  if (process.env.SHOW) page.on('console', (m) => console.log('page:', m.text()));
  await page.route('**/app.js*', async (r) => { const q = await r.fetch(), b = await q.text(); assert.ok(b.includes('  async function startCam() {')); await r.fulfill({ response: q, body: b.replace('  async function startCam() {', '  window.T = { S, startCam, stopCam, startMic, stopMic, startScr, stopScr, startListen, stopListen, laudio, go, view: () => openViewer(), leave: () => send({ t: "screen.stop" }) };\n  async function startCam() {') }); });
  const v0 = await view();
  await page.goto(`http://localhost:${PORT + 1}/${new URL(v0.links.qr).hash}`);
  await until('paired', async () => (await view()).devices.length && page.evaluate(() => !!T.S.pc));
  await page.evaluate(() => { T.S.secure = true; }); // a page at localhost is

  // the camera
  await page.evaluate(() => T.startCam());
  await until('camera live', () => page.evaluate(() => T.S.cam.status === 'live'));
  op('camera', { vcam: true, rotate: 0, mirror: false });
  await until('camera pictures', () => { const f = got.filter((x) => x[0] === 'frame'), p = got.filter((x) => x[0] === 'preview'); return f.length > 4 && p.length > 2 && `${f.length * 10} frames of ${f[0][1]} bytes, previews of ${p[0][1]}`; });
  assert.ok(got.filter((x) => x[0] === 'frame').some((f) => f[2] > 40), 'not black');
  // the microphone, into the cable
  await page.evaluate(() => T.startMic());
  await until('microphone live', () => page.evaluate(() => T.S.mic.status === 'live' && T.S.mic.out));
  await until('microphone plays in the cable', () => { const id = pactl('list', 'short', 'sinks').split('\n').find((l) => l.includes('cable')).split('\t')[0]; return pactl('list', 'short', 'sink-inputs').split('\n').some((l) => l.split('\t')[1] === id); });
  // this sound there
  await page.evaluate(() => T.startListen());
  await until('sound live', async () => (await view()).devices[0].watching && page.evaluate(() => T.S.screen.status === 'live'));
  await until('sound heard', () => page.evaluate(async () => {
    const a = new AudioContext(), s = a.createMediaStreamSource(T.laudio.srcObject), f = a.createAnalyser();
    f.fftSize = 4096, s.connect(f), await new Promise((r) => setTimeout(r, 600));
    const b = new Float32Array(f.frequencyBinCount), w = new Float32Array(4096); f.getFloatFrequencyData(b), f.getFloatTimeDomainData(w);
    const loud = Math.max(...w);
    let m = 0; for (let k = 1; k < b.length; k++) if (b[k] > b[m]) m = k;
    const hz = m * a.sampleRate / f.fftSize; a.close();
    return Math.abs(hz - 440) < 15 && loud > 0.02 && `${Math.round(hz)} Hz, ${loud.toFixed(3)} loud`;
  }));
  await page.evaluate(() => T.stopListen());
  // its screen here
  await page.evaluate(() => { T.startScr(); });
  await until('its screen live', () => page.evaluate(() => T.S.scr.status === 'live'));
  // this screen there, with its sound
  await page.evaluate(() => T.view());
  await until('the viewer', () => page.frames().find((x) => x !== page.mainFrame()) && 'open');
  await until('screen live', () => page.evaluate(() => T.S.screen.status === 'live' && T.S.screen.on));
  const pics = () => Promise.all(page.frames().slice(1).map((f) => f.evaluate(() => { const v = [...document.querySelectorAll('video')].find((x) => x.videoWidth); return v ? [v.videoWidth, v.videoHeight, v.getVideoPlaybackQuality().totalVideoFrames] : null; }).catch(() => null))).then((l) => l.find(Boolean));
  await until('screen pictures', async () => { const p = await pics(); return p && p[2] > 30 && p.join(' '); });
  const [a] = [await pics(), await sleep(2000)], b = await pics();
  console.log(`${(b[2] - a[2]) / 2} pictures a second`);
  if (process.env.SHOW) await page.screenshot({ path: process.env.SHOW });
  await page.evaluate(() => { T.stopCam(), T.stopMic(), T.stopScr(), T.leave(); });
  await until('all over', async () => { const v = await view(); return [v.cam.cam, v.cam.mic, v.cam.scr].every((x) => !x.dev) && !v.devices[0].watching && (await page.evaluate(() => !T.S.cam.on && !T.S.mic.on && !T.S.scr.on)); });
  await browser.close();
  what = 'the end', host.removeAllListeners('exit');
  const gone = new Promise((ok) => host.on('exit', ok));
  host.stdin.end();
  assert.strictEqual(await gone, 0);
  console.log('webreal: all of it works');
  over(0);
})().catch((e) => over(1, e.stack.slice(0, 3000)));
