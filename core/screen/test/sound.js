// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sound from one computer to another through WebRTC: tdsound against itself and against today's app (linux/sound.js and its
// window in a real Electron). Each side has a PulseAudio server of its own; a tone is played into one's and recorded from the
// other's speakers: its level, its gaps and how late it is. node test/sound.js <tdsound> [electron]
'use strict';

const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const RATE = 48000;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

if (process.versions.electron) app(); else if (require.main === module) run().then((bad) => process.exit(bad ? 1 : 0), (e) => { console.error(e); process.exit(1); });

// ---- today's app ----

function app() {
  const { app: A } = require('electron');
  const { EventEmitter } = require('events');
  const say = (m) => process.stdout.write(`\n@${JSON.stringify(m)}\n`);
  A.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  A.on('window-all-closed', () => {});
  A.whenReady().then(() => {
    const Sound = require(path.join(ROOT, 'linux/sound.js')), loopback = require(path.join(ROOT, 'linux/loopback.js'));
    loopback.usePids(() => A.getAppMetrics().map((p) => p.pid));
    const link = Object.assign(new EventEmitter(), { status: { state: 'connected' }, current: { deviceId: 'other', name: 'Other' }, send: (m) => say(m) });
    const settings = { audio: JSON.parse(process.env.AUDIO) };
    const s = new Sound({ link, settings, onChange: () => s && say({ view: s.view() }) });
    require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); link.emit(m.t, m); }).on('close', () => { loopback.shutdown(); setTimeout(() => A.exit(0), 300); });
    link.emit('welcome', {});
  });
}

// ---- the test ----

