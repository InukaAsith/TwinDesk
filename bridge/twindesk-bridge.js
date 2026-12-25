#!/usr/bin/env node
// TwinDesk — GPL-3.0, see LICENSE.
// Phone bridge (docs/phone-bridge.md): reach this computer from a phone that is on another phone's
// Wi-Fi, through the phone on this computer's USB cable.
//
//   computer ──USB cable (USB tethering)── phone A ──Wi-Fi── phone B (TwinDesk)
//
// Phones find a computer by its UDP beacons and connect to it; neither crosses phone A, so phone B
// never sees this computer. This starts a small helper on phone A over adb (bridge/src, run with
// app_process as adb's shell user: nothing installed, no root) that sends this computer's beacon on
// phone A's Wi-Fi and forwards this computer's TCP ports there. Phone B then sees this computer at
// phone A's address and connects as on any network: same pairing, TLS with the pinned certificate,
// every feature. Phone A only copies bytes it can't read.
//
// Here: the adb device (one on a USB cable, or --serial), this computer's address on phone A's
// cable network, TwinDesk's beacon (a probe to 127.0.0.1) and the TCP ports TwinDesk listens on (ss).
// The helper gets them on its stdin and again whenever they change; it stops when this does.
//
//   node bridge/twindesk-bridge.js [--serial <adb serial>] [--via auto|adb] [--adb <path>] [--jar <path>]
// --via adb: through adb reverse even when USB tethering is on (a cable with USB debugging only).
// Needs: USB debugging on phone A, adb, Node 16+. Build the helper once with bridge/build.sh.
'use strict';

const { spawn, execFile } = require('child_process');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DISCOVERY_PORT = 47801;
const PROTOCOL_VERSION = 1;
const REMOTE_JAR = '/data/local/tmp/twindesk-bridge.jar';
const CLASS = 'com.twindesk.bridge.Bridge';
const POLL_MS = 3000;
const RETRY_MS = 3000;

const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---- pure helpers (shared/test/phone-bridge.test.js) ----

const ipToInt = (ip) => ip.split('.').reduce((n, o) => ((n << 8) | Number(o)) >>> 0, 0);
const maskOf = (prefix) => (prefix <= 0 ? 0 : (~0 << (32 - Math.min(32, prefix))) >>> 0);
const sameNet = (a, b, prefix) => ((ipToInt(a) ^ ipToInt(b)) & maskOf(prefix)) === 0;

// `ip -4 -o addr show` → [{iface, address, prefix}]
function parsePhoneAddrs(text) {
  const out = [];
  for (const line of String(text).split('\n')) {
    const m = /^\d+:\s+(\S+?)(?:@\S+)?\s+inet\s+(\d+\.\d+\.\d+\.\d+)\/(\d+)/.exec(line.trim());
    if (m && m[2] !== '127.0.0.1') out.push({ iface: m[1], address: m[2], prefix: Number(m[3]) });
  }
  return out;
}

// This computer's address on phone A's cable network: one of ours inside one of phone A's networks,
// a USB one (rndis0, ncm0, usb0…) first. Phone A's Wi-Fi that this computer is on too doesn't count
// as the cable, but still works (the computer is then reachable there directly). null: no tethering.
const USB_IFACE = /^(rndis|r?ncm|usb|eth)\d*/;
function pickTarget(phoneAddrs, ours) {
  const hits = [];
  for (const p of phoneAddrs) {
    for (const o of ours) if (sameNet(p.address, o, p.prefix)) hits.push({ iface: p.iface, address: o });
  }
  hits.sort((a, b) => Number(!USB_IFACE.test(a.iface)) - Number(!USB_IFACE.test(b.iface)));
  return hits[0] || null;
}

