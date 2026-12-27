// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux: puts a text on the clipboard and says what is there afterwards, for linux/clip.js and linux/mesh/clip.js.
// On GNOME Wayland a background app's Electron write can silently not land (#462). wl-copy and Klipper land
// a moment after the call instead, so the clipboard is read again for a while before a write counts as lost.
// clip: {seen, putting}. While one is being put (putting), the instant poll waits: it would read the old text as a new copy.
'use strict';

const WAITS = [0, 60, 150, 300, 500]; // ms before each look

// → the text on the clipboard: `text` when it landed (or can't be told), else the old one still there.
async function putText(clip, text, read, write, waits = WAITS) {
  const turn = clip.putting = {};
  const over = () => clip.putting !== turn; // a newer one took over
  clip.seen = text; // so instant mode doesn't send it back
  let landed = text;
  try {
    let before = null;
    try { before = await read(); } catch (_) { /* write it anyway */ }
    if (over() || before === text) return text;
    try { await write(text); } catch (_) { /* busy */ }
    for (const ms of waits) {
      if (ms) await new Promise((r) => setTimeout(r, ms));
      if (over()) return text;
      let now = null;
      try { now = await read(); } catch (_) { /* can't tell: trust the write */ }
      if (over() || now === null || now !== before) return text; // landed, or a new copy made here meanwhile: the poll sends that
    }
    landed = clip.seen = before;
    if (!clip.putWarned) {
      clip.putWarned = true;
      console.log('[clip] a clipboard update did not land (background write refused?): keeping the current clipboard, not sending it back');
    }
    return landed;
  } finally {
    if (!over()) clip.putting = null;
  }
}

module.exports = { putText };
