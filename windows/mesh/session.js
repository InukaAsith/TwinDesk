// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// One Session per remote device. It hides how the link came about:
//   guest — we dialled the device (a Link from links.js), the usual case;
//   host  — the device dialled our server (a server ctx from server.js).
// A device can have both at once for a moment (mutual pairs); the guest link is used then.
// Feature code uses a Session exactly as it used to use the one-to-one peer: on(type | 'welcome' |
// 'closed'), onState(), send(), inject(), status, lastRx, bufferedAmount, snapshot().
// As a host this PC is in its non-native role, so every message goes through P.swapRole both ways,
// with per-session state (like peer.js). A Session only ever sees its own device's messages.
//
// Sessions (the hub) binds a LinkManager and a Server and keeps one Session per device id.
'use strict';

const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const MeshFx = require('../../shared/meshfx.js');

// The Mac's apps (app.*) only come from a Mac; app windows (papp.*) with a PC or a Linux computer.
const MAC_ONLY = /^app\./;

class Session extends EventEmitter {
  // fxShared: the receivers' fast-file hooks, the same for every session (the facade's fx, hub.js).
  constructor(id, { server = null, fxShared = null } = {}) {
    super();
    this.id = id;
    this.server = server;
    this.name = '';
    this.link = null; // guest role: Link (links.js)
    this.ctx = null; // host role: authenticated server ctx
    this.handlers = new Map();
    this.stateFns = [];
    this.unknown = new Set();
    this.swapIn = P.newRoleSwapState('');
    this.swapOut = P.newRoleSwapState('');
    this._subscribed = new WeakSet();
    this._up = false;
    this._linkMesh = false; // the guest link's welcome said mesh: 1
    this.meshCapable = false; // the device speaks the mesh (hello/welcome `mesh: 1`); set when it comes up
    this.taps = []; // hub: fn(msg) -> true when it consumed the message (see _deliver)
    this.lifeFns = []; // hub: fn(up) when the device becomes connected or stops being connected
    // Fast files (shared/meshfx.js): this device's file bytes over HTTPS, when both apps can.
    this.fx = MeshFx.sessionFx(this, fxShared || MeshFx.hooks());
  }

  // What FastFiles needs of the live connection (the guest link first, as send() does), or null.
  _fxSession() {
    if (this.linkUp) return MeshFx.guestInfo(this.link, this.transport);
    if (this.hostUp) return MeshFx.hostInfo(this.ctx, this.transport);
    return null;
  }

  // Hub hooks. A tap sees every message of this device before the handlers; returning true
  // keeps the message away from them.
  tap(fn) {
    this.taps.push(fn);
  }

  onLife(fn) {
    this.lifeFns.push(fn);
  }

  // Re-read the connection state and fire onLife when it changed (the hub calls it once at attach).
  refresh() {
    this._sync();
  }

