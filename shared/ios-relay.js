// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The screen of the app's iPhone through the USB cable of a Mac of the mesh (shared/ios-links.js
// says which Mac has it on its cable now): its picture the device's own H.265 (ios-control's helper,
// mac/mesh/ios-cable.js), the window's clicks, wheel, keys and buttons a finger, buttons and a HID
// keyboard there. On any computer of the mesh that shows that iPhone's screen, not only that Mac.
//
//   viewer -> Mac  ios.screen.want {on: true, id, key, pull}   show it here (id: the app's device id;
//                                                              key: a secret of this window)
//                  ios.screen.want {on: false, key}            not any more
//                  ios.screen.want {on: true, key, sync: true} a keyframe now (the window skipped frames)
//                  ios.input {id, key, op, …}                  the window's clicks, wheel, keys, buttons
//   Mac -> viewer  ios.screen.state {key, on, error}          it streams, or why not
//
// The picture goes over HTTPS on the session's port, as a phone's own screen does (nativescreen.js),
// in scrcpy's packets: the guest of the session connects, as for files (fastfile.js). The viewer
// that is the guest GETs it from the Mac (pull: /twindesk/iosscreen, x-twindesk-mirror: key); a Mac
// that is the guest POSTs it to the viewer (/twindesk/mirror, which NativeScreen.request takes by
// its key). The guest pins the host's certificate as the session does. Never through Bluetooth.
'use strict';

const https = require('https');
const crypto = require('crypto');
const P = require('./protocol.js');
const { NativeScreen, HEADER, live } = require('./nativescreen.js');

const T = P.T;
const PULL = '/twindesk/iosscreen';
const PUSH = '/twindesk/mirror';
const START_MS = 15000;
const BEHIND = 4 * 1024 * 1024; // bytes waiting on a viewer's stream: deltas are dropped, a keyframe asked for
const ACTION = { DOWN: 0, UP: 1, MOVE: 2 };

function packet(flags, data) {
  const h = Buffer.alloc(12);
  h.writeBigUInt64BE(flags, 0);
  h.writeUInt32BE(data.length, 8);
  return Buffer.concat([h, data]);
}

function sizePacket(w, h) {
  const b = Buffer.alloc(12);
  b[0] = 0x80;
  b.writeUInt32BE(w, 4);
  b.writeUInt32BE(h, 8);
  return b;
}

// A request to the session's host, its certificate pinned as the session's (fastfile.js _pinned).
function pinned(fx, opts, onResponse, onError) {
  const req = https.request({ host: fx.address, port: fx.port, rejectUnauthorized: false, agent: false, ...opts }, onResponse);
  req.on('error', onError);
  req.on('socket', (sock) => {
    const check = () => {
      const cert = sock.getPeerCertificate() || {};
      if (!fx.fp || !cert.fingerprint256 || P.normFingerprint(cert.fingerprint256) !== fx.fp) req.destroy(new Error('not the paired computer'));
    };
    if ((sock.getPeerCertificate() || {}).fingerprint256) check();
    else sock.once('secureConnect', check);
  });
  return req;
}

// ---- the viewer's side: a phone window's session (phoneview.js), as NativeScreen is ----

class IosRelayScreen extends NativeScreen {
  // hub: the mesh hub (sessions, bus); host: the Mac with its cable; id: the app's device id
  constructor({ hub, host, id }) {
    super({ current: null, sendToClient() {} }, {});
    this.hub = hub;
    this.host = host;
    this.id = id;
    this.secret = crypto.randomBytes(16).toString('hex');
  }

  _send(m) {
    return this.hub.bus.send(this.host, m);
  }

  start() {
    const s = this.hub.sessions.get(this.host);
    if (!s || !s.connected) return Promise.reject(Object.assign(new Error('The Mac it’s on isn’t connected'), { messageKey: 'The Mac it’s on isn’t connected' }));
    if (s.transport === 'ble') return Promise.reject(Object.assign(new Error('Screens need Wi-Fi: the phone is connected through Bluetooth'), { messageKey: 'Screens need Wi-Fi: the phone is connected through Bluetooth' }));
    const fx = s._fxSession && s._fxSession();
    const pull = !!fx && fx.host === false; // we are the guest: we connect
    console.log(`[ios] screen of ${this.id} through ${this.host}: ${pull ? 'we fetch it' : 'it sends it'}`);
    live.set(this.secret, this); // a Mac that is our guest POSTs it here (NativeScreen.request)
    this._send({ t: T.IOS_SCREEN_WANT, on: true, id: this.id, key: this.secret, pull });
    if (pull) this._pull(fx);
    return new Promise((resolve, reject) => {
      this._started = { resolve, reject };
      this._timer = setTimeout(() => this._fail(Object.assign(new Error('The iPhone didn’t answer'), { messageKey: 'The iPhone didn’t answer' })), START_MS);
    });
  }

