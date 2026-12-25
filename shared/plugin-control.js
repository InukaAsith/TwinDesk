// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// More of ctx.control (docs/plugins.md): devices and their connections, sharing this screen, the monitors, exact places
// in the layout, the pointer lock and the other plugins. Everything goes through the calls TwinDesk's own window makes,
// read from the state it draws. Loaded with the control capability only (shared/plugin-services.js).
//   extras(S, refuse) → {screen, rezume, devices, connect, disconnect, monitors, share, plugins, lock, move, map, portals, shelf, transfers, apps, run, can}
'use strict';

const P = require('./protocol.js');

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const SIDES = P.SIDES;

// What else of TwinDesk's window a plugin may do: control.run(name, …args), the window's own calls (*/ipc.js), which check
// what they're given. Never here: a call that lets another device in or shows it more (pairing, consent, debugging, the
// terminal, shared folders, the camera, microphones), installs something, or changes what isn't this person's.
const CALLS = [
  'pauseSend', 'resumeSend', 'forgetSend', 'cancelDrop', 'transfer', 'pinHistory', 'muteNotifApp', 'openReceivedFolder', 'openDrive',
  'listApps', 'launchApp', 'wakePeer', 'refreshFound', 'openMonitor', 'remoteScreen', 'iosScreen', 'identifyDisplays',
  'addVirtual', 'resizeVirtual', 'removeVirtual', 'checkUpdates',
];
const plain = (v) => { try { return JSON.parse(JSON.stringify(v)); } catch (_) { return null; } };

