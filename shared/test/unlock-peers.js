// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock by computers, and in the mesh: shared/unlock-client.js (a Mac's Touch ID, Windows
// Hello's RSA key) against shared/fullkvm/unlock-host.js, Allow computers, Allow phones (off), the mesh
// manager's Unlock (accepted on the computer unlocked), and a phone only ever unlocking the computer it is
// connected to directly (no other computer passes its unlock on).
// Run: node shared/test/unlock-peers.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { unlockHost } = require('../fullkvm/unlock-host.js');
const { unlockClient } = require('../unlock-client.js');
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

// Multi-device: M (Windows) and T (Linux, Full KVM) directly connected; phone P on M, phone Q on T.
async function mesh() {
  const net = { M: ['T', 'P'], T: ['M', 'Q'], P: ['M'], Q: ['T'] };
  const addr = { M: '192.168.1.2', T: '192.168.1.3', P: '192.168.1.40', Q: '192.168.1.41' };
  const os = { M: 'win', T: 'linux', P: 'android', Q: 'android' };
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
  hub('M');
  const T = hub('T');
  const P = hub('P');
  hub('Q');
  const svc = fakeService();
  let phones = false;
  let granted = false;
  const host = unlockHost({
    helper: { svc }, hub: T, name: () => 'Tux', phones: () => phones, computers: () => true, may: (id, cls) => (cls === 'phone' ? true : granted && id === 'M'),
    enroll: async (x) => svc.keys.push({ id: x.key, name: x.name, kind: x.kind, pub: x.pub }), remove: async () => {},
  });
  await tick();
  // Allow phones is off by default: Q, on T itself, isn't offered.
  assert.deepStrictEqual(host.state().phones.map((p) => p.id), [], 'nothing allowed yet');
  phones = true;
  await host.changed();
  await tick();
  assert.deepStrictEqual(host.state().phones.map((p) => p.id), ['Q'], 'Q, connected to T, once phones are allowed');
  step('mesh: Allow phones off by default; a phone on this computer once on');
  // P is on M only: whatever it sends through M never reaches T (M passes no unlock on).
  P.bus.send('M', { t: 'mesh.unlock', to: 'T', m: { t: 'unlock.hi', key: '' } });
  await tick();
  assert.ok(!host.state().phones.some((p) => p.id === 'P'), 'a phone on another computer: never');
  step('mesh: a phone unlocks only the computer it is connected to');
  // M, a computer: only as a mesh manager T accepted for Unlock.
  assert.ok(!host.state().phones.some((p) => p.id === 'M'), 'M not accepted: not offered');
  granted = true;
  await host.changed();
  await tick();
  assert.ok(host.state().phones.some((p) => p.id === 'M'), 'M accepted as a mesh manager with Unlock');
  step('mesh: a computer only as a mesh manager accepted for Unlock');
}

(async () => {
  await oneToOne('mac');
  await oneToOne('hello');
  await mesh();
  for (const d of done) console.log('ok -', d);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
