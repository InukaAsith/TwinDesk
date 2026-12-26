// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM (docs/full-kvm.md): the app's end of the service's kvm pipe. The service (Linux
// linux/fullkvm/service.js, Windows TwinDeskService) runs the helper with the rights the lock screen,
// UAC and the login screen need; this speaks the helper's JSON lines to it, like ../../linux/helper.js
// to a helper of its own: send(), request(), sendMove(), events 'ready', 'event' (name, msg), 'exit'.
// Only the mouse-and-keyboard commands go through (KVM); the service refuses the rest.
// It keeps trying to connect while there is a service (a socket file, a pipe): one that isn't
// installed, or isn't this user's (another person is at the computer), costs a failed connect now and then.
// Windows: another account can make a pipe of that name while the service's isn't there (between two
// clients, at a change of user), so the service proves it is the service before anything goes or is
// believed. It writes a new key to %ProgramData%\TwinDesk\kvm.key each time it opens the pipe, which
// only SYSTEM and the pipe's person (or the machine node's LOCAL SERVICE) may read, and answers our
// hello's nonce with its HMAC. Linux's socket is in /run/twindesk, root's: nobody else can make it.
//   const s = new SvcLink(path); s.start(); s.on('ready', …); s.connected
'use strict';

const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const KVM = new Set(['ping', 'keepalive', 'kvmConfig', 'screens', 'capture', 'place', 'armReturn', 'inject', 'pen', 'touch', 'releaseAll', 'watchRelease', 'moveTo', 'info',
  'dragCross', 'dragHold', 'unswallow', // Windows: file drags our helper's strip catches (shared/fullkvm/route.js); _write sends nothing else
  'serviceLog', // Debug (docs/debug.md): a piece of the service's own log, which only it may read; it answers itself
  'crossAnim', // Windows: a plugin's crossing animation (shared/crossanim.js), drawn by the agent
  'caps', // Windows: Caps Lock and Num Lock (shared/capsync.js) by the agent, on the lock and login screens too
  'unlockInfo', 'unlockReach', 'unlockChallenge', 'unlockSign', 'unlockNo']); // Biometric unlock (shared/fullkvm/unlock-host.js): the service answers these itself
const RETRY_MS = 2000;
const REQUEST_MS = 3000;
const isPipe = (p) => p.startsWith('\\\\.\\pipe\\');
const PIPE_KEY = process.env.TWINDESK_KVM_KEY || path.join(process.env.ProgramData || 'C:\\ProgramData', 'TwinDesk', 'kvm.key'); // Service.cs Paths.PipeKey

class SvcLink extends EventEmitter {
  constructor(where, { exists = (p) => isPipe(p) || fs.existsSync(p), keyFile = isPipe(where) ? PIPE_KEY : null } = {}) {
    super();
    this.where = where;
    this.exists = exists;
    this.keyFile = keyFile; // the service's key: it must prove it knows it (null: nothing to prove)
    this.proven = !keyFile; // the service answered our hello's nonce with its HMAC
    this.proof = null; // that HMAC
    this.early = null; // the agent's "ready" that came before the proof
    this.sock = null;
    this.ready = false; // connected, and its helper said ready
    this.backend = '';
    this.serviceVersion = '';
    this.buf = '';
    this.nextId = 1;
    this.pending = new Map();
    this.timer = null;
    this.stopped = true;
    this.error = '';
  }

  get connected() {
    return this.ready;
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

  _later() {
    clearTimeout(this.timer);
    if (!this.stopped) this.timer = setTimeout(() => this._connect(), RETRY_MS);
  }

  _connect() {
    if (this.stopped || this.sock) return;
    if (!this.exists(this.where)) return this._later();
    const sock = net.connect(this.where);
    this.sock = sock;
    this.buf = '';
    this.proven = !this.keyFile;
    this.proof = null;
    this.early = null;
    sock.setEncoding('utf8');
    if (this.keyFile) {
      sock.once('connect', () => {
        let key;
        try { key = Buffer.from(fs.readFileSync(this.keyFile, 'utf8').trim(), 'hex'); } catch (_) { key = null; }
        if (!key || key.length < 32) { this.error = 'the Full KVM service isn’t this account’s'; return sock.destroy(); }
        const nonce = crypto.randomBytes(32).toString('hex');
        this.proof = crypto.createHmac('sha256', key).update(nonce).digest();
        sock.write(JSON.stringify({ cmd: 'hello', nonce }) + '\n');
      });
    }
    sock.on('data', (d) => this._data(d));
    sock.on('error', (e) => { this.error = e.code || e.message; });
    sock.on('close', () => {
      if (this.sock !== sock) return;
      this.sock = null;
      const was = this.ready;
      this.ready = false;
      this.backend = '';
      this.serviceVersion = '';
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Full KVM service gone')); }
      this.pending.clear();
      if (was) this.emit('exit', 1);
      this._later();
    });
  }

  _data(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_) { console.log('[fullkvm] ' + line.slice(0, 300)); continue; } // the service's helper's stderr (it shares the pipe)
      if (!msg || typeof msg !== 'object') continue;
      if (!this.proven) { // its answer to our hello first: nothing else is believed till then
        if (msg.event === 'ready') this.early = msg;
        if (msg.event !== 'hello' || !this.proof) continue;
        const got = Buffer.from(typeof msg.proof === 'string' ? msg.proof : '', 'hex');
        if (got.length !== this.proof.length || !crypto.timingSafeEqual(got, this.proof)) {
          this.error = 'not the Full KVM service';
          console.log('[fullkvm] the pipe’s server isn’t the Full KVM service: not used');
          this.sock.destroy();
          return;
        }
        this.proven = true;
        if (this.early) { msg = this.early; this.early = null; } else continue;
      }
      if (msg.event === 'ready') {
        this.ready = true;
        this.backend = msg.backend || '';
        this.error = '';
        this.emit('ready');
      } else if (msg.event === 'serviceVersion') {
        this.serviceVersion = typeof msg.version === 'string' ? msg.version : '';
      } else if (msg.event) {
        this.emit('event', msg.event, msg);
      } else if (this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg); else p.reject(new Error(msg.error || 'failed'));
      }
    }
  }

  _write(obj) {
    if (!this.sock || !this.ready || !this.proven || !KVM.has(obj.cmd)) return false;
    this.sock.write(JSON.stringify(obj) + '\n');
    return true;
  }

  send(cmd, args = {}) {
    return this._write({ ...args, cmd });
  }

  sendMove(dx, dy) {
    return this._write({ cmd: 'inject', ev: { t: 'k.mm', dx: Number.isFinite(dx) ? dx : 0, dy: Number.isFinite(dy) ? dy : 0 } });
  }

  request(cmd, args = {}, ms = REQUEST_MS) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      if (!this._write({ ...args, cmd, id })) return reject(new Error('Full KVM service not connected'));
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Full KVM: ' + cmd + ' timed out')); }, ms);
      this.pending.set(id, { resolve, reject, timer });
    });
  }
}

module.exports = { SvcLink, KVM };
