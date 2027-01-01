// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › Microphone in the app without Node.js, with a made-up computer connected whose side is a tdsound of its own, each with its own
// PulseAudio: this one's microphone is heard there, and the other's here in the TwinDesk microphone, which apps can pick and which goes again.
//   node native/engine/test/app-mic.js [several]   Linux; needs Xvfb, PulseAudio, tdsound and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const several = process.argv.includes('several'), ROOT = path.join(__dirname, '../../..'), exe = path.join(ROOT, 'native/engine/out/twindesk-engine'), tdsound = path.join(ROOT, 'native/screen/out/tdsound'), PORT = several ? 48310 : 48300;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmic-')), data = path.join(home, 'data'), ID = 'c'.repeat(32), TOKEN = 'cd'.repeat(32);
fs.mkdirSync(data);
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v));
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const started = [], start = (cmd, args, env = {}, stdio = 'ignore') => { const c = cp.spawn(cmd, args, { stdio, env: { ...process.env, ...env } }); if (c.stdin) c.stdin.on('error', () => {}); started.push(c); return c; };

async function sound(name) {
  const env = { PULSE_SERVER: `unix:${home}/${name}`, PULSE_RUNTIME_PATH: path.join(home, name + '-run'), DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' };
  start('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '-L', `module-native-protocol-unix socket=${home}/${name} auth-anonymous=1`,
    '-L', 'module-null-sink sink_name=spk rate=48000 sink_properties=device.description=Speakers', '-L', 'module-null-sink sink_name=room rate=48000 sink_properties=device.description=Room',
    '-L', 'module-remap-source master=room.monitor source_name=mic source_properties=device.description=Mic'], env);
  const pactl = (...a) => cp.spawnSync('pactl', a, { env: { ...process.env, ...env }, encoding: 'utf8' });
  await until('PulseAudio', () => pactl('set-default-source', 'mic').status === 0 && pactl('set-default-sink', 'spk').status === 0);
  // Somebody talking: a tone that comes and goes as syllables do. setsid: not the app's own.
  const R = 48000, b = Buffer.alloc(R * 4 * 60), f = path.join(home, name + '.raw');
  for (let k = 0; k < R * 60; k++) { const t = k / R, e = Math.max(0, Math.sin(2 * Math.PI * 2.3 * t + Math.sin(t * 1.7))) ** 1.5; let x = 0; for (const h of [1, 2, 3, 5]) x += Math.sin(2 * Math.PI * 300 * h * t + h) / h; b.writeFloatLE(0.15 * e * x, k * 4); }
  fs.writeFileSync(f, b);
  start('pacat', ['--raw', '--format=float32le', '--rate=48000', '--channels=1', '--latency-msec=20', '-d', 'room', f], env);
  return { env, pactl, loud: async (source) => {
    const p = start('parec', ['--raw', '--format=float32le', '--rate=48000', '--channels=1', '--latency-msec=20', '-d', source], env, ['ignore', 'pipe', 'ignore']), parts = [];
    p.stdout.on('data', (d) => parts.push(d));
    await sleep(1500);
    p.kill();
    const x = Buffer.concat(parts), n = Math.floor(x.length / 4);
    let s = 0;
    for (let k = 0; k < n; k++) s += x.readFloatLE(k * 4) ** 2;
    return n ? Math.sqrt(s / n) : 0;
  } };
}

