// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins on a computer (docs/plugins.md): finds them, runs the ones switched on, gives each one the
// capabilities it asked for (shared/plugin-model.js), carries their messages to the same plugin on the
// other devices, and answers the Plugins page and the Local API. The same on all six apps: one session
// (link) or Multi-device (hub), as Drop (shared/drop-host.js).
//
//   Where they are: <app>/shared/plugins/<id>/ (bundled, may be on by default) and
//   <userData>/plugins/<id>/ (installed by the person, off until switched on). Each folder has a
//   twindesk-plugin.json and its main .js, which exports activate(ctx) (and may export deactivate()).
//   What's on and each plugin's settings: <userData>/plugins.json {on: {id: bool}, settings: {id: {…}}}.
//
//   const host = new PluginHost({ system, version, bundledDir, userDir, dataDir, services, push })
//   host.attach({ hub } | { link })        the devices (any time; plugins see none before)
//   host.start()                           scan, and run what's on
//   state.plugins = host.view()            with every push
//   ipc 'plugin' (a) → host.act(a)         {do: set | setting | call | reload | install | remove | folder |
//                                           grant | grantFor | stopUse}
//   Local API: host.apiList(), host.api(id, op, body), host.tool(id, op, device, args) (agents, MCP)
//
// Answers may carry bytes (ctx.bin(data, buffer, mime): a screenshot), and so may questions
// (ctx.peer.ask(to, op, data, ms, bytes): the handler gets them as its third argument), sent in pieces as
// Debug's are (shared/meshdebug.js): at most 16 MB, the next piece only while the socket has room, not
// through Bluetooth beyond 64 KB. A plugin's tools marked remote run here for another device only if the person
// here allowed that device (the plugin's page: Other devices), for an hour or until switched off; Stop
// takes every grant back and tells the plugin (ctx.onRevoke).
//   Window query: plugins = host.pageQuery() (the pages are registered at load, as every page)
//   In an Electron app: start({system, push, hub | link}, () => window) does all of it.
//
// Plugins run in TwinDesk's own process: what a plugin didn't ask for isn't in its ctx, but a plugin
// can still require() anything. So the ones the person adds are off until switched on, and the
// Plugins page says what each one asked for. (A sandboxed process for them is the next step.)
'use strict';

const fs = require('fs');
const path = require('path');
const M = require('./plugin-model.js');
const Quiet = require('./quiet.js');

const FILE = 'plugins.json';
const MANIFEST = 'twindesk-plugin.json';
const ASK_MS = 10000; // peer.ask(): no answer by then = refused
const ASK_MAX_MS = 130000; // a question (a tool) may wait this long at most
const MIN_EVERY_MS = 250;
const PIECE = 128 * 1024; // bytes of an answer's binary part in one message
const HIGH_WATER = 512 * 1024; // queued on a socket: the next piece waits
const BLE_BIN_MAX = 64 * 1024; // through Bluetooth, binary answers at most this big
const HOUR_MS = 3600e3;
const USE_MS = 30000; // a device that used a remote tool this recently is using the plugin here now
const NOTE_MS = 5 * 60e3; // a device that starts using a plugin after this long: a notification here
const BIN = Symbol('bin'); // ctx.bin()'s answers

// The session or the mesh, the way Drop sees them: who's connected, send to one, hear a type, and
// devices coming and going.
function transportOf(o) {
  if (o.hub) {
    const hub = o.hub;
    return {
      ids: () => (hub.bus.connectedIds ? hub.bus.connectedIds() : []),
      send: (id, m) => hub.bus.send(id, m),
      on: (type, fn) => hub.bus.on(type, (m, from) => fn(m, from)),
      onUp: (fn) => hub.bus.onPeer('welcome', (id) => fn(id)),
      onDown: (fn) => hub.bus.onPeer('closed', (id) => fn(id)),
      info: (id) => {
        const d = (hub.peers ? hub.peers() || [] : []).find((x) => x.id === id);
        return d ? { name: d.name || '', os: d.os || '' } : { name: '', os: '' };
      },
      queued: (id) => { const x = hub.sessions && hub.sessions.get(id); return x ? x.bufferedAmount || 0 : 0; },
      ble: (id) => { const x = hub.sessions && hub.sessions.get(id); return !!x && x.transport === 'ble'; },
    };
  }
  const link = o.link;
  const cur = () => { const c = link.current; return c && c.deviceId ? c : null; };
  let last = ''; // the device of the session that's up (link.current is gone by 'closed')
  const ups = [], downs = [];
  link.on('welcome', () => { const c = cur(); if (!c) return; last = c.deviceId; for (const fn of ups) fn(last); });
  link.on('closed', () => { const id = last; last = ''; if (id) for (const fn of downs) fn(id); });
  return {
    ids: () => (cur() ? [cur().deviceId] : []),
    send: (id, m) => { const c = cur(); if (!c || c.deviceId !== id) return false; return link.send(m) !== false; },
    on: (type, fn) => link.on(type, (m) => { const c = cur(); if (c) fn(m, c.deviceId); }),
    onUp: (fn) => ups.push(fn),
    onDown: (fn) => downs.push(fn),
    info: (id) => { const c = cur(); return c && c.deviceId === id ? { name: c.name || '', os: c.os || '' } : { name: '', os: '' }; },
    queued: () => link.bufferedAmount || 0,
    ble: () => { const c = cur(); return !!c && (c.transport === 'ble' || String(c.address || '').startsWith('ble:')); },
  };
}

