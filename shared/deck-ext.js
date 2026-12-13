// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck's extension point (docs/plugins.md, ctx.deck): what plugins add to the Deck on this computer,
// read by shared/deck.js. One registry for the process, so the Deck and the plugin host meet without
// either being wired to the other in the apps' mains.
//   kinds    an action kind a plugin runs: {run(action) → Promise, after?: ms (its state again then)}
//   states   a key of deck.state a plugin fills: {want({widgets, layout, req}) → bool, get(same) → Promise}
//            (only asked while want says a tile, a widget or an editor needs it: nothing is tried otherwise)
//   widgets  a widget's tap a plugin answers: {run(action) → Promise}
//   caps     {key: bool} a plugin adds to the Deck's caps (what the editor and the device offer)
// The phones' Deck draws the same actions and widgets as before (their catalogs are built in), so a
// plugin takes over a kind or a state key TwinDesk already has (obs, spotify, agents, builds) or adds one
// only this computer's editor knows.
// Each add returns a function that takes it back (the host calls it when the plugin stops).
'use strict';

const kinds = new Map(); // kind -> {owner, run, after}
const states = new Map(); // key -> {owner, want, get}
const widgets = new Map(); // what -> {owner, run}
const caps = new Map(); // owner -> () => {key: bool}
const listeners = new Set(); // () => void: what plugins give changed (the Deck sends its layout again)
const refreshers = new Set(); // () => void: a plugin's state changed (the Deck sends its state again)

const changed = () => { for (const fn of listeners) { try { fn(); } catch (_) { /* a Deck that went */ } } };

function add(map, key, owner, entry) {
  const had = map.get(key);
  if (had && had.owner !== owner) throw new Error(`the Deck’s ${key} is ${had.owner}’s`);
  map.set(key, { owner, ...entry });
  changed();
  return () => { if (map.get(key) && map.get(key).owner === owner) { map.delete(key); changed(); } };
}

module.exports = {
  kind: (k, owner, { run, after = 0 }) => add(kinds, k, owner, { run, after }),
  state: (key, owner, { want, get }) => add(states, key, owner, { want, get }),
  widget: (what, owner, { run }) => add(widgets, what, owner, { run }),
  caps(owner, fn) {
    caps.set(owner, fn);
    changed();
    return () => { if (caps.get(owner) === fn) { caps.delete(owner); changed(); } };
  },
  // For shared/deck.js.
  hasKind: (k) => kinds.has(k),
  runKind: (a) => kinds.get(a.k).run(a),
  afterKind: (k) => (kinds.get(k) || {}).after || 0,
  widgetRun: (what) => (widgets.get(what) || {}).run || null,
  allCaps() {
    const out = {};
    for (const fn of caps.values()) { try { Object.assign(out, fn() || {}); } catch (_) { /* skip it */ } }
    return out;
  },
  // {key: value} of every state whose plugin wants to say something now; one that fails says nothing.
  async states(o) {
    const out = {};
    await Promise.all([...states].map(async ([key, s]) => {
      let want = false;
      try { want = !!s.want(o); } catch (_) { want = false; }
      if (!want) return;
      try { const v = await s.get(o); if (v !== undefined && v !== null) out[key] = v; } catch (_) { /* nothing */ }
    }));
    return out;
  },
  onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  onRefresh: (fn) => { refreshers.add(fn); return () => refreshers.delete(fn); },
  refresh: () => { for (const fn of refreshers) { try { fn(); } catch (_) { /* a Deck that went */ } } },
  // Tests: forget everything.
  _reset() { kinds.clear(); states.clear(); widgets.clear(); caps.clear(); listeners.clear(); refreshers.clear(); },
};
