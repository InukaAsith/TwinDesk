// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Guest role: this Mac connects to another Mac that hosts.
// WSS client with certificate pinning, pairing as the initiator, hello, liveness, reconnect.
// Same protocol as windows/link.js; stored hosts live in hosts.json.
//
// Events: 'change' — status/pairing changed; 'welcome' (msg); 'closed'; 'message' (msg); 'rtt'.
'use strict';

const WebSocket = require('ws');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const OnePort = require('../shared/oneport.js');
const Tailnet = require('../shared/tailnet.js');
const Quiet = require('../shared/quiet.js'); // idle sessions stop pinging every second (#143)
const { PairLimit, versionMessage } = require('../shared/pairlimit.js');
const store = require('./store');

const T = P.T;
const PAIR_ERRORS = {
  [P.E.PAIR_REFUSED]: 'Pairing was refused.',
  [P.E.PAIR_TIMEOUT]: 'Pairing timed out.',
  [P.E.BUSY]: 'That computer is busy with another device.',
  [P.E.VERSION_MISMATCH]: 'That computer runs a different TwinDesk version. Update both.',
};

class Link extends EventEmitter {
  // id: {macId, macName}; canConnect() -> false while this Mac hosts a session
  constructor(id, { canConnect = () => true, resolve = () => null } = {}) {
    super();
    this.id = id;
    this.canConnect = canConnect;
    this.resolve = resolve; // hostId -> {address, port} seen by discovery
    this.hosts = store.read('hosts.json', []); // [{id, name, os, address, port, fp, token, lastSeen}]
    this.pairState = null; // {phase, address, port, name, code, error}
    this.status = { state: 'idle', message: '' };
    this.ws = null;
    this.mode = null; // 'session' | 'pair'
    this.authed = false;
    this.host = null; // the stored host we are connected/connecting to
    // Where discovery last saw a host, tried but not yet believed: anyone on the network can send a
    // beacon with its id (and its fingerprint, which beacons show). The host's address becomes it once a
    // session is up there; a different certificate there only makes it an address not to try again.
    this.badAt = new Set(); // 'address:port' where something else answered, till the next session
    this.dialSeen = null; // discovery's entry this attempt dials
    this.ctx = null; // peer context while authed
    this.attempt = 0;
    // Disconnect here, or the host let us go / another device took over: no reconnecting by itself
    // until connect(). {why: 'local' | released | replaced, message}
    this.stopped = null;
    this.takeover = false; // the next hello takes the session from whoever has it (Take over)
    this.preferId = null; // connect(takeover, {id}) dials this host, not whichever discovery sees first
    this.busyBy = ''; // the host is in use by someone else: tried again now and then
    this.timers = {};
    this.pairLimit = new PairLimit((why) => this._pairFailed(why)); // shared/pairlimit.js
  }

  start() {
    this._scheduleReconnect(500);
  }

  stop() {
    clearTimeout(this.timers.reconnect);
    this._closeSocket();
  }

  view() {
    return {
      status: { ...this.status, busy: this.authed ? '' : this.busyBy },
      pairing: this.pairState ? { ...this.pairState } : null,
      hosts: this.hosts.map(({ id, name, os, address, lastSeen }) => ({ id, name, os, address, lastSeen })),
    };
  }

