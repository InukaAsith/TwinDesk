// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock (docs/full-kvm.md), the Full KVM build only: what the phone signs and how the
// service checks it. The phone keeps a P-256 key that only signs after its fingerprint (Android
// Keystore, BIOMETRIC_STRONG, per use) or Face ID / Touch ID (iPhone and iPad: the Secure Enclave,
// .biometryCurrentSet); the computer's service keeps its public half for the person it unlocks
// (Linux /etc/twindesk/unlock/<uid>.keys, Windows %ProgramData%\TwinDesk\unlock.json, root/SYSTEM only).
// To unlock, the service makes a one-time nonce, the phone signs
//   "twindesk-unlock-v1\n" + user + "\n" + nonce
// with SHA-256 ECDSA (DER, as Android's Signature and iOS's SecKeyCreateSignature give it), and the
// service checks it against the keys of that user. A nonce is good once, for CHALLENGE_MS.
// Windows' service (C#) does the same check itself (windows/fullkvm/service/Unlock.cs).
// A computer can unlock too, when the one it unlocks allows computers: a Mac with Touch ID (a Secure
// Enclave P-256 key, as on iPhone) or Windows with Windows Hello (an RSA-2048 key of its own,
// PKCS#1 v1.5 SHA-256: KeyCredentialManager makes no other kind).
'use strict';

const crypto = require('crypto');

const PREFIX = 'twindesk-unlock-v1';
const CHALLENGE_MS = 60 * 1000;
const MAX_KEYS = 10; // phones per person
const KEY_ID = /^[A-Za-z0-9_-]{8,64}$/;
const NONCE = /^[A-Za-z0-9_-]{32,64}$/;
const USER = /^[A-Za-z0-9._@\\-]{1,64}$/; // Linux and Windows account names (DOMAIN\name)
// A raw P-256 point (65 bytes, 04|X|Y: what iOS's SecKeyCopyExternalRepresentation gives) as SPKI DER.
const SPKI_P256 = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');
// What unlocks: a phone (fingerprint, Face ID, Touch ID on iPhone and iPad) or a computer (Touch ID on a
// Mac, Windows Hello). Each computer allows phones, computers or both (Full KVM › Biometric unlock).
const PHONE_KINDS = ['fingerprint', 'face', 'touch'];
const COMPUTER_KINDS = ['mac', 'hello'];
const KINDS = [...PHONE_KINDS, ...COMPUTER_KINDS];
const kindClass = (kind) => (COMPUTER_KINDS.includes(kind) ? 'computer' : 'phone');

function message(user, nonce) {
  return Buffer.from(PREFIX + '\n' + user + '\n' + nonce, 'utf8');
}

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

function verify(pubB64, user, nonce, sigB64) {
  const k = publicKey(pubB64);
  if (!k || typeof sigB64 !== 'string' || sigB64.length > 800) return false;
  try {
    const key = k.asymmetricKeyType === 'rsa' ? { key: k, padding: crypto.constants.RSA_PKCS1_PADDING } : { key: k, dsaEncoding: 'der' };
    return crypto.verify('sha256', message(user, nonce), key, Buffer.from(sigB64, 'base64'));
  } catch (_) {
    return false;
  }
}

// What both screens show to compare a key: 16 hex digits of its SHA-256, in groups of four.
function fingerprint(b64) {
  const n = normalKey(b64);
  if (!n) return '';
  return crypto.createHash('sha256').update(Buffer.from(n, 'base64')).digest('hex').slice(0, 16).toUpperCase().match(/.{4}/g).join(' ');
}

// Failures (a wrong signature, a no, no answer): FAIL_MAX within FAIL_MS lock unlocking for FAIL_MS.
const FAIL_MAX = 5;
const FAIL_MS = 15 * 60 * 1000;
class Limiter {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.fails = new Map(); // who → [times]
    this.until = new Map(); // who → locked until
  }

  locked(who) {
    return (this.until.get(who) || 0) > this.now();
  }

  fail(who) {
    const t = this.now();
    const list = (this.fails.get(who) || []).filter((x) => x > t - FAIL_MS);
    list.push(t);
    this.fails.set(who, list);
    if (list.length >= FAIL_MAX) { this.until.set(who, t + FAIL_MS); this.fails.delete(who); }
  }

  ok(who) {
    this.fails.delete(who);
  }
}

// Whether a session's address is this network (shared/local-net.js): never a tailnet, the internet or the relay.
function localAddress(addr, relayAddrs = new Set()) {
  return require('../local-net.js').localAddress(addr, relayAddrs);
}

// One-time nonces, each for one user, gone after CHALLENGE_MS or once used.
class Challenges {
  constructor({ now = Date.now, ms = CHALLENGE_MS } = {}) {
    this.now = now;
    this.ms = ms;
    this.open = new Map(); // nonce → { user, why, until }
  }

  make(user, why = 'lock') {
    this._sweep();
    const nonce = crypto.randomBytes(32).toString('base64url');
    this.open.set(nonce, { user, why, until: this.now() + this.ms });
    return nonce;
  }

  peek(nonce) {
    this._sweep();
    return this.open.get(nonce) || null;
  }

  // The challenge, taken (never again), or null.
  take(nonce) {
    const c = this.peek(nonce);
    if (c) this.open.delete(nonce);
    return c;
  }

  drop(nonce) {
    this.open.delete(nonce);
  }

  _sweep() {
    const t = this.now();
    for (const [n, c] of this.open) if (c.until <= t) this.open.delete(n);
  }
}

// A person's keys as stored: { keys: [{ id, name, kind, pub, added }] }, cleaned.
function cleanKeys(obj) {
  const keys = [];
  for (const k of (obj && Array.isArray(obj.keys) ? obj.keys : [])) {
    if (!k || !KEY_ID.test(k.id) || !normalKey(k.pub)) continue;
    if (keys.some((x) => x.id === k.id)) continue;
    keys.push({ id: k.id, name: String(k.name || '').slice(0, 64), kind: KINDS.includes(k.kind) ? k.kind : 'fingerprint', pub: k.pub, added: Number(k.added) || 0 });
    if (keys.length >= MAX_KEYS) break;
  }
  return { keys };
}

// Linux's file of them (/etc/twindesk/unlock/<uid>.keys, which install.sh writes from plain sh): one line
// per phone, "<id> <kind> <added> <pub> <name…>".
function parseKeyLines(text) {
  const keys = [];
  for (const line of String(text || '').split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 4) continue;
    keys.push({ id: f[0], kind: f[1], added: Number(f[2]) * 1000, pub: f[3], name: f.slice(4).join(' ') });
  }
  return cleanKeys({ keys });
}

// The key `keyId` among those, and whether `sig` over (user, nonce) is its: the service's whole check.
function check(stored, keyId, user, nonce, sig) {
  const k = cleanKeys(stored).keys.find((x) => x.id === keyId);
  return !!k && verify(k.pub, user, nonce, sig);
}

module.exports = { PHONE_KINDS, COMPUTER_KINDS, KINDS, kindClass, fingerprint, Limiter, FAIL_MAX, FAIL_MS, localAddress, PREFIX, CHALLENGE_MS, MAX_KEYS, KEY_ID, NONCE, USER, message, publicKey, normalKey, verify, Challenges, cleanKeys, parseKeyLines, check };
