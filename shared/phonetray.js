// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone window's tray, main process (its page: shared/phonetray-ui.js): the phone's latest photos and
// newest downloads and what it just sent here, to drag out onto the desktop, a folder or an app. A file is
// fetched first (Photos' and Phone Files' own requests, quietly into a temp folder), then Electron's
// startDrag takes it. Loaded the first time a tray is opened; closed, it has no timers and no listeners.
//   create(views, v) → PhoneTray for that window (windows|linux|mac/phoneview.js):  handle(m), close()
//   m: {a: 'open' | 'shut' | 'fetch' | 'stop' | 'drag' | 'up' | 'on' | 'ask', key?, what?}
// The page names an item by its key only; every path is this side's. docs/phone-apps.md
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const P = require('./protocol.js');

const T = P.T;
const PHOTOS = 24, FILES = 24, SHARED = 12;
const TICK_MS = 500, NO_ANSWER_MS = 30000, STALLED_MS = 60000;
const LEAVE_MS = 5 * 60000; // a copy may still be going when its window closes
const OLD_MS = 24 * 3600000;

// A file name that's safe on every system, its extension kept.
function safeName(name) {
  let s = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '_').replace(/[. ]+$/, '').replace(/^\.+/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) s = '_' + s;
  if (s.length > 120) { const e = path.extname(s).slice(0, 12); s = s.slice(0, 120 - e.length) + e; }
  return s || 'file';
}

// Folders of runs that ended without cleaning up.
function sweep(root) {
  let names = [];
  try { names = fs.readdirSync(root); } catch (_) { return; }
  for (const n of names) {
    const p = path.join(root, n);
    try { if (Date.now() - fs.statSync(p).mtimeMs > OLD_MS) fs.rmSync(p, { recursive: true, force: true }); } catch (_) {}
  }
}

const open = new Set(); // the trays open now: told when something arrives (the receivers' onRecent)
const tellOpen = () => { for (const t of open) t._shared(); };

class PhoneTray {
  // hub() → PhoneHub; dev() → this window's phone; adb() → {adb, serial} | null; send(m) to the page;
  // startDrag(path, thumb); root: the temp folder
  constructor({ hub, dev, adb, send, startDrag, root }) {
    Object.assign(this, { hub, dev, adb, send, startDrag, root });
    this.items = new Map(); // key → {key, sec, name, size, id?, state: '' | 'wait' | 'ready' | 'failed', path, got, total, batch, thumb}
    this.sec = { photos: { state: '' }, files: { state: '' }, shared: { state: 'ok' } };
    this.open = false;
    this.held = ''; // the tile the pointer holds, waiting for its file
    this.dragged = null;
    this.n = 0;
    this.dir = '';
    this.left = '';
    this.tap = (m) => this._answer(m);
    this.onHub = () => this._look();
  }

  handle(m) {
    const it = typeof m.key === 'string' ? this.items.get(m.key) : null;
    switch (m.a) {
      case 'open': return this._open();
      case 'shut': return this._shut();
      case 'fetch': return it && this._fetch(it);
      case 'stop': return it && this._stop(it);
      case 'drag': return it && this._drag(it);
      case 'up': this.held = ''; return;
      case 'on': if (this._mine() && ['media', 'files'].includes(m.what)) this.h.act({ do: 'set', what: m.what, on: true }); return;
      case 'ask': if (this._mine() && ['media', 'files'].includes(m.what)) this.h.act({ do: 'ask', what: m.what }); return;
      default:
    }
  }

  // ---- open and shut ----

  _open() {
    if (this.open) return;
    this.open = true;
    this.h = this.hub && this.hub();
    if (this.h && this.h.taps) {
      this.h.taps.add(this.tap);
      this.h.on('change', this.onHub);
    }
    for (const it of [...this.items.values()]) if (it.state !== 'ready' && it.state !== 'wait') this.items.delete(it.key);
    this.sec.photos.state = this.sec.files.state = 'new';
    open.add(this);
    const r = this._recv();
    if (r) r.onRecent = tellOpen;
    this._shared(true);
    this._look();
    this._push();
  }

  _shut() {
    if (!this.open) return;
    this.open = false;
    this.held = '';
    open.delete(this);
    const r = this._recv();
    if (r && !open.size) r.onRecent = null;
    for (const it of this.items.values()) { this._stop(it); it.thumb = ''; }
    if (this.h && this.h.taps) {
      this.h.taps.delete(this.tap);
      this.h.removeListener('change', this.onHub);
    }
  }

