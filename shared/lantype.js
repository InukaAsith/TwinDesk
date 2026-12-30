// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Whether a session on the local network goes through this computer's Wi-Fi, Ethernet, or a direct
// Thunderbolt bridge (#140): the interface on the other device's subnet, its kind, and link rank.
// Overview and the sidebar say "Thunderbolt" for a direct Thunderbolt bridge, "Ethernet" for a
// wired LAN cable (UI.via, state.net.lan), and "Wi-Fi" otherwise.
//   Linux:   /sys/class/net/<dev>/wireless for Wi-Fi; thunderbolt-net driver for Thunderbolt.
//   Mac:     networksetup -listallhardwareports names each device's port (Wi-Fi, Ethernet,
//            Thunderbolt Bridge, Thunderbolt Ethernet, USB 10/100/1000 LAN…), read on load and periodically.
//   Windows: the adapter's name and InterfaceDescription, read on load and periodically.
'use strict';

const fs = require('fs');
const Ifaces = require('./ifaces.js');

const v4 = (a) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(a || '').replace(/^::ffff:/i, ''));
  if (!m) return null;
  const o1 = +m[1], o2 = +m[2], o3 = +m[3], o4 = +m[4];
  if (o1 > 255 || o2 > 255 || o3 > 255 || o4 > 255) return null;
  return ((o1 << 24) | (o2 << 16) | (o3 << 8) | o4) >>> 0;
};

// The name of the local interface on the same subnet as `address` ('' none: Bluetooth, a route).
// Prefer the longest matching prefix (most specific subnet) when multiple interfaces overlap.
function ifaceFor(address, ifaces = Ifaces.interfaces()) {
  const peer = v4(address);
  if (peer == null) return '';
  let bestName = '';
  let bestMask = 0;
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' && i.family !== 4) continue;
      if (i.internal) continue;
      const a = v4(i.address), m = v4(i.netmask);
      if (a == null || m == null || !m) continue;
      if (((a & m) >>> 0) === ((peer & m) >>> 0) && m >= bestMask) {
        if (m > bestMask || !bestName) {
          bestMask = m;
          bestName = name;
        }
      }
    }
  }
  return bestName;
}

const portListeners = new Set();
function onPortsUpdated(fn) {
  portListeners.add(fn);
  return () => portListeners.delete(fn);
}
function notifyPortsUpdated() {
  last.at = 0; // invalidate cached lanType result
  for (const fn of portListeners) {
    try { fn(); } catch (_) {}
  }
}

// Mac: device -> hardware port name, from networksetup (async; '' until it's read).
let macPorts = null, macAt = 0;
function readMacPorts() {
  if (macAt && Date.now() - macAt < 5 * 60000) return;
  macAt = Date.now();
  require('child_process').execFile('/usr/sbin/networksetup', ['-listallhardwareports'], { timeout: 5000 }, (err, out) => {
    if (err) return;
    const map = {};
    let port = '';
    for (const line of String(out).split('\n')) {
      const p = /^Hardware Port:\s*(.+)$/.exec(line);
      if (p) port = p[1].trim();
      const d = /^Device:\s*(\S+)/.exec(line);
      if (d && port) map[d[1]] = port;
    }
    macPorts = map;
    notifyPortsUpdated();
  });
}

// What an interface is: 'Thunderbolt', 'Wi-Fi', 'Ethernet', or '' (not known).
function kindOf(name, platform = process.platform, ports = null) {
  if (!name) return '';
  if (platform === 'linux') {
    try {
      if (fs.existsSync(`/sys/class/net/${name}/wireless`)) return 'Wi-Fi';
      try {
        const drv = require('path').basename(fs.readlinkSync(`/sys/class/net/${name}/device/driver`));
        if (/^thunderbolt[-_]net$/.test(drv)) return 'Thunderbolt';
      } catch (_) {}
      return /^(en|eth|em|eno|ens|enp|usb)/.test(name) ? 'Ethernet' : '';
    } catch { return ''; }
  }
  if (platform === 'darwin') {
    if (!ports) readMacPorts();
    const map = ports || macPorts;
    const port = map && map[name];
    if (!port) return '';
    if (/wi-?fi|airport/i.test(port)) return 'Wi-Fi';
    if (/thunderbolt.*bridge/i.test(port)) return 'Thunderbolt';
    return /ethernet|lan|thunderbolt/i.test(port) && !/bridge/i.test(port) ? 'Ethernet' : '';
  }
  // Windows: check Thunderbolt across both adapter name and description first so a generic
  // name like "Ethernet 2" doesn't mask a "Thunderbolt Networking" description.
  const isWifi = (s) => /wi-?fi|wlan|wireless|802\.11|无线|無線|беспровод|kablosuz|sem fio/i.test(s) && !/^vEthernet/i.test(s);
  const isTb = (s) => /thunderbolt.*(network|bridge)/i.test(s);
  const isEth = (s) => /ethernet|^lan\b|local area connection|以太网|乙太網路|本地连接|區域連線|gbe|gigabit|подключение по локальной|yerel ağ|conexão local/i.test(s);
  const classify = (n, desc = '') => {
    if (isWifi(n) || isWifi(desc)) return 'Wi-Fi';
    if (isTb(n) || isTb(desc)) return 'Thunderbolt';
    if (isEth(n) || isEth(desc)) return 'Ethernet';
    return '';
  };
  if (platform === 'win32') {
    if (!ports) readWinDesc();
    const map = ports || winDesc;
    return classify(name, (map && map[name]) || '');
  }
  return classify(name);
}

