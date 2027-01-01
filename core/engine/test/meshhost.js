// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's JavaScript host for several devices ({linux,windows,mac}/mesh/server.js) behind meshhost.cpp's words.
// node meshhost.js <folder> <os> <port>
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
for (const f of ['tailnet', 'lanaddrs']) require(path.join(ROOT, 'shared', `${f}.js`)).mine = () => undefined;
const Quiet = require(path.join(ROOT, 'shared/quiet.js'));
if (os === 'mac') require(path.join(ROOT, 'mac/store.js')).init(dir);
const home = path.join(ROOT, { win: 'windows', mac: 'mac' }[os] || 'linux', 'mesh');
const { Server } = require(path.join(home, 'server.js')), { Pairing } = require(path.join(home, os === 'mac' ? 'pairing.js' : 'hostpair.js'));
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const server = new Server({ port: Number(port), ...(os === 'win' ? { pfx: fs.readFileSync(path.join(dir, 'id.pfx')), passphrase: 'x' } : { key: read('key.pem'), cert: read('cert.pem'), keyPem: read('key.pem'), certPem: read('cert.pem') }) });
server.fx2Port = () => 4242;
const pairing = new Pairing(server, { id: 'HOST', name: 'Höst', macId: 'HOST', macName: 'Höst', fp: read('fp') });
const who = (c) => (c ? c.deviceId || '' : '');
pairing.on('request', () => say(['request', pairing.pendingView()]));
server.on('client', (c) => say(['client', c.name, c.os, c.deviceId]));
server.on('closed', (c, unexpected) => say(['closed', !!c.authed, !!unexpected, who(c)]));
server.on('message', (m, c) => say(['message', m, who(c)]));
server.on('t:phone.info', (m, c) => say(['phoneInfo', m, who(c)]));
server.on('transport', (c) => say(['transport', c.transport, !!c.alt, who(c)]));
server.on('parted', (c) => say(['parted', who(c)]));
server.on('forget', (id) => say(['forget', id]));
server.on('listening', () => say(['listening', server.https.address().port]));
server.on('listenError', (e) => say(['listenError', e.code]));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const o = JSON.parse(l);
  if (o.op === 'respond') pairing.respond(o.allow);
  else if (o.op === 'forget') pairing.forget(o.id);
  else if (o.op === 'grant') say(['grant', pairing.grantFor(o.who)]);
  else if (o.op === 'release') server.release(o.id ? server.clients.get(o.id) || null : undefined);
  else if (o.op === 'releasePhone') server.releasePhone(o.id ? server.clients.get(o.id) || (os === 'mac' ? { deviceId: o.id } : null) : undefined);
  else if (o.op === 'primary') server.setPrimary(o.id);
  else if (o.op === 'busy') server.setBusy(o.id, o.on);
  else if (o.op === 'sleep') say(['slept', server.sleep ? server.sleep(o.on) : []]);
  else if (o.op === 'hold') Quiet.hold(o.key, o.on);
  else if (o.op === 'send') { if (o.id) server.send(server.clients.get(o.id), o.m); else server.sendToClient(o.m); }
  else if (o.op === 'fx') server.fx2Wait = o.on ? () => new Promise((ok) => setTimeout(ok, 60)) : null;
  else if (o.op === 'ble') server.blePorts.set(o.port, 0);
  else if (o.op === 'status') say(['status', server.sockets.size, [...server.clients.keys()], who(server.current)]);
}).on('close', () => process.exit(0));
