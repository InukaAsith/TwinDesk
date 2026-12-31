// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The made-up world today's clipboards run in for clip.js and clipone.js: its clock, its clipboard (which answers late,
// fails, or drops what's written when it's told to), and the comparison with the C++ ones, which clipworld.h is for.
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const Module = require('module');
const path = require('path');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const random = (n) => () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const { merge } = require(path.join(ROOT, 'shared/histkeep.js'));
const real = { print: console.log, immediate: setImmediate };
const settle = async () => { for (let k = 0; k < 3; k++) await new Promise((ok) => real.immediate(ok)); };
process.on('unhandledRejection', () => {}); // a clipboard that couldn't be read

// ---- the made-up world the JavaScript ones run in ----

let w = null;
Date.now = () => (w ? w.time : 0);
const timer = (fn, ms, every) => { const t = { id: ++w.next, at: w.time + (ms || 0), ms, fn, every, unref() {} }; w.timers.push(t); return t; };
global.setTimeout = (fn, ms) => timer(fn, ms, false);
global.setInterval = (fn, ms) => timer(fn, ms, true);
global.clearTimeout = global.clearInterval = (t) => { if (t && w) w.timers = w.timers.filter((x) => x !== t); };
console.log = (...a) => (w ? w.say(['log', a.join(' ')]) : real.print(...a));
console.error = (...a) => /clipboard not sent: busy/.test(a.join(' ')) || w.say(['log', a.join(' ').replace(/ picture not copied:.*/, ' picture not copied')]);

const picture = (png, look, huge) => ({
  look, isEmpty: () => false, getSize: () => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }),
  toPNG: () => (huge ? Buffer.alloc(10 * 1024 * 1024 + 1) : png),
  resize: () => picture(png, look, huge), toDataURL: () => `data:${look}`, toBitmap: () => Buffer.from([...look].map((c) => parseInt(c, 16) << 4)),
});
const none = { isEmpty: () => true };
const nativeImage = { createEmpty: () => none, createFromBuffer: (b) => (b.toString('latin1', 24, 27) === 'BAD' ? none : picture(b, sha(b))) };
const electronBoard = Object.fromEntries(['readText', 'writeText', 'availableFormats', 'readBuffer', 'readImage', 'writeImage'].map((k) => [k, (...a) => w.board[k](...a)]));
const load = Module._load;
Module._load = function (name, ...a) { return name === 'electron' ? { nativeImage, clipboard: electronBoard } : load.call(this, name, ...a); };
const Otp = require(path.join(ROOT, 'shared/otp.js'));
Otp.isQuiet = (t) => !!w.quiet && t === w.quiet;

class World {
  constructor(o) {
    Object.assign(this, { sys: o.sys, set: { ...o.set }, state: o, said: [], time: 1700000000000, next: 0, timers: [], hold: false, lands: true, anew: false, asked: [], on: { text: '', picture: null, formats: [], concealed: false, remote: false }, quiet: '' });
    w = this;
    this.board = {
      readText: () => this.ask('text', () => this.on.text),
      writeText: (t) => this.ask('put', () => { this.say(['put', t]); if (this.lands) this.on = { text: t, picture: null, formats: ['text/plain'] }; }),
      availableFormats: () => this.on.formats,
      readBuffer: (f) => Buffer.alloc(this.on.concealed && f === 'ExcludeClipboardContentFromMonitorProcessing' ? 1 : 0),
      readImage: () => this.ask('picture', () => this.on.picture || none),
      writeImage: (i) => this.ask('put', () => { this.say(['put picture', i.look]); this.on = { text: '', picture: this.anew ? picture(i.toPNG(), sha(i.look)) : i, formats: ['image/png'] }; }),
    };
    this.helper = Object.assign(new EventEmitter(), {
      running: true, send: (n, a) => this.say(['watch', a.on]),
      request: (n) => (n === 'clipboardText' ? this.ask('text', () => ({ text: this.on.text, files: this.on.files ? ['/a'] : [] })) : Promise.resolve(n === 'fileSource' ? { front: '', files: this.on.files ? ['/a'] : [] } : { concealed: !!this.on.concealed, remote: !!this.on.remote })),
    });
  }
  say(m) { this.said.push(m); }
  ask(what, fn) { return this.hold ? new Promise((ok, no) => this.asked.push({ what, go: (good) => { if (!good) return no(new Error('busy')); return ok(fn()); } })) : Promise.resolve(fn()); }
  // As shared/histkeeper.js sits on it: what it's told of each copy, and of Clear.
  kept() {
    if (!this.clip._remember) return; // the files' clipboard has no history
    const c = this.clip, add = c._remember.bind(c), clear = c.clearHistory.bind(c);
    c._remember = (...a) => { add(...a); const h = c.history[0]; if (h) this.say(['remembered', h.image ? null : { dir: h.dir, at: h.at, text: h.text, size: h.size, pinned: !!h.pinned }]); };
    c.clearHistory = () => { this.say(['cleared']); clear(); };
  }
  async pass(ms) {
    for (const end = this.time + ms; ;) {
      const t = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!t) { this.time = end; return; }
      this.time = t.at;
      if (t.every) { t.at += t.ms; t.id = ++this.next; } else this.timers = this.timers.filter((x) => x !== t);
      t.fn();
      await settle();
    }
  }
  async op(m) {
    for (const x of m.op === 'meanwhile' ? m.ops : [m]) await this.act(x);
    this.say(['view', typeof this.clip.view === 'function' ? this.clip.view() : this.clip.view, this.asked.map((x) => x.what).join(' ')]);
  }
  async act(m) {
    const c = this.clip;
    switch (m.op) {
      case 'pass': await this.pass(m.ms); break;
      case 'set': Object.assign(this.set, m.set); if (m.apply) (c.applySettings || c.apply).call(c); break;
      case 'state': Object.assign(this.state, m.state); break;
      case 'board': Object.assign(this, { hold: !!m.hold, lands: !m.lost, anew: !!m.anew }); break;
      case 'answer': for (let n = m.n; n-- && this.asked.length;) { const a = this.asked.shift(); a.go(!m.fails || a.what === 'picture'); await settle(); } break;
      case 'copy': {
        const b = m.png && Buffer.from(m.png, 'base64');
        this.on = { text: m.text || '', picture: b ? picture(b, sha(b), m.huge) : null, formats: m.formats, concealed: !!m.concealed, remote: !!m.remote, files: !!m.files };
        if (m.tell) this.tell(m);
        break;
      }
      case 'quiet': this.quiet = m.text; break;
      case 'switch': c.sendIfChanged(m.why); break;
      case 'request': c.request(); break;
      case 'again': c.copyHistory(m.n); break;
      case 'clear': c.clearHistory(); break;
      case 'kept': c.history = merge(c.history, m.items, m.max); break;
      case 'pin': c.pinHistory(m.n, m.on); break;
      default: this.own(m);
    }
    await settle();
  }
}

