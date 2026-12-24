// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Geometry and validation for explicit, directional cursor portals.
(function (root) {
'use strict';

const SIDES = new Set(['left', 'right', 'top', 'bottom']);
const MODIFIERS = new Set(['Command', 'Control', 'Alt', 'Shift']);
const LOCAL_PEER = 'self';
// DOM physical-key codes avoid tying a portal to one keyboard layout. Modifier-only chords use ''.
const KEY = /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|20)|Space|Tab|Escape|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Arrow(?:Up|Down|Left|Right))$/;

function endpoint(value) {
  if (!value || typeof value !== 'object' || typeof value.display !== 'string' || !value.display || value.display.length > 200 ||
      !SIDES.has(value.side) || !Number.isFinite(value.from) || !Number.isFinite(value.to) ||
      value.from < 0 || value.to > 1 || value.from >= value.to ||
      (value.name !== undefined && (typeof value.name !== 'string' || value.name.length > 200))) return null;
  const out = { display: value.display, side: value.side, from: value.from, to: value.to };
  if (value.name) out.name = value.name;
  return out;
}

// A saved endpoint also names its display, because the id the OS gives a display can change when monitors are
// reconnected. Keep the id while it still has that name, else take the one display with that name. With the name
// gone or on two displays, the endpoint is marked unmatched: it fires nowhere and shows as unavailable instead of
// landing on another monitor. Rules saved without a name keep going by id.
function resolveEnd(displays, e) {
  if (!e || !e.name || !Array.isArray(displays)) return e;
  const byId = displays.find((d) => d.id === e.display);
  if (byId && byId.name === e.name) return e;
  const same = displays.filter((d) => d.name === e.name);
  return same.length === 1 ? { ...e, display: same[0].id } : { ...e, unmatched: true };
}

function resolve(mine, theirs, rules) {
  return (Array.isArray(rules) ? rules : []).map((r) => ({ ...r, source: resolveEnd(mine, r.source), target: resolveEnd(theirs, r.target) }));
}

// Before saving: name each endpoint after its display, keeping a name it already has (an unmatched one included).
function named(mine, theirs, rules) {
  const add = (displays, e) => {
    const d = !e.name && Array.isArray(displays) && displays.find((x) => x.id === e.display);
    return d && typeof d.name === 'string' && d.name && d.name.length <= 200 ? { ...e, name: d.name } : e;
  };
  return (Array.isArray(rules) ? rules : []).map((r) => ({ ...r, source: add(mine, r.source), target: add(theirs, r.target) }));
}

// Rules saved before names existed, named once from the displays they point at now (the first start after
// the update, or once the other computer's displays are known). Null when there is nothing new to save.
function withNames(mine, theirs, rules) {
  if (!Array.isArray(rules) || rules.every((r) => r.source.name && r.target.name)) return null;
  const out = named(mine, theirs, rules);
  return JSON.stringify(out) === JSON.stringify(rules) ? null : out;
}

function overlaps(a, b) {
  return a.display === b.display && a.side === b.side && Math.max(a.from, b.from) < Math.min(a.to, b.to);
}

function normalize(value, opts) {
  if (!Array.isArray(value) || value.length > 32) return null;
  const local = !!(opts && opts.local);
  const seen = new Set();
  const rules = [];
  for (const rule of value) {
    if (!rule || typeof rule.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(rule.id) || seen.has(rule.id)) return null;
    const source = endpoint(rule.source), target = endpoint(rule.target);
    const key = rule.key === undefined ? '' : rule.key;
    if (!source || !target || (local && source.display === target.display) || typeof key !== 'string' || (key && !KEY.test(key)) ||
        !Array.isArray(rule.modifiers) || rule.modifiers.some((m) => !MODIFIERS.has(m)) ||
        new Set(rule.modifiers).size !== rule.modifiers.length) return null;
    seen.add(rule.id);
    rules.push({ id: rule.id, source, target, modifiers: [...rule.modifiers].sort(), key });
  }
  // Ambiguous rules are refused rather than silently changing where the cursor goes.
  for (let i = 0; i < rules.length; i++) for (let j = i + 1; j < rules.length; j++) {
    const a = rules[i], b = rules[j];
    if (overlaps(a.source, b.source)) return null;
  }
  return rules;
}