  // ---- what features use (same as the one-to-one peer) ----

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }

  onState(fn) {
    this.stateFns.push(fn);
  }

  get linkUp() {
    return !!(this.link && this.link.authed);
  }

  get hostUp() {
    return !!(this.ctx && this.ctx.authed);
  }

  get connected() {
    return this.linkUp || this.hostUp;
  }

  get role() {
    return this.hostUp && !this.linkUp ? 'host' : 'guest';
  }

  // The other device's role in this session: 'guest' when we host it.
  get peerRole() {
    return this.role === 'host' ? 'guest' : 'host';
  }

  get hosting() {
    return this.role === 'host' && this.connected;
  }

  // The other computer's OS: from the live connection, else from the stored pairing.
  get peerOs() {
    if (this.hosting) return this.ctx.os || P.OS.WIN;
    const p = this.link && this.link.pairing;
    return p && p.os ? p.os : P.OS.MAC;
  }

  send(obj) {
    if (!obj || !this._allowed(obj.t)) return false;
    if (this.hosting) {
      for (const m of P.swapRole(obj, this.swapOut)) this.server.send(this.ctx, m);
      return true;
    }
    return this.link ? this.link.send(obj) : false;
  }

  // A message as if the device had sent it.
  inject(msg) {
    if (this.connected) this._deliver(msg);
  }

  // {state, rtt, message} (link.js's shape).
  get status() {
    if (this.hosting) return { state: 'connected', rtt: this.ctx.rttMs, message: '' };
    if (this.link) return this.link.status;
    return { state: 'not_paired', rtt: null, message: '' };
  }

  // Last time anything arrived (0 if never).
  get lastRx() {
    if (this.hosting) return this.ctx.lastRx || 0;
    return (this.link && this.link.lastRx) || 0;
  }

  get bufferedAmount() {
    if (this.hosting) return this.ctx.ws.bufferedAmount;
    return this.link ? this.link.bufferedAmount : 0;
  }

  outbound() {
    const ctx = this.hosting ? this.ctx : null;
    const ws = ctx ? (!ctx.released && ctx.authed && ctx.ws) : (this.linkUp && this.link.ws);
    return ws && ws.readyState === 1 ? ws : null;
  }

  // Plain data for the UI. Never throws.
  snapshot() {
    try {
      const st = this.status;
      return {
        id: this.id,
        name: this.displayName(),
        os: this.peerOs,
        role: this.role,
        connected: this.connected,
        state: st.state,
        rtt: st.rtt,
        message: st.message,
      };
    } catch (e) {
      return { id: this.id, name: '', os: P.OS.WIN, role: 'guest', connected: false, state: 'error', rtt: null, message: '' };
    }
  }

  displayName() {
    if (this.hosting && this.ctx.name) return this.ctx.name;
    if (this.link && this.link.pairing && this.link.pairing.macName) return this.link.pairing.macName;
    return this.name || '';
  }

  // ---- connections (the hub calls these) ----

  // The input lane of the live connection (shared/inputlane.js), started or not; null: none.
  get il() {
    if (this.linkUp) return this.link.ilLane || null;
    if (this.hostUp) return this.ctx.ilLane || null;
    return null;
  }

  // … while it can carry input: started with this session, and not through Bluetooth.
  lane() {
    const l = this.il;
    return l && l.started && this.transport === 'ip' && !this.bleInputNow() ? l : null;
  }

  // Cursor › Mouse and keyboard over Bluetooth (shared/bleinput.js): input goes through the session's
  // Bluetooth socket now, beside the network one, so the input lane steps aside (one order on one path).
  bleInputNow() {
    if (this.linkUp) return !!this.link.bleInput && this.link.bleInput.ready(this.link.ws, this.link.alt);
    if (this.hostUp) return !!(this.server && this.server.bleInput) && this.server.bleInput.ready(this.ctx.ws, this.ctx.alt);
    return false;
  }

  // 'ble' while the session's socket runs through Bluetooth (blepipe.js), else 'ip'.
  get transport() {
    if (this.link && this.link.authed) return this.link.transport === 'ble' ? 'ble' : 'ip';
    return this.ctx && this.ctx.transport === 'ble' ? 'ble' : 'ip';
  }

  // The guest link of this device (null: none). Its messages come only from this link.
  setLink(link) {
    if (link === this.link) return;
    this.link = link;
    if (link && !this._subscribed.has(link)) {
      this._subscribed.add(link);
      link.onAny = (msg, ws) => {
        if (this.link === link) this._fromGuest(msg, ws);
      };
      link.on('welcome', (msg) => {
        this._linkMesh = !!(msg && msg.mesh);
        this._sync(msg);
      });
      link.on('closed', () => this._sync());
      link.onState(() => this.link === link && this._changed());
      link.on('transport', () => this._changed()); // the session moved to Bluetooth or back (kvm, the Overview)
    }
    this._sync();
  }

  // The server ctx of this device (null: it went away). A new ctx replaces the old one.
  setCtx(ctx) {
    const prev = this.ctx;
    if (prev === ctx) return;
    // Replaced by a new socket of the same device: down (replaced), then up below, so the features start clean.
    if (prev && ctx && this._up) this._transition(false, {}, true);
    this.ctx = ctx;
    if (ctx) {
      this.name = ctx.name || this.name;
      this.swapIn = P.newRoleSwapState(ctx.name);
      this.swapOut = P.newRoleSwapState(ctx.name);
    }
    this._sync();
  }

  // Messages from the host ctx (only the one that is current).
  fromHost(msg, ctx, ws) {
    if (ctx !== this.ctx) return;
    for (const m of P.swapRole(msg, this.swapIn)) this._deliver(m, false, ws);
  }

  // ---- internals ----

  _fromGuest(msg, ws) {
    this._deliver(msg, false, ws);
  }

  // raw: from FastFiles itself (its file.chunk / held file.end), not for it again.
  _deliver(msg, raw = false, ws = null) {
    if (!this._allowed(msg.t)) return;
    if (!raw && this.fx.incoming(msg)) return;
    for (const tap of this.taps) if (tap(msg, ws) === true) return;
    const fns = this.handlers.get(msg.t);
    if (fns) for (const fn of fns) fn(msg, ws);
    else if (!this.unknown.has(msg.t)) {
      this.unknown.add(msg.t);
      console.log('[session] ignoring message type', msg.t, 'from', this.id);
    }
  }

  _allowed(t) {
    if (MAC_ONLY.test(t)) return this.peerOs === P.OS.MAC;
    return true;
  }

  // Emits 'welcome' when the device becomes connected and 'closed' when it stops being connected.
  // msg: the guest link's welcome message, when that is what came up.
  _sync(msg) {
    const up = this.connected;
    if (up !== this._up) this._transition(up, msg);
    this._changed();
  }

  // The device came up or went down: features get welcome or closed, the hub gets onLife(up, replaced).
  _transition(up, msg, replaced = false) {
    this._up = up;
    this.fx.reset(); // a new session: its own token, nothing of the last one in flight
    if (this.fx2v) this.fx2v.need(up); // the files engine stays up while the session is
    if (up) {
      this.meshCapable = this.linkUp ? this._linkMesh : !!(this.ctx && this.ctx.mesh);
      const welcome = this.hosting ? { macId: this.ctx.deviceId, macName: this.ctx.name, os: this.ctx.os } : msg || {};
      this._emit('welcome', welcome);
    } else this._emit('closed', {});
    for (const fn of this.lifeFns) fn(up, replaced);
  }

  _emit(type, msg) {
    const fns = this.handlers.get(type);
    if (fns) for (const fn of fns) fn(msg);
  }

  _changed() {
    for (const fn of this.stateFns) fn();
  }
}

