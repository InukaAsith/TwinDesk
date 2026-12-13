// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The `network` capability (docs/plugins.md): this computer's own network, as a plugin needs it to reach
// devices that aren't connected (Wake-on-LAN's magic packet, shared/plugins/power).
//   interfaces() → [{name, address, netmask, broadcast, mac}]   IPv4, not internal
//   address()    → the address TwinDesk gives out first (General › Network for TwinDesk, #350), else the
//                  first wired-looking interface's
//   macs()       → the MAC addresses of those interfaces
// networkService({address?() → string, os?}): os is there for tests (os.networkInterfaces()).
'use strict';

const MAC_RE = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;

function broadcastOf(address, netmask) {
  const a = address.split('.').map(Number);
  const m = netmask.split('.').map(Number);
  if (a.length !== 4 || m.length !== 4 || [...a, ...m].some((x) => !(x >= 0 && x <= 255))) return '';
  return a.map((x, i) => (x | (~m[i] & 255)) & 255).join('.');
}

function networkService({ address, os = require('os') } = {}) {
  const interfaces = () => {
    const out = [];
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      for (const i of list || []) {
        if (i.family !== 'IPv4' && i.family !== 4) continue;
        if (i.internal) continue;
        out.push({ name, address: i.address, netmask: i.netmask, broadcast: broadcastOf(i.address, i.netmask), mac: MAC_RE.test(i.mac || '') && !/^0[02]:00:00:00:00:00$/.test(i.mac) ? i.mac : '' });
      }
    }
    return out;
  };
  return {
    interfaces,
    address: () => {
      let a = '';
      try { a = (address && address()) || ''; } catch (_) { a = ''; }
      if (a) return a;
      const all = interfaces();
      const wired = all.find((i) => /^(en|eth)\d/.test(i.name)) || all[0];
      return wired ? wired.address : '';
    },
    macs: () => [...new Set(interfaces().map((i) => i.mac).filter(Boolean))],
  };
}

module.exports = { networkService, broadcastOf, MAC_RE };
