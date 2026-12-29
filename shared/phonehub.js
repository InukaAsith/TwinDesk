// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls, Messages, Photos and Files from a phone, for the Mac, PC and Linux apps alike (Hub.kt on
// the phone). Required by main.js only once a phone connects or one of them is switched on, so a
// computer that never uses them never loads this. While each is off nothing of it runs here or on
// the phone; the phone only hears which are on (hub.policy) as a session starts.
//
// server: the phone-facing session (mac/peer.js, or phone-link.js): on('client'|'closed'),
// on('t:<type>'), sendToClient(), current. audio: () => this computer's call sound over Bluetooth
// (callaudio.js), made only while Calls and its Bluetooth option are on with a phone connected.
// btSettings(): opens this computer's Bluetooth settings, where the phone is paired for that.
// callSound: {adb, serial(), askMic?} for a call's sound over TwinDesk's own connection (callsound.js),
// loaded with the first call that needs it. Calls › Call sound through picks: 'auto' (Bluetooth while it's
// connected, else the connection), 'bt' or 'link' (settings.hub.callVia).
// send(paths, batch): files to the phone (the file sender's sendBatch); choose(): files picked here.
// share: shared folders' options (foldershare.js), when this computer has them.
// tether: Internet over USB's options (tether.js: adb, cableSerial), when this computer has them.
// shareSheet(paths, title): the system's Share for files here (the Mac's share menu, Windows' Share
// through the helper); none on Linux. Photos' Copy and Share use the picture the viewer shows.
//
// backup: Photo backup's options (shared/photo-backup.js: file, pictures, receiver, trash, chooseFolder,
// reveal). Its code is loaded only while it's on for a phone (looked at when a phone connects) or its
// settings are opened; off, nothing of it runs.
// Dragging out of Photos and Phone Files, and playing a video, are shared/phoneout.js's, loaded with the first.
//
// Events: 'drag' (what the window's native drag takes: webContents.startDrag), 'change' (view), 'data' (a reply for the window: forwarded as is), 'call' (call, before).
'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const P = require('./protocol.js');

const T = P.T;
const WHAT = ['calls', 'messages', 'media', 'files'];
const isPhone = (ctx) => !!ctx && P.isPhoneOs(ctx.os); // an iPhone answers Photos and Files; Calls and Messages it says it can't
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const picture = (v, max) => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max ? v : '');

// What the pages may ask the phone for, and which switch it needs.
const ASKS = {
  [T.CALL_DO]: 'calls', [T.CALL_LOG]: 'calls', [T.CONTACTS]: 'calls',
  [T.SMS_THREADS]: 'messages', [T.SMS_THREAD]: 'messages', [T.SMS_PART]: 'messages', [T.SMS_SEND]: 'messages',
  [T.MEDIA_LIST]: 'media', [T.MEDIA_THUMB]: 'media', [T.MEDIA_VIEW]: 'media', [T.MEDIA_SAVE]: 'media', [T.MEDIA_DELETE]: 'media', [T.MEDIA_ALBUMS]: 'media',
  [T.FS_LIST]: 'files', [T.FS_DO]: 'files', [T.FS_SAVE]: 'files',
};
// The phone's answers, passed to the window.
const ANSWERS = {
  [T.CALL_DONE]: 'calls', [T.CALL_LOG]: 'calls', [T.CONTACTS]: 'calls',
  [T.SMS_THREADS]: 'messages', [T.SMS_THREAD]: 'messages', [T.SMS_PART]: 'messages', [T.SMS_SENT]: 'messages', [T.SMS_NEW]: 'messages',
  [T.MEDIA_LIST]: 'media', [T.MEDIA_THUMB]: 'media', [T.MEDIA_VIEW]: 'media', [T.MEDIA_DELETE]: 'media', [T.MEDIA_ALBUMS]: 'media',
  [T.FS_LIST]: 'files', [T.FS_DONE]: 'files',
};
// A path on the phone, relative to its shared storage: no '..', no empty or odd segments.
const phonePath = (v) => {
  if (typeof v !== 'string' || v.length > 1000) return null;
  const parts = v.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..' || /[\u0000-\u001f]/.test(p))) return null;
  return parts.join('/');
};
const fileName = (v) => (typeof v === 'string' && v.trim() && v.length <= 255 && !/[/\u0000-\u001f]/.test(v) && v.trim() !== '.' && v.trim() !== '..' ? v.trim() : '');
// A phone's picture (media.view: a JPEG data: URL) as an Electron image, else null.
function photoImage(data) {
  if (!picture(data, 40e6)) return null;
  try {
    const img = require('./imgsize.js').fromDataURL(require('electron').nativeImage, data, require('./imgsize.js').PIXELS.PHOTO);
    return img.isEmpty() ? null : img;
  } catch (_) { return null; }
}
const PAIR_WATCH_MS = 5 * 60000; // looking for the phone's pairing this long after setup or Forget
const PAIR_POLL_MS = 3000;

