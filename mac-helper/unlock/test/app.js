// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac app's side (mac/unlock.js, mac/unlock-svc.js) with the owner's real shared/fullkvm/unlock-host.js, against
// the test build of the service in a temporary folder, and a stand-in phone that says what the Android app says
// (Unlock.kt). The helper is a stand-in: no key is pressed and nothing on this Mac is changed. Its "attempt" runs
// the real add-on and opens when the service has put the person in the group; test/unit.js has the full model.
// Run: ./build.sh test && node test/app.js
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { spawn, spawnSync, execFileSync } = require('child_process');
const U = require('../../../shared/fullkvm/unlock.js');
const { macUnlock } = require('../../../mac/unlock.js');
const { UnlockSvc } = require('../../../mac/unlock-svc.js');

const OUT = path.join(__dirname, '..', '..', '.build', 'unlock-test');
const me = os.userInfo();
const RIGHT = 'system.login.screensaver', ENTRY = 'org.twindesk.unlock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 6000) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) assert.fail('waited too long: ' + what); await sleep(20); } }

// The phone, as Unlock.kt: one key, made at Add, kept only when saved, and given up on forget.
class Phone {
  constructor(app) { this.app = app; this.id = 'phone-1'; this.key = ''; this.on = true; this.got = []; this.yes = true; }
  send(m) { this.app.link.emit(m.t, m); }
  hi() { this.send({ t: 'unlock.hi', key: this.on ? this.key : '' }); }
  sign(user, nonce) { return crypto.sign('sha256', Buffer.from(`twindesk-unlock-v1\n${user}\n${nonce}`), { key: this.pair.privateKey, dsaEncoding: 'der' }).toString('base64'); }
  hear(m) {
    this.got.push(m);
    if (m.t === 'unlock.state') this.state = m;
    if (m.t === 'unlock.enroll') {
      if (!this.on) return this.send({ t: 'unlock.no', rid: m.rid, why: 'Turn on Biometric unlock on this phone first' });
      if (!this.yes) return this.send({ t: 'unlock.no', rid: m.rid, why: 'Not confirmed on the phone' });
      this.pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      this.staged = 'k' + crypto.randomBytes(12).toString('hex');
      this.send({ t: 'unlock.key', rid: m.rid, key: this.staged, pub: this.pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), sig: this.sign(m.user, m.nonce), kind: 'fingerprint', name: 'Stand-in phone ’1’\nx' });
    }
    if (m.t === 'unlock.saved' && m.key === this.staged) { if (m.ok) this.key = m.key; this.staged = ''; }
    if (m.t === 'unlock.forget' && m.key === this.key) this.key = '';
    if (m.t === 'unlock.ask') {
      if (!this.yes) return this.send({ t: 'unlock.no', nonce: m.nonce, why: 'declined' });
      assert.ok(!m.wrapped, 'no password part, as on Linux');
      this.last = { t: 'unlock.sign', nonce: m.nonce, key: this.key, sig: this.sign(m.user, m.nonce) };
      this.send(this.last);
    }
  }
  want() { this.send({ t: 'unlock.want', key: this.key }); }
  async done(after, ms = 12000) { await until('unlock.done', () => this.got.slice(after).some((m) => m.t === 'unlock.done'), ms); return this.got.slice(after).find((m) => m.t === 'unlock.done'); }
  async unlock() { const n = this.got.length; this.want(); return this.done(n); }
}

