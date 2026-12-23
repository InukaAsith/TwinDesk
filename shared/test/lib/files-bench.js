// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How fast files go on loopback, from the app's sender to the app's receiver: one large file, then many
// small ones. Not a test (no pass or fail): run it before and after a change to the files engine.
//   node shared/test/lib/files-bench.js [folder for its files] [large MB] [small files]
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Device, join, certs, until } = require('./files-rig.js');

// A run where the files engine gave up isn't comparable: said so.
let fell = 0;
const log = console.log;
console.log = (...a) => { if (/fx2 ->|fx2 → |-> file\.chunk|didn’t work/.test(a.join(' '))) { fell++; if (fell < 4) log(...a); } else log(...a); };

(async () => {
  const root = fs.mkdtempSync(path.join(process.argv[2] || os.tmpdir(), 'bench-'));
  const mb = Number(process.argv[3]) || 1024;
  const many = Number(process.argv[4]) || 3000;
  const tls = certs(root);
  const host = new Device({ id: 'h', name: 'Host', host: true, dir: path.join(root, 'h'), data: path.join(root, 'hd'), tls, fork: true });
  const guest = new Device({ id: 'g', name: 'Guest', dir: path.join(root, 'g'), data: path.join(root, 'gd'), tls, fork: true });
  await join(host, guest);
  const big = path.join(root, 'big.bin');
  const block = crypto.randomBytes(16 * 1024 * 1024);
  const fd = fs.openSync(big, 'w');
  for (let i = 0; i < mb / 16; i++) { block.writeUInt32LE(i, 0); fs.writeSync(fd, block); }
  fs.closeSync(fd);
  const small = path.join(root, 'small');
  fs.mkdirSync(small);
  for (let i = 0; i < many; i++) fs.writeFileSync(path.join(small, `f${i}.bin`), block.subarray(i, i + 20 * 1024));
  // CPU seconds of the app and both engines so far.
  const cpu = async () => {
    const all = [process.cpuUsage(), await host.fx2.usage(), await guest.fx2.usage()];
    return { s: all.reduce((t, u) => t + u.user + u.system, 0) / 1e6, rss: Math.round((all[1].rss + all[2].rss) / 1024), now: all.slice(1).map((u) => Object.entries(u.now).map(([k, v]) => `${k} ${(v / 1048576).toFixed(0)}`).join(' ')).join(' | ') };
  };
  const time = async (from, to, p) => {
    let done = 0;
    const n = to.receiver.onBatch;
    to.receiver.onBatch = (b) => { if (b.ok) done = 1; if (n) n(b); };
    const t = process.hrtime.bigint();
    from.sender.sendBatch([p], 'send');
    await until(() => done, 'it arrives', 120000);
    return Number(process.hrtime.bigint() - t) / 1e9;
  };
  for (const [way, from, to] of [['guest to host', guest, host], ['host to guest', host, guest]]) {
    const runs = [];
    const c0 = await cpu();
    for (let i = 0; i < 3; i++) { runs.push(mb / (await time(from, to, big))); for (const n of fs.readdirSync(to.dir)) fs.rmSync(path.join(to.dir, n), { recursive: true, force: true }); }
    const c1 = await cpu();
    const s = [];
    for (let i = 0; i < 2; i++) { s.push(many / (await time(from, to, small))); for (const n of fs.readdirSync(to.dir)) fs.rmSync(path.join(to.dir, n), { recursive: true, force: true }); }
    const c2 = await cpu();
    if (process.env.MEM) log(`  peak after large ${c1.rss} MB, then ${c1.now}\n  peak after small ${c2.rss} MB, then ${c2.now}`);
    console.log(`${way}: large ${runs.map((x) => x.toFixed(0)).join(' ')} MB/s, small ${s.map((x) => x.toFixed(0)).join(' ')} files/s, CPU ${((c1.s - c0.s) / 3).toFixed(2)} s a large file, ${((c2.s - c1.s) / 2).toFixed(2)} s for ${many} small, engines' peak memory ${c2.rss} MB, app ${Math.round(process.resourceUsage().maxRSS / 1024)} MB${fell ? `, ${fell} FALLBACKS` : ''}`);
  }
  host.close(); guest.close();
  setTimeout(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* busy */ } process.exit(0); }, 200);
})().catch((e) => { console.error(e); process.exit(1); });
