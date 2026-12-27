// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// devadb unlock: the right wake/swipe/type/enter sequence, and — because the PIN/password reaches a
// shell `input text` word — that anything unsafe is stripped so it can't break out of that word.
'use strict';
const assert = require('assert');
const { viaAdb } = require('../devadb.js');

// A fake adb that records the shell lines and always succeeds.
function fake() {
  const lines = [];
  return { lines, shell: (s, line) => { lines.push(line); return Promise.resolve({ code: 0 }); } };
}

(async () => {
  // Numeric PIN: wake, menu, swipe, the typed digits, enter.
  let a = fake();
  assert.strictEqual(await viaAdb(a, 'DEV', { do: 'unlock', pin: '1234' }), true);
  assert.ok(a.lines.includes('input keyevent 224'), 'wake');
  assert.ok(a.lines.includes('input keyevent 82'), 'menu');
  assert.ok(a.lines.some((l) => /^input swipe/.test(l)), 'swipe');
  assert.ok(a.lines.includes('input text 1234'), 'typed pin');
  assert.ok(a.lines.includes('input keyevent 66'), 'enter');

  // Injection in a numeric PIN is stripped to digits only.
  a = fake();
  await viaAdb(a, 'DEV', { do: 'unlock', pin: '12; rm -rf /; $(reboot) 34' });
  assert.strictEqual(a.lines.find((l) => l.startsWith('input text ')), 'input text 1234', 'digits only');

  // An alpha password keeps safe characters but drops every shell metacharacter and space, so the
  // whole value is one harmless word (the letters of "whoami" stay as literal password text).
  a = fake();
  await viaAdb(a, 'DEV', { do: 'unlock', pin: 'Pa$$w0rd!; `whoami`', alpha: true });
  assert.strictEqual(a.lines.find((l) => l.startsWith('input text ')), 'input text Paw0rdwhoami', 'alpha safe word');

  // No credential: a swipe-only (or already unlocked) phone, so no entry is typed.
  a = fake();
  await viaAdb(a, 'DEV', { do: 'unlock', pin: '' });
  assert.ok(!a.lines.some((l) => l.startsWith('input text')), 'no text when empty');
  assert.ok(!a.lines.some((l) => /^input swipe/.test(l)), 'no swipe when empty');

  // Overlong input is capped.
  a = fake();
  await viaAdb(a, 'DEV', { do: 'unlock', pin: '9'.repeat(100) });
  assert.strictEqual(a.lines.find((l) => l.startsWith('input text ')), 'input text ' + '9'.repeat(32), 'capped at 32');

  // Lock is unchanged.
  a = fake();
  assert.strictEqual(await viaAdb(a, 'DEV', { do: 'lock' }), true);
  assert.deepStrictEqual(a.lines, ['input keyevent 223'], 'lock = sleep');

  // Missing arguments are refused.
  assert.strictEqual(await viaAdb(null, 'DEV', { do: 'unlock' }), false);
  assert.strictEqual(await viaAdb(fake(), '', { do: 'unlock' }), false);

  console.log('devadb unlock: ok');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
