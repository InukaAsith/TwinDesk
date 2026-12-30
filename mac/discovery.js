// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Discovery v2: one UDP socket on DISCOVERY_PORT that sends our
// beacon to every broadcast address, answers probes, sends probes and invites, and keeps the list
// of other TwinDesk computers nearby (Macs and PCs).
//
// Events: 'change' — found list or status changed; 'invite' (device) — a Mac asked us to connect.
'use strict';

const dgram = require('dgram');
const os = require('os');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const Ports = require('../shared/ports.js');
const { rankOf, onPortsUpdated } = require('../shared/lantype.js');

const MAX_ADDRS_PER_PEER = 16;

const RETRY_BIND_MS = 5000;
// Errors that mean macOS's Local Network permission is missing.
const LOCAL_NETWORK_ERRORS = new Set(['EHOSTUNREACH', 'EPERM', 'EACCES', 'ENETUNREACH']);

function ipToInt(ip) {
  return ip.split('.').reduce((n, o) => ((n << 8) | Number(o)) >>> 0, 0);
}

function intToIp(n) {
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
}

// Non-internal IPv4 interfaces: [{address, broadcast}]
function interfaces() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      const bc = (ipToInt(i.address) | ~ipToInt(i.netmask)) >>> 0;
      out.push({ name, address: i.address, broadcast: intToIp(bc) });
    }
  }
  return out;
}

const isIPv4 = (s) => /^(\d{1,3})(\.\d{1,3}){3}$/.test(s) && s.split('.').every((o) => Number(o) < 256);

// Pick the highest-priority fresh address for a peer (Thunderbolt > Ethernet > Wi-Fi > other).
// Reuses one networkInterfaces snapshot per pass. On an equal-rank tie, keeps `current` when
// still fresh so dual same-tier interfaces never flap.
function pickBestAddress(addrs, current, rankFn) {
  const ifaces = rankFn ? null : os.networkInterfaces();
  const score = rankFn || ((addr) => rankOf(addr, { ifaces }));
  let best = null;
  let bestRank = -1;
  for (const a of addrs.values()) {
    const r = score(a.address);
    if (!best || r > bestRank) {
      best = a;
      bestRank = r;
    } else if (r === bestRank) {
      if (current && a.address === current) best = a;
      else if ((!current || best.address !== current) && a.lastSeen > best.lastSeen) best = a;
    }
  }
  return best;
}

class Discovery extends EventEmitter {
  constructor({ macId, macName, fp }, port = P.PORT, opts = {}) {
    super();
    this.self = { id: macId, name: macName, fp, os: P.OS.MAC, port };
    this.reclaim = !!(opts && opts.rc); // beacon rc:1: this host accepts a non-takeover phone reclaim (#192)
    this.rankAddress = (opts && opts.rankAddress) || null;
    this.found = new Map(); // id -> {id, name, os, address, port, fp, lastSeen, invited, addrs}
    this.status = { on: false, error: '', localNetwork: true };
    this.waiters = new Map(); // address -> Set of resolve(device) for unicast probes
    this.sock = null;
    this.timers = [];
    this.sendErrors = new Set();
    this.extra = null; // Bluetooth (blepipe.js BleHost): devices near but not on this network, {list(), invite(id, user)}
    this._unsubPorts = this.rankAddress ? null : onPortsUpdated(() => this._rerankAll());
  }

  start() {
    this._bind();
    this.standard = Ports.standard((buf, rinfo, via) => this._onMessage(buf, rinfo, via)); // another UDP port chosen: the standard one too
    // One timer for all three (one wakeup every BEACON_MS): the beacon, the stale ones gone, and
    // every PROBE_MS a probe. Beacons stay at BEACON_MS: other computers drop us after DEVICE_STALE_MS.
    let n = 0;
    const every = Math.max(1, Math.round(P.PROBE_MS / P.BEACON_MS));
    this.timers.push(setInterval(() => {
      this._beacon();
      this._prune();
      if (++n % every === 0 && this.wantProbes) this.probe();
    }, P.BEACON_MS));
    this.wantProbes = true;
  }

  stop() {
    if (this.standard) this.standard.close();
    this.standard = null;
    for (const t of this.timers) clearInterval(t);
    clearTimeout(this.bindTimer);
    if (this._unsubPorts) { this._unsubPorts(); this._unsubPorts = null; }
    if (this.sock) try { this.sock.close(); } catch {}
    this.sock = null;
  }

