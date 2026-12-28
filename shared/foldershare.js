// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shared folders with a phone, both ways, for the Mac, PC and Linux apps (FolderShare.kt on the
// phone). Made by phonehub.js while a phone is connected; on USB, Wi-Fi or Wi-Fi Direct, never
// through Bluetooth: there the phone says it shares one (share.offer {on: false, wifi}), and Open
// moves the session onto Wi-Fi Direct first (wifi(true), netlink.js), kept up while it's mounted.
//   - The phone's folder here: the phone serves the folder chosen in TwinDesk there over WebDAV
//     with TLS (share.offer {on, port, secret, name, cert}: its certificate comes through the
//     session, so it's pinned) and this computer mounts it as the Mount page mounts the phone
//     (Finder, a drive letter, GVFS: phonedrive.js's mounter) through a proxy on 127.0.0.1 here,
//     as the file managers want plain http. To the phone's address, or through `adb forward` when
//     the session runs through the cable. No adb otherwise.
//   - This computer's folder on the phone: a small file server here over HTTPS with the session's
//     own certificate, which the phone pinned when it paired (the folder, nothing above it, a
//     secret token as the URL's first segment), that the phone shows in Android's Files app and
//     every app's file picker (share.host {on, port, token, name}). Through the cable the phone
//     reaches it with `adb reverse`.
// Each end takes connections only from the other's address in the session (the cable: 127.0.0.1),
// and nothing crosses the network unencrypted.
// settings (hub), both off until switched on: shareMount (mount the phone's folder when it shares
// one), shareServe (share this computer's folder), shareFolder ('' = default).
// Shared folders (shared/drive-folders.js, settings.drive.folders): the ones shared with this phone are
// served too. Then the phone sees a top level of folders: this computer's folder (while shareServe is on)
// and each shared folder, by name; nothing can be made, renamed or deleted at that top level.
//
// Events: 'change' (view).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const P = require('./protocol.js');

const op = (url) => String(url).replace(/^\/[^/?]+/, '/…'); // a request, for the log: never the token
const isLoopback = (a) => a === '127.0.0.1' || a === '::1' || a === 'localhost';
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

class FolderShare extends EventEmitter {
  // hub: phonehub.js (settings, save, phone, server). mounter: phonedrive.js's for this system.
  // adb: the phone bridge's (run), only for a phone on the cable. serialOf(deviceId): its USB serial.
  // chooseFolder(): a folder picked here. defaultFolder: shared when none was chosen.
  // tls(): the session server's certificate and key ({key, cert} or {pfx, passphrase}).
  // wifi(on): through Bluetooth, Wi-Fi Direct for the folder (resolves true once the session is on
  // it) or not any more; none where this computer has no Bluetooth sessions.
  constructor(hub, { mounter, adb, serialOf, chooseFolder, defaultFolder, tls, wifi }) {
    super();
    Object.assign(this, { hub, mounter, adb, serialOf, chooseFolder, defaultFolder, tls, wifi });
    this.offerBle = ''; // the folder's name while the phone shares one and the session is on Bluetooth
    this.wantMount = false; // Open through Bluetooth: mounted when the offer comes on Wi-Fi
    this.proxy = null; // 127.0.0.1 -> the phone's WebDAV over TLS, while mounted
    // The phone's folder here
    this.offer = null; // {port, secret, name} while the phone shares one
    this.mountPath = '';
    this.mountPort = 0; // the port as this computer reaches it (adb forward's through the cable)
    this.mountHost = '';
    this.busy = '';
    this.message = '';
    // This computer's folder on the phone
    this.server = null;
    this.port = 0;
    this.token = crypto.randomBytes(16).toString('hex');
    this.live = new Set(); // {rel, root, res}: files streaming to or from the phone now (_cut ends them)
    this.serveError = '';
    this.timer = setInterval(() => this._watch(), 5000);
  }

  get settings() {
    return this.hub.settings;
  }

  get folder() {
    return this.settings.shareFolder || this.defaultFolder;
  }

  // The shared folders this phone gets ([{name, path}]): none for an older settings file.
  _extra() {
    const c = this.hub.phone;
    if (!c || !c.deviceId || !this.hub.getSettings) return [];
    return require('./drive-folders.js').forDevice(this.hub.getSettings(), c.deviceId);
  }

