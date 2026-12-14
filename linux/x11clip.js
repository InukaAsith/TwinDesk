// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A picture onto the desktop's clipboard through X11 (Xwayland), for KDE Plasma on Wayland: there an app in
// the background can't set the Wayland clipboard (Electron's writes are dropped), wl-copy has no data-control
// and Klipper's D-Bus takes text only. KWin does carry the X11 clipboard over to Wayland apps, focused or
// not, so TwinDesk owns X11's CLIPBOARD itself while it holds a picture from another computer: a small X11
// client in plain Node (no library), on Xwayland's local socket, with the session's MIT-MAGIC-COOKIE.
//
// It answers TARGETS, TIMESTAMP and image/png, the picture whole in one property: with BIG-REQUESTS (Xwayland
// has it) up to 16 MB in one request. KWin's bridge drops pieces of an INCR transfer while the Wayland app
// reads (a second paste got 64 or 128 KB of a 1.6 MB picture), so INCR is only for a server without it.
// When something else is copied (SelectionClear) it lets go of the picture and the connection.
//
//   const x = x11Clipboard();  x.available() → bool;  await x.writePng(buffer) → bool;  x.close()
'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');

const CHUNK = 64 * 1024; // bytes of a picture in one INCR piece (no BIG-REQUESTS)
const XA_ATOM = 4;
const XA_INTEGER = 19;
const PROPERTY_CHANGE_MASK = 0x400000;
const pad4 = (n) => (4 - (n % 4)) % 4;

// ":0", ":1.0", "unix:0": a local display's number; a remote or odd one: null.
function displayNumber(display) {
  const m = /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(String(display || ''));
  return m ? Number(m[1]) : null;
}

// The MIT-MAGIC-COOKIE-1 for display n of this computer in an Xauthority file (big-endian records:
// family, address, number, name, data, each length-prefixed but family).
function cookieFor(file, n, host = os.hostname()) {
  let b;
  try { b = fs.readFileSync(file); } catch (_) { return null; }
  let i = 0;
  const str = () => { const len = b.readUInt16BE(i); const s = b.subarray(i + 2, i + 2 + len); i += 2 + len; return s; };
  let any = null;
  while (i + 2 <= b.length) {
    try {
      const family = b.readUInt16BE(i); i += 2;
      const addr = str().toString('latin1');
      const num = str().toString('latin1');
      const name = str().toString('latin1');
      const data = str();
      if (name !== 'MIT-MAGIC-COOKIE-1' || (num !== '' && num !== String(n))) continue;
      if (family === 0xffff || (family === 256 && addr === host)) return data; // FamilyWild, FamilyLocal
      if (family === 256 && !any) any = data;
    } catch (_) { break; }
  }
  return any;
}

class X11Clip {
  // env: DISPLAY and XAUTHORITY; dir: where the displays' sockets are (tests: a fake X server's).
  constructor(env = process.env, dir = '/tmp/.X11-unix') {
    this.env = env;
    this.dir = dir;
    this.sock = null;
    this.ready = null;
    this.png = null;
    this.atoms = {};
    this.seq = 0;
    this.replies = []; // [{seq, resolve, reject}] in the order the requests went
    this.buf = Buffer.alloc(0);
    this.incr = new Map(); // "requestor:property" -> {data, at}: a picture going in pieces
    this.maxBytes = 65535 * 4; // one request at most (BIG-REQUESTS raises it)
  }

  available() {
    const n = displayNumber(this.env.DISPLAY);
    return n !== null && fs.existsSync(`${this.dir}/X${n}`);
  }