  // On the network first; Bluetooth adds the ones it alone sees (ble: true, address 'ble:…').
  list() {
    const out = [...this.found.values()]
      .map(({ id, name, os: o, address, port, fp, invited, free, tv }) => ({ id, name, os: o, address, port, fp, invited: !!invited, free, tv }));
    if (this.extra) for (const d of this.extra.list()) if (!this.found.has(d.id)) out.push({ ...d, invited: false });
    return out.sort((a, b) => (b.invited - a.invited) || a.name.localeCompare(b.name));
  }

  get(id) {
    return this.found.get(id) || (this.extra && this.extra.list().find((d) => d.id === id)) || null;
  }

  // Broadcast a probe (everyone answers with a beacon), or unicast it to one address.
  probe(address) {
    const msg = { t: P.T.PROBE, v: P.PROTOCOL_VERSION, id: this.self.id };
    if (address) this._send(msg, address);
    else for (const target of this._targets()) this._send(msg, target);
  }

  // Refresh: what was found is forgotten (an invite stays), and whoever is there answers again.
  refresh() {
    let changed = false;
    for (const [id, d] of this.found) if (!d.invited) changed = this.found.delete(id);
    if (changed) this.emit('change');
    this._beacon();
    this.probe();
    setTimeout(() => this.probe(), 500); // UDP may drop one
  }

