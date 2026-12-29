// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Guest role: this Mac dials ONE computer it was paired from (a host). WSS client with certificate
// pinning, pairing as the initiator, hello, busy-aware liveness, reconnect. Port of
// windows/link.js; links.js (LinkManager) keeps one Link per host in hosts.json.
//
// Events (EventEmitter): 'welcome' (msg), 'closed' ({}), 'request' (a pairing code is ready).
// After `welcome`, messages go to onAny(msg, ws) when it is set (session.js), else to 'message'.
// ws is this socket, so a reconnect that replaces this.ws does not rewrite a message already read.
// onState(fn) is called on every status or pairing change.
'use strict';

const net = require('net');
const os = require('os');
const WebSocket = require('ws');
const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const OnePort = require('../../shared/oneport.js');
const { PairLimit, versionMessage } = require('../../shared/pairlimit.js');
const Tailnet = require('../../shared/tailnet.js'); // away from its network: its Tailscale address (#161)
const Quiet = require('../../shared/quiet.js'); // idle sessions stop pinging every second (#143)
const { linkLane, peerIp } = require('../../shared/inputlane.js');
const { rankOf, ifaceFor, v4 } = require('../../shared/lantype.js');

const T = P.T;
// A host without `os` is an older Mac.
const osOf = (o) => (Object.values(P.OS).includes(o) ? o : P.OS.MAC);
const KEEPALIVE_TICK_MS = 250; // how often the keep-alive decides whether to ping
const UPGRADE_COOLDOWN_MS = 30000; // per-endpoint backoff after a failed higher-rank attempt
const UPGRADE_TIMEOUT_MS = 5000; // pending pinned-WSS resume handshake timeout
const MAX_PEER_LAN = 8;
const MAX_TRACKED_BAD = 64;
const MAX_UPGRADE_RETRIES = 6;

const validPort = (p) => Number.isInteger(p) && p > 0 && p < 65536;
const wsUrl = (address, port) => {
  const raw = String(address || '');
  const host = raw.includes(':') && !raw.startsWith('[') ? `[${raw}]` : raw;
  return `wss://${host}:${port}`;
};

function selfIpv4s(ifaces) {
  const out = new Set();
  for (const list of Object.values(ifaces || {})) {
    for (const i of list || []) {
      if ((i.family === 'IPv4' || i.family === 4) && typeof i.address === 'string') out.add(i.address);
    }
  }
  return out;
}

// Automatic welcome.lan candidates must be valid on-link unicast IPv4 addresses not belonging to this host.
function isEligibleLanIp(addr, selfAddrs, ifaces) {
  if (typeof addr !== 'string' || !net.isIPv4(addr)) return false;
  const n = v4(addr);
  if (n == null) return false;
  const first = n >>> 24;
  if (first === 0 || first === 127 || first >= 224) return false;
  if (selfAddrs.has(addr)) return false;
  return !!ifaceFor(addr, ifaces);
}

const PAIR_ERRORS = {
  [P.E.PAIR_REFUSED]: 'Pairing was refused.',
  [P.E.PAIR_TIMEOUT]: 'Pairing timed out.',
  [P.E.BUSY]: 'That computer is busy with another device.',
  [P.E.VERSION_MISMATCH]: 'That computer runs a different TwinDesk version. Update both.',
};

