// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The page's smaller calls in the app without Node.js, a made-up phone connected: Recent's Open, the modules, a received file dragged out,
// the phone's sound over Bluetooth (bluetoothctl and gdbus are stand-ins), and this computer's sound on a second speaker of its own, heard there.
//   node native/engine/test/app-small.js [several]   Linux; needs Xvfb, PulseAudio, tdsound and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const several = process.argv.includes('several'), ROOT = path.join(__dirname, '../../..'), exe = path.join(ROOT, 'native/engine/out/twindesk-engine'), PORT = several ? 48290 : 48280;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdsmall-')), data = path.join(home, 'data'), into = path.join(home, 'in'), bin = path.join(home, 'bin'), did = path.join(home, 'did'), ID = 'c'.repeat(32), TOKEN = 'cd'.repeat(32), MAC = 'AA:BB:CC:DD:EE:FF';
for (const d of [data, into, bin]) fs.mkdirSync(d);
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v));
const tool = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
tool('bluetoothctl', `case "$1" in devices) echo "Device ${MAC} Pixel";; info) echo "UUID: Audio Source (0000110a-0000-1000-8000-00805f9b34fb)";; esac`);
tool('busctl', `echo /org/bluez/hci0/dev_${MAC.replace(/:/g, '_')}`);
tool('gdbus', `echo "$*" >> ${did}`);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const started = [], start = (cmd, args, env = {}, stdio = 'ignore') => { const c = cp.spawn(cmd, args, { stdio, env: { ...process.env, ...env } }); started.push(c); return c; };

