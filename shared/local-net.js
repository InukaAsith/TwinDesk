// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Whether an address is this network (or the USB cable, adb's 127.0.0.1): private, link-local or ULA.
// Never a tailnet (100.64.0.0/10, fd7a:115c:a1e0::/48), the internet, or the relay (relayAddrs: the
// addresses of sockets relay.js brought in). Biometric unlock goes only this way (docs/full-kvm.md).
'use strict';

const dgram = require('dgram');
const Ifaces = require('./ifaces.js');

function localAddress(addr, relayAddrs) {
  if (!relayAddrs) {
    try { relayAddrs = require('./relay.js').RelayHost.addrs; } catch (_) { /* no relay here */ }
  }
  relayAddrs = relayAddrs || new Set();
  const a = String(addr || '').replace(/^::ffff:/i, '').replace(/%.*$/, '').toLowerCase();
  if (!a || relayAddrs.has(a)) return false;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (v4) {
    const [x, y] = [Number(v4[1]), Number(v4[2])];
    if (x === 100 && y >= 64 && y < 128) return false;
    return x === 10 || x === 127 || (x === 172 && y >= 16 && y < 32) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  if (a === '::1') return true;
  if (/^fd7a:115c:a1e0:/.test(a)) return false;
  return /^fe[89ab][0-9a-f]:/.test(a) || /^f[cd][0-9a-f]{2}:/.test(a);
}

// ---- past a VPN that takes the local network's route (Windows) ----
// Such a VPN adds its own route for the network this PC is on, and Windows then sends every new connection
// to a computer there into the tunnel. One that starts from our own address on that network stays on it.
// Only when that has happened: Windows is asked which address it would use, and while that is one of ours on
// the computer's network (no VPN, or one that leaves the network alone) nothing is chosen for it.

const v4 = (a) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(a || ''));
  return m && m.slice(1).every((o) => +o < 256) ? ((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) >>> 0 : null;
};

const KEEP_MS = 1000;
const route = {
  platform: process.platform,
  kept: new Map(), // address -> {at, list}
  // The address Windows would connect to `address` from, by its routes; '' unknown. A UDP socket's connect()
  // sends nothing; with this lookup it's done at once.
  source(address) {
    const s = dgram.createSocket({ type: 'udp4', lookup: (host, _o, cb) => cb(null, host, 4) });
    s.on('error', () => {}); // no way there
    try {
      s.connect(9, address);
      const a = s.address().address;
      return a === '0.0.0.0' ? '' : a;
    } catch (_) {
      return '';
    } finally {
      try { s.close(); } catch (_) { /* never bound */ }
    }
  },
};

// The addresses of ours to dial `address` from, in the order they are tried; '' = as Windows chooses, which is
// all there is unless its choice leaves the network `address` is on.
function sourcesFor(address) {
  const peer = v4(address);
  if (route.platform !== 'win32' || peer === null) return [''];
  const now = performance.now();
  const k = route.kept.get(address);
  if (k && now - k.at < KEEP_MS) return k.list;
  let own = [];
  let narrowest = 0;
  for (const i of Object.values(Ifaces.interfaces()).flat()) {
    const a = i && !i.internal && v4(i.address), mask = i && v4(i.netmask);
    if (a && a === peer) return ['']; // this PC itself
    if (!a || !mask || ((a ^ peer) & mask) !== 0 || mask < narrowest) continue;
    if (mask > narrowest) own = [];
    narrowest = mask;
    own.push(i.address);
  }
  const chosen = own.length ? route.source(address) : '';
  const list = chosen && !own.includes(chosen) ? [...new Set(own), ''] : [''];
  if (route.kept.size > 50) route.kept.clear();
  route.kept.set(address, { at: now, list });
  return list;
}

// Our address the session's socket (to `address`) leaves from, for the session's other connections (files,
// Drive, a phone's screen) when a VPN has taken the route, also after the session began; '' = as Windows chooses.
function sessionSource(ws, address) {
  if (sourcesFor(String(address || '').replace(/^::ffff:/i, '')).length < 2) return '';
  const a = String((ws && ws._socket && ws._socket.localAddress) || '').replace(/^::ffff:/i, '');
  return v4(a) === null ? '' : a;
}

module.exports = { localAddress, sourcesFor, sessionSource, route };