class PhoneHub extends EventEmitter {
  // audioLimit: what this computer can't do with the calls' sound, said under its switch (Windows).
  // audioStore: the Microsoft Store's build, which has no calls' sound (Calls says so instead).
  constructor({ server, getSettings, save, audio, audioLimit, audioStore, btSettings, send, choose, share, shareSheet, tether, phoneNet, backup, callSound }) {
    super();
    this.backupOpts = backup && backup.file ? backup : null;
    this.backup = null; // Photo backup (shared/photo-backup.js), loaded only when needed
    this.contacts = null; // Contacts backup (shared/contacts-backup.js), the same
    Object.assign(this, { server, getSettings, save, makeAudio: audio || null, audioLimit: audioLimit || '', audioStore: !!audioStore, btSettings: btSettings || null, sendFiles: send || null, choose: choose || null, shareSheet: shareSheet || null });
    this.soundOpts = callSound || null;
    this.sound = null; // the call's sound over the connection (callsound.js)
    this.fromHere = 0; // answered or dialed here at: that call's sound comes here
    this.chats = null; // apps in a voice chat on the phone, as last looked for: {busy, items, error}
    this.pairTimer = null; // looking for the phone's pairing (watchPair)
    this.taps = new Set(); // the phone windows' trays (shared/phonetray.js): fn(m) → true: the answer was theirs
    this.out = null; // items dragged off the pages, videos played (shared/phoneout.js)
    this.share = null;
    if (share) {
      this.share = new (require('./foldershare.js').FolderShare)(this, share);
      this.share.on('change', () => this.emit('change'));
    }
    this.tether = null;
    if (tether && tether.adb) {
      this.tether = new (require('./tether.js').Tether)(this, tether);
      this.tether.on('change', () => this.emit('change'));
    }
    // The phone's internet on this computer (#361, phonenet.js): {sysProxy, stateFile}.
    this.phoneNet = null;
    if (phoneNet) {
      this.phoneNet = new (require('./phonenet.js').PhoneNet)(this, phoneNet);
      this.phoneNet.on('change', () => this.emit('change'));
    }
    this.state = null; // hub.state: the phone's permissions (null: no phone, or one too old to know these)
    this.call = null; // {state: 'ringing'|'offhook', number, name, photo, dir, since}
    this.ended = null; // the call that just ended {..., missed, at}
    this.unread = 0; // texts that came in since the Messages page was last looked at
    this.audio = null;
    this.muted = false;

    server.on('client', (ctx) => isPhone(ctx) && this.started());
    server.on('closed', (ctx) => isPhone(ctx) && this.stopped());
    const on = (t, fn) => server.on(`t:${t}`, (m, ctx) => isPhone(ctx) && fn(m));
    on(T.HUB_STATE, (m) => {
      const perm = (x) => (x && ['ok', 'partial', 'ask', 'none'].includes(x.perm) ? x.perm : 'ask');
      const missing = (x) => (x && Array.isArray(x.missing) ? x.missing.filter((s) => typeof s === 'string').slice(0, 8) : []);
      const bt = m.bt && typeof m.bt === 'object' ? m.bt : {};
      // The phone couldn't drop its old pairing and asks its person to forget this computer: this
      // computer forgets the phone too, or it keeps keys the phone no longer has and TwinDesk's own
      // Bluetooth LE link to it fails on them.
      if (bt.forget && !(this.state && this.state.bt.forget) && this.audio && this.audio.unpair) this.audio.unpair();
      this.state = {
        calls: {
          perm: perm(m.calls), missing: missing(m.calls),
          // The SIMs a call can go out on (two or more), and whether Hold and the keypad can work (CallCompanion.kt).
          sims: m.calls && Array.isArray(m.calls.sims) ? m.calls.sims.filter((x) => x && typeof x.id === 'string').slice(0, 4).map((x) => ({ id: str(x.id, 200), label: str(x.label, 40) })) : [],
          companion: !!(m.calls && m.calls.companion),
        },
        messages: {
          perm: perm(m.messages), missing: missing(m.messages),
          sims: m.messages && Array.isArray(m.messages.sims) ? m.messages.sims.filter((x) => x && Number.isInteger(x.id)).slice(0, 4).map((x) => ({ id: x.id, label: str(x.label, 40) })) : [], // texts' SIMs (two or more)
          mms: !!(m.messages && m.messages.mms), // sends pictures and group texts
        },
        media: { perm: perm(m.media), remove: !!(m.media && m.media.remove), backup: !!(m.media && m.media.backup) }, // remove: takes media.delete; backup: media.index, media.has, media.backup
        files: { perm: perm(m.files), one: !!(m.files && m.files.one), folders: !!(m.files && m.files.folders) }, // one: fs.save takes a batch (one file, quietly); folders: or one folder
        bt: {
          allowed: bt.allowed !== false, radio: bt.radio !== false, name: str(bt.name, 100), bonded: bt.bonded === true ? true : bt.bonded === false ? false : null,
          le: !!bt.le, bonding: !!bt.bonding, forget: !!bt.forget, // le: paired over Bluetooth LE only (no calls' sound through it)
        },
        opens: !!m.opens,
        contacts: m.contacts && typeof m.contacts === 'object' ? { on: !!m.contacts.on, perm: perm(m.contacts) } : null, // Contacts backup, allowed there (null: an app from before it)
      };
      if (this.audio) this.audio.phone(this.state.bt.name);
      if (this.backup) this.backup.kick(true); // the phone says what it can: a pass, if backup is on
      if (this.contacts) this.contacts.kick();
      this._askMissing(); // only now do we know which enabled features still say 'ask'
      this.emit('change');
    });
    // Switched on or off on the phone: this computer keeps the setting.
    on(T.HUB_SET, (m) => {
      if (!WHAT.includes(m.what)) return;
      this.settings[m.what] = !!m.on;
      this.save();
      this.applyAudio();
      this.emit('change');
    });
    // Forget on the phone: it forgot this computer, and this computer forgets it too.
    on(T.HUB_BT, (m) => m.unpair && this.forget(true));
    on(T.CALL_STATE, (m) => this.onCall(m));
    on(T.SHARE_OFFER, (m) => { if (this.share) { this.share.onOffer(m); this.share.host(); } });
    on(T.SHARE_SET, (m) => this.share && this.share.act('serve', { on: !!m.serve })); // switched on the phone
    for (const t of Object.keys(ANSWERS)) on(t, (m) => this.onAnswer(m));
    // Photo backup's answers: for it only, never the window's.
    for (const t of [T.MEDIA_INDEX, T.MEDIA_HAS, T.MEDIA_BACKUP, T.MEDIA_CHANGED]) on(t, (m) => { if (!this._tapped(m) && this.backup && this.settings.media) this.backup.onAnswer(m); });
  }

