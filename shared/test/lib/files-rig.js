// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For the file transfer tests and the benchmark: two devices with the apps' real senders and receivers
// (windows|linux/filedrop.js and filerecv.js, mac/filesend.js and drop.js), real files engines over
// HTTPS on loopback, and a control link that can be cut and joined again.
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const Module = require('module');
const { execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const P = require('../../protocol.js');
const { FastFiles } = require('../../fastfile.js');
const { Fx2 } = require('../../fx2.js');

const shown = []; // what the receivers showed in the file manager
let dataDir = '';
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getPath: () => dataDir, isReady: () => true }, shell: { showItemInFolder: (p) => shown.push(p) }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) }, powerSaveBlocker: { start: () => 1, stop() {} }, Notification: class { show() {} close() {} } };
  if (id === './fm') return { at: async () => null, showItems: (l) => shown.push(...l) };
  if (id === 'child_process') return { ...load.call(this, id, ...args), spawn: () => ({ unref() {}, on() {} }) };
  return load.call(this, id, ...args);
};

function certs(dir) {
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  if (!fs.existsSync(key)) execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const c = fs.readFileSync(cert);
  return { key: fs.readFileSync(key), cert: c, fp: P.normFingerprint(new crypto.X509Certificate(c).fingerprint256) };
}

const until = async (cond, what = 'condition', ms = 30000) => {
  const t = Date.now();
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() - t > ms) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// The files engine in a process of its own, as the apps have it (a utility process there).
function forkEngine(fx2) {
  fx2._inProcess = function () {
    const child = require('child_process').fork(path.join(__dirname, '..', '..', this.engineFile), [], { serialization: 'advanced', execArgv: ['-r', path.join(__dirname, 'cpu-report.js')] });
    const none = { destroy() {} };
    this.engine = { agent: none, plainAgent: none, server: { close: () => child.kill() }, child };
    this.post = (m) => { if (child.connected) child.send(m); };
    child.on('message', (m) => { if (m && m.ev === 'cpu') this.cpu(m); else this._on(m); });
    this.usage = () => new Promise((r) => { this.cpu = r; child.send({ op: 'cpu' }); });
  };
}

// One device. o: {id, name, os: 'windows'|'linux'|'mac', dir (received files), data (its app data), tls,
// host, noFx2, fork (its engine in its own process), extra (options for the sender and the receiver)}
class Device {
  constructor(o) {
    Object.assign(this, { os: 'windows', ...o });
    fs.mkdirSync(this.dir, { recursive: true });
    fs.mkdirSync(this.data, { recursive: true });
    dataDir = this.data;
    this.peer = null; // the other Device, or {id, name, take(m)} for one in another process
    this.up = false;
    this.info = null; // the session as FastFiles sees it
    this.log = [];
    this.fx2 = this.noFx2 ? null : new Fx2({ tls: this.host ? { key: this.tls.key, cert: this.tls.cert } : null });
    if (this.fx2 && this.fork) forkEngine(this.fx2);
    if (this.fx2) this.fx2.need('session', true);
    this.fx = new FastFiles({ session: () => (this.up ? this.info : null), deliver: (m) => this.deliver(m), send: (m) => this.send(m), fx2: this.fx2 });
    this.settings = { files: { dropToMac: true, acceptFromMac: true, acceptDrops: true, receivedFolder: this.dir, folder: this.dir, outboxHours: 24, dragEdge: true } };
    this.make();
  }

