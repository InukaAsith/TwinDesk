// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock on a computer (docs/full-kvm.md), the Full KVM build only: the app (or, at the login
// screen, the machine node) passes messages between the phones and the Full KVM service. It checks
// nothing that matters: the service makes the nonce and checks the phone's signature itself
// (shared/fullkvm/unlock.js; Windows Unlock.cs). The same in one-to-one (link) and Multi-device (hub).
//
// Phone ↔ computer (docs/capabilities.md):
//   unlock.hi {key | ''}            → the key this phone holds for this computer (at every welcome)
//   unlock.state {on, set, locked, name, key?, off?}  ← may it unlock, is its key set up, is the screen locked
//   unlock.want {key}               → the phone's Unlock button
//   unlock.ask {nonce, user, name, why, wrapped?}     ← confirm with the fingerprint / Face ID: sign it
//   unlock.sign {nonce, key, sig, k?}  → ; unlock.no {nonce, why?} →
//   unlock.done {nonce, ok, how?, why?}         ← ; unlock.end {nonce} ← (the computer stopped asking)
//   unlock.enroll {rid, nonce, user, name, wrap?}     ← make a key (the Full KVM tab's Add phone)
//   unlock.key {rid, key, pub, sig, kind, name, wrapped?} → ; unlock.no {rid, why} →
//   unlock.saved {rid, key, ok, fp?} ← keep the key (ok) or throw it away ; unlock.forget {key} ← removed here
// Windows only (wrap): Windows signs in with the person's password, which its service keeps encrypted
// under a key K that only the phone holds, wrapped by a key of its own that needs the fingerprint or Face
// ID. Add phone sends K once (wrap) and keeps only what the phone gives back (wrapped); each unlock
// sends it back and the phone returns K (k) beside the signature. The PC's disk alone opens nothing.
// Only on this network or the USB cable (or Bluetooth, which is near): never a tailnet or the relay.
//
// Who unlocks: phones (Allow phones) and computers (Allow computers), both off: a Mac with Touch ID or
// Windows with Windows Hello (shared/fullkvm/unlock-client.js speaks the phone's side). Only devices
// connected to this computer directly: a phone unlocks the computer it's connected to, never another
// through it. In Multi-device a computer must also be a mesh manager this computer accepted for Unlock
// (may: shared/mesh-mgr.js). Each unlocker's key must be of its class (unlock.js KINDS).
//
//   const u = unlockHost({ helper, hub | link, name(), on?() (Full KVM › Biometric unlock, off by default), asks?() (on),
//     phones?() (Allow phones, off), computers?() (Allow computers, off), may?(id, cls) (mesh manager: may it unlock),
//     words? (another platform's wording for a message here), wrap?, enroll?({user, key, pub, kind, name, secret, k?, wrapped?}), remove?(key), push? })
//   u.state() → { on, keys, phones, locked, busy, error } ; u.add(phoneId, secret?) ; u.drop(key) ; await u.refresh()
'use strict';

const crypto = require('crypto');
const os = require('os');
const U = require('./unlock.js');
const P = require('../protocol.js');
let relayAddrs = new Set();
try { relayAddrs = require('../relay.js').RelayHost.addrs || relayAddrs; } catch (_) { /* no relay here */ }

const TYPES = ['unlock.hi', 'unlock.want', 'unlock.sign', 'unlock.no', 'unlock.key'];
const POLL_MS = 2000;
const ENROLL_MS = 60 * 1000;
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