class Link extends EventEmitter {
  // opts: device {id, name} (this Mac: id = macId); store {load() -> entry|null, save(entry), clear()};
  //   resolveAddress(macId) -> {address, port}|null; blocked() -> true while this link must not dial
  //   (mesh tie-break, inbound link present); busy() -> true while the link is busy (ping every
  //   PING_MS, else every IDLE_PING_MS; default: busy).
  constructor(opts) {
    super();
    this.device = opts.device;
    this.blocked = opts.blocked || (() => false);
    this.busy = opts.busy || (() => true);
    this.partner = opts.partner || (() => false); // input shared over this link: it never goes quiet (shared/quiet.js)
    this.store = opts.store;
    this.hasResolver = typeof opts.resolveAddress === 'function';
    this.resolveAddress = opts.resolveAddress || (() => null);
    this.getIfaces = opts.getIfaces || (() => os.networkInterfaces());
    this.rankAddress = opts.rankAddress || null;
    this.upgradeCooldownMs = opts.upgradeCooldownMs !== undefined ? opts.upgradeCooldownMs : UPGRADE_COOLDOWN_MS;
    this.upgradeTimeoutMs = opts.upgradeTimeoutMs !== undefined ? opts.upgradeTimeoutMs : UPGRADE_TIMEOUT_MS;
    this.pairing = this.store.load(); // {macId, macName, address, port, fp, token, os} or null
    // Where discovery last saw the host, tried but not yet believed: anyone on the network can send a
    // beacon with its id (and its fingerprint, which beacons show). pairing.address becomes it once a
    // session is up there; a different certificate there only makes it an address not to try again.
    this.badAt = new Set(); // 'address:port' where a different certificate answered (retained across fallback sessions)
    this.upgradeCooldown = new Map(); // 'address:port' -> untilMs after TLS/WSS/hello failure
    this.peerLan = []; // validated on-link IPv4 addresses advertised in welcome.lan
    this.peerLanPort = 0;
    this.resumeKey = '';
    this.pending = null; // pending pinned WSS socket for non-destructive hello {resume} upgrade
    this.sessionGen = 0; // incremented on every session lifecycle change to invalidate late upgrades
    this.upgradeRetries = 0;
    this.pairState = null; // pairing in progress: {phase, address, port, macName, code, error}
    this.pairLimit = new PairLimit((why) => this._pairFailed(why)); // each waiting phase has a time limit (shared/pairlimit.js)
    this.status = { state: this.pairing ? 'connecting' : 'not_paired', rtt: null, message: '' };
    this.ws = null;
    this.mode = null; // 'session' | 'pair'
    this.authed = false;
    this.destroyed = false;
    this.ilLane = linkLane(); // the input lane (shared/inputlane.js) of this device's sessions; null: none
    // Disconnect here, or the host let us go / another device took over: no reconnecting by itself
    // until connect(). {why: 'local' | released | replaced, message}
    this.stopped = null;
    this.takeover = false; // the next hello takes the session from whoever has it (Take over, an invite)
    this.busyBy = ''; // the host is in use by someone else: tried again now and then
    this.attempt = 0;
    this.timers = {};
    this.lastRx = 0;
    this.lastTx = 0;
    this.lastError = '';
    this.seenFp = '';
    this.onAny = null; // session.js: gets every message after welcome
    this.stateFns = [];
  }

  // ---- public API ----

  start() {
    if (this.pairing) this._connect('session', this._pickDialTarget());
  }

  onState(fn) {
    this.stateFns.push(fn);
  }

