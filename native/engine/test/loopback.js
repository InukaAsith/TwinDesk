// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's linux/loopback.js against loopback.cpp: a made-up sound server answers both, and what each asks of pactl is compared,
// word by word. Then, where there's a real PulseAudio (Linux), what the C++ one leaves of it. node loopback.js <loopback-test> [seed] [scripts]
'use strict';

const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter, once } = require('events');
const [program, seed0 = Date.now() % 1e6, count = 400] = process.argv.slice(2);
const FILE = path.join(__dirname, '../../../linux/loopback.js');

function today() { // the module, with pactl and its subscribe behind hooks
  let out = [], asked = new Map(), n = 0, sub = null, m = null;
  const say = (...x) => out.push(JSON.stringify(x));
  const real = { execFile: cp.execFile, spawn: cp.spawn };
  return {
    async op(o) {
      out = [];
      cp.execFile = (cmd, args, a, b) => { const done = b || a; say('pactl', ++n, args); asked.set(n, done); };
      cp.spawn = () => { say('subscribe'); sub = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill() { say('unsubscribe'); sub = null; } }); return sub; };
      const log = console.log;
      console.log = (...x) => say('log', x.join(' '));
      if (o.op === 'new') { delete require.cache[FILE]; m = require(FILE); asked = new Map(); n = 0; sub = null; m.usePids(() => o.pids); }
      else if (o.op === 'answer') { const d = asked.get(o.n); asked.delete(o.n); if (d) d(o.ok ? null : new Error(o.text), o.ok ? o.text : '', o.ok ? '' : o.text); }
      else if (o.op === 'acquire') m.acquire().then((l) => say('acquired', true, l), (e) => say('acquired', false, e.message));
      else if (o.op === 'release') m.release();
      else if (o.op === 'mute') m.setMute(o.on);
      else if (o.op === 'line') { if (sub) sub.stdout.emit('data', `${o.l}\n`); }
      else if (o.op === 'shutdown') m.shutdown();
      await new Promise((ok) => setImmediate(ok));
      console.log = log;
      Object.assign(cp, real);
      return out;
    },
  };
}

function native() {
  const p = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  let got = [], done = null, rest = '';
  p.stdout.on('data', (d) => {
    const l = (rest + d).split('\n');
    rest = l.pop();
    for (const x of l) if (x === '["done"]') { const g = got; got = []; done(g); } else got.push(x);
  });
  p.on('exit', (c, s) => { if (c || s) { console.error(`C++ ended with ${c} ${s}`); process.exit(1); } });
  return { op: (o) => new Promise((ok) => { done = ok; p.stdin.write(`${JSON.stringify(o)}\n`); }), end: () => p.stdin.end() };
}