class App {
  constructor({ settings = {}, address = '192.168.1.20', transport = 'ip', press, times } = {}) {
    this.top = fs.mkdtempSync('/tmp/tdu-');
    for (const d of ['db', 'base/keys', 'run']) fs.mkdirSync(this.top + '/' + d, { recursive: true, mode: 0o755 });
    fs.writeFileSync(`${this.top}/db/${RIGHT}.plist`, JSON.stringify({ class: 'rule', 'k-of-n': 1, rule: ['com.example.other.app', 'use-login-window-ui'], version: 1 }));
    execFileSync('plutil', ['-convert', 'xml1', `${this.top}/db/${RIGHT}.plist`]);
    fs.cpSync(OUT + '/TwinDeskUnlock.bundle', this.top + '/TwinDeskUnlock.bundle', { recursive: true });
    this.env = { PATH: process.env.PATH, TD_ROOT: this.top, TD_RUN: this.top + '/run', TD_HOLD: '2500' };
    this.settings = settings;
    this.saves = 0;
    this.prompts = [];
    this.cancel = false;
    const app = this;
    this.phone = new Phone(this);
    this.link = Object.assign(new EventEmitter(), { current: null, send: (m) => setImmediate(() => app.phone.hear(JSON.parse(JSON.stringify(m)))) });
    this.peer = { deviceId: this.phone.id, name: 'Stand-in phone', os: 'android', address, transport };
    this.asked = []; // what the helper was told
    this.helper = { request: async (cmd) => { app.asked.push(cmd); if (cmd === 'unlockPress') return press ? press(app) : app.attempt(); return {}; } };
    this.svc = new UnlockSvc({ sock: this.top + '/run/app.sock', owner: me.uid, retry: 100 });
    // The administrator prompt: a yes runs the service's own --approve, as root would.
    this.setup = {
      available: () => true, installed: () => true,
      approve: async (code, prompt) => {
        app.prompts.push(prompt);
        if (app.beforeApprove) await app.beforeApprove();
        if (app.cancel) throw new Error('cancelled');
        const r = spawnSync(OUT + '/twindesk-unlockd', ['--approve', code], { env: app.env, encoding: 'utf8' });
        if (r.status) throw new Error(r.stderr.trim());
      },
      install: async () => {}, remove: async () => {},
    };
    this.u = macUnlock({ link: this.link, helper: this.helper, settings: () => this.settings, save: () => { this.saves += 1; }, push: () => {}, name: () => 'This Mac', setup: this.setup, svc: this.svc, times: { wake: 100, again: 700, wait: 4000, ...times } });
  }
  async start() {
    this.proc = spawn(OUT + '/twindesk-unlockd', [], { env: this.env, stdio: ['ignore', 'ignore', 'pipe'] });
    let log = '';
    this.proc.stderr.on('data', (d) => { log += d; });
    await until('the service', () => /^started$/m.test(log));
  }
  async kill(sig = 'SIGKILL') { if (this.proc && this.proc.exitCode === null && !this.proc.signalCode) { const gone = new Promise((r) => this.proc.on('exit', r)); this.proc.kill(sig); await gone; } }
  connect() { this.link.current = this.peer; this.link.emit('welcome'); this.phone.hi(); }
  close() { this.link.current = null; this.link.emit('closed'); }
  lock() { fs.writeFileSync(this.top + '/locked', ''); }
  get locked() { return fs.existsSync(this.top + '/locked'); }
  get keyFile() { return `${this.top}/base/keys/${me.uid}.keys`; }
  get keys() { return fs.existsSync(this.keyFile) ? U.parseKeyLines(fs.readFileSync(this.keyFile, 'utf8')).keys : []; }
  // macOS at an unlock attempt: with our entry in the rule it runs the add-on, then looks in the group.
  async attempt() {
    if (!this.locked) return { pressed: false };
    if (fs.readFileSync(`${this.top}/db/${RIGHT}.plist`, 'utf8').includes(`<string>${ENTRY}</string>`)) {
      await new Promise((r) => spawn(OUT + '/host', [this.top + '/TwinDeskUnlock.bundle'], { env: this.env }).on('exit', r));
      if (fs.existsSync(this.top + '/member')) fs.rmSync(this.top + '/locked', { force: true });
    }
    return { pressed: true };
  }
  // Everything on, the phone connected and added.
  async ready() {
    await this.start();
    await this.u.call('on', true); await this.u.call('phones', true);
    await until('connected', () => this.svc.connected);
    this.connect();
    const s = await this.u.call('add', this.phone.id);
    assert.strictEqual(s.error, '');
    assert.ok(this.phone.key);
    await until('the phone hears it is set', () => this.phone.state && this.phone.state.on && this.phone.state.set);
    return this;
  }
  async end() { this.u.stop(); this.close(); await this.kill(); fs.rmSync(this.top, { recursive: true, force: true }); }
}

const tests = [];
const test = (name, opts, fn) => tests.push([name, async () => { const a = new App(opts); try { await fn(a); } finally { await a.end(); } }]);

test('a build without the service: nothing at all', {}, async (a) => {
  const link = new EventEmitter();
  assert.strictEqual(macUnlock({ link, setup: { available: () => false } }), null);
  assert.strictEqual(link.eventNames().length, 0);
});

