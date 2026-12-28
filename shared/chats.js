// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages' chat apps (Mac, PC and Linux): WhatsApp, Instagram, Telegram, Messenger and Signal
// conversations from a phone, kept here per phone so they're there after a restart.
//   chat.want {on}                      to the phone: send them (Messages › Chat apps in Messages)
//   chat.conv {key, app, appName, name, group, id?, reply, items: [{at, from, text, me}]}
//                                       from the phone: a conversation's recent messages, as its
//                                       notification shows them (MessagingStyle); on chat.want, the
//                                       ones open on the phone now; afterwards each one as it changes
//   notif.reply {id, text}              to the phone: an answer, through the notification's own Reply
//   chat.pic {ref, id, app, chat, image, text}
//                                       to the phone (one whose chat.conv says pic): a picture (a JPEG
//                                       data: URL), through the Reply where it takes one, else the app
//                                       opens on that conversation with it attached, to send there
//   chat.picd {ref, ok, opened, error?} from the phone: how that went (opened: waiting on the phone)
// A phone without them (an older TwinDesk) never sends chat.conv: Messages then builds the chats
// from the notifications (shared/ui-messages.js), as before.
// link: on('welcome' | 'closed' | type, fn), send(msg), current?: {deviceId}; want(): the switch.
// Multi-device: mesh {bus, isPhone(id)} instead of the facade's link (#313: a phone that wasn't the
// selected device had its conversations dropped, and was never told chat.want). Every phone's
// chat.conv is kept under its own id, each connected phone is told chat.want, and who() (the phone
// the Messages page shows) is the one answered, as the page's texts are.
'use strict';
const AtomicFile = require('./atomicfile.js');

const fs = require('fs');
const path = require('path');

const T = { WANT: 'chat.want', CONV: 'chat.conv', PIC: 'chat.pic', PICD: 'chat.picd' };
const PICTURE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
const APPS = /^(?:com\.whatsapp(?:\.w4b)?|com\.instagram\.android|org\.telegram\.messenger(?:\.web)?|org\.thunderdog\.challegram|com\.facebook\.orca|org\.thoughtcrime\.securesms)$/;
// Any other app's conversations too (Viber, LINE, Discord, Slack…: the phone sends those in Android's
// conversation style), never a texting app's: those are Messages' texts.
const PKG = /^[A-Za-z][\w]*(?:\.[\w]+)+$/;
const SMS_APPS = /^(?:com\.google\.android\.apps\.messaging|com\.samsung\.android\.messaging|com\.android\.mms|com\.android\.messaging)$/;
const isChatApp = (app) => APPS.test(app) || (PKG.test(app) && app.length <= 200 && !SMS_APPS.test(app));
const MAX_CONVS = 100; // per phone
const MAX_ITEMS = 150; // per conversation
const VIEW_CONVS = 60;
const VIEW_ITEMS = 80;
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const same = (a, b) => a.me === b.me && a.text === b.text && Math.abs(a.at - b.at) < (a.local || b.local ? 5 * 60000 : 1500);

