// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Arrival-edge cooldown and guard for KVM crossings (native helpers mirror this).
'use strict';

const P = require('./protocol.js');

function num(v, fallback, min, max) {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeCrossTiming(kvm) {
  const k = kvm || {};
  return {
    crossCooldownMs: num(k.crossCooldownMs, P.KVM_CROSS_COOLDOWN_MS, 0, 500),
    arrivalGuardMs: num(k.arrivalGuardMs, P.KVM_ARRIVAL_GUARD_MS, 0, 500),
    arrivalGuardPx: num(k.arrivalGuardPx, P.KVM_ARRIVAL_GUARD_PX, 0, 32),
  };
}

// outward > 0: motion pushing out through `side`; < 0: inward on that side.
// arrival* is the state after the pointer arrived on this computer (null side: hotkey only).
function mayCross(side, outward, state, now, opts) {
  const cooldownMs = opts.cooldownMs;
  const guardMs = opts.guardMs;
  const guardPx = opts.guardPx;
  let { arrivalSide, arrivalAt, arrivalInward } = state;
  if (arrivalSide == null || side !== arrivalSide) {
    if (arrivalSide != null && side !== arrivalSide && outward > 0) {
      arrivalSide = null;
      arrivalInward = 0;
    }
    return { allow: true, arrivalSide, arrivalInward };
  }
  if (outward < 0) arrivalInward -= outward;
  if (outward > 0) {
    if (cooldownMs > 0 && now - arrivalAt < cooldownMs) {
      return { allow: false, arrivalSide, arrivalInward };
    }
    if (guardMs > 0 && arrivalInward < guardPx && now - arrivalAt < guardMs) {
      return { allow: false, arrivalSide, arrivalInward };
    }
    arrivalSide = null;
    arrivalInward = 0;
    return { allow: true, arrivalSide, arrivalInward };
  }
  if (guardMs > 0 && arrivalInward < guardPx && now - arrivalAt < guardMs) {
    return { allow: false, arrivalSide, arrivalInward };
  }
  return { allow: true, arrivalSide, arrivalInward };
}

module.exports = { normalizeCrossTiming, mayCross };
