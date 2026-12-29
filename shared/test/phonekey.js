// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's side of unlocking an Android phone (shared/phonekey.js) against a phone written out here from
// docs/phone-unlock.md: added, opened, and what must never work: a replay, another phone, a changed message,
// an ask nobody wanted, another network.
'use strict';

// The normal packages leave shared/fullkvm out: a file of shared/ that takes something from it as it loads stops TwinDesk
// from starting there.
{
  const fs = require('fs'), path = require('path');
  const dir = path.join(__dirname, '..');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const line = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').find((l) => /^(const|let|var)\b.*require\('\.\/fullkvm\//.test(l));
    require('assert').ok(!line, `shared/${f}: ${line}`);
  }
}
const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { PhoneKey, transcript, cleanKeys } = require('../phonekey.js');
const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function softSigner(kind) {
  const keys = new Map();
  const s = { kind, keys, prompts: 0, fail: '', can: async () => true,
    create: async (id) => {
      const p = kind === 'hello' ? crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }) : crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      keys.set(id, p);
      const der = p.publicKey.export({ format: 'der', type: 'spki' });
      return (kind === 'mac' ? der.subarray(-65) : der).toString('base64'); // the Mac gives the raw point
    },
    wrap: async (id, k) => Buffer.from('W' + id + k).toString('base64'),
    sign: async (id, data, _r, wrapped) => {
      s.prompts++;
      if (s.fail) throw new Error(s.fail);
      return { sig: crypto.sign('sha256', data, keys.get(id).privateKey).toString('base64'), ...(wrapped ? { k: Buffer.from(wrapped, 'base64').toString().slice(1 + id.length) } : {}) };
    },
    remove: async (id) => { keys.delete(id); } };
  return s;
}

class Phone {
  constructor(id = 'phone1') { this.id = id; this.pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }); this.pub = this.pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'); }
  sign(...f) { return crypto.sign('sha256', transcript(...f), this.pair.privateKey).toString('base64'); }
  ecdh() { this.e = crypto.createECDH('prime256v1'); return this.e.generateKeys('base64'); }
  open(m, bound) {
    const key = Buffer.from(crypto.hkdfSync('sha256', this.e.computeSecret(Buffer.from(m.eph, 'base64')), crypto.createHash('sha256').update(bound).digest(), 'twindesk-phone-unlock-v1 key', 32));
    const b = Buffer.from(m.box, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAAD(bound); d.setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('base64');
  }
  enroll() { this.rid = 'rid' + crypto.randomBytes(8).toString('hex'); this.nonce = crypto.randomBytes(32).toString('base64url'); const eph = this.ecdh(); return { rid: this.rid, nonce: this.nonce, pub: this.pub, eph, sig: this.sign('enroll', this.id, 'pc', this.nonce, this.pub, eph) }; }
  added(m) {
    const bound = transcript('add', this.id, 'pc', m.key, this.nonce, this.pub, this.e.getPublicKey('base64'), m.pub, m.eph, sha(m.wrapped));
    assert.ok(crypto.verify('sha256', bound, crypto.createPublicKey({ key: Buffer.from(m.pub, 'base64'), format: 'der', type: 'spki' }), Buffer.from(m.sig, 'base64')), 'the computer signed it');
    Object.assign(this, { key: m.key, peer: m.pub, wrapped: m.wrapped, k: this.open(m, bound) });
  }
  ask(x = {}) { this.nonce = crypto.randomBytes(32).toString('base64url'); const eph = this.ecdh(); return { nonce: this.nonce, eph, wrapped: this.wrapped, sig: this.sign('ask', this.id, 'pc', this.key, this.nonce, eph, sha(this.wrapped)), ...x }; }
  opened(m) {
    const bound = transcript('open', this.id, 'pc', this.key, this.nonce, this.e.getPublicKey('base64'), m.eph);
    assert.ok(crypto.verify('sha256', bound, crypto.createPublicKey({ key: Buffer.from(this.peer, 'base64'), format: 'der', type: 'spki' }), Buffer.from(m.sig, 'base64')));
    return this.open(m, bound);
  }
}

