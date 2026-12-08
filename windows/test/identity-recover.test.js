// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// windows/identity.js: a certificate its saved passphrase no longer opens (#409: INCORRECT_PASSWORD at
// every start, so no session server, no QR code, no phone) is put aside and a new one made.
// Run with: node --test windows/test/identity-recover.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-idrec-'));
process.on('exit', () => fs.rmSync(tempDir, { recursive: true, force: true }));
const env = { ...process.env, MSYS_NO_PATHCONV: '1' };

// identity-make.ps1, as openssl: a PKCS#12 file under that passphrase.
let made = 0;
function makePfx(pfx, pass) {
  made++;
  const key = path.join(tempDir, `k${made}.pem`), cert = path.join(tempDir, `c${made}.pem`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=Test'], { env, stdio: 'ignore' });
  execFileSync('openssl', ['pkcs12', '-export', '-out', pfx, '-inkey', key, '-in', cert, '-passout', 'pass:' + pass], { env, stdio: 'ignore' });
}

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') {
    return {
      app: { getPath: () => tempDir },
      safeStorage: { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(s), decryptString: (b) => String(b) },
    };
  }
  if (id === './ps') return { script: async (name, a) => makePfx(a.Pfx, a.Pass) };
  return load.call(this, id, ...args);
};
const identity = require('../identity');
Module._load = load;

test('a certificate the saved passphrase does not open is replaced, the old one kept aside', async () => {
  const first = await identity.load();
  assert.equal(made, 1);
  assert.ok(first.fp);

  // As on the reporter's PC: the passphrase on disk no longer matches the certificate.
  const passFile = path.join(tempDir, 'identity', 'identity.pass');
  fs.writeFileSync(passFile, 'f'.repeat(48));

  const second = await identity.load();
  assert.equal(made, 2, 'a new certificate');
  assert.notEqual(second.fp, first.fp);
  assert.ok(fs.existsSync(path.join(tempDir, 'identity', 'identity.pfx.old')), 'the old certificate kept aside');

  const third = await identity.load(); // and it opens from then on
  assert.equal(made, 2);
  assert.equal(third.fp, second.fp);
});
