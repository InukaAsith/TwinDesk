// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › Microphone, Linux to Linux: two tdsounds, each with a PulseAudio of its own. A voice (a tone in syllables) into one's microphone
// comes out of the other's TwinDesk microphone; what the first's speakers play meanwhile, heard by its microphone too, doesn't.
//   node native/screen/test/mic.js [tdsound]
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), { performance } = require('perf_hooks');
const program = process.argv[2] || path.join(__dirname, '../out/tdsound'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmic-')), started = [], RATE = 48000;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const start = (cmd, args, env, stdio = ['pipe', 'pipe', 'ignore']) => { const c = cp.spawn(cmd, args, { stdio, env: { ...process.env, ...env } }); if (c.stdin) c.stdin.on('error', () => {}); started.push(c); return c; };
process.on('exit', () => { for (const c of started) c.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
let bad = 0;
const check = (what, ok, said) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${said}`); if (!ok) bad++; };
const sinks = (...l) => l.flatMap(([n, d]) => ['-L', `module-null-sink sink_name=${n} rate=48000 sink_properties=device.description=${d}`]);

async function computer(name, modules) {
  const env = { PULSE_SERVER: `unix:${tmp}/${name}`, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/none', PULSE_RUNTIME_PATH: `${tmp}/${name}-run`, HOME: tmp };
  start('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '-L', `module-native-protocol-unix socket=${tmp}/${name} auth-anonymous=1`, ...modules], env, 'ignore');
  const pactl = (...a) => cp.spawnSync('pactl', a, { env: { ...process.env, ...env }, encoding: 'utf8' });
  for (let k = 0; pactl('info').status !== 0; k++) { if (k > 100) throw new Error('no PulseAudio'); await sleep(100); }
  const p = start(program, [], env, ['pipe', 'pipe', 'inherit']), c = { env, pactl, state: null, tell: (m) => p.stdin.write(JSON.stringify({ mic: m }) + '\n'), on: () => {} };
  let b = '';
  p.stdout.on('data', (d) => { b += d; for (let i; (i = b.indexOf('\n')) >= 0; b = b.slice(i + 1)) { const m = JSON.parse(b.slice(0, i)).mic; if (!m) continue; if (m.state) c.state = m.state; else if (m.t) c.on(m); } });
  return c;
}
// A tone, or without hz a sound of many, that comes and goes as syllables do, for s seconds, on a sink.
function voice(c, sink, hz, loud, s) {
  const b = Buffer.alloc(RATE * 4 * s);
  let low = 0;
  for (let k = 0; k < RATE * s; k++) { const t = k / RATE, e = Math.max(0, Math.sin(2 * Math.PI * 2.3 * t + Math.sin(t * 1.7))) ** 1.5; let x = 0; if (!hz) x = (low += ((Math.random() * 2 - 1) * 3 - low) * 0.2); else for (const h of [1, 2, 3, 5]) x += Math.sin(2 * Math.PI * hz * h * t + h) / h; b.writeFloatLE(loud * e * x * 0.5, k * 4); }
  const f = path.join(tmp, `v${hz}`);
  fs.writeFileSync(f, b);
  return start('pacat', ['--raw', '--format=float32le', '--rate=48000', '--channels=1', '--latency-msec=20', '-d', sink, f], c.env, 'ignore');
}
async function record(c, source, ms) {
  const p = start('parec', ['--raw', '--format=float32le', '--rate=48000', '--channels=1', '--latency-msec=10', '-d', source], c.env), l = [];
  p.stdout.on('data', (d) => l.push(d));
  await sleep(ms);
  p.kill();
  const b = Buffer.concat(l);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)));
}
const at = (x, hz) => { let a = 0, b = 0; for (let k = 0; k < x.length; k++) { const p = 2 * Math.PI * hz * k / RATE; a += x[k] * Math.cos(p); b += x[k] * Math.sin(p); } return 2 * Math.hypot(a, b) / x.length; };
// The same over short pieces: a tone that comes and goes has no phase of its own over a long one.
const tone = (x, hz) => { let s = 0, n = 0; for (let k = 0; k + 2400 <= x.length; k += 2400, n++) s += at(x.subarray(k, k + 2400), hz) ** 2; return Math.sqrt(s / Math.max(1, n)); };

const rms = (x) => Math.sqrt(x.reduce((s, y) => s + y * y, 0) / Math.max(1, x.length));

(async () => {
  setTimeout(() => { console.log('FAIL it took too long'); process.exit(2); }, 60000).unref();
  // a's microphone is a room: what's said there, and what its speakers play, 20 ms later.
  const [a, b] = await Promise.all([
    computer('a', [...sinks(['spk', 'Speakers'], ['room', 'Room']), '-L', 'module-remap-source master=room.monitor source_name=mic source_properties=device.description=Mic', '-L', 'module-loopback source=spk.monitor sink=room latency_msec=20']),
    computer('b', [...sinks(['spk', 'Speakers'], ['twindesk_mic', 'TwinDesk-Microphone-output']), '-L', 'module-remap-source master=twindesk_mic.monitor source_name=twindesk_mic_source source_properties=device.description=TwinDesk-Microphone'])]);
  a.pactl('set-default-sink', 'spk'); a.pactl('set-default-source', 'mic'); b.pactl('set-default-sink', 'spk');
  const cut = (m) => { const { ice, ...x } = m; return x; };
  a.on = (m) => b.tell(cut(m)); b.on = (m) => a.tell(cut(m));
  a.tell({ t: 'devices', input: '', output: '', virtual: 'TwinDesk Microphone' }); b.tell({ t: 'devices', input: '', output: '', virtual: 'TwinDesk Microphone' });
  await sleep(400);
  check('the devices', a.state.inputs.length === 1 && a.state.inputs[0].label === 'Mic' && b.state.outputs.length === 2, JSON.stringify([a.state.inputs, b.state.outputs]));
  a.tell({ t: 'start-send', session: 1, device: '' });
  for (let k = 0; k < 60 && !(a.state.sending && b.state.receiving); k++) await sleep(50);
  check('connected', a.state.sending && b.state.receiving && b.state.into === 'TwinDesk-Microphone-output', `${a.state.sending}, into ${b.state.into} ${a.state.error}${b.state.error}`);
  let v = voice(a, 'room', 300, 0.3, 8);
  await sleep(2500);
  const said = await record(b, 'twindesk_mic_source', 2500), loud = tone(said, 300);
  check('a voice there', loud > 0.03 && loud < 0.6, loud.toFixed(3));
  check('and not on the speakers', tone(await record(b, 'spk.monitor', 300), 300) < 1e-4, 'quiet');
  v.kill();
  v = voice(a, 'spk', 0, 0.3, 14);
  await sleep(6000); // it learns the room
  const [raw, echo] = await Promise.all([record(a, 'mic', 3000), record(b, 'twindesk_mic_source', 3000)]);
  const was = rms(raw), is = rms(echo);
  check('what the speakers play is taken out', is < was / 10, `${was.toFixed(3)} in the room, ${is.toFixed(4)} there (${(20 * Math.log10(is / was)).toFixed(0)} dB)`);
  const w = voice(a, 'room', 300, 0.3, 5);
  await sleep(1500);
  const both = await record(b, 'twindesk_mic_source', 2500);
  check('a voice over it', tone(both, 300) > 0.02, tone(both, 300).toFixed(3));
  w.kill(); v.kill();
  b.tell({ t: 'devices', input: '', output: 'spk', virtual: 'TwinDesk Microphone' });
  await sleep(200);
  check('another output', b.state.into === 'Speakers', b.state.into);
  a.tell({ t: 'stop-send' }); b.tell({ t: 'stop-recv' });
  await sleep(200);
  check('off', !a.state.sending && !b.state.receiving, JSON.stringify([a.state.sending, b.state.receiving]));
  a.tell({ t: 'start-send', session: 2, device: 'nothing' });
  await sleep(200);
  check('one that isn’t there', /isn’t there/.test(a.state.error), a.state.error);
  process.exit(bad ? 1 : 0);
})();
