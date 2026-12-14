// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's own HTML page (manifest page.html, docs/plugins.md), drawn on its sidebar page in a sandboxed
// frame (shared/ui-plugins.js). Its files come from tdplugin://<id>/<path>, served here from the plugin's
// folder only while it runs; every one with a Content-Security-Policy of TwinDesk's, not the plugin's:
// scripts, styles, pictures and fonts from that plugin's files only (inline too), and nothing else: no
// network (connect-src 'none'), no frames, no forms sent anywhere. The frame has no same-origin (an opaque
// origin: no access to the window, its storage or Node), no popups, no navigating the window.
//
// The page talks to its plugin only through the window (postMessage), with the helper it loads from
// tdplugin://<id>/_td/page.js: TwinDesk.call(op, args) runs one of its plugin's ctx.handle ops (as its
// buttons do), TwinDesk.onState(fn) gets its ctx.state(), TwinDesk.theme its colours; its height follows
// its content.
//
//   register()          before the app is ready (each main.js, both modes): the scheme, standard and secure
//   handle(host)        after: its files served from the host's plugins (shared/plugin-host.js start())
//   respond(host, url)  → {status, headers, body}: what handle() answers (tests)
'use strict';

const fs = require('fs');
const path = require('path');

const SCHEME = 'tdplugin';
const MAX_FILE = 16 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

const csp = (id) => {
  const own = `${SCHEME}://${id}`;
  return [
    "default-src 'none'",
    `script-src ${own} 'unsafe-inline'`,
    `style-src ${own} 'unsafe-inline'`,
    `img-src ${own} data: blob:`,
    `font-src ${own} data:`,
    `media-src ${own} data: blob:`,
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
};

// The helper every page loads (tdplugin://<id>/_td/page.js): the window's side is in shared/ui-plugins.js.
const HELPER = `// TwinDesk's page helper (shared/plugin-frame.js): this page talks to its plugin through the window only.
(function () {
  'use strict';
  var seq = 0, waiting = {}, stateFns = [], themeFns = [], state = null;
  // Its colour scheme, the window's, before it draws: a frame whose scheme differs from its element's gets an
  // opaque canvas (white under a dark window's light text). The window sets the frame's to the same.
  var scheme = function (dark) { document.documentElement.style.colorScheme = dark ? 'dark' : 'light'; };
  scheme(/[?&]scheme=dark(&|$)/.test(location.search));
  var post = function (m) { m.tdp = 1; parent.postMessage(m, '*'); };
  window.addEventListener('message', function (e) {
    if (e.source !== parent || !e.data || e.data.tdp !== 1) return;
    var m = e.data;
    if (m.t === 'res' && waiting[m.q]) { var w = waiting[m.q]; delete waiting[m.q]; if (m.ok) w[0](m.value); else w[1](new Error(m.error || 'failed')); }
    else if (m.t === 'state') { state = m.state; stateFns.forEach(function (f) { try { f(state); } catch (err) { console.error(err); } }); }
    else if (m.t === 'theme') {
      var r = document.documentElement.style;
      Object.keys(m.vars || {}).forEach(function (k) { if (/^--td-[a-z0-9-]+$/.test(k)) r.setProperty(k, m.vars[k]); });
      document.documentElement.dataset.tdTheme = m.dark ? 'dark' : 'light';
      scheme(m.dark);
      TD.theme = { dark: !!m.dark, vars: m.vars || {} };
      themeFns.forEach(function (f) { try { f(TD.theme); } catch (err) { console.error(err); } });
    }
  });
  var TD = window.TwinDesk = {
    theme: { dark: false, vars: {} },
    // One of its plugin's ops (ctx.handle), as its buttons run them; resolves with what the handler returned.
    call: function (op, args) {
      return new Promise(function (resolve, reject) { var q = ++seq; waiting[q] = [resolve, reject]; post({ t: 'call', q: q, op: String(op), args: args || {} }); });
    },
    // Its plugin's ctx.state(), now and each time it changes.
    onState: function (fn) { stateFns.push(fn); if (state !== null) fn(state); },
    onTheme: function (fn) { themeFns.push(fn); },
    get state() { return state; },
  };
  var last = 0;
  var size = function () { var h = Math.ceil(document.documentElement.scrollHeight); if (h !== last) { last = h; post({ t: 'height', h: h }); } };
  if (window.ResizeObserver) new ResizeObserver(size).observe(document.documentElement);
  window.addEventListener('load', size);
  post({ t: 'ready' });
})();
`;

const send = (status, body, type, id) => ({
  status,
  headers: {
    'content-type': type || 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(id ? { 'content-security-policy': csp(id) } : {}),
  },
  body,
});

function respond(host, url) {
  let u;
  try { u = new URL(url); } catch (_) { return send(400, 'bad address'); }
  if (u.protocol !== `${SCHEME}:`) return send(400, 'bad address');
  const id = u.hostname;
  const p = host && host.plugins && host.plugins.get(id);
  if (!p || !p.m.page || !p.m.page.html) return send(404, 'no such plugin page');
  if (!p.live) return send(409, `${p.m.name} is off`);
  let rel;
  try { rel = decodeURIComponent(u.pathname).replace(/^\/+/, ''); } catch (_) { return send(400, 'bad address'); }
  if (rel === '_td/page.js') return send(200, HELPER, TYPES['.js'], id);
  if (!rel || rel.split('/').some((x) => !x || x === '.' || x === '..') || rel.includes('\\') || rel.includes('\0')) return send(404, 'not found');
  const file = path.resolve(p.dir, ...rel.split('/'));
  const r = path.relative(p.dir, file);
  if (!r || r.startsWith('..') || path.isAbsolute(r)) return send(404, 'not found');
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return send(404, 'not a file a page uses');
  let real;
  try { real = fs.realpathSync(file); } catch (_) { return send(404, 'not found'); }
  const rr = path.relative(fs.realpathSync(p.dir), real);
  if (!rr || rr.startsWith('..') || path.isAbsolute(rr)) return send(404, 'not found'); // a link out of its folder
  let st;
  try { st = fs.statSync(real); } catch (_) { return send(404, 'not found'); }
  if (!st.isFile()) return send(404, 'not found');
  if (st.size > MAX_FILE) return send(413, 'too large');
  return send(200, fs.readFileSync(real), type, id);
}

function register() {
  const { protocol } = require('electron');
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }]);
}

function handle(host) {
  const { protocol } = require('electron');
  protocol.handle(SCHEME, (req) => {
    const r = respond(host, req.url);
    return new Response(r.body, { status: r.status, headers: r.headers });
  });
}

module.exports = { SCHEME, register, handle, respond, csp, HELPER };
