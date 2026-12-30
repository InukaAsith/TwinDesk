// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The packaged app's own modules read from one file. A start loads about 240 of them: one open each, one
// more each for Node's compile cache, and an antivirus looks at every one, which was seconds on a cold
// start. app.pack (tools/make-apppack.js, made with the package) has their text, and code.cache in the
// settings folder what V8 made of it, written once after a start that had none.
//
// Only where the text comes from changes: names, require(), its cache, stack traces are Node's own. No
// app.pack (a checkout), or a file it doesn't have: read from disk as ever.
//
//   start(root) first thing in main.js; use(root, cacheDir) → true with a pack.
//
// app.pack:   'TDPACK1\n', the index's length (u32), the index {hash, files: {path: [at, bytes, 1: Latin-1]}},
//             the texts (tools/lean-js.js).
// code.cache: 'TDCODE1\n', the same, its index {key, files}, V8's data.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const HEAD = 12;
const SAVE_AFTER_MS = 20000; // once the start is long over
const SLICE_MS = 8;

function readIndex(buf, magic) {
  if (buf.length < HEAD || buf.toString('latin1', 0, 8) !== magic) return null;
  const n = buf.readUInt32LE(8);
  return HEAD + n > buf.length ? null : { index: JSON.parse(buf.toString('utf8', HEAD, HEAD + n)), base: HEAD + n };
}

function write(file, magic, index, parts) {
  const json = Buffer.from(JSON.stringify(index));
  const head = Buffer.alloc(HEAD);
  head.write(magic, 0, 'latin1');
  head.writeUInt32LE(json.length, 8);
  const tmp = `${file}.${process.pid}.tmp`;
  return fs.promises.writeFile(tmp, Buffer.concat([head, json, ...parts])).then(() => fs.promises.rename(tmp, file)).catch((e) => fs.promises.unlink(tmp).catch(() => {}).then(() => { throw e; }));
}

// The pack's index and where its texts start, its file kept open: a package replaced under a running app
// (an upgrade) can't give it modules of two versions.
function openPack(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(HEAD);
    fs.readSync(fd, head, 0, HEAD, 0);
    const buf = Buffer.alloc(HEAD + head.readUInt32LE(8));
    fs.readSync(fd, buf, 0, buf.length, 0);
    const r = readIndex(buf, 'TDPACK1\n');
    if (!r) throw new Error('not a pack');
    return { fd, ...r };
  } catch (e) { fs.closeSync(fd); throw e; }
}

function use(root, cacheDir) {
  let pack;
  try { pack = openPack(path.join(root, 'app.pack')); } catch (_) { return false; }
  const files = new Map(Object.entries(pack.index.files).map(([k, v]) => [path.join(root, k), v]));
  const cacheFile = cacheDir && path.join(cacheDir, 'code.cache');
  const key = `${pack.index.hash} ${process.versions.v8} ${process.arch}`;
  let cache = null; // {buf, base, index}
  if (cacheFile) {
    try {
      const buf = fs.readFileSync(cacheFile);
      const r = readIndex(buf, 'TDCODE1\n');
      if (r && r.index.key === key) cache = { buf, ...r };
    } catch (_) { /* the first start, or a damaged one: made again below */ }
  }
  let scripts = new Map(); // path in the pack -> its script, until the cache is written
  let fresh = 0; // compiled without the cache

  const text = (at) => {
    const b = Buffer.allocUnsafe(at[1]);
    if (fs.readSync(pack.fd, b, 0, b.length, pack.base + at[0]) !== b.length) throw new Error('app.pack is cut short');
    return b.toString(at[2] ? 'latin1' : 'utf8');
  };

  const fromDisk = Module._extensions['.js'];
  Module._extensions['.js'] = function (module, filename) {
    const at = files.get(filename);
    if (!at) return fromDisk(module, filename);
    const name = path.relative(root, filename);
    const hit = cache && cache.index.files[name];
    const cachedData = hit ? cache.buf.subarray(cache.base + hit[0], cache.base + hit[0] + hit[1]) : undefined;
    const script = new vm.Script(Module.wrap(text(at)), { filename, cachedData });
    if (!hit || script.cachedDataRejected) fresh++;
    if (scripts) scripts.set(name, script);
    const require = (id) => module.require(id);
    require.resolve = (id, o) => Module._resolveFilename(id, module, false, o);
    require.resolve.paths = (id) => Module._resolveLookupPaths(id, module);
    require.main = process.mainModule;
    require.extensions = Module._extensions;
    require.cache = Module._cache;
    script.runInThisContext().call(module.exports, module.exports, require, module, filename, path.dirname(filename));
  };

  // './x' and '../x.js' from a packed module to another: known without asking the disk.
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (id, parent, ...rest) {
    if (id[0] === '.' && parent && parent.filename) {
      const p = path.resolve(path.dirname(parent.filename), id);
      if (files.has(p)) return p;
      if (id[id.length - 1] !== '/' && !path.extname(p) && files.has(p + '.js')) return p + '.js';
    }
    return resolve.call(this, id, parent, ...rest);
  };

  if (cacheFile) {
    const t = setTimeout(() => save().catch(() => {}), use.saveAfter || SAVE_AFTER_MS);
    if (t.unref) t.unref();
  }
  // What V8 has compiled by now, functions included, in small slices; only when a start had to compile.
  async function save() {
    const list = [...scripts];
    scripts = null; // what's loaded from now on is compiled as it comes
    cache = null;
    if (fresh < 5) return false;
    const index = { key, files: {} };
    const parts = [];
    let at = 0, since = Date.now();
    for (const [name, script] of list) {
      const b = script.createCachedData();
      index.files[name] = [at, b.length];
      parts.push(b);
      at += b.length;
      if (Date.now() - since > SLICE_MS) { await new Promise((r) => { setTimeout(r, 30); }); since = Date.now(); }
    }
    await write(cacheFile, 'TDCODE1\n', index, parts);
    return true;
  }
  return true;
}

// First thing in main.js, before its other modules. Without a pack: Node's own compile cache, as before.
function start(root) {
  try {
    const { app } = require('electron');
    if (use(root, app.commandLine.hasSwitch('user-data-dir') ? app.getPath('userData') : path.join(app.getPath('appData'), 'MacShare'))) return;
  } catch (_) { /* as without one */ }
  if (typeof Module.enableCompileCache === 'function') Module.enableCompileCache();
}

module.exports = { start, use, write };
