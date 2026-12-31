// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ble.cpp against shared/blepipe.js and blepolicy.js: devices come near, link, open pipes, send, leave; people press
// Connect; time passes. What the helper is told, what's listed and every byte have to be the same.
// node ble.js <program> [scripts] [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const [program, count, seedArg] = process.argv.slice(2);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const dice = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

class Side {
  constructor(cmd, args) {
    this.p = cp.spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.err = ''; this.wait = [];
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('exit', (c) => { this.gone = true; for (const w of this.wait.splice(0)) w(null); ok(c); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.wait.shift()(JSON.parse(l)));
    this.socks = []; // what connected to "our server", in order
    this.srv = net.createServer((s) => this.took(s));
    this.ready = new Promise((ok) => this.srv.listen(0, '127.0.0.1', ok));
  }
  took(s) { const x = { s, got: '', over: false }; s.on('data', (d) => { x.got += d.toString('hex'); }).on('error', () => {}).on('close', () => { x.over = true; }); this.socks.push(x); }
  ask(m) { if (this.gone) throw new Error(`it ended: ${this.err.slice(0, 3000)}`); const a = new Promise((ok) => this.wait.push(ok)); this.p.stdin.write(`${JSON.stringify(m)}\n`); return a.then((v) => { if (!v) throw new Error(`it ended at ${JSON.stringify(m)}: ${this.err.slice(0, 3000)}`); return v; }); }
  async step(m) {
    if (m.op === 'start') { for (const x of this.socks) x.s.destroy(); this.socks = []; m = { ...m, port: this.srv.address().port }; }
    if (m.op === 'write') { const x = this.socks[m.k % (this.socks.length || 1)]; if (x && !x.over) x.s.write(Buffer.from(m.hex, 'hex')); }
    if (m.op === 'end') { const x = this.socks[m.k % (this.socks.length || 1)]; if (x && !x.over) m.hard ? x.s.destroy() : x.s.end(); }
    const [log, list, radio, ports, backlog, data] = await this.ask(['write', 'end'].includes(m.op) ? { op: 'sync' } : m);
    for (const l of log) if (l[0] === 'opened' && l[2]) { if (m.dial !== false) { const s = net.connect(l[2], '127.0.0.1'); this.took(s); await new Promise((ok) => s.once('connect', ok).once('error', ok)); } l[2] = '<port>'; } // the session's connection
    // A promise says so a moment later: after all else of that step.
    return { log: [...log.filter((l) => l[0] !== 'opened'), ...log.filter((l) => l[0] === 'opened')], list, radio, ports, backlog, data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, `${v.length / 2} ${crypto.createHash('sha1').update(v).digest('hex')}`])), socks: this.socks.map((x) => [x.got.length > 100 ? crypto.createHash('sha1').update(x.got).digest('hex') : x.got, x.over]) };
  }
}
const same = (a, b) => { try { assert.deepStrictEqual(b, a); return ''; } catch (e) { return e.message; } };
// One thing at a time on both. What isn't the same yet gets up to 3 s: bytes on their way, a busy computer.
async function both(js, c, ops) {
  const said = [];
  for (const m of ops) {
    let [a, b] = await Promise.all([js.step(m), c.step(m)]), why = same(a, b);
    for (let k = 0; why && k < 60; k++) {
      const [x, y] = await Promise.all([js, c].map((s) => s.step({ op: 'sync', wait: 50 })));
      x.log.unshift(...a.log); y.log.unshift(...b.log); a = x; b = y; why = same(a, b);
    }
    if (why) throw new Error(`step ${said.length}: ${JSON.stringify(ops.slice(Math.max(1, said.length - 3), said.length + 1))}\n${why.slice(0, 2500)}`);
    said.push(a);
  }
  return said;
}