  // The window closed: the copies go a while later (an app or Explorer may still be reading one).
  close(now = false) {
    this._shut();
    const dir = this.dir || this.left;
    this.dir = '';
    this.left = now ? '' : dir; // quitting before its time comes: gone then
    this.items.clear();
    if (!dir) return void (this.gone && this.gone());
    const rm = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} if (this.gone) this.gone(); };
    if (now) rm(); else setTimeout(rm, LEAVE_MS).unref();
  }

  _recv() { return (this.h && this.h.backupOpts && this.h.backupOpts.receiver()) || null; }

  // ---- what the phone has ----

  // The hub is with this window's phone (in Multi-device it serves one phone at a time).
  _mine() {
    const h = this.h;
    return !!(h && h.taps && h.phone && h.phone.deviceId === this.dev());
  }

  _why(what) {
    if (!this.h || !this.h.taps) return 'none';
    if (!this._mine()) return 'other';
    const phone = this.h.phone;
    if (phone.transport === 'ble') return 'ble';
    if (what === 'files' && P.isPhoneOs(phone.os) && phone.os !== P.OS.ANDROID) return 'hidden'; // no Downloads folder on an iPhone
    if (!this.h.settings[what]) return 'off';
    const st = this.h.state;
    if (!st) return 'wait';
    if (st[what].perm === 'none') return 'none';
    if (st[what].perm === 'ask') return 'ask';
    if (what === 'media' && !st.media.backup) return 'old';
    if (what === 'files' && !st.files.one && !this.adb()) return 'old';
    return '';
  }

  _look() {
    if (!this.open) return;
    let news = false;
    for (const [id, what] of [['photos', 'media'], ['files', 'files']]) {
      const s = this.sec[id];
      const why = this._why(what);
      if (why === s.state || (!why && ['ok', 'loading', 'error'].includes(s.state))) continue;
      s.state = why || 'loading';
      news = true;
      if (why) { for (const it of [...this.items.values()]) if (it.sec === id && it.state !== 'ready') { this._stop(it); this.items.delete(it.key); } continue; }
      if (id === 'photos') {
        this.before = `9999999999:${crypto.randomInt(1e9, 2e9)}`; // before the end of time: the newest, and our own answer to know it by
        this.h.server.sendToClient({ t: T.MEDIA_LIST, kind: 'all', before: this.before, n: PHOTOS });
      } else this.h.server.sendToClient({ t: T.FS_LIST, path: './Download' }); // the page's own is 'Download'
    }
    if (news) this._push();
  }

  _shared(first = false) {
    if (!this.open) return;
    const r = this._recv();
    const list = (r && r.recentOf ? r.recentOf(this.dev()) : []).filter((x) => fs.existsSync(x.path)).slice(0, SHARED);
    const key = list.map((x) => x.path + x.at).join('\n');
    if (!first && key === this.sharedKey) return;
    this.sharedKey = key;
    for (const it of [...this.items.values()]) if (it.sec === 'shared') this.items.delete(it.key);
    for (const x of list) {
      let size = 0;
      try { size = fs.statSync(x.path).size; } catch (_) {}
      this._add({ sec: 'shared', name: path.basename(x.path), size, path: x.path, state: 'ready' });
    }
    if (!first) this._push();
  }

  _add(o) {
    const key = `${o.sec[0]}${++this.n}`;
    const it = { key, state: '', path: '', got: 0, total: o.size || 0, batch: '', ...o };
    this.items.set(key, it);
    return it;
  }

  // The phone's answers (PhoneHub.taps): true → this tray's, not the window's.
  _answer(m) {
    if (!this._mine()) return false;
    if (m.t === T.MEDIA_LIST && this.before && m.before === this.before) {
      const list = (Array.isArray(m.items) ? m.items : []).filter((x) => x && typeof x.id === 'string' && x.id.length <= 200).slice(0, PHOTOS);
      const ids = this._fill('photos', list.map((x) => ({ id: x.id, name: safeName(x.name || 'photo.jpg'), size: Number(x.size) || 0, video: !!x.video })));
      if (ids.length) this.h.server.sendToClient({ t: T.MEDIA_THUMB, ids });
      return true;
    }
    if (m.t === T.MEDIA_THUMB) { // the Photos page may be waiting for the same one
      for (const it of this.items.values()) if (it.id === m.id && typeof m.data === 'string') { it.thumb = m.data; this.send({ thumb: { key: it.key, data: m.data } }); }
      return false;
    }
    if (m.t === T.FS_LIST && m.path === './Download') {
      if (m.error) { this.sec.files.state = 'error'; this._push(); return true; }
      const list = (Array.isArray(m.items) ? m.items : []).filter((x) => x && !x.dir && typeof x.name === 'string' && x.name && !/[/\u0000]/.test(x.name) && !/\.(crdownload|part|tmp)$/i.test(x.name))
        .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, FILES);
      this._fill('files', list.map((x) => ({ file: x.name, name: safeName(x.name), size: Number(x.size) || 0 })));
      return true;
    }
    const batch = m.t === T.MEDIA_BACKUP ? m.batch : m.t === T.FS_DONE ? m.ref : '';
    const it = batch && [...this.items.values()].find((x) => x.batch === batch);
    if (!it) return false;
    if (m.ok === false) this._done(it, false);
    return true;
  }

  // New list of a section: what was fetched already stays fetched.
  _fill(sec, list) {
    const had = [...this.items.values()].filter((x) => x.sec === sec);
    for (const it of had) this.items.delete(it.key);
    const ids = [];
    for (const x of list) {
      const old = had.find((h) => (h.id ? h.id === x.id : h.file === x.file) && h.size === x.size && h.state === 'ready');
      const it = old || this._add({ sec, ...x });
      if (old) this.items.set(old.key, old);
      if (it.id) ids.push(it.id);
    }
    this.sec[sec].state = 'ok';
    this._push();
    return ids;
  }

  // ---- one file ----

  _fetch(it) {
    if (it.state === 'wait') return;
    if (it.state === 'ready' && fs.existsSync(it.path)) return this._item(it);
    if (it.sec === 'shared') { this.items.delete(it.key); return this._push(); } // moved or deleted meanwhile
    const what = it.sec === 'photos' ? 'media' : 'files';
    if (this._why(what)) return;
    let to;
    try {
      if (!this.dir) {
        sweep(this.root);
        fs.mkdirSync(this.root, { recursive: true });
        this.dir = fs.mkdtempSync(path.join(this.root, `${process.pid}-`));
      }
      to = path.join(this.dir, String(++this.n)); // a folder of its own: two "IMG_1.jpg" both keep their name
      fs.mkdirSync(to);
    } catch (_) { return this._done(it, false); }
    Object.assign(it, { state: 'wait', path: '', got: 0, to, at: Date.now(), moved: Date.now(), pulled: false });
    it.batch = crypto.randomUUID();
    const batch = it.batch;
    const recv = this._recv();
    if (what === 'files' && !this.h.state.files.one) this._pull(it, batch);
    else if (!recv || !recv.stopBatch) return this._done(it, false);
    else {
      recv.expectBackup(batch, to, (r) => it.batch === batch && this._done(it, r.ok, r.placed && r.placed[0]));
      this.h.server.sendToClient(what === 'media' ? { t: T.MEDIA_BACKUP, id: it.id, batch } : { t: T.FS_SAVE, paths: [`Download/${it.file}`], batch });
    }
    if (it.state === 'wait') this._item(it);
    if (!this.tick) this.tick = setInterval(() => this._tick(), TICK_MS);
  }

  // A phone whose TwinDesk can't send one quietly: through wireless debugging.
  async _pull(it, batch) {
    const a = this.adb();
    const to = path.join(it.to, it.name);
    it.pulled = to;
    const r = a ? await a.adb.run(['-s', a.serial, 'pull', `/sdcard/Download/${it.file}`, to], { timeout: 10 * 60000 }).catch(() => null) : null;
    if (it.batch !== batch) { try { fs.rmSync(path.dirname(to), { recursive: true, force: true }); } catch (_) {} return; } // stopped meanwhile
    this._done(it, !!r && r.code === 0, to);
  }

  _tick() {
    const recv = this._recv();
    let any = false;
    for (const it of this.items.values()) {
      if (it.state !== 'wait') continue;
      any = true;
      let got = 0;
      if (it.pulled) try { got = fs.statSync(it.pulled).size; } catch (_) {}
      else { const p = recv && recv.progress(it.batch); if (p) { got = p.got; it.total = p.total || it.total; } }
      if (got !== it.got) { it.got = got; it.moved = Date.now(); this._item(it); }
      if (Date.now() - it.moved > (it.got ? STALLED_MS : NO_ANSWER_MS)) { this._stop(it); it.state = 'failed'; this._item(it); }
    }
    if (!any) { clearInterval(this.tick); this.tick = null; }
  }

  _done(it, ok, file = '') {
    it.batch = '';
    const inside = ok && file && it.to && path.resolve(file).startsWith(path.resolve(it.to) + path.sep) && fs.existsSync(file);
    it.state = inside ? 'ready' : 'failed';
    it.path = inside ? file : '';
    if (!inside && it.to) try { fs.rmSync(it.to, { recursive: true, force: true }); } catch (_) {}
    this._item(it);
    if (inside && this.held === it.key) this._drag(it); // still held: the drag starts now
  }

  _stop(it) {
    if (it.state !== 'wait') return;
    const { batch, to } = it;
    it.batch = '';
    it.state = '';
    const recv = this._recv();
    if (recv && recv.stopBatch) recv.stopBatch(batch);
    if (!it.pulled) setTimeout(() => { try { fs.rmSync(to, { recursive: true, force: true }); } catch (_) {} }, 500).unref(); // its writer lets go first
    this._item(it);
  }

  _drag(it) {
    if (it.state !== 'ready' || !fs.existsSync(it.path)) {
      this.held = it.key;
      return this._fetch(it);
    }
    this.held = '';
    this.dragged = { path: path.resolve(it.path), at: Date.now() };
    try { this.startDrag(it.path, it.thumb || ''); } catch (_) {} // let go meanwhile
    this.dragged.at = Date.now();
    this.send({ dropped: it.key });
  }

  // Dropped back on the phone's window: it came from there.
  owns(p) {
    const d = this.dragged;
    const f = path.resolve(String(p));
    return !!((this.dir && f.startsWith(path.resolve(this.dir) + path.sep)) || (d && d.path === f && Date.now() - d.at < 5000));
  }

  // ---- to the page ----

  _view(it) {
    return { key: it.key, sec: it.sec, name: it.name, size: it.size, video: !!it.video, state: it.state, got: it.got, total: it.total || it.size };
  }

  _item(it) {
    if (this.open && this.items.has(it.key)) this.send({ item: this._view(it) });
  }

  _push() {
    if (!this.open) return;
    this.send({ sections: Object.entries(this.sec).filter(([, s]) => s.state !== 'hidden').map(([id, s]) => ({ id, state: s.state, items: [...this.items.values()].filter((x) => x.sec === id).map((x) => this._view(x)) })) });
    for (const it of this.items.values()) if (it.thumb) this.send({ thumb: { key: it.key, data: it.thumb } });
  }
}

