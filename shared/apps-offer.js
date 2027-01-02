// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which of this computer's apps the other devices may see and open (Apps › Apps it can open): the ids
// hidden there are left out of the list (papps.result) and refused (papp.launch). One list for every
// device. And a device that asked for the list gets it again when the switch or the hidden apps change,
// so its Apps page follows without a Refresh. For windows/pcapps.js, linux/pcapps.js, mac/appsend.js.
//   normHidden(v) → ids, always well-formed (the settings)
//   offer({ hidden(), allowed(), connected(), list() })
//     shown(apps), has(id)   what's offered;  asked()  the device asked;  changed()  a setting changed
//     reset()                its session is over
'use strict';

const MAX = 500;
const WAIT_MS = 700; // several apps switched one after the other: one list (it carries the icons)

const normHidden = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x && x.length <= 1024))].slice(0, MAX);

function offer({ hidden, allowed, connected, list, wait = WAIT_MS }) {
  let told = null; // what the device's list was made from; null: it hasn't asked
  let timer = null;
  const key = () => JSON.stringify([!!allowed(), normHidden(hidden())]);
  return {
    shown: (apps) => { const h = new Set(normHidden(hidden())); return h.size ? apps.filter((a) => !h.has(a.id)) : apps; },
    has: (id) => !normHidden(hidden()).includes(id),
    asked() { told = key(); },
    changed() {
      if (told === null || told === key()) return;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; if (told !== null && told !== key() && connected()) list(); }, wait);
      if (timer.unref) timer.unref();
    },
    reset() { told = null; clearTimeout(timer); timer = null; },
  };
}

module.exports = { normHidden, offer, MAX };
