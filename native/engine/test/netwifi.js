// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's shared/netlink.js behind netwifi.cpp's words, with radios, a session and a clock that are made up.
'use strict';
const path = require('path');
const os = require('os');
const file = path.join(__dirname, '../../../shared/netlink.js');
let time = 0, seq = 0, log = [], net = null, cfg = {}, starts = [];
const timers = new Map(), imm = setImmediate, say = (...l) => log.push(JSON.parse(JSON.stringify(l)));
Date.now = () => time;
global.setTimeout = (fn, ms) => { const t = { n: ++seq, at: time + Math.max(1, ms || 0), fn, unref() {} }; timers.set(t.n, t); return t; };
global.setInterval = (fn, ms) => { const t = global.setTimeout(() => { t.at = time + ms; t.n = ++seq; timers.set(t.n, t); fn(); }, ms); return t; };
global.clearTimeout = global.clearInterval = (t) => { if (t) timers.delete(t.n); };
const settled = () => new Promise((ok) => imm(ok));
async function forward(ms) { for (const end = time + ms; ;) { const t = [...timers.values()].filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.n - b.n)[0]; if (!t) { time = end; return; } time = Math.max(time, t.at); timers.delete(t.n); t.fn(); await settled(); } }
console.log = (s) => say('log', s);
os.networkInterfaces = () => { const o = {}; for (const i of cfg.ifaces || []) (o[i.name] ||= []).push({ family: 'IPv4', address: i.address, internal: i.internal }); return o; };
const radio = (which) => ({ can: () => !!cfg[which], start: (ssid, pass) => { say(`${which}.start`, ssid, pass); return new Promise((ok, no) => starts.push([ok, no])); }, stop: async () => say(`${which}.stop`) });
const DO = {
  start(m) {
    timers.clear(); time = 1700000000000; cfg = m.cfg; log = []; starts = [];
    delete require.cache[file];
    const { NetLink } = require(file);
    net = new NetLink({ os: cfg.os, send: (x) => say('send', x), current: () => cfg.current, host: radio('host'), join: radio('join'), band5: () => cfg.band5, hotspot: (why, peer) => peer === 'android' && why === 'hotspot', cable: () => !!cfg.cable, fallback: () => !!cfg.fallback });
    net.on('change', () => say('change')); net.on('dropped', () => say('dropped'));
  },
  cfg(m) { Object.assign(cfg, m.cfg); }, forward: (m) => forward(m.ms),
  radio(m) { const s = starts[m.k % (starts.length || 1)]; if (s) m.error ? s[1](new Error(m.error)) : s[0](); },
  msg(m) { net.onMessage(m.m); }, need(m) { net.need(m.why, m.idle).then((ok) => say('needed', m.why, ok)); }, release(m) { net.release(m.why); }, touch(m) { net.touch(m.why); },
  hold(m) { say('held', net.holdOut(m.m, (x) => say('later', x))); }, spot(m) { net.joinHotspot(m.ssid, m.pass).then((ok) => say('spot', ok)); },
};
require('readline').createInterface({ input: process.stdin }).on('line', (l) => { queue = queue.then(() => one(JSON.parse(l))); }).on('close', () => queue.then(() => process.exit(0)));
let queue = Promise.resolve();
async function one(m) {
  if (DO[m.op]) await DO[m.op](m); else net[m.op]();
  for (let k = 0; k < 3; k++) await settled();
  process.stdout.write(`${JSON.stringify([log, net.view, net.possible])}\n`); log = [];
}