// Offset is relative to the source display, not the whole virtual desktop. Clamp rounding error.
function mapOffset(rule, offset) {
  if (!Number.isFinite(offset)) return null;
  const t = Math.max(0, Math.min(1, (offset - rule.source.from) / (rule.source.to - rule.source.from)));
  return rule.target.from + t * (rule.target.to - rule.target.from);
}

// Pure routing decision. The native input hook must supply a display-local position and the
// currently held physical keys; no match means the caller keeps its ordinary local behavior.
function route(rules, location, held) {
  if (!Array.isArray(rules) || !location || !held || typeof location.display !== 'string' ||
      !SIDES.has(location.side) || !Number.isFinite(location.offset) || !Array.isArray(held.modifiers) ||
      !Array.isArray(held.keys)) return null;
  const rule = rules.find((r) => r.source.display === location.display && r.source.side === location.side &&
    location.offset >= r.source.from && (location.offset < r.source.to || (r.source.to === 1 && location.offset === 1)) &&
    r.modifiers.every((m) => held.modifiers.includes(m)) && (!r.key || held.keys.includes(r.key)));
  if (!rule) return null;
  return { id: rule.id, display: rule.target.display, side: rule.target.side, offset: mapOffset(rule, location.offset) };
}

// Convert a display-local edge offset to the bounding-box offset used by existing helpers.
function desktopOffset(displays, endpointValue, offset) {
  if (!Array.isArray(displays) || !Number.isFinite(offset)) return null;
  const display = displays.find((d) => d.id === endpointValue.display);
  if (!display || !displays.length) return null;
  const vertical = endpointValue.side === 'left' || endpointValue.side === 'right';
  const start = vertical ? 'y' : 'x', length = vertical ? 'h' : 'w';
  if (displays.some((d) => !Number.isFinite(d[start]) || !Number.isFinite(d[length]) || d[length] <= 0)) return null;
  const lo = Math.min(...displays.map((d) => d[start]));
  const hi = Math.max(...displays.map((d) => d[start] + d[length]));
  return (display[start] + Math.max(0, Math.min(1, offset)) * display[length] - lo) / (hi - lo);
}

// Exact destination inside the selected display. Unlike a desktop-wide edge offset, this does not
// accidentally pick another monitor when their positions overlap along an axis.
function entryPoint(displays, target, offset) {
  if (!Array.isArray(displays) || !target || target.unmatched || !SIDES.has(target.side) || !Number.isFinite(offset)) return null;
  const d = displays.find((item) => item.id === target.display);
  if (!d || ![d.x, d.y, d.w, d.h].every(Number.isFinite) || d.w < 4 || d.h < 4) return null;
  const t = Math.max(0, Math.min(1, offset));
  const x = Math.max(d.x + 2, Math.min(d.x + d.w - 2, d.x + t * d.w));
  const y = Math.max(d.y + 2, Math.min(d.y + d.h - 2, d.y + t * d.h));
  if (target.side === 'top') return { x, y: d.y + 2 };
  if (target.side === 'bottom') return { x, y: d.y + d.h - 2 };
  if (target.side === 'left') return { x: d.x + 2, y };
  return { x: d.x + d.w - 2, y };
}

// Whether an interval has no adjacent local display. Occupied source intervals require a held
// shortcut; destination intervals can also be occupied while their return route is armed.
function exposed(displays, e) {
  if (!Array.isArray(displays) || !endpoint(e)) return false;
  const d = displays.find((item) => item.id === e.display);
  if (!d || ![d.x, d.y, d.w, d.h].every(Number.isFinite) || d.w < 4 || d.h < 4) return false;
  const vertical = e.side === 'left' || e.side === 'right';
  const start = vertical ? d.y : d.x, len = vertical ? d.h : d.w;
  const lo = start + e.from * len, hi = start + e.to * len;
  return !displays.some((other) => {
    if (other === d || ![other.x, other.y, other.w, other.h].every(Number.isFinite)) return false;
    const sameEdge = e.side === 'left' ? Math.abs(other.x + other.w - d.x) < 1
      : e.side === 'right' ? Math.abs(other.x - (d.x + d.w)) < 1
        : e.side === 'top' ? Math.abs(other.y + other.h - d.y) < 1
          : Math.abs(other.y - (d.y + d.h)) < 1;
    const a = vertical ? other.y : other.x, b = a + (vertical ? other.h : other.w);
    return sameEdge && Math.max(lo, a) < Math.min(hi, b);
  });
}

