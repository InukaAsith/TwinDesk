// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's mac/link.js behind solo.cpp's words. node solo.js <the hosts>
'use strict';

const path = require('path');
const Module = require('module');
const [stored] = process.argv.slice(2);
const ROOT = path.join(__dirname, '../../..'), WS = process.env.WS_MODULE;
const load = Module._load;
Module._load = function (n, ...r) { return load.call(this, n === 'ws' ? WS : n, ...r); };
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
console.log = () => {};
const Tailnet = require(path.join(ROOT, 'shared/tailnet.js')), pick = Tailnet.pick;
let tail = false, blocked = false, last = '';
const seen = {};
Tailnet.pick = (o) => pick({ ...o, on: tail, here: () => ['100.64.0.9'] });
const store = require(path.join(ROOT, 'mac/store.js'));
store.read = () => JSON.parse(stored);
store.write = (f, l) => say(['save', l]);
const Quiet = require(path.join(ROOT, 'shared/quiet.js'));
const { Link } = require(path.join(ROOT, 'mac/link.js'));
const link = new Link({ macId: 'me', macName: 'Mé' }, { canConnect: () => !blocked, resolve: (id) => seen[id] || null });
link.on('change', () => { const t = JSON.stringify(['state', link.view()]); if (t !== last) { last = t; process.stdout.write(`${t}\n`); } });
link.on('welcome', (c) => say(['event', 'welcome', c.deviceId, c.name]));
link.on('closed', () => say(['event', 'closed', link.authed]));
link.on('message', (m) => say(['message', m]));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const o = JSON.parse(l);
  switch (o.op) {
    case 'start': return link.start();
    case 'stop': return link.stop();
    case 'pair': return link.startPairing(o);
    case 'confirm': return link.confirmCode();
    case 'cancel': return link.cancelPair();
    case 'disconnect': return link.disconnect();
    case 'connect': return link.connect(o.takeover, o.prefer);
    case 'forget': return link.forget(o.id);
    case 'poke': return link.poke();
    case 'send': return link.send(o.m);
    case 'seen': seen[o.id] = o.v; return;
    case 'blocked': blocked = o.on; return;
    case 'tailnet': tail = o.on; return;
    case 'hold': return Quiet.hold(o.key, o.on);
  }
}).on('close', () => process.exit(0));