(async () => {
  const now = Date.now(), pulse = { PULSE_SERVER: `unix:${home}/pulse`, PULSE_RUNTIME_PATH: path.join(home, 'run'), DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' };
  write('paired.json', [{ id: ID, name: 'Pixel', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]);
  if (several) write('multi.json', { on: true });
  write('settings.json', { rev: 99, app: { tcpPort: PORT, udpPort: PORT + 1, onePort: true, inputProtocol: 'tcp' }, updates: { auto: false }, files: { receivedFolder: into }, modules: { off: ['deck'] } });
  start('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '-L', `module-native-protocol-unix socket=${home}/pulse auth-anonymous=1`,
    '-L', 'module-null-sink sink_name=spk rate=48000 sink_properties=device.description=Speakers', '-L', 'module-null-sink sink_name=hdmi rate=48000 sink_properties=device.description=HDMI'], pulse);
  const pactl = (...a) => cp.spawnSync('pactl', a, { env: { ...process.env, ...pulse }, encoding: 'utf8' });
  await until('PulseAudio', () => pactl('set-default-sink', 'spk').status === 0);
  const on = several ? ':95' : ':96';
  start('Xvfb', [on, '-screen', '0', '1280x800x24', '-nolisten', 'tcp']);
  await sleep(700);
  const w = new Win(exe, path.join(ROOT, 'linux'), data, { ...pulse, TWINDESK_SHELL_QUIET: '1', DISPLAY: on, WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', PATH: bin + ':' + process.env.PATH });
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); for (const c of started) c.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 80000).unref();
  let ws, heard = [];
  const send = (m) => ws.send(JSON.stringify(m));
  // How loud 440 Hz put on the default speaker is on a speaker.
  const level = async (sink) => {
    const p = start('parec', ['--raw', '--format=float32le', '--rate=48000', '--channels=1', '--latency-msec=20', '-d', sink + '.monitor'], pulse, ['ignore', 'pipe', 'ignore']), parts = [];
    p.stdout.on('data', (d) => parts.push(d));
    await sleep(700);
    p.kill();
    const b = Buffer.concat(parts), n = Math.min(24000, Math.floor(b.length / 4));
    let s = 0;
    for (let k = Math.floor(b.length / 4) - n; k < Math.floor(b.length / 4); k++) s += b.readFloatLE(k * 4) ** 2;
    return n ? Math.sqrt(s / n) : 0;
  };
  try {
    await w.up();
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket(`wss://127.0.0.1:${PORT}`); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); };
    send({ t: 'hello', v: 1, id: ID, name: 'Pixel', os: 'android', token: TOKEN, fx: 1, fx2: 1 });
    await until('welcomed', () => heard.some((m) => m.t === 'welcome'));
    await step('everything through one port', async () => {
      const m = heard.find((x) => x.t === 'welcome');
      if (!m.one || !m.one.u || !m.one.p || m.fx2 || m.il || w.state.ports.one !== true || !Array.isArray(m.lan)) throw new Error(JSON.stringify([m, w.state.ports]));
    });
    await step('the modules: off at start, and the switches', async () => {
      const m = () => w.state.modules;
      if (JSON.stringify([m().off, m().atStart]) !== '[["deck"],["deck"]]') throw new Error(JSON.stringify(m()));
      await w.call('setModules', { id: 'terminal', on: false, wasOn: true });
      await until('off', () => m().off.includes('terminal') && m().restart);
      await w.call('setModules', { id: 'terminal', on: true });
      await until('on: ' + JSON.stringify(m()), () => !m().off.includes('terminal') && !m().restart);
    });
    await step('Recent’s Open', async () => {
      await w.call('setClipboard', { enabled: true }); send({ t: 'clip', text: 'https://example.com/' + 'x'.repeat(600), id: 1 });
      await until(() => 'there: ' + JSON.stringify(w.state.clipboard.history).slice(0, 300), () => w.state.clipboard.history.length);
      await w.call('openClip', 0);
      await until(() => 'opened: ' + w.opened, () => w.opened.some((u) => u && u.endsWith('xxx') && u.length === 620));
    });
    await step('the phone’s sound here over Bluetooth', async () => {
      await w.call('setAudio', { phoneBt: true });
      await until(() => 'a phone: ' + JSON.stringify(w.state.btAudio), () => w.state.btAudio);
      send({ t: 'hub.state', bt: { name: 'Pixel' } });
      await until(() => 'playing: ' + JSON.stringify(w.state.btAudio), () => fs.existsSync(did) && /ConnectProfile/.test(fs.readFileSync(did, 'utf8')));
      await w.call('setAudio', { phoneBt: false });
      await until('let go', () => /DisconnectProfile/.test(fs.readFileSync(did, 'utf8')));
    });
    await step('this computer’s sound on a second speaker of its own', async () => {
      const outs = await w.call('speakers');
      const hdmi = outs.find((o) => o.name === 'HDMI'), spk = outs.find((o) => o.name === 'Speakers');
      if (!hdmi || !spk || !spk.def) throw new Error(JSON.stringify(outs));
      await w.call('soundSpeakers', outs); await w.call('soundOwn', { def: spk.id });
      // Not under this test: those count as TwinDesk's own, whose sound isn't taken.
      const b = Buffer.alloc(48000 * 4 * 40), tone = path.join(home, 'tone');
      for (let k = 0; k < b.length / 4; k++) b.writeFloatLE(0.5 * Math.sin(2 * Math.PI * 440 * k / 48000), k * 4);
      fs.writeFileSync(tone, b);
      start('setsid', ['-f', 'pacat', '--raw', '--format=float32le', '--rate=48000', '--channels=1', '--latency-msec=20', tone], pulse);
      await until('the sound', async () => (await level('spk')) > 0.2);
      const was = await level('hdmi');
      if (was > 0.001) throw new Error('before: ' + was);
      await w.call('soundOwn', { mode: 'custom' }); await w.call('soundOwn', [{ id: hdmi.id, vol: 0.5, delay: 0 }]);
      await until(() => 'on: ' + JSON.stringify(w.state.audio.own), () => w.state.audio.own.playing);
      let at = 0;
      await until(() => `there: ${at}`, async () => (at = await level('hdmi')) > 0.1, 8000);
      const own = await level('spk');
      await w.call('soundOwn', { mode: 'system' });
      await until(() => 'quiet again: ' + JSON.stringify(w.state.audio.own), async () => !w.state.audio.own.playing && (await level('hdmi')) < 0.001);
      const after = await level('spk');
      if (after < 0.2) throw new Error('its own speaker stays quiet: ' + after);
      return `${at.toFixed(2)} there, its own ${own.toFixed(2)}`;
    });
    await step('a received file dragged out of the window', async () => {
      await w.call('dragReceived', 5); await sleep(200);
      if ((w.log.match(/win\.drag/g) || []).length) throw new Error('something was dragged');
    });
    await step('the shortcut recorder asked off', async () => { const v = await w.call('recordPresetKey', false); if (v !== '') throw new Error(JSON.stringify(v)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  const code = await w.quit();
  if (code !== 0) bad++, console.log('FAIL it ended with ' + code);
  const left = pactl('list', 'short', 'sinks').stdout;
  if (/twindesk/i.test(left)) bad++, console.log('FAIL left behind: ' + left);
  if (bad) console.log(w.log.split('\n').slice(-25).join('\n'));
  clean();
  process.exit(bad ? 1 : 0);
})();
