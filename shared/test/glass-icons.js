// The pages' glass icons are ready-made pictures (shared/gi, drawn by shared/icon/make-glass.js): each in the list is
// there and none is left over, and the Mac app takes the folder with it. Run: node shared/test/glass-icons.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const at = (f) => path.join(__dirname, '..', f);

const js = fs.readFileSync(at('ui-icons.js'), 'utf8');
const ready = /const READY = new Set\('([^']*)'/.exec(js)[1].split(' ');
const files = fs.readdirSync(at('gi'));
const hash = (key) => { let h = 0x811c9dc5; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0; return h.toString(36); };
const keys = JSON.parse(fs.readFileSync(at('icon/glass-keys.json'), 'utf8'));
const want = [...new Set(keys.map(hash))].sort();
assert.strictEqual(want.length, keys.length, 'two icons with one name');
assert.deepStrictEqual([...ready].sort(), want, 'run shared/icon/make-glass.js');
assert.deepStrictEqual(files.sort(), want.map((n) => n + '.png'));
for (const f of files) assert.ok(fs.statSync(at('gi/' + f)).size < 12000, f + ' is large');
for (const f of ['../mac/build-app.sh', '../windows/installer/build.js', '../linux/installer/build.js']) assert.match(fs.readFileSync(at(f), 'utf8'), /shared\/gi"|name === 'gi'/, f);
// Each page that draws them may load them.
for (const f of ['../windows/app.html', '../windows/mesh/app.html', '../linux/app.html', '../linux/mesh/app.html', '../mac/control.html', '../mac/mesh/control.html', 'plugins-window.html']) assert.match(fs.readFileSync(at(f), 'utf8'), /img-src 'self'|default-src 'self'(?![^"]*img-src)/, f);
console.log('glass-icons: ok');
