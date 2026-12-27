// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The guest side of the mesh: one Link (link.js) per paired host, kept in hosts.json (a list).
//
// A host is a computer we dial (we were paired from it). Pairing runs one at a time: startPairing()
// dials the other computer, confirmCode() after both sides show the same 6-digit code, and on
// success the new Link joins the list ('add').
//
// Storage: hosts.json is already a list on this Mac; its entries of the first versions used `id`
// and `name` instead of macId and macName, which load() converts (docs/mesh.md: migration).
//
// Tie-break: when two computers hold each other (each dials the other, and each accepts the other's
// inbound link), the smaller device id dials at once and the larger one waits INBOUND_WAIT_MS for
// the inbound link before dialling itself. A link that has an inbound link never dials a second one.
// A one-way pairing never waits.
//
// Events: 'add' (link), 'remove' (id), 'change' (link), 'welcome' (link, msg), 'closed' (link, msg).
'use strict';

const { EventEmitter } = require('events');
const { Link } = require('./link');
const P = require('../../shared/protocol.js');

const FILE = 'hosts.json';

const valid = (p) => !!p && typeof p.macId === 'string' && !!p.macId && typeof p.token === 'string'
  && typeof p.fp === 'string' && !!p.fp && typeof p.address === 'string' && !!p.address && Number.isInteger(p.port);

// An entry as stored: {macId, macName, os, address, port, fp, token, lastSeen}.
function fromStored(e) {
  if (!e || typeof e !== 'object') return null;
  const macId = e.macId || e.id;
  return {
    macId,
    macName: e.macName || e.name || '',
    os: e.os,
    address: e.address,
    port: e.port,
    fp: e.fp,
    token: e.token,
    lastSeen: e.lastSeen || 0,
  };
}

class LinkManager extends EventEmitter {
  // opts: device {id, name}; storage {read, write, remove?} (default: store.js); hostPairing: the
  //   Pairing (pairing.js) of this Mac, to know which devices hold us as their host (mutual pairs);
  //   resolveAddress(macId) -> {address, port}|null; inboundWaitMs (default P.INBOUND_WAIT_MS).
  constructor({ device, storage, hostPairing = null, resolveAddress = null, inboundWaitMs = P.INBOUND_WAIT_MS } = {}) {
    super();
    this.device = device;
    this.storage = storage || require('./store');
    this.hostPairing = hostPairing;
    this.resolveAddress = resolveAddress;
    this.inboundWaitMs = inboundWaitMs;
    this.links = new Map(); // macId -> Link
    this.pairLink = null; // the Link of the pairing in progress (not yet a host)
    this.inbound = new Set(); // ids with an authenticated inbound link (they dialled us)
    this.waitSince = new Map(); // id -> when the wait for an inbound link began
    this.busyFlags = new Map(); // id -> boolean from setBusy()
    this.started = false;
    this.closed = false;
    this.server = null;
    this.entries = this._load();
    for (const entry of this.entries) this.links.set(entry.macId, this._newLink(entry));
  }

  // ---- public API ----

  list() {
    return [...this.links.values()];
  }

  // The stored hosts as the UI lists them: [{id, name, os, address, lastSeen}].
  get hosts() {
    return this.view().hosts;
  }

  // Try the hosts again at once (a Mac host that came back, or an inbound link that ended).
  poke() {
    for (const link of this.links.values()) if (!link.authed) link.poke();
  }

  // Upgrade any idle session when discovery sees a strictly higher-priority address (e.g. Thunderbolt Bridge).
  checkBetterAddresses() {
    if (!this.resolveAddress) return;
    for (const [id, link] of this.links) if (link.authed) link.upgradeIfBetter(this.resolveAddress(id));
  }

  get(id) {
    return this.links.get(id) || null;
  }

  // The pairing in progress: its state for the UI ({phase, code, error, ...}) or null.
  pairState() {
    return this.pairLink ? this.pairLink.pairState : null;
  }

