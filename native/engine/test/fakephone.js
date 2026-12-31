// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A made-up Android phone on wireless debugging, for tests of the engine as the app: an `adb` that asks here, and scrcpy's server as it
// speaks (video, audio, control). new Phone(folder); await phone.up(); phone.env and phone.app for the app; phone.sessions, phone.ran.
'use strict';
const fs = require('fs'), net = require('net'), path = require('path');
const ROOT = path.join(__dirname, '../../..'), SERIAL = 'PIXEL1';
const u32 = (...l) => { const b = Buffer.alloc(4 * l.length); l.forEach((v, i) => b.writeUInt32BE(v >>> 0, 4 * i)); return b; };

class Phone {
  // video: what a screen shows: {config, frames: [{key, data}]}, H.264
  constructor(folder, video = null, serials = [SERIAL]) {
    video = video || { config: Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 0, 0, 0, 1, 0x68, 1]), frames: [{ key: true, data: Buffer.from([0, 0, 0, 1, 0x65, 1, 2, 3]) }] };
    this.serials = serials; // several phones, one adb: a session's `line` says which
    this.dir = folder; this.video = video; this.sessions = []; this.ran = []; this.calls = []; this.answers = []; this.size = [270, 600];
    // Today's app folder, with what a build fetches into vendor/ made up. Links, so its pages are the real ones.
    this.app = path.join(folder, 'tree', 'linux');
    fs.mkdirSync(path.join(this.app, 'vendor'), { recursive: true });
    for (const f of fs.readdirSync(path.join(ROOT, 'linux'))) if (f !== 'vendor') fs.symlinkSync(path.join(ROOT, 'linux', f), path.join(this.app, f));
    for (const f of ['native', 'shared', 'linux-helper']) if (fs.existsSync(path.join(ROOT, f))) fs.symlinkSync(path.join(ROOT, f), path.join(folder, 'tree', f));
    for (const f of ['scrcpy-server', 'twindesk-relay.jar', 'twindesk-callsound.jar']) fs.writeFileSync(path.join(this.app, 'vendor', f), 'x');
    const bin = path.join(folder, 'bin'), sock = this.sock = path.join(folder, 'adb.sock');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'adb'), `#!${process.execPath}
const s = require('net').connect(${JSON.stringify(sock)}, () => s.write(JSON.stringify(process.argv.slice(2)) + '\\n'));
let b = '', code = 1; s.on('error', () => process.exit(1));
s.on('data', (d) => { b += d; for (let i; (i = b.indexOf('\\n')) >= 0; b = b.slice(i + 1)) { const r = JSON.parse(b.slice(0, i)); if (r.out) process.stdout.write(r.out); if (r.code !== undefined) code = r.code; } });
s.on('end', () => process.stdout.write('', () => process.exit(code)));
process.stdin.on('data', (d) => s.write(JSON.stringify(String(d)) + '\\n')).on('end', () => s.write('null\\n')).on('error', () => {});
`, { mode: 0o755 });
    // No adb server: the list is asked for with 'adb devices'.
    this.env = { PATH: bin + ':' + process.env.PATH, ANDROID_HOME: '', ANDROID_SDK_ROOT: '', TWINDESK_ADB_SERIAL: serials.length > 1 ? '' : SERIAL, ANDROID_ADB_SERVER_PORT: '9' };
  }
  up() {
    this.server = net.createServer((c) => {
      let b = '';
      c.on('error', () => {});
      c.on('data', async (d) => {
        b += d;
        for (let i; (i = b.indexOf('\n')) >= 0;) { // its arguments, then what's typed into it; null: nothing more
          const l = JSON.parse(b.slice(0, i)); b = b.slice(i + 1);
          if (c.typed) c.typed(l);
          if (!Array.isArray(l)) continue;
          c.typed = () => {};
          this._run(l, c).then((r) => { if (r) c.end(JSON.stringify({ code: 0, out: '', ...r }) + '\n'); });
        }
      });
    });
    return new Promise((ok) => this.server.listen(this.sock, ok));
  }
  async _run(a, c) {
    const line = a.join(' ');
    this.ran.push(line);
    for (const [is, r] of this.answers) if (is.test(line)) return typeof r === 'function' ? r(line) : r;
    if (a[0] === 'devices') return { out: `List of devices attached\n${this.serials.map((x) => `${x}\tdevice\n`).join('')}` };
    if (a[0] === 'connect') return { out: 'failed to connect' };
    if (/callsound\.CallSound chats/.test(line)) return { out: 'CHAT com.chat Chat now\nDONE\n' };
    const cs = /callsound\.CallSound (?:call|app) (\S+) ?(\S*)/.exec(line);
    if (cs) { this.calls.push(new Call(this, cs[1], cs[2], c)); return null; }
    const cf = /forward tcp:0 localabstract:(twindesk_call_\w+)/.exec(line);
    if (cf) return { out: await this.calls.find((x) => x.name === cf[1]).listen() + '\n' };
    if (/getprop ro.build.version.sdk/.test(line)) return { out: '35\n' };
    let m = /forward tcp:0 localabstract:scrcpy_(\w+)/.exec(line);
    if (m) return { out: await this._session(m[1]).listen() + '\n' };
    m = /scrcpy\.Server \S+ .*scid=(\w+)/.exec(line);
    if (m) { const s = this._session(m[1]); s.go(line, c); return null; } // it runs until its end
    return {};
  }
  _session(id) {
    let s = this.sessions.find((x) => x.id === id);
    if (!s) this.sessions.push(s = new Session(this, id));
    return s;
  }
  find(fn) { return this.sessions.find((s) => s.kinds && !s.over && fn(s)); }
  control() { return this.find((s) => s.kinds.length === 1 && s.kinds[0] === 'control'); } // the pointer's
  stop() { this.server.close(); for (const s of this.sessions) s.end(); }
}

