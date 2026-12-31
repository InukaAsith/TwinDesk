R"js(const { Buffer, wrap } = require('buffer');
const path = require('path');
const { Readable, Writable } = require('stream');
const EE = require('events');
const badArg = (p) => Object.assign(new TypeError(`The "path" argument must be of type string or an instance of Buffer or URL. Received ${p === null ? 'null' : typeof p}`), { code: 'ERR_INVALID_ARG_TYPE' });
const P = (p) => {
  if (typeof p !== 'string') { if (p instanceof URL) p = require('url').fileURLToPath(p); else if (p instanceof Uint8Array) p = Buffer.from(p).toString(); else throw badArg(p); }
  if (p.includes('\0')) throw Object.assign(new TypeError('The argument \'path\' must be a string, Uint8Array, or URL without null bytes.'), { code: 'ERR_INVALID_ARG_VALUE' });
  return p === '' ? '' : p;
};
const F = (p) => (typeof p === 'number' ? p : P(p));
const mode = (m, d) => (typeof m === 'string' ? parseInt(m, 8) : m ?? d);
const ms = (t) => (t instanceof Date ? t.getTime() : Number(t) * 1000);
const O = (o) => (typeof o === 'string' ? { encoding: o } : o || {});
const how = (f, d) => {
  if (typeof f !== 'number') return f || d;
  const c = constants, w = f & 3, base = f & c.O_APPEND ? 'a' : f & (c.O_TRUNC | c.O_CREAT) ? 'w' : 'r';
  return base + (f & c.O_EXCL ? 'x' : '') + (w === 2 || (base === 'r' && w === 1) ? '+' : '');
};
const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, COPYFILE_EXCL: 1, COPYFILE_FICLONE: 2, COPYFILE_FICLONE_FORCE: 4, O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024, O_NOFOLLOW: 131072, O_NONBLOCK: 2048, S_IFMT: 61440, S_IFREG: 32768, S_IFDIR: 16384, S_IFLNK: 40960 };
const text = (b, o) => { b = wrap(b); const e = O(o).encoding; return e && e !== 'buffer' ? b.toString(e) : b; };
const data = (d, o) => (typeof d === 'string' ? Buffer.from(d, O(o).encoding || 'utf8') : ArrayBuffer.isView(d) ? Buffer.from(d.buffer, d.byteOffset, d.byteLength) : Buffer.from(String(d)));
class Kind {
  isFile() { return this._k === 1; }
  isDirectory() { return this._k === 2; }
  isSymbolicLink() { return this._k === 3; }
  isFIFO() { return this._k === 4 && (this.mode & 61440) === 4096; }
  isSocket() { return this._k === 4 && (this.mode & 61440) === 49152; }
  isBlockDevice() { return this._k === 4 && (this.mode & 61440) === 24576; }
  isCharacterDevice() { return this._k === 4 && (this.mode & 61440) === 8192; }
}
class Stats extends Kind {
  constructor(l, big) {
    super();
    const [k, size, m, mt, at, ct, bt, ino, dev, nlink, uid, gid] = l;
    Object.defineProperty(this, '_k', { value: k });
    const n = big ? (x) => BigInt(Math.trunc(x)) : (x) => x;
    Object.assign(this, { dev: n(dev), mode: n(m), nlink: n(nlink), uid: n(uid), gid: n(gid), rdev: n(0), blksize: n(4096), ino: big ? BigInt(ino) : Number(ino), size: n(size), blocks: n(Math.ceil(size / 512)), atimeMs: n(at), mtimeMs: n(mt), ctimeMs: n(ct), birthtimeMs: n(bt) });
    if (big) Object.assign(this, { atimeNs: BigInt(Math.round(at * 1000)) * 1000n, mtimeNs: BigInt(Math.round(mt * 1000)) * 1000n, ctimeNs: BigInt(Math.round(ct * 1000)) * 1000n, birthtimeNs: BigInt(Math.round(bt * 1000)) * 1000n });
    this.atime = new Date(at); this.mtime = new Date(mt); this.ctime = new Date(ct); this.birthtime = new Date(bt);
  }
}
class Dirent extends Kind { constructor(n, k, at) { super(); this.name = n; this.parentPath = at; this.path = at; Object.defineProperty(this, '_k', { value: k }); } }
const listed = (l, dir, o) => l.map(([n, k]) => (o.withFileTypes ? new Dirent(n, k, dir) : n));

