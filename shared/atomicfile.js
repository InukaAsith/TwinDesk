// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A file written whole or not at all: into "<file>.<random>.tmp" beside it, then renamed over it. A
// crash, a kill or a full disk part way leaves the old file as it was, never half of the new one
// (an empty or cut-off JSON file reads as nothing at the next start, and what it held is lost).
//   write(file, data, options) — options as fs.writeFileSync's (mode for a file of secrets)
'use strict';

const crypto = require('crypto');
const fs = require('fs');

function write(file, data, options) {
  const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, data, options);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) { /* not made */ }
    throw e;
  }
}

module.exports = { write };
