// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ adb against today's {linux,windows,mac}/adb.js and shared/{adbtrack,adbmdns,adbqr}.js: where it's found, the same commands to
// the same stand-in for adb, what comes back, the server's feed of devices, mDNS packets (broken ones too) and the QR code's pairing.
// node adb.js <program> [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const [bin, seed = '1'] = process.argv.slice(2);
let s = Number(seed) >>> 0;
const any = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const chance = (p) => any() < p, n = (k) => Math.floor(any() * k), pick = (l) => l[n(l.length)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the stand-in: what it says for some arguments is in files by those arguments' checksum ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adb-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const FAKE = path.join(dir, 'adb');
fs.writeFileSync(FAKE, `#!/bin/sh
k=$(printf '%s|' "$@" | cksum); k=${dir}/\${k%% *}
[ -e $k.slow ] && exec sleep 3
[ -e $k.echo ] && exec cat
[ -e $k.much ] && exec head -c 9000000 /dev/zero
[ -e $k.out ] || exit 7
if [ -e $k.once ]; then rm $k.once; cat $k.once_err >&2; exit 1; fi
cat $k.out; cat $k.err >&2; exit $(cat $k.code)
`, { mode: 0o755 });
const says = (args, r) => {
  const k = path.join(dir, cp.execFileSync('cksum', { input: args.map((a) => a + '|').join('') }).toString().split(' ')[0]);
  for (const [f, v] of Object.entries(r)) fs.writeFileSync(`${k}.${f}`, String(v));
};

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let next = 0, rest = '';
const waits = new Map();
child.stdout.on('data', (d) => {
  rest += d;
  for (let e; (e = rest.indexOf('\n')) >= 0; rest = rest.slice(e + 1)) { const m = JSON.parse(rest.slice(0, e)); const fn = waits.get(m.id); if (fn) fn(m.r); }
});
child.on('exit', (c, sig) => { if (c || sig) { console.error(`the program ended: ${c} ${sig}`); process.exit(1); } });
const cpp = (op, m = {}, fn) => new Promise((done) => {
  const id = ++next;
  waits.set(id, fn || ((r) => { waits.delete(id); done(r); }));
  child.stdin.write(JSON.stringify({ op, id, ...m }) + '\n');
});
const plain = (x) => JSON.parse(JSON.stringify(x));
let count = 0;
const same = (js, ours, what) => {
  count++;
  try { assert.deepStrictEqual(ours, js); } catch {
    console.error(`${what}\n js  ${JSON.stringify(js).slice(0, 1500)}\n cpp ${JSON.stringify(ours).slice(0, 1500)}`);
    process.exit(1);
  }
};

// ---- today's modules, with their system made up where it says so ----
const Module = require('module'), load = Module._load;
let there = null, version = {}; // for find: the files there are
Module._load = function (name, parent, ...a) {
  const from = (parent && parent.filename) || '';
  if (/[\\/](linux|windows|mac)[\\/]adb\.js$/.test(from)) {
    if (name === 'path') return /[\\/]windows[\\/]/.test(from) ? path.win32 : path.posix;
    if (name === 'fs') return { constants: fs.constants, existsSync: (p) => (there ? there.has(p) : fs.existsSync(p)), accessSync: (p) => { if (!(there ? there.has(p) : fs.existsSync(p))) throw new Error('no'); } };
    if (name === 'os') return { homedir: () => '/home/me' };
    if (name === 'child_process') return { ...cp, execFileSync: (p) => { if (version[p] === undefined) throw new Error('no'); return Buffer.from(version[p]); } };
  }
  return load.call(this, name, parent, ...a);
};

(async () => {
  // Where adb is.
  const mods = {};
  for (const sys of ['linux', 'windows', 'mac']) mods[sys] = require(path.join(ROOT, sys, 'adb.js')).Adb;
  const { parse } = require(path.join(ROOT, 'shared/adbtrack.js'));
  const envWas = { ...process.env };
  const NAMES = ['ADB', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'LOCALAPPDATA', 'PATH'];
  const finds = [];
  for (let k = 0; k < 1500; k++) {
    const sys = pick(['linux', 'windows', 'mac']), win = sys === 'windows', P = win ? path.win32 : path.posix, exe = win ? 'adb.exe' : 'adb';
    const app = path.join(ROOT, sys), rootDirs = win ? ['C:\\sdk', 'D:\\Android SDK\\', 'C:/other/sdk', 'C:\\pt\\platform-tools', 'C:\\Platform-Tools'] : ['/opt/sdk', '/opt/sdk/', '/srv/a b', '/x/platform-tools', '/usr/local/bin'];
    const env = {};
    for (const e of NAMES) if (chance(0.5)) env[e] = e === 'PATH' ? Array.from({ length: n(4) }, () => (chance(0.1) ? '' : pick(rootDirs))).join(win ? ';' : ':') : e === 'ADB' ? P.join(pick(rootDirs), exe) : pick(rootDirs);
    const resources = sys === 'mac' && chance(0.5) ? '/App/Resources' : '';
    const may = [...rootDirs.flatMap((d) => [P.join(d, exe), P.join(d, 'platform-tools', exe), P.join(d, 'Android', 'Sdk', 'platform-tools', exe)]), P.join(app, 'vendor', 'adb', exe), P.join(app, 'vendor', 'scrcpy-server'),
      P.join(app, '..', 'mac', 'vendor', 'scrcpy-server'), '/usr/bin/adb', '/usr/lib/android-sdk/platform-tools/adb', '/opt/homebrew/bin/adb', '/usr/local/bin/adb', '/home/me/Android/Sdk/platform-tools/adb', '/home/me/Library/Android/sdk/platform-tools/adb', '/App/Resources/adb/adb', '/App/Resources/scrcpy-server'];
    const few = any();
    there = new Set(may.filter(() => chance(few * 0.4)));
    version = Object.fromEntries(may.filter(() => chance(0.8)).map((p) => [p, pick(['Android Debug Bridge version 1.0.41\nVersion 37.0.0-1\n', 'Version 36.0.2-9', 'Version 38.1.0', 'Version x\nVersion 37.0.1', 'Version 37.0', 'nothing', 'Version 9.99.99', 'Version 370.0.0'])]));
    for (const e of NAMES) delete process.env[e];
    Object.assign(process.env, env);
    process.resourcesPath = resources || undefined;
    const a = new mods[sys]();
    finds.push([{ bin: a.bin || '', server: a.server || '' }, cpp('find', { sys, env, home: '/home/me', app, resources, there: [...there], version }), JSON.stringify({ sys, env, resources, there: [...there], version })]);
    process.env = { ...envWas };
  }
  for (const [js, ours, what] of finds) same(js, await ours, `find ${what}`);
  there = null, version = {};

  // Its commands.
  process.env.ADB = FAKE;
  const feed = net.createServer((c) => c.end('FAIL')).listen(0, '127.0.0.1');
  await new Promise((r) => feed.on('listening', r));
  for (const sys of ['linux', 'windows', 'mac']) {
    const a = new mods[sys]();
    a.track.port = feed.address().port;
    if (sys === 'windows') a.bin = FAKE;
    await cpp('adb', { sys, bin: FAKE, port: feed.address().port });
    const jobs = [];
    const texts = ['Successfully paired to 10.0.0.5:4000 [guid=x]\n', 'successfully PAIRED', 'Failed: Wrong password\n', 'connected to 10.0.0.5:4000\n', 'already connected to 10.0.0.5\r\n', 'failed to connect to 10.0.0.5: No route\n', 'cannot connect, already connected to', '', ' 41234 \n', '70000', 'x1', '0', 'é\xff\n', 'error: closed'];
    const ask = (what, js, ours) => jobs.push(js.then(async (r) => same(plain(r), await ours, `${sys} ${what}`)));
    for (let k = 0; k < 40; k++) {
      const args = ['-s', `p${sys}${k}`, 'shell', pick(['echo "a b"', "x'y", '', 'ls /sdcard; $HOME', 'é'])];
      const r = { out: pick(texts), err: pick(['', '', 'adb: bad\n', 'x']), code: pick([0, 0, 1, 255]) };
      if (chance(0.9)) says(args, r);
      ask(`run ${args}`, a.run(args), cpp('run', { args, ms: 15000 }));
      const at = `10.0.${k}.5`, port = 4000 + k, code = '12345' + n(10);
      says(['pair', `${at}:${port}`, code], { out: pick(texts), err: pick(['', pick(texts)]), code: pick([0, 1]) });
      says(['connect', `${at}:${port}`], { out: pick(texts), err: pick(['', pick(texts)]), code: pick([0, 1]) });
      ask('pair', a.pair(at, port, code), cpp('pair', { address: at, port, code }));
      ask('connect', a.connect(at, port), cpp('connect', { address: at, port }));
      says(['-s', `f${k}`, 'forward', 'tcp:0', 'localabstract:scrcpy_1'], { out: pick(texts), err: pick(['', 'no phone\n']), code: 0 });
      if (k % 8 === 7) await Promise.all(jobs);
      jobs.push(a.forward(`f${k}`, 'scrcpy_1').then((p) => p, (e) => e.message).then(async (p) => {
        const ours = await cpp('forward', { serial: `f${k}`, name: 'scrcpy_1' });
        same(p === 70000 ? 'adb forward failed: ' + (/no phone/.test(ours) ? 'no phone' : '70000') : p, ours, `${sys} forward`); // no port of a computer's
      }));
    }
    says(['devices'], { out: 'List of devices attached\nR5CT\tdevice\nadb-x (2)._adb-tls-connect._tcp\toffline transport\r\n\n10.0.0.5:5555\tunauthorized\n', err: '* daemon started\n', code: 0 });
    ask('devices', a.devices(), cpp('devices'));
    says(['late'], { slow: 1 }); ask('late', a.run(['late'], { timeout: 300 }), cpp('run', { args: ['late'], ms: 300 }));
    says(['say'], { echo: 1 }); ask('say', a.run(['say'], { input: 'é'.repeat(200000) }), cpp('run', { args: ['say'], input: 'é'.repeat(200000), ms: 15000 }));
    if (sys === 'linux') { says(['much'], { much: 1 }); ask('much', a.run(['much']), cpp('run', { args: ['much'], ms: 15000 })); }
    await Promise.all(jobs);
    // The Mac's own network rule: once, its server is started anew.
    says(['connect', '10.9.9.9:1'], { out: 'failed: No route to host\n', err: '', code: 1 });
    for (const x of ['kill-server', 'start-server']) says([x], { out: '', err: '', code: 0 });
    const js = await a.connect('10.9.9.9', 1);
    same(js, await cpp('connect', { address: '10.9.9.9', port: 1 }), `${sys} no route`);
    // Ended while something runs: nothing comes of it, nothing is left.
    cpp('run', { args: ['late'], ms: 15000 });
    await cpp('gone');
  }
  feed.close();
  const gone = await cpp('adb', { sys: 'linux', bin: path.join(dir, 'none'), port: 1 }) && await cpp('run', { args: ['devices'], ms: 1000 });
  same({ code: -1, out: '', err: 'adb is missing' }, gone, 'no adb');

  // What `adb mdns services` says.
  const listed = (text, sys) => text.split(/\r?\n/).map((l) => (sys === 'windows' ? /^(.+?)\s+_adb-tls-(pairing|connect)\._tcp\.?\s+([\d.]+):(\d+)/ : /^(\S+)\s+_adb-tls-(pairing|connect)\._tcp\.?\s+([\d.]+):(\d+)/).exec(l.trim()))
    .filter(Boolean).map((m) => ({ name: m[1], type: m[2], address: m[3], port: Number(m[4]) })).filter((x) => x.port < 65536); // no such port: phone-bridge.js leaves it out later
  for (const sys of ['linux', 'windows']) assert(fs.readFileSync(path.join(ROOT, sys, 'adb.js'), 'utf8').includes(sys === 'windows' ? '/^(.+?)\\s+_adb-tls-(pairing|connect)\\._tcp\\.?\\s+([\\d.]+):(\\d+)/' : '/^(\\S+)\\s+_adb-tls-(pairing|connect)\\._tcp\\.?\\s+([\\d.]+):(\\d+)/'), 'adb.js reads its list another way now');
  for (let k = 0; k < 3000; k++) {
    const sys = pick(['linux', 'windows']);
    const text = Array.from({ length: 1 + n(4) }, () => Array.from({ length: 1 + n(6) }, () => pick(['adb-R5CT', ' ', '\t', '(2)', '_adb-tls-connect._tcp', '_adb-tls-pairing._tcp.', '10.0.0.5:4000', '10.0.0.5', ':', '1.2:3x', ' '])).join(chance(0.7) ? '\t' : '')).join(pick(['\n', '\r\n']));
    same(listed(text, sys), await cpp('listed', { sys, text }), `listed ${JSON.stringify(text)}`);
  }

  // The server's feed.
  const { AdbTrack, request } = require(path.join(ROOT, 'shared/adbtrack.js'));
  const frame = (t) => Buffer.concat([Buffer.from(Buffer.byteLength(t).toString(16).padStart(4, '0')), Buffer.from(t)]);
  await Promise.all(Array.from({ length: 60 }, async (_, k) => {
    const lists = Array.from({ length: n(6) }, () => Array.from({ length: n(3) }, () => pick(['a\tdevice\n', 'b c\toffline\r\n', 'é\tdevice x\n', 'none\n', '\tx\n'])).join(''));
    const bytes = Buffer.concat([Buffer.from(pick(['OKAY', 'OKAY', 'OKAY', 'FAIL', 'OK'])), ...lists.map(frame), Buffer.from(pick(['', 'zz', '0004ab', '-001']))]);
    const cuts = Array.from({ length: n(5) }, () => n(bytes.length)).sort((a, b) => a - b);
    let asked = [], ended = 0;
    const server = net.createServer(async (c) => {
      c.on('error', () => {});
      c.on('close', () => ended++);
      c.once('data', async (d) => {
        asked.push(String(d));
        let at = 0;
        for (const cut of [...cuts, bytes.length]) { c.write(bytes.subarray(at, cut)); at = cut; await wait(3); }
        await wait(20);
        c.end();
      });
    }).listen(0, '127.0.0.1');
    await new Promise((r) => server.on('listening', r));
    const port = server.address().port, js = [], ours = [];
    const t = new AdbTrack({ port });
    t.on('change', (l) => js.push(plain(l)));
    t.ensure(), t.ensure();
    const both = async (k) => { for (let i = 0; i < 400 && ended < k; i++) await wait(50); await wait(150); }; // a slow computer takes its time
    await both(1);
    // One of them at a time in the C++ program: its track is replaced by the next, so each has a program of its own.
    const p = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    let got = '';
    p.stdout.on('data', (d) => { got += d; });
    p.stdin.write(JSON.stringify({ op: 'track', id: 1, port }) + '\n');
    await both(2);
    p.stdin.end();
    await new Promise((r) => p.on('close', r));
    for (const l of got.split('\n').filter(Boolean)) ours.push(JSON.parse(l).r);
    server.close();
    same([js, [String(request('host:track-devices')), String(request('host:track-devices'))]], [ours, asked], `feed ${k} ${JSON.stringify(String(bytes))}`);
  }));

  // mDNS.
  const { watcher } = require(path.join(ROOT, 'shared/adbmdns.js'));
  const name = (x) => Buffer.concat([...x.split('.').map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0])]);
  for (let k = 0; k < 4000; k++) {
    const packets = Array.from({ length: 1 + n(3) }, () => {
      const recs = [], parts = [];
      let at = 12;
      const add = (b) => { parts.push(b); at += b.length; };
      const where = {};
      const nm = (x, off) => { if (where[x] !== undefined && chance(0.5)) return Buffer.from([0xc0 | where[x] >> 8, where[x] & 255]); where[x] = off; return name(x); };
      const qd = chance(0.2) ? 1 : 0;
      if (qd) add(Buffer.concat([name('_adb-tls-connect._tcp.local'), Buffer.from([0, 12, 0, 1])]));
      for (let r = 1 + n(5); r--;) {
        const svc = pick(['_adb-tls-connect._tcp.local', '_adb-tls-pairing._tcp.local', '_http._tcp.local']), inst = `${pick(['adb-x', 'adb y', 'é'])}.${svc}`, host = pick(['phone.local', 'other.local']);
        const kind = pick([12, 33, 33, 1, 1, 16]);
        const head = nm(kind === 12 ? svc : kind === 33 ? inst : host, at), dataAt = at + head.length + 10;
        const data = kind === 12 ? nm(inst, dataAt) : kind === 33 ? Buffer.concat([Buffer.from([0, 0, 0, 0, pick([0, 144]), pick([0, 5, 200])]), nm(host, dataAt + 6)]) : kind === 1 ? Buffer.from([192, 168, 1, n(4)]) : Buffer.from('x=y');
        const h = Buffer.alloc(10);
        h.writeUInt16BE(kind, 0); h.writeUInt16BE(1, 2); h.writeUInt32BE(pick([120, 0, 4500, 0x80000000]), 4); h.writeUInt16BE(chance(0.97) ? data.length : n(30), 8);
        recs.push(1);
        add(Buffer.concat([head, h, data]));
      }
      const head = Buffer.alloc(12);
      head.writeUInt16BE(qd, 4); head.writeUInt16BE(chance(0.95) ? recs.length : n(9), 6);
      let b = Buffer.concat([head, ...parts]);
      if (chance(0.2)) b = b.subarray(0, n(b.length));
      if (chance(0.25)) for (let j = 1 + n(3); j--;) if (b.length) b[n(b.length)] = n(256);
      return [b.toString('hex'), `192.168.1.${n(4)}`];
    });
    watcher.seen.clear();
    for (const [b, from] of packets) watcher._message(Buffer.from(b, 'hex'), from);
    same([...watcher.seen.values()].map((v) => v.service), await cpp('heard', { packets }), `mdns ${JSON.stringify(packets)}`);
  }

  // The QR code, by a clock moved by hand.
  const bytesOf = crypto.randomBytes, D = Date.now, si = global.setInterval, ci = global.clearInterval;
  const { startAdbQr } = require(path.join(ROOT, 'shared/adbqr.js'));
  for (let k = 0; k < 300; k++) {
    const m = { seed: 1 + n(250), ms: pick([1000, 5000, 20000, 200000]), now: { slow: pick([1, 1200, 2000]), ok: chance(0.6), text: pick(['', 'bad\nWrong password', 'x']), phone: { at: 1000000 + n(30000), pairing: chance(0.9) } } };
    let at = 1000000, id = 0;
    const timers = new Map(), said = [];
    const later = (ms, fn, every) => { timers.set(++id, { at: at + ms, fn, every }); return id; };
    crypto.randomBytes = (len) => Buffer.from(Array.from({ length: len }, (_, j) => (m.seed * (j + 1) + len) & 255));
    Date.now = () => at;
    global.setInterval = (fn, ms) => later(ms, fn, ms); global.clearInterval = (x) => timers.delete(x);
    const pass = async (ms) => {
      for (const until = at + ms; ;) {
        let first = null;
        for (const [x, t] of timers) if (t.at <= until && (!first || t.at < first[1].at)) first = [x, t];
        if (!first) { at = until; return; }
        const [x, t] = first;
        at = t.at;
        timers.delete(x);
        if (t.every) timers.set(x, { ...t, at: at + t.every });
        t.fn();
        for (let j = 0; j < 12; j++) await null;
      }
    };
    const q = startAdbQr({
      adb: {
        mdns: () => { said.push('mdns'); const l = [{ name: 'other', type: 'pairing', address: '10.0.0.9', port: 1 }]; if (at >= m.now.phone.at) l.push({ name: q.text.slice(16, 33), type: m.now.phone.pairing ? 'pairing' : 'connect', address: '10.0.0.5', port: 4000 }); return new Promise((r) => later(m.now.slow, () => r(l))); },
        pair: (ip, port, code) => { said.push(['pair', ip, port, code]); return new Promise((r) => later(100, () => r({ ok: m.now.ok, text: m.now.text }))); },
      },
      onPaired: (x) => said.push(['paired', x.address, x.port]), onEnd: (why) => said.push(['end', why]),
    });
    said.push(q.text);
    await pass(m.ms); q.stop(); await pass(5000);
    Date.now = D; global.setInterval = si; global.clearInterval = ci; crypto.randomBytes = bytesOf;
    same(said, await cpp('qr', m), `qr ${JSON.stringify(m)}`);
  }
  child.stdin.end();
  child.on('close', () => { console.log(`adb: ${count} answers the same (seed ${seed})`); process.exit(0); });
})();