// Each: [what the system is asked, with what, what's made of the answer]. As name(…, callback), nameSync(…) and promises.name(…).
const CALLS = {
  readFile: (p, o) => (typeof p === 'number' ? ['pread', [p, 2 ** 30], (b) => text(b, o)] : ['read', [P(p)], (b) => text(b, o)]),
  writeFile: (p, d, o) => ['write', [F(p), data(d, o), how(O(o).flag, 'w'), mode(O(o).mode, 0o666)]],
  appendFile: (p, d, o) => ['write', [F(p), data(d, o), how(O(o).flag, 'a'), mode(O(o).mode, 0o666)]],
  stat: (p, o) => ['stat', [P(p)], (l) => new Stats(l, O(o).bigint)],
  lstat: (p, o) => ['lstat', [P(p)], (l) => new Stats(l, O(o).bigint)],
  fstat: (fd, o) => ['fstat', [fd], (l) => new Stats(l, O(o).bigint)],
  mkdir: (p, o) => { if (typeof o !== 'object' || !o) o = { mode: o }; return ['mkdir', [P(p), !!o.recursive, mode(o.mode, 0o777)]]; },
  rm: (p, o) => ['rm', [P(p), !!O(o).recursive, !!O(o).force]],
  rmdir: (p) => ['rmdir', [P(p)]],
  unlink: (p) => ['unlink', [P(p)]],
  rename: (a, b) => ['rename', [P(a), P(b)]],
  copyFile: (a, b, m) => ['copy', [P(a), P(b), !!(m & 1)]],
  realpath: (p) => ['realpath', [P(p)]],
  readlink: (p) => ['readlink', [P(p)]],
  symlink: (t, p, k) => ['symlink', [P(t), P(p), k === 'dir' || k === 'junction']],
  link: (a, b) => ['link', [P(a), P(b)]],
  chmod: (p, m) => ['chmod', [P(p), mode(m, 0o666)]],
  utimes: (p, a, m) => ['utimes', [P(p), ms(a), ms(m)]],
  access: (p, m) => ['access', [P(p), m || 0]],
  mkdtemp: (p) => ['mkdtemp', [P(p)]],
  statfs: (p) => ['statfs', [P(p)], ([bsize, blocks, bfree, bavail]) => ({ type: 0, bsize, blocks, bfree, bavail, files: 0, ffree: 0 })],
  open: (p, f, m) => ['open', [P(p), how(f, 'r'), mode(m, 0o666)]],
  close: (fd) => ['close', [fd]],
  fsync: (fd) => ['fsync', [fd]],
  fdatasync: (fd) => ['fsync', [fd]],
  ftruncate: (fd, n) => ['ftruncate', [fd, n || 0]],
};
const plain = (e) => { Error.captureStackTrace?.(e, plain); return e; };
const now = ([what, args, fn]) => { const v = sys.job(what, args); return fn ? fn(v) : v; };
const later = ([what, args, fn]) => new Promise((ok, no) => sys.job(what, args, (e, v) => { if (e) no(e); else ok(fn ? fn(v) : v); }));
const fs = { constants, Stats, Dirent, promises: { constants }, F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };
const give = (name, now_, then) => {
  fs[`${name}Sync`] = now_;
  fs.promises[name] = async (...a) => then(...a);
  fs[name] = (...a) => { const cb = a.pop(); if (typeof cb !== 'function') throw Object.assign(new TypeError('The "cb" argument must be of type function.'), { code: 'ERR_INVALID_ARG_TYPE' }); then(...a).then((v) => process.nextTick(cb, null, v), (e) => process.nextTick(cb, e)); };
};
for (const [name, q] of Object.entries(CALLS)) give(name, (...a) => now(q(...a)), async (...a) => later(q(...a)));
{ // stat's own option, and what a whole folder takes
  const { statSync, lstatSync } = fs;
  const quiet = (f) => (p, o) => { if (o && o.throwIfNoEntry === false) { try { return f(p, o); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return undefined; throw e; } } return f(p, o); };
  fs.statSync = quiet(statSync); fs.lstatSync = quiet(lstatSync);
  const all = (l, dir, o, deep) => { const out = []; for (const x of l) { out.push(o.withFileTypes ? x : x.name); if (x.isDirectory()) for (const y of deep(path.join(dir, x.name))) out.push(o.withFileTypes ? y : path.join(x.name, y)); } return out; };
  give('readdir', (p, o) => {
    p = P(p); o = O(o);
    const l = sys.job('readdir', [p]);
    return o.recursive ? all(listed(l, p, { withFileTypes: true }), p, o, (d) => fs.readdirSync(d, o)) : listed(l, p, o);
  }, async (p, o) => {
    p = P(p); o = O(o);
    const l = await later(['readdir', [p]]);
    if (!o.recursive) return listed(l, p, o);
    const out = [];
    for (const x of listed(l, p, { withFileTypes: true })) { out.push(o.withFileTypes ? x : x.name); if (x.isDirectory()) for (const y of await fs.promises.readdir(path.join(p, x.name), o)) out.push(o.withFileTypes ? y : path.join(x.name, y)); }
    return out;
  });
  give('cp', (a, b, o) => {
    a = P(a); b = P(b); o = O(o);
    if (o.filter && !o.filter(a, b)) return;
    const s = (o.dereference ? fs.statSync : fs.lstatSync)(a);
    if (s.isDirectory()) { if (!o.recursive) throw Object.assign(new Error(`Recursive option not enabled, cannot copy a directory: ${a}`), { code: 'ERR_FS_EISDIR' }); fs.mkdirSync(b, { recursive: true }); for (const n of fs.readdirSync(a)) fs.cpSync(path.join(a, n), path.join(b, n), o); } else if (s.isSymbolicLink()) { fs.rmSync(b, { force: true }); fs.symlinkSync(fs.readlinkSync(a), b); } else {
      fs.mkdirSync(path.dirname(b), { recursive: true });
      if (o.force === false && fs.existsSync(b)) { if (o.errorOnExist) throw Object.assign(new Error(`Target already exists: ${b}`), { code: 'ERR_FS_CP_EEXIST' }); return; }
      fs.copyFileSync(a, b);
      if (o.preserveTimestamps) fs.utimesSync(b, s.atime, s.mtime);
    }
  }, async (...a) => fs.cpSync(...a));
}
fs.realpathSync.native = fs.realpathSync; fs.realpath.native = fs.realpath;
fs.existsSync = (p) => { try { sys.job('stat', [P(p)]); return true; } catch (_) { return false; } };
fs.exists = (p, cb) => process.nextTick(cb, fs.existsSync(p));
// (fd, buffer, offset, length, position) or (fd, buffer, {offset, length, position})
const slot = (b, off, len, pos) => { if (off && typeof off === 'object') ({ offset: off, length: len, position: pos } = off); off = off ?? 0; len = len ?? b.byteLength - off; return [Buffer.from(b.buffer, b.byteOffset, b.byteLength), off, len, typeof pos === 'number' && pos >= 0 ? pos : typeof pos === 'bigint' && pos >= 0n ? Number(pos) : undefined]; };
fs.readSync = (fd, b, ...a) => { const [to, off, len, pos] = slot(b, ...a), got = sys.job('pread', [fd, len, pos]); to.set(got, off); return got.length; };
fs.read = (fd, b, ...a) => { const cb = a.pop(), [to, off, len, pos] = slot(b, ...a); sys.job('pread', [fd, len, pos], (e, got) => { if (e) return cb(e); to.set(got, off); return cb(null, got.length, b); }); };
const put = (d, ...a) => { if (typeof d === 'string') { const b = Buffer.from(d, typeof a[1] === 'string' ? a[1] : 'utf8'); return [b, typeof a[0] === 'number' ? a[0] : undefined]; } const [b, off, len, pos] = slot(d, ...a); return [b.subarray(off, off + len), pos]; };
fs.writeSync = (fd, d, ...a) => { const [b, pos] = put(d, ...a); sys.job('pwrite', [fd, b, pos]); return b.length; };
fs.write = (fd, d, ...a) => { const cb = a.pop(), [b, pos] = put(d, ...a); sys.job('pwrite', [fd, b, pos], (e) => (e ? cb(e) : cb(null, b.length, d))); };
fs.truncateSync = (p, n) => { const fd = fs.openSync(p, 'r+'); try { fs.ftruncateSync(fd, n); } finally { fs.closeSync(fd); } };
fs.promises.truncate = async (p, n) => { const h = await fs.promises.open(p, 'r+'); try { await h.truncate(n); } finally { await h.close(); } };
fs.lutimes = fs.utimes; fs.lchownSync = fs.chownSync = fs.fchmodSync = () => {}; fs.promises.chown = async () => {};