  send(obj) {
    if (!this.authed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    Quiet.sent(this.ws, obj);
    this.ws.send(JSON.stringify(obj));
    this.lastTx = Date.now();
    return true;
  }

  // Bytes queued on the socket (file transfers wait while this is high).
  get bufferedAmount() {
    return this.ws ? this.ws.bufferedAmount : 0;
  }

  // {link, pairing, paired} for the UI (the shape hub.snapshot() uses).
  snapshot() {
    const p = this.pairing;
    return {
      link: { ...this.status, busy: this.authed ? '' : this.busyBy, macName: p ? p.macName : '', address: p ? p.address : '' },
      pairing: this.pairState ? { ...this.pairState } : null,
      paired: p ? { macId: p.macId, macName: p.macName, address: p.address, port: p.port, os: osOf(p.os) } : null,
    };
  }

  startPairing({ address, port, macName }) {
    clearTimeout(this.timers.reconnect);
    this._cancelPending();
    this.pairState = { phase: 'connecting', address, port: port || P.PORT, macName: macName || address, code: '', error: '' };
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
    const ps = this.pairState;
    if (!ps) return;
    if (this.mode === 'pair' && ps.phase !== 'failed') this._raw({ t: T.PAIR_CANCEL });
    this.pairState = null;
    if (this.mode === 'pair') this._closeSocket();
    this._resume();
  }

  // Disconnect: stays away until Connect (or the host invites us).
  disconnect() {
    if (!this.pairing) return;
    this.stopped = { why: 'local', message: '' };
    clearTimeout(this.timers.reconnect);
    if (this.authed) this._raw({ t: T.BYE }); // on purpose: the host doesn't wait for us
    this._closeSocket();
    this._setStatus('stopped', '');
  }

  // Connect again, or Take over (takeover: the host's session with another device ends).
  connect(takeover = false) {
    if (!this.pairing || this.pairState) return;
    this.stopped = null;
    this.takeover = !!takeover;
    this.attempt = 0;
    this.badAt.clear();
    this.upgradeCooldown.clear();
    this._connect('session', this._pickDialTarget());
  }

  forget() {
    this.stopped = null;
    this.peerLan = [];
    this.peerLanPort = 0;
    this.resumeKey = '';
    this.badAt.clear();
    this.upgradeCooldown.clear();
    clearTimeout(this.timers.reconnect);
    this._closeSocket();
    this.store.clear();
    this.pairing = null;
    this._setStatus('not_paired', '');
  }

  // The host dialled us (mesh): drop our own socket to it, so there is one link. Our link waits
  // until the inbound one ends (poke()).
  yieldSession() {
    if (this.destroyed) return;
    this._cancelPending();
    if (this.authed) {
      this._closeSocket();
      return this._scheduleReconnect();
    }
    if (this.ws) { // still dialling: drop it, the inbound link is the one
      this._closeSocket();
      clearTimeout(this.timers.reconnect);
      this._scheduleReconnect();
    }
  }

  // Stop for good: no socket, no reconnect (the manager closes its links this way).
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.ilLane) this.ilLane.close();
    clearTimeout(this.timers.reconnect);
    clearTimeout(this.timers.upgradeRetry);
    this._closeSocket();
  }

  // Try again at once (the host went away and came back, or an inbound link ended).
  poke() {
    if (this.destroyed || !this.pairing || this.pairState || this.ws || this.stopped || this.status.state === 'identity_changed') return;
    this.attempt = 0;
    clearTimeout(this.timers.reconnect);
    this.timers.reconnect = setTimeout(() => !this.ws && !this.pairState && this._connect('session', this._pickDialTarget()), 300);
  }

  // Non-destructively upgrade an authenticated session to a strictly higher-priority address
  // (e.g. Wi-Fi -> direct Thunderbolt bridge) using the existing pinned WSS hello {resume} flow.
  // Leaves the active session, transfers and selection untouched on any error or wrong certificate.
  upgradeIfBetter(seen) {
    if (this.destroyed || !this.authed || this.mode !== 'session' || !this.ws || !this.pairing) return false;
    if (this.pending || this.pairState || !this.resumeKey || this.partner() || this.blocked()) return false;
    const now = Date.now();
    const curAddr = this.ws.address || this.pairing.address;
    const curPort = this.ws.port || this.pairing.port;
    const curKey = `${curAddr}:${curPort}`;
    const ifaces = this.getIfaces();
    const curRank = this._rank(curAddr, ifaces);
    const cands = this._collectCandidates(seen, ifaces);
    let best = null;
    for (const c of cands) {
      if (c.key === curKey) continue;
      if (c.rank <= curRank) continue;
      if (this.badAt.has(c.key) || this._isCooledDown(c.key, now)) continue;
      if (!best || c.rank > best.rank) best = c;
    }
    if (!best) return false;
    this._startUpgrade(best, seen);
    return true;
  }

  // ---- candidate selection & upgrade helpers ----

  _rank(address, ifaces = this.getIfaces()) {
    return this.rankAddress ? this.rankAddress(address) : rankOf(address, { ifaces });
  }

  _markBad(key) {
    if (!this.badAt.has(key) && this.badAt.size >= MAX_TRACKED_BAD) {
      const oldest = this.badAt.values().next().value;
      if (oldest !== undefined) this.badAt.delete(oldest);
    }
    this.badAt.add(key);
  }

  _markCooldown(key, now = Date.now()) {
    if (!this.upgradeCooldown.has(key) && this.upgradeCooldown.size >= MAX_TRACKED_BAD) {
      const oldest = this.upgradeCooldown.keys().next().value;
      if (oldest !== undefined) this.upgradeCooldown.delete(oldest);
    }
    this.upgradeCooldown.set(key, now + this.upgradeCooldownMs);
  }

  _isCooledDown(key, now = Date.now()) {
    const until = this.upgradeCooldown.get(key);
    if (!until) return false;
    if (now >= until) {
      this.upgradeCooldown.delete(key);
      return false;
    }
    return true;
  }

  _cleanPeerLan(lan, lanPort) {
    if (!Array.isArray(lan) || !lan.length) {
      this.peerLan = [];
      this.peerLanPort = 0;
      return;
    }
    const port = validPort(lanPort) ? lanPort : (this.pairing ? this.pairing.port : P.PORT);
    const ifaces = this.getIfaces();
    const selfAddrs = selfIpv4s(ifaces);
    const out = [];
    for (const a of lan) {
      if (out.length >= MAX_PEER_LAN) break;
      if (isEligibleLanIp(a, selfAddrs, ifaces) && !out.includes(a)) out.push(a);
    }
    this.peerLan = out;
    this.peerLanPort = out.length ? port : 0;
  }

  _collectCandidates(seen, ifaces = this.getIfaces()) {
    const p = this.pairing;
    if (!p) return [];
    const seenObj = seen !== undefined ? seen : this.resolveAddress(p.macId);
    const byKey = new Map();
    // fromSeen: an address to prove and then keep; live: discovery sees it now (peerLan is what the peer
    // said last session, perhaps on another network: it never keeps Tailscale from being tried).
    const add = (address, port, fromSeen, live = fromSeen) => {
      if (typeof address !== 'string' || !address) return;
      const prt = validPort(port) ? port : p.port;
      if (!validPort(prt)) return;
      const key = `${address}:${prt}`;
      if (byKey.has(key)) return;
      byKey.set(key, { address, port: prt, key, rank: this._rank(address, ifaces), fromSeen, live });
    };
    if (seenObj && typeof seenObj.address === 'string') add(seenObj.address, seenObj.port, true);
    if (seenObj && seenObj.addrs && typeof seenObj.addrs.values === 'function') {
      for (const a of seenObj.addrs.values()) if (a && typeof a.address === 'string') add(a.address, a.port, true);
    }
    for (const addr of this.peerLan) add(addr, this.peerLanPort || p.port, true, false);
    add(p.address, p.port, false);
    return [...byKey.values()];
  }

  // Unified dial policy for initial connects and reconnects:
  // highest-ranked non-bad, non-cooled-down candidate wins (preferring stored pairing on tie);
  // falls back to Tailscale (when no discovered LAN candidate is usable) or the last authenticated endpoint.
  _pickDialTarget(seen, now = Date.now()) {
    const p = this.pairing;
    if (!p) return null;
    const ifaces = this.getIfaces();
    const cands = this._collectCandidates(seen, ifaces);
    const storedKey = `${p.address}:${p.port}`;
    let best = null;
    let hasEligibleLive = false;
    for (const c of cands) {
      if (this.badAt.has(c.key) || this._isCooledDown(c.key, now)) continue;
      if (c.live) hasEligibleLive = true;
      if (!best || c.rank > best.rank || (c.rank === best.rank && c.key === storedKey)) best = c;
    }
    if (!hasEligibleLive) {
      const tailAddr = Tailnet.pick({ address: p.address, seen: null, tail: p.tail, attempt: this.attempt });
      const tailKey = `${tailAddr}:${p.port}`;
      if (tailAddr !== p.address && !this.badAt.has(tailKey) && !this._isCooledDown(tailKey, now)) {
        return { address: tailAddr, port: p.port, fromSeen: false };
      }
    }
    if (best) return { address: best.address, port: best.port, fromSeen: best.fromSeen && best.key !== storedKey };
    return { address: p.address, port: p.port, fromSeen: false };
  }

  _isCandidateFresh(cand, seenArg, ifaces) {
    const live = this.hasResolver && this.pairing ? this.resolveAddress(this.pairing.macId) : seenArg;
    return this._collectCandidates(live, ifaces).some((c) => c.key === cand.key);
  }

  _cancelPending() {
    clearTimeout(this.timers.pending);
    const ws = this.pending;
    this.pending = null;
    if (!ws) return;
    try { ws.terminate(); } catch (_) {}
  }

  _scheduleUpgradeRetry() {
    if (this.destroyed || !this.authed || this.upgradeRetries >= MAX_UPGRADE_RETRIES) return;
    clearTimeout(this.timers.upgradeRetry);
    this.upgradeRetries++;
    const gen = this.sessionGen;
    this.timers.upgradeRetry = setTimeout(() => {
      if (this.destroyed || !this.authed || gen !== this.sessionGen) return;
      this.upgradeIfBetter();
    }, this.upgradeCooldownMs + 250);
    if (this.timers.upgradeRetry.unref) this.timers.upgradeRetry.unref();
  }

  _startUpgrade(cand, seenArg) {
    clearTimeout(this.timers.upgradeRetry);
    const gen = this.sessionGen;
    const originWs = this.ws;
    const originPairing = this.pairing;
    let ws;
    try {
      ws = new WebSocket(wsUrl(cand.address, cand.port), {
        rejectUnauthorized: false, // self-signed; fingerprint pinned before sending hello {resume}
        maxPayload: P.MAX_PAYLOAD,
        handshakeTimeout: Math.min(5000, this.upgradeTimeoutMs),
      });
    } catch (_) {
      this._markCooldown(cand.key);
      this._scheduleUpgradeRetry();
      return;
    }
    Object.assign(ws, { address: cand.address, port: cand.port, fromSeen: true });
    this.pending = ws;
    let seenFp = '';
    const abortPending = (cooldown) => {
      if (ws !== this.pending) return;
      if (cooldown) this._markCooldown(cand.key);
      this._cancelPending();
      if (cooldown && gen === this.sessionGen && this.authed && !this.destroyed) this._scheduleUpgradeRetry();
    };
    this.timers.pending = setTimeout(() => abortPending(true), this.upgradeTimeoutMs);
    if (this.timers.pending.unref) this.timers.pending.unref();
    ws.on('upgrade', (res) => { seenFp = P.normFingerprint(res.socket.getPeerCertificate().fingerprint256); });
    ws.on('open', () => {
      if (ws !== this.pending) return;
      if (this.destroyed || !this.authed || gen !== this.sessionGen || this.ws !== originWs || this.pairing !== originPairing || this.blocked()) {
        return this._cancelPending();
      }
      if (!seenFp || seenFp !== originPairing.fp) {
        this._markBad(cand.key);
        this._markCooldown(cand.key);
        return this._cancelPending();
      }
      ws.send(JSON.stringify({
        t: T.HELLO,
        v: P.PROTOCOL_VERSION,
        id: this.device.id,
        name: this.device.name,
        os: P.OS.MAC,
        resume: this.resumeKey,
      }));
    });
    ws.on('message', (data, isBinary) => {
      if (ws === this.pending) {
        if (isBinary) return;
        this._onPendingMessage(ws, String(data), { cand, gen, originWs, originPairing, seenArg });
      } else if (ws === this.ws && !isBinary) {
        this._onMessage(String(data));
      }
    });
    ws.on('error', (err) => {
      if (ws === this.pending) abortPending(true);
      else if (ws === this.ws) this.lastError = err.code || err.message;
    });
    ws.on('close', () => {
      if (ws === this.pending) abortPending(true);
      else if (ws === this.ws) this._onClose();
    });
  }

  _onPendingMessage(ws, text, { cand, gen, originWs, originPairing, seenArg }) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    if (msg.t === T.ERROR) {
      this._markCooldown(cand.key);
      this._cancelPending();
      if (gen === this.sessionGen && this.authed && !this.destroyed) this._scheduleUpgradeRetry();
      return;
    }
    if (msg.t !== T.WELCOME || !msg.resumed) return;
    const ifaces = this.getIfaces();
    const canPromote = !this.destroyed && this.authed && gen === this.sessionGen
      && this.ws === originWs && this.pairing === originPairing
      && !this.blocked() && !this.partner()
      && this._isCandidateFresh(cand, seenArg, ifaces)
      && this._rank(cand.address, ifaces) > this._rank(originWs.address || originPairing.address, ifaces);
    if (!canPromote) return this._cancelPending();
    clearTimeout(this.timers.pending);
    clearTimeout(this.timers.upgradeRetry);
    this.pending = null;
    this.upgradeRetries = 0;
    this.badAt.delete(cand.key);
    this.upgradeCooldown.delete(cand.key);
    this.ws = ws;
    this.lastRx = this.lastTx = Date.now();
    // Old socket is no longer this.ws, so closing it will not emit 'closed' or disturb transfers/selection.
    if (originWs) {
      if (originWs.readyState === WebSocket.OPEN) originWs.close();
      else originWs.terminate();
    }
    if (cand.address !== this.pairing.address || cand.port !== this.pairing.port) {
      this.pairing.address = cand.address;
      this.pairing.port = cand.port;
      this.store.save(this.pairing);
    }
    const nextIp = peerIp(ws, this.pairing.address);
    this.fxAddress = nextIp;
    if (this.ilLane && !this.ilLane.native && this.ilLane.keys && this.ilLane.peer && typeof this.ilLane._target === 'function') {
      const target = this.ilLane._target(nextIp);
      if (target) this.ilLane.peer = { address: target, port: this.ilLane.peer.port };
    }
    console.log(`[link] upgraded ${this.pairing.macName} to ${cand.address}:${cand.port} (resumed)`);
    this._changed();
    this._emit('transport', {});
  }

  // ---- connection ----

  _connect(mode, dialTarget = null) {
    if (this.destroyed) return;
    clearTimeout(this.timers.reconnect);
    // Check tie-break / inbound block BEFORE closing any existing socket or mutating state.
    if (mode === 'session' && this.blocked()) return this._scheduleReconnect(); // mesh: wait our turn
    this._closeSocket();
    this.mode = mode;
    this.nw = this.nm = null;
    let target = mode === 'pair' ? this.pairState : this.pairing;
    if (mode === 'session' && dialTarget && dialTarget.address) {
      target = { ...target, address: dialTarget.address, port: dialTarget.port || target.port };
    }
    const fromSeen = mode === 'session' && !!(dialTarget && dialTarget.fromSeen);
    const ws = new WebSocket(wsUrl(target.address, target.port), {
      rejectUnauthorized: false, // self-signed; the fingerprint is pinned instead
      maxPayload: P.MAX_PAYLOAD,
      handshakeTimeout: 5000,
    });
    Object.assign(ws, { address: target.address, port: target.port, fromSeen }); // fromSeen: discovery's address, saved once a session is up there
    this.ws = ws;
    let seenFp = '';
    ws.on('upgrade', (res) => { seenFp = P.normFingerprint(res.socket.getPeerCertificate().fingerprint256); });
    ws.on('open', () => ws === this.ws && this._onOpen(seenFp));
    ws.on('message', (data, isBinary) => ws === this.ws && !isBinary && this._onMessage(String(data)));
    ws.on('error', (err) => { if (ws === this.ws) this.lastError = err.code || err.message; });
    ws.on('close', () => ws === this.ws && this._onClose());
  }

  _onOpen(seenFp) {
    this.seenFp = seenFp;
    this.lastRx = Date.now();
    this.lastError = '';
    if (this.mode === 'pair') {
      this.nw = P.randomHex(16);
      this._raw({ t: T.PAIR_START, v: P.PROTOCOL_VERSION, id: this.device.id, name: this.device.name, os: P.OS.MAC, commit: P.commitOf(this.nw) });
      this.pairState.phase = 'starting';
      return this._changed();
    }
    if (this.blocked()) { // another computer connected to us meanwhile
      this._closeSocket();
      return this._scheduleReconnect();
    }
    if (!seenFp || seenFp !== this.pairing.fp) {
      const ws = this.ws;
      this._closeSocket();
      if (ws.address !== this.pairing.address || ws.port !== this.pairing.port) {
        // Not where the host was: whatever told us it was there (a beacon) was wrong. Not that one again.
        const key = ws.address + ':' + ws.port;
        this._markBad(key);
        this._markCooldown(key);
        this.lastError = 'Another device answered at ' + ws.address;
        return this._scheduleReconnect();
      }
      return this._setStatus('identity_changed', `${this.pairing.macName} looks different now. Forget it and pair again.`);
    }
    this._hello();
  }

  // The input lane's hello field (its port), over the network only.
  _ilHello() {
    const f = this.ilLane && this.transport !== 'ble' ? this.ilLane.helloField() : null;
    return f ? { il: f } : {};
  }

  _hello() {
    const p = this.pairing;
    this._raw({ t: T.HELLO, v: P.PROTOCOL_VERSION, id: this.device.id, name: this.device.name, os: P.OS.MAC, token: p.token, mesh: 1, fx: 1, ...(this.fx2Hello && this.fx2Hello() ? { fx2: 1 } : {}), ...this._ilHello(), ...(this.takeover ? { takeover: true } : {}) });
    this.timers.hello = setTimeout(() => {
      this.lastError = 'No answer';
      if (this.ws) this.ws.terminate();
    }, P.HELLO_TIMEOUT_MS);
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
    if (this.authed && Quiet.seen(this.ws, msg)) return; // `idle {on}`: the other end's side of a quiet link
    switch (msg.t) {
      case T.PAIR_NONCE: return this._onNonce(msg);
      case T.PAIR_OK: return this._onPairOk(msg);
      case T.PAIR_CANCEL: return this._pairFailed('Pairing was cancelled on the other computer.');
      case T.WELCOME: return this._onWelcome(msg);
      case T.ERROR: return this._onError(msg);
      case T.PING: return this.authed && this._raw({ t: T.PONG, ts: msg.ts });
      case T.PONG:
        if (typeof msg.ts === 'number') this.status.rtt = Math.max(0, Date.now() - msg.ts);
        return this._changed();
    }
    if (!this.authed) return;
    msg = OnePort.incoming(this.oneIce, msg);
    if (this.onAny) return this.onAny(msg, this.ws);
    this.emit('message', msg);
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
    this.pairing = {
      macId: msg.macId,
      macName: typeof msg.macName === 'string' && msg.macName ? msg.macName.slice(0, 64) : ps.macName,
      address: ps.address,
      port: ps.port,
      fp: this.seenFp,
      token: msg.token,
      os: osOf(msg.os),
    };
    this.store.save(this.pairing);
    this.pairState = null;
    this.mode = 'session';
    this._setStatus('connecting', '');
    this._hello();
  }

  // WebRTC through the one port of the computer we connected to, or null (as ever).
  get oneIce() { return this.authed && this.one ? OnePort.guest(this.one, this.ws) : null; }

  _onWelcome(msg) {
    if (this.mode !== 'session' || this.authed) return;
    clearTimeout(this.timers.hello);
    this.authed = true;
    this.one = msg.one && typeof msg.one === 'object' ? msg.one : null; // everything through its one port (shared/oneport.js); most: null
    this.attempt = 0;
    const tail = Tailnet.clean(msg.tail); // its Tailscale addresses (none: older, or not on it)
    if (!Tailnet.same(tail, this.pairing.tail) && (tail.length || this.pairing.tail)) { this.pairing.tail = tail; this.store.save(this.pairing); }
    const os = osOf(msg.os || this.pairing.os);
    if ((typeof msg.macName === 'string' && msg.macName && msg.macName !== this.pairing.macName) || os !== this.pairing.os) {
      if (typeof msg.macName === 'string' && msg.macName) this.pairing.macName = msg.macName.slice(0, 64);
      this.pairing.os = os;
      this.store.save(this.pairing);
    }
    this.status.rtt = null;
    this.lastTx = Date.now();
    this.timers.ping = setInterval(() => this._keepalive(), KEEPALIVE_TICK_MS);
    if (!this.unquiet) this.unquiet = Quiet.onChange(() => { if (this.authed) this._keepalive(); }); // a hold reaches the other end at once
    this.takeover = false;
    this.busyBy = '';
    this.upgradeRetries = 0;
    this.resumeKey = typeof msg.resume === 'string' && msg.resume ? msg.resume : '';
    const curKey = `${this.ws.address}:${this.ws.port}`;
    this.badAt.delete(curKey);
    this.upgradeCooldown.delete(curKey);
    this._cleanPeerLan(msg.lan, msg.lanPort);
    if (this.ws.fromSeen && (this.ws.address !== this.pairing.address || this.ws.port !== this.pairing.port)) {
      this.pairing.address = this.ws.address; // the host is here now: proven
      this.pairing.port = this.ws.port;
      this.store.save(this.pairing);
    }
    this._setStatus('connected', '');
    // The input lane, when the host offered it (older hosts: none): started for this session.
    if (this.ilLane && !(msg.il && typeof msg.il === 'object' && this.transport !== 'ble' && this.ilLane.accept(msg.il, peerIp(this.ws, this.pairing.address)))) this.ilLane.stop();
    // Fast files (shared/fastfile.js, session.js): the host's token for this session, and the address we reached it at.
    this.fx = require('../../shared/meshfx.js').token(msg);
    this.fx2Port = this.fx ? require('../../shared/meshfx.js').fx2Port(msg) : 0;
    this.fxAddress = peerIp(this.ws, this.pairing.address);
    this.emit('welcome', msg);
    // If a strictly faster on-link address is already known (discovery or welcome.lan), try non-destructive resume.
    this.upgradeIfBetter();
  }

  _onError(msg) {
    const code = msg.code;
    if (this.mode === 'pair') {
      const name = (this.pairState && this.pairState.macName) || 'The other computer';
      return this._pairFailed((code === P.E.VERSION_MISMATCH && versionMessage(msg, name)) || PAIR_ERRORS[code] || `Pairing failed (${code}).`);
    }
    if (code === P.E.BAD_TOKEN) {
      console.log(`[link] ${this.pairing ? `${this.pairing.macName} (${this.pairing.macId})` : 'the host'} doesn't take our token any more: forgotten here`);
      const name = this.pairing ? this.pairing.macName : 'the other computer';
      this.forget();
      this._setStatus('not_paired', `${name} forgot this Mac. Pair again.`);
      return;
    }
    if (code === P.E.REPLACED || code === P.E.RELEASED) {
      this.stopped = { why: code, message: String(msg.message || (code === P.E.RELEASED ? 'Disconnected' : 'Another device took over')).slice(0, 120) };
    } else if (code === P.E.BUSY) this.lastError = this.busyBy = String(msg.message || 'In use by another device').slice(0, 120);
    else this.lastError = `Closed (${code})`;
    // The host closes the socket after an error; _onClose reconnects.
  }

  _pairFailed(error) {
    const ps = this.pairState;
    if (!ps) return;
    Object.assign(ps, { phase: 'failed', error, code: '' });
    this._closeSocket();
    this._changed();
    this._resume();
  }

  _onClose() {
    const ws = this.ws;
    const wasAuthed = this.authed;
    this.sessionGen++;
    this._cancelPending();
    this._clearSocketTimers();
    this.ws = null;
    this.authed = false;
    this.resumeKey = '';
    // Back off a failed alternate candidate so the next reconnect tries other fresh addresses or last authenticated endpoint.
    if (!wasAuthed && ws && this.mode === 'session' && this.pairing && (ws.address !== this.pairing.address || ws.port !== this.pairing.port)) {
      this._markCooldown(`${ws.address}:${ws.port}`);
    }
    if (wasAuthed && this.ilLane) this.ilLane.stop();
    if (wasAuthed) this._emit('closed', {});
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
    if (this.pairing && this.status.state !== 'identity_changed') this._scheduleReconnect();
  }

  // Back to the stored pairing (if any) after a pairing attempt ended.
  _resume() {
    if (this.pairing) {
      this.attempt = 0;
      if (!this.ws || this.mode !== 'session') this._scheduleReconnect();
    } else {
      this._setStatus('not_paired', this.status.message);
    }
  }

  _scheduleReconnect(delayMs) {
    if (this.destroyed) return;
    clearTimeout(this.timers.reconnect);
    if (this.stopped) return this._setStatus('stopped', this.stopped.message);
    const delays = P.RECONNECT_MS;
    // In use by another device: now and then (and at once when the host says it's free: poke).
    const delay = delayMs !== undefined ? delayMs : this.busyBy ? 10000 : delays[Math.min(this.attempt, delays.length - 1)];
    this.attempt++;
    this._setStatus('reconnecting', this.lastError || '');
    this.timers.reconnect = setTimeout(() => {
      if (!this.pairing || this.pairState || this.destroyed) return;
      this._connect('session', this._pickDialTarget());
    }, delay);
  }

  _closeSocket() {
    const ws = this.ws;
    this.sessionGen++;
    this._cancelPending();
    this._clearSocketTimers();
    this.ws = null;
    const wasAuthed = this.authed;
    this.authed = false;
    this.resumeKey = '';
    if (wasAuthed && this.ilLane) this.ilLane.stop();
    if (wasAuthed) this._emit('closed', {});
    if (!ws) return;
    if (ws.readyState === WebSocket.OPEN) ws.close();
    else ws.terminate();
  }

  _clearSocketTimers() {
    clearInterval(this.timers.ping);
    clearTimeout(this.timers.hello);
    clearTimeout(this.timers.pending);
    clearTimeout(this.timers.upgradeRetry);
  }

  _raw(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
      this.lastTx = Date.now();
    }
  }

  // Keep-alive: ping only when nothing was sent for the interval; a silent link is closed.
  _keepalive() {
    const now = Date.now();
    const busy = this.busy();
    let rx = this.lastRx;
    // Quiet links (shared/quiet.js): both ends idle, a ping every few minutes.
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      const q = Quiet.tick(ws, now, rx, (m) => this._raw(m), this.partner());
      if (q.quiet) {
        if (q.dead) { this.lastError = 'Stopped answering'; ws.terminate(); }
        else if (q.ping) {
          this._raw({ t: T.PING, ts: now });
          this.upgradeIfBetter();
        }
        return;
      }
      rx = q.rx;
    }
    if (now - rx > (busy ? P.TIMEOUT_MS : P.IDLE_TIMEOUT_MS)) {
      this.lastError = 'Stopped answering';
      if (this.ws) this.ws.terminate();
      return;
    }
    if (now - this.lastTx >= (busy ? P.PING_MS : P.IDLE_PING_MS)) {
      this._raw({ t: T.PING, ts: now });
      this.upgradeIfBetter();
    }
  }

  // Local events ('welcome', 'closed') go to the listeners of this EventEmitter.
  _emit(type, msg) {
    this.emit(type, msg);
  }

  _setStatus(state, message) {
    this.status = { state, message: message || '', rtt: state === 'connected' ? this.status.rtt : null };
    this._changed();
  }

  _changed() {
    const ps = this.pairState;
    this.pairLimit.update(ps, ps && ps.macName, ps && ps.address);
    for (const fn of this.stateFns) fn();
  }
}

module.exports = { Link, wsUrl, isEligibleLanIp };
