// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock (docs/full-kvm.md): shared/fullkvm/unlock.js (the signed message, the check, one-time
// nonces, Linux's key lines), linux/fullkvm/service.js's Unlock (pam_twindesk's socket, the client's
// commands, loginctl unlock-session, the login screen's approval, the cool-down) with a real P-256 key
// standing in for the phone's, and shared/fullkvm/unlock-host.js passing messages between a phone and
// the service (welcome, Unlock button, the service asking, Add phone).
// Run: node shared/test/fullkvm-unlock.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-unlock-'));
process.env.TWINDESK_FULLKVM_RUN = tmp;
process.env.TWINDESK_UNLOCK_DIR = path.join(tmp, 'unlock');
fs.mkdirSync(process.env.TWINDESK_UNLOCK_DIR);

const U = require('../fullkvm/unlock.js');

// A phone's key: SPKI for the computer, a signer for "the fingerprint said yes".
function phoneKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    pub: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    raw: publicKey.export({ format: 'jwk' }),
    sign: (user, nonce) => crypto.sign('sha256', U.message(user, nonce), { key: privateKey, dsaEncoding: 'der' }).toString('base64'),
  };
}

const done = [];
const step = (name) => done.push(name);

// ---- unlock.js ----
{
  const k = phoneKey();
  const nonce = crypto.randomBytes(32).toString('base64url');
  assert.ok(U.verify(k.pub, 'alice', nonce, k.sign('alice', nonce)), 'a right signature');
  assert.ok(!U.verify(k.pub, 'bob', nonce, k.sign('alice', nonce)), 'another user');
  assert.ok(!U.verify(k.pub, 'alice', nonce + 'x', k.sign('alice', nonce)), 'another nonce');
  assert.ok(!U.verify(phoneKey().pub, 'alice', nonce, k.sign('alice', nonce)), 'another key');
  assert.ok(!U.verify(k.pub, 'alice', nonce, 'AAAA'), 'garbage');
  // iOS gives the raw point (04|X|Y)
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(k.raw.x, 'base64url'), Buffer.from(k.raw.y, 'base64url')]).toString('base64');
  assert.ok(U.verify(raw, 'alice', nonce, k.sign('alice', nonce)), 'a raw point');
  assert.strictEqual(U.normalKey(raw), k.pub, 'stored as SPKI');
  // not P-256
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  assert.strictEqual(U.normalKey(rsa), '');
  const p384 = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  assert.strictEqual(U.normalKey(p384), '');
  step('unlock.js: signatures');

  let t = 0;
  const ch = new U.Challenges({ now: () => t, ms: 1000 });
  const n1 = ch.make('alice');
  assert.ok(U.NONCE.test(n1));
  assert.strictEqual(ch.take(n1).user, 'alice');
  assert.strictEqual(ch.take(n1), null, 'once');
  const n2 = ch.make('alice');
  t = 1000;
  assert.strictEqual(ch.take(n2), null, 'expired');
  step('unlock.js: one-time nonces');

  const lines = `kid_aaaa1 fingerprint 1700000000 ${k.pub} Pixel 9 Pro\nbad\nkid_aaaa1 face 1 ${k.pub} dup\nkid_bbbb2 face 1700000001 notakey X\n`;
  const keys = U.parseKeyLines(lines).keys;
  assert.strictEqual(keys.length, 1);
  assert.deepStrictEqual({ id: keys[0].id, kind: keys[0].kind, name: keys[0].name, added: keys[0].added }, { id: 'kid_aaaa1', kind: 'fingerprint', name: 'Pixel 9 Pro', added: 1700000000000 });
  step('unlock.js: key lines');

  assert.match(U.fingerprint(k.pub), /^[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}$/);
  assert.strictEqual(U.fingerprint(raw), U.fingerprint(k.pub));
  let now = 0;
  const lim = new U.Limiter({ now: () => now });
  for (let i = 0; i < 4; i += 1) lim.fail('alice');
  assert.ok(!lim.locked('alice'));
  lim.fail('alice');
  assert.ok(lim.locked('alice') && !lim.locked('bob'), 'five failures lock');
  now += U.FAIL_MS;
  assert.ok(!lim.locked('alice'), '15 minutes later');
  for (let i = 0; i < 4; i += 1) lim.fail('bob');
  now += U.FAIL_MS + 1;
  lim.fail('bob');
  assert.ok(!lim.locked('bob'), 'old failures forgotten');
  const relay = new Set(['192.168.1.50']);
  assert.ok(U.localAddress('192.168.1.20', relay) && !U.localAddress('192.168.1.50', relay) && !U.localAddress('100.101.1.2') && !U.localAddress('fd7a:115c:a1e0::9') && !U.localAddress('81.2.69.160'));
  step('unlock.js: fingerprints, the failure limit, local paths');
}

