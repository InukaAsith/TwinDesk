// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// #687: a phone on the USB cable answers every offer through the relay (wired.js, shared/turn.js), so
// each offer carries its RTCConfiguration — the screen's, the sound's, and an app window's, whose
// `rtc2.offer` name role swapping leaves alone. Without it the phone gathers plain host candidates
// while this computer has only relayed ones, and ICE never connects. (The Mac's window sender asks
// for no relay, so its servers are not part of this.) Run with: node shared/test/wired-ice.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');

const ICE = { iceServers: [{ urls: 'turn:127.0.0.1:3478?transport=tcp', username: 'u', credential: 'c' }], iceTransportPolicy: 'relay' };

// (A platform whose ws isn't installed here is skipped; CI installs it for all.)
const load = (m) => { try { return require(m); } catch (e) { if (/'ws'/.test(e.message)) { console.log('skip', m); return null; } throw e; } };

// What the phone's socket got, parsed.
function sent(mod, mesh, msg, ice = ICE) {
  const s = Object.create((mod.Server || mod).prototype);
  if (mesh) s._now = Date.now; // set in its constructor
  const out = [];
  const ws = { OPEN: 1, readyState: 1, send: (d) => out.push(JSON.parse(d)) };
  s.send({ ws, alt: null, ice }, msg);
  assert.strictEqual(out.length, 1);
  return out[0];
}

for (const p of ['windows', 'linux']) {
  for (const mesh of [false, true]) {
    const mod = load(`../../${p}/${mesh ? 'mesh/' : ''}server.js`);
    if (!mod) continue;
    const name = `${p}${mesh ? ' mesh' : ''} server`;

    for (const t of [P.T.RTC_OFFER, P.T.RTC2_OFFER, P.T.AUDIO_OFFER]) {
      assert.deepStrictEqual(sent(mod, mesh, { t, session: 1, sdp: 'v=0' }).ice, ICE, `${name}: ${t} carries the relay`);
    }

    const win = sent(mod, mesh, { t: P.T.RTC2_OFFER, session: 2, sdp: 'v=0', kind: 'window', wid: 42 });
    assert.strictEqual(win.wid, 42, `${name}: a window's offer keeps its wid`);
    assert.strictEqual(win.kind, 'window', `${name}: a window's offer keeps its kind`);

    for (const t of [P.T.RTC2_ANSWER, P.T.RTC2_ICE, P.T.RTC2_STOP]) {
      assert.strictEqual(sent(mod, mesh, { t, session: 1 }).ice, undefined, `${name}: ${t} carries no relay`);
    }
    assert.strictEqual(sent(mod, mesh, { t: P.T.RTC2_OFFER, session: 1, sdp: 'v=0' }, null).ice, undefined, `${name}: no relay off the cable`);
  }
}

console.log('wired-ice: ok');
