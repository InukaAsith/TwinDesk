// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share by QR code (File Sharing › Send & receive; Mac, Windows, Linux): files, a folder (as one ZIP) or
// a text for any phone or computer on the same network, with no TwinDesk and no pairing there. This
// computer serves the page itself, over the local network only: the link holds a random code (128
// bits), and it ends after 10 minutes or at Stop. With "Let them send files here" on, the page also
// takes files, saved in the received folder: each is turned down when that drive hasn't room for it,
// written to a hidden part file first and given a free name (never over a file, never through a link).
//   const q = new QrShare({saveDir: () => dir, onChange: () => push()});
//   q.start({files: [abs], folder: abs, text, upload, addresses: ['192.168.1.4'], from: 'My PC'}) → view
//   q.view() → {on, url, urls, until, items, text, upload, received, downloads, why?}; q.stop()
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const http = require('http');
const path = require('path');
const { zipFolder, listFolder, zipSize } = require('./zipstream.js');
const { uniquePath, placeFile, capName } = require('./received.js');

const LIFE_MS = 10 * 60000;
const MAX_FILES = 500;
const MAX_TEXT = 100000;
const MAX_UPLOAD = 64 * 1024 ** 3; // one file sent to this computer
const MAX_UPLOADS_AT_ONCE = 4;
const SPARE = 256 * 1024 * 1024; // left free on the drive after an upload
const PART = '.twindesk-qr-part';

// A name from the other device, made safe for every file system here.
function safeName(n) {
  let s = String(n || '').normalize('NFC').slice(0, 10000)
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u061c]/g, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/^[.\s]+/, '_').replace(/[.\s]+$/, '').trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = '_' + s;
  return capName(s) || 'file';
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const disposition = (name) => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
function human(n) {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  let s = n.toFixed(n < 10 ? 1 : 0);
  if (Number(s) >= 1024 && i < u.length - 1) { i++; s = (n / 1024).toFixed(1); } // 1048575 B is 1.0 MB, not 1024 KB
  return `${s} ${u[i]}`;
}

async function freeBytes(dir) {
  try { const s = await fsp.statfs(dir); return Number(s.bavail) * Number(s.bsize); } catch (_) { return Infinity; }
}

class QrShare {
  constructor({ saveDir = () => '', onChange = () => {}, onReceived = () => {}, now = () => Date.now(), port = 0 } = {}) {
    this.port = port;
    this.saveDir = saveDir;
    this.onChange = onChange;
    this.onReceived = onReceived;
    this.now = now;
    this.server = null;
    this.share = null; // {token, items, folder, text, upload, from, until, urls}
    this.received = [];
    this.downloads = 0;
    this.uploads = 0;
    this.timer = null;
    this.why = '';
  }