class Chats {
  constructor({ link, mesh, dir, want, who, onChange }) {
    Object.assign(this, { link, mesh: mesh || null, want, onChange: onChange || (() => {}) });
    this.who = who || (() => (link && link.current && link.current.deviceId) || '');
    this.up = new Map(); // mesh: phone id -> what it was told (null: nothing yet this session)
    this.file = path.join(dir, 'chats.json');
    this.phones = {}; // deviceId -> {key -> conv}
    this.sessionUp = false;
    this.sentWant = null; // what the phone was told (null: nothing this session)
    this.heard = false; // the phone sent one this session: it knows chat.conv
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (j && typeof j.phones === 'object') this.phones = j.phones;
    } catch {}
    if (this.mesh) {
      const { bus, isPhone } = this.mesh;
      const came = (id) => { if (isPhone(id)) { this.up.set(id, null); this.sync(); } };
      bus.onPeer('welcome', came);
      bus.onPeer('closed', (id) => this.up.delete(id));
      for (const id of bus.connectedIds()) came(id);
      bus.on(T.CONV, (m, from) => isPhone(from) && this._conv(m || {}, from));
      bus.on(T.PICD, (m, from) => isPhone(from) && this._picd(m || {}, from));
      return;
    }
    link.on('welcome', () => {
      this.sessionUp = true;
      this.sentWant = null;
      this.sync();
    });
    link.on('closed', () => {
      this.sessionUp = false;
      this.sentWant = null;
    });
    link.on(T.CONV, (m) => this._conv(m || {}));
    link.on(T.PICD, (m) => this._picd(m || {}));
  }

  // The phone shown (who()) is connected now.
  get live() {
    return this.mesh ? this.up.has(this.who()) : this.sessionUp;
  }

  // To the phone shown.
  _send(m) {
    return this.mesh ? this.mesh.bus.send(this.who(), m) : this.link.send(m);
  }

  // Tell the phone whether to send them (the switch changed, or a new session); in Multi-device, every phone.
  sync() {
    const on = !!this.want();
    if (this.mesh) {
      for (const [id, told] of this.up) {
        if (told === on) continue;
        if (this.mesh.bus.send(id, { t: T.WANT, on })) this.up.set(id, on);
      }
      return;
    }
    if (!this.sessionUp || on === this.sentWant) return;
    this.sentWant = on;
    this.link.send({ t: T.WANT, on });
  }

  _conv(m, from) {
    const app = str(m.app, 80);
    const key = str(m.key, 300);
    const dev = from || this.who();
    if (!isChatApp(app) || !key || !dev || !Array.isArray(m.items)) return;
    this.heard = true;
    const convs = (this.phones[dev] = this.phones[dev] || {});
    const k = app + '|' + key;
    const c = convs[k] || { key: k, app, items: [] };
    c.appName = str(m.appName, 60) || c.appName || app;
    c.name = str(m.name, 200) || c.name || '';
    c.group = m.group === true;
    c.pic = m.pic === true;
    if (typeof m.avatar === 'string' && m.avatar.length < 60000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(m.avatar)) c.avatar = m.avatar; // the contact's or group's picture
    if (typeof m.id === 'string' && m.id) {
      c.id = str(m.id, 200);
      c.reply = m.reply === true;
    }
    // What was kept before this update: a message in it replaces one of those, each at most once,
    // never another message of the same update (two people, or one person twice, saying "Yes" a
    // second apart are two messages, and the resent history still merges without doubles).
    const kept = c.items.slice();
    for (const x of m.items.slice(-60)) {
      if (!x || typeof x !== 'object') continue;
      const it = { at: Number(x.at) > 0 ? Math.round(Number(x.at)) : Date.now(), from: str(x.from, 120), text: str(x.text, 4000), me: x.me === true };
      if (!it.text) continue;
      const i = kept.findIndex((y) => y && same(y, it));
      if (i >= 0) { c.items[c.items.indexOf(kept[i])] = it; kept[i] = null; } // the phone's copy replaces one typed here
      else c.items.push(it);
    }
    c.items.sort((a, b) => a.at - b.at);
    c.items = c.items.slice(-MAX_ITEMS);
    c.at = c.items.length ? c.items[c.items.length - 1].at : Date.now();
    convs[k] = c;
    const keys = Object.keys(convs);
    if (keys.length > MAX_CONVS) {
      keys.sort((a, b) => convs[a].at - convs[b].at);
      for (const old of keys.slice(0, keys.length - MAX_CONVS)) delete convs[old];
    }
    this._save();
    this.onChange();
  }

  // An answer typed here: through the conversation's notification Reply; shown at once, the
  // phone's own copy (its notification updates with it) replaces it.
  reply(key, text, image, remove) {
    if (remove) return this.remove(key); // Messages › Delete chat (from this list; a new message brings it back)
    const c = (this.phones[this.who()] || {})[key];
    const t = typeof text === 'string' ? text.trim().slice(0, 5000) : '';
    if (image) return this.picture(c, t, image);
    if (!c || !c.id || !c.reply || !t || !this.live) return false;
    this._send({ t: 'notif.reply', id: c.id, text: t });
    c.items.push({ at: Date.now(), from: '', text: t, me: true, local: true });
    c.at = Date.now();
    this._save();
    this.onChange();
    return true;
  }

  // A picture (and its caption) to a conversation: shown at once as "Picture", its state after it
  // as the phone says (chat.picd): sent, or open on the phone to send there, or not sent.
  picture(c, text, image) {
    if (!c || !c.pic || !this.live || typeof image !== 'string' || image.length > 6000000 || !PICTURE.test(image)) return false;
    const ref = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    this._send({ t: T.PIC, ref, id: c.id || '', app: c.app, chat: c.key.slice(c.app.length + 1), image, text });
    c.items.push({ at: Date.now(), from: '', text, me: true, local: true, pic: 'sending', ref });
    c.at = Date.now();
    this._save();
    this.onChange();
    return true;
  }

  _picd(m, from) {
    const ref = str(m.ref, 60);
    for (const c of Object.values(this.phones[from || this.who()] || {})) {
      const it = c.items.find((x) => x.ref === ref);
      if (!it) continue;
      it.pic = m.ok ? (m.opened ? 'opened' : 'sent') : 'failed';
      if (!m.ok) it.error = str(m.error, 120);
      this._save();
      this.onChange();
      return;
    }
  }

  // Off this computer's list (the chat on the phone stays). A new message from it starts it again.
  remove(key) {
    const convs = this.phones[this.who()];
    if (!convs || !convs[key]) return false;
    delete convs[key];
    this._save();
    this.onChange();
    return true;
  }

  clear() {
    delete this.phones[this.who()];
    this._save();
    this.onChange();
  }

  _save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const tmp = this.file + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify({ phones: this.phones }));
        fs.renameSync(tmp, this.file);
      } catch (e) {
        console.log('[chats] save: ' + e.message);
      }
    }, 1500);
  }

  // For the state: this phone's, newest first (null: the phone hasn't sent any, ever).
  view() {
    this.sync();
    const convs = this.phones[this.who()];
    if (!convs && !this.heard) return null;
    return Object.values(convs || {}).sort((a, b) => b.at - a.at).slice(0, VIEW_CONVS)
      .map((c) => ({ key: c.key, app: c.app, appName: c.appName, name: c.name, group: c.group, reply: !!(c.reply && this.live), pic: !!(c.pic && this.live), avatar: c.avatar || '', at: c.at, items: c.items.slice(-VIEW_ITEMS) }));
  }

  stop() {
    clearTimeout(this.saveTimer);
    try { AtomicFile.write(this.file, JSON.stringify({ phones: this.phones })); } catch {} // at quit: a kill now can't cut it short
  }
}

module.exports = { Chats, T, APPS, isChatApp };
