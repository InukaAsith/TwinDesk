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
//   ipc 'plugin' (a) → host.act(a)         {do: set | setting | call | reload | install | remove | folder}
//   Local API: host.apiList(), host.api(id, op, body)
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

const FILE = 'plugins.json';
const MANIFEST = 'twindesk-plugin.json';
const ASK_MS = 10000; // peer.ask(): no answer by then = refused
const MIN_EVERY_MS = 250;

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
    this.asks = new Map(); // q -> {resolve, reject, timer}
    this.seq = 0;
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

  // The plugins on with 'peer', as the other devices are told.
  _mine() {
    const out = {};
    for (const [id, p] of this.plugins) if (p.live && p.fit.granted.includes('peer')) out[id] = p.m.version;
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
    const p = this.plugins.get(m.p);
    if (m.r !== undefined) { // an answer to our ask()
      const a = this.asks.get(m.r);
      if (!a || a.to !== from || a.plugin !== m.p) return;
      this.asks.delete(m.r);
      clearTimeout(a.timer);
      if (m.e) a.reject(new Error(String(m.e).slice(0, 300)));
      else a.resolve(m.d);
      return;
    }
    const reply = (fields) => (m.q !== undefined ? this.net.send(from, { t: M.T.MSG, p: m.p, r: m.q, ...fields }) : false);
    if (!p || !p.live || !p.fit.granted.includes('peer') || !M.OP.test(m.op || '')) return void reply({ e: 'not on there' });
    const fn = p.live.peerOps.get(m.op);
    if (!fn) return void reply({ e: `no ${m.op} there` });
    Promise.resolve().then(() => fn(m.d, from)).then(
      (d) => { if (m.q !== undefined) reply(this._fits(d) ? { d } : { e: 'answer too large' }); },
      (e) => reply({ e: errText(e) }),
    );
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

  wanted(p) {
    const v = this.cfg.on[p.m.id];
    return typeof v === 'boolean' ? v : p.m.default;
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
    p.live = { stops: [], timers: new Set(), handlers: new Map(), peerOps: new Map(), onPeers: [], onSettings: [], page: null };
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
    };
    if (can('peer')) ctx.peer = this._peerApi(p);
    if (can('notify') && this.services.notify) ctx.notify = (title, body) => this.services.notify(String(title || p.m.name).slice(0, 100), String(body || '').slice(0, 300));
    if (can('open') && this.services.open) ctx.open = (target) => this.services.open(String(target || ''));
    if (can('files') && this.services.pick) ctx.pickFiles = () => this.services.pick();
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
      ask: (to, op, d, ms = ASK_MS) => new Promise((resolve, reject) => {
        if (!this.net || !has(to) || p.live !== live) return reject(new Error('not on there'));
        const q = ++this.seq;
        const msg = { ...envelope(op, d), q };
        const timer = setTimeout(() => { this.asks.delete(q); reject(new Error('no answer')); }, Math.min(60000, Math.max(500, Number(ms) || ASK_MS)));
        this.asks.set(q, { resolve, reject, timer, to, plugin: id });
        if (!this.net.send(to, msg)) { clearTimeout(timer); this.asks.delete(q); reject(new Error('not connected')); }
      }),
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
      case 'set': {
        if (!p || typeof a.on !== 'boolean') return { ok: false };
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
        return this._call(p, a.op, a.args);
      case 'reload':
        this.start();
        this.push();
        return { ok: true };
      case 'folder':
        if (!this.userDir || !this.services.open) return { ok: false };
        fs.mkdirSync(this.userDir, { recursive: true });
        this.services.open(this.userDir);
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
    delete this.cfg.settings[p.m.id];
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
        source: p.source, on: this.wanted(p), running: !!p.live, ok: p.fit.ok, why: p.fit.why, error: p.error,
        needs: p.m.needs, wants: p.m.wants, granted: p.fit.granted, page: p.m.page, settings: p.m.settings, values, cards,
        devices: [...this.peers.values()].filter((pl) => pl[p.m.id]).length,
      });
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    return { system: this.system, mesh: this.mesh, api: M.API, folder: this.userDir, list };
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
    }));
  }

  // POST /v1/plugins/<id>/<op>: only for a plugin on with 'localApi'.
  api(id, op, body) {
    const p = this.plugins.get(id);
    if (!p || !p.live) return Promise.resolve({ code: 404, body: { error: 'no such plugin on' } });
    if (!p.fit.granted.includes('localApi')) return Promise.resolve({ code: 403, body: { error: 'this plugin doesn’t answer the Local API' } });
    if (!M.OP.test(op || '') || !p.live.handlers.has(op)) return Promise.resolve({ code: 404, body: { error: `no ${op}` } });
    return this._call(p, op, body).then((r) => (r.ok ? { code: 200, body: r.value === undefined ? { ok: true } : r.value } : { code: 500, body: { error: r.error } }));
  }

  // ---- plugins.json ----

  _load() {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(this.dataDir, FILE), 'utf8'));
      const on = {};
      for (const [k, b] of Object.entries((v && v.on) || {})) if (M.ID.test(k) && typeof b === 'boolean') on[k] = b;
      const settings = {};
      for (const [k, s] of Object.entries((v && v.settings) || {})) if (M.ID.test(k) && s && typeof s === 'object') settings[k] = s;
      return { on, settings };
    } catch (_) {
      return { on: {}, settings: {} };
    }
  }

  _save() {
    if (!this.dataDir) return;
    try { fs.writeFileSync(path.join(this.dataDir, FILE), JSON.stringify(this.cfg, null, 2) + '\n', { mode: 0o600 }); } catch (e) { this.log('[plugins] ' + errText(e)); }
  }
}

// The Electron parts every app passes the same way.
function electronServices(getWin) {
  const { dialog, shell, Notification, clipboard } = require('electron');
  const parent = () => { const w = getWin(); return w && !w.isDestroyed() ? w : undefined; };
  return {
    notify: (title, body) => { try { new Notification({ title, body }).show(); } catch (_) { /* none */ } },
    open: (target) => (/^https?:\/\//i.test(target) ? shell.openExternal(target) : path.isAbsolute(target) ? shell.openPath(target) : Promise.resolve('')),
    pick: async () => { const r = await dialog.showOpenDialog(parent(), { properties: ['openFile', 'multiSelections'] }); return r.canceled ? [] : r.filePaths; },
    pickFolder: async () => { const r = await dialog.showOpenDialog(parent(), { properties: ['openDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    clipboard: { read: () => clipboard.readText(), write: (text) => clipboard.writeText(text) },
  };
}

// Everything at once: the host, the window's 'plugin' call, stopping at quit. o: {system, push, hub | link}.
function start(o, getWin) {
  const { app, ipcMain } = require('electron');
  const host = new PluginHost({
    system: o.system,
    version: app.getVersion(),
    bundledDir: path.join(__dirname, 'plugins'),
    userDir: path.join(app.getPath('userData'), 'plugins'),
    dataDir: app.getPath('userData'),
    services: electronServices(getWin),
    push: o.push,
  });
  ipcMain.handle('plugin', (_e, a) => host.act(a));
  app.on('before-quit', () => host.stopAll());
  host.start();
  if (o.hub || o.link) host.attach(o);
  return host;
}

module.exports = { PluginHost, transportOf, electronServices, start };