// Link preference rank for a peer IPv4 address (higher = faster / more direct):
//   4: Direct Thunderbolt bridge (including auto-assigned 169.254.x.x on bridge0)
//   3: Wired Ethernet (configured non-link-local subnet)
//   2: Wi-Fi (configured non-link-local subnet)
//   1: Other routed / unknown non-link-local IPv4
//   0: Non-bridge link-local (169.254.x.x), loopback (127.x.x.x), or invalid/non-IPv4
function rankOf(address, { ifaces, platform = process.platform, ports = null } = {}) {
  const addr = String(address || '').replace(/^::ffff:/i, '');
  if (v4(addr) == null) return 0;
  if (/^127\./.test(addr)) return 0;
  let name = '';
  try { name = ifaceFor(addr, ifaces); } catch { name = ''; }
  const kind = kindOf(name, platform, ports);
  if (kind === 'Thunderbolt') return 4;
  if (/^169\.254\./.test(addr)) return 0; // non-bridge link-local ranks below configured subnets
  if (kind === 'Ethernet') return 3;
  if (kind === 'Wi-Fi') return 2;
  return 1;
}

// The session's link to `address`: 'Thunderbolt', 'Wi-Fi', 'Ethernet' or ''. Kept 10 s (invalidated on port refresh).
let last = { address: null, at: 0, kind: '' };
function lanType(address) {
  const now = Date.now();
  if (address === last.address && now - last.at < 10000) return last.kind;
  let kind = '';
  try { kind = kindOf(ifaceFor(address)); } catch { kind = ''; }
  last = { address, at: now, kind };
  return kind;
}

// Whether an interface is a USB-C link straight to the other device (TwinDesk Web, #web): a phone or
// tablet sharing its connection through the cable (iPhone USB, Android USB tethering over RNDIS/NCM)
// or a Thunderbolt/USB4 bridge. A USB Ethernet adapter is not one: that's a cable to a network.
const PHONE_PORT = /iphone|ipad|android|rndis|\bncm\b|pixel|galaxy|samsung|xiaomi|redmi|oneplus|motorola|huawei|honor|oppo|vivo|realme|nothing|sony|xperia|thunderbolt bridge/i;
const USB_DESC = /apple mobile device|remote ndis|rndis|usbncm|ncm|android|thunderbolt.*network/i;
let winDesc = null, winAt = 0;
function readWinDesc() {
  if (winAt && Date.now() - winAt < 60000) return;
  winAt = Date.now();
  require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-NetAdapter | Select-Object Name,InterfaceDescription | ConvertTo-Json -Compress'], { timeout: 8000, windowsHide: true }, (err, out) => {
    if (err) return;
    try {
      const j = JSON.parse(String(out));
      const map = {};
      for (const a of Array.isArray(j) ? j : [j]) if (a && a.Name) map[a.Name] = String(a.InterfaceDescription || '');
      winDesc = map;
      notifyPortsUpdated();
    } catch (_) {}
  });
}
function isUsbLink(name, address = '', platform = process.platform, ports = null) {
  if (!name) return false;
  if (platform === 'darwin') {
    if (!ports) readMacPorts();
    const map = ports || macPorts;
    const port = (map && map[name]) || '';
    if (/wi-?fi|airport/i.test(port)) return false;
    if (PHONE_PORT.test(port)) return true;
    return /^172\.20\.10\./.test(address) && /^en\d/.test(name);
  }
  if (platform === 'linux') {
    if (/^(usb|rndis)\d/.test(name)) return true;
    try {
      if (fs.existsSync(`/sys/class/net/${name}/wireless`)) return false;
      const drv = require('path').basename(fs.readlinkSync(`/sys/class/net/${name}/device/driver`));
      if (/^(ipheth|rndis_host|cdc_ncm|cdc_ether|thunderbolt[-_]net)$/.test(drv)) return true;
    } catch (_) {}
    return /^172\.20\.10\./.test(address);
  }
  if (/wi-?fi|wlan|wireless/i.test(name)) return false;
  if (!ports) readWinDesc();
  const map = ports || winDesc;
  if (map && USB_DESC.test(map[name] || '')) return true;
  return /^172\.20\.10\./.test(address);
}

// A new interface came up (a cable plugged in): read the port names again on the next ask.
function refreshPorts() { macAt = 0; winAt = 0; last.at = 0; if (process.platform === 'darwin') readMacPorts(); else if (process.platform === 'win32') readWinDesc(); }

// Warm up macOS hardware port names so early discovery/link ranking has them immediately.
if (process.platform === 'darwin') readMacPorts();

module.exports = { lanType, ifaceFor, kindOf, rankOf, isUsbLink, refreshPorts, onPortsUpdated, v4 };
