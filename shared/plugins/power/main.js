// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Power (docs/plugins-proposal.md, 2.1, Wave 1): what General had as Keep the display awake (#240),
// Lock together (#322) and Wake from the network, as a bundled plugin, on by default.
//   Keep the display awake: Off, While connected (another computer, not a phone), or Always.
//   Lock together: this computer locked, the connected computers lock too, and the other way round.
//   Both ends must have it on: the one that locks says so (lock.now {}, to each connected computer,
//   not phones), the one that hears it locks only with its own switch on. A lock that came from
//   another computer isn't passed on again (QUIET_MS), so two computers never lock each other in a loop.
//   Wake from the network: ./wake.js (Wake on devices in Overview › Paired, and this computer's switch).
// lock.now and wol.info are the same messages as before the move (manifest messages: lock, wol), so a
// TwinDesk without plugins still locks with this one and wakes it. The settings come from settings.json's
// app.keepAwake, app.keepAwakeAlways and app.lockTogether the first time, and the computers it can wake
// from its wake.peers (migrate).
'use strict';

const Wake = require('./wake.js');

const QUIET_MS = 15000; // after a lock asked by another computer, our own lock event is that lock
const T_LOCK = 'lock.now';
const isPhone = (os) => os === 'android' || os === 'ios';

exports.migrate = (old, { dataDir } = {}) => {
  if (dataDir) Wake.migrate(old, dataDir);
  const a = (old && old.app) || {};
  return { awake: a.keepAwake === false ? 'off' : a.keepAwakeAlways === true ? 'always' : 'connected', lockTogether: a.lockTogether === true };
};

exports.activate = (ctx) => {
  const computers = () => ctx.devices.list().filter((d) => !isPhone(d.os));

  const awake = () => {
    const s = ctx.settings().awake;
    ctx.power.awake(s === 'always' || (s === 'connected' && computers().length > 0));
  };
  ctx.devices.onChange(awake);
  ctx.onSettings(awake);
  awake();

  let remoteAt = 0;
  ctx.power.onLock((how) => {
    if (!ctx.settings().lockTogether) return;
    if (Date.now() - remoteAt < QUIET_MS) return; // the lock another computer asked for: not passed on
    const to = computers();
    if (!to.length) return;
    ctx.log(`this computer locked${how ? ` (${how})` : ''}: the others lock too (Lock together)`);
    for (const d of to) ctx.wire.send(d.id, { t: T_LOCK });
  });
  ctx.wire.on(T_LOCK, (_m, from) => {
    const d = ctx.devices.list().find((x) => x.id === from);
    if (d && isPhone(d.os)) return;
    if (!ctx.settings().lockTogether) return ctx.log(`${ctx.deviceName(from)} locked; Lock together is off here`);
    remoteAt = Date.now();
    ctx.log(`${ctx.deviceName(from)} locked: locking this one (Lock together)`);
    ctx.power.lock().catch((e) => ctx.log(`couldn’t lock: ${(e && e.message) || e}`));
  });

  const wakeCard = Wake.wake(ctx);
  ctx.page(() => [wakeCard()]); // its settings (awake, lockTogether) are drawn under Settings
};

exports.QUIET_MS = QUIET_MS;
