// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages › Back up contacts (Mac, Windows, Linux, one-to-one and Multi-device): all of a phone's
// contacts in one .vcf here (vcard.js), Documents/TwinDesk/<phone> contacts.vcf unless another folder
// is chosen. Back up now, or once a day while the phone is connected (off at first). The phone must
// allow it: its own switch for this computer, and Android's Contacts permission.
//
// The phone sends them a page at a time as they're asked for (contacts.dump {ref, after}, answered
// {ref, items, next, total, done} or {ref, error}); each page goes straight into a file beside the
// backup, which takes its place only once it's all there. An empty answer never replaces a backup, and
// one with far fewer contacts than before keeps the older copy beside it, with its date.
//
// Loaded only when the panel is opened or once a day is on (phonehub.js loadContacts).
// opts: file (the settings, JSON), documents (the folder for backups), chooseFolder(), reveal(path)
'use strict';

const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vcard = require('./vcard.js');
const atomic = require('./atomicfile.js');

const T = 'contacts.dump';
const ANSWER_MS = 60000;
const DAY_MS = 24 * 3600000;
const LOOK_MS = 3600000; // once a day on: looked at this often while connected
const MAX_CONTACTS = 100000;
const FEWER = 0.8; // under this much of the last backup, the older copy is kept
const RETRY_MS = 6 * 3600000; // a daily one that failed: not again before this

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const safeName = (v) => {
  const n = str(v, 80).replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim();
  return !n || /^\.+$/.test(n) ? 'Phone' : n;
};
const WHY = {
  off: 'Allow it on the phone first: TwinDesk › General › Connections › Contacts backup',
  permission: 'Allow Contacts for TwinDesk on the phone',
  bluetooth: 'Connect over Wi-Fi or USB: contacts aren’t backed up over Bluetooth',
  away: 'Your phone isn’t near this computer',
  read: 'The phone couldn’t read its contacts',
};

// How many contacts a .vcf has (0: none, or not there).
function countOf(file) {
  try { return (fs.readFileSync(file, 'latin1').match(/^BEGIN:VCARD\r?$/gm) || []).length; } catch (_) { return 0; }
}

