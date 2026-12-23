// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/perf.js and its side in shared/devctl.js: the phone's PC performance widget. An answer to each
// ask and nothing by itself, only to a phone, one reading for asks that come together, speeds from the
// counters, what isn't known left out, no process started.
// Run with: node shared/test/perf.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Perf, linuxNet, linuxRam } = require('../perf.js');
const { DevCtl } = require('../devctl.js');

(async () => {
  // ---- a reading ----
  let t = 1000000, looks = 0;
  const waits = [];
  const counts = [
    { idle: 0, all: 0, net: { down: 0, up: 0 } }, { idle: 50, all: 100, net: { down: 1200, up: 600 } },
    { idle: 60, all: 200, net: { down: 1300, up: 700 } }, { idle: 160, all: 300, net: { down: 5, up: 5 } },
  ];
  const levels = [{ ram: 0.6, temp: 61.4 }, { ram: 1.4, temp: null }];
  const p = new Perf({
    now: () => t, wait: async (ms) => { waits.push(ms); t += ms; }, counters: () => counts[looks++], levels: async () => levels.shift(),
    disk: async () => ({ used: 5, total: 10 }), battery: () => ({ battery: 80, charging: true }),
  });
  const [a, b] = await Promise.all([p.get(), p.get()]);
  assert.strictEqual(a, b, 'asked twice at once: one reading');
  assert.deepStrictEqual(waits, [600]);
  assert.deepStrictEqual({ ...a, memTotal: 0 }, { ram: 0.6, memTotal: 0, cpu: 0.5, temp: 61, net: { down: 2000, up: 1000 }, disk: { used: 5, total: 10 }, battery: 80, charging: true });
  t += 500;
  assert.strictEqual(await p.get(), a, 'again within two seconds: the same');
  t += 9500;
  const d = await p.get();
  assert.ok(!('net' in d) && !('temp' in d), 'counters that went back, not known: left out');
  assert.strictEqual(d.ram, 1, 'kept to 0–1');
  assert.strictEqual(looks, 4, 'two looks a reading, none between');

  // ---- it starts no process, on any platform, and asks a Mac's helper once ----
  const cp = require('child_process');
  const real = {};
  for (const k of ['exec', 'execFile', 'spawn', 'execSync', 'execFileSync', 'spawnSync', 'fork']) { real[k] = cp[k]; cp[k] = () => { throw new Error('started a process'); }; }
  for (const platform of ['win32', 'linux', 'darwin']) {
    const asked = [];
    const v = await new Perf({ platform, wait: async () => {}, helper: () => ({ request: async (c) => { asked.push(c); return { memUsed: 0.4, temp: 50 }; } }) }).get();
    assert.deepStrictEqual(asked, platform === 'darwin' ? ['deckState'] : []);
    if (platform === 'darwin') assert.ok(v.ram === 0.4 && v.temp === 50);
  }
  assert.ok(!('ram' in await new Perf({ platform: 'darwin', wait: async () => {} }).get()), 'a Mac without its helper: no memory rather than a wrong one');
  Object.assign(cp, real);

  // ---- Linux's files ----
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tdperf-'));
  const put = (f, v) => { const at = path.join(root, f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, v); };
  put('eth0/device/x', ''); put('eth0/statistics/rx_bytes', '100\n'); put('eth0/statistics/tx_bytes', '7\n');
  put('tun0/statistics/rx_bytes', '100\n'); put('tun0/statistics/tx_bytes', '7\n');
  assert.deepStrictEqual(linuxNet(root), { down: 100, up: 7 }, 'real adapters only');
  assert.strictEqual(linuxNet(path.join(root, 'none')), null);
  fs.rmSync(root, { recursive: true, force: true });
  assert.strictEqual(linuxRam('MemTotal: 1000 kB\nMemFree: 10 kB\nMemAvailable:  750 kB\n'), 0.25);
  assert.strictEqual(linuxRam(''), null);

  // ---- asked for over the session ----
  const side = (peerOs, perf) => {
    const ev = new EventEmitter();
    const sent = [];
    const s = { ev, sent, link: { on: (e, fn) => ev.on(e, fn), send: (m) => sent.push(m), current: { os: peerOs, deviceId: 'x' } } };
    s.d = new DevCtl({ link: s.link, local: { can: () => ({}), state: async () => ({}), stop() {} }, version: '3.4.0', perf });
    return s;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const loaded = () => Object.keys(require.cache).filter((k) => /shared[\\/]perf\.js$/.test(k)).length;
  delete require.cache[require.resolve('../perf.js')];
  const phone = side('android'), pc = side('win'), without = side('android', null);
  for (const s of [phone, pc, without]) s.ev.emit('welcome');
  await wait(20);
  assert.strictEqual(phone.sent[0].perf, 1, 'dev.state offers it');
  assert.ok(!('perf' in without.sent[0]));
  for (const s of [pc, without]) s.ev.emit('perf.ask', { t: 'perf.ask' });
  await wait(50);
  assert.strictEqual(loaded(), 0, 'not asked by a phone: not even loaded');
  assert.ok(![...phone.sent, ...pc.sent, ...without.sent].some((m) => m.t === 'perf'), 'nothing by itself, nothing to a computer');
  phone.ev.emit('perf.ask', { t: 'perf.ask' });
  for (let i = 0; i < 100 && !phone.sent.some((m) => m.t === 'perf'); i++) await wait(100);
  const got = phone.sent.filter((m) => m.t === 'perf');
  assert.strictEqual(got.length, 1, 'one ask, one answer');
  assert.ok(got[0].memTotal > 0);
  await wait(300);
  assert.strictEqual(phone.sent.filter((m) => m.t === 'perf').length, 1);
  for (const s of [phone, pc, without]) s.d.stop();

  console.log('perf ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
