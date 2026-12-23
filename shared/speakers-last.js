// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's speakers, as the main window last listed them (shared/ui-sound-mix.js), kept in a small file
// (Multi-device, Windows and Mac): the window is gone while TwinDesk is in the tray, and the other devices' mixers
// still name these speakers. The window lists them again when it opens; a sound that plays lists them itself.
'use strict';
const fs = require('fs');
const path = require('path');

// sound: the devices' sounds, told the kept list now. Returns {set(list)}: the window's new list, told and kept.
function speakersLast(dir, sound) {
  const file = path.join(dir, 'speakers.json');
  let last = '';
  try {
    last = fs.readFileSync(file, 'utf8');
    const list = JSON.parse(last);
    if (Array.isArray(list) && list.length && list.length <= 32) sound.setSpeakers(list);
  } catch { last = ''; }
  return {
    set(list) {
      sound.setSpeakers(list);
      const now = JSON.stringify(list);
      if (now === last) return;
      last = now;
      fs.writeFile(file, now, () => {});
    },
  };
}
module.exports = { speakersLast };
