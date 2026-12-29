// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Everything through one port (Settings › General › Advanced, off by default, #922): for a network that lets
// only one TCP port in. The computer the others connect to turns it on; nothing here runs while it's off.
//   mouse, keyboard, clipboard: the session, on that port already (the UDP lane isn't offered)
//   files: HTTPS on the session's port (shared/fastfile.js fx; the files engine's own port isn't offered)
//   screens, app windows, sound, camera: WebRTC through a relay (shared/turn.js) on the same port. A
//     connection's first byte tells them apart: TLS starts with 22, STUN with 0 or 1. The side that connected
//     uses the relay only, so all it sends goes to that port; on this side the relay's far end is this
//     computer's own address, so WebRTC here is as ever. The picture is encrypted end to end (DTLS) either way.
// welcome {one: {u, p}}: the relay's name and password, for a paired device only. A phone's offers carry the
// whole RTCConfiguration (ice), as on the USB cable.
'use strict';

const net = require('net');
const P = require('./protocol.js');
const Ports = require('./ports.js');

const OFFERS = new Set([P.T.RTC_OFFER, P.T.RTC2_OFFER, P.T.AUDIO_OFFER, P.T.MIC_OFFER, P.T.CAM_OFFER]);
const FIRST_MS = 15000; // a connection that says nothing
const clean = (a) => String(a || '').replace(/^::ffff:/, '');
const loopback = (a) => !a || a === '::1' || /^127\./.test(a);
const config = (address, port, u, p) => ({
  iceServers: [{ urls: `turn:${address.includes(':') ? `[${address}]` : address}:${port}?transport=tcp`, username: u, credential: p }],
  iceTransportPolicy: 'relay',
});

// ---- the computer the others connect to ----

// server: server.js, its https made and not listening yet.
function attach(server) {
  if (!Ports.one()) return;
  const { Turn } = require('./turn.js');
  const turn = server.onePort = new Turn({ port: 0, shared: true });
  const tls = server.https.listeners('connection');
  server.https.removeAllListeners('connection');
  server.https.on('connection', (sock) => {
    const quiet = setTimeout(() => sock.destroy(), FIRST_MS);
    const oops = () => {};
    sock.on('error', oops);
    sock.once('close', () => clearTimeout(quiet));
    sock.once('readable', () => {
      clearTimeout(quiet);
      const first = sock.read();
      if (!first) return; // it left
      sock.unshift(first);
      if (first[0] < 2) return turn._conn(sock);
      sock.off('error', oops);
      for (const f of tls) f.call(server.https, sock);
    });
  });
  server.https.on('close', () => turn.stop());
}
// welcome's extra field.
const welcome = (server) => (server.onePort ? { one: { u: server.onePort.username, p: server.onePort.password } } : {});
// An offer to a device that connected over the network: with the relay at the address it reached us at.
function offer(server, ctx, msg) {
  if (!server.onePort || msg.ice || ctx.ice || !OFFERS.has(msg.t) || ctx.transport === 'ble') return msg;
  const s = ctx.ws && ctx.ws._socket;
  const at = clean(s && s.localAddress);
  return loopback(at) ? msg : { ...msg, ice: config(at, s.localPort, server.onePort.username, server.onePort.password) };
}

// ---- the one that connected ----

// With a system proxy here, Chromium takes WebRTC's connection to that proxy, which refuses it or can't reach the
// computer; never one to 127.0.0.1. Then it goes through a port of our own there, straight on to the computer.
const routes = new Map(); // what a computer said and where it is -> {ice, server}; the newest few
async function straight(r, key, at, port) {
  let session = null;
  try { ({ session } = require('electron')); } catch (_) { /* a test, plain Node */ }
  if (!session || !session.defaultSession) return;
  const url = `https://${at.includes(':') ? `[${at}]` : at}:${port}`;
  const via = await session.defaultSession.resolveProxy(url).catch(() => 'DIRECT');
  if (routes.get(key) !== r || /^\s*(DIRECT|$)/.test(via)) return;
  const server = r.server = net.createServer((a) => {
    const b = net.connect(port, at);
    for (const [x, y] of [[a, b], [b, a]]) { x.setNoDelay(true); x.on('error', () => y.destroy()); x.on('close', () => y.destroy()); x.pipe(y); }
  });
  server.on('error', () => {});
  server.listen(0, '127.0.0.1', () => { r.ice.iceServers[0].urls = `turn:127.0.0.1:${server.address().port}?transport=tcp`; });
  server.unref();
}

// one: what welcome said; ws: the session's socket now. The relay as an RTCConfiguration, or null.
function guest(one, ws) {
  if (!one || typeof one.u !== 'string' || typeof one.p !== 'string' || !ws || ws.transport === 'ble') return null;
  const at = clean((ws._socket && ws._socket.remoteAddress) || ws.address);
  const port = (ws._socket && ws._socket.remotePort) || ws.port;
  if (!at || !port) return null;
  const u = one.u.slice(0, 64), p = one.p.slice(0, 128), key = [at, port, u, p].join(' ');
  let r = routes.get(key);
  if (!r) {
    routes.set(key, r = { ice: config(at, port, u, p), server: null });
    if (routes.size > 8) { const [old, o] = routes.entries().next().value; routes.delete(old); if (o.server) o.server.close(); } // what goes through it now carries on
    if (!loopback(at)) straight(r, key, at, port);
  }
  return r.ice;
}
// What a window that sends or shows needs: x.current is the computer we connected to (its link's oneIce).
const of = (x) => (x && x.current && x.current.oneIce) || null;
// Its offers with that relay: the address we reached it at, not the one it thinks it has.
const incoming = (ice, msg) => (ice && OFFERS.has(msg.t) ? { ...msg, ice } : msg);

module.exports = { attach, welcome, offer, guest, incoming, of };
