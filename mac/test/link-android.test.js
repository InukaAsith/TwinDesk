'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Link } = require('../link');
const P = require('../../shared/protocol');
const store = require('../store');

let dir;

test.before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-link-'));
  store.init(dir);
});

test.after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function pairing(allowAndroid) {
  const link = new Link({ macId: 'mac', macName: 'Mac' });
  link.mode = 'pair';
  link.pairState = { phase: 'starting', allowAndroid, name: 'Phone' };
  link.nw = 'a'.repeat(32);
  link.seenFp = 'b'.repeat(64);
  link.sent = [];
  link._raw = (message) => link.sent.push(message);
  link._changed = () => {};
  return link;
}

test('allows Android pairing only with explicit opt-in', () => {
  const link = pairing(true);
  link._onNonce({ nonce: 'c'.repeat(32), os: P.OS.ANDROID });
  assert.equal(link.pairState.os, P.OS.ANDROID);
  assert.equal(link.pairState.phase, 'code');
  assert.deepEqual(link.sent, [{ t: P.T.PAIR_REVEAL, nonce: link.nw }]);
});

test('rejects Android pairing without opt-in', () => {
  const link = pairing(false);
  let error = '';
  link._pairFailed = (message) => { error = message; };
  link._onNonce({ nonce: 'c'.repeat(32), os: P.OS.ANDROID });
  assert.match(error, /disabled in Legacy mode/);
});

test('rejects malformed pairing JSON', () => {
  const link = pairing(true);
  let error = '';
  link._pairFailed = (message) => { error = message; };
  link._onMessage('{');
  assert.match(error, /malformed JSON/);
});