  // files: absolute paths; folder: one absolute path (a ZIP); text: a string. Any of them, at least one.
  async start({ files = [], folder = '', text = '', upload = false, addresses = [], from = 'TwinDesk' } = {}) {
    this.stop(true);
    this.why = '';
    const items = [];
    for (const f of (Array.isArray(files) ? files : []).slice(0, MAX_FILES)) {
      if (typeof f !== 'string' || !path.isAbsolute(f)) continue;
      try { const st = await fsp.lstat(f); if (st.isFile()) items.push({ abs: f, name: path.basename(f), size: st.size }); } catch (_) { /* gone */ }
    }
    let dir = null;
    if (typeof folder === 'string' && folder && path.isAbsolute(folder)) {
      try {
        if ((await fsp.lstat(folder)).isDirectory()) {
          const list = await listFolder(folder);
          const name = path.basename(folder) || 'Folder';
          dir = { abs: folder, name, count: list.filter((e) => !e.dir).length, size: zipSize(list, name) };
        }
      } catch (e) { this.why = /too many/.test(e.message) ? 'That folder has too many files' : 'That folder can’t be read'; }
    }
    const txt = typeof text === 'string' ? text.slice(0, MAX_TEXT) : '';
    if (!items.length && !dir && !txt.trim() && !upload) { this.onChange(); return this.view(); }
    const addrs = (Array.isArray(addresses) ? addresses : []).filter((a) => typeof a === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(a));
    if (!addrs.length) { this.why = 'No network'; this.onChange(); return this.view(); }
    const token = crypto.randomBytes(16).toString('base64url');
    const server = http.createServer((req, res) => this.handle(req, res));
    server.requestTimeout = 0; // a big file over Wi-Fi takes as long as it takes
    server.headersTimeout = 20000;
    try {
      // The fixed port first (Linux Setup's Fix opens it in the firewall), any free one when it's taken.
      const listen = (port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '0.0.0.0', () => { server.removeListener('error', reject); resolve(); }); });
      try { await listen(this.port); } catch (e) { if (!this.port || e.code !== 'EADDRINUSE') throw e; await listen(0); }
    } catch (e) { this.why = 'Couldn’t start sharing: ' + e.code; this.onChange(); return this.view(); }
    server.on('error', () => {});
    const port = server.address().port;
    this.server = server;
    this.share = { token, items, folder: dir, text: txt, upload: !!upload, from: String(from || 'TwinDesk').slice(0, 60), until: this.now() + LIFE_MS, urls: addrs.slice(0, 4).map((a) => `http://${a}:${port}/${token}/`) };
    this.received = [];
    this.downloads = 0;
    this.timer = setTimeout(() => this.stop(), LIFE_MS);
    if (this.timer.unref) this.timer.unref();
    this.onChange();
    return this.view();
  }

  stop(quiet = false) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.server) { const s = this.server; this.server = null; s.close(); if (s.closeAllConnections) s.closeAllConnections(); }
    const was = !!this.share;
    this.share = null;
    if (was && !quiet) this.onChange();
  }

  view() {
    const s = this.share;
    if (!s) return { on: false, why: this.why || '' };
    return {
      on: true, url: s.urls[0], urls: s.urls, until: s.until, upload: s.upload, text: s.text ? s.text.slice(0, 200) : '',
      items: [...s.items.map((i) => ({ name: i.name, size: i.size, kind: 'file' })), ...(s.folder ? [{ name: s.folder.name + '.zip', size: s.folder.size, count: s.folder.count, kind: 'folder' }] : [])],
      received: this.received.slice(-20), downloads: this.downloads, why: this.why || '',
    };
  }

  // ---- the page and its downloads ----
  handle(req, res) {
    const s = this.share;
    const base = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' };
    const fail = (code, msg) => { if (!res.headersSent) res.writeHead(code, { ...base, 'Content-Type': 'text/plain; charset=utf-8' }); res.end(msg || ''); };
    let url;
    try { url = new URL(req.url, 'http://x'); } catch (_) { return fail(400); }
    const parts = url.pathname.split('/').filter(Boolean);
    // The code compared in constant time; any other path is just "not found".
    const tok = Buffer.from(parts[0] || '');
    if (!s || tok.length !== Buffer.byteLength(s.token) || !crypto.timingSafeEqual(tok, Buffer.from(s.token))) return fail(404, 'This link has ended.');
    if (this.now() > s.until) { res.on('finish', () => this.stop()); return fail(410, 'This link has ended.'); }
    const what = parts[1] || '';
    if (req.method === 'GET' && !what) {
      res.writeHead(200, { ...base, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:" });
      return res.end(this.page(s));
    }
    if (req.method === 'GET' && what === 'f') {
      const item = s.items[Number(parts[2])];
      if (!item || !/^\d+$/.test(parts[2] || '')) return fail(404);
      return this.sendFile(item, req, res, base, fail);
    }
    if (req.method === 'GET' && what === 'zip' && s.folder) return this.sendZip(s.folder, req, res, base, fail);
    if (req.method === 'POST' && what === 'up') return this.takeFile(s, url, req, res, base, fail);
    return fail(404);
  }

  async sendFile(item, req, res, base, fail) {
    let fh;
    try {
      fh = await fsp.open(item.abs, 'r');
      const st = await fh.stat();
      res.writeHead(200, { ...base, 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Content-Disposition': disposition(item.name) });
      this.downloads++;
      this.onChange();
      const stream = fh.createReadStream();
      fh = null; // the stream closes it
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch (_) {
      if (fh) fh.close().catch(() => {});
      fail(404, 'That file isn’t there any more.');
    }
  }

  async sendZip(folder, req, res, base, fail) {
    let list;
    try { list = await listFolder(folder.abs); } catch (_) { return fail(404, 'That folder can’t be read.'); }
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    res.writeHead(200, { ...base, 'Content-Type': 'application/zip', 'Content-Length': zipSize(list, folder.name), 'Content-Disposition': disposition(folder.name + '.zip') });
    this.downloads++;
    this.onChange();
    try {
      for await (const chunk of zipFolder(folder.abs, { root: folder.name, entries: list, signal: ac.signal })) {
        if (!res.write(chunk)) await new Promise((r) => { res.once('drain', r); res.once('close', r); });
        if (ac.signal.aborted) return;
      }
      res.end();
    } catch (_) { res.destroy(); } // a file changed or went: the download fails rather than ending short
  }

  // ---- a file sent to this computer ----
  async takeFile(s, url, req, res, base, fail) {
    if (!s.upload) return fail(403, 'This link doesn’t take files.');
    const size = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(size) || size < 0) return fail(411, 'Size missing.');
    if (size > MAX_UPLOAD) return fail(413, 'That file is too big.');
    if (this.uploads >= MAX_UPLOADS_AT_ONCE) return fail(429, 'Wait for the other files to finish.');
    const dir = this.saveDir();
    if (!dir) return fail(503, 'No folder to save in.');
    if (size + SPARE > await freeBytes(dir)) return fail(507, 'The computer’s drive is full.');
    const name = safeName(url.searchParams.get('n'));
    const tmp = path.join(dir, `.${crypto.randomBytes(6).toString('hex')}${PART}`);
    this.uploads++;
    let got = 0;
    let done = false;
    const out = fs.createWriteStream(tmp, { flags: 'wx' });
    const finish = async (ok) => {
      if (done) return;
      done = true;
      this.uploads--;
      if (!ok) { out.destroy(); fs.rm(tmp, { force: true }, () => {}); return; }
      try {
        const dest = uniquePath(dir, name);
        placeFile(tmp, dest);
        this.received.push({ name: path.basename(dest), size: got, at: this.now() });
        this.onReceived(dest);
        this.onChange();
        res.writeHead(200, { ...base, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('ok');
      } catch (_) { fs.rm(tmp, { force: true }, () => {}); fail(500, 'Couldn’t save it.'); }
    };
    out.on('error', () => { finish(false); fail(500, 'Couldn’t save it.'); });
    req.on('data', (c) => {
      got += c.length;
      if (got > size) { req.destroy(); finish(false); return; }
      if (!out.write(c)) { req.pause(); out.once('drain', () => req.resume()); }
    });
    req.on('aborted', () => finish(false));
    req.on('close', () => { if (got < size) finish(false); });
    req.on('end', () => {
      if (got !== size) { finish(false); return fail(400, 'Cut short.'); }
      out.end(() => finish(true));
    });
  }

  page(s) {
    const list = [
      ...s.items.map((it, i) => `<a class="item" href="f/${i}" download><span class="n">${esc(it.name)}</span><span class="s">${human(it.size)}</span></a>`),
      ...(s.folder ? [`<a class="item" href="zip" download><span class="n">${esc(s.folder.name)}.zip</span><span class="s">${s.folder.count} files · ${human(s.folder.size)}</span></a>`] : []),
    ].join('');
    const text = s.text ? `<h2>Text</h2><textarea id="t" readonly>${esc(s.text)}</textarea><button id="copy">Copy</button>` : '';
    const up = s.upload ? `<h2>Send files to ${esc(s.from)}</h2><label class="pick">Choose files<input id="up" type="file" multiple hidden></label><div id="ups"></div>` : '';
    const left = Math.max(0, s.until - this.now());
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>From ${esc(s.from)}</title>
<style>
:root{color-scheme:light dark;--a:#0a84ff}body{font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:24px 16px;max-width:560px;margin:auto}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:24px 0 8px;opacity:.75}.sub{opacity:.6;font-size:13px}
.item{display:flex;justify-content:space-between;gap:12px;padding:14px 16px;margin:8px 0;border-radius:12px;background:rgba(127,127,127,.12);color:inherit;text-decoration:none}
.item .n{overflow-wrap:anywhere;font-weight:500}.item .s{opacity:.6;white-space:nowrap}
textarea{width:100%;box-sizing:border-box;min-height:120px;border-radius:12px;padding:12px;font:inherit;background:rgba(127,127,127,.12);color:inherit;border:0}
button,.pick{display:inline-block;margin-top:8px;padding:10px 18px;border-radius:10px;border:0;background:var(--a);color:#fff;font:inherit;cursor:pointer}
.up{font-size:14px;margin:6px 0}.bar{height:4px;background:rgba(127,127,127,.25);border-radius:2px;overflow:hidden}.bar i{display:block;height:100%;background:var(--a);width:0}
</style></head><body>
<h1>From ${esc(s.from)}</h1><div class="sub">Shared with TwinDesk over this network. <span id="left"></span></div>
${list ? `<h2>Files</h2>${list}` : ''}${text}${up}
<script>
(function(){var end=Date.now()+${left};function tick(){var m=Math.max(0,Math.round((end-Date.now())/60000));document.getElementById('left').textContent=m?('Ends in '+m+' min.'):'Ends in under a minute.';}tick();setInterval(tick,15000);
var c=document.getElementById('copy');if(c)c.onclick=function(){var t=document.getElementById('t');t.select();var ok=false;try{if(navigator.clipboard){navigator.clipboard.writeText(t.value);ok=true;}}catch(e){}if(!ok){try{ok=document.execCommand('copy');}catch(e){}}c.textContent=ok?'Copied':'Select and copy';};
var u=document.getElementById('up');if(!u)return;var q=[],busy=0;u.onchange=function(){for(var i=0;i<u.files.length;i++)q.push(u.files[i]);u.value='';next();};
function next(){while(busy<2&&q.length){busy++;send(q.shift());}}
function send(f){var row=document.createElement('div');row.className='up';row.textContent=f.name;var bar=document.createElement('div');bar.className='bar';var fill=document.createElement('i');bar.appendChild(fill);row.appendChild(bar);document.getElementById('ups').appendChild(row);
var x=new XMLHttpRequest();x.open('POST','up?n='+encodeURIComponent(f.name));x.upload.onprogress=function(e){if(e.lengthComputable)fill.style.width=(100*e.loaded/e.total)+'%';};
x.onload=function(){busy--;row.firstChild.textContent=f.name+(x.status===200?' — sent':' — '+(x.responseText||'not sent'));fill.style.width=x.status===200?'100%':'0';next();};
x.onerror=function(){busy--;row.firstChild.textContent=f.name+' — not sent';next();};x.send(f);}
})();
</script></body></html>`;
  }
}

module.exports = { QrShare, safeName, human, LIFE_MS };
