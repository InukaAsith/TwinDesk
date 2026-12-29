'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LiveProgress } = require('../liveprogress');

// A gdbus stand-in: logs argv, answers slowly with a fresh id each Notify,
// so a done() issued right after progress() lands while the first call is
// still in flight and its id is not known yet.
let dir;
const oldPath = process.env.PATH;

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'liveprogress-test-'));
  const stub = [
    '#!/bin/sh',
    'echo "$@" >> "$GDBUS_LOG"',
    'sleep 0.05',
    'case "$*" in',
    '  *CloseNotification*) echo "()" ;;',
    '  *) n=$(cat "$GDBUS_COUNT" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$GDBUS_COUNT"; echo "(uint32 $n,)" ;;',
    'esac',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'gdbus'), stub, { mode: 0o755 });
  process.env.PATH = dir + ':' + oldPath;
});

after(() => {
  process.env.PATH = oldPath;
  fs.rmSync(dir, { recursive: true, force: true });
});

async function run(doneTitle) {
  const log = path.join(dir, 'log-' + Math.random().toString(36).slice(2));
  process.env.GDBUS_LOG = log;
  process.env.GDBUS_COUNT = log + '.count';
  const lp = new LiveProgress('icon');
  lp.progress('recv', 'Receiving', 'file.zip', 50);
  lp.done('recv', doneTitle, 'file.zip'); // synchronously: the progress id is not known yet
  const deadline = Date.now() + 3000;
  for (;;) {
    const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
    if (lines.length >= 2) return lines;
    if (Date.now() > deadline) throw new Error('gdbus stub saw only: ' + lines.join(' | '));
    await new Promise((r) => setTimeout(r, 10));
  }
}

test('done during the progress call replaces that notification', async () => {
  const lines = await run('Received');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Notifications\.Notify 'TwinDesk' 0 /);
  // The stub gave the progress notification id 1; the done Notify must replace it, not 0.
  assert.match(lines[1], /Notifications\.Notify 'TwinDesk' 1 /);
});

test("done with '' title during the progress call closes that notification", async () => {
  const lines = await run('');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Notifications\.Notify 'TwinDesk' 0 /);
  assert.match(lines[1], /Notifications\.CloseNotification 1$/);
});
