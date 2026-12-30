// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac unlock service and add-on (docs/mac-unlock.md) without a lock screen: the test build, run as you, in a
// temporary folder. It installs nothing and touches no rule, group or lock screen of this Mac.
// `unlockAttempt` is a MODEL of how macOS goes through the rule, written from Apple's published source
// (Security/OSX/authd/engine.m). It is checked against what real Macs did (the "as seen on real Macs" test), but
// only test/ci.sh on a real lock screen proves the lock screen.
// Run: ./build.sh test && node test/unit.js
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');
const U = require('../../../shared/fullkvm/unlock.js');
const S = require('./signer.js');

const OUT = path.join(__dirname, '..', '..', '.build', 'unlock-test');
const BIN = path.join(OUT, 'twindesk-unlockd');
const me = os.userInfo();
const RIGHT = 'system.login.screensaver', ENTRY = 'org.twindesk.unlock';
const APPLE = { class: 'rule', comment: 'Apple’s', rule: ['use-login-window-ui'], version: 1 };
const OTHER = { class: 'rule', comment: 'Apple’s', 'k-of-n': 1, rule: ['com.example.other.app', 'use-login-window-ui'], version: 1 };
const HEAD = 'account TEST-ACCOUNT\n'; // whose the key file is (Keys.swift)
const { sleep } = S;

const plist = (f) => JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', f]));
const writePlist = (f, o) => { fs.writeFileSync(f, JSON.stringify(o)); execFileSync('plutil', ['-convert', 'xml1', f]); };
const plain = ({ modified, created, ...r }) => r;
async function until(what, fn, ms = 5000) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) assert.fail('waited too long: ' + what); await sleep(20); } }

// A Mac in a folder.
class Mac {
  constructor(rule = APPLE, env = {}) {
    this.top = fs.mkdtempSync('/tmp/tdu-');
    fs.mkdirSync(this.top + '/db'); fs.mkdirSync(this.top + '/base/keys', { recursive: true, mode: 0o755 }); fs.mkdirSync(this.top + '/run', { mode: 0o755 });
    this.setRule(rule);
    fs.writeFileSync(this.top + '/locked', '');
    fs.cpSync(OUT + '/TwinDeskUnlock.bundle', this.bundle, { recursive: true });
    this.phone = S.newKey();
    this.keys(HEAD + S.line(this.phone) + '\n');
    this.env = { PATH: process.env.PATH, TD_ROOT: this.top, TD_RUN: this.top + '/run', ...env };
    this.log = '';
  }
  get bundle() { return this.top + '/TwinDeskUnlock.bundle'; }
  get sock() { return this.top + '/run/app.sock'; }
  get entryIn() { return this.rule().rule.includes(ENTRY); }
  get member() { return fs.existsSync(this.top + '/member'); }
  keys(text, mode = 0o600) { fs.writeFileSync(`${this.top}/base/keys/${me.uid}.keys`, text); fs.chmodSync(`${this.top}/base/keys/${me.uid}.keys`, mode); }
  rule(name = RIGHT) { return plain(plist(`${this.top}/db/${name}.plist`)); }
  setRule(r, name = RIGHT) { writePlist(`${this.top}/db/${name}.plist`, r); }
  has(name) { return fs.existsSync(`${this.top}/db/${name}.plist`); }
  async start() {
    this.proc = spawn(BIN, [], { env: this.env, stdio: ['ignore', 'ignore', 'pipe'] });
    this.log = '';
    this.proc.stderr.on('data', (d) => { this.log += d; });
    await until('the service starts', () => /^started$/m.test(this.log));
    return this;
  }
  async kill(sig = 'SIGKILL') { const p = this.proc; if (!p || p.exitCode !== null || p.signalCode) return; const gone = new Promise((r) => p.on('exit', r)); p.kill(sig); await gone; }
  async yes(o = {}) { const c = await S.connect(this.sock); try { return await S.yes(c, (o.phone || this.phone).privateKey, o); } finally { c.end(); } }
  addOn() { const r = spawnSync(OUT + '/host', [this.bundle], { env: this.env, encoding: 'utf8' }); const [a, ms] = (r.stdout || 'crashed 0').trim().split(' '); return { says: a, ms: Number(ms) }; }