const inside = (dir, p) => { const r = path.relative(dir, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const errText = (e) => String((e && e.message) || e || 'failed').slice(0, 300);

class PluginHost {
  // system: an id of TdPlugins.SYSTEMS ('mac' | 'win' | 'linux'); version: the app's; services:
  // {notify(title, body), open(target), pick() → [paths], pickFolder() → path, clipboard: {read(), write(text)}};
  // push(): the window's state changed.
  constructor({ system, version = '', bundledDir = '', userDir = '', dataDir = '', services = {}, push = () => {}, log = console.log }) {
    this.system = system;
    this.version = version;
    this.bundledDir = bundledDir;
    this.userDir = userDir;
    this.dataDir = dataDir;
    this.services = services;
    this.push = push;
    this.log = log;
    this.plugins = new Map(); // id -> {m, dir, source, fit, error, live}
    this.peers = new Map(); // device id -> {plugin id: version}, from its plugin.hi
    this.net = null;
    this.mesh = false;
    this.asks = new Map(); // q -> {resolve, reject, timer, to, plugin, and an answer's pieces so far}
    this.seq = 0;
    this.queues = new Map(); // device id -> the last paced send to it
    this.uses = new Map(); // plugin id -> {from, op, at}: the last remote tool run here
    this.denied = new Map(); // plugin id -> {from, op, at}: the last one refused (not allowed)
    this.incoming = new Map(); // "from|plugin|q" -> a question with bytes, its pieces so far
    this.cfg = this._load();
  }

  // ---- the devices ----

  attach(o) {
    if (this.net) return;
    this.net = transportOf(o);
    this.mesh = !!o.hub;
    this.net.on(M.T.HI, (m, from) => this._hi(m, from));
    this.net.on(M.T.MSG, (m, from) => this._msg(m, from));
    this.net.onUp((id) => this._sayHi(id));
    this.net.onDown((id) => {
      if (!this.peers.delete(id)) return;
      this._peersChanged();
    });
    for (const id of this.net.ids()) this._sayHi(id);
  }

  // The plugins on with 'peer' or remote tools, as the other devices are told.
  _mine() {
    const out = {};
    for (const [id, p] of this.plugins) if (p.live && (p.fit.granted.includes('peer') || p.m.tools.some((t) => t.remote))) out[id] = p.m.version;
    return out;
  }

  _sayHi(to) {
    if (!this.net) return;
    const msg = { t: M.T.HI, v: M.API, pl: this._mine() };
    for (const id of to ? [to] : this.net.ids()) this.net.send(id, msg);
  }

  _hi(m, from) {
    if (!m || typeof m.pl !== 'object' || !m.pl || typeof from !== 'string') return;
    const pl = {};
    for (const [id, v] of Object.entries(m.pl).slice(0, 200)) if (M.ID.test(id) && typeof v === 'string') pl[id] = v.slice(0, 40);
    this.peers.set(from, pl);
    this._peersChanged();
  }

  _peersChanged() {
    for (const p of this.plugins.values()) if (p.live) for (const fn of p.live.onPeers) this._safe(p, fn);
    this.push();
  }

  _msg(m, from) {
    if (!m || typeof m.p !== 'string' || typeof from !== 'string') return;
    if (m.r !== undefined) return void this._answered(m, from);
    if (m.x && m.q !== undefined) return void this._piece(m, from); // a question with bytes, in pieces
    this._dispatch(m, from, null);
  }

  // A piece of a question with bytes; the last one dispatches it with them.
  _piece(m, from) {
    const key = `${from}|${m.p}|${m.q}`;
    const fail = (e) => { this.incoming.delete(key); this._send(from, { t: M.T.MSG, p: m.p, r: m.q, e }); };
    let q = this.incoming.get(key);
    if (m.part === 0) {
      if (q) clearTimeout(q.timer);
      q = { head: { p: m.p, q: m.q, op: m.op, tool: m.tool, d: m.d }, bufs: [], size: 0, part: 0 };
      q.timer = setTimeout(() => this.incoming.delete(key), 60000); // the rest never came
      this.incoming.set(key, q);
    }
    if (!q || m.part !== q.part) return void fail('pieces out of order');
    const b = Buffer.from(typeof m.b === 'string' ? m.b : '', 'base64');
    q.size += b.length;
    if (q.size > M.MAX_BIN) return void fail('question too large');
    q.bufs.push(b);
    q.part += 1;
    if (m.more) return;
    clearTimeout(q.timer);
    this.incoming.delete(key);
    this._dispatch(q.head, from, Buffer.concat(q.bufs));
  }

  _dispatch(m, from, bin) {
    const p = this.plugins.get(m.p);
    const ask = m.q !== undefined;
    const fail = (e) => (ask ? this._send(from, { t: M.T.MSG, p: m.p, r: m.q, e }) : null);
    if (!p || !p.live) return void fail('not on there');
    let fn;
    let what;
    if (m.tool !== undefined) { // another device's agent, through its Local API: only if the person here allowed it
      what = String(m.tool).slice(0, 64);
      const t = M.OP.test(what) && p.m.tools.find((x) => x.op === what && x.remote);
      if (!t) return void fail(`no tool ${what} there`);
      if (!this._granted(p, from)) { this._refused(p, from, what); return void fail('not allowed'); }
      fn = p.live.handlers.get(what);
      if (fn) this._used(p, from, what);
    } else {
      if (!p.fit.granted.includes('peer') || !M.OP.test(m.op || '')) return void fail('not on there');
      what = m.op;
      fn = p.live.peerOps.get(what);
    }
    if (!fn) return void fail(`no ${what} there`);
    const arg = m.tool !== undefined ? (m.d && typeof m.d === 'object' && !Array.isArray(m.d) ? m.d : {}) : m.d;
    Promise.resolve().then(() => fn(arg, from, bin || undefined)).then(
      (d) => (ask ? this._answer(from, m.p, m.q, d) : null),
      (e) => fail(errText(e)),
    );
  }

  // To one device, in order, each message only once its socket has room (big answers don't hold up
  // the session's pings).
  _send(id, msg) {
    const prev = this.queues.get(id) || Promise.resolve();
    const next = prev.then(async () => {
      for (let i = 0; i < 600 && this.net && this.net.queued(id) > HIGH_WATER; i++) await new Promise((r) => setTimeout(r, 50));
      if (this.net) this.net.send(id, msg);
    }).catch(() => {});
    this.queues.set(id, next);
    next.then(() => { if (this.queues.get(id) === next) this.queues.delete(id); });
    return next;
  }

  // The answer to question q: JSON, or with ctx.bin() its bytes in pieces.
  async _answer(to, pid, q, value) {
    const head = { t: M.T.MSG, p: pid, r: q };
    if (!(value && value[BIN])) return this._send(to, this._fits(value) ? { ...head, d: value === undefined ? null : value } : { ...head, e: 'answer too large' });
    const bin = value.bin;
    if (bin.length > M.MAX_BIN || !this._fits(value.data)) return this._send(to, { ...head, e: 'answer too large' });
    if (this.net.ble(to) && bin.length > BLE_BIN_MAX) return this._send(to, { ...head, e: 'bluetooth' });
    const key = `plugin:${pid}:${q}`;
    Quiet.hold(key, true); // the link stays awake while the pieces go
    try {
      for (let at = 0, part = 0; part === 0 || at < bin.length; at += PIECE, part++) {
        const end = Math.min(bin.length, at + PIECE);
        await this._send(to, { ...head, x: 1, part, more: end < bin.length, ...(part === 0 ? { d: value.data === undefined ? null : value.data, m: value.mime } : {}), b: bin.subarray(at, end).toString('base64') });
      }
    } finally {
      Quiet.hold(key, false);
    }
  }

  // An answer (or a piece of one) to our question.
  _answered(m, from) {
    const a = this.asks.get(m.r);
    if (!a || a.to !== from || a.plugin !== m.p) return;
    const end = (fn, v) => { this.asks.delete(m.r); clearTimeout(a.timer); fn(v); };
    if (m.e) return end(a.reject, new Error(String(m.e).slice(0, 300)));
    if (!m.x) return end(a.resolve, m.d);
    if (m.part !== (a.part || 0)) return end(a.reject, new Error('pieces out of order'));
    if (m.part === 0) { a.data = m.d; a.mime = typeof m.m === 'string' ? m.m.slice(0, 100) : ''; a.bufs = []; a.size = 0; }
    const b = Buffer.from(typeof m.b === 'string' ? m.b : '', 'base64');
    a.size += b.length;
    if (a.size > M.MAX_BIN) return end(a.reject, new Error('answer too large'));
    a.bufs.push(b);
    a.part = m.part + 1;
    if (!m.more) end(a.resolve, { [BIN]: true, data: a.data, bin: Buffer.concat(a.bufs), mime: a.mime });
  }

  // A question to plugin pid on device `to` (fields: {op, d} or {tool, d}).
  _ask(to, pid, fields, ms, bin = null) {
    return new Promise((resolve, reject) => {
      if (!this.net) return reject(new Error('not connected'));
      if (bin && bin.length > M.MAX_BIN) return reject(new Error('question too large'));
      if (bin && this.net.ble(to) && bin.length > BLE_BIN_MAX) return reject(new Error('bluetooth'));
      const q = ++this.seq;
      const msg = { t: M.T.MSG, p: pid, ...fields, q };
      const timer = setTimeout(() => { this.asks.delete(q); reject(new Error('no answer')); }, Math.min(ASK_MAX_MS, Math.max(500, Number(ms) || ASK_MS)));
      this.asks.set(q, { resolve, reject, timer, to, plugin: pid });
      if (!bin) {
        if (!this.net.send(to, msg)) { clearTimeout(timer); this.asks.delete(q); reject(new Error('not connected')); }
        return;
      }
      // With bytes: in pieces, paced as answers are; the link stays awake meanwhile.
      const key = `plugin-ask:${pid}:${q}`;
      Quiet.hold(key, true);
      (async () => {
        for (let at = 0, part = 0; part === 0 || at < bin.length; at += PIECE, part++) {
          const end = Math.min(bin.length, at + PIECE);
          await this._send(to, { ...(part === 0 ? msg : { t: M.T.MSG, p: pid, q }), x: 1, part, more: end < bin.length, b: bin.subarray(at, end).toString('base64') });
        }
      })().finally(() => Quiet.hold(key, false));
    });
  }

  _fits(d) {
    try { return JSON.stringify(d === undefined ? null : d).length <= M.MAX_MSG; } catch (_) { return false; }
  }

  // ---- finding them ----

  scan() {
    const seen = new Set();
    for (const [dir, source] of [[this.bundledDir, 'bundled'], [this.userDir, 'user']]) {
      if (!dir) continue;
      let names = [];
      try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch (_) { continue; }
      for (const name of names) {
        const pdir = path.join(dir, name);
        let raw;
        try { raw = JSON.parse(fs.readFileSync(path.join(pdir, MANIFEST), 'utf8')); } catch (e) {
          if (fs.existsSync(path.join(pdir, MANIFEST))) this.log(`[plugins] ${name}: ${MANIFEST}: ${errText(e)}`);
          continue;
        }
        const r = M.manifest(raw, { bundled: source === 'bundled' });
        if (!r.ok) { this.log(`[plugins] ${name}: ${r.why}`); continue; }
        if (seen.has(r.m.id)) { this.log(`[plugins] ${name}: ${r.m.id} is already there (bundled ones come first)`); continue; }
        seen.add(r.m.id);
        const had = this.plugins.get(r.m.id);
        if (had && had.live && (had.dir !== pdir || had.m.version !== r.m.version)) this._stop(had); // replaced
        const fit = M.fit(r.m, this.system, this.version);
        this.plugins.set(r.m.id, { m: r.m, dir: pdir, source, fit, error: '', live: had && had.dir === pdir && had.m.version === r.m.version ? had.live : null });
      }
    }
    for (const [id, p] of this.plugins) if (!seen.has(id)) { this._stop(p); this.plugins.delete(id); }
  }

  // Two switches: enabled (the Plugins page: its page in the sidebar) and on (its page's switch: it runs).
  // It runs only while both are. Before enabled was kept, a plugin switched on counts as enabled.
  onWanted(p) {
    const v = this.cfg.on[p.m.id];
    return typeof v === 'boolean' ? v : p.m.default;
  }

  enabled(p) {
    const v = this.cfg.enabled[p.m.id];
    return typeof v === 'boolean' ? v : this.onWanted(p);
  }

  wanted(p) {
    return this.enabled(p) && this.onWanted(p);
  }

  start() {
    this.scan();
    for (const p of this.plugins.values()) if (!p.live && p.fit.ok && this.wanted(p)) this._run(p);
    this._sayHi();
  }

  stopAll() {
    for (const p of this.plugins.values()) this._stop(p);
  }

  // ---- running one ----

  _run(p) {
    const file = path.resolve(p.dir, p.m.main);
    if (!inside(p.dir, file)) { p.error = 'main is outside the plugin'; return false; }
    p.error = '';
    p.live = { stops: [], timers: new Set(), handlers: new Map(), peerOps: new Map(), onPeers: [], onSettings: [], onRevoke: [], page: null };
    try {
      if (p.source === 'user') delete require.cache[file]; // switched off and on: its new code
      const mod = require(file);
      if (!mod || typeof mod.activate !== 'function') throw new Error(`${p.m.main} doesn’t export activate(ctx)`);
      if (typeof mod.deactivate === 'function') p.live.stops.push(() => mod.deactivate());
      const live = p.live;
      Promise.resolve(mod.activate(this._ctx(p))).then((ret) => {
        if (ret && typeof ret.dispose === 'function') {
          if (p.live === live) live.stops.push(() => ret.dispose());
          else this._safe(p, () => ret.dispose()); // stopped before it finished starting
        }
      }, (e) => this._fail(p, e));
      this.log(`[plugins] ${p.m.id} ${p.m.version} on (${p.fit.granted.join(', ') || 'no capabilities'})`);
      return true;
    } catch (e) {
      this._fail(p, e);
      return false;
    }
  }

  _fail(p, e) {
    this.log(`[plugins] ${p.m.id}: ${(e && e.stack) || e}`);
    this._stop(p);
    p.error = errText(e);
    this.push();
  }

  _stop(p) {
    const live = p.live;
    if (!live) return;
    p.live = null;
    for (const t of live.timers) { clearTimeout(t); clearInterval(t); }
    for (const fn of live.stops.reverse()) { try { fn(); } catch (e) { this.log(`[plugins] ${p.m.id} stop: ${errText(e)}`); } }
    for (const [q, a] of this.asks) if (a.plugin === p.m.id) { this.asks.delete(q); clearTimeout(a.timer); a.reject(new Error('plugin stopped')); }
  }

  _safe(p, fn, ...args) {
    try { return fn(...args); } catch (e) { this.log(`[plugins] ${p.m.id}: ${(e && e.stack) || e}`); return undefined; }
  }

  // What a plugin gets: always its id, settings, page and timers; the rest only for what it asked for.
  _ctx(p) {
    const id = p.m.id;
    const live = p.live;
    const can = (c) => p.fit.granted.includes(c);
    const timer = (set, clear) => (ms, fn) => {
      const t = set(() => { if (set === setTimeout) live.timers.delete(t); this._safe(p, fn); }, Math.max(set === setInterval ? MIN_EVERY_MS : 0, Number(ms) || 0));
      live.timers.add(t);
      return () => { clear(t); live.timers.delete(t); };
    };
    const ctx = {
      id,
      version: p.m.version,
      system: { os: this.system, mesh: this.mesh, version: this.version, api: M.API },
      dir: p.dir,
      can,
      deviceName: (dev) => (dev ? this._nameOf(dev) : ''), // a device's name, for a handler's `from`
      log: (...a) => this.log(`[plugin ${id}]`, ...a),
      dataDir: () => {
        const d = path.join(this.dataDir, 'plugin-data', id);
        fs.mkdirSync(d, { recursive: true });
        return d;
      },
      settings: () => M.settings(p.m, this.cfg.settings[id]),
      save: (partial) => this._setSettings(p, partial),
      onSettings: (fn) => live.onSettings.push(fn),
      handle: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') live.handlers.set(op, fn); },
      page: (fn) => { if (typeof fn === 'function') live.page = fn; },
      refresh: () => this.push(),
      every: timer(setInterval, clearInterval),
      after: timer(setTimeout, clearTimeout),
      onStop: (fn) => { if (typeof fn === 'function') live.stops.push(fn); },
      // An answer with bytes (a tool's or peer.on()'s): {data, bin, mime} at the other end, an image in MCP.
      bin: (data, buf, mime = 'application/octet-stream') => {
        if (!Buffer.isBuffer(buf)) throw new Error('ctx.bin: a Buffer');
        return { [BIN]: true, data, bin: buf, mime: String(mime).slice(0, 100) };
      },
      // The person here pressed Stop (or a grant was taken back): let go of whatever a device was doing.
      onRevoke: (fn) => { if (typeof fn === 'function') live.onRevoke.push(fn); },
    };
    if (can('peer')) ctx.peer = this._peerApi(p);
    if (can('notify') && this.services.notify) ctx.notify = (title, body) => this.services.notify(String(title || p.m.name).slice(0, 100), String(body || '').slice(0, 300));
    if (can('open') && this.services.open) ctx.open = (target) => this.services.open(String(target || ''));
    if (can('files') && this.services.pick) ctx.pickFiles = () => this.services.pick();
    if (can('screen') && this.services.screen) {
      const sc = this.services.screen;
      ctx.screen = {
        displays: () => sc.displays(), capture: (o) => sc.capture(o || {}),
        ocrAvailable: () => (sc.ocr ? sc.ocr.available() : 'not on this computer'), // text on a picture (shared/plugin-ocr.js)
        ocr: (png, o) => (sc.ocr ? sc.ocr.read(png, o || {}) : Promise.reject(new Error('reading text isn’t there on this computer'))),
        ocrWhy: () => (sc.ocr && sc.ocr.paddleWhy ? { paddle: sc.ocr.paddleWhy(), system: sc.ocr.systemWhy() } : { paddle: 'not on this computer', system: 'not on this computer' }),
        ocrInfo: () => (sc.ocr && sc.ocr.info ? sc.ocr.info() : Promise.resolve({ paddle: false, gpu: false, gpu_name: '', device: '' })),
        idleSeconds: () => (sc.idle ? sc.idle() : 0), // nobody's touched this computer for: lending its CPU only then
      };
      if (this.services.image) ctx.image = this.services.image;
    }
    if (can('input') && this.services.input) ctx.input = this.services.input;
    if (can('windows') && this.services.windows) ctx.windows = this.services.windows;
    if (can('accessibility') && this.services.ui) ctx.ui = this.services.ui;
    if (can('clipboard') && this.services.clipboard) ctx.clipboard = { read: () => this.services.clipboard.read(), write: (text) => this.services.clipboard.write(String(text || '').slice(0, 1e6)) };
    return ctx;
  }

  _peerApi(p) {
    const id = p.m.id;
    const live = p.live;
    const has = (dev) => !!(this.peers.get(dev) || {})[id];
    const envelope = (op, d) => {
      if (!M.OP.test(op || '')) throw new Error(`op: ${op}`);
      if (!this._fits(d)) throw new Error('message too large');
      return { t: M.T.MSG, p: id, op, d: d === undefined ? null : d };
    };
    return {
      // Every connected device: whether it has this plugin on (has, version).
      devices: () => (this.net ? this.net.ids() : []).map((dev) => ({ id: dev, ...this.net.info(dev), has: has(dev), version: (this.peers.get(dev) || {})[id] || '' })),
      // to: a device's id, or '*' for every device with this plugin on. → how many it went to.
      send: (to, op, d) => {
        if (!this.net || p.live !== live) return 0;
        const msg = envelope(op, d);
        let n = 0;
        for (const dev of to === '*' ? this.net.ids().filter(has) : [to]) if (has(dev) && this.net.send(dev, msg)) n += 1;
        return n;
      },
      // A question to one device: its handler's return value (or its error).
      // A question to one device: its handler's return value (or its error); ctx.bin() answers come as
      // {data, bin, mime}.
      // bin: bytes to send with the question (a picture): the other side's handler gets them third.
      ask: (to, op, d, ms = ASK_MS, bin = null) => {
        if (!this.net || !has(to) || p.live !== live) return Promise.reject(new Error('not on there'));
        if (bin !== null && !Buffer.isBuffer(bin)) return Promise.reject(new Error('peer.ask: bytes as a Buffer'));
        let msg;
        try { msg = envelope(op, d); } catch (e) { return Promise.reject(e); }
        return this._ask(to, id, { op: msg.op, d: msg.d }, ms, bin);
      },
      on: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') live.peerOps.set(op, fn); },
      onChange: (fn) => { if (typeof fn === 'function') live.onPeers.push(fn); },
    };
  }

  _setSettings(p, partial) {
    if (!partial || typeof partial !== 'object') return false;
    const cur = { ...(this.cfg.settings[p.m.id] || {}) };
    let changed = false;
    for (const d of p.m.settings) {
      if (!(d.key in partial)) continue;
      const v = M.value(d, partial[d.key]);
      if (cur[d.key] !== v) { cur[d.key] = v; changed = true; }
    }
    if (!changed) return false;
    this.cfg.settings[p.m.id] = cur;
    this._save();
    if (p.live) for (const fn of p.live.onSettings) this._safe(p, fn, M.settings(p.m, cur));
    this.push();
    return true;
  }

  // ---- other devices using a plugin's tools here ----

  // Whether the person here let device `from` use plugin p's remote tools (an expired grant goes).
  _granted(p, from) {
    const g = this.cfg.grants[p.m.id] || {};
    if (!(from in g)) return false;
    if (g[from] && g[from] < Date.now()) {
      delete g[from];
      this._save();
      this.push();
      return false;
    }
    return true;
  }

  _nameOf(id) {
    const n = this.net ? this.net.info(id).name : '';
    return n || String(id).slice(0, 8);
  }

  _used(p, from, op) {
    const was = this.uses.get(p.m.id);
    const now = Date.now();
    this.uses.set(p.m.id, { from, op, at: now });
    if (!was || was.from !== from || now - was.at > NOTE_MS) {
      this.log(`[plugins] ${p.m.id}: ${this._nameOf(from)} uses it here (${op})`);
      if (this.services.notify) this.services.notify(p.m.name, `${this._nameOf(from)} is using it on this computer`);
    }
    if (this.indicator) this.indicator.update();
    this.push();
  }

  // The plugins other devices are using here now: [{id, name, device, op, at}] (the indicator, Debug).
  inUse() {
    const now = Date.now();
    const out = [];
    for (const [id, u] of this.uses) {
      const p = this.plugins.get(id);
      if (p && p.live && now - u.at < USE_MS) out.push({ id, name: p.m.name, device: this._nameOf(u.from), op: u.op, at: u.at });
    }
    return out;
  }

  _refused(p, from, op) {
    const was = this.denied.get(p.m.id);
    this.denied.set(p.m.id, { from, op, at: Date.now() });
    if (!was || was.from !== from || Date.now() - was.at > NOTE_MS) this.log(`[plugins] ${p.m.id}: ${this._nameOf(from)} asked for ${op}, not allowed here`);
    this.push();
  }

  // Every grant of plugin p taken back, and the plugin told (it lets go of what a device was doing).
  stopUse(p) {
    delete this.cfg.grants[p.m.id];
    this.uses.delete(p.m.id);
    this._save();
    if (p.live) for (const fn of p.live.onRevoke) this._safe(p, fn);
    if (p.fit.granted.includes('input') && this.services.input) this._safe(p, () => this.services.input.releaseAll()); // nothing left held down
    this.log(`[plugins] ${p.m.id}: stopped, every device's permission taken back`);
    if (this.indicator) this.indicator.update();
    this.push();
  }

  // A device: '' (this computer: 'self' or nothing), a connected device's id, or its name; null: none.
  _resolve(device) {
    const d = typeof device === 'string' ? device.trim() : '';
    if (!d || d === 'self') return '';
    const ids = this.net ? this.net.ids() : [];
    if (ids.includes(d)) return d;
    const low = d.toLowerCase();
    return ids.find((id) => (this.net.info(id).name || '').toLowerCase() === low) || null;
  }

  // ---- the page, the window, the Local API ----

  async _call(p, op, args) {
    const fn = p.live && p.live.handlers.get(op);
    if (!fn) return { ok: false, error: p.live ? `no ${op}` : 'off' };
    try { return { ok: true, value: await fn(args && typeof args === 'object' ? args : {}) }; } catch (e) { return { ok: false, error: errText(e) }; }
  }

  async act(a) {
    if (!a || typeof a !== 'object') return null;
    const p = typeof a.id === 'string' ? this.plugins.get(a.id) : null;
    switch (a.do) {
      case 'enable': {
        // The Plugins page: a page shows in the sidebar, off until its own switch; one without a page
        // has no other switch, so it's switched on as well.
        if (!p || typeof a.on !== 'boolean') return { ok: false };
        this.cfg.enabled[p.m.id] = a.on;
        if (a.on && !p.m.page) this.cfg.on[p.m.id] = true;
        this._save();
        const run = this.wanted(p);
        if (run && !p.live && p.fit.ok) this._run(p);
        if (!run) { this._stop(p); p.error = ''; }
        this._sayHi();
        this.push();
        return { ok: !run || !!p.live, error: p.error || p.fit.why };
      }
      case 'set': {
        if (!p || typeof a.on !== 'boolean') return { ok: false };
        if (a.on) this.cfg.enabled[p.m.id] = true; // on (its page's switch, the tests, the API) is enabled too
        this.cfg.on[p.m.id] = a.on;
        this._save();
        if (a.on && !p.live && p.fit.ok) this._run(p);
        if (!a.on) { this._stop(p); p.error = ''; }
        this._sayHi();
        this.push();
        return { ok: !a.on || !!p.live, error: p.error || p.fit.why };
      }
      case 'setting':
        if (!p || typeof a.key !== 'string') return { ok: false };
        return { ok: this._setSettings(p, { [a.key]: a.value }) };
      case 'call':
        if (!p || !M.OP.test(a.op || '')) return { ok: false, error: 'no such plugin' };
        return this._call(p, a.op, a.args).then((r) => (r.ok && r.value && r.value[BIN] ? { ok: true, value: r.value.data } : r)); // the page has no use for the bytes
      case 'reload':
        this.start();
        this.push();
        return { ok: true };
      case 'folder':
        if (!this.userDir || !this.services.open) return { ok: false };
        fs.mkdirSync(this.userDir, { recursive: true });
        this.services.open(this.userDir);
        return { ok: true };
      case 'grant': { // the plugin's page, Other devices: device a.device may (a.on) use its tools here
        // a.until: an ask answered (shared/perm-asks.js): 0 Always, else until then; without it, as grantFor says.
        if (!p || typeof a.device !== 'string' || !a.device || a.device.length > 100) return { ok: false };
        const g = this.cfg.grants[p.m.id] || (this.cfg.grants[p.m.id] = {});
        if (a.on === true && Number.isFinite(a.until) && a.until >= 0) g[a.device] = a.until;
        else if (a.on === true) g[a.device] = this.cfg.grantFor[p.m.id] === 'always' ? 0 : Date.now() + HOUR_MS;
        else {
          delete g[a.device];
          if (p.live) for (const fn of p.live.onRevoke) this._safe(p, fn, a.device);
        }
        this._save();
        this.push();
        return { ok: true };
      }
      case 'grantFor':
        if (!p || !['hour', 'always'].includes(a.value)) return { ok: false };
        this.cfg.grantFor[p.m.id] = a.value;
        this._save();
        this.push();
        return { ok: true };
      case 'stopUse':
        if (!p) return { ok: false };
        this.stopUse(p);
        return { ok: true };
      case 'install': return this.install(typeof a.path === 'string' ? a.path : this.services.pickFolder ? await this.services.pickFolder() : '');
      case 'remove': return this.remove(p);
      default: return null;
    }
  }

  // A plugin's folder (one with twindesk-plugin.json) copied into the person's plugins, off.
  install(from) {
    if (!from || !this.userDir) return { ok: false, error: '' };
    let raw;
    try { raw = JSON.parse(fs.readFileSync(path.join(from, MANIFEST), 'utf8')); } catch (_) { return { ok: false, error: `No ${MANIFEST} in that folder` }; }
    const r = M.manifest(raw);
    if (!r.ok) return { ok: false, error: r.why };
    const had = this.plugins.get(r.m.id);
    if (had && had.source === 'bundled') return { ok: false, error: `${r.m.id} comes with TwinDesk` };
    const to = path.join(this.userDir, r.m.id);
    if (path.resolve(from) === path.resolve(to)) return { ok: false, error: 'Already installed' };
    if (had) this._stop(had);
    try {
      fs.mkdirSync(this.userDir, { recursive: true });
      fs.rmSync(to, { recursive: true, force: true });
      fs.cpSync(from, to, { recursive: true, filter: (src) => !/[\\/](node_modules[\\/]\.cache|\.git)([\\/]|$)/.test(src) });
    } catch (e) { return { ok: false, error: errText(e) }; }
    this.start(); // what's on stays on: an update of a plugin that was on runs its new version
    this.push();
    return { ok: true, id: r.m.id, version: r.m.version };
  }

  remove(p) {
    if (!p || p.source !== 'user' || !inside(this.userDir, p.dir)) return { ok: false };
    this._stop(p);
    try { fs.rmSync(p.dir, { recursive: true, force: true }); } catch (e) { return { ok: false, error: errText(e) }; }
    this.plugins.delete(p.m.id);
    delete this.cfg.on[p.m.id];
    delete this.cfg.enabled[p.m.id];
    delete this.cfg.settings[p.m.id];
    delete this.cfg.grants[p.m.id];
    delete this.cfg.grantFor[p.m.id];
    this._save();
    this._sayHi();
    this.push();
    return { ok: true };
  }

  view() {
    const list = [];
    for (const p of this.plugins.values()) {
      const values = M.settings(p.m, this.cfg.settings[p.m.id]);
      for (const d of p.m.settings) if (d.secret) values[d.key] = values[d.key] ? '••••••' : '';
      let cards = [];
      if (p.live && p.live.page) {
        try { cards = M.page(p.live.page()); } catch (e) { cards = M.page([{ note: { kind: 'bad', text: errText(e) } }]); }
      }
      list.push({
        id: p.m.id, name: p.m.name, version: p.m.version, description: p.m.description, author: p.m.author, homepage: p.m.homepage,
        source: p.source, enabled: this.enabled(p), on: this.wanted(p), running: !!p.live, ok: p.fit.ok, why: p.fit.why, error: p.error,
        needs: p.m.needs, wants: p.m.wants, granted: p.fit.granted, page: p.m.page, settings: p.m.settings, values, cards,
        devices: [...this.peers.values()].filter((pl) => pl[p.m.id]).length,
        tools: p.m.tools.map((t) => ({ op: t.op, description: t.description, remote: t.remote })),
        ...(p.m.tools.some((t) => t.remote) ? this._remoteView(p) : {}),
      });
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    return { system: this.system, mesh: this.mesh, api: M.API, folder: this.userDir, list };
  }

  // Other devices and this plugin's remote tools: who may, who uses them now, who was refused.
  _remoteView(p) {
    const g = this.cfg.grants[p.m.id] || {};
    const now = Date.now();
    const ids = [...new Set([...(this.net ? this.net.ids() : []), ...Object.keys(g)])];
    const at = (u) => (u ? { name: this._nameOf(u.from), op: u.op, at: u.at, now: now - u.at < USE_MS } : null);
    return {
      grantFor: this.cfg.grantFor[p.m.id] === 'always' ? 'always' : 'hour',
      grants: ids.map((id) => ({
        id, name: this._nameOf(id), os: this.net ? this.net.info(id).os : '', has: !!(this.peers.get(id) || {})[p.m.id],
        allowed: id in g && (!g[id] || g[id] > now), until: id in g ? g[id] : null,
      })),
      use: at(this.uses.get(p.m.id)),
      refused: at(this.denied.get(p.m.id)),
    };
  }

  // The plugin pages for the window's query: registered at load like every page (installed while the
  // window is open: they're there after a restart).
  pageQuery() {
    const pages = [...this.plugins.values()].filter((p) => p.m.page && p.fit.ok)
      .map((p) => ({ id: p.m.id, title: p.m.page.title, icon: p.m.page.icon, desc: p.m.page.desc }));
    return pages.length ? JSON.stringify(pages) : '';
  }

  apiList() {
    return [...this.plugins.values()].map((p) => ({
      id: p.m.id, version: p.m.version, on: !!p.live,
      ops: p.live && p.fit.granted.includes('localApi') ? [...p.live.handlers.keys()] : [],
      name: p.m.name,
      tools: p.live ? p.m.tools : [],
      devices: p.live && p.m.tools.some((t) => t.remote) ? (this.net ? this.net.ids() : []).filter((d) => (this.peers.get(d) || {})[p.m.id]).map((d) => this._nameOf(d)) : [],
    }));
  }

  // POST /v1/plugins/<id>/<op>: only for a plugin on with 'localApi'.
  api(id, op, body) {
    const p = this.plugins.get(id);
    if (!p || !p.live) return Promise.resolve({ code: 404, body: { error: 'no such plugin on' } });
    if (!p.fit.granted.includes('localApi')) return Promise.resolve({ code: 403, body: { error: 'this plugin doesn’t answer the Local API' } });
    if (!M.OP.test(op || '') || !p.live.handlers.has(op)) return Promise.resolve({ code: 404, body: { error: `no ${op}` } });
    return this._call(p, op, body).then((r) => (r.ok ? { code: 200, body: r.value && r.value[BIN] ? this._out(r.value) : r.value === undefined ? { ok: true } : r.value } : { code: 500, body: { error: r.error } }));
  }

  // A tool's answer for the Local API: {data}, or {data, bin (base64), mime} for ctx.bin().
  _out(v) {
    if (v && v[BIN]) return { data: v.data === undefined ? null : v.data, bin: v.bin.toString('base64'), mime: v.mime };
    return { data: v === undefined ? null : v };
  }

  // POST /v1/plugins/<id>/tools/<op> {device, args}: an agent's call (tools/twindesk-mcp), here or on a
  // device of the mesh that has the plugin on and allowed this computer.
  async tool(id, op, device, args) {
    const p = this.plugins.get(id);
    if (!p || !p.live) return { code: 404, body: { error: 'no such plugin on' } };
    const t = p.m.tools.find((x) => x.op === op);
    if (!t) return { code: 404, body: { error: `no tool ${op}` } };
    const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const to = this._resolve(device);
    if (to === null) return { code: 404, body: { error: `no connected device ${device}` } };
    if (to === '') {
      const r = await this._call(p, op, a);
      return r.ok ? { code: 200, body: this._out(r.value) } : { code: 500, body: { error: r.error } };
    }
    if (!t.remote) return { code: 400, body: { error: `${op} works only on this computer` } };
    if (!(this.peers.get(to) || {})[id]) return { code: 409, body: { error: `${p.m.name} isn’t on on ${this._nameOf(to)}` } };
    try {
      return { code: 200, body: this._out(await this._ask(to, id, { tool: op, d: a }, ASK_MAX_MS)) };
    } catch (e) {
      const why = errText(e);
      return { code: why === 'not allowed' ? 403 : 502, body: { error: why === 'not allowed' ? `${this._nameOf(to)} doesn’t let this computer use ${p.m.name} there (on that computer: ${p.m.name} › Other devices; or ask for it: device_request what=plugin.grant plugin=${p.m.id})` : why } };
    }
  }

  // ---- plugins.json ----

  _load() {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(this.dataDir, FILE), 'utf8'));
      const on = {};
      for (const [k, b] of Object.entries((v && v.on) || {})) if (M.ID.test(k) && typeof b === 'boolean') on[k] = b;
      const enabled = {};
      for (const [k, b] of Object.entries((v && v.enabled) || {})) if (M.ID.test(k) && typeof b === 'boolean') enabled[k] = b;
      const settings = {};
      for (const [k, s] of Object.entries((v && v.settings) || {})) if (M.ID.test(k) && s && typeof s === 'object') settings[k] = s;
      const grants = {};
      for (const [k, g] of Object.entries((v && v.grants) || {})) {
        if (!M.ID.test(k) || !g || typeof g !== 'object') continue;
        grants[k] = {};
        for (const [d, until] of Object.entries(g).slice(0, 50)) if (d.length <= 100 && Number.isFinite(until)) grants[k][d] = until;
      }
      const grantFor = {};
      for (const [k, f] of Object.entries((v && v.grantFor) || {})) if (M.ID.test(k) && (f === 'hour' || f === 'always')) grantFor[k] = f;
      return { on, enabled, settings, grants, grantFor };
    } catch (_) {
      return { on: {}, enabled: {}, settings: {}, grants: {}, grantFor: {} };
    }
  }

  _save() {
    if (!this.dataDir) return;
    try { fs.writeFileSync(path.join(this.dataDir, FILE), JSON.stringify(this.cfg, null, 2) + '\n', { mode: 0o600 }); } catch (e) { this.log('[plugins] ' + errText(e)); }
  }
}

