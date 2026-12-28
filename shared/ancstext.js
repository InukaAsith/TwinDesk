// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Answering an iPhone's text messages from the Messages page, with no app on it. ANCS brings a message and has no
// way to answer one; the iPhone's Message Access (MAP: what a car uses) sends, as SMS or iMessage, whichever iOS
// picks. The helper carries it (windows-helper Map.cs, linux-helper pbap.c):
//   mapList {n, name, addr}      -> map.list {n, items: [{who, from, text, at}]}, its inbox, newest first
//   mapSend {n, name, addr, msg} -> map.sent {n}
//   either                       -> map.failed {n, why: away|refused|none|<message>, maybe}
// maybe: it went out and no answer came, so it may have been sent: never sent again by itself.
//
// A notification has who sent it by name, never the number. It's looked up in the iPhone's own inbox by the message
// being answered, else in its contacts, and only used when there's exactly one: a text to the wrong person can't be
// taken back. Groups are refused: iOS tells neither ANCS nor MAP who's in one.
// The message's form (bMessage) follows Tether's, tried on iPhones (MIT, THIRD_PARTY_NOTICES).
//   new AncsText({ helper, name(), addr(), log, book() }) · reply(key, text) -> {ok} | {why, maybe}
'use strict';

const MAX_TEXT = 2000;
const LIST_MS = 75000; // the iPhone may ask its person first
const SEND_MS = 75000;
const NEAR_MS = 180000; // the inbox's time of a message and its notification's
const digits = (v) => String(v || '').replace(/\D/g, '');
const flat = (v) => String(v || '').replace(/\s+/g, ' ').trim();
const low = (v) => flat(v).toLowerCase();

// A phone number or an Apple Account's email, as it goes into the message; '' for anything else (a bank's name, a
// short code nobody answers, something that would break out of its line).
function address(v) {
  const s = String(v || '').trim();
  if (/^\+?[\d\s().-]{7,40}$/.test(s) && digits(s).length >= 7) return s.replace(/[^\d+]/g, '');
  return s.length <= 254 && /^[^\s@;:,\\\x00-\x1f\x7f]+@[^\s@;:,\\\x00-\x1f\x7f]+\.[^\s@;:,\\\x00-\x1f\x7f]+$/.test(s) ? s.toLowerCase() : '';
}
// The same person's: 077 1234567 is +94 77 1234567.
const same = (a) => (a.includes('@') ? a : digits(a).slice(-9));

// "20261227T161532" (the iPhone's own time), or with a Z or an offset.
function time(v) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(?:(Z)|([+-])(\d\d)(\d\d))?$/.exec(String(v || '').trim());
  if (!m) return 0;
  const p = [+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]];
  const leap = p[0] % 4 === 0 && (p[0] % 100 !== 0 || p[0] % 400 === 0);
  if (p[1] > 11 || p[2] < 1 || p[2] > [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][p[1]] || p[3] > 23 || p[4] > 59 || p[5] > 59) return 0;
  if (m[8] && (+m[9] > 14 || +m[10] > 59)) return 0;
  if (!m[7] && !m[8]) return new Date(...p).getTime();
  return Date.UTC(...p) - (m[8] ? (m[8] === '-' ? -1 : 1) * (+m[9] * 60 + +m[10]) * 60000 : 0);
}

function bmessage(to, text) {
  // A line that looks like the form's own is marked with a space, as MAP says.
  const body = String(text).split(/\r\n|\r|\n/).map((l) => (/^ *(BEGIN|END):/i.test(l) ? ' ' + l : l)).join('\r\n');
  const msg = `BEGIN:MSG\r\n${body}\r\nEND:MSG\r\n`;
  return ['BEGIN:BMSG', 'VERSION:1.0', 'STATUS:UNREAD', 'TYPE:SMS_GSM', 'FOLDER:telecom/msg/outbox',
    'BEGIN:VCARD', 'VERSION:2.1', 'N:;;;;', 'TEL:', 'END:VCARD',
    'BEGIN:BENV', 'BEGIN:VCARD', 'VERSION:2.1', 'N:;;;;',
    to.includes('@') ? `EMAIL:7:${to}` : `TEL:${to}`, // iOS drops an email's first two characters: its own mark there
    'END:VCARD', 'BEGIN:BBODY', 'CHARSET:UTF-8', `LENGTH:${Buffer.byteLength(msg)}`].join('\r\n')
    + `\r\n${msg}END:BBODY\r\nEND:BENV\r\nEND:BMSG\r\n`;
}