function extras(S, refuse) {
  const mac = () => S.system === 'mac';
  const mesh = () => !!S.net().mesh;
  const state = () => (S.d.state ? S.d.state() : S.call('getState')) || {};
  const up = (id) => S.net().ids().includes(id);

  // Every device TwinDesk knows: the paired ones, and those only seen around (paired: false). No address, key or token.
  // dial: this computer connects to it (else it connects here).
  function devices() {
    const st = state(), out = new Map();
    const add = (id, name, os, x) => {
      if (typeof id !== 'string' || !id) return;
      const o = out.get(id) || { id, name: '', os: '', phone: false, paired: false, connected: false, selected: false, nearby: false, dial: false };
      out.set(id, { ...o, ...x, name: o.name || String(name || ''), os: o.os || String(os || ''), phone: P.isPhoneOs(o.os || os) });
    };
    for (const id of S.net().ids()) { const i = S.net().info(id); add(id, i.name, i.os, { connected: true, paired: true }); }
    if (mesh()) for (const p of st.peers || []) add(p.id, p.name, p.os, { paired: p.state !== 'via', connected: !!p.connected, selected: !!p.selected, dial: p.role === (mac() ? 'host' : 'guest'), ...(p.via ? { via: p.via.map(String) } : {}) });
    else if (mac()) {
      for (const h of (st.guest && st.guest.hosts) || []) add(h.id, h.name, h.os, { paired: true, dial: true });
      for (const g of st.paired || []) add(g.id, g.name, g.os, { paired: true });
    } else {
      if (st.paired) add(st.paired.macId, st.paired.macName, st.paired.os, { paired: true, dial: true });
      for (const g of st.guests || []) add(g.id, g.name, g.os, { paired: true });
    }
    for (const f of st.found || []) add(f.id, f.name, f.os, { nearby: true });
    return [...out.values()];
  }
  const known = (id) => devices().find((d) => d.id === id) || refuse('No such device');

  // Asks a paired device for its connection; whether it came shows in devices(). Never pairs one.
  function connect(id) {
    const d = known(id);
    if (d.connected) return true;
    if (!d.paired) refuse('Pair it in TwinDesk first');
    if (d.phone) S.call('connectPhone', id);
    else if (mesh() && d.dial && S.d.mesh && S.d.mesh.links.get(id)) S.d.mesh.links.get(id).connect(true);
    else if (!mesh() && d.dial) S.call('connectAgain');
    else if (!d.nearby) refuse('It isn’t nearby. Open TwinDesk on it');
    else if (mac()) S.call('pairWith', id);
    else S.call('connectGuest', id);
    return true;
  }
  // As its own button: the device is picked first in Multi-device, so what else hangs on a goodbye (Lock when the phone
  // leaves, sharing) is told.
  function disconnect(id) {
    const d = known(id);
    if (!d.connected) return true;
    if (mesh() && !d.selected) S.call(mac() ? 'selectPeer' : 'setActivePeer', id);
    S.call(d.phone ? 'disconnectPhone' : 'disconnect');
    return true;
  }

  // This computer's monitors (device ''), and the others' it knows: each in its own computer's coordinates one-to-one,
  // all in the layout's plane in map().
  function monitors() {
    const { fromElectron } = require('./screen-mesh.js');
    const one = (device) => (d) => ({ device, id: d.id, name: d.name || '', x: d.x, y: d.y, width: d.w, height: d.h, scale: d.scale || 1, primary: d.primary === true });
    const mine = fromElectron(S.el.screen).map(one(''));
    if (mesh()) return mine;
    const st = state(), v = mac() ? st.input && st.input.map : st.kvmState && st.kvmState.map;
    return [...mine, ...((v && v.theirs) || []).map(one(S.net().ids()[0] || ''))];
  }

  // Multi-device's monitor map: where every device's monitors are. arranged: someone put them there, else from the grid.
  function map() {
    const m = mesh() && state().layout && state().layout.map;
    return m ? { arranged: !!m.arranged, skip: m.skip !== false, positions: m.world, monitors: (m.monitors || []).map((x) => ({ device: x.dev, id: x.id, x: x.x, y: x.y, width: x.w, height: x.h })) } : null;
  }
  // One device: {id, cell: {x, y}} of the grid (one there takes its place), {id, x, y, snap} on the map (snap 0: right there); one-to-one {side, along}.
  // {reset: true}: the map follows the grid again. {skip}: the pointer goes past devices that are away.
  async function move(v) {
    if (!isObj(v)) refuse('move({…})');
    const go = (name, ...a) => (mac() && !name.startsWith('setMap') ? S.call(name, a.length > 2 ? { id: a[0], x: a[1], y: a[2], ...(a.length > 3 ? { snap: a[3] } : {}) } : a[0]) : S.call(name, ...a));
    if (!mesh()) {
      if (!SIDES.includes(v.side) || !Number.isFinite(v.along)) return { ok: false, why: `side: ${SIDES.join(', ')}, and along` };
      await S.call('moveKvm', { side: v.side, along: Math.round(v.along) });
      return { ok: true };
    }
    if (v.reset === true) { await S.call('resetMap'); return { ok: true }; }
    if (typeof v.skip === 'boolean') { await S.call('setMapSkip', v.skip); return { ok: true }; }
    const cells = () => state().layout.cells;
    if (typeof v.id !== 'string' || !cells()[v.id]) return { ok: false, why: 'No such device' };
    if (isObj(v.cell)) {
      const { x, y } = v.cell;
      if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: false, why: 'cell: {x, y}' };
      const was = state().layout.rev;
      await go('setLayoutCell', v.id, x, y);
      return state().layout.rev !== was ? { ok: true } : { ok: false, why: 'It has to be next to another device' };
    }
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return { ok: false, why: 'x and y' };
    await go('moveOnMap', v.id, v.x, v.y, ...(Number.isFinite(v.snap) ? [v.snap] : []));
    return { ok: true };
  }

  // ---- this computer's screen on the other device ----

  const share = {
    get() {
      const st = state();
      const p = mac() ? st.stream || {} : st.pcScreen || {};
      const on = mac() ? !!(st.sharing && st.sharing.on) : !!p.mode && p.mode !== 'off';
      const word = (m) => ({ virtual: 'extend', none: 'off', default: st.displayMode || 'mirror' }[m] || m || 'off');
      const targets = Array.isArray(p.targets) ? p.targets.map((t) => ({ device: t.id, name: t.name || '', mode: mac() && !on ? 'off' : word(t.mode), status: String(t.status || '') })) : [];
      return { on: on || targets.some((t) => t.mode !== 'off'), mode: on ? (mac() ? word(st.displayMode) : p.mode) : 'off', status: String(p.status || ''), error: String(p.error || ''), targets };
    },
    // {mode: 'mirror' | 'extend', monitor, device}: monitor is an id of monitors(); device in Multi-device, else the one in use.
    async start(o) {
      const { mode = 'mirror', device = '', monitor = '' } = isObj(o) ? o : {};
      if (!['mirror', 'extend'].includes(mode)) return { ok: false, why: 'mode: mirror, extend' };
      if (!S.net().ids().length) return { ok: false, why: 'No device is connected' };
      if (device && !up(device)) return { ok: false, why: 'That device isn’t connected' };
      const mine = monitors().filter((m) => !m.device);
      if (monitor && !mine.some((m) => m.id === String(monitor))) return { ok: false, why: 'No such monitor' };
      const screen = monitor || (mine.find((m) => m.primary) || mine[0] || {}).id || '';
      if (mac()) {
        if (mesh() && device) {
          // Sharing off: on for this one only, not for every device that would get it by default.
          if (!state().sharing.on) for (const t of (state().stream || {}).targets || []) if (t.id !== device && t.mode === 'default') await S.call('setStreamTarget', { id: t.id, choice: { mode: 'none' } });
          const r = await S.call('setStreamTarget', { id: device, choice: mode === 'extend' ? { mode: 'virtual' } : { mode, displayId: screen } });
          if (r && r.ok === false) return { ok: false, why: String(r.error || 'failed') };
        } else {
          await S.call('setDisplayMode', mode);
          if (monitor && mode === 'mirror') await S.call('selectDisplay', Number(monitor));
        }
        if (!state().sharing.on) await S.call('setSharing', true);
        return { ok: true, value: share.get() };
      }
      if (mesh() && device) {
        const r = await S.call('setPcScreenTarget', device, { mode, ...(mode === 'mirror' ? { displayId: screen } : {}) });
        if (r && r.ok === false) return { ok: false, why: r.error === 'virtual-limit' ? 'The virtual display is already used by another device' : String(r.error || 'failed') };
      } else {
        if (monitor && mode === 'mirror') await S.call('setPcScreen', { monitor: String(monitor) });
        await S.call('setPcScreenMode', mode);
      }
      const now = share.get();
      return now.on ? { ok: true, value: now } : { ok: false, why: now.error || 'TwinDesk didn’t start it', value: now };
    },
    async stop(device = '') {
      const on = share.get();
      if (device && mesh()) await (mac() ? S.call('setStreamTarget', { id: device, choice: { mode: 'none' } }) : S.call('setPcScreenTarget', device, { mode: 'off' }));
      else if (mac()) await S.call('setSharing', false);
      else {
        for (const t of on.targets) if (t.mode !== 'off') await S.call('setPcScreenTarget', t.device, { mode: 'off' });
        if (share.get().on) await S.call('setPcScreenMode', 'off');
      }
      return { ok: true, value: share.get() };
    },
  };

  // The plugins the person installed: a switch as the Plugins window's. One loaded by hand only while that is allowed.
  const plugins = {
    list: () => (S.plugins ? S.plugins().list() : []),
    set: (id, on) => (S.plugins ? S.plugins().set(String(id), on === true) : { ok: false, why: 'Not in this app' }),
  };

  // The pointer kept where it is (not a setting: gone when the devices disconnect).
  const lock = {
    get: () => { const st = state(), v = (mac() ? st.input : st.kvmState) || {}; return v.locked === true; },
    set: async (on) => {
      if (on && !S.net().ids().length) return { ok: false, why: 'No device is connected' };
      await S.call('setKvm', { locked: on === true });
      return { ok: true };
    },
  };

  // Mouse › Cursor portals: the rules for one computer, as the page has them.
  const portals = {
    get: () => plain(S.d.kvm.portalView()),
    set: async (rules, device) => {
      if (!Array.isArray(rules)) refuse('rules: a list');
      await S.call('setPortals', { rules, ...(device === undefined ? {} : { peer: String(device) }) });
      const now = (S.d.kvm.portalView().peers || []).find((x) => device === undefined || x.id === String(device));
      return now && JSON.stringify(now.rules.map((x) => x.id)) === JSON.stringify(rules.map((x) => x && x.id)) ? { ok: true } : { ok: false, why: 'TwinDesk didn’t take it' };
    },
  };

  // File Shelf's own window: open it, or put files on it.
  const shelf = {
    open: (view) => { S.call('showFileShelf', view === 'shelf' ? 'shelf' : 'recent'); return true; },
    add: (paths) => { if (typeof S.d.shelf !== 'function') refuse('Not in this app'); S.d.shelf({ view: 'shelf', add: (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string').slice(0, 200) }); return true; },
  };

  const own = () => S.d.actions || {};
  const can = () => CALLS.filter((n) => typeof own()[n] === 'function');
  const run = async (name, ...a) => plain((await (CALLS.includes(name) ? S.call(name, ...a) : refuse('Not something a plugin may do'))) ?? null);
  // File Sharing › Transfers, and the other computer's apps (after run('listApps')).
  const transfers = () => plain((state().files || {}).transfers) || [];
  const apps = () => plain((state().apps || {}).list) || [];

  // Another computer's screen in a window here, as Receive screen's own button; a phone's: ctx.phone.screen().
  function screen(id) {
    const d = known(id);
    if (!d.connected) refuse('That device isn’t connected');
    if (d.phone) refuse('ctx.phone.screen(id) for a phone');
    if (mesh() && !d.selected) S.call(mac() ? 'selectPeer' : 'setActivePeer', id);
    if (typeof own().openMonitor === 'function') S.call('openMonitor');
    else S.call('remoteScreen', { share: true });
    return true;
  }
  // ReZume: what the other device offers to go on with here (null: nothing, or it is off).
  const rezume = {
    offer: () => { const r = state().rezume || {}; return r.on && r.incoming ? S.offerOf(r.incoming) : null; },
    take: () => { S.call('rezumeDo', { a: 'take' }); return true; },
    dismiss: () => { S.call('rezumeDo', { a: 'dismiss' }); return true; },
  };

  return { screen, rezume, devices, connect, disconnect, monitors, map, move, share, plugins, lock, portals, shelf, transfers, apps, run, can };
}

module.exports = { extras };