(async () => {
  const now = Date.now();
  write('paired.json', [{ id: ID, name: 'Desk', os: 'linux', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]);
  if (several) write('multi.json', { on: true });
  write('settings.json', { rev: 99, app: { tcpPort: PORT, udpPort: PORT + 1 }, updates: { auto: false } });
  const [here, there] = await Promise.all([sound('here'), sound('there')]);
  there.pactl('load-module', 'module-null-sink', 'sink_name=twindesk_mic', 'sink_properties=device.description=TwinDesk-Microphone-output');
  const on = several ? ':93' : ':94';
  start('Xvfb', [on, '-screen', '0', '1280x800x24', '-nolisten', 'tcp']);
  await sleep(700);
  const w = new Win(exe, path.join(ROOT, 'linux'), data, { ...here.env, TWINDESK_SHELL_QUIET: '1', DISPLAY: on, WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11' });
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); for (const c of started) c.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 60000).unref();
  const mic = () => w.state.audio.mic || {}, sinks = () => here.pactl('list', 'short', 'sinks').stdout + here.pactl('list', 'short', 'sources').stdout;
  let ws, heard = [], state = {}, rest = '';
  const send = (m) => ws.send(JSON.stringify(m)), p = start(tdsound, [], there.env, ['pipe', 'pipe', 'ignore']), tell = (m) => p.stdin.write(JSON.stringify({ mic: m }) + '\n');
  p.stdout.on('data', (d) => { rest += d; for (let i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) { const m = JSON.parse(rest.slice(0, i)).mic || {}; if (m.state) state = m.state; else if (m.t) send(m); } });
  tell({ t: 'devices', input: '', output: '', virtual: 'TwinDesk Microphone' });
  try {
    await w.up();
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket(`wss://127.0.0.1:${PORT}`); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      heard.push(m);
      if (m.t === 'ping') send({ t: 'pong', ts: m.ts });
      if (/^mic\.(offer|answer|ice)$/.test(m.t)) tell(m);
      if (m.t === 'mic.stop') tell({ t: m.to === 'recv' || m.from === 'send' ? 'stop-recv' : 'stop-send' });
    };
    send({ t: 'hello', v: 1, id: ID, name: 'Desk', os: 'linux', token: TOKEN });
    await until('welcomed', () => heard.some((m) => m.t === 'welcome'));
    if (several) await w.call('selectDevice', ID);
    send({ t: 'mic.policy', accept: true });
    await sleep(300);
    await step('nothing of it runs while it’s off', () => { if (w.state.audio.mic || heard.some((m) => /^mic\./.test(m.t))) throw new Error(JSON.stringify([w.state.audio.mic, heard.map((m) => m.t)])); });
    await step('our microphone is heard there', async () => {
      await w.call('setAudio', { micSend: true });
      send({ t: 'mic.policy', accept: true }); // theirs answers ours
      await until('sending', () => mic().sending && state.receiving, 8000);
      await sleep(1200);
      const l = await there.loud('twindesk_mic.monitor');
      if (l < 0.01) throw new Error(`it's ${l.toFixed(4)} ${JSON.stringify(state)}`);
      return l.toFixed(3);
    });
    await step('which microphones and outputs there are', () => { if (!mic().inputs.some((d) => d.label === 'Mic') || !mic().outputs.some((d) => d.label === 'Speakers')) throw new Error(JSON.stringify(mic())); });
    await step('theirs is the TwinDesk microphone here', async () => {
      await w.call('setAudio', { micReceive: true });
      await until('we take it', () => heard.some((m) => m.t === 'mic.policy' && m.accept));
      await until('it’s made', () => /twindesk_mic_source/.test(sinks()), 5000);
      tell({ t: 'start-send', session: 7, device: '' });
      await until('receiving', () => mic().receiving && state.sending, 8000);
      await sleep(1200);
      const l = await here.loud('twindesk_mic_source'), spk = await here.loud('spk.monitor');
      if (l < 0.01 || spk > 0.001) throw new Error(`it's ${l.toFixed(4)}, ${spk.toFixed(4)} on the speakers ${JSON.stringify(mic())}`);
      return l.toFixed(3);
    });
    await step('on the output picked', async () => {
      await w.call('setAudio', { micOut: 'spk' });
      await until('there', () => mic().into === 'Speakers');
      await sleep(300);
      const l = await here.loud('spk.monitor');
      if (l < 0.01) throw new Error(`it's ${l.toFixed(4)}`);
      await w.call('setAudio', { micOut: '' });
    });
    await step('off again', async () => {
      await w.call('setAudio', { micSend: false, micReceive: false });
      await until('off', () => !mic().sending && !mic().receiving && !/twindesk_mic/.test(sinks()), 5000);
    });
    await step('back on, and it goes with the app', async () => {
      await w.call('setAudio', { micReceive: true });
      await until('made', () => /twindesk_mic_source/.test(sinks()), 5000);
    });
  } catch (e) { bad++; console.log('FAIL ' + e.message + '\n' + w.log.slice(-2500)); }
  if (ws) ws.close();
  const code = await w.quit().catch(() => null);
  await step('nothing is left behind', () => { if (code !== 0 || /twindesk_/.test(sinks())) throw new Error(`${code} ${sinks()}`); });
  clean();
  process.exit(bad ? 1 : 0);
})();