// ---- the service's Unlock ----
const { Unlock } = require('../../linux/fullkvm/service.js');
const alice = phoneKey();
const bob = phoneKey();
fs.writeFileSync(path.join(tmp, 'unlock', '1000.keys'), `kid_alice1 fingerprint 1700000000 ${alice.pub} Alice phone\n`);
fs.writeFileSync(path.join(tmp, 'unlock', '1001.keys'), `kid_bob0001 face 1700000000 ${bob.pub} Bob iPhone\n`);

function fakeSvc(owner) {
  const svc = { owner, events: [], client: true, toClient(o) { if (!this.client) return false; this.events.push(o); return true; } };
  const u = new Unlock(svc);
  const users = { alice: 1000, bob: 1001 };
  u.passwd = async (k) => {
    for (const [n, id] of Object.entries(users)) if (k === n || Number(k) === id) return [n, 'x', String(id), String(id)];
    return null;
  };
  u.lockedSids = new Set();
  u._locked = async (sid) => u.lockedSids.has(sid);
  u.unlocked = [];
  u.unlockSession = async (sid) => { u.unlocked.push(sid); u.lockedSids.delete(sid); };
  return { svc, u };
}

// pam_twindesk.so's side: the lines it gets until ok.
function pam(user) {
  return new Promise((resolve, reject) => {
    const s = net.connect(path.join(tmp, 'unlock.sock'));
    const got = [];
    let buf = '';
    s.setEncoding('utf8');
    s.on('connect', () => s.write(JSON.stringify({ user, service: 'gdm-password' }) + '\n'));
    s.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { got.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
      if (got.some((x) => 'ok' in x)) { s.end(); resolve(got); }
    });
    s.on('error', reject);
    pam.last = s;
  });
}
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

