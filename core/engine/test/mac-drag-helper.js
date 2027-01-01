#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Stand in for the crossing's copy of the helper. Only that copy gets kvmConfig.
'use strict';
const fs = require('fs'), path = require('path');
const file = name => path.join(process.env.TD_DRAG_DIR, name);
const say = m => process.stdout.write(JSON.stringify(m) + '\n');
let input;
require('readline').createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line);
  if (m.cmd === 'kvmConfig' && !input) {
    input = setInterval(() => {
      if (!fs.existsSync(file('event'))) return;
      const events = JSON.parse(fs.readFileSync(file('event')));
      fs.unlinkSync(file('event'));
      events.forEach(say);
    }, 10);
  }
  if (input) fs.appendFileSync(file('commands'), line + '\n');
  if (m.id) say({ id: m.id, ok: true });
}).on('close', () => process.exit(0));
say({ event: 'ready' });