  // Photo backup, made now if `load` or it's on for a phone (one small file read, at a connection).
  loadBackup(load) {
    if (this.backup || !this.backupOpts) return this.backup;
    // Off (no file, or no phone with it on): its code isn't even loaded.
    if (!load) {
      let text = '';
      try { text = require('fs').readFileSync(this.backupOpts.file, 'utf8'); } catch (_) { return null; }
      if (!/"on":true/.test(text)) return null;
    }
    const { PhotoBackup } = require('./photo-backup.js');
    this.backup = new PhotoBackup(this, this.backupOpts);
    this.backup.on('change', () => this.emit('change'));
    return this.backup;
  }

  // Contacts backup, made now if `load` or once a day is on for a phone (contacts-backup.json, beside
  // photo-backup.json).
  loadContacts(load) {
    if (this.contacts || !this.backupOpts) return this.contacts;
    const path = require('path');
    const file = this.backupOpts.contactsFile || path.join(path.dirname(this.backupOpts.file), 'contacts-backup.json');
    if (!load) {
      let text = '';
      try { text = require('fs').readFileSync(file, 'utf8'); } catch (_) { return null; }
      if (!/"auto":true/.test(text)) return null;
    }
    const { ContactsBackup } = require('./contacts-backup.js');
    this.contacts = new ContactsBackup(this, {
      file, chooseFolder: this.backupOpts.chooseFolder,
      documents: this.backupOpts.documents || require('electron').app.getPath('documents'),
      reveal: (f) => require('electron').shell.showItemInFolder(f),
    });
    this.contacts.on('change', () => this.emit('change'));
    return this.contacts;
  }

  get settings() {
    return this.getSettings().hub;
  }

  get phone() {
    const c = this.server.current;
    return isPhone(c) ? c : null;
  }

  // A phone's session started (or this was loaded while one is connected).
  started() {
    this.emit('unasked'); // a new connection does not keep the previous Save
    if (this.out) this.out.reset();
    this.state = null;
    this.call = null;
    this.unread = 0;
    this.asked = new Set(); // a new session may ask again (see _askMissing)
    this.loadBackup(false);
    this.loadContacts(false);
    this.policy();
    this.applyAudio();
    if (this.share) this.share.started();
    if (this.tether) this.tether.started();
    if (this.phoneNet) this.phoneNet.started();
    this.emit('change');
  }

  stopped() {
    this.emit('unasked'); // Stop: the Save's files may no longer arrive on this session
    if (this.out) this.out.reset();
    if (this.share) this.share.stopped();
    if (this.tether) this.tether.stopped();
    if (this.phoneNet) this.phoneNet.stopped();
    if (this.backup) this.backup.stop();
    if (this.contacts) this.contacts.stop();
    const had = this.call;
    this.state = null;
    this.call = null;
    this.asked = new Set(); // a new session may ask again (see _askMissing)
    this.chats = null;
    if (this.sound) { this.sound.stop(); this.sound.pushed = ''; }
    this.applyAudio();
    if (had) this.emit('call', null, had);
    this.emit('change');
  }

  policy() {
    const s = this.settings;
    this.server.sendToClient({ t: T.HUB_POLICY, calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, backup: !!(s.media && this.backup && this.backup.wanted), bt: !!(this.makeAudio && s.calls && s.callAudio && s.callVia !== 'link') }); // bt: be this computer's hands-free (none on a Mac)
    this._askMissing();
  }

  // A feature switched on here (or already on when the phone connects) whose permission was
  // never granted used to stay silently off on the phone: the policy arrived, nothing asked.
  // Ask once per feature per session, only after hub.state says perm === 'ask', so already-
  // granted, unavailable ('none'), partial and older phones (no hub.state) are never prompted.
  _askMissing() {
    if (!this.state) return;
    if (!this.asked) this.asked = new Set();
    for (const what of WHAT) {
      if (!this.settings[what] || this.asked.has(what)) continue;
      if (!this.state[what] || this.state[what].perm !== 'ask') continue;
      this.asked.add(what);
      this.server.sendToClient({ t: T.HUB_ASK, what });
    }
  }

  // ---- from the window ----