async function script(seed, a, b, kinds) {
  let x = seed * 2654435761 >>> 0 || 1;
  const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const pick = (...l) => l[Math.floor(r() * l.length)], yes = (p = 0.5) => r() < p;
  const input = () => [`Sink Input #${pick(7, 8, 9, 12, '')}`, '\tDriver: PipeWire', ...(yes(0.8) ? [`\tOwner Module: ${pick('n/a', 41, 42, 43, 536870912)}`] : []), '\tProperties:',
    ...(yes(0.9) ? [`\t\tapplication.process.id = "${pick(100, 101, 555, 0, 'x')}"`] : []), `\t\t${pick('node.name', 'media.name', 'application.name', 'module-stream-restore.id', 'other')} = "${pick('Firefox', 'loopback-41 output', 'My LoopBack', 'sink-input-by-media:x')}"`,
    ...(yes(0.2) ? ['\t\tapplication.process.id = "999"'] : [])].join('\n');
  const inputs = () => (yes(0.1) ? '' : Array.from({ length: Math.floor(r() * 4) }, input).join('\n\n'));
  const answer = (args) => {
    const t = args.join(' '), ok = yes(0.93);
    if (!ok) return { ok, text: pick('Failure: No such entity', 'Connection refused') };
    if (t === 'get-default-sink') return { ok: yes(0.8), text: pick('spk', 'spk', 'hdmi', 'twindesk_cap', '') };
    if (t === 'info') return { ok, text: pick('Server Name: x\nDefault Sink: spk  \nDefault Source: y', 'Default Sink:  usb audio', 'nothing') };
    if (t === 'list short modules') return { ok, text: pick('', '1\tmodule-x\t\n5\tmodule-null-sink\tsink_name=twindesk_cap x\n6\tmodule-remap-source\tmaster=twindesk_cap.monitor source_name=twindesk_sound\n7\tmodule-loopback\tsource=twindesk_cap.monitor sink=spk') };
    if (t === 'list sink-inputs') return { ok, text: inputs().trim() };
    if (args[0] === 'load-module') return { ok, text: String(pick(41, 42, 43)) };
    return { ok, text: '' };
  };
  const open = new Map();
  async function both(o) {
    const [p, q] = [await a.op(o), await b.op(o)];
    if (p.join('\n') !== q.join('\n')) { console.error(`FAIL loopback: script ${seed} at ${JSON.stringify(o)}\n  JavaScript: ${p.join(' ')}\n  C++:        ${q.join(' ')}`); process.exit(1); }
    for (const l of p) { const m = JSON.parse(l); kinds[m[0]] = (kinds[m[0]] || 0) + 1; if (m[0] === 'pactl') open.set(m[1], m[2]); }
  }
  const one = async () => { const k = pick(...open.keys()), args = open.get(k); open.delete(k); await both({ op: 'answer', n: k, ...answer(args) }); };
  await both({ op: 'new', pids: [100, 101] });
  let users = 0;
  for (let k = 0; k < 40; k++) {
    // Coming and going only when nothing is under way: today's leaves its modules behind there (checked below).
    if (yes(0.35)) { while (open.size) await one(); const on = yes(0.6); users += on ? 1 : -1; await both({ op: on ? 'acquire' : 'release' }); if (on) while (open.size && yes(0.9)) await one(); }
    else if (open.size && yes(0.7)) await one();
    else if (yes(0.5)) await both({ op: 'line', l: pick("Event 'new' on sink-input #7", "Event 'new' on sink-input #12", "Event 'change' on server #4294967295", "Event 'change' on sink #1", "Event 'remove' on sink-input #7") });
    else await both({ op: 'mute', on: yes() });
  }
  while (open.size) await one();
  await both({ op: 'shutdown' });
}

// A last release while it still loads: all of it gone again (today's leaves some).
async function early(b) {
  for (let at = 0; at < 12; at++) {
    const mods = new Map(), open = [];
    let n = 40, def = 'spk';
    const op = async (o) => { for (const l of await b.op(o)) { const m = JSON.parse(l); if (m[0] === 'pactl') open.push(m); } };
    const one = async () => {
      const [, k, a] = open.shift();
      let text = '';
      if (a[0] === 'get-default-sink') text = def;
      if (a[0] === 'set-default-sink') def = a[1];
      if (a[0] === 'load-module') mods.set(text = String(++n), a[1]);
      if (a[0] === 'unload-module') mods.delete(a[1]);
      await op({ op: 'answer', n: k, ok: true, text });
    };
    await op({ op: 'new', pids: [] });
    await op({ op: 'acquire' });
    for (let k = 0; k < at && open.length; k++) await one();
    await op({ op: 'release' });
    if (at % 2) { if (open.length) await one(); await op({ op: 'acquire' }); }
    while (open.length) await one();
    const want = at % 2 ? 3 : 0;
    if (mods.size !== want || def !== (want ? 'twindesk_cap' : 'spk')) { console.error(`FAIL loopback: let go after ${at} answers: ${JSON.stringify([...mods])}, default ${def}`); process.exit(1); }
  }
}

