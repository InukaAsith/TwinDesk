// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Wi-Fi for a session that runs through Bluetooth: files and screens need more than Bluetooth
// carries, so one side hosts a network for a while and the other joins it. Once both are on it,
// discovery sees the host there and the guest moves the session onto it (hello {resume}): nothing
// ends or starts again. When nobody needs it any more the joiner leaves (back to its own network)
// and the host stops it; the session falls back to Bluetooth.
//
// Who hosts: whichever side can host while the other can join. Both can: Windows (its access
// point keeps its own Wi-Fi up), else the session's host. A Mac only joins; a phone hosts a Wi-Fi
// Direct group or joins one. A Mac with a phone, for the screen: the phone's own hotspot, switched
// on by the person (opts.hotspot), so the Mac keeps the internet.
//
// When hosting doesn't work here (it didn't start, or the other side couldn't join it), this side
// says it can't host any more (net.caps, which every version reads), and the other side hosts
// instead when it can: asked again (net.need) when this side needed it, else told (net.join
// {error, retry}); a joiner that couldn't join and can host hosts at once (net.joined {retry}).
//
// Sent files wait (holdOut) until the session is on Wi-Fi, or go through Bluetooth when it can't be.
//
// An iPhone or iPad hosts and joins nothing: it moves the session onto the network both are on itself
// (hello {resume}) once TwinDesk is open there. Asked with net.need, it shows a notification when it's
// off screen; files wait for it up to OPEN_TIMEOUT_MS, then go through Bluetooth.
//
// Network fallback (General, off by default; opts.fallback()): when the network a session ran on
// drops and the session carries on through Bluetooth, a Wi-Fi link is made for it ('fallback', kept
// until released), so screens, sound and files go on. The phone hosts and keeps its own Wi-Fi beside
// the group, so it sees that network come back and says so (net.lan): the link goes, the session falls
// back to Bluetooth for a moment and moves onto the network again (the LAN hand-off). Never with an
// iPhone (it hosts nothing), and only when the session was on a network a moment ago.
//
// Events: 'change' — view changed; 'dropped' — Back to Bluetooth on the other side.
'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const P = require('./protocol.js');

const T = P.T;
// Address ranges of the links made here: Wi-Fi Direct (Android 192.168.49.x), Linux's and Windows' access
// points (10.42.x, 192.168.137.x), a phone's hotspot (192.168.43.x, 172.20.10.x).
const GROUP_NETS = ['192.168.49.', '10.42.', '192.168.137.', '192.168.43.', '172.20.10.'];
const ASK_TIMEOUT_MS = 60000; // the network up, joined and the session moved onto it, by then
const HOTSPOT_TIMEOUT_MS = 180000; // the person switches the hotspot on and types its password
const OPEN_TIMEOUT_MS = 300000; // an iPhone: the person opens TwinDesk there (its notification)
const LINGER_MS = 15000; // nobody needs it: wait this long before taking it down (another file)
const FILES_IDLE_MS = 20000; // 'files' is needed while files move, and this long after
const HOLD = new Set([T.FILE_OFFER, T.DRAG_START]); // these wait for Wi-Fi; what follows them comes after
const FALLBACK_RECENT_MS = 10 * 60000; // on a network this recently: it dropped (else they were never on one)
const FALLBACK_PAUSE_MS = 90000; // after the network came back: time for the session to move onto it
const lanSeen = new Map(); // deviceId -> when a session with it last ran on an ordinary network

class NetLink extends EventEmitter {
  // opts: os; send(msg); current() -> {deviceId, os, role, transport: 'ble'|'ip'} | null;
  //   host: {can(), start(ssid, pass), stop()} | null — this side hosts a network (promises);
  //   join: {can(), start(ssid, pass), stop()} | null — this side joins one;
  //   band5() -> false: this side's Wi-Fi is 2.4 GHz only (a phone's group goes there for us);
  //   hotspot(why, peerOs) -> true: ask the person for the peer's hotspot instead (the Mac with a phone, screen);
//   cable() -> true: the peer (a phone) is on a USB cable here and was asked onto it: no Wi-Fi link.
  //   fallback() -> true: General › Network fallback is on (a link when the network drops, above).
  constructor(opts) {
    super();
    this.o = opts;
    this.state = 'idle'; // idle | asking | hosting | joining | joined | hotspot | failed
    this.kind = ''; // 'direct' | 'hotspot'
    this.error = '';
    this.ssid = '';
    this.needs = new Map(); // why -> {idleMs, last}
    this.peerNeeds = new Set();
    this.peerCaps = null;
    this.noHost = false; // hosting didn't work here this session
    this.held = [];
    this.waiters = [];
    this.timers = {};
    this.generation = 0;
    this.hostReady = false;
    this.ticker = null; // the 1 s check: only while something waits for Wi-Fi or needs it (_arm)
  }

