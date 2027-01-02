// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the iPhone's Calls and Messages pages list (shared/ui/ui-calls.js, ui-messages.js): the calls and the
// texts that came over Bluetooth (ANCS, and the hands-free, ancscall.js) while TwinDesk runs, and the ones
// still in the iPhone's Notification Center when it connects. iOS gives no history; texts are answered by ancstext.js.
// In memory only, never written; asked for by a page while it's open (stamp says when there's more).
'use strict';

const MAX_CALLS = 100;
const MAX_THREADS = 60;
const MAX_TEXTS = 100; // of one conversation
const SMS = 'com.apple.MobileSMS';
// Chat apps' notifications are conversations too: the title is who (or the group).
const CHATS = new Set([SMS, 'net.whatsapp.WhatsApp', 'net.whatsapp.WhatsAppSMB', 'ph.telegra.Telegraph', 'com.facebook.Messenger', 'org.whispersystems.signal',
  'com.viber', 'jp.naver.line', 'com.tencent.xin', 'com.hammerandchisel.discord', 'com.tinyspeck.chatlyio', 'com.microsoft.skype.teams', 'com.skype.skype', 'com.google.Dynamite', 'im.vector.app']);

// iOS's date of a notification, "20261227T161532", in its own time.
function when(date, now) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/.exec(date || '');
  const leap = m && +m[1] % 4 === 0 && (+m[1] % 100 !== 0 || +m[1] % 400 === 0);
  const real = m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][+m[2] - 1] && +m[4] <= 23 && +m[5] <= 59 && +m[6] <= 59;
  const at = real ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN;
  return Number.isFinite(at) && at <= now + 60000 ? at : now;
}

class AncsLog {
  constructor() { this.calls = []; this.threads = new Map(); this.stamp = 0; this.unread = 0; this.n = 0; }

  // A call: {type: 'in'|'out'|'missed'|'rejected', name, number, at, dur} -> itself, to change() later.
  call(c) {
    const e = { id: ++this.n, type: 'in', name: '', number: '', at: Date.now(), dur: 0, app: '', ...c };
    this.calls.unshift(e);
    this.calls.sort((a, b) => b.at - a.at);
    this.calls.length = Math.min(this.calls.length, MAX_CALLS);
    this.stamp++;
    return e;
  }

  change(e, p) { if (e) { Object.assign(e, p); this.stamp++; } }

  // iOS's own "missed call": the one that just rang here, or one from before.
  missed(n) {
    const name = n.title || '';
    const e = this.calls.find((c) => c.name === name && Math.abs(c.at - n.at) < 120000 && (c.type === 'missed' || !c.dur));
    if (e) { if (e.type === 'in') this.change(e, { type: 'missed' }); return; }
    this.call({ type: 'missed', name, at: n.at, app: n.app === 'com.apple.mobilephone' ? '' : n.appName || '' });
  }

  text(n) {
    const body = n.body || '';
    if (!CHATS.has(n.app) || !n.title) return;
    const key = `${n.app}\n${n.title}`;
    const t = this.threads.get(key) || { key, app: n.app, appName: '', sms: n.app === SMS, name: n.title, items: [], unread: 0, at: 0 };
    if (t.items.some((x) => x.at === n.at && x.text === body)) return; // said again when it connects again
    t.appName = n.appName || t.appName;
    t.items.push({ at: n.at, text: body, from: n.subtitle || '' });
    t.items.sort((a, b) => a.at - b.at);
    if (t.items.length > MAX_TEXTS) t.items.shift();
    t.at = t.items[t.items.length - 1].at;
    if (!n.old) { t.unread++; this.unread++; }
    this.threads.set(key, t);
    if (this.threads.size > MAX_THREADS) this.threads.delete([...this.threads.values()].sort((a, b) => a.at - b.at)[0].key);
    this.stamp++;
  }

  // An answer from here (ancstext.js). maybe: no word came back whether it went.
  mine(key, text, maybe) {
    const t = this.threads.get(key);
    if (!t) return;
    t.at = Math.max(Date.now(), t.at + 1);
    t.items.push({ at: t.at, text, from: '', mine: true, maybe: !!maybe });
    if (t.items.length > MAX_TEXTS) t.items.shift();
    this.stamp++;
  }

  // A conversation was opened here.
  seen(key) {
    const t = this.threads.get(key);
    if (!t || !t.unread) return;
    this.unread = Math.max(0, this.unread - t.unread);
    t.unread = 0;
    this.stamp++;
  }

  clear(what) {
    if (what === 'calls') this.calls = [];
    else { this.threads.clear(); this.unread = 0; }
    this.stamp++;
  }

  view() { return { stamp: this.stamp, calls: this.calls, threads: [...this.threads.values()].sort((a, b) => b.at - a.at) }; }
}

module.exports = { AncsLog, when, SMS };
