// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// appmacsystem.cpp against shared/universalcontrol.js, with made-up settings of Universal Control.
// node appmacsystem.js <program> [scenes] [seed]
'use strict';
const assert = require('assert'), cp = require('child_process'), UC = require('../../../shared/universalcontrol.js');
const [, , exe, count = 4000, seed = 7] = process.argv;
let n = +seed;
const rnd = (m) => (n = (n * 48271) % 2147483647) % m, pick = (l) => l[rnd(l.length)];
const space = () => pick(['', '\n', '\t', ' \n\t ']);
const value = () => pick(['<true/>', '<false/>', '<true />', '<false\n/>', '<integer>1</integer>', '<integer>0</integer>', '<integer> -3 </integer>', '<integer></integer>', '<integer>00</integer>', '<string>x</string>', '<real>1</real>', '<true>', '']);
const entry = () => `<key>${pick(['Disable', 'Disable', 'DisableMagicEdges', 'HasShownControlNotification', 'disable', 'Ünicode'])}</key>${space()}${value()}${space()}`;
const scene = () => ({ there: rnd(12) > 0, ok: rnd(8) > 0, out: rnd(10) ? `<?xml version="1.0"?>\n${pick(['<plist version="1.0">', '<plist>', '<plist\n>', '<list>'])}${Array.from({ length: rnd(5) }, entry).join('')}</plist>\n` : pick(['', 'Domain not found', '<plist', '<plist>']) });
const all = Array.from({ length: +count }, scene);
const r = cp.spawnSync(exe, { input: all.map((c) => JSON.stringify(c)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 27, timeout: 30000 });
assert.strictEqual(r.status, 0, r.stderr);
const got = r.stdout.trim().split('\n'), seen = {};
for (const [k, c] of all.entries()) {
  const ran = [];
  let on;
  UC.read((v) => { on = v; }, { platform: 'darwin', exists: (p) => { ran.push(p); return c.there; }, run: (file, args, o, fn) => { ran.push(file, ...args, o.timeout); fn(c.ok ? null : new Error('no'), c.out); } });
  seen[on] = (seen[on] || 0) + 1;
  assert.deepStrictEqual(JSON.parse(got[k]), { ran, on }, JSON.stringify(c));
}
assert(seen.true > 50 && seen.false > 50 && seen.null > 50, JSON.stringify(seen));
if (process.platform === 'darwin') { // mac/proximity-lock.js consoleUnlocked, which needs Electron
  const info = cp.execFileSync('/usr/sbin/ioreg', ['-n', 'Root', '-d', '1'], { encoding: 'utf8', timeout: 5000 });
  const open = require('fs').statSync('/dev/console').uid === process.getuid() && /^\s*"IOConsoleLocked" = No\s*$/m.test(info) && !/"CGSSessionScreenIsLocked"\s*=\s*Yes/.test(info);
  assert.strictEqual(cp.execFileSync(exe, ['console'], { encoding: 'utf8', timeout: 5000 }).trim(), open ? '1' : '0', info);
  console.log(`this Mac's screen: ${open ? 'unlocked' : 'locked, or somebody else’s'}, as today's app says`);
}
console.log(`Universal Control: ${all.length} settings read the same (${JSON.stringify(seen)})`);
