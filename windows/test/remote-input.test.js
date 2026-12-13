'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const RemoteInput = require('../remote-input');
const P = require('../../shared/protocol');
function fixture() {
  const sent = [], settings = { pcScreen: { input: true }, keys: { swapCtrlCmd: true } };
  const input = new RemoteInput({ settings, link: { peerOs: P.OS.MAC }, inputAllowed: () => true, helper: { send: (cmd, args) => sent.push({ cmd, ...args }) } });
  return { input, settings, sent };
}
test('keyup preserves keydown mapping when Ctrl/Cmd preference changes', () => {
  const f = fixture();
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'MetaLeft' });
  const code = f.sent[0].ev.code; f.settings.keys.swapCtrlCmd = false;
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'MetaLeft' });
  f.input.handle({ t: P.T.IN_KEY_UP, code: 'MetaLeft' });
  assert.equal(f.sent[1].ev.code, code); assert.equal(f.sent[2].ev.code, code);
  assert.equal(f.input.keyCodes.size, 0);
});
test('release clears previous key mappings before next control session', () => {
  const f = fixture(); f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'MetaLeft' });
  f.input.release(); f.settings.keys.swapCtrlCmd = false;
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'MetaLeft' });
  assert.equal(f.sent.at(-1).ev.code, 'MetaLeft');
});
test('nonfinite wheel deltas and invalid button numbers are ignored', () => {
  const f = fixture();
  f.input.handle({ t: P.T.IN_WHEEL, dx: Infinity, dy: 1 });
  f.input.handle({ t: P.T.IN_DOWN, b: -1 });
  f.input.handle({ t: P.T.IN_UP, b: 5 });
  f.input.handle({ t: 'unknown', code: 'KeyA' });
  assert.equal(f.sent.length, 0);
});
test('ordinary wheel and mouse button input remains available', () => {
  const f = fixture(); f.input.handle({ t: P.T.IN_WHEEL, dx: 1, dy: 2 });
  f.input.handle({ t: P.T.IN_DOWN, b: 0 }); f.input.handle({ t: P.T.IN_UP, b: 0 });
  assert.equal(f.sent.length, 3); assert.equal(f.sent[1].ev.t, P.T.K_DOWN); assert.equal(f.sent[2].ev.t, P.T.K_UP);
});
test('a modifier whose key-up was lost is let go at the next key the Mac says it is up for', () => {
  const f = fixture();
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'ShiftLeft', mods: 1 });
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'Digit4', mods: 0 }); // Shift's key-up never came
  assert.deepEqual(f.sent.map((s) => [s.ev.t, s.ev.code]), [
    [P.T.K_KEY_DOWN, 'ShiftLeft'], [P.T.K_KEY_UP, 'ShiftLeft'], [P.T.K_KEY_DOWN, 'Digit4'],
  ]);
});
test('modifiers still down on the Mac stay held; a peer without mods changes nothing', () => {
  const f = fixture();
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'ShiftLeft', mods: 1 });
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'MetaLeft', mods: 9 });
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'KeyA', mods: 9 });
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'KeyB' });
  assert.equal(f.sent.filter((s) => s.ev.t === P.T.K_KEY_UP).length, 0);
});
test('in.kd mods reach the helper as this PC\'s modifiers (Command is Control with the swap)', () => {
  const f = fixture();
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'Digit1', mods: 0 });
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'KeyC', mods: 8 | 1 });
  f.input.handle({ t: P.T.IN_KEY_UP, code: 'KeyC' });
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'Enter' });
  assert.deepEqual(f.sent.map((s) => s.ev.mods), [0, 2 | 1, undefined, undefined]);
  f.settings.keys.swapCtrlCmd = false;
  f.input.handle({ t: P.T.IN_KEY_DOWN, code: 'KeyV', mods: 8 });
  assert.equal(f.sent.at(-1).ev.mods, 8);
});
