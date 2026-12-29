// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's contacts and last calls over Bluetooth (windows-helper Pbap.cs, linux-helper pbap.c), for its Calls page and for
// a caller's name. In memory only, never written. Read when the page asks; once the iPhone allowed it, also
// when it links. Older than MAX_AGE it's read again the next time the page opens.
//   new AncsBook({ helper, name(), addr() (Linux finds it by that), allowed(), allow(on), onChange }) · pull(force) · contacts · calls · nameOf(number)
//   state: '' | 'reading' | 'ok' | 'refused' (Sync Contacts is off there) | 'failed'
'use strict';

const MAX_AGE = 3600000;
const MAX = 20000;
const digits = (v) => String(v || '').replace(/\D/g, '');
const unesc = (v) => v.replace(/\\n/gi, ' ').replace(/\\([,;:\\])/g, '$1').trim();
const LABEL = { CELL: 'mobile', IPHONE: 'iPhone', HOME: 'home', WORK: 'work', MAIN: 'main' };

// "20261227T161532", in the phone's own time, or with a Z or an offset; 0 when it isn't a real time
// (a month of 13 or an hour of 99 would otherwise roll over into another day's call).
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

function parse(text) {
  const out = [];
  for (const card of String(text || '').replace(/\r?\n[ \t]/g, '').split(/BEGIN:VCARD/i).slice(1, MAX + 1)) {
    const c = { name: '', numbers: [], at: 0, type: '' };
    let n = '';
    for (const line of card.split(/\r?\n/)) {
      const m = /^(?:[\w-]+\.)?([\w-]+)((?:;[^:]*)?):(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1].toUpperCase();
      const par = m[2].toUpperCase();
      if (key === 'FN') c.name = unesc(m[3]).slice(0, 200);
      else if (key === 'N') { const [last, first, mid] = m[3].split(/(?<!\\);/).map(unesc); n = [first, mid, last].filter(Boolean).join(' ').slice(0, 200); }
      else if (key === 'TEL' && digits(m[3]) && c.numbers.length < 20) c.numbers.push({ n: unesc(m[3]).slice(0, 40), label: LABEL[(par.match(/IPHONE|CELL|HOME|WORK|MAIN/) || [])[0]] || '' });
      else if (key === 'X-IRMC-CALL-DATETIME') { c.at = time(m[3]); c.type = { MISSED: 'missed', RECEIVED: 'in', DIALED: 'out' }[(par.match(/MISSED|RECEIVED|DIALED/) || [])[0]] || ''; }
    }
    c.name = c.name || n;
    out.push(c);
  }
  return out;
}

class AncsBook {
  constructor({ helper, name, addr, allowed, allow, onChange }) {
    Object.assign(this, { helper, name, addr: addr || (() => ''), allowed: allowed || (() => false), allow: allow || (() => {}), onChange: onChange || (() => {}) });
    this.clear();
    helper.on('event', (e, m) => this._event(e, m || {}));
    helper.on('exit', () => { if (this.state === 'reading') { this.state = 'failed'; this.onChange(); } });
  }

  clear() { this.state = ''; this.contacts = []; this.calls = []; this.at = 0; this.parts = {}; this.left = 0; this.byEnd = new Map(); this.stamp = (this.stamp || 0) + 1; }

  pull(force) {
    if (this.state === 'reading' || (!force && this.state === 'ok' && Date.now() - this.at < MAX_AGE)) return;
    this.state = 'reading';
    this.parts = { pb: [], cch: [] };
    this.left = 2;
    for (const what of ['pb', 'cch']) this.helper.send('pbapPull', { name: this.name(), addr: this.addr(), what });
    this.onChange();
  }

  linked() { if (this.allowed()) this.pull(false); }

  _event(e, m) {
    if (!['pbap.data', 'pbap.done', 'pbap.failed'].includes(e) || this.state !== 'reading' || !this.parts[m.what]) return;
    if (e === 'pbap.data') { this.parts[m.what].push(String(m.text || '')); return; }
    if (e === 'pbap.done') {
      const cards = parse(this.parts[m.what].join(''));
      if (m.what === 'pb') this._contacts(cards);
      else this.calls = cards.filter((c) => c.at && c.type).map((c) => ({ type: c.type, name: c.name, number: (c.numbers[0] || {}).n || '', at: c.at, dur: 0, app: '' }));
    } else if (m.what === 'pb') this.why = String(m.why || '');
    this.parts[m.what] = null;
    if (--this.left) return;
    const ok = this.contacts.length || this.calls.length;
    this.state = ok ? 'ok' : this.why === 'refused' ? 'refused' : 'failed';
    this.why = '';
    if (ok) { this.at = Date.now(); if (!this.allowed()) this.allow(true); }
    this.stamp++;
    this.onChange();
  }

  _contacts(cards) {
    this.contacts = cards.filter((c) => c.numbers.length).map((c) => ({ name: c.name || c.numbers[0].n, numbers: c.numbers }));
    this.byEnd = new Map();
    for (const c of this.contacts) for (const x of c.numbers) {
      const d = digits(x.n);
      if (d.length < 6) continue;
      const key = d.slice(-9);
      if (!this.byEnd.has(key)) this.byEnd.set(key, []);
      this.byEnd.get(key).push({ d, name: c.name });
    }
  }

  // Whose number: the last nine digits, so 077 1234567 is +94 77 1234567. Two numbers can share those
  // nine and still be different people (98765 43210 and 88765 43210), so the longest ending in common
  // wins, and a tie between different names is nobody rather than the wrong one.
  nameOf(number) {
    const d = digits(number);
    if (d.length < 6) return '';
    let best = -1;
    let names = new Set();
    for (const c of this.byEnd.get(d.slice(-9)) || []) {
      let n = 0;
      while (n < Math.min(d.length, c.d.length) && d[d.length - 1 - n] === c.d[c.d.length - 1 - n]) n++;
      if (n > best) { best = n; names = new Set([c.name]); } else if (n === best) names.add(c.name);
    }
    return names.size === 1 ? [...names][0] : '';
  }

  // The iPhone's own list with what came here since; a call in both once, as it was seen here (it has its length).
  merge(calls) {
    // The same number written two ways shares its last nine digits; two numbers of one length that
    // differ before those nine are different people, however alike their endings.
    const sameNumber = (a, b) => { const x = digits(a), y = digits(b); return x.slice(-9) === y.slice(-9) && (x.length !== y.length || x === y); };
    const same = (a, b) => Math.abs(a.at - b.at) < 90000 && (sameNumber(a.number, b.number) || a.name === b.name || !a.number || !b.number);
    const old = this.calls.filter((c) => !calls.some((x) => !x.app && same(x, c)));
    return [...calls.map((c) => (c.name ? c : { ...c, name: this.nameOf(c.number) })), ...old].sort((a, b) => b.at - a.at).slice(0, 200);
  }
}

module.exports = { AncsBook, parse };
