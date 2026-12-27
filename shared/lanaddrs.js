// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's addresses on its local networks, told to the device that dials it (welcome.lan, with
// welcome.lanPort), so a phone that came through Bluetooth can move the session onto the Wi-Fi without
// finding the computer there first (#287: on a campus or office network that drops broadcasts, discovery
// never sees it, and the session stayed on Bluetooth's 1–3 Mb/s). IPv4 in the private ranges first, then
// usable link-local ones (169.254.1.0–169.254.254.255, RFC 3927: two devices on a network with no DHCP
// server, from PR #294), never Tailscale's (welcome.tail has those), and not the adapters of virtual
// machines, containers and VPNs (Hyper-V and WSL's vEthernet, docker, libvirt, VMware, VirtualBox): the
// phone would only dial them in vain.
'use strict';
const os = require('os');
const { kindOf } = require('./lantype.js');

const MAX = 3;
const VIRTUAL = /docker|^br-|^veth|vethernet|virbr|vmnet|virtualbox|vbox|tailscale|^zt|^utun|^tun|^tap|wsl|hyper-v/i;

function isPrivate(a) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(a || ''));
  if (!m) return false;
  const [b1, b2] = [+m[1], +m[2]];
  return b1 === 10 || (b1 === 172 && b2 >= 16 && b2 <= 31) || (b1 === 192 && b2 === 168);
}

// 169.254.1.0 to 169.254.254.255: the first and last 256 are reserved (RFC 3927 2.1).
function isLinkLocal(a) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(a || ''));
  if (!m) return false;
  return +m[1] === 169 && +m[2] === 254 && +m[3] >= 1 && +m[3] <= 254 && +m[4] <= 255;
}

// ifaces: os.networkInterfaces()'s shape (tests give their own).
// opts.preferDirect: for computer-to-computer mesh welcomes, prioritize verified Thunderbolt
// bridges ahead of generic private interfaces while preserving default phone behavior.
function mine(ifaces = null, opts = null) {
  const direct = [];
  const priv = [];
  const ll = [];
  const seen = new Set();
  const preferDirect = !!(opts && opts.preferDirect);
  const platform = (opts && opts.platform) || process.platform;
  const ports = (opts && opts.ports) || null;
  try {
    for (const [name, list] of Object.entries(ifaces || os.networkInterfaces())) {
      if (VIRTUAL.test(name)) continue;
      const isTb = preferDirect && kindOf(name, platform, ports) === 'Thunderbolt';
      for (const n of list || []) {
        const v4 = n.family === 'IPv4' || n.family === 4;
        if (!n.internal && v4 && (isPrivate(n.address) || isLinkLocal(n.address)) && !seen.has(n.address)) {
          seen.add(n.address);
          if (isTb) direct.push(n.address);
          else if (isPrivate(n.address)) priv.push(n.address);
          else ll.push(n.address);
        }
      }
    }
  } catch {}
  // Default: private addresses first, link-local fills remaining slots.
  // With preferDirect: verified direct Thunderbolt bridges first, then private, then link-local.
  return [...direct, ...priv, ...ll].slice(0, MAX);
}

module.exports = { mine, isPrivate, isLinkLocal, MAX };