  // The session runs on the link made here (an address in a Wi-Fi Direct group's or a hotspot's
  // range), not on the network both are on: the group can stay up beside a session on the real Wi-Fi.
  get onGroup() {
    const c = this.o.current();
    return !!c && c.transport !== 'ble' && GROUP_NETS.some((p) => String(c.address || '').startsWith(p));
  }

  get view() {
    return { onGroup: this.onGroup, state: this.state, linked: this.linked, kind: this.kind, error: this.error, ssid: this.ssid, why: [...this.needs.keys()], peerWhy: [...this.peerNeeds] };
  }

  get onBle() {
    const c = this.o.current();
    return !!c && c.transport === 'ble';
  }

  // ---- the session ----

  // A session started: on Bluetooth, say what we can do.
  started() {
    this.peerCaps = null;
    this.noHost = false;
    this.lanBack = 0;
    this._noteLan();
    this.caps();
  }

  // The session moved (Bluetooth, Wi-Fi, a link made here): main calls it on the link's 'transport'.
  transport() {
    this._noteLan();
    this._fallback();
  }

  // ---- Network fallback ----

  _lanBack() {
    if (!this.needs.has('fallback')) return;
    console.log('[netlink] the network is back: the fallback link goes');
    this.lanBack = Date.now();
    clearTimeout(this.timers.back);
    this.timers.back = setTimeout(() => this._fallback(), FALLBACK_PAUSE_MS + 1000); // still on Bluetooth by then: again
    this.release('fallback');
  }

  // This computer hosts the link (Windows keeps its own Wi-Fi beside its access point): its own
  // network is back when it has an address again outside the links' ranges and virtual adapters.
  static ownLan(ifaces = require('os').networkInterfaces()) {
    for (const [name, list] of Object.entries(ifaces)) {
      if (/^(docker|br-|veth|virbr|tun|tap|wg|tailscale|zt|vmnet|vboxnet|lo|ap|p2p|Local Area Connection\*)/i.test(name)) continue;
      for (const i of list || []) {
        if (i.family !== 'IPv4' && i.family !== 4) continue;
        if (i.internal || /^169\.254\./.test(i.address) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(i.address)) continue; // link-local, Tailscale
        if (GROUP_NETS.some((p) => i.address.startsWith(p))) continue;
        return true;
      }
    }
    return false;
  }

  _noteLan() {
    const c = this.o.current();
    if (c && c.deviceId && c.transport !== 'ble' && !this.onGroup) lanSeen.set(c.deviceId, Date.now());
  }

  // On Bluetooth now, after a network a moment ago: a link for the session, kept until net.lan.
  _fallback() {
    if (!this.o.fallback || !this.o.fallback() || !this.onBle || this.needs.has('fallback')) return;
    const c = this.o.current();
    if (!c || !c.deviceId || c.os === P.OS.IOS || !this.peerCaps) return;
    if (this.lanBack && Date.now() - this.lanBack < FALLBACK_PAUSE_MS) return; // moving back onto the network
    const seen = lanSeen.get(c.deviceId);
    if (!seen || Date.now() - seen > FALLBACK_RECENT_MS) return;
    console.log('[netlink] the network dropped: a Wi-Fi link for the session (Network fallback)');
    this.lanGone = false;
    this.need('fallback', 0).catch(() => {});
  }

  // What we can do, again (it changed).
  caps() {
    if (!this.onBle) return;
    const band5 = this.o.band5 ? this.o.band5() : true;
    this.o.send({ t: T.NET_CAPS, host: this._canHost(), join: this._canJoin(), hotspot: false, ...(band5 === false ? { band5: false } : {}) });
  }

  ended() {
    clearTimeout(this.timers.linger);
    clearTimeout(this.timers.back);
    this.noHost = false;
    this.needs.clear();
    this.peerNeeds.clear();
    this.peerCaps = null;
    this.held = [];
    this.sendRaw = null;
    this._settle(false);
    this._down();
    this.error = '';
    this._set('idle');
  }