async function service() {
  // Signed in as alice (uid 1000), session c2.
  const { svc, u } = fakeSvc({ kind: 'user', uid: 1000, sid: 'c2' });
  u.start();
  await tick();

  // Nobody reachable: the password at once.
  let r = await pam('alice');
  assert.deepStrictEqual(r, [{ ok: false }]);
  // The info: only her own key.
  const info = await u.fromClient(null, { cmd: 'unlockInfo' });
  assert.deepStrictEqual(info.keys.map((k) => k.id), ['kid_alice1']);
  assert.strictEqual(info.locked, false);

  // Her phone is connected: pam waits, the client is asked, her phone signs.
  await u.fromClient(null, { cmd: 'unlockReach', keys: ['kid_alice1', 'kid_bob0001', 'bad id'] });
  let p = pam('alice');
  await tick();
  const ask = svc.events.find((e) => e.event === 'unlockAsk');
  assert.ok(ask && ask.user === 'alice' && ask.why === 'lock' && ask.keys.join() === 'kid_alice1');
  // A wrong signature, then bob's key (not visible to alice's client): refused, pam still waits.
  assert.strictEqual((await u.fromClient(null, { cmd: 'unlockSign', nonce: ask.nonce, key: 'kid_alice1', sig: bob.sign('alice', ask.nonce) })).ok, false);
  assert.strictEqual((await u.fromClient(null, { cmd: 'unlockSign', nonce: ask.nonce, key: 'kid_bob0001', sig: bob.sign('alice', ask.nonce) })).ok, false);
  const yes = await u.fromClient(null, { cmd: 'unlockSign', nonce: ask.nonce, key: 'kid_alice1', sig: alice.sign('alice', ask.nonce) });
  assert.deepStrictEqual(yes, { ok: true, how: 'pam' });
  r = await p;
  assert.deepStrictEqual(r[0], { wait: 'Alice phone' });
  assert.deepStrictEqual(r[r.length - 1], { ok: true });
  // The nonce is spent.
  assert.strictEqual((await u.fromClient(null, { cmd: 'unlockSign', nonce: ask.nonce, key: 'kid_alice1', sig: alice.sign('alice', ask.nonce) })).error, 'expired');
  step('service: the login screen asks, the phone signs');

  // Declined on the phone: the password, and for a minute no more waiting.
  svc.events.length = 0;
  p = pam('alice');
  await tick();
  const ask2 = svc.events.find((e) => e.event === 'unlockAsk');
  await u.fromClient(null, { cmd: 'unlockNo', nonce: ask2.nonce });
  r = await p;
  assert.deepStrictEqual(r[r.length - 1], { ok: false });
  assert.ok(svc.events.some((e) => e.event === 'unlockEnd' && e.nonce === ask2.nonce && e.ok === false));
  r = await pam('alice');
  assert.deepStrictEqual(r, [{ ok: false }], 'cooling down');
  u.cool.clear();
  step('service: declined, and the cool-down');

  // The PAM side gives up (Esc): the challenge goes, the client hears it.
  svc.events.length = 0;
  pam('alice').catch(() => {});
  await tick();
  const ask3 = svc.events.find((e) => e.event === 'unlockAsk');
  pam.last.destroy();
  await tick();
  assert.ok(svc.events.some((e) => e.event === 'unlockEnd' && e.nonce === ask3.nonce));
  assert.strictEqual(u.ch.peek(ask3.nonce), null);
  step('service: the login screen gives up');

  // The Unlock button: not while unlocked; locked, the session is unlocked.
  let c = await u.fromClient(null, { cmd: 'unlockChallenge', key: 'kid_alice1' });
  assert.strictEqual(c.ok, false);
  u.lockedSids.add('c2');
  assert.strictEqual((await u.fromClient(null, { cmd: 'unlockChallenge', key: 'kid_bob0001' })).ok, false, 'not her key');
  c = await u.fromClient(null, { cmd: 'unlockChallenge', key: 'kid_alice1' });
  assert.ok(c.ok && c.user === 'alice');
  const s = await u.fromClient(null, { cmd: 'unlockSign', nonce: c.nonce, key: 'kid_alice1', sig: alice.sign('alice', c.nonce) });
  assert.deepStrictEqual(s, { ok: true, how: 'session' });
  assert.deepStrictEqual(u.unlocked, ['c2']);
  step('service: the Unlock button unlocks the session');

  // Ask the phone when the lock screen opens, off: pam doesn't ask (the phone's Unlock still works).
  await u.fromClient(null, { cmd: 'unlockReach', keys: ['kid_alice1'], ask: false });
  assert.deepStrictEqual(await pam('alice'), [{ ok: false }]);
  await u.fromClient(null, { cmd: 'unlockReach', keys: ['kid_alice1'] });
  step('service: the lock screen doesn’t ask when that’s off');

  // No client: pam doesn't wait.
  svc.client = false;
  r = await pam('alice');
  assert.deepStrictEqual(r[r.length - 1], { ok: false });
  u.server.close();
  await tick();

  // The login screen (the machine node): everyone's keys; a yes before choosing the account is kept 30 s, once.
  const g = fakeSvc({ kind: 'greeter', sid: 'c1' });
  g.u.start();
  await tick();
  assert.deepStrictEqual((await g.u.fromClient(null, { cmd: 'unlockInfo' })).keys.map((k) => k.id).sort(), ['kid_alice1', 'kid_bob0001']);
  c = await g.u.fromClient(null, { cmd: 'unlockChallenge', key: 'kid_bob0001' });
  assert.ok(c.ok && c.user === 'bob');
  assert.deepStrictEqual(await g.u.fromClient(null, { cmd: 'unlockSign', nonce: c.nonce, key: 'kid_bob0001', sig: bob.sign('bob', c.nonce) }), { ok: true, how: 'next' });
  assert.deepStrictEqual(await pam('alice'), [{ ok: false }], 'only bob');
  assert.deepStrictEqual(await pam('bob'), [{ ok: true }]);
  assert.deepStrictEqual(await pam('bob'), [{ ok: false }], 'once');
  assert.deepStrictEqual(await pam('nobody'), [{ ok: false }]);
  assert.deepStrictEqual(await pam('../etc'), [{ ok: false }]);
  g.u.server.close();
  step('service: the login screen, approved first');
}

