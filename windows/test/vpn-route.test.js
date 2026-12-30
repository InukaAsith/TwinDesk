'use strict';
// A VPN that adds its own route for the local network: Windows sends new connections there into the
// tunnel. The link dials from the local adapter's own address, which keeps them on the network.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const { WebSocketServer } = require('ws');
const { loadTestCert } = require('../mesh/test/lib/testcert.js');
const P = require('../../shared/protocol.js');

const v4 = (address, netmask = '255.255.255.0') => [{ family: 'IPv4', internal: false, address, netmask }];
let nics = {};
const { sourcesFor, route } = require('../../shared/local-net.js');
const realSource = route.source;
const VPN = '10.8.0.2';
// The adapters, and the address Windows would connect from (a VPN's: it has the route).
const set = (n, chosen = VPN) => {
  nics = n;
  os.networkInterfaces = () => nics; // a new function: shared/ifaces.js looks again
  route.platform = 'win32';
  route.source = () => chosen;
  route.kept.clear();
};
const until = async (f, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); } };
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}
const { LIMIT_MS } = require('../../shared/pairlimit.js');
const LINKS = { 'one-to-one': require('../link.js'), 'multi-device': require('../mesh/link.js') };

test('with the route taken by a VPN: our address on the network first, whatever the adapters are called', () => {
  // As reported: the VPN's adapter has an ordinary name.
  const reported = { 'Ethernet 3': v4('192.168.56.1'), 'Ethernet 2': v4('10.25.157.215', '255.255.252.0'), Ethernet: v4('10.105.18.60') };
  set(reported, '10.25.157.215');
  assert.deepEqual(sourcesFor('10.105.18.53'), ['10.105.18.60', '']);
  set(Object.fromEntries(Object.values(reported).map((v, i) => [`網路 ${i}`, v])), '10.25.157.215');
  assert.deepEqual(sourcesFor('10.105.18.53'), ['10.105.18.60', ''], 'renamed, or in another language');
  set({ VPN: v4('10.25.157.215', '255.0.0.0'), LAN: v4('10.105.18.60') }, '10.25.157.215');
  assert.deepEqual(sourcesFor('10.105.18.53'), ['10.105.18.60', ''], 'a VPN whose own network covers the local one');
  set({ 'Wi-Fi': v4('10.105.18.61'), Ethernet: v4('10.105.18.60'), VPN: v4('10.25.157.215') }, '10.25.157.215');
  assert.deepEqual(sourcesFor('10.105.18.53'), ['10.105.18.61', '10.105.18.60', ''], 'a cable and Wi-Fi: each');
});

test('otherwise Windows chooses, as ever', () => {
  const both = { 'Wi-Fi': v4('10.105.18.61'), Ethernet: v4('10.105.18.60'), Tailscale: v4('100.101.102.103', '255.255.255.255'), VPN: v4('10.25.157.215') };
  set(both, '10.105.18.60');
  assert.deepEqual(sourcesFor('10.105.18.53'), [''], 'no VPN, or one that leaves the network alone');
  set(both, '');
  assert.deepEqual(sourcesFor('10.105.18.53'), [''], 'its choice isn’t known');
  set(both, '10.25.157.215');
  for (const a of ['100.64.0.9', '10.99.0.1', '8.8.8.8', '127.0.0.1', '10.105.18.60', 'fe80::1', 'my-pc', '']) assert.deepEqual(sourcesFor(a), [''], a);
  route.platform = 'linux';
  route.kept.clear();
  assert.deepEqual(sourcesFor('10.105.18.53'), ['']);
});

test('Windows’ choice is read at once, without sending', () => {
  assert.equal(realSource('127.0.0.1'), '127.0.0.1');
  assert.equal(realSource('not an address'), '');
});

