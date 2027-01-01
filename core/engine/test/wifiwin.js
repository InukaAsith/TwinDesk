// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// wifiwin.cpp against windows/wifi.js: networks that come up or don't, Location off, people who give up halfway, Wi-Fi that was off.
// What's asked of netsh and the helper, in which order, and what comes back has to be the same. Both are made up; no Wi-Fi is touched.
// node wifiwin.js <program> [scripts] [seed]
'use strict';
const path = require('path'), cp = require('child_process'), os = require('os');

if (process.argv[2] === 'today') { // windows/wifi.js behind pcwifi.cpp's words
  let time = 0, seq = 0, log = [], asked = [], addresses = [], w = null;
  const timers = [], imm = setImmediate, say = (...l) => log.push(JSON.parse(JSON.stringify(l))), settled = async () => { for (let k = 0; k < 4; k++) await new Promise((ok) => imm(ok)); };
  Date.now = () => time;
  const ask = (key, fn) => { const at = asked.findIndex((x) => x.key > key); asked.splice(at < 0 ? asked.length : at, 0, { key, fn }); }; // by what's asked: two in one moment may come either way round
  global.setTimeout = (fn, ms) => { timers.push({ n: ++seq, at: time + ms, fn }); };
  os.networkInterfaces = () => { const o = {}; for (const [n, a] of addresses) (o[n] ||= []).push({ family: a.includes(':') ? 'IPv6' : 'IPv4', address: a, internal: false }); return o; };
  cp.execFile = (_, args, __, fn) => { const l = args.slice(1); say('netsh', l); ask(`netsh${JSON.stringify(l)}`, (a) => { const r = a[l[0] === 'show' ? 'show' : 'netsh']; fn(r.ok ? null : new Error('netsh failed'), r.out); }); };
  const { Wifi } = require('../../../windows/wifi.js');
  const DO = {
    start(m) {
      timers.length = 0; time = 1700000000000; asked = []; log = []; addresses = m.addresses;
      w = new Wifi({ request: (cmd, args, ms) => { say(cmd, args, ms); return new Promise((ok, no) => ask(cmd, (a) => (a[cmd].error ? no(new Error(a[cmd].error)) : ok(a[cmd])))); } }, () => say('location'));
    },
    answer(m) { if (asked.length) asked.splice(m.k % asked.length, 1)[0].fn(m.with); },
    async forward(m) { for (const end = time + m.ms; ;) { const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.n - b.n)[0]; if (!t) { time = end; return; } time = t.at; timers.splice(timers.indexOf(t), 1); t.fn(); await settled(); } },
    addresses(m) { addresses = m.l; }, unhost() { w.unhost(); }, leave() { w.leave(); }, refresh() { w.refresh().then((x) => say('changed', x), () => {}); },
  };
  for (const op of ['host', 'join']) DO[op] = (m) => { w[op](m.ssid, m.pass).then(() => say(op, m.ssid, ''), (e) => say(op, m.ssid, e.message)); };
  let queue = Promise.resolve();
  require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); queue = queue.then(async () => { await DO[m.op](m); await settled(); process.stdout.write(`${JSON.stringify([log, w.can(), w.canHost(), w.refusedLocation])}\n`); log = []; }); });
  return;
}

