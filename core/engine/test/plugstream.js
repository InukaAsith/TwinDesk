// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plugstream.cpp against shared/plugin-stream.js: the same requests to both, parts and wholes, plugins that answer with too little, too much,
// nothing or an error, and pages that let go half way. node plugstream.js <program> [requests] [seed]
'use strict';
const cp = require('child_process'), http = require('http'), path = require('path'), { respond } = require('../../../shared/plugin-stream.js');
const count = Number(process.argv[3]) || 300, seed = Number(process.argv[4]) || 1;
let z = seed >>> 0;
const r = () => { z = (z + 0x6d2b79f5) >>> 0; let t = Math.imul(z ^ (z >>> 15), 1 | z); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (l) => l[Math.floor(r() * l.length)], int = (a, b) => a + Math.floor(r() * (b - a + 1));
const host = () => ({ live: new Map([['one', { stream: plugin }]]) });
const plugin = (w) => {
  if (w.startsWith('no')) return null;
  if (!w.includes('?%7B')) throw new Error('what');
  const x = JSON.parse(decodeURIComponent(w.slice(w.indexOf('?%7B') + 1)));
  return { ...x, read: async (at, len) => {
    if (at >= (x.ends === undefined ? 1e9 : x.ends)) { if (x.empty) return Buffer.alloc(0); throw new Error('no'); }
    const b = Buffer.alloc(Math.min(len, x.most || 1e9) + (x.more || 0));
    for (let i = 0; i < b.length; i++) b[i] = ((at + i) * 31) % 251;
    return b;
  } };
};
const HEADS = ['content-type', 'content-length', 'accept-ranges', 'cache-control', 'content-range'];
const js = async (what, range) => {
  const H = host(), a = await respond(() => H, 'one', { url: 'td-stream://one/' + what, headers: new Headers(range ? { range } : {}) });
  const o = { status: a.status, heads: Object.fromEntries(HEADS.map((h) => [h, a.headers.get(h)])), size: 0, sum: 0, whole: true };
  try { for await (const b of a.body) add(o, b); } catch (_) { o.whole = false; }
  return o;
};
const add = (o, b) => { for (let i = 0; i < b.length; i++) o.sum = (o.sum * 33 + b[i]) >>> 0; o.size += b.length; };
const own = (base, what, range, stop) => new Promise((ok) => {
  const q = http.get(base + what, { headers: range ? { range } : {}, agent: false }, (a) => {
    const o = { status: a.statusCode, heads: Object.fromEntries(HEADS.map((h) => [h, a.headers[h] === undefined ? null : a.headers[h]])), size: 0, sum: 0, whole: true };
    a.on('data', (b) => { add(o, b); if (stop && o.size >= stop) q.destroy(); });
    a.on('error', () => { o.whole = false; }); a.on('close', () => { if (!a.complete) o.whole = false; ok(o); });
  });
  q.on('error', (e) => ok({ status: e.message, heads: {}, size: 0, sum: 0, whole: false }));
});
(async () => {
  const p = cp.spawn(path.resolve(process.argv[2]), [], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '', base = '', left = 0;
  p.stdout.setEncoding('utf8').on('data', (d) => { out += d; for (let k; (k = out.indexOf('\n')) >= 0; out = out.slice(k + 1)) { const l = out.slice(0, k).trim(); if (l.startsWith('http')) base = l; else left = Number(l.slice(5)); } });
  const until = async (fn, what) => { for (let k = 0; k < 400; k++) { if (fn()) return; await new Promise((ok) => setTimeout(ok, 10)); } console.log('FAIL never: ' + what); process.exit(1); };
  await until(() => base, 'an address');
  const seen = {};
  let jobs = [];
  for (let k = 0; k < count; k++) {
    const size = pick([0, 1, 5, 1000, 262144, 262145, 700000]), x = { size, type: pick(['audio/mpeg', 'video/mp4', 'image/png', 'audio/x-a.b+c-d', 'text/html', 'audio/', 'Audio/mpeg']) };
    if (r() < 0.2) x.most = pick([1, 1000, 100000].filter((n) => size / n < 2000)); if (r() < 0.1) x.more = 1; if (r() < 0.15) { x.ends = int(0, size); x.empty = r() < 0.5; }
    if (r() < 0.05) x.size = pick([-1, 1.5, '5', null]);
    const what = pick(['a%20song', 'a', 'é'.normalize(), 'no', 'deep/one', '%zz', '']) + '?' + encodeURI(JSON.stringify(x));
    const range = r() < 0.6 ? pick([`bytes=${int(0, size + 2)}-`, `bytes=${int(0, size)}-${int(0, size + 5)}`, `bytes=-${int(0, size + 5)}`, 'bytes=-', 'bytes=0-', ' bytes=0-1 ', 'bytes=0-1,3-4', 'bites=0-1', 'bytes=5-2', `bytes=${size}-`, 'bytes=99999999999999999999-']) : '';
    jobs.push((async () => {
      const [a, b] = await Promise.all([js(what, range), own(base, encodeURI(decodeURI(what.split('?')[0].replace('%zz', '%25zz'))).replace('%25zz', '%zz') + '?' + what.split('?')[1], range)]);
      if (!a.whole && b.status === 'socket hang up') Object.assign(b, { status: a.status, heads: a.heads, whole: false }); // broken before its first bytes
      if (a.status >= 400) for (const h of ['content-type', 'content-length', 'cache-control']) a.heads[h] = b.heads[h] = null; // of nothing
      if (!a.whole && !b.whole) a.size = b.size = a.sum = b.sum = 0; // how much of a broken one came is the line's
      if (JSON.stringify(a) !== JSON.stringify(b)) { console.log(`FAIL seed ${seed}: ${what} ${range}\njs  ${JSON.stringify(a)}\nc++ ${JSON.stringify(b)}`); process.exit(1); }
      seen[a.status + (a.whole ? '' : ' broken')] = (seen[a.status + (a.whole ? '' : ' broken')] || 0) + 1;
    })());
    if (jobs.length > 12) { await Promise.all(jobs); jobs = []; }
  }
  await Promise.all(jobs);
  await until(() => left === 0, 'everything let go, still ' + left);
  const big = 'a?' + encodeURI(JSON.stringify({ size: 50e6, type: 'audio/mpeg' }));
  await own(base, big, '', 300000);
  await until(() => left === 0, 'let go with the page');
  const going = own(base, big, ''); await until(() => left === 0, ''); setTimeout(() => p.stdin.write('stop\n'), 60);
  const x = await going;
  if (x.whole && x.size === 50e6 ? false : x.whole) { console.log('FAIL it went on'); process.exit(1); }
  if ((await own(base.replace(/\/[0-9a-f]+\/$/, '/' + '0'.repeat(48) + '/'), big)).status !== 404) { console.log('FAIL a name that’s guessed'); process.exit(1); }
  p.stdin.end();
  console.log(`plugstream: ${count} requests the same (seed ${seed}); ${JSON.stringify(seen)}`);
  process.exit(0);
})();
