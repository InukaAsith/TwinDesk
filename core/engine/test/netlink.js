// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// netlink.cpp against shared/netlink.js: sessions that go between Bluetooth and Wi-Fi, networks that come up or don't,
// files that wait, people who give up. What's sent, shown and asked of the radios has to be the same.
// node netlink.js <program> [scripts] [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const path = require('path');
const [program, count, seedArg] = process.argv.slice(2);
const dice = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

class Side {
  constructor(cmd, args) {
    this.p = cp.spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] }); this.err = ''; this.got = []; this.wait = null;
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('exit', (c) => { this.gone = true; this.wait?.(); ok(c); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => { this.got.push(l); if (this.got.length === this.want) this.wait?.(); });
  }
  async run(ops) {
    this.got = []; this.want = ops.length;
    const all = new Promise((ok) => { this.wait = ok; });
    this.p.stdin.write(ops.map((o) => `${JSON.stringify(o)}\n`).join(''));
    if (!this.gone) await all;
    if (this.got.length < ops.length) throw new Error(`it ended at ${JSON.stringify(ops[this.got.length])}: ${this.err.slice(0, 3000)}`);
    const names = []; // of networks made here: made up by each
    return this.got.map((l) => JSON.parse(l.replace(/DIRECT-TD-[0-9a-f]{6}/g, (n) => { if (!names.includes(n)) names.push(n); return `<net ${names.indexOf(n)}>`; }).replace(/"([0-9a-f]{24}|[A-Za-z0-9]{16})"/g, '"<pass>"')));
  }
}

let odd = 0;
function script(seed) {
  const r = dice(seed), pick = (l) => l[Math.floor(r() * l.length)], yes = (p) => r() < p, whys = ['files', 'screen', 'hotspot', 'sound'];
  const peer = pick(['android', 'android', 'mac', 'win', 'linux', 'linux', 'ios']), role = pick(['guest', 'host']), who = { deviceId: 'd1', os: peer, role };
  const ble = { ...who, transport: 'ble', address: '' }, lan = { ...who, transport: 'ip', address: '192.168.1.20' }, group = { ...who, transport: 'ip', address: pick(['192.168.49.1', '10.42.0.1', '172.20.10.3']) };
  const IF = [{ name: 'eth0', address: '192.168.1.9' }, { name: 'wlan0', address: '10.42.0.1' }, { name: 'tailscale0', address: '100.70.1.1' }, { name: 'en9', address: '100.127.0.1' }, { name: 'lo', address: '127.0.0.1', internal: true }, { name: 'Docker0', address: '172.17.0.1' }, { name: 'eth1', address: '169.254.3.3' }, { name: 'Local Area Connection* 3', address: '192.168.7.7' }, { name: 'eth5', address: '100.63.0.1' }];
  const ifaces = () => IF.filter(() => yes(0.3));
  const ops = [{ op: 'start', cfg: { os: pick(['linux', 'win', 'mac']), host: yes(0.7), join: yes(0.85), band5: yes(0.8), fallback: yes(0.5), cable: false, current: yes(0.5) ? ble : lan, ifaces: [IF[0]] } }, { op: 'started' }];
  const capsOf = () => ({ op: 'msg', m: { t: 'net.caps', host: yes(0.6), join: yes(0.8), hotspot: false } });
  ops.push(capsOf());
  const to = (current) => { ops.push({ op: 'cfg', cfg: { current } }); return { op: 'transport' }; };
  const file = () => ({ op: 'hold', m: pick([{ t: 'file.offer', id: odd++ }, { t: 'file.offer', id: odd++ }, { t: 'file.accept', id: 1 }, { t: 'drag.start', id: 2 }, { t: 'file.chunk', id: 3 }, { t: 'clip', id: 4 }]) });
  for (let n = 0; n < 40; n++) {
    const k = r();
    if (k < 0.17) ops.push({ op: 'radio', k: Math.floor(r() * 5), error: yes(0.35) ? pick(['no adapter', 'refused']) : '' });
    else if (k < 0.27) ops.push({ op: 'forward', ms: pick([900, 1500, 6000, 16000, 25000, 61000, 95000, 190000, 610000]) });
    else if (k < 0.4) ops.push(to(pick([ble, ble, lan, group, group])));
    else if (k < 0.5) ops.push({ op: 'need', why: pick(whys), idle: pick([0, 0, 20000]) });
    else if (k < 0.55) ops.push({ op: 'release', why: pick(whys) });
    else if (k < 0.63) ops.push(file());
    else if (k < 0.66) ops.push(capsOf());
    else if (k < 0.72) ops.push({ op: 'msg', m: { t: 'net.need', why: pick(['files', 'screen', undefined, 'w'.repeat(30), 5]), keep: yes(0.2) || undefined } });
    else if (k < 0.78) ops.push({ op: 'msg', m: { t: 'net.join', ...pick([{ ssid: 'Peer net', pass: 'peerpass' }, { ssid: 'Peer net', pass: 'peerpass' }, { ssid: 'n'.repeat(40), pass: 'p'.repeat(80) }, { error: 'busy' }, { error: 'busy', retry: true }, { ssid: 5, pass: 'x' }]) } });
    else if (k < 0.82) ops.push({ op: 'msg', m: { t: 'net.joined', ...pick([{ ok: true }, { ok: false, error: 'wrong password' }, { ok: false, error: 'e'.repeat(300) }, { ok: false }, { ok: false, error: 'x', retry: true }]) } });
    else if (k < 0.86) ops.push({ op: 'msg', m: { t: 'net.release', ...pick([{ why: 'files' }, { why: 'screen' }, { why: 'w'.repeat(20) }, { all: true, why: '' }, {}]) } });
    else if (k < 0.88) ops.push({ op: 'msg', m: { t: 'net.lan' } });
    else if (k < 0.9) ops.push({ op: 'cfg', cfg: pick([{ cable: yes(0.4) }, { host: yes(0.7) }, { join: yes(0.8) }, { fallback: yes(0.7) }]) }, { op: 'caps' });
    else if (k < 0.93) ops.push({ op: 'cfg', cfg: { ifaces: ifaces() } }, { op: 'forward', ms: 7000 });
    else if (k < 0.95) ops.push({ op: 'spot', ssid: 'Phone', pass: 'phonepass' });
    else if (k < 0.96) ops.push({ op: 'touch', why: 'files' }, { op: 'msg', m: { t: 'file.chunk' } });
    else if (k < 0.97) ops.push({ op: 'cancel' });
    else if (k < 0.98) ops.push({ op: 'drop' });
    else ops.push({ op: 'cfg', cfg: { current: null } }, { op: 'ended' }, { op: 'cfg', cfg: { current: pick([ble, ble, lan]) } }, { op: 'started' }, capsOf());
  }
  return JSON.parse(JSON.stringify(ops));
}

