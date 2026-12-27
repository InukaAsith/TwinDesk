// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unlock an Android phone with this computer's Touch ID or Windows Hello (docs/phone-unlock.md). Off until it's
// turned on here (settings.phone.fingerUnlock) and on the phone (General › Unlock), and the phone's PIN, password
// or pattern typed in there once for this computer. The other way round from shared/unlock-client.js, with the
// same signers: a key in the Secure Enclave or behind Windows Hello.
//   - The phone's PIN never comes here. The phone keeps it encrypted under a key K this computer makes, and K
//     wrapped so that only this computer opens it: neither of the two holds both.
//   - Every message that matters is signed over a transcript that names what it is, the phone, the computer,
//     the key, a one-time code and both sides' one-time ECDH keys. The phone's by its Keystore key, ours after
//     the fingerprint. K goes back encrypted for that one exchange only.
//   - The phone's ask is taken only within a minute of our own want: a phone can't bring prompts up by itself.
//   - Only on this network, the USB cable or Bluetooth (shared/local-net.js).
//
// Computer ↔ phone (Android's PhoneKey.kt):
//   punlock.hi {on, can, kind, key} →                   at every welcome and change
//   punlock.state {on, set, ready, key} ←               the phone's switch, this computer added, Accessibility on
//   punlock.enroll {rid, nonce, pub, eph, sig} ←        add this computer (PIN typed on the phone)
//   punlock.key {rid, key, pub, eph, sig, kind, box, wrapped} →   ; punlock.no {rid|nonce, why} →
//   punlock.saved {rid, key, ok} ←  ; punlock.forget {key} ↔
//   punlock.want {key} →  ; punlock.ask {nonce, eph, wrapped, sig} ←  ; punlock.sign {nonce, eph, sig, box} →
//   punlock.done {ok, why?} ←                           why: open (nothing was locked), wrong, …
//
//   const k = new PhoneKey({ server, signer, settings(), save(), selfId, push?(), onPrompt?() })
//   k.state() → { kind, can, on, set, ready, busy, code, note } ; k.ready ; await k.open({ auto }) → { ok, why } ; k.changed()
'use strict';

const crypto = require('crypto');
const { OS } = require('./protocol.js');
const { localAddress } = require('./local-net.js');
const { normalKey } = require('./fullkvm/unlock.js');

const PREFIX = 'twindesk-phone-unlock-v1';
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const KEY_ID = /^[A-Za-z0-9_-]{8,64}$/;
const NONCE = /^[A-Za-z0-9_-]{32,64}$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const ASK_MS = 60 * 1000;
const QUIET_MS = 60 * 1000; // cancelled as the cursor arrived: not asked again by itself for a minute
const str = (v, n) => (typeof v === 'string' && v.length <= n ? v : '');
const b64 = (v, n) => (B64.test(str(v, n)) ? v : '');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// What's signed, and what the encryption is bound to: one field per line, none may hold a line break.
function transcript(...fields) {
  if (fields.some((f) => typeof f !== 'string' || !f || /[\r\n]/.test(f))) throw new Error('bad field');
  return Buffer.from([PREFIX, ...fields].join('\n'), 'utf8');
}

// A one-time P-256 key for one exchange. shared(peer, bound): the AES key both sides get, for this transcript only.
function ephemeral() {
  const e = crypto.createECDH('prime256v1');
  const pub = e.generateKeys('base64');
  return { pub, shared: (peer, bound) => Buffer.from(crypto.hkdfSync('sha256', e.computeSecret(Buffer.from(peer, 'base64')), crypto.createHash('sha256').update(bound).digest(), PREFIX + ' key', 32)) };
}

// AES-256-GCM: 12 bytes of IV, the text, 16 of tag, as Android's Cipher writes them.
function seal(key, plain, bound) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(bound);
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]).toString('base64');
}

function signed(pub, data, sig) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ec' && crypto.verify('sha256', data, { key, dsaEncoding: 'der' }, Buffer.from(sig, 'base64'));
  } catch (_) {
    return false;
  }
}

// What both screens show once added: the two public keys in eight digits.
const codeOf = (phonePub, ourPub) => sha(phonePub + '\n' + ourPub).slice(0, 8).toUpperCase().match(/.{4}/g).join(' ');