  // What the phone sees at its top: [{name, path}] when there are shared folders, else null (the folder itself).
  _roots() {
    const extra = this._extra();
    if (!extra.length) return null;
    const out = this.settings.shareServe ? [{ name: path.basename(this.folder) || 'Folder', path: this.folder }] : [];
    const key = (n) => n.normalize('NFC').toLowerCase(); // an accent written the other way is the same name
    for (const f of extra) {
      let n = f.name, i = 2;
      while (out.some((x) => key(x.name) === key(n))) n = `${f.name} ${i++}`;
      out.push({ name: n, path: f.path });
    }
    return out;
  }

  get serving() {
    return !!this.settings.shareServe || this._extra().length > 0;
  }

  _ctx() {
    const c = this.hub.phone;
    return c && c.transport !== 'ble' ? c : null;
  }

  // ---- the session ----

  // A phone's session started, or moved (Bluetooth <-> Wi-Fi): the offers again.
  started() {
    this.host();
  }

  async stopped() {
    this.offer = null;
    this.offerBle = '';
    this.wantMount = false;
    await this.unmount('');
    this._proxy(null);
    this._serve(false);
    this.emit('change');
  }

  stop() {
    clearInterval(this.timer);
    if (this.mountPath) {
      try { this.mounter.unmountSync(this.mountPath); } catch {}
    }
    this._serve(false);
    this._proxy(null);
  }

  // From the phone: {on, port, secret, name, cert (its certificate, DER in base64)}.
  onOffer(m) {
    const cert = str(m && m.cert, 8000);
    const ok = m && m.on && Number.isInteger(m.port) && m.port > 0 && m.port < 65536 && /^[a-f0-9]{16,64}$/.test(String(m.secret || '')) && /^[A-Za-z0-9+/=]{100,}$/.test(cert);
    const was = this.offer;
    this.offerBle = m && !m.on && m.wifi ? this._volume(str(m.name, 80)) : '';
    this.offer = ok ? { port: m.port, secret: m.secret, name: this._volume(str(m.name, 80)), cert: `-----BEGIN CERTIFICATE-----\n${cert.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n` } : null;
    const same = was && this.offer && was.port === this.offer.port && was.secret === this.offer.secret && was.cert === this.offer.cert;
    if (!this.offer || !same) this.unmount('').then(() => this._auto());
    else this._auto();
    this.emit('change');
  }