  // Dial the computer at target {address, port, macName} to pair with it. One pairing at a time.
  startPairing({ address, port, macName } = {}) {
    if (this.closed) return false;
    if (this.pairLink) {
      if (this.pairLink.pairState && this.pairLink.pairState.phase !== 'failed') return false;
      this.cancelPair();
    }
    if (this.links.size >= P.MAX_DEVICES) return false;
    const link = this._newLink(null);
    this.pairLink = link;
    link.startPairing({ address, port, macName });
    return true;
  }

  confirmCode() {
    if (this.pairLink) this.pairLink.confirmCode();
  }

  cancelPair() {
    const link = this.pairLink;
    if (!link) return;
    this.pairLink = null;
    link.cancelPair();
    link.destroy();
  }

  // A host the mesh introduced (shared/intro.js grant {macId, macName, os, address, port, fp, token}):
  // stored like a finished pairing, a Link created (and started when we are). False when it is not
  // valid, already a link, or the list is full.
  addGrant(g) {
    if (this.closed || !g) return false;
    const entry = fromStored({ ...g, fp: P.normFingerprint(g.fp), lastSeen: Date.now() });
    if (!valid(entry) || entry.macId === this.device.id) return false;
    const have = this.links.get(entry.macId);
    if (have) {
      // Already a link: the host made this token for us and may no longer take the one we have. Kept
      // for the next connect (else 'not paired' then, and the host forgotten here for good).
      if (have.pairing && have.pairing.token !== entry.token) {
        have.pairing.token = entry.token;
        this._save(have, have.pairing);
        console.log(`[autojoin] kept the new token of ${entry.macName || entry.macId}`);
      }
      return false;
    }
    if (this.links.size >= P.MAX_DEVICES) return false;
    this.entries = this.entries.filter((e) => e.macId !== entry.macId);
    this.entries.push(entry);
    this._write();
    const link = this._newLink(entry);
    this.links.set(entry.macId, link);
    this.emit('add', link);
    if (this.started) link.start();
    return true;
  }

  // Forget a host: its link stops and its pairing is removed.
  forget(id) {
    const link = this.links.get(id);
    if (!link) return;
    link.forget(); // store.clear() -> _drop(): removes the entry and the link, emits 'remove'
    link.destroy();
  }

  // Dial every host. Links that must wait (tie-break, inbound link present) wait by themselves.
  start() {
    this.started = true;
    for (const link of this.links.values()) link.start();
  }

  // Stop everything for good (no reconnects). The storage is kept.
  close() {
    this.closed = true;
    for (const link of this.links.values()) link.destroy();
    if (this.pairLink) this.pairLink.destroy();
  }

  // Liveness: a busy link (driving, driven, or selected) pings every PING_MS. Default: a manager
  // with exactly one link treats it as busy (the one-device behaviour); with more, idle.
  setBusy(id, flag) {
    if (flag == null) this.busyFlags.delete(id); // null: back to the default (one link, or the selected one)
    else this.busyFlags.set(id, !!flag);
  }

  // Connect the server (server.js) so that its authenticated clients count as inbound links.
  bindServer(server) {
    this.server = server;
    server.on('client', (ctx) => this.inboundConnected(ctx.deviceId));
    server.on('parted', (ctx) => {
      const link = server.clients.get(ctx.deviceId) === ctx && this.links.get(ctx.deviceId);
      if (link && !link.authed) link.disconnect(); // Disconnect on either side: ours stays away until Connect too
    });
    server.on('closed', (ctx) => {
      if (ctx.authed && ctx.deviceId && !server.clients.has(ctx.deviceId)) this.inboundDisconnected(ctx.deviceId);
    });
  }

  // The host-side link of device id came up (it dialled us): we drop our own socket to it, so
  // there is one link, and our link waits until the inbound one ends.
  inboundConnected(id) {
    if (!id) return;
    this.inbound.add(id);
    this.waitSince.delete(id);
    const link = this.links.get(id);
    if (!link) return;
    link.stopped = null;
    link.yieldSession(); // authenticated, or still dialling: it yields either way
  }

