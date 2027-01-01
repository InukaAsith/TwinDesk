// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// deckmodel.cpp against shared/deck-model.js: made-up layouts, good ones and broken ones, as a file or a device may bring them.
// node deckmodel.js <program> [seed] [how many]
'use strict';
const assert = require('assert'), cp = require('child_process');
const NOW = 1790000000000;
Date.now = () => NOW;
const M = require('../../../shared/deck-model.js');

const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 2500;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const many = (n, f) => Array.from({ length: n }, (_, k) => f(k));

const JUNK = [null, true, false, 0, -1, 1.5, 7, 1e21, '', ' ', '3', ' 4 ', '0x5', '5.', '.5', '007', '1e1', '+2', '+ 2', '-0', 'Infinity', 'x', [], [3], ['4'], [1, 2], {}, { x: 1 }];
const TEXTS = ['Play', 'É à', '💻 desk', '💻'.repeat(45), 'a'.repeat(39) + '💻', 'a\nb\tc', 'a\u0000b\u0085c\u009fd\u00a0', '\ufeff x \u3000', ' ', 'x'.repeat(5000), '日本'.repeat(30)];
const IDS = ['a', 'b', 'c', 'p1', 'p2', 's1', 'main', 'keys', 'x'.repeat(40), 'x'.repeat(41), 'é', 'a b', ''];
const URLS = ['example.com', 'example.com:8080/a?b#c', 'localhost:3000', 'http://EXAMPLE.com/../a/./b', 'https://münchen.de/ü?ü#ü', 'javascript:alert(1)', 'file:///etc/passwd', 'http://', 'http:a', 'https:\\\\x\\y', 'a b.com', 'http://1.2.3', 'http://0x7f.1/', 'http://[::1]:443/', 'https://x:443', 'http://user:pa ss@h/', 'mailto:a@b', 'x:99999', 'https://a..b/', '//x', '/x', 'http://%41.com', 'https://xn--80ak6aa92e.com', '例え.jp/パス', 'http://a%00b', 'https://x/%zz', 'ſ:1a', 'http://日本。jp', 'c:/x', 'https://a_b.com/ ', '\u0001http://x'];
const REPOS = ['a/b', 'https://github.com/a/b.git', 'http://github.com/a/b/', 'a/.git', 'a/b.git/', 'a/b.git.git', 'a//', 'a/b/c', '/b', 'https://github.com/a', 'https://gitlab.com/a/b', ' a/b ', 'a/' + 'n'.repeat(100) + '.git', 'a/' + 'n'.repeat(101), 'a/b?', 5, ['a/b'], null, 'a/b\n', 'a/../'];
const ID22 = '37i9dQZF1DXcBWIGoYBM5M';
const SPOT = [`https://open.spotify.com/playlist/${ID22}?si=1`, `https://open.spotify.com/intl-de/track/${ID22}`, `spotify:album:${ID22}`, `spotify/album/${ID22}`, `open.spotify.com/intl-/track/${ID22}`, `spotify:song:${ID22}`, `spotify:show:${ID22.slice(1)}`, `spotify:spotify:artist/${ID22}xx`, [`spotify:episode:${ID22}`], `open.spotify.com/open.spotify.com/track/${ID22}`];
const COMBOS = ['Mod+KeyS', 'KeyS+Shift+Mod', 'Shift', 'Shift+Shift+KeyA', 'KeyA+KeyB', 'KeyA+KeyA', ' Alt + F4 ', '++KeyA', '', 'Ctrl+<b>', 'x'.repeat(33), 'Meta+Mod+Ctrl+Alt+Shift+Digit1', 'mod+KeyA', ['Mod+KeyC'], ['Mod', 'KeyC'], 5, null, { a: 1 }];
const junk = (v, p = 0.06) => (r() < p ? pick(JUNK) : v);
const text = () => junk(r() < 0.6 ? pick(TEXTS.slice(0, 3)) : pick(TEXTS));
const id = () => junk(pick(IDS));
const whatOf = (k) => (M.WHATS[k] ? (r() < 0.9 ? pick(M.WHATS[k]) : pick(['', 'nothing', 'constructor', null, 5])) : undefined);
function action(depth = 0) {
  if (r() < 0.04) return pick(JUNK);
  const k = r() < 0.03 ? pick(['cmd', 'page', null, 5]) : pick(r() < 0.3 ? ['macro', 'nav', 'open', 'script', 'widget'] : M.KINDS), a = { k };
  const maybe = (n, v) => { if (r() < 0.85) a[n] = junk(v); };
  if (M.WHATS[k]) maybe('what', whatOf(k));
  if (k === 'keys') maybe('combo', pick(COMBOS));
  if (k === 'text') { maybe('text', text()); maybe('enter', r() < 0.5); }
  if (k === 'macro') maybe('steps', many(pick([0, 1, 3, 25]), () => (r() < 0.05 ? pick(JUNK) : { action: depth > 1 ? null : action(depth + 1), wait: junk(int(-5, 12000)) })));
  if (['volume', 'bright'].includes(k)) { maybe('level', int(-10, 130)); maybe('step', int(0, 30)); }
  if (['output', 'input', 'bt', 'app'].includes(k)) maybe('id', text());
  if (['bright', 'slider'].includes(k)) maybe('display', text());
  if (['output', 'input', 'bt', 'app', 'slider', 'mix', 'spotify', 'obs'].includes(k)) maybe('name', text());
  if (k === 'spotify') maybe('uri', pick(SPOT));
  if (k === 'url') maybe('url', pick(URLS));
  if (M.LOCAL.includes(k)) maybe('path', pick(['/home/me/x.sh', 'C:\\x.bat', '  /a b ', ...TEXTS]));
  if (k === 'nav') maybe('to', pick(IDS));
  if (k === 'widget') { maybe('tool', pick(['', 'claude', 'codex', 'other'])); maybe('repo', pick(REPOS)); maybe('branch', text()); }
  return a;
}
const color = () => { const v = pick(['#0a84ff', '#ABCDEF', '#12345', '#1234567', 'red', '#gggggg', '']); return r() < 0.05 ? pick([null, 5, {}, undefined]) : v; }; // not an array: today's code throws there
const tile = () => (r() < 0.04 ? pick(JUNK) : { id: r() < 0.3 ? `t${int(0, 30)}` : id(), x: junk(int(0, 8)), y: junk(int(0, 8)), w: junk(int(0, 5)), h: junk(int(0, 5)), label: text(), icon: junk(pick(['play', '💻', ...TEXTS])), color: color(), action: action(), ...(r() < 0.1 ? { x: undefined } : {}) });
const zone = () => junk({ x: junk(int(-2, 14)), y: junk(int(0, 12)), w: junk(int(0, 14)), h: junk(int(1, 12)) });
const page = () => junk({ id: id(), name: text(), cols: junk(int(1, 9)), rows: junk(int(1, 9)), fit: pick([undefined, 'landscape', 'portrait', 'other']), tiles: junk(many(int(0, 14), tile)) });
const list = (max, f) => junk(many(r() < 0.03 ? max + 2 : int(0, 3), f), 0.04);
const space = () => junk(r() < 0.35
  ? { id: id(), name: text(), kind: 'windows', layouts: list(16, () => junk({ id: id(), name: text(), zones: list(12, zone) })), sets: list(24, () => junk({ id: id(), name: junk(pick(['', ...TEXTS])), display: text(), items: list(6, () => junk({ key: text(), name: text(), zone: zone() })) })) }
  : { id: id(), name: text(), kind: 'tiles', pages: list(20, page) });