const picks = (any) => ({ chance: (p) => any() < p, pick: (l) => l[Math.floor(any() * l.length)], n: (k) => Math.floor(any() * k) });
const png = (n, bytes, dims = [1 + (n % 50), 1 + (n % 30)], word = 'ok ') => {
  const b = Buffer.alloc(Math.max(28, bytes), n & 255);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
  b.writeUInt32BE(dims[0], 16); b.writeUInt32BE(dims[1], 20); b.write(word, 24, 'latin1');
  return b;
};
const PART = 256 * 1024;

// begin(any, sys) → what a conversation starts with; talk(any, world) → its ops, one after the other.
async function compare({ World, begin, talk, what }) {
  const [program, runs = '400', seed0 = String(Date.now() % 1e6)] = process.argv.slice(2);
  const lines = [], want = [], from = [];
  for (let k = 0; k < Number(runs); k++) {
    const seed = Number(seed0) + k, sys = ['linux', 'windows', 'mac'][k % 3], any = random(seed), b = begin(any, sys);
    w = new World(JSON.parse(JSON.stringify(b)));
    w.begin(b);
    w.kept();
    const put = (m) => { lines.push(JSON.stringify(m)); want.push(JSON.stringify(w.said.splice(0))); from.push(`seed ${seed} ${sys}`); };
    put(b);
    for (const m of talk(any, w)) { const o = JSON.parse(JSON.stringify(m)); await w.op(o); put(o); }
    lines.push('{"op":"end"}'); want.push('[]'); from.push('end');
  }
  w = null;
  const c = cp.spawnSync(program, { input: `${lines.join('\n')}\n`, maxBuffer: 1 << 30 });
  const got = c.stdout.toString().split('\n');
  // A picture's id is made up by each: told by which one it is. And half an emoji isn't kept by the C++ one.
  const same = () => { const ids = new Map(); return (s) => s.replace(/"id":"([0-9a-f]{16})"/g, (_, x) => { if (!ids.has(x)) ids.set(x, ids.size); return `"id":${ids.get(x)}`; }); };
  let a = same(), b = same(), things = 0;
  for (let k = 0; k < want.length; k++) {
    if (from[k] === 'end') { a = same(); b = same(); }
    const x = a(want[k]).replace(/\\ud83d(?=")/g, ''), y = b(got[k] || 'nothing');
    if (x !== y) {
      const tidy = (v) => v.replace(/([\w+/])\1{30,}/g, '$1..'), [p, q] = [tidy(x), tidy(y)];
      let at = 0;
      while (p[at] === q[at] && at < p.length) at++;
      const was = lines.slice(Math.max(0, k - 12), k + 1).filter((_, i, all) => from[k - all.length + 1 + i] === from[k]);
      real.print(`${from[k]}, step ${k}:\n${was.map((v) => `  ${tidy(v).slice(0, 300)}`).join('\n')}\n js  ${p.slice(Math.max(0, at - 200), at + 300)}\n cpp ${q.slice(Math.max(0, at - 200), at + 300)}\n${String(c.stderr).slice(0, 3000)}`);
      process.exit(1);
    }
    things += JSON.parse(x).length;
  }
  assert.strictEqual(c.status, 0, String(c.stderr).slice(0, 3000));
  real.print(`${what}: ${runs} conversations, ${want.length} steps, ${things} things said, the same with both (seed ${seed0})`);
  process.exit(0);
}

module.exports = { ROOT, picks, EventEmitter, World, compare: (o) => compare(o).catch((e) => { real.print(e); process.exit(1); }), png, PART };
