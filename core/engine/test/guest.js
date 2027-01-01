// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's JavaScript link.js behind guest.cpp's words. node guest.js <linux|windows> <mesh|one> <the pairing>
'use strict';

const path = require('path');
const Module = require('module');
const [sys, mesh, stored] = process.argv.slice(2);
const ROOT = path.join(__dirname, '../../..'), WS = process.env.WS_MODULE;
const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { app: { getPath: () => '/nonexistent' } } : load.call(this, n === 'ws' ? WS : n, ...r); };
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
console.log = () => {};
if (mesh === 'mesh') require(path.join(ROOT, 'shared/inputlane.js')).linkLane = () => null;
const Tailnet = require(path.join(ROOT, 'shared/tailnet.js')), pick = Tailnet.pick;
let tail = false, seen = null, blocked = false, busy = true, partner = false, near = false, pipe = 0, last = '';
Tailnet.pick = (o) => pick({ ...o, on: tail, here: () => ['100.64.0.9'] });
const Quiet = require(path.join(ROOT, 'shared/quiet.js'));
const Link = require(path.join(ROOT, sys, mesh === 'mesh' ? 'mesh' : '', 'link.js'));
const rank = (a) => (a.startsWith('127.0.0.') ? Number(a.split('.')[3]) : a.startsWith('127.') || !a.includes('.') ? 0 : 200); // the last number: how good its network is
const Mac = sys === 'mac' ? { rankAddress: rank, getIfaces: () => JSON.parse(process.env.IFACES || '{}'), upgradeCooldownMs: 3500, upgradeTimeoutMs: 1200 } : {};
const link = new (Link.Link || Link)({ ...Mac,
  device: { id: 'me', name: 'Mé' }, blocked: () => blocked, busy: () => busy, partner: () => partner, resolveAddress: () => seen,
  store: { load: () => JSON.parse(stored), save: (p) => say(['save', p]), clear: () => say(['clear']) },
  ble: { get: () => (near ? {} : null), open: () => (pipe ? Promise.resolve(pipe) : Promise.reject(new Error('the pipe broke'))), lastDown: 0 },
});
link.onState(() => {
  const s = link.snapshot(), t = JSON.stringify(['state', { state: 0, message: 0, ...s.link, rtt: null }, s.pairing, s.paired]);
  if (t !== last) { last = t; process.stdout.write(`${t}\n`); }
});
for (const t of ['welcome', 'closed', 'transport']) link.on(t, () => say(['event', t, link.authed, link.authed ? link.transport || 'ip' : '']));
if (sys === 'mac') link.onAny = (m) => ['clip', 'rtc.offer', 'k.mm'].includes(m.t) && say(['message', m]);
else for (const t of ['clip', 'rtc.offer', 'k.mm']) link.on(t, (m) => say(['message', m]));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const o = JSON.parse(l);
  switch (o.op) {
    case 'start': return link.start();
    case 'pair': return link.startPairing(o);
    case 'confirm': return link.confirmCode();
    case 'cancel': return link.cancelPair();
    case 'disconnect': return link.disconnect();
    case 'connect': return link.connect(o.takeover);
    case 'forget': return link.forget();
    case 'yield': return link.yieldSession();
    case 'poke': return link.poke();
    case 'destroy': return link.destroy && link.destroy();
    case 'route': return link.setRoute && link.setRoute(o.address);
    case 'send': return say(['sent', link.send(o.m)]);
    case 'seen': seen = o.v && o.v.addrs ? { ...o.v, addrs: new Map(o.v.addrs.map((a, k) => [k, a])) } : o.v; if (o.better) link.upgradeIfBetter(seen); return;
    case 'blocked': blocked = o.on; return;
    case 'busy': busy = o.on; partner = !!o.partner; return;
    case 'tailnet': tail = o.on; return;
    case 'ble': near = o.near; pipe = o.port || 0; return;
    case 'hold': return Quiet.hold(o.key, o.on);
    case 'bleInput': link.bleInput = require(path.join(ROOT, 'shared/bleinput.js')); link.bleAgainAt = 0; return;
    case 'bleAgain': return link.bleAgain && link.bleAgain();
  }
}).on('close', () => process.exit(0));
