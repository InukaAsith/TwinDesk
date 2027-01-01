// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For today's files engine in the tests: a file is closed once nothing is being written to it. Today's closes one that's cancelled after 50 ms, and on
// a slow disk what was still to be written lands in the next file, which got the same number (docs/native-progress.md, Found on the way).
'use strict';
const fs = require('fs'), write = fs.write, close = fs.closeSync, on = new Map(), closing = new Set();
fs.write = (fd, ...a) => {
  const done = a.pop();
  on.set(fd, (on.get(fd) || 0) + 1);
  return write.call(fs, fd, ...a, (...r) => {
    const left = on.get(fd) - 1;
    left ? on.set(fd, left) : on.delete(fd);
    if (!left && closing.delete(fd)) try { close(fd); } catch (_) { /* closed */ }
    done(...r);
  });
};
fs.closeSync = (fd) => (on.has(fd) ? void closing.add(fd) : close(fd));
