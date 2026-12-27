// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Bytes a plugin gives its own pages as they are asked for (ctx.stream, docs/plugins.md): a song or a film on another
// computer plays, and jumps ahead, without being there whole. A page (page.html in a window, a contributed page's html, a
// ctx.window) uses td-stream://<its plugin's id>/<what> as the src of <audio>, <video> or <img>; the plugin answers
//   ctx.stream((what) => ({size, type, read(at, length) → Buffer or its Promise}) | null)
// and is asked for no more than the page takes: it stops when the page lets go. Only a plugin's own pages reach it, each
// in its plugin's session (shared/plugin-windows.js).
//
//   register()                   the scheme, once, before the app is ready (the mains)
//   respond(host, id, request)   → a Response; request: {url, headers, signal}
//   serve(host, id, session)     once per session
'use strict';

const SCHEME = 'td-stream';
const PIECE = 256 * 1024;
const TYPE = /^(audio|video|image)\/[\w.+-]{1,60}$/;

// Electron takes this call once: another scheme goes in the same list.
function register() {
  require('electron').protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: false } }]);
}
const none = (status) => new Response('', { status, headers: { 'cache-control': 'no-store' } });

// 'bytes=a-b', 'bytes=a-', 'bytes=-n' → [first, last], null: all of it, false: not there
function range(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  const first = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const last = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return first <= last && first < size ? [first, last] : false;
}

async function respond(host, id, req) {
  const mine = () => { const l = host() && host().live.get(id); return (l && l.stream) || null; };
  const fn = mine(); // the plugin that runs now: turned off, or on again, this answer ends
  let u;
  try { u = new URL(req.url); } catch (_) { return none(400); }
  if (!fn || u.protocol !== `${SCHEME}:` || u.hostname !== id) return none(404);
  let x;
  try { x = await fn(decodeURIComponent(u.pathname.slice(1)) + u.search); } catch (_) { return none(502); }
  if (!x || !Number.isSafeInteger(x.size) || x.size < 0 || typeof x.read !== 'function' || !TYPE.test(x.type)) return none(404);
  const part = range(req.headers.get('range'), x.size);
  if (part === false) return new Response('', { status: 416, headers: { 'content-range': `bytes */${x.size}` } });
  let [at, last] = part || [0, x.size - 1];
  const headers = {
    'content-type': x.type, 'content-length': String(last - at + 1), 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    ...(part ? { 'content-range': `bytes ${at}-${last}/${x.size}` } : {}),
  };
  const body = new ReadableStream({
    async pull(c) {
      if (at > last) return c.close();
      try {
        if (mine() !== fn) throw new Error('off');
        const b = await x.read(at, Math.min(PIECE, last - at + 1));
        if (!b || !b.length || b.length > last - at + 1) throw new Error('no bytes');
        at += b.length;
        c.enqueue(new Uint8Array(b));
        if (at > last) c.close();
      } catch (e) { c.error(e); }
    },
  }, { highWaterMark: 1 });
  return new Response(body, { status: part ? 206 : 200, headers });
}

function serve(host, id, session) {
  if (session.protocol && !session.protocol.isProtocolHandled(SCHEME)) session.protocol.handle(SCHEME, (req) => respond(host, id, req));
}

module.exports = { SCHEME, register, range, respond, serve };