  // {do: 'chat', a: 'find'|'here'|'phone', pkg?}: an app's voice chat here | {do: 'text', a: 'read'|'unread'|'delete', id}
  // {do: 'set', what, on} | {do: 'opt', callAudio?, callVia?, btDevice?} | {do: 'ask', what} | {do: 'seen'}
  // | {do: 'send', msg} | {do: 'audio', a: 'here'|'phone'|'connect'|'check'|'settings'|'forget'} | {do: 'call', a, number?, on?}
  // | {do: 'upload', path, paths? (none: chosen here first)} | {do: 'share', a: 'mount'|'unmount'|'auto'|'serve'|'choose'|'default', on?}
  // | {do: 'out', a: 'drag'|'up'|'play'|'open'|'stop', …}: an item dragged out, a video played (shared/phoneout.js)
  // | {do: 'copyImage', data} | {do: 'shareImage', data, name}: Photos' viewer, its picture (a data: URL)
  act(r) {
    if (!r || typeof r !== 'object') return;
    const s = this.settings;
    switch (r.do) {
      case 'set':
        if (!WHAT.includes(r.what)) return;
        s[r.what] = !!r.on;
        this.save();
        if (this.phone) this.policy();
        if (r.what === 'calls' && !r.on && this.sound) this.sound.stop();
        this.applyAudio();
        return this.emit('change');
      case 'opt':
        if (typeof r.callAudio === 'boolean') { s.callAudio = r.callAudio; if (!r.callAudio && this.sound) this.sound.stop(); }
        if (['auto', 'bt', 'link'].includes(r.callVia)) { s.callVia = r.callVia; if (r.callVia === 'bt' && this.sound) this.sound.stop(); }
        if (typeof r.callRing === 'boolean') s.callRing = r.callRing; // Calls › Ring this computer (callwin.js)
        if (typeof r.callPause === 'boolean') s.callPause = r.callPause; // Calls › Pause what plays here (shared/callpause.js)
        if (typeof r.btDevice === 'string') this.btDevice(r.btDevice.slice(0, 400)); // Windows' device ids are long
        this.save();
        if (this.phone) this.policy();
        if (typeof r.btDevice === 'string' && this.audio) { this.audio.stop(); this.audio = null; }
        this.applyAudio();
        return this.emit('change');
      case 'ask':
        if (WHAT.includes(r.what) || r.what === 'bt') this.server.sendToClient({ t: T.HUB_ASK, what: r.what });
        return;
      case 'upload':
        return this.upload(r.path, r.paths);
      case 'seen':
        if (!this.unread) return;
        this.unread = 0;
        return this.emit('change');
      case 'send':
        return this.ask(r.msg);
      case 'audio':
        return this.audioAct(String(r.a || ''));
      case 'chat':
        return this.chatAct(String(r.a || ''), str(r.pkg, 200));
      case 'text':
        return this.textAct(String(r.a || ''), str(r.id, 20));
      case 'call':
        return this.callAct(String(r.a || ''), r);
      case 'share':
        return this.share && this.share.act(String(r.a || ''), r);
      case 'tether': // Internet over USB: {a: 'set', on}
        return this.tether && this.tether.act(String(r.a || ''), r);
      case 'phonenet': // The phone's internet here: {a: 'set', on}
        return this.phoneNet && this.phoneNet.act(String(r.a || ''), r);
      case 'out':
        if (!this.out) {
          if (!['drag', 'play', 'open'].includes(r.a) || !this.phone) return;
          this.out = require('./phoneout.js').create(this);
        }
        return this.out.act(r);
      case 'copyImage':
        return this.copyImage(r.data);
      case 'shareImage':
        return this.shareImage(r.data, r.name);
      case 'openImage':
        return this.openImage(r.data, r.name, r.with === true);
      case 'backup': { // Photos › settings › Photo backup: {a: 'load'} when they open, then photo-backup.js's act
        const b = this.loadBackup(true);
        if (!b) return;
        if (r.a === 'load') return this.emit('change');
        return b.act(r);
      }
      case 'contacts': { // Calls › settings › Back up contacts: {a: 'load'} when its panel opens, then contacts-backup.js's act
        const b = this.loadContacts(true);
        if (!b) return;
        if (r.a === 'load') return this.emit('change');
        return b.act(r);
      }
      default:
    }
  }

