// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The chosen ports and everything through one of them (shared/ports.js, shared/oneport.js, #922): off, the
// server is as it was; on, TLS and the relay answer on one TCP port, the relay only reaches this computer and
// only with the password, and each side gets the right RTCConfiguration.
// Run with: node shared/test/oneport.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const dgram = require('dgram');
const https = require('https');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const fs = require('fs');
const Ports = require('../ports.js');
const OnePort = require('../oneport.js');
const P = require('../protocol.js');

const COOKIE = 0x2112a442;
const attr = (t, v) => { const h = Buffer.alloc(4); h.writeUInt16BE(t, 0); h.writeUInt16BE(v.length, 2); return Buffer.concat([h, v, Buffer.alloc((4 - v.length % 4) % 4)]); };
function stun(type, attrs, key) {
  let body = Buffer.concat(attrs);
  const h = Buffer.alloc(20);
  h.writeUInt16BE(type, 0); h.writeUInt32BE(COOKIE, 4); crypto.randomBytes(12).copy(h, 8);
  if (key) { h.writeUInt16BE(body.length + 24, 2); body = Buffer.concat([body, attr(8, crypto.createHmac('sha1', key).update(Buffer.concat([h, body])).digest())]); }
  h.writeUInt16BE(body.length, 2);
  return Buffer.concat([h, body]);
}
const peer = (ip, port) => { const b = Buffer.alloc(8); b[1] = 1; b.writeUInt16BE(port ^ 0x2112, 2); b.writeUInt32BE((ip.split('.').reduce((a, x) => a * 256 + Number(x), 0) ^ COOKIE) >>> 0, 4); return b; };

