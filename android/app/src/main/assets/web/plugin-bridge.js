// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin's page on a phone gets before its own scripts (docs/plugins.md, "A page on the phone"): the same on Android
// (PluginPages.kt) and iPhone (PluginPages.swift). The app puts window.__tdLook = {dark, accent, os, can, name} before it, answers
// post(id, op, json) with __td(id, error, value), and says what happened with __td(-1, '', state), __td(-3, '', false) (the computer is back) and __td(-2, '', x, y, z, upX, upY, upZ, seconds).
// Ops that start with @ are the phone's own; the app checks each against what the plugin's manifest says it uses.
'use strict';
(() => {
  const droid = window.TDPlugin, look = window.__tdLook || {}, waits = new Map(), states = [], moves = new Set(), aways = [];
  const act = navigator.userActivation, acts = act && Object.getOwnPropertyDescriptor(Object.getPrototypeOf(act), 'isActive'); // the browser's own word for a tap just now
  const post = droid ? (i, op, a) => droid.call(i, op, a) : (i, op, a) => window.webkit.messageHandlers.TDPlugin.postMessage({ i, op, a });
  let n = 0, heard = null, last, had = false, back = null, away = !!look.away;
  try { delete window.TDPlugin; delete window.__tdLook; } catch (_) { /* stays */ }
  // Its only way out is this one.
  for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'WebSocket', 'EventSource']) try { Object.defineProperty(window, k, { value: undefined }); } catch (_) { /* the page's rules stop it too */ }
  const td = (i, e, v, ...more) => {
    if (i === -1) { last = v; had = true; for (const f of states) f(v); return; }
    if (i === -3) { away = !!v; for (const f of aways) f(away); return; }
    if (i === -2) { const m = [v, ...more]; for (const f of moves) f(v === null ? null : { rot: m.slice(0, 3), up: m.slice(3, 6), dt: m[6] }); return; }
    if (i === -4) { if (heard) heard(v); return; }
    const w = waits.get(i);
    if (!w) return;
    waits.delete(i);
    if (e) w[1](new Error(e)); else w[0](v);
  };
  td.back = () => { try { return !!back && back() === true; } catch (_) { return false; } };
  Object.defineProperty(window, '__td', { value: td });
  const ask = (op, a) => new Promise((ok, no) => { const i = ++n; waits.set(i, [ok, no]); post(i, String(op), JSON.stringify(a === undefined || a === null ? {} : a)); });
  const own = (op) => { if (String(op).startsWith('@')) throw new Error(`no ${op}`); return op; };
  window.TwinDesk = {
    call: async (op, a) => ask(own(op), a),
    onState: (f) => { states.push(f); if (had) f(last); },
    look: { dark: !!look.dark, accent: look.accent || '#0a84ff' },
    phone: {
      os: look.os, name: look.name || '', can: (what) => (look.can || []).includes(what),
      // Back (the button, or the swipe from the edge): f() → true if it went back in the page; else the page closes.
      onBack: (f) => { back = f; },
      close: () => ask('@close'),
      // The computer away (phone.away in the manifest): the page opened from what this phone kept, to read. away: so now; onAway(f): f(false) once
      // the computer is back, before its state comes. keep: what the page needs then, 2 MB each; null removes. kept: that, or null.
      get away() { return away; },
      onAway: (f) => { aways.push(f); },
      keep: (key, v) => ask('@keep', { key: String(key), v: v === undefined || v === null ? '' : JSON.stringify(v) }),
      kept: (key) => ask('@kept', { key: String(key) }).then((r) => (r.v ? JSON.parse(r.v) : null)),
      haptic: (kind) => ask('@haptic', { kind }), // 'tap' | 'heavy' | 'good' | 'bad'
      awake: (on) => ask('@awake', { on: !!on }), // the screen stays on while the page is open
      turn: (how) => ask('@turn', { how }), // 'any' | 'portrait' | 'landscape'
      copy: (text) => ask('@copy', { text: String(text) }),
      paste: () => ask('@paste').then((r) => r.text),
      share: (o) => ask('@share', { title: String((o && o.title) || ''), text: String((o && o.text) || '') }),
      open: (url) => ask('@open', { url: String(url) }), // an https address, in the browser
      voice: () => ask('@voice').then((r) => r.text), // one sentence, spoken: '' if nothing was
      // The microphone, after a tap: {audio, type}, base64 of an .m4a, 45 seconds at most. f({audio, type}), about every 2 seconds: so far, as
      // 'audio/aac'. Not in every TwinDesk: can('record').
      record: async (f) => {
        const mine = typeof f === 'function' ? f : null, r = ask('@record', { tap: !!(acts && acts.get && acts.get.call(act)), parts: !!mine });
        if (!heard) heard = mine;
        try { return await r; } finally { if (heard === mine) heard = null; }
      },
      stopRecord: () => ask('@stopRecord'), // record() gives the sound then
      // f({rot, up, dt}): how fast it turns and which way is up, both by the phone's x, y and z; null: no gyroscope. Returns a function that ends it.
      motion: (f) => { moves.add(f); if (moves.size === 1) ask('@motion', { on: true }).catch(() => { moves.delete(f); f(null); }); return () => { if (moves.delete(f) && !moves.size) ask('@motion', { on: false }).catch(() => {}); }; },
      // Kept on this phone, for this plugin: up to 256 KB.
      store: { get: (key) => ask('@get', { key: String(key) }).then((r) => (r.v === undefined || r.v === '' ? null : JSON.parse(r.v))), set: (key, v) => ask('@set', { key: String(key), v: v === undefined || v === null ? '' : JSON.stringify(v) }) },
    },
  };
  if (droid) droid.ready(); else window.webkit.messageHandlers.TDPlugin.postMessage({ i: 0, op: '@ready', a: '{}' });
})();
