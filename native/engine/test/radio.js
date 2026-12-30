// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's shared/blepipe.js and blepolicy.js behind radio.cpp's words, with a helper and a clock that are made up.
'use strict';
const path = require('path');
const { EventEmitter } = require('events');
const root = path.join(__dirname, '../../..');
const realSet = setTimeout, imm = setImmediate;
let time = 1700000000000, seq = 0;
const timers = new Map();
Date.now = () => time;
global.setTimeout = (fn, ms) => { const t = { n: ++seq, at: time + Math.max(1, ms || 0), fn, unref() { return t; } }; timers.set(t.n, t); return t; };
global.setInterval = (fn, ms) => { const t = global.setTimeout(function again() { t.at = time + ms; t.n = ++seq; timers.set(t.n, t); fn(); }, ms); return t; };
global.clearTimeout = global.clearInterval = (t) => { if (t) timers.delete(t.n); };
const forward = (ms) => { for (const end = time + ms; ;) { const t = [...timers.values()].filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.n - b.n)[0]; if (!t) { time = end; return; } time = Math.max(time, t.at); timers.delete(t.n); t.fn(); } };
console.log = () => {};
const B = require(path.join(root, 'shared/blepipe.js')), Policy = require(path.join(root, 'shared/blepolicy.js'));

let log = [], data = {}, cfg = {}, it = null, server = null, quiet = null, port = 0;
const say = (...l) => log.push(JSON.parse(JSON.stringify(l)));
let helper;
const make = () => Object.defineProperty(Object.assign(new EventEmitter(), {
  send(cmd, args) {
    if (this !== helper) return false; // the last script's, still ending
    if (!helper.running) return false;
    if (cmd === 'bleSend' || cmd === 'blpSend') { const b = Buffer.from(args.data, 'base64'); data[args.dev] = (data[args.dev] || '') + b.toString('hex'); if (cfg.ack) imm(() => helper.emit('event', cmd === 'bleSend' ? 'ble.sent' : 'blp.sent', { dev: args.dev, bytes: b.length })); return true; }
    say('send', cmd, args || {}); return true;
  },
  request(cmd, args, ms) { if (!helper.running) return Promise.reject(new Error('helper not running')); say('request', cmd, args || {}, cmd === 'bleStart' ? ms : 0); const why = cmd === 'bleStart' ? cfg.fail : ''; return why ? Promise.reject(new Error(why)) : Promise.resolve({}); },
}), 'running', { get: () => cfg.running !== false });
const DO = {
  start(m) {
    log = []; timers.clear(); time = 1700000000000; if (it && it.pipes) for (const p of it.pipes.values()) p.close();
    helper = make(); cfg = m.cfg; data = {}; port = m.port; server = { get port() { return port; } }; quiet = Policy.wifiQuiet();
    const info = () => cfg.info;
    if (m.kind === 'host') it = new B.BleHost({ helper, server, info, enabled: () => cfg.enabled, accept: (g) => !(cfg.refuse || []).includes(g.id), hold: () => cfg.hold, holdAds: () => cfg.ads, keepTrying: () => cfg.keep });
    if (m.kind === 'guest') it = new B.BleGuest({ helper, hello: info });
    if (m.kind === 'look') it = new B.BleLook({ helper, self: info });
    if (m.kind === 'phones') it = new B.BlePhones({ helper, server, hello: info });
    it.on('change', () => say('change')); it.on('state', (s) => say('state', s)); it.on('invite', (id) => say('invite', id));
  },
  cfg(m) { Object.assign(cfg, m.cfg); if (m.autoLink !== undefined) it.autoLink = m.autoLink; },
  ev(m) { helper.emit('event', m.name, m.m); }, ready() { helper.emit('ready'); }, forward(m) { forward(m.ms); },
  apply() { it.apply(); }, invite(m) { say('invited', !!it.invite(m.id, m.user)); }, scan(m) { it.scan(m.on); }, burst(m) { it.burst(m.ms); },
  look(m) { it.look(m.on !== undefined ? m.on : m.addr, m.steady); }, linked(m) { say('linked', it.linked(m.id)); },
  open(m) { it.open(m.id).then((p) => say('opened', '', p), (e) => say('opened', e.message, 0)); },
  clear(m) { it.clearInvite(m.id); }, drop() { it.drop(); }, trim() { it.trim(); }, stop() { it.stop(); },
  policy(m) { const now = Date.now; Date.now = () => m.now; const p = Policy.blePolicy({ enabled: () => m.on, windowOpen: () => m.window, current: () => (m.session ? { transport: m.ble ? 'ble' : 'ip' } : null), ended: m.ended });
    say('policy', p.look, p.keep, p.hold, Policy.provenPath(m.moved, m.rx), quiet({ on: m.on, current: () => (m.session ? { transport: m.ble ? 'ble' : 'ip', address: m.address } : null), onGroup: () => m.group })); Date.now = now; },
  sync() {},
};
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  DO[m.op](m);
  realSet(() => { process.stdout.write(`${JSON.stringify([log, it.list(), it.radio && typeof it.radio === 'string' ? it.radio : '', server.blePorts ? server.blePorts.size : 0, B.backlog(), data])}\n`); log = []; }, m.wait || 12);
}).on('close', () => process.exit(0));
