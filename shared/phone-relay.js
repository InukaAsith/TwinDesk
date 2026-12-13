// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's screen through another computer of the mesh: the one that has it, shown and used on any
// computer that shows that phone's screen, not only there.
//   - an iPhone on a computer's USB cable (shared/ios-mesh.js, ios-links.js says whose): its picture
//     the device's own H.265 (ios-control's helper), the window's clicks, wheel, keys and buttons a
//     finger, buttons and a HID keyboard there;
//   - an Android phone on the computer it's connected to, with its wireless debugging or cable
//     (shared/android-relay.js): its picture scrcpy's H.264, the window's input scrcpy's.
// Each kind is a source of the host (ScreenHost.add); the viewer's side is the same for both.
//
//   viewer -> host  ios.screen.want {on: true, id, key, pull}   show it here (id: the phone's device id;
//                                                               key: a secret of this window)
//                   ios.screen.want {on: false, key}            not any more
//                   ios.screen.want {on: true, key, sync: true} a keyframe now (the window skipped frames)
//                   ios.input {id, key, op, …}                  the window's clicks, wheel, keys, buttons
//   host -> viewer  ios.screen.state {key, on, error}          it streams, or why not
// (named ios.* from when only an iPhone came this way: computers of that version still use them)
//
// The picture goes over HTTPS on the session's port, as a phone's own screen does (nativescreen.js),
// in scrcpy's packets: the guest of the session connects, as for files (fastfile.js). The viewer
// that is the guest GETs it from the host (pull: /twindesk/iosscreen, x-twindesk-mirror: key); a host
// that is the guest POSTs it to the viewer (/twindesk/mirror, which NativeScreen.request takes by
// its key). The guest pins the host's certificate as the session does. Never through Bluetooth.
'use strict';

const https = require('https');
const crypto = require('crypto');
const P = require('./protocol.js');
const PhoneScreenGate = require('./phone-screen-gate.js'); // the Phone screen plugin's switch
const { NativeScreen, HEADER, live } = require('./nativescreen.js');

const T = P.T;
const PULL = '/twindesk/iosscreen';
const PUSH = '/twindesk/mirror';
const START_MS = 15000;
const BEHIND = 4 * 1024 * 1024; // bytes waiting on a viewer's stream: deltas are dropped, a keyframe asked for
const ACTION = { DOWN: 0, UP: 1, MOVE: 2 };
const RESET_VIDEO = 17;
const PANELS = [5, 6, 7, 11]; // scrcpy's expand notifications, expand settings, collapse panels, rotate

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

const said = (text) => Object.assign(new Error(text), { messageKey: text });

// ---- the viewer's side: a phone window's session (phoneview.js), as NativeScreen is ----

class RelayScreen extends NativeScreen {
  // hub: the mesh hub (sessions, bus); host: the computer that has the phone; id: the phone's device id;
  // os: 'ios' | 'android' (phoneview.js: whose keyboard the window's keys are for)
  constructor({ hub, host, id, os = 'ios' }) {
    super({ current: null, sendToClient() {} }, {});
    this.hub = hub;
    this.host = host;
    this.id = id;
    this.os = os === 'android' ? 'android' : 'ios';
    this.secret = crypto.randomBytes(16).toString('hex');
  }

  _send(m) {
    return this.hub.bus.send(this.host, m);
  }

  start() {
    const s = this.hub.sessions.get(this.host);
    const ios = this.os === 'ios';
    if (!s || !s.connected) return Promise.reject(said(ios ? 'The Mac it’s on isn’t connected' : 'The computer the phone is on isn’t connected'));
    if (s.transport === 'ble') return Promise.reject(said('Screens need Wi-Fi: the phone is connected through Bluetooth'));
    const fx = s._fxSession && s._fxSession();
    const pull = !!fx && fx.host === false; // we are the guest: we connect
    console.log(`[relay] screen of ${this.id} through ${this.host}: ${pull ? 'we fetch it' : 'it sends it'}`);
    live.set(this.secret, this); // a host that is our guest POSTs it here (NativeScreen.request)
    this._send({ t: T.IOS_SCREEN_WANT, on: true, id: this.id, key: this.secret, pull });
    if (pull) this._pull(fx);
    return new Promise((resolve, reject) => {
      this._started = { resolve, reject };
      this._timer = setTimeout(() => this._fail(said(ios ? 'The iPhone didn’t answer' : 'The phone didn’t answer')), START_MS);
    });
  }