class ContactsBackup extends EventEmitter {
  constructor(hub, opts) {
    super();
    this.hub = hub;
    this.opts = opts;
    this.now = opts.now || Date.now;
    this.data = { phones: {} };
    try {
      const d = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
      if (d && d.phones && typeof d.phones === 'object') this.data = d;
    } catch (_) { /* none yet */ }
    this.running = null; // {done, total} while one is under way
    this.error = '';
    this.timer = null;
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.opts.file), { recursive: true });
      atomic.write(this.opts.file, JSON.stringify(this.data));
    } catch (e) { console.error(`[contacts] save: ${e.message}`); }
  }

  get _id() { const c = this.hub.phone; return c ? str(c.deviceId || c.id, 64) : ''; }

  // This phone's: {auto, folder, last: {at, count, file}, tried}.
  _cfg() {
    const id = this._id;
    if (!id) return null;
    const c = this.data.phones[id] && typeof this.data.phones[id] === 'object' ? this.data.phones[id] : (this.data.phones[id] = {});
    c.name = str(this.hub.phone.name, 100) || c.name || '';
    return c;
  }

  // Where this phone's backup goes. Two phones of the same name: the second gets a number.
  _file(c) {
    const dir = c.folder && path.isAbsolute(c.folder) ? c.folder : path.join(this.opts.documents, 'TwinDesk');
    const taken = new Set(Object.values(this.data.phones).filter((x) => x && x !== c && x.last && x.last.file).map((x) => x.last.file));
    if (c.last && c.last.file && path.dirname(c.last.file) === dir) return c.last.file;
    for (let i = 1; ; i++) {
      const f = path.join(dir, `${safeName(c.name)} contacts${i > 1 ? ` ${i}` : ''}.vcf`);
      if (!taken.has(f)) return f;
    }
  }

  // Why it can't be done now ('' it can).
  _cant() {
    const p = this.hub.phone;
    if (!p) return 'Connect the phone first';
    if (p.os === 'ios') return 'Contacts backup needs an Android phone';
    const st = this.hub.state;
    if (!st || !st.contacts) return 'TwinDesk on the phone needs an update for this';
    if (!st.contacts.on) return WHY.off;
    if (st.contacts.perm !== 'ok') return WHY.permission;
    if (p.transport === 'ble') return WHY.bluetooth;
    return '';
  }

  act(r) {
    const c = this._cfg();
    switch (String((r && r.a) || '')) {
      case 'now': return this.run();
      case 'auto':
        if (!c) return undefined;
        c.auto = r.on === true;
        this._save();
        this.kick();
        return this.emit('change');
      case 'folder':
        return Promise.resolve(this.opts.chooseFolder && this.opts.chooseFolder()).then((d) => {
          if (!d || !c) return;
          c.folder = d;
          this._save();
          this.emit('change');
        }).catch(() => {});
      case 'reveal':
        if (c && c.last && c.last.file && this.opts.reveal) this.opts.reveal(c.last.file);
        return undefined;
      default: return undefined;
    }
  }

  // The phone connected, said what it allows, or once a day was switched: due now? Looked at again
  // every hour while it's on and the phone connected; otherwise there's no timer.
  kick() {
    const c = this._cfg();
    const on = !!(c && c.auto);
    if (!on) { clearInterval(this.timer); this.timer = null; return; }
    if (!this.timer) {
      this.timer = setInterval(() => this.kick(), LOOK_MS);
      if (this.timer.unref) this.timer.unref();
    }
    if (this.running || this._cant()) return;
    const now = this.now();
    const since = (t) => { const d = now - (Number(t) || 0); return d < 0 ? Infinity : d; }; // a clock set back: due
    if (since(c.last && c.last.at) < DAY_MS || since(c.tried) < RETRY_MS) return;
    c.tried = now;
    this.run();
  }

  // The session ended: what waits for an answer hears it.
  stop() {
    clearInterval(this.timer);
    this.timer = null;
    if (this._gone) this._gone();
  }

  _ask(m) {
    const server = this.hub.server;
    return new Promise((resolve, reject) => {
      const done = () => { clearTimeout(timer); server.removeListener(`t:${T}`, fn); this._gone = null; };
      const fn = (a) => { if (a && a.ref === m.ref) { done(); resolve(a); } };
      const timer = setTimeout(() => { done(); reject(new Error('The phone didn’t answer')); }, this.opts.answerMs || ANSWER_MS);
      this._gone = () => { done(); reject(new Error('The phone went away')); };
      server.on(`t:${T}`, fn);
      server.sendToClient(m);
    });
  }

  // → {ok, count, file, kept} | {ok: false, error}. kept: the older, larger copy left beside it.
  async run() {
    if (this.running) return { ok: false, error: 'A backup is already under way' };
    const cant = this._cant();
    if (cant) { this.error = cant; this.emit('change'); return { ok: false, error: cant }; }
    const c = this._cfg();
    const id = this._id;
    this.running = { done: 0, total: 0 };
    this.error = '';
    this.emit('change');
    let part = '';
    let fd = null;
    try {
      const file = this._file(c);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      part = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fd = fs.openSync(part, 'wx', 0o600);
      let count = 0;
      let after = 0;
      for (;;) {
        const a = await this._ask({ t: T, ref: crypto.randomBytes(8).toString('hex'), after });
        if (this._id !== id) throw new Error('The phone went away'); // another phone's answers never join this file
        if (a.error) throw new Error(WHY[a.error] || WHY.read);
        const items = Array.isArray(a.items) ? a.items.filter((x) => x && typeof x === 'object') : [];
        if (items.length) fs.writeSync(fd, items.map((x) => vcard.card(x)).join(''));
        count += items.length;
        this.running = { done: count, total: Math.max(count, Number(a.total) || 0) };
        this.emit('change');
        if (a.done === true) break;
        const next = Number(a.next) || 0;
        if (!items.length || next <= after || count > MAX_CONTACTS) throw new Error('The backup didn’t finish'); // no way on
        after = next;
      }
      if (!count) throw new Error('No contacts came from the phone. The last backup is as it was');
      if (count < this.running.total * 0.9) throw new Error('The backup didn’t finish'); // said more than it sent
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      const had = countOf(file);
      let kept = '';
      if (had && count < had * FEWER) kept = this._keep(file, had);
      fs.renameSync(part, file);
      part = '';
      c.last = { at: this.now(), count, file, kept };
      this._save();
      return { ok: true, count, file, kept };
    } catch (e) {
      this.error = (e && e.message) || 'The backup didn’t finish';
      return { ok: false, error: this.error };
    } finally {
      if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* gone */ } }
      if (part) { try { fs.rmSync(part, { force: true }); } catch (_) { /* gone */ } }
      this.running = null;
      this.emit('change');
    }
  }

  // The larger copy from before stays, named by its date and how many it has.
  _keep(file, had) {
    const day = new Date(fs.statSync(file).mtimeMs).toISOString().slice(0, 10);
    const base = file.replace(/\.vcf$/i, '');
    let to = `${base} ${day} (${had}).vcf`;
    for (let i = 2; fs.existsSync(to); i++) to = `${base} ${day} (${had}) ${i}.vcf`;
    fs.copyFileSync(file, to, fs.constants.COPYFILE_EXCL);
    return to;
  }

  get view() {
    const c = this._cfg();
    return {
      loaded: true, auto: !!(c && c.auto), running: this.running, error: this.error, cant: this._cant(),
      folder: c ? path.dirname(this._file(c)) : '',
      last: c && c.last ? { at: c.last.at, count: c.last.count, file: path.basename(c.last.file || ''), kept: c.last.kept ? path.basename(c.last.kept) : '' } : null,
    };
  }
}

module.exports = { ContactsBackup, countOf };
