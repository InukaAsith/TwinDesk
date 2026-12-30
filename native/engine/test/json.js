// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// json.h against JSON.parse and JSON.stringify. node json.js <program>: a JSON text a line in, the same thing said again out.
'use strict';
const assert = require('assert');
const cp = require('child_process');
const r = Math.random, pick = (l) => l[Math.floor(r() * l.length)];
const text = () => Array.from({ length: Math.floor(r() * 8) }, () => pick(['a', '"', '\\', '/', '\n', '\u0001', '\u001f', '\u007f', '\u2028', 'é', '€', '💻', '\ud83d', '\udcbb', '\uffff', ' ', 'zz'])).join('');
const num = () => pick([0, -0, 1, -1, 1.5, 0.1, 1e21, 1e20, 123456789012345680000, 1e-6, 1e-7, 5e-324, 1.7976931348623157e308, r(), r() * 1e6, r() * 1e-9, r() * 1e25, Math.floor(r() * 2 ** 53), 1e100, 1.23e-10]);
const make = (d) => { const k = r(); return k < 0.3 ? num() : k < 0.55 ? text() : k < 0.65 ? pick([true, false, null]) : d > 4 ? 0 : k < 0.8 ? Array.from({ length: Math.floor(r() * 5) }, () => make(d + 1)) : Object.fromEntries(Array.from({ length: Math.floor(r() * 5) }, () => [r() < 0.1 ? String(Math.floor(r() * 30)) : `k${text()}`, make(d + 1)])); };
const lines = ['01', '-', '1.', '.5', '1e', '1e+', '+1', '1e999', '-1e999', '1e-999', '0x1', 'NaN', '-0', '"\\x"', '"\\u12"', '"\\u00zz"', '"a\tb"', '[1,]', '[,1]', '{"a":1,}', '{a:1}', "{'a':1}", '{"a" 1}', 'tru', 'nullx', '1 2', ' [ 1 , { "a" : [ ] } ] ', '{"a":1,"b":2,"a":3}', '{"b":1,"7":2,"12":3,"0":4,"07":5,"-1":6,"1.5":7,"4294967294":8,"4294967295":9,"7":10,"":11}', '{"a":1,"a":{"a":2,"a":[3]},"c":0}', '"\\/"', '[[[]]]', '', '   ', '"', '[', '{', '{"a"', '{"a":', '"\\', '\ufeff1', '"\u007f"', `${'['.repeat(90)}${']'.repeat(90)}`, `[${'{"a":1},'.repeat(3000)}0]`];
while (lines.length < 40000) {
  let t = JSON.stringify(make(0), null, pick([0, 0, 0]));
  if (r() < 0.4 && t.length) { const at = Math.floor(r() * t.length); t = t.slice(0, at) + pick(['', '"', ',', '{', ']', '0', '\\', 'e', '-', '.', 'u', ' ']) + t.slice(at + pick([0, 1])); }
  if (r() < 0.2) t = t.replace(/"k/g, () => (r() < 0.3 ? `"${Math.floor(r() * 12)}` : '"k'));
  lines.push(t.replace(/[\r\n]/g, ' '));
}
const c = cp.spawnSync(process.argv[2], { input: `${lines.join('\n')}\n{"end":${JSON.stringify(Object.fromEntries(Array.from({ length: 200000 }, (_, k) => [`k${k}`, 0])))}}\n`, maxBuffer: 1 << 30 });
assert.strictEqual(c.status, 0, String(c.stderr).slice(0, 3000));
const out = c.stdout.toString('utf8').split('\n');
let good = 0;
// Halves of a pair can't be in UTF-8 itself: what's written there is what's compared.
lines.forEach((t, k) => { let want = 'no'; const said = Buffer.from(t).toString(); try { want = JSON.stringify(JSON.parse(said)); good++; } catch (_) { /* no */ } assert.strictEqual(out[k], want, JSON.stringify(said).slice(0, 500)); });
console.log(`json: ${lines.length} texts the same, ${good} of them good`);