  _pull(fx, tries = 0) {
    if (this.closed) return;
    const req = pinned(fx, { method: 'GET', path: PULL, headers: { [HEADER]: this.secret } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        console.log(`[relay] screen of ${this.id}: ${res.statusCode} from ${this.host}${tries < 10 ? ', again' : ''}`);
        // The host takes the request once it has its viewer: asked a moment before it knew of us, again.
        if (tries < 10 && !this.closed) setTimeout(() => this._pull(fx, tries + 1), 300);
        return;
      }
      console.log(`[relay] screen of ${this.id}: coming from ${this.host}`);
      this._stream(res, { end() {} });
    }, (e) => {
      console.log(`[relay] screen of ${this.id}: ${this.host} not reached (${(e && e.message) || e})`); if (tries < 10 && !this.closed) setTimeout(() => this._pull(fx, tries + 1), 500); });
    req.end();
  }

  // ios.screen.state from the host.
  state(m) {
    if (this.closed) return;
    console.log(`[relay] screen of ${this.id}: ${m.on ? 'on' : 'off'}${m.error ? ' (' + String(m.error).slice(0, 200) + ')' : ''}`);
    if (typeof m.error === 'string' && m.error && !m.on) return this._fail(said(m.error.slice(0, 200)));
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
  tap(keycode) { this._input('button', { b: keycode | 0 }); } // Android's keycodes, as IosUsbScreen#tap and scrcpy take them
  backOrScreenOn(action) { if (this.os === 'android') this._input('back', { a: action === ACTION.UP ? ACTION.UP : ACTION.DOWN }); }
  setDisplayPower(on) { if (this.os === 'android') this._input('power', { on: !!on }); }
  text() {}

  simple(type) {
    if (type === RESET_VIDEO) this._send({ t: T.IOS_SCREEN_WANT, on: true, key: this.secret, sync: true });
    else if (this.os === 'android' && PANELS.includes(type)) this._input('simple', { type });
  }
}

// ios.screen.state from a host, to the screen it's for (ScreenHost: bus.on).
function onState(m) {
  const s = live.get(String(m && m.key || ''));
  if (s instanceof RelayScreen) s.state(m);
}

// ---- the host's side: the phones this computer has, for the computers that show one ----

class ScreenHost {
  // The one of this hub: the session server's GET route (mesh/server.js) takes it from ScreenHost.active.
  static of(hub) {
    if (!ScreenHost.active || ScreenHost.active.hub !== hub) ScreenHost.active = new ScreenHost({ hub });
    return ScreenHost.active;
  }

  constructor({ hub }) {
    this.hub = hub;
    this.sources = [];
    this.viewers = new Map(); // key -> { from, id, src, dev, sink, s, off, behind }
    ScreenHost.active = this;
    hub.bus.on(T.IOS_SCREEN_WANT, (m, from) => this._want(m, from));
    hub.bus.on(T.IOS_INPUT, (m, from) => this._input(m, from));
    hub.bus.on(T.IOS_SCREEN_STATE, (m) => onState(m)); // for the screens shown here
    if (hub.on) hub.on('peerRemoved', (pid) => this.dropFrom(pid));
  }

  // A kind of phone this computer has: {find(id) -> its device here ('' none), use(dev): its session,
  // started and kept while it's watched; current(dev): the one there is now (after one ended), not
  // counted again; done(dev): not watched any more; input(s, m)?: a viewer's ios.input on that
  // session (else as an iPhone's, 0…1 of the picture)}.
  add(src) {
    this.sources.push(src);
    return this;
  }

  _state(v, m) {
    this.hub.bus.send(v.from, { t: T.IOS_SCREEN_STATE, key: v.key, ...m });
  }

  _find(id) {
    for (const src of this.sources) {
      const dev = src.find(id);
      if (dev) return { src, dev };
    }
    return null;
  }

  _want(m, from) {
    const key = String(m.key || '');
    if (!/^[0-9a-f]{32}$/.test(key)) return;
    const v0 = this.viewers.get(key);
    if (m.on === false) return void (v0 && v0.from === from && this._end(v0));
    if (m.sync) return void (v0 && v0.from === from && v0.s && v0.s.simple(RESET_VIDEO));
    if (v0) return;
    if (!PhoneScreenGate.on) return this.hub.bus.send(from, { t: T.IOS_SCREEN_STATE, key, on: false, error: 'Phone screen is off on that computer' });
    const f = this._find(String(m.id || ''));
    if (!f) return this.hub.bus.send(from, { t: T.IOS_SCREEN_STATE, key, on: false, error: 'The phone isn’t on this computer any more' });
    const v = { from, key, id: m.id, src: f.src, dev: f.dev, sink: null, s: null, off: [], behind: false, lost: 0 };
    this.viewers.set(key, v);
    this._attach(v);
    if (m.pull || this.viewers.get(key) !== v) return; // the viewer GETs it: request(); or it ended at once
    const sess = this.hub.sessions.get(from);
    const fx = sess && sess._fxSession && sess._fxSession();
    if (!fx || fx.host !== false) return this._end(v, 'This computer can’t be reached from there');
    const req = pinned(fx, { method: 'POST', path: PUSH, headers: { [HEADER]: key, 'content-type': 'application/octet-stream' } }, (res) => res.resume(), () => this._end(v, 'This computer can’t be reached from there'));
    this._sink(v, req);
  }