class Session {
  constructor(phone, id) { this.phone = phone; this.id = id; this.got = Buffer.alloc(0); this.socks = {}; this.ready = new Promise((ok) => { this._ready = ok; }); }
  go(line, c) {
    const no = (k) => new RegExp(`\\b${k}=false`).test(line);
    this.line = line; this.kinds = ['video', 'audio', 'control'].filter((k) => !no(k)); this.proc = c;
    c.on('close', () => { this.over = true; });
    this._ready();
  }
  listen() {
    let n = 0;
    this.server = net.createServer(async (c) => {
      c.on('error', () => {});
      const k = n++;
      await this.ready;
      const kind = this.kinds[k];
      if (!kind) return c.destroy();
      this.socks[kind] = c;
      if (k === 0) c.write(Buffer.concat([Buffer.from([0]), Buffer.from('Pixel'.padEnd(64, '\0'))]));
      if (kind === 'control') c.on('data', (d) => { this.got = Buffer.concat([this.got, d]); });
      if (kind === 'video') { const v = this.phone.video, [w, h] = this.phone.size; c.write(Buffer.concat([Buffer.from('h264'), u32(0x80000000, w, h)])); this._frame(c, 1n << 62n, v.config); v.frames.forEach((f, i) => this._frame(c, (f.key ? 1n << 61n : 0n) | BigInt(i * 40000), f.data)); }
      if (kind === 'audio') { c.write(Buffer.from(/audio_codec=raw/.test(this.line) ? '\0raw' : 'opus')); this._frame(c, 0n, Buffer.alloc(3840, 7)); }
    });
    return new Promise((ok) => this.server.listen(0, '127.0.0.1', () => ok(this.server.address().port)));
  }
  _frame(c, flags, d) { const h = Buffer.alloc(12); h.writeBigUInt64BE(flags, 0); h.writeUInt32BE(d.length, 8); c.write(Buffer.concat([h, d])); }
  copied(text) { const t = Buffer.from(text); this.socks.control.write(Buffer.concat([Buffer.from([0]), u32(t.length), t])); }
  end() { this.over = true; if (this.server) this.server.close(); for (const c of Object.values(this.socks)) c.destroy(); if (this.proc) this.proc.destroy(); }
}
// The helper that hands a call's sound over (native/call-sound).
class Call {
  constructor(phone, name, app, c) {
    this.name = name; this.app = app; this.got = Buffer.alloc(0); this.key = '';
    const say = this.say = (l) => c.write(JSON.stringify({ out: l + '\n' }) + '\n');
    c.typed = (t) => { if (t === null) { this.over = true; c.end('{"code":0}\n'); if (this.server) this.server.close(); } else if (!this.key) { this.key = t.trim(); say('LISTEN'); } };
    c.on('close', () => { this.over = true; });
  }
  listen() {
    this.server = net.createServer((s) => {
      this.sock = s; s.on('error', () => {});
      s.on('data', (d) => { this.got = Buffer.concat([this.got, d]); if (!this.up && this.got.length >= 32) { this.up = this.got.subarray(0, 32).toString('hex') === this.key; this.got = this.got.subarray(32); this.say(this.up ? 'OK made up' : 'ERR failed key'); } });
    });
    return new Promise((ok) => this.server.listen(0, '127.0.0.1', () => ok(this.server.address().port)));
  }
}
module.exports = { Phone, SERIAL };