// `ss -ltnpH` → the TCP ports a process named proc listens on, on every address (0.0.0.0, *, [::]).
function parseListenPorts(text, proc = /twindesk|electron/i) {
  const out = new Set();
  for (const line of String(text).split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 5 || !proc.test(line)) continue;
    const m = /^(0\.0\.0\.0|\*|\[::\]|::):(\d+)$/.exec(f[3]);
    if (m) out.add(Number(m[2]));
  }
  return [...out].sort((a, b) => a - b);
}

// What the helper forwards: every port to this computer's cable address, or, without one, to phone A's
// 127.0.0.1 port that adb reverse gave it (reverse: port → that port; a port without one yet waits).
function forwards(ports, target, reverse = new Map()) {
  if (target) return ports.map((p) => [p, target, p]);
  return ports.filter((p) => reverse.has(p)).map((p) => [p, '127.0.0.1', reverse.get(p)]);
}

// ---- this computer ----

function ourAddrs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  return out;
}

// TwinDesk's beacon, as it sends it: a probe to its discovery port here.
function beacon() {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    let open = true;
    const done = (v) => { if (!open) return; open = false; clearTimeout(t); clearTimeout(again); try { s.close(); } catch (_) { /* closed */ } resolve(v); };
    let again = null;
    const t = setTimeout(() => done(null), 1500);
    s.on('error', () => done(null));
    s.on('message', (b) => {
      try {
        const m = JSON.parse(b.toString('utf8'));
        if (m && m.t === 'beacon') done(b.toString('utf8'));
      } catch (_) { /* not ours */ }
    });
    s.bind(0, '127.0.0.1', () => {
      const probe = Buffer.from(JSON.stringify({ t: 'probe', v: PROTOCOL_VERSION, id: 'twindesk-bridge' }));
      const send = () => { if (open) s.send(probe, DISCOVERY_PORT, '127.0.0.1', () => {}); };
      send();
      again = setTimeout(send, 500); // UDP may drop one
    });
  });
}

