// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connect to Android by address, through Bluetooth LE: for a tablet that isn't on this Mac's network.
// The tablet advertises the TwinDesk phone service (BleServe.kt) and this Mac, the GATT central
// (mac-helper BlePhones.swift), links to it. open() asks it for a pipe whose far end is its own
// server, and listens on 127.0.0.1: the session's WebSocket dials that port, so the TLS, the pinned
// certificate, the pairing and the token are exactly those of a connection over the network.
//
// Helper: blpScan {on}, blpLink {dev, hello}, blpOpen {dev, as}, blpEnd {dev}, blpSend {dev, data},
// blpDrop {dev}; events blp.found {dev, info}, blp.linked, blp.opened, blp.data, blp.sent, blp.close,
// blp.gone. Events here: 'change' (tablets nearby changed).
'use strict';

const net = require('net');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { Pipe } = require('../shared/blepipe.js');

const STALE_MS = 15000; // a tablet not heard for this long is no longer near
const LINK_MS = 20000;
const OPEN_MS = 15000;

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

class BleAndroid extends EventEmitter {
  // self() -> {id, name, os}: who we are, said on the link.
  constructor({ helper, self }) {
    super();
    Object.assign(this, { helper, self });
    this.burstTimer = null;
    this.radio = false; // what the helper was told
    this.found = new Map(); // tablet id -> {dev, id, name, lastSeen}
    this.links = new Map(); // dev -> 'linking' | 'up'
    this.waits = new Map(); // `${event}:${dev}` -> [{resolve, reject}]
    this.pipes = new Map(); // dev -> {server, pipe, sock}
    helper.on('event', (name, m) => this._event(name, m));
    helper.on('ready', () => {
      this.links.clear();
      if (this.radio) this.helper.send('blpScan', { on: true });
    });
    setInterval(() => this._prune(), 5000).unref();
  }

  // Look for tablets for `ms`, then stop: the radio is only on while someone asked.
  scan(ms = 20000) {
    clearTimeout(this.burstTimer);
    this.burstTimer = setTimeout(() => { this.burstTimer = null; this._radio(); }, ms);
    this.burstTimer.unref();
    this._radio();
  }

  stopScan() {
    clearTimeout(this.burstTimer);
    this.burstTimer = null;
    this._radio();
  }

  get scanning() {
    return !!this.burstTimer;
  }

  _radio() {
    const on = !!this.burstTimer;
    if (on === this.radio) return;
    this.radio = on;
    this.helper.send('blpScan', { on });
    this.emit('change');
  }

  list() {
    return [...this.found.values()].map(({ id, name }) => ({ id, name }));
  }

  near(id) {
    return this.found.has(id);
  }

  // Look for this tablet for up to `ms`: whether it's near.
  async find(id, ms = 8000) {
    if (this.found.has(id)) return true;
    this.scan(ms + 2000);
    const end = Date.now() + ms;
    while (Date.now() < end && !this.found.has(id)) await new Promise((r) => setTimeout(r, 250));
    return this.found.has(id);
  }

  // A pipe to the tablet, its far end its server: resolves with the local port to dial.
  async open(id) {
    const f = this.found.get(id);
    if (!f) throw new Error('That tablet isn’t near over Bluetooth.');
    const dev = f.dev;
    this._closePipe(dev);
    if (this.links.get(dev) !== 'up') await this._link(dev);
    const server = net.createServer();
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const entry = { server, pipe: null, sock: null };
    this.pipes.set(dev, entry);
    server.on('connection', (sock) => {
      if (entry.sock) return sock.destroy(); // one session per pipe
      entry.sock = sock;
      entry.pipe = new Pipe(this.helper, dev, sock, 'blpSend');
      sock.on('error', () => {});
      sock.on('close', () => {
        if (this.pipes.get(dev) !== entry) return;
        this._closePipe(dev);
        this.helper.send('blpEnd', { dev });
      });
    });
    try {
      const opened = this._wait('blp.opened', dev, OPEN_MS);
      this.helper.send('blpOpen', { dev, as: 'client' });
      await opened;
    } catch (e) {
      this._closePipe(dev);
      throw e;
    }
    return server.address().port;
  }

