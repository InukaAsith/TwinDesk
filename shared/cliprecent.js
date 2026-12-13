// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard › Recent, the rules every computer's list follows (windows/clip.js, linux/clip.js,
// mac/clipboard.js and their Multi-device ones):
//   - Pause Recent (cfg.historyPaused): copies still go both ways, nothing is listed meanwhile.
//   - Move a copied item to the top (cfg.historyToTop, on by default): the same text copied again
//     moves up with its new time; off, it stays where it first was and isn't listed twice.
//   - Pinned items stay: they don't count toward Recent items' number, keep their place when
//     copied again, and Clear leaves them (at most MAX_PINS).
// Each works on the module's own array (newest first) and returns the array to keep.
'use strict';

const MAX_PINS = 50;

// The item to add: a text (string) or an item object (a picture, clipimage.js).
// → the new list. at: when; extra: fields to keep with it (from).
function add(history, dir, item, { cfg = {}, at = Date.now(), extra = {} } = {}) {
  const max = Number(cfg.historySize) || 0;
  if (!max || cfg.historyPaused) return history;
  let list = history;
  if (typeof item === 'string') {
    const same = (h) => !h.image && h.text === item && h.dir === dir;
    const old = list.find(same);
    if (old && (old.pinned || cfg.historyToTop === false)) return list; // stays where it is
    list = list.filter((h) => !same(h));
    item = { text: item, size: Buffer.byteLength(item, 'utf8') };
  }
  list.unshift({ dir, at, ...item, ...extra });
  return trim(list, max);
}

// At most max items that aren't pinned (the newest), and every pinned one, in their order.
function trim(history, max) {
  let n = 0;
  return history.filter((h) => h.pinned || ++n <= max);
}

// Clear: the pinned ones stay.
function clear(history) {
  return history.filter((h) => h.pinned);
}

// Pin or unpin the item at index (as the list shows it). → true when it changed.
function pin(history, index, on) {
  const h = history[index];
  if (!h || !!h.pinned === !!on) return false;
  if (on && history.filter((x) => x.pinned).length >= MAX_PINS) return false;
  if (on) h.pinned = true;
  else delete h.pinned;
  return true;
}

module.exports = { add, trim, clear, pin, MAX_PINS };
