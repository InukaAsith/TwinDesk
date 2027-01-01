R"js(// The parts of Intl scripts use: a zone's clock, dates and times said the English way, names of a few languages.
const fs = require('fs');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const zones = new Map();
// A zone's file as Linux and the Mac keep it (RFC 8536): when its clock changes, and the rule after the last one.
function tzif(b) {
  if (b.toString('latin1', 0, 4) !== 'TZif') return null;
  const counts = (at) => [20, 24, 28, 32, 36, 40].map((k) => b.readUInt32BE(at + k)); // isut isstd leap time type char
  let at = 0, [u, s, l, t, y, c] = counts(0), n = 4;
  if (b[4] >= 50) { at = 44 + t * 5 + y * 6 + c + l * 8 + s + u; [u, s, l, t, y, c] = counts(at); n = 8; }
  at += 44;
  const times = [], types = [], idx = [];
  for (let k = 0; k < t; k++) times.push(n === 8 ? Number(b.readBigInt64BE(at + k * 8)) : b.readInt32BE(at + k * 4));
  at += t * n;
  for (let k = 0; k < t; k++) idx.push(b[at + k]);
  at += t;
  for (let k = 0; k < y; k++) types.push([b.readInt32BE(at + k * 6), b[at + k * 6 + 4]]);
  at += y * 6 + c + l * (n + 4) + s + u;
  const rule = n === 8 ? b.toString('latin1', at + 1, b.length - 1) : '';
  return { times, idx, types, rule: posix(rule) };
}
const hms = (s) => { const m = /^([+-]?)(\d+)(?::(\d+))?(?::(\d+))?$/.exec(s); return (m[1] === '-' ? -1 : 1) * (m[2] * 3600 + (m[3] || 0) * 60 + Number(m[4] || 0)); };
function posix(s) { // "CET-1CEST,M3.5.0,M10.5.0/3"
  const N = '(<[^>]+>|[A-Za-z]{3,})', T = '([+-]?\\d+(?::\\d+){0,2})', m = new RegExp(`^${N}${T}(?:${N}${T}?(?:,([^,/]+)(?:/${T})?,([^,/]+)(?:/${T})?)?)?$`).exec(s);
  if (!m) return null;
  const std = -hms(m[2]);
  return { std, dst: m[3] ? (m[4] ? -hms(m[4]) : std + 3600) : null, from: m[5], fromAt: hms(m[6] || '2'), to: m[7], toAt: hms(m[8] || '2') };
}
const day = (y, r) => { // when a rule's day begins, seconds
  let m = /^M(\d+)\.(\d+)\.(\d+)$/.exec(r);
  if (m) { const [, mo, w, d] = m.map(Number), first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay(), last = new Date(Date.UTC(y, mo, 0)).getUTCDate(); let x = 1 + ((d - first + 7) % 7) + (w - 1) * 7; while (x > last) x -= 7; return Date.UTC(y, mo - 1, x) / 1000; }
  m = /^(J?)(\d+)$/.exec(r);
  const leap = new Date(Date.UTC(y, 1, 29)).getUTCMonth() === 1, n = Number(m[2]);
  return Date.UTC(y, 0, 1) / 1000 + (m[1] ? n - 1 + (leap && n > 59 ? 1 : 0) : n) * 86400;
};
const byRule = (r, t) => { if (r.dst === null || !r.from) return r.std; const y = new Date((t + r.std) * 1000).getUTCFullYear(), a = day(y, r.from) + r.fromAt - r.std, b = day(y, r.to) + r.toAt - r.dst; return (a < b ? t >= a && t < b : t >= a || t < b) ? r.dst : r.std; };
// How far a zone's clock is from UTC's then, ms; null: there's no such zone
function offset(zone, ms) {
  if (/^(UTC|GMT|Etc\/(UTC|GMT|UCT|Universal|Zulu))$/i.test(zone)) return 0;
  if (process.platform === 'win32') { const v = sys.job('offset', [zone, ms]); return v === undefined ? null : v; }
  if (!/^[\w+-]+(\/[\w+-]+)*$/.test(zone)) return null;
  const k = zone.toLowerCase();
  if (!zones.has(k)) {
    let z = null;
    for (const d of ['/usr/share/zoneinfo', '/var/db/timezone/zoneinfo', '/usr/lib/zoneinfo']) if (!z) { try { z = tzif(fs.readFileSync(`${d}/${zone}`)); } catch (_) { /* not there */ } }
    zones.set(k, z);
  }
  const z = zones.get(k), t = Math.floor(ms / 1000);
  if (!z) return null;
  const { times, idx, types, rule } = z;
  if (!times.length || t >= times[times.length - 1]) return (rule ? byRule(rule, t) : types[times.length ? idx[idx.length - 1] : 0][0]) * 1000;
  if (t < times[0]) return (types.find((x) => !x[1]) || types[0])[0] * 1000;
  let a = 0, b = times.length - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (times[m] <= t) a = m; else b = m - 1; }
  return types[idx[a]][0] * 1000;
}
let mine = null;
const here = () => { if (mine === null) { mine = process.env.TZ || ''; try { if (!mine) mine = (/zoneinfo\/(.+)$/.exec(fs.readlinkSync('/etc/localtime')) || [])[1] || ''; } catch (_) { /* no link */ } try { if (!mine) mine = fs.readFileSync('/etc/timezone', 'utf8').trim(); } catch (_) { /* none */ } mine = mine.replace(/^:/, '') || 'UTC'; } return mine; };
const two = (n) => String(n).padStart(2, '0');
class DateTimeFormat {
  constructor(l, o = {}) {
    o = { ...o };
    if (o.timeZone !== undefined) { o.timeZone = String(o.timeZone); if (offset(o.timeZone, 0) === null) throw new RangeError(`Invalid time zone specified: ${o.timeZone}`); }
    this.l = [].concat(l || [])[0] || (process.env.LC_ALL || process.env.LC_TIME || process.env.LANG || '').replace(/[.@].*/, '').replace('_', '-') || 'en-US';
    if (!/^[a-z]{2,3}(-|$)/i.test(this.l)) this.l = 'en-US';
    if (o.dateStyle) Object.assign(o, { full: { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }, long: { year: 'numeric', month: 'long', day: 'numeric' }, medium: { year: 'numeric', month: 'short', day: 'numeric' }, short: { year: '2-digit', month: 'numeric', day: 'numeric' } }[o.dateStyle]);
    if (o.timeStyle) Object.assign(o, { hour: 'numeric', minute: '2-digit' }, o.timeStyle === 'short' ? {} : { second: '2-digit' });
    if (!['weekday', 'year', 'month', 'day', 'hour', 'minute', 'second'].some((k) => o[k])) Object.assign(o, { year: 'numeric', month: 'numeric', day: 'numeric' }, o._both ? { hour: 'numeric', minute: '2-digit', second: '2-digit' } : {});
    this.o = o;
    this.h12 = o.hour12 ?? (o.hourCycle ? /^h1/.test(o.hourCycle) : /^en-(US|AU|CA|IN|NZ|PH)|^en$/i.test(this.l));
    this.us = /^en(-US)?$/i.test(this.l);
  }
  _d(t) { const ms = t === undefined ? Date.now() : Number(t); if (!Number.isFinite(ms)) throw new RangeError('Invalid time value'); if (this.o.timeZone === undefined) return new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return new Date(ms + offset(this.o.timeZone, ms)); }
  formatToParts(t) {
    const { o } = this, d = this._d(t), out = [], put = (type, value) => out.push({ type, value: String(value) }), lit = (v) => put('literal', v);
    const word = o.month === 'long' || o.month === 'short', y = o.year === '2-digit' ? two(d.getUTCFullYear() % 100) : d.getUTCFullYear(), n = (v, h) => (h === '2-digit' ? two(v) : v);
    const month = word ? (o.month === 'long' ? MONTHS[d.getUTCMonth()] : MONTHS[d.getUTCMonth()].slice(0, 3)) : n(d.getUTCMonth() + 1, o.month === undefined ? '' : o.month === '2-digit' || !this.us ? '2-digit' : '');
    const date = o.year || o.month || o.day;
    if (o.weekday) { put('weekday', o.weekday === 'long' ? DAYS[d.getUTCDay()] : DAYS[d.getUTCDay()].slice(0, 3)); if (date) lit(this.us || !word || o.year ? ', ' : ' '); }
    const order = this.us ? ['month', 'day', 'year'] : ['day', 'month', 'year'];
    let first = true;
    for (const k of order) { if (!o[k]) continue; if (!first) lit(word ? (this.us && k === 'year' && o.day ? ', ' : ' ') : '/'); first = false; put(k, k === 'month' ? month : k === 'year' ? y : n(d.getUTCDate(), !word && !this.us ? '2-digit' : o.day)); }
    if (o.hour || o.minute || o.second) {
      if (date || o.weekday) lit(o.dateStyle === 'full' || o.dateStyle === 'long' ? ' at ' : ', ');
      const h = d.getUTCHours();
      if (o.hour) put('hour', this.h12 ? n(h % 12 || 12, o.hour) : two(h));
      if (o.minute) { if (o.hour) lit(':'); put('minute', o.hour || o.second || o.minute === '2-digit' ? two(d.getUTCMinutes()) : d.getUTCMinutes()); }
      if (o.second) { if (o.hour || o.minute) lit(':'); put('second', o.minute || o.second === '2-digit' ? two(d.getUTCSeconds()) : d.getUTCSeconds()); }
      if (o.hour && this.h12) { lit(' '); put('dayPeriod', this.us ? (h < 12 ? 'AM' : 'PM') : h < 12 ? 'am' : 'pm'); }
    }
    return out;
  }
  format(t) { return this.formatToParts(t).map((x) => x.value).join(''); }
  resolvedOptions() { return { locale: this.l, calendar: 'gregory', numberingSystem: 'latn', timeZone: this.o.timeZone ?? here() }; }
}
class NumberFormat {
  constructor(l, o = {}) { this.o = o; }
  format(v) {
    const { o } = this, pct = o.style === 'percent';
    if (typeof v === 'bigint') return String(v).replace(/\B(?=(\d{3})+$)/g, ',');
    v = Number(v) * (pct ? 100 : 1);
    if (!Number.isFinite(v)) return Number.isNaN(v) ? 'NaN' : v < 0 ? '-∞' : '∞';
    const low = o.minimumFractionDigits ?? 0, high = Math.max(low, o.maximumFractionDigits ?? (pct ? 0 : 3));
    let [a, b = ''] = Math.abs(v).toFixed(high).split('.');
    while (b.length > low && b.endsWith('0')) b = b.slice(0, -1);
    if (o.useGrouping !== false) a = a.replace(/\B(?=(\d{3})+$)/g, ',');
    return `${v < 0 && Number(a.replace(/,/g, '') + b) ? '-' : ''}${a}${b ? `.${b}` : ''}${pct ? '%' : ''}`;
  }
  resolvedOptions() { return { locale: 'en-US' }; }
}
const LANGS = { ar: 'Arabic', bn: 'Bangla', bg: 'Bulgarian', ca: 'Catalan', zh: 'Chinese', hr: 'Croatian', cs: 'Czech', da: 'Danish', nl: 'Dutch', en: 'English', et: 'Estonian', fil: 'Filipino', fi: 'Finnish', fr: 'French', de: 'German', el: 'Greek', gu: 'Gujarati', he: 'Hebrew', hi: 'Hindi', hu: 'Hungarian', id: 'Indonesian', ga: 'Irish', it: 'Italian', ja: 'Japanese', kn: 'Kannada', ko: 'Korean', lv: 'Latvian', lt: 'Lithuanian', ms: 'Malay', ml: 'Malayalam', mr: 'Marathi', nb: 'Norwegian Bokmål', no: 'Norwegian', fa: 'Persian', pl: 'Polish', pt: 'Portuguese', pa: 'Punjabi', ro: 'Romanian', ru: 'Russian', sr: 'Serbian', si: 'Sinhala', sk: 'Slovak', sl: 'Slovenian', es: 'Spanish', sw: 'Swahili', sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai', tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu', vi: 'Vietnamese', cy: 'Welsh' };
class DisplayNames { constructor(l, o) { this.o = o; } of(c) { return this.o.type === 'language' ? LANGS[String(c).toLowerCase().split(/[-_]/)[0]] || c : c; } }
const base = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
class Collator { constructor(l, o = {}) { this.o = o; this.compare = (a, b) => { const f = (s) => (o.sensitivity === 'base' ? String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() : o.sensitivity === 'accent' ? String(s).toLowerCase() : String(s)); a = f(a); b = f(b); if (o.numeric) { const x = a.match(/\d+|\D+/g) || [], y = b.match(/\d+|\D+/g) || []; for (let k = 0; k < Math.min(x.length, y.length); k++) { const n = /^\d/.test(x[k]) && /^\d/.test(y[k]) ? Number(x[k]) - Number(y[k]) : local.call(base(x[k]), base(y[k])); if (n) return n < 0 ? -1 : 1; } if (x.length !== y.length) return x.length < y.length ? -1 : 1; } return local.call(a, b); }; } resolvedOptions() { return { locale: 'en-US' }; } }
// a.localeCompare(b): letters whatever their accents and case, then accents, then small before big; signs before digits before letters
const CLASS = (c) => (/\p{L}/u.test(c) ? 3 : /\p{N}/u.test(c) ? 2 : /\s/.test(c) ? 0 : 1);
const SIGNS = '_-,;:!?.\'"()[]{}@*/\\&#%`^+<=>|~$';
const local = function localeCompare(b) {
  const x = String(this).normalize('NFD'), y = String(b).normalize('NFD');
  if (x === y) return 0;
  const strip = (s) => s.replace(/[\u0300-\u036f]/g, ''), p = [...strip(x)], q = [...strip(y)];
  for (let k = 0; k < Math.min(p.length, q.length); k++) {
    const m = p[k].toLowerCase(), n = q[k].toLowerCase();
    if (m === n) continue;
    const c = CLASS(m), d = CLASS(n);
    if (c !== d) return c < d ? -1 : 1;
    if (c === 1) { const i = SIGNS.indexOf(m), j = SIGNS.indexOf(n); if (i !== j && i >= 0 && j >= 0) return i < j ? -1 : 1; }
    return m < n ? -1 : 1;
  }
  if (p.length !== q.length) return p.length < q.length ? -1 : 1;
  const l = x.toLowerCase(), r = y.toLowerCase();
  if (l !== r) return l < r ? -1 : 1;
  for (let k = 0; k < p.length; k++) if (p[k] !== q[k]) return p[k] === p[k].toLowerCase() ? -1 : 1;
  return 0;
};
class PluralRules { select(n) { return n === 1 ? 'one' : 'other'; } }
class RelativeTimeFormat { constructor(l, o = {}) { this.o = o; } format(v, u) { u = String(u).replace(/s$/, ''); if (this.o.numeric === 'auto' && u === 'day' && Math.abs(v) < 2) return ['yesterday', 'today', 'tomorrow'][v + 1]; const n = Math.abs(v), t = `${new NumberFormat().format(n)} ${u}${n === 1 ? '' : 's'}`; return v < 0 || Object.is(v, -0) ? `${t} ago` : `in ${t}`; } }
class ListFormat { constructor(l, o = {}) { this.w = o.type === 'disjunction' ? 'or' : 'and'; } format(l) { l = [...l]; return l.length < 2 ? l.join('') : l.length === 2 ? l.join(` ${this.w} `) : `${l.slice(0, -1).join(', ')}, ${this.w} ${l[l.length - 1]}`; } }
class Segmenter { constructor(l, o = {}) { this.o = o; } segment(s) { const re = this.o.granularity === 'word' ? /[\p{L}\p{N}\p{M}'’]+|\s+|[^]/gu : /\p{RI}\p{RI}|\p{Extended_Pictographic}[\p{EMod}\ufe0f\u20e3]*(?:\u200d\p{Extended_Pictographic}[\p{EMod}\ufe0f]*)*|\r\n|[^]\p{M}*/gu; return [...s.matchAll(re)].map((m) => ({ segment: m[0], index: m.index, input: s, isWordLike: /[\p{L}\p{N}]/u.test(m[0]) })); } }
module.exports = { DateTimeFormat, NumberFormat, DisplayNames, Collator, PluralRules, RelativeTimeFormat, ListFormat, Segmenter, getCanonicalLocales: (l) => [].concat(l || []), supportedValuesOf: () => [] };
const put = (to, k, v) => Object.defineProperty(to, k, { value: v, writable: true, configurable: true });
put(Date.prototype, 'toLocaleString', function f(l, o) { return Number.isNaN(this.getTime()) ? 'Invalid Date' : new DateTimeFormat(l, { ...o, _both: true }).format(this); });
put(Date.prototype, 'toLocaleDateString', function f(l, o) { return Number.isNaN(this.getTime()) ? 'Invalid Date' : new DateTimeFormat(l, o).format(this); });
put(Date.prototype, 'toLocaleTimeString', function f(l, o) { return Number.isNaN(this.getTime()) ? 'Invalid Date' : new DateTimeFormat(l, o && (o.hour || o.minute || o.second || o.timeStyle) ? o : { ...o, hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(this); });
put(Number.prototype, 'toLocaleString', function f(l, o) { return new NumberFormat(l, o).format(Number(this)); });
put(String.prototype, 'localeCompare', function localeCompare(b, l, o) { return o ? new Collator(l, o).compare(String(this), String(b)) : local.call(this, String(b)); });
)js"