  send(obj) {
    if (!this.authed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    Quiet.sent(this.ws, obj);
    this.ws.send(JSON.stringify(obj));
  }

  startPairing({ address, port, name }) {
    clearTimeout(this.timers.reconnect);
    this.pairState = { phase: 'connecting', address, port: port || P.PORT, name: name || address, code: '', error: '' };
    this._connect('pair');
    this._changed();
  }

  confirmCode() {
    const ps = this.pairState;
    if (!ps || ps.phase !== 'code' || this.mode !== 'pair') return;
    this._raw({ t: T.PAIR_CONFIRM });
    ps.phase = 'waiting';
    this._changed();
  }

  cancelPair() {
    if (!this.pairState) return;
    if (this.mode === 'pair' && this.pairState.phase !== 'failed') this._raw({ t: T.PAIR_CANCEL });
    this.pairState = null;
    if (this.mode === 'pair') this._closeSocket();
    this._changed();
    this._scheduleReconnect();
  }

  forget(hostId) {
    if (this.host && this.host.id === hostId) this._closeSocket();
    this.hosts = this.hosts.filter((h) => h.id !== hostId);
    this._save();
    this._changed();
  }

  // Another session ended or started on this Mac: try again / stand back.
  poke() {
    if (!this.ws && !this.pairState && !this.stopped) this._scheduleReconnect(300);
  }

  // Disconnect: stays away until Connect.
  disconnect() {
    this.stopped = { why: 'local', message: '' };
    clearTimeout(this.timers.reconnect);
    if (this.authed) this._raw({ t: T.BYE }); // on purpose: the host doesn't wait for us
    this._closeSocket();
    this._setStatus('stopped', '');
  }

  // Connect again, or Take over (takeover: the host's session with another device ends).
  // prefer: a host id, or {id, address, port} from Connect by address, so that host is the one dialled.
  connect(takeover = false, prefer = null) {
    if (!this.hosts.length || this.pairState) return;
    const preferId = prefer && typeof prefer === 'object' ? prefer.id : prefer || null;
    if (prefer && typeof prefer === 'object' && prefer.address) {
      const h = this.hosts.find((x) => x.id === preferId);
      if (h && (h.address !== prefer.address || (prefer.port && h.port !== prefer.port))) {
        Object.assign(h, { address: prefer.address, port: prefer.port || h.port });
        this._save();
      }
    }
    this.stopped = null;
    this.takeover = !!takeover;
    this.preferId = preferId;
    this.attempt = 0;
    this._scheduleReconnect(0);
  }

  // ---- connection ----

  _save() {
    store.write('hosts.json', this.hosts);
  }

  // at: another address for this attempt (its Tailscale one, shared/tailnet.js); the host's stays.
  // seen: where discovery sees it, dialed this attempt and saved once a session is up there.
  _connect(mode, host, at = '', seen = null) {
    this._closeSocket();
    clearTimeout(this.timers.reconnect);
    this.mode = mode;
    this.host = host || null;
    this.nw = this.nm = null;
    this.dialSeen = mode === 'session' ? seen : null;
    const target = mode === 'pair' ? this.pairState
      : seen ? { ...host, address: seen.address, port: seen.port } : { ...host, address: at || host.address };
    const ws = new WebSocket(`wss://${target.address.includes(':') ? `[${target.address}]` : target.address}:${target.port}`, {
      rejectUnauthorized: false, // self-signed; the fingerprint is pinned instead
      maxPayload: P.MAX_PAYLOAD,
      handshakeTimeout: 5000,
    });
    this.ws = ws;
    let seenFp = '';
    ws.on('upgrade', (res) => { seenFp = P.normFingerprint(res.socket.getPeerCertificate().fingerprint256); });
    ws.on('open', () => ws === this.ws && this._onOpen(seenFp, target.address));
    ws.on('message', (data, isBinary) => ws === this.ws && !isBinary && this._onMessage(String(data)));
    ws.on('error', (err) => { if (ws === this.ws) this.lastError = err.code || err.message; });
    ws.on('close', () => ws === this.ws && this._onClose());
  }

  _onOpen(seenFp, address) {
    this.seenFp = seenFp;
    this.address = address;
    this.lastRx = Date.now();
    this.lastError = '';
    if (this.mode === 'pair') {
      this.nw = P.randomHex(16);
      this._raw({ t: T.PAIR_START, v: P.PROTOCOL_VERSION, id: this.id.macId, name: this.id.macName, os: P.OS.MAC, commit: P.commitOf(this.nw) });
      this.pairState.phase = 'starting';
      return this._changed();
    }
    if (!seenFp || seenFp !== this.host.fp) {
      const seen = this.dialSeen;
      this._closeSocket();
      if (seen || address !== this.host.address) {
        // Not where the host was: whatever told us it was there (a beacon) was wrong. Not that one again.
        if (seen) this.badAt.add(seen.address + ':' + seen.port);
        this.lastError = 'Another device answered at ' + address;
        return this._scheduleReconnect();
      }
      return this._setStatus('identity_changed', `${this.host.name} looks different now. Forget it and pair again.`);
    }
    this._hello();
  }

  _hello() {
    this._raw({ t: T.HELLO, v: P.PROTOCOL_VERSION, id: this.id.macId, name: this.id.macName, os: P.OS.MAC, token: this.host.token, fx: 1, ...(this.fx2Hello && this.fx2Hello() ? { fx2: 1 } : {}), ...(this.fxPlainHello ? this.fxPlainHello() : {}), ...this._ilHello(), ...(this.takeover ? { takeover: true } : {}) });
    this.timers.hello = setTimeout(() => {
      this.lastError = 'No answer';
      if (this.ws) this.ws.terminate();
    }, P.HELLO_TIMEOUT_MS);
  }

  // The input lane (shared/inputlane.js): its port, when this app has one (peer.js sets ilHello).
  _ilHello() {
    const il = this.ilHello ? this.ilHello() : null;
    return il ? { il } : {};
  }

  _onMessage(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    this.lastRx = Date.now();
    if (this.ctx) this.ctx.lastRx = this.lastRx;
    if (this.authed && Quiet.seen(this.ws, msg)) return; // `idle {on}`: the other end's side of a quiet link
    switch (msg.t) {
      case T.PAIR_NONCE: return this._onNonce(msg);
      case T.PAIR_OK: return this._onPairOk(msg);
      case T.PAIR_CANCEL: return this._pairFailed('Pairing was cancelled on the other computer.');
      case T.WELCOME: return this._onWelcome(msg);
      case T.ERROR: return this._onError(msg);
      case T.PING: return this.authed && this._raw({ t: T.PONG, ts: msg.ts });
      case T.PONG:
        if (typeof msg.ts === 'number' && this.ctx) {
          this.ctx.rttMs = Math.max(0, Date.now() - msg.ts);
          this.emit('rtt', this.ctx);
        }
        return;
    }
    if (this.authed) this.emit('message', OnePort.incoming(this.ctx && this.ctx.oneIce, msg), this.ws);
  }

  _onNonce(msg) {
    const ps = this.pairState;
    if (this.mode !== 'pair' || !ps || !this.nw || this.nm) return;
    if (typeof msg.nonce !== 'string' || !/^[0-9a-f]{32,128}$/.test(msg.nonce) || msg.nonce.length % 2) {
      return this._pairFailed('The other computer sent a bad pairing message.');
    }
    if (msg.os && msg.os !== P.OS.MAC) return this._pairFailed('That computer isn’t a Mac. Pair from TwinDesk on it instead.');
    this.nm = msg.nonce;
    this._raw({ t: T.PAIR_REVEAL, nonce: this.nw });
    ps.code = P.sasCode(this.seenFp, this.nw, this.nm);
    ps.phase = 'code';
    this._changed();
    this.emit('request');
  }

  _onPairOk(msg) {
    const ps = this.pairState;
    if (this.mode !== 'pair' || !ps || ps.phase !== 'waiting') return;
    if (typeof msg.token !== 'string' || !msg.token || typeof msg.macId !== 'string') {
      return this._pairFailed('The other computer sent a bad pairing message.');
    }
    const host = {
      id: msg.macId,
      name: typeof msg.macName === 'string' && msg.macName ? msg.macName.slice(0, 64) : ps.name,
      os: msg.os || P.OS.MAC,
      address: ps.address,
      port: ps.port,
      fp: this.seenFp,
      token: msg.token,
      lastSeen: Date.now(),
    };
    this.hosts = [host, ...this.hosts.filter((h) => h.id !== host.id)];
    this._save();
    this.pairState = null;
    this.mode = 'session';
    this.host = host;
    this._setStatus('connecting', '');
    this._hello();
  }

  _onWelcome(msg) {
    if (this.mode !== 'session' || this.authed) return;
    clearTimeout(this.timers.hello);
    this.authed = true;
    this.attempt = 0;
    const h = this.host;
    if (typeof msg.macName === 'string' && msg.macName) h.name = msg.macName.slice(0, 64);
    const tail = Tailnet.clean(msg.tail); // its Tailscale addresses, for away from its network
    if (tail.length || msg.tail) h.tail = tail;
    h.lastSeen = Date.now();
    this._save();
    this.ctx = {
      ws: this.ws, authed: true, deviceId: h.id, name: h.name, os: msg.os || P.OS.MAC, role: 'host',
      address: this.address, lastRx: Date.now(), rttMs: null,
      fx: typeof msg.fx === 'string' && /^[0-9a-f]{32}$/.test(msg.fx) ? msg.fx : '', // fast files (shared/fastfile.js); older hosts: none
      il: msg.il && typeof msg.il === 'object' ? msg.il : null, // the input lane (shared/inputlane.js); older hosts: none
      fx2Port: msg.fx2 && typeof msg.fx2 === 'object' && Number.isInteger(msg.fx2.port) && msg.fx2.port > 0 && msg.fx2.port < 65536 ? msg.fx2.port : 0, // fast files v2 (shared/fx2.js); older hosts: none
      oneIce: OnePort.guest(msg.one, this.ws), // everything through its one port (shared/oneport.js); null: as ever
      fxPlainMsg: msg.fxPlain, // unencrypted file transfers (shared/fastfile.js parsePlain); older hosts: none
    };
    const beat = () => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      // Quiet links (shared/quiet.js): both ends idle, a ping every few minutes.
      const q = Quiet.tick(ws, now, this.lastRx, (m) => ws.send(JSON.stringify(m)));
      if (q.quiet) {
        if (q.dead) { this.lastError = 'Stopped answering'; ws.terminate(); }
        else if (q.ping) this._raw({ t: T.PING, ts: now });
        return;
      }
      if (now - q.rx > P.TIMEOUT_MS) {
        this.lastError = 'Stopped answering';
        ws.terminate();
        return;
      }
      this._raw({ t: T.PING, ts: now });
    };
    this._beat = beat;
    if (!this.unquiet) this.unquiet = Quiet.onChange(() => { if (this.authed && this._beat) this._beat(); }); // a hold reaches the other end at once
    this.timers.ping = setInterval(beat, P.PING_MS);
    this.takeover = false;
    this.busyBy = '';
    this.badAt.clear();
    const seen = this.dialSeen;
    if (seen && (seen.address !== this.host.address || seen.port !== this.host.port)) {
      Object.assign(this.host, { address: seen.address, port: seen.port }); // the host is here now: proven
      this._save();
    }
    this._setStatus('connected', '');
    this.emit('welcome', this.ctx);
  }