// An occupied source edge is safe to intercept only with an explicit held shortcut; otherwise
// normal local movement between the two displays must remain possible.
function usableSource(displays, rule) {
  if (!rule || !endpoint(rule.source) || !entryPoint(displays, rule.source, rule.source.from)) return false;
  return exposed(displays, rule.source) || (Array.isArray(rule.modifiers) && rule.modifiers.length > 0) || !!rule.key;
}

function usableTarget(displays, target) {
  return !!endpoint(target) && !!entryPoint(displays, target, target.from);
}

// A local portal links two different displays on this computer.
function usableLocal(displays, rule) {
  if (!rule || !endpoint(rule.source) || !endpoint(rule.target) || rule.source.display === rule.target.display) return false;
  return usableSource(displays, rule) && usableTarget(displays, rule.target);
}

// For the Windows and Linux helpers (Portals.cs, portals.c), which know neither Electron's display ids
// nor its points: a display named by where its middle is, 0–1 of the bounding box of all of them.
function center(displays, id) {
  if (!Array.isArray(displays) || !displays.length) return null;
  const d = displays.find((x) => x.id === id);
  if (!d || ![d.x, d.y, d.w, d.h].every(Number.isFinite)) return null;
  const x0 = Math.min(...displays.map((x) => x.x)), y0 = Math.min(...displays.map((x) => x.y));
  const x1 = Math.max(...displays.map((x) => x.x + x.w)), y1 = Math.max(...displays.map((x) => x.y + x.h));
  if (!(x1 > x0) || !(y1 > y0)) return null;
  const r = (v) => Math.round(v * 1e6) / 1e6;
  return { cx: r((d.x + d.w / 2 - x0) / (x1 - x0)), cy: r((d.y + d.h / 2 - y0) / (y1 - y0)) };
}

// An endpoint with its display's middle (cx, cy) added; null when the display is gone.
function helperEnd(displays, e) {
  const c = e && center(displays, e.display);
  return c ? { ...e, ...c } : null;
}

// Rules as every helper reads them: the Mac's by display id, the others' by cx/cy (both are sent).
function helperRules(displays, rules) {
  const out = [];
  for (const r of Array.isArray(rules) ? rules : []) {
    const source = helperEnd(displays, r.source);
    if (source) out.push({ ...r, source });
  }
  return out;
}

const BITS = { Command: 1, Control: 2, Alt: 4, Shift: 8 };

// ---- Export / import bundles -------------------------------------------------
// Display ids are per machine (and peer ids per pairing), so a saved bundle names displays
// instead. An import resolves those names against the displays present here and is refused
// wholesale when a name is missing or ambiguous, rather than guessing a monitor.
const BUNDLE_KIND = 'twindesk-cursor-portals';
const BUNDLE_VERSION = 1;

function displayName(d) {
  if (!d || typeof d.name !== 'string') return null;
  const name = d.name.trim();
  return name && name.length <= 200 ? name : null;
}

// name -> display, with duplicates marked null so they can never resolve.
function byName(displays) {
  const map = new Map();
  if (!Array.isArray(displays)) return map;
  for (const d of displays) {
    const name = displayName(d);
    if (!name || typeof d.id !== 'string' || !d.id) continue;
    map.set(name, map.has(name) ? null : d);
  }
  return map;
}

function namedEndpoint(e, names) {
  if (!e || typeof e !== 'object') return null;
  const name = typeof e.displayName === 'string' ? e.displayName.trim() : '';
  const d = name ? names.get(name) : null;
  if (!d || !SIDES.has(e.side) || !Number.isFinite(e.from) || !Number.isFinite(e.to) ||
      e.from < 0 || e.to > 1 || e.from >= e.to) return null;
  return { display: d.id, side: e.side, from: e.from, to: e.to };
}

