// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's JavaScript host (server.js, hostpair.js) behind host.cpp's words. node host.js <folder> <os> <port>
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');
const [dir, os, port] = process.argv.slice(2);
const ROOT = path.join(__dirname, '../../..'), WS = process.env.WS_MODULE;
const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { app: { getPath: () => dir } } : load.call(this, n === 'ws' ? WS : n, ...r); };
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
console.log = console.error;

Object.assign(require(path.join(ROOT, 'shared/ports.js')), { tcp: () => Number(port), one: () => !!process.env.ONE_PORT });
for (const [f, k] of [['tailnet', 'mine'], ['lanaddrs', 'mine'], ['relay', 'welcome']]) require(path.join(ROOT, 'shared', `${f}.js`))[k] = () => undefined;
const Quiet = require(path.join(ROOT, 'shared/quiet.js'));
const home = path.join(ROOT, os === 'win' ? 'windows' : os === 'mac' ? 'mac' : 'linux');
const { Server } = require(path.join(home, 'server.js')), { Pairing } = require(path.join(home, os === 'mac' ? 'pairing.js' : 'hostpair.js'));
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const tls = os === 'win' ? { pfx: fs.readFileSync(path.join(dir, 'id.pfx')), passphrase: 'x' } : { key: read('key.pem'), cert: read('cert.pem'), keyPem: read('key.pem'), certPem: read('cert.pem') };
if (os === 'mac') require(path.join(home, 'store.js')).init(dir);
const server = new Server(tls);
server.https.on('request', (q, r) => { r.writeHead(q.url === '/there' ? 200 : 404); r.end(); }); // as main.js does with the files
server.fx2Port = () => 4242;
server.fx2Wait = () => new Promise((ok) => setTimeout(ok, 600));
const pairing = new Pairing(server, { id: 'HOST', name: 'Höst', macId: 'HOST', macName: 'Höst', fp: read('fp') });
pairing.on('request', () => say(['request', pairing.pendingView()]));
server.on('client', (c) => say(['client', c.name, c.os, c.deviceId]));
server.on('closed', (c, unexpected) => say(['closed', c.authed, !!unexpected]));
server.on('message', (m) => say(['message', m]));
server.on('transport', (c) => say(['transport', c.transport, !!c.alt]));
server.on('forget', (id) => say(['forget', id]));
server.on('noreclaim', (id) => say(['noreclaim', id]));
server.on('phoneFree', () => say(['phoneFree']));
server.on('listening', () => say(['listening', server.https.address().port]));
server.on('listenError', (e) => say(['listenError', e.code]));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const o = JSON.parse(l);
  if (o.op === 'respond') pairing.respond(o.allow);
  else if (o.op === 'forget') pairing.forget(o.id);
  else if (o.op === 'expect') pairing.expect(o.id);
  else if (o.op === 'release') server.release();
  else if (o.op === 'releasePending') server.releasePending(o.id);
  else if (o.op === 'sleep') say(['slept', server.sleep ? server.sleep(o.on) : '']);
  else if (o.op === 'hold') Quiet.hold(o.key, o.on);
  else if (o.op === 'send') server.sendToClient(o.m);
  else if (o.op === 'fx') server.fxOn = o.on;
  else if (o.op === 'ble') server.blePorts.set(o.port, 0);
  else if (o.op === 'status') say(['status', server.sockets.size, !!server.current, server.phoneHolds()]);
}).on('close', () => process.exit(0));
