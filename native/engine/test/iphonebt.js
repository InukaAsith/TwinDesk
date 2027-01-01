// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// iphonebt.cpp against linux/iphonebt.js: what's missing of made-up adapters, every script, and set up and removed with made-up answers.
//   node native/engine/test/iphonebt.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process'), fs = require('fs'), path = require('path'), assert = require('assert');
const exe = path.resolve(process.argv[2]), scenes = Number(process.argv[3]) || 300;
let seed = Number(process.argv[4]) || 1; const first = seed;
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) / 0x800000; }, pick = (l) => l[Math.floor(rnd() * l.length)], maybe = (p) => rnd() < p;
const MAIN = '/etc/systemd/system/twindesk-btclass@.service', DROP = '/etc/systemd/system/bluetooth.service.d/twindesk-experimental.conf', ERTM = '/sys/module/bluetooth/parameters/disable_ertm', SD = '/run/systemd/system';
let now = null;
const real = { exists: fs.existsSync, read: fs.readFileSync, later: setTimeout };
cp.execFile = (cmd, args, o, done) => { now.did.push({ c: [cmd, ...args], ms: o.timeout }); const r = now.replies[Math.min(now.k++, now.replies.length - 1)]; Promise.resolve().then(() => done(r.code ? Object.assign(new Error('x'), { code: r.code }) : null, r.out, r.err)); };
require.cache[require.resolve('../../../shared/pkexec.js')] = { exports: { command: (c, a) => [c, a] } };
const B = require('../../../linux/iphonebt.js');
const wrap = (d) => (maybe(0.9) ? { type: 'x', data: d } : d);
const objects = () => {
  const o = {};
  for (let k = Math.floor(rnd() * 4); k > 0; k--) {
    const at = '/org/bluez/hci' + pick([0, 1, 2, 10]);
    o[at] = { ...(maybe(0.9) ? { 'org.bluez.Adapter1': { ...(maybe(0.95) ? { Class: wrap(pick([0x7c0408, 0x408, 0x10c, 0x7c010c, 0, 0x1f0408])) } : {}), Powered: wrap(maybe(0.6)) } } : {}), ...(maybe(0.5) ? { 'org.bluez.AdvertisementMonitorManager1': {} } : {}) };
    if (maybe(0.3)) o[at + '/dev_1'] = { 'org.bluez.Device1': {} };
  }
  return o;
};
const reply = () => pick([() => ({ code: 0, out: JSON.stringify({ type: 'a', data: [objects()] }), err: '' }), () => ({ code: 0, out: JSON.stringify({ type: 'a', data: [objects()] }), err: '' }), () => ({ code: 0, out: pick(['', 'no', '{}', '{"data":[]}', '{"data":[null]}']), err: '' }),
  () => ({ code: pick([126, 1, 127]), out: '', err: pick(['', 'one\ntwo\n', ' Bluetooth didn’t start with it, so it was put back\n']) })])();
(async () => {
  const ask = [], want = [];
  for (let k = 0; k < scenes; k++) { const q = { objects: objects(), ertm: maybe(0.4) }; ask.push(q), want.push(B.missing(q.objects, q.ertm)); }
  for (let n = 0; n < 8; n++) for (const sd of [true, false]) for (const adapter of ['hci0', 'hci12', 'hci', '', 'hci0; rm x', 'xhci0']) {
    const need = ['experimental', 'class', 'ertm'].filter((_, k) => n >> k & 1); let s = ''; try { s = B.script(need, adapter, sd); } catch (_) {}
    ask.push({ need, adapter, sd }), want.push(s);
  }
  for (let k = 0; k < scenes; k++) {
    const files = {}; if (maybe(0.3)) files[MAIN] = ''; if (maybe(0.3)) files[DROP] = ''; if (maybe(0.5)) files[ERTM] = pick(['Y\n', 'N\n', 'Y']); if (maybe(0.8)) files[SD] = '';
    const q = { op: pick(['check', 'install', 'install', 'install', 'remove', null, 7]), files, replies: Array.from({ length: 1 + Math.floor(rnd() * 6) }, reply) };
    now = { did: [], k: 0, replies: q.replies };
    fs.existsSync = (p) => p in files, fs.readFileSync = (p) => { if (!(p in files)) throw new Error('ENOENT'); return files[p]; };
    global.setTimeout = (fn, ms) => { now.did.push(ms); return real.later(fn, 0); };
    const answer = await B.act(q.op);
    fs.existsSync = real.exists, fs.readFileSync = real.read, global.setTimeout = real.later;
    ask.push(q), want.push({ did: now.did, answer });
  }
  const got = cp.execFileSync(exe, [], { input: ask.map((q) => JSON.stringify(q) + '\n').join(''), encoding: 'utf8', maxBuffer: 1e9, timeout: 60000 }).trim().split('\n').map((l) => JSON.parse(l));
  for (let k = 0; k < ask.length; k++) try { assert.deepStrictEqual(got[k], JSON.parse(JSON.stringify(want[k]))); } catch (e) { console.log(`FAIL iphonebt, seed ${first}: ${JSON.stringify(ask[k]).slice(0, 1500)}\n${e.message}`); process.exit(1); }
  console.log(`an iPhone's Bluetooth set up on Linux: ${got.length} the same (seed ${first})`);
})();
