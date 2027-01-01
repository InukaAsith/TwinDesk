R"js(const EE = require('events');
const { wrap, Buffer } = require('buffer');
const { Readable, Writable } = require('stream');
const os = require('os');
const NAMES = Object.fromEntries(Object.entries({ ...os.constants.signals, SIGABRT: 6, SIGSEGV: 11, SIGPIPE: 13, SIGBUS: 10, SIGILL: 4 }).map(([a, b]) => [b, a]));
class ChildProcess extends EE {
  constructor() { super(); this.exitCode = null; this.signalCode = null; this.killed = false; this.pid = undefined; this.connected = false; }
  kill(s = 'SIGTERM') {
    if (s === 0) return this.exitCode === null && this.signalCode === null && !!this._id;
    if (!this._id || this.exitCode !== null || this.signalCode !== null) return false;
    this._want = typeof s === 'number' ? NAMES[s] : s;
    this.killed = true;
    const n = os.constants.signals[this._want];
    if (process.platform !== 'win32' && this.pid && n && this._want !== 'SIGTERM' && this._want !== 'SIGKILL') { try { sys.job('kill', [this.pid, n]); } catch { return false; } } else sys.of(this._id, 'kill', this._want === 'SIGKILL');
    return true;
  }
  ref() { if (this._id) sys.of(this._id, 'ref', true); }
  unref() { if (this._id) sys.of(this._id, 'ref', false); }
}
const env = (e) => { const l = []; for (const [k, v] of Object.entries(e)) if (v !== undefined) l.push(`${k}=${v}`); return l; };
const envOf = (o) => (o.env ? env(o.env) : process._touched ? env(process.env) : null);
const shell = (command, o) => { const line = command.join(' '); return process.platform === 'win32' ? [process.env.comspec || 'cmd.exe', '/d', '/s', '/c', line] : [typeof o.shell === 'string' ? o.shell : '/bin/sh', '-c', line]; };
function spawn(file, args, o) {
  if (!Array.isArray(args)) { o = args; args = []; }
  o = o || {};
  if (typeof file !== 'string' || !file) throw Object.assign(new TypeError('The "file" argument must be of type string.'), { code: 'ERR_INVALID_ARG_TYPE' });
  let command = [file, ...args.map(String)];
  if (o.shell) command = shell(command, o);
  const p = new ChildProcess(), io = typeof o.stdio === 'string' ? [o.stdio, o.stdio, o.stdio] : [0, 1, 2].map((k) => (o.stdio && o.stdio[k]) || 'pipe');
  p.spawnfile = file; p.spawnargs = [o.argv0 || file, ...args.map(String)];
  const q = { command, cwd: o.cwd ? String(o.cwd) : '', env: envOf(o) };
  if (o.detached && io.every((x) => x === 'ignore')) {
    const ok = sys.spawn(JSON.stringify({ ...q, alone: true })) === 0;
    p.stdin = p.stdout = p.stderr = null; p.stdio = [null, null, null];
    if (ok) { p.pid = 1; process.nextTick(() => p.emit('spawn')); } else process.nextTick(() => p.emit('error', Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT', syscall: `spawn ${file}`, path: file, spawnargs: args })));
    return p;
  }
  let over = 0, ended = null;
  const both = () => { if (ended && over === 0) p.emit('close', ...ended); };
  const from = (k) => {
    if (io[k] !== 'pipe' && io[k] !== 'overlapped') return null;
    over++;
    const s = new Readable({ read() {} });
    s.once('close', () => { over--; both(); });
    s.setNoDelay = () => {};
    return s;
  };
  p.stdout = from(1); p.stderr = from(2);
  const pass = (s, k, b) => { if (s) { if (!s.destroyed) s.push(wrap(b)); } else if (io[k] === 'inherit') process[k === 1 ? 'stdout' : 'stderr'].write(wrap(b)); else if (typeof io[k] === 'number') require('fs').writeSync(io[k], wrap(b)); };
  p.stdin = io[0] === 'pipe' ? new Writable({ write(b, e, cb) { if (p._id) sys.of(p._id, 'write', b); cb(ended ? Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' }) : null); }, final(cb) { if (p._id) sys.of(p._id, 'end'); cb(); }, destroy(e, cb) { if (p._id) sys.of(p._id, 'end'); cb(e); } }) : null;
  p.stdio = [p.stdin, p.stdout, p.stderr];
  let timer = null;
  p._id = sys.spawn(JSON.stringify({ ...q, hold: io[0] === 'pipe', ours: [0, 1, 2].map((k) => process._own && (io[k] === 'inherit' || io[k] === k)) }), (what, a, signal, started, why) => {
    if (what === 'up') { p.pid = a; p.emit('spawn'); return; }
    if (what === 'out') { pass(p.stdout, 1, a); return; }
    if (what === 'err') { pass(p.stderr, 2, a); return; }
    p._id = 0;
    clearTimeout(timer);
    for (const s of [p.stdout, p.stderr]) if (s && !s.destroyed) { s.push(null); if (s.readableFlowing === null) s.resume(); }
    if (p.stdin && !p.stdin.destroyed) p.stdin.destroy();
    if (!started) {
      const code = why.split(' ').pop() || 'ENOENT';
      p.exitCode = -2; ended = [-2, null];
      p.emit('error', Object.assign(new Error(`spawn ${file} ${code}`), { code, syscall: `spawn ${file}`, path: file, spawnargs: args }));
    } else {
      const s = signal ? NAMES[signal] || p._want || 'SIGTERM' : p.killed && (process.platform === 'win32' || a === -1) ? p._want : null;
      p.signalCode = s; p.exitCode = s ? null : a; ended = [p.exitCode, s];
      p.emit('exit', p.exitCode, s);
    }
    both();
  });
  if (o.timeout > 0) timer = setTimeout(() => p.kill(o.killSignal), o.timeout);
  if (o.signal) { const stop = () => { p.kill(o.killSignal); p.emit('error', Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' })); }; if (o.signal.aborted) process.nextTick(stop); else { o.signal.addEventListener('abort', stop, { once: true }); p.once('close', () => o.signal.removeEventListener('abort', stop)); } }
  return p;
}
function execFile(file, args, o, cb) {
  if (typeof args === 'function') { cb = args; args = []; o = {}; } else if (!Array.isArray(args)) { cb = o; o = args; args = []; }
  if (typeof o === 'function') { cb = o; o = {}; }
  o = { maxBuffer: 1024 * 1024, encoding: 'utf8', ...o };
  const p = spawn(file, args, { ...o, timeout: 0, signal: o.signal }), got = [[], []], n = [0, 0], line = [file, ...args].join(' ');
  let bad = null, over = false, late = null;
  const say = (e) => {
    if (over) return;
    over = true;
    clearTimeout(late);
    const [out, err] = got.map((l) => { const b = Buffer.concat(l); return o.encoding && o.encoding !== 'buffer' ? b.toString(o.encoding) : b; });
    if (e) { e.stdout = out; e.stderr = err; if (!e.cmd) e.cmd = line; }
    if (cb) cb(e || null, out, err);
  };
  [p.stdout, p.stderr].forEach((s, k) => s && s.on('data', (b) => { n[k] += b.length; if (n[k] > o.maxBuffer) { if (!bad) { got[k].push(b.subarray(0, b.length - (n[k] - o.maxBuffer))); bad = Object.assign(new RangeError(`${k ? 'stderr' : 'stdout'} maxBuffer length exceeded`), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }); p.kill(o.killSignal); } } else got[k].push(b); }));
  if (o.timeout > 0) late = setTimeout(() => p.kill(o.killSignal), o.timeout);
  p.on('error', (e) => { say(bad || e); });
  p.on('close', (code, signal) => {
    if (!bad && code === 0 && !signal) return say(null);
    return say(bad || Object.assign(new Error(`Command failed: ${line}\n${Buffer.concat(got[1])}`), { code, killed: p.killed, signal }));
  });
  return p;
}
const exec = (line, o, cb) => { if (typeof o === 'function') { cb = o; o = {}; } return execFile(line, [], { ...o, shell: (o && o.shell) || true }, cb); };
const both = (f) => (...a) => { let p; const r = new Promise((ok, no) => { p = f(...a, (e, stdout, stderr) => (e ? no(e) : ok({ stdout, stderr }))); }); r.child = p; return r; };
const custom = require('util').promisify.custom;
execFile[custom] = both(execFile); exec[custom] = both(exec);
// Waited for: only for what's short.
const spawnSync = (file, args, o) => {
  if (!Array.isArray(args)) { o = args; args = []; }
  o = o || {};
  let command = [file, ...args.map(String)];
  if (o.shell) command = shell(command, o);
  const io = typeof o.stdio === 'string' ? [o.stdio, o.stdio, o.stdio] : [0, 1, 2].map((k) => (o.stdio && o.stdio[k]) || 'pipe');
  const r = sys.job('run', [JSON.stringify({ command, cwd: o.cwd ? String(o.cwd) : '', env: envOf(o), ms: o.timeout || 0, most: o.maxBuffer || 1024 * 1024 }), o.input === undefined ? '' : typeof o.input === 'string' ? o.input : Buffer.from(o.input)]);
  const said = (s, k) => { const b = Buffer.from(s, 'base64'); if (io[k] === 'inherit') { process[k === 1 ? 'stdout' : 'stderr'].write(b); return null; } if (io[k] === 'ignore') return null; return o.encoding && o.encoding !== 'buffer' ? b.toString(o.encoding) : b; };
  const v = { pid: 0, stdout: said(r.out, 1), stderr: said(r.err, 2), status: r.started && !r.signal && r.code >= 0 ? r.code : null, signal: r.signal ? NAMES[r.signal] || null : null };
  v.output = [null, v.stdout, v.stderr];
  if (!r.started) { const code = r.why.split(' ').pop() || 'ENOENT'; v.error = Object.assign(new Error(`spawnSync ${file} ${code}`), { code, syscall: `spawnSync ${file}`, path: file, spawnargs: args }); } else if (r.code < 0 && !r.signal) v.error = Object.assign(new Error(`spawnSync ${file} ${/maxBuffer/.test(r.why) ? 'ENOBUFS' : 'ETIMEDOUT'}`), { code: /maxBuffer/.test(r.why) ? 'ENOBUFS' : 'ETIMEDOUT' });
  return v;
};
const execFileSync = (file, args, o) => {
  if (!Array.isArray(args)) { o = args; args = []; }
  const r = spawnSync(file, args, { ...o });
  if (r.error || r.status !== 0) throw Object.assign(r.error || new Error(`Command failed: ${[file, ...args].join(' ')}\n${r.stderr || ''}`), r);
  return r.stdout;
};
const execSync = (line, o) => execFileSync(line, [], { ...o, shell: (o && o.shell) || true });
module.exports = { spawn, execFile, exec, spawnSync, execFileSync, execSync, ChildProcess };
)js"