// ---- unlock-host.js ----
async function host() {
  const { unlockHost } = require('../fullkvm/unlock-host.js');
  const svc = new EventEmitter();
  svc.connected = true;
  svc.sent = [];
  svc.send = (cmd, a) => { svc.sent.push([cmd, a]); return true; };
  let locked = true;
  let keys = [{ id: 'kid_alice1', name: 'Alice phone', kind: 'fingerprint' }];
  svc.request = async (cmd, a) => {
    svc.sent.push([cmd, a]);
    if (cmd === 'unlockInfo') return { ok: true, keys, locked, seat: 'user' };
    if (cmd === 'unlockChallenge') { if (a.key !== 'kid_alice1') throw new Error('this phone isn’t set up to unlock this computer'); return { ok: true, nonce: 'N'.repeat(43), user: 'alice' }; }
    if (cmd === 'unlockSign') { if (a.sig !== 'good') throw new Error('not verified'); return { ok: true, how: 'session' }; }
    throw new Error('?');
  };
  const link = new EventEmitter();
  const toPhone = [];
  link.current = { deviceId: 'phone1', name: 'Pixel', os: 'android', transport: 'ip', address: '192.168.1.20' };
  link.send = (m) => toPhone.push(m);
  const enrolled = [];
  const u = unlockHost({
    helper: { svc }, link, name: () => 'desk', phones: () => true, // Allow phones (off by default)
    enroll: async (k) => { enrolled.push(k); keys = [...keys, { id: k.key, name: k.name, kind: k.kind }]; },
    remove: async (key) => { keys = keys.filter((k) => k.id !== key); },
  });
  const from = (m) => link.emit(m.t, m);
  link.emit('welcome');
  from({ t: 'unlock.hi', key: 'kid_alice1' });
  await tick();
  const st = toPhone.find((m) => m.t === 'unlock.state');
  assert.deepStrictEqual(st, { t: 'unlock.state', on: true, set: true, locked: true, name: 'desk', key: 'kid_alice1' });
  assert.ok(svc.sent.some(([c, a]) => c === 'unlockReach' && a.keys.join() === 'kid_alice1'));
  // Unlock button
  from({ t: 'unlock.want', key: 'kid_alice1' });
  await tick();
  const ask = toPhone.find((m) => m.t === 'unlock.ask');
  assert.deepStrictEqual(ask, { t: 'unlock.ask', nonce: 'N'.repeat(43), user: 'alice', name: 'desk', why: 'lock' });
  from({ t: 'unlock.sign', nonce: ask.nonce, key: 'kid_alice1', sig: 'bad' });
  await tick();
  assert.deepStrictEqual(toPhone.filter((m) => m.t === 'unlock.done').pop(), { t: 'unlock.done', nonce: ask.nonce, ok: false, why: 'not verified' });
  from({ t: 'unlock.sign', nonce: ask.nonce, key: 'kid_alice1', sig: 'good' });
  await tick();
  assert.deepStrictEqual(toPhone.filter((m) => m.t === 'unlock.done').pop(), { t: 'unlock.done', nonce: ask.nonce, ok: true, how: 'session' });
  step('host: the Unlock button');

  // The service asks (the login screen): the phone with that key is asked; none with it: unlockNo.
  toPhone.length = 0;
  svc.emit('event', 'unlockAsk', { nonce: 'M'.repeat(43), user: 'alice', why: 'login', keys: ['kid_alice1'] });
  assert.deepStrictEqual(toPhone[0], { t: 'unlock.ask', nonce: 'M'.repeat(43), user: 'alice', name: 'desk', why: 'login' });
  svc.emit('event', 'unlockAsk', { nonce: 'K'.repeat(43), user: 'bob', why: 'login', keys: ['kid_bob0001'] });
  assert.deepStrictEqual(svc.sent.pop(), ['unlockNo', { nonce: 'K'.repeat(43) }]);
  from({ t: 'unlock.no', nonce: 'M'.repeat(43) });
  assert.deepStrictEqual(svc.sent.pop(), ['unlockNo', { nonce: 'M'.repeat(43) }]);
  svc.emit('event', 'unlockEnd', { nonce: 'M'.repeat(43) });
  assert.deepStrictEqual(toPhone.pop(), { t: 'unlock.end', nonce: 'M'.repeat(43) });
  step('host: the service asks');

  // Add phone: a second phone (Multi-device would have several; here the one link is phone2 now).
  link.emit('closed');
  link.current = { deviceId: 'phone2', name: 'iPhone', os: 'ios', transport: 'ip', address: '::ffff:10.0.0.7' };
  link.emit('welcome');
  from({ t: 'unlock.hi', key: '' });
  await tick();
  toPhone.length = 0;
  const k2 = phoneKey();
  const adding = u.add('phone2');
  await tick();
  const en = toPhone.find((m) => m.t === 'unlock.enroll');
  assert.ok(en && en.name === 'desk' && en.user === os.userInfo().username);
  assert.strictEqual(u.state().busy, 'phone');
  // A signature by another key first: refused.
  from({ t: 'unlock.key', rid: en.rid, key: 'kid_iphone2', pub: k2.pub, sig: phoneKey().sign(en.user, en.nonce), kind: 'face', name: 'iPhone' });
  let after = await adding;
  assert.match(after.error, /signature/);
  assert.deepStrictEqual(toPhone.filter((m) => m.t === 'unlock.saved').pop(), { t: 'unlock.saved', rid: en.rid, key: 'kid_iphone2', ok: false });
  toPhone.length = 0;
  const adding2 = u.add('phone2');
  await tick();
  const en2 = toPhone.find((m) => m.t === 'unlock.enroll');
  from({ t: 'unlock.key', rid: en2.rid, key: 'kid_iphone2', pub: k2.pub, sig: k2.sign(en2.user, en2.nonce), kind: 'face', name: 'iPhone' });
  after = await adding2;
  assert.strictEqual(after.error, '');
  assert.deepStrictEqual(enrolled.map((e) => [e.key, e.kind, e.name, e.pub === k2.pub]), [['kid_iphone2', 'face', 'iPhone', true]]);
  assert.deepStrictEqual(toPhone.find((m) => m.t === 'unlock.saved'), { t: 'unlock.saved', rid: en2.rid, key: 'kid_iphone2', ok: true, fp: U.fingerprint(k2.pub) });
  assert.ok(after.keys.some((k) => k.id === 'kid_iphone2' && k.here));
  // Remove: the phone forgets its key.
  after = await u.drop('kid_iphone2');
  assert.ok(!after.keys.some((k) => k.id === 'kid_iphone2'));
  assert.ok(toPhone.some((m) => m.t === 'unlock.forget' && m.key === 'kid_iphone2'));
  step('host: Add phone and Remove');

  // Over a tailnet: no unlocking, and the phone is told why.
  link.emit('closed');
  link.current = { deviceId: 'phone1', name: 'Pixel', os: 'android', transport: 'ip', address: '100.88.1.2' };
  link.emit('welcome');
  toPhone.length = 0;
  from({ t: 'unlock.hi', key: 'kid_alice1' });
  await tick();
  assert.deepStrictEqual(toPhone.find((m) => m.t === 'unlock.state'), { t: 'unlock.state', on: false, set: true, locked: true, name: 'desk', key: 'kid_alice1', off: 'Only on the same network or the USB cable' });
  from({ t: 'unlock.want', key: 'kid_alice1' });
  await tick();
  assert.strictEqual(toPhone.pop().why, 'Only on the same network or the USB cable');
  svc.emit('event', 'unlockAsk', { nonce: 'Q'.repeat(43), user: 'alice', why: 'lock', keys: ['kid_alice1'] });
  assert.ok(!toPhone.some((m) => m.t === 'unlock.ask'), 'not asked over a tailnet');
  assert.deepStrictEqual(svc.sent.pop(), ['unlockNo', { nonce: 'Q'.repeat(43) }]);
  await assert.rejects(u.add('phone1'), /same network/);
  step('host: only on this network');
  link.emit('closed');

  // Windows: Add phone sends K to wrap and gives the service K and what the phone wrapped; an unlock
  // carries the wrapped K out and K back.
  const winSent = [];
  const got = [];
  const svc2 = new EventEmitter();
  svc2.connected = true;
  svc2.send = (cmd, a) => { winSent.push([cmd, a]); return true; };
  svc2.request = async (cmd, a) => {
    winSent.push([cmd, a]);
    if (cmd === 'unlockInfo') return { ok: true, keys: got.map((x) => ({ id: x.key, name: x.name, kind: x.kind })), locked: true, seat: 'user' };
    if (cmd === 'unlockChallenge') return { ok: true, nonce: 'W'.repeat(43), user: 'alice', wrapped: 'WRAPPED'.repeat(8) };
    if (cmd === 'unlockSign') return { ok: true, how: 'windows' };
    throw new Error('?');
  };
  const link2 = new EventEmitter();
  const to2 = [];
  link2.current = { deviceId: 'phone3', name: 'Galaxy', os: 'android', transport: 'ble', address: '' };
  link2.send = (m) => to2.push(m);
  const w = unlockHost({ helper: { svc: svc2 }, link: link2, name: () => 'winpc', phones: () => true, wrap: true, enroll: async (x) => got.push(x), remove: async () => {} });
  link2.emit('welcome');
  link2.emit('unlock.hi', { t: 'unlock.hi', key: '' });
  await tick();
  const k3 = phoneKey();
  const adding3 = w.add('phone3', 'hunter2');
  await tick();
  const en3 = to2.find((m) => m.t === 'unlock.enroll');
  assert.strictEqual(Buffer.from(en3.wrap, 'base64').length, 32);
  link2.emit('unlock.key', { t: 'unlock.key', rid: en3.rid, key: 'kid_galaxy3', pub: k3.pub, sig: k3.sign(en3.user, en3.nonce), kind: 'fingerprint', name: 'Galaxy', wrapped: 'W'.repeat(60) });
  assert.strictEqual((await adding3).error, '');
  assert.deepStrictEqual([got[0].k, got[0].wrapped, got[0].secret], [en3.wrap, 'W'.repeat(60), 'hunter2']);
  link2.emit('unlock.want', { t: 'unlock.want', key: 'kid_galaxy3' });
  await tick();
  assert.strictEqual(to2.filter((m) => m.t === 'unlock.ask').pop().wrapped, 'WRAPPED'.repeat(8));
  link2.emit('unlock.sign', { t: 'unlock.sign', nonce: 'W'.repeat(43), key: 'kid_galaxy3', sig: 'S', k: en3.wrap });
  await tick();
  assert.deepStrictEqual(winSent.filter(([c]) => c === 'unlockSign').pop()[1], { nonce: 'W'.repeat(43), key: 'kid_galaxy3', sig: 'S', k: en3.wrap });
  // A phone that didn't wrap it: refused.
  const adding4 = w.add('phone3', 'hunter2');
  await tick();
  const en4 = to2.filter((m) => m.t === 'unlock.enroll').pop();
  link2.emit('unlock.key', { t: 'unlock.key', rid: en4.rid, key: 'kid_galaxy4', pub: k3.pub, sig: k3.sign(en4.user, en4.nonce), kind: 'fingerprint', name: 'Galaxy' });
  assert.match((await adding4).error, /Windows/);
  step('host: Windows keeps K on the phone');
  link2.emit('closed');

  // Off (the default): the phone hears it's off, the service's asks are answered no, Add phone refuses.
  let on = false;
  const sent3 = [];
  const svc3 = new EventEmitter();
  svc3.connected = true;
  svc3.send = (cmd, a) => { sent3.push([cmd, a]); return true; };
  svc3.request = async (cmd) => { sent3.push([cmd]); return { ok: true, keys: [{ id: 'kid_alice1', name: 'A', kind: 'face' }], locked: true, seat: 'user' }; };
  const link3 = new EventEmitter();
  const to3 = [];
  link3.current = { deviceId: 'phone1', name: 'Pixel', os: 'android', transport: 'ip', address: '192.168.1.20' };
  link3.send = (m) => to3.push(m);
  const h3 = unlockHost({ helper: { svc: svc3 }, link: link3, name: () => 'desk', phones: () => true, on: () => on, enroll: async () => {} });
  link3.emit('welcome');
  link3.emit('unlock.hi', { t: 'unlock.hi', key: 'kid_alice1' });
  await tick();
  assert.deepStrictEqual(to3.pop(), { t: 'unlock.state', on: false, set: false, locked: false, name: 'desk', off: 'Turned off on this computer' });
  assert.ok(!sent3.some(([c]) => c === 'unlockInfo'), 'nothing asked while off');
  svc3.emit('event', 'unlockAsk', { nonce: 'Z'.repeat(43), user: 'alice', keys: ['kid_alice1'] });
  assert.deepStrictEqual(sent3.pop(), ['unlockNo', { nonce: 'Z'.repeat(43) }]);
  assert.ok(!to3.some((m) => m.t === 'unlock.ask'));
  await assert.rejects(h3.add('phone1'), /Turn on Biometric unlock/);
  on = true;
  await h3.changed();
  assert.deepStrictEqual(to3.filter((m) => m.t === 'unlock.state').pop(), { t: 'unlock.state', on: true, set: true, locked: true, name: 'desk', key: 'kid_alice1' });
  step('host: off by default');
  link3.emit('closed');
}

(async () => {
  // (linux/fullkvm/service.js listens on a Unix socket for pam_twindesk, which Windows can't: there it is left out)
  if (process.platform !== 'win32') await service();
  await host();
  for (const d of done) console.log('ok -', d);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