const run = (file, args, opts = {}) => new Promise((resolve) => {
  execFile(file, args, { timeout: 20000, maxBuffer: 4 << 20, ...opts }, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
});

async function listenPorts() {
  const r = await run('ss', ['-ltnpH']);
  return parseListenPorts(r.stdout);
}

// ---- adb ----

function findAdb() {
  const c = [arg('adb'), process.env.ADB, process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools/adb'),
    path.join(os.homedir(), 'Android/Sdk/platform-tools/adb')].filter(Boolean);
  for (const p of c) if (fs.existsSync(p)) return p;
  return 'adb'; // on PATH
}
const ADB = findAdb();
const adb = (serial, ...a) => run(ADB, serial ? ['-s', serial, ...a] : a);

// The phone: --serial, else the one on a USB cable (a wireless serial has a ':').
async function pickDevice() {
  const want = arg('serial');
  const r = await adb(null, 'devices');
  const list = r.stdout.split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((f) => f[1] === 'device').map((f) => f[0]);
  if (want) return list.includes(want) ? want : null;
  const usb = list.filter((s) => !s.includes(':') && !s.startsWith('emulator-'));
  return usb.length === 1 ? usb[0] : null;
}

async function pushJar(serial, jar) {
  const md5 = crypto.createHash('md5').update(fs.readFileSync(jar)).digest('hex');
  const r = await adb(serial, 'shell', `md5sum ${REMOTE_JAR} 2>/dev/null`);
  if (r.stdout.startsWith(md5)) return true;
  const p = await adb(serial, 'push', jar, REMOTE_JAR);
  if (p.err) { log('push failed:', p.stderr.trim() || p.err.message); return false; }
  return true;
}

async function phoneAddrs(serial) {
  const r = await adb(serial, 'shell', 'ip -4 -o addr show');
  return parsePhoneAddrs(r.stdout);
}

// ---- the session with the helper ----

async function session(serial, jar) {
  if (!(await pushJar(serial, jar))) return;
  const via = arg('via', 'auto'); // auto: the cable network when there is one; adb: always adb reverse
  const findTarget = async () => (via === 'adb' ? null : pickTarget(await phoneAddrs(serial), ourAddrs()));
  let target = await findTarget();
  log(`phone ${serial}: ` + (target ? `this computer is ${target.address} on its ${target.iface}` : 'no cable network (USB tethering off): through adb reverse'));
  const child = spawn(ADB, ['-s', serial, 'shell', '-T', `CLASSPATH=${REMOTE_JAR} app_process / ${CLASS}`], { stdio: ['pipe', 'pipe', 'pipe'] });
  let alive = true;
  const send = (o) => { if (alive) child.stdin.write(JSON.stringify(o) + '\n'); };
  const lines = (s, tag) => { let buf = ''; s.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) log(tag + l); } }); };
  lines(child.stdout, 'phone: ');
  lines(child.stderr, 'phone (err): ');
  child.stdin.on('error', () => {});

  let lastBeacon = '';
  let lastFwd = '';
  const reversed = new Map(); // this computer's port → phone A's 127.0.0.1 port (adb reverse tcp:0)
  const unreverse = async () => { for (const rp of reversed.values()) await adb(serial, 'reverse', '--remove', `tcp:${rp}`); reversed.clear(); };
  cleanups.add(unreverse);
  let n = 0;
  const tick = async () => {
    if (!alive) return;
    if (++n % 4 === 0) target = await findTarget(); // tethering switched on/off
    const b = await beacon();
    if (!b) { if (lastBeacon !== 'none') log('TwinDesk is not answering on this computer (not running?)'); lastBeacon = 'none'; } else if (b !== lastBeacon) { send({ beacon: b }); lastBeacon = b; }
    const ports = b ? await listenPorts() : [];
    if (!target) { // adb reverse for each port: phone A picks a free one of its own (tcp:0) and says which
      for (const p of ports) {
        if (reversed.has(p)) continue;
        const r = await adb(serial, 'reverse', 'tcp:0', `tcp:${p}`);
        const rp = Number(r.stdout.trim());
        if (rp > 0 && rp < 65536) reversed.set(p, rp); else log(`adb reverse for ${p} failed:`, (r.stderr || r.stdout).trim());
      }
    }
    const fwd = forwards(ports, target && target.address, reversed);
    const key = JSON.stringify(fwd);
    if (key !== lastFwd) { send({ fwd }); lastFwd = key; log('ports:', ports.join(', ') || 'none'); }
  };
  const timer = setInterval(() => tick().catch((e) => log('poll:', e.message)), POLL_MS);
  tick().catch((e) => log('poll:', e.message));
  await new Promise((resolve) => child.on('exit', (code) => { alive = false; clearInterval(timer); log(`helper ended (${code})`); resolve(); }));
  await unreverse();
  cleanups.delete(unreverse);
}

async function main() {
  const jar = path.resolve(arg('jar', path.join(__dirname, 'twindesk-bridge.jar')));
  if (!fs.existsSync(jar)) { console.error(`No helper at ${jar}: build it with bridge/build.sh`); process.exit(1); }
  log('adb:', ADB);
  let waiting = '';
  for (;;) {
    const serial = await pickDevice();
    if (!serial) {
      const why = arg('serial') ? `waiting for ${arg('serial')}` : 'waiting for one phone on a USB cable with USB debugging';
      if (waiting !== why) log(why);
      waiting = why;
    } else {
      waiting = '';
      await session(serial, jar);
    }
    await new Promise((r) => setTimeout(r, RETRY_MS));
  }
}

// Stopped: phone A's adb reverse ports go (the helper stops by itself when adb shell ends: its stdin closes).
const cleanups = new Set();
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    await Promise.all([...cleanups].map((f) => f().catch(() => {})));
    process.exit(0);
  });
}

if (require.main === module) main();
module.exports = { parsePhoneAddrs, pickTarget, parseListenPorts, forwards, sameNet };