test('off by default: no connection to the service, the phone hears off, nothing can be added', {}, async (a) => {
  await a.start(); a.lock(); a.connect(); await sleep(400);
  const s = a.u.state();
  assert.deepStrictEqual([s.enabled, s.asks, s.allowPhones, s.allowComputers, s.on], [false, false, false, false, false]);
  assert.ok(!a.svc.connected && !a.svc.sock && a.saves === 0);
  assert.strictEqual(a.phone.state.on, false);
  assert.ok((await a.u.call('add', a.phone.id)).error);
  assert.strictEqual((await a.phone.unlock()).ok, false);
  assert.deepStrictEqual([a.prompts, a.asked, a.keys], [[], [], []]);
});
test('on, but Allow phones off: not added, not unlocked', {}, async (a) => {
  await a.start(); await a.u.call('on', true); await until('connected', () => a.svc.connected);
  a.connect(); await sleep(200);
  assert.match(a.phone.state.off, /doesn’t allow phones/);
  assert.ok((await a.u.call('add', a.phone.id)).error);
  assert.deepStrictEqual(a.prompts, []);
});

test('add a phone, unlock with it, lock, unlock again', {}, async (a) => {
  await a.ready();
  assert.strictEqual(a.prompts.length, 1);
  assert.strictEqual(fs.statSync(a.keyFile).mode & 0o777, 0o600);
  assert.deepStrictEqual(a.keys.map((k) => [k.id, k.kind, k.name]), [[a.phone.key, 'fingerprint', 'Stand-in phone 1x']]);
  for (let i = 0; i < 2; i++) {
    a.lock(); a.asked.length = 0;
    assert.deepStrictEqual((({ ok, how }) => ({ ok, how }))(await a.phone.unlock()), { ok: true, how: 'next' });
    assert.ok(!a.locked);
    assert.deepStrictEqual(a.asked, ['unlockWake', 'unlockPress']);
    await until('busy is over', () => !fs.existsSync(a.top + '/member'));
    await sleep(300);
  }
  // The same yes sent again, by hand.
  a.lock(); const n = a.phone.got.length; a.phone.send(a.phone.last);
  assert.strictEqual((await a.phone.done(n)).why, 'expired'); assert.ok(a.locked);
});
test('not locked, declined, or another key: no key is pressed', {}, async (a) => {
  await a.ready();
  assert.match((await a.phone.unlock()).why, /not locked/);
  a.lock(); a.phone.yes = false; a.asked.length = 0;
  a.phone.want(); await sleep(400); assert.deepStrictEqual(a.asked, []);
  a.phone.yes = true;
  const good = a.phone.pair; a.phone.pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  assert.match((await a.phone.unlock()).why, /not verified/);
  assert.ok(!a.asked.includes('unlockPress') && a.locked);
  a.phone.pair = good; assert.strictEqual((await a.phone.unlock()).ok, true);
});
test('a declined code is gone at the service too', {}, async (a) => {
  await a.ready(); a.lock();
  const c = await a.svc.request('unlockChallenge', { key: a.phone.key });
  a.svc.send('unlockNo', { nonce: c.nonce });
  await assert.rejects(a.svc.request('unlockSign', { key: a.phone.key, nonce: c.nonce, sig: a.phone.sign(c.user, c.nonce) }), /expired/);
  const info = await a.svc.request('unlockInfo'); assert.deepStrictEqual([info.seat, info.waiting, info.locked], ['user', false, true]);
  assert.ok((await a.svc.request('unlockReach', { keys: [] })).ok);
});

for (const [address, transport, ok] of [['100.101.1.2', 'ip', false], ['81.2.69.160', 'ip', false], ['', 'ble', true], ['127.0.0.1', 'ip', null]]) {
  test(`from ${transport === 'ble' ? 'Bluetooth' : address}: ${ok === null ? 'as unlock.js says' : ok ? 'yes' : 'refused'}`, { address, transport }, async (a) => {
    const want = ok ?? U.localAddress(address);
    await a.start(); await a.u.call('on', true); await a.u.call('phones', true); await until('connected', () => a.svc.connected); a.connect();
    const s = await a.u.call('add', a.phone.id);
    if (!want) { assert.match(s.error, /same network/); assert.deepStrictEqual(a.prompts, []); return; }
    assert.strictEqual(s.error, ''); a.lock(); assert.strictEqual((await a.phone.unlock()).ok, true);
  });
}
test('added at home, then away: refused, and the same phone at home again works', {}, async (a) => {
  await a.ready(); a.lock(); a.asked.length = 0;
  a.peer.address = '100.101.1.2';
  assert.match((await a.phone.unlock()).why, /same network/); assert.deepStrictEqual(a.asked, []);
  a.peer.address = '192.168.1.20'; assert.strictEqual((await a.phone.unlock()).ok, true);
});