function script(seed) {
  const r = dice(seed), pick = (l) => l[Math.floor(r() * l.length)], hex = (n) => Array.from({ length: n }, () => Math.floor(r() * 256).toString(16).padStart(2, '0')).join('');
  const kind = pick(['host', 'host', 'guest', 'guest', 'look', 'phones', 'phones']), devs = ['AA11', 'BB22', 'CC33', 'A1B2C3D4E5F6'], ids = ['one', 'two', 'x'.repeat(70)];
  const who = () => pick([{ id: pick(ids), name: pick(['PC', 'Mäc', 'n'.repeat(80), '']), os: pick(['mac', 'win', 'linux', 'android', 'ios', 'beos']), port: pick([47800, 5000, 1.5, 'x']), fp: 'AB:cd:12' }, { id: pick(ids), name: 'PC', os: 'win' }, { id: pick(ids), name: 'PC', os: 'ios' }, { name: 'nobody' }, { id: 7 }, { id: '' }, []]);
  const ops = [{ op: 'start', kind, cfg: { ack: true, enabled: r() < 0.8, hold: false, ads: false, keep: r() < 0.2, running: r() < 0.95, fail: r() < 0.25 ? pick(['Failed to register advertisement', 'Bluetooth is off', 'stopped']) : '', info: { id: 'me', name: 'Mé', os: 'linux', port: 47800, fp: 'ab' }, refuse: r() < 0.3 ? ['two'] : [] } }];
  const pre = kind === 'phones' ? 'blp' : 'ble', ev = (name, m) => ({ op: 'ev', name: `${pre}.${name}`, m });
  const found = () => ev(kind === 'look' ? 'seen' : 'found', { dev: pick(devs), info: r() < 0.95 ? JSON.stringify(who()) : pick(['{', 5, null]) });
  const data = () => ev('data', { dev: pick(devs), data: Buffer.from(hex(pick([0, 1, 2, 3, 60, 500])), 'hex').toString('base64') });
  if (kind === 'guest' || kind === 'phones') ops.push({ op: 'scan', on: true });
  if (kind === 'look') ops.push({ op: 'look', on: true });
  if (kind === 'host') ops.push(ev('state', { state: 'on' }));
  let asked = false; // one pipe asked for at a time: ble.cpp mends what two do to each other
  for (let n = 0; n < 26; n++) {
    if (ops[ops.length - 1].ms > 15000) asked = false;
    const k = r(), dev = pick(devs), id = pick(ids);
    if (k < 0.1) ops.push({ op: 'forward', ms: pick([500, 1200, 5000, 10000, 16000, 40000, 400000]) });
    else if (k < 0.13) ops.push({ op: 'ready' });
    else if (k < 0.16) { const now = 1e9 + Math.floor(r() * 2e5); for (let q = 0; q < 3; q++) ops.push({ op: 'policy', now: now + q * 3000, on: r() < 0.9, window: r() < 0.5, session: r() < 0.6, ble: r() < 0.3, ended: 1e9, moved: now - Math.floor(r() * 9000), rx: now - Math.floor(r() * 5000), address: pick(['192.168.1.2', '127.0.0.1', '::1', '::ffff:127.0.0.1', 'fe80::1']), group: r() < 0.2, wait: 1 }); }
    else if (k < 0.24) ops.push({ op: 'write', k: Math.floor(r() * 4), hex: hex(pick([1, 40, 900, 9000])) });
    else if (k < 0.28) ops.push({ op: 'end', k: Math.floor(r() * 4), hard: r() < 0.5 });
    else if (k < 0.38) ops.push(data());
    else if (k < 0.42) ops.push(ev('gone', { dev, error: pick([undefined, 'lost']) }));
    else if (k < 0.46) ops.push(ev('close', { dev, error: pick([undefined, 'closed there']) }));
    else if (kind === 'host') ops.push(pick([
      () => ev('guest', { dev, hello: r() < 0.95 ? who() : null }), () => ev('guest', { dev, hello: who() }), () => ev('open', { dev }), () => ev('open', { dev }), () => ev('state', { state: pick(['on', 'on', 'on', 'off', 'unsupported', 'denied']) }), () => ({ op: 'invite', id, user: r() < 0.5 }),
      () => { ops.push({ op: 'cfg', cfg: pick([{ enabled: r() < 0.7 }, { enabled: false, hold: true, ads: r() < 0.5 }, { hold: r() < 0.5 }, { fail: pick(['', '', 'busy']) }, { refuse: pick([[], ['one']]) }, { running: r() < 0.9 }, { info: { id: 'me', name: pick(['a', 'b']) } }]) }); return { op: 'apply' }; }])());
    else if (kind === 'guest') ops.push(pick([found, found, () => { ops.push(found()); const again = asked; asked = true; return again ? found() : { op: 'open', id, dial: r() < 0.9 }; }, () => ev('opened', { dev }), () => ev('opened', { dev }), () => ({ op: 'scan', on: r() < 0.7 }), () => ev('invite', pick([{ dev }, { dev, id }])), () => ({ op: 'clear', id }), () => (r() < 0.2 ? { op: 'drop' } : ev('state', { state: 'on' }))])());
    else if (kind === 'look') ops.push(pick([found, found, () => ({ op: 'look', on: r() < 0.7 }), () => ({ op: 'invite', id })])());
    else ops.push(pick([found, found, () => ev('linked', { dev }), () => ev('linked', { dev }), () => ev('want', { dev }), () => ev('opened', { dev }), () => ev('opened', { dev }), () => ({ op: 'invite', id }), () => ({ op: 'scan', on: r() < 0.7 }), () => ({ op: 'burst', ms: 3000 }), () => ({ op: 'look', addr: pick(['a1b2c3d4e5f6', '000000000000', 'zz', 'A1B2C3D4E5F6']), steady: r() < 0.5 }), () => ({ op: 'linked', id }), () => ({ op: 'cfg', cfg: {}, autoLink: r() < 0.5 }), () => (r() < 0.3 ? { op: 'stop' } : { op: 'trim' })])());
  }
  return JSON.parse(JSON.stringify(ops));
}