  // One attempt at the lock screen, with a wrong password: 'opened' or 'locked'. The model.
  unlockAttempt({ typed = me.uid, password = false, damaged = false } = {}) {
    const creds = [];
    const satisfies = (uid, r) => uid === 0 || (r['session-owner'] && uid === me.uid) || (r.group === 'admin' && uid === me.uid) || (r.group === '_twindesk_unlock' && uid === me.uid && this.member);
    const mechanisms = (list) => {
      for (const m of list) {
        if (m.startsWith('builtin:entitled')) return 'no'; // loginwindow has no entitlement for this right
        if (!fs.existsSync(this.bundle)) continue; // a missing add-on counts as a yes
        if (damaged) return 'abort';
        if (this.addOn().says !== 'allow') return 'no';
      }
      return 'yes';
    };
    const run = (name) => {
      const r = name === 'use-login-window-ui' ? { class: 'user', 'session-owner': true, group: 'admin' } : name === 'com.example.other.app' ? { class: 'deny' } : this.rule(name);
      if (r.class === 'deny') return 'no';
      if (r.class === 'rule') {
        const need = r['k-of-n'] || r.rule.length;
        let got = 0, last = 'no';
        for (const n of r.rule) { last = run(n); if (last === 'abort') return last; if (last === 'yes' && ++got === need) return 'yes'; }
        return last === 'yes' && got < need ? 'no' : last;
      }
      if (r.class === 'evaluate-mechanisms') { const a = mechanisms(r.mechanisms); if (a === 'yes') creds.push(typed); return a; } // the typed name becomes a credential, unchecked
      if (r['authenticate-user'] === false) return satisfies(me.uid, r) ? 'yes' : 'no';
      if (creds.some((u) => satisfies(u, r))) return 'yes';
      if (r.mechanisms) { const a = mechanisms(r.mechanisms); if (a !== 'yes') return a; if (!satisfies(typed, r)) return 'no'; creds.push(typed); return 'yes'; }
      return password ? 'yes' : 'no';
    };
    return run(RIGHT) === 'yes' ? 'opened' : 'locked';
  }
  async end() { await this.kill(); fs.rmSync(this.top, { recursive: true, force: true }); }
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const withMac = (rule, env, fn) => async () => { const m = new Mac(rule, env); try { await m.start(); await fn(m); } finally { await m.end(); } };

// ---- the check: this copy against the owner's ----
test('the same answers as shared/fullkvm/unlock.js', () => {
  const k = S.newKey(), other = S.newKey();
  const pub = k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const j = k.publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]).toString('base64');
  const p384 = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
  const n = crypto.randomBytes(32).toString('base64url'), n2 = crypto.randomBytes(32).toString('base64url');
  const good = S.sign(k.privateKey, 'alice', n);
  const flipped = Buffer.from(good, 'base64'); flipped[20] ^= 1;
  const cases = [[pub, 'alice', n, good, true], [raw, 'alice', n, good, true], [pub, 'bob', n, good, false], [pub, 'alice', n2, good, false],
    [pub, 'alice', n, S.sign(other.privateKey, 'alice', n), false], [other.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), 'alice', n, good, false],
    [pub, 'alice', n, flipped.toString('base64'), false], [pub, 'alice', n, 'AAAA', false], [pub, 'alice', n, '', false], ['', 'alice', n, good, false],
    [p384.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), 'alice', n, S.sign(p384.privateKey, 'alice', n), false]];
  for (const [p, u, c, s, want] of cases) {
    assert.strictEqual(U.verify(p, u, c, s), want);
    assert.strictEqual(execFileSync(BIN, ['--verify', p, u, c, s], { encoding: 'utf8' }).trim(), String(want));
  }
});

