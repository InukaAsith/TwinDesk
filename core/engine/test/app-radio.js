#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Linux helper with a radio that isn't one, for app-near.js: TD_REAL is the helper, and does everything but ble* and blp*; those go
// over a socket (TD_AIR) to the other computer's. TD_SELF: this one's address.
'use strict';
const cp = require('child_process'), net = require('net'), { TD_REAL, TD_AIR, TD_SELF: me } = process.env;
const real = cp.spawn(TD_REAL, process.argv.slice(2), { stdio: ['pipe', 'pipe', 'inherit'] });
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`), lines = (s, fn) => require('readline').createInterface({ input: s }).on('line', fn);
real.stdout.on('data', (d) => process.stdout.write(d)); real.on('exit', (c) => process.exit(c || 0)); real.stdin.on('error', () => {});
let air = null, seen = null, info = '', scanning = false;
const there = (m) => { if (air) air.write(`${JSON.stringify(m)}\n`); };
const look = () => { if (scanning && seen && seen.info) say({ event: 'ble.found', dev: seen.dev, info: seen.info }); };
function heard(m) {
  if (m.op === 'info') { seen = m; look(); }
  else if (m.op === 'event') say(m.m);
}
function radio() {
  if (air) return;
  air = net.connect(TD_AIR); air.on('error', () => {}); lines(air, (l) => heard(JSON.parse(l)));
  setInterval(() => there({ op: 'info', dev: me, info }), 300);
}
const DO = {
  bleStart(m) { info = m.info; say({ event: 'ble.state', state: 'on' }); }, bleStop() { info = ''; }, bleHold(m) { if (!m.advertise) info = ''; },
  bleScan(m) { scanning = m.on; look(); },
  bleOpen(m) { there({ op: 'event', m: { event: 'ble.guest', dev: me, hello: JSON.parse(m.hello) } }); there({ op: 'event', m: { event: 'ble.open', dev: me } }); setTimeout(() => say({ event: 'ble.opened', dev: m.dev }), 100); },
  bleClose() { there({ op: 'event', m: { event: 'ble.close', dev: me } }); },
  bleCtrl(m) { const x = JSON.parse(m.msg); there({ op: 'event', m: { event: x.op === 'closed' ? 'ble.close' : `ble.${x.op}`, ...x, dev: me } }); },
  bleSend(m) { const n = Buffer.from(m.data, 'base64').length; there({ op: 'event', m: { event: 'ble.data', dev: me, data: m.data } }); setTimeout(() => say({ event: 'ble.sent', dev: m.dev, bytes: n }), n / 100); },
};
lines(process.stdin, (l) => {
  const m = JSON.parse(l);
  if (!/^bl[ep]/.test(m.cmd)) return real.stdin.write(`${l}\n`);
  radio();
  if (DO[m.cmd]) DO[m.cmd](m);
  if (m.id) say({ id: m.id, ok: true });
}).on('close', () => real.stdin.end());
