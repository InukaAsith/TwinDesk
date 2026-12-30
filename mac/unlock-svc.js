// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's end of the Mac unlock service (mac-helper/unlock/service): one JSON line each way on app.sock. The shape
// shared/fullkvm/unlock-host.js expects of a service, as shared/fullkvm/svc-link.js gives it elsewhere:
//   connected, send(cmd, args), request(cmd, args, ms), events 'ready', 'exit', 'event' (this service sends none)
// 'ready' comes once the service answered, not when the socket opened. It connects again by itself. The socket is
// believed only where root alone can put it.
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');

const SOCK = '/var/run/twindesk-unlock/app.sock';
const RETRY_MS = 2000;
const MAX_LINE = 65536;

class UnlockSvc extends EventEmitter {
  constructor({ sock = SOCK, owner = 0, retry = RETRY_MS } = {}) {
    super();
    Object.assign(this, { where: sock, owner, retry });
    this.sock = null;
    this.connected = false;
    this.stopped = true;
    this.timer = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this._connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.sock) this.sock.destroy();
  }

  _roots() {
    try {
      const d = fs.lstatSync(path.dirname(this.where));
      const s = fs.lstatSync(this.where);
      return d.isDirectory() && d.uid === this.owner && !(d.mode & 0o022) && s.isSocket() && s.uid === this.owner;
    } catch { return false; }
  }

  _later() {
    clearTimeout(this.timer);
    if (this.stopped) return;
    this.timer = setTimeout(() => this._connect(), this.retry);
    if (this.timer.unref) this.timer.unref();
  }

  _connect() {
    if (this.stopped || this.sock) return;
    if (!this._roots()) return this._later();
    const sock = net.connect(this.where);
    let buf = '';
    this.sock = sock;
    sock.setEncoding('utf8');
    sock.on('connect', () => {
      this._ask('unlockInfo', {}, 3000).then(() => {
        if (this.sock !== sock || this.stopped) return;
        this.connected = true;
        this.emit('ready');
      }, () => sock.destroy());
    });
    sock.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) this._line(buf.slice(0, i));
      if (buf.length > MAX_LINE) sock.destroy();
    });
    sock.on('error', () => {}); // 'close' follows
    sock.on('close', () => {
      if (this.sock !== sock) return;
      this.sock = null;
      const was = this.connected;
      this.connected = false;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('The unlock service stopped')); }
      this.pending.clear();
      if (was) this.emit('exit', 1);
      this._later();
    });
  }

  _line(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    const p = m && typeof m === 'object' && this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.ok) p.resolve(m); else p.reject(new Error(typeof m.error === 'string' && m.error ? m.error : 'failed'));
  }

  _ask(cmd, args, ms) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('The unlock service didn’t answer')); }, ms);
      this.pending.set(id, { resolve, reject, timer });
      this.sock.write(JSON.stringify({ ...args, cmd, id }) + '\n');
    });
  }

  request(cmd, args = {}, ms = 3000) {
    return this.connected ? this._ask(cmd, args, ms) : Promise.reject(new Error('The unlock service isn’t running'));
  }

  send(cmd, args = {}) {
    if (!this.connected) return false;
    this.sock.write(JSON.stringify({ ...args, cmd }) + '\n');
    return true;
  }
}

module.exports = { UnlockSvc, SOCK };
