// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// clipact.cpp and modules.cpp against shared/clipact.js and shared/modules.js, on texts and settings made up.   node small.js <program> [texts] [seed]
'use strict';
const path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '../../..'), A = require(path.join(ROOT, 'shared/clipact.js')), M = require(path.join(ROOT, 'shared/modules.js'));
const [program, count = 4000, seed = Date.now() % 1e6] = process.argv.slice(2);
let x = (Number(seed) * 2654435761 >>> 0) || 1;
const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
const pick = (...a) => a[Math.floor(r() * a.length)], yes = (p = 0.5) => r() < p, many = (n, f) => Array.from({ length: Math.floor(r() * n) }, f);
const num = (n) => Array.from({ length: n }, () => Math.floor(r() * 10)).join(''), n = (a, b) => a + Math.floor(r() * (b - a + 1));

const host = () => pick('example.com', 'a.b-c.co.uk', 'Ex.Org', '192.168.1.5', '[::1]', 'localhost', 'münchen.de', 'a..b', 'x', '-a.com', 'a_b.com', 'a@b.com', 'u:p@x.com', 'bank.com@evil.example', '', 'a|b.com', 'a<b', 'a.c0m', 'a.c');
const texts = [
  () => pick('http://', 'https://', 'HTTPS://', 'ftp://', 'http:/', 'https:///') + host() + pick('', '', ':80', ':99999', ':x', ':') + pick('', '/', '/a?b=c#d', '?q', '#h', '/ a', '/é', '\\x'),
  () => pick('www.', 'WWW.', 'www', 'www..') + host() + pick('', '/', '/p/q?x', ' ', '?x'),
  () => pick('', 'mailto:', 'MAILTO:') + pick('me', 'a.b+c', 'é', '', 'a b', 'x%y_z-') + pick('@', '@', '@@', '') + host(),
  () => pick('', 'tel:', 'TEL:', 'tel') + pick('', '+', '+', '(', ' ') + Array.from({ length: n(1, 6) }, () => num(n(1, 5))).join(pick(' ', '-', '.', '', ') ', '(', '()', '( )', '--', '.-', '\u00a0', ', ')) + pick('', '', '-', ')', '.', 'x'),
  () => pick('2026-01-02', '12.3.2026', '1-2-34', '12.5-2026', '1234567.89', '192.168.100.200', '650.555.0100', '+1.650.555.0100', '1234567', '12345678', '123456789', '(650) 555-0100', '+44 7911 123456', '300.168.100.200', '', ' ', '+', 'tel:', '1 234 567', '00.00.000.00', 'x'.repeat(2050), '1234567890123456'),
];
const ID = () => pick(...M.IDS, 'files', 'files', 'drop', 'drop', 'nope', 5, null, 'mirror'), list = () => pick(many(7, ID), many(7, ID), undefined, 'files', {});
const cfg = () => pick(null, 5, {}, ...Array(9).fill(0).map(() => ({ off: list(), was: list(), gone: list() })));
const ops = [], want = [];
const add = (o, v) => { ops.push(JSON.stringify(o)); want.push(v === undefined ? null : v); };
for (let k = 0; k < Number(count); k++) {
  let t = pick(...texts)();
  if (yes(0.1)) t = ` ${t}\n`;
  add({ op: 'act', t }, A.of(t));
  const c = cfg(), i = String(ID()), on = yes(), was = yes(), gone = yes(0.3), a = many(7, ID);
  add({ op: 'set', c, i, on, was, gone }, M.set(c, i, on, was, gone)); add({ op: 'restored', c, i }, M.restored(c, i)); add({ op: 'view', c, a }, M.view(c, a));
}
const p = cp.spawnSync(program, { input: ops.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
if (p.status !== 0) { console.error(`C++ ended with ${p.status} ${p.signal || ''}\n${(p.stderr || '').slice(-3000)}`); process.exit(1); }
const got = p.stdout.trim().split('\n'), seen = {};
want.forEach((v, k) => {
  const g = JSON.parse(got[k]);
  if (v && v.kind) seen[v.kind] = (seen[v.kind] || 0) + 1;
  if (g && g.kind === 'link') { try { g.url = new URL(g.url).href; } catch { /* it isn't one */ } } // it's opened as it was written
  if (JSON.stringify(g) !== JSON.stringify(v)) { console.error(`${ops[k]}\n  today ${JSON.stringify(v)}\n  C++   ${JSON.stringify(g)}\n(seed ${seed})`); process.exit(1); }
});
if (!(seen.link && seen.mail && seen.call)) { console.error('not every kind came', seen); process.exit(1); }
console.log(`small: ok, ${ops.length} calls (seed ${seed})`);
