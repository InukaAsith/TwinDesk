// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/remote-input.js: a modifier whose key-up was lost on the way from the viewer (a Mac, a phone)
// is let go at the next key the viewer says it isn't down for; one still down there stays held.
// A stuck Shift typed symbols for the digits and made Enter Shift+Enter.
// Run with: node shared/test/linux-remote-input-mods.js
'use strict';

const assert = require('assert');
const RemoteInput = require('../../linux/remote-input');
const P = require('../protocol');

const T = P.T;
function fixture() {
  const sent = [];
  const input = new RemoteInput({ settings: { pcScreen: { input: true }, keys: { swapCtrlCmd: true } }, link: { peerOs: P.OS.MAC }, inputAllowed: () => true, helper: { send: (cmd, a) => sent.push({ cmd, ...a }) } });
  return { input, keys: () => sent.filter((s) => s.cmd === 'inject').map((s) => [s.ev.t, s.ev.code]) };
}

{
  const f = fixture();
  f.input.handle({ t: T.IN_KEY_DOWN, code: 'ShiftLeft', mods: 1 });
  f.input.handle({ t: T.IN_KEY_DOWN, code: 'Digit4', mods: 0 }); // Shift's key-up never came
  assert.deepStrictEqual(f.keys(), [[T.K_KEY_DOWN, 'ShiftLeft'], [T.K_KEY_UP, 'ShiftLeft'], [T.K_KEY_DOWN, 'Digit4']]);
}
{
  const f = fixture(); // Command is Control here (the swap), and it's still down on the Mac
  f.input.handle({ t: T.IN_KEY_DOWN, code: 'MetaLeft', mods: 8 });
  f.input.handle({ t: T.IN_KEY_DOWN, code: 'KeyC', mods: 8 });
  f.input.handle({ t: T.IN_KEY_UP, code: 'KeyC' });
  f.input.handle({ t: T.IN_KEY_UP, code: 'MetaLeft' });
  assert.deepStrictEqual(f.keys(), [[T.K_KEY_DOWN, 'ControlLeft'], [T.K_KEY_DOWN, 'KeyC'], [T.K_KEY_UP, 'KeyC'], [T.K_KEY_UP, 'ControlLeft']]);
}
{
  const f = fixture(); // a viewer that sends no mods changes nothing
  f.input.handle({ t: T.IN_KEY_DOWN, code: 'ShiftLeft' });
  f.input.handle({ t: T.IN_KEY_DOWN, code: 'KeyA' });
  assert.strictEqual(f.keys().filter(([t]) => t === T.K_KEY_UP).length, 0);
}
console.log('linux-remote-input-mods: ok');
