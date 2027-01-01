// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web: this computer as a web page for phones that can't run the TwinDesk app (an iPhone,
// an iPad, any browser). Its own server, beside the TwinDesk session: a computer or an Android phone
// stays connected while web devices come and go, and each web device is a device of its own in the
// sidebar.
//
// Reached at https://twindesk-xxxxxx.local:<port> (shared/web/mdnshost.js: the same name whatever
// address this computer gets), with a certificate from TwinDesk's own local authority
// (shared/web/webca.js; the phone installs it once from the page). Plain http on <port>+1 for the
// first visit (the QR code), the certificate, and phones that never install it.
//
// Pairing: the phone opens the QR code (or types the code shown here on the page) once. It gets a
// device id and a key; this computer keeps the key's hash (devices.json). Each visit after that the
// page says hello with them (kept in the page's storage and in its address, so an app installed on
// the Home Screen, which has storage of its own, has them too). Either side can forget the other.
//
// One WebSocket per open page (/ws): JSON messages {t, ...}:
//   phone → here: hello {id, proof, name, os, model} | pair {code, qk, name, os, model} | forget
//     (proof: HMAC-SHA256 of the nonce, keyed with the hex SHA-256 of its key: the key itself never goes
//     again after pairing. qk: the QR code's key, when it came from the QR code)
//     clip.set {text} | chat {text} | chat.del {id} | notifs {on} | screen.start {video, audio, maxH}
//     screen.stop | rtc.answer {sdp} | rtc.ice {candidate} | remote.* (shared/phone-remote.js)
//     cam.offer/cam.ice/cam.stop, mic.offer/mic.ice/mic.stop (the phone's camera and microphone here)
//     ping {at} | vis {hidden} (the page is in the background: alerts go to its notifications)
//     push.sub {sub, alerts} | push.off | alerts {alerts} | push.test | seen (the badge is read)
//     dev.get | dev.do {do, on, level} (ring, lock, sleep… this computer: shared/devlocal.js)
//     scr.offer/scr.ice/scr.stop (the device's own screen here: a browser that can share it)
//     flick {do, …} (what is drawn here as its files come in: shared/flick.js; the files are POSTs to /api/up)
//     papps.list, papp.*, rtc2.*, in.* with a wid (this computer's apps there: appsbus.js) | plugin.ph {k, …} (plugins'
//     pages there: shared/plugin-phone.js, pluginnet.js) | deck.* (shared/deck.js)
//     mount.get | media.do {cmd} (play, pause, next, previous: what plays here)
//   here → phone: nonce {n} (first, on every socket) | welcome {pc, token, device} | paired {id, key, pc, token} | unknown | bad-code {wait}
//     forgotten | clip {text, at} | chat.all {items} | chat.add {item} | chat.gone {id}
//     notif {item} | notifs.all {items} | screen.state {status} | rtc.offer {sdp} | rtc.ice {candidate}
//     cam.answer/cam.ice, mic.answer/mic.ice | remote.state | pong {at}
//     alert {kind, title, body, tag, go} (show it as a notification: the page is hidden, no push)
//     alerts {alerts, push, unread} | dev.state {can, state} | mount {…} | media.state {…}
//     policy {allow} (what this computer lets this device do: allow(), set in its pages here)
//     scr.answer/scr.ice/scr.state
// HTTP (the token from welcome/paired as ?t=): POST /api/up?name= (a file, the body as it is),
// GET /api/f/<id> (a file sent to the phone), GET /api/ping (CORS: the page checks which way works).
// For Shortcuts on an iPhone (or curl anywhere; the token also as the X-TwinDesk-Token header):
// GET /api/clip (this computer's clipboard, as text), POST /api/clip (the body onto it),
// POST /api/drop (the body as a message in the Drop). POST /share-target: what Android's share menu
// sends an installed page (web/sw.js takes it first; here only when it didn't).
//
// opts: dir (its files), webRoot (the page), tdRoot (the phone app's viewer and remote pages), self() → {id, name, os}, getCfg() → settings.web,
//   clipboard {readText(), writeText(t)}, receivedDir(), onReceived(paths, device), say(title, body),
//   capture (shared/web/webcap.js), camRecv (shared/web/webrecv.js), notifSource (EventEmitter
//   'notif'; want(on)), devLocal (shared/devlocal.js: can(), state(), do()), smbInfo() → the shared
//   folder for the Files app (or null), media (EventEmitter 'change'; state(), do(cmd)) or null,
//   flick() → shared/flick.js, or null while Flick is off here,
//   apps(bus, allows) → this computer's app windows for one web device (appsbus.js), or none,
//   extendable() → whether a screen of its own can be made for a web device (Extend).
// Alerts (clipboard, Drop messages, files, this computer's notifications) go to a device whose page
// isn't in front: as Web Push (shared/web/webpush.js) when it subscribed, or on its socket.
// Events: 'change' (view()), 'remote-bus' — see this.remoteBus.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const net = require('net');
const { EventEmitter } = require('events');
const webca = require('./webca.js');
const { MdnsHost, ipv4s } = require('./mdnshost.js');
const { WebPush } = require('./webpush.js');
const { AppsBus } = require('./appsbus.js');
const { PluginNet } = require('./pluginnet.js');
const { capName, placeFile } = require('../received.js');
const { ifaceFor, kindOf, isUsbLink, refreshPorts } = require('../lantype.js');

// ws: beside shared/ in a build (app/node_modules); in a checkout, the platform app's own.
let WS;
for (const p of ['ws', ...['mac', 'windows', 'linux'].map((d) => path.join(__dirname, '..', '..', d, 'node_modules', 'ws'))]) {
  try { WS = require(p); break; } catch (_) {}
}
if (!WS) WS = require.main.require('ws');

const DEFAULT_PORT = 47870;
// The short name to type (no port): http on 80 and https on 443 when they're free, forwarding to the
// page at its own address (an installed page keeps that one, whichever computer has the short name).
const ALIAS = 'twindesk.local';
const CHAT_KEEP = 300;
const NOTIF_KEEP = 100;
const CLIP_POLL_MS = 700;
const CODE_TRIES = 5;
const LOCK_MS = 60000; // after CODE_TRIES wrong codes, typing waits this long; twice as long each time after
const LOCK_MAX_MS = 3600000; // …up to this (and a quiet hour starts it over)
const CODE_MS = 10 * 60000; // a pairing code (and the QR code with it) lasts this long unused
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.heic': 'image/heic', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.zip': 'application/zip',
  '.shortcut': 'application/octet-stream',
};

// Files of shared/ the page loads as they are (its Deck: web/deck.js).
const SHARED = new Set(['deck-model.js', 'deck-catalog.js', 'deck-icons.js']);
// What a plugin's page has before TwinDesk's plugin-bridge.js, in the place of the phone app: the page around it.
const PLUGIN_FRAME = `(() => {
  const up = window.parent; let look = {}; try { look = JSON.parse(window.name); } catch (_) {} window.name = '';
  window.__tdLook = look;
  window.TDPlugin = { call: (i, op, a) => up.postMessage({ td: 'call', i, op, a }, '*'), ready: () => up.postMessage({ td: 'ready' }, '*') };
  addEventListener('message', (e) => {
    if (e.source !== up || !e.data || !e.data.td) return;
    e.stopImmediatePropagation();
    if (e.data.td === 'back') up.postMessage({ td: 'back', ok: window.__td.back() }, '*'); else if (Array.isArray(e.data.td)) window.__td(...e.data.td);
  });
})();
`;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const ALERT_KINDS = ['clip', 'drop', 'files', 'notifs'];
// What this computer lets one device do (its pages in the window); new devices get settings.web's.
//   apps: open this computer's apps there (with control: they take its mouse and keyboard)
//   screen: view this screen · sound: hear it · control: mouse, keyboard, Remote · extend: a screen of its own
//   clipOut: this clipboard to it · clipIn: its clipboard here · notifs: this computer's notifications there
//   files: take its files · folder: where they go ('' = the received files folder) · camera, mic: its camera
//   and microphone here · share: its screen here · maxH: the highest picture it gets (0: as it asks)
const ALLOW = { screen: true, sound: true, control: true, apps: true, extend: true, clipOut: true, clipIn: true, notifs: true, files: true, folder: '', camera: true, mic: true, share: true, maxH: 0, fps: 0, mbps: 0, display: '',
  // Its screen here (Receive screen): full screen, on top, with its sound; the most it sends (0: as it picks).
  scrFull: false, scrTop: false, scrSound: true, scrMaxH: 0, scrFps: 0 };
const ALERT_DEFAULTS = { clip: true, drop: true, files: true, notifs: false, plugin: true, preview: true, badge: true };
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic', 'image/gif': '.gif', 'image/webp': '.webp', 'video/quicktime': '.mov', 'video/mp4': '.mp4', 'application/pdf': '.pdf', 'text/plain': '.txt', 'audio/mp4': '.m4a', 'application/zip': '.zip' };
const OSES = new Set(['ios', 'ipados', 'android', 'mac', 'win', 'linux', 'other']);
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
// The QR code's key beside its code: it can't be guessed, so a device with the QR code pairs even while
// typing is locked out (someone guessing codes can't keep everyone from pairing).
const newQk = () => crypto.randomBytes(16).toString('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// USB-C: a phone or tablet on a cable (its hotspot over USB, Android USB tethering) reaches this
// computer on an address of its own. The page moves its socket there when it can (web/app.js), and
// while it's there the screen's WebRTC is kept on the cable (only candidates on that link).
const v4n = (a) => {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(String(a || ''));
  return m ? ((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) >>> 0 : null;
};
const candAddr = (c) => { const f = String((c && c.candidate) || c || '').split(' '); return f.length > 5 ? f[4] : ''; };
function linkOf(local) {
  const name = ifaceFor(local, os.networkInterfaces()); // asked now, not shared/ifaces.js: the cable may have just come in
  if (!name) return '';
  if (isUsbLink(name, local)) return 'USB-C';
  return kindOf(name);
}

function readJson(file, dflt) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return dflt; }
}
function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