  // Connected, set up, with our window and atoms (once; again after a SelectionClear closed it).
  connect() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const n = displayNumber(this.env.DISPLAY);
      if (n === null) return reject(new Error(`no local X display (${this.env.DISPLAY || 'DISPLAY unset'})`));
      const sock = net.createConnection(`${this.dir}/X${n}`);
      this.sock = sock;
      let setup = true;
      sock.on('error', (e) => { if (setup) reject(e); this._closed(); });
      sock.on('close', () => { if (setup) reject(new Error('X closed the connection')); this._closed(); });
      sock.on('connect', () => {
        const cookie = this.env.XAUTHORITY ? cookieFor(this.env.XAUTHORITY, n) : null;
        const name = Buffer.from(cookie ? 'MIT-MAGIC-COOKIE-1' : '', 'latin1');
        const data = cookie || Buffer.alloc(0);
        const h = Buffer.alloc(12);
        h.write('l', 0, 'latin1'); // little-endian
        h.writeUInt16LE(11, 2);
        h.writeUInt16LE(0, 4);
        h.writeUInt16LE(name.length, 6);
        h.writeUInt16LE(data.length, 8);
        sock.write(Buffer.concat([h, name, Buffer.alloc(pad4(name.length)), data, Buffer.alloc(pad4(data.length))]));
      });
      sock.on('data', (d) => {
        this.buf = Buffer.concat([this.buf, d]);
        if (setup) {
          if (this.buf.length < 8) return;
          const total = 8 + this.buf.readUInt16LE(6) * 4;
          if (this.buf.length < total) return;
          const r = this.buf.subarray(0, total);
          this.buf = this.buf.subarray(total);
          setup = false;
          if (r[0] !== 1) { sock.destroy(); return reject(new Error(`X refused: ${r.subarray(8, 8 + r[1]).toString('latin1') || 'needs authorization'}`)); }
          this._setup(r).then(resolve, reject);
          return;
        }
        this._read();
      });
    });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async _setup(r) {
    const base = r.readUInt32LE(12);
    const vendor = r.readUInt16LE(24);
    const formats = r[29];
    this.root = r.readUInt32LE(40 + vendor + pad4(vendor) + formats * 8);
    this.win = base | 1;
    // CreateWindow: 1x1, InputOnly, never mapped: what owns the selection.
    const w = Buffer.alloc(32);
    w[0] = 1; w[1] = 0; w.writeUInt16LE(8, 2);
    w.writeUInt32LE(this.win, 4); w.writeUInt32LE(this.root, 8);
    w.writeUInt16LE(1, 16); w.writeUInt16LE(1, 18); w.writeUInt16LE(2, 22); // width, height, class InputOnly
    this._send(w);
    for (const a of ['CLIPBOARD', 'TARGETS', 'TIMESTAMP', 'INCR', 'image/png']) this.atoms[a] = await this._atom(a);
    // BIG-REQUESTS: QueryExtension, then its Enable (minor 0), whose reply is the longest request in words.
    const name = Buffer.from('BIG-REQUESTS', 'latin1');
    const q = Buffer.alloc(8 + name.length + pad4(name.length));
    q[0] = 98; q.writeUInt16LE(q.length / 4, 2); q.writeUInt16LE(name.length, 4); name.copy(q, 8);
    const ext = await this._reply(q);
    if (ext[8]) {
      const e = Buffer.alloc(4);
      e[0] = ext[9]; e[1] = 0; e.writeUInt16LE(1, 2);
      this.big = true;
      this.maxBytes = (await this._reply(e)).readUInt32LE(8) * 4;
    }
  }

  _reply(b) {
    const seq = this._send(b);
    return new Promise((resolve, reject) => this.replies.push({ seq, resolve, reject }));
  }

  _send(b) { this.seq = (this.seq + 1) & 0xffff; this.sock.write(b); return this.seq; }

  _atom(name) {
    const s = Buffer.from(name, 'latin1');
    const b = Buffer.alloc(8 + s.length + pad4(s.length));
    b[0] = 16; b.writeUInt16LE(b.length / 4, 2); b.writeUInt16LE(s.length, 4); s.copy(b, 8);
    const seq = this._send(b);
    return new Promise((resolve, reject) => this.replies.push({ seq, resolve: (r) => resolve(r.readUInt32LE(8)), reject }));
  }

  _read() {
    while (this.buf.length >= 32) {
      const kind = this.buf[0];
      const len = kind === 1 ? 32 + this.buf.readUInt32LE(4) * 4 : 32;
      if (this.buf.length < len) return;
      const m = this.buf.subarray(0, len);
      this.buf = this.buf.subarray(len);
      if (kind === 0 || kind === 1) {
        const seq = m.readUInt16LE(2);
        const i = this.replies.findIndex((x) => x.seq === seq);
        if (i >= 0) {
          const [w] = this.replies.splice(i, 1);
          if (kind === 1) w.resolve(m); else w.reject(new Error(`X error ${m[1]}`));
        }
        continue;
      }
      const code = kind & 0x7f;
      if (code === 30) this._request(m); // SelectionRequest
      else if (code === 29) this._lost(); // SelectionClear: something else was copied
      else if (code === 28 && m[16] === 1) this._next(m.readUInt32LE(4), m.readUInt32LE(8)); // PropertyNotify, Deleted
    }
  }

  _prop(win, prop, type, format, data) {
    const size = 24 + data.length + pad4(data.length);
    const big = size / 4 > 65535; // BIG-REQUESTS: length 0, then the length in a word of its own
    const b = Buffer.alloc(size + (big ? 4 : 0));
    const o = big ? 4 : 0;
    b[0] = 18; b[1] = 0; // ChangeProperty, Replace
    if (big) b.writeUInt32LE(b.length / 4, 4); else b.writeUInt16LE(b.length / 4, 2);
    b.writeUInt32LE(win, 4 + o); b.writeUInt32LE(prop, 8 + o); b.writeUInt32LE(type, 12 + o);
    b[16 + o] = format; b.writeUInt32LE(data.length / (format / 8), 20 + o);
    data.copy(b, 24 + o);
    this._send(b);
  }

  _notify(m, property) {
    const e = Buffer.alloc(32);
    e[0] = 31; // SelectionNotify
    m.copy(e, 4, 4, 8); // time
    m.copy(e, 8, 12, 24); // requestor, selection, target
    e.writeUInt32LE(property, 20);
    const b = Buffer.alloc(44);
    b[0] = 25; b[1] = 0; b.writeUInt16LE(11, 2); // SendEvent, no propagate
    b.writeUInt32LE(m.readUInt32LE(12), 4); // to the requestor
    b.writeUInt32LE(0, 8); // no event mask
    e.copy(b, 12);
    this._send(b);
  }

  _request(m) {
    const requestor = m.readUInt32LE(12);
    const target = m.readUInt32LE(20);
    const property = m.readUInt32LE(24) || target; // an old client's None: the target
    const A = this.atoms;
    if (!this.png || m.readUInt32LE(16) !== A.CLIPBOARD) return this._notify(m, 0);
    if (target === A.TARGETS) {
      const list = Buffer.alloc(12);
      [A.TARGETS, A.TIMESTAMP, A['image/png']].forEach((a, i) => list.writeUInt32LE(a, i * 4));
      this._prop(requestor, property, XA_ATOM, 32, list);
    } else if (target === A.TIMESTAMP) {
      const t = Buffer.alloc(4); t.writeUInt32LE(this.time || 0, 0);
      this._prop(requestor, property, XA_INTEGER, 32, t);
    } else if (target === A['image/png']) {
      if (this.png.length + 32 <= this.maxBytes) this._prop(requestor, property, A['image/png'], 8, this.png);
      else {
        // INCR: say how big, then a piece each time the requestor deletes the property.
        const c = Buffer.alloc(4); c.writeUInt32LE(this.png.length, 0);
        const a = Buffer.alloc(16);
        a[0] = 2; a.writeUInt16LE(4, 2); a.writeUInt32LE(requestor, 4); a.writeUInt32LE(0x800, 8); a.writeUInt32LE(PROPERTY_CHANGE_MASK, 12); // ChangeWindowAttributes: event mask
        this._send(a);
        this.incr.set(`${requestor}:${property}`, { data: this.png, at: 0, requestor, property });
        this._prop(requestor, property, A.INCR, 32, c);
      }
    } else return this._notify(m, 0);
    return this._notify(m, property);
  }

  _next(win, prop) {
    const k = `${win}:${prop}`;
    const t = this.incr.get(k);
    if (!t) return;
    const piece = t.data.subarray(t.at, t.at + CHUNK);
    t.at += piece.length;
    this._prop(win, prop, this.atoms['image/png'], 8, piece); // the last one is empty: done
    if (!piece.length) this.incr.delete(k);
  }

  _lost() {
    this.png = null;
    this.close();
  }

  _closed() {
    this.sock = null;
    this.ready = null;
    this.buf = Buffer.alloc(0);
    this.incr.clear();
    for (const w of this.replies.splice(0)) w.reject(new Error('X connection closed'));
  }

  // The picture (a PNG) becomes the clipboard; true once X has made us its owner.
  async writePng(png) {
    if (!Buffer.isBuffer(png) || !png.length) return false;
    await this.connect();
    this.png = png;
    this.incr.clear();
    // SetSelectionOwner, CurrentTime; then GetSelectionOwner, whose reply says it took.
    const b = Buffer.alloc(16);
    b[0] = 22; b.writeUInt16LE(4, 2); b.writeUInt32LE(this.win, 4); b.writeUInt32LE(this.atoms.CLIPBOARD, 8);
    this._send(b);
    const g = Buffer.alloc(8);
    g[0] = 23; g.writeUInt16LE(2, 2); g.writeUInt32LE(this.atoms.CLIPBOARD, 4);
    return (await this._reply(g)).readUInt32LE(8) === this.win;
  }

  close() {
    const s = this.sock;
    this._closed();
    if (s) s.destroy();
  }
}

const x11Clipboard = (env, dir) => new X11Clip(env, dir);

module.exports = { x11Clipboard, X11Clip, cookieFor, displayNumber };
