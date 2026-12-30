// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// safeStorage, reading and writing what Electron's does, so what's saved stays readable both ways
// (Chromium's os_crypt). Linux: AES-128-CBC with a key made from a password in the keyring ("v11"), or
// from a fixed one without a keyring ("v10"). Mac and Windows: when their shells are here.
'use strict';

const crypto = require('crypto');

module.exports = ({ wire }) => {
  const IV = Buffer.alloc(16, ' ');
  const keyOf = (pass) => crypto.pbkdf2Sync(pass, 'saltysalt', process.platform === 'darwin' ? 1003 : 1, 16, 'sha1');
  let keys = null; // the keyring's, ours first
  const ring = (make) => { if (!keys || (make && !keys.length)) keys = (wire.ask('secrets', { make: !!make }) || []).map(keyOf); return keys; };
  const open = (key, body) => { const d = crypto.createDecipheriv('aes-128-cbc', key, IV); return Buffer.concat([d.update(body), d.final()]).toString('utf8'); };
  return {
    isEncryptionAvailable: () => ring(true).length > 0,
    getSelectedStorageBackend: () => (ring(false).length ? 'gnome_libsecret' : 'basic_text'),
    setUsePlainTextEncryption() {},
    encryptString(text) {
      const [key] = ring(true);
      if (!key) throw new Error('Error while encrypting the text provided to safeStorage.encryptString. Encryption is not available.');
      const c = crypto.createCipheriv('aes-128-cbc', key, IV);
      return Buffer.concat([Buffer.from('v11'), c.update(String(text), 'utf8'), c.final()]);
    },
    decryptString(b) {
      const kind = b.subarray(0, 3).toString('latin1'), body = b.subarray(3);
      const tries = kind === 'v10' ? [keyOf('peanuts'), keyOf('')] : kind === 'v11' ? [...ring(false), keyOf('')] : [];
      for (const k of tries) try { return open(k, body); } catch (_) { /* another app's */ }
      throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
    },
  };
};
