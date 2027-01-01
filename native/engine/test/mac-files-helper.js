#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Stand in for the Mac's helper in app-macfiles.js. Who's in front is what the test says (<data>/front); the files on the
// clipboard are read by the real helper from the real pasteboard; the keys are written down, not pressed.
'use strict';
const cp = require('child_process'), fs = require('fs'), path = require('path');
const file = (name) => path.join(process.env.TD_FILES_DIR, name);
const say = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const lines = (from, fn) => require('readline').createInterface({ input: from }).on('line', fn);
let real = null, input = null;
function pasteboard(id) {
  if (!real) {
    real = cp.spawn(process.env.TD_REAL_HELPER, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    lines(real.stdout, (line) => {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      if (!m.id || m.event) return;
      let front = '';
      try { front = fs.readFileSync(file('front'), 'utf8'); } catch {}
      say({ ...m, front });
    });
  }
  real.stdin.write(JSON.stringify({ id, cmd: 'fileSource' }) + '\n');
}
lines(process.stdin, (line) => {
  const m = JSON.parse(line);
  if (m.cmd === 'kvmConfig' && !input) input = setInterval(() => {
    if (!fs.existsSync(file('event'))) return;
    const events = JSON.parse(fs.readFileSync(file('event')));
    fs.unlinkSync(file('event'));
    events.forEach(say);
  }, 10);
  fs.appendFileSync(file('commands'), line + '\n');
  if (m.cmd === 'fileSource') return pasteboard(m.id);
  if (m.id) say({ id: m.id, ok: true });
}).on('close', () => { if (real) real.kill(); process.exit(0); });
say({ event: 'ready' });