  _link(dev) {
    const linked = this._wait('blp.linked', dev, LINK_MS);
    this.links.set(dev, 'linking');
    this.helper.send('blpLink', { dev, hello: JSON.stringify({ ...this.self(), as: 'client' }) });
    return linked.catch((e) => {
      this.links.delete(dev);
      this.helper.send('blpDrop', { dev });
      throw e;
    });
  }

  _wait(event, dev, ms) {
    const key = `${event}:${dev}`;
    return new Promise((resolve, reject) => {
      const w = { resolve: () => { clearTimeout(t); resolve(); }, reject: (e) => { clearTimeout(t); reject(e); } };
      const t = setTimeout(() => { this._unwait(key, w); reject(new Error('The tablet didn’t answer over Bluetooth.')); }, ms);
      this.waits.set(key, [...(this.waits.get(key) || []), w]);
    });
  }

  _unwait(key, w) {
    const rest = (this.waits.get(key) || []).filter((x) => x !== w);
    if (rest.length) this.waits.set(key, rest); else this.waits.delete(key);
  }

  _settle(event, dev, error) {
    const key = `${event}:${dev}`;
    const list = this.waits.get(key) || [];
    this.waits.delete(key);
    for (const w of list) (error ? w.reject(error) : w.resolve());
  }

  // Everything waiting on this tablet fails: its link or pipe ended.
  _failAll(dev, why) {
    for (const event of ['blp.linked', 'blp.opened']) this._settle(event, dev, new Error(why));
  }

  _event(name, m) {
    if (!name.startsWith('blp.')) return;
    const dev = str(m.dev, 64);
    switch (name) {
      case 'blp.found': {
        let info;
        try { info = JSON.parse(m.info); } catch { return; }
        if (!info || typeof info.id !== 'string' || !info.id || info.os === P.OS.IOS) return;
        const old = this.found.get(info.id);
        this.found.set(info.id, { dev, id: info.id.slice(0, 64), name: str(info.name, 64) || 'Android', lastSeen: Date.now() });
        if (!old || old.dev !== dev || old.name !== info.name) this.emit('change');
        return;
      }
      case 'blp.linked':
        this.links.set(dev, 'up');
        return this._settle('blp.linked', dev);
      case 'blp.opened':
        return this._settle('blp.opened', dev);
      case 'blp.data': {
        const e = this.pipes.get(dev);
        if (e && e.pipe) e.pipe.data(m.data);
        return;
      }
      case 'blp.sent': {
        const e = this.pipes.get(dev);
        if (e && e.pipe) e.pipe.sent(Number(m.bytes) || 0);
        return;
      }
      case 'blp.close': // the pipe (the link stays), or a link that didn't come up
        this._closePipe(dev);
        if (this.links.get(dev) === 'linking') this.links.delete(dev);
        return this._failAll(dev, str(m.error, 200) || 'The tablet closed the Bluetooth connection.');
      case 'blp.gone':
        this._closePipe(dev);
        this.links.delete(dev);
        return this._failAll(dev, 'The tablet went out of range.');
    }
  }

  _closePipe(dev) {
    const e = this.pipes.get(dev);
    if (!e) return;
    this.pipes.delete(dev);
    try { e.server.close(); } catch { /* closed */ }
    if (e.sock) e.sock.destroy();
  }

  _prune() {
    let changed = false;
    for (const [id, f] of this.found) {
      if (Date.now() - f.lastSeen > STALE_MS && !this.pipes.has(f.dev) && this.links.get(f.dev) !== 'up') changed = this.found.delete(id) || changed;
    }
    if (changed) this.emit('change');
  }

  stop() {
    this.stopScan();
    for (const dev of [...this.pipes.keys()]) this._closePipe(dev);
    for (const dev of [...this.links.keys()]) this.helper.send('blpDrop', { dev });
    this.links.clear();
  }
}

module.exports = { BleAndroid };
