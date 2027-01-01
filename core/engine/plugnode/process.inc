R"js(const EE = require('events');
const { native, conf } = module.own;
const C = conf.computer, win = C.os === 'win32';
process = new EE();
const env = { ...C.env };
let touched = false;
const named = win ? (k) => { if (typeof k !== 'string') return k; const l = k.toLowerCase(); return Object.keys(env).find((x) => x.toLowerCase() === l) ?? k; } : (k) => k;
process.env = new Proxy(env, {
  get: (o, k) => o[named(k)], has: (o, k) => named(k) in o, deleteProperty: (o, k) => { touched = true; delete o[named(k)]; if (k === 'TZ') sys.job('zone', ['']); return true; },
  set: (o, k, v) => { touched = true; o[named(k)] = String(v); if (k === 'TZ') sys.job('zone', [o.TZ]); return true; }, getOwnPropertyDescriptor: (o, k) => Object.getOwnPropertyDescriptor(o, named(k)),
  defineProperty: (o, k, d) => { touched = true; o[named(k)] = String(d.value); return true; },
});
const nil = { value: undefined, enumerable: false, writable: true, configurable: true };
Object.defineProperties(process, { _c: { ...nil, value: C }, _worker: { ...nil, value: null }, _own: { ...nil, value: conf.kind === 'file' }, _touched: { get: () => touched } });
Object.assign(process, {
  platform: C.os, arch: C.arch, pid: C.pid, ppid: 0, title: 'TwinDesk', argv: [C.exe, ...conf.argv], argv0: C.exe, execArgv: [], execPath: C.exe, exitCode: undefined, version: 'v22.0.0',
  versions: { node: '22.0.0' }, release: { name: 'node' }, features: {}, config: { variables: {} },
  cwd: () => sys.job('realpath', ['.']), chdir: (d) => { sys.job('chdir', [String(d)]); }, umask: () => 0o022, uptime: () => performance.now() / 1000,
  hrtime: Object.assign((was) => { const n = performance.now(), s = Math.floor(n / 1000), x = [s, Math.floor((n - s * 1000) * 1e6)]; if (!was) return x; x[0] -= was[0]; x[1] -= was[1]; if (x[1] < 0) { x[0]--; x[1] += 1e9; } return x; }, { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
  memoryUsage: Object.assign(() => ({ rss: native.memory(), heapTotal: native.memory(), heapUsed: native.memory(), external: 0, arrayBuffers: 0 }), { rss: () => native.memory() }),
  resourceUsage: () => ({ maxRSS: Math.round(native.memory() / 1024), userCPUTime: 0, systemCPUTime: 0 }), cpuUsage: () => ({ user: 0, system: 0 }),
  emitWarning: (w) => { process.stderr.write(`(TwinDesk) ${w instanceof Error ? w : `Warning: ${w}`}\n`); }, abort: () => process.exit(134),
  nextTick: (fn, ...a) => { native.next(a.length ? () => fn(...a) : fn); },
  exit: (code) => { if (code !== undefined) process.exitCode = code; module.own.leave(); native.quit(Number(process.exitCode) || 0); throw module.own.over; },
  kill: (pid, s = 'SIGTERM') => {
    const n = typeof s === 'number' ? s : require('os').constants.signals[s];
    if (n === undefined) throw Object.assign(new TypeError(`Unknown signal: ${s}`), { code: 'ERR_UNKNOWN_SIGNAL' });
    try { sys.job(n ? 'kill' : 'alive', n ? [pid, n, pid === process.pid && process.listenerCount(typeof s === 'number' ? { 1: 'SIGHUP', 2: 'SIGINT', 15: 'SIGTERM' }[s] : s) ? 1 : 0] : [pid]); } catch (e) { throw Object.assign(e, { syscall: 'kill' }); }
    return true;
  },
});
if (!win) Object.assign(process, { getuid: () => C.uid, geteuid: () => C.uid, getgid: () => C.uid, getegid: () => C.uid });
const SIGNALS = new Set(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']);
process.on('newListener', (n) => { if (conf.kind === 'file' && SIGNALS.has(n)) native.signals((s) => { const k = { 1: 'SIGHUP', 2: 'SIGINT', 15: 'SIGTERM', 21: 'SIGBREAK' }[s]; if (process.emit(k, k, s)) return; if (win) process.exit(128 + s); process.kill(process.pid, k); }); });
const out = (n) => {
  const { Writable } = require('stream');
  const s = new Writable({ write(b, e, cb) { native.out(n, b); cb(); }, autoDestroy: false });
  const go = s.write;
  // At once, as a file's or a console's there: what was said before the end isn't lost.
  s.write = (b, e, cb) => { if (typeof e === 'function') { cb = e; e = undefined; } if (s.writableEnded) return go.call(s, b, e, cb); native.out(n, typeof b === 'string' && e && !/^utf-?8$/i.test(e) ? require('buffer').Buffer.from(b, e) : b); if (cb) process.nextTick(cb, null); return true; };
  s.fd = n; s._isStdio = true; s.destroySoon = s.destroy = () => s;
  if (native.tty(n)) { s.isTTY = true; s.columns = 80; s.rows = 24; s.getColorDepth = () => 4; s.hasColors = () => true; }
  return s;
};
const lazy = (k, make) => { let v; Object.defineProperty(process, k, { configurable: true, enumerable: true, get: () => (v ||= make()), set: (x) => { v = x; } }); };
lazy('stdout', () => out(1));
lazy('stderr', () => out(2));
lazy('stdin', () => {
  const { Readable } = require('stream');
  let on = false;
  const s = new Readable({ read() { if (!on && conf.kind === 'file') { on = true; native.stdin((b) => { s.push(b === null ? null : require('buffer').wrap(b)); }); } else if (conf.kind !== 'file') s.push(null); } });
  s.fd = 0; s.isTTY = native.tty(0) || undefined; s.setRawMode = () => s;
  s.pause = () => { native.stdinRef(false); return Readable.prototype.pause.call(s); };
  s.resume = () => { native.stdinRef(true); return Readable.prototype.resume.call(s); };
  s.ref = () => { native.stdinRef(true); return s; }; s.unref = () => { native.stdinRef(false); return s; };
  return s;
});
module.exports = process;
)js"
