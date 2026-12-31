// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A stand-in for the window (native/shell), for tests of the engine as the app (app.cpp): it speaks the three pipes, opens no
// window, and asks what a page asks. new Win(program, app folder, data folder, env); await win.up(); win.call('pair', …); win.state
'use strict';
const cp = require('child_process');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(what, fn, ms = 20000) { for (const end = Date.now() + ms; ; await sleep(25)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } }

class Win {
  constructor(exe, app, data, env = {}, screen = { width: 1280, height: 800 }) {
    this.log = ''; this.said = []; this.waiting = new Map(); this.n = 0; this.id = 0; this.state = null; this.code = null; this.opened = [];
    const r = { x: 0, y: 0, ...screen };
    this.answers = { hello: { dark: false, accent: '', pid: process.pid, displays: [{ id: 1, label: 'One', bounds: r, workArea: r, native: r, scaleFactor: 1, primary: true, rotation: 0 }] }, lock: true, image: PNG, folder: data, 'tray.new': true, dialog: [], open: true, key: true };
    this.p = cp.spawn(exe, [app, '--user-data-dir=' + data], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe', 'pipe'] });
    for (const o of [this.p.stdout, this.p.stderr]) o.on('data', (d) => { this.log += d; });
    for (const s of this.p.stdio.slice(3)) s.on('error', () => {});
    this.p.on('exit', (c, s) => { this.code = s || c; });
    let b = Buffer.alloc(0);
    this.p.stdio[3].on('data', (d) => { for (b = Buffer.concat([b, d]); b.length >= 4 && b.length >= 4 + b.readUInt32LE(0);) { const n = b.readUInt32LE(0), m = JSON.parse(b.subarray(4, 4 + n)); b = b.subarray(4 + n); this._on(m); } });
  }
  _put(fd, m) { const s = Buffer.from(JSON.stringify(m)), h = Buffer.alloc(4); h.writeUInt32LE(s.length); this.p.stdio[fd].write(Buffer.concat([h, s])); }
  event(m) { this._put(4, m); }
  _on(m) {
    const v = this.answers[m.op] === undefined ? null : this.answers[m.op];
    if (m.s) this._put(5, { v });
    else if (m.i) this.event({ r: m.i, v });
    if (m.op === 'win.new') this.id = m.id;
    else if (m.op === 'win.load') for (const at of ['commit', 'done']) this.event({ e: 'load', id: this.id, at });
    else if (m.op === 'open') this.opened.push(m.url || m.path);
    else if (m.op === 'win.js') {
      const a = /^window\.__td&&__td\("[0-9a-f]+",(.*)\)$/s.exec(m.code);
      if (!a) return;
      const x = JSON.parse(a[1]);
      if (x.c === 'state') this.state = x.a[0];
      else if (x.c) this.said.push(x);
      else if (this.waiting.has(x.r)) { const [ok, no] = this.waiting.get(x.r); this.waiting.delete(x.r); x.e ? no(new Error(x.e)) : ok(x.v); }
    }
  }
  up() { return until('up: ' + this.log.slice(-800), () => { if (this.code !== null) throw new Error(`it ended (${this.code}): ${this.log.slice(-800)}`); return this.state && this.state.host.on; }); }
  call(name, ...args) {
    const r = ++this.n;
    return new Promise((ok, no) => { this.waiting.set(r, [ok, no]); this.event({ e: 'page', id: this.id, m: JSON.stringify(['invoke', name, args.map((a) => (a === undefined ? { $u: 1 } : a)), r]) }); });
  }
  async quit() {
    this.event({ e: 'quit' });
    for (let k = 0; k < 200 && this.code === null; k++) await sleep(25);
    if (this.code === null) this.p.kill('SIGKILL');
    return this.code;
  }
}
module.exports = { Win, until, sleep };
