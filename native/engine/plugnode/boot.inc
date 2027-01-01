R"js((native, conf) => {
  'use strict';
  // conf: {kind: 'plugin' | 'file' | 'worker', argv, computer, data}
  const { sys } = native;
  conf.computer = sys.job('computer', []);
  const G = globalThis;
  G.global = G;
  const own = { native, conf, over: Symbol('over'), leave: () => {} };
  let process = null;
  const made = new Map();
  const inner = (name) => {
    const had = made.get(name);
    if (had) return had.exports;
    const module = { exports: {}, own };
    made.set(name, module);
    native.module(name).call(module.exports, module.exports, inner, module, sys, process);
    return module.exports;
  };

  // ---- timers ----
  let ids = 0;
  const timers = new Map();
  class Timeout {
    constructor(fn, ms, again, args) { if (typeof fn !== 'function') throw Object.assign(new TypeError('The "callback" argument must be of type function.'), { code: 'ERR_INVALID_ARG_TYPE' }); this._id = ++ids; this._fn = fn; this._ms = Math.min(2147483647, Math.max(again ? 1 : 0, Number(ms) || 0)); this._again = again; this._args = args; this._ref = true; this._t = 0; this._set(); }
    _set() { if (!this._t && this._ref) native.hold(1); timers.set(this._id, this); this._t = native.after(() => this._go(), this._ms); }
    _go() { this._t = 0; if (this._ref) native.hold(-1); if (this._again) this._set(); else timers.delete(this._id); this._fn(...this._args); }
    _off() { if (!this._t) return; native.cancel(this._t); this._t = 0; if (this._ref) native.hold(-1); timers.delete(this._id); }
    ref() { if (!this._ref) { this._ref = true; if (this._t) native.hold(1); } return this; }
    unref() { if (this._ref) { this._ref = false; if (this._t) native.hold(-1); } return this; }
    hasRef() { return this._ref; }
    refresh() { if (this._t) native.cancel(this._t); else if (this._ref) native.hold(1); timers.set(this._id, this); this._t = native.after(() => this._go(), this._ms); return this; }
    close() { this._off(); return this; }
    [Symbol.toPrimitive]() { return this._id; }
    [Symbol.dispose]() { this._off(); }
  }
  const clear = (t) => { const x = t instanceof Timeout ? t : timers.get(Number(t)); if (x) x._off(); };
  const put = (k, value) => Object.defineProperty(G, k, { value, writable: true, configurable: true, enumerable: false });
  put('setTimeout', (fn, ms, ...a) => new Timeout(fn, ms, false, a));
  put('setInterval', (fn, ms, ...a) => new Timeout(fn, ms, true, a));
  put('clearTimeout', clear); put('clearInterval', clear); put('clearImmediate', clear);
  put('setImmediate', (fn, ...a) => new Timeout(fn, 0, false, a));

  process = inner('process');
  put('process', process);
  const lazy = (k, make) => Object.defineProperty(G, k, { configurable: true, enumerable: false, get: () => { const v = make(); put(k, v); return v; }, set: (v) => put(k, v) });
  lazy('Buffer', () => inner('buffer').Buffer);
  for (const k of ['URL', 'URLSearchParams']) lazy(k, () => inner('url')[k]);
  for (const k of ['fetch', 'Headers', 'Request', 'Response', 'ReadableStream', 'Blob', 'AbortController', 'AbortSignal', 'Event', 'CustomEvent', 'EventTarget', 'TextEncoder', 'TextDecoder', 'structuredClone', 'DOMException', 'atob', 'btoa']) lazy(k, () => inner('web')[k]);
  lazy('crypto', () => inner('crypto').webcrypto);
  put('queueMicrotask', (fn) => { Promise.resolve().then(fn); });
  put('Intl', inner('intl'));

  // ---- the console ----
  if (conf.kind === 'plugin') {
    const show = (x) => { if (typeof x === 'string') return x; if (x instanceof Error) return own.told(x); try { return JSON.stringify(x) ?? String(x); } catch (_) { return String(x); } };
    const out = own.say = (...a) => native.log(a.map(show).join(' '));
    put('console', { log: out, info: out, warn: out, error: out, debug: out, trace: out, dir: out });
  } else {
    const to = (k) => (...a) => { process[k].write(`${inner('util').format(...a)}\n`); }, times = new Map();
    put('console', { log: to('stdout'), info: to('stdout'), debug: to('stdout'), dir: to('stdout'), table: to('stdout'), error: to('stderr'), warn: to('stderr'), trace: to('stderr'), assert: (v, ...a) => { if (!v) to('stderr')('Assertion failed:', ...a); }, time: (k = 'default') => times.set(k, performance.now()), timeEnd: (k = 'default') => to('stdout')(`${k}: ${(performance.now() - times.get(k)).toFixed(3)}ms`), group: () => {}, groupEnd: () => {} });
  }
  own.told = (e) => (e instanceof Error && e.stack ? (e.stack.startsWith(String(e)) ? e.stack : `${e}\n${e.stack}`) : e instanceof Error ? String(e) : typeof e === 'string' ? e : inner('util').inspect(e));

  // ---- require ----
  const wait = (ms, v, o) => new Promise((ok, no) => { const t = setTimeout(() => ok(v), ms); if (o && o.ref === false) t.unref(); if (o && o.signal) o.signal.addEventListener('abort', () => { clearTimeout(t); no(o.signal.reason); }, { once: true }); });
  const MORE = {
    'fs/promises': () => inner('fs').promises, 'path/posix': () => inner('path').posix, 'path/win32': () => inner('path').win32, 'stream/promises': () => inner('stream').promises, 'util/types': () => inner('util').types, 'assert/strict': () => inner('assert').strict,
    timers: () => ({ setTimeout, setInterval, setImmediate, clearTimeout, clearInterval, clearImmediate, promises: MORE['timers/promises']() }), 'timers/promises': () => ({ setTimeout: wait, setImmediate: (v, o) => wait(0, v, o), scheduler: { wait } }),
    perf_hooks: () => ({ performance }), console: () => console, tty: () => ({ isatty: (n) => native.tty(n) }), constants: () => ({ ...inner('fs').constants, ...inner('os').constants.signals }),
    dns: () => { const l = (h, o, cb) => { if (typeof o === 'function') { cb = o; o = {}; } inner('net').find(h).then((a) => (o && o.all ? cb(null, a.map((address) => ({ address, family: inner('net').isIP(address) }))) : cb(null, a[0], inner('net').isIP(a[0]))), cb); }; return { lookup: l, promises: { lookup: (h, o) => new Promise((ok, no) => l(h, { ...o, all: true }, (e, a) => (e ? no(e) : ok(o && o.all ? a : a[0])))) } }; },
    module: () => ({ createRequire: (f) => requirer(typeof f === 'string' && !f.startsWith('file:') ? f : inner('url').fileURLToPath(f), null), builtinModules: [...NAMES] }),
vm: () => { // a page's scripts tried without a page: what's in the object is that world's own
      const realms = new WeakMap(), named = (o) => (typeof o === 'string' ? o : (o && o.filename) || 'evalmachine');
      const createContext = (o = {}) => { if (!realms.has(o)) { const [n, g] = native.realm(); for (const k of Object.keys(o)) { g[k] = o[k]; delete o[k]; } Object.setPrototypeOf(o, g); realms.set(o, n); } return o; };
      const runInContext = (x, c, o) => native.run(x, named(o), realms.get(c));
      return { createContext, runInContext, isContext: (o) => realms.has(o), runInThisContext: (x, o) => native.run(x, named(o), -1), runInNewContext: (x, c, o) => runInContext(x, createContext(c), o) };
    },
  };
  const NAMES = new Set(['assert', 'buffer', 'child_process', 'crypto', 'dgram', 'events', 'fs', 'http', 'https', 'net', 'os', 'path', 'process', 'querystring', 'stream', 'string_decoder', 'tls', 'url', 'util', 'worker_threads', 'zlib', ...Object.keys(MORE)]);
  const ONLY = new Set(['test', 'sqlite']); // only as node:…
  const ready = new Map();
  const builtin = (n) => { if (ONLY.has(n)) return inner(n); if (!MORE[n]) return inner(n); if (!ready.has(n)) ready.set(n, MORE[n]()); return ready.get(n); };
  const cache = Object.create(null);
  let main = null;
  const kind = (p) => { try { return sys.job('stat', [p])[0]; } catch (_) { return 0; } };
  const text = (p) => { const b = sys.job('read', [p]); return sys.dec(b, 'utf8', 0, b.length); };
  const real = (p) => sys.job('realpath', [p]);
  const file = (p) => { const path = inner('path'); for (const x of [p, `${p}.js`, `${p}.json`]) if (kind(x) === 1) return real(x); if (kind(p) !== 2) return ''; let m = ''; try { m = JSON.parse(text(path.join(p, 'package.json'))).main || ''; } catch (_) { /* none */ } return (m && file(path.join(p, m))) || (kind(path.join(p, 'index.js')) === 1 ? real(path.join(p, 'index.js')) : ''); };
  const find = (name, dir) => {
    const path = inner('path');
    if (typeof name !== 'string' || !name) throw Object.assign(new TypeError(`The "id" argument must be a non-empty string. Received ${name}`), { code: 'ERR_INVALID_ARG_VALUE' });
    let to = '';
    if (/^\.\.?([\\/]|$)/.test(name) || path.isAbsolute(name)) to = file(path.resolve(dir, name)); else for (let d = dir; !to; d = path.dirname(d)) { to = file(path.join(d, 'node_modules', name)); if (path.dirname(d) === d) break; }
    if (!to) throw Object.assign(new Error(`Cannot find module '${name}'`), { code: 'MODULE_NOT_FOUND', requireStack: [] });
    return to;
  };
  const clean = (t) => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t).replace(/^#!/, '//#!');
  const run = (module, text) => {
    const { filename } = module, dir = inner('path').dirname(filename);
    module.require = requirer(filename, module);
    native.compile(clean(text), filename).call(module.exports, module.exports, module.require, module, filename, dir);
    module.loaded = true;
    return module.exports;
  };
  const fresh = (filename, parent) => ({ id: filename, filename, path: inner('path').dirname(filename), exports: {}, loaded: false, children: [], parent, paths: [] });
  const load = (filename, parent, first) => {
    if (cache[filename]) return cache[filename].exports;
    const module = cache[filename] = fresh(filename, parent);
    if (first) { main = module; module.id = '.'; }
    try {
      if (filename.endsWith('.json')) { try { module.exports = JSON.parse(clean(text(filename))); } catch (e) { e.message = `${filename}: ${e.message}`; throw e; } module.loaded = true; return module.exports; }
      return run(module, text(filename));
    } catch (e) { delete cache[filename]; throw e; }
  };
  function requirer(from, parent) {
    const dir = inner('path').dirname(from);
    const known = (n) => (typeof n === 'string' && n.startsWith('node:') ? n.slice(5) : NAMES.has(n) ? n : '');
    const require = (name) => { const k = known(name); if (k && (NAMES.has(k) || ONLY.has(k))) return builtin(k); if (name === 'electron' && host && host.electron) return host.electron(); if (k) throw Object.assign(new Error(`No such built-in module: ${name}`), { code: 'ERR_UNKNOWN_BUILTIN_MODULE' }); return load(find(name, dir), parent); };
    require.resolve = (name) => (known(name) ? name : find(name, dir));
    require.cache = cache; require.extensions = {}; require.main = main;
    return require;
  }

  // ---- what comes at the end ----
  let left = false;
  const held = []; // came before the worker listened
  own.leave = () => { if (left) return; left = true; process.emit('exit', Number(process.exitCode) || 0); };
  const failed = (e, promise) => { // what nobody took
    if (e === own.over) return;
    const n = promise ? 'unhandledRejection' : 'uncaughtException';
    if (process.listenerCount(n)) { process.emit(n, e, promise || n); return; }
    if (promise && process.listenerCount('uncaughtException')) { process.emit('uncaughtException', e, n); return; }
    if (conf.kind === 'plugin') { native.log(own.told(e)); return; }
    if (conf.kind === 'worker') { native.post('error', e instanceof Error ? e.message : String(e)); native.quit(1); return; }
    native.out(2, `${promise ? 'Uncaught (in promise) ' : ''}${own.told(e)}\n`);
    process.exitCode = 1;
    try { own.leave(); } finally { native.quit(1); }
  };
  const idle = () => { process.emit('beforeExit', Number(process.exitCode) || 0); }, end = () => { own.leave(); return Number(process.exitCode) || 0; };
  const start = () => {
    if (conf.kind === 'worker') {
      const EE = inner('events'), port = new EE();
      port.postMessage = (v) => native.post('message', v); port.ref = () => { native.hear(true); return port; }; port.unref = () => { native.hear(false); return port; }; port.close = () => { native.hear(false); }; port.start = () => {};
      port.on('newListener', (n) => { if (n === 'message') { native.hear(true); process.nextTick(() => { for (const v of held.splice(0)) port.emit('message', v); }); } });
      port.on('removeListener', (n) => { if (n === 'message' && !port.listenerCount('message')) native.hear(false); });
      Object.defineProperty(port, 'onmessage', { set: (fn) => port.on('message', (data) => fn({ data })) });
      own.port = port;
      if (conf.data.env) { for (const k of Object.keys(process.env)) delete process.env[k]; Object.assign(process.env, conf.data.env); }
      process.argv.push(...conf.data.argv);
      process._worker = { port, data: conf.data.data };
    }
    if (conf.text !== undefined) { const m = main = fresh(inner('path').resolve('[eval]'), null); G.require = m.require = requirer(m.filename, m); G.module = m; native.run(clean(conf.text), '[eval]', -1); return; }
    const path = inner('path'), at = path.resolve(conf.file), to = file(at);
    if (!to) throw Object.assign(new Error(`Cannot find module '${at}'`), { code: 'MODULE_NOT_FOUND' });
    process.argv[1] = at;
    load(to, null, true);
  };
  // Today's own code behind the plugins (app.h), and plugnode/host.inc, which gives it the app.
  const ours = new Map();
  let host = null;
  const theirs = (name) => {
    const had = ours.get(name);
    if (had) return had.exports;
    const m = { exports: {} }, at = `/twindesk/shared/${name}.js`, path = inner('path').posix;
    ours.set(name, m);
    native.app(name).call(m.exports, m.exports, (n) => {
      const o = host && Object.hasOwn(host.own, n) ? host.own[n] : null;
      if (o) { const k = `=${n}`; if (!ours.has(k)) ours.set(k, { exports: o() }); return ours.get(k).exports; }
      if (n.startsWith('.')) return theirs(path.relative('/twindesk/shared', path.join(path.dirname(at), n)).replace(/\.js$/, ''));
      return builtin(n);
    }, m, at, path.dirname(at));
    return m.exports;
  };
  const app = (io) => (host = theirs('host')({ ...io, app: theirs }));
  return { app, require: (from) => requirer(from, null), process, own, failed, idle, end, start, heard: (v) => { if (own.port && own.port.listenerCount('message')) own.port.emit('message', v); else held.push(v); } };
}
)js"
