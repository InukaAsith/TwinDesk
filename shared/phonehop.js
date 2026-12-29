// TwinDesk — GPL-3.0, see LICENSE.
// Phone hop (docs/phone-hop.md): a phone reaching this computer through another phone on its cable.
// Sessions and files go through the hop's TCP forwards as they are, but WebRTC (the screen, sound,
// the camera) sends its media over UDP, which the hop doesn't carry, and the far phone's WebView
// hides its addresses behind mDNS names this computer can't resolve across the hop. As for a phone
// on the cable (wired.js), such a session's WebRTC goes through the relay (shared/turn.js) over TCP,
// which the far phone reaches at the cable phone's Wi-Fi address (a forward to this computer's relay).
//
// hop/twindesk-hop.js says, while it runs, in <userData>/phone-hop.json:
//   {v: 1, via: [addresses sessions come from through it], at: [where the far phone reaches the cable
//    phone], turn: <the relay's port there>, until: <ms; refreshed every few seconds, stale after>}
//
//   match(address) → {at, turn} | null: a session from this address comes through a running hop
//   ice(base, hop) → base (the relay's RTCConfiguration) with the hop's relay addresses added
'use strict';

const fs = require('fs');
const path = require('path');

const FILE = 'phone-hop.json';
const isIPv4 = (s) => typeof s === 'string' && /^(\d{1,3})(\.\d{1,3}){3}$/.test(s) && s.split('.').every((o) => Number(o) < 256);

let dir = null;
let cache = { mtime: -1, hop: null };

function userData() {
  if (dir) return dir;
  try {
    dir = require('electron').app.getPath('userData');
  } catch (_) {
    dir = '';
  }
  return dir;
}

// The hop's note, checked: null when there is none, it's stale or it's not one.
function read(now = Date.now()) {
  const d = userData();
  if (!d) return null;
  let st;
  try {
    st = fs.statSync(path.join(d, FILE));
  } catch (_) {
    return null;
  }
  if (st.mtimeMs !== cache.mtime) {
    let hop = null;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(d, FILE), 'utf8'));
      if (m && m.v === 1 && Number.isInteger(m.turn) && m.turn > 0 && m.turn < 65536) {
        const via = (Array.isArray(m.via) ? m.via : []).filter(isIPv4).slice(0, 8);
        const at = (Array.isArray(m.at) ? m.at : []).filter(isIPv4).slice(0, 8);
        if (via.length && at.length) hop = { via, at, turn: m.turn, until: Number(m.until) || 0 };
      }
    } catch (_) { /* half written: the next look */ }
    cache = { mtime: st.mtimeMs, hop };
  }
  const h = cache.hop;
  return h && h.until > now ? h : null;
}

function match(address, now) {
  const a = String(address || '').replace(/^::ffff:/, '');
  const h = read(now);
  return h && h.via.includes(a) ? h : null;
}

function ice(base, hop) {
  if (!base || !hop || !Array.isArray(base.iceServers) || !base.iceServers.length) return base;
  const [s] = base.iceServers;
  const out = { ...base, iceServers: [...base.iceServers] };
  for (const at of hop.at) {
    const urls = String(s.urls).replace(/^turn:[^?]+\?/, `turn:${at}:${hop.turn}?`);
    if (!out.iceServers.some((x) => x.urls === urls)) out.iceServers.push({ ...s, urls });
  }
  return out;
}

// Tests: another folder than Electron's.
function _setDir(d) { dir = d; cache = { mtime: -1, hop: null }; }

module.exports = { match, ice, read, FILE, _setDir };
