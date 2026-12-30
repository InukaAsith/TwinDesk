// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// meshkvm.cpp against {linux,windows,mac}/mesh/kvm.js: made-up devices, maps, crossings, messages and keys to both, and
// everything each sent, told the helper, saved, showed or logged, in the same order. node kvm.js <program> [seed] [scenes]
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const cp = require('child_process');
const spawn = cp.spawn;
const path = require('path');

// One clock for the JavaScript, moved by hand, as the C++ has.
const real = { immediate: setImmediate };
let now = 1000000, next = 0, timers = [], turns = [];
Date.now = () => now;
require('perf_hooks').performance.now = () => now;
const timer = (fn, ms) => { const t = { at: now + Math.max(ms, 1), id: ++next, fn, unref() {} }; timers.push(t); return t; };
global.setTimeout = timer;
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t && !(t && x === t.t)); if (t) t.gone = true; };
global.setInterval = (fn, ms) => { const o = {}; const go = () => { fn(); if (!o.gone) o.t = timer(go, ms); }; o.t = timer(go, ms); return o; };
global.clearInterval = global.clearTimeout;
global.setImmediate = (fn) => { const t = { fn }; turns.push(t); return t; };
global.clearImmediate = (t) => { turns = turns.filter((x) => x !== t); };
const settle = () => new Promise((r) => real.immediate(r));
const pass = async (ms) => { const to = now + ms; for (;;) { const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t || t.at > to) break; timers.shift(); now = t.at; t.fn(); await settle(); } now = to; };