const look = () => junk({ style: pick(['solid', 'glass', 'outline', 'x', null]), text: junk(r() * 2), gap: junk(r() * 30), radius: junk(int(-2, 40)), bg: color(), dim: junk(r() * 100), alpha: junk(r() * 120), blur: junk(r() * 40) });
const layout = () => {
  const n = r();
  if (n < 0.03) return pick(JUNK);
  if (n < 0.12) return { cols: junk(int(1, 9)), rows: junk(int(1, 9)), orient: pick(['portrait', 'landscape']), pages: many(int(0, 3), () => junk({ id: id(), name: text(), buttons: junk(many(int(0, 8), () => junk({ id: id(), slot: junk(int(-1, 20)), label: text(), color: color(), action: r() < 0.5 ? { k: 'media', what: pick(['volup', 'voldown', 'mute', 'next', 'volume', 'unmute']) } : r() < 0.5 ? { k: 'page', to: pick(IDS) } : action() }))) })) };
  return { v: 2, swipe: junk({ pages: junk(r() < 0.5), spaces: junk(r() < 0.5) }), orient: pick(['portrait', 'landscape', 'x', undefined]), look: look(), spaces: many(int(0, 4), space) };
};

const lines = [], want = [];
// Half a letter at the end of a cut text: JavaScript keeps it, the engine doesn't (js.h).
const whole = (t) => t.replace(/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])/g, '');
const ask = (q, answer) => { q = JSON.parse(JSON.stringify(q)); let a; try { a = answer(...q.slice(1)); } catch (e) { if (e instanceof TypeError) return undefined; throw e; } lines.push(JSON.stringify(q)); want.push(whole(JSON.stringify(a))); return a; };
let threw = 0;
for (const u of URLS) ask(['url', u], (x) => M.url(x));
for (const j of [...JUNK, '1e400', '0b12', '0b11', '0o17', '0xg', '--1', '1_0', '\u00a07\ufeff', [[5]], [null], [[]]]) ask(['number', j], (x) => String(Number(x)));
for (const c of COMBOS) for (const mac of [true, false]) ask(['codes', c, mac], (x, m) => M.codesOf(x, m));
for (let k = 0; k < count; k++) {
  ask(['action', action()], (a) => M.action(a));
  const kept = layout(), l = ask(['normalize', kept], (a) => M.normalize(a));
  if (!l) { threw++; continue; }
  assert.strictEqual(whole(JSON.stringify(M.normalize(l))).length > 0, true);
  ask(['normalize', l], (a) => M.normalize(a));
  const windows = r() < 0.7, dev = ask(['forDevice', l, windows], (a, w) => M.forDevice(a, { windows: w }));
  // Edited on the device: tiles moved, relabelled, added, gone; or something else altogether.
  let back = JSON.parse(JSON.stringify(dev));
  for (const sp of back.spaces) for (const p of sp.pages || []) {
    for (const t of p.tiles) { if (r() < 0.3) t.x = int(0, 7); if (r() < 0.2) t.label = text(); if (r() < 0.1) t.action = action(); }
    if (r() < 0.4) p.tiles.push(tile());
    if (r() < 0.2) p.tiles.splice(int(0, p.tiles.length), 1);
  }
  if (r() < 0.2) back.spaces.splice(int(0, back.spaces.length - 1), 1);
  if (r() < 0.15) back = layout();
  if (ask(['fromDevice', l, back], (a, b) => M.fromDevice(a, b)) === undefined) threw++;
  const ids = l.spaces.flatMap((x) => (x.pages || []).flatMap((p) => p.tiles.map((t) => t.id)));
  ask(['look', l, ids.length && r() < 0.8 ? pick(ids) : 'nobody'], (a, i) => { const n = M.normalize(a); return [M.find(n, i), M.uses(n, 'obs'), M.uses(n, 'keys'), M.widgets(n)]; });
}
const out = cp.spawnSync(process.argv[2], { input: lines.join('\n') + '\n', maxBuffer: 1 << 30, encoding: 'utf8' });
if (out.status !== 0) { console.error(out.stderr, out.status, out.signal); process.exit(1); }
const got = out.stdout.trimEnd().split('\n');
const NEW = new RegExp(`"([tpslw])${NOW.toString(36)}[0-9a-z]{1,2}"`, 'g');
const same = (t) => { const m = new Map(); return whole(t).replace(NEW, (x, p) => { if (!m.has(x)) m.set(x, `"${p}#${m.size}"`); return m.get(x); }); };
for (let k = 0; k < lines.length; k++) if (same(got[k] || '') !== same(want[k])) {
  const a = same(want[k]), b = same(got[k] || '');
  let n = 0; while (a[n] === b[n]) n++;
  console.error(`FAIL deckmodel, seed ${seed}, line ${k}\n${lines[k].slice(0, 600)}\nJS  …${a.slice(Math.max(0, n - 150), n + 150)}\nC++ …${b.slice(Math.max(0, n - 150), n + 150)}`);
  process.exit(1);
}
assert.ok(threw < count / 5, `${threw} threw`);
console.log(`deckmodel: ${lines.length} questions, the same answers (seed ${seed}; today's code threw at ${threw})`);
