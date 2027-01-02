// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.trackpad (docs/plugins.md): one finger sliding along an edge of this computer's trackpad. TwinDesk's helper recognises it
// (PadEdges.swift, PadEdges.cs, padedge.c), and reads the trackpad only while some plugin listens. Nothing else of it is told.
//   api(S, h) → {edges, info}
'use strict';

const EDGES = ['left', 'right', 'top', 'bottom'];
const SIZE = [0.02, 0.2];

function api(S, h) {
  const on = new Set(); // {edges, size, fn}
  let off = null, pads = 0, denied = false;
  // What the helper watches: all that's asked for here; with other plugins' (plugapp.cpp) it's put together there.
  const ask = async () => {
    const edges = EDGES.filter((e) => [...on].some((x) => x.edges.includes(e)));
    const r = await S.d.padEdges({ edges, size: Math.max(0, ...[...on].map((x) => x.size)) });
    pads = (r && r.pads) || 0;
    denied = !!(r && r.denied);
  };
  const quietly = () => ask().catch(() => {});
  const heard = (name, m) => {
    if (name !== 'padEdge' || !m || !EDGES.includes(m.edge)) return;
    const n = (v) => (Number.isFinite(v) ? v : 0);
    for (const x of [...on]) if (x.edges.includes(m.edge)) h.safe(x.fn, { at: m.at, edge: m.edge, by: n(m.by), pos: n(m.pos) });
  };
  const listen = () => {
    const { helper } = S.d;
    if (off || !helper) return;
    helper.on('event', heard);
    helper.on('ready', quietly); // a helper that started again knows nothing of it
    off = () => { helper.removeListener('event', heard); helper.removeListener('ready', quietly); off = null; };
  };
  const why = () => (pads ? '' : denied ? S.t('TwinDesk can’t read the touchpad yet. Allow mouse and keyboard access in Settings.') : S.t('No trackpad found'));
  return {
    // {edges: ['left', 'right', 'top', 'bottom'], size: how much of the trackpad is an edge, 0.02 to 0.2}, fn({at, edge, by, pos}) → stops it.
    edges: (o, fn) => {
      const edges = EDGES.filter((e) => o && Array.isArray(o.edges) && o.edges.includes(e));
      if (!edges.length || typeof fn !== 'function') throw new Error('{edges: left, right, top or bottom}, and a function');
      const x = { edges, size: Math.min(SIZE[1], Math.max(SIZE[0], Number.isFinite(o.size) ? o.size : 0.06)), fn };
      on.add(x);
      listen();
      quietly();
      const stop = () => { if (!on.delete(x)) return; if (!on.size && off) off(); quietly(); };
      h.onStop(stop);
      return stop;
    },
    // {here, why}: is there a trackpad TwinDesk can read, and if not, why.
    info: async () => { await ask(); return { here: pads > 0, why: why() }; },
  };
}

module.exports = { api };
