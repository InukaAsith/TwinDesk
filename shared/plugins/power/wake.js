// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Wake-on-LAN, the Power plugin's third part (was linux/wake.js, windows/wake.js and mac/wake.js).
//   Each side sends `wol.info {macs, address}` to every device as it connects (the same message as
//   before, so a TwinDesk without plugins still learns how to wake this one, and tells us). It's kept per
//   device in the plugin's wake.json, so Overview › Paired shows Wake on a computer that isn't connected
//   (ctx.devices.actions): a magic packet (6 × 0xFF, then its MAC address 16 times) to every broadcast
//   address and its last address, ports 9 and 7. The link keeps retrying by itself, so it connects as
//   soon as the other computer is up.
//   This computer's own side (the page): whether its network adapter may wake it, and a switch that
//   changes it with the administrator's permission. Linux: up wired adapters' sysfs power/wakeup (+ ethtool
//   wol g); Windows: wake-check.ps1 / wake-set.ps1 (powercfg, the adapter's WakeOnMagicPacket); Mac:
//   pmset's womp (Wake for network access).
'use strict';

const dgram = require('dgram');
const fs = require('fs');
const path = require('path');

const T_INFO = 'wol.info';
const MAC_RE = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;
const WAKING_MS = 20000; // "Waking …" on its row this long
const MAX_PEERS = 20;

function magic(mac) {
  const bytes = Buffer.from(mac.replace(/:/g, ''), 'hex');
  const buf = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) bytes.copy(buf, 6 + i * 6);
  return buf;
}

// Linux: up physical wired adapters (they have a device/ in sysfs, no wireless/): wakeup armed?
function linuxAdapters(root = '/sys/class/net') {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(root); } catch (_) { return out; }
  for (const name of names) {
    const base = path.join(root, name);
    if (!fs.existsSync(path.join(base, 'device'))) continue; // virtual (lo, docker, bridges, tun)
    const read = (f) => { try { return fs.readFileSync(path.join(base, f), 'utf8').trim(); } catch (_) { return ''; } };
    if (read('operstate') !== 'up') continue;
    if (fs.existsSync(path.join(base, 'wireless'))) continue; // Wi-Fi rarely wakes from off
    out.push({ name, armed: read('device/power/wakeup') === 'enabled' });
  }
  return out;
}

// The settings.json of before (wake.peers), checked as each app's settings.js did.
function peersFrom(v) {
  const out = {};
  for (const [id, p] of Object.entries(v && typeof v === 'object' ? v : {}).slice(0, MAX_PEERS)) {
    const macs = (Array.isArray(p && p.macs) ? p.macs : []).map((x) => String(x).toLowerCase()).filter((x) => MAC_RE.test(x)).slice(0, 8);
    if (id.length > 100 || !macs.length) continue;
    out[id] = { name: String(p.name || '').slice(0, 200), os: String(p.os || '').slice(0, 20), macs, address: typeof p.address === 'string' ? p.address.slice(0, 64) : '', at: Number(p.at) || 0 };
  }
  return out;
}

function migrate(old, dataDir) {
  const file = path.join(dataDir(), 'wake.json');
  if (fs.existsSync(file)) return;
  const peers = peersFrom(old && old.wake && old.wake.peers);
  if (Object.keys(peers).length) fs.writeFileSync(file, JSON.stringify({ peers }, null, 2) + '\n');
}