// The Electron parts every app passes the same way. o: {helper() → the native helper, busy() → '' or why
// input isn't possible now (mouse and keyboard sharing in use)}.
function electronServices(getWin, o = {}) {
  const { dialog, shell, Notification, clipboard } = require('electron');
  const parent = () => { const w = getWin(); return w && !w.isDestroyed() ? w : undefined; };
  return {
    notify: (title, body) => { try { new Notification({ title, body }).show(); } catch (_) { /* none */ } },
    open: (target) => (/^https?:\/\//i.test(target) ? shell.openExternal(target) : path.isAbsolute(target) ? shell.openPath(target) : Promise.resolve('')),
    pick: async () => { const r = await dialog.showOpenDialog(parent(), { properties: ['openFile', 'multiSelections'] }); return r.canceled ? [] : r.filePaths; },
    pickFolder: async () => { const r = await dialog.showOpenDialog(parent(), { properties: ['openDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    clipboard: { read: () => clipboard.readText(), write: (text) => clipboard.writeText(text) },
    screen: Object.assign(require('./plugin-screen.js').electronScreen(), {
      ocr: require('./plugin-ocr.js').ocrService({ helper: () => { try { return (o.helper && o.helper()) || null; } catch (_) { return null; } } }),
      idle: () => { try { return require('electron').powerMonitor.getSystemIdleTime(); } catch (_) { return 0; } },
    }),
    image: require('./plugin-screen.js').electronImage(),
    ...(o.helper ? (() => {
      const I = require('./plugin-input.js');
      const el = require('electron');
      const parts = { helper: () => { try { return o.helper() || null; } catch (_) { return null; } }, busy: () => { try { return (o.busy && o.busy()) || ''; } catch (_) { return ''; } }, idle: () => el.powerMonitor.getSystemIdleTime(), el, log: console.log };
      const input = I.helperInput(parts);
      // Linux reads controls with AT-SPI (linux/atspi-agent.py), not its helper; started at the first use.
      let atspi = null;
      const uiHelper = process.platform === 'linux' ? () => (atspi ||= require('./plugin-atspi.js').atspiAgent()) : parts.helper;
      return { input, windows: I.helperWindows({ ...parts, launch: I.launcher() }), ui: I.helperUi({ ...parts, helper: uiHelper, guard: () => input.guard() }) };
    })() : {}),
  };
}

// While another device uses a plugin here: an icon of its own in the tray (the menu bar on the Mac), with
// who is using what and Stop; gone USE_MS after the last use. The apps' own tray menus are untouched.
function electronIndicator(host, { open } = {}) {
  const { Tray, Menu, nativeImage } = require('electron');
  let tray = null;
  let timer = null;
  let key = '';
  // A filled orange ring with a white centre, drawn here (no file to ship): 32×32 at 2×.
  const icon = () => {
    const n = 32;
    const buf = Buffer.alloc(n * n * 4);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const d = Math.hypot(x - 15.5, y - 15.5);
        const i = (y * n + x) * 4;
        const a = Math.max(0, Math.min(1, 15.5 - d)); // the edge, smoothed
        const white = d < 6;
        buf[i] = white ? 255 : 0x10; buf[i + 1] = white ? 255 : 0x7a; buf[i + 2] = white ? 255 : 0xff; buf[i + 3] = Math.round(a * 255); // BGRA: orange
      }
    }
    return nativeImage.createFromBitmap(buf, { width: n, height: n, scaleFactor: 2 });
  };
  function update() {
    const live = host.inUse();
    if (!live.length) {
      if (tray) { tray.destroy(); tray = null; key = ''; }
      if (timer) { clearInterval(timer); timer = null; }
      return;
    }
    if (!tray) {
      tray = new Tray(icon());
      host.log('[plugins] indicator: on');
    }
    const tip = live.map((u) => `${u.device} is using ${u.name} on this computer`).join('\n');
    tray.setToolTip(tip);
    const k = JSON.stringify(live.map((u) => [u.id, u.device]));
    if (k !== key) { // a new menu only when it changes: some Linux trays redraw an open one
      key = k;
      tray.setContextMenu(Menu.buildFromTemplate([
        ...live.flatMap((u) => [
          { label: `${u.device} is using ${u.name} here`, enabled: false },
          { label: `Stop ${u.name}`, click: () => host.act({ do: 'stopUse', id: u.id }) },
          { type: 'separator' },
        ]),
        ...(open ? [{ label: 'Open TwinDesk…', click: () => open() }] : []),
      ]));
    }
    if (!timer) timer = setInterval(update, 2000);
  }
  return { update };
}

// Everything at once: the host, the window's 'plugin' call, stopping at quit. o: {system, push, hub | link,
// helper?(), busy?()}.
function start(o, getWin) {
  const { app, ipcMain } = require('electron');
  const host = new PluginHost({
    system: o.system,
    version: app.getVersion(),
    bundledDir: path.join(__dirname, 'plugins'),
    userDir: path.join(app.getPath('userData'), 'plugins'),
    dataDir: app.getPath('userData'),
    services: electronServices(getWin, o),
    push: o.push,
  });
  ipcMain.handle('plugin', (_e, a) => host.act(a));
  host.indicator = electronIndicator(host, { open: () => { const w = getWin(); if (w && !w.isDestroyed()) { w.show(); w.focus(); } } });
  app.on('before-quit', () => host.stopAll());
  host.start();
  if (o.hub || o.link) host.attach(o);
  return host;
}

module.exports = { PluginHost, transportOf, electronServices, electronIndicator, start };