  _onError(msg) {
    const code = msg.code;
    if (this.mode === 'pair') {
      const name = (this.pairState && this.pairState.name) || 'The other computer';
      return this._pairFailed((code === P.E.VERSION_MISMATCH && versionMessage(msg, name)) || PAIR_ERRORS[code] || `Pairing failed (${code}).`);
    }
    if (code === P.E.BAD_TOKEN && this.host) {
      const name = this.host.name;
      this.forget(this.host.id);
      return this._setStatus('idle', `${name} forgot this Mac. Pair again.`);
    }
    if (code === P.E.REPLACED || code === P.E.RELEASED) {
      this.stopped = { why: code, message: String(msg.message || (code === P.E.RELEASED ? 'Disconnected' : 'Another device took over')).slice(0, 120) };
    } else if (code === P.E.BUSY) this.lastError = this.busyBy = String(msg.message || 'In use by another device').slice(0, 120);
    else this.lastError = `Closed (${code})`;
  }

  _pairFailed(error) {
    const ps = this.pairState;
    if (!ps) return;
    Object.assign(ps, { phase: 'failed', error, code: '' });
    this._closeSocket();
    this._changed();
    this._scheduleReconnect();
  }

  _onClose() {
    this._clearSocketTimers();
    this.ws = null;
    this._dropSession();
    if (this.mode === 'pair') {
      const ps = this.pairState;
      if (ps && ps.phase !== 'failed') {
        this._pairFailed(ps.phase === 'connecting'
          ? `Couldn’t connect to ${ps.address}${this.lastError ? ` (${this.lastError})` : ''}.`
          : 'The connection closed.');
      }
      return;
    }
    if (this.stopped) return this._setStatus('stopped', this.stopped.message);
    if (this.status.state !== 'identity_changed') this._scheduleReconnect();
  }