function nameOfEndpoint(e, displays) {
  const d = (displays || []).find((x) => x.id === e.display);
  const name = d && displayName(d);
  // A name shared by two displays cannot be told apart on import, so it cannot be exported.
  if (!name || (displays || []).filter((x) => displayName(x) === name).length !== 1) return null;
  return { displayName: name, side: e.side, from: e.from, to: e.to };
}

// opts: { mine, theirs, local, peerName } — theirs is the peer's displays (mine again when local).
function exportRules(value, opts = {}) {
  const local = !!opts.local;
  const rules = normalize(value, { local });
  if (!rules) return null;
  const theirs = local ? opts.mine : opts.theirs;
  const out = [];
  for (const r of rules) {
    const source = nameOfEndpoint(r.source, opts.mine);
    const target = nameOfEndpoint(r.target, theirs);
    if (!source || !target) return null;
    out.push({ id: r.id, source, target, modifiers: r.modifiers, key: r.key });
  }
  return {
    app: 'TwinDesk', kind: BUNDLE_KIND, version: BUNDLE_VERSION, local,
    ...(!local && typeof opts.peerName === 'string' && opts.peerName.trim() ? { peerName: opts.peerName.trim().slice(0, 200) } : {}),
    rules: out,
  };
}

function importRules(value, opts = {}) {
  let bundle = value;
  if (typeof value === 'string') {
    try { bundle = JSON.parse(value); } catch { return null; }
  }
  if (!bundle || typeof bundle !== 'object' || bundle.app !== 'TwinDesk' || bundle.kind !== BUNDLE_KIND ||
      bundle.version !== BUNDLE_VERSION || typeof bundle.local !== 'boolean' || !Array.isArray(bundle.rules)) return null;
  const local = !!opts.local;
  if (bundle.local !== local) return null;
  if (!local && typeof bundle.peerName === 'string' && typeof opts.peerName === 'string' && opts.peerName.trim() &&
      bundle.peerName.trim().toLowerCase() !== opts.peerName.trim().toLowerCase()) return null;
  const mineNames = byName(opts.mine), theirsNames = byName(local ? opts.mine : opts.theirs);
  const rules = [];
  for (const r of bundle.rules) {
    if (!r || typeof r !== 'object') return null;
    const source = namedEndpoint(r.source, mineNames), target = namedEndpoint(r.target, theirsNames);
    if (!source || !target) return null;
    rules.push({ id: r.id, source, target, modifiers: r.modifiers, key: r.key });
  }
  const normalized = normalize(rules, { local });
  if (!normalized) return null;
  for (const r of normalized) {
    const usable = local ? usableLocal(opts.mine, r)
      : usableSource(opts.mine, r) && usableTarget(opts.theirs, r.target);
    if (!usable) return null;
  }
  return normalized;
}

// The Linux helper's list (its JSON reader skips arrays): "id,side,from,to,cx,cy,bits,key;…".
function helperList(rules) {
  return (Array.isArray(rules) ? rules : []).filter((r) => r && r.source && Number.isFinite(r.source.cx)).map((r) => {
    const bits = (r.modifiers || []).reduce((b, m) => b | (BITS[m] || 0), 0);
    return [r.id, r.source.side, r.source.from, r.source.to, r.source.cx, r.source.cy, bits, r.key || ''].join(',');
  }).join(';');
}

// Straight to a place on the other computer's edges (ctx.control.kvm.to): {display, side, offset 0–1} → kvm.take's where,
// as a portal there; null when it has no such place.
function landing(theirs, to) {
  if (!to || typeof to !== 'object') return null;
  const target = endpoint({ display: String(to.display || ''), side: to.side, from: 0, to: 1 });
  const offset = Number.isFinite(to.offset) ? Math.max(0, Math.min(1, to.offset)) : 0.5;
  if (!target || !usableTarget(theirs, target)) return null;
  const along = desktopOffset(theirs, target, offset);
  return { portal: { target, offset }, side: target.side, offset: along === null ? 0.5 : along };
}
const api = { landing, LOCAL_PEER, overlaps, normalize, endpoint, resolveEnd, resolve, named, withNames, mapOffset, desktopOffset, route, entryPoint, exposed, usableSource, usableTarget, usableLocal, center, helperEnd, helperRules, helperList, exportRules, importRules };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CursorPortals = api;
})(typeof self !== 'undefined' ? self : this);