class FileHandle extends EE {
  constructor(fd) { super(); this.fd = fd; this.pos = 0; }
  async read(b, ...a) { if (!b || !ArrayBuffer.isView(b)) { const o = b || {}; b = o.buffer || Buffer.alloc(16384); a = [o]; } const [to, off, len, pos] = slot(b, ...a), got = await later(['pread', [this.fd, len, pos]]); to.set(got, off); return { bytesRead: got.length, buffer: b }; }
  async write(d, ...a) { const [b, pos] = put(d, ...a); await later(['pwrite', [this.fd, b, pos]]); return { bytesWritten: b.length, buffer: d }; }
  async readFile(o) { const l = []; for (;;) { const b = await later(['pread', [this.fd, 1 << 20]]); if (!b.length) break; l.push(b); } return text(Buffer.concat(l), o); }
  async writeFile(d, o) { await later(['pwrite', [this.fd, data(d, o)]]); }
  async appendFile(d, o) { return this.writeFile(d, o); }
  stat(o) { return fs.promises.fstat(this.fd, o); }
  sync() { return fs.promises.fsync(this.fd); }
  datasync() { return fs.promises.fsync(this.fd); }
  truncate(n) { return fs.promises.ftruncate(this.fd, n); }
  async close() { if (this.fd < 0) return; const fd = this.fd; this.fd = -1; await fs.promises.close(fd); this.emit('close'); }
  createReadStream(o) { return new ReadStream('', { ...o, handle: this }); }
  createWriteStream(o) { return new WriteStream('', { ...o, handle: this }); }
  [Symbol.asyncDispose]() { return this.close(); }
}
{ const { open } = fs.promises; fs.promises.open = async (...a) => new FileHandle(await open(...a)); }
)js" R"js(
class ReadStream extends Readable {
  constructor(p, o) {
    o = O(o);
    super({ highWaterMark: o.highWaterMark || 65536, encoding: o.encoding, signal: o.signal, emitClose: o.emitClose !== false, autoDestroy: o.autoClose !== false });
    this.path = p; this.fd = o.handle ? o.handle.fd : o.fd ?? null; this.handle = o.handle; this.flags = o.flags || 'r'; this.auto = o.autoClose !== false; this.start = o.start; this.end = o.end ?? Infinity; this.pos = o.start ?? (this.fd === null ? 0 : undefined); this.left = this.end - (o.start || 0) + 1; this.bytesRead = 0; this.pending = this.fd === null;
    if (this.fd !== null && typeof this.fd === 'object') { this.handle = this.fd; this.fd = this.handle.fd; }
    if (this.fd === null) {
      this._s.wait = [];
      fs.open(p, this.flags, 0o666, (e, fd) => { const w = this._s.wait; this._s.wait = null; if (e) return this.destroy(e); this.fd = fd; this.pending = false; if (this.destroyed) return fs.close(fd, () => {}); this.emit('open', fd); this.emit('ready'); for (const f of w) f(); return undefined; });
    }
  }
  _read(n) {
    n = Math.min(n, this.left);
    if (n <= 0) { this.push(null); return; }
    this._busy = true;
    sys.job('pread', [this.fd, n, this.pos], (e, b) => {
      this._busy = false;
      if (this._shut) { this._shut(); return; }
      if (e) { this.destroy(e); return; }
      if (this.pos !== undefined) this.pos += b.length;
      this.left -= b.length; this.bytesRead += b.length;
      this.push(b.length ? wrap(b) : null);
    });
  }
  _destroy(e, cb) { const go = () => { if (this.fd === null || !this.auto) return cb(e); const fd = this.fd; this.fd = null; if (this.handle) return this.handle.close().then(() => cb(e), (x) => cb(e || x)); return fs.close(fd, (x) => cb(e || x)); }; if (this._busy) this._shut = go; else go(); }
  close(cb) { if (cb) this.once('close', cb); this.destroy(); }
}
class WriteStream extends Writable {
  constructor(p, o) {
    o = O(o);
    super({ highWaterMark: o.highWaterMark || 65536, signal: o.signal, emitClose: o.emitClose !== false, autoDestroy: o.autoClose !== false });
    this.path = p; this.fd = o.handle ? o.handle.fd : o.fd ?? null; this.handle = o.handle; this.auto = o.autoClose !== false; this.pos = o.start; this.bytesWritten = 0; this.pending = this.fd === null;
    if (o.encoding) this.setDefaultEncoding(o.encoding);
    if (this.fd === null) {
      this._s.wait = [];
      fs.open(p, o.flags || 'w', mode(o.mode, 0o666), (e, fd) => { const w = this._s.wait; this._s.wait = null; if (e) return this.destroy(e); this.fd = fd; this.pending = false; if (this.destroyed) return fs.close(fd, () => {}); this.emit('open', fd); this.emit('ready'); for (const f of w) f(); return undefined; });
    }
  }
  _put(b, cb) { this._busy = true; sys.job('pwrite', [this.fd, b, this.pos], (e) => { this._busy = false; if (this._shut) { cb(e); this._shut(); return; } if (!e) { this.bytesWritten += b.length; if (this.pos !== undefined) this.pos += b.length; } cb(e); }); }
  _write(b, e, cb) { this._put(b, cb); }
  _writev(l, cb) { this._put(Buffer.concat(l.map((x) => x.chunk)), cb); }
  _destroy(e, cb) { const go = () => { if (this.fd === null || !this.auto) return cb(e); const fd = this.fd; this.fd = null; if (this.handle) return this.handle.close().then(() => cb(e), (x) => cb(e || x)); return fs.close(fd, (x) => cb(e || x)); }; if (this._busy) this._shut = go; else go(); }
  close(cb) { if (cb) { if (this.closed) return process.nextTick(cb); this.once('close', cb); } if (!this.auto) this.once('finish', () => this.destroy()); this.end(); return undefined; }
}
Object.assign(fs, { ReadStream, WriteStream, createReadStream: (p, o) => new ReadStream(p === '' ? '' : P(p), o), createWriteStream: (p, o) => new WriteStream(p === '' ? '' : P(p), o) });

class FSWatcher extends EE {
  constructor(p, o, fn) {
    super();
    if (fn) this.on('change', fn);
    this.id = sys.watch(P(p), !!o.recursive, (what, name) => { if (what === 'error') this.emit('error', Object.assign(new Error(name), { code: name.split(':')[0] })); else this.emit('change', what, name === '' ? null : process.platform === 'win32' ? name.replace(/\//g, '\\') : name); });
    if (o.persistent === false) this.unref();
    if (o.signal) o.signal.addEventListener('abort', () => this.close(), { once: true });
  }
  close() { if (!this.id) return; sys.of(this.id, 'drop'); this.id = 0; process.nextTick(() => this.emit('close')); }
  ref() { sys.of(this.id, 'ref', true); return this; }
  unref() { sys.of(this.id, 'ref', false); return this; }
}
fs.FSWatcher = FSWatcher;
fs.watch = (p, o, fn) => { if (typeof o === 'function') { fn = o; o = {}; } return new FSWatcher(p, O(o), fn); };
const polls = new Map();
fs.watchFile = (p, o, fn) => { if (typeof o === 'function') { fn = o; o = {}; } const at = () => fs.statSync(p, { throwIfNoEntry: false }) || new Stats([0, 0, 0, 0, 0, 0, 0, '0', 0, 0, 0, 0]); let was = at(); const t = setInterval(() => { const is = at(); if (is.mtimeMs !== was.mtimeMs || is.size !== was.size || is.ino !== was.ino) { const old = was; was = is; fn(is, old); } }, O(o).interval || 5007); if (O(o).persistent === false) t.unref(); polls.set(fn, [p, t]); };
fs.unwatchFile = (p, fn) => { for (const [f, [q, t]] of polls) if (q === p && (!fn || f === fn)) { clearInterval(t); polls.delete(f); } };
// * ? [ab] {a,b} and **, from a folder on
fs.globSync = (pat, o = {}) => {
  const out = [], cwd = o.cwd || process.cwd();
  const re = (s) => new RegExp(`^${s.replace(/[.+^$()|\\]/g, '\\$&').replace(/\*/g, '[^/\\\\]*').replace(/\?/g, '[^/\\\\]').replace(/\{([^}]*)\}/g, (_, l) => `(?:${l.split(',').join('|')})`)}$`, process.platform === 'win32' ? 'i' : '');
  const go = (dir, said, rest) => {
    if (!rest.length) { if (said) out.push(said); return; }
    const [p, ...more] = rest, join = (n) => (said ? (/[\\/]$/.test(said) ? said + n : said + path.sep + n) : n);
    if (p === '**') { go(dir, said, more); let l = []; try { l = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { /* none */ } for (const x of l) if (x.isDirectory()) go(path.join(dir, x.name), join(x.name), rest); return; }
    if (!/[*?[{]/.test(p)) { if (fs.existsSync(path.join(dir, p))) go(path.join(dir, p), join(p), more); return; }
    let l = []; try { l = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    const r = re(p);
    for (const x of l) if (r.test(x.name) && (x.name[0] !== '.' || p[0] === '.') && (!more.length || !x.isFile())) go(path.join(dir, x.name), join(x.name), more);
  };
  for (const one of [].concat(pat)) { const abs = path.isAbsolute(one), root = abs ? path.parse(one).root : ''; go(abs ? root : cwd, root, one.slice(root.length).split(process.platform === 'win32' ? /[\\/]/ : /\//).filter(Boolean)); }
  return [...new Set(out)];
};
module.exports = fs;
)js"
