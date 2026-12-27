// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// sms: and tel: links (Linux: TwinDesk is offered for them, its desktop entry's MimeType): a link
// clicked in a browser or another app starts "twindesk <link>", and TwinDesk opens Messages with the
// number (and text) filled in, or Calls with the number ready to call. Nothing is sent or dialled by
// itself.
//   parse(arg) → {kind: 'sms'|'tel', number, body} | null
//   fromArgv(argv) → the first link among them, or null
'use strict';

const SCHEMES = { sms: 'sms', smsto: 'sms', mms: 'sms', mmsto: 'sms', tel: 'tel', callto: 'tel' };

function parse(arg) {
  const s = typeof arg === 'string' ? arg.trim() : '';
  const m = /^([a-z]+):(?:\/\/)?([^?&#]*)(?:[?&]([^#]*))?/i.exec(s); // sms:+1&body=hi is Apple's form
  if (!m || s.length > 4000) return null;
  const kind = SCHEMES[m[1].toLowerCase()];
  if (!kind) return null;
  let raw = m[2];
  try { raw = decodeURIComponent(raw); } catch (_) { /* as it is */ }
  // Several recipients (sms:a,b): the first; ";" starts parameters on tel: (tel:+1;ext=2).
  const number = raw.split(/[,;]/)[0].replace(/[^0-9+*#()\-. ]/g, '').trim().slice(0, 40);
  let body = '';
  if (kind === 'sms' && m[3]) {
    for (const kv of m[3].split('&')) {
      const eq = kv.indexOf('=');
      const k = eq < 0 ? kv : kv.slice(0, eq);
      const v = eq < 0 ? '' : kv.slice(eq + 1); // a body may hold '=' of its own (body=2+2=4)
      if (k.toLowerCase() !== 'body') continue;
      try { body = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (_) { body = v; }
    }
  }
  if (!number && !body) return null;
  return { kind, number, body: body.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, 2000) };
}

function fromArgv(argv) {
  for (const a of argv || []) {
    if (typeof a !== 'string' || a.startsWith('-')) continue;
    const l = parse(a);
    if (l) return l;
  }
  return null;
}

module.exports = { parse, fromArgv };
