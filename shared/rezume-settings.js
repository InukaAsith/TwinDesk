// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume's settings (settings.rezume, every app's settings file): what they hold and how they're checked.
// They stay the app's, not the ReZume plugin's (shared/plugins/rezume): pairs sync them (pairsync.js) and
// Multi-device's pair switches set them, so each platform's settings normalize with these.
'use strict';

// Defaults: off; once on, everything but the popups on a computer, which every tab switch on the other
// one would bring up.
const DEFAULTS = { on: false, send: true, receive: true, web: true, docs: true, apps: true, mirror: true, push: true, notify: false, taskbar: true, tray: true, tab: true, video: true, windows: false, newWindows: true, newFiles: true, live: false };
// video: a video goes on at the same second (shared/mediapos.js); live: documents are shared, not copied
// windows: an app's window between two computers; newWindows / newFiles: an app found for the first
// time is on its list switched on (else off until it's let through there)
const LISTS = { windows: 'windowApps', files: 'fileApps' };
const MAX_RECORDS = 100;

const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n) : '');
const when = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

// One allowlist: app → {name, on, found, sent, last} (found: first seen, sent: how often it went, last: when).
function records(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  Object.entries(v)
    .filter(([k, r]) => k && k.length <= 300 && r && typeof r === 'object')
    .map(([k, r]) => [k, { name: str(r.name, 100), on: r.on !== false, found: when(r.found), sent: Number.isInteger(r.sent) && r.sent > 0 ? r.sent : 0, last: when(r.last) }])
    .sort((x, y) => (y[1].last || y[1].found) - (x[1].last || x[1].found))
    .slice(0, MAX_RECORDS)
    .forEach(([k, r]) => { out[k] = r; });
  return out;
}

function normalize(h) {
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (h && typeof h[k] === 'boolean') out[k] = h[k];
  for (const k of Object.values(LISTS)) out[k] = records(h && h[k]);
  // Multi-device: the device ReZume is with ({id, at}: when it was picked; shared/rezume-solo.js), or null.
  const w = h && h.with;
  out.with = w && typeof w.id === 'string' && w.id && w.id.length <= 64 ? { id: w.id, at: Number.isFinite(w.at) ? w.at : 0 } : null;
  return out;
}

module.exports = { DEFAULTS, LISTS, MAX_RECORDS, normalize, records, str, when };
