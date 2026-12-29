// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photo backup (Photos › settings, Mac, Windows and Linux, off by default): the albums picked on a
// phone are copied into a folder here, each album in a folder of its own (Pictures/TwinDesk/<phone>/
// <album> unless another folder is chosen), photos and, if picked, videos. Optional, also off: an
// item removed on the phone goes to this computer's Trash too (only a file this backup made and
// that wasn't changed here). Nothing else is ever deleted, and nothing here is sent to the phone.
//
// Light by design: this file is required only while backup is on for a phone (phonehub.js reads
// photo-backup.json when a phone connects, nothing else) or its settings are open. It has no timer
// of its own and never polls: a pass runs when the phone connects, when its settings change, or when
// the phone says its library changed (media.changed, sent only while hub.policy says backup), at
// most one pass at a time. It copies one file at a time over the phone's normal files path (never
// over Bluetooth), waits while other files are moving, and a lost connection costs that one file.
//
// The phone: media.index (an album's items, light), media.backup (one file, as file.offer drop
// 'backup' of a batch this computer asked for: the receiver puts it straight into the album's folder
// without showing, Recent or notifications) and media.has (which of these are still there).
//
// opts: file (the state, JSON), pictures (the user's Pictures folder), receiver() → the file
// receiver (expectBackup(batch, dir), its 'backup' event {batch, ok, placed}, busy()), trash(path) →
// Promise, chooseFolder() → Promise<string>, reveal(path).
'use strict';

const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const P = require('./protocol.js');
const { capName } = require('./received.js');