const PLUGIN_MIME = { '.mjs': MIME['.js'], '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.md': 'text/plain; charset=utf-8', '.wasm': 'application/wasm' };

// The Deck's actions by name, and what it says when one can't run: in English, as shared/lang has them.
function deckWords() {
  const C = require('../deck-catalog.js');
  const words = new Set(C.GROUPS.map((g) => g.name));
  const add = (v) => { if (typeof v === 'string') words.add(v); else if (v) for (const x of Object.values(v)) words.add(x); };
  for (const e of C.ENTRIES) { add(e.name); add(e.desc); }
  for (const f of ['deck.js', 'deck-catalog.js', 'obs.js']) for (const m of fs.readFileSync(path.join(__dirname, '..', f), 'utf8').matchAll(/'((?:[^'\\]|\\.)* (?:[^'\\]|\\.)*)'/g)) words.add(m[1]);
  return words;
}

// A name not taken in that folder: "photo.jpg", "photo 2.jpg", …
function freeName(dir, name) {
  const cleaned = path.basename(String(name || 'file')).replace(/[\u0000-\u001f/\\:*?"<>|]/g, '_').slice(0, 10000);
  const safe = capName(/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(cleaned) ? '_' + cleaned : cleaned, 170) || 'file';
  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length);
  for (let i = 1; i < 10000; i++) {
    const p = path.join(dir, i === 1 ? safe : `${stem} ${i}${ext}`);
    if (!fs.existsSync(p)) return p;
  }
  return path.join(dir, `${stem} ${Date.now()}${ext}`);
}

class WebHub extends EventEmitter {
  constructor(opts) {
    super();
    Object.assign(this, opts);
    this.files = path.join(this.dir, 'devices.json');
    fs.mkdirSync(path.join(this.dir, 'chats'), { recursive: true });
    this.devices = readJson(this.files, []).filter((d) => d && d.id && d.keyHash);
    this.secret = this._secret();
    this.code = newCode();
    this.qk = newQk();
    this.codeAt = Date.now();
    this.tries = { n: 0, until: 0, locks: 0, last: 0 };
    this.socks = new Map(); // device id -> Set of sockets (a page open in two tabs: two)
    this.pending = new Set(); // sockets before hello/pair
    this.chats = new Map(); // device id -> [items], loaded on first use
    this.notifs = []; // this computer's recent notifications, for the pages that show them
    this.clip = { text: '', at: 0, history: [] };
    this.screenDev = null; // the device the screen (or sound) goes to
    this.screen = { status: 'off', video: false, audio: false };
    this.running = false;
    this.error = '';
    // Remote input as shared/phone-remote.js expects a phone's session: on('t:remote.*'), current, sendToClient.
    this.remoteBus = new EventEmitter();
    this.remoteBus.current = null;
    this.remoteBus.sendToClient = (m) => this.remoteBus.dev && this._send(this.remoteBus.dev, m);
    // The Deck (shared/deck.js) the same way: deck.* from the device that last said deck.hello.
    // Nothing listens while the Deck module is off: the page hears {off} and shows no Deck.
    this.deckBus = new EventEmitter();
    this.deckBus.current = null;
    this.deckBus.sendToClient = (m) => this.deckBus.dev && this._send(this.deckBus.dev, m);
    // The module turned on or off: the pages show or hide the Deck.
    for (const ev of ['newListener', 'removeListener']) this.deckBus.on(ev, (n) => n === 't:deck.hello' && setImmediate(() => this._all({ t: 'pc.has', deck: this.deckBus.listenerCount('t:deck.hello') > 0 })));
    // This computer's apps on a web device, and plugins' pages there.
    this.appsBus = new AppsBus({
      send: (id, m) => this._sendRtc(id, m),
      may: (id) => { const d = this.devices.find((x) => x.id === id), a = this.allow(d); return !!d && a.apps && a.control; },
    });
    this.appsBus.make = this.apps || null;
    this.pluginNet = new PluginNet({
      ids: () => [...this.socks.keys()], send: (id, m) => this._send(id, m),
      name: (id) => { const d = this.devices.find((x) => x.id === id); return d ? d.name : null; },
      note: (id, m) => this._alert(this.devices.find((x) => x.id === id), 'plugin', { title: m.title, body: m.text, go: 'plugins' }), // with the page out of sight
    });
    // The screen viewer's input (the phone app's viewer.js: in.* normalized to the screen shared) as
    // a computer's input arrives in a session (mac/input.js and the others take it from here).
    this.inBus = new EventEmitter();
    this.inBus.current = null;
    if (this.capture) {
      this.capture.on('out', (m) => this.screenDev && this._sendRtc(this.screenDev, m));
      this.capture.on('status', (status) => {
        this.screen.status = status;
        if (this.screenDev) this._send(this.screenDev, { t: 'screen.state', status, on: status !== 'off', video: this.screen.video, audio: this.screen.audio, touch: !!this.touch });
        this.emit('change');
      });
    }
    if (this.camRecv) {
      this.camRecv.on('out', (dev, m) => this._sendRtc(dev, m));
      this.camRecv.on('change', () => this.emit('change'));
    }
    if (this.notifSource) this.notifSource.on('notif', (n) => this._notif(n));
    if (this.media) this.media.on('change', () => this._all({ t: 'media.state', ...this._media() }));
    try { this.push = new WebPush(this.dir); } catch (e) { console.warn('[web] push:', e.message); this.push = null; }
    this.alertTimers = new Map(); // device id + kind -> a clipboard alert waiting (they come fast)
  }

  get cfg() {
    return this.getCfg();
  }

  get port() {
    const p = Number(this.cfg.port);
    return p >= 1024 && p < 65000 ? p : DEFAULT_PORT;
  }

  get host() {
    const id = String(this.self().id || '').replace(/[^0-9a-f]/gi, '').slice(0, 6).toLowerCase() || 'pc';
    return `twindesk-${id}.local`;
  }

  _secret() {
    const f = path.join(this.dir, 'secret');
    try {
      const s = fs.readFileSync(f, 'utf8').trim();
      if (s.length >= 32) return s;
    } catch (_) {}
    const s = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(f, s, { mode: 0o600 });
    return s;
  }

  // What a page uses for its file links and uploads: tied to the device, ends when it's forgotten.
  _token(dev) {
    return crypto.createHmac('sha256', this.secret).update(`${dev.id}:${dev.keyHash}`).digest('hex').slice(0, 40);
  }

  _byToken(t) {
    if (t && typeof t === 'object') t = t.headers['x-twindesk-token'] || new URL(t.url, 'http://x').searchParams.get('t');
    if (typeof t !== 'string' || t.length !== 40) return null;
    return this.devices.find((d) => crypto.timingSafeEqual(Buffer.from(this._token(d)), Buffer.from(t))) || null;
  }

  // A Host header (or an Origin's host) that names this computer: one of its addresses, its .local
  // names or localhost. A page on another site that has its name point at this computer (DNS
  // rebinding) has its own name there, and is refused. anyIp: any address (a Host header can't be
  // rebound); an Origin must be one of this computer's own, where its pages are.
  _ownHost(h, anyIp) {
    let host = String(h || '').toLowerCase();
    host = host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.replace(/:\d+$/, '');
    if (host === this.host || host === ALIAS || host === 'localhost') return true;
    if (!net.isIP(host)) return false;
    return anyIp || host === '127.0.0.1' || host === '::1' || ipv4s().some((i) => i.address === host);
  }

  // A request from a browser page that isn't one of this computer's (no Origin: not a browser's fetch).
  _foreign(req) {
    const o = req.headers.origin;
    if (o === undefined) return false;
    try { return !this._ownHost(new URL(o).host, false); } catch (_) { return true; }
  }

  // CORS for this computer's own pages only (the page asks /api/ping on its other addresses).
  _cors(req) {
    return req.headers.origin && !this._foreign(req) ? { 'Access-Control-Allow-Origin': req.headers.origin, Vary: 'Origin' } : { Vary: 'Origin' };
  }

  _saveDevices() {
    try { writeJson(this.files, this.devices); } catch (e) { console.warn('[web] devices:', e.message); }
  }

  // ---- the servers ----
  start() {
    if (this.running) return;
    this.running = true;
    this.error = '';
    try {
      this.certs = webca.load(this.dir, this.host, [ALIAS]);
    } catch (e) {
      this.error = 'Couldn’t make the certificate: ' + e.message;
      this.running = false;
      return void this.emit('change');
    }
    this.mdns = new MdnsHost(this.host, ALIAS);
    this.mdns.onAlias = () => this.emit('change');
    // What the other TwinDesk Web computers list for this one (their pages' computer picker).
    this.mdns.txt = () => ({ id: String(this.self().id || '').slice(0, 40), name: String(this.self().name || '').slice(0, 80), os: this.self().os || '', port: this.port, short: this.mdns.aliasHeld ? 1 : 0 });
    this.mdns.start();
    const handler = (secure) => (req, res) => this._http(req, res, secure).catch((e) => {
      console.warn('[web] http:', e.message);
      try { res.writeHead(500); res.end(); } catch (_) {}
    });
    this.https = https.createServer({ key: this.certs.leaf.keyPem, cert: this.certs.leaf.certPem + this.certs.ca.certPem }, handler(true));
    this.http = http.createServer(handler(false));
    this.wss = new WS.WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
    for (const srv of [this.https, this.http]) {
      // A big file over Wi-Fi takes longer than Node's 5-minute request limit: no limit (idle sockets
      // still time out).
      srv.requestTimeout = 0;
      srv.keepAliveTimeout = 30000;
      srv.on('upgrade', (req, sock, head) => {
        if (!req.url.startsWith('/ws')) return sock.destroy();
        if ((req.headers.host && !this._ownHost(req.headers.host, true)) || this._foreign(req)) return sock.destroy(); // another site's page
        this.wss.handleUpgrade(req, sock, head, (ws) => this._socket(ws, req));
      });
      srv.on('error', (e) => {
        this.error = e.code === 'EADDRINUSE' ? `Port ${srv === this.https ? this.port : this.port + 1} is in use by another app` : e.message;
        console.warn('[web] server:', e.message);
        this.emit('change');
      });
    }
    this.https.listen(this.port);
    this.http.listen(this.port + 1);
    // The short address: only where the ports are free (not as root on Linux: they aren't then).
    this.short = { http: false, https: false };
    const tls = () => ({ key: this.certs.leaf.keyPem, cert: this.certs.leaf.certPem + this.certs.ca.certPem });
    this.shortSrv = [[http.createServer((q, r) => this._forward(q, r, false)), 80, 'http'], [https.createServer(tls(), (q, r) => this._forward(q, r, true)), 443, 'https']];
    for (const [srv, port, k] of this.shortSrv) {
      srv.on('error', () => { this.short[k] = false; this.emit('change'); });
      srv.on('upgrade', (req, sock) => sock.destroy());
      srv.listen(port, () => { this.short[k] = true; this.emit('change'); });
    }
    // The certificate names the addresses this computer has: a new one (another network) gets a new
    // certificate, while the old one keeps working by name.
    this.addrTimer = setInterval(() => {
      this._addresses();
      if (Date.now() - this.codeAt > CODE_MS) this._rotate();
    }, 3000); // often enough that plugging in a cable moves the phone onto it within seconds
    this.lastAddrs = ipv4s().map((i) => i.address).join(',');
    this.clipTimer = setInterval(() => this._pollClip(), CLIP_POLL_MS);
    this.emit('change');
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.addrTimer);
    clearInterval(this.clipTimer);
    for (const set of this.socks.values()) for (const ws of set) try { ws.close(1001); } catch (_) {}
    for (const ws of this.pending) try { ws.close(1001); } catch (_) {}
    this.socks.clear();
    this.pending.clear();
    this._screenStop();
    if (this.camRecv) this.camRecv.stopAll();
    this._remoteGone(null);
    try { this.https.close(); } catch (_) {}
    try { this.http.close(); } catch (_) {}
    for (const [srv] of this.shortSrv || []) try { srv.close(); } catch (_) {}
    this.shortSrv = null;
    this.short = { http: false, https: false };
    try { this.wss.close(); } catch (_) {}
    if (this.mdns) this.mdns.stop();
    if (this.notifSource) this.notifSource.want(false);
    this.emit('change');
  }

  _addresses() {
    const now = ipv4s().map((i) => i.address).join(',');
    if (now === this.lastAddrs) return;
    this.lastAddrs = now;
    // A cable just came in (or went): every page hears of it, so a phone can move to it now.
    try { refreshPorts(); } catch (_) {}
    setTimeout(() => this._all({ t: 'pc.links', ips: ipv4s().map((i) => i.address), cable: this._cableIps() }), 1500);
    try {
      const c = webca.load(this.dir, this.host, [ALIAS]);
      if (c.fresh) {
        this.certs = c;
        this.https.setSecureContext({ key: c.leaf.keyPem, cert: c.leaf.certPem + c.ca.certPem });
        if (this.shortSrv) try { this.shortSrv[1][0].setSecureContext({ key: c.leaf.keyPem, cert: c.leaf.certPem + c.ca.certPem }); } catch (_) {}
      }
    } catch (e) { console.warn('[web] certificate:', e.message); }
    this.emit('change');
  }

  // ---- HTTP ----
  // http://twindesk.local (and https://): to the page at its own address, the path kept. Plain http
  // goes to the address the request came in on (it works before the certificate is trusted, and on
  // phones that don't resolve .local names for pages); the page moves itself to the secure name.
  _forward(req, res, secure) {
    const u = new URL(req.url, 'http://x');
    const here = String(req.socket.localAddress || '').replace(/^::ffff:/, '');
    const ip = /^\d+\.\d+\.\d+\.\d+$/.test(here) && here !== '127.0.0.1' ? here : this.links().ip;
    const to = secure ? `https://${this.host}:${this.port}` : `http://${ip}:${this.port + 1}`;
    // The pairing page by default: typing the short name is how a new device starts.
    const hash = u.pathname === '/' && !u.search ? `#h=${encodeURIComponent(this.host)}&p=${this.port}` : '';
    res.writeHead(302, { Location: `${to}${u.pathname}${u.search}${hash}`, 'Cache-Control': 'no-store' });
    res.end();
  }

  async _http(req, res, secure) {
    const u = new URL(req.url, 'http://x');
    const p = decodeURIComponent(u.pathname);
    const head = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (req.headers.host && !this._ownHost(req.headers.host, true)) { res.writeHead(421, head); return res.end(); } // another name for this address: DNS rebinding
    if (p === '/api/ping') {
      res.writeHead(200, { ...head, 'Content-Type': 'application/json', ...this._cors(req) });
      return res.end(JSON.stringify({ ok: true, id: this.self().id, name: this.self().name, os: this.self().os, version: this.self().version || '', secure, host: this.host, port: this.port, ip: this.links().ip }));
    }
    // The TwinDesk Web computers on this network, this one first: the page's computer picker.
    if (p === '/api/peers') {
      res.writeHead(200, { ...head, 'Content-Type': 'application/json', ...this._cors(req) });
      return res.end(JSON.stringify(this.peers(req)));
    }
    if (p === '/twindesk.mobileconfig') {
      res.writeHead(200, { ...head, 'Content-Type': 'application/x-apple-aspen-config', 'Content-Disposition': 'attachment; filename="TwinDesk.mobileconfig"' });
      return res.end(webca.mobileconfig(this.certs.ca.certPem, this.self().name));
    }
    if (p === '/twindesk.cer') {
      res.writeHead(200, { ...head, 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="TwinDesk.cer"' });
      return res.end(require('./x509.js').derOf(this.certs.ca.certPem));
    }
    if (p === '/api/up' && req.method === 'POST') return this._upload(req, res, u);
    if (p === '/api/clip' || p === '/api/drop') return this._shortcut(req, res, p);
    if (p === '/share-target') { res.writeHead(303, { ...head, Location: '/' }); return res.end(); }
    if (p.startsWith('/api/f/') && (req.method === 'GET' || req.method === 'HEAD')) return this._download(req, res, u, p.slice(7));
    if (p === '/manifest.webmanifest') {
      // start_url carries what the page had after its #: an app added to the Home Screen opens paired.
      res.writeHead(200, { ...head, 'Content-Type': MIME['.webmanifest'] });
      return res.end(JSON.stringify({
        id: '/', name: `TwinDesk · ${this.self().name}`, short_name: 'TwinDesk', display: 'standalone', background_color: '#0b0d12', theme_color: '#0b0d12',
        start_url: '/' + (u.searchParams.get('h') ? '#' + u.searchParams.get('h') : ''), scope: '/',
        icons: [{ src: '/icon.png', sizes: '512x512', type: 'image/png', purpose: 'any' }],
        // Android: TwinDesk in the share menu (web/sw.js takes what's shared) and on a long press of the icon.
        share_target: { action: '/share-target', method: 'POST', enctype: 'multipart/form-data', params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'files', accept: ['*/*'] }] } },
        shortcuts: [
          { name: 'Send files', url: '/?go=files', icons: [{ src: '/icon.png', sizes: '512x512' }] },
          { name: 'Clipboard', url: '/?go=clipboard', icons: [{ src: '/icon.png', sizes: '512x512' }] },
          { name: 'Touchpad', url: '/?go=touchpad', icons: [{ src: '/icon.png', sizes: '512x512' }] },
        ],
      }));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, head); return res.end(); }
    if (p.startsWith('/pp/')) return this._plugin(req, res, p.slice(4), secure, head);
    if (p.startsWith('/deck-lang/')) return this._deckLang(res, p.slice(11), head);
    // The phone app's own screen viewer and remote (android/…/assets/web), as they are, with the bridge
    // that stands in for the app (web/td-bridge.js) loaded before them.
    const td = p.startsWith('/td/') && this.tdRoot;
    const sh = p.startsWith('/shared/') && SHARED.has(p.slice(8));
    const root = td ? this.tdRoot : sh ? path.join(__dirname, '..') : this.webRoot;
    const rel = p === '/' ? 'index.html' : td ? p.slice(4) : sh ? p.slice(8) : p.replace(/^\/+/, '');
    const file = path.join(root, rel);
    if (td && rel.endsWith('.html') && file.startsWith(root + path.sep) && fs.existsSync(file)) {
      const html = fs.readFileSync(file, 'utf8')
        .replace(/<meta name="viewport"[^>]*>/, '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">')
        .replace(/(<script src=")/, '<link rel="stylesheet" href="/td-bridge.css"><script src="/td-bridge.js"></script>$1');
      res.writeHead(200, { ...head, 'Content-Type': MIME['.html'], 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'" });
      return res.end(html);
    }
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404, { ...head, 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      ...head, 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss: http: https:; style-src 'self' 'unsafe-inline'",
      'Referrer-Policy': 'no-referrer',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  }

  // A file of a plugin's page (pluginnet.js). The page is a stranger here: an origin of its own (sandbox), its own
  // files and nothing else on any network, and only this computer's page may show it.
  _plugin(req, res, rest, secure, head) {
    const none = () => { res.writeHead(404, { ...head, 'Content-Type': 'text/plain' }); res.end('Not found'); };
    const host = String(req.headers.host || '');
    if (!/^[\w.-]+(:\d+)?$/.test(host)) return none();
    const slash = rest.indexOf('/');
    const bridge = rest.slice(slash + 1) === '@bridge.js';
    const f = bridge ? { key: rest.slice(0, slash) } : this.pluginNet.find(rest);
    if (!f || (bridge && !this.pluginNet.keys.has(f.key))) return none();
    const own = `${secure ? 'https' : 'http'}://${host}`, dir = `${own}/pp/${f.key}/`;
    let body;
    try { body = bridge ? PLUGIN_FRAME + fs.readFileSync(path.join(this.tdRoot, 'plugin-bridge.js'), 'utf8') : fs.readFileSync(f.path); } catch (_) { return none(); }
    if (f.html) {
      const s = body.toString('utf8'), h = /<head[^>]*>/i.exec(s), i = h ? h.index + h[0].length : 0;
      body = `${s.slice(0, i)}<script src="/pp/${f.key}/@bridge.js"></script>${s.slice(i)}`;
    }
    res.writeHead(200, {
      ...head, 'Content-Type': bridge ? MIME['.js'] : PLUGIN_MIME[path.extname(f.name).toLowerCase()] || MIME[path.extname(f.name).toLowerCase()] || 'application/octet-stream',
      'Access-Control-Allow-Origin': '*', 'Referrer-Policy': 'no-referrer', // its origin is null; the key is what lets it in
      'Content-Security-Policy': `sandbox allow-scripts; default-src ${dir} blob: data:; script-src ${dir}; style-src ${dir} 'unsafe-inline'; connect-src ${dir} blob: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${own}`,
    });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }

  // The names of the Deck's actions in one language, from the computers' own (shared/lang).
  _deckLang(res, name, head) {
    const lang = /^([A-Za-z-]{2,7})\.js$/.exec(name);
    const file = lang && path.join(__dirname, '..', 'lang', `${lang[1]}.js`);
    if (!file || !fs.existsSync(file)) { res.writeHead(404, head); return res.end(); }
    const all = require(file);
    const out = {};
    for (const k of deckWords()) if (all[k]) out[k] = all[k];
    res.writeHead(200, { ...head, 'Content-Type': MIME['.js'] });
    return res.end(`window.TwinDeskDeckWords = ${JSON.stringify(out)};`);
  }

  _upload(req, res, u) {
    const dev = this._byToken(req);
    if (!dev) { res.writeHead(401); return res.end(); }
    if (!this.allow(dev).files) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end(`Files from ${dev.name} are off on ${this.self().name}`); }
    // Files: the received files folder (or this device's own). Drop: a conversation's files, kept by
    // TwinDesk (Save puts one where it should go).
    const drop = u.searchParams.get('to') === 'drop';
    const dir = drop ? this._dropDir(dev.id) : this.allow(dev).folder || this.receivedDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    // A Shortcut may send a photo without its name: one from its type.
    let name = u.searchParams.get('name') || '';
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!path.extname(name) && EXT[type]) name = (name || `From ${dev.name} ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}`) + EXT[type];
    const part = path.join(dir, `.${crypto.randomBytes(12).toString('hex')}.twindesk-part`);
    // Large chunks: the hub shares Electron's main thread; fewer, bigger writes keep it near the link's speed.
    const out = fs.createWriteStream(part, { highWaterMark: 4 << 20 });
    let size = 0;
    req.on('data', (c) => { size += c.length; });
    req.pipe(out);
    const fail = (e) => {
      out.destroy();
      fs.rm(part, { force: true }, () => {});
      if (!res.headersSent) { res.writeHead(500); res.end(e ? e.message : ''); }
    };
    req.on('aborted', () => fail());
    out.on('error', fail);
    out.on('finish', () => {
      if (req.aborted) return;
      // Concurrent uploads can have the same name. Choose and place it in one turn.
      const dest = freeName(dir, name);
      try { placeFile(part, dest); } catch (e) { return fail(e); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, name: path.basename(dest), size }));
      const item = this._chatAdd(dev.id, { from: 'phone', kind: drop ? 'drop' : 'files', file: { name: path.basename(dest), size, path: dest } });
      if (drop) this.say(`Drop from ${dev.name}`, path.basename(dest));
      else this.onReceived([dest], dev, item);
      // A photo (Drop or Files) also goes onto this computer's clipboard as a picture, to paste
      // anywhere with ⌘V / Ctrl+V, when the device's clipboard is allowed here.
      if (this.onImage && this.allow(dev).clipIn && /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?)$/i.test(dest)) {
        try { this.onImage(dest, dev); } catch (e) { console.warn('[web] picture to clipboard:', e.message); }
      }
    });
  }

  _download(req, res, u, fid) {
    const dev = this._byToken(req);
    if (!dev) { res.writeHead(401); return res.end(); }
    const item = this._chat(dev.id).find((x) => x.file && x.file.fid === fid);
    const file = item && item.file.path;
    let st;
    try { st = fs.statSync(file); } catch (_) { st = null; }
    if (!st || !st.isFile()) { res.writeHead(404); return res.end('That file isn’t there any more'); }
    const name = path.basename(file);
    const type = MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
    const inline = u.searchParams.get('view') === '1';
    const headers = {
      'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    };
    // Ranges: a video plays (and seeks) in the page; a big download resumes.
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
      start = Math.max(0, start);
      end = Math.min(st.size - 1, end);
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start, end, highWaterMark: 1 << 20 }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    const rs = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    // A whole download (not a picture shown in the page): both sides see it go, then that it arrived.
    if (!inline && item.from === 'pc') {
      let got = 0;
      let told = 0;
      const tell = (done) => {
        item.file.got = done ? st.size : got;
        if (done) { item.file.saved = Date.now(); try { writeJson(this._chatFile(dev.id), this._chat(dev.id)); } catch (_) {} }
        this._send(dev.id, { t: 'chat.state', id: item.id, got: item.file.got, saved: item.file.saved || 0 });
        this.emit('change');
      };
      rs.on('data', (c) => { got += c.length; if (Date.now() - told > 300) { told = Date.now(); tell(false); } });
      res.on('finish', () => tell(got >= st.size));
      res.on('close', () => { if (got < st.size) { item.file.got = 0; this._send(dev.id, { t: 'chat.state', id: item.id, got: 0, saved: item.file.saved || 0 }); this.emit('change'); } });
    }
    rs.pipe(res);
  }

  // Shortcuts (an iPhone's Back Tap, its share sheet) and scripts: the clipboard and the Drop.
  _shortcut(req, res, p) {
    const dev = this._byToken(req);
    if (!dev) { res.writeHead(401, { 'Content-Type': 'text/plain' }); return res.end('Not paired: copy the link again from TwinDesk Web › Shortcuts'); }
    dev.lastSeen = Date.now();
    if (p === '/api/clip' && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!this.allow(dev).clipOut) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end(`Clipboard to ${dev.name} is off on ${this.self().name}`); }
      return this._readClip().then((text) => {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : text || '');
      });
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 1 << 20) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Nothing to send'); }
      if (p === '/api/clip') {
        if (!this.allow(dev).clipIn) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end(`Clipboard from ${dev.name} is off on ${this.self().name}`); }
        try { this.clipboard.writeText(text); } catch (_) {}
        this._clipChanged(text, dev.name, dev.id);
      } else {
        this._chatAdd(dev.id, { from: 'phone', text: text.slice(0, 20000) });
      }
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(p === '/api/clip' ? `On ${this.self().name}’s clipboard` : `Sent to ${this.self().name}`);
    });
  }

  // ---- WebSocket ----
  _socket(ws, req) {
    ws.ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    ws.secure = !!req.socket.encrypted;
    ws.local = String(req.socket.localAddress || '').replace(/^::ffff:/, '');
    ws.link = linkOf(ws.local);
    ws.alive = true;
    ws.nonce = crypto.randomBytes(16).toString('hex'); // hello answers it (_message)
    this.pending.add(ws);
    this._sendWs(ws, { t: 'nonce', n: ws.nonce });
    const helloTimer = setTimeout(() => { if (!ws.dev) ws.close(4000, 'hello'); }, 15000);
    ws.on('pong', () => { ws.alive = true; });
    ws.on('message', (data, binary) => {
      if (binary) return;
      let m;
      try { m = JSON.parse(String(data)); } catch (_) { return; }
      if (!m || typeof m.t !== 'string') return;
      try { this._message(ws, m); } catch (e) { console.warn('[web] message', m.t, e.message); }
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      this.pending.delete(ws);
      const dev = ws.dev;
      if (!dev) return;
      const set = this.socks.get(dev);
      if (set) {
        set.delete(ws);
        if (!set.size) this.socks.delete(dev);
      }
      if (!this.socks.has(dev)) this._devGone(dev);
      this.emit('change');
    });
    // A phone that went away without closing (Wi-Fi off, the screen locked for long): gone in ~40 s.
    const beat = setInterval(() => {
      if (ws.readyState !== 1) return clearInterval(beat);
      if (!ws.alive) return ws.terminate();
      ws.alive = false;
      try { ws.ping(); } catch (_) {}
    }, 20000);
    ws.on('close', () => clearInterval(beat));
  }

  _pcInfo() {
    const s = this.self();
    return {
      id: s.id, name: s.name, os: s.os, version: s.version || '', host: this.host, port: this.port, ips: ipv4s().map((i) => i.address), cable: this._cableIps(), control: this.cfg.control !== false,
      vapid: this.push ? this.push.publicKey : '', media: !!this.media, mount: !!this.smbInfo, devices: !!this.devLocal,
      extend: !!(this.extendable && this.extendable()), flick: !!(this.flick && this.flick()),
      deck: this.deckBus.listenerCount('t:deck.hello') > 0, apps: !!this.appsBus.make,
    };
  }

  _welcome(ws, dev, m) {
    this.pending.delete(ws);
    ws.dev = dev.id;
    if (!this.socks.has(dev.id)) this.socks.set(dev.id, new Set());
    const before = this._primary(dev.id);
    this.socks.get(dev.id).add(ws);
    // It moved to the cable (or back to Wi-Fi when the cable came out) while watching: the stream
    // starts again on the new link once its old socket has closed.
    if (before && before.link !== ws.link && this.screenDev === dev.id && this.screenReq && this.screenReq.dev === dev.id) {
      clearTimeout(this.relinkTimer);
      this.relinkTimer = setTimeout(() => {
        const d = this.devices.find((x) => x.id === dev.id);
        if (d && this.screenDev === dev.id && this.screenReq && this.screenReq.dev === dev.id) this._screenStart(d, this.screenReq.m, ws);
      }, 600);
    }
    // What it says about itself now (an iPhone's name can change; the address does all the time).
    const name = str(m.name, 60).trim();
    if (name) dev.name = name;
    if (OSES.has(m.os)) dev.os = m.os;
    if (m.model) dev.model = str(m.model, 60);
    dev.lastSeen = Date.now();
    dev.lastIp = ws.ip;
    this._saveDevices();
    const token = this._token(dev);
    this._sendWs(ws, { t: m.t === 'pair' ? 'paired' : 'welcome', id: dev.id, key: m.key || undefined, token, pc: this._pcInfo(), device: { id: dev.id, name: dev.name }, link: ws.link || '' });
    this._sendWs(ws, { t: 'policy', allow: this.allow(dev) });
    if (this.allow(dev).clipOut) this._sendWs(ws, { t: 'clip', text: this.clip.text, at: this.clip.at, history: this.clip.history.slice(0, 20) });
    this._sendWs(ws, { t: 'chat.all', items: this._chat(dev.id).map((x) => this._public(x)) });
    if (dev.notifs) {
      this._sendWs(ws, { t: 'notifs.all', items: this.notifs });
      this._wantNotifs();
    }
    this._sendWs(ws, { t: 'screen.state', status: this.screenDev === dev.id ? this.screen.status : 'off', touch: !!this.touch });
    this._sendWs(ws, this._alertsMsg(dev));
    if (this.devLocal) this._devState().then((x) => this._sendWs(ws, x));
    if (this.smbInfo) this._sendWs(ws, this._mount());
    if (this.media) this._sendWs(ws, { t: 'media.state', ...this._media() });
    this.pluginNet.hello(dev.id);
    this.emit('change');
  }

  _alertsOf(dev) {
    return { ...ALERT_DEFAULTS, ...(dev.alerts || {}) };
  }

  _alertsMsg(dev) {
    return { t: 'alerts', alerts: this._alertsOf(dev), push: !!dev.push, unread: dev.unread || 0 };
  }

  async _devState() {
    let can = {}, state = {};
    try { can = this.devLocal.can() || {}; state = (await this.devLocal.state()) || {}; } catch (_) {}
    return { t: 'dev.state', can, state };
  }

  _mount() {
    let info = null;
    try { info = this.smbInfo(); } catch (_) {}
    return { t: 'mount', ...(info || { on: false }) };
  }

  _media() {
    try { return this.media.state() || {}; } catch (_) { return {}; }
  }

  _message(ws, m) {
    if (!ws.dev) {
      if (m.t === 'hello') {
        // The page proves it has the key (an HMAC of this socket's nonce) rather than send it: on the plain
        // http page anyone on the network could read it. {key}: an older page.
        const dev = this.devices.find((d) => d.id === m.id);
        const nonce = ws.nonce;
        ws.nonce = null; // one answer per socket
        const ok = dev && (typeof m.proof === 'string'
          ? !!nonce && same(m.proof, crypto.createHmac('sha256', dev.keyHash).update(nonce).digest('hex'))
          : typeof m.key === 'string' && sha(m.key) === dev.keyHash);
        if (!ok) return this._sendWs(ws, { t: 'unknown' });
        return this._welcome(ws, dev, m);
      }
      if (m.t === 'pair') {
        if (!this.cfg.on) return this._sendWs(ws, { t: 'bad-code', why: 'off' });
        const now = Date.now();
        const qr = same(m.qk, this.qk); // the QR code's: typing's lockout doesn't hold it up
        if (!qr && now < this.tries.until) return this._sendWs(ws, { t: 'bad-code', wait: Math.ceil((this.tries.until - now) / 1000) });
        const code = String(m.code || '').replace(/\D/g, '');
        if (code.length !== 6 || !crypto.timingSafeEqual(Buffer.from(code), Buffer.from(this.code))) {
          if (now - this.tries.last > LOCK_MAX_MS) this.tries.locks = 0; // a quiet hour: from the start
          this.tries.last = now;
          if (++this.tries.n >= CODE_TRIES) {
            // Longer each time: a code is 1 in a million, and this keeps guessing to a few hundred a day.
            const locks = this.tries.locks + 1;
            this.tries = { n: 0, until: now + Math.min(LOCK_MS * 2 ** (locks - 1), LOCK_MAX_MS), locks, last: now };
            this._rotate(); // a code someone is guessing at isn't the code any more
          }
          return this._sendWs(ws, { t: 'bad-code', wait: 0 });
        }
        this.tries = { n: 0, until: 0, locks: 0, last: 0 };
        const key = crypto.randomBytes(24).toString('base64url');
        const dev = {
          id: crypto.randomUUID(), keyHash: sha(key), name: str(m.name, 60).trim() || 'Web device',
          os: OSES.has(m.os) ? m.os : 'other', model: str(m.model, 60), pairedAt: now, lastSeen: now, lastIp: ws.ip, notifs: true,
        };
        dev.allow = this.allow(null); // what settings.web says for new devices, kept for this one from now on
        this.devices.push(dev);
        this._rotate(); // each code (and its QR code) pairs one device: the window shows the next one
        this._saveDevices();
        this.say(`${dev.name} is paired`, 'It can open TwinDesk on this computer from now on.');
        return this._welcome(ws, dev, { ...m, key });
      }
      return;
    }
    const dev = this.devices.find((d) => d.id === ws.dev);
    if (!dev) return ws.close(4001, 'forgotten');
    dev.lastSeen = Date.now();
    const t = m.t;
    if (t === 'ping') {
      // Its round trip, as the device measured it (the sidebar shows it, as for the other devices).
      const rtt = Number.isFinite(m.rtt) && m.rtt > 0 ? Math.min(9999, Math.round(m.rtt)) : null;
      if (rtt !== ws.rtt) { ws.rtt = rtt; if (ws === this._primary(dev.id)) this.emit('change'); }
      return this._sendWs(ws, { t: 'pong', at: m.at });
    }
    if (t === 'vis') { ws.hidden = !!m.hidden; if (!ws.hidden && dev.unread) { dev.unread = 0; this._saveDevices(); } return; }
    if (t === 'seen') { dev.unread = 0; this._saveDevices(); return; }
    if (t === 'push.sub') {
      const sub = m.sub || {};
      if (typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') return;
      dev.push = { endpoint: sub.endpoint.slice(0, 2000), keys: { p256dh: sub.keys.p256dh.slice(0, 200), auth: sub.keys.auth.slice(0, 100) } };
      if (m.alerts) dev.alerts = this._cleanAlerts(m.alerts);
      this._saveDevices();
      this._send(dev.id, this._alertsMsg(dev));
      return this.emit('change');
    }
    if (t === 'push.off') { delete dev.push; this._saveDevices(); this._send(dev.id, this._alertsMsg(dev)); return this.emit('change'); }
    if (t === 'alerts') { dev.alerts = this._cleanAlerts(m.alerts); this._saveDevices(); this._send(dev.id, this._alertsMsg(dev)); return this._wantNotifs(); }
    if (t === 'push.test') return this._alert(dev, 'test', { title: `${this.self().name}`, body: 'Notifications from TwinDesk work on this device.' }, ws);
    if (t === 'dev.get') return this.devLocal && this._devState().then((x) => this._sendWs(ws, x));
    if (t === 'dev.do') {
      if (!this.devLocal) return;
      const what = str(m.do, 20);
      if (!['ring', 'ringStop', 'lock', 'sleep', 'bluetooth', 'dnd', 'volume', 'mute'].includes(what)) return;
      Promise.resolve().then(() => this.devLocal.do({ do: what, on: !!m.on, ...(Number.isFinite(m.level) ? { level: m.level } : {}) }))
        .catch((e) => this._sendWs(ws, { t: 'dev.error', do: what, why: e.message }))
        .finally(() => setTimeout(() => this._devState().then((x) => this._send(dev.id, x)), 400));
      return;
    }
    if (t === 'mount.get') return this.smbInfo && this._sendWs(ws, this._mount());
    if (t === 'media.do') {
      const cmd = str(m.cmd, 20);
      if (this.media && ['play', 'pause', 'toggle', 'next', 'previous'].includes(cmd)) { try { this.media.do(cmd); } catch (_) {} }
      return;
    }
    if (t === 'forget') {
      this._sendWs(ws, { t: 'forgotten' });
      return this.forget(dev.id, false);
    }
    if (t === 'clip.set') {
      const text = str(m.text, 1 << 20);
      if (!text || !this.allow(dev).clipIn) return;
      this.clipboard.writeText(text);
      this._clipChanged(text, dev.name, dev.id);
      return;
    }
    if (t === 'chat') {
      const text = str(m.text, 20000).trim();
      if (text) this._chatAdd(dev.id, { from: 'phone', text });
      return;
    }
    if (t === 'flick') {
      const f = this.flick && this.allow(dev).files && this.flick();
      if (f) f.web(m, dev.id);
      return;
    }
    if (t === 'chat.del') return this._chatDel(dev.id, str(m.id, 64));
    if (t === 'notifs') {
      dev.notifs = !!m.on;
      this._saveDevices();
      if (dev.notifs) this._sendWs(ws, { t: 'notifs.all', items: this.notifs });
      this._wantNotifs();
      return this.emit('change');
    }
    if (t === 'screen.start') return this._screenStart(dev, m, ws);
    if (t === 'screen.stop') return this.screenDev === dev.id && this._screenStop();
    if ((t === 'rtc.ice' || /^(cam|mic|scr)\.ice$/.test(t)) && !this._onLink(dev.id, m.candidate, true)) return;
    if (t === 'rtc.answer' || t === 'rtc.ice') return this.screenDev === dev.id && this.capture && this.capture.remote(m);
    if (/^(cam|mic|scr)\.(offer|ice|stop)$/.test(t)) {
      const kind = t.split('.')[0];
      const key = kind === 'cam' ? 'camera' : kind === 'mic' ? 'mic' : 'share';
      if (t.endsWith('.offer') && !this.allow(dev)[key]) return this._sendWs(ws, { t: `${kind}.state`, status: `error: ${kind === 'scr' ? 'Screen sharing' : kind === 'cam' ? 'Camera' : 'Microphone'} from this device is off on ${this.self().name}` });
      return this.camRecv && this.camRecv.fromPhone(dev, m, this.allow(dev));
    }
    if (t === 'plugin.ph') return this.pluginNet.message && this.pluginNet.message(m, dev.id);
    if (t === 'rtc2.ice' && !this._onLink(dev.id, m.candidate, true)) return;
    if (this.appsBus.from(dev, m, ws.ip)) return;
    if (t.startsWith('in.')) {
      if (this.screenDev === dev.id && this.screen.video && this.allow(dev).control) this.inBus.emit(`t:${t}`, m);
      return;
    }
    if (t === 'rename') return this.rename(dev.id, m.name);
    if (t.startsWith('deck.')) {
      const bus = this.deckBus;
      if (!bus.listenerCount('t:deck.hello')) return t === 'deck.hello' && this._sendWs(ws, { t: 'deck.layout', off: true });
      if (!this.allow(dev).control) return t === 'deck.hello' && this._sendWs(ws, { t: 'deck.layout', off: true, why: `Control from ${dev.name} is off on ${this.self().name}` }); // the Deck types and opens apps: control
      if (bus.dev !== dev.id) {
        if (t !== 'deck.hello') return; // another device's Deck holds it: this one says hello first
        if (bus.dev) { bus.current = null; bus.emit('closed'); }
        bus.dev = dev.id;
        bus.current = { id: dev.id, name: dev.name, os: 'web' };
      }
      return bus.emit(`t:${t}`, m);
    }
    if (t.startsWith('remote.')) {
      if (!this.allow(dev).control) return t === 'remote.hello' && this._sendWs(ws, { t: 'remote.state', allowed: false, off: true, why: `Control from ${dev.name} is off on ${this.self().name}` });
      const bus = this.remoteBus;
      if (bus.dev !== dev.id) {
        if (bus.dev) { bus.current = null; bus.emit('closed'); }
        bus.dev = dev.id;
        bus.current = { id: dev.id, name: dev.name, os: 'android' }; // phone-remote.js takes a phone's input
      }
      return bus.emit(`t:${t}`, m);
    }
  }

  _devGone(id) {
    const f = this.flick && this.flick();
    if (f) f.web(null, id);
    if (this.screenDev === id) this._screenStop();
    if (this.camRecv) this.camRecv.stopDevice(id);
    this._remoteGone(id);
    if (this.deckBus.dev && this.deckBus.dev === id) { this.deckBus.dev = null; this.deckBus.current = null; this.deckBus.emit('closed'); }
    this.appsBus.leave(id);
    this.pluginNet.gone(id);
    this._wantNotifs();
  }

  _remoteGone(id) {
    const bus = this.remoteBus;
    if (!bus.dev || (id && bus.dev !== id)) return;
    bus.dev = null;
    bus.current = null;
    bus.emit('closed');
  }

  _send(devId, m) {
    const set = this.socks.get(devId);
    if (!set) return false;
    for (const ws of set) this._sendWs(ws, m);
    return true;
  }

  // The socket a device uses now: its newest (while it moves between links it has two for a moment).
  _primary(devId) {
    const set = this.socks.get(devId);
    if (!set || !set.size) return null;
    let last = null;
    for (const ws of set) last = ws;
    return last;
  }

  // This computer's addresses on a USB-C link, for the page to move to.
  _cableIps() {
    return ipv4s().filter((i) => isUsbLink(i.ifname, i.address)).map((i) => i.address);
  }

  // On the cable, a candidate counts only on that link: this computer's own address there, or (from
  // the phone) one on the same subnet. Names (mDNS candidates) and anything unparsed are kept.
  _onLink(devId, cand, fromPhone) {
    const ws = this._primary(devId);
    if (!ws || ws.link !== 'USB-C' || !cand) return true;
    const a = candAddr(cand);
    if (!a) return true;
    if (!fromPhone) return a === ws.local;
    const ip = v4n(a);
    if (ip == null) return !a.includes(':'); // IPv6 would go around the cable
    const i = ipv4s().find((x) => x.address === ws.local);
    if (!i) return true;
    const mask = v4n(i.netmask);
    return ((ip & mask) >>> 0) === ((v4n(ws.local) & mask) >>> 0);
  }

  _sendRtc(devId, m) {
    if (m && m.candidate && /\.ice$/.test(m.t || '') && !this._onLink(devId, m.candidate, false)) return true;
    if (m && typeof m.sdp === 'string' && /\.(offer|answer)$/.test(m.t || '')) {
      const ws = this._primary(devId);
      if (ws && ws.link === 'USB-C') m = { ...m, sdp: m.sdp.split(/\r\n/).filter((l) => !l.startsWith('a=candidate:') || this._onLink(devId, l.slice(2), false)).join('\r\n') };
    }
    return this._send(devId, m);
  }

  _sendWs(ws, m) {
    if (ws.readyState === 1) ws.send(JSON.stringify(m));
  }

  _all(m, only = () => true) {
    for (const [id, set] of this.socks) if (only(id)) for (const ws of set) this._sendWs(ws, m);
  }

  // ---- screen and sound to one phone ----
  _screenStart(dev, m, ws) {
    if (!this.capture) return this._sendWs(ws, { t: 'screen.state', status: 'error: not on this computer' });
    const al = this.allow(dev);
    if (!al.screen && m.video !== false) return this._sendWs(ws, { t: 'screen.state', status: `error: Viewing this screen is off for ${dev.name} on ${this.self().name}` });
    if (!al.sound && m.video === false) return this._sendWs(ws, { t: 'screen.state', status: `error: Sound is off for ${dev.name} on ${this.self().name}` });
    if (this.screenDev && this.screenDev !== dev.id) this._send(this.screenDev, { t: 'screen.state', status: 'off', why: `${dev.name} is watching now` });
    this.screenDev = dev.id;
    this.screenReq = { dev: dev.id, m };
    const video = m.video !== false;
    const audio = !!m.audio && al.sound;
    const mode = m.mode === 'extend' && al.extend && this.extendable && this.extendable() ? 'extend' : 'mirror';
    this.screen = { status: 'starting', video, audio, mode };
    this._send(dev.id, { t: 'stream.info', audio });
    if (video) this.inBus.current = { id: dev.id, name: dev.name, os: dev.os };
    const maxH = Math.max(360, Math.min(al.maxH || 2160, Number(m.maxH) || 1080));
    this.capture.start({ video, audio, mode, dev: { id: dev.id, name: dev.name, w: Number(m.w) || 0, h: Number(m.h) || 0 }, maxH, fps: al.fps || Math.max(15, Math.min(60, Number(m.fps) || 60)), mbps: al.mbps || Math.max(2, Math.min(40, Number(m.mbps) || 12)) });
    this.emit('change');
  }

  _screenStop() {
    const dev = this.screenDev;
    this.screenDev = null;
    this.screenReq = null;
    clearTimeout(this.relinkTimer);
    this.screen = { status: 'off', video: false, audio: false };
    if (this.capture) this.capture.stop();
    if (this.inBus.current) { this.inBus.current = null; this.inBus.emit('closed'); }
    if (dev) { this._send(dev, { t: 'stream.stop' }); this._send(dev, { t: 'screen.state', status: 'off', on: false }); }
    this.emit('change');
  }

  // The Web device's page here: stop what it's watching.
  stopScreen(devId) {
    if (!devId || this.screenDev === devId) this._screenStop();
  }

  // ---- clipboard ----
  // readText may answer with a Promise (Electron 44 on the Mac does).
  async _readClip() {
    try { return String((await this.clipboard.readText()) || ''); } catch (_) { return null; }
  }

  async _pollClip() {
    // While a page is open, or a device wants to hear about it with its page closed (push).
    if (this.polling || (!this.socks.size && !this.devices.some((d) => d.push && this._alertsOf(d).clip))) return;
    this.polling = true;
    const text = await this._readClip();
    this.polling = false;
    if (text && text !== this.clip.text) this._clipChanged(text, this.self().name);
  }

  _clipChanged(text, from, fromDev) {
    text = String(text || '');
    const at = Date.now();
    this.clip.text = text;
    this.clip.at = at;
    this.clip.history = [{ text: text.slice(0, 20000), at, from }, ...this.clip.history.filter((h) => h.text !== text)].slice(0, 20);
    this._all({ t: 'clip', text, at, from, history: this.clip.history }, (id) => { const d = this.devices.find((x) => x.id === id); return !!d && this.allow(d).clipOut; });
    // Copied here: tell the web devices whose pages aren't in front (not the one that sent it).
    if (!fromDev) for (const d of this.devices) if (this.allow(d).clipOut) this._alert(d, 'clip', { title: `Copied on ${this.self().name}`, body: text.replace(/\s+/g, ' ').trim().slice(0, 240), go: 'copy' }); // tapping it copies the text there
    this.emit('change');
  }

  _cleanAlerts(a) {
    const o = { ...ALERT_DEFAULTS };
    for (const k of Object.keys(ALERT_DEFAULTS)) if (a && typeof a[k] === 'boolean') o[k] = a[k];
    return o;
  }

  // A web device hears about it when its page isn't in front: a visible page shows it itself.
  // Hidden but connected (iOS kept it running, a background tab) with no push: on its socket, for the
  // page to show as a notification. Push when subscribed: it works with the page closed too.
  _alert(dev, kind, { title, body, go }, testWs) {
    if (!dev) return;
    const a = this._alertsOf(dev);
    if (kind !== 'test' && !a[kind]) return;
    const set = this.socks.get(dev.id);
    const socks = set ? [...set] : [];
    if (kind !== 'test' && socks.some((ws) => !ws.hidden)) return;
    const key = `${dev.id}:${kind}`;
    const fire = () => {
      this.alertTimers.delete(key);
      if (kind !== 'test') dev.unread = (dev.unread || 0) + 1;
      const msg = {
        kind, tag: kind === 'clip' ? 'clip' : kind === 'test' ? 'test' : `${kind}-${Date.now()}`,
        title: str(title, 120), body: a.preview || kind === 'test' ? str(body, 400) : kind === 'clip' ? 'Open TwinDesk to copy it' : 'Open TwinDesk to see it',
        go: go || '', badge: a.badge ? dev.unread || 0 : 0, pc: this.self().name,
      };
      if (dev.push && this.push) {
        this.push.send(dev.push, msg, { ttl: kind === 'clip' ? 600 : 6 * 3600, urgency: kind === 'notifs' ? 'normal' : 'high', topic: kind === 'clip' ? 'clip' : undefined }).then((r) => {
          if (r.gone) {
            delete dev.push;
            this._saveDevices();
            this._send(dev.id, this._alertsMsg(dev));
            this.emit('change');
          }
          // Not delivered (no internet here, say): the page still gets it, when it's connected.
          if (!r.ok && !r.gone && socks.length) for (const ws of socks) this._sendWs(ws, { t: 'alert', ...msg });
          if (testWs) this._sendWs(testWs, { t: 'push.result', ok: r.ok, status: r.status, why: r.error || '' });
        });
      } else if (socks.length) {
        for (const ws of socks) this._sendWs(ws, { t: 'alert', ...msg });
        if (testWs) this._sendWs(testWs, { t: 'push.result', ok: true, local: true });
      } else return;
      this._saveDevices();
    };
    // A burst of copies: one alert, the last.
    if (kind === 'clip') {
      clearTimeout(this.alertTimers.get(key));
      this.alertTimers.set(key, setTimeout(fire, 1200));
    } else fire();
  }

  // ---- the Drop: messages and files, per device ----
  _chatFile(id) {
    return path.join(this.dir, 'chats', `${id.replace(/[^0-9a-f-]/gi, '')}.json`);
  }

  _dropDir(id) {
    return path.join(this.dir, 'drop', id.replace(/[^0-9a-f-]/gi, ''));
  }

  // A file the Drop kept for the device (not one the user's own folders hold) goes with its message.
  _dropKept(devId, x) {
    const f = x && x.file && x.file.path;
    if (f && f.startsWith(this._dropDir(devId) + path.sep)) fs.rm(f, { force: true }, () => {});
  }

  _chat(id) {
    if (!this.chats.has(id)) this.chats.set(id, readJson(this._chatFile(id), []));
    return this.chats.get(id);
  }

  _public(x) {
    return { id: x.id, from: x.from, kind: x.kind === 'files' ? 'files' : 'drop', text: x.text, at: x.at,
      file: x.file ? { fid: x.file.fid, name: x.file.name, size: x.file.size, got: x.file.got || 0, saved: x.file.saved || 0 } : undefined };
  }

  _chatAdd(devId, item) {
    const list = this._chat(devId);
    const full = { id: crypto.randomUUID(), at: Date.now(), ...item };
    if (full.file && !full.file.fid) full.file.fid = crypto.randomBytes(9).toString('base64url');
    list.push(full);
    if (list.length > CHAT_KEEP) list.splice(0, list.length - CHAT_KEEP);
    try { writeJson(this._chatFile(devId), list); } catch (_) {}
    this._send(devId, { t: 'chat.add', item: this._public(full) });
    if (full.from === 'pc') {
      const dev = this.devices.find((d) => d.id === devId);
      if (full.file) this._alert(dev, 'files', { title: `${this.self().name} sent a file`, body: full.file.name, go: full.kind === 'files' ? 'files' : 'drop' });
      else this._alert(dev, 'drop', { title: this.self().name, body: full.text, go: 'drop' });
    }
    this.emit('change');
    return full;
  }

  _chatDel(devId, id) {
    const list = this._chat(devId);
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return;
    const [gone] = list.splice(i, 1);
    this._dropKept(devId, gone);
    try { writeJson(this._chatFile(devId), list); } catch (_) {}
    this._send(devId, { t: 'chat.gone', id });
    this.emit('change');
  }

  // From the device's page here.
  sendText(devId, text) {
    text = str(text, 20000).trim();
    if (text && this.devices.some((d) => d.id === devId)) this._chatAdd(devId, { from: 'pc', text });
  }

  // kind 'files': to its Files page (Receive); 'drop': into the conversation.
  sendFiles(devId, paths, kind = 'files') {
    if (!this.devices.some((d) => d.id === devId)) return 0;
    let n = 0;
    for (const p of (paths || []).slice(0, 200)) {
      let st;
      try { st = fs.statSync(p); } catch (_) { continue; }
      if (!st.isFile()) continue; // folders: not yet (a phone saves files, not folders)
      this._chatAdd(devId, { from: 'pc', kind: kind === 'drop' ? 'drop' : 'files', file: { name: path.basename(p), size: st.size, path: p } });
      n++;
    }
    return n;
  }

  deleteItem(devId, id) {
    this._chatDel(devId, id);
  }

  // The Drop's Clear All: its messages and files (a Files page's transfers stay).
  clearChat(devId) {
    const keep = this._chat(devId).filter((x) => x.kind === 'files');
    for (const x of this._chat(devId)) if (x.kind !== 'files') this._dropKept(devId, x);
    this.chats.set(devId, keep);
    try { writeJson(this._chatFile(devId), keep); } catch (_) {}
    this._send(devId, { t: 'chat.all', items: keep.map((x) => this._public(x)) });
    this.emit('change');
  }

  // ---- notifications ----
  _wantNotifs() {
    if (!this.notifSource) return;
    // Open pages that show them, or devices that hear about them with their page closed (push).
    const on = this.devices.some((d) => d.notifs && this.allow(d).notifs && (this.socks.has(d.id) || (d.push && this._alertsOf(d).notifs)));
    this.notifSource.want(on);
  }

  _notif(n) {
    const item = {
      id: str(n.id, 64) || crypto.randomUUID(), app: str(n.app), appName: str(n.appName, 100), title: str(n.title, 300),
      subtitle: str(n.subtitle, 300), body: str(n.body, 2000), at: Number(n.at) || Date.now(),
      icon: typeof n.icon === 'string' && n.icon.startsWith('data:image/') && n.icon.length < 60000 ? n.icon : undefined,
    };
    this.notifs = [item, ...this.notifs.filter((x) => x.id !== item.id)].slice(0, NOTIF_KEEP);
    const wants = (d) => !!d && d.notifs && this.allow(d).notifs && !(this.allow(d).muted || []).includes(item.app);
    this._all({ t: 'notif', item }, (id) => wants(this.devices.find((d) => d.id === id)));
    for (const d of this.devices) {
      if (!wants(d)) continue;
      this._alert(d, 'notifs', { title: [item.appName, item.title].filter(Boolean).join(' · ') || this.self().name, body: [item.subtitle, item.body].filter(Boolean).join('\n'), go: 'notifications' });
    }
  }

  // ---- what each device may do (its pages in the window) ----
  allow(dev) {
    const dflt = { ...ALLOW };
    const c = this.cfg || {};
    for (const k of ['screen', 'control', 'camera', 'mic']) if (c[k] === false) dflt[k] = false; // settings.web: for new devices
    return { ...dflt, ...(dev && dev.allow) };
  }

  setAllow(id, partial) {
    const dev = this.devices.find((d) => d.id === id);
    if (!dev || !partial) return;
    const a = { ...this.allow(dev) };
    for (const [k, v] of Object.entries(partial)) {
      if (!(k in ALLOW) && k !== 'muted') continue;
      if (k === 'folder') a.folder = typeof v === 'string' ? v.slice(0, 1000) : '';
      else if (k === 'maxH') a.maxH = [0, 720, 1080, 1440, 2160].includes(Number(v)) ? Number(v) : 0;
      else if (k === 'fps') a.fps = [0, 30, 60].includes(Number(v)) ? Number(v) : 0;
      else if (k === 'scrMaxH') a.scrMaxH = [0, 720, 1080, 1440, 2160].includes(Number(v)) ? Number(v) : 0;
      else if (k === 'scrFps') a.scrFps = [0, 15, 30, 60].includes(Number(v)) ? Number(v) : 0;
      else if (k === 'mbps') a.mbps = [0, 4, 8, 12, 20, 30].includes(Number(v)) ? Number(v) : 0;
      else if (k === 'display') a.display = typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 40) : '';
      else if (k === 'muted') a.muted = Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 300) : [];
      else a[k] = !!v;
    }
    dev.allow = a;
    this._saveDevices();
    if (!a.screen && this.screenDev === id && this.screen.video) this._screenStop();
    if (!a.sound && this.screenDev === id && !this.screen.video) this._screenStop();
    if (this.camRecv) for (const [kind, key] of [['cam', 'camera'], ['mic', 'mic'], ['scr', 'share']]) if (!a[key] && this.camRecv.state[kind] && this.camRecv.state[kind].dev === id) this.camRecv._stop(kind);
    if (!a.control) this._remoteGone(id);
    if (!a.control || !a.apps) this.appsBus.end(id);
    if (this.camRecv && this.camRecv.scrOpts && this.camRecv.state.scr.dev === id) this.camRecv.scrOpts(a);
    this._send(id, { t: 'policy', allow: a });
    this._wantNotifs();
    this.emit('change');
  }

  // ---- pairing, from here ----
  _rotate() {
    this.code = newCode();
    this.qk = newQk();
    this.codeAt = Date.now();
    this.emit('change');
  }

  newCode() {
    this._rotate();
    this.tries = { n: 0, until: 0, locks: 0, last: 0 };
    this.emit('change');
  }

  // Disconnect from here (the device's Overview): its pages close the connection and stay off until
  // Connect is pressed on the device. Still paired.
  disconnect(id) {
    const set = this.socks.get(id);
    if (!set) return;
    this._send(id, { t: 'disconnected', by: this.self().name });
    for (const ws of set) setTimeout(() => { try { ws.close(4002, 'disconnected'); } catch (_) {} }, 200);
  }

  forget(id, tell = true) {
    const dev = this.devices.find((d) => d.id === id);
    if (!dev) return;
    if (tell) this._send(id, { t: 'forgotten' });
    this.devices = this.devices.filter((d) => d.id !== id);
    this._saveDevices();
    this.chats.delete(id);
    fs.rm(this._chatFile(id), { force: true }, () => {});
    fs.rm(this._dropDir(id), { recursive: true, force: true }, () => {});
    const set = this.socks.get(id);
    this.socks.delete(id);
    if (set) for (const ws of set) setTimeout(() => { try { ws.close(4001, 'forgotten'); } catch (_) {} }, 300);
    this._devGone(id);
    this.emit('change');
  }

  rename(id, name) {
    const dev = this.devices.find((d) => d.id === id);
    if (!dev || !str(name, 60).trim()) return;
    dev.name = str(name, 60).trim();
    this._saveDevices();
    this.emit('change');
  }

  // ---- for the window ----
  links() {
    const ips = ipv4s();
    const lan = ips.find((i) => /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(i.address)) || ips[0];
    const ip = lan ? lan.address : '127.0.0.1';
    const q = `#pair=${this.code}&qk=${this.qk}`;
    return {
      // The QR code: plain http on the address (works before the certificate is trusted and where
      // .local names don't resolve); the page moves itself to the secure name when it can.
      qr: `http://${ip}:${this.port + 1}/${q}&h=${encodeURIComponent(this.host)}&p=${this.port}`,
      secure: `https://${this.host}:${this.port}/`,
      plain: `http://${ip}:${this.port + 1}/`,
      ip, host: this.host, port: this.port, all: ips.map((i) => i.address),
      // The address to type, when this computer has the name and the port: http://twindesk.local
      short: this.mdns && this.mdns.aliasHeld && this.short && this.short.http ? ALIAS : '',
    };
  }

  // Each computer once: [{id, name, os, host, port, ip, self, short}]. The address is the one on the
  // asker's network when there is one (a page opens the other computer's plain page there; it moves
  // itself to the secure name when it can).
  peers(req) {
    const asker = req ? String(req.socket.remoteAddress || '').replace(/^::ffff:/, '') : '';
    const near = (ips) => ips.find((ip) => asker && v4n(ip) !== null && v4n(asker) !== null && ((v4n(ip) ^ v4n(asker)) >>> 8) === 0) || ips[0] || '';
    const me = this.self();
    const out = [{ id: me.id, name: me.name, os: me.os, host: this.host, port: this.port, ip: near(ipv4s().map((i) => i.address)), self: true, short: !!(this.mdns && this.mdns.aliasHeld) }];
    if (this.mdns) {
      for (const o of this.mdns.others()) {
        if (!o.port || out.some((x) => x.host === o.host || (o.id && x.id === o.id))) continue;
        out.push({ id: o.id || '', name: o.name || o.host, os: o.os || '', host: o.host, port: o.port, ip: near(o.ips), self: false, short: o.short === '1' });
      }
    }
    return out;
  }

  view() {
    const online = (id) => this.socks.has(id);
    return {
      on: !!this.cfg.on,
      running: this.running,
      me: { name: this.self().name, os: this.self().os },
      error: this.error || (this.mdns && this.mdns.error ? `Network name: ${this.mdns.error}` : ''),
      code: this.running ? this.code : '',
      links: this.running ? this.links() : null,
      peers: this.running ? this.peers().filter((x) => !x.self) : [],
      screenAllowed: this.cfg.screen !== false,
      screen: { ...this.screen, dev: this.screenDev },
      cam: this.camRecv ? this.camRecv.view() : null,
      clip: { text: this.clip.text.slice(0, 2000), at: this.clip.at },
      devices: this.devices.map((d) => {
        const set = this.socks.get(d.id);
        const ws = set && this._primary(d.id);
        return {
          id: d.id, name: d.name, os: d.os, model: d.model || '', pairedAt: d.pairedAt, lastSeen: d.lastSeen, ip: ws ? ws.ip : d.lastIp || '',
          online: online(d.id), rtt: ws && ws.rtt != null ? ws.rtt : null, secure: ws ? ws.secure : null, link: ws ? this._primary(d.id).link || '' : '', notifs: !!d.notifs, remote: this.remoteBus.dev === d.id,
          push: !!d.push, alerts: this._alertsOf(d), allow: this.allow(d), background: !!(ws && [...set].every((x) => x.hidden)),
          watching: this.screenDev === d.id ? this.screen : null,
          chat: this._chat(d.id).slice(-80).map((x) => ({ ...this._public(x), path: x.file ? x.file.path : undefined })),
        };
      }).sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen),
    };
  }
}

module.exports = { WebHub, DEFAULT_PORT, freeName };
