// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's discovery.js behind finder.cpp's words. node finder.js <linux|windows> <{udp, standard, ifaces, gateways, rc}>
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const [sys, given] = process.argv.slice(2);
const set = JSON.parse(given), ROOT = path.join(__dirname, '../../..');
// shared/lanaddrs.js's and shared/tailnet.js's.
function own(l) {
  const f = {}, was = os.networkInterfaces, T = require.resolve(ROOT + '/shared/tailnet.js'), A = require(ROOT + '/shared/lanaddrs.js');
  for (const [n, address] of l) (f[n] = f[n] || []).push({ family: address.includes(':') ? 'IPv6' : 'IPv4', internal: false, address });
  os.networkInterfaces = () => f, delete require.cache[T];
  const tail = require(T).mine();
  os.networkInterfaces = was, delete require.cache[T];
  return [A.mine(f), A.mine(f, { preferDirect: true, platform: 'darwin' }), tail];
}
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const onWindows = (peer, l) => new Function('link', 'interfaces', 'isIPv4', 'ipToInt', `${/function ownAddresses\(\) \{[\s\S]*?\n\}/.exec(fs.readFileSync(path.join(__dirname, '../../../windows/main.js'), 'utf8'))[0]}; return ownAddresses();`)({ snapshot: () => ({ link: { address: peer } }) }, () => l.slice(), L.isIPv4, L.ipToInt); // today's, out of its file
const mac = sys === 'mac', rank = (a) => ({ 1: 3, 2: 2, 3: 2 }[a.split('.')[2]] || 1);
console.error = (...a) => say(['log', a.join(' ')]);
let ports = '';
cp.execFile = (f, a, o, cb) => cb(null, /networksetup/.test(f) ? ports : set.gateways); // route print
const use = (l) => { os.networkInterfaces = () => { const o = {}; for (const [n, address, netmask] of l) (o[n] = o[n] || []).push({ family: 'IPv4', internal: false, address, netmask }); return o; }; };
use(set.ifaces);
const P = require(path.join(ROOT, 'shared/protocol.js')), Ports = require(path.join(ROOT, 'shared/ports.js'));
const D = require(path.join(ROOT, sys, 'discovery.js'));
const L = require(path.join(ROOT, 'linux/discovery.js'));
const STANDARD = P.DISCOVERY_PORT;
P.DISCOVERY_PORT = set.standard;
Ports.use({ udpPort: set.udp });
const Lan = require(path.join(ROOT, 'shared/lantype.js'));
const d = mac ? new D.Discovery({ macId: 'me', macName: 'Mé', fp: 'ab' }, 47800, { rc: set.rc, rankAddress: rank }) : new D.Discovery({ id: 'me', name: 'Mé', fp: 'ab', port: 47800, rc: set.rc });
let near = [];
const still = ({ dialPort, addrs, ...x } = {}) => (x.id !== undefined ? JSON.parse(JSON.stringify({ ...x, ...('lastSeen' in x || addrs ? { lastSeen: 0 } : {}), dialPort, ...(addrs ? { addrs: [...addrs.values()].map(({ address, port }) => ({ address, port })) } : {}) })) : null);
d.on('change', () => say(['change', d.list(), { ...d.status }]));
d.on('invite', (x) => say(['invite', still(x)]));
if (mac) d.extra = { list: () => near, invite: (id, person) => say(['ble', id, person]) };
else d.extras.push({ list: () => near, invite: (id, person) => say(['ble', id, person]), clearInvite: (id) => say(['ble clear', id]) });
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const o = JSON.parse(l);
  switch (o.op) {
    case 'start': return d.start();
    case 'stop': d.stop(); return say(['stopped']);
    case 'list': return say(['list', d.list(), { ...d.status }]);
    case 'get': return say(['get', still(d.get(o.a) || undefined), mac ? null : d.near(o.a)]);
    case 'clear': return d.clearInvite && d.clearInvite(o.a);
    case 'probe': return d.probe(o.a);
    case 'invite': return d.invite(o.a, o.auto);
    case 'refresh': return d.refresh();
    case 'ask': return d.ask(o.a).then((x) => say(['asked', o.a, still(x || undefined)]));
    case 'ifaces': return use(o.l);
    case 'near': near = o.l; return;
    case 'self': d.self.fp = o.a; d.self.port = o.port; return;
    case 'lan': { // shared/lantype.js, all three systems
      const f = {};
      for (const [n, address, netmask] of o.l) (f[n] = f[n] || []).push({ family: 'IPv4', internal: false, address, netmask });
      ports = o.ports; Lan.refreshPorts(); Lan.kindOf('x', 'darwin');
      return say(['lan', Lan.ifaceFor(o.a, f), ...o.l.map(([n]) => Lan.kindOf(n, 'darwin')), ...['linux', 'win32'].map((p) => Lan.rankOf(o.a, { ifaces: f, platform: p, ports: o.names })), Lan.rankOf(o.a, { ifaces: f, platform: 'darwin' }), ...o.l.map(([n]) => Lan.kindOf(n, 'win32', o.names)), ...own(o.own)]);
    }
    case 'quiet': d.wantProbes = false; return;
    case 'pure': {
      const l = o.l.map(([name, address, netmask]) => ({ name, address, netmask }));
      P.DISCOVERY_PORT = STANDARD;
      const s = Ports.settings(o.app), g = [];
      P.DISCOVERY_PORT = set.standard;
      for (const m of set.gateways.matchAll(/0\.0\.0\.0\s+0\.0\.0\.0\s+([0-9.]+)/g)) if (D.isIPv4(m[1]) && !m[1].startsWith('127.') && !m[1].startsWith('0.') && !g.includes(m[1])) g.push(m[1]);
      return say(['pure', L.rankAddresses(l, o), onWindows(o.peer, l), L.defaultIface(o.routes), L.ifaceChoices(l), s.tcpPort || P.PORT, s.udpPort || STANDARD, s.onePort, g]);
    }
  }
}).on('close', () => process.exit(0));
