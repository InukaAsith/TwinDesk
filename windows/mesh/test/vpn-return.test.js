'use strict';
// Two computers linked, a VPN comes on on the one that dials, the other is off for hours and comes back
// (at its address, or at a new one): linked again by itself, with the VPN on all the while.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const os = require('node:os');
const { node, close, pair, linked, waitFor } = require('./lib/mesh.js');
const { Server } = require('../server.js');
const { route } = require('../../../shared/local-net.js');
const { Pairing } = require('../hostpair.js');
const { Sessions } = require('../session.js');
const { loadTestCert } = require('./lib/testcert.js');

const LOCAL = '127.0.0.5'; // the dialler's address on the local network
os.networkInterfaces = () => ({ Ethernet: [{ family: 'IPv4', internal: false, address: LOCAL, netmask: '255.0.0.0' }] });

// Which address Windows would connect from: ours, till the VPN is on.
route.platform = 'win32';
const vpn = (on) => { route.source = () => (on ? '10.8.0.2' : LOCAL); route.kept.clear(); };

// The tunnel: whatever doesn't leave from the local address never arrives.
function behindVpn(server, arrived) {
  server.https.prependListener('connection', (s) => {
    arrived.push(s.remoteAddress);
    if (s.remoteAddress !== LOCAL) s.destroy();
  });
}

// The host's TwinDesk started again: the same port, certificate and pairings.
async function startAgain(host) {
  const cert = loadTestCert();
  host.server = new Server({ pfx: cert.pfx, passphrase: cert.passphrase, port: host.port });
  await new Promise((r) => host.server.once('listening', r));
  host.pairing = new Pairing(host.server, { id: host.id, name: host.name, fp: cert.fp }, { storage: host.storage });
  host.links.bindServer(host.server);
  host.sessions = new Sessions({ links: host.links, server: host.server });
}

for (const [what, address, turn] of [
  ['at the same address', '127.0.0.1', 0],
  ['as the dialler was trying Windows’ choice', '127.0.0.1', 1],
  ['at a new address discovery sees', '127.0.0.2', 0],
]) {
  test(`off for hours, back ${what}: linked again with the VPN on`, async () => {
    vpn(false);
    const vpnPc = await node('VPN laptop');
    const host = await node('First laptop');
    try {
      await pair(vpnPc, host);
      await waitFor(() => linked(vpnPc, host), 'the first link');
      const link = vpnPc.links.get(host.id);

      vpn(true);
      host.server.close(); // turned off
      await waitFor(() => !link.authed && link.status.state === 'reconnecting', 'the dialler to notice');
      await waitFor(() => link.attempt >= 2, 'it to keep trying');
      link.attempt = 5000; // hours of it
      link.sourceAt.set(address, turn);

      const arrived = [];
      await startAgain(host);
      behindVpn(host.server, arrived);
      if (address !== '127.0.0.1') vpnPc.links.resolveAddress = (id) => (id === host.id ? { address, port: host.port } : null);
      await waitFor(() => linked(vpnPc, host), 'the link to come back', 15000);
      assert.equal(link.ws._socket.localAddress, LOCAL);
      assert.equal(link.ws.address, address);
      if (turn) assert.notEqual(arrived[0], LOCAL, 'the first try went into the tunnel');
    } finally {
      close(vpnPc, host);
    }
  });
}
