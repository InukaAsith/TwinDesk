// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// #731: a device that comes up is told its OWN cursor sharing (kvm.linkedBy[id] in the settings), not
// the selected device's switch. The Mac sent kvm.linked, so a computer that reconnected while a phone
// with cursor sharing off was selected turned its own sharing off. _linkedFor(id) is the per-device
// value (#245) and Windows and Linux already send it. Run with: node shared/test/kvm-link-reconnect.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');

const SEL = 'phone';
const OTHER = 'laptop';

// A Kvm with only the fields _onPeerUp reads. The session is one this computer hosts (hostUp on the
// Mac, hosting on Windows and Linux); the settings hold cursor sharing off for the selected phone,
// which the switch follows, and on for the laptop.
function kvm(platform) {
  const K = require(`../../${platform}/mesh/kvm.js`);
  const k = Object.create((K.Kvm || K).prototype); // the Mac names its export
  const sent = [];
  const session = { hostUp: true, hosting: true, linkUp: false };
  k.hub = {
    selectedId: SEL,
    sessions: new Map([[SEL, session], [OTHER, session]]),
    bus: { send: (id, msg) => sent.push({ id, msg }) },
  };
  k.settings = { kvm: { linked: false, linkedBy: { [SEL]: false, [OTHER]: true } } }; // Windows, Linux
  k.getSettings = () => k.settings; // the Mac
  k.layoutSync = { neighbors: () => ({}) };
  k.dragPolicyBy = new Map();
  k.config = () => {};
  k.applyConfig = () => {};
  return { k, links: () => sent.filter((x) => x.msg.t === P.T.KVM_LINK) };
}

for (const platform of ['mac', 'windows', 'linux']) {
  const { k, links } = kvm(platform);

  k._onPeerUp(OTHER);
  assert.deepStrictEqual(links(), [{ id: OTHER, msg: { t: P.T.KVM_LINK, on: true } }],
    `${platform}: the laptop keeps its own cursor sharing when it comes up`);

  k._onPeerUp(SEL);
  assert.deepStrictEqual(links().at(-1), { id: SEL, msg: { t: P.T.KVM_LINK, on: false } },
    `${platform}: the selected device is still told the switch`);
}

console.log('kvm-link-reconnect: ok');
