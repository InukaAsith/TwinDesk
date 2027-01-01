// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// appmacble.cpp against mac/ble-android.js and shared/dialphone.js. node appmacble.js <program> [scripts] [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const { dialPhone, parseTarget } = require(path.join(ROOT, 'shared/dialphone.js'));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const dice = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
setTimeout(() => { console.log('FAIL appmacble: no end'); process.exit(1); }, 100000).unref();

// The JavaScript with a clock of ours.
let clock;
class Clock {
  constructor() { this.t = 1.7e12; this.l = []; this.n = 0; }
  after(fn, ms, every) { const x = { id: ++this.n, at: this.t + ms, fn, every, unref() {} }; this.l.push(x); return x; }
  cancel(x) { this.l = this.l.filter((y) => y !== x); }
  async forward(ms) {
    for (const end = this.t + ms; ;) {
      const x = this.l.filter((y) => y.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!x) { this.t = end; return; }
      this.t = x.at;
      if (x.every) { x.at += x.every; x.id = ++this.n; } else this.cancel(x);
      x.fn();
      await new Promise(setImmediate); // what waits for it goes on then
    }
  }
}
const file = path.join(ROOT, 'mac/ble-android.js'), mod = { exports: {} };
new Function('require', 'module', 'setTimeout', 'clearTimeout', 'setInterval', 'Date', fs.readFileSync(file, 'utf8'))(
  require('module').createRequire(file), mod, (fn, ms) => clock.after(fn, ms), (x) => clock.cancel(x), (fn, ms) => clock.after(fn, ms, ms), { now: () => clock.t });
const { BleAndroid } = mod.exports;

class Js {
  async ask(m) {
    if (m.op === 'start') {
      if (this.t) for (const dev of [...this.t.pipes.keys()]) this.t._closePipe(dev);
      clock = new Clock(); this.log = []; this.data = {};
      const h = this.h = new EventEmitter();
      h.send = (c, a) => { if (c === 'blpSend') this.data[a.dev] = (this.data[a.dev] || '') + Buffer.from(a.data, 'base64').toString(); else this.log.push(['send', c, a]); };
      this.t = new BleAndroid({ helper: h, self: () => ({ id: 'me', name: 'Mac', os: 'mac' }) });
      this.t.on('change', () => this.log.push(['change']));
    } else if (m.op === 'ev') this.h.emit('event', m.name, m.m);
    else if (m.op === 'ready') this.h.emit('ready');
    else if (m.op === 'forward') await clock.forward(m.ms);
    else if (m.op === 'scan') this.t.scan(20000);
    else if (m.op === 'stopScan') this.t.stopScan();
    else if (m.op === 'open') this.t.open(m.id).then((p) => this.log.push(['opened', '', p]), (e) => this.log.push(['opened', e.message, 0]));
    else if (m.op === 'target') this.log.push(['target', parseTarget(m.text)]);
    await sleep(m.wait || 8);
    const r = [this.log, { scanning: this.t.scanning, tablets: this.t.list() }, this.data];
    this.log = [];
    return r;
  }
}
class Native {
  constructor(program) {
    this.p = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'inherit'] }); this.wait = [];
    this.p.on('exit', (c) => { this.code = c; for (const w of this.wait) w(null); });
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.wait.shift()(JSON.parse(l)));
  }
  ask(m) { const a = new Promise((ok) => this.wait.push(ok)); this.p.stdin.write(JSON.stringify(m) + '\n'); return a.then((v) => { if (!v) throw new Error(`it ended at ${JSON.stringify(m)}`); return v; }); }
}
// Each side with the sessions that dialled its ports.
class Side {
  constructor(at) { this.at = at; this.socks = []; }
  async step(m) {
    if (m.op === 'start') { for (const x of this.socks) x.s.destroy(); this.socks = []; }
    const x = this.socks[this.socks.length - 1];
    if (m.op === 'write' && x && !x.over) x.s.write(m.text);
    if (m.op === 'end' && x) { x.s.end(); for (let k = 0; k < 100 && !x.over; k++) await sleep(5); } // it's closed there, however busy this computer is
    const [log, view, data] = await this.at.ask(['write', 'end'].includes(m.op) ? { op: 'sync', wait: 25 } : m);
    for (const l of log) if (l[0] === 'opened' && l[2]) {
      const s = net.connect(l[2], '127.0.0.1'), y = { s, got: '', over: false };
      s.on('data', (d) => { y.got += d; }).on('error', () => {}).on('close', () => { y.over = true; });
      this.socks.push(y); l[2] = 'port';
      await new Promise((ok) => s.once('connect', ok).once('error', ok));
    }
    return { log: [...log.filter((l) => l[0] !== 'opened'), ...log.filter((l) => l[0] === 'opened')], view, data, socks: this.socks.map((y) => [y.got, y.over]) };
  }
}
function script(r) {
  const pick = (l) => l[Math.floor(r() * l.length)], dev = () => pick(['A', 'B']), ev = (name, m) => ({ op: 'ev', name: 'blp.' + name, m });
  const near = (k) => ev('found', { dev: k, info: JSON.stringify({ id: k === 'A' ? 'one' : 'two', name: pick(['Tab', 'Täb', '']), os: 'android' }) });
  const ops = [{ op: 'start' }, { op: 'scan' }, near('A')];
  if (r() < 0.7) ops.push({ op: 'open', id: 'one' }, ev('linked', { dev: 'A' }), ev('opened', { dev: 'A' }), { op: 'write', text: 'hello' }, ev('data', { dev: 'A', data: Buffer.from('back').toString('base64') }), ev('sent', { dev: 'A', bytes: 5 }));
  let opening = false; // one at a time, as the page has it
  for (let n = 0; n < 14; n++) ops.push(pick([
    () => near(dev()), () => ev('found', { dev: dev(), info: pick(['{', '{"id":"","os":"android"}', '{"id":"i","os":"ios"}', '{"id":"z"}', 5]) }),
    () => { if (opening) return { op: 'sync' }; opening = true; return { op: 'open', id: pick(['one', 'two', 'none']) }; },
    () => ev('linked', { dev: dev() }), () => ev('opened', { dev: dev() }), () => ev('close', { dev: dev(), error: pick([undefined, 'no room']) }), () => ev('gone', { dev: dev() }),
    () => ({ op: 'write', text: 'more' }), () => ({ op: 'end' }), () => ev('data', { dev: dev(), data: 'YWJj' }), () => ({ op: 'scan' }), () => ({ op: 'stopScan' }), () => ({ op: 'ready' }),
    () => { opening = false; return { op: 'forward', ms: 21000 }; }, () => ({ op: 'forward', ms: 4000 }),
  ])());
  return JSON.parse(JSON.stringify(ops));
}
const same = (a, b) => { try { assert.deepStrictEqual(b, a); return ''; } catch (e) { return e.message; } };