const made = new Set(); // for the end of the app
function create(views, v) {
  const { app, nativeImage } = require('electron');
  const imgsize = require('./imgsize.js');
  const plain = path.join(__dirname, '..', process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux', 'assets', 'sidebar-icon@2x.png');
  const tray = new PhoneTray({
    hub: () => (views.hub ? views.hub() : null),
    dev: () => (views.server.current ? views.server.current.deviceId : ''),
    adb: () => { const b = views.bridge; return b && b.state === 'ready' && b.serial && b.adb ? { adb: b.adb, serial: b.serial } : null; },
    send: (m) => views._send(v, 'phoneview:tray', m),
    startDrag: (file, thumb) => {
      let icon = thumb ? imgsize.fromDataURL(nativeImage, thumb, imgsize.PIXELS.PHOTO) : null;
      if (!icon || icon.isEmpty()) icon = nativeImage.createFromPath(plain); // macOS refuses a drag without one
      v.win.webContents.startDrag({ file, icon: icon.resize({ width: 64 }) });
    },
    root: path.join(app.getPath('temp'), 'TwinDesk Tray'),
  });
  if (!made.size && !create.quit) { create.quit = true; app.once('will-quit', () => { for (const t of made) t.close(true); }); }
  made.add(tray);
  tray.gone = () => made.delete(tray);
  return tray;
}

module.exports = { PhoneTray, create, safeName, sweep };
