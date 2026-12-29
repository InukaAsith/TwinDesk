// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A file's type comes from its extension, so a file merely named like one ("png", "zip", a hidden
// ".txt") is not that type: Drop showed it as a picture and the phone drive served it as one.
// A real extension still counts, whatever its case.
// Run: node shared/test/file-mime.js
'use strict';

const assert = require('assert');
const { mimeOf } = require('../drop.js');
const { typeOf } = require('../phonedrive.js');

for (const name of ['png', 'zip', 'txt', 'mp4', '.png', '.txt', 'noext', 'file.']) {
  assert.strictEqual(mimeOf(name), 'application/octet-stream', `drop: ${name} has no extension`);
  assert.strictEqual(typeOf(name), 'application/octet-stream', `phone drive: ${name} has no extension`);
}
assert.strictEqual(mimeOf('/home/me/Pictures/png'), 'application/octet-stream', 'drop: a path ending in an extensionless name');
assert.strictEqual(mimeOf('photo.png'), 'image/png');
assert.strictEqual(mimeOf('PHOTO.JPG'), 'image/jpeg');
assert.strictEqual(typeOf('photo.png'), 'image/png');
assert.strictEqual(typeOf('PHOTO.JPG'), 'image/jpeg');
assert.strictEqual(typeOf('app.apk'), 'application/vnd.android.package-archive');

console.log('file-mime: ok');
