// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's discovery.js behind finder.cpp's words. node finder.js <linux|windows> <{udp, standard, ifaces, gateways, rc}>
'use strict';

const os = require('os');
const path = require('path');
const cp = require('child_process');
const [sys, given] = process.argv.slice(2);
const set = JSON.parse(given), ROOT = path.join(__dirname, '../../..');
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
console.error = (...a) => say(['log', a.join(' ')]);
cp.execFile = (f, a, o, cb) => cb(null, set.gateways); // route print
const use = (l) => { os.networkInterfaces = () => { const o = {}; for (const [n, address, netmask] of l) (o[n] = o[n] || []).push({ family: 'IPv4', internal: false, address, netmask }); return o; }; };
use(set.ifaces);
const P = require(path.join(ROOT, 'shared/protocol.js')), Ports = require(path.join(ROOT, 'shared/ports.js'));
const D = require(path.join(ROOT, sys, 'discovery.js'));
const L = require(path.join(ROOT, 'linux/discovery.js'));
const STANDARD = P.DISCOVERY_PORT;
P.DISCOVERY_PORT = set.standard;
Ports.use({ udpPort: set.udp });
const d = new D.Discovery({ id: 'me', name: 'Mé', fp: 'ab', port: 47800, rc: set.rc });
let near = [];
const still = (x) => (x ? JSON.parse(JSON.stringify({ ...x, lastSeen: 0 })) : null);
d.on('change', () => say(['change', d.list(), { ...d.status }]));
d.on('invite', (x) => say(['invite', still(x)]));
d.extras.push({ list: () => near, invite: (id, person) => say(['ble', id, person]), clearInvite: (id) => say(['ble clear', id]) });
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const o = JSON.parse(l);
  switch (o.op) {
    case 'start': return d.start();
    case 'stop': d.stop(); return say(['stopped']);
    case 'list': return say(['list', d.list(), { ...d.status }]);
    case 'get': return say(['get', still(d.get(o.a)), d.near(o.a)]);
    case 'clear': return d.clearInvite(o.a);
    case 'probe': return d.probe(o.a);
    case 'invite': return d.invite(o.a, o.auto);
    case 'refresh': return d.refresh();
    case 'ask': return d.ask(o.a).then((x) => say(['asked', o.a, still(x)]));
    case 'ifaces': return use(o.l);
    case 'near': near = o.l; return;
    case 'self': d.self.fp = o.a; d.self.port = o.port; return;
    case 'quiet': d.wantProbes = false; return;
    case 'pure': {
      const l = o.l.map(([name, address, netmask]) => ({ name, address, netmask }));
      P.DISCOVERY_PORT = STANDARD;
      const s = Ports.settings(o.app), g = [];
      P.DISCOVERY_PORT = set.standard;
      for (const m of set.gateways.matchAll(/0\.0\.0\.0\s+0\.0\.0\.0\s+([0-9.]+)/g)) if (D.isIPv4(m[1]) && !m[1].startsWith('127.') && !m[1].startsWith('0.') && !g.includes(m[1])) g.push(m[1]);
      return say(['pure', L.rankAddresses(l, o), L.defaultIface(o.routes), L.ifaceChoices(l), s.tcpPort || P.PORT, s.udpPort || STANDARD, s.onePort, g]);
    }
  }
}).on('close', () => process.exit(0));