  // Every message from the peer (the net.* ones are ours).
  onMessage(m) {
    if (m.t === T.FILE_CHUNK) return this.touch('files');
    if (!m.t.startsWith('net.')) return;
    switch (m.t) {
      case T.NET_CAPS:
        this.peerCaps = { host: !!m.host, join: !!m.join, hotspot: !!m.hotspot };
        return this._fallback();
      case T.NET_LAN: // the phone's own network is back: the fallback link can go
        return this._lanBack();
      case T.NET_NEED:
        if (this.o.cable && this.o.cable()) return; // the session moves onto the cable instead
        this.peerNeeds.add(String(m.why || 'files').slice(0, 20));
        clearTimeout(this.timers.linger);
        if (m.keep && this.linked) return; // on the link already: only keep it up
        if (this.state === 'hosting' || this.state === 'joined') return this._joinMsg();
        if (this._plan() !== 'me') return this.o.send({ t: T.NET_JOIN, error: 'can’t host' });
        return this._startHost();
      case T.NET_JOIN:
        if (m.error && m.retry && this._plan() === 'me') return this._startHost(); // it couldn't host after all
        if (m.error || typeof m.ssid !== 'string' || typeof m.pass !== 'string') return this._fail(`The other side can’t host Wi-Fi${m.error ? ` (${m.error})` : ''}`);
        return this._join(m.ssid.slice(0, 32), m.pass.slice(0, 63));
      case T.NET_JOINED:
        if (m.ok || this.state !== 'hosting') return;
        if (m.retry) return this._swapped(); // it hosts now: its network comes in net.join
        return this._cantHost(String(m.error || 'The other side couldn’t join').slice(0, 200));
      case T.NET_RELEASE:
        if (m.all) return void (this._drop(), this.emit('dropped')); // Back to Bluetooth on the other side
        this.peerNeeds.delete(String(m.why || ''));
        return this._maybeDown();
    }
  }

  // ---- needing it ----

  // Resolves true once the session is on Wi-Fi (or already was), false when it can't be.
  need(why, idleMs = 0) {
    if (!this.o.current()) return Promise.resolve(false);
    if (this.o.cable && this.o.cable()) return Promise.resolve(!this.onBle);
    if (!this.onBle) {
      // Already on a link made for something else: kept up for this too (on both sides), else
      // it would come down under a transfer or a screen started on it.
      if (this.linked) {
        if (!this.needs.has(why)) this.o.send({ t: T.NET_NEED, why, keep: true });
        this.needs.set(why, { idleMs, last: Date.now() });
        this._arm();
        clearTimeout(this.timers.linger);
        this.emit('change');
      }
      return Promise.resolve(true);
    }
    this.needs.set(why, { idleMs, last: Date.now() });
    this._arm();
    clearTimeout(this.timers.linger);
    const done = new Promise((resolve) => this.waiters.push(resolve)); // first: _ensure can fail at once
    if (['idle', 'failed'].includes(this.state)) this._ensure(why);
    this.emit('change');
    return done;
  }

  release(why) {
    if (!this.needs.delete(why)) return;
    this.o.send({ t: T.NET_RELEASE, why });
    this._maybeDown();
    this.emit('change');
  }

  // The person gave up (the banner's Cancel): everything this side asked for, now.
  cancel() {
    for (const why of [...this.needs.keys()]) this.o.send({ t: T.NET_RELEASE, why });
    this.needs.clear();
    clearTimeout(this.timers.linger);
    this._down();
    this.error = '';
    this._set('idle');
    this._flush();
    this._settle(false);
  }

  // Back to Bluetooth (the person): what either side needed it for ends now, on both.
  drop() {
    if (this.o.current()) this.o.send({ t: T.NET_RELEASE, why: '', all: true });
    this._drop();
  }

  _drop() {
    this.needs.clear();
    this.peerNeeds.clear();
    this.cancel();
  }

  // On a link made here (for whatever reason): Back to Bluetooth can end it.
  get linked() {
    return ['hosting', 'joining', 'joined'].includes(this.state);
  }

  touch(why) {
    const n = this.needs.get(why);
    if (n) n.last = Date.now();
  }

  // Whether a network is possible at all with this peer.
  get possible() {
    return this._plan() !== null;
  }