async function phones(c) { // the line each way
  const at = async (fn) => { const s = net.createServer((x) => { x.on('error', () => {}); fn(x); }); await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); return s; };
  const js = (port, address, id) => new Promise((ok) => {
    const https = new EventEmitter();
    https.on('connection', (s) => { let got = ''; s.on('data', (d) => { got += d; }).on('end', () => ok(['', got])); });
    dialPhone({ server: { https }, address, port, id }).catch((e) => ok([e.message, '']));
  });
  const answers = ['ok\nhello', 'ok\n', 'no\n', 'what\n', 'x'.repeat(200), ' ok \r\n\x01\x00', ''];
  let n = 0;
  for (const text of answers) {
    const heard = [], s = await at((x) => { x.once('data', (d) => { heard.push(String(d)); x.end(text); }); });
    const port = s.address().port, a = await js(port, '127.0.0.1', 'mac_1'), b = await c.ask({ op: 'dial', address: '127.0.0.1', port, id: 'mac_1' });
    assert.deepStrictEqual(b, a, JSON.stringify(text)); assert.deepStrictEqual(heard, ['TDD1 mac_1\n', 'TDD1 mac_1\n']); s.close(); n++;
  }
  const s = await at(() => {}), port = s.address().port;
  await new Promise((ok) => s.close(ok));
  for (const [address, id] of [['127.0.0.1', 'mac_1'], ['127.0.0.1', 'not good'], ['127.0.0.1', '']]) { assert.deepStrictEqual(await c.ask({ op: 'dial', address, port, id }), await js(port, address, id)); n++; }
  return n;
}

(async () => {
  const [program, count, seedArg] = process.argv.slice(2), n = Number(count) || 120, seed = Number(seedArg) || Math.floor(Date.now() / 1000) % 1000000;
  const native = new Native(program), a = new Side(new Js()), b = new Side(native);
  let steps = 0, joined = 0;
  const both = async (m) => {
    let [x, y] = await Promise.all([a.step(m), b.step(m)]), why = same(x, y);
    for (let k = 0; why && k < 40; k++) { // bytes on their way
      const [p, q] = await Promise.all([a, b].map((s) => s.step({ op: 'sync', wait: 30 })));
      p.log.unshift(...x.log); q.log.unshift(...y.log); x = p; y = q; why = same(x, y);
    }
    if (why) throw new Error(`${JSON.stringify(m)}\n${why.slice(0, 2500)}`);
    steps++;
  };
  await both({ op: 'start' });
  for (const text of ['192.168.1.20', '1.2.3.4:47807', ' a.b-c:1 ', 'x:0', 'x:65536', 'x:123456', '[fe80::1]:80', '[::1]', '[zz]', 'a b', '', ':80', 'a:', 'a:b', 'ä:1', 'a'.repeat(254)]) await both({ op: 'target', text, wait: 1 });
  const dialled = await phones(native);
  for (let k = 0; k < n; k++) {
    const ops = script(dice(seed + k));
    for (let i = 0; i < ops.length; i++) try { await both(ops[i]); } catch (e) { throw new Error(`seed ${seed + k}, step ${i}: ${JSON.stringify(ops.slice(Math.max(0, i - 4), i))}\n${e.message}`); }
    joined += a.socks.length;
  }
  assert(joined > n / 3);
  for (const s of [a, b]) for (const x of s.socks) x.s.destroy();
  native.p.stdin.end(); await new Promise((ok) => native.p.on('exit', ok)); assert.strictEqual(native.code, 0);
  console.log(`Phones dialled by the Mac: ${dialled} answers, ${n} scripts from seed ${seed} with ${steps} steps and ${joined} sessions over Bluetooth the same`);
  process.exit(0);
})().catch((e) => { console.log('FAIL appmacble:', e.message); process.exit(1); });