test('the prompt cancelled, or the phone says no: nothing is kept, on either side', {}, async (a) => {
  await a.start(); await a.u.call('on', true); await a.u.call('phones', true); await until('connected', () => a.svc.connected); a.connect();
  a.cancel = true; assert.strictEqual((await a.u.call('add', a.phone.id)).error, 'cancelled'); await sleep(50);
  assert.deepStrictEqual([a.phone.key, a.keys], ['', []]);
  a.phone.yes = false; assert.match((await a.u.call('add', a.phone.id)).error, /Not confirmed/);
  assert.strictEqual(a.prompts.length, 1);
});
test('the administrator’s yes is for that phone only: another asked for meanwhile isn’t added by it', {}, async (a) => {
  await a.start(); await a.u.call('on', true); await a.u.call('phones', true); await until('connected', () => a.svc.connected); a.connect();
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  a.beforeApprove = () => a.svc.request('unlockEnroll', { key: 'another-phone', kind: 'fingerprint', pub: other, name: 'x' });
  assert.match((await a.u.call('add', a.phone.id)).error, /nothing waits/); assert.deepStrictEqual(a.keys, []);
});
test('what an app may ask to add: phones’ keys, written as one line', {}, async (a) => {
  await a.ready();
  const pub = a.phone.pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), good = { key: 'good-key-1', kind: 'fingerprint', pub, name: 'x' };
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  for (const bad of [{ key: 'a b' }, { key: '../../etc/x' }, { key: 'good-key-1\nevil-key-1' }, { kind: 'mac' }, { kind: 'x y' }, { pub: '' }, { pub: pub + '\n' }, { pub: rsa }]) await assert.rejects(a.svc.request('unlockEnroll', { ...good, ...bad }), /isn’t one/);
  const { code } = await a.svc.request('unlockEnroll', { ...good, uid: 0, name: 'a\nevil-key-1 fingerprint 1 ' + pub });
  await a.setup.approve(code);
  await assert.rejects(a.setup.approve(code), /nothing waits/); // once
  assert.deepStrictEqual(a.keys.map((k) => k.id), [a.phone.key, 'good-key-1']);
  // A code is worth nothing on the app's own socket.
  const again = await a.svc.request('unlockEnroll', { ...good, key: 'good-key-2' });
  await assert.rejects(a.svc.request('approve', { code: again.code }), /unknown/);
  for (let i = 2; i < 10; i++) await a.setup.approve((await a.svc.request('unlockEnroll', { ...good, key: 'good-key-' + i })).code);
  await assert.rejects(a.setup.approve((await a.svc.request('unlockEnroll', { ...good, key: 'good-key-x' })).code), /10 phones/);
  assert.strictEqual(a.keys.length, 10);
});
test('the number of a deleted account, given to this one: that person’s phones aren’t shown, and go with the first add', {}, async (a) => {
  const old = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  fs.writeFileSync(a.keyFile, `account ANOTHER\nold-key-1 fingerprint 1 ${old} Old phone\n`, { mode: 0o600 });
  await a.ready();
  assert.deepStrictEqual(a.keys.map((k) => k.id), [a.phone.key]);
  assert.match(fs.readFileSync(a.keyFile, 'utf8'), /^account TEST-ACCOUNT\n/);
});
test('remove a phone: it forgets its key, and its old key opens nothing', {}, async (a) => {
  await a.ready(); const old = a.phone.key;
  a.cancel = true; assert.strictEqual((await a.u.call('drop', old)).error, 'cancelled'); assert.strictEqual(a.phone.key, old);
  a.cancel = false; const s = await a.u.call('drop', old); assert.strictEqual(s.error, ''); await sleep(50);
  assert.deepStrictEqual([a.phone.key, a.keys, s.keys, fs.existsSync(a.keyFile)], ['', [], [], false]);
  a.lock(); a.phone.key = old; a.asked.length = 0;
  assert.strictEqual((await a.phone.unlock()).ok, false);
  await assert.rejects(a.svc.request('unlockChallenge', { key: old }), /isn’t set up/);
  assert.deepStrictEqual(a.asked, []);
});
test('turned off again: the service is let go, the phone hears it', {}, async (a) => {
  await a.ready(); a.lock(); await a.u.call('on', false); await sleep(200);
  assert.ok(!a.svc.connected && a.phone.state.on === false);
  assert.strictEqual((await a.phone.unlock()).ok, false);
});

