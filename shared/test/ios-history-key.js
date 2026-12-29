// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keep history on the iPhone (ios/TwinDesk/Core/History.swift): turning it off deletes the
// saved history and its Keychain key. The key is also cached in memory, and the cache was
// not cleared, so turning it back on in the same session encrypted with the deleted key —
// after a restart a new key was made and the saved history could not be opened.
// Swift does not compile here, so this pins forget() clearing the cache and mirrors the
// key()/forget() sequence in JS.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const swift = fs.readFileSync(path.join(__dirname, '../../ios/TwinDesk/Core/History.swift'), 'utf8');
const forget = swift.slice(swift.indexOf('private func forget()'), swift.indexOf('// The key:'));
assert.ok(forget.length > 100, 'found forget() in History.swift');
assert.ok(/cached = nil/.test(forget), 'forget() clears the cached key with the Keychain one');

// The sequence, mirrored: on, off, on again in one session, then a restart. The key the
// history is encrypted with must be the one the Keychain holds after the restart.
let keychain = null;
let cached = null;
let made = 0;
function key() {
  if (cached) return cached;
  if (keychain) { cached = keychain; return cached; }
  const k = `key${++made}`;
  keychain = k;
  cached = k;
  return cached;
}
function forgetMirror() { keychain = null; cached = null; }

key(); // turned on
forgetMirror(); // turned off: files and Keychain key go
const encryptedWith = key(); // turned back on in the same session
cached = null; // the app restarts
assert.strictEqual(key(), encryptedWith, 'after a restart the Keychain holds the key the history was encrypted with');
console.log('ios-history-key: turning Keep history off and on keeps a key the Keychain holds');