  make() {
    const settings = this.settings;
    const extra = this.extra || {};
    if (this.os === 'mac') {
      const server = this.link = new EventEmitter();
      server.setMaxListeners(100);
      const me = this;
      Object.defineProperty(server, 'current', { get: () => (me.up ? me.ctx : null) });
      server.fx = this.fx;
      server.sendToClient = (m) => this.send(m);
      const { FileSend } = require('../../../mac/filesend.js');
      const { Drop } = require('../../../mac/drop.js');
      this.sender = new FileSend(server, () => settings, { outboxFile: path.join(this.data, 'outbox.json'), ...extra });
      this.receiver = new Drop({ server, helper: Object.assign(new EventEmitter(), { request: async () => ({}) }), displays: { target: () => null }, getSettings: () => settings, ...extra });
    } else {
      const link = this.link = new EventEmitter();
      link.setMaxListeners(100);
      const me = this;
      Object.defineProperty(link, 'status', { get: () => ({ state: me.up ? 'connected' : 'disconnected' }) });
      Object.defineProperty(link, 'current', { get: () => (me.up ? { transport: 'ip' } : null) });
      link.bufferedAmount = 0;
      link.fx = this.fx;
      link.send = (m) => this.send(m);
      const FileDrop = require(`../../../${this.os}/filedrop.js`);
      const FileRecv = require(`../../../${this.os}/filerecv.js`);
      this.sender = new FileDrop({ link, settings, outboxFile: path.join(this.data, 'outbox.json'), peer: () => (this.peer ? { id: this.peer.id, name: this.peer.name } : null), onProgress: () => {}, ...extra });
      this.receiver = new FileRecv({ link, helper: { request: async () => ({}) }, settings, onChange: () => {}, peer: () => (this.peer ? { id: this.peer.id, name: this.peer.name } : null), ...extra });
    }
  }

  send(m) {
    if (!this.up || !this.peer) return false;
    this.log.push(m);
    if (this.log.length > 5000) this.log.shift();
    const peer = this.peer, era = this.era;
    const s = JSON.stringify(m);
    setImmediate(() => { if (this.era === era && this.up) peer.take(JSON.parse(s)); });
    return true;
  }

  take(m) { if (this.up && !this.fx.incoming(m)) this.deliver(m); }
  deliver(m) { this.link.emit(this.os === 'mac' ? `t:${m.t}` : m.t, m); }

  // info: {host, token, …} as peer.js's _fxSession
  connect(peer, info) {
    this.peer = peer;
    this.info = info;
    this.up = true;
    this.era = (this.era || 0) + 1;
    this.ctx = { authed: true, deviceId: peer.id, name: peer.name, ws: { readyState: 1, OPEN: 1, bufferedAmount: 0 } };
    this.fx.reset();
    this.link.emit(this.os === 'mac' ? 'client' : 'welcome', this.os === 'mac' ? this.ctx : {});
  }

  cut() {
    if (!this.up) return;
    this.up = false;
    this.link.emit('closed', this.ctx);
    this.fx.reset();
  }

  close() {
    this.cut();
    if (this.fx2) this.fx2.close();
    if (this.srv) this.srv.close();
  }
}

// Joins two devices: the first is the host. Joining again after cut() is a new session.
async function join(host, guest) {
  if (host.fx2) await until(() => host.fx2.port > 0, 'the host’s engine listens');
  if (!host.srv) {
    host.srv = https.createServer({ key: host.tls.key, cert: host.tls.cert }, (req, res) => { if (!host.fx.request(req, res)) { res.writeHead(404); res.end(); } });
    await new Promise((r) => host.srv.listen(0, '127.0.0.1', r));
  }
  const token = P.randomHex(16);
  const fx2 = !!(host.fx2 && guest.fx2);
  host.up = guest.up = true; // both ends are there before either says anything
  const h = { host: true, token, transport: 'ip', address: '127.0.0.1', fx2 };
  const g = { host: false, token, transport: 'ip', address: '127.0.0.1', port: host.srv.address().port, fp: host.tls.fp, fx2, fx2Port: host.fx2 ? host.fx2.port : 0 };
  host.peer = guest; guest.peer = host;
  host.connect(guest, h);
  guest.connect(host, g);
}

module.exports = { Device, join, certs, until, sha, shown, setData: (d) => { dataDir = d; } };