  _pull(fx, tries = 0) {
    if (this.closed) return;
    const req = pinned(fx, { method: 'GET', path: PULL, headers: { [HEADER]: this.secret } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        console.log(`[ios] screen of ${this.id}: ${res.statusCode} from ${this.host}${tries < 10 ? ', again' : ''}`);
        // The Mac takes the request once it has its viewer: asked a moment before it knew of us, again.
        if (tries < 10 && !this.closed) setTimeout(() => this._pull(fx, tries + 1), 300);
        return;
      }
      console.log(`[ios] screen of ${this.id}: coming from ${this.host}`);
      this._stream(res, { end() {} });
    }, (e) => {
      console.log(`[ios] screen of ${this.id}: ${this.host} not reached (${(e && e.message) || e})`); if (tries < 10 && !this.closed) setTimeout(() => this._pull(fx, tries + 1), 500); });
    req.end();
  }

  // ios.screen.state from the Mac.
  state(m) {
    if (this.closed) return;
    console.log(`[ios] screen of ${this.id}: ${m.on ? 'on' : 'off'}${m.error ? ' (' + String(m.error).slice(0, 200) + ')' : ''}`);
    if (typeof m.error === 'string' && m.error && !m.on) return this._fail(Object.assign(new Error(m.error.slice(0, 200)), { messageKey: m.error.slice(0, 200) }));
    if (m.on) {
      if (this._started) {
        const s = this._started;
        this._started = null;
        clearTimeout(this._timer);
        s.resolve();
      }
    } else this._close('stopped');
  }

  stop() {
    if (!this.closed) this._send({ t: T.IOS_SCREEN_WANT, on: false, key: this.secret });
    this._close('stopped');
  }

  _input(op, m) {
    if (!this.closed) this._send({ t: T.IOS_INPUT, id: this.id, key: this.secret, op, ...m });
  }

  _at(x, y, w, h) {
    return { x: Math.max(0, Math.min(1, x / Math.max(1, w))), y: Math.max(0, Math.min(1, y / Math.max(1, h))) };
  }

  // One finger: the mouse (-2 the window's left button, -1 its own pointer) or a touch here; hover is nothing.
  touch(action, pointerId, x, y, w, h) {
    if (pointerId < -2 || (this.finger != null && this.finger !== pointerId && action !== ACTION.DOWN)) return;
    const a = action === ACTION.DOWN || action === ACTION.MOVE || action === ACTION.UP ? action : -1;
    if (a < 0 || (a === ACTION.MOVE && this.finger == null)) return;
    this.finger = a === ACTION.UP ? null : pointerId;
    this._input('touch', { a, ...this._at(x, y, w, h) });
  }

  mouse(action, x, y, w, h) { this.touch(action, -1, x, y, w, h); }
  scroll(x, y, w, h, hs, vs) { this._input('scroll', { ...this._at(x, y, w, h), hs: Number(hs) || 0, vs: Number(vs) || 0 }); }
  keyCode(code, down) { this._input('key', { code: String(code).slice(0, 32), down: !!down }); return true; }
  key() {}
  tap(keycode) { this._input('button', { b: keycode | 0 }); } // Android's keycodes, as the Mac's IosUsbScreen#tap takes them
  backOrScreenOn() {}
  text() {}

  simple(type) {
    if (type === 17) this._send({ t: T.IOS_SCREEN_WANT, on: true, key: this.secret, sync: true }); // RESET_VIDEO
  }
}

// ios.screen.state from a Mac, to the screen it's for (main.js: bus.on).
function onState(m) {
  const s = live.get(String(m && m.key || ''));
  if (s instanceof IosRelayScreen) s.state(m);
}

// ---- the Mac's side ----

class IosScreenHost {
  // hub: the mesh hub; session(udid): the device's input session (mac/mesh/ios-cable.js use()),
  // started and kept while it's watched; current(udid): the one there is now (after one ended), not
  // counted again; done(udid): not watched any more; udidOf(id): its UDID or ''.
  constructor({ hub, session, current, done, udidOf }) {
    this.hub = hub;
    this.session = session;
    this.current = current || session;
    this.done = done;
    this.udidOf = udidOf;
    this.viewers = new Map(); // key -> { from, id, udid, sink, s, off, behind }
    IosScreenHost.active = this; // the session server's GET route (mesh/server.js)
    hub.bus.on(T.IOS_SCREEN_WANT, (m, from) => this._want(m, from));
    hub.bus.on(T.IOS_INPUT, (m, from) => this._input(m, from));
  }

  _state(v, m) {
    this.hub.bus.send(v.from, { t: T.IOS_SCREEN_STATE, key: v.key, ...m });
  }

  _want(m, from) {
    const key = String(m.key || '');
    if (!/^[0-9a-f]{32}$/.test(key)) return;
    const v0 = this.viewers.get(key);
    if (m.on === false) return void (v0 && v0.from === from && this._end(v0));
    if (m.sync) return void (v0 && v0.from === from && v0.s && v0.s.simple(17));
    if (v0) return;
    const udid = this.udidOf(String(m.id || ''));
    if (!udid) return this.hub.bus.send(from, { t: T.IOS_SCREEN_STATE, key, on: false, error: 'The iPhone isn’t on this Mac’s cable any more' });
    const v = { from, key, id: m.id, udid, sink: null, s: null, off: [], behind: false, lost: 0 };
    this.viewers.set(key, v);
    this._attach(v);
    if (m.pull) return; // the viewer GETs it: request()
    const sess = this.hub.sessions.get(from);
    const fx = sess && sess._fxSession && sess._fxSession();
    if (!fx || fx.host !== false) return this._end(v, 'The Mac can’t reach this computer');
    const req = pinned(fx, { method: 'POST', path: PUSH, headers: { [HEADER]: key, 'content-type': 'application/octet-stream' } }, (res) => res.resume(), () => this._end(v, 'The Mac can’t reach this computer'));
    this._sink(v, req);
  }