  // Outgoing session messages: files wait for Wi-Fi. True = held (sent later through sendRaw).
  holdOut(msg, sendRaw) {
    if (msg.t === T.FILE_CHUNK) this.touch('files');
    if (!HOLD.has(msg.t) && !(this.held.length && msg.t.startsWith('file.'))) return false;
    if (!this.onBle && this.linked && HOLD.has(msg.t)) this.need('files', FILES_IDLE_MS); // on a link made here: keep it up for these
    if (!this.onBle || !this.possible) return false;
    this.held.push(msg);
    this.sendRaw = sendRaw;
    if (this.held.length === 1) {
      const held = this.held;
      this.need('files', FILES_IDLE_MS).then(() => { if (this.held === held) this._flush(); });
    }
    return true;
  }

  // The Mac with a phone: the person switched the hotspot on; join it.
  joinHotspot(ssid, pass) {
    if (this.state !== 'hotspot' && this.state !== 'failed') return Promise.resolve(false);
    this.kind = 'hotspot';
    return this._join(ssid, pass, true);
  }

  // ---- internals ----

  _plan() {
    const c = this.o.current();
    if (c && c.os === P.OS.IOS) return 'open'; // it comes onto the network itself (see the top)
    const them = this.peerCaps;
    if (!c || !them) return null;
    const meHost = this._canHost() && them.join;
    const peerHost = them.host && this._canJoin();
    if (meHost && !peerHost) return 'me';
    if (peerHost && !meHost) return 'peer';
    if (!meHost) return null;
    if ((this.o.os === P.OS.WIN) !== (c.os === P.OS.WIN)) return this.o.os === P.OS.WIN ? 'me' : 'peer';
    return c.role === 'guest' ? 'me' : 'peer'; // role 'guest': they connected to us, we host the session
  }

  _ensure(why) {
    const c = this.o.current();
    if (c && c.os === P.OS.IOS) {
      this.kind = 'open';
      this.error = '';
      this._set('asking');
      this._deadline(OPEN_TIMEOUT_MS);
      this.o.send({ t: T.NET_NEED, why });
      return;
    }
    if (this.o.hotspot && this.o.hotspot(why, c && c.os)) {
      this.kind = 'hotspot';
      this.error = '';
      this.o.send({ t: T.NET_HOTSPOT, on: true });
      this._set('hotspot');
      this._deadline(HOTSPOT_TIMEOUT_MS);
      return;
    }
    const plan = this._plan();
    if (!plan) return this._fail(this.peerCaps ? 'Neither side can host Wi-Fi' : 'The other side can’t move to Wi-Fi');
    this.kind = 'direct';
    this.error = '';
    if (plan === 'me') return this._startHost();
    this._set('asking');
    this._deadline();
    this.o.send({ t: T.NET_NEED, why });
  }

  _deadline(ms = ASK_TIMEOUT_MS) {
    clearTimeout(this.timers.ask);
    this.timers.ask = setTimeout(() => this.onBle && ['asking', 'hosting', 'joining', 'joined', 'hotspot'].includes(this.state) && this._fail('Wi-Fi didn’t come up in time'), ms);
  }

  async _startHost() {
    if (this.state === 'hosting') return;
    const generation = ++this.generation;
    this.hostReady = false;
    this.kind = 'direct';
    this.ssid = `DIRECT-TD-${crypto.randomBytes(3).toString('hex')}`;
    this.pass = crypto.randomBytes(12).toString('base64').replace(/[+/=]/g, 'x');
    this._set('hosting');
    this._deadline();
    try {
      await this.o.host.start(this.ssid, this.pass);
    } catch (e) {
      if (generation !== this.generation) return;
      return this._cantHost(`Couldn’t host Wi-Fi: ${e.message}`, e.message);
    }
    if (generation !== this.generation) return;
    this.hostReady = true;
    if (this.state === 'hosting') this._joinMsg();
  }

  _canHost() {
    return !this.noHost && !!(this.o.host && this.o.host.can());
  }

  _canJoin() {
    return !!(this.o.join && this.o.join.can());
  }

  // Hosting didn't work here (error; detail: it didn't start, for the other side): the other side
  // hosts when it can, else this fails.
  _cantHost(error, detail) {
    this.noHost = true;
    this.caps();
    const mine = [...this.needs.keys()];
    if (this._plan() !== 'peer' || (!mine.length && !detail)) {
      if (detail) this.o.send({ t: T.NET_JOIN, error: detail });
      return this._fail(error);
    }
    console.log(`[netlink] ${error}: the other side hosts`);
    this._down();
    if (!mine.length) {
      // Only the other side needs it: it hosts once it hears (an older version gives up instead).
      this.o.send({ t: T.NET_JOIN, error: detail, retry: true });
      return this._set('idle');
    }
    this.error = '';
    this._set('asking');
    this._deadline();
    for (const why of mine) this.o.send({ t: T.NET_NEED, why });
  }