class PhoneKey {
  constructor(o) {
    Object.assign(this, { o, can: false, phone: null, busy: false, want: null, staged: null, note: '', quietUntil: 0 });
    const on = (t, fn) => o.server.on('t:punlock.' + t, (m, ctx) => {
      if (!ctx || ctx.os !== OS.ANDROID || !m || ctx.deviceId !== this.phoneId) return;
      Promise.resolve(fn.call(this, m)).catch((e) => console.log('[phonekey]', t, e.message));
    });
    on('state', this._state);
    on('enroll', this._enroll);
    on('saved', this._saved);
    on('ask', this._ask);
    on('done', (m) => this._end({ ok: m.ok === true, why: str(m.why, 40) }));
    on('forget', (m) => { if (this.kept && this.kept.key === m.key) this._drop(); });
    o.server.on('client', () => { this._reset(); setTimeout(() => this.hi(), 300); });
    o.server.on('closed', () => this._reset());
    if (o.signer) Promise.resolve(o.signer.can()).then((c) => { this.can = !!c; this.hi(); this._push(); }, () => {});
  }

  get phoneId() { const c = this.o.server.current; return c && c.os === OS.ANDROID && ID.test(c.deviceId || '') ? c.deviceId : ''; }
  get on() { return (this.o.settings().phone || {}).fingerUnlock === true; }
  get keys() { const s = this.o.settings(); if (!s.phoneKeys || typeof s.phoneKeys !== 'object') s.phoneKeys = {}; return s.phoneKeys; }
  get kept() { const id = this.phoneId; return (id && Object.prototype.hasOwnProperty.call(this.keys, id) && this.keys[id]) || null; }
  get local() { const c = this.o.server.current || {}; return c.transport === 'ble' || localAddress(c.address); }
  get ready() {
    const p = this.phone;
    return !!(this.can && this.on && this.kept && p && p.on && p.set && p.ready && p.key === this.kept.key && this.local);
  }

  state() {
    if (!this.o.signer || !this.phoneId) return null;
    const p = this.phone || {};
    return { kind: this.o.signer.kind, can: this.can, on: this.on, phoneKnows: !!this.phone, phoneOn: !!p.on, set: !!(this.kept && p.set && p.key === this.kept.key), access: !!p.ready, ready: this.ready, local: this.local, busy: this.busy, code: this.kept ? this.kept.code : '', note: this.note };
  }

  _push() { if (this.o.push) this.o.push(); }
  _send(t, m) { this.o.server.sendToClient({ t: 'punlock.' + t, ...m }); }
  _reset() { this.phone = null; this.staged = null; this._end({ ok: false, why: 'closed' }); }
  _drop() {
    const k = this.kept;
    if (!k) return;
    delete this.keys[this.phoneId];
    this.o.save();
    Promise.resolve(this.o.signer.remove(k.key)).catch(() => {});
    this.hi();
    this._push();
  }

  hi() {
    if (!this.o.signer || !this.phoneId) return;
    this._send('hi', { on: this.on, can: this.can, kind: this.o.signer.kind, key: this.kept ? this.kept.key : '' });
  }

  changed() { this.note = ''; this.hi(); } // the switch here

  _state(m) {
    this.phone = { on: m.on === true, set: m.set === true, ready: m.ready === true, key: str(m.key, 64) };
    this._push();
  }

  // The phone adds this computer: a key of ours made for it, behind the fingerprint, and K for its PIN.
  async _enroll(m) {
    const rid = str(m.rid, 40);
    const phone = this.phoneId;
    const no = (why) => this._send('no', { rid, why });
    if (!KEY_ID.test(rid) || !NONCE.test(m.nonce || '') || !b64(m.pub, 400) || !b64(m.eph, 200) || !b64(m.sig, 400)) return no('failed');
    if (!this.on) return no('off');
    if (!this.can) return no('none');
    if (!this.local) return no('net');
    if (this.busy || Date.now() < (this.enrollQuiet || 0)) return no('busy');
    if (!signed(m.pub, transcript('enroll', phone, this.o.selfId, m.nonce, m.pub, m.eph), m.sig)) return no('failed');
    const { signer } = this.o;
    const key = 'p' + crypto.randomBytes(12).toString('hex');
    const k = crypto.randomBytes(32);
    this.busy = true;
    this.note = '';
    this._push();
    if (this.o.onPrompt) this.o.onPrompt();
    try {
      const pub = normalKey(await signer.create(key));
      if (!pub) throw new Error('no key');
      const wrapped = await signer.wrap(key, k.toString('base64'));
      const e = ephemeral();
      const bound = transcript('add', phone, this.o.selfId, key, m.nonce, m.pub, m.eph, pub, e.pub, sha(wrapped));
      const r = await signer.sign(key, bound, 'unlock ' + this._name());
      if (this.phoneId !== phone) throw new Error('gone');
      this.staged = { phone, rid, key, pub: m.pub, code: codeOf(m.pub, pub) };
      this._send('key', { rid, key, pub, eph: e.pub, sig: r.sig, kind: signer.kind, wrapped, box: seal(e.shared(m.eph, bound), k, bound) });
    } catch (e) {
      this.enrollQuiet = Date.now() + 5000; // a phone can't bring one prompt up after another
      Promise.resolve(signer.remove(key)).catch(() => {});
      no(e.message === 'cancelled' ? 'cancelled' : 'failed');
    } finally {
      k.fill(0);
      this.busy = false;
      this._push();
    }
  }