  // The device's session (our own, or its window's when that's open): its picture to this viewer.
  // It ends (the window opened and ours gave way, or closed): the one there is now, a few times.
  _attach(v) {
    for (const f of v.off) f();
    v.off = [];
    let s = null;
    try {
      s = v.s ? v.src.current(v.dev) : v.src.use(v.dev);
    } catch (e) { // a source that fails ends this viewer, never the app (and with it the mesh)
      console.log(`[relay] screen of ${v.id} for ${v.from}: ${(e && e.stack) || e}`);
      return void this._end(v, 'The phone’s screen couldn’t start here');
    }
    if (!s) return void this._end(v, 'The phone isn’t on this computer any more'); // it left: nothing to show
    v.s = s;
    const onSize = (z) => { v.size = z; this._write(v, sizePacket(z.width, z.height)); };
    const onVideo = (p) => {
      if (p.config) v.config = p.data;
      this._frame(v, p);
    };
    const onClosed = (why) => {
      if (this.viewers.get(v.key) !== v) return;
      if (++v.lost > 3) return this._end(v, typeof why === 'string' && why && why !== 'stopped' ? why.slice(0, 200) : 'The connection to the phone ended');
      setTimeout(() => {
        if (this.viewers.get(v.key) !== v) return;
        this._attach(v);
        if (this.viewers.get(v.key) !== v) return;
        v.waitKey = true;
        v.s.simple(RESET_VIDEO);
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

  // The picture's size so far: what the session said (an iPhone's .size, scrcpy's width × height).
  _size(v) {
    const s = v.s;
    if (v.size) return v.size;
    if (s.size) return s.size;
    return s.width && s.height ? { width: s.width, height: s.height } : null;
  }

  // The stream is there: what the picture is so far (size, parameter sets), then a keyframe.
  _sink(v, out) {
    v.sink = out;
    out.on('close', () => this._end(v));
    out.on('error', () => this._end(v));
    const z = this._size(v);
    if (z) out.write(sizePacket(z.width, z.height));
    // The parameter sets, sent once at the stream's start: the session keeps the latest (a session
    // already running for an earlier window, or our own, sends them no more).
    const config = v.config || v.s.config;
    if (config) out.write(packet(1n << 62n, config));
    v.s.simple(RESET_VIDEO);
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
      if (!v.behind) { v.behind = true; v.s.simple(RESET_VIDEO); }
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
    if (![...this.viewers.values()].some((x) => x.src === v.src && x.dev === v.dev)) v.src.done(v.dev);
  }

  // The session with a viewer ended: its windows with it.
  // The Phone screen plugin turned off: every phone's screen this computer shows elsewhere ends.
  endAll() {
    for (const v of [...this.viewers.values()]) this._end(v, 'Phone screen is off on that computer');
  }

  dropFrom(from) {
    for (const v of [...this.viewers.values()]) if (v.from === from) this._end(v);
  }

  _input(m, from) {
    const v = this.viewers.get(String(m.key || ''));
    if (!v || v.from !== from || !v.s) return;
    const s = v.s;
    const n = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);
    const op = { ...m, x: n(m.x), y: n(m.y) };
    if (v.src.input) {
      try { v.src.input(s, op, this._size(v)); } catch (e) { console.log(`[relay] input for ${v.id}: ${(e && e.message) || e}`); }
      return;
    }
    switch (m.op) {
      case 'touch': if ([ACTION.DOWN, ACTION.MOVE, ACTION.UP].includes(m.a)) s.touch(m.a, -1, op.x, op.y, 1, 1); break;
      case 'scroll': s.scroll(op.x, op.y, 1, 1, Number(m.hs) || 0, Number(m.vs) || 0); break;
      case 'key': if (typeof m.code === 'string' && m.code.length <= 32) s.keyCode(m.code, !!m.down); break;
      case 'button': s.tap(m.b | 0); break;
      default: break;
    }
  }
}

module.exports = { RelayScreen, ScreenHost, onState, PULL, ACTION, PANELS };
