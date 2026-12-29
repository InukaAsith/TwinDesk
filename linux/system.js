// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux checks for Setup and General: the desktop session, input access on Wayland and the
// firewall (ufw or firewalld must let 47800/tcp and 47801/udp in). Fixes ask for the password once
// through pkexec.
//
// Input access (#144): on Wayland the helper reads /dev/input/event* (to see the mouse cross an edge
// and the hotkey; it grabs the devices only while this computer drives the other) and writes
// /dev/uinput. Both belong to the `input` group. That group is given to the helper alone, never to
// the user: Fix installs a copy of it, setgid `input`, in /usr/local/libexec/twindesk/<uid> (on
// NixOS the module's security.wrappers), and /dev/uinput goes to the `input` group. Other programs
// the user runs can't read the keyboard. The copy is the user's own and only they can run it (mode
// 2510): other accounts on the computer can't use it to read the keyboard. Its owner can't open it
// up either: a chmod or a write by someone outside `input` drops the setgid bit. Remove undoes
// everything Fix (or an older Fix, which added the user to `input`, or left a copy any account could
// run in /usr/local/libexec/twindesk) did.
'use strict';

const { execFile } = require('child_process');
const Pkexec = require('../shared/pkexec.js'); // pkexec where the app may not gain rights (#515)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const P = require('../shared/protocol.js');

const Ports = require('../shared/ports.js');
const PORTS = { get tcp() { return Ports.tcp(); }, get udp() { return Ports.udp(); } }; // General › Advanced
const portsKey = () => PORTS.tcp + '/' + PORTS.udp; // what ufw was fixed for (it can't be asked)

function run(cmd, args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(...Pkexec.command(cmd, args), { timeout }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || '').trim(), err: String(stderr || '').trim() });
    });
  });
}

