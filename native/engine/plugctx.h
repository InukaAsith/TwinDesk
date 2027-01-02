// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin's script gets from TwinDesk, in the script engine: ctx. Called by plugrun.cpp with what's native and with
// plugnode/boot.inc's, which has require(), timers, console and the names Node's scripts know; hear() takes the host's lines (plughost.h has both sides' messages).
#pragma once

namespace td::plug {

inline const char *const kCtx = R"js((native, node) => {
  'use strict';
  const { say, save, bytes, folder, log } = native;
  const exit = () => { try { node.own.leave(); } finally { native.exit(); } };
  const OP = /^[a-zA-Z][\w.-]{0,63}$/, MAX_MSG = 256 * 1024;
  const errText = (e) => String((e && e.message) || e || 'failed').slice(0, 300);
  const tell = (m) => say(JSON.stringify(m));

  const { say: out, told } = node.own;

  // What goes to a page and comes from one may hold what JSON can't say: bytes, a date, NaN. Written as the pages' own
  // bridge writes them (native/shell/page/bridge.js). What holds none of it goes as it is, not copied.
  const pack = (v, deep = 0) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
    if (typeof v === 'bigint') return { $i: String(v) };
    if (v === null || typeof v !== 'object') return v;
    const b64 = (b) => node.require('/')('buffer').Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64');
    if (ArrayBuffer.isView(v)) return { $b: b64(v) };
    if (v instanceof ArrayBuffer) return { $b: b64(new Uint8Array(v)), a: 1 };
    if (v instanceof Date) return { $d: v.getTime() };
    if (typeof v.toJSON === 'function') return v;
    if (deep > 60) throw new Error('An object could not be cloned.');
    let to = null;
    for (const k of Object.keys(v)) {
      const x = pack(v[k], deep + 1);
      if (x !== v[k]) (to = to || (Array.isArray(v) ? [...v] : { ...v }))[k] = x;
    }
    return to || v;
  };
  const unpack = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (typeof v.$b === 'string') { const b = new Uint8Array(node.require('/')('buffer').Buffer.from(v.$b, 'base64')); return v.a ? b.buffer : b; }
    if (v.$u === 1) return undefined;
    if (typeof v.$n === 'string') return Number(v.$n);
    if (typeof v.$d === 'number') return new Date(v.$d);
    if (typeof v.$i === 'string') return BigInt(v.$i);
    for (const k of Object.keys(v)) v[k] = unpack(v[k]);
    return v;
  };

  // ---- the plugin ----
  let here = null; // {id, m, dir, data, system, name, me, language, received, settings, secrets, devices, no}
  let live = null, stopping = false;
  const waits = new Map(); // what the host will answer: q → {resolve, reject}
  let q = 0;
  const ask = (m) => new Promise((resolve, reject) => { waits.set(++q, { resolve, reject }); try { tell({ ...m, q }); } catch (e) { waits.delete(q); reject(e); } });
  const clicks = new Map();
  // The same, answered while the script waits. The app answers these at once.
  const now = (m) => { const a = JSON.parse(native.now(JSON.stringify({ ...m, q: ++q, now: true }))); if (typeof a.e === 'string') throw new Error(a.e); return a.v; };

  const safe = (fn, ...args) => {
    try {
      const r = fn(...args);
      if (r && typeof r.catch === 'function') r.catch((e) => log(errText(e)));
      return r;
    } catch (e) { log(told(e)); return undefined; }
  };
  // What today's app has besides (plugnode/host.inc), over the same line.
  let app = null;
  const theApp = () => {
    if (app) return app;
    const own = node.app({ now: (what, args) => now({ t: 'app', do: what, ...args }), ask: (what, args) => ask({ t: 'app', do: what, ...args }), tell: (what, args) => tell({ t: 'app', do: what, ...(what === 'win' && args.a === 'send' ? pack(args) : args) }), here: () => here, live: () => live, log, safe, told });
    return (app = own);
  };

)js" R"js(
  function context(l) {
    const { m, id } = here;
    const gone = () => live !== l;
    const can = (c) => m.needs.includes(c) || m.wants.includes(c);
    const timer = (min, once) => (ms, fn) => {
      if (gone()) return () => {};
      const t = (once ? setTimeout : setInterval)(() => { if (once) l.timers.delete(t); safe(fn); }, Math.max(min, Number(ms) || 0));
      l.timers.add(t);
      return () => { clearTimeout(t); l.timers.delete(t); };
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
        devices: () => here.devices.map(({ ble, ...d }) => d),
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
    theApp().give(ctx, l, on);
    return ctx;
  }

  function answer(q, p, page) {
    Promise.resolve().then(p).then((v) => {
      let t;
      try { t = JSON.stringify({ t: 'a', q, v: v === undefined ? null : page ? pack(v) : v }); } catch (_) { t = JSON.stringify({ t: 'a', q, v: null, odd: true }); }
      say(t);
    }, (e) => tell({ t: 'a', q, e: errText(e) }));
  }
)js" R"js(
  function start(m) {
    here = m;
    const l = { timers: new Set(), ops: new Map(), peerOps: new Map(), onPeers: [], onSettings: [], onRevoke: [], onAllowed: new Set(), pages: new Map(), state: null, stops: [], starting: null };
    live = l;
    const keep = (x) => {
      if (!x || typeof x.dispose !== 'function') return;
      if (live === l) l.stops.push(() => x.dispose()); else safe(() => x.dispose());
    };
    try {
      const main = node.require('/')('path').join(here.dir, here.m.main), mod = node.require(main)(main);
      if (!mod || typeof mod.activate !== 'function') throw new Error(`${here.m.main} doesn’t export activate(ctx)`);
      const ret = mod.activate(context(l));
      if (app) app.started();
      if (ret && typeof ret.then === 'function') l.starting = ret.then((x) => { keep(x); if (live === l) tell({ t: 'changed' }); }, (e) => { if (live === l) tell({ t: 'failed', e: errText(e), why: told(e) }); });
      else keep(ret);
      tell({ t: 'on' });
    } catch (e) { tell({ t: 'failed', e: errText(e), why: told(e) }); }
  }

  // Off: nothing of it stays. What it still has to do may take two seconds.
  function stop() {
    const l = live;
    if (!l) return stopping ? undefined : exit();
    stopping = true;
    live = null;
    l.off = true;
    if (app) app.stopping();
    for (const t of l.timers) clearTimeout(t);
    const ends = l.stops.reverse().map((fn) => safe(fn));
    setTimeout(exit, 2000);
    Promise.allSettled([l.starting, ...ends]).then(() => { if (app) safe(app.stopped); setTimeout(exit, 0); });
  }

  const HEAR = {
    start,
    stop,
    a: (m) => { const w = waits.get(m.q); if (!w) return; waits.delete(m.q); if (typeof m.e === 'string') w.reject(new Error(m.e)); else w.resolve(m.v === undefined ? null : m.v); },
    is: ({ t, changed, ...x }) => {
      const was = here.devices, all = here.everyone || was;
      Object.assign(here, x);
      if (app) {
        const next = here.everyone || here.devices;
        for (const d of all) if (!next.some((y) => y.id === d.id)) safe(app.down, d.id);
        app.changed(was);
        for (const d of next) if (!all.some((y) => y.id === d.id)) safe(app.up, d.id);
      }
      if (live && changed) for (const fn of live.onPeers) safe(fn);
    },
    ev: (m) => { if (app) app.event(m.n, m.v); },
    file: (m) => { if (live && app) app.file(m.m, m.from); },
    page: (m) => { if (live && app) app.phone(m.m, m.from); },
    stream: (m) => answer(m.q, () => (live && app ? app.stream(m) : null)),
    granted: (m) => { if (live) for (const x of [...live.onAllowed]) if (x.cap === m.cap) safe(x.fn, m.how); },
    settings: (m) => { here.settings = m.v; if (live) for (const fn of live.onSettings) safe(fn, { ...m.v }); },
    revoked: (m) => { if (live && app) app.revoked(m.dev); if (live) for (const fn of live.onRevoke) safe(fn, m.dev); },
    call: (m) => answer(m.q, () => live.ops.get(m.op)(m.args), true),
    peer: (m) => {
      const fn = live && live.peerOps.get(m.op);
      if (!fn) return m.q === undefined ? undefined : tell({ t: 'a', q: m.q, e: 'not on there' });
      if (m.q === undefined) Promise.resolve().then(() => fn(m.d, m.from)).catch((e) => log(errText(e)));
      else answer(m.q, () => fn(m.d, m.from));
    },
    draw: (m) => { const fn = live && live.pages.get(m.k); answer(m.q, () => (fn ? safe(fn) : null)); },
    state: (m) => answer(m.q, () => (live && live.state ? safe(live.state) : null), true),
    click: (m) => { const fn = clicks.get(m.n); clicks.delete(m.n); if (fn && live) safe(fn); },
  };
  return (line) => {
    const m = JSON.parse(line), fn = HEAR[m.t];
    if ((m.t === 'call' || m.t === 'ev') && line.includes('{"$')) { if (m.t === 'call') m.args = unpack(m.args); else m.v = unpack(m.v); }
    if (fn) fn(m);
  };
})js";

} // namespace td::plug