const T = P.T;
const PAGE = 500; // items per media.index
const MAX_PAGES = 400; // 200 000 items per album at most
const ANSWER_MS = 30000; // a media.index or media.has answer
const FILE_MS = 120000; // one file's wait, plus 2 s a MB
const BUSY_WAIT_MS = 2000; // while other files move, look again after this long
const SAVE_EVERY = 20;
const RETRY_AFTER_MS = 6 * 3600000; // a file that failed: not asked again before this
const MIN_PASS_GAP_MS = 60000; // the phone says changed often while photos are taken: a pass a minute at most
const KEY = /^[A-Za-z0-9/_:.\-]{1,80}$/;
const ALBUM = KEY;

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
// A name as a folder name on every system: no separators, nothing Windows refuses, never '.' or '..'.
function folderName(s, fallback) {
  const n = capName([...String(s || '').replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ').replace(/[. ]+$/, '').replace(/\s+/g, ' ').trim()].slice(0, 80).join(''), 240);
  return !n || /^\.+$/.test(n) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? fallback : n;
}
const fileName = (s) => {
  const n = String(s || '').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim().slice(0, 10000);
  if (!n || /^\.+$/.test(n)) return '';
  return capName(/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n) ? '_' + n : n);
};
const sizeOf = (p) => { try { const st = fs.statSync(p); return st.isFile() ? st.size : -1; } catch (_) { return -1; } };

class PhotoBackup extends EventEmitter {
  constructor(hub, opts) {
    super();
    this.hub = hub;
    this.opts = opts;
    this.now = opts.now || Date.now;
    this.data = PhotoBackup.read(opts.file);
    this.running = false;
    this.again = false;
    this.lastPass = 0;
    this.status = {}; // phone id -> {state: 'idle'|'looking'|'copying'|'waiting'|'error', left, error}
    this.waits = new Map(); // what an answer resolves: 'index:<album>:<before>' | 'has' | 'batch:<id>'
    this.wired = null; // the receiver whose 'backup' events we hear
    this.dirty = 0;
    this.stopped = false;
  }

  // The saved state ({phones: {<id>: {on, name, albums: {id: name}, videos, deletes, folder, done: {key: {p, s, a}}, failed: {key: at}}}}).
  static read(file) {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (d && typeof d === 'object' && d.phones && typeof d.phones === 'object') return d;
    } catch (_) { /* none yet */ }
    return { phones: {} };
  }

  // Whether backup is on for any phone (phonehub.js, at a connection: loads this file only then).
  static anyOn(file) {
    try {
      if (!fs.existsSync(file)) return false;
      return Object.values(PhotoBackup.read(file).phones).some((p) => p && p.on);
    } catch (_) { return false; }
  }

  _save() {
    this.dirty = 0;
    const tmp = `${this.opts.file}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.opts.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.opts.file);
    } catch (e) {
      console.error(`[backup] save: ${e.message}`);
      try { fs.rmSync(tmp, { force: true }); } catch (_) { /* nothing */ }
    }
  }

  get phone() { return this.hub.phone; }
  get phoneId() { const c = this.phone; return c ? str(c.deviceId || c.id, 64) : ''; }

  // This phone's settings (made, all off, the first time).
  _cfg(id = this.phoneId) {
    if (!id) return null;
    let c = this.data.phones[id];
    if (!c || typeof c !== 'object') c = this.data.phones[id] = {};
    if (typeof c.on !== 'boolean') c.on = false;
    if (!c.albums || typeof c.albums !== 'object') c.albums = {};
    if (typeof c.videos !== 'boolean') c.videos = false;
    if (typeof c.deletes !== 'boolean') c.deletes = false;
    if (typeof c.folder !== 'string') c.folder = '';
    if (!c.done || typeof c.done !== 'object') c.done = {};
    if (!c.failed || typeof c.failed !== 'object') c.failed = {};
    if (this.phone && this.phone.name) c.name = str(this.phone.name, 100);
    return c;
  }

  folderOf(c) {
    return c.folder && path.isAbsolute(c.folder) ? c.folder : path.join(this.opts.pictures, 'TwinDesk', folderName(c.name, 'Phone'));
  }

  // The phone can (its app says media.backup) and the link isn't Bluetooth.
  _can() {
    const c = this.phone;
    const st = this.hub.state;
    return !!(c && c.transport !== 'ble' && this.hub.settings.media && st && st.media && st.media.backup);
  }

  // ---- from the window: {a: 'set', on?, videos?, deletes?, albums?: {id: name}} | {a: 'folder'} | {a: 'default'} | {a: 'show'} | {a: 'now'} ----
  async act(r) {
    const c = this._cfg();
    if (!c || !r || typeof r !== 'object') return;
    switch (r.a) {
      case 'set': {
        if (typeof r.on === 'boolean') c.on = r.on;
        if (typeof r.videos === 'boolean') c.videos = r.videos;
        if (typeof r.deletes === 'boolean') c.deletes = r.deletes;
        if (r.albums && typeof r.albums === 'object') {
          const albums = {};
          for (const [id, name] of Object.entries(r.albums).slice(0, 200)) if (ALBUM.test(id)) albums[id] = str(name, 100) || id;
          c.albums = albums;
        }
        this._save();
        this.hub.policy(); // the phone watches its library only while this is on
        this.emit('change');
        if (c.on) this.kick(true);
        return;
      }
      case 'folder': {
        const dir = this.opts.chooseFolder ? await this.opts.chooseFolder() : '';
        if (!dir || !path.isAbsolute(dir)) return;
        c.folder = dir;
        c.done = {}; // a new folder: what's there is looked at again (files of the same name and size count as backed up)
        this._save();
        this.emit('change');
        if (c.on) this.kick(true);
        return;
      }
      case 'default':
        c.folder = '';
        c.done = {};
        this._save();
        this.emit('change');
        if (c.on) this.kick(true);
        return;
      case 'show': {
        const dir = this.folderOf(c);
        try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* shown if it can be */ }
        if (this.opts.reveal) this.opts.reveal(dir);
        return;
      }
      case 'now':
        c.failed = {};
        return this.kick(true);
      default:
    }
  }

  // Whether this phone's backup wants the phone to watch its library (hub.policy backup).
  get wanted() {
    const id = this.phoneId;
    const c = id && this.data.phones[id];
    return !!(c && c.on && Object.keys(c.albums || {}).length);
  }

  get view() {
    const id = this.phoneId;
    if (!id) return null;
    const c = this._cfg(id);
    const st = this.status[id] || { state: 'idle' };
    return {
      can: this._can(), ble: !!(this.phone && this.phone.transport === 'ble'), on: c.on, videos: c.videos, deletes: c.deletes, albums: c.albums,
      folder: this.folderOf(c), custom: !!c.folder, done: Object.keys(c.done).length, state: st.state, left: st.left || 0, error: st.error || '', last: c.last || 0,
    };
  }

  // ---- the phone's answers (phonehub.js passes media.index, media.has, media.backup, media.changed) ----
  onAnswer(m) {
    if (m.t === T.MEDIA_CHANGED) return this.kick(false);
    if (m.t === T.MEDIA_INDEX) return this._resolve(`index:${str(m.album, 80)}:${str(m.before, 80)}`, m);
    if (m.t === T.MEDIA_HAS) return this._resolve('has', m);
    if (m.t === T.MEDIA_BACKUP && m.ok === false) return this._resolve(`batch:${str(m.batch, 64)}`, { ok: false, gone: !!m.gone });
  }

  _resolve(k, v) {
    const w = this.waits.get(k);
    if (w) { this.waits.delete(k); w(v); }
  }

  _wait(k, ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (this.waits.get(k) === done) { this.waits.delete(k); resolve(null); } }, ms);
      const done = (v) => { clearTimeout(timer); resolve(v); };
      this.waits.set(k, done);
    });
  }

  _wire() {
    const r = this.opts.receiver && this.opts.receiver();
    if (!r || r === this.wired) return r;
    this._unwire();
    this._onBatch = this._onBatch || ((b) => this._resolve(`batch:${b.batch}`, b));
    // The Mac's Drop is an EventEmitter; Windows' and Linux' FileRecv take a callback.
    if (typeof r.on === 'function') r.on('backup', this._onBatch); else r.onBackup = this._onBatch;
    this.wired = r;
    return r;
  }

  _unwire() {
    const r = this.wired;
    if (!r || !this._onBatch) return;
    if (typeof r.removeListener === 'function') r.removeListener('backup', this._onBatch);
    else if (r.onBackup === this._onBatch) r.onBackup = null;
    this.wired = null;
  }

  // The phone connected, a setting changed, or the phone's library changed: a pass (now, or once the
  // one running ends). Not forced: no sooner than a minute after the last.
  kick(force) {
    if (this.stopped || !this.wanted || !this._can()) return;
    if (this.running) { this.again = true; return; }
    const gap = this.lastPass + MIN_PASS_GAP_MS - this.now();
    if (!force && gap > 0) {
      if (!this.later) this.later = setTimeout(() => { this.later = null; this.kick(true); }, gap);
      return;
    }
    this.running = true;
    this._pass().catch((e) => console.error(`[backup] ${e.message}`)).finally(() => {
      this.running = false;
      this.lastPass = this.now();
      if (this.dirty) this._save();
      if (this.again) { this.again = false; this.kick(false); }
    });
  }

  // The phone went away or this computer quits: whatever waits gives up.
  stop() {
    if (this.later) { clearTimeout(this.later); this.later = null; }
    for (const w of this.waits.values()) w(null);
    this.waits.clear();
  }

  shutdown() {
    this.stopped = true;
    this.stop();
    this._unwire();
    if (this.dirty) this._save();
  }

  _set(id, s) {
    this.status[id] = s;
    this.emit('change');
  }

  _send(m) {
    if (!this.phone) return false;
    this.hub.server.sendToClient(m);
    return true;
  }

  async _pass() {
    const id = this.phoneId;
    const c = this._cfg(id);
    if (!c || !c.on) return;
    const receiver = this._wire();
    if (!receiver) return;
    this._set(id, { state: 'looking' });
    const root = this.folderOf(c);
    const seen = new Set(); // keys found in the picked albums
    let complete = true;
    const todo = [];
    for (const [album, name] of Object.entries(c.albums)) {
      let before = '';
      for (let page = 0; page < MAX_PAGES; page++) {
        if (!this._live(id)) return this._set(id, { state: 'waiting' });
        const wait = this._wait(`index:${album}:${before}`, ANSWER_MS);
        this._send({ t: T.MEDIA_INDEX, album, before, n: PAGE, videos: c.videos });
        const m = await wait;
        if (!m) { complete = false; break; }
        const items = Array.isArray(m.items) ? m.items : [];
        for (const it of items) {
          if (!it || typeof it.key !== 'string' || !KEY.test(it.key) || typeof it.id !== 'string') continue;
          if (it.video && !c.videos) continue;
          seen.add(it.key);
          if (c.done[it.key]) continue;
          if (c.failed[it.key] && this.now() - c.failed[it.key] < RETRY_AFTER_MS) continue;
          todo.push({ key: it.key, id: str(it.id, 40), name: fileName(it.name), size: Number(it.size) || 0, album, dir: path.join(root, folderName(name, 'Album')) });
        }
        if (!m.more || !items.length) break;
        const next = str(m.next, 80);
        if (!next || next === before) break;
        before = next;
      }
    }
    // Oldest first, so a folder fills in the order the pictures were taken.
    todo.reverse();
    let copied = 0;
    for (let i = 0; i < todo.length; i++) {
      if (!this._live(id) || !c.on) return this._set(id, { state: 'waiting', left: todo.length - i });
      this._set(id, { state: 'copying', left: todo.length - i });
      const it = todo[i];
      // Already here (a backup whose list was lost, or the same folder chosen again): the same name and size.
      if (it.name && it.size > 0 && sizeOf(path.join(it.dir, it.name)) === it.size) {
        c.done[it.key] = { p: path.relative(root, path.join(it.dir, it.name)), s: it.size, a: it.album };
        this.dirty++;
        continue;
      }
      // The person's own files go first: wait while any are moving.
      while (receiver.busy && receiver.busy() && this._live(id)) await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
      const batch = crypto.randomUUID();
      try { fs.mkdirSync(it.dir, { recursive: true }); } catch (e) { return this._set(id, { state: 'error', error: 'folder' }); }
      receiver.expectBackup(batch, it.dir);
      const wait = this._wait(`batch:${batch}`, FILE_MS + Math.ceil(it.size / 1048576) * 2000);
      this._send({ t: T.MEDIA_BACKUP, id: it.id, batch });
      const r = await wait;
      if (r && r.ok && Array.isArray(r.placed) && r.placed[0]) {
        c.done[it.key] = { p: path.relative(root, r.placed[0]), s: sizeOf(r.placed[0]), a: it.album };
        delete c.failed[it.key];
        copied++;
      } else if (r && r.gone) {
        seen.delete(it.key); // removed on the phone meanwhile
      } else {
        c.failed[it.key] = this.now();
        if (!r) break; // no answer: the link is slow or gone, the next pass goes on
      }
      if (++this.dirty >= SAVE_EVERY) this._save();
    }
    if (complete && c.deletes && this._live(id)) await this._deletes(id, c, root, seen);
    c.last = this.now();
    this.dirty++;
    this._set(id, { state: 'idle', copied });
  }

  // Backed-up items of the picked albums that weren't in them: removed on the phone (media.has says
  // so; one moved to another album is still there) → this computer's Trash, when the file is still
  // the one this backup put there (same size). Either way the entry is forgotten.
  async _deletes(id, c, root, seen) {
    const picked = new Set(Object.keys(c.albums));
    const missing = Object.keys(c.done).filter((k) => picked.has(c.done[k].a) && !seen.has(k));
    for (let i = 0; i < missing.length; i += 300) {
      if (!this._live(id)) return;
      const keys = missing.slice(i, i + 300);
      const wait = this._wait('has', ANSWER_MS);
      this._send({ t: T.MEDIA_HAS, keys });
      const m = await wait;
      if (!m || !Array.isArray(m.keys)) return; // an older phone or no answer: nothing is removed
      const still = new Set(m.keys.filter((k) => typeof k === 'string'));
      for (const k of keys) {
        if (still.has(k)) continue;
        const d = c.done[k];
        delete c.done[k];
        this.dirty++;
        const file = path.resolve(root, d.p);
        if (!file.startsWith(path.resolve(root) + path.sep)) continue; // never outside the backup's folder
        if (d.s >= 0 && sizeOf(file) === d.s && this.opts.trash) {
          try { await this.opts.trash(file); } catch (e) { console.error(`[backup] trash ${file}: ${e.message}`); }
        }
      }
    }
  }

  _live(id) {
    return !this.stopped && this.phoneId === id && this._can();
  }
}

module.exports = { PhotoBackup, folderName };
