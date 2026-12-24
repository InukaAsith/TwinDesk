// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pkexec when this app was started with NoNewPrivs (Deepin's launcher does that, #515): nothing it starts can
// gain rights then, pkexec included, whatever the person approves. The user's own systemd isn't held back by
// it, so pkexec is started from there; it still asks for the password as always. Anywhere else, and for any
// other command, nothing changes.
'use strict';

const fs = require('fs');
const path = require('path');

let held = null; // the flag can't be taken off again: looked at once

function noNewPrivs(status = '/proc/self/status') {
  try { return /^NoNewPrivs:\s*1\s*$/m.test(fs.readFileSync(status, 'utf8')); } catch (_) { return false; }
}

const systemdRun = () => ['/usr/bin/systemd-run', '/bin/systemd-run', '/run/current-system/sw/bin/systemd-run'].find((f) => fs.existsSync(f)) || '';

// [cmd, args] to run in its place: its output, its exit code and the wait for it stay the same.
function command(cmd, args, o = {}) {
  if (path.posix.basename(String(cmd)) !== 'pkexec') return [cmd, args];
  if (held === null || o.held !== undefined) held = o.held !== undefined ? o.held : noNewPrivs();
  const by = held ? (o.systemdRun !== undefined ? o.systemdRun : systemdRun()) : '';
  if (!by) return [cmd, args];
  return [by, ['--user', '--wait', '--pipe', '--collect', '--quiet', '--', cmd, ...args]];
}

module.exports = { command, noNewPrivs };
