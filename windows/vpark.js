// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Move windows' parking screen (Apps › Move windows › Keep moved windows on a hidden virtual screen): a window moved
// to another device waits on a virtual monitor of the Virtual Display Driver (vdd.js) instead of past the screens'
// edge. Past the edge it can't take a click, so it came back in front, here, whenever it was used from its copy
// (shared/movewin.js touch); on the parking screen the clicks and keys reach it where it is.
// That screen is nobody's: it's put where it only touches the real screens at a corner, left out of Electron's
// screen list in this process (every page, the Mouse map, the layout sent to the other devices, Share screen) and
// out of the helper's edges (its own and the Full KVM service's: parkScreen, kvmConfig's hidden), and the pointer is
// taken back to the real screens when it gets there by itself. It's on only while a window waits on it, and never
// while Extend has the driver's monitor (or added monitors are set: a new count restarts the driver).
//   const vp = vpark({ vdd, helper, screen, on: () => bool, kvm: () => kvm, log })
//   vp.spot(wid, gone) → Promise<{x, y} | null>   a place for that window there (null: park it past the edge);
//                                            gone(): called if Extend takes the monitor while it waits there
//   vp.free(wid)                             it came back; the last one lets the screen go
//   vp.used()                                input from a copy is going to a window there (the pointer may be there)
//   vp.hidden()                              {x, y, w, h} of the screen, or null
'use strict';

const FENCE_MS = 250; // how often the pointer is checked while the screen is there
const QUIET_MS = 1500; // input from a copy this recently: the pointer is there on purpose

function vpark({ vdd, helper, screen, on, kvm = () => null, log = (m) => console.log('[apps] ' + m) }) {
  const parked = new Map(); // wid → gone(): the windows waiting there
  let mon = null; // the screen: {name, x, y, width, height} (physical px)
  let rising = null; // its coming up
  let lastUse = 0;
  let outside = null; // the pointer's last place on a real screen
  let fence = null;

  const rect = () => (mon ? { x: mon.x, y: mon.y, w: mon.width, h: mon.height } : null);
  const inside = (p) => !!mon && p.x >= mon.x && p.y >= mon.y && p.x < mon.x + mon.width && p.y < mon.y + mon.height;

  // Electron's screen list in this process without it (the Mouse map, Share screen, the layout sent out …).
  const all = screen.getAllDisplays.bind(screen);
  screen.getAllDisplays = () => {
    const list = all();
    if (!mon || list.length < 2) return list;
    return list.filter((d) => {
      const o = d.nativeOrigin || (screen.dipToScreenPoint ? screen.dipToScreenPoint({ x: d.bounds.x, y: d.bounds.y }) : d.bounds);
      return !(Math.abs(o.x - mon.x) <= 1 && Math.abs(o.y - mon.y) <= 1);
    });
  };

  // The helpers' edges: ours directly, the Full KVM service's through kvmConfig (kvm.js applyConfig reads hidden()).
  function tell() {
    helper.send('parkScreen', { hidden: rect() });
    const k = kvm();
    if (k && k.applyConfig) { try { k.applyConfig(); } catch (_) { /* its next config carries it */ } }
  }

  // The pointer on the real screens: back where it last was there when it went over by itself.
  function watch(go) {
    clearInterval(fence);
    fence = null;
    if (!go) return;
    fence = setInterval(() => {
      let p;
      try { p = screen.dipToScreenPoint(screen.getCursorScreenPoint()); } catch (_) { return; }
      if (!inside(p)) { outside = p; return; }
      if (Date.now() - lastUse < QUIET_MS || !outside) return;
      helper.send('moveTo', { x: Math.round(outside.x), y: Math.round(outside.y) });
    }, FENCE_MS);
    if (fence.unref) fence.unref();
  }

  // Where it goes: touching the real screens only at the bottom right corner of the one furthest down and right.
  async function place(m) {
    const r = await helper.request('displays').catch(() => null);
    const real = ((r && r.displays) || []).filter((d) => d.name !== m.name);
    if (!real.length) return;
    const far = real.reduce((a, b) => (b.x + b.width + b.y + b.height > a.x + a.width + a.y + a.height ? b : a));
    const x = far.x + far.width, y = far.y + far.height;
    if (m.x === x && m.y === y) return;
    await helper.request('displayPlace', { name: m.name, x, y }).catch(() => null);
  }

  async function rise() {
    const m = await vdd.hold(true);
    if (!m) return null;
    await place(m);
    return (await vdd.parkMon()) || m;
  }

  async function spot(wid, gone = () => {}) {
    if (!on() || !vdd.state.installed || vdd.wanted || (vdd.extras && vdd.extras.length)) return null;
    parked.set(wid, gone);
    if (!mon) {
      if (!rising) rising = rise().finally(() => { rising = null; });
      const m = await rising;
      if (!m) { parked.delete(wid); if (!parked.size) vdd.hold(false).catch(() => {}); return null; }
      if (!mon) {
        mon = m;
        log(`parking screen on at ${m.x},${m.y} ${m.width}x${m.height}`);
        tell();
        watch(true);
      }
    }
    if (!parked.has(wid)) return null; // came back while the screen came up
    return { x: mon.x + 40, y: mon.y + 40 };
  }

  async function free(wid) {
    if (!parked.delete(wid) || parked.size) return;
    if (rising) await rising.catch(() => null);
    if (parked.size) return;
    watch(false);
    await vdd.hold(false).catch(() => {});
    if (mon) log('parking screen off');
    mon = null; // after it's gone: it's left out until then
    tell();
  }

  // Extend switches the driver's monitor on for itself: what waits there goes past the edge (it would show there).
  vdd.onEvict = () => {
    if (!mon) return;
    log('parking screen taken by Extend: moved windows go past the edge');
    const was = [...parked.values()];
    parked.clear();
    vdd.parking = false; // Extend's now: its own end switches it off
    for (const gone of was) { try { gone(); } catch (_) { /* that one stays */ } }
    watch(false);
    mon = null;
    tell();
  };

  return {
    spot, free, hidden: rect,
    used: () => { lastUse = Date.now(); },
    get count() { return parked.size; },
  };
}

module.exports = { vpark };
