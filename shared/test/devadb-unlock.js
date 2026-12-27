// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// devadb unlock: the right wake / PIN pad / type / enter sequence; the result by the phone's own word;
// and that a PIN or password reaches the phone's shell as one quoted word, whole or not at all.
'use strict';
const assert = require('assert');
const { viaAdb, lockState, unlock, windowLock } = require('../devadb.js');

// A phone: locked until `pin` is typed. dump: false: one whose dump doesn't say.
// sdk: its Android's API level.
function fake({ pin = '1234', locked = true, secure = true, dump = true, sdk = 28 } = {}) {
  const lines = [];
  let typed = '';
  return { lines, shell: async (_s, line) => {
    lines.push(line);
    if (line.startsWith('dumpsys')) return { code: 0, out: dump ? `      showing=${locked}\r\n      secure=${secure}\r\n        mIsShowing=${locked}\r\n` : '' };
    if (line === 'wm dismiss-keyguard' && !secure) locked = false;
    if (line.startsWith('getprop')) return { code: 0, out: sdk + '\r\n' };
    line = line.replace('input -d 0 ', 'input ');
    if (line.startsWith('input text ')) typed = line.slice(11);
    if (line === 'input keyevent 66' && typed === `'${pin}'`) locked = false;
    return { code: 0, out: '' };
  } };
}
const go = (a, pin) => unlock(a, 'DEV', { pin, quick: true });
const steps = (a) => a.lines.filter((l) => !/^(dumpsys|getprop)/.test(l));
const typedIn = (a) => a.lines.find((l) => l.startsWith('input text '));

(async () => {
  let a = fake();
  assert.deepStrictEqual(await go(a, '1234'), { ok: true });
  assert.deepStrictEqual(steps(a), ['input keyevent 224', 'wm dismiss-keyguard', "input text '1234'", 'input keyevent 66']);

  // An app window's display keeps the keyboard (Android 12 and later): the phone's own screen is touched
  // before the PIN pad comes up, and gets the PIN by name. Older ones as before.
  a = fake({ sdk: 34 });
  assert.deepStrictEqual(await go(a, '1234'), { ok: true });
  assert.deepStrictEqual(steps(a), ['input keyevent 224', 'input -d 0 motionevent DOWN 1 1; input -d 0 motionevent CANCEL 1 1', 'wm dismiss-keyguard', "input -d 0 text '1234'", 'input -d 0 keyevent 66']);

  a = fake({ sdk: 34 });
  assert.deepStrictEqual(await go(a, '9999'), { ok: false, why: 'wrong' });
  assert.strictEqual(steps(a).pop(), 'input -d 0 keyevent 4', 'the PIN pad is closed after a wrong try');

  // Still locked after it: said so, never "unlocked".
  assert.deepStrictEqual(await go(fake(), '9999'), { ok: false, why: 'wrong' });
  assert.deepStrictEqual(await go(fake(), ''), { ok: false, why: 'pin' });

  // A swipe-only phone, one that's open already, and one that doesn't tell.
  a = fake({ secure: false });
  assert.deepStrictEqual(await go(a, ''), { ok: true });
  assert.ok(!typedIn(a));
  a = fake({ locked: false });
  assert.deepStrictEqual(await go(a, '1234'), { ok: true });
  assert.ok(!typedIn(a), 'nothing typed into an open phone');
  assert.deepStrictEqual(await go(fake({ dump: false }), '1234'), { ok: true });

  // One quoted word: nothing breaks out of it, and nothing is left out.
  for (const [pin, word] of [["Pa$$w0rd!; `whoami`", "'Pa$$w0rd!;%s`whoami`'"], ["a'b", "'a'\\''b'"], ['12; $(reboot)', "'12;%s$(reboot)'"]]) {
    a = fake();
    await go(a, pin);
    assert.strictEqual(typedIn(a), 'input text ' + word);
  }
  for (const pin of ['ünicode', 'a\nb', '9'.repeat(65), 'a%sb']) {
    a = fake();
    assert.deepStrictEqual(await go(a, pin), { ok: false, why: 'chars' });
    assert.strictEqual(a.lines.length, 0, 'refused before the phone is touched');
  }

  assert.deepStrictEqual(await lockState(fake(), 'DEV'), { locked: true, secure: true });
  assert.strictEqual(await lockState(fake({ dump: false }), 'DEV'), null);

  // A phone window's messages.
  const said = await new Promise((r) => assert.strictEqual(windowLock({ adb: fake(), serial: 'DEV' }, { t: 'lockcheck' }, r), true));
  assert.deepStrictEqual(said, { lock: { locked: true, secure: true } });
  assert.strictEqual(windowLock({ adb: fake(), serial: 'DEV' }, { t: 'nav', key: 'home' }, () => {}), false);
  const none = [];
  assert.strictEqual(windowLock(null, { t: 'nav', key: 'unlock', pin: '1' }, (m) => none.push(m)), true);
  assert.strictEqual(none[0].lock.why, 'adb');

  // This computer's fingerprint (shared/phonekey.js): said with the lock, no PIN typed, and it works without adb.
  const finger = (r, ready = true) => ({ ready, state: () => ({ kind: 'hello' }), open: async () => r });
  const says = (bridge, m) => new Promise((r) => assert.strictEqual(windowLock(bridge, m, r), true));
  const press = { t: 'nav', key: 'unlock', finger: true };
  assert.deepStrictEqual(await says({ adb: fake(), serial: 'DEV', finger: finger() }, { t: 'lockcheck' }), { lock: { locked: true, secure: true, by: 'hello' } });
  assert.deepStrictEqual(await says({ adb: fake(), serial: 'DEV', finger: finger(null, false) }, { t: 'lockcheck' }), { lock: { locked: true, secure: true } });
  a = fake();
  assert.deepStrictEqual(await says({ adb: a, serial: 'DEV', finger: finger({ ok: true, why: '' }) }, press), { lock: { locked: false, secure: true, done: true, by: 'hello', why: '' } });
  assert.deepStrictEqual(a.lines, []);
  assert.strictEqual((await says({ finger: finger({ ok: true, why: '' }) }, press)).lock.locked, false);
  for (const [why, said1] of [['cancelled', 'pin'], ['pad', 'pin'], ['wrong', 'wrong']]) assert.deepStrictEqual(await says({ finger: finger({ ok: false, why }) }, press), { lock: { locked: true, secure: true, done: true, by: '', why: said1 } });
  assert.strictEqual((await says({ finger: finger(null, false) }, press)).lock.why, 'pin', 'not set up: the PIN');

  a = fake();
  assert.strictEqual(await viaAdb(a, 'DEV', { do: 'lock' }), true);
  assert.deepStrictEqual(a.lines, ['input keyevent 223'], 'lock = sleep');
  assert.strictEqual(await viaAdb(null, 'DEV', { do: 'unlock' }), false);
  assert.strictEqual(await viaAdb(fake(), '', { do: 'unlock' }), false);
  console.log('devadb unlock: ok');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
