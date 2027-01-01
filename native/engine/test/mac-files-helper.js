#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Stand in for the Mac's helper in app-macfiles.js and app-machelper.js. Who's in front is what the test says (<data>/front); the files on the
// clipboard are read by the real helper from the real pasteboard; the keys are written down, not pressed.
'use strict';
const cp = require('child_process'), fs = require('fs'), path = require('path');
const file = (name) => path.join(process.env.TD_FILES_DIR, name);
const say = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const lines = (from, fn) => require('readline').createInterface({ input: from }).on('line', fn);
const answers = JSON.parse(process.env.TD_ANSWERS || '{}');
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
  // What it says by itself: 'event' is the crossing's, 'event2' the other one's. {end}: it crashes.
  const mine = m.cmd === 'kvmConfig' ? 'event' : m.cmd === 'usbWatch' ? 'event2' : '';
  if (mine && !input) input = setInterval(() => {
    if (!fs.existsSync(file(mine))) return;
    const events = JSON.parse(fs.readFileSync(file(mine)));
    fs.unlinkSync(file(mine));
    for (const e of events) e.end ? process.exit(3) : say(e);
  }, 10);
  fs.appendFileSync(file('commands'), JSON.stringify({ ...m, pid: process.pid }) + '\n');
  if (m.cmd === 'fileSource') return pasteboard(m.id);
  if (m.id) say({ id: m.id, ok: true, ...answers[m.cmd] });
}).on('close', () => { if (real) real.kill(); process.exit(0); });
say({ event: 'ready' });