for (const [name, Link] of Object.entries(LINKS)) {
  test(`${name}: Bluetooth's pipe is dialled as before`, (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0') });
    const l = new Link({ device: { id: 'self', name: 'PC' }, store: { load: () => null, save() {}, clear() {} }, resolveAddress: () => null });
    const ws = l._socket('127.0.0.1', 9, 'ble');
    ws.on('error', () => {});
    assert.equal(ws.from, '');
    ws.terminate();
    t.after(() => l._closeSocket());
  });

  const make = (t, port, address = '127.0.0.1') => {
    const pairing = { macId: 'peer', macName: 'Peer', address, port, os: P.OS.WIN, fp: 'aa', token: 't' };
    const l = new Link({ device: { id: 'self', name: 'PC' }, store: { load: () => pairing, save() {}, clear() {} }, resolveAddress: () => null });
    t.after(() => { l.stopped = { why: 'test' }; clearTimeout(l.timers.reconnect); l._closeSocket(); });
    return l;
  };

  test(`${name}: the socket really leaves from the local adapter`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0') });
    let from;
    const server = net.createServer((s) => { from = s.remoteAddress; s.on('error', () => {}); s.destroy(); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const l = make(t, server.address().port);
    l._connect('session');
    const ws = l.ws;
    await new Promise((r) => ws.on('close', r));
    assert.equal(from, '127.0.0.5');
    l._connect('session');
    const again = l.ws;
    assert.equal(again.from, '');
    await new Promise((r) => again.on('close', r));
    assert.equal(from, '127.0.0.1');
    l._connect('session');
    assert.equal(l.ws.from, '127.0.0.5', 'then from the local adapter again');
  });

  test(`${name}: refused keeps the way, and is logged once; closing it ourselves is no failure`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0') });
    const free = net.createServer();
    await new Promise((r) => free.listen(0, '127.0.0.1', r));
    const { port } = free.address();
    await new Promise((r) => free.close(r));
    const lines = [];
    t.mock.method(console, 'log', (s) => lines.push(String(s)));
    const l = make(t, port);
    for (let i = 0; i < 2; i++) {
      l._connect('session');
      const ws = l.ws;
      await new Promise((r) => ws.on('close', r));
      assert.equal(ws.from, '127.0.0.5');
    }
    assert.equal(lines.filter((s) => /ECONNREFUSED/.test(s)).length, 1);
    l._connect('session');
    const ws = l.ws;
    l._closeSocket();
    await new Promise((r) => ws.on('close', r));
    assert.equal(l.sourceAt.size, 0);
    assert.equal(lines.length, 1);
  });

  test(`${name}: refused in the tunnel, the local adapter gets its turn again`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0') });
    const l = make(t, await freePort());
    l.sourceAt.set('127.0.0.1', 1); // Windows' choice is next
    l._connect('session');
    const ws = l.ws;
    assert.equal(ws.from, '');
    await new Promise((r) => ws.on('close', r));
    l._connect('session');
    assert.equal(l.ws.from, '127.0.0.5');
  });

  test(`${name}: pairing tries each of our addresses before it gives up`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0'), 'Wi-Fi': v4('127.0.0.6', '255.0.0.0') });
    const from = [];
    const server = net.createServer((s) => { from.push(s.remoteAddress); s.on('error', () => {}); s.destroy(); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const l = make(t, 1);
    l.pairing = null;
    l.startPairing({ address: '127.0.0.1', port: server.address().port, macName: 'Peer' });
    await until(() => l.pairState && l.pairState.phase === 'failed');
    assert.deepEqual(from, ['127.0.0.5', '127.0.0.6', '127.0.0.1']);
  });

  test(`${name}: a tunnel that swallows the dials leaves pairing time for the last address`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0'), 'Wi-Fi': v4('127.0.0.6', '255.0.0.0') });
    const from = [];
    const server = net.createServer((s) => { from.push(s.remoteAddress); s.on('error', () => {}); }); // never answers
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const l = make(t, 1);
    l.pairing = null;
    l.startPairing({ address: '127.0.0.1', port: server.address().port, macName: 'Peer' });
    await until(() => l.pairState.phase === 'failed', LIMIT_MS.connecting + 1000);
    assert.deepEqual(from, ['127.0.0.5', '127.0.0.6', '127.0.0.1']);
  });

  test(`${name}: another certificate on our own network only isn't the host's new identity`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0') });
    const cert = loadTestCert();
    const srv = https.createServer({ pfx: cert.pfx, passphrase: cert.passphrase });
    const wss = new WebSocketServer({ server: srv });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    t.after(() => { for (const c of wss.clients) c.terminate(); wss.close(); srv.close(); });
    const l = make(t, srv.address().port); // its pairing's certificate is another
    l._connect('session');
    assert.equal(l.ws.from, '127.0.0.5');
    await until(() => !l.ws);
    assert.equal(l.status.state, 'reconnecting');
    l._connect('session');
    assert.equal(l.ws.from, '');
    await until(() => !l.ws);
    assert.equal(l.status.state, 'identity_changed', 'Windows’ way meets it too: it did change');
  });

  test(`${name}: no VPN, a cable and Wi-Fi: the host restarting never moves us off Windows' choice`, async (t) => {
    set({ 'Wi-Fi': v4('127.0.0.6', '255.0.0.0'), Ethernet: v4('127.0.0.5', '255.0.0.0') }, '127.0.0.5');
    const l = make(t, await freePort());
    for (let i = 0; i < 4; i++) {
      l._connect('session');
      const ws = l.ws;
      assert.equal(ws.from, '');
      await new Promise((r) => ws.on('close', r));
    }
    assert.equal(l.sourceAt.size, 0);
  });

  test(`${name}: no VPN: a host slow to answer still pairs`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0') }, '127.0.0.5');
    const cert = loadTestCert();
    const srv = https.createServer({ pfx: cert.pfx, passphrase: cert.passphrase });
    const wss = new WebSocketServer({ server: srv });
    const front = net.createServer((c) => { // answers after 4.2 s
      c.on('error', () => {});
      c.pause();
      setTimeout(() => { const b = net.connect(srv.address().port, '127.0.0.1'); b.on('error', () => {}); c.pipe(b).pipe(c); }, 4200);
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    await new Promise((r) => front.listen(0, '127.0.0.1', r));
    const l = make(t, 1);
    t.after(() => { for (const c of wss.clients) c.terminate(); wss.close(); srv.close(); front.close(); });
    l.pairing = null;
    l.startPairing({ address: '127.0.0.1', port: front.address().port, macName: 'Peer' });
    await until(() => l.pairState.phase !== 'connecting');
    assert.equal(l.pairState.phase, 'starting');
    l.cancelPair();
  });

  test(`${name}: refused again and again on our network: the VPN's way gets a turn`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0') });
    const l = make(t, await freePort());
    const from = [];
    for (let i = 0; i < 5; i++) {
      l._connect('session');
      const ws = l.ws;
      from.push(ws.from);
      await new Promise((r) => ws.on('close', r));
    }
    assert.deepEqual(from, ['127.0.0.5', '127.0.0.5', '127.0.0.5', '', '127.0.0.5']);
  });

  test(`${name}: moving off Bluetooth, another device on our network: the VPN's way next`, async (t) => {
    set({ Ethernet: v4('127.0.0.5', '255.0.0.0') });
    const cert = loadTestCert();
    const srv = https.createServer({ pfx: cert.pfx, passphrase: cert.passphrase });
    const wss = new WebSocketServer({ server: srv });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    t.after(() => { for (const c of wss.clients) c.terminate(); wss.close(); srv.close(); });
    const l = make(t, srv.address().port);
    l.resolveAddress = () => ({ address: '127.0.0.1', port: srv.address().port });
    Object.assign(l, { authed: true, transport: 'ble', resumeKey: 'k', ws: { readyState: 1, transport: 'ble', close() {}, terminate() {} } });
    l._tryResume();
    assert.equal(l.pending.from, '127.0.0.5');
    await until(() => !l.pending);
    l.resumeAt = l.networkRetryAt = 0;
    l._tryResume();
    assert.equal(l.pending.from, '');
    await until(() => !l.pending);
  });
}
