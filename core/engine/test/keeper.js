// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's mesh/links.js behind keeper.cpp's words. node keeper.js <linux|windows> <the folder> <{id, wait}>
'use strict';

const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const [sys, dir, given] = process.argv.slice(2);
const set = JSON.parse(given), ROOT = path.join(__dirname, '../../..'), WS = process.env.WS_MODULE;
const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { app: { getPath: () => dir } } : load.call(this, n === 'ws' ? WS : n, ...r); };
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
console.log = () => {};
require(path.join(ROOT, 'shared/inputlane.js')).linkLane = () => null;
require(path.join(ROOT, 'shared/tailnet.js')).pick = (o) => o.address;
if (sys === 'mac') require(path.join(ROOT, 'mac/store.js')).init(dir);
const store = require(path.join(ROOT, sys, 'mesh/store.js'));
const { LinkManager } = require(path.join(ROOT, sys, 'mesh/links.js'));
const guests = new Set(), here = new Map(), seen = {}, last = {};
let k, near = '', pipe = 0;
const rank = (a) => (a.startsWith('127.0.0.') ? Number(a.split('.')[3]) : 0);
const idOf = (l) => (l.pairing ? l.pairing.macId : null);
function fresh() {
  if (k) { k.removeAllListeners(); k.close(); }
  k = new LinkManager({ device: { id: set.id, name: 'Mé' }, hostPairing: { list: () => [...guests].map((id) => ({ id })) }, resolveAddress: (id) => seen[id] || null, inboundWaitMs: set.wait });
  if (sys === 'mac') { const make = k._newLink; k._newLink = function (e) { const l = make.call(k, e); l.rankAddress = rank; l.getIfaces = () => ({}); return l; }; for (const l of k.links.values()) { l.rankAddress = rank; l.getIfaces = () => ({}); } }
  k.bindServer(Object.assign(new EventEmitter(), { clients: here }));
  k.on('add', (l) => say(['add', l.pairing]));
  k.on('remove', (id) => say(['remove', id]));
  k.on('closed', (l) => say(['closed', idOf(l)]));
  k.on('welcome', (l, m) => say(['welcome', idOf(l), m]));
  k.on('change', (l) => {
    const p = l.pairState, t = JSON.stringify(['change', idOf(l), l.status.state, l.status.message, p ? [p.phase, p.id || '', p.route || '', p.error] : null]), who = JSON.stringify(idOf(l));
    if (last[who] !== t) { last[who] = t; process.stdout.write(`${t}\n`); }
  });
}
fresh();
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const o = JSON.parse(line), { id } = o, l = k.get(id);
  switch (o.op) {
    case 'start': return k.start();
    case 'close': return k.close();
    case 'fresh': return fresh();
    case 'pair': return say(['pairing', k.startPairing(o)]);
    case 'confirm': return k.confirmCode();
    case 'cancel': return k.cancelPair();
    case 'forget': return k.forget(id);
    case 'grant': return say(['grant', k.addGrant(o.g)]);
    case 'busy': return k.setBusy(id, o.on);
    case 'in': return k.inboundConnected(id);
    case 'out': return k.inboundDisconnected(id);
    case 'parted': { const c = { deviceId: id }, had = here.get(id); here.set(id, c); k.server.emit('parted', c); if (had) here.set(id, had); else here.delete(id); return; }
    case 'guest': o.on ? guests.add(id) : guests.delete(id); return;
    case 'here': o.on ? here.set(id, { deviceId: id }) : here.delete(id); return;
    case 'seen': seen[id] = o.v; return;
    case 'ble': if (!k.setBle) return; near = id; pipe = o.port || 0; return k.setBle({ get: (x) => (near && x === near ? {} : null), open: () => (pipe ? Promise.resolve(pipe) : Promise.reject(new Error('the pipe broke'))), lastDown: 0 });
    case 'poke all': return k.poke();
    case 'better': return k.checkBetterAddresses();
    case 'view': { const v = k.view(); delete v.status.rtt; return say(['view', v]); }
    case 'bleInput': return k.setBleInput && k.setBleInput(o.on ? require(path.join(ROOT, 'shared/bleinput.js')) : null);
    case 'connect': return l && l.connect();
    case 'disconnect': return l && l.disconnect();
    case 'poke': return l && l.poke();
    case 'send': return l && say(['sent', l.send(o.m)]);
    case 'guests': return say(['guests', store.read('paired.json', 'none')]);
    case 'list': return say(['list', k.list().map((x) => [idOf(x), x.status.state, x.authed, x.pairing, k.get(idOf(x)) === x]), k.pairState() ? k.pairState().phase : null, k.bleMissing ? k.bleMissing().map(idOf) : null, k.bleLive ? !!k.bleLive() : null]);
  }
}).on('close', () => process.exit(0));