const assert = require('assert');
const [program, count, seedArg] = process.argv.slice(2);
const dice = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
class Side {
  constructor(cmd, args) {
    this.p = cp.spawn(cmd, args, { stdio: ['pipe', 'pipe', 'inherit'] }); this.exit = new Promise((ok) => this.p.on('exit', (c) => { this.gone = true; this.wait?.(); ok(c); })); this.got = [];
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => { this.got.push(JSON.parse(l)); if (this.got.length === this.want) this.wait(); });
  }
  async run(ops) {
    this.got = []; this.want = ops.length;
    const all = new Promise((ok) => { this.wait = ok; });
    this.p.stdin.write(ops.map((o) => `${JSON.stringify(o)}\n`).join('')); if (!this.gone) await all;
    if (this.got.length < ops.length) throw new Error(`it ended at ${JSON.stringify(ops[this.got.length])}`);
    return this.got;
  }
}
function script(seed) {
  const r = dice(seed), pick = (l) => l[Math.floor(r() * l.length)], yes = (p) => r() < p, NETS = ['DIRECT-TD-1', 'Peer & <"their\'s">', 'Häuschen'];
  const FOUND = [['Wi-Fi', '192.168.1.4'], ['Ethernet', '10.0.0.3'], ['Wi-Fi', '169.254.1.1'], ['WLAN 2', '192.168.49.7'], ['Wi-Fi', 'fe80::1'], ['Drahtlos', '192.168.49.8'], ['Wireless Network Connection', 'fe80::2']];
  const some = () => FOUND.filter(() => yes(0.35)), location = yes(0.3), was = pick(['on', 'on', 'off']), target = pick(NETS);
  const LOC = '\r\nNetwork shell commands need location permission\r\nms-settings:privacy-location\r\n';
  const show = () => (location && yes(0.8) ? { ok: yes(0.5), out: LOC } : yes(0.05) ? { ok: false, out: '' } : { ok: true, out: `\r\nThere is 1 interface\r\n    GUID  : ${pick(['1a2b3c4d-12ab-4c3d-8e9f-001122334455', 'none', 'A2B3C4D1-9F00'])}\r\n${yes(0.85) ? `    SSID                   : ${pick([target, target, 'Home', 'a : b '])}\r\n` : ''}    BSSID                  : aa:bb\r\n` });
  const ok = (p, x, e) => (yes(p) ? x : { error: e || 'refused' });
  const answers = () => ({ show: show(), netsh: location && yes(0.7) ? { ok: false, out: LOC } : yes(0.8) ? { ok: true, out: 'done' } : { ok: false, out: pick(['', 'It is off.\r\nThere is no such network.\r\n \r\n']) },
    wfdCaps: ok(0.9, pick([{ wifi: true, host: true }, { host: true }, { wifi: false, host: false }, { wifi: true }])), wfdRadio: ok(0.85, { was }, pick(['unknown cmd wfdRadio', 'no'])), wfdHost: ok(0.7, {}), wfdStop: ok(0.8, {}), wlanProfile: ok(0.85, {}, 'bad profile'),
    wfdSsid: ok(0.8, pick([{ ssid: target }, { ssid: 'Home' }, {}, { ssid: '' }])), wfdLocation: ok(0.9, { status: pick(['allowed', 'denied']) }) });
  const ops = [{ op: 'start', addresses: some() }];
  // Hosting or joining, whatever overlaps; or both, each once the last is done: which of the two gets the Wi-Fi switch first in one moment is chance.
  const kind = pick(['host', 'join', 'both']), answer = () => ops.push({ op: 'answer', k: pick([0, 0, 0, 1, 2]), with: answers() });
  const join = () => (yes(0.65) ? { op: 'join', ssid: yes(0.8) ? target : pick(NETS), pass: 'pass & <word>' } : { op: 'leave' }), host = () => ({ op: yes(0.6) ? 'host' : 'unhost', ssid: 'DIRECT-TD-9', pass: 'secret' });
  for (let n = 0; n < (kind === 'both' ? 25 : 60); n++) {
    const k = r();
    if (k < 0.55) answer();
    else if (k < 0.72) ops.push({ op: 'forward', ms: pick([1000, 1000, 1500, 400, 6000, 50000]) });
    else if (k < 0.91) {
      if (kind !== 'both') { ops.push(kind === 'join' ? join() : host()); continue; }
      ops.push(yes(0.5) ? join() : host());
      for (let q = 0; q < 40; q++) q % 4 === 3 ? ops.push({ op: 'forward', ms: 1500 }) : answer();
    } else ops.push(k < 0.95 ? { op: 'refresh' } : { op: 'addresses', l: some() });
  }
  return ops;
}
(async () => {
  const n = Number(count) || 600, seed = Number(seedArg) || Math.floor(Date.now() / 1000) % 1000000, seen = new Map();
  let next = 0, steps = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    const js = new Side(process.execPath, [__filename, 'today']), c = new Side(program, []);
    while (next < n) {
      const at = seed + next++, ops = script(at), [a, b] = await Promise.all([js.run(ops), c.run(ops)]);
      for (const l of [...a, ...b]) l[0] = l[0].map((x) => JSON.stringify(x)).sort().map((x) => JSON.parse(x));
      a.forEach((want, i) => { try { assert.deepStrictEqual(b[i], want); } catch (e) { console.log(`FAIL wifiwin: seed ${at}, step ${i}: ${JSON.stringify(ops.slice(Math.max(0, i - 6), i + 1))}\n${e.message.slice(0, 3000)}`); process.exit(1); } for (const l of want[0]) { const x = ['host', 'join'].includes(l[0]) ? `${l[0]}: ${l[2]}` : l[0]; seen.set(x, (seen.get(x) || 0) + 1); } });
      steps += a.length;
    }
    c.p.stdin.end(); assert.strictEqual(await c.exit, 0); js.p.kill();
  }));
  for (const s of ['join: ', 'host: ', 'join: Wi-Fi join cancelled', 'join: Windows didn’t connect to it', 'location', 'wfdSsid', 'host: refused']) assert(seen.has(s) || n < 300, `never seen: ${s}`);
  console.log(`wifiwin: ${n} scripts from seed ${seed}, ${steps} steps the same; ${seen.get('join: ')} joined, ${seen.get('host: ')} hosted, ${[...seen.keys()].length} kinds of things done`);
  process.exit(0);
})().catch((e) => { console.log('FAIL wifiwin:', e.stack); process.exit(1); });
