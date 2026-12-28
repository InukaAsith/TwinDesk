// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Received files (Windows, Linux): the folder where files arrive that weren't dropped on
// a folder — Send files from another computer or a phone, the phone's Share, and what's saved from a
// phone's Files and Photos — settings.files.receivedFolder, '' = Downloads. A chosen folder that
// isn't there now (a drive that's unplugged) gives Downloads meanwhile, it isn't made again.
'use strict';

const fs = require('fs');
const path = require('path');

// For a while, another folder: Explorer's Import from phone and Capture from phone (explorer.js)
// put what comes from the phone in the folder that was right-clicked. {dir, until, why} | null
let redirect = null;
function redirectTo(dir, ms, why = '') {
  redirect = dir && path.isAbsolute(dir) ? { dir, until: Date.now() + ms, why } : null;
}
function redirected() {
  if (redirect && (Date.now() > redirect.until || !isDir(redirect.dir))) redirect = null;
  return redirect;
}
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch (_) { return false; } };

// The folder to use now. downloads: app.getPath('downloads').
function receivedDir(settings, downloads) {
  const r = redirected();
  if (r) return r.dir;
  const f = settings && settings.files && settings.files.receivedFolder;
  if (typeof f === 'string' && f && path.isAbsolute(f)) {
    try {
      if (fs.statSync(f).isDirectory()) return f;
    } catch (_) { /* not there now */ }
  }
  return downloads;
}

// settings.js: a saved value as kept ('' = Downloads).
function normalizeFolder(v) {
  return typeof v === 'string' && v.length <= 1000 && path.isAbsolute(v) ? v : '';
}

// A name capped in bytes, as a folder counts them (255 at most, and a temp suffix still has to
// fit): capped in characters, 100 emoji were 200 of them but 400 bytes, and the file never
// landed. The extension is kept, no character is cut in half, and the cut leaves no trailing
// dot or space (Windows strips those, so the name on disk wouldn't be the name kept).
function capName(name, maxBytes = 200) {
  const ext = path.extname(name);
  const keep = ext && ext !== '.' && Buffer.byteLength(ext) <= 20 && !name.slice(0, name.length - ext.length).endsWith('.') ? ext : '';
  let stem = keep ? name.slice(0, name.length - keep.length) : name;
  const room = maxBytes - Buffer.byteLength(keep);
  if (Buffer.byteLength(stem) > room) {
    let out = ''; let bytes = 0;
    for (const ch of stem) { const n = Buffer.byteLength(ch); if (bytes + n > room) break; out += ch; bytes += n; }
    stem = out.replace(/[. ]+$/, '');
  } else if (!keep) stem = stem.replace(/[. ]+$/, ''); // short enough with an extension: as it is, a folder made before keeps its name
  return stem ? stem + keep : '';
}

// A name is taken when anything is there, a link included: existsSync follows links, so a link
// whose target is gone looked free, and a file could replace the link or be written where it pointed.
function taken(p) {
  try { fs.lstatSync(p); return true; } catch (e) { return e.code !== 'ENOENT'; }
}

// "name.txt" → "name 2.txt", "name 3.txt"… while taken. reserved: paths other transfers have claimed
// but not written yet; fold: compare them in lower case (the disks of Windows and the Mac ignore case).
function uniquePath(dir, name, reserved = new Set(), fold = process.platform !== 'linux') {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  const key = (p) => (fold ? p.toLowerCase() : p);
  let p = path.join(dir, name);
  for (let i = 2; taken(p) || reserved.has(key(p)); i++) p = path.join(dir, base + ' ' + i + ext);
  return p;
}

