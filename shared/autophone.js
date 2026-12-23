// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Startup › Connect to a paired phone when it's nearby (#517; net.autoPhone, off at first), every computer. A
// paired phone that comes into the list of what's nearby is asked to connect, once each time it comes: one that was
// disconnected here or on the phone stays so until it has been away for a while, TwinDesk starts again, or the switch is
// turned on again. Never a phone that's in another session: its beacon says when it's free (`free`), and an `auto` invite
// is ignored by one that isn't any more. A phone app from before that says nothing, and is left alone. Over the
// network only. Nothing runs by itself: it goes by discovery's changes.
'use strict';

const GONE_MS = 5 * 60 * 1000; // away this long: coming back counts as new
const TRIES = [0, 3000, 7000]; // UDP may drop one; an app just opened may not listen yet
let kicks = [];

// on(): the setting; nearby(): phone.nearby(); idle(): this computer has no session (Multi-device: always);
// invite(address): discovery's, marked auto; changes: emitters whose 'change' may bring a phone.
function autoPhone({ on, nearby, idle = () => true, invite, changes = [], powerMonitor = null, now = Date.now, setTimer = setTimeout }) {
  const seen = new Map(); // phone id -> { goneAt: ms or 0, had: it was connected since it came }
  const free = (id) => nearby().find((d) => d.id === id && !d.connected && !d.usb && d.free === true && d.address && !/^bl[ep]:/.test(d.address));
  const ask = (id) => {
    for (const ms of TRIES) setTimer(() => { const d = on() && idle() && seen.has(id) && !seen.get(id).goneAt && !seen.get(id).had && free(id); if (d) invite(d.address); }, ms);
  };
  function check() {
    if (!on()) return seen.clear();
    const here = new Map(nearby().map((d) => [d.id, d]));
    for (const [id, x] of seen) if (!here.has(id) && !x.goneAt) x.goneAt = now();
    for (const [id, d] of here) {
      const x = seen.get(id);
      const isNew = !x || (x.goneAt && now() - x.goneAt > GONE_MS);
      if (isNew) seen.set(id, { goneAt: 0, had: !!d.connected });
      else { x.goneAt = 0; if (d.connected) x.had = true; }
      if (isNew && !d.connected && idle() && free(id)) { console.log(`[autophone] ${d.name} is nearby: asking it to connect`); ask(id); }
    }
  }
  for (const e of changes) e.on('change', check);
  // Awake again: what is nearby counts as new, except a phone that had a session (it comes back by itself, or was let go).
  if (powerMonitor) powerMonitor.on('resume', () => { for (const [id, x] of seen) if (!x.had) seen.delete(id); });
  kicks.push(() => { seen.clear(); check(); });
  check();
  return { check };
}

// The switch was turned on (ipc's setNet): a phone nearby now is asked at once.
const kick = () => { for (const f of kicks) f(); };

module.exports = { autoPhone, kick, GONE_MS };
