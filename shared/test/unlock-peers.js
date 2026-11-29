// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock by computers and through the mesh: shared/unlock-client.js (a Mac's Touch ID, Windows
// Hello's RSA key) against shared/fullkvm/unlock-host.js, Allow computers, mesh manager permission, and a
// phone on computer M unlocking computer T through M (shared/unlock-via.js).
// Run: node shared/test/unlock-peers.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { unlockHost } = require('../fullkvm/unlock-host.js');
const { unlockClient } = require('../unlock-client.js');
const { unlockVia } = require('../unlock-via.js');
const U = require('../fullkvm/unlock.js');

const tick = () => new Promise((r) => setTimeout(r, 5));
const done = [];
const step = (s) => done.push(s);

// A software signer standing in for Touch ID (P-256) or Windows Hello (RSA).
function softSigner(kind) {
  const keys = new Map();
  const s = {
    kind,
    declines: false,
    can: async () => true,
    create: async (key) => {
      const pair = kind === 'hello' ? crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }) : crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      keys.set(key, pair);
      return pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    },
    wrap: async (_key, k) => 'WRAP:' + k,
    sign: async (key, data, _reason, wrapped) => {
      if (s.declines) throw new Error('cancelled');
      const pair = keys.get(key);
      if (!pair) throw new Error('gone');
      const opts = kind === 'hello' ? { key: pair.privateKey, padding: crypto.constants.RSA_PKCS1_PADDING } : { key: pair.privateKey, dsaEncoding: 'der' };
      return { sig: crypto.sign('sha256', data, opts).toString('base64'), ...(wrapped ? { k: wrapped.replace(/^WRAP:/, '') } : {}) };
    },
    remove: async (key) => { keys.delete(key); },
    keys,
  };
  return s;
}

// A fake Full KVM service that keeps keys and checks signatures with unlock.js.
function fakeService() {
  const svc = new EventEmitter();
  const keys = [];
  const nonces = new Map();
  svc.connected = true;
  svc.sent = [];
  svc.unlocked = [];
  svc.send = (cmd, a) => { svc.sent.push([cmd, a]); return true; };
  svc.request = async (cmd, a) => {
    if (cmd === 'unlockInfo') return { ok: true, keys: keys.map((k) => ({ id: k.id, name: k.name, kind: k.kind })), locked: true, seat: 'user' };
    if (cmd === 'unlockChallenge') { const nonce = crypto.randomBytes(32).toString('base64url'); nonces.set(nonce, a.key); return { ok: true, nonce, user: 'alice' }; }
    if (cmd === 'unlockSign') {
      const k = keys.find((x) => x.id === a.key);
      if (!nonces.has(a.nonce) || !k || !U.verify(k.pub, 'alice', a.nonce, a.sig)) throw new Error('The signature didn’t check out');
      nonces.delete(a.nonce);
      svc.unlocked.push(a.key);
      return { ok: true, how: 'session' };
    }
    throw new Error('?');
  };
  svc.keys = keys;
  return svc;
}

// Two ends of a one-to-one link.
function linkPair(aInfo, bInfo) {
  const a = new EventEmitter();
  const b = new EventEmitter();
  a.current = bInfo;
  b.current = aInfo;
  a.send = (m) => setImmediate(() => b.emit(m.t, m));
  b.send = (m) => setImmediate(() => a.emit(m.t, m));
  return [a, b];
}