// A radio slower than the session: it isn't read further than two reads of 64 KB, and goes on when that's sent.
async function slow(side) {
  const start = { op: 'start', kind: 'host', cfg: { ack: false, enabled: true, info: { id: 'me' } } };
  await side.step(start); await side.step({ op: 'ev', name: 'ble.open', m: { dev: 'AA11' } });
  for (let k = 0; !side.socks.length && k < 100; k++) await sleep(20);
  side.socks[0].s.write(Buffer.alloc(400000, 7));
  let last = 0;
  for (let got = 0, turns = 0; got < 400000; turns++) {
    let backlog, data;
    for (let k = 0; k < 40; k++) { [, , , , backlog, data] = await side.ask({ op: 'sync', wait: 40 }); if ((data.AA11 || '').length / 2 === 400000 || backlog > 65536) break; }
    const n = (data.AA11 || '').length / 2;
    assert(turns < 20 && n > got && n - got <= 131072 + 16384 && (n === 400000 || backlog > 65536), `${n} after ${got}, ${backlog} waiting`);
    got = n; last = turns;
    await side.ask({ op: 'ev', name: 'ble.sent', m: { dev: 'AA11', bytes: backlog - 20000 }, wait: 40 }).then((v) => assert.strictEqual((v[5].AA11 || '').length / 2, n, 'not before most of it is sent'));
    await side.ask({ op: 'ev', name: 'ble.sent', m: { dev: 'AA11', bytes: 1e9 }, wait: 1 });
  }
  assert(last > 1);
}

// helper.cpp with a program that answers, refuses, says nothing, talks of itself and dies.
async function helper() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdhelper-')), f = path.join(dir, 'h');
  fs.writeFileSync(f, `#!${process.execPath}\nconst say = (m) => process.stdout.write(JSON.stringify(m) + '\\n'); process.stdout.write('rubbish\\n'); say({ event: 'ready' });
require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.cmd === 'add') say({ id: m.id, ok: true, n: m.n + 1 }); if (m.cmd === 'no') say({ id: m.id, ok: false, error: 'refused' }); if (m.cmd === 'event') say({ event: 'big', big: 'x'.repeat(3e6) }); if (m.cmd === 'die') process.stdout.write('\\n', () => process.exit(3)); }).on('close', () => process.exit(0));`, { mode: 0o755 });
  const c = cp.spawnSync(program, ['helper', f, ...(process.platform === 'win32' ? [process.execPath] : [])], { timeout: 20000 });
  fs.rmSync(dir, { recursive: true });
  assert.strictEqual(c.status, 0, String(c.stderr).slice(0, 3000));
  const l = String(c.stdout).trim().split('\n').map((x) => JSON.parse(x)), has = (x) => assert(l.some((y) => JSON.stringify(y) === JSON.stringify(x)), `${JSON.stringify(x)} in ${JSON.stringify(l)}`);
  for (const x of [['ready', 1], ['add', '', 2], ['no', 'refused', null], ['never', 'helper: never timed out', null], ['add2', '', 3], ['event', 'big', 3000000], ['later', 'helper exited', null], ['exit', 'The helper stopped'], ['ready', 2], ['again', '', 4]]) has(x);
}

(async () => {
  const n = Number(count) || 300, seed = Number(seedArg) || Math.floor(Date.now() / 1000) % 1000000;
  let next = 0, steps = 0, told = 0, joined = 0;
  const pairUp = async () => { const l = [new Side(process.execPath, [path.join(__dirname, 'radio.js')]), new Side(program, [])]; await Promise.all(l.map((x) => x.ready)); return l; };
  const shut = (l) => { for (const x of l) { for (const y of x.socks) y.s.destroy(); x.srv.close(); } };
  const work = async () => {
    let [js, c] = await pairUp();
    if (!next) { next = 0.5; await Promise.all([slow(js), slow(c), helper()]); next = 0; }
    while (next < n) {
      const k = Math.floor(next); next = k + 1;
      const ops = script(seed + k);
      let a;
      for (let go = 1; !a; go++) {
        try { a = await both(js, c, ops); } catch (e) { // their timers run by the real clock: a busy computer may mix two steps up once, a mistake comes every time
          if (go === 3) { console.log(`FAIL ble: seed ${seed + k} (${ops[0].kind}), ${e.message}`); process.exit(1); }
          console.log(`again: seed ${seed + k} (${ops[0].kind}), ${e.message.slice(0, 300)}`);
          js.p.kill(); c.p.kill(); shut([js, c]); [js, c] = await pairUp();
        }
      }
      steps += a.length; told += a.reduce((t, x) => t + x.log.length, 0); joined += a[a.length - 1].socks.length;
    }
    c.p.stdin.end(); assert.strictEqual(await c.exit, 0, c.err.slice(0, 3000)); js.p.kill();
    shut([js, c]);
  };
  await Promise.all(Array.from({ length: 6 }, work));
  assert(joined > n / 10);
  console.log(`ble: ${n} scripts from seed ${seed}, ${steps} steps and ${told} things told the same, ${joined} pipes joined to a session`);
  process.exit(0);
})().catch((e) => { console.log('FAIL ble:', e.stack); process.exit(1); });