// A finished temp file to its place: moved, or copied when it's on another drive. Never over
// something already there (a copy follows a link, so it's refused rather than written through it).
function placeFile(tmp, dest) {
  if (taken(dest)) throw Object.assign(new Error('already there: ' + path.basename(dest)), { code: 'EEXIST' });
  try {
    fs.renameSync(tmp, dest);
  } catch (e) {
    if (e.code !== 'EXDEV' && e.code !== 'EPERM') throw e;
    fs.copyFileSync(tmp, dest, fs.constants.COPYFILE_EXCL);
    fs.rmSync(tmp, { force: true });
  }
}

// A file inside a received folder: dir/…segs, or a numbered name beside it when that path is taken
// or another file of the same batch already has it ("a?.txt" and "a*.txt" both clean up to "a_.txt").
// seen: the batch's own paths (kept in it, as compared: lower case when fold).
function batchPath(dir, segs, seen, fold = process.platform !== 'linux') {
  const want = path.join(dir, ...segs);
  const key = (p) => (fold ? p.toLowerCase() : p);
  const p = seen.has(key(want)) || taken(want) ? uniquePath(path.dirname(want), path.basename(want), seen, fold) : want;
  seen.add(key(p));
  return p;
}

// What a crash or a kill left half written: TwinDesk's own temp files ("*.macshare-part", and with
// plainPart, in TwinDesk's own incoming folder, "*.part") in dir itself, not below it, that nothing has
// written to for a day. By when each was last written, not made: a long transfer cut off a minute ago
// is still being resumed. Plain files only, never what a link points to. → how many went.
const DAY = 24 * 3600 * 1000;
// keep: a Set of paths to leave (the files that can go on, shared/partials.js, which cleans its own).
function sweepParts(dir, { plainPart = false, olderMs = DAY, now = Date.now(), keep = null } = {}) {
  let n = 0;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return 0; }
  for (const name of names) {
    if (!/\.macshare-part$/.test(name) && !(plainPart && /\.part$/.test(name))) continue;
    const p = path.join(dir, name);
    if (keep && keep.has(p)) continue;
    try {
      const st = fs.lstatSync(p);
      if (!st.isFile() || now - st.mtimeMs < olderMs) continue;
      fs.rmSync(p, { force: true });
      n++;
    } catch (_) { /* gone, or not ours to remove */ }
  }
  return n;
}

// At start, a little later (nothing waits on it): the app's incoming folder and the received folder.
function sweepLater(incoming, received, partials = null) {
  const t = setTimeout(() => {
    if (partials) partials.prune();
    const keep = partials ? partials.paths : null;
    const n = (incoming ? sweepParts(incoming, { plainPart: true }) : 0) + (received ? sweepParts(received, { keep }) : 0);
    if (n) console.log(`[files] removed ${n} half-received file${n === 1 ? '' : 's'} left from before`);
  }, 30000);
  if (t.unref) t.unref();
}

// Files › Recent: a received item dragged out of the window (webContents.startDrag). recent: the receiver's
// list; at: the entry's time, never a path from the page. A batch of several goes whole: `all`, its paths,
// which stays out of the state sent to the page (not enumerable).
function dragOut(sender, recent, at) {
  const r = (Array.isArray(recent) ? recent : []).find((x) => x && x.at === at && x.ok !== false && x.path);
  if (!r) return false;
  const files = (r.all || [r.path]).filter((p) => fs.existsSync(p)).slice(0, 1000);
  if (!files.length) return false;
  const { nativeImage } = require('electron');
  const os = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux';
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', os, 'assets', 'sidebar-icon@2x.png')).resize({ width: 48 });
  try { sender.startDrag({ file: files[0], ...(files.length > 1 ? { files } : {}), icon }); } catch (_) { return false; } // let go meanwhile
  return true;
}
const keepAll = (entry, all) => { if (Array.isArray(all) && all.length > 1) Object.defineProperty(entry, 'all', { value: all.slice() }); };

module.exports = { dragOut, keepAll, receivedDir, normalizeFolder, redirectTo, redirected, taken, uniquePath, placeFile, batchPath, sweepParts, sweepLater, capName };