async function oneToOne(kind) {
  const svc = fakeService();
  const settings = { unlocker: {} };
  const [hostLink, clientLink] = linkPair(
    { deviceId: 'winpc', name: 'Desk', os: 'win', transport: 'ip', address: '192.168.1.5' },
    { deviceId: 'mac1', name: 'MacBook', os: kind === 'hello' ? 'win' : 'mac', transport: 'ip', address: '192.168.1.9' },
  );
  let computers = false;
  const host = unlockHost({
    helper: { svc }, link: hostLink, name: () => 'Desk', computers: () => computers,
    enroll: async (x) => svc.keys.push({ id: x.key, name: x.name, kind: x.kind, pub: x.pub }), remove: async () => {},
  });
  const signer = softSigner(kind);
  const client = unlockClient({ link: clientLink, signer, settings: () => settings, save: () => {}, name: (id) => (id ? 'Desk' : 'MacBook') });
  hostLink.emit('welcome');
  clientLink.emit('welcome');
  await new Promise((r) => setTimeout(r, 350));
  // Allow computers is off by default: not offered, Add refused.
  assert.deepStrictEqual(host.state().phones, []);
  await assert.rejects(host.add('mac1'), /isn’t allowed/);
  assert.strictEqual(client.state().targets[0].on, false);
  computers = true;
  await host.changed();
  // Unlock other computers is off by default too: Add is refused by the computer.
  let st = await host.add('mac1');
  assert.match(st.error, /Unlock other computers/);
  client.setOn(true);
  await tick();
  st = await host.add('mac1');
  assert.strictEqual(st.error, '');
  assert.strictEqual(svc.keys[0].kind, kind);
  await tick();
  const key = settings.unlocker.keys.winpc;
  assert.ok(U.KEY_ID.test(key) && svc.keys[0].id === key);
  // The Mac's Unlock: asked, signed, unlocked.
  client.want('winpc');
  await new Promise((r) => setTimeout(r, 40));
  assert.deepStrictEqual(svc.unlocked, [key]);
  assert.match(client.state().note, /Unlocked Desk/);
  // The lock screen asks by itself: the same, with no click.
  svc.emit('event', 'unlockAsk', { nonce: 'N'.repeat(43), user: 'alice', keys: [key] });
  await new Promise((r) => setTimeout(r, 40));
  const signed = svc.sent.filter(([c]) => c === 'unlockReach').pop();
  assert.ok(signed && signed[1].keys.includes(key));
  // Allow computers off again: its asks aren't passed on.
  computers = false;
  await host.changed();
  await tick();
  assert.strictEqual(client.state().targets[0].on, false);
  assert.match(client.state().targets[0].off, /doesn’t allow computers/);
  step('one-to-one: ' + (kind === 'hello' ? 'Windows Hello (RSA)' : 'Touch ID (P-256)') + ' unlocks, Allow computers off by default');
  // A phone's kind from a computer: refused.
  computers = true;
  await host.changed();
  const bad = softSigner('mac');
  bad.kind = 'fingerprint';
  const settings2 = { unlocker: { on: true } };
  const [h2, c2] = linkPair({ deviceId: 'winpc', name: 'Desk', os: 'win', transport: 'ip', address: '192.168.1.5' }, { deviceId: 'mac2', name: 'Mac', os: 'mac', transport: 'ip', address: '192.168.1.10' });
  const svc2 = fakeService();
  const host2 = unlockHost({ helper: { svc: svc2 }, link: h2, name: () => 'Desk', computers: () => true, enroll: async () => {}, remove: async () => {} });
  unlockClient({ link: c2, signer: bad, settings: () => settings2, save: () => {}, name: () => 'Desk' });
  h2.emit('welcome');
  c2.emit('welcome');
  await new Promise((r) => setTimeout(r, 350));
  st = await host2.add('mac2');
  assert.match(st.error, /isn’t one of a computer/);
}

