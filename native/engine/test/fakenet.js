// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// fakenet.h for Node: net and dgram replaced by a network that a test plays, and a clock it moves.
'use strict';
const { EventEmitter } = require('events');
const net = require('net');
const dgram = require('dgram');

const immediate = setImmediate, realTimeout = setTimeout;
const clock = { now: 0, ids: 0, timers: [] };
const settle = () => new Promise((r) => immediate(() => immediate(r)));
function fakeClock() {
  Date.now = () => clock.now;
  const arm = (fn, ms, every) => { const t = { at: clock.now + (ms || 0), id: ++clock.ids, fn, every, unref() { return t; } }; clock.timers.push(t); return t; };
  global.setTimeout = (fn, ms) => arm(fn, ms);
  global.setInterval = (fn, ms) => arm(fn, ms, ms);
  global.clearTimeout = global.clearInterval = (t) => { clock.timers = clock.timers.filter((x) => x !== t); };
}
async function pass(ms) {
  const to = clock.now + ms;
  for (;;) {
    await settle();
    const t = clock.timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!t || t.at > to) break;
    clock.now = t.at;
    if (t.every) { t.at += t.every; t.id = ++clock.ids; } else clock.timers.shift();
    t.fn();
  }
  clock.now = to;
}

const N = { say: () => {}, next: 0, port: 40000, refuse: '', socks: new Map(), grams: new Map(), server: null };
class S extends EventEmitter {
  constructor(open) { super(); this.id = ++N.next; this.open = open; this.queued = 0; this.destroyed = this.ending = this.paused = this.ended = false; N.socks.set(this.id, this); }
  get writableLength() { return this.queued; }
  setNoDelay() {}
  isPaused() { return this.paused; }
  write(b) { if (!this.destroyed && !this.ending) N.say('write', this.id, Buffer.from(b).toString('hex')); return true; }
  end(b) { if (b) this.write(b); if (!this.destroyed && !this.ending) { this.ending = true; N.say('end', this.id); } }
  pause() { if (!this.destroyed && !this.paused) { this.paused = true; N.say('pause', this.id); } }
  resume() { if (!this.destroyed && this.paused) { this.paused = false; N.say('resume', this.id); } }
  destroy() { if (!this.destroyed) { this.destroyed = true; N.say('destroy', this.id); process.nextTick(() => this.emit('close')); } }
}
function step(s) {
  const [w, id, x] = s;
  if (w === 'accept') { if (N.server) N.server.fn(new S(true)); return; }
  if (w === 'gram') { const u = N.grams.get(id); if (u) u.emit('message', Buffer.from(x, 'hex')); return; }
  const c = N.socks.get(id);
  if (!c || c.destroyed) return;
  if (w === 'waiting') c.queued = x;
  else if (w === 'open') { if (!c.open) { c.open = true; c.emit('connect'); } }
  else if (w === 'drain') { if (c.open) c.emit('drain'); }
  else if (w === 'data') { if (c.open && !c.paused && !c.ended) c.emit('data', Buffer.from(x, 'hex')); }
  else if (w === 'over') { if (c.open && !c.paused && !c.ended) { c.ended = true; c.emit('end'); c.ending = true; } }
  else if (w === 'close') { c.destroyed = true; if (x) c.emit('error', Object.assign(new Error(x), { code: x })); c.emit('close'); }
}
function fakeNet() {
  net.connect = net.createConnection = (to) => { const { host, port } = typeof to === 'string' ? { host: to, port: 0 } : to; const s = new S(false); N.say('tcp', s.id, host, port); return s; };
  net.createServer = (fn) => {
    const srv = new EventEmitter();
    srv.fn = fn;
    srv.listen = (p, _, cb) => {
      N.say('listen', p);
      if (N.refuse) { process.nextTick(() => srv.emit('error', new Error(N.refuse))); return; }
      const port = p || ++N.port;
      srv.address = () => ({ port });
      N.server = srv;
      process.nextTick(cb);
    };
    srv.close = () => { N.say('unlisten', srv.address().port); if (N.server === srv) N.server = null; };
    return srv;
  };
  dgram.createSocket = () => {
    const u = new EventEmitter(), id = ++N.next;
    N.grams.set(id, u);
    u.send = (b, port, ip) => N.say('send', id, ip, port, Buffer.from(b).toString('hex'));
    u.close = () => { N.say('destroy', id); N.grams.delete(id); };
    return u;
  };
}
const reset = () => { Object.assign(N, { next: 0, port: 40000, refuse: '', server: null }); N.socks.clear(); N.grams.clear(); };

// The C++ side: a line in, a line out.
function program(bin, name, seed) {
  const child = require('child_process').spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '', waiting = null, last = null;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => { buf += d; const at = buf.indexOf('\n'); if (at >= 0 && waiting) { const w = waiting, l = buf.slice(0, at); buf = buf.slice(at + 1); waiting = null; w(l); } });
  child.on('exit', (code) => { if (waiting) { console.log(`FAIL ${name}: the program ended with ${code}, seed ${seed}`, JSON.stringify(last).slice(0, 2000)); process.exit(1); } });
  child.stdin.on('error', () => {});
  return { ask: (m) => new Promise((ok) => { last = m; waiting = (l) => ok(JSON.parse(l)); child.stdin.write(JSON.stringify(m) + '\n'); }), end: () => child.stdin.end() };
}
function random(seed) {
  let s = Number(seed) >>> 0;
  const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  return { r, int, pick: (l) => l[int(0, l.length - 1)], chance: (p) => r() < p };
}
module.exports = { N, clock, fakeClock, fakeNet, pass, settle, step, reset, program, random, realTimeout };
