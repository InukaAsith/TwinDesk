// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's listeners on what the app hands it (a link, the mesh's hub and its bus), which outlive the plugin:
// once the plugin stops, none of them is called, and none still holds the plugin's code (so it can leave memory).
// Features written for the app (Terminal's engines, CamShare) listen with link.on and never let go; a plugin hands
// them gated copies instead, and closes the gate in ctx.onStop.
//   const g = gate()
//   g.link(link)   the link, its on/once gated (everything else as it is)
//   g.hub(hub)     the hub: its on/once gated, and its bus's on/onPeer
//   g.wrap(fn)     one listener, gated
//   g.stop()       closed: no listener of these is called again, each is taken off where it can be (removeListener,
//                  off, or what on returned), and what's left on the app's objects lets go of the plugin's function
//   g.alive
'use strict';

function gate() {
  let alive = true;
  const cells = new Set(); // {fn}: a gated listener's function, let go of on stop
  const offs = []; // how to take a listener off again
  const wrap = (fn) => {
    if (typeof fn !== 'function') return fn;
    const cell = { fn };
    cells.add(cell);
    return (...a) => (alive && cell.fn ? cell.fn(...a) : undefined);
  };
  // o's methods named in names take a gated listener (their second argument); nested: {prop: names} the same for o[prop].
  const proxy = (o, names, nested = {}) => (o && (typeof o === 'object' || typeof o === 'function') ? new Proxy(o, {
    get(t, k) {
      if (Object.prototype.hasOwnProperty.call(nested, k)) return proxy(t[k], nested[k]);
      const v = t[k];
      if (typeof v !== 'function') return v;
      if (names.includes(k)) {
        return (ev, fn, ...rest) => {
          const w = wrap(fn);
          const ret = v.call(t, ev, w, ...rest);
          if (typeof ret === 'function') offs.push(ret); // an on that returns its off
          else if (typeof w === 'function') {
            const off = typeof t.removeListener === 'function' ? t.removeListener : typeof t.off === 'function' ? t.off : null;
            if (off) offs.push(() => off.call(t, ev, w));
          }
          return ret;
        };
      }
      return v.bind(t);
    },
  }) : o);
  return {
    get alive() { return alive; },
    stop() {
      alive = false;
      for (const off of offs.splice(0)) { try { off(); } catch {} }
      for (const c of cells) c.fn = null;
      cells.clear();
    },
    wrap,
    link: (l) => proxy(l, ['on', 'once']),
    hub: (h) => proxy(h, ['on', 'once'], { bus: ['on', 'onPeer'] }),
  };
}

module.exports = { gate };