(async () => {
  // ---- choosing ----
  assert.deepStrictEqual(Ports.settings({}), { tcpPort: 0, udpPort: 0, onePort: false });
  assert.deepStrictEqual([5000, '443', 80, 47800, 47802, 22, 70000, 'x', 1.5, 5060, 10080].map((v) => Ports.clean(v, 'tcp')), [5000, 443, 80, 0, 0, 0, 0, 0, 0, 0, 0]);
  const ui = /const TAKEN = \{ tcp: \[([^\]]*)\]/.exec(fs.readFileSync(path.join(__dirname, '../ui-engines.js'), 'utf8'))[1].split(',').map(Number);
  assert.deepStrictEqual(ui, [47801, 47802, 47803, 47806, 47807, ...Ports.REFUSED], 'the page refuses the same ones');
  assert.deepStrictEqual([47801, 5353, 5001].map((v) => Ports.clean(v, 'udp')), [0, 0, 5001]);
  delete process.env.MACSHARE_DEV_PORT;
  assert.deepStrictEqual([Ports.now(), Ports.udpAll(), Ports.standard(() => {})], [{ tcp: 47800, udp: 47801, one: false }, [47801], null]);

  // ---- off: nothing is added anywhere ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-one-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=t', '-keyout', dir + '/k', '-out', dir + '/c'], { stdio: 'ignore' });
  const tls = { key: fs.readFileSync(dir + '/k'), cert: fs.readFileSync(dir + '/c') };
  fs.rmSync(dir, { recursive: true });
  const off = { https: https.createServer(tls) };
  const was = off.https.listeners('connection');
  OnePort.attach(off);
  assert.deepStrictEqual([off.https.listeners('connection'), off.onePort, OnePort.welcome(off)], [was, undefined, {}]);
  const offer = { t: P.T.RTC_OFFER, sdp: 'x' };
  assert.strictEqual(OnePort.offer(off, {}, offer), offer);
  assert.strictEqual(OnePort.incoming(null, offer), offer);
  assert.deepStrictEqual([OnePort.guest(null, {}), OnePort.of(null), OnePort.of({ current: null })], [null, null, null]);

  // ---- on ----
  Ports.use({ tcpPort: 5000, udpPort: 5001, onePort: true });
  assert.deepStrictEqual([Ports.now(), Ports.udpAll()], [{ tcp: 5000, udp: 5001, one: true }, [5001, 47801]]);
  const nic = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal);
  if (!nic) return console.log('one port: ok (no network here: the relay not tried)');
  const server = { https: https.createServer(tls, (req, res) => { let n = 0; req.on('data', (d) => { n += d.length; }).on('end', () => res.end(String(n))); }) };
  OnePort.attach(server);
  await new Promise((r) => server.https.listen(0, '0.0.0.0', r));
  const port = server.https.address().port;
  const big = Buffer.alloc(3e6, 7);
  const post = () => new Promise((r, j) => { const q = https.request({ host: nic.address, port, method: 'POST', rejectUnauthorized: false, agent: false }, (res) => { let b = ''; res.on('data', (d) => { b += d; }).on('end', () => r(b)); }); q.on('error', j); q.end(big); });
  assert.deepStrictEqual(await Promise.all([post(), post(), post()]), ['3000000', '3000000', '3000000'], 'TLS as ever, whole');

  const { u, p } = OnePort.welcome(server).one;
  const key = crypto.createHash('md5').update(`${u}:twindesk:${p}`).digest();
  const s = net.connect(port, nic.address);
  const waiting = [];
  s.on('data', (d) => waiting.shift()(d));
  const ask = (b) => new Promise((r) => { waiting.push(r); s.write(b); });
  const udp = attr(0x19, Buffer.from([17, 0, 0, 0])), user = attr(6, Buffer.from(u));
  assert.strictEqual((await ask(stun(3, [udp]))).readUInt16BE(0), 0x113, 'no password: refused');
  assert.strictEqual((await ask(stun(3, [udp, user], crypto.randomBytes(16)))).readUInt16BE(0), 0x113, 'a wrong one too');
  assert.strictEqual((await ask(stun(3, [udp, user], key))).readUInt16BE(0), 0x103, 'the right one: a relay');
  assert.strictEqual((await ask(stun(8, [attr(0x12, peer('192.0.2.7', 80)), user], key))).readUInt16BE(0), 0x118, 'never to another computer');
  assert.strictEqual((await ask(stun(8, [attr(0x12, peer('127.0.0.1', 80)), user], key))).readUInt16BE(0), 0x118, 'nor to what listens for this one alone');
  const end = dgram.createSocket('udp4');
  await new Promise((r) => end.bind(0, nic.address, r));
  const got = new Promise((r) => end.once('message', (d, from) => r([String(d), from])));
  s.write(stun(0x16, [attr(0x12, peer(nic.address, end.address().port)), attr(0x13, Buffer.from('hello'))]));
  const [text, from] = await got;
  assert.strictEqual(text, 'hello');
  const back = new Promise((r) => waiting.push(r));
  end.send('there', from.port, from.address);
  assert.ok(String(await back).includes('there'), 'and back through the same port');

  // Who gets what: a phone's offers carry the relay at the address it reached; not over Bluetooth or the cable.
  const at = (o) => OnePort.offer(server, { ws: { _socket: { localAddress: '::ffff:192.168.1.5', localPort: 5000 } }, ...o }, offer).ice;
  assert.deepStrictEqual(at({}), { iceServers: [{ urls: 'turn:192.168.1.5:5000?transport=tcp', username: u, credential: p }], iceTransportPolicy: 'relay' });
  assert.deepStrictEqual([at({ transport: 'ble' }), at({ ice: {} }), at({ ws: { _socket: { localAddress: '127.0.0.1', localPort: 5000 } } })], [undefined, undefined, undefined]);
  assert.strictEqual(OnePort.guest({ u, p }, { address: 'pc.office', port: 443 }).iceServers[0].urls, 'turn:pc.office:443?transport=tcp');
  assert.strictEqual(OnePort.guest({ u, p }, { transport: 'ble', address: 'x', port: 1 }), null);
  s.destroy(); end.close(); server.https.close(); server.https.closeAllConnections();

  // ---- finding devices: the chosen UDP port and the standard one, an app that only knows that is answered ----
  const { Discovery } = require('../../linux/discovery.js');
  const d = new Discovery({ id: 'me', name: 'Me' });
  assert.strictEqual(d.self.port, 5000, 'its beacon says where to connect');
  d._targets = () => new Set(['127.0.0.1']);
  d.start();
  await new Promise((r) => setTimeout(r, 300));
  for (const to of [5001, 47801]) {
    const old = dgram.createSocket('udp4');
    const answer = new Promise((r) => old.once('message', (b, f) => r([JSON.parse(b), f.port])));
    old.send(JSON.stringify({ t: P.T.PROBE, v: P.PROTOCOL_VERSION, id: 'other' }), to, '127.0.0.1');
    const [m, p2] = await answer;
    assert.deepStrictEqual([m.t, m.id, m.port, p2], [P.T.BEACON, 'me', 5000, to]);
    old.close();
  }
  d.stop();
  console.log('one port: ok');
})().catch((e) => { console.error(e); process.exit(1); });
