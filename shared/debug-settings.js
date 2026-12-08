// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Debug's settings (docs/debug.md), in multi.json's mesh.debug, the same on every platform:
//   allow: the devices let debug this computer (ids); off for every device until one is let in
//   allowUntil: {id: ms} a device let in for a while (an ask answered For an hour); not there: until
//     switched off
//   anyCommand: {id: ms | 0} Allow any command, for each device: on until then, 0 until switched off
//     (Always). Before it was per device, anyCommandUntil was one time for every device let in: one still
//     to come is kept as that time for each of them.
//   verbose: {tags, until}: the verbose log, so it outlives a restart until its time is up
//   timers: [{what: 'localApi' | 'plugin.on', plugin?, until, by}] switched on here by an ask
//     (shared/perm-asks.js) for an hour (until: then) or Always (0): switched off when the hour is up, and
//     listed in Debug › Permissions until then
'use strict';

const ANY_MAX = 60 * 60 * 1000; // For an hour
const ID = /^[A-Za-z0-9._:-]{1,80}$/;

const times = (o, keep) => {
  const out = {};
  if (!o || typeof o !== 'object') return out;
  for (const [id, t] of Object.entries(o).slice(0, 64)) {
    const n = Number(t);
    if (ID.test(id) && Number.isFinite(n) && n >= 0 && keep(n)) out[id] = n;
  }
  return out;
};

function normalizeDebug(d, now = Date.now()) {
  d = d && typeof d === 'object' ? d : {};
  const allow = Array.isArray(d.allow) ? [...new Set(d.allow.filter((x) => typeof x === 'string' && ID.test(x)))].slice(0, 64) : [];
  const allowUntil = times(d.allowUntil, (n) => n > 0);
  const anyCommand = times(d.anyCommand, () => true);
  const old = Number(d.anyCommandUntil);
  if (Number.isFinite(old) && old > now) for (const id of allow) if (!(id in anyCommand)) anyCommand[id] = old;
  const v = d.verbose && typeof d.verbose === 'object' ? d.verbose : {};
  const tags = Array.isArray(v.tags) ? v.tags.filter((t) => typeof t === 'string' && /^[a-z]{1,16}$/.test(t)).slice(0, 10) : [];
  const until = Number(v.until);
  const timers = (Array.isArray(d.timers) ? d.timers : []).filter((x) => x && (x.what === 'localApi' || (x.what === 'plugin.on' && typeof x.plugin === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(x.plugin))))
    .map((x) => ({ what: x.what, ...(x.what === 'plugin.on' ? { plugin: x.plugin } : {}), until: Number.isFinite(Number(x.until)) && Number(x.until) > 0 ? Number(x.until) : 0, by: typeof x.by === 'string' && ID.test(x.by) ? x.by : '' }))
    .slice(0, 20);
  return {
    allow,
    allowUntil,
    anyCommand,
    timers,
    verbose: { tags, until: Number.isFinite(until) && until > 0 && tags.length ? until : 0 },
  };
}

// The devices let in now (a while that's over: not any more).
const allowedNow = (d, now = Date.now()) => d.allow.filter((id) => !(id in d.allowUntil) || d.allowUntil[id] > now);
// Allow any command for that device now: it's let in, and its commands are on (Always, or until later).
const commandsNow = (d, id, now = Date.now()) => allowedNow(d, now).includes(id) && id in d.anyCommand && (d.anyCommand[id] === 0 || d.anyCommand[id] > now);
// What's over, gone: returns whether anything was.
function sweep(d, now = Date.now()) {
  let gone = false;
  for (const [id, t] of Object.entries(d.allowUntil)) {
    if (t > now) continue;
    delete d.allowUntil[id];
    d.allow = d.allow.filter((x) => x !== id);
    delete d.anyCommand[id];
    gone = true;
  }
  for (const [id, t] of Object.entries(d.anyCommand)) if (t !== 0 && t <= now) { delete d.anyCommand[id]; gone = true; }
  return gone;
}

module.exports = { normalizeDebug, allowedNow, commandsNow, sweep, ANY_MAX };