test('the service starts again: connected by itself, the phone still works', {}, async (a) => {
  await a.ready(); await a.kill(); await until('gone', () => !a.svc.connected);
  await until('the phone hears it', () => a.phone.state.on === false);
  a.lock(); assert.strictEqual((await a.phone.unlock()).ok, false);
  await a.start(); await until('back', () => a.svc.connected); await until('the phone hears it', () => a.phone.state.on === true);
  assert.strictEqual((await a.phone.unlock()).ok, true);
});
test('the service ends between the yes and the attempt: said so, still locked', { press: async (a) => { await a.kill(); return {}; } }, async (a) => {
  await a.ready(); a.lock(); const r = await a.phone.unlock(); assert.strictEqual(r.ok, false); assert.ok(a.locked);
});

test('no Accessibility: the person presses the keys, and it opens', { press: async () => { throw new Error('Accessibility'); } }, async (a) => {
  await a.ready(); a.lock(); setTimeout(() => a.attempt(), 1200);
  assert.strictEqual((await a.phone.unlock()).ok, true);
  assert.strictEqual(a.asked.filter((c) => c === 'unlockPress').length, 1);
});
test('no Accessibility and nobody there: the phone is told, not “unlocked”', { press: async () => { throw new Error('Accessibility'); } }, async (a) => {
  await a.ready(); a.lock(); const r = await a.phone.unlock();
  assert.strictEqual(r.ok, false); assert.match(r.why, /Accessibility/); assert.ok(a.locked);
  assert.match(a.u.state().failed, /Accessibility/); // the page says: not working, use your password
});
test('the first keys come to nothing: once more, never a third time', { press: async () => ({ pressed: true }) }, async (a) => {
  await a.ready(); a.lock(); assert.strictEqual((await a.phone.unlock()).ok, false);
  assert.strictEqual(a.asked.filter((c) => c === 'unlockPress').length, 2);
});
test('an attempt used the yes but the Mac stays locked: no more keys, each would be a wrong password', { press: async (a) => { await a.attempt(); a.lock(); return {}; } }, async (a) => {
  await a.ready(); a.lock(); assert.strictEqual((await a.phone.unlock()).ok, false);
  assert.strictEqual(a.asked.filter((c) => c === 'unlockPress').length, 1);
});

test('a socket that isn’t where only root could put it is not believed', {}, async (a) => {
  await a.start();
  const s = new UnlockSvc({ sock: a.top + '/run/app.sock', owner: me.uid + 1, retry: 50 }); s.start(); await sleep(200); assert.ok(!s.connected && !s.sock); s.stop();
  fs.chmodSync(a.top + '/run', 0o777);
  const t = new UnlockSvc({ sock: a.top + '/run/app.sock', owner: me.uid, retry: 50 }); t.start(); await sleep(200); assert.ok(!t.connected); t.stop();
});

(async () => {
  execFileSync('clang', ['-Wno-nonnull', '-framework', 'Security', path.join(__dirname, 'host.m'), '-o', OUT + '/host']);
  const log = console.log; let bad = 0;
  const only = process.argv[2];
  const list = tests.filter(([n]) => !only || n.includes(only));
  for (const [name, fn] of list) {
    const said = []; console.log = (...x) => said.push(x.join(' '));
    try { await fn(); log('ok    ' + name); } catch (e) { bad += 1; log('FAIL  ' + name + '\n' + (e.stack || e) + '\n' + said.join('\n')); }
  }
  log(`${list.length - bad} of ${list.length} passed`);
  process.exit(bad ? 1 : 0);
})();