// Multi-device: M (a Mac, relaying) and T (Linux, Full KVM) directly connected; phone P on M.
async function mesh() {
  const net = { M: ['T', 'P'], T: ['M'], P: ['M'] };
  const addr = { M: '192.168.1.2', T: '192.168.1.3', P: '192.168.1.40' };
  const os = { M: 'mac', T: 'linux', P: 'android' };
  const hubs = {};
  function hub(id) {
    const h = new Map();
    const peers = new Map();
    const on = (map, k, fn) => { if (!map.has(k)) map.set(k, []); map.get(k).push(fn); };
    const hb = {
      bus: {
        on: (t, fn) => on(h, t, fn),
        onPeer: (ev, fn) => on(peers, ev, fn),
        send: (to, msg) => { if (!net[id].includes(to)) return false; setImmediate(() => hubs[to].deliver(JSON.parse(JSON.stringify(msg)), id)); return true; },
        connectedIds: () => net[id],
      },
      peers: () => net[id].map((x) => ({ id: x, name: 'dev-' + x, os: os[x], connected: true, address: addr[x] })),
      sessions: new Map(net[id].map((x) => [x, { transport: 'ip' }])),
      deliver: (msg, from) => (h.get(msg.t) || []).forEach((fn) => fn(msg, from)),
      peer: (ev, x) => (peers.get(ev) || []).forEach((fn) => fn(x)),
    };
    hubs[id] = hb;
    return hb;
  }
  const M = hub('M');
  const T = hub('T');
  const Pz = hub('P');
  const isPhone = (x) => x === 'P';
  const local = (self) => (x) => U.localAddress(addr[x]);
  unlockVia({ hub: M, isPhone, local: local('M'), peerName: (x) => 'dev-' + x });
  const tv = unlockVia({ hub: T, isPhone, local: local('T'), peerName: (x) => 'dev-' + x });
  const svc = fakeService();
  let mayUnlock = true;
  const host = unlockHost({
    helper: { svc }, hub: T, name: () => 'Tux', via: tv.transport, may: (id, cls) => (cls === 'phone' ? mayUnlock : false),
    enroll: async (x) => svc.keys.push({ id: x.key, name: x.name, kind: x.kind, pub: x.pub }), remove: async () => {},
  });
  // The phone: a P-256 key, speaking through M.
  const phoneKey = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const got = [];
  Pz.bus.on('mesh.unlock', (m) => got.push(m));
  const toT = (m) => Pz.bus.send('M', { t: 'mesh.unlock', to: 'T', m });
  toT({ t: 'unlock.hi', key: '' });
  await tick();
  assert.deepStrictEqual(host.state().phones.map((p) => [p.id, p.via]), [['P', true]]);
  // Add phone from T's Full KVM tab: the enroll reaches P through M, its key comes back.
  const adding = host.add('P');
  await tick();
  const en = got.find((x) => x.m.t === 'unlock.enroll');
  assert.ok(en && en.from === 'T');
  const pub = phoneKey.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const sign = (user, nonce) => crypto.sign('sha256', U.message(user, nonce), { key: phoneKey.privateKey, dsaEncoding: 'der' }).toString('base64');
  toT({ t: 'unlock.key', rid: en.m.rid, key: 'kid_relayed', pub, sig: sign(en.m.user, en.m.nonce), kind: 'fingerprint', name: 'Pixel' });
  assert.strictEqual((await adding).error, '');
  toT({ t: 'unlock.hi', key: 'kid_relayed' });
  await tick();
  // Unlock from the mesh manager: want, ask, sign, all through M.
  toT({ t: 'unlock.want', key: 'kid_relayed' });
  await tick();
  const ask = got.filter((x) => x.m.t === 'unlock.ask').pop();
  assert.ok(ask, 'asked through M');
  toT({ t: 'unlock.sign', nonce: ask.m.nonce, key: 'kid_relayed', sig: sign('alice', ask.m.nonce) });
  await tick();
  assert.deepStrictEqual(svc.unlocked, ['kid_relayed']);
  assert.ok(got.some((x) => x.m.t === 'unlock.done' && x.m.ok));
  step('mesh: a phone on M adds itself to T and unlocks it through M');
  // Not a mesh manager allowed to unlock: refused.
  mayUnlock = false;
  await host.changed();
  toT({ t: 'unlock.want', key: 'kid_relayed' });
  await tick();
  assert.match(got.filter((x) => x.m.t === 'unlock.done').pop().m.why, /Not allowed/);
  mayUnlock = true;
  // The phone's link to M over a tailnet: M passes nothing on.
  addr.P = '100.70.1.1';
  const before = got.length;
  toT({ t: 'unlock.want', key: 'kid_relayed' });
  await tick();
  assert.strictEqual(got.length, before, 'nothing relayed over a tailnet');
  addr.P = '192.168.1.40';
  // The phone leaves M: T forgets it.
  M.peer('closed', 'P');
  await tick();
  assert.deepStrictEqual(host.state().phones, []);
  step('mesh: manager permission, only on this network, gone with its link');
}

(async () => {
  await oneToOne('mac');
  await oneToOne('hello');
  await mesh();
  for (const d of done) console.log('ok -', d);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