async function real() {
  if (process.platform !== 'linux' || cp.spawnSync('pulseaudio', ['--version']).error) return 'no PulseAudio here: not tried on a real one';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdloopback-')), socket = path.join(tmp, 's'), env = { ...process.env, PULSE_SERVER: `unix:${socket}`, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/none', PULSE_RUNTIME_PATH: path.join(tmp, 'r'), HOME: tmp, LANG: 'de_DE.UTF-8' };
  const server = cp.spawn('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '-L', `module-native-protocol-unix socket=${socket} auth-anonymous=1`, '-L', 'module-null-sink sink_name=spk', '-L', 'module-null-sink sink_name=hdmi'], { env, stdio: 'ignore' });
  const kids = [server];
  process.on('exit', () => { for (const k of kids) k.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
  const pactl = (...a) => cp.execFileSync('pactl', a, { env: { ...env, LC_ALL: 'C' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const until = async (what, f) => { for (let k = 0; ; k++) { let v; try { v = f(); } catch (_) { v = false; } if (v) return; if (k > 60) throw new Error(`real PulseAudio: ${what}\n${pactl('list', 'short', 'sink-inputs')}\n${pactl('list', 'short', 'modules')}`); await new Promise((ok) => setTimeout(ok, 50)); } };
  await until('it starts', () => (pactl('set-default-sink', 'spk'), true));
  const play = () => { const p = cp.spawn('pacat', ['--raw', '/dev/zero'], { env, stdio: 'ignore' }); kids.push(p); return p; };
  const sinks = () => Object.fromEntries(pactl('list', 'short', 'sinks').split('\n').map((l) => l.split('\t')).map((l) => [l[0], l[1]]));
  const on = (p) => { const b = pactl('list', 'sink-inputs').split(/\n(?=Sink Input #)/).find((x) => x.includes(`application.process.id = "${p.pid}"`)); return b && sinks()[/Sink: (\d+)/.exec(b)[1]]; };
  const app1 = play(), own = play(), t = cp.spawn(program, ['real', String(own.pid)], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  kids.push(t);
  const said = once(t.stdout, 'data');
  await until('both play', () => on(app1) === 'spk' && on(own) === 'spk');
  t.stdin.write('acquire\n');
  if (!String((await said)[0]).includes('["acquired",true,"TwinDesk-Sound"]')) throw new Error('real PulseAudio: no source');
  await until('the app goes into ours, our own stays', () => on(app1) === 'twindesk_cap' && on(own) === 'spk' && pactl('get-default-sink') === 'twindesk_cap');
  const app2 = play();
  await until('a new one too', () => on(app2) === 'twindesk_cap');
  t.stdin.write('mute\n');
  await until('muted', () => !pactl('list', 'short', 'modules').includes('module-loopback'));
  t.stdin.write('unmute\n');
  await until('heard again', () => /module-loopback.*sink=spk/.test(pactl('list', 'short', 'modules')));
  pactl('set-default-sink', 'hdmi');
  await until('another output', () => /module-loopback.*sink=hdmi/.test(pactl('list', 'short', 'modules')) && on(own) === 'hdmi' && pactl('get-default-sink') === 'twindesk_cap');
  t.stdin.write('release\n');
  await until('all as before', () => on(app1) === 'hdmi' && on(app2) === 'hdmi' && pactl('get-default-sink') === 'hdmi' && !/twindesk/.test(pactl('list', 'short', 'modules')));
  t.stdin.write('acquire\n');
  await until('again', () => on(app1) === 'twindesk_cap');
  t.stdin.end();
  await until('the app quits', () => pactl('get-default-sink') === 'hdmi' && !/twindesk/.test(pactl('list', 'short', 'modules')) && on(app1) === 'hdmi');
  return 'and on a real PulseAudio, in German';
}

(async () => {
  const b = native(), kinds = {};
  for (let k = 0; k < Number(count); k++) await script(Number(seed0) + k, today(), b, kinds);
  await early(b);
  b.end();
  const how = await real();
  console.log(`loopback: ${count} random scripts from seed ${seed0} the same: ${JSON.stringify(kinds)}; ${how}`);
  process.exit(0);
})().catch((e) => { console.error(`FAIL loopback: ${e.stack}`); process.exit(1); });
