// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A test machine's screen and the test's log in a browser while it runs, to look at only: nothing here takes input.
//   WATCH=name1,name2 node watch.js [port] [log]      the page shows every machine of WATCH side by side
// It has no password: only for a private network (mac-live.yml's), never for an open port.
'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), { execFile } = require('child_process');
const port = Number(process.argv[2] || 8080), log = process.argv[3] || '', shot = path.join(os.tmpdir(), `watch-${process.pid}.jpg`);
const names = (process.env.WATCH || 'localhost').split(',').filter((n) => /^[\w.-]+$/.test(n));
const [grab, args] = process.env.WATCH_SHOT ? [process.env.WATCH_SHOT, [shot]] : ['screencapture', ['-x', '-C', '-t', 'jpg', shot]];
const viewers = new Set();
let busy = false, last = null, why = '';

function look() { // only while someone watches, one picture at a time
  if (busy || !viewers.size) return;
  busy = true;
  const from = Date.now();
  execFile(grab, args, { timeout: 5000 }, (e) => {
    try { if (e) throw e; last = fs.readFileSync(shot); why = ''; } catch (x) { why = String(x.message).slice(0, 200); }
    for (const v of viewers) if (last && v.writableLength < last.length * 2) v.write(`--f\r\nContent-Type: image/jpeg\r\nContent-Length: ${last.length}\r\n\r\n`), v.write(last), v.write('\r\n'); // a slow line misses pictures, it doesn't fall behind
    busy = false;
    setTimeout(look, Math.max(10, 150 - (Date.now() - from)));
  });
}
function tail() {
  try {
    const f = fs.openSync(log, 'r'), n = fs.fstatSync(f).size, b = Buffer.alloc(Math.min(n, 6000));
    fs.readSync(f, b, 0, b.length, n - b.length), fs.closeSync(f);
    return b.toString();
  } catch (_) { return ''; }
}
const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>TwinDesk tests</title><style>
body{margin:0;background:#111;color:#ddd;font:14px system-ui}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,560px),1fr));gap:12px;padding:12px}
h2{font-size:14px;margin:0 0 6px}img{width:100%;min-height:200px;background:#000;display:block;border-radius:6px}pre{height:180px;overflow:auto;background:#000;padding:8px;border-radius:6px;white-space:pre-wrap;font-size:12px}</style>
<main></main><script>for (const n of ${JSON.stringify(names)}) {
  const at = 'http://' + n + ':${port}', s = document.createElement('section'), h = document.createElement('h2'), i = new Image(), p = document.createElement('pre');
  h.textContent = n; i.alt = 'Screen of ' + n; s.append(h, i, p); document.querySelector('main').append(s);
  const show = () => { i.src = at + '/live?' + Date.now(); }; i.onerror = () => setTimeout(show, 3000); show();
  setInterval(async () => { try { const t = await (await fetch(at + '/log')).text(); h.textContent = n; if (t !== p.textContent) p.textContent = t, p.scrollTop = p.scrollHeight; } catch (_) { h.textContent = n + ' (not there)'; } }, 1000);
}</script>`;
http.createServer((q, r) => {
  const at = q.url.split('?')[0];
  if (q.method !== 'GET') return r.writeHead(405).end();
  if (at === '/') return r.writeHead(200, { 'Content-Type': 'text/html' }).end(page);
  if (at === '/log') return r.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' }).end((why ? `No picture: ${why}\n` : '') + tail());
  if (at !== '/live') return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=f', 'Cache-Control': 'no-store' });
  viewers.add(r), r.on('close', () => viewers.delete(r)), look();
}).listen(port, () => console.log(`Watching at port ${port}`));