// Who sent the message being answered: the one address the inbox has for it, '' when there's none or more than one.
function sender(items, name, last) {
  const text = flat(last.text);
  // One person, however their number is written; two numbers of one length that share only their last
  // nine digits are two people (98765 43210 and 88765 43210), and a reply to the wrong one can't be taken back.
  const one = (l) => {
    const all = new Map();
    for (const x of l) {
      const a = address(x.from);
      if (!a) continue;
      const k = same(a);
      const had = all.get(k);
      if (had && had !== a && !a.includes('@') && digits(had).length === digits(a).length && digits(had) !== digits(a)) return '';
      all.set(k, a);
    }
    return all.size === 1 ? [...all.values()][0] : '';
  };
  const fits = items.filter((x) => {
    const t = flat(x.text); // cut at 255 bytes there
    return t && (t === text || (t.length > 60 && text.startsWith(t.replace(/(\.\.\.|…)$/, ''))));
  });
  const named = fits.filter((x) => x.who && low(x.who) === low(name));
  const near = (l) => l.filter((x) => Math.abs(time(x.at) - last.at) < NEAR_MS);
  return one(named) || one(near(named)) || (named.length ? '' : one(near(fits.filter((x) => !x.who))));
}

class AncsText {
  constructor({ helper, name, addr, log, book }) {
    Object.assign(this, { helper, name, addr: addr || (() => ''), log, book: book || (() => []) });
    this.n = 0;
    this.wait = null; // {n, done}: one at a time
    this.known = new Map(); // conversation -> its address, once found
    this.busy = false;
    helper.on('event', (e, m) => this._event(e, m || {}));
    helper.on('exit', () => this.wait && this.wait.done({ why: 'helper', maybe: this.wait.sending }));
  }

  _ask(cmd, args, ms, sending) {
    return new Promise((resolve) => {
      const n = ++this.n;
      const timer = setTimeout(() => this.wait && this.wait.done({ why: 'away', maybe: sending }), ms);
      if (timer.unref) timer.unref();
      this.wait = { n, sending, done: (r) => { clearTimeout(timer); this.wait = null; resolve(r); } };
      this.helper.send(cmd, { n, name: this.name(), addr: this.addr(), ...args });
    });
  }

  _event(e, m) {
    if (!this.wait || m.n !== this.wait.n) return;
    if (e === 'map.list') this.wait.done({ items: Array.isArray(m.items) ? m.items : [] });
    else if (e === 'map.sent') this.wait.done({ ok: true });
    else if (e === 'map.failed') this.wait.done({ why: String(m.why || 'failed').slice(0, 200), maybe: m.maybe === true });
  }

  // The message a reply is to: the last one that came. In a group it has the group under its sender's name.
  static last(t) { return t.items.filter((x) => !x.mine).pop(); }

  async _to(t) {
    if (this.known.has(t.key)) return { to: this.known.get(t.key) };
    let to = address(t.name); // nobody in the iPhone's contacts: the number itself
    if (!to) {
      const r = await this._ask('mapList', {}, LIST_MS, false);
      if (['refused', 'none', 'away', 'helper'].includes(r.why)) return r;
      to = sender(r.items || [], t.name, AncsText.last(t));
    }
    if (!to) {
      const people = this.book().filter((c) => low(c.name) === low(t.name));
      if (people.length === 1 && people[0].numbers.length === 1) to = address(people[0].numbers[0].n);
    }
    if (!to) return { why: 'who' };
    this.known.set(t.key, to);
    return { to };
  }

  async reply(key, text) {
    const t = this.log.threads.get(String(key || ''));
    text = String(text || '').slice(0, MAX_TEXT);
    if (!t || !t.sms || !text.trim()) return { why: 'failed' };
    const last = AncsText.last(t);
    if (!last || last.from) return { why: 'group' };
    if (this.busy) return { why: 'busy' };
    this.busy = true;
    try {
      const r = await this._to(t);
      if (!r.to) return { why: r.why };
      const now = AncsText.last(t);
      if (!now || now.from) return { why: 'group' }; // one came meanwhile
      const s = await this._ask('mapSend', { msg: Buffer.from(bmessage(r.to, text)).toString('base64') }, SEND_MS, true);
      if (s.ok || s.maybe) this.log.mine(key, text, !s.ok);
      return s.ok ? { ok: true } : { why: s.why, maybe: s.maybe };
    } finally { this.busy = false; }
  }
}

module.exports = { AncsText, address, bmessage, sender, time };