function unlockHost(o) {
  const helper = o.helper;
  const say = (words) => (o.words && o.words[words]) || words; // the Mac names its own service (mac/unlock.js)
  const enabled = () => (o.on ? !!o.on() : true);
  const asks = () => (o.asks ? !!o.asks() : false); // Ask the phone when the lock screen opens (off: only its Unlock asks)
  const allows = (cls) => (cls === 'computer' ? (o.computers ? !!o.computers() : false) : (o.phones ? !!o.phones() : false));
  // Off (the default): nothing is offered, asked or polled; the service's asks are answered no at once.
  const svc = () => (enabled() && helper && helper.svc && helper.svc.connected ? helper.svc : null);
  const held = new Map(); // phone id → the key it holds for us ('' none)
  let info = { keys: [], locked: false, seat: 'none' };
  let busy = '';
  let error = '';
  let timer = null;
  let lastState = '';
  const enrolling = new Map(); // rid → { phone, nonce, user, resolve, reject, timer }

  // Those connected now that could unlock, as {id, name, os, cls}: phones and computers, directly.
  let direct;
  let send;
  let wire;
  let path; // id → {transport, address}
  if (o.hub) {
    const hub = o.hub;
    direct = () => (hub.peers() || []).filter((d) => d.connected).map((d) => ({ id: d.id, name: d.name || '', os: d.os, cls: P.isPhoneOs(d.os) ? 'phone' : 'computer' }));
    path = (id) => {
      const s = hub.sessions && hub.sessions.get(id);
      const d = (hub.peers() || []).find((x) => x.id === id) || {};
      return { transport: (s && s.transport) || '', address: d.address || (s && s.ctx && s.ctx.address) || '' };
    };
    send = (id, m) => hub.bus.send(id, m);
    wire = (heard, up, down) => {
      for (const t of TYPES) hub.bus.on(t, (m, from) => heard(t, m, from));
      hub.bus.onPeer('welcome', up);
      hub.bus.onPeer('closed', down);
    };
  } else {
    const link = o.link;
    const cur = () => { const c = link.current; return c && c.deviceId ? c : null; };
    let lastId = '';
    direct = () => { const c = cur(); return c ? [{ id: c.deviceId, name: c.name || '', os: c.os, cls: P.isPhoneOs(c.os) ? 'phone' : 'computer' }] : []; };
    path = (id) => { const c = cur(); return c && c.deviceId === id ? { transport: c.transport || '', address: c.address || '' } : {}; };
    send = (id, m) => { const c = cur(); if (!c || c.deviceId !== id) return false; link.send(m); return true; };
    wire = (heard, up, down) => {
      for (const t of TYPES) link.on(t, (m) => { const c = cur(); if (c) heard(t, m, c.deviceId); });
      link.on('welcome', () => { const c = cur(); if (c) { lastId = c.deviceId; up(c.deviceId); } });
      link.on('closed', () => { if (lastId) down(lastId); lastId = ''; });
    };
  }
  const all = () => direct();
  // The ones allowed here: their class is (Allow phones / computers) and, in a mesh, they may unlock.
  // In Multi-device a computer is let in by accepting it as a mesh manager for Biometric unlock (that is
  // the warning it confirmed); Allow computers is the one-to-one switch.
  const mesh = !!o.hub && !!o.may;
  const lets = (p) => (p.cls === 'computer' && mesh ? !!o.may(p.id, 'computer') : allows(p.cls) && (!o.may || o.may(p.id, p.cls)));
  const phones = () => all().filter(lets);
  const peerOf = (id) => all().find((p) => p.id === id) || null;
  const phoneName = (id) => (peerOf(id) || {}).name || '';
  const sendTo = (id, m) => send(id, m);
  // This network, the USB cable or Bluetooth: never a tailnet, the internet or the relay.
  const local = (id) => {
    const w = path(id) || {};
    return w.transport === 'ble' || U.localAddress(w.address, relayAddrs);
  };
  const allowed = (id) => phones().some((p) => p.id === id);
  const OFF_NET = 'Only on the same network or the USB cable';
  const keyOf = (id) => info.keys.find((k) => k.id === held.get(id)) || null;
  // Its key is one this computer keeps, and of its class (a phone's key from a phone, a computer's from a computer).
  const fits = (id, key) => {
    const k = info.keys.find((x) => x.id === key);
    const p = peerOf(id);
    return !!k && !!p && U.kindClass(k.kind) === p.cls;
  };

  function push() {
    if (o.push) try { o.push(); } catch (_) { /* no window */ }
  }

  // What each phone sees, sent when it changes.
  function tell(id) {
    const s = svc();
    const k = keyOf(id);
    const near = local(id);
    if (!enabled()) return sendTo(id, { t: 'unlock.state', on: false, set: false, locked: false, name: o.name(), off: 'Turned off on this computer' });
    const p = peerOf(id);
    if (p && p.cls === 'computer' && mesh && !o.may(id, 'computer')) return sendTo(id, { t: 'unlock.state', on: false, set: !!k, locked: false, name: o.name(), off: 'Not accepted here as a mesh manager for Biometric unlock' });
    if (p && !(p.cls === 'computer' && mesh) && !allows(p.cls)) return sendTo(id, { t: 'unlock.state', on: false, set: !!k, locked: false, name: o.name(), off: p.cls === 'computer' ? 'This computer doesn’t allow computers to unlock it' : 'This computer doesn’t allow phones to unlock it' });
    if (p && o.may && !o.may(id, p.cls)) return sendTo(id, { t: 'unlock.state', on: false, set: !!k, locked: false, name: o.name(), off: 'Not a mesh manager allowed to unlock' });
    sendTo(id, { t: 'unlock.state', on: !!s && near, set: !!k, locked: !!info.locked, name: o.name(), ...(k ? { key: k.id } : {}), ...(s && !near ? { off: OFF_NET } : {}) });
  }

  async function refresh() {
    const s = svc();
    if (s) {
      try {
        const r = await s.request('unlockInfo', {}, 3000);
        info = { keys: Array.isArray(r.keys) ? r.keys : [], locked: !!r.locked, seat: r.seat || 'none' };
      } catch (_) { /* again next time */ }
      const reach = [...held.entries()].filter(([id, k]) => k && allowed(id) && local(id) && fits(id, k)).map(([, k]) => k);
      s.send('unlockReach', { keys: reach, ask: asks() }); // ask: false: the lock screen waits for the phone's Unlock instead
    } else info = { keys: [], locked: false, seat: 'none' };
    const now = JSON.stringify([!!s, info, [...held].map(([id, k]) => [id, k, local(id), allowed(id)])]);
    if (now !== lastState) {
      lastState = now;
      for (const p of all()) if (held.has(p.id)) tell(p.id);
      push();
    }
    schedule();
  }

  // Asked again while a phone that may unlock is connected (the lock state isn't pushed).
  function schedule() {
    clearTimeout(timer);
    const want = [...held.values()].some((k) => k);
    if (want && svc()) timer = setTimeout(refresh, POLL_MS);
  }

  async function heard(t, m, from) {
    if (!m || typeof m !== 'object') return;
    const s = svc();
    switch (t) {
      case 'unlock.hi':
        held.set(from, U.KEY_ID.test(m.key) ? m.key : '');
        return refresh().then(() => tell(from));
      case 'unlock.want': {
        if (!allowed(from)) return sendTo(from, { t: 'unlock.done', ok: false, why: 'Not allowed to unlock this computer' });
        if (!fits(from, str(m.key, 64))) return sendTo(from, { t: 'unlock.done', ok: false, why: 'Add it again on this computer' });
        if (!s) return sendTo(from, { t: 'unlock.done', ok: false, why: say('Full KVM isn’t running on this computer') });
        if (!local(from)) return sendTo(from, { t: 'unlock.done', ok: false, why: OFF_NET });
        try {
          const r = await s.request('unlockChallenge', { key: str(m.key, 64) }, 5000);
          return sendTo(from, { t: 'unlock.ask', nonce: r.nonce, user: r.user, name: o.name(), why: info.seat === 'greeter' ? 'login' : 'lock', ...(r.wrapped ? { wrapped: r.wrapped } : {}) });
        } catch (e) {
          return sendTo(from, { t: 'unlock.done', ok: false, why: e.message });
        }
      }
      case 'unlock.sign': {
        const nonce = str(m.nonce, 80);
        if (!s) return sendTo(from, { t: 'unlock.done', nonce, ok: false, why: say('Full KVM isn’t running on this computer') });
        if (!allowed(from) || !fits(from, str(m.key, 64))) { s.send('unlockNo', { nonce }); return sendTo(from, { t: 'unlock.done', nonce, ok: false, why: 'Not allowed to unlock this computer' }); }
        if (!local(from)) return sendTo(from, { t: 'unlock.done', nonce, ok: false, why: OFF_NET });
        try {
          const r = await s.request('unlockSign', { nonce, key: str(m.key, 64), sig: str(m.sig, 800), ...(typeof m.k === 'string' ? { k: str(m.k, 64) } : {}) }, 8000);
          console.log('[unlock] unlocked from ' + phoneName(from) + ' (' + (r.how || '') + ')');
          sendTo(from, { t: 'unlock.done', nonce, ok: true, how: r.how || '' });
        } catch (e) {
          sendTo(from, { t: 'unlock.done', nonce, ok: false, why: e.message });
        }
        return setTimeout(refresh, 800);
      }
      case 'unlock.no': {
        if (m.rid && enrolling.has(m.rid)) { const e = enrolling.get(m.rid); if (e.phone === from) e.reject(new Error(str(m.why) || 'Not confirmed on the phone')); return; }
        if (s && m.nonce) s.send('unlockNo', { nonce: str(m.nonce, 80) });
        return;
      }
      case 'unlock.key': {
        const e = enrolling.get(m.rid);
        if (!e || e.phone !== from) return;
        if (U.KEY_ID.test(m.key)) e.made = m.key; // thrown away again if it isn't saved
        const pub = U.normalKey(m.pub);
        if (!U.KEY_ID.test(m.key) || !pub) return e.reject(new Error('The phone’s key isn’t one TwinDesk can use'));
        if (!U.verify(pub, e.user, e.nonce, str(m.sig, 800))) return e.reject(new Error('The phone’s signature didn’t check out'));
        if (e.wrap && !(typeof m.wrapped === 'string' && m.wrapped.length >= 40 && m.wrapped.length <= 1000)) return e.reject(new Error('The phone couldn’t keep the key for Windows'));
        const p = peerOf(from);
        const kind = U.KINDS.includes(m.kind) ? m.kind : 'fingerprint';
        if (!p || U.kindClass(kind) !== p.cls) return e.reject(new Error('That key isn’t one of a ' + (p ? p.cls : 'phone')));
        return e.resolve({ key: m.key, pub, kind, name: str(m.name, 64) || phoneName(from), wrapped: e.wrap ? m.wrapped : '' });
      }
      default:
    }
  }

  const up = (id) => { if (!held.has(id)) held.set(id, ''); };
  const down = (id) => { held.delete(id); refresh(); };
  wire(heard, up, down);

  // The service asks (pam_twindesk / the credential provider is waiting): every phone with one of its keys.
  function attachSvc() {
    if (!helper || !helper.svc || helper.svc._unlockWired) return;
    helper.svc._unlockWired = true;
    helper.svc.on('event', (name, msg) => {
      if (name === 'unlockAsk' && !enabled()) { helper.svc.send('unlockNo', { nonce: msg.nonce }); return; }
      if (name === 'unlockAsk') {
        const keys = new Set(Array.isArray(msg.keys) ? msg.keys : []);
        let asked = 0;
        const wrapped = msg.wrapped && typeof msg.wrapped === 'object' ? msg.wrapped : {}; // Windows: key id → wrapped K
        for (const p of phones()) {
          const k = held.get(p.id);
          if (!keys.has(k) || !local(p.id) || !fits(p.id, k)) continue;
          sendTo(p.id, { t: 'unlock.ask', nonce: msg.nonce, user: msg.user, name: o.name(), why: msg.why || 'lock', ...(wrapped[k] ? { wrapped: wrapped[k] } : {}) });
          asked += 1;
        }
        if (!asked) helper.svc.send('unlockNo', { nonce: msg.nonce });
      } else if (name === 'unlockEnd') {
        for (const p of all()) if (held.get(p.id)) sendTo(p.id, { t: 'unlock.end', nonce: msg.nonce });
      }
    });
    helper.svc.on('ready', () => refresh());
    helper.svc.on('exit', () => refresh());
  }
  attachSvc();

  // ---- the Full KVM tab ----

  function state() {
    return {
      enabled: enabled(),
      asks: asks(),
      allowPhones: allows('phone'),
      allowComputers: allows('computer'),
      mesh, // Multi-device: computers come in as mesh managers (Allow computers is one-to-one's)
      on: !!svc(),
      enroll: !!o.enroll,
      keys: info.keys.map((k) => ({ ...k, here: [...held.values()].includes(k.id) })),
      phones: phones().map((p) => ({ ...p, set: !!keyOf(p.id), local: local(p.id) })),
      computers: !!o.may || allows('computer'),
      locked: !!info.locked,
      busy,
      error,
    };
  }

  // Add phone: it makes a key, confirms with the fingerprint or Face ID and signs our nonce with it;
  // the platform's enroll (pkexec install.sh, or the service's exe with UAC) gives it to the service.
  async function add(phone, secret) {
    if (!o.enroll) throw new Error('Not here');
    if (busy) throw new Error('Busy');
    if (!enabled()) throw new Error(say('Turn on Biometric unlock first'));
    if (!svc()) throw new Error(say('Turn on Full KVM first'));
    if (!allowed(phone)) throw new Error('That device isn’t connected, or isn’t allowed to unlock this computer');
    if (!local(phone)) throw new Error(OFF_NET);
    const rid = crypto.randomBytes(8).toString('hex');
    const nonce = crypto.randomBytes(32).toString('base64url');
    const user = os.userInfo().username;
    const k = o.wrap ? crypto.randomBytes(32) : null; // Windows: the key the password is kept under
    busy = 'phone';
    error = '';
    push();
    let got;
    const entry = { phone, nonce, user, made: '', wrap: !!k };
    try {
      got = await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('The phone didn’t answer in time')), ENROLL_MS);
        enrolling.set(rid, Object.assign(entry, { resolve, reject, timer: t }));
        if (!sendTo(phone, { t: 'unlock.enroll', rid, nonce, user, name: o.name(), ...(k ? { wrap: k.toString('base64') } : {}) })) reject(new Error('That phone isn’t connected'));
      }).finally(() => { const e = enrolling.get(rid); if (e) clearTimeout(e.timer); enrolling.delete(rid); });
      busy = 'admin';
      push();
      await o.enroll({ user, key: got.key, pub: got.pub, kind: got.kind, name: got.name, secret, ...(k ? { k: k.toString('base64'), wrapped: got.wrapped } : {}) });
      sendTo(phone, { t: 'unlock.saved', rid, key: got.key, ok: true, fp: U.fingerprint(got.pub) });
      held.set(phone, got.key);
    } catch (e) {
      error = e.message || String(e);
      if (entry.made) sendTo(phone, { t: 'unlock.saved', rid, key: entry.made, ok: false });
    } finally {
      if (k) k.fill(0);
      busy = '';
      lastState = '';
      await refresh();
    }
    return state();
  }

  async function drop(key) {
    if (!o.remove || busy || !U.KEY_ID.test(key)) return state();
    busy = 'admin';
    error = '';
    push();
    try {
      await o.remove(key);
      for (const [id, k] of held) if (k === key) { sendTo(id, { t: 'unlock.forget', key }); held.set(id, ''); }
    } catch (e) {
      error = e.message || String(e);
    } finally {
      busy = '';
      lastState = '';
      await refresh();
    }
    return state();
  }

  // The switch changed: every phone hears it.
  function changed() {
    lastState = '';
    for (const p of all()) tell(p.id);
    return refresh();
  }

  return { state, add, drop, refresh, changed };
}

module.exports = { unlockHost, TYPES };
