// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// safeStorage, reading and writing what Electron's does, so what's saved stays readable both ways
// (Chromium's os_crypt). Linux: AES-128-CBC with a key made from a password in the keyring ("v11"), or
// from a fixed one without a keyring ("v10"). Windows: AES-256-GCM with a key in Local State that DPAPI keeps
// ("v10"), older ones DPAPI alone. Mac: as Linux, with the password in the Keychain ("v10").
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function windows({ wire, app }) {
  const dpapi = (op, b) => Buffer.from(wire.ask(op, { b: b.toString('base64') }) || '', 'base64');
  let key = null;
  const get = (make) => {
    if (key) return key;
    const file = path.join(app.getPath('userData'), 'Local State');
    let state = {};
    try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* none yet */ }
    const kept = Buffer.from((state.os_crypt && state.os_crypt.encrypted_key) || '', 'base64');
    if (kept.subarray(0, 5).toString('latin1') === 'DPAPI') {
      const k = dpapi('unseal', kept.subarray(5));
      if (k.length === 32) return (key = k);
    }
    if (!make) return null;
    const k = crypto.randomBytes(32), sealed = dpapi('seal', k);
    if (!sealed.length) return null;
    state.os_crypt = { ...state.os_crypt, encrypted_key: Buffer.concat([Buffer.from('DPAPI'), sealed]).toString('base64') };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.new', JSON.stringify(state));
    fs.renameSync(file + '.new', file);
    return (key = k);
  };
  return {
    isEncryptionAvailable: () => !!get(true),
    getSelectedStorageBackend: () => 'unknown',
    setUsePlainTextEncryption() {},
    encryptString(text) {
      const k = get(true), iv = crypto.randomBytes(12);
      if (!k) throw new Error('Error while encrypting the text provided to safeStorage.encryptString. Encryption is not available.');
      const c = crypto.createCipheriv('aes-256-gcm', k, iv);
      return Buffer.concat([Buffer.from('v10'), iv, c.update(String(text), 'utf8'), c.final(), c.getAuthTag()]);
    },
    decryptString(b) {
      try {
        if (b.subarray(0, 3).toString('latin1') === 'v10' && b.length >= 31) {
          const d = crypto.createDecipheriv('aes-256-gcm', get(false), b.subarray(3, 15));
          d.setAuthTag(b.subarray(-16));
          return Buffer.concat([d.update(b.subarray(15, -16)), d.final()]).toString('utf8');
        }
        const t = dpapi('unseal', b);
        if (t.length) return t.toString('utf8');
      } catch (_) { /* another user's */ }
      throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
    },
  };
}

const MAC = process.platform === 'darwin';
module.exports = (o) => (process.platform === 'win32' ? windows(o) : unix(o));

const unix = ({ wire }) => {
  const IV = Buffer.alloc(16, ' ');
  const keyOf = (pass) => crypto.pbkdf2Sync(pass, 'saltysalt', MAC ? 1003 : 1, 16, 'sha1');
  let keys = null; // the keyring's, ours first
  const ring = (make) => { if (!keys || (make && !keys.length)) keys = (wire.ask('secrets', { make: !!make }) || []).map(keyOf); return keys; };
  const open = (key, body) => { const d = crypto.createDecipheriv('aes-128-cbc', key, IV); return Buffer.concat([d.update(body), d.final()]).toString('utf8'); };
  return {
    isEncryptionAvailable: () => ring(true).length > 0,
    getSelectedStorageBackend: () => (MAC ? 'unknown' : ring(false).length ? 'gnome_libsecret' : 'basic_text'),
    setUsePlainTextEncryption() {},
    encryptString(text) {
      const [key] = ring(true);
      if (!key) throw new Error('Error while encrypting the text provided to safeStorage.encryptString. Encryption is not available.');
      const c = crypto.createCipheriv('aes-128-cbc', key, IV);
      return Buffer.concat([Buffer.from(MAC ? 'v10' : 'v11'), c.update(String(text), 'utf8'), c.final()]);
    },
    decryptString(b) {
      const kind = b.subarray(0, 3).toString('latin1'), body = b.subarray(3);
      const tries = MAC ? (kind === 'v10' ? ring(false) : []) : kind === 'v10' ? [keyOf('peanuts'), keyOf('')] : kind === 'v11' ? [...ring(false), keyOf('')] : [];
      for (const k of tries) try { return open(k, body); } catch (_) { /* another app's */ }
      throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
    },
  };
};
