// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/kvm-cross-timing.js: the arrival-edge cooldown and guard, and kvmConfig on every platform.
'use strict';
const assert = require('assert');
const P = require('../protocol.js');
const { normalizeCrossTiming, mayCross } = require('../kvm-cross-timing.js');

assert.deepStrictEqual(normalizeCrossTiming({}), {
  crossCooldownMs: P.KVM_CROSS_COOLDOWN_MS,
  arrivalGuardMs: P.KVM_ARRIVAL_GUARD_MS,
  arrivalGuardPx: P.KVM_ARRIVAL_GUARD_PX,
});
assert.deepStrictEqual(normalizeCrossTiming({ crossCooldownMs: 0, arrivalGuardMs: 0, arrivalGuardPx: 0 }), {
  crossCooldownMs: 0, arrivalGuardMs: 0, arrivalGuardPx: 0,
});
assert.equal(normalizeCrossTiming({ crossCooldownMs: 999 }).crossCooldownMs, 500);

const opts = (over = {}) => ({
  cooldownMs: over.cooldownMs ?? P.KVM_CROSS_COOLDOWN_MS,
  guardMs: over.guardMs ?? P.KVM_ARRIVAL_GUARD_MS,
  guardPx: over.guardPx ?? P.KVM_ARRIVAL_GUARD_PX,
});

// Bounce on arrival edge within cooldown (old default timing on that edge).
let r = mayCross('left', 5, { arrivalSide: 'left', arrivalAt: 1000, arrivalInward: 0 }, 1100, opts());
assert.equal(r.allow, false);

// Different edge immediately after arrival (middle machine).
r = mayCross('right', 5, { arrivalSide: 'left', arrivalAt: 1000, arrivalInward: 0 }, 1010, opts());
assert.equal(r.allow, true);
assert.equal(r.arrivalSide, null);

// After cooldown on arrival edge, still blocked by guard until inward.
r = mayCross('left', 5, { arrivalSide: 'left', arrivalAt: 1000, arrivalInward: 0 }, 1300, opts());
assert.equal(r.allow, false);
r = mayCross('left', 5, { arrivalSide: 'left', arrivalAt: 1000, arrivalInward: 10 }, 1300, opts());
assert.equal(r.allow, true);

// Zero disables waits.
r = mayCross('left', 5, { arrivalSide: 'left', arrivalAt: 1000, arrivalInward: 0 }, 1005, opts({ cooldownMs: 0, guardMs: 0 }));
assert.equal(r.allow, true);

// kvm.js sends timing through kvmConfig on every platform.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
for (const file of ['mac/kvm.js', 'windows/kvm.js', 'linux/kvm.js', 'mac/mesh/kvm.js', 'windows/mesh/kvm.js', 'linux/mesh/kvm.js']) {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  for (const needle of ['crossCooldownMs', 'arrivalGuardMs', 'arrivalGuardPx']) {
    assert.ok(src.includes(needle), `${file} must pass ${needle} in kvmConfig`);
  }
}

// Settings normalization.
for (const os of ['windows', 'linux']) {
  const { normalize } = require(`../../${os}/settings.js`);
  const s = normalize({});
  assert.equal(s.kvm.crossCooldownMs, P.KVM_CROSS_COOLDOWN_MS, os);
  assert.equal(s.kvm.arrivalGuardMs, P.KVM_ARRIVAL_GUARD_MS, os);
}

console.log('kvm-cross-timing: ok');
