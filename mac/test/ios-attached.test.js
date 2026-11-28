// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The shared mouse and keyboard on an iPhone on the Mac's cable (mac/mesh/ios-attached.js), as Kvm's
// local: kvm.take is accepted, the pointer moves over the picture (0…1), the left button touches,
// the middle one is home, keys go by their place, and a push back over the edge it came in by goes
// home with where along it. The session is the iPhone window's (borrowed), a fake here.
// Run with: node --test mac/test/ios-attached.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');

const P = require('../../shared/protocol.js');
const { ACTION } = require('../scrcpy');
const { ANDROID } = require('../android-keys.js');
const { AttachedIos } = require('../mesh/ios-attached.js');

const T = P.T;
const ID = 'ios-usb-00008030-000969e80abb802e';
const UDID = '00008030-000969E80ABB802E';

function rig() {
  const calls = [];
  const session = {
    closed: false,
    controlled: true,
    size: { width: 750, height: 1334 }, // an SE: 375×667 points
    touch: (a, p, x, y) => calls.push(['touch', a, +x.toFixed(3), +y.toFixed(3)]),
    tap: (k) => calls.push(['tap', k]),
    keyCode: (c, d) => calls.push(['key', c, d]),
    scroll: (x, y, w, h, hs, vs) => calls.push(['scroll', hs, vs]),
  };
  const replies = [];
  const pointers = [];
  const a = new AttachedIos({ getSettings: () => ({ kvm: { speed: 1, resistancePx: 30 } }), borrow: (u) => (u === UDID ? session : null) });
  a.reply = (m, id) => replies.push([m.t, id, m]);
  a.on('pointer', (p) => pointers.push(p));
  a.set([{ id: ID, udid: UDID, name: 'iPhone' }]);
  return { a, calls, replies, pointers };
}

const tick = () => new Promise((r) => setImmediate(r));

test('it drives only the devices attached now', () => {
  const { a } = rig();
  assert.strictEqual(a.drives(ID), true);
  assert.strictEqual(a.drivable(ID), true);
  assert.strictEqual(a.attached('ios-usb-other'), false);
  a.set([]);
  assert.strictEqual(a.drives(ID), false);
});

test('a take is accepted; the pointer comes in at the edge, moves, and a click is a touch there', async () => {
  const { a, calls, replies, pointers } = rig();
  a.handle({ t: T.KVM_TAKE, route: 7, side: 'left', offset: 0.5, mouse: true }, ID);
  await tick();
  assert.deepStrictEqual(replies.map((r) => [r[0], r[1], r[2].route]), [[T.KVM_ACCEPT, ID, 7]]);
  assert.deepStrictEqual(pointers.at(-1), { udid: UDID, on: true, x: 0, y: 0.5, down: false });
  a.handle({ t: T.K_MOVE, dx: 187.5, dy: 0 }, ID); // half of 375 points across
  assert.strictEqual(pointers.at(-1).x, 0.5);
  a.handle({ t: T.K_DOWN, b: P.BUTTON.LEFT }, ID);
  a.handle({ t: T.K_MOVE, dx: 0, dy: 66.7 }, ID); // held: a drag
  a.handle({ t: T.K_UP, b: P.BUTTON.LEFT }, ID);
  a.handle({ t: T.K_DOWN, b: P.BUTTON.MIDDLE }, ID);
  a.handle({ t: T.K_KEY_DOWN, code: 'KeyA' }, ID);
  a.handle({ t: T.K_MOVE, dx: 10, dy: 0 }, 'ios-usb-other'); // not the one driven: nothing
  assert.deepStrictEqual(calls, [
    ['touch', ACTION.DOWN, 0.5, 0.5],
    ['touch', ACTION.MOVE, 0.5, 0.6],
    ['touch', ACTION.UP, 0.5, 0.6],
    ['tap', ANDROID.HOME],
    ['key', 'KeyA', true],
  ]);
});

test('a push back over its edge goes home with the offset along it; a release lifts a held finger', async () => {
  const { a, calls, replies, pointers } = rig();
  a.handle({ t: T.KVM_TAKE, route: 3, side: 'right', offset: 0.25 }, ID);
  await tick();
  a.handle({ t: T.K_MOVE, dx: 5, dy: 0 }, ID); // a little: the resistance holds it
  assert.strictEqual(replies.length, 1);
  a.handle({ t: T.K_MOVE, dx: 20, dy: 0 }, ID);
  assert.deepStrictEqual(replies.at(-1), [T.KVM_HOME, ID, { t: T.KVM_HOME, route: 3, offset: 0.25 }]);
  assert.deepStrictEqual(pointers.at(-1), { udid: UDID, on: false });
  // Again, and released by Kvm with the button held: the finger lifts.
  a.handle({ t: T.KVM_TAKE, route: 4, side: 'left', offset: 0.5 }, ID);
  await tick();
  a.handle({ t: T.K_DOWN, b: P.BUTTON.LEFT }, ID);
  a.handle({ t: T.KVM_RELEASE }, ID);
  assert.deepStrictEqual(calls.filter((c) => c[0] === 'touch'), [['touch', ACTION.DOWN, 0, 0.5], ['touch', ACTION.UP, 0, 0.5]]);
});

test('a device that isn\'t attached is refused', async () => {
  const { a, replies } = rig();
  a.handle({ t: T.KVM_TAKE, route: 1, side: 'left' }, 'ios-usb-other');
  await tick();
  assert.deepStrictEqual(replies.map((r) => r[0]), [T.KVM_REFUSE]);
});
