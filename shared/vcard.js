// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's contacts (contacts.dump, ContactsDump.kt) as vCard 3.0 (RFC 2425 and 2426), which every
// phone and mail app imports. Lines end CRLF and are folded at 75 bytes, never inside a character;
// text is escaped; the file is UTF-8 without a BOM.
//   card(contact) → 'BEGIN:VCARD\r\n…END:VCARD\r\n'
//   contact: {name, n: {given, family, middle, prefix, suffix}, nick, nums|emails: [{v, types, label}],
//     addrs: [{v, types, label, pobox, ext, street, city, region, zip, country}], org: {company, dept,
//     title}, bday, note, urls: [{v}], photo (a JPEG in base64)}
'use strict';

const s = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim() : '');
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const TYPES = new Set(['home', 'work', 'cell', 'fax', 'pager', 'car', 'isdn']);

// A text value: \ , ; and line breaks (RFC 2426, 4).
const esc = (v) => s(v).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

// One line, folded: 75 bytes at most without its CRLF, the next starting with a space.
function fold(line) {
  if (Buffer.byteLength(line) <= 75) return `${line}\r\n`;
  const out = [];
  if (/^[\x20-\x7e]*$/.test(line)) { // a photo: long, and one byte a character
    out.push(line.slice(0, 75));
    for (let i = 75; i < line.length; i += 74) out.push(` ${line.slice(i, i + 74)}`);
    return `${out.join('\r\n')}\r\n`;
  }
  let part = '';
  let bytes = 0;
  for (const ch of line) { // by code point: an emoji is never cut in two
    const n = Buffer.byteLength(ch);
    if (bytes + n > 75) {
      out.push(part);
      part = ' ';
      bytes = 1;
    }
    part += ch;
    bytes += n;
  }
  out.push(part);
  return `${out.join('\r\n')}\r\n`;
}

const types = (x, more = []) => {
  const t = [...more, ...(Array.isArray(x.types) ? x.types.filter((v) => TYPES.has(v)).map((v) => v.toUpperCase()) : [])];
  return t.length ? `;TYPE=${t.join(',')}` : '';
};

// Android keeps a birthday as 1990-04-12, --04-12 (no year) or what an app wrote. '' for what isn't a date:
// the shape alone isn't enough, 1990-13-45 or 2023-02-29 in a BDAY line is a date no importer can take,
// so those are kept in the note like any other text an app wrote (card() below).
function birthday(v) {
  const t = s(v);
  let m = /^(\d{4})-?(\d{2})-?(\d{2})(?:[T ].*)?$/.exec(t);
  if (m) return realDate(+m[1], +m[2], +m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : '';
  m = /^--(\d{2})-?(\d{2})$/.exec(t);
  return m && realDate(2000, +m[1], +m[2]) ? `--${m[1]}-${m[2]}` : ''; // 2000 is a leap year: --02-29 is a birthday
}

// A day that exists: a month of 1 to 12, a day within it, February's 29th only in a leap year.
function realDate(year, month, day) {
  if (!year || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function card(c) {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
  const n = c.n && typeof c.n === 'object' ? c.n : {};
  const org = c.org && typeof c.org === 'object' ? c.org : {};
  const nums = list(c.nums).filter((x) => s(x.v));
  const emails = list(c.emails).filter((x) => s(x.v));
  const full = s(c.name) || [n.prefix, n.given, n.middle, n.family, n.suffix].map(s).filter(Boolean).join(' ')
    || s(org.company) || s(c.nick) || (nums[0] && s(nums[0].v)) || (emails[0] && s(emails[0].v)) || 'Unknown';
  const named = [n.family, n.given, n.middle, n.prefix, n.suffix].some((x) => s(x));
  lines.push(`N:${named ? [n.family, n.given, n.middle, n.prefix, n.suffix].map(esc).join(';') : `;${esc(full)};;;`}`, `FN:${esc(full)}`);
  if (s(c.nick)) lines.push(`NICKNAME:${esc(c.nick)}`);
  let item = 0;
  // With a label of its own: grouped with X-ABLabel, which iPhones, Macs and Google read.
  const add = (name, x, value) => {
    const label = esc(x.label);
    if (!label) return lines.push(`${name}${value}`);
    item++;
    lines.push(`item${item}.${name}${value}`, `item${item}.X-ABLabel:${label}`);
  };
  for (const x of nums) add('TEL', x, `${types(x)}:${esc(x.v)}`);
  for (const x of emails) add('EMAIL', x, `${types(x, ['INTERNET'])}:${esc(x.v)}`);
  for (const x of list(c.addrs)) {
    const parts = [x.pobox, x.ext, x.street, x.city, x.region, x.zip, x.country].map(esc);
    if (!parts.some(Boolean)) parts[2] = esc(x.v); // an app that kept it as one text
    if (parts.some(Boolean)) add('ADR', x, `${types(x)}:${parts.join(';')}`);
  }
  if (s(org.company) || s(org.dept)) lines.push(`ORG:${esc(org.company)}${s(org.dept) ? `;${esc(org.dept)}` : ''}`);
  if (s(org.title)) lines.push(`TITLE:${esc(org.title)}`);
  const day = birthday(c.bday);
  if (day) lines.push(`BDAY:${day}`);
  const note = [s(c.note), !day && s(c.bday) ? `Birthday: ${s(c.bday)}` : ''].filter(Boolean).join('\n');
  if (note) lines.push(`NOTE:${esc(note)}`);
  // A line break in a URL is dropped, never a new vCard line of its own; other spaces are %20.
  for (const x of list(c.urls)) if (s(x.v)) lines.push(`URL:${s(x.v).replace(/[\r\n]+/g, '').replace(/\s+/g, '%20')}`);
  if (typeof c.photo === 'string' && c.photo && /^[A-Za-z0-9+/]+={0,2}$/.test(c.photo)) lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${c.photo}`);
  lines.push('END:VCARD');
  return lines.map(fold).join('');
}

module.exports = { card, fold, esc, birthday };