  // The inbound link of device id ended: we wait for it to come back, then dial ourselves.
  inboundDisconnected(id) {
    if (!id) return;
    this.inbound.delete(id);
    this.waitSince.delete(id);
    const link = this.links.get(id);
    if (link && !link.authed && !this.closed) link.poke();
  }

  // Plain data for the Mac's UI: the hosts we dial and the pairing in progress.
  view() {
    const hosts = this.entries.map((e) => ({ id: e.macId, name: e.macName, os: e.os || P.OS.MAC, address: e.address, lastSeen: e.lastSeen || 0 }));
    const states = [...this.links.values()].map((l) => l.status.state);
    const first = this.links.size ? [...this.links.values()][0] : null;
    return {
      status: first ? { ...first.status } : { state: 'idle', message: '' },
      states,
      pairing: this.pairState() ? { ...this.pairState() } : null,
      hosts,
    };
  }

  // ---- internals ----

  _newLink(entry) {
    let link = null;
    link = new Link({
      device: this.device,
      blocked: () => this._blocked(link),
      busy: () => this._busy(link),
      partner: () => { const id = this._idOf(link); return !!id && this.busyFlags.get(id) === true; }, // input shared over it: never quiet (#143)
      resolveAddress: (id) => (this.resolveAddress ? this.resolveAddress(id) : null),
      store: {
        load: () => entry,
        save: (p) => this._save(link, p),
        clear: () => this._drop(link),
      },
    });
    link.on('welcome', (msg) => this.emit('welcome', link, msg));
    link.on('closed', (msg) => this.emit('closed', link, msg));
    link.onState(() => this.emit('change', link));
    link.on('request', () => this.emit('request', link)); // a pairing code is ready: show the window
    return link;
  }

  _idOf(link) {
    return link.pairing ? link.pairing.macId : null;
  }

  _blocked(link) {
    if (this.closed) return true;
    const id = this._idOf(link);
    if (!id) return false; // a pairing in progress dials at once
    if (this.inbound.has(id) || (this.server && this.server.clients.has(id))) return true;
    if (!this._mutual(id)) return false;
    if (this.device.id < id) return false; // the smaller id dials at once
    if (!this.waitSince.has(id)) this.waitSince.set(id, Date.now());
    return Date.now() - this.waitSince.get(id) < this.inboundWaitMs;
  }

  // Both computers hold each other: we dial them, and they are one of our hosts' guests.
  _mutual(id) {
    if (!this.hostPairing || !this.links.has(id)) return false;
    return this.hostPairing.list().some((x) => x.id === id);
  }

  _busy(link) {
    const id = this._idOf(link);
    if (!id) return true;
    if (this.busyFlags.has(id)) return this.busyFlags.get(id);
    return this.links.size <= 1;
  }

  // A pairing succeeded (or a stored link's address changed): remember the entry.
  _save(link, p) {
    const entry = {
      macId: p.macId, macName: p.macName, os: p.os, address: p.address, port: p.port, fp: p.fp, token: p.token, lastSeen: Date.now(),
    };
    this.entries = this.entries.filter((e) => e.macId !== p.macId);
    this.entries.push(entry);
    this._write();
    if (this.pairLink === link) {
      this.pairLink = null;
      const old = this.links.get(p.macId);
      if (old && old !== link) {
        this.links.delete(p.macId);
        old.destroy();
        this.emit('remove', p.macId);
      }
      this.links.set(p.macId, link);
      this.emit('add', link);
    }
  }

  _drop(link) {
    let id = null;
    for (const [k, v] of this.links) if (v === link) id = k;
    if (id === null) return;
    this.links.delete(id);
    this.entries = this.entries.filter((e) => e.macId !== id);
    this._write();
    link.destroy(); // A peer can forget us without going through the manager's Forget action.
    this.emit('remove', id);
  }

  _write() {
    this.storage.write(FILE, this.entries);
  }

  _load() {
    const list = this.storage.read(FILE, []);
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
      const e = fromStored(raw);
      if (valid(e) && !out.some((x) => x.macId === e.macId)) out.push(e);
    }
    return out.slice(0, P.MAX_DEVICES);
  }
}

module.exports = { LinkManager };