  // The device's session (the Mac's own, or its window's when that's open): its picture to this viewer.
  // It ends (the window opened and ours gave way, or closed): the one there is now, a few times.
  _attach(v) {
    for (const f of v.off) f();
    v.off = [];
    const s = v.s ? this.current(v.udid) : this.session(v.udid);
    v.s = s;
    const onSize = (z) => this._write(v, sizePacket(z.width, z.height));
    const onVideo = (p) => {
      if (p.config) v.config = p.data;
      this._frame(v, p);
    };
    const onClosed = () => {
      if (this.viewers.get(v.key) !== v) return;
      if (++v.lost > 3) return this._end(v, 'The connection to the iPhone ended');
      setTimeout(() => {
        if (this.viewers.get(v.key) !== v) return;
        this._attach(v);
        v.waitKey = true;
        v.s.simple(17);
      }, 500);
    };
    s.on('size', onSize);
    s.on('video', onVideo);
    s.on('closed', onClosed);
    v.off.push(() => { s.off('size', onSize); s.off('video', onVideo); s.off('closed', onClosed); });
  }

  // GET /twindesk/iosscreen from a viewer that is our guest (the session's server): true when it was one.
  request(req, res) {
    if (!String(req.url || '').startsWith(PULL)) return false;
    const v = this.viewers.get(String(req.headers[HEADER] || ''));
    if (req.method !== 'GET' || !v || v.sink) {
      res.writeHead(403);
      res.end();
      return true;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    if (res.flushHeaders) res.flushHeaders();
    this._sink(v, res);
    return true;
  }

  // The stream is there: what the picture is so far (size, parameter sets), then a keyframe.
  _sink(v, out) {
    v.sink = out;
    out.on('close', () => this._end(v));
    out.on('error', () => this._end(v));
    if (v.s.size) out.write(sizePacket(v.s.size.width, v.s.size.height));
    // The parameter sets, sent once at the stream's start: the session keeps the latest (a session
    // already running for an earlier window, or the Mac's own, sends them no more).
    const config = v.config || v.s.config;
    if (config) out.write(packet(1n << 62n, config));
    v.s.simple(17);
    v.waitKey = true;
    this._state(v, { on: true });
  }

  _write(v, b) {
    if (v.sink && !v.sink.destroyed) v.sink.write(b);
  }

  _frame(v, p) {
    if (!v.sink || v.sink.destroyed) return;
    if (p.config) return void v.sink.write(packet(1n << 62n, p.data));
    // Behind (a slow link): deltas wait for the next keyframe rather than queue up.
    if (v.sink.writableLength > BEHIND && !p.key) {
      if (!v.behind) { v.behind = true; v.s.simple(17); }
      return;
    }
    if (v.waitKey && !p.key) return;
    v.waitKey = false;
    v.behind = false;
    const flags = BigInt(Math.max(0, Math.floor(p.pts) || 0)) & ((1n << 61n) - 1n);
    v.sink.write(packet(flags | (p.key ? 1n << 61n : 0n), p.data));
  }

  _end(v, error) {
    if (this.viewers.get(v.key) !== v) return;
    this.viewers.delete(v.key);
    for (const f of v.off) f();
    if (v.sink && !v.sink.destroyed) try { v.sink.end(); } catch (_) { /* gone */ }
    this._state(v, error ? { on: false, error } : { on: false });
    if (![...this.viewers.values()].some((x) => x.udid === v.udid)) this.done(v.udid);
  }

  // The session with a viewer ended: its windows with it.
  dropFrom(from) {
    for (const v of [...this.viewers.values()]) if (v.from === from) this._end(v);
  }

  _input(m, from) {
    const v = this.viewers.get(String(m.key || ''));
    if (!v || v.from !== from || !v.s) return;
    const s = v.s;
    const n = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);
    switch (m.op) {
      case 'touch': if ([ACTION.DOWN, ACTION.MOVE, ACTION.UP].includes(m.a)) s.touch(m.a, -1, n(m.x), n(m.y), 1, 1); break;
      case 'scroll': s.scroll(n(m.x), n(m.y), 1, 1, Number(m.hs) || 0, Number(m.vs) || 0); break;
      case 'key': if (typeof m.code === 'string' && m.code.length <= 32) s.keyCode(m.code, !!m.down); break;
      case 'button': s.tap(m.b | 0); break;
      default: break;
    }
  }
}

module.exports = { IosRelayScreen, IosScreenHost, onState, PULL };