// One Session per device id, bound to a LinkManager (links.js) and a Server (server.js).
class Sessions extends EventEmitter {
  // links: LinkManager (its guest links feed the sessions); the server may come later (bindServer).
  constructor({ links = null, server = null } = {}) {
    super();
    this.server = null;
    this.sessions = new Map(); // deviceId -> Session
    this.fxShared = MeshFx.hooks(); // fast files: the receivers' hooks (the facade's fx)
    if (links) {
      links.on('add', (link) => this._linkAdded(link));
      links.on('remove', (id) => {
        const s = this.sessions.get(id);
        if (s) s.setLink(null);
      });
      for (const link of links.list()) this._linkAdded(link);
    }
    if (server) this.bindServer(server);
  }

  // Our server (server.js): its clients become the host sides of their devices' sessions.
  bindServer(server) {
    if (this.server) return;
    this.server = server;
    for (const s of this.sessions.values()) s.server = server;
    server.fxRequest = (req, res) => MeshFx.route(this.sessions.values(), req, res); // fast files: to the session of the token
    MeshFx.attachServer(this.fxShared, server); // the files engine (fx2) with the server's identity
    server.on('client', (ctx) => this.ensure(ctx.deviceId).setCtx(ctx));
    server.on('transport', (ctx) => {
      const s = this.sessions.get(ctx.deviceId);
      if (s) s._changed();
    });
    server.on('closed', (ctx) => {
      const s = this.sessions.get(ctx.deviceId);
      if (s && s.ctx === ctx) s.setCtx(null);
    });
    server.on('message', (msg, ctx, ws) => {
      const s = this.sessions.get(ctx.deviceId);
      if (s) s.fromHost(msg, ctx, ws);
    });
    // Clients that authenticated before the server was bound (none today, but cheap to be right).
    for (const c of server.clients.values()) this.ensure(c.deviceId).setCtx(c);
  }

  get(id) {
    return this.sessions.get(id) || null;
  }

  list() {
    return [...this.sessions.values()];
  }

  // The session of a device, created on first use.
  ensure(id) {
    let s = this.sessions.get(id);
    if (!s) {
      s = new Session(id, { server: this.server, fxShared: this.fxShared });
      this.sessions.set(id, s);
      this.emit('session', s);
    }
    return s;
  }

  _linkAdded(link) {
    MeshFx.attachLink(this.fxShared, link); // hello fx2 (shared/meshfx.js)
    const id = link.pairing && link.pairing.macId;
    if (id) this.ensure(id).setLink(link);
  }
}

module.exports = { Session, Sessions };
