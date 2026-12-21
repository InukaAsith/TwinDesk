// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Caps Lock and Num Lock follow the input (shared/capsync.js, #131): the side handing its input over
// sends its Caps Lock and Num Lock; the side getting it turns its own that way, only right after a take
// it accepted or its input coming home; Linux reads the keyboard lights and taps Caps Lock or Num Lock;
// a Mac hands over num: true (its numpad always types digits), no num on the way home, and leaves one it
// gets; the driven computer gets its own Num Lock back afterwards; an older helper changes nothing.
// Run with: node shared/test/capsync.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CapsSync, linuxCaps, linuxLed } = require('../capsync.js');
const P = require('../protocol.js');

const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  // Windows / macOS: through the helper
  const calls = [];
  let on = false;
  const helper = { request: async (cmd, a) => { calls.push([cmd, a]); if ('set' in a) on = a.set; return { ok: true, on }; }, send: () => {} };
  const c = new CapsSync({ helper, platform: 'win' });
  const out = [];
  on = true;
  await c.handOver((m) => out.push(m));
  assert.deepStrictEqual(out, [{ t: P.T.KVM_CAPS, on: true }], 'hands over its Caps Lock');
  on = false;
  c.onPeer({ t: P.T.KVM_CAPS, on: true });
  await tick();
  assert.strictEqual(on, false, 'not expected: ignored (a refused take)');
  c.expect();
  c.onPeer({ t: P.T.KVM_CAPS, on: true });
  await tick();
  assert.strictEqual(on, true, 'expected: turned on');
  on = false;
  c.onPeer({ t: P.T.KVM_CAPS, on: true });
  await tick();
  assert.strictEqual(on, false, 'once per expect');
  c.expect(-1);
  c.onPeer({ t: P.T.KVM_CAPS, on: true });
  await tick();
  assert.strictEqual(on, false, 'too late: ignored');

  // Num Lock: a Windows helper that knows it (Native.Num)
  let caps = false, num = true;
  const wcalls = [];
  const wh = { request: async (cmd, a) => { wcalls.push(a); if ('set' in a) caps = a.set; if ('num' in a) num = a.num; return { ok: true, on: caps, num }; } };
  const w = new CapsSync({ helper: wh, platform: 'win' });
  const wo = [];
  await w.handOver((m) => wo.push(m));
  assert.deepStrictEqual(wo, [{ t: P.T.KVM_CAPS, on: false, num: true }], 'hands over its Num Lock too');
  num = false;
  w.expect();
  w.onPeer({ t: P.T.KVM_CAPS, on: false, num: true });
  await tick();
  assert.strictEqual(num, true, 'Num Lock turned on: the numpad types digits here');
  assert.deepStrictEqual(wcalls[wcalls.length - 1], { set: false, num: true });
  num = false;
  w.expect();
  w.onPeer({ t: P.T.KVM_CAPS, on: true });
  await tick();
  assert.strictEqual(caps, true);
  assert.strictEqual(num, false, 'an older peer (no num): Num Lock left as it is');
  assert.deepStrictEqual(wcalls[wcalls.length - 1], { set: true }, 'no num asked of the helper');
  w.expect();
  w.onPeer({ t: P.T.KVM_CAPS, num: true });
  await tick();
  assert.strictEqual(num, true, 'num alone (a Linux with no Caps Lock light)');
  assert.deepStrictEqual(wcalls[wcalls.length - 1], { num: true });

  // driven, then not any more: its own Num Lock back (a laptop's letters typed digits after a Mac's num: true)
  for (const own of [false, true]) {
    num = own;
    w.taken();
    w.onPeer({ t: P.T.KVM_CAPS, on: false, num: true });
    await tick();
    assert.strictEqual(num, true, 'driven: the driver\'s Num Lock');
    w.taken(); // taken again before it was let go: still the one from before the first
    await tick();
    const back = [];
    w.handOver((x) => back.push(x), true); // home: what it is now goes back first, as _sendHome does
    w.release();
    await tick();
    assert.deepStrictEqual(back, [{ t: P.T.KVM_CAPS, on: false, num: true }], 'home: a Num Lock changed here goes back');
    assert.strictEqual(num, own, 'let go: its own Num Lock back');
  }
  num = true;
  await w.release();
  assert.strictEqual(num, true, 'not driven: nothing to give back');
  num = false;
  w.taken();
  w.release(); // let go before the helper answered
  await tick();
  assert.strictEqual(num, false);

  // a Mac: no Num Lock, its numpad types digits: num: true over there; one it gets is left alone
  const mcalls = [];
  const m = new CapsSync({ helper: { request: async (cmd, a) => { mcalls.push(a); return { ok: true, on: true }; } }, platform: 'mac' });
  const mo = [];
  await m.handOver((x) => mo.push(x));
  assert.deepStrictEqual(mo, [{ t: P.T.KVM_CAPS, on: true, num: true }], 'a Mac hands over num: true');
  mo.length = 0;
  await m.handOver((x) => mo.push(x), true);
  assert.deepStrictEqual(mo, [{ t: P.T.KVM_CAPS, on: true }], 'home from a Mac: no num, the other one\'s stays');
  mcalls.length = 1;
  m.expect();
  m.onPeer({ t: P.T.KVM_CAPS, on: false, num: false });
  await tick();
  assert.deepStrictEqual(mcalls[mcalls.length - 1], { set: false }, 'a Mac sets only Caps Lock');
  m.expect();
  m.onPeer({ t: P.T.KVM_CAPS, num: false });
  await tick();
  assert.strictEqual(mcalls.length, 2, 'num alone: nothing to do on a Mac');

  // an older helper: nothing sent
  const old = new CapsSync({ helper: { request: async () => { throw new Error('unknown command'); } }, platform: 'mac' });
  const none = [];
  await old.handOver((m) => none.push(m));
  assert.deepStrictEqual(none, [], 'older helper: nothing');
  const old2 = new CapsSync({ helper: { request: async () => ({ ok: false, error: 'unknown command' }) }, platform: 'win' });
  await old2.handOver((m) => none.push(m));
  assert.deepStrictEqual(none, [], 'helper says unknown: nothing');

  // Linux: the keyboard light, and a tap to change it
  // (Linux's LED names have ':', which a Windows folder can't: there it is left out)
  if (process.platform !== 'win32') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-leds-'));
    assert.strictEqual(linuxCaps(dir), null, 'no light: unknown');
    fs.mkdirSync(path.join(dir, 'input3::capslock'));
    fs.mkdirSync(path.join(dir, 'input3::numlock'));
    fs.writeFileSync(path.join(dir, 'input3::capslock', 'brightness'), '0\n');
    fs.writeFileSync(path.join(dir, 'input3::numlock', 'brightness'), '1\n');
    assert.strictEqual(linuxCaps(dir), false);
    const sent = [];
    const lx = new CapsSync({ helper: { send: (cmd, a) => sent.push([cmd, a]) }, platform: 'linux', leds: dir });
    const lo = [];
    await lx.handOver((m) => lo.push(m));
    assert.strictEqual(linuxLed('numlock', dir), true);
    assert.deepStrictEqual(lo, [{ t: P.T.KVM_CAPS, on: false, num: true }]);
    lx.expect();
    lx.onPeer({ on: false });
    await tick();
    assert.deepStrictEqual(sent, [], 'the same: no tap');
    lx.expect();
    lx.onPeer({ on: true });
    await tick();
    assert.deepStrictEqual(sent.map(([, a]) => a.ev), [{ t: P.T.K_KEY_DOWN, code: 'CapsLock' }, { t: P.T.K_KEY_UP, code: 'CapsLock' }], 'different: a Caps Lock tap');
    sent.length = 0;
    lx.expect();
    lx.onPeer({ on: false, num: true });
    await tick();
    assert.deepStrictEqual(sent, [], 'Num Lock the same: no tap');
    lx.expect();
    lx.onPeer({ on: false, num: false });
    await tick();
    assert.deepStrictEqual(sent.map(([, a]) => a.ev), [{ t: P.T.K_KEY_DOWN, code: 'NumLock' }, { t: P.T.K_KEY_UP, code: 'NumLock' }], 'different: a Num Lock tap');
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // every kvm.js hands it over and takes it
  const root = path.join(__dirname, '..', '..');
  for (const f of ['windows/kvm.js', 'linux/kvm.js', 'mac/kvm.js', 'windows/mesh/kvm.js', 'linux/mesh/kvm.js', 'mac/mesh/kvm.js']) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    assert.strictEqual((s.match(/caps\.handOver\(/g) || []).length, 2, f + ': on take and on home');
    assert.strictEqual((s.match(/caps\.handOver\(.*, true\);/g) || []).length, 1, f + ': says it is on the way home');
    assert.ok(/KVM_CAPS/.test(s) && /caps\.expect\(\)/.test(s), f + ': takes it');
    if (!f.startsWith('mac/')) assert.ok(/caps\.taken\(\)/.test(s) && /was === 'driven' && mode !== 'driven'\) this\.caps\.release\(\)/.test(s), f + ': gives its own Num Lock back');
  }
  console.log('capsync: ok');
})().catch((e) => { console.error(e); process.exit(1); });