// 'x11' | 'wayland' | 'unknown'; wsl: running in WSL (WSLg).
function session() {
  const t = String(process.env.XDG_SESSION_TYPE || '').toLowerCase();
  const type = t === 'x11' || t === 'wayland' ? t
    : process.env.WAYLAND_DISPLAY ? 'wayland' : process.env.DISPLAY ? 'x11' : 'unknown';
  let wsl = false;
  try { wsl = /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8')); } catch (_) { /* not Linux */ }
  return { type, wsl, desktop: process.env.XDG_CURRENT_DESKTOP || '' };
}

// {ok, tool: 'ufw'|'firewalld'|'', message}. `fixed` = this app already ran the ufw fix (ufw's
// rules can't be read without root).
async function checkFirewall(fixed) {
  const ufw = await run('systemctl', ['is-active', 'ufw']);
  if (ufw.out === 'active') {
    return fixed ? { ok: true, tool: 'ufw', message: 'ufw lets TwinDesk in' }
      : { ok: false, tool: 'ufw', message: 'ufw is on and may block TwinDesk.' };
  }
  const fwd = await run('firewall-cmd', ['--state']);
  if (fwd.out === 'running') {
    const ok = await firewalldOpen();
    return { ok, tool: 'firewalld', message: ok ? 'firewalld lets TwinDesk in' : 'firewalld blocks TwinDesk.' };
  }
  return { ok: true, tool: '', message: 'No firewall is on' };
}

// firewall-cmd --get-active-zones: "FedoraWorkstation (default)\n  interfaces: wlp2s0\n". Zone names
// are the lines that don't start with a space, without what newer firewalld adds after them (#509).
function activeZones(out) {
  return String(out || '').split('\n').filter((l) => l && !/^\s/.test(l)).map((l) => l.trim().split(/\s+/)[0]).filter(Boolean);
}

// The zones firewalld uses now (each network interface's, else the default one).
async function firewalldZones() {
  const act = await run('firewall-cmd', ['--get-active-zones']);
  const zones = act.ok ? activeZones(act.out) : [];
  if (zones.length) return zones;
  const def = await run('firewall-cmd', ['--get-default-zone']);
  return def.ok && def.out ? [def.out] : [];
}

// "1025-65535/tcp 47801/udp" covers port/proto?
function portsCover(list, port, proto) {
  return String(list || '').split(/\s+/).some((p) => {
    const m = /^(\d+)(?:-(\d+))?\/(\w+)$/.exec(p);
    return !!m && m[3] === proto && port >= Number(m[1]) && port <= Number(m[2] || m[1]);
  });
}

// Both ports open in every active zone, as a port or inside a range (Fedora Workstation's zone opens
// 1025-65535, which --query-port doesn't count) (#267).
async function firewalldOpen() {
  const zones = await firewalldZones();
  if (!zones.length) {
    const tcp = await run('firewall-cmd', ['--query-port=' + PORTS.tcp + '/tcp']);
    const udp = await run('firewall-cmd', ['--query-port=' + PORTS.udp + '/udp']);
    return tcp.out === 'yes' && udp.out === 'yes';
  }
  for (const z of zones) {
    const r = await run('firewall-cmd', ['--zone=' + z, '--list-ports']);
    if (!r.ok) return false;
    if (!portsCover(r.out, PORTS.tcp, 'tcp') || !portsCover(r.out, PORTS.udp, 'udp')) return false;
  }
  return true;
}

// Also mDNS (5353/udp): adb finds a phone's wireless debugging with it (phone-bridge.js).
async function fixFirewall(tool) {
  if (fs.existsSync('/etc/NIXOS')) {
    throw new Error('On NixOS, add networking.firewall.allowedTCPPorts = [ ' + PORTS.tcp + ' 47802 ]; and networking.firewall.allowedUDPPorts = [ ' + PORTS.udp + ' 5353 ]; in configuration.nix (or enable services.twindesk.enable).');
  }
  let script;
  const std = PORTS.udp === P.DISCOVERY_PORT ? '' : P.DISCOVERY_PORT; // the standard one stays open too
  if (tool === 'firewalld') {
    // Each active zone (an interface in a zone other than the default one is let in too); one
    // permanent change per command, as some firewalld versions refuse ports and a service together.
    const zones = (await firewalldZones()).filter((z) => /^[\w.-]+$/.test(z));
    const zs = zones.length ? zones.map((z) => ' --zone=' + z) : [''];
    script = zs.map((z) => 'firewall-cmd --permanent' + z + ' --add-port=' + PORTS.tcp + '/tcp --add-port=' + PORTS.udp + '/udp' + (std && ' --add-port=' + std + '/udp') + ' --add-port=' + P.QR_SHARE_PORT + '/tcp && firewall-cmd --permanent' + z + ' --add-service=mdns').join(' && ') + ' && firewall-cmd --reload';
  } else script = 'ufw allow ' + PORTS.tcp + '/tcp && ufw allow ' + PORTS.udp + '/udp' + (std && ' && ufw allow ' + std + '/udp') + ' && ufw allow 5353/udp && ufw allow ' + P.QR_SHARE_PORT + '/tcp'; // and Share by QR code's page
  const r = await run('pkexec', ['sh', '-c', script], 120000);
  if (r.ok) return true;
  throw new Error(r.code === 126 ? 'the password prompt was closed' : r.err || 'pkexec failed');
}

// '' or why the helper can't run in this session (helper.js canRun).
function inputBlocker(s) {
  if (s.type === 'x11') return process.env.DISPLAY ? '' : 'No X11 display';
  if (s.type !== 'wayland') return 'No desktop session';
  const st = inputAccess();
  if (!st.uinput) return 'Needs input access (Setup)';
  return '';
}

// ---- input access ----

const BIN_DIR = path.join(__dirname, '..', 'linux-helper', 'bin');
const HELPERS = ['macshare-linuxhelper', 'macshare-linuxhelper-multi'];
const SCOPED_ROOT = '/usr/local/libexec/twindesk'; // an older Fix's setgid copies, any account could run them
const SCOPED_DIR = path.join(SCOPED_ROOT, String(process.getuid ? process.getuid() : 0)); // Fix's setgid copies, this user's
const NIX_WRAPPERS = '/run/wrappers/bin'; // the NixOS module's (flake.nix security.wrappers)
const NIX_NAMES = { 'macshare-linuxhelper': 'twindesk-linuxhelper', 'macshare-linuxhelper-multi': 'twindesk-linuxhelper-multi' };
const UINPUT_RULE = 'KERNEL=="uinput", SUBSYSTEM=="misc", GROUP="input", MODE="0660", OPTIONS+="static_node=uinput"';
const nixos = () => fs.existsSync('/etc/NIXOS');

// The input group's id, or null.
function inputGid() {
  try {
    const line = fs.readFileSync('/etc/group', 'utf8').split('\n').find((l) => l.startsWith('input:'));
    const gid = line ? Number(line.split(':')[2]) : NaN;
    return Number.isInteger(gid) ? gid : null;
  } catch (_) { return null; }
}

// Root's (the NixOS wrapper) or this user's (Fix's copy), setgid, group input: a helper with the
// input group of its own.
function setgidInput(p) {
  try {
    const st = fs.statSync(p);
    return st.isFile() && (st.uid === 0 || st.uid === process.getuid()) && (st.mode & 0o2000) !== 0 && st.gid === inputGid();
  } catch (_) { return false; }
}

const digests = new Map(); // path -> {key (mtime, size), hex}
function digest(p) {
  const st = fs.statSync(p);
  const key = `${st.mtimeMs}:${st.size}`;
  const d = digests.get(p);
  if (d && d.key === key) return d.hex;
  const hex = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  digests.set(p, { key, hex });
  return hex;
}

// What to run for the bundled helper `bundled`: on Wayland, its setgid copy when there is one of
// this very version (an update makes Fix ask once more), else the bundled one.
function helperBin(bundled) {
  if (session().type !== 'wayland') return bundled;
  const name = path.basename(bundled);
  if (nixos()) {
    const w = path.join(NIX_WRAPPERS, NIX_NAMES[name] || name);
    return setgidInput(w) ? w : bundled;
  }
  const copy = path.join(SCOPED_DIR, name);
  try {
    if (setgidInput(copy) && digest(copy) === digest(bundled)) return copy;
  } catch (_) { /* not there */ }
  return bundled;
}

// /proc/bus/input/devices: the event devices that are keyboards (the kbd handler and key repeat, so
// not a power button) and pointers (a mouse handler). {keyboards, pointers}: /dev/input/eventN paths.
function inputKinds(text) {
  const out = { keyboards: [], pointers: [] };
  for (const block of String(text || '').split(/\n\s*\n/)) {
    const h = /^H: Handlers=(.*)$/m.exec(block);
    if (!h) continue;
    const handlers = h[1].trim().split(/\s+/);
    const ev = handlers.find((x) => /^event\d+$/.test(x));
    if (!ev) continue;
    const bits = parseInt((/^B: EV=([0-9a-f]+)\s*$/mi.exec(block) || [])[1] || '0', 16);
    if (handlers.includes('kbd') && (bits & 0x100000)) out.keyboards.push('/dev/input/' + ev);
    if (handlers.some((x) => /^mouse\d+$/.test(x))) out.pointers.push('/dev/input/' + ev);
  }
  return out;
}

// Wayland: can the helper inject (/dev/uinput) and read the devices (/dev/input/event*)? Through
// its setgid copy (scoped), or because this user can (the input group from an older Fix: `group`,
// which lets every program the user runs read the keyboard). stale: a copy from another version.
function inputAccess() {
  const can = (p, mode) => { try { fs.accessSync(p, mode); return true; } catch (_) { return false; } };
  const gid = inputGid();
  const byGroup = (p, bit) => { try { const st = fs.statSync(p); return gid !== null && st.gid === gid && (st.mode & bit) !== 0; } catch (_) { return false; } };
  let events = [];
  try { events = fs.readdirSync('/dev/input').filter((n) => n.startsWith('event')).map((n) => '/dev/input/' + n); } catch (_) { /* none */ }
  const bundled = path.join(BIN_DIR, HELPERS[0]);
  const scoped = helperBin(bundled) !== bundled;
  const uinput = can('/dev/uinput', fs.constants.W_OK) || (scoped && byGroup('/dev/uinput', 0o020));
  const readable = (p) => can(p, fs.constants.R_OK) || (scoped && byGroup(p, 0o040));
  // Every keyboard and pointer there is: a mouse readable through an ACL with the keyboards not
  // crosses over but types here (#508). Not known (no /proc): any device.
  let kinds = null;
  try { kinds = inputKinds(fs.readFileSync('/proc/bus/input/devices', 'utf8')); } catch (_) { /* not there */ }
  const these = kinds ? [...kinds.keyboards, ...kinds.pointers].filter((p) => events.includes(p)) : [];
  const read = these.length ? these.every(readable) : events.some(readable);
  // Another version's copy, or an older Fix's that any account could run (Fix takes it away).
  const stale = !scoped && !nixos() && [SCOPED_DIR, SCOPED_ROOT].some((d) => fs.existsSync(path.join(d, HELPERS[0])));
  const group = gid !== null && process.getgroups().includes(gid);
  return { uinput, read, scoped, stale, group };
}

// 'input' is missing when the helper can't inject (/dev/uinput) or its copy is stale: a copy
// from another version or an older Fix's means the helper can't read the devices until Fix
// runs again (#499).
function inputMissing(access) {
  return !access.uinput || !!access.stale;
}

// '' or the log note for a stale Fix copy. inputAccess is a Wayland check (and stale is never
// set on NixOS), so only a Wayland session with a stale copy gets the note.
function staleNote() {
  if (session().type !== 'wayland' || !inputAccess().stale) return '';
  return 'input access: Fix is from another TwinDesk version, so the helper can’t read the mouse and keyboard. Setup › Input access › Fix once more';
}

function user() {
  const u = require('os').userInfo().username;
  if (!/^[a-z_][a-z0-9_.-]*\$?$/i.test(u)) throw new Error('unexpected user name');
  return u;
}

async function asRoot(script, args = []) {
  const r = await run('pkexec', ['sh', '-c', script, 'sh', ...args], 120000);
  if (r.ok) return true;
  throw new Error(r.code === 126 ? 'the password prompt was closed' : r.err || 'pkexec failed');
}

// Once, as root: uinput at boot and in the input group, and the helpers' setgid input copies, which
// only this user can run. The user stays out of the group. Works at once (no logging out).
async function fixInput() {
  if (nixos()) {
    throw new Error('On NixOS, set programs.twindesk.enable = true; in configuration.nix (docs/nixos.md): it gives the helper alone the input group.');
  }
  const found = HELPERS.map((n) => path.join(BIN_DIR, n)).filter((p) => fs.existsSync(p));
  if (!found.length) throw new Error('the helper isn’t built');
  // An AppImage's files are on its FUSE mount, which root can't read (#432): copied out as this user
  // first, and root installs those copies. They go in before anything else changes, so a Fix that
  // fails there leaves no rules or empty folder behind.
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'twindesk-fix-'));
  try {
    fs.chmodSync(tmp, 0o755);
    const bins = found.map((p) => {
      const to = path.join(tmp, path.basename(p));
      fs.copyFileSync(p, to);
      fs.chmodSync(to, 0o755);
      return to;
    });
    await asRoot([
      'set -e',
      'getent group input >/dev/null || groupadd -r input',
      'u="$1"; shift',
      `install -d -m 0755 -o root -g root ${SCOPED_ROOT} ${SCOPED_DIR}`,
      `for f in "$@"; do install -m 2510 -o "$u" -g input "$f" "${SCOPED_DIR}/$(basename "$f")" || { rmdir ${SCOPED_DIR} 2>/dev/null; exit 1; }; done`,
      `rm -f ${HELPERS.map((n) => `${SCOPED_ROOT}/${n}`).join(' ')}`, // an older Fix's, any account could run them
      'modprobe uinput || true',
      'echo uinput > /etc/modules-load.d/twindesk-uinput.conf',
      `echo '${UINPUT_RULE}' > /etc/udev/rules.d/70-twindesk-uinput.rules`,
      'udevadm control --reload-rules || true',
      'udevadm trigger --action=change --sysname-match=uinput || true',
      'udevadm settle --timeout=5 || true',
    ].join('\n'), [user(), ...bins]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  digests.clear();
  return true;
}

// Takes this user out of the input group (an older Fix put it there). Counts from the next login.
async function leaveInputGroup() {
  await asRoot('gpasswd -d "$1" input >/dev/null 2>&1 || true', [user()]);
  return true;
}

// Undoes everything: the setgid copies, the uinput rules (Remote › Real gamepad's too: it asks
// again), loading uinput at boot, and this user in the input group.
async function removeInput() {
  if (nixos()) throw new Error('On NixOS, remove programs.twindesk from configuration.nix and rebuild (docs/nixos.md).');
  await asRoot([
    `rm -f ${HELPERS.flatMap((n) => [`${SCOPED_DIR}/${n}`, `${SCOPED_ROOT}/${n}`]).join(' ')}`,
    `rmdir ${SCOPED_DIR} 2>/dev/null || true`,
    `rmdir ${SCOPED_ROOT} 2>/dev/null || true`,
    'rm -f /etc/udev/rules.d/70-twindesk-uinput.rules /etc/udev/rules.d/60-twindesk-uinput.rules /etc/modules-load.d/twindesk-uinput.conf',
    'udevadm control --reload-rules || true',
    'udevadm trigger --action=change --sysname-match=uinput || true',
    '[ -e /dev/uinput ] && chown root:root /dev/uinput && chmod 0600 /dev/uinput || true', // udev leaves the old owner till a reboot
    'gpasswd -d "$1" input >/dev/null 2>&1 || true',
  ].join('\n'), [user()]);
  digests.clear();
  return true;
}

module.exports = {
  portsCover, portsKey, activeZones, inputKinds, session, checkFirewall, fixFirewall, inputBlocker, inputAccess, inputMissing, staleNote, fixInput, leaveInputGroup, removeInput, helperBin };
