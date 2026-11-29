// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock through the mesh (docs/full-kvm.md): a phone connected to computer M unlocks computer T
// of the same mesh from its mesh manager. M passes the phone's unlock messages to T and T's back, and
// checks nothing that matters: T's service makes the nonce and checks the phone's signature itself. Only
// when the phone's link to M and M's to T are both this network (or USB, Bluetooth), and only to a
// computer M is directly connected to: never through a third computer, the internet or the relay.
// On every computer of a Multi-device mesh (M's part is in every build; T's needs Full KVM).
//
//   phone → M  mesh.unlock {to: T, m}            M → T  unlock.via {who: {id, name, os}, m}
//   T → M      unlock.via {to: phone, m}         M → phone  mesh.unlock {from: T, m}
//   M → T      unlock.via {who: {id}, gone: true} (the phone left M)
// m is one of the phone's unlock messages (shared/fullkvm/unlock-host.js), as on a direct link.
//
//   const v = unlockVia({ hub, isPhone(id), local(id) → bool, peerName(id) })
//   v.transport  → unlock-host's `via`: { peers(), send(id, m), local(id), wire(heard, up, down) }
'use strict';

const TYPES = ['unlock.hi', 'unlock.want', 'unlock.sign', 'unlock.no', 'unlock.key']; // phone → computer
const BACK = ['unlock.state', 'unlock.ask', 'unlock.done', 'unlock.end', 'unlock.enroll', 'unlock.saved', 'unlock.forget']; // computer → phone
const MAX = 32; // phones relayed at once
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function unlockVia({ hub, isPhone, local, peerName }) {
  const bus = hub.bus;
  const relayed = new Map(); // M: phone id → Set of computers it reached
  const routes = new Map(); // T: phone id → {via: M, name, os}
  let heard = () => {};
  let up = () => {};
  let down = () => {};
  const connected = (id) => (bus.connectedIds ? bus.connectedIds().includes(id) : true);

  // ---- M: pass the phone's on, and the computer's back ----
  bus.on('mesh.unlock', (msg, from) => {
    if (!isPhone(from) || !msg || !msg.m || typeof msg.m !== 'object') return;
    const to = str(msg.to, 64);
    const t = msg.m.t;
    if (!ID.test(to) || !TYPES.includes(t) || isPhone(to) || !connected(to)) return;
    if (!local(from) || !local(to)) return; // both legs on this network
    let set = relayed.get(from);
    if (!set) { if (relayed.size >= MAX) return; set = new Set(); relayed.set(from, set); }
    set.add(to);
    bus.send(to, { t: 'unlock.via', who: { id: from, name: str(peerName(from), 64), os: '' }, m: msg.m });
  });

  bus.on('unlock.via', (msg, from) => {
    if (!msg || isPhone(from)) return;
    // M: T answers one of our phones.
    if (msg.to) {
      const phone = str(msg.to, 64);
      const set = relayed.get(phone);
      if (!set || !set.has(from) || !msg.m || !BACK.includes(msg.m.t)) return;
      bus.send(phone, { t: 'mesh.unlock', from, m: msg.m });
      return;
    }
    // T: a phone on M.
    const who = msg.who && typeof msg.who === 'object' ? msg.who : null;
    const id = who && str(who.id, 64);
    if (!id || !ID.test(id) || connected(id)) return; // a device connected here comes direct
    if (msg.gone) {
      const r = routes.get(id);
      if (r && r.via === from) { routes.delete(id); down(id); }
      return;
    }
    if (!msg.m || !TYPES.includes(msg.m.t) || !local(from)) return;
    if (!routes.has(id) && routes.size >= MAX) return;
    const fresh = !routes.has(id) || routes.get(id).via !== from;
    routes.set(id, { via: from, name: str(who.name, 64), os: str(who.os, 10) });
    if (fresh) up(id);
    heard(msg.m.t, msg.m, id);
  });

  bus.onPeer('closed', (id) => {
    // M: a phone left: the computers it reached forget it.
    const set = relayed.get(id);
    if (set) {
      for (const to of set) bus.send(to, { t: 'unlock.via', who: { id }, gone: true });
      relayed.delete(id);
    }
    // T: a computer left: the phones it passed on go too.
    for (const [phone, r] of routes) if (r.via === id) { routes.delete(phone); down(phone); }
  });

  const transport = {
    peers: () => [...routes.entries()].filter(([, r]) => connected(r.via)).map(([id, r]) => ({ id, name: r.name, os: r.os, cls: 'phone' })),
    send: (id, m) => {
      const r = routes.get(id);
      return !!r && bus.send(r.via, { t: 'unlock.via', to: id, m });
    },
    local: (id) => { const r = routes.get(id); return !!r && local(r.via); },
    wire: (h, u, d) => { heard = h; up = u; down = d; },
  };

  return { transport, _relayed: relayed, _routes: routes };
}

module.exports = { unlockVia, TYPES, BACK };