// o: {linuxRoot, send(socketTargets)} for tests.
function wake(ctx, o = {}) {
  const os = ctx.system.os;
  const file = path.join(ctx.dataDir(), 'wake.json');
  let peers = {};
  try { peers = peersFrom(JSON.parse(fs.readFileSync(file, 'utf8')).peers); } catch (_) { peers = {}; }
  const save = () => { try { fs.writeFileSync(file, JSON.stringify({ peers }, null, 2) + '\n'); } catch (e) { ctx.log(`wake.json: ${e.message}`); } };
  let last = null; // {id, at}: the last wake sent
  let state = { checked: false, on: null, busy: false, error: '' }; // this computer's own

  // Tell every device how to wake this one as it connects.
  const info = () => ({ t: T_INFO, macs: ctx.network.macs(), address: ctx.network.address() });
  let told = new Set();
  const tell = () => {
    const now = new Set(ctx.devices.list().map((d) => d.id));
    for (const id of now) if (!told.has(id)) ctx.wire.send(id, info());
    told = now;
  };
  ctx.devices.onChange(tell);
  tell();

  // A device's wol.info: kept for it, saved only when it changed (it comes again on every connect).
  ctx.wire.on(T_INFO, (m, from) => {
    const d = ctx.devices.list().find((x) => x.id === from);
    const macs = (Array.isArray(m && m.macs) ? m.macs : []).map((x) => String(x).toLowerCase()).filter((x) => MAC_RE.test(x)).slice(0, 8);
    if (!d || !macs.length) return;
    const address = typeof m.address === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(m.address) ? m.address : '';
    const name = String(d.name || '').slice(0, 200);
    const was = peers[from];
    if (was && was.name === name && was.os === d.os && was.address === address && String(was.macs) === String(macs)) return;
    peers[from] = { name, os: d.os || '', macs, address, at: Date.now() };
    const ids = Object.keys(peers);
    if (ids.length > MAX_PEERS) for (const id of ids.sort((a, b) => peers[a].at - peers[b].at).slice(0, ids.length - MAX_PEERS)) delete peers[id];
    save();
    ctx.refresh();
  });

  const send = o.send || ((p) => {
    const sock = dgram.createSocket('udp4');
    sock.on('error', (e) => ctx.log(`wake: ${e.message}`));
    sock.bind(() => {
      sock.setBroadcast(true);
      const targets = new Set(['255.255.255.255', ...ctx.network.interfaces().map((i) => i.broadcast).filter(Boolean)]);
      if (p.address) targets.add(p.address);
      let n = 0;
      for (const mac of p.macs) for (const host of targets) for (const port of [9, 7]) {
        n++;
        sock.send(magic(mac), port, host, () => { if (--n === 0) sock.close(); });
      }
    });
  });

  // Wake a paired computer. False when it never told us how.
  ctx.handle('wake', ({ id } = {}) => {
    const p = peers[id];
    if (!p) return false;
    send(p);
    last = { id, at: Date.now() };
    ctx.log(`magic packet for ${p.name} (${p.macs.join(', ')})`);
    ctx.refresh();
    ctx.after(WAKING_MS, () => ctx.refresh()); // "Waking …" ends
    ctx.after(8000, () => ctx.devices.retry()); // a computer this one dials: try again once it had time to wake
    return true;
  });

  const connected = () => new Set(ctx.devices.list().map((d) => d.id));
  ctx.devices.actions(() => {
    const out = {};
    const on = connected();
    for (const [id, p] of Object.entries(peers)) {
      const waking = !on.has(id) && last && last.id === id && Date.now() - last.at < WAKING_MS;
      out[id] = [{ op: 'wake', args: { id }, when: 'offline', label: waking ? 'Waking…' : 'Wake', busy: !!waking, hint: waking ? 'Waking {name}…' : '', vars: { name: p.name } }];
    }
    return out;
  });

  // ---- this computer: may its network adapter wake it ----

  async function check() {
    try {
      if (os === 'linux') {
        const list = linuxAdapters(o.linuxRoot);
        state = { ...state, on: list.length ? list.some((a) => a.armed) : null };
      } else if (os === 'win') {
        const out = (await ctx.shell.ps('wake-check.ps1', {}, { timeout: 30000 })).trim();
        const list = out ? [].concat(JSON.parse(out)) : [];
        // magic is '' when Windows wouldn't tell without elevation: then armed alone decides.
        state = { ...state, on: list.length ? list.some((a) => a.armed && (!a.magic || a.magic === 'Enabled')) : null };
      } else if (os === 'mac') {
        const m = /\bwomp\s+(\d)/.exec(await ctx.shell.run('/usr/bin/pmset', ['-g']));
        state = { ...state, on: m ? m[1] === '1' : null };
      }
      state = { ...state, checked: true, error: '' };
    } catch (e) {
      state = { ...state, checked: true, on: null, error: e.message };
    }
    ctx.refresh();
  }

  ctx.handle('wakeOn', async ({ on } = {}) => {
    if (state.busy) return false;
    state = { ...state, busy: true, error: '' };
    ctx.refresh();
    try {
      if (os === 'linux') {
        const names = linuxAdapters(o.linuxRoot).map((a) => a.name).filter((n) => /^[\w.-]+$/.test(n));
        if (!names.length) throw new Error('No wired network adapter is connected');
        await ctx.shell.admin(names.map((n) => `(command -v ethtool >/dev/null && ethtool -s ${n} wol ${on ? 'g' : 'd'}); echo ${on ? 'enabled' : 'disabled'} > /sys/class/net/${n}/device/power/wakeup`).join('; '));
      } else if (os === 'win') {
        await ctx.shell.ps('wake-set.ps1', { On: !!on }, { admin: true });
      } else if (os === 'mac') {
        await ctx.shell.admin(`/usr/bin/pmset -a womp ${on ? 1 : 0}`);
      }
    } catch (e) {
      const cancelled = e.message === 'cancelled';
      state.error = cancelled ? (os === 'win' ? 'Windows didn’t allow it' : os === 'mac' ? '' : 'The administrator prompt was declined') : e.message;
    }
    state.busy = false;
    await check();
    return true;
  });
  ctx.handle('wakeCheck', () => check());
  check();

  // The page's card.
  return () => {
    const hint = state.error ? state.error : state.busy ? 'Changing…' : !state.checked ? 'Checking…'
      : os === 'mac' ? (state.on == null ? 'Checking…' : 'Wake for network access. Asks for your password to change it')
        : state.on == null ? (os === 'win' ? 'No network adapter here can wake {me}' : 'No wired network adapter here can wake {me}')
          : os === 'win' ? 'Its network adapter wakes {me} on a magic packet. Asks for administrator rights to change it'
            : 'Its wired network adapter wakes {me} on a magic packet. Asks for your password to change it';
    return {
      title: 'Wake from the network',
      rows: [{
        label: 'Let the other computer wake {me}', hint, vars: { me: ctx.system.name() || 'this computer' },
        toggle: { on: state.on === true, op: 'wakeOn', disabled: !state.checked || state.on == null || state.busy },
      }],
    };
  };
}

module.exports = { wake, migrate, magic, peersFrom, linuxAdapters, T_INFO, WAKING_MS };