  // Ask one address who is there; resolves to the device or null after PROBE_REPLY_MS.
  ask(address) {
    if (!isIPv4(address)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const done = (d) => {
        clearTimeout(timer);
        const set = this.waiters.get(address);
        if (set) {
          set.delete(done); // only itself: a newer ask to the same address stays waiting
          if (!set.size) this.waiters.delete(address);
        }
        resolve(d);
      };
      const timer = setTimeout(() => done(null), P.PROBE_REPLY_MS);
      let set = this.waiters.get(address);
      if (!set) this.waiters.set(address, (set = new Set()));
      set.add(done);
      this.probe(address);
      setTimeout(() => this.waiters.get(address)?.size && this.probe(address), 500); // UDP may drop one
    });
  }

  // A Mac asks a PC to pair/connect to it (the Mac stays the host).
  // auto: not asked by a person (shared/autophone.js); a phone in a session ignores it.
  invite(address, auto = false) {
    if (String(address).startsWith('ble:')) {
      const d = this.extra && this.extra.list().find((x) => x.address === address);
      if (d) this.extra.invite(d.id, !auto);
      return;
    }
    const { id, name, os: o, port, fp } = this.self;
    this._send({ t: P.T.INVITE, v: P.PROTOCOL_VERSION, id, name, os: o, port, fp, ...(auto ? { auto: 1 } : {}) }, address);
  }

  _bind() {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', (buf, rinfo) => this._onMessage(buf, rinfo));
    sock.on('error', (err) => {
      console.error(`[discovery] ${err.code || err.message}`);
      if (sock !== this.sock) return;
      this.sock = null;
      try { sock.close(); } catch {}
      this._setStatus(false, `Can’t listen (${err.code || err.message})`);
      this.bindTimer = setTimeout(() => this._bind(), RETRY_BIND_MS);
    });
    this.sock = sock;
    sock.bind(Ports.udp(), () => {
      sock.setBroadcast(true);
      this._setStatus(true, '');
      this._beacon();
      this.probe();
    });
  }

  _setStatus(on, error) {
    if (this.status.on === on && this.status.error === error) return;
    Object.assign(this.status, { on, error });
    this.emit('change');
  }

  _targets() {
    const t = new Set(interfaces().map((i) => i.broadcast));
    t.add('255.255.255.255');
    return t;
  }

  _beaconMsg() {
    const { id, name, os: o, port, fp } = this.self;
    const msg = { t: P.T.BEACON, v: P.PROTOCOL_VERSION, id, name, port, fp, os: o, role: 'host' };
    if (this.reclaim) msg.rc = 1;
    return msg;
  }

  _beacon() {
    const msg = this._beaconMsg();
    for (const target of this._targets()) this._send(msg, target);
  }

  _send(msg, address, port, via) {
    if (!this.sock) return;
    const sent = (err) => {
      if (!err) {
        if (!this.status.localNetwork && address !== '255.255.255.255') {
          this.status.localNetwork = true;
          this.emit('change');
        }
        return;
      }
      const key = `${address}:${err.code}`;
      if (!this.sendErrors.has(key)) {
        this.sendErrors.add(key);
        console.error(`[discovery] send to ${address} failed: ${err.code || err.message}`);
      }
      // Only a broadcast tells: a probe to one address (a phone asleep or off Wi-Fi, a computer
      // that left) fails with EHOSTUNREACH too, and that isn't the permission.
      if (LOCAL_NETWORK_ERRORS.has(err.code) && this.status.localNetwork && this._targets().has(address)) {
        this.status.localNetwork = false;
        this.emit('change');
      }
    };
    const b = Buffer.from(JSON.stringify(msg));
    for (const p of port ? [port] : Ports.udpAll()) (via || this.sock).send(b, p, address, sent);
  }

  _onMessage(buf, rinfo, via) { // via: the socket it came to, when not ours (Ports.standard)
    let m;
    try {
      m = JSON.parse(buf.toString('utf8'));
    } catch {
      return;
    }
    if (!m || m.v !== P.PROTOCOL_VERSION || typeof m.id !== 'string' || m.id === this.self.id) return;
    if (m.t === P.T.PROBE) return this._send(this._beaconMsg(), rinfo.address, rinfo.port, via);
    if (m.t !== P.T.BEACON && m.t !== P.T.INVITE) return;
    const port = Number.isInteger(m.port) && m.port > 0 && m.port < 65536 ? m.port : P.PORT;
    // Older beacons came only from Macs.
    const o = Object.values(P.OS).includes(m.os) ? m.os : P.OS.MAC;
    const now = Date.now();
    const old = this.found.get(m.id);
    const addrs = (old && old.addrs) ? old.addrs : new Map();
    for (const [k, a] of addrs) if (now - a.lastSeen > P.DEVICE_STALE_MS) addrs.delete(k);
    const name = typeof m.name === 'string' && m.name ? m.name.slice(0, 100) : o === P.OS.MAC ? 'Mac' : 'PC';
    const dialPort = o === P.OS.ANDROID && Number.isInteger(m.dp) && m.dp > 0 && m.dp < 65536 ? m.dp : 0;
    const fp = P.normFingerprint(m.fp);
    const respondent = {
      id: m.id,
      name,
      os: o,
      address: rinfo.address,
      port,
      dialPort,
      fp,
      lastSeen: now,
      invited: (old && old.invited) || m.t === P.T.INVITE,
      free: m.free === 1, // a phone that is in no session now (shared/autophone.js)
      tv: m.tv === 1, // TwinDesk TV (android-tv/): a phone for the protocol, a TV in the lists (UI.osOf)
    };
    if (!addrs.has(rinfo.address) && addrs.size >= MAX_ADDRS_PER_PEER) {
      // Evict the oldest entry to bound candidate memory per peer.
      let oldestKey = null, oldestAt = Infinity;
      for (const [k, a] of addrs) if (a.lastSeen < oldestAt) { oldestAt = a.lastSeen; oldestKey = k; }
      if (oldestKey != null) addrs.delete(oldestKey);
    }
    addrs.set(rinfo.address, respondent);
    const best = pickBestAddress(addrs, old && old.address, this.rankAddress) || respondent;
    const d = {
      ...best,
      lastSeen: now,
      invited: (old && old.invited) || m.t === P.T.INVITE,
      addrs,
    };
    this.found.set(m.id, d);
    // Unicast ask(address) must resolve with the actual respondent at rinfo.address, not a cached alternate IP.
    const ws = this.waiters.get(rinfo.address);
    if (ws) for (const w of [...ws]) w({ ...respondent });
    if (m.t === P.T.INVITE) this.emit('invite', d);
    if (!old || old.name !== d.name || old.address !== d.address || old.port !== d.port || old.os !== d.os || old.dialPort !== d.dialPort || old.invited !== d.invited) this.emit('change');
  }

  _rerankAll() {
    let changed = false;
    for (const [id, d] of this.found) {
      if (!d.addrs || d.addrs.size < 2) continue;
      const best = pickBestAddress(d.addrs, d.address, this.rankAddress);
      if (best && (best.address !== d.address || best.port !== d.port)) {
        Object.assign(d, best, { lastSeen: d.lastSeen, invited: d.invited, addrs: d.addrs });
        changed = true;
      }
    }
    if (changed) this.emit('change');
  }

  _prune() {
    const now = Date.now();
    let changed = false;
    for (const [id, d] of this.found) {
      if (d.addrs) {
        for (const [k, a] of d.addrs) if (now - a.lastSeen > P.DEVICE_STALE_MS) d.addrs.delete(k);
        if (d.addrs.size === 0) {
          this.found.delete(id);
          changed = true;
        } else {
          const best = pickBestAddress(d.addrs, d.addrs.has(d.address) ? d.address : null, this.rankAddress);
          if (best && (best.address !== d.address || best.port !== d.port)) {
            Object.assign(d, best, { lastSeen: d.lastSeen, invited: d.invited, addrs: d.addrs });
            changed = true;
          }
        }
      } else if (now - d.lastSeen > P.DEVICE_STALE_MS) {
        this.found.delete(id);
        changed = true;
      }
    }
    if (changed) this.emit('change');
  }
}

module.exports = { Discovery, interfaces, isIPv4, pickBestAddress };
