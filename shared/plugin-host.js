// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Runs the plugins that are on (docs/plugins.md): loads each one's main.js, gives it a ctx with what its manifest
// asked for, and carries its messages to the same plugin on the other computers, through the session (link) or
// the mesh (hub). Required by shared/plugins-app.js only when a plugin is on: nobody else pays for it.
// The design and the messages are icariantk's (#497), cut down to what store plugins use.
// Files for the same plugin there (peer.sendFile, onFile) are shared/plugin-peer-files.js, loaded when a plugin first uses
// them, and go only to a TwinDesk that says it takes them (`fl` in its plugin.hi).
//
//   new PluginHost({system, version, dir, dataDir, services, store, push, log})
//     dir      <userData>/plugins: one folder per plugin
//     store    {settings(id), saveSettings(id, values), secret(id, key), saveSecret(id, key, text),
//               access(id) → {device id: {how: 'hour' | 'no', until, name}}, saveAccess(id, those),
//               grants(id) → {capability: {how: 'always' | 'hour' | 'no', until}}, saveGrants(id, those)}
//     services.v2(cap, h)  builds what a newer capability gives (shared/plugin-services.js), only for a plugin that asked:
//                          h = {id, m, dir, safe(fn, …args), onStop(fn), alive(), call(op, args), net()}
//                          For a capability the person allows first (CAPS' ask): guard(cap, {why, all}), allowed(cap), onAllowed(cap, fn)
//     services.ask(id, name, cap, {why, all, signal}) TwinDesk's own question → 'once' | 'hour' | 'always' | 'deny'
//     services.stopped(id) it's off
//     push(id)             something of that plugin (or, with no id, of any) changed
//   attach({hub} | {link}), run(id) → {ok, error}, stop(id), stopAll(), call(id, op, args), view(id), surface(id, kind, what)
//   allow(id, device id, 'always' | 'hour' | 'no'): whether the same plugin on that computer gets through to this one.
//     Every computer does until the person here says otherwise; only what they changed is kept.
//   grant(id, capability, 'ask' | 'hour' | 'always' | 'no'): the person's answer for one it has to ask for. 'ask' until they say more.
'use strict';

const fs = require('fs');
const path = require('path');
const M = require('./plugin-model.js');

const ASK_MS = 10000;
const ASK_MAX_MS = 120000;
const MIN_EVERY_MS = 250;
const HOUR_MS = 60 * 60 * 1000;
const QUIET_MS = 30 * 1000; // after a no, before it may ask again
const COMPUTERS = ['mac', 'win', 'linux'];

