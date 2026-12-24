// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Universal Control's switch, read for the note on the Mac's Mouse page (shared/universalcontrol.js).
'use strict';

const assert = require('assert');
const UC = require('../universalcontrol.js');

const plist = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n${body}\n</plist>\n`;
const dict = (body) => plist(`<dict>\n${body}\n</dict>`);

assert.strictEqual(UC.parse(plist('<dict/>')), true, 'never set: allowed');
assert.strictEqual(UC.parse(dict('\t<key>HasShownControlNotification</key>\n\t<true/>')), true, 'other settings only: allowed');
assert.strictEqual(UC.parse(dict('\t<key>Disable</key>\n\t<true/>')), false);
assert.strictEqual(UC.parse(dict('\t<key>Disable</key>\n\t<false/>\n\t<key>HasShownControlNotification</key>\n\t<true/>')), true);
assert.strictEqual(UC.parse(dict('\t<key>Disable</key>\n\t<integer>1</integer>')), false);
assert.strictEqual(UC.parse(dict('\t<key>Disable</key>\n\t<integer>0</integer>')), true);
assert.strictEqual(UC.parse(dict('\t<key>DisableMagicEdges</key>\n\t<true/>')), true, 'another key');
assert.strictEqual(UC.parse(dict('\t<key>Disable</key>\n\t<string>x</string>')), null, 'unknown value: can’t tell');
for (const bad of ['', null, undefined, 'Domain not found']) assert.strictEqual(UC.parse(bad), null);

const read = (opts) => { let got; UC.read((v) => { got = v; }, opts); return got; };
const never = () => assert.fail('nothing runs');
assert.strictEqual(read({ platform: 'win32', exists: () => true, run: never }), null);
assert.strictEqual(read({ platform: 'darwin', exists: () => false, run: never }), null, 'a macOS without it');
const mac = (run) => read({ platform: 'darwin', exists: () => true, run });
assert.strictEqual(mac((_f, _a, _o, cb) => cb(new Error('timed out'), '')), null);
assert.strictEqual(mac((file, args, _o, cb) => {
  assert.deepStrictEqual([file, ...args], ['/usr/bin/defaults', '-currentHost', 'export', 'com.apple.universalcontrol', '-']);
  cb(null, plist('<dict/>'));
}), true);

console.log('universalcontrol: ok');
