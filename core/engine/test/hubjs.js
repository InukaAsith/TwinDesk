// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's hub.js, session.js, autojoin.js and what's under them, behind hub.cpp's words. node hubjs.js <folder> <id> <name> <linux|win>
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');
const [dir, id, name, os] = process.argv.slice(2);
const ROOT = path.join(__dirname, '../../..'), WS = path.resolve(process.env.WS_MODULE || path.join(__dirname, '../out/node_modules/ws'));
const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { app: { getPath: () => dir } } : load.call(this, n === 'ws' ? WS : n, ...r); };
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
console.log = console.error;
require(path.join(ROOT, 'shared/inputlane.js')).linkLane = () => null;
for (const f of ['tailnet', 'lanaddrs']) require(path.join(ROOT, 'shared', `${f}.js`)).mine = () => undefined;
require(path.join(ROOT, 'shared/tailnet.js')).pick = (o) => o.address;
const mac = os === 'mac', home = path.join(ROOT, mac ? 'mac' : os === 'win' ? 'windows' : 'linux', 'mesh');
if (mac) require(path.join(ROOT, 'mac/store.js')).init(dir);
const { Server } = require(path.join(home, 'server.js')), { Pairing } = require(path.join(home, mac ? 'pairing.js' : 'hostpair.js')), { LinkManager } = require(path.join(home, 'links.js'));
const { Hub } = require(path.join(home, 'hub.js')), { AutoJoin } = require(path.join(home, 'autojoin.js')), { Mesh } = require(path.join(ROOT, 'shared/mesh.js'));
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const device = { id, name };
const server = new Server({ port: 0, key: read('key.pem'), cert: read('cert.pem'), keyPem: read('key.pem'), certPem: read('cert.pem'), ...(os === 'win' ? { pfx: fs.readFileSync(path.join(dir, 'id.pfx')), passphrase: 'x' } : {}) });
const pairing = new Pairing(server, { id, name, macId: id, macName: name, fp: read('fp') });
const links = new LinkManager({ device, inboundWaitMs: 600 });
const mesh = new Mesh({ selfId: id });
let join = true;
const hub = new Hub({ device, links, mesh });
hub.on('selected', (x) => say(['selected', x || '']));
hub.sessions.on('session', (s) => {
  let again = false;
  s.onLife((up, replaced) => { if (up) say(['up', s.id, s.displayName(), s.peerOs, s.meshCapable, s.hosting ?? s.hostUp, again]); else say(['down', s.id, !!replaced]); again = !up && !!replaced; });
  s.tap((m, ws) => { if (!/^mesh\./.test(m.t)) say(['message', s.id, m, !!ws && ws === (s.linkUp ? s.link.ws : s.ctx && s.ctx.ws)]); return true; });
});
server.on('listening', () => say(['listening', server.port]));
pairing.on('request', () => { const v = pairing.pendingView(); say(['request', (v && v.code) || null]); });
hub.attachHost(server, pairing);
const peer = mac ? new (require(path.join(home, 'peer.js')).Peer)(hub.facade, server) : hub.facade;
new AutoJoin({ hub, mesh, pairing, links, server, identity: { macId: id, macName: name, fp: read('fp') }, enabled: () => join, addrs: () => ['127.0.0.1'] });
hub.start();
// What the Mac's pages don't read: an id while pairing, and which end of a pair a device is, which it says the other way round.
function shown(v) {
  if (!mac) return v;
  if (v.pairing && v.pairing.phase !== 'request' && !('id' in v.pairing)) v.pairing.id = '';
  const held = new Set(links.list().filter((l) => l.pairing).map((l) => l.pairing.macId));
  const other = (x) => { x.role = x.role === 'host' ? 'guest' : 'host'; };
  if (v.session) other(v.session);
  for (const p of v.peers) if (p.connected) other(p); else p.role = mesh.known().some((k) => k.id === p.id) && !held.has(p.id) && !pairing.list().some((g) => g.id === p.id) ? '' : held.has(p.id) ? 'guest' : 'host';
  return v;
}
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.op === 'pair') hub.startPairing({ address: '127.0.0.1', port: m.port, macName: m.name });
  else if (m.op === 'confirm') hub.confirmCode();
  else if (m.op === 'respond') hub.respondPair(m.allow);
  else if (m.op === 'cancel') hub.cancelPair();
  else if (m.op === 'forget') hub.forgetPeer(m.id);
  else if (m.op === 'select') say(['chosen', hub.select(m.id)]);
  else if (m.op === 'disconnect') peer.disconnect();
  else if (m.op === 'connect') mac ? hub.links.get(hub.selectedId)?.connect(m.over) : hub.facade.connect(m.over);
  else if (m.op === 'busy') hub.setBusy(m.id, m.on);
  else if (m.op === 'send') say(['sent', hub.bus.send(m.id, m.m)]);
  else if (m.op === 'join') join = m.on;
  else if (m.op === 'view') say(['view', shown(hub._snapshot()), mesh.peers().map((e) => [e.id, e.mesh]), hub.selectedId || '']);
}).on('close', () => process.exit(0));
