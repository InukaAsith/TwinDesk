// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin's script sees, in the script engine: ctx, require() of its own files, timers, console. Called by plugrun.cpp with
// what's native; hear() takes the host's lines (plughost.h has both sides' messages).
#pragma once

namespace td::plug {

inline const char *const kCtx = R"js((native) => {
  'use strict';
  const { say, after, cancel, load, save, bytes, folder, log, exit } = native;
  const OP = /^[a-zA-Z][\w.-]{0,63}$/, MAX_MSG = 256 * 1024;
  const errText = (e) => String((e && e.message) || e || 'failed').slice(0, 300);
  const tell = (m) => say(JSON.stringify(m));
  const told = (e) => (e && e.stack ? `${e}\n${e.stack}` : String(e));

  // ---- what every script has ----
  const timers = new Map();
  let ids = 0;
  const wait = (fn, ms, again, args) => {
    const id = ++ids;
    const go = () => { if (again) timers.set(id, after(go, ms)); else timers.delete(id); fn(...args); };
    ms = Math.min(2147483647, Math.max(again ? 1 : 0, Number(ms) || 0));
    timers.set(id, after(go, ms));
    return id;
  };
  const unwait = (id) => { if (timers.has(id)) { cancel(timers.get(id)); timers.delete(id); } };
  globalThis.setTimeout = (fn, ms, ...a) => wait(fn, ms, false, a);
  globalThis.setInterval = (fn, ms, ...a) => wait(fn, ms, true, a);
  globalThis.clearTimeout = globalThis.clearInterval = unwait;
  const show = (x) => { if (typeof x === 'string') return x; if (x instanceof Error) return told(x); try { return JSON.stringify(x) ?? String(x); } catch (_) { return String(x); } };
  const out = (...a) => log(a.map(show).join(' '));
  globalThis.console = { log: out, info: out, warn: out, error: out, debug: out };

  // ---- the plugin ----
  let here = null; // {id, m, dir, data, system, name, me, language, received, settings, secrets, devices, no}
  let live = null;
  const waits = new Map(); // what the host will answer: q → {resolve, reject}
  let q = 0;
  const ask = (m) => new Promise((resolve, reject) => { waits.set(++q, { resolve, reject }); try { tell({ ...m, q }); } catch (e) { waits.delete(q); reject(e); } });
  const clicks = new Map();

  const safe = (fn, ...args) => {
    try {
      const r = fn(...args);
      if (r && typeof r.catch === 'function') r.catch((e) => log(errText(e)));
      return r;
    } catch (e) { log(told(e)); return undefined; }
  };