let log = [], env = {};
const say = (...l) => log.push(JSON.parse(JSON.stringify(l))); // as it was at that moment
const has = (what, id) => (env[what] || []).includes(id);
const root = path.join(__dirname, '../../..');
const stub = (file, exports) => { const f = path.join(root, file); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] }; };
stub('linux/inputmethod.js', { wrap: (request, send) => ({ request, send }) });
stub('linux/pointeraccel.js', { watch() {}, get: () => ({ accelProfile: 'flat', accelSpeed: 0.5 }) });
stub('linux/edgeflash.js', { play: (o) => say('flash', o.side, o.leaving) });
stub('shared/flick-land.js', { flickOff: () => env.flickOff });
stub('mac/mesh/store.js', { saveSettings: (s) => say('save', s.kvm) });
stub('mac/gesture-mode.js', { nativeDockSwipes: () => env.dock && !env.gestureKeys, missionControl: (a) => say('mission', a || '') });
cp.execFile = (file, args, done) => { if (args[1] === 'Apps') say('launcher'); done(env.noLauncher ? new Error() : null); };
require(path.join(root, 'shared/blepipe.js')).backlog = () => env.bleQueued;
const print = console.log;
console.log = (...a) => say('log', a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
const P = require('../../../shared/protocol.js');
const KVM = { linux: require('../../../linux/mesh/kvm.js'), windows: require('../../../windows/mesh/kvm.js'), mac: require('../../../mac/mesh/kvm.js').Kvm };
const SYNC = Object.fromEntries(['linux', 'windows', 'mac'].map((o) => [o, require(`../../../${o}/mesh/layout-sync.js`)]));

const seed = Number(process.argv[3]) || 1, scenes = Number(process.argv[4]) || 90;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const some = (l, n) => [...l].sort(() => r() - 0.5).slice(0, n);
const often = (p, a, b) => (r() < p ? a : b);

// ---- what's asked ----
const SIDES = P.SIDES;
const DEVS = { mac: ['Studio', 'mac'], mac2: ['MacBook', 'mac'], win: ['Desk', 'win'], lin: ['Thinkpad', 'linux'], phone: ['Pixel', 'android'], iph: ['iPhone', 'ios'], tab: ['Tablet', 'android'], new: ['Newer', ''] };
const IDS = Object.keys(DEVS);
const SIZES = [[1920, 1080], [1440, 900], [1080, 1920], [2560, 1440]];
const screens = () => { let x = 0, y = 0; return Array.from({ length: pick([1, 1, 2, 3]) }, (_, k) => { const [w, h] = pick(SIZES), d = { id: String(k + 1), x, y, w, h, scale: 1, primary: k === 0, name: pick(['A', 'B', 'C']) }; if (r() < 0.6) x += w; else y += h; return d; }); };
const end = () => { const a = pick([0, 0, 0.25]); return { display: pick(['1', '1', '2']), side: pick(SIDES), from: a, to: pick([1, 0.75]), ...(r() < 0.5 ? { name: pick(['A', 'B', 'C']) } : {}) }; };
const rule = (k) => ({ id: `r${k}`, source: end(), target: end(), modifiers: some(['Shift', 'Alt', 'Command', 'Control'], pick([0, 0, 1, 2])), key: pick(['', '', 'KeyA']) });
const rules = () => Array.from({ length: int(1, 4) }, (_, k) => rule(k));
const linkedBy = () => Object.fromEntries(some(IDS, int(0, 2)).map((id) => [id, r() < 0.7]));
const settingsOf = () => ({
  kvm: { mouse: r() < 0.93, keyboard: r() < 0.9, driveOther: true, beDriven: true, linked: r() < 0.93, linkedBy: linkedBy(), ble: r() < 0.6, resistancePx: pick([0, 40]), crossingModifier: pick(['', 'Alt', 'Command']), stayFullscreen: r() < 0.3,
    syncPads: r() < 0.2, crossCooldownMs: 250, arrivalGuardMs: 500, arrivalGuardPx: 8, speed: pick([1, 1, 1.5, 0.5]), scrollSpeed: pick([1, 1.5, 0.5]), reverseScroll: r() < 0.3, gestures: r() < 0.9, crossAnim: r() < 0.8, shakeHome: r() < 0.8, shakeLevel: pick(['', 'hard']),
    portalsOn: r() < 0.5, portalKeys: pick(['there', 'back', 'both']), portalsByPeer: Object.fromEntries(some([...IDS, 'self'], int(0, 5)).map((id) => [id, r() < 0.03 ? 'x' : rules()])), jumps: { mac: 'Control+Alt+1', self: 'Control+Alt+2', phone: 'Control+Alt+3' } },
  keys: { swapCtrlCmd: r() < 0.7, hotkey: pick(['AltRight', '', 'F14']), lockKeys: pick(['Scrolllock', 'Scrolllock', 'F14']), emergencyKeys: pick(['Control+Alt+Q', 'x']), typeTheirs: r() < 0.3, modMap: { on: r() < 0.3, keys: { AltLeft: 'ControlLeft' } },
    presets: { active: pick(['base', 'p']), profiles: [{ id: 'p', name: 'P', icon: 1, mods: true, explicitIME: true, rules: [['CapsLock', 'ime'], ['F8', 'shot'], ['Control+C', 'copy'], ['F7', 'desk'], ['Shift+Meta', 'ime']] }] } },
  files: { edgeDrag: r() < 0.85, dropToMac: r() < 0.85, acceptFromMac: r() < 0.7, flickThrow: r() < 0.5, shortcuts: r() < 0.5, copyKeys: 'Control+Alt+C', pasteKeys: 'Control+Alt+V' },
});
const CODES = ['KeyA', 'KeyC', 'KeyQ', 'ScrollLock', 'F14', 'Escape', 'CapsLock', 'F7', 'F8', 'F13', 'Digit1', 'Digit2', 'Digit3', 'ControlLeft', 'AltLeft', 'MetaLeft', 'ShiftRight', 'NumLock'];
const inputEv = (own) => pick([ // own: from our own helper, which sends numbers
  () => ({ t: 'k.mm', dx: int(-9, 9), dy: often(0.9, int(-9, 9), own ? 0 : pick(['4', null])) }), () => ({ t: 'k.mm', dx: 1.5, dy: 0, ...(r() < 0.1 ? { smooth: true } : {}) }),
  () => ({ t: pick(['k.md', 'k.mu', 'k.mu']), b: pick([0, 0, 0, 1, 4]) }), () => ({ t: 'k.wh', dx: pick([0, 1, -3]), dy: pick([1, -1, 0.4, 12]), mode: pick(['line', 'pixel', 'pixel']) }),
  () => ({ t: pick(['k.kd', 'k.ku']), code: pick(CODES), ...(r() < 0.3 ? { ch: pick(['a', 'q', 'ж']) } : {}), ...(r() < 0.2 ? { tx: 'ж' } : {}) }),
  () => ({ t: 'k.kd', code: pick(CODES) }),
  () => ({ t: 'k.ge', g: pick(['zoom', 'zoom', 'dock', 'smartZoom', 'back', 'forward', 'overview', 'appWindows', 'desktop', 'spaceLeft', 'spaceRight', 'launcher', 'rotate']), v: pick([0.1, 0.4, -0.35, 'x']), phase: pick(['begin', 'change', 'end', 'cancel', 'odd']), motion: int(0, 5), mean: pick(['overview', 'desktop', 'dock', 3]) }),
  () => ({ t: 'k.mod', flags: pick([0, 5, 16]) }), () => ({ t: 'k.kd', code: 5 }),
])();
const offset = () => pick([0, 0.1, 0.25, 0.5, 0.5, 0.75, 1]);
const drag = (os) => often(0.3, { drag: pick([{ paths: ['/a', '/b'] }, { paths: ['bad'] }, { paths: ['/a', 'bad'] }, ...(os === 'mac' ? [] : [{}, { paths: 'x' }])]) }, {});
const answers = () => ['answer', some(['portalCapabilities', 'kvmConfig', 'placePortal', 'capsLock', 'flickSides', 'keyLayout'], often(0.1, 1, 0)), { portalCapabilities: { version: often(0.95, 3, 2), localDisplays: true }, kvmConfig: {}, placePortal: {},
  keyLayout: { ok: true, layout: { KeyA: 'a', KeyC: 'c', KeyQ: 'q', Digit1: '1' }, type: true }, caps: { ok: true, on: r() < 0.5, num: r() < 0.5 }, capsLock: { ok: true, on: r() < 0.5, num: r() < 0.5 } }];

// What could come next, seen from where the JavaScript one is now.
const then = []; // steps that belong together
function nextStep(o) {
  if (then.length) { const q = then.shift(); return typeof q === 'function' ? q() : q; }
  const k = o.kvm, up = o.hub.bus.connectedIds(), at = k.partner, route = often(0.95, k.route, k.route - 1), n = r();
  const someone = () => often(0.8, at || pick(up.length ? up : IDS), pick(IDS));
  if (n < 0.1) return answers();
  if (n < 0.14) return ['pass', pick([1, 20, 60, 150, 260, 1001, 2300])];
  if (n < 0.19) return ['turn'];
  if (n < 0.23) { const away = IDS.filter((id) => !up.includes(id)); if (away.length) { const id = pick(away); return ['up', { id, name: DEVS[id][0], os: DEVS[id][1], ble: r() < 0.15, mesh: r() < 0.8, dialled: r() < 0.4 }]; } }
  if (n < 0.24) return ['down', someone()].filter((x) => x !== undefined && (x === 'down' || up.includes(x))).concat([[]]).slice(0, 2);
  if (n < 0.25) return ['ble', someone(), r() < 0.4];
  if (n < 0.252 && k.locked) { then.push(...up.map((id) => ['down', id])); return ['view']; }
  if (n < 0.257 && k.mode === 'home' && o.os === 'mac' && up.includes('phone')) { // a phone we have no bridge to: through another computer
    then.push(['locked', false], ['jump', 'phone', null], () => ['msg', { t: 'kvm.home', route: k.route, offset: offset(), side: pick(SIDES) }, k.partner || 'phone']);
    return ['env', 'ready', false];
  }
  if (n < 0.262 && k.mode === 'driven') { // held modifiers alone are a preset's too, unless something was clicked meanwhile
    const e = (m) => ['msg', m, at], q = [e({ t: 'k.kd', code: 'ShiftLeft' }), e({ t: 'k.kd', code: 'MetaLeft' }), e({ t: 'k.md', b: 0 }), e({ t: 'k.ku', code: 'MetaLeft' }), e({ t: 'k.ku', code: 'ShiftLeft' })];
    if (r() < 0.5) q.splice(2, 1);
    then.push(...q.slice(1));
    return q[0];
  }
  if (n < 0.264 && at) { then.push(['settings', settingsOf()]); return ['env', pick(['noIn', 'noOut']), [at]]; }
  if (n < 0.275) { const l = up.filter((id) => id !== o.hub.selectedId); if (l.length) return ['select', pick(l)]; }
  if (n < 0.283) return ['settings', settingsOf()];
  if (n < 0.3) return ['env', ...pick([() => ['noOut', some(IDS, pick([0, 0, 1]))], () => ['noIn', some(IDS, pick([0, 0, 1]))], () => ['noDrags', some(IDS, 1)], () => ['carried', pick(['', '', 'x9'])], () => ['blocked', pick(['', '', '', 'left', 'all'])], () => ['queued', pick([0, 0, 70000])], () => ['bleQueued', pick([0, 600])], () => ['bridge', r() < 0.8], () => ['ready', r() < 0.7], () => ['flickOff', r() < 0.2], () => ['dragSides', r() < 0.5], () => ['heard', { ...env.heard, [someone()]: now }]])()];
  if (n < 0.33) return pick([['config'], ['ready'], ['exit'], ['view'], ['view'], ['flickTo', pick(SIDES), offset()], ['flickTo', pick(SIDES), offset()], ['displays', screens()], ['place', pick(IDS), int(-2, 2), int(-1, 1)], ['place', pick(IDS), int(-1, 1), int(-1, 1)]]);
  if (n < 0.335) { const l = IDS.filter((id) => !up.includes(id)); if (l.length) return ['forget', pick(l)]; }
  if (n < 0.36) return pick([['shared', r() < 0.6], ['linked', r() < 0.6], ['linkedFor', pick(IDS), r() < 0.7], ['locked', r() < 0.5], ['locked', false], ['toggle']]);
  if (n < 0.38) return ['portals', often(0.95, rules(), 'x'), pick([...up, 'self'])];
  if (n < 0.4) return ['jump', pick([...up, ...up, 'self', '']), often(0.7, null, { display: '1', side: pick(SIDES), offset: offset() })];
  if (n < 0.41) return ['home'];
  if (n < 0.45) return ['msg', pick([{ t: 'kvm.link', on: r() < 0.7 }, { t: 'kvm.lock', on: r() < 0.5 }, { t: 'kvm.lock', on: false }, { t: 'kvm.caps', on: true, num: false }, { t: 'drag.policy', accept: r() < 0.7 }, { t: 'kvm.layout', pcSide: pick([...SIDES, 'x']) }]), someone()];
  if (k.mode === 'home') {
    if (n < 0.62) { const p = [...k.portalIds.keys()]; if (p.length && r() < 0.5) return ['helper', 'portal', { id: often(0.95, pick(p), 'x'), offset: pick([0, 0.25, 0.5, 0.5, 0.75, 1]), crossingFlags: 3 }]; return ['helper', 'edge', { side: often(0.85, pick(k._watchedSides().length ? k._watchedSides() : SIDES), pick([...SIDES, undefined])), offset: offset(), ...(r() < 0.2 ? { moving: true } : {}), ...drag(o.os) }]; }
    if (n < 0.85) { // someone takes us
      const m = { t: 'kvm.take', route: k.peerRoute + int(1, 2), side: pick([...SIDES, ...SIDES, undefined]), offset: offset(), mouse: r() < 0.93, keyboard: true, ...(r() < 0.1 ? { drag: { count: 2 } } : {}) };
      const way = () => ({ id: pick(['w1', 'w2', '']), target: end(), modifiers: some(['Alt', 'Shift', 'Fn'], pick([0, 1, 1])) });
      if (r() < 0.3) { const target = end(); m.portal = { target, offset: pick([target.from, target.to, 0.5, 2]), id: 'w1', returns: pick([[way(), way(), way()], [way(), way(), way()], Array.from({ length: 34 }, way), undefined]) }; } else if (r() < 0.4) m.portalReturns = [way(), way()];
      if (r() < 0.4) { m.portalMods = true; m.crossingFlags = pick([1, 9, 99]); }
      if (r() < 0.1) m.via = pick(['phone', 'phone', 'mac']);
      return ['msg', m, pick(up.length ? up : IDS)];
    }
  } else if (k.mode === 'driving') {
    if (n < 0.55) return ['msg', { t: 'kvm.accept', route, portalMods: r() < 0.5 }, someone()];
    if (n < 0.57) return ['msg', { t: 'kvm.refuse', route, why: pick(['busy', 'not_allowed', 'odd']) }, someone()];
    if (n < 0.62) { const mine = (k.rulesFor(at)[0] || {}).id; return ['msg', { t: 'kvm.home', route, offset: pick([undefined, offset(), offset()]), side: pick([undefined, pick(SIDES)]), ...(r() < 0.3 ? { drag: pick([{ count: 3 }, { back: often(0.8, (k.dragOut && k.dragOut.drag) || 'd1', 'd0') }, 'x']) } : {}), ...(r() < 0.3 && mine ? { portal: { id: mine, offset: pick([0.5, 0.25, 'x']) } } : {}) }, someone()]; }
    if (n < 0.66) { const side = pick(SIDES), off = offset(), x = k.layoutSync.cross(side, off, at); return ['msg', { t: 'kvm.next', route, side, offset: off, to: often(0.8, x ? x.to : 'mac', pick(IDS)) }, someone()]; }
    if (n < 0.67 && o.os === 'mac' && k.dragOut) return ['dragDone', k.dragOut];
    if (n < 0.93) return ['helper', 'ev', { ev: inputEv(true) }];
  } else {
    if (k.sub && n < 0.6) return ['msg', pick([{ t: 'kvm.home', route: k.sub.route, offset: pick([undefined, 0.3]) }, { t: 'kvm.refuse', route: k.sub.route, why: 'busy' }, { t: 'kvm.accept', route: k.sub.route }]), k.sub.to];
    if (n < 0.55) return ['helper', 'return', { side: often(0.8, pick(k._returnSides().length ? k._returnSides() : SIDES), pick([...SIDES, undefined])), offset: offset(), ...(r() < 0.2 ? { moving: true } : {}), ...(r() < 0.5 ? { portal: int(0, 2), portalOffset: pick([0.5, 'x']) } : {}), ...drag(o.os) }];
    if (n < 0.565) return ['msg', { t: 'kvm.release', route: k.peerRoute + int(-1, 1) }, someone()];
    if (n < 0.6) return ['msg', { t: 'kvm.take', route: k.peerRoute + int(0, 1), side: pick([...SIDES, undefined]), offset: offset(), portalMods: r() < 0.5 }, someone()];
    if (n < 0.93) return ['msg', inputEv(), someone()];
  }
  return ['helper', ...pick([['local', {}], ['shake', {}], ['emergency', {}], ['hotkey', {}], ['hotkey', {}], ['captureEnded', { reason: pick(['deadman', 'grab', 'secureDesktop', undefined]) }], ['shortcut', { action: 'lock' }], ['flick', { side: 'left' }], ['ev', { ev: inputEv(true) }], ['ev', {}],
    ['adminWindow', {}], ['letGo', { buttons: 1, silentMs: 900 }], ['secureDesktop', { on: r() < 0.7 }], ['edgeNote', { outer: r() < 0.5, side: 'left', x: 1, y: 2, watched: pick(['left', '']), driveOther: true, button: 0, monitors: 2 }], ['odd', {}]])];
}

// ---- the JavaScript's side ----
function make(o) {
  env = o.env;
  const asked = [], os = o.os, mac = os === 'mac';
  let settings = o.settings, drags = 0, ending = false;
  const helper = Object.assign(new EventEmitter(), { running: true, error: '', composited: true,
    request: (cmd, args = {}, ms = 3000) => new Promise((yes, no) => { say('ask', cmd, args, ms); asked.push([cmd, yes, no]); }),
    send: (cmd, args = {}) => say('helper', cmd, args), sendMove: (x, y) => say('move', x, y), stop() {} });
  const bus = new EventEmitter(), peers = new EventEmitter();
  const hub = new EventEmitter();
  hub.sessions = new Map();
  hub.sessions.list = () => [...hub.sessions.values()];
  Object.assign(hub, { selectedId: o.selected || null, device: { id: 'pc' }, consent: { get: (id, f, dir) => !has(dir === 'out' ? 'noOut' : 'noIn', id) }, setBusy: (id, on) => say('busy', id, !!on),
    bus: { on: (t, fn) => bus.on(t, fn), onPeer: (t, fn) => peers.on(t, fn), send: (id, m) => say('send', id, m), connectedIds: () => hub.sessions.list().filter((x) => x.connected).map((x) => x.id) },
    select: (id) => { const x = id ? hub.sessions.get(id) : null; if (!x || !x.connected) return false; if (id !== hub.selectedId) { say('select', id); hub.selectedId = id; hub.emit('selected', id); } return true; } });
  let kvm = null;
  const layoutSync = new SYNC[os]({ bus: { on() {}, onPeer() {}, send() {}, connectedIds: () => [] }, mesh: { peers: () => [], capable: () => false, get: () => null }, selfId: 'pc', storage: { get: () => o.layout, set() {} }, displaysStorage: { get: () => o.displays, set() {} },
    knownIds: () => o.known, myDisplays: () => env.mine, endsChain: (id) => ['phone', 'iph', 'tab'].includes(id), onChange: () => kvm && kvm.layoutChanged() });
  const good = (paths) => paths.filter((p) => p !== 'bad').length;
  if (mac) {
    const fileSend = Object.assign(new EventEmitter(), { anyPeerDrag: true, peerDragOf: (id) => !has('noDrags', id), planDrag: (p) => { p = p.filter((x) => typeof x === 'string'); return good(p) ? { items: Array(good(p)), files: good(p) * 2, bytes: good(p) * 1000, id: 'd' + ++drags } : null; },
      startDrag: (p) => { say('begin', p.id); return p.id; }, cancelDrag: (id) => say('unsent', id) });
    Object.defineProperty(fileSend, 'dragOn', { get: () => env.dragSides });
    const drop = { armDrag: () => say('dragHere'), release: () => say('dragDrop'), cancelDrag: () => { ending = true; say('dragGone'); }, dragIn: { get dragging() { return !!env.carried; }, cancel: () => { if (!ending) say('dragCancel'); ending = false; }, onDriven: () => say('dragPlaced') } };
    kvm = new KVM.mac({ hub, layoutSync, helper, getSettings: () => settings, clipboard: { sendIfChanged: () => say('clip') }, input: { releaseAll: () => say('releaseInput') }, drop, fileSend });
    kvm.on('change', () => say('change')); kvm.on('linked', (on, here, ble) => say('linked', on, here, !!ble)); kvm.on('lock', (on, mode) => say('lock', on, mode)); kvm.on('where', (m, was) => say('where', m, was));
  } else {
    const dragRecv = { get dragging() { return !!env.carried; }, get cur() { return env.carried ? { drag: env.carried } : null; }, expectHome: (from) => say('dragBack', from), cancel: () => say('dragCancel'), onRelease: () => say('dragDrop'), onHome: () => say('dragGone') };
    kvm = new KVM[os]({ hub, layoutSync, helper, settings, clip: { sendIfChanged: () => say('clip') }, fileRecv: { onRelease() {} }, dragRecv, save: () => say('save', settings.kvm), onChange: () => say('change'),
      fileDrop: { prepareDrag: (p) => (good(p) ? { count: good(p), drag: 'd' + ++drags } : null), beginDrag: (d) => say('begin', d.drag), cancelRelease: () => say('unsent', '') } });
    kvm.onLinked = (on, here, ble) => say('linked', on, here, !!ble); kvm.onLock = (on, mode) => say('lock', on, mode); kvm.onWhere = (m, was) => say('where', m, was);
  }
  kvm.blockEdge = (side) => env.blocked === (side || '') || env.blocked === 'all';
  kvm.onMoveWindow = (m, to) => say('window', m, to); kvm.onFlick = (m) => say('flick', m); kvm.onStrip = (m) => say('strip', m);
  kvm.fileClip = { intercept: (ev) => ev.code === 'F13', resetKeys: () => { if (!mac) say('fileKeysReset'); } };
  kvm.local = { drives: (id) => id === 'phone' && env.bridge, drivable: () => env.ready, handle: (m, id) => say('phone', m, id) };
  return { os, kvm, hub, helper, asked, layoutSync,
    env: (k, v) => { env[k] = v; if (k === 'heard') for (const x of hub.sessions.values()) x.lastRx = v[x.id] || 0; if (k === 'queued') for (const x of hub.sessions.values()) x.bufferedAmount = v; },
    pass, turn: () => { while (turns.length) for (const t of turns.splice(0)) t.fn(); },
    answer: async (no, by) => { for (let n = asked.length; n; n--) { const x = asked.shift(); if (no.includes(x[0])) x[2](new Error('no')); else x[1](by[x[0]]); await settle(); } },
    up: (p) => { hub.sessions.set(p.id, { id: p.id, connected: true, transport: p.ble ? 'ble' : 'ip', peerOs: p.os, displayName: () => p.name, lastRx: env.heard[p.id] || 0, bufferedAmount: env.queued, hosting: p.dialled, hostUp: p.dialled, linkUp: false, meshCapable: p.mesh, lane: () => null, il: null }); peers.emit('welcome', p.id); },
    down: (id) => { const x = hub.sessions.get(id); if (x) x.connected = false; peers.emit('closed', id); },
    ble: (id, on) => { const x = hub.sessions.get(id); if (x) x.transport = on ? 'ble' : 'ip'; peers.emit('transport', id); },
    select: (id) => hub.select(id),
    settings: (v) => { if (mac) { const was = settings.kvm; settings = v; kvm.settingsChanged(was); } else { Object.assign(settings, v); kvm.applyConfig(); } },
    config: () => (mac ? kvm.config() : kvm.applyConfig()),
    msg: (m, from) => bus.emit(m.t, m, from),
    ready: () => helper.emit('ready'), exit: () => helper.emit('exit'),
    shared: (on) => kvm.setShared(on), linked: (on) => kvm.setLinked(on),
    linkedFor: (id, on) => { // the Mac's page keeps it itself; the class does for all three what the others do
      if (!mac) return kvm.setLinkedFor(id, on);
      Object.assign(kvm, { save: () => say('save', settings.kvm), applyConfig: () => kvm.config(), onChange: () => say('change') });
      KVM.linux.prototype.setLinkedFor.call(kvm, id, on);
      delete kvm.save; delete kvm.applyConfig; delete kvm.onChange;
    },
    locked: (on) => kvm.setLocked(on), toggle: () => kvm.toggleLock(), portals: (v, id) => say('set', kvm.setPortals(v, id)), jump: (id, to) => say('jump', kvm.jumpTo(id, to)), home: () => kvm.home(),
    view: () => { const v = mac ? kvm.view : kvm.view(); delete v.helper; say('view', v, mac ? true : kvm.peerDrags); },
    flickTo: (side, at) => say('flickTo', kvm.flickTo(side, at)), displays: (v) => { env.mine = v; layoutSync.displaysChanged(); }, place: (id, x, y) => layoutSync.place(id, x, y),
    dragDone: (id) => kvm.fileSend.emit('dragEnd', id), forget: (id) => { kvm.forgetDevice(id); hub.sessions.delete(id); }, shutdown: () => kvm.shutdown() };
}

// From a little before the two part.
const near = (a, b, k) => { const x = JSON.stringify(a.slice(k, k + 4)), y = JSON.stringify(b.slice(k, k + 4)); let n = 0; while (n < x.length && x[n] === y[n]) n++; return x.slice(0, 60) + ' … ' + x.slice(Math.max(60, n - 80), n + 500); };

(async () => {
  let steps = 0, things = 0;
  const seen = {}, modes = {};
  for (let n = 0; n < scenes; n++) {
    now = 1000000; next = 0; timers = []; turns = []; log = [];
    const known = some(IDS, int(2, 6)), cells = { pc: { x: 0, y: 0 } };
    for (const [k, id] of known.entries()) cells[id] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }, { x: 2, y: 0 }, { x: -2, y: 0 }][k];
    const os = ['linux', 'windows', 'mac'][n % 3];
    const first = JSON.parse(JSON.stringify({ os, known, layout: { rev: 3, by: 'pc', cells }, displays: Object.fromEntries(known.filter(() => r() < 0.85).map((id) => [id, screens()])), settings: settingsOf(), selected: pick(known),
      env: { mine: screens(), noOut: [], noIn: [], noDrags: [], heard: {}, queued: 0, bleQueued: 0, bridge: r() < 0.8, ready: r() < 0.8, blocked: 'none', carried: '', flickOff: false, dragSides: true, dock: r() < 0.5, gestureKeys: r() < 0.3, noLauncher: r() < 0.5 } }));
    if (first.env.gestureKeys) process.env.MACSHARE_GESTURE_KEYS = '1'; else delete process.env.MACSHARE_GESTURE_KEYS;
    const c = spawn(process.argv[2], []);
    let got = '', err = '', wake = () => {};
    c.stdout.on('data', (d) => { got += d; wake(); });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', () => { got += '\n'; wake(); });
    const done = [];
    let o = null;
    const both = async (q) => {
      q = JSON.parse(JSON.stringify(q));
      const text = JSON.stringify(q);
      log = [];
      if (q[0] === 'new') o = make(JSON.parse(text)[1]);
      else if (q[0] === 'helper') o.helper.emit('event', q[1], q[2]);
      else await o[q[0]](...q.slice(1));
      await settle();
      done.push(text);
      c.stdin.write(text + '\n');
      while (!got.includes('\n')) await new Promise((w) => { wake = w; });
      const line = got.slice(0, got.indexOf('\n'));
      got = got.slice(line.length + 1);
      const want = JSON.stringify(log);
      if (line !== want) {
        const a = JSON.parse(want), b = (() => { try { return JSON.parse(line); } catch { return []; } })();
        let k = 0;
        while (k < a.length && JSON.stringify(a[k]) === JSON.stringify(b[k])) k++;
        print(`scene ${n} (${os}, ${o.kvm.mode}), step ${done.length}, seed ${seed}: ${text.slice(0, 900)}\n  before it: ${done.slice(-5, -1).map((x) => x.slice(0, 300)).join(' ')}\n  the ${k + 1}th thing\n  js  ${near(a, b, k)}\n  c++ ${near(b, a, k)}\n${err.slice(0, 2500)}`);
        process.exit(1);
      }
      steps++; things += log.length;
      for (const l of log) { const w = l[0] === 'send' ? l[2].t : l[0] === 'helper' ? `helper ${l[1]}` : l[0]; seen[w] = (seen[w] || 0) + 1; }
      modes[o.kvm.mode] = (modes[o.kvm.mode] || 0) + 1;
      if (o.kvm.sub) modes.relay = (modes.relay || 0) + 1;
      if (o.kvm.portalReturn) modes.portal = (modes.portal || 0) + 1;
    };
    then.length = 0;
    await both(['new', first]);
    await both(answers());
    for (const id of some(known, known.length - 1)) await both(['up', { id, name: DEVS[id][0], os: DEVS[id][1], ble: false, mesh: true, dialled: r() < 0.5 }]);
    for (let k = 0; k < 260; k++) {
      const q = nextStep(o);
      if (Array.isArray(q[1]) && q[0] === 'down') continue;
      await both(q);
    }
    await both(['shutdown']);
    c.stdin.end();
    assert.strictEqual(await new Promise((w) => c.on('exit', w)), 0, err.slice(0, 3000));
  }
  print(`kvm: ${scenes} scenes the same, ${steps} steps, ${things} things done (seed ${seed}): ${JSON.stringify(modes)}${process.env.SEEN ? JSON.stringify(seen) : ''}`);
})().catch((e) => { print(e); process.exit(1); });