// ---- the rule ----
test('this Mac’s real groups, only read: an empty one reads as empty, a full one doesn’t', () => {
  const d = fs.mkdtempSync('/tmp/tdu-');
  try {
    fs.writeFileSync(d + '/main.swift', 'for n in CommandLine.arguments.dropFirst() { print(LocalGroup.record(n).map { LocalGroup.members($0).map { "\\($0.map { $0.count })" } ?? "unread" } ?? "none") }\n');
    execFileSync('swiftc', ['-swift-version', '5', '-o', d + '/groups', d + '/main.swift', path.join(__dirname, '..', 'service', 'Group.swift')], { stdio: 'pipe' });
    const [empty, full, none] = execFileSync(d + '/groups', ['nogroup', '_www', '_twindesk_none'], { encoding: 'utf8' }).trim().split('\n');
    assert.strictEqual(empty, '[0, 0]');
    assert.ok(/^\[[1-9]\d*, [1-9]\d*\]$/.test(full), full);
    assert.strictEqual(none, 'none');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
test('the rule: in and out again is identical, others’ entries stay, unknown shapes are left alone', () => {
  const ask = (list) => JSON.parse(execFileSync(BIN, ['--rules'], { input: JSON.stringify(list), encoding: 'utf8' }));
  for (const r of [APPLE, OTHER, { ...APPLE, 'k-of-n': 1 }]) {
    const [{ added }] = ask([{ rule: r }]);
    assert.deepStrictEqual(added, { ...r, 'k-of-n': 1, rule: [ENTRY, ...r.rule] });
    assert.deepStrictEqual(ask([{ rule: added, before: r }])[0].removed, r);
  }
  const strange = [{ ...APPLE, class: 'allow' }, { ...APPLE, rule: ['authenticate-session-owner'] }, { ...OTHER, 'k-of-n': 2 }, { ...APPLE, 'k-of-n': 2 },
    { class: 'rule', rule: ['a', 'use-login-window-ui'] }, { ...APPLE, rule: [] }, { ...APPLE, mystery: 1 }, { class: 'evaluate-mechanisms', mechanisms: ['x:y'] }, {}];
  for (const { added, removed } of ask(strange.map((rule) => ({ rule })))) assert.ok(added === null && removed === null);
  // Someone else changed it while ours was in: only ours goes.
  const [a] = ask([{ rule: { ...OTHER, rule: ['new.app', ENTRY, ...OTHER.rule] }, before: OTHER }]);
  assert.deepStrictEqual(a.removed, { ...OTHER, rule: ['new.app', ...OTHER.rule] });
  // Never an empty rule.
  assert.deepStrictEqual(ask([{ rule: { class: 'rule', 'k-of-n': 1, rule: [ENTRY] } }])[0].removed.rule, ['use-login-window-ui']);
});

// ---- the model against the trial's real lock screens (macOS 15.8.3, 26.7.3 and 27.0.1) ----
test('the model, as seen on real Macs: the trial’s plain entry opens with the file missing', async () => {
  const m = new Mac({ ...APPLE, 'k-of-n': 1, rule: ['plain', 'use-login-window-ui'] });
  try {
    m.setRule({ class: 'evaluate-mechanisms', mechanisms: ['TwinDeskUnlock:allow'], shared: true, tries: 1 }, 'plain');
    assert.strictEqual(m.unlockAttempt(), 'locked', 'the add-on says no');
    fs.rmSync(m.bundle, { recursive: true });
    assert.strictEqual(m.unlockAttempt(), 'opened', 'the hole');
    // Layouts that look safe and aren't.
    m.setRule({ class: 'user', mechanisms: ['TwinDeskUnlock:ask'], 'session-owner': true }, 'plain');
    assert.strictEqual(m.unlockAttempt(), 'opened', 'needing a user: the typed name is one already');
    m.setRule({ class: 'evaluate-mechanisms', mechanisms: ['TwinDeskUnlock:ask'] }, 'plain-ask');
    m.setRule({ class: 'user', group: '_twindesk_unlock', 'authenticate-user': false }, 'plain-member');
    m.setRule({ class: 'rule', 'k-of-n': 2, rule: ['plain-ask', 'plain-member'] }, 'plain');
    assert.strictEqual(m.unlockAttempt(), 'opened', 'both needed: the missing add-on leaves a credential the password rule takes');
    m.setRule(APPLE);
    assert.strictEqual(m.unlockAttempt(), 'locked', 'control: Apple’s own rule');
    assert.strictEqual(m.unlockAttempt({ password: true }), 'opened', 'control: the right password');
  } finally { await m.end(); }
});

// ---- a good yes, once ----
for (const [name, rule] of [['Apple’s rule', APPLE], ['another app’s entry', OTHER]]) {
  test('a good yes opens once, and the rule is identical after: ' + name, withMac(rule, { TD_OPEN: '700' }, async (m) => {
    assert.strictEqual(m.unlockAttempt(), 'locked', 'before the yes');
    assert.ok(!m.entryIn);
    assert.deepStrictEqual((({ ok, how }) => ({ ok, how }))(await m.yes()), { ok: true, how: 'next' });
    assert.ok(m.entryIn);
    assert.ok(!m.member, 'nobody in the group until the add-on asks');
    assert.strictEqual(m.unlockAttempt(), 'opened');
    assert.strictEqual(m.addOn().says, 'deny', 'a second ask gets a no');
    await until('the entry is out', () => !m.entryIn && !m.member, 2500);
    assert.deepStrictEqual(m.rule(), rule);
    assert.strictEqual(m.unlockAttempt(), 'locked', 'after it');
  }));
}
test('a yes nobody uses is over after its time', withMac(OTHER, { TD_HOLD: '500' }, async (m) => {
  assert.ok((await m.yes()).ok);
  await until('the entry is out', () => !m.entryIn, 2000);
  assert.strictEqual(m.addOn().says, 'deny');
  assert.strictEqual(m.unlockAttempt(), 'locked');
  assert.deepStrictEqual(m.rule(), OTHER);
}));

// ---- what must not open it ----
const refused = (m, r, why) => { assert.strictEqual(r.ok, false); assert.strictEqual(r.error, why); assert.ok(!m.entryIn); assert.strictEqual(m.unlockAttempt(), 'locked'); };
test('no approval: the add-on says no at once', withMac(APPLE, {}, async (m) => { const a = m.addOn(); assert.strictEqual(a.says, 'deny'); assert.ok(a.ms < 500, a.ms + ' ms'); }));
test('a wrong key', withMac(APPLE, {}, async (m) => { refused(m, await m.yes({ phone: S.newKey() }), 'not verified'); assert.ok((await m.yes()).ok, 'control: the right one'); }));
test('a key that isn’t in the list', withMac(APPLE, {}, async (m) => refused(m, await m.yes({ key: 'another-phone' }), 'this phone isn’t set up to unlock this computer')));
test('the same yes again', withMac(APPLE, { TD_OPEN: '100' }, async (m) => {
  const c = await S.connect(m.sock);
  const r = await S.yes(c, m.phone.privateKey);
  assert.ok(r.ok);
  assert.strictEqual(m.unlockAttempt(), 'opened');
  await until('the entry is out', () => !m.entryIn);
  refused(m, await c.ask(r.sent), 'expired');
  c.end();
}));
test('a yes older than its code', withMac(APPLE, { TD_CODE: '300' }, async (m) => { refused(m, await m.yes({ wait: 500 }), 'expired'); assert.ok((await m.yes()).ok, 'control: in time'); }));
test('a code of before the service restarted', withMac(APPLE, {}, async (m) => {
  const c = await S.connect(m.sock);
  const ch = await c.ask({ cmd: 'unlockChallenge', key: 'standin-phone-1' });
  c.end(); await m.kill(); await m.start();
  const c2 = await S.connect(m.sock);
  refused(m, await c2.ask({ cmd: 'unlockSign', key: 'standin-phone-1', nonce: ch.nonce, sig: S.sign(m.phone.privateKey, me.username, ch.nonce) }), 'expired');
  c2.end();
}));
test('five wrong ones lock it, the right one too, until the time is over', withMac(APPLE, { TD_FAIL: '1500' }, async (m) => {
  const c = await S.connect(m.sock);
  const early = await c.ask({ cmd: 'unlockChallenge', key: 'standin-phone-1' }); // a code from before
  for (let i = 0; i < 5; i++) refused(m, await m.yes({ phone: S.newKey() }), 'not verified');
  refused(m, await m.yes(), 'Too many tries: wait 15 minutes');
  refused(m, await c.ask({ cmd: 'unlockSign', key: 'standin-phone-1', nonce: early.nonce, sig: S.sign(m.phone.privateKey, me.username, early.nonce) }), 'Too many tries: wait 15 minutes');
  c.end();
  await sleep(1600);
  assert.ok((await m.yes()).ok, 'control: after the time');
}));
test('the screen isn’t locked', withMac(APPLE, {}, async (m) => { fs.unlinkSync(m.top + '/locked'); const r = await m.yes(); assert.strictEqual(r.error, 'not locked'); assert.ok(!m.entryIn); }));
test('a key file others can write, or that is a link, isn’t used', withMac(APPLE, {}, async (m) => {
  const f = `${m.top}/base/keys/${me.uid}.keys`;
  fs.chmodSync(f, 0o666);
  refused(m, await m.yes(), 'this phone isn’t set up to unlock this computer');
  fs.chmodSync(f, 0o600); fs.renameSync(f, m.top + '/elsewhere'); fs.symlinkSync(m.top + '/elsewhere', f);
  refused(m, await m.yes(), 'this phone isn’t set up to unlock this computer');
  fs.unlinkSync(f); fs.renameSync(m.top + '/elsewhere', f);
  assert.ok((await m.yes()).ok, 'control');
}));

test('a key file of another account, or of none, isn’t used: macOS gives a deleted account’s number away again', withMac(APPLE, {}, async (m) => {
  m.keys('account ANOTHER\n' + S.line(m.phone) + '\n');
  refused(m, await m.yes(), 'this phone isn’t set up to unlock this computer');
  m.keys(S.line(m.phone) + '\n');
  refused(m, await m.yes(), 'this phone isn’t set up to unlock this computer');
  m.keys(HEAD + S.line(m.phone) + '\n');
  assert.ok((await m.yes()).ok, 'control');
}));

// ---- things break ----
const broken = (name, breakIt, { opens = 'locked' } = {}) => test(name, withMac(OTHER, { TD_HOLD: '1200', TD_OPEN: '200' }, async (m) => {
  assert.ok((await m.yes()).ok); assert.ok(m.entryIn);
  await breakIt(m);
  assert.ok(m.entryIn, 'the entry is still in, or this shows nothing');
  assert.strictEqual(m.unlockAttempt(), opens);
  assert.strictEqual(m.unlockAttempt({ typed: 0 }), 'locked', 'with "root" typed');
  await until('the entry is out', () => !m.entryIn && !m.member, 6000);
  assert.deepStrictEqual(m.rule(), OTHER);
  assert.strictEqual(m.unlockAttempt(), 'locked');
}));
const removeFile = (m) => fs.rmSync(m.bundle, { recursive: true });
broken('the add-on’s file goes missing while the entry is in', removeFile);
broken('the service is killed while the entry is in: the guard takes it out', (m) => m.kill());
broken('both: killed and missing', async (m) => { await m.kill(); removeFile(m); });
test('the add-on’s file is damaged while the entry is in: out at once, and the file put aside', withMac(OTHER, { TD_HOLD: '60000' }, async (m) => {
  assert.ok((await m.yes()).ok);
  fs.writeFileSync(m.bundle + '/damaged', '');
  assert.strictEqual(m.unlockAttempt({ damaged: true }), 'locked');
  await until('the entry is out', () => !m.entryIn && !fs.existsSync(m.bundle), 2500);
  assert.deepStrictEqual(m.rule(), OTHER);
}));
test('the file is damaged, but macOS still runs a good copy it loaded before: no yes for it', withMac(OTHER, { TD_HOLD: '60000' }, async (m) => {
  assert.ok((await m.yes()).ok);
  fs.writeFileSync(m.bundle + '/damaged', ''); // the test build only looks at this mark: the add-on itself still runs
  assert.strictEqual(m.addOn().says, 'deny');
  assert.ok(!m.member);
  await until('the entry is out', () => !m.entryIn, 2500);
  assert.deepStrictEqual(m.rule(), OTHER);
}));
test('unlocked another way: the yes isn’t kept for the next lock', withMac(OTHER, { TD_HOLD: '60000' }, async (m) => {
  assert.ok((await m.yes()).ok);
  fs.unlinkSync(m.top + '/locked');
  await until('the entry is out', () => !m.entryIn, 1000);
  fs.writeFileSync(m.top + '/locked', '');
  assert.strictEqual(m.unlockAttempt(), 'locked');
}));
test('root on the screen, or a full disk: the entry never goes in', withMac(APPLE, {}, async (m) => {
  for (const f of ['root-session', 'full']) { fs.writeFileSync(m.top + '/' + f, ''); refused(m, await m.yes(), 'this Mac can’t be unlocked this way now'); fs.unlinkSync(m.top + '/' + f); }
  assert.ok((await m.yes()).ok, 'control');
}));
test('the entry can’t be taken out: it opens nothing, and is tried again', withMac(OTHER, { TD_OPEN: '200' }, async (m) => {
  assert.ok((await m.yes()).ok);
  assert.strictEqual(m.addOn().says, 'allow');
  fs.writeFileSync(m.top + '/fail-write', '');
  await until('the group is empty', () => !m.member);
  assert.ok(m.entryIn);
  removeFile(m);
  assert.strictEqual(m.unlockAttempt(), 'locked');
  fs.unlinkSync(m.top + '/fail-write');
  await until('the entry is out', () => !m.entryIn, 2500);
  assert.deepStrictEqual(m.rule(), OTHER);
}));
test('killed right after the add-on asked: the guard empties the group too', withMac(APPLE, { TD_HOLD: '2000', TD_OPEN: '300' }, async (m) => {
  assert.ok((await m.yes()).ok);
  assert.strictEqual(m.addOn().says, 'allow');
  await m.kill();
  assert.ok(m.member && m.entryIn, 'left over');
  await until('all out', () => !m.member && !m.entryIn, 4000);
  assert.deepStrictEqual(m.rule(), APPLE);
}));
test('killed, then started again: cleared before anyone can ask', withMac(OTHER, { TD_HOLD: '60000' }, async (m) => {
  assert.ok((await m.yes()).ok);
  assert.strictEqual(m.addOn().says, 'allow');
  await m.kill();
  assert.ok(m.member && m.entryIn);
  await m.start();
  assert.ok(!m.member && !m.entryIn);
  assert.deepStrictEqual(m.rule(), OTHER);
}));
test('stopped properly: nothing is left', withMac(OTHER, {}, async (m) => { assert.ok((await m.yes()).ok); await m.kill('SIGTERM'); assert.ok(!m.entryIn && !m.member); assert.deepStrictEqual(m.rule(), OTHER); }));
test('the add-on missing before the yes: the entry never goes in', withMac(APPLE, {}, async (m) => { removeFile(m); refused(m, await m.yes(), 'this Mac can’t be unlocked this way now'); }));
test('a rule of a shape we don’t know is never touched', withMac({ ...APPLE, rule: ['authenticate-session-owner-or-admin'] }, {}, async (m) => {
  const f = `${m.top}/db/${RIGHT}.plist`, before = fs.readFileSync(f);
  assert.strictEqual((await m.yes()).ok, false);
  assert.ok(before.equals(fs.readFileSync(f)));
}));
test('a helper rule another program made first is replaced, or nothing goes in', withMac(APPLE, {}, async (m) => {
  m.setRule({ class: 'allow' }, ENTRY + '.member');
  assert.ok((await m.yes()).ok);
  assert.strictEqual(m.rule(ENTRY + '.member').class, 'user');
}));
test('the database can’t be written, or the group can’t: no unlock', withMac(APPLE, { TD_OPEN: '100' }, async (m) => {
  fs.writeFileSync(m.top + '/fail-write', '');
  refused(m, await m.yes(), 'this Mac can’t be unlocked this way now');
  fs.unlinkSync(m.top + '/fail-write'); fs.writeFileSync(m.top + '/fail-group', '');
  await sleep(700);
  assert.ok((await m.yes()).ok);
  assert.strictEqual(m.unlockAttempt(), 'locked');
  await until('the entry is out', () => !m.entryIn);
}));
test('an entry left behind by someone’s old copy of the rule is found', withMac(OTHER, { TD_SWEEP: '300' }, async (m) => {
  m.setRule({ ...OTHER, rule: [ENTRY, ...OTHER.rule] });
  await until('the entry is out', () => !m.entryIn);
  assert.deepStrictEqual(m.rule(), OTHER);
}));
test('two yeses close together: the second waits its turn', withMac(APPLE, { TD_HOLD: '400' }, async (m) => {
  assert.ok((await m.yes()).ok);
  assert.strictEqual((await m.yes()).error, 'busy');
  await until('the entry is out', () => !m.entryIn);
  assert.ok((await m.yes()).ok);
}));

// ---- the add-on and who answers it ----
test('the add-on gives up in time, and believes only its service', async () => {
  const m = new Mac();
  const fake = (mode, reply) => new Promise((r) => { const s = net.createServer((c) => { s.open.add(c); c.on('error', () => {}); c.resume(); if (reply) c.write(reply); }); s.open = new Set(); s.listen(m.top + '/run/ask.sock', () => { fs.chmodSync(m.top + '/run/ask.sock', mode); r(s); }); });
  const away = (s) => new Promise((r) => { s.close(r); s.open.forEach((c) => c.destroy()); });
  // In a process of its own: spawnSync would stop this one's fake service from answering.
  const run = () => new Promise((r) => { const p = spawn(OUT + '/host', [m.bundle], { env: m.env }); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('close', () => { const [says, ms] = o.trim().split(' '); r({ says, ms: Number(ms) }); }); });
  try {
    let a = await run();
    assert.ok(a.says === 'deny' && a.ms < 200, 'no service');
    let s = await fake(0o600, '{"ok":true}\n');
    assert.strictEqual((await run()).says, 'allow', 'control'); await away(s);
    s = await fake(0o600, null); a = await run(); await away(s);
    assert.ok(a.says === 'deny' && a.ms >= 2300 && a.ms < 3000, 'silent service: ' + a.ms + ' ms');
    for (const reply of ['{"ok":false}\n', '{"ok":"true"}\n', 'garbage and more garbage\n', '{"ok":true', '\0'.repeat(500)]) { s = await fake(0o600, reply); assert.strictEqual((await run()).says, 'deny', reply); await away(s); }
    s = await fake(0o666, '{"ok":true}\n'); assert.strictEqual((await run()).says, 'deny', 'a socket others may open'); await away(s);
    s = await fake(0o600, '{"ok":true}\n'); fs.chmodSync(m.top + '/run', 0o777); assert.strictEqual((await run()).says, 'deny', 'a folder others may write'); await away(s);
  } finally { await m.end(); }
});
test('rubbish on the app’s socket: the service goes on', withMac(APPLE, {}, async (m) => {
  for (const junk of ['\n\n{}\n', '[1,2]\n', '{"cmd":"take"}\n', 'x'.repeat(100000), '{"cmd":"unlockSign","nonce":5,"sig":{},"key":[]}\n', '\0\xff\n']) {
    await new Promise((r) => { const s = net.connect(m.sock, () => s.write(junk)); s.on('error', r); s.on('close', r); setTimeout(() => s.destroy(), 100); });
  }
  const many = []; for (let i = 0; i < 40; i++) many.push(net.connect(m.sock).on('error', () => {}));
  await sleep(200);
  assert.strictEqual(m.addOn().says, 'deny', 'the add-on still gets an answer');
  many[0].write('{"cmd":"unlockInfo"}\n'.repeat(150));
  assert.ok(m.addOn().ms < 500, 'nor does a flood keep it waiting');
  many.forEach((s) => s.destroy()); await sleep(100);
  assert.ok((await m.yes()).ok);
}));

// The tests don't depend on each other (each has its own folder), so four processes share them.
const PARTS = 4;
async function part(i) {
  const mine = tests.filter((_, n) => n % PARTS === i);
  let ran = 0, bad = 0;
  process.on('exit', () => { if (ran !== mine.length) { console.log(`FAIL  stopped early, in: ${mine[ran][0]}`); process.exitCode = 1; } });
  for (const [name, fn] of mine) {
    try { await Promise.race([fn(), sleep(20000).then(() => assert.fail('took more than 20 s'))]); console.log('ok    ' + name); } catch (e) { bad++; console.log('FAIL  ' + name + '\n      ' + (e.stack || String(e)).split('\n').slice(0, 12).join('\n      ')); }
    ran++;
  }
  process.exit(bad ? 1 : 0); // a failed test may have left something open
}
async function all() {
  if (process.getuid() === 0) throw new Error('not as root');
  execFileSync('clang', ['-Wno-nonnull', '-framework', 'Security', path.join(__dirname, 'host.m'), '-o', OUT + '/host']);
  process.exitCode = 1; // until every part has answered
  let out = '';
  const codes = await Promise.all([...Array(PARTS).keys()].map((i) => new Promise((r) => {
    const p = spawn(process.execPath, [__filename, String(i)], { stdio: ['ignore', 'pipe', 'inherit'] });
    p.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    p.on('close', r);
  })));
  const passed = (out.match(/^ok /gm) || []).length;
  console.log(`${passed} of ${tests.length} passed`);
  process.exitCode = passed === tests.length && codes.every((c) => c === 0) ? 0 : 1;
}
(process.argv[2] ? part(Number(process.argv[2])) : all()).catch((e) => { console.error(e); process.exitCode = 1; });