async function run(kind) {
  const server = new EventEmitter();
  const sent = [];
  server.current = { os: 'android', deviceId: 'phone1', name: 'Pixel', address: '192.168.1.7' };
  server.sendToClient = (m) => sent.push(m);
  const settings = { phone: {} };
  const signer = softSigner(kind);
  const pc = new PhoneKey({ server, signer, settings: () => settings, save() {}, selfId: 'pc' });
  const from = (t, m, ctx = server.current) => server.emit('t:punlock.' + t, { t: 'punlock.' + t, ...m }, ctx);
  const last = () => sent[sent.length - 1];
  const ph = new Phone();
  await wait();

  from('enroll', ph.enroll()); await wait();
  assert.strictEqual(last().why, 'off', 'off until turned on');
  assert.strictEqual(signer.prompts, 0);
  settings.phone.fingerUnlock = true; pc.changed();
  assert.strictEqual(last().on, true);

  const forged = { ...ph.enroll(), pub: new Phone().pub };
  from('enroll', forged); await wait();
  assert.strictEqual(last().why, 'failed', 'a changed key is refused');

  from('enroll', ph.enroll()); await wait(kind === 'hello' ? 1500 : 30);
  assert.strictEqual(last().t, 'punlock.key');
  ph.added(last());
  assert.strictEqual(Buffer.from(ph.k, 'base64').length, 32);
  assert.deepStrictEqual(settings.phoneKeys || {}, {}, 'kept once the phone saved it');
  from('saved', { rid: ph.rid, key: ph.key, ok: true });
  assert.strictEqual(settings.phoneKeys.phone1.key, ph.key);
  assert.ok(!JSON.stringify(settings).includes(ph.k), 'the key to the PIN is not in the settings');
  assert.deepStrictEqual(cleanKeys(settings.phoneKeys), settings.phoneKeys);
  from('state', { on: true, set: true, ready: true, key: ph.key });
  assert.strictEqual(pc.ready, true);

  signer.prompts = 0;
  from('ask', ph.ask()); await wait();
  assert.strictEqual(signer.prompts, 0, 'an ask nobody wanted brings no prompt');

  let p = pc.open(); assert.strictEqual(last().t, 'punlock.want');
  const ask = ph.ask(); from('ask', ask); await wait();
  assert.strictEqual(last().t, 'punlock.sign');
  assert.strictEqual(ph.opened(last()), ph.k, 'K comes back, for this exchange');
  assert.ok(!JSON.stringify(sent).includes(ph.k), 'K never goes in the clear');
  from('ask', ask); await wait();
  assert.strictEqual(signer.prompts, 1, 'one prompt for one want');
  from('done', { ok: true });
  assert.deepStrictEqual(await p, { ok: true, why: '' });

  for (const bad of [ph.ask({ wrapped: Buffer.from('other').toString('base64') }), { ...ph.ask(), nonce: crypto.randomBytes(32).toString('base64url') }, Object.assign(new Phone(), { key: ph.key, wrapped: ph.wrapped }).ask()]) {
    signer.prompts = 0;
    p = pc.open(); from('ask', bad);
    assert.strictEqual((await p).why, 'phone', 'not signed by this phone');
    assert.strictEqual(signer.prompts, 0);
  }

  signer.fail = 'cancelled'; p = pc.open({ auto: true }); from('ask', ph.ask());
  assert.strictEqual((await p).why, 'cancelled');
  assert.strictEqual((await pc.open({ auto: true })).why, 'quiet', 'not asked again by itself at once');
  signer.fail = ''; p = pc.open(); from('done', { ok: true, why: 'open' });
  assert.strictEqual((await p).why, 'open', 'the button still asks');

  p = pc.open(); from('done', { ok: true }, { os: 'android', deviceId: 'phone2' });
  server.emit('closed'); assert.strictEqual((await p).why, 'closed', 'another phone’s word does not count');

  from('state', { on: true, set: true, ready: true, key: ph.key });
  for (const a of ['100.90.1.2', '8.8.8.8']) { server.current.address = a; assert.strictEqual(pc.ready, false, a); }
  server.current.address = '192.168.1.7';
  signer.fail = 'gone'; p = pc.open(); from('ask', ph.ask());
  assert.strictEqual((await p).why, 'gone');
  assert.deepStrictEqual(settings.phoneKeys, {}, 'new fingerprints: added again');
}
Promise.all([run('mac'), run('hello')]).then(() => { console.log('phonekey: ok'); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
