'use strict';
// A VPN that came on after the session: what the session opens beside it (files both ways, both engines,
// Drive) leaves from the address the session's own socket has, not the one Windows would choose now.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { loadTestCert } = require('../mesh/test/lib/testcert.js');
const P = require('../../shared/protocol.js');
const { FastFiles } = require('../../shared/fastfile.js');
const { Engine } = require('../../shared/fx2-engine.js');
const { DriveLink } = require('../../shared/drive-link.js');
const { guestInfo } = require('../../shared/meshfx.js');
const { sessionSource, route } = require('../../shared/local-net.js');

const FROM = '127.0.0.5'; // the session's; without it these would come from 127.0.0.1
const cert = loadTestCert();
const tls = { pfx: cert.pfx, passphrase: cert.passphrase };
const TOKEN = 'a'.repeat(32);
const until = async (f) => { const t = Date.now(); while (!f()) { if (Date.now() - t > 8000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); } };

function tmp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vpn-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('the address is the session socket’s once a VPN has the route, else Windows chooses', () => {
  const ws = (localAddress) => ({ _socket: { localAddress } });
  const vpn = (chosen) => { route.source = () => chosen; route.kept.clear(); };
  os.networkInterfaces = () => ({ Ethernet: [{ family: 'IPv4', internal: false, address: '10.105.18.60', netmask: '255.255.255.0' }] });
  route.platform = 'win32';
  const link = { fx: TOKEN, pairing: { address: '10.105.18.53', port: 47800, fp: 'aa' }, ws: ws('10.105.18.60') };
  vpn('10.105.18.60');
  assert.equal(guestInfo(link, 'ip').from, '', 'no VPN: a cable plugged in since is used');
  vpn('10.25.157.215'); // on, the session still up
  assert.equal(guestInfo(link, 'ip').from, '10.105.18.60');
  assert.equal(sessionSource(ws('::ffff:10.105.18.60'), '::ffff:10.105.18.53'), '10.105.18.60');
  assert.equal(sessionSource(ws('100.101.102.103'), '100.64.0.9'), '', 'over Tailscale');
  assert.equal(sessionSource(null, '10.105.18.53'), '');
});

test('files sent and fetched the fx way leave from it', async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'a.bin');
  fs.writeFileSync(file, Buffer.alloc(300000, 7));
  const from = [];
  let host, guest;
  const got = { host: 0, guest: 0 };
  const srv = https.createServer(tls, (req, res) => { from.push([req.method, req.socket.remoteAddress]); if (!host.request(req, res)) res.writeHead(404).end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const count = (who) => (m) => { if (m.t === P.T.FILE_CHUNK) got[who] += m.data.length; };
  host = new FastFiles({ session: () => ({ host: true, token: TOKEN, transport: 'ip', address: FROM }), deliver: count('host'), send: (m) => { setImmediate(() => guest.incoming(m)); return true; } });
  guest = new FastFiles({ session: () => ({ host: false, token: TOKEN, transport: 'ip', address: '127.0.0.1', port: srv.address().port, fp: cert.fp, from: FROM }), deliver: count('guest'), send: (m) => { setImmediate(() => host.incoming(m)); return true; } });
  t.after(() => { guest.reset(); host.reset(); srv.close(); });
  await guest.send('up', file, 300000, () => {});
  await host.send('down', file, 300000, () => {});
  await until(() => got.guest === 300000 && got.host === 300000);
  assert.deepEqual(from, [['PUT', FROM], ['GET', FROM]]);
});

test('and through the files engine', async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'a.bin');
  fs.writeFileSync(file, Buffer.alloc(300000, 9));
  const seen = [];
  const evs = [];
  const host = new Engine((m) => { evs.push(['host', m]); if (m.ev === 'want') host.handle({ op: 'target', id: m.id, path: path.join(dir, 'up.bin') }); });
  const guest = new Engine((m) => evs.push(['guest', m]));
  host.handle({ op: 'listen', tls });
  host.handle({ op: 'tokens', list: [TOKEN] });
  await until(() => host.port);
  host.server.prependListener('request', (req) => seen.push(req.socket.remoteAddress));
  t.after(() => { guest.agent.destroy(); host.server.close(); host.server.closeAllConnections(); });
  const to = { host: '127.0.0.1', port: host.port, fp: cert.fp, token: TOKEN, from: FROM };
  const done = (who, id, d) => evs.some(([w, m]) => w === who && m.ev === 'done' && m.id === id && m.dir === d);
  guest.handle({ op: 'put', id: 'up', path: file, size: 300000, to });
  await until(() => done('host', 'up', 'recv'));
  host.handle({ op: 'serve', id: 'down', path: file, size: 300000 });
  guest.handle({ op: 'pull', id: 'down', path: path.join(dir, 'down.bin'), size: 300000, to });
  await until(() => done('guest', 'down', 'recv'));
  assert.ok(fs.readFileSync(path.join(dir, 'down.bin')).equals(fs.readFileSync(file)));
  assert.ok(seen.length >= 2 && seen.every((a) => a === FROM), String(seen));
});

test('Drive too; with no address given, as the system chooses', async (t) => {
  const from = [];
  const srv = https.createServer(tls, (req, res) => { from.push(req.socket.remoteAddress); res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.close(); srv.closeAllConnections(); });
  const s = { host: false, token: TOKEN, address: '127.0.0.1', port: srv.address().port, fp: P.normFingerprint(cert.fp) };
  for (const x of [{ ...s, from: FROM }, { ...s, from: '' }]) {
    const l = Object.create(DriveLink.prototype);
    await new Promise((resolve, reject) => { const req = l._request(x, 'GET', '/x'); req.on('response', (r) => { r.resume(); r.on('end', resolve); }); req.on('error', reject); });
    l.agent.destroy();
  }
  assert.deepEqual(from, [FROM, '127.0.0.1']);
});
