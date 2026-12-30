// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's network adapters, for what asks often (the state, discovery's beacons). On Windows
// os.networkInterfaces() holds the main thread for 5 to 15 ms, and one state asked three times: the
// window and the pointer waited. One look serves everyone for KEEP_MS; a cable or Wi-Fi that changed
// is seen at the next one.
// Shared by its callers: read it, never change it.
'use strict';

const os = require('os');

const KEEP_MS = 2000;
let kept = null, at = 0, from = null;

function interfaces() {
  const now = performance.now();
  if (!kept || now - at >= KEEP_MS || from !== os.networkInterfaces) { // another function: a test's own adapters
    kept = null; // a look that throws keeps nothing: asked again next time
    kept = os.networkInterfaces();
    from = os.networkInterfaces;
    at = performance.now();
  }
  return kept;
}

module.exports = { interfaces, KEEP_MS };