  // Its own files: require('./lib/x.js'). There's no Node here, so there are no others.
  const loaded = new Map();
  const at = (from, name) => {
    const parts = from.split('/').slice(0, -1);
    for (const p of name.split('/')) if (p === '..') { if (!parts.length) throw new Error(`${name}: outside the plugin`); parts.pop(); } else if (p && p !== '.') parts.push(p);
    return parts.join('/');
  };
  function get(file) {
    if (loaded.has(file)) return loaded.get(file).exports;
    const module = { exports: {} };
    loaded.set(file, module);
    try {
      if (file.endsWith('.json')) module.exports = JSON.parse(load(file, false));
      else load(file, true).call(module.exports, module.exports, (name) => {
        if (typeof name !== 'string' || !name.startsWith('.')) throw new Error(`there’s no “${name}” for plugins`);
        const to = at(file, name);
        return get(/\.(js|json)$/.test(to) ? to : to + '.js');
      }, module);
    } catch (e) { loaded.delete(file); throw e; }
    return module.exports;
  }
)js" R"js(
  function context(l) {
    const { m, id } = here;
    const gone = () => live !== l;
    const can = (c) => m.needs.includes(c) || m.wants.includes(c);
    const timer = (min, once) => (ms, fn) => {
      if (gone()) return () => {};
      const t = wait(() => { if (once) l.timers.delete(t); safe(fn); }, Math.max(min, Number(ms) || 0), !once, []);
      l.timers.add(t);
      return () => { unwait(t); l.timers.delete(t); };
    };
    const own = m.contributes || {};
    // What it draws in TwinDesk's window: only the places its manifest names.
    const ui = (kind, list) => (what, fn) => {
      if (typeof fn !== 'function' || !(own[list] || []).some((x) => x.id === what)) return log(`contributes has no ${kind} "${what}"`);
      l.pages.set(`${kind}:${what}`, fn);
      tell({ t: 'draws', k: `${kind}:${what}` });
    };
    const refresh = () => { if (!gone()) tell({ t: 'changed' }); };
    const ctx = {
      id, version: m.version, dir: here.dir, can,
      system: { ...here.system, name: () => here.name || '', id: () => here.me || '', language: () => here.language || 'en' },
      log: out,
      dataDir: () => { folder(here.data); return here.data; },
      settings: () => ({ ...here.settings }),
      save: (partial) => {
        if (gone() || !partial || typeof partial !== 'object') return false;
        here.settings = JSON.parse(save(JSON.stringify(partial), JSON.stringify(here.settings)));
        tell({ t: 'save', v: here.settings });
        for (const fn of l.onSettings) safe(fn, ctx.settings());
        return true;
      },
      onSettings: (fn) => l.onSettings.push(fn),
      // A password, a token, a session: kept sealed by the system's keychain, never shown to a window.
      secret: { get: (key) => here.secrets[String(key)] || '', set: (key, text) => { const v = text ? String(text) : ''; here.secrets[String(key)] = v; tell({ t: 'secret', k: String(key), v }); } },
      handle: (op, fn) => { if (OP.test(op) && typeof fn === 'function') { l.ops.set(op, fn); tell({ t: 'op', op }); } },
      page: (fn) => { l.pages.set('', fn); tell({ t: 'draws', k: '' }); },
      ui: { page: ui('page', 'pages'), card: ui('card', 'cards'), general: ui('general', 'general'), refresh },
      state: (fn) => { l.state = fn; },
      refresh,
      every: timer(250, false),
      after: timer(0, true),
      onStop: (fn) => { if (gone()) safe(fn); else l.stops.push(fn); },
      deviceName: (dev) => (here.devices.find((d) => d.id === dev) || { name: '' }).name,
    };
    const on = (c) => can(c) && here.gives.includes(c);
    if (on('notify')) {
      ctx.notify = (title, body, click) => {
        const n = typeof click === 'function' ? ++q : 0;
        if (n) { clicks.set(n, click); if (clicks.size > 50) clicks.delete(clicks.keys().next().value); }
        tell({ t: 'do', do: 'notify', title: String(title || m.name).slice(0, 100), body: String(body || '').slice(0, 300), n });
      };
      ctx.openPage = () => tell({ t: 'do', do: 'openPage' });
    }
    if (on('open')) ctx.open = (target) => ask({ t: 'do', do: 'open', target: String(target || '') });
    if (on('files')) {
      ctx.pickFiles = (o) => ask({ t: 'do', do: 'pick', folders: !!o && o.folders === true });
      ctx.receivedFolder = () => here.received || '';
    }
    if (on('clipboard')) ctx.clipboard = { read: () => ask({ t: 'do', do: 'clipRead' }), write: (t) => tell({ t: 'do', do: 'clipWrite', text: String(t || '') }) };
    if (can('devices')) ctx.devices = { list: () => here.devices.map(({ id, name, os }) => ({ id, name, os })) };
    if (can('peer')) {
      const has = (dev) => here.devices.some((d) => d.id === dev && d.has);
      const check = (op, d) => {
        if (!OP.test(op || '')) throw new Error(`op: ${op}`);
        const msg = { t: 'plugin', p: id, op, d: d === undefined ? null : d };
        if (bytes(JSON.stringify(msg)) > MAX_MSG) throw new Error('message too large');
        return msg.d;
      };
      ctx.peer = {
        devices: () => here.devices.map((d) => ({ ...d })),
        send: (to, op, d) => {
          if (gone()) return 0;
          d = check(op, d);
          const list = here.devices.filter((x) => x.has && (to === '*' || x.id === to)).map((x) => x.id);
          if (list.length) tell({ t: 'send', to: list, op, d });
          return list.length;
        },
        ask: (to, op, d, ms = 10000) => new Promise((resolve, reject) => {
          if (gone() || !has(to)) return reject(new Error('not on there'));
          ask({ t: 'ask', to, op, d: check(op, d), ms: Math.min(120000, Math.max(500, Number(ms) || 10000)) }).then(resolve, reject);
        }),
        on: (op, fn) => { if (OP.test(op) && typeof fn === 'function') { l.peerOps.set(op, fn); tell({ t: 'takes', op }); } },
        onChange: (fn) => l.onPeers.push(fn),
        // Whether that computer may use it here, and when that ends: let go of what it was doing.
        allowed: (dev) => typeof dev === 'string' && !here.no.includes(dev),
        onRevoke: (fn) => { if (typeof fn === 'function') l.onRevoke.push(fn); },
      };
    }
    return ctx;
  }

  function answer(q, p) {
    Promise.resolve().then(p).then((v) => {
      let t;
      try { t = JSON.stringify({ t: 'a', q, v: v === undefined ? null : v }); } catch (_) { t = JSON.stringify({ t: 'a', q, v: null, odd: true }); }
      say(t);
    }, (e) => tell({ t: 'a', q, e: errText(e) }));
  }
)js" R"js(
  function start(m) {
    here = m;
    const l = { timers: new Set(), ops: new Map(), peerOps: new Map(), onPeers: [], onSettings: [], onRevoke: [], pages: new Map(), state: null, stops: [], starting: null };
    live = l;
    const keep = (x) => {
      if (!x || typeof x.dispose !== 'function') return;
      if (live === l) l.stops.push(() => x.dispose()); else safe(() => x.dispose());
    };
    try {
      const mod = get(here.m.main);
      if (!mod || typeof mod.activate !== 'function') throw new Error(`${here.m.main} doesn’t export activate(ctx)`);
      const ret = mod.activate(context(l));
      if (ret && typeof ret.then === 'function') l.starting = ret.then((x) => { keep(x); if (live === l) tell({ t: 'changed' }); }, (e) => { if (live === l) tell({ t: 'failed', e: errText(e), why: told(e) }); });
      else keep(ret);
      tell({ t: 'on' });
    } catch (e) { tell({ t: 'failed', e: errText(e), why: told(e) }); }
  }

  // Off: nothing of it stays. What it still has to do may take two seconds.
  function stop() {
    const l = live;
    if (!l) return exit();
    live = null;
    for (const t of l.timers) unwait(t);
    const ends = l.stops.reverse().map((fn) => safe(fn));
    after(exit, 2000);
    Promise.allSettled([l.starting, ...ends]).then(() => after(exit, 0));
  }

  const HEAR = {
    start,
    stop,
    a: (m) => { const w = waits.get(m.q); if (!w) return; waits.delete(m.q); if (typeof m.e === 'string') w.reject(new Error(m.e)); else w.resolve(m.v === undefined ? null : m.v); },
    is: ({ t, changed, ...x }) => { Object.assign(here, x); if (live && changed) for (const fn of live.onPeers) safe(fn); },
    settings: (m) => { here.settings = m.v; if (live) for (const fn of live.onSettings) safe(fn, { ...m.v }); },
    revoked: (m) => { if (live) for (const fn of live.onRevoke) safe(fn, m.dev); },
    call: (m) => answer(m.q, () => live.ops.get(m.op)(m.args)),
    peer: (m) => {
      const fn = live && live.peerOps.get(m.op);
      if (!fn) return m.q === undefined ? undefined : tell({ t: 'a', q: m.q, e: 'not on there' });
      if (m.q === undefined) Promise.resolve().then(() => fn(m.d, m.from)).catch((e) => log(errText(e)));
      else answer(m.q, () => fn(m.d, m.from));
    },
    draw: (m) => { const fn = live && live.pages.get(m.k); answer(m.q, () => (fn ? safe(fn) : null)); },
    state: (m) => answer(m.q, () => (live && live.state ? safe(live.state) : null)),
    click: (m) => { const fn = clicks.get(m.n); clicks.delete(m.n); if (fn && live) safe(fn); },
  };
  return (line) => { const m = JSON.parse(line), fn = HEAR[m.t]; if (fn) fn(m); };
})js";

} // namespace td::plug
