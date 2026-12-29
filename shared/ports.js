// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The ports this computer uses (Settings › General › Advanced, #922), read once at the start, so a change
// needs a restart. The TCP one is where other devices connect; its beacon says which, so they follow. The
// UDP one finds devices: another one is used beside the standard one, which stays open, as older apps and
// phones only know that. Everything through one port: shared/oneport.js.
//   Ports.use(settings.app)   before the server and discovery are made; Ports.now() -> {tcp, udp, one}
'use strict';

const dgram = require('dgram');
const P = require('./protocol.js');

const RETRY_MS = 5000;
const OURS = { tcp: [P.DISCOVERY_PORT, P.QR_SHARE_PORT, 47803, 47806, 47807], udp: [5353] }; // the relay and QR page, Tailscale's relay, a phone's own two; mDNS
const REFUSED = [1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080]; // Chromium connects to none of these, a phone's or a window's
let set = { tcp: 0, udp: 0, one: false };

// A port to choose, or 0 (the standard one). WebRTC's relay takes no port below 1024 but these.
function clean(v, kind) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535 || (n < 1024 && ![53, 80, 443].includes(n))) return 0;
  return OURS[kind].includes(n) || (kind === 'tcp' && REFUSED.includes(n)) || n === (kind === 'tcp' ? P.PORT : P.DISCOVERY_PORT) ? 0 : n;
}
const settings = (a) => ({ tcpPort: clean(a && a.tcpPort, 'tcp'), udpPort: clean(a && a.udpPort, 'udp'), onePort: !!a && a.onePort === true });
function use(a) {
  const c = settings(a);
  set = { tcp: c.tcpPort, udp: c.udpPort, one: c.onePort };
}

const tcp = () => Number(process.env.MACSHARE_DEV_PORT) || set.tcp || P.PORT; // MACSHARE_DEV_PORT: dev only, a second copy on the same computer
const udp = () => set.udp || P.DISCOVERY_PORT;
const one = () => set.one;
// Where a beacon or a probe goes: the standard port, and ours when it's another.
const udpAll = () => (udp() === P.DISCOVERY_PORT ? [P.DISCOVERY_PORT] : [udp(), P.DISCOVERY_PORT]);

// The standard UDP port beside ours: { close() }, or null when ours is the standard one. A program that holds
// it is no error, ours works; tried again quietly.
function standard(onMessage) {
  if (udp() === P.DISCOVERY_PORT) return null;
  let sock = null, timer = null, closed = false;
  const open = () => {
    const s = sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('message', (buf, from) => onMessage(buf, from, s));
    s.on('error', () => {
      try { s.close(); } catch (_) { /* closed */ }
      if (!closed && s === sock) timer = setTimeout(open, RETRY_MS);
    });
    s.bind(P.DISCOVERY_PORT, () => s.setBroadcast(true));
  };
  open();
  return { close() { closed = true; clearTimeout(timer); try { sock.close(); } catch (_) { /* closed */ } } };
}

module.exports = { REFUSED, use, settings, clean, tcp, udp, udpAll, one, standard, now: () => ({ tcp: tcp(), udp: udp(), one: one() }) };