  // The other side couldn't join our network and hosts its own instead: ours goes, theirs comes.
  _swapped() {
    console.log('[netlink] the other side couldn’t join: it hosts');
    this.noHost = true;
    this.caps();
    this._down();
    this._set('asking');
    this._deadline();
  }

  _joinMsg() {
    if (!this.hostReady || this.state !== 'hosting') return;
    this.o.send({ t: T.NET_JOIN, ssid: this.ssid, pass: this.pass });
  }

  async _join(ssid, pass, hotspot = false) {
    if (this.ssid === ssid && ['joining', 'joined'].includes(this.state)) return this.state === 'joined';
    if (this.linked) this._down();
    else {
      this.generation++;
      clearTimeout(this.timers.ask);
      clearTimeout(this.timers.linger);
    }
    const generation = this.generation;
    this.ssid = ssid;
    this._set('joining');
    this._deadline();
    try {
      await this.o.join.start(ssid, pass);
    } catch (e) {
      if (generation !== this.generation) return false;
      // Its network doesn't work here: ours, when we can (it can't host again: noHost there).
      const swap = !hotspot && this._canHost() && !!this.peerCaps && this.peerCaps.join;
      if (!hotspot) this.o.send({ t: T.NET_JOINED, ok: false, error: e.message, retry: swap || undefined });
      if (swap) {
        console.log(`[netlink] couldn’t join ${ssid} (${e.message}): hosting here`);
        this.o.join.stop().catch(() => {});
        this._startHost();
        return false;
      }
      this._fail(`Couldn’t join ${ssid}: ${e.message}`);
      return false;
    }
    if (generation !== this.generation) return false;
    if (!hotspot) this.o.send({ t: T.NET_JOINED, ok: true });
    this._set('joined');
    return true;
  }

  _fail(error) {
    console.log(`[netlink] ${error}`);
    this.error = error;
    this.needs.clear();
    this._down();
    this._set('failed');
    this._flush();
    this._settle(false);
  }

  _maybeDown() {
    if (this.needs.size || this.peerNeeds.size || this.state === 'idle' || this.state === 'failed') return;
    clearTimeout(this.timers.linger);
    this.timers.linger = setTimeout(() => {
      if (this.needs.size || this.peerNeeds.size) return;
      this._down();
      this._set('idle');
    }, LINGER_MS);
  }

  _down() {
    this.generation++;
    this.hostReady = false;
    clearTimeout(this.timers.ask);
    clearTimeout(this.timers.linger);
    const was = this.state;
    if ((was === 'joining' || was === 'joined') && this.o.join) this.o.join.stop().catch(() => {});
    if (was === 'hosting' && this.o.host) this.o.host.stop().catch(() => {});
    if (was === 'hotspot' && this.o.current()) this.o.send({ t: T.NET_HOTSPOT, on: false });
    this.ssid = '';
    this.pass = '';
  }

  _flush() {
    const held = this.held;
    const sendRaw = this.sendRaw;
    this.held = [];
    this.sendRaw = null;
    if (held.length && sendRaw) for (const m of held) sendRaw(m);
  }

  _settle(ok) {
    for (const w of this.waiters.splice(0)) w(ok);
  }

  _set(state) {
    if (this.state === state) return;
    this.state = state;
    this.emit('change');
  }

  _arm() {
    if (this.ticker) return;
    this.ticker = setInterval(() => this._tick(), 1000);
    this.ticker.unref();
  }

  _tick() {
    if (!this.waiters.length && !this.needs.size) {
      clearInterval(this.ticker);
      this.ticker = null;
      return;
    }
    if (this.waiters.length && !this.onBle && this.o.current()) {
      clearTimeout(this.timers.ask);
      this._settle(true);
    }
    const now = Date.now();
    for (const [why, n] of this.needs) if (n.idleMs && now - n.last > n.idleMs) this.release(why);
    // Hosting the fallback link here: every 5 s, is this computer's own network back? Only once it
    // was seen gone (a computer on Ethernet all along never was: the phone's Wi-Fi dropped, not ours).
    if (this.state === 'hosting' && this.needs.has('fallback') && now - (this.lanChecked || 0) > 5000) {
      this.lanChecked = now;
      const up = NetLink.ownLan();
      if (!up) this.lanGone = true;
      else if (this.lanGone) { this.lanGone = false; this._lanBack(); }
    }
  }
}

module.exports = { NetLink, GROUP_NETS };