function tools() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdsound-')), started = [];
  const start = (cmd, args, env = {}, stdio = ['pipe', 'pipe', 'ignore']) => { const c = cp.spawn(cmd, args, { stdio, env: { ...process.env, ...env } }); c.on('error', (e) => { throw e; }); if (c.stdin) c.stdin.on('error', () => {}); started.push(c); return c; };
  process.on('exit', () => { for (const c of started) c.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });

  async function computer(name) { // a sound server with speakers that keep time and are heard by nobody
    const socket = path.join(tmp, name), env = { PULSE_SERVER: `unix:${socket}`, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/none', PULSE_RUNTIME_PATH: path.join(tmp, `${name}-run`), HOME: tmp };
    start('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '-L', `module-native-protocol-unix socket=${socket} auth-anonymous=1`,
      '-L', 'module-null-sink sink_name=spk rate=48000 sink_properties=device.description=Speakers', '-L', 'module-null-sink sink_name=hdmi rate=48000 sink_properties=device.description=HDMI'], env, ['ignore', 'ignore', fs.openSync(path.join(tmp, `${name}.log`), 'w')]);
    const pactl = (...a) => cp.execFileSync('pactl', a, { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    for (let k = 0; ; k++) { try { pactl('set-default-sink', 'spk'); break; } catch (e) { if (k > 100) throw new Error(`no PulseAudio: ${fs.readFileSync(path.join(tmp, `${name}.log`), 'utf8').slice(-1500)}`); await sleep(100); } }
    return { env, pactl };
  }
  // What a source gives, with when it came: the parts of `ms` ms are measured later.
  function record(env, source) {
    const p = start('parec', ['--raw', '--format=float32le', '--rate=48000', '--channels=2', '--latency-msec=5', '-d', source], env);
    const r = { parts: [], stop: () => p.kill() };
    p.stdout.on('data', (d) => r.parts.push({ at: performance.now(), d }));
    return r;
  }
  function tone(env) { // 440 Hz on the left; on the right a mark of 100 ms each second
    const p = start('pacat', ['--raw', '--format=float32le', '--rate=48000', '--channels=2', '--latency-msec=20'], env);
    let n = 0;
    const t0 = performance.now();
    const t = setInterval(() => {
      const want = Math.floor((performance.now() - t0 + 60) * 48), b = new Float32Array(Math.max(0, want - n) * 2);
      for (let k = 0; n < want; n++, k++) { b[k * 2] = 0.3 * Math.sin(2 * Math.PI * 440 * n / RATE); b[k * 2 + 1] = n % RATE < 4800 ? 0.3 * Math.sin(2 * Math.PI * 3000 * n / RATE) : 0; }
      if (b.length) p.stdin.write(Buffer.from(b.buffer));
    }, 10);
    return { stop: () => { clearInterval(t); p.kill(); } };
  }
  function measure(r) {
    const all = new Float32Array(new Uint8Array(Buffer.concat(r.parts.map((p) => p.d))).buffer), n = all.length >> 1;
    // How strong a pitch is in 5 ms of a channel (Goertzel).
    const pitch = (from, hz, c) => {
      const w = 2 * Math.cos(2 * Math.PI * hz / RATE);
      let p = 0, q = 0;
      for (let k = from; k < from + 240; k++) { const v = all[k * 2 + c] + w * p - q; q = p; p = v; }
      return Math.sqrt(Math.max(0, p * p + q * q - w * p * q)) / 120;
    };
    let at = 0;
    const marks = [], levels = [], ends = r.parts.map((p) => ({ at: p.at, n: (at += p.d.length / 8) }));
    const clock = Math.min(...ends.map((e) => e.at - e.n / 48)); // when sample 0 came, by the quickest of them
    for (let k = 0; k + 240 <= n; k += 240) levels.push(pitch(k, 440, 0));
    const usual = [...levels].sort((p, q) => p - q)[levels.length >> 1];
    let right = 0;
    for (let k = 0; k + 240 <= n; k += 24) if (pitch(k, 3000, 1) > 0.05) { marks.push(clock + k / 48); right = Math.max(right, pitch(k + 2400 < n - 240 ? k + 2400 : k, 440, 1)); k += 40000; }
    return { level: usual, off: levels.filter((l) => Math.abs(l - usual) > usual / 3).length / levels.length, marks: marks.slice(1), secs: n / RATE, mono: right > 0.05 }; // the first may be half of one
  }
  return { start, computer, record, tone, measure };
}
module.exports = tools;

async function run() {
  const [tdsound, electron] = process.argv.slice(2).map((p) => path.resolve(p));
  const { start, computer, record, tone, measure } = tools();

  function side(kind, c, audio, hear) {
    const own = kind === 'today';
    const p = own ? start('xvfb-run', ['-a', electron, '--no-sandbox', __filename], { ...c.env, AUDIO: JSON.stringify(audio), ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }) : start(tdsound, [], c.env, ['pipe', 'pipe', 'inherit']);
    const s = { state: {}, tell: (m) => p.stdin.write(`${JSON.stringify(m)}\n`), stop: () => p.stdin.end(), gone: new Promise((ok) => p.on('exit', ok)) };
    if (!own) { const tell = s.tell; s.tell = (m) => tell({ ...m, id: 'x' }); s.tell({ t: 'open' }); }
    require('readline').createInterface({ input: p.stdout }).on('line', (l) => {
      if (own && !l.startsWith('@')) return;
      const m = JSON.parse(own ? l.slice(1) : l);
      delete m.id;
      if (m.ready) { s.tell({ t: 'route', outs: audio.route || null, sync: 0, volume: 1, buffer: 0 }); if (audio.send) s.tell({ t: 'start-send', session: 1, label: 'TwinDesk-Sound', ...(audio.at ? { at: audio.at } : {}) }); else hear({ t: 'audio.policy', accept: true }); }
      else if (m.view || m.info) s.state = m.view || m;
      else hear(m);
    });
    return s;
  }
  const swap = (m) => (m.dir ? { ...m, dir: m.dir === 'm2w' ? 'w2m' : 'm2w' } : m); // one hosts the session (shared/protocol.js swapRole)

  // at: where each says the other is, for the sound lane (soundlane.h); nobody is at 198.51.100.1, so there it's WebRTC after all.
  async function pair(from, to, how = '', at = '') {
    const name = `${from} → ${to}${how && `, ${how}`}`, a = await computer(`a-${from}-${to}-${how.length}`), b = await computer(`b-${from}-${to}-${how.length}`);
    let lane = false;
    if (from === 'C++') { // engine/loopback.cpp's part: what the apps play, and nothing of ours
      a.pactl('load-module', 'module-null-sink', 'sink_name=twindesk_cap', 'sink_properties=device.description=TwinDesk-Capture', 'rate=48000');
      a.pactl('load-module', 'module-remap-source', 'master=twindesk_cap.monitor', 'source_name=twindesk_sound', 'source_properties=device.description=TwinDesk-Sound');
      a.pactl('set-default-sink', 'twindesk_cap');
    }
    let A, B;
    const wait = []; // said before the other was there
    A = side(from, a, { send: true, receive: false, volume: 1, at }, (m) => { if (at && m.t === 'audio.offer') m.at = at, how.startsWith('as a phone') && delete m.sdp; if (B) B.tell(swap(m)); else wait.push(m); });
    B = side(to, b, { send: false, receive: true, volume: 1 }, (m) => { lane = lane || (m.t === 'audio.answer' && m.lane === true); if (m.t !== 'audio.policy' || from === 'today') A.tell(swap(m)); });
    for (const m of wait) B.tell(swap(m));
    if (to === 'C++' && from === 'today') await sleep(2500), A.tell({ t: 'audio.policy', accept: true });
    const t = tone(a.env);
    for (let k = 0; !(A.state.sending && B.state.receiving); k++) { if (k > 200) throw new Error(`${name}: not connected: ${JSON.stringify([A.state, B.state])}`); await sleep(100); }
    await sleep(4000);
    const said = record(a.env, 'twindesk_cap.monitor'), heard = record(b.env, 'spk.monitor');
    await sleep(8000);
    said.stop(); heard.stop(); t.stop();
    const x = measure(said), y = measure(heard);
    const late = y.marks.map((m) => Math.min(...x.marks.map((l) => (m - l > -20 ? m - l : 1e9)))).filter((l) => l < 900).sort((p, q) => p - q);
    const ms = late[late.length >> 1];
    const says = B.state.info ? B.state.info.lat : B.state.local && B.state.local.lat;
    A.stop(); B.stop();
    await Promise.all([A.gone, B.gone]);
    const ok = y.secs > 7 && says > 0 && says < 150 && Math.abs(y.level - (y.mono ? 0.15 : 0.3)) < 0.03 && y.mono === (to === 'today') && y.off < (to === 'today' ? 0.05 : 0.01) && late.length >= 5 && lane === how.endsWith('by the lane');
    return { ok, ms, name, text: `${ok ? 'ok  ' : 'FAIL'} ${name}: level ${y.level.toFixed(3)} of 0.3${y.mono ? ' (both channels in one)' : ''}, off ${(y.off * 100).toFixed(2)}% (as played: ${(x.off * 100).toFixed(2)}%), late ${ms === undefined ? '?' : ms.toFixed(0)} ms, says ${says} ms` };
  }

  const pairs = [['C++', 'C++'], ['C++', 'C++', 'by the lane', '127.0.0.1'], ['C++', 'C++', 'as a phone’s, by the lane', '127.0.0.1'], ['C++', 'C++', 'no way for the lane', '198.51.100.1'], ...(electron ? [['today', 'C++'], ['C++', 'today'], ['today', 'today']] : [])];
  const done = [];
  for (let k = 0; k < pairs.length; k += 2) done.push(...await Promise.all(pairs.slice(k, k + 2).map((p) => pair(...p).catch((e) => ({ ok: false, text: `FAIL ${p.slice(0, 3).join(' → ')}: ${e.message}` }))))); // more at once, and what's measured is the computer
  for (const d of done) console.log(d.text);
  return done.some((d) => !d.ok);
}
