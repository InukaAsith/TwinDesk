// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's linux/wifi.js behind nmwifi.cpp's words: its waits 50 times shorter.
'use strict';
const path = require('path');
const HURRY = 50, real = setTimeout, now = Date.now, from = now();
global.setTimeout = (fn, ms) => real(fn, Math.max(1, ms / HURRY));
Date.now = () => from + (now() - from) * HURRY;
const { Wifi } = require(path.join(__dirname, '../../../linux/wifi.js'));
const say = (...l) => process.stdout.write(`${JSON.stringify(l)}\n`);
console.log = (s) => say('log', s);
let keep = process.argv[2] === 'keep';
const w = new Wifi({ keepWifi: () => keep, onChange: () => say('change') });
const told = (what, p) => p.then((v) => say(what, '', v === undefined ? null : v), (e) => say(what, e.message, null));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const [op, a, b] = JSON.parse(l);
  if (op === 'view') say('view', w.can(), w.canHost('mac'), w.canHost('android'), w.band5, w.side);
  else if (op === 'keep') keep = a;
  else if (op === 'ble') w.bleTimeout();
  else told(op, w[op](a, b));
}).on('close', () => process.exit(0));