  _volume(name) {
    return name.replace(/[/:\\"<>|?*%#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Phone';
  }

  // Open waiting for Wi-Fi Direct opens the folder once mounted; the automatic mount of a phone
  // that shares one (shareMount, at every connect) maps it quietly: no file manager window each
  // time, nor Windows' "Location is not available" when the phone's server isn't answering yet (#415).
  _auto() {
    if (this.offer && this.wantMount && !this.mountPath && !this.busy && this._ctx()) return this.mount();
    if (this.offer && this.settings.shareMount && !this.mountPath && !this.busy && this._ctx()) this.mount({ quiet: true });
  }

  // Cable in or out moves the session (a new address): the phone sends its offer again then; this
  // only notices a volume ejected in the file manager.
  async _watch() {
    if (!this.mountPath || this.busy) return;
    if (!(await this.mounter.mountedAt(this.mountPort, this.mountHost))) {
      this.mountPath = '';
      this.message = '';
      if (this.wifi) this.wifi(false);
      this.emit('change');
    }
  }

  // ---- the phone's folder here ----

  async mount({ quiet = false } = {}) {
    if (this.busy) return;
    if (this.mountPath) return quiet ? undefined : this.reveal();
    const c = this.hub.phone;
    if (c && c.transport === 'ble' && this.offerBle && this.wifi) {
      // Wi-Fi Direct first: the phone offers it again there, and _auto mounts it then.
      this.wantMount = true;
      this._set('wifi', '');
      const ok = await this.wifi(true);
      this._set('', ok ? '' : 'Wi-Fi Direct with the phone didn’t come up');
      if (!ok) this.wantMount = false;
      return this._auto();
    }
    const ctx = this._ctx();
    if (!this.offer || !ctx) return;
    this.wantMount = false;
    this._set('mounting', '');
    try {
      let host = ctx.address;
      let port = this.offer.port;
      if (isLoopback(host)) { // through the cable
        const serial = this.serialOf && this.serialOf(ctx.deviceId);
        if (!serial || !this.adb) throw new Error('the phone is on the cable, but adb can’t reach it');
        const r = await this.adb.run(['-s', serial, 'forward', 'tcp:0', `tcp:${port}`], { timeout: 5000 });
        port = Number(String(r.out).trim());
        if (!port) throw new Error(`adb forward: ${String(r.err || r.out).trim()}`);
        host = '127.0.0.1';
      }
      const { secret, name, cert } = this.offer;
      const local = await this._proxy({ host, port, cert });
      const url = `http://127.0.0.1:${local}/${secret}/${encodeURIComponent(name)}`;
      this.mountHost = '127.0.0.1';
      this.mountPort = local;
      this.mountPath = await this.mounter.mount(url, { user: 'twindesk', password: secret, port: local, host: '127.0.0.1', volume: name });
      this._set('', '');
      if (!quiet) this.reveal();
    } catch (e) {
      this._set('', `Couldn’t open it: ${String(e.message).split('\n')[0]}`);
      if (this.wifi) this.wifi(false);
    }
  }

  async unmount(message = '') {
    const at = this.mountPath;
    if (!at) return;
    this._set('unmounting', '');
    await this.mounter.unmount(at).catch(() => {});
    this.mountPath = '';
    this._proxy(null);
    if (this.wifi) this.wifi(false);
    this._set('', message);
  }

  // The file manager's plain http on 127.0.0.1 here, to the phone over TLS, its certificate pinned
  // (the one that came through the session: nothing else is trusted, whatever its name). Resolves
  // to the local port. null: closed.
  _proxy(to) {
    if (this.proxy) { this.proxy.server.close(); this.proxy.agent.destroy(); this.proxy = null; }
    if (!to) return Promise.resolve(0);
    const agent = new https.Agent({ keepAlive: true, maxSockets: 8, ca: to.cert, checkServerIdentity: () => undefined });
    const srv = http.createServer((req, res) => {
      const headers = { ...req.headers, host: `${to.host}:${to.port}` };
      if (headers.destination) {
        try { const u = new URL(headers.destination, 'http://127.0.0.1'); headers.destination = u.pathname; } catch { delete headers.destination; }
      }
      const up = https.request({ host: to.host, port: to.port, method: req.method, path: req.url, headers, agent }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on('error', (e) => {
        console.log(`[share] ${req.method} ${req.url.replace(/^\/[^/]+/, '/…')}: ${e.message}`);
        if (!res.headersSent) res.writeHead(502, { 'Content-Length': 0 });
        res.end();
      });
      res.on('close', () => { if (!res.writableFinished) up.destroy(); });
      req.pipe(up);
    });
    srv.keepAliveTimeout = 30000;
    srv.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
    this.proxy = { server: srv, agent };
    return new Promise((resolve, reject) => {
      srv.on('error', reject);
      srv.listen(0, '127.0.0.1', () => resolve(srv.address().port));
    });
  }

  reveal() {
    if (this.mountPath) this.mounter.reveal(this.mountPath);
  }

  _set(busy, message) {
    this.busy = busy;
    this.message = message;
    this.emit('change');
  }

  // ---- this computer's folder on the phone ----

  // Tell the phone (again): on with where, or off.
  async host() {
    this._cut();
    const ctx = this._ctx();
    const want = !!(this.serving && ctx);
    if (!want) {
      if (this.hub.phone) this.hub.server.sendToClient({ t: P.T.SHARE_HOST, on: false, serve: !!this.settings.shareServe });
      return this._serve(false);
    }
    const roots = this._roots();
    try {
      if (this.settings.shareServe) fs.mkdirSync(this.folder, { recursive: true });
      for (const r of roots || []) fs.mkdirSync(r.path, { recursive: true });
      await this._serve(true);
      let port = this.port;
      if (isLoopback(ctx.address)) { // through the cable: the phone's 127.0.0.1:<port> is ours
        const serial = this.serialOf && this.serialOf(ctx.deviceId);
        const r = serial && this.adb ? await this.adb.run(['-s', serial, 'reverse', `tcp:${port}`, `tcp:${this.port}`], { timeout: 5000 }) : null;
        if (!r || r.err) throw new Error('adb reverse didn’t work through the cable');
        port = this.port;
      }
      this.serveError = '';
      this.hub.server.sendToClient({ t: P.T.SHARE_HOST, on: true, serve: true, port, token: this.token, name: `${roots ? 'TwinDesk' : path.basename(this.folder)} on ${os.hostname().replace(/\.local$/, '')}`.slice(0, 80) });
    } catch (e) {
      this.serveError = String(e.message).split('\n')[0];
      this.hub.server.sendToClient({ t: P.T.SHARE_HOST, on: false, serve: true });
    }
    this.emit('change');
  }

  _serve(on) {
    if (!on) {
      // close() only refuses new connections: a file already streaming would carry on to the end.
      for (const l of this.live) l.res.destroy();
      this.live.clear();
      if (this.server) { this.server.close(); this.server.closeAllConnections(); }
      this.server = null;
      this.port = 0;
      return Promise.resolve();
    }
    if (this.server) return Promise.resolve();
    const tls = this.tls && this.tls();
    if (!tls) return Promise.reject(new Error('no certificate yet'));
    return new Promise((resolve, reject) => {
      const srv = https.createServer(tls, (req, res) => this._handle(req, res).catch((e) => {
        console.log(`[share] ${req.method} ${op(req.url)}: ${e.message}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }));
      // Only the phone in the session (the cable: adb reverse, from 127.0.0.1), before TLS even starts.
      srv.on('connection', (sock) => { if (!this._allowed(sock.remoteAddress)) sock.destroy(); });
      srv.keepAliveTimeout = 30000;
      srv.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
      srv.on('error', reject);
      srv.listen(0, '0.0.0.0', () => {
        this.server = srv;
        this.port = srv.address().port;
        resolve();
      });
    });
  }

  _allowed(address) {
    const ctx = this._ctx();
    const a = String(address || '').replace(/^::ffff:/, '');
    return !!ctx && !!a && a === String(ctx.address || '').replace(/^::ffff:/, '');
  }

  _track(rel, root, res) {
    const l = { rel, root, res, cut: false };
    this.live.add(l);
    return l;
  }

  // Sharing changed (off, a folder no longer shared with this phone): what streams from a folder the
  // phone may no longer reach stops now, not when it's done.
  async _cut() {
    for (const l of [...this.live]) {
      const at = this.serving && this._ctx() ? await this._local(l.rel).catch(() => null) : null;
      if (at && at.root === l.root) continue;
      l.cut = true;
      this.live.delete(l);
      l.res.destroy();
    }
  }

  // A path the phone sent, inside the folder (null when it isn't). By its real path: a link inside
  // the folder that points out of it is outside. One that doesn't exist yet (a new file or
  // folder) goes by its parent's.
  // With shared folders (_roots): the first part is a folder's name; the top itself is {top: true}.
  // Returns {p, root} (root: the real folder it's in) or null.
  async _local(rel, { entry = false } = {}) {
    const fsp = fs.promises;
    let parts = String(rel || '').split('/').filter((p) => p && p !== '.');
    if (parts.some((p) => p === '..' || /[\u0000-\u001f\\]/.test(p))) return null;
    const roots = this._roots();
    let base = this.folder;
    if (roots) {
      if (!parts.length) return { top: true, roots };
      const r = roots.find((x) => x.name === parts[0]);
      if (!r) return null;
      base = r.path;
      parts = parts.slice(1);
    }
    const root = await fsp.realpath(path.resolve(base)).catch(() => null);
    if (!root) return null;
    const inside = (p) => p === root || p.startsWith(root + path.sep);
    const p = path.join(root, ...parts);
    // entry: the name itself (Delete, Rename), a link included, never what the link points to.
    if (entry && parts.length) {
      const parent = await fsp.realpath(path.dirname(p)).catch(() => null);
      return parent && inside(parent) ? { p: path.join(parent, path.basename(p)), root } : null;
    }
    const real = await fsp.realpath(p).catch((e) => (e.code === 'ENOENT' ? null : undefined));
    if (real === undefined) return null;
    if (real) return inside(real) ? { p: real, root } : null;
    const parent = await fsp.realpath(path.dirname(p)).catch(() => null);
    return parent && inside(parent) ? { p: path.join(parent, path.basename(p)), root } : null;
  }

  // /<token>/<op>?p=<path>[&name=]: list, stat, file (GET, PUT), mkdir, delete, rename.
  async _handle(req, res) {
    const u = new URL(req.url, 'http://x');
    const [token, op] = u.pathname.split('/').filter(Boolean);
    const done = (code, body = '', type = 'application/json') => {
      req.resume();
      res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
      res.end(body);
    };
    if (!this._allowed(req.socket.remoteAddress)) return req.socket.destroy(); // kept alive from before the session moved
    const t = Buffer.from(String(token || '')), mine = Buffer.from(this.token);
    if (t.length !== mine.length || !crypto.timingSafeEqual(t, mine) || !this.serving) return done(404); // constant time
    const rel = u.searchParams.get('p');
    const at = await this._local(rel, { entry: req.method === 'POST' && (op === 'delete' || op === 'rename') });
    if (!at) return done(400);
    const entry = (f, st) => ({ name: path.basename(f), dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: Math.floor(st.mtimeMs) });
    const fsp = fs.promises;
    if (at.top) { // the shared folders, by name: only looked at
      const op2 = `${req.method} ${op}`;
      if (op2 === 'GET stat') return done(200, JSON.stringify({ name: '', dir: true, size: 0, mtime: 0 }));
      if (op2 !== 'GET list') return done(403);
      const items = [];
      for (const r of at.roots) {
        const st = await fsp.stat(r.path).catch(() => null);
        if (st && st.isDirectory()) items.push({ name: r.name, dir: true, size: 0, mtime: Math.floor(st.mtimeMs) });
      }
      return done(200, JSON.stringify({ items, free: 0 }));
    }
    const { p, root } = at;
    switch (`${req.method} ${op}`) {
      case 'GET list': {
        const names = await fsp.readdir(p).catch(() => null);
        if (!names) return done(404);
        const items = [];
        for (const n of names) {
          if (n === '.DS_Store' || n.startsWith('._') || /^(desktop\.ini|Thumbs\.db)$/i.test(n)) continue;
          const real = await fsp.realpath(path.join(p, n)).catch(() => '');
          if (!real || !(real === root || real.startsWith(root + path.sep))) continue; // a link out of the folder
          const st = await fsp.stat(real).catch(() => null);
          if (st && (st.isDirectory() || st.isFile())) items.push(entry(path.join(p, n), st));
        }
        let free = 0;
        try { const s = await fsp.statfs(p); free = s.bavail * s.bsize; } catch {}
        return done(200, JSON.stringify({ items, free }));
      }
      case 'GET stat': {
        const st = await fsp.stat(p).catch(() => null);
        return st ? done(200, JSON.stringify(entry(p, st))) : done(404);
      }
      case 'GET file':
      case 'HEAD file': {
        const st = await fsp.stat(p).catch(() => null);
        if (!st || !st.isFile()) return done(404);
        let start = 0;
        let end = st.size - 1;
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        if (range && st.size) {
          if (range[1]) start = Number(range[1]);
          if (range[2]) end = range[1] ? Math.min(Number(range[2]), end) : st.size - 1;
          if (!range[1] && range[2]) start = Math.max(0, st.size - Number(range[2]));
          if (start > end) return done(416);
        }
        const len = st.size ? end - start + 1 : 0;
        res.writeHead(range && st.size ? 206 : 200, {
          'Content-Type': 'application/octet-stream', 'Content-Length': len, 'Accept-Ranges': 'bytes',
          ...(range && st.size ? { 'Content-Range': `bytes ${start}-${end}/${st.size}` } : {}),
        });
        if (req.method === 'HEAD' || !len) return res.end();
        const s = fs.createReadStream(p, { start, end });
        s.on('error', () => res.destroy());
        const l = this._track(rel, root, res);
        res.on('close', () => { s.destroy(); this.live.delete(l); });
        return s.pipe(res);
      }
      case 'PUT file': {
        // Onto a folder (the shared folder itself, or one inside it) there is no file to write:
        // the part file would land beside it, outside the folder for the folder itself.
        const st = await fsp.stat(p).catch(() => null);
        if (st && st.isDirectory()) return done(409);
        const tmp = `${p}.twindesk-part`;
        const l = this._track(rel, root, res);
        const ok = await new Promise((resolve) => {
          const out = fs.createWriteStream(tmp);
          out.on('error', () => resolve(false));
          out.on('finish', () => resolve(!l.cut));
          req.on('aborted', () => { out.destroy(); resolve(false); });
          res.on('close', () => { if (l.cut) { out.destroy(); resolve(false); } });
          req.pipe(out);
        });
        this.live.delete(l);
        if (!ok) { fs.rm(tmp, { force: true }, () => {}); return l.cut ? undefined : done(409); }
        try {
          await fsp.rename(tmp, p);
          return done(201, JSON.stringify(entry(p, await fsp.stat(p))));
        } catch {
          await fsp.rm(tmp, { force: true }).catch(() => {}); // never leave the part file behind
          return done(409);
        }
      }
      case 'POST mkdir': {
        // Already there (made on this computer since the phone listed the folder, or a file of
        // that name the list never showed): a clash the phone can show, not a server error.
        try {
          await fsp.mkdir(p);
        } catch (e) {
          if (e.code === 'EEXIST') return done(409);
          throw e;
        }
        return done(201, JSON.stringify(entry(p, await fsp.stat(p))));
      }
      case 'POST delete':
        if (p === root) return done(403);
        await fsp.rm(p, { recursive: true, force: true });
        return done(204);
      case 'POST rename': {
        const name = str(u.searchParams.get('name'), 255);
        if (!name || /[/\\\u0000-\u001f]/.test(name) || name === '.' || name === '..' || p === root) return done(400);
        const to = path.join(path.dirname(p), name);
        if (to !== p && fs.existsSync(to)) {
          // The name it already has under another case (or accent spelling): on a Mac or Windows the
          // new name "exists" because it is this same file, not another one. A folder that really
          // holds both spellings lists the new one itself, and that stays a clash.
          const names = await fsp.readdir(path.dirname(p)).catch(() => []);
          const [a, b] = await Promise.all([fsp.lstat(p).catch(() => null), fsp.lstat(to).catch(() => null)]);
          if (names.includes(name) || !a || !b || a.ino !== b.ino || a.dev !== b.dev) return done(412);
        }
        // Gone since the phone listed it (deleted or moved on this computer): not found,
        // as stat and list answer, not a server error.
        try {
          if (to !== p) await fsp.rename(p, to);
          return done(200, JSON.stringify(entry(to, await fsp.stat(to))));
        } catch (e) {
          if (e.code === 'ENOENT') return done(404);
          throw e;
        }
      }
      default:
        return done(405);
    }
  }

  // ---- from the window: {a: 'mount'|'unmount'|'open'|'choose'|'default'|'folder', on?, path?} ----

  async act(a, r = {}) {
    const s = this.settings;
    if (a === 'mount' || a === 'open') return this.mount();
    if (a === 'unmount') return this.unmount('');
    if (a === 'auto') {
      s.shareMount = !!r.on;
      this.hub.save();
      if (s.shareMount) this._auto(); else await this.unmount('');
    } else if (a === 'serve') {
      s.shareServe = !!r.on;
      this.hub.save();
      await this.host();
    } else if (a === 'choose' && this.chooseFolder) {
      const f = await this.chooseFolder();
      if (!f) return;
      s.shareFolder = f;
      this.hub.save();
      await this.host();
    } else if (a === 'folder' && typeof r.path === 'string' && r.path) {
      // Share this folder, from the file manager's menu (shared/foldermenu.js): this folder, shared.
      s.shareFolder = r.path.slice(0, 1000);
      s.shareServe = true;
      this.hub.save();
      await this.host();
    } else if (a === 'default') {
      s.shareFolder = '';
      this.hub.save();
      await this.host();
    }
    this.emit('change');
  }

  get view() {
    return {
      phone: { offered: !!(this.offer || this.offerBle), name: this.offer ? this.offer.name : this.offerBle, wifi: !this.offer && !!this.offerBle && !!this.wifi, mounted: this.mountPath, busy: this.busy, message: this.message, auto: !!this.settings.shareMount },
      mine: { on: !!this.settings.shareServe, folder: this.folder, error: this.serveError, serving: !!this.server && !!this._ctx() },
    };
  }
}

module.exports = { FolderShare };
