// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A public key that opens a lock, checked and written one way: Full KVM's biometric unlock (shared/fullkvm/unlock.js) and
// a phone's unlock from here (shared/phonekey.js). Not in shared/fullkvm: the normal packages don't have that folder.
'use strict';

const crypto = require('crypto');

// A raw P-256 point (65 bytes, 04|X|Y: what iOS's SecKeyCopyExternalRepresentation gives) as SPKI DER.
const SPKI_P256 = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');

// The public key from the phone (base64 SPKI DER, or a raw 65-byte point), or null when it isn't P-256
// or RSA of 2048 to 4096 bits (Windows Hello).
function publicKey(b64) {
  if (typeof b64 !== 'string' || b64.length > 1000) return null;
  let der = Buffer.from(b64, 'base64');
  if (der.length === 65 && der[0] === 4) der = Buffer.concat([SPKI_P256, der]);
  try {
    const k = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    const d = k.asymmetricKeyDetails || {};
    if (k.asymmetricKeyType === 'rsa') return d.modulusLength >= 2048 && d.modulusLength <= 4096 ? k : null;
    if (k.asymmetricKeyType !== 'ec' || (d.namedCurve && d.namedCurve !== 'prime256v1')) return null;
    return k;
  } catch (_) {
    return null;
  }
}

// The same key as base64 SPKI DER (what's stored), or '' when it isn't one.
function normalKey(b64) {
  const k = publicKey(b64);
  return k ? k.export({ format: 'der', type: 'spki' }).toString('base64') : '';
}

module.exports = { publicKey, normalKey };