  _dropSession() {
    if (!this.authed) return;
    this.authed = false;
    const ctx = this.ctx;
    this.ctx = null;
    this.emit('closed', ctx);
  }

  // Where discovery sees a host, unless something else answered there since the last session.
  _seen(host) {
    const at = this.resolve(host.id);
    return at && !this.badAt.has(at.address + ':' + at.port) ? at : null;
  }

  // Reconnect to the most recently used stored host that discovery sees (else the last address).
  _scheduleReconnect(delay) {
    clearTimeout(this.timers.reconnect);
    if (this.stopped) return this._setStatus('stopped', this.stopped.message);
    if (!this.hosts.length || this.pairState) {
      if (!this.hosts.length && this.status.state !== 'idle') this._setStatus('idle', this.status.message);
      return;
    }
    const delays = P.RECONNECT_MS;
    const d = delay !== undefined ? delay : this.busyBy ? 10000 : delays[Math.min(this.attempt, delays.length - 1)];
    this.attempt++;
    if (this.status.state === 'connected') this._setStatus('reconnecting', this.lastError || '');
    this.timers.reconnect = setTimeout(() => {
      const preferred = this.preferId && this.hosts.find((h) => h.id === this.preferId);
      this.preferId = null;
      if (this.pairState || this.ws) return;
      if (!this.canConnect()) return this._setStatus('standby', '');
      const seen = preferred || this.hosts.find((h) => this._seen(h)) || this.hosts[0];
      const at = this._seen(seen);
      const moved = at && (at.address !== seen.address || at.port !== seen.port) ? at : null;
      this._setStatus('connecting', this.lastError || '');
      // Not seen here: every other attempt through Tailscale, when both are on it (#161).
      this._connect('session', seen, Tailnet.pick({ address: seen.address, seen: at, tail: seen.tail, attempt: this.attempt }), moved);
    }, d);
  }

  _closeSocket() {
    const ws = this.ws;
    this._clearSocketTimers();
    this.ws = null;
    this._dropSession();
    if (!ws) return;
    if (ws.readyState === WebSocket.OPEN) ws.close();
    else ws.terminate();
  }

  _clearSocketTimers() {
    clearInterval(this.timers.ping);
    this._beat = null;
    clearTimeout(this.timers.hello);
  }

  _raw(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  _setStatus(state, message) {
    this.status = { state, message: message || '' };
    this._changed();
  }

  _changed() {
    const ps = this.pairState;
    this.pairLimit.update(ps, ps && ps.name, ps && ps.address);
    this.emit('change');
  }
}

module.exports = { Link };