  _name() { return str((this.o.server.current || {}).name, 64) || 'the phone'; }

  _saved(m) {
    const s = this.staged;
    if (!s || s.rid !== m.rid || s.key !== m.key || s.phone !== this.phoneId) return;
    this.staged = null;
    if (m.ok !== true) return void Promise.resolve(this.o.signer.remove(s.key)).catch(() => {});
    const old = this.kept;
    this.keys[s.phone] = { key: s.key, pub: s.pub, code: s.code };
    this.o.save();
    if (old) Promise.resolve(this.o.signer.remove(old.key)).catch(() => {});
    this.hi();
    this._push();
  }

  // Unlock the phone now. auto: the cursor arrived, nobody pressed Unlock. Resolves to { ok, why }.
  open({ auto = false } = {}) {
    if (!this.ready) return Promise.resolve({ ok: false, why: 'off' });
    if (this.busy || this.want) return Promise.resolve({ ok: false, why: 'busy' });
    if (auto && Date.now() < this.quietUntil) return Promise.resolve({ ok: false, why: 'quiet' });
    return new Promise((resolve) => {
      this.want = { resolve, key: this.kept.key, until: Date.now() + ASK_MS, timer: setTimeout(() => this._end({ ok: false, why: 'silent' }), 10000) };
      this._send('want', { key: this.kept.key });
    });
  }

  _end(r) {
    const w = this.want;
    if (!w) return;
    this.want = null;
    clearTimeout(w.timer);
    if (r.why === 'cancelled') this.quietUntil = Date.now() + QUIET_MS;
    else if (r.ok) this.quietUntil = 0;
    this._push();
    w.resolve(r);
  }

  async _ask(m) {
    const w = this.want;
    const k = this.kept;
    if (!w || w.asked || Date.now() > w.until || !k || w.key !== k.key || !this.ready) return;
    const nonce = str(m.nonce, 64);
    const wrapped = b64(m.wrapped, 2000);
    const phone = this.phoneId;
    const no = (why) => { this._send('no', { nonce, why }); this._end({ ok: false, why }); };
    if (!NONCE.test(nonce) || !wrapped || !b64(m.eph, 200) || !b64(m.sig, 400)) return;
    // The phone itself, not something that only speaks on its connection.
    if (!signed(k.pub, transcript('ask', phone, this.o.selfId, k.key, nonce, m.eph, sha(wrapped)), m.sig)) return no('phone');
    w.asked = true;
    clearTimeout(w.timer);
    this.busy = true;
    this._push();
    if (this.o.onPrompt) this.o.onPrompt();
    try {
      const e = ephemeral();
      const bound = transcript('open', phone, this.o.selfId, k.key, nonce, m.eph, e.pub);
      const r = await this.o.signer.sign(k.key, bound, 'unlock ' + this._name(), wrapped);
      if (this.want !== w) return;
      const secret = Buffer.from(r.k || '', 'base64');
      if (secret.length !== 32) throw new Error('failed');
      this._send('sign', { nonce, eph: e.pub, sig: r.sig, box: seal(e.shared(m.eph, bound), secret, bound) });
      secret.fill(0);
      w.timer = setTimeout(() => this._end({ ok: false, why: 'silent' }), 35000);
    } catch (e) {
      if (this.want !== w) return;
      if (e.message === 'gone') { this._send('forget', { key: k.key }); this._drop(); } // new fingerprints: add it again
      no(e.message === 'cancelled' || e.message === 'gone' ? e.message : 'failed');
    } finally {
      this.busy = false;
      this._push();
    }
  }
}

// settings.phoneKeys as kept: phone id → { key, pub, code }.
function cleanKeys(o) {
  const out = {};
  for (const [id, k] of Object.entries(o && typeof o === 'object' ? o : {})) {
    if (ID.test(id) && id !== '__proto__' && k && KEY_ID.test(k.key) && b64(k.pub, 400)) out[id] = { key: k.key, pub: k.pub, code: str(k.code, 12) };
  }
  return out;
}

module.exports = { PhoneKey, cleanKeys, transcript, codeOf, PREFIX };
