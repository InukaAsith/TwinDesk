// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/pkexec.js: pkexec through the user's systemd only when the app can't gain rights (#515).
// Run with: node shared/test/pkexec.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { command, noNewPrivs } = require('../pkexec.js');

const f = path.join(os.tmpdir(), `td-status-${process.pid}`);
try {
  fs.writeFileSync(f, 'Name:\ttwindesk\nNoNewPrivs:\t1\nSeccomp:\t0\n');
  assert.strictEqual(noNewPrivs(f), true);
  fs.writeFileSync(f, 'Name:\ttwindesk\nNoNewPrivs:\t0\nSeccomp:\t1\n');
  assert.strictEqual(noNewPrivs(f), false);
} finally { fs.rmSync(f, { force: true }); }
assert.strictEqual(noNewPrivs(f), false, 'no such file (Windows, macOS)');

const args = ['sh', '-c', 'echo "$0" $HOME', 'x y'];
assert.deepStrictEqual(command('pkexec', args, { held: false }), ['pkexec', args], 'as always');
assert.deepStrictEqual(command('pkexec', args, { held: true, systemdRun: '/usr/bin/systemd-run' }),
  ['/usr/bin/systemd-run', ['--user', '--wait', '--pipe', '--collect', '--quiet', '--', 'pkexec', ...args]]);
assert.strictEqual(command('/usr/bin/pkexec', args, { held: true, systemdRun: '/usr/bin/systemd-run' })[1][6], '/usr/bin/pkexec');
assert.deepStrictEqual(command('pkexec', args, { held: true, systemdRun: '' }), ['pkexec', args], 'no systemd: as always');
assert.deepStrictEqual(command('xrandr', ['-q'], { held: true, systemdRun: '/usr/bin/systemd-run' }), ['xrandr', ['-q']], 'only pkexec');
console.log('pkexec: ok');