const inside = (dir, p) => { const r = path.relative(dir, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
// The capabilities services.v2() builds, and their names in ctx.
const V2 = { actions: 'actions', events: 'events', phone: 'phone', control: 'control', confirm: 'confirm', shortcuts: 'shortcuts', window: 'window', phonewindow: 'phoneWindow', crossing: 'crossing', flick: 'flick', computer: 'computer', screen: 'screen', input: 'input' };
const errText = (e) => String((e && e.message) || e || 'failed').slice(0, 300);

// The session or the mesh, seen the same way: who's connected, send to one, hear a type.
function transportOf(o) {
  if (o.hub) {
    const { hub } = o;
    const peers = () => (hub.peers ? hub.peers() || [] : []);
    return {
      mesh: true,
      ids: () => (hub.bus.connectedIds ? hub.bus.connectedIds() : []),
      send: (id, m) => hub.bus.send(id, m) !== false,
      on: (type, fn) => hub.bus.on(type, (m, from) => fn(m, from)),
      onUp: (fn) => hub.bus.onPeer('welcome', (id) => fn(id)),
      onDown: (fn) => hub.bus.onPeer('closed', (id) => fn(id)),
      info: (id) => { const d = peers().find((x) => x.id === id); return { name: (d && d.name) || '', os: (d && d.os) || '' }; },
      ble: (id) => { const x = hub.sessions && hub.sessions.get(id); return !!x && x.transport === 'ble'; },
    };
  }
  const { link } = o;
  const cur = () => { const c = link.current; return c && c.deviceId ? c : null; };
  let last = cur() ? cur().deviceId : ''; // link.current is gone by 'closed'
  const ups = [], downs = [];
  link.on('welcome', () => { const c = cur(); if (!c) return; last = c.deviceId; for (const fn of ups) fn(last); });
  link.on('closed', () => { const id = last; last = ''; if (id) for (const fn of downs) fn(id); });
  return {
    ids: () => (cur() ? [cur().deviceId] : []),
    send: (id, m) => { const c = cur(); return !!c && c.deviceId === id && link.send(m) !== false; },
    on: (type, fn) => link.on(type, (m) => { const c = cur(); if (c) fn(m, c.deviceId); }),
    onUp: (fn) => ups.push(fn),
    onDown: (fn) => downs.push(fn),
    info: (id) => { const c = cur(); return c && c.deviceId === id ? { name: c.name || '', os: c.os || '' } : { name: '', os: '' }; },
    ble: () => { const c = cur(); return !!c && (c.transport === 'ble' || String(c.address || '').startsWith('ble:')); },
  };
}

// Off means its code is out of memory, so an update or a reinstall loads afresh.
function unload(dir) {
  let real = dir; // Node names a module by its real path: the settings folder may be behind a link
  try { real = fs.realpathSync(dir); } catch { /* removed already */ }
  const mine = Object.keys(require.cache).filter((f) => inside(dir, f) || inside(real, f));
  const gone = new Set(mine.map((f) => require.cache[f]));
  for (const f of mine) delete require.cache[f];
  if (gone.size && module.children) module.children = module.children.filter((c) => !gone.has(c));
}

class PluginHost {
  constructor({ system, version, dir, dataDir, services = {}, store, push = () => {}, log = console.log }) {
    Object.assign(this, { system, version, dir, dataDir, services, store, push, log });
    this.live = new Map(); // id → the running plugin
    this.errors = new Map(); // id → why it stopped
    this.peers = new Map(); // device id → {plugin id: version}
    this.takers = new Set(); // the devices whose TwinDesk takes files for plugins
    this.moving = null; // files between computers, once a plugin uses them
    this.phones = null; // plugins' pages on phones (plugin-phone.js), once a plugin has one
    this.asks = new Map();
    this.seq = 0;
    this.net = null;
    this.web = null; // TwinDesk Web's devices (shared/web/pluginnet.js): for the phones' pages only
  }

  attach(o) {
    if (this.net) return;
    this.mesh = !!o.hub;
    this.net = transportOf(o);
    this.net.on(M.T.HI, (m, from) => this._hi(m, from));
    this.net.on(M.T.MSG, (m, from) => this._msg(m, from));
    this.net.on(M.T.PHONE, (m, from) => { if (this.phones) this.phones.message(m, from); });
    this.net.onUp((id) => { this._sayHi(id); if (this.phones) this.phones.tell(id); this._changed(); });
    this.net.onDown((id) => {
      this.peers.delete(id);
      this.takers.delete(id);
      if (this.moving) this.moving.gone(id);
      if (this.phones) this.phones.gone(id);
      for (const [q, a] of this.asks) if (a.to === id) { this.asks.delete(q); clearTimeout(a.timer); a.reject(new Error('disconnected')); }
      this._changed();
    });
    this._sayHi();
    if (this.phones) this.phones.tell();
  }

  // TwinDesk Web's devices, for plugins' pages on phones.
  attachWeb(web) {
    this.web = web;
    web.message = (m, from) => { if (this.phones) this.phones.message(m, from); };
    web.up = (id) => { if (this.phones) this.phones.tell(id); this._changed(); };
    web.down = (id) => { if (this.phones) this.phones.gone(id); this._changed(); };
    web.file = (id, dev, name) => (this.phones ? this.phones.file(id, dev, name) : null);
    if (this.phones) this.phones.tell();
  }

  // Everyone a phone page may be on: the session's or the mesh's devices, and the web ones.
  _everyone() {
    const { net, web } = this;
    if (!web || !net) return net || web;
    const of = (id) => (web.ids().includes(id) ? web : net);
    return { ids: () => [...net.ids(), ...web.ids()], info: (id) => of(id).info(id), ble: (id) => of(id).ble(id), send: (id, m) => of(id).send(id, m) };
  }

  // ---- running ----

  run(id) {
    this.stop(id);
    this.errors.delete(id);
    const dir = path.join(this.dir, id);
    let live = null;
    try {
      const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dir, 'twindesk-plugin.json'), 'utf8')));
      if (!r.ok) throw new Error(r.why);
      if (r.m.id !== id) throw new Error('its folder and its id differ');
      const fit = M.fit(r.m, this.system, this.version);
      if (!fit.ok) throw new Error(fit.why);
      const file = path.resolve(dir, r.m.main);
      live = { m: r.m, dir, stops: [], timers: new Set(), ops: new Map(), peerOps: new Map(), onPeers: [], onSettings: [], onState: new Set(), page: null, state: null, stream: null, ui: new Map(), onRevoke: [], refused: new Set(), ends: null, guards: new Map() };
      this.live.set(id, live);
      this._ends(live);
      for (const cap of this._asks(live)) this._guardEnds(live, cap);
      const mod = require(file);
      if (!mod || typeof mod.activate !== 'function') throw new Error(`${r.m.main} doesn’t export activate(ctx)`);
      const ret = mod.activate(this._ctx(live));
      const keep = (x) => {
        if (!x || typeof x.dispose !== 'function') return;
        if (this.live.get(id) === live) live.stops.push(() => x.dispose()); else this._safe(live, () => x.dispose());
      };
      if (ret && typeof ret.then === 'function') ret.then((x) => { keep(x); this.push(id); }, (e) => { if (this.live.get(id) === live) this._fail(id, e); });
      else keep(ret);
      this.log(`[plugins] ${id} ${r.m.version} on`);
      this._sayHi();
      if (r.m.phone) this.phones.tell();
      return { ok: true };
    } catch (e) {
      this._fail(id, e);
      return { ok: false, error: errText(e) };
    }
  }

  _fail(id, e) {
    this.log(`[plugins] ${id}: ${(e && e.stack) || e}`);
    this.stop(id);
    this.errors.set(id, errText(e));
    this.push(id);
  }

  stop(id) {
    const live = this.live.get(id);
    if (!live) return;
    this.live.delete(id);
    live.off = true;
    if (this.moving) this.moving.stopped(id);
    if (this.phones) this.phones.stopped(id);
    for (const t of live.timers) { clearTimeout(t); clearInterval(t); }
    clearTimeout(live.ends);
    for (const g of live.guards.values()) { clearTimeout(g.timer); if (g.abort) g.abort.abort(); }
    for (const fn of live.stops.reverse()) this._safe(live, fn);
    for (const [q, a] of this.asks) if (a.plugin === id) { this.asks.delete(q); clearTimeout(a.timer); a.reject(new Error('plugin stopped')); }
    if (this.services.stopped) this._safe(live, this.services.stopped, id); // its windows
    unload(live.dir);
    this._sayHi();
    this.log(`[plugins] ${id} off`);
  }

  stopAll() { for (const id of [...this.live.keys()]) this.stop(id); }

  _safe(live, fn, ...args) {
    try {
      const r = fn(...args);
      if (r && typeof r.catch === 'function') r.catch((e) => this.log(`[plugins] ${live.m.id}: ${errText(e)}`));
      return r;
    } catch (e) { this.log(`[plugins] ${live.m.id}: ${(e && e.stack) || e}`); return undefined; }
  }

  _ctx(live) {
    const { m } = live;
    const id = m.id;
    const s = this.services;
    const can = (c) => m.needs.includes(c) || m.wants.includes(c);
    // Turned off while it was still starting (an async activate): what it asks for after that isn't kept.
    const gone = () => this.live.get(id) !== live;
    const timer = (set, clear, min, once) => (ms, fn) => {
      if (gone()) return () => {};
      const t = set(() => { if (once) live.timers.delete(t); this._safe(live, fn); }, Math.max(min, Number(ms) || 0));
      live.timers.add(t);
      return () => { clear(t); live.timers.delete(t); };
    };
    const state = () => { if (live.state) for (const fn of live.onState) this._safe(live, fn, this.stateOf(id)); this.push(id); };
    const own = m.contributes || {};
    // What it draws in TwinDesk's window: only the places its manifest names.
    const ui = (kind, list) => (what, fn) => {
      if (typeof fn !== 'function' || !(own[list] || []).some((x) => x.id === what)) return this.log(`[plugins] ${id}: contributes has no ${kind} "${what}"`);
      live.ui.set(`${kind}:${what}`, fn);
      this.push(id);
    };
    const ctx = {
      id, version: m.version, dir: live.dir, can,
      system: { os: this.system, arch: process.arch, mesh: !!this.mesh, version: this.version, api: M.API, name: () => (s.name ? s.name() : ''), id: () => (s.id ? s.id() : ''), language: () => (s.language ? s.language() : 'en') },
      log: (...a) => this.log(`[plugin ${id}]`, ...a),
      dataDir: () => { const d = path.join(this.dataDir, id); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; },
      settings: () => M.settings(m, this.store.settings(id)),
      save: (partial) => this.setSettings(id, partial),
      onSettings: (fn) => live.onSettings.push(fn),
      // A password, a token, a session: kept sealed by the system's keychain, never shown to a window.
      secret: { get: (key) => this.store.secret(id, String(key)), set: (key, text) => this.store.saveSecret(id, String(key), text ? String(text) : '') },
      handle: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') live.ops.set(op, fn); },
      page: (fn) => { live.page = fn; },
      ui: { page: ui('page', 'pages'), card: ui('card', 'cards'), general: ui('general', 'general'), refresh: state },
      state: (fn) => { live.state = fn; },
      // Bytes for its own pages, as they ask for them: td-stream://<id>/<what> (shared/plugin-stream.js).
      stream: (fn) => { live.stream = typeof fn === 'function' ? fn : null; },
      refresh: state,
      every: timer(setInterval, clearInterval, MIN_EVERY_MS, false),
      after: timer(setTimeout, clearTimeout, 0, true),
      onStop: (fn) => { if (gone()) this._safe(live, fn); else live.stops.push(fn); },
      deviceName: (dev) => (this.net ? this.net.info(dev).name : ''),
    };
    if (can('notify') && s.notify) ctx.notify = (title, body, onClick) => s.notify(String(title || m.name).slice(0, 100), String(body || '').slice(0, 300), onClick);
    if (can('notify') && s.openPage) ctx.openPage = () => s.openPage(id);
    if (can('open') && s.open) ctx.open = (target) => s.open(String(target || ''));
    if (can('files') && s.pick) ctx.pickFiles = (o) => s.pick({ folders: !!o && o.folders === true });
    if (can('files') && s.received) ctx.receivedFolder = () => s.received();
    if (can('clipboard') && s.clipboard) ctx.clipboard = s.clipboard;
    if (can('devices')) ctx.devices = { list: () => (this.net ? this.net.ids().map((d) => ({ id: d, ...this.net.info(d) })) : []) };
    if (can('peer')) ctx.peer = this._peer(live);
    if (m.phone) ctx.phonePage = this._phones().api(id, live);
    if (s.v2) {
      const h = {
        id, m, dir: live.dir, net: () => this.net, alive: () => this.live.get(id) === live,
        // Its scene for flicked files, for the phones as well; one with a page of its own for them says what they draw.
        drawn: (s) => { if (!m.phone && (s || this.phones)) this._phones().drawn(id, live, s); },
        call: (op, args) => this.call(id, op, args),
        safe: (fn, ...args) => (this.live.get(id) === live ? this._safe(live, fn, ...args) : undefined),
        onStop: (fn) => { if (this.live.get(id) === live) live.stops.push(fn); else fn(); },
        guard: (cap, q) => this._guard(live, cap, q),
        allowed: (cap) => this._granted(id, cap),
        onAllowed: (cap, fn) => { if (typeof fn !== 'function') return () => {}; const g = this._guardOf(live, cap); g.fns.add(fn); return () => g.fns.delete(fn); },
      };
      for (const [cap, name] of Object.entries(V2)) {
        if (!can(cap)) continue;
        try { const x = s.v2(cap, h); if (x) ctx[name] = x; } catch (e) { this.log(`[plugins] ${id}: ${cap}: ${(e && e.stack) || e}`); }
      }
    }
    return ctx;
  }

  // ---- the same plugin on the other computers ----

  _peer(live) {
    const id = live.m.id;
    const has = (dev) => !!(this.peers.get(dev) || {})[id];
    const on = () => this.net && this.live.get(id) === live;
    const files = () => (live.carry ||= this._files().api(id, live));
    const envelope = (op, d) => {
      if (!M.OP.test(op || '')) throw new Error(`op: ${op}`);
      const msg = { t: M.T.MSG, p: id, op, d: d === undefined ? null : d };
      if (!this._fits(msg)) throw new Error('message too large');
      return msg;
    };
    return {
      devices: () => (this.net ? this.net.ids() : []).map((dev) => ({ id: dev, ...this.net.info(dev), has: has(dev), files: has(dev) && this.takers.has(dev), version: (this.peers.get(dev) || {})[id] || '' })),
      send: (to, op, d) => {
        if (!on()) return 0;
        const msg = envelope(op, d);
        return (to === '*' ? this.net.ids() : [to]).filter((dev) => has(dev) && this.net.send(dev, msg)).length;
      },
      ask: (to, op, d, ms = ASK_MS) => new Promise((resolve, reject) => {
        if (!on() || !has(to)) return reject(new Error('not on there'));
        const q = ++this.seq;
        const msg = { ...envelope(op, d), q };
        const timer = setTimeout(() => { this.asks.delete(q); reject(new Error('no answer')); }, Math.min(ASK_MAX_MS, Math.max(500, Number(ms) || ASK_MS)));
        this.asks.set(q, { resolve, reject, timer, to, plugin: id });
        if (!this.net.send(to, msg)) { clearTimeout(timer); this.asks.delete(q); reject(new Error('not connected')); }
      }),
      on: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') live.peerOps.set(op, fn); },
      // Files of up to 4 GB, from disk to disk.
      sendFile: async (...a) => { if (this.live.get(id) !== live) throw new Error('plugin stopped'); return files().sendFile(...a); },
      onFile: (...a) => { if (this.live.get(id) === live) files().onFile(...a); },
      onChange: (fn) => live.onPeers.push(fn),
      // Whether that computer may use it here, and when that ends: let go of what it was doing.
      allowed: (dev) => this._mayUse(id, dev),
      onRevoke: (fn) => { if (typeof fn === 'function') live.onRevoke.push(fn); },
    };
  }

  _files() {
    if (!this.moving) {
      const { PeerFiles } = require('./plugin-peer-files.js');
      this.moving = new PeerFiles({
        send: (dev, m) => !!this.net && this.net.send(dev, m),
        can: (dev, id) => this.takers.has(dev) && !!(this.peers.get(dev) || {})[id],
        may: (id, dev) => this._mayUse(id, dev),
        takes: (id, op) => { const l = this.live.get(id); return l && ((l.files && l.files.get(op)) || null); },
        refused: (id, dev) => this._refused(this.live.get(id), dev),
        ble: (dev) => !!this.net && this.net.ble(dev),
        dir: (id) => path.join(this.dataDir, id),
        fits: (d) => this._fits({ d }),
      });
    }
    return this.moving;
  }

  _phones() {
    if (!this.phones) {
      const { PluginPhone } = require('./plugin-phone.js');
      this.phones = new PluginPhone({ net: () => this._everyone(), log: this.log, may: (id, dev) => this._mayUse(id, dev), refused: (l, dev) => this._refused(l, dev), fits: (m) => this._fits(m), safe: (l, fn, ...a) => this._safe(l, fn, ...a) });
    }
    return this.phones;
  }

  // In the log, once.
  _refused(l, from) {
    if (l.refused.has(from)) return;
    l.refused.add(from);
    this.log(`[plugins] ${l.m.id}: ${from} isn’t allowed to use it here`);
  }

  // ---- which computers may use it here ----

  _peers(l) { return l.m.needs.includes('peer') || l.m.wants.includes('peer'); }
  _talks(l) { return this._peers(l) || !!l.m.phone; }

  _access(id) { return (this.store.access && this.store.access(id)) || {}; }

  // An hour that would end later than in an hour (the clock was set back) is over.
  _mayUse(id, dev) {
    if (typeof dev !== 'string') return false;
    const all = this._access(id);
    if (!Object.hasOwn(all, dev)) return true;
    const { how, until } = all[dev], now = Date.now();
    return how === 'hour' && until > now && until <= now + HOUR_MS;
  }

  allow(id, dev, how) {
    const live = this.live.get(id);
    if (!live || !this._talks(live) || typeof dev !== 'string' || !['always', 'hour', 'no'].includes(how)) return false;
    const all = { ...this._access(id) };
    const known = Object.hasOwn(all, dev);
    const here = this._everyone();
    if (!known && !(here && here.ids().includes(dev))) return false;
    const had = this._mayUse(id, dev);
    if (how === 'always') delete all[dev];
    else all[dev] = { how, until: how === 'hour' ? Date.now() + HOUR_MS : 0, name: String((here && here.info(dev).name) || (known && all[dev].name) || '').slice(0, 100) };
    this.store.saveAccess(id, all);
    this.log(`[plugins] ${id}: ${dev} ${{ always: 'allowed', hour: 'allowed for an hour', no: 'not allowed' }[how]}`);
    live.refused.delete(dev);
    if (had && how === 'no') this._revoked(live, dev);
    if (this.phones) this.phones.tell();
    this._ends(live);
    this.push();
    return true;
  }

  _revoked(live, dev) {
    if (this.moving) this.moving.revoked(live.m.id, dev);
    if (this.phones) this.phones.revoked(live.m.id, dev);
    for (const fn of live.onRevoke) this._safe(live, fn, dev);
  }

  // The next hour to end: the plugin hears it then, not at that computer's next question.
  _ends(live) {
    const id = live.m.id;
    clearTimeout(live.ends);
    const hours = Object.entries(this._access(id)).filter(([dev, a]) => a.how === 'hour' && this._mayUse(id, dev));
    if (!hours.length) return;
    live.ends = setTimeout(() => {
      if (this.live.get(id) !== live) return;
      const over = hours.map(([dev]) => dev).filter((dev) => !this._mayUse(id, dev));
      for (const dev of over) this._revoked(live, dev);
      this._ends(live);
      if (over.length) this.push();
    }, Math.max(50, Math.min(...hours.map(([, a]) => a.until)) - Date.now() + 5));
    if (live.ends.unref) live.ends.unref();
  }

  // ---- what the person allows first (CAPS' ask) ----

  _asks(l) { return [...l.m.needs, ...l.m.wants].filter((c) => M.CAPS[c].ask); }

  _guardOf(live, cap) {
    let g = live.guards.get(cap);
    if (!g) live.guards.set(cap, g = { fns: new Set(), asking: null, abort: null, quiet: 0, used: 0, timer: null });
    return g;
  }

  // 'ask' | 'hour' | 'always' | 'no'. An hour that is over, or would end later than in an hour, is 'ask' again.
  _granted(id, cap) {
    const all = (this.store.grants && this.store.grants(id)) || {};
    if (!Object.hasOwn(all, cap)) return 'ask';
    const { how, until } = all[cap], now = Date.now();
    return how === 'hour' && !(until > now && until <= now + HOUR_MS) ? 'ask' : how;
  }

  // Resolves once the person allows it, now or before; throws 'not allowed'. check() throws if it was taken back since.
  async _guard(live, cap, { why, all } = {}) {
    const { id, name } = live.m;
    const g = this._guardOf(live, cap);
    const no = () => { throw new Error('not allowed'); };
    const on = () => this.live.get(id) === live;
    const standing = () => ['always', 'hour'].includes(this._granted(id, cap));
    const pass = (once) => ({ asked: once, check: () => { if (!on() || !(standing() || (once && this._granted(id, cap) === 'ask'))) no(); }, used: () => { g.used = Date.now(); this.push(); } });
    if (!on() || !this._asks(live).includes(cap) || this._granted(id, cap) === 'no') no();
    if (standing()) return pass(false);
    if (g.asking) { // one question at a time: a yes to it for longer is for this one too
      await g.asking;
      if (!on() || !standing()) no();
      return { ...pass(false), asked: true };
    }
    if (!this.services.ask || Date.now() < g.quiet) no();
    g.abort = new AbortController();
    g.asking = Promise.resolve(this.services.ask(id, name, cap, { why: typeof why === 'string' ? why : '', all: all === true, signal: g.abort.signal })).catch(() => 'deny').then((how) => {
      g.asking = g.abort = null;
      if (!on() || this._granted(id, cap) !== 'ask') return ''; // stopped, or answered in the Plugins window meanwhile
      this.log(`[plugins] ${id}: ${cap} ${{ once: 'allowed once', hour: 'allowed for an hour', always: 'allowed' }[how] || 'not allowed'}`);
      if (how === 'hour' || how === 'always') this._grant(live, cap, how);
      else if (how !== 'once') g.quiet = Date.now() + QUIET_MS;
      return how;
    });
    const how = await g.asking;
    if (!on() || !(standing() || how === 'once')) no();
    return { ...pass(how === 'once'), asked: true };
  }

  _grant(live, cap, how) {
    const id = live.m.id;
    const all = { ...((this.store.grants && this.store.grants(id)) || {}) };
    if (how === 'ask') delete all[cap]; else all[cap] = { how, until: how === 'hour' ? Date.now() + HOUR_MS : 0 };
    this.store.saveGrants(id, all);
    const g = this._guardOf(live, cap);
    g.quiet = 0;
    this._guardEnds(live, cap);
    for (const fn of [...g.fns]) this._safe(live, fn, how);
    this.push();
  }

  // The person's choice in the Plugins window. A question that is open goes with it.
  grant(id, cap, how) {
    const live = this.live.get(id);
    if (!live || !this._asks(live).includes(cap) || !['ask', 'hour', 'always', 'no'].includes(how)) return false;
    this.log(`[plugins] ${id}: ${cap} ${{ ask: 'asks each time', hour: 'allowed for an hour', always: 'allowed', no: 'not allowed' }[how]}`);
    this._grant(live, cap, how);
    const g = this._guardOf(live, cap);
    if (g.abort && how !== 'ask') g.abort.abort();
    return true;
  }

  // The plugin hears its hour end.
  _guardEnds(live, cap) {
    const id = live.m.id, g = this._guardOf(live, cap);
    clearTimeout(g.timer);
    g.timer = null;
    if (this._granted(id, cap) !== 'hour') return;
    g.timer = setTimeout(() => {
      if (this.live.get(id) !== live) return;
      if (this._granted(id, cap) === 'hour') return this._guardEnds(live, cap);
      for (const fn of [...g.fns]) this._safe(live, fn, 'ask');
      this.push();
    }, Math.max(50, this.store.grants(id)[cap].until - Date.now() + 5));
    if (g.timer.unref) g.timer.unref();
  }

  _grants(live) {
    const id = live.m.id;
    return this._asks(live).map((cap) => { const how = this._granted(id, cap); return { cap, how, until: how === 'hour' ? this.store.grants(id)[cap].until : 0, used: this._guardOf(live, cap).used }; });
  }

  // The window's list: the computers connected now, and those with a choice of their own that aren't.
  _devices(live) {
    if (!this._talks(live)) return null;
    const id = live.m.id, all = this._access(id);
    const net = this._everyone();
    const here = (net ? net.ids() : []).map((dev) => ({ dev, ...net.info(dev) })).filter((d) => (this._peers(live) && (!d.os || COMPUTERS.includes(d.os))) || (live.m.phone && (d.os === 'android' || d.os === 'ios' || d.os === 'web')));
    const away = Object.keys(all).filter((dev) => !here.some((d) => d.dev === dev)).map((dev) => ({ dev, name: all[dev].name, away: true }));
    return [...here, ...away].map((d) => {
      const a = Object.hasOwn(all, d.dev) ? all[d.dev] : null;
      const how = !a ? 'always' : this._mayUse(id, d.dev) ? 'hour' : 'no';
      return { id: d.dev, name: d.name || d.dev, away: !!d.away, how, until: how === 'hour' ? a.until : 0 };
    });
  }

  _fits(m) { try { return Buffer.byteLength(JSON.stringify(m)) <= M.MAX_MSG; } catch (_) { return false; } }

  _sayHi(to) {
    if (!this.net) return;
    const pl = {};
    for (const [id, l] of this.live) if (l.m.needs.includes('peer') || l.m.wants.includes('peer')) pl[id] = l.m.version;
    const key = JSON.stringify(pl);
    if (!to && key === (this.said || '{}')) return; // nothing new: other computers never hear of plugins that don't talk
    if (to && key === '{}') return;
    if (!to) this.said = key;
    for (const id of to ? [to] : this.net.ids()) this.net.send(id, { t: M.T.HI, v: M.API, pl, fl: 1 });
  }

  _hi(m, from) {
    if (!m || !m.pl || typeof m.pl !== 'object' || typeof from !== 'string') return;
    const known = this.peers.has(from);
    const pl = {};
    for (const [id, v] of Object.entries(m.pl).slice(0, 200)) if (M.ID.test(id) && typeof v === 'string') pl[id] = v.slice(0, 40);
    this.peers.set(from, pl);
    if (m.fl === 1) this.takers.add(from); else this.takers.delete(from);
    if (!known) this._sayHi(from); // it may have started its plugins after we said ours
    this._changed();
  }

  _changed() {
    for (const l of this.live.values()) for (const fn of l.onPeers) this._safe(l, fn);
    this.push();
  }

  _msg(m, from) {
    if (!m || typeof m.p !== 'string' || typeof from !== 'string') return;
    if (typeof m.f === 'string') return this._files().message(m, from);
    if (m.r !== undefined) {
      const a = this.asks.get(m.r);
      if (!a || a.to !== from || a.plugin !== m.p) return;
      this.asks.delete(m.r);
      clearTimeout(a.timer);
      if (m.e) a.reject(new Error(String(m.e).slice(0, 300))); else a.resolve(m.d);
      return;
    }
    const l = this.live.get(m.p);
    const answer = (x) => { if (m.q !== undefined && this.net) this.net.send(from, { t: M.T.MSG, p: m.p, r: m.q, ...x }); };
    const fn = l && l.peerOps.get(m.op);
    if (!fn) return answer({ e: 'not on there' });
    if (!this._mayUse(m.p, from)) {
      this._refused(l, from);
      return answer({ e: 'not allowed' });
    }
    Promise.resolve().then(() => fn(m.d, from)).then((d) => {
      if (this.live.get(m.p) !== l || !this._mayUse(m.p, from)) return answer({ e: 'not allowed' }); // taken back meanwhile
      const x = { d: d === undefined ? null : d };
      answer(this._fits(x) ? x : { e: 'answer too large' });
    }, (e) => answer({ e: errText(e) }));
  }

  // ---- its page ----

  setSettings(id, partial) {
    const l = this.live.get(id);
    if (!l || !partial || typeof partial !== 'object') return false;
    const now = M.settings(l.m, this.store.settings(id));
    for (const d of l.m.settings) if (Object.hasOwn(partial, d.key)) now[d.key] = M.value(d, partial[d.key]);
    this.store.saveSettings(id, now);
    for (const fn of l.onSettings) this._safe(l, fn, now);
    this.push(id);
    return true;
  }

  async call(id, op, args) {
    const l = this.live.get(id);
    if (l && op === '@set') return { ok: this.setSettings(id, { [String(args && args.key)]: args && args.value }) };
    const fn = l && l.ops.get(op);
    if (!fn) return { ok: false, error: l ? `no ${op}` : 'off' };
    try { return { ok: true, value: await fn(args && typeof args === 'object' ? args : {}) }; } catch (e) { return { ok: false, error: errText(e) }; }
  }

  // For a window: what can't be sent there (a function, a window's object) is left out, never an error.
  async callFrom(id, op, args) {
    const r = await this.call(id, op, args);
    if (r.ok) try { structuredClone(r.value); } catch (_) { return { ok: true }; }
    return r;
  }

  stateOf(id) {
    const l = this.live.get(id);
    return l && l.state ? this._safe(l, l.state) : null;
  }

  onState(id, fn) {
    const l = this.live.get(id);
    if (!l) return () => {};
    l.onState.add(fn);
    return () => l.onState.delete(fn);
  }

  // One place of it in TwinDesk's window (ctx.ui): kind 'page' | 'card' | 'general'.
  surface(id, kind, what) {
    const l = this.live.get(id);
    const fn = l && l.ui.get(`${kind}:${what}`);
    const x = fn ? this._safe(l, fn) : null;
    const cards = !fn ? [] : kind === 'page' ? M.page(x) : [M.one(x)];
    for (const c of cards) for (const r of [...c.rows, ...(c.list || [])]) if (r.setting) this._settingRow(l, r);
    return { running: !!l, error: this.errors.get(id) || '', cards };
  }

  // A row that is one of its settings, as the control that changes it (call '@set').
  _settingRow(l, r) {
    const d = l.m.settings.find((x) => x.key === r.setting);
    delete r.setting;
    if (!d) return;
    const x = { op: '@set', args: { key: d.key }, value: M.settings(l.m, this.store.settings(l.m.id))[d.key] };
    r.label ||= d.label;
    r.hint ||= d.hint || '';
    if (d.type === 'bool') r.switch = x;
    else if (d.type === 'choice') r.select = { ...x, options: d.options };
    else if (d.type === 'color') r.color = { ...x, options: d.options };
    else r.input = { ...x, value: String(x.value), placeholder: '', max: d.max && d.type === 'text' ? d.max : 40 };
  }

  view(id) {
    const l = this.live.get(id);
    return {
      running: !!l, error: this.errors.get(id) || '',
      cards: l && l.page ? M.page(this._safe(l, l.page)) : [],
      settings: l ? l.m.settings : [], values: l ? M.settings(l.m, this.store.settings(id)) : {},
      devices: l ? this._devices(l) : null, grants: l ? this._grants(l) : [],
    };
  }
}

module.exports = { PluginHost, transportOf, V2 };