  // Messages › Back up texts and calls (shared/textbackup.js): where to save it is asked first, then the
  // phone's conversations and call history are asked for and written there. → {ok, path, threads,
  // messages, calls} | {ok: false, error | canceled}. Progress: this.textBackupState (the hub's view).
  async textBackup() {
    if (this.textBackupState) return { ok: false, error: 'A backup is already under way' };
    const texts = !!this.settings.messages, calls = !!this.settings.calls;
    const c = this.phone;
    if (!c) return { ok: false, error: 'Connect the phone first' };
    if (!texts && !calls) return { ok: false, error: 'Turn on Messages or Calls first' };
    const { dialog, BrowserWindow, app } = require('electron');
    const day = new Date().toISOString().slice(0, 10);
    const pick = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() || undefined, {
      defaultPath: require('path').join(app.getPath('documents'), `TwinDesk texts and calls ${day}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
    const TB = require('./textbackup.js');
    this.textBackupState = { threads: 0, of: 0, messages: 0 };
    this.emit('change');
    try {
      const data = await TB.collect({
        texts, calls,
        request: (m, type, match) => this._request(m, type, match),
        onProgress: (p) => { this.textBackupState = p; this.emit('change'); },
      });
      require('./atomicfile.js').write(pick.filePath, TB.fileOf(data, { phone: c.name || '' }), { mode: 0o600 });
      return { ok: true, path: pick.filePath, threads: data.threads.length, messages: data.messages, calls: data.calls.length };
    } catch (e) {
      return { ok: false, error: (e && e.message) || 'The backup didn’t finish' };
    } finally {
      this.textBackupState = null;
      this.emit('change');
    }
  }

  // Ask the phone (as a page would, ask()) and wait for its answer of that type.
  _request(m, type, match = () => true) {
    return new Promise((resolve, reject) => {
      const ev = `t:${type}`;
      const fn = (a, ctx) => { if (isPhone(ctx) && a && match(a)) { done(); resolve(a); } };
      const timer = setTimeout(() => { done(); reject(new Error('The phone didn’t answer')); }, 30000);
      const done = () => { clearTimeout(timer); this.server.removeListener(ev, fn); };
      this.server.on(ev, fn);
      if (!this.phone) { done(); return reject(new Error('The phone went away')); }
      this.ask(m);
    });
  }

  // Photos: the picture on this computer's clipboard.
  copyImage(data) {
    const img = photoImage(data);
    if (!img) return false;
    // Electron 44 has no clipboard.writeImage (#414): clipimage.js writes a ClipboardItem there.
    const { writeClipImage } = require('./clipimage.js');
    writeClipImage(require('electron').clipboard, img, img.toPNG()).catch((e) => console.warn('[hub] copy picture:', e.message));
    return true;
  }

  // Photos: the picture as a file (the temp folder's TwinDesk Photos, emptied of older ones), then
  // the system's Share for it.
  shareImage(data, name) {
    if (!this.shareSheet || !photoImage(data)) return false;
    const file = this.tempPhoto(data, name);
    if (!file) return false;
    this.shareSheet([file], require('path').basename(file, '.jpg'));
    return true;
  }

  // Photos: the picture opened in this computer's own app for pictures (Photos, Preview, an image
  // viewer); withPicker: Windows' "Open with" list.
  openImage(data, name, withPicker) {
    if (!photoImage(data)) return false;
    const file = this.tempPhoto(data, name);
    if (!file) return false;
    if (withPicker && process.platform === 'win32') {
      require('child_process').execFile('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', file], { windowsHide: true }, () => {});
      return true;
    }
    require('electron').shell.openPath(file).then((err) => err && console.warn('[hub] open:', err), () => {});
    return true;
  }

  // The picture as a file in the temp folder's TwinDesk Photos (emptied of ones over an hour old).
  tempPhoto(data, name) {
    const fs = require('fs');
    const path = require('path');
    const dir = path.join(require('os').tmpdir(), 'TwinDesk Photos');
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        try { if (Date.now() - fs.statSync(p).mtimeMs > 3600000) fs.rmSync(p, { force: true }); } catch (_) { /* in use */ }
      }
      const base = (fileName(name) || 'Photo').replace(/\.[^.]*$/, '').replace(/[\\:*?"<>|]/g, '_').slice(0, 120) || 'Photo';
      const file = path.join(dir, base + '.jpg');
      fs.writeFileSync(file, Buffer.from(String(data).slice(String(data).indexOf(',') + 1), 'base64'));
      return file;
    } catch (e) {
      console.warn('[hub] photo file:', e.message);
      return '';
    }
  }

  // What a page asks the phone for: only the fields each takes, only while that one is on.
  ask(m) {
    if (!m || typeof m !== 'object' || !ASKS[m.t] || !this.settings[ASKS[m.t]] || !this.phone) return;
    const n = (v, max, d) => Math.max(1, Math.min(max, Number.isInteger(v) ? v : d));
    const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[a-z]?\d{1,18}$/.test(x)).slice(0, 300) : []);
    const out = { t: m.t };
    switch (m.t) {
      case T.CALL_DO: return this.callAct(str(m.a, 20), m);
      case T.CALL_LOG: out.n = n(m.n, 300, 100); break;
      case T.CONTACTS: out.q = str(m.q, 80); break;
      case T.SMS_THREADS: out.n = n(m.n, 300, 60); break;
      case T.SMS_THREAD: Object.assign(out, { id: str(m.id, 20), before: Number(m.before) || 0, n: n(m.n, 200, 50) }); break;
      case T.SMS_PART: out.id = str(m.id, 40); break;
      case T.SMS_SEND: {
        Object.assign(out, { to: str(m.to, 60), body: str(m.body, 5000), ref: str(m.ref, 60), ...(Number.isInteger(m.sim) && m.sim >= 0 ? { sim: m.sim } : {}) });
        // An MMS (phones that say messages.mms): a picture, and/or everyone in a group.
        const addrs = Array.isArray(m.addrs) ? m.addrs.map((a) => str(a, 60).trim()).filter(Boolean).slice(0, 20) : [];
        if (addrs.length > 1) out.addrs = addrs;
        const image = picture(m.image, 6000000);
        if (image) out.image = image;
        break;
      }
      case T.MEDIA_LIST: Object.assign(out, { kind: ['all', 'photos', 'videos', 'screenshots'].includes(m.kind) ? m.kind : 'all', before: str(m.before, 40), n: n(m.n, 500, 120), ...(/^[A-Za-z0-9/_:.\-]{1,80}$/.test(m.album || '') ? { album: m.album } : {}) }); break; // album: one album's (media.albums: Android's bucket number, the iPhone's album identifier)
      case T.MEDIA_ALBUMS: break;
      case T.MEDIA_THUMB: out.ids = ids(m.ids); break;
      case T.MEDIA_VIEW: out.id = str(m.id, 40); break;
      case T.MEDIA_SAVE: out.ids = ids(m.ids); break;
      case T.MEDIA_DELETE:
        if (!(this.state && this.state.media.remove)) return; // an older phone app
        out.ids = ids(m.ids);
        if (!out.ids.length) return;
        break;
      case T.FS_LIST: {
        const p = phonePath(m.path);
        if (p == null) return;
        Object.assign(out, { path: p, hidden: !!m.hidden });
        break;
      }
      case T.FS_DO: {
        const p = phonePath(m.path);
        const a = ['mkdir', 'rename', 'delete'].includes(m.a) ? m.a : '';
        if (p == null || !a) return;
        Object.assign(out, { a, path: p, ref: str(m.ref, 60) });
        if (a !== 'delete' && !(out.name = fileName(m.name))) return;
        if (a === 'delete') {
          out.paths = (Array.isArray(m.paths) ? m.paths : []).map(phonePath).filter((x) => x).slice(0, 500);
          if (!out.paths.length) return;
        }
        break;
      }
      case T.FS_SAVE:
        out.paths = (Array.isArray(m.paths) ? m.paths : []).map(phonePath).filter((x) => x).slice(0, 500);
        if (!out.paths.length) return;
        break;
      default: return;
    }
    // Photos › Save, Files › Save: the files come back as an ordinary Send (file.offer, drop 'send'),
    // taken even with Take files from {name} off, since they were asked for here (#239: stuck at 0%).
    // The session goes with it. Mac allows that connection's one Send (shared/asked-send.js).
    // Windows and Linux keep their own short window and ignore the session.
    if (out.t === T.MEDIA_SAVE || out.t === T.FS_SAVE) this.emit('asked', this.phone);
    this.server.sendToClient(out);
  }

  // Files from here into a folder on the phone: it's told where this batch goes, then the batch
  // goes as Send does (a direct Wi-Fi link through Bluetooth, as for any files).
  async upload(dir, paths) {
    const p = phonePath(dir);
    if (p == null || !this.settings.files || !this.phone || !this.sendFiles) return;
    if (!Array.isArray(paths)) paths = this.choose ? await this.choose() : [];
    // Not what was just dragged off the page: it came from there.
    paths = (paths || []).filter((x) => typeof x === 'string' && x && !(this.out && this.out.owns(x))).slice(0, 1000);
    if (!paths.length || !this.phone) return;
    const batch = crypto.randomUUID();
    this.server.sendToClient({ t: T.FS_EXPECT, batch, path: p });
    if (!this.sendFiles(paths, batch)) this.emit('data', { t: T.FS_DONE, ok: false, error: 'Nothing to send', path: p });
  }

  // Answer, Decline, End, Call, Mute (the popup, the Calls page). Over Bluetooth the microphone
  // muted is this computer's; otherwise the phone's.
  callAct(a, m = {}) {
    if (!this.settings.calls || !this.phone) return;
    if (a === 'mute') {
      this.muted = !!m.on;
      if (this.soundHere) this.sound.mute(this.muted);
      else if (this.audio && this.audio.view.state === 'ready' && this.audio.view.canMute !== false) this.audio.mute(this.muted);
      else this.server.sendToClient({ t: T.CALL_DO, a: 'mute', on: this.muted });
      return this.emit('change');
    }
    if (a === 'dial') {
      const number = str(m.number, 60).replace(/[^\d+*#,;]/g, '');
      const sim = str(m.sim, 200);
      if (number) this.fromHere = Date.now();
      if (number) this.server.sendToClient({ t: T.CALL_DO, a, number, ...(sim ? { sim } : {}) });
      return;
    }
    if (a === 'answer') this.fromHere = Date.now();
    if (a === 'answer' || a === 'end' || a === 'silence') this.server.sendToClient({ t: T.CALL_DO, a });
    if (a === 'hold') this.server.sendToClient({ t: T.CALL_DO, a, on: !!m.on });
    if (a === 'dtmf' && /^[0-9*#]$/.test(String(m.key))) this.server.sendToClient({ t: T.CALL_DO, a, key: String(m.key) });
  }

  // ---- from the phone ----

  onCall(m) {
    if (!this.settings.calls) return;
    const was = this.call;
    const st = m.state === 'ringing' || m.state === 'offhook' ? m.state : 'idle';
    if (st === 'idle') {
      this.call = null;
      this.muted = false;
      this.fromHere = 0;
      if (was && this.sound && this.sound.view.app === was.pkg) this.sound.stop();
      if (was && this.audio) this.audio.idle(); // the microphone as it was, the next call here again
      if (was) this.ended = { ...was, missed: was.state === 'ringing' && was.dir === 'in', at: Date.now() };
    } else {
      const same = was && was.state === st;
      this.call = {
        state: st,
        number: str(m.number, 40) || (was ? was.number : ''),
        name: str(m.name, 100) || (was ? was.name : ''),
        photo: picture(m.photo, 60000) || (was ? was.photo : ''),
        dir: m.dir === 'out' ? 'out' : 'in',
        since: same ? was.since : Date.now(), // this computer's clock: the timer counts from here
        held: !!m.held,
        silenced: !!m.silenced,
        quiet: m.quiet === true, // the phone is in Do Not Disturb and doesn't let this call ring
        can: Array.isArray(m.can) ? m.can.filter((x) => ['hold', 'dtmf', 'silence'].includes(x)) : [], // an older phone app: none
        app: str(m.app, 60), // a call in an app (WhatsApp, Instagram…): its name; '' for the phone line
        pkg: str(m.pkg, 200), // … and its package
      };
    }
    // A call under way with the hands-free link up: its sound comes here (the phone may keep it
    // on itself when the call started there), unless it was sent to the phone during this call.
    if (st === 'offhook' && (!was || was.state !== 'offhook')) {
      this.pulled = false;
      // Over TwinDesk's connection only one answered or dialed here comes by itself: one answered on the
      // phone has a person holding it.
      const here = this.fromHere && Date.now() - this.fromHere < 90000;
      setTimeout(() => {
        if (here && this.call && this.call.state === 'offhook' && !this.pulled && this.settings.callAudio && this.viaLink) { this.pulled = true; this.bring(this.call.pkg); return; }
        const v = this.audio && this.audio.view;
        if (!this.call || this.call.state !== 'offhook' || this.pulled || !v || v.state !== 'ready' || v.here || v.canMove === false) return;
        this.pulled = true;
        this.audio.transfer(true);
      }, 1200);
    }
    this.emit('call', this.call, was);
    this.emit('change');
  }

  // A call the phone's Do Not Disturb keeps silent, while this computer follows it: no pop-up and
  // nothing paused for it. Answered, it's a call as any other.
  get quietCall() {
    const n = this.getSettings().notifs;
    return !!(this.call && this.call.quiet && this.call.state === 'ringing' && n && n.followDnd === true);
  }

  onAnswer(m) {
    if (!this.settings[ANSWERS[m.t]]) return;
    if ('data' in m) m = { ...m, data: picture(m.data, 12e6) }; // pictures only (thumbnails, previews, MMS)
    if (m.t === T.SMS_NEW && m.msg && !m.msg.out) {
      this.unread++;
      this.emit('change');
    }
    if (!this._tapped(m)) this.emit('data', m);
  }

  _tapped(m) {
    let own = false;
    for (const fn of this.taps) own = fn(m) || own;
    return own;
  }

  // ---- call sound over Bluetooth ----

  // The Bluetooth device the connected phone is (each phone its own: one paired before isn't this one), or set it.
  btDevice(id) {
    const s = this.settings;
    const phone = this.phone && this.phone.deviceId;
    if (id === undefined) return (phone && s.btDevices && s.btDevices[phone]) || '';
    if (!phone) return;
    s.btDevices = { ...(s.btDevices || {}), [phone]: id };
    this.save();
  }

  // Running only while Calls and its Bluetooth option are on, with a phone connected.
  applyAudio() {
    const s = this.settings;
    const want = !!(this.makeAudio && s.calls && s.callAudio && s.callVia !== 'link' && this.phone && this.phone.os !== 'ios'); // an iPhone's: shared/ancscall.js
    if (!want) {
      this.unwatchPair();
      if (this.audio) {
        this.audio.stop();
        this.audio = null;
        this.emit('change');
      }
      return;
    }
    if (this.audio) return;
    try {
      this.audio = this.makeAudio({ device: () => this.btDevice(), save: (id) => this.btDevice(id) });
    } catch (e) {
      console.log(`[hub] call sound: ${e.message}`);
      this.audio = null;
      return;
    }
    if (!this.audio) return;
    this.audio.on('change', () => this.emit('change'));
    this.audio.on('address', (address) => this.phone && this.server.sendToClient({ t: T.HUB_BT, address }));
    this.audio.start(this.state ? this.state.bt.name : '');
  }

  // ---- call sound over TwinDesk's own connection (callsound.js) ----

  _sound() {
    if (this.sound || !this.soundOpts) return this.sound;
    this.sound = new (require('./callsound.js').CallSound)(this.soundOpts);
    this.sound.on('change', () => this.emit('change'));
    return this.sound;
  }

  get canLink() {
    const o = this.soundOpts;
    return !!(o && this.phone && this.phone.os === 'android' && o.adb && o.adb.available && o.serial());
  }

  // A call's sound would go over the connection now: picked, or Bluetooth can't carry it.
  get viaLink() {
    if (!this.canLink || this.settings.callVia === 'bt') return false;
    if (this.settings.callVia === 'link') return true;
    const v = this.audio && this.audio.view;
    return !(v && v.state === 'ready' && v.canMove !== false);
  }

  get soundHere() { return !!(this.sound && this.sound.view.state === 'on'); }

  bring(app = '') {
    const c = this._sound();
    if (!c) return;
    c.mute(this.muted);
    c.start(app);
  }

  // A game's or a chat app's voice chat, which the phone doesn't tell as a call.
  async chatAct(a, pkg) {
    if (!this.settings.calls || !this.soundOpts || !this.phone) return;
    if (a === 'phone') return this.sound && this.sound.stop();
    if (a === 'here') return this.call && this.call.pkg !== pkg ? undefined : this.bring(pkg); // a call has the sound
    if (a !== 'find' || (this.chats && this.chats.busy)) return;
    const mine = this.chats = { busy: true, items: [], error: '' };
    this.emit('change');
    let next;
    try { next = { busy: false, items: await this._sound().chats(), error: '' }; } catch (e) { next = { busy: false, items: [], error: e.message }; }
    if (this.chats !== mine) return; // another phone meanwhile
    this.chats = next;
    this.emit('change');
  }

  // Messages: a conversation marked or deleted on the phone itself (smsmanage.js).
  async textAct(a, id) {
    if (!this.settings.messages || !this.phone || !this.soundOpts) return;
    const r = await require('./smsmanage.js').manage(this.canLink ? this.soundOpts.adb : null, this.canLink ? this.soundOpts.serial() : null, a, id).catch(() => ({ ok: false, error: 'Not done' }));
    this.emit('data', { t: 'sms.managed', a, id, ...r });
  }

  audioAct(a) {
    if (a === 'phone' && this.sound && ['starting', 'on'].includes(this.sound.view.state)) { this.pulled = true; return this.sound.stop(); }
    if (a === 'here' && this.call && this.viaLink) { this.pulled = true; return this.bring(this.call.pkg); }
    if (!this.audio) return;
    if (a === 'here' || a === 'phone') { this.pulled = true; this.audio.transfer(a === 'here'); }
    else if (a === 'connect') this.audio.start(this.state ? this.state.bt.name : '');
    else if (a === 'check') { if (this.audio.check) this.audio.check(); } // back in the window: paired meanwhile?
    else if (a === 'settings') this.pairHere();
    else if (a === 'forget') this.forget(false);
  }

  // This computer's Bluetooth settings, where the person pairs the phone over classic Bluetooth (the
  // kind a call goes through; TwinDesk doesn't pair them itself); the phone is looked for until it's there.
  pairHere() {
    if (this.btSettings) this.btSettings();
    this.watchPair();
  }

  // Forget: both forget each other, over classic Bluetooth and LE, so neither keeps keys the other
  // dropped (TwinDesk's own LE link fails on those), and this computer's Bluetooth settings open to
  // pair them again. The phone hears first: over Bluetooth LE the session may go with the pairing.
  forget(fromPhone) {
    this.emit('unasked'); // Forget: drop the Save exception even when this computer has no call audio
    if (!this.audio) return;
    if (!fromPhone && this.phone) this.server.sendToClient({ t: T.HUB_BT, address: this.audio.view.address || '', unpair: true });
    if (this.audio.unpair) this.audio.unpair();
    this.pairHere();
  }

  // Back from pairing: the phone looked for every few seconds for a while, and connected to as soon
  // as it's there (callaudio's check() only looks while it isn't).
  watchPair() {
    clearInterval(this.pairTimer);
    const until = Date.now() + PAIR_WATCH_MS;
    this.pairTimer = setInterval(() => {
      const st = this.audio && this.audio.view.state;
      if (!st || ['ready', 'connecting', 'off'].includes(st) || Date.now() > until) return this.unwatchPair();
      if (this.audio.check) this.audio.check();
    }, PAIR_POLL_MS);
    this.emit('change');
  }

  unwatchPair() {
    if (!this.pairTimer) return;
    clearInterval(this.pairTimer);
    this.pairTimer = null;
    this.emit('change');
  }

  get view() {
    const s = this.settings;
    return {
      calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, callAudio: !!s.callAudio, callRing: s.callRing !== false, callPause: !!s.callPause, callVia: s.callVia || 'auto', btDevice: this.btDevice(),
      connected: !!this.phone, name: this.phone ? this.phone.name : '',
      supported: !!this.state, // the phone app answered (an older one doesn't know these)
      perm: this.state, call: this.call, ended: this.ended, unread: this.unread, muted: this.muted,
      audio: this.audio ? this.audio.view : null, canAudio: !!this.makeAudio, audioLimit: this.audioLimit, audioStore: this.audioStore,
      // The call's sound over TwinDesk's connection (null: not on this computer). can: the phone is
      // reached for it now; via: a call would go that way now.
      link: this.soundOpts ? { can: this.canLink, via: this.viaLink, ...(this.sound ? this.sound.view : { state: 'off', app: '', error: '' }), chats: this.chats } : null,
      btSettings: !!this.btSettings, pairWatch: !!this.pairTimer, // pairing for the calls' sound: Open Bluetooth settings, looking for the phone
      share: this.share ? this.share.view : null,
      tether: this.tether ? this.tether.view : null, // Internet over USB (null: not on this computer)
      phoneNet: this.phoneNet ? this.phoneNet.view : null, // the phone's internet here (null: not on this computer)
      shareSheet: !!this.shareSheet, // Photos' Share (none on Linux)
      // Photo backup: null on a computer without it; {loaded: false} until its settings are opened or it's on.
      backup: !this.backupOpts ? null : this.backup ? this.backup.view : { loaded: false },
      contacts: !this.backupOpts ? null : this.contacts ? this.contacts.view : { loaded: false }, // Contacts backup, as Photo backup
    };
  }
}

PhoneHub.phonePath = phonePath; // shared/phoneout.js

module.exports = { PhoneHub };