(async () => {
  const n = Number(count) || 1500, seed = Number(seedArg) || Math.floor(Date.now() / 1000) % 1000000, seen = new Set();
  let next = 0, steps = 0, told = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    const js = new Side(process.execPath, [path.join(__dirname, 'netwifi.js')]), c = new Side(program, []);
    while (next < n) {
      const at = seed + next++, ops = script(at), [a, b] = await Promise.all([js.run(ops), c.run(ops)]);
      a.forEach((want, i) => { try { assert.deepStrictEqual(b[i], want); } catch (e) { console.log(`FAIL netlink: seed ${at}, step ${i}: ${JSON.stringify(ops.slice(Math.max(0, i - 4), i + 1))}\n${e.message.slice(0, 3000)}`); process.exit(1); } seen.add(want[1].state); for (const l of want[0]) seen.add(l[0] === 'log' ? l[1].replace(/<.*?>|\(.*\)|:.*/g, '') : l[0]); told += want[0].length; });
      steps += a.length;
    }
    c.p.stdin.end(); assert.strictEqual(await c.exit, 0, c.err.slice(0, 3000)); js.p.kill();
  }));
  for (const s of ['idle', 'asking', 'hosting', 'joining', 'joined', 'hotspot', 'failed', 'later', 'dropped', 'spot']) assert(seen.has(s) || n < 200, `never seen: ${s}`);
  console.log(`netlink: ${n} scripts from seed ${seed}, ${steps} steps and ${told} things told the same, ${seen.size} kinds of them`);
  process.exit(0);
})().catch((e) => { console.log('FAIL netlink:', e.stack); process.exit(1); });
