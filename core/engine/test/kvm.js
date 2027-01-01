// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// meshkvm.cpp against {linux,windows,mac}/mesh/kvm.js: made-up devices, maps, crossings, messages and keys to both, and
// everything each sent, told the helper, saved, showed or logged, in the same order. node kvm.js <program> [seed] [scenes]
'use strict';
const { EventEmitter } = require('events');
const b = require('./kvmbench.js');
const { P, say, int, pick, some, often, r, SIDES, DEVS, IDS, screens, end, rules, settingsOf, inputEv, offset, drag, answers, good, then } = b;
const { destination } = require('../../../linux/kde/moves.js'); // KDE's own moving
const KVM = { linux: require('../../../linux/mesh/kvm.js'), windows: require('../../../windows/mesh/kvm.js'), mac: require('../../../mac/mesh/kvm.js').Kvm };
const SYNC = Object.fromEntries(['linux', 'windows', 'mac'].map((o) => [o, require(`../../../${o}/mesh/layout-sync.js`)]));
const has = (what, id) => (b.env[what] || []).includes(id);

// What could come next, seen from where the JavaScript one is now.
function nextStep(o) {
  const k = o.kvm, up = o.hub.bus.connectedIds(), at = k.partner, route = often(0.95, k.route, k.route - 1), n = r();
  const someone = () => often(0.8, at || pick(up.length ? up : IDS), pick(IDS));
  if (n < 0.1) return answers();
  if (o.os === 'linux' && n > 0.99) return ['windowTo', often(0.8, pick(k._watchedSides().length ? k._watchedSides() : SIDES), pick(SIDES)), offset()];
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
  if (n < 0.3) return ['env', ...pick([() => ['noOut', some(IDS, pick([0, 0, 1]))], () => ['noIn', some(IDS, pick([0, 0, 1]))], () => ['noDrags', some(IDS, 1)], () => ['carried', pick(['', '', 'x9'])], () => ['blocked', pick(['', '', '', 'left', 'all'])], () => ['queued', pick([0, 0, 70000])], () => ['bleQueued', pick([0, 600])], () => ['bridge', r() < 0.8], () => ['ready', r() < 0.7], () => ['flickOff', r() < 0.2], () => ['dragSides', r() < 0.5], () => ['heard', { ...b.env.heard, [someone()]: b.now() }]])()];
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
  b.env = o.env;
  const os = o.os, mac = os === 'mac';
  let settings = o.settings, drags = 0, ending = false;
  const { helper, ...rest } = b.around();
  const bus = new EventEmitter(), peers = new EventEmitter();
  const hub = new EventEmitter();
  hub.sessions = new Map();
  hub.sessions.list = () => [...hub.sessions.values()];
  Object.assign(hub, { selectedId: o.selected || null, device: { id: 'pc' }, consent: { get: (id, f, dir) => !has(dir === 'out' ? 'noOut' : 'noIn', id) }, setBusy: (id, on) => say('busy', id, !!on),
    bus: { on: (t, fn) => bus.on(t, fn), onPeer: (t, fn) => peers.on(t, fn), send: (id, m) => say('send', id, m), connectedIds: () => hub.sessions.list().filter((x) => x.connected).map((x) => x.id) },
    select: (id) => { const x = id ? hub.sessions.get(id) : null; if (!x || !x.connected) return false; if (id !== hub.selectedId) { say('select', id); hub.selectedId = id; hub.emit('selected', id); } return true; } });
  let kvm = null;
  const layoutSync = new SYNC[os]({ bus: { on() {}, onPeer() {}, send() {}, connectedIds: () => [] }, mesh: { peers: () => [], capable: () => false, get: () => null }, selfId: 'pc', storage: { get: () => o.layout, set() {} }, displaysStorage: { get: () => o.displays, set() {} },
    knownIds: () => o.known, myDisplays: () => b.env.mine, endsChain: (id) => ['phone', 'iph', 'tab'].includes(id), onChange: () => kvm && kvm.layoutChanged() });
  if (mac) {
    const fileSend = Object.assign(new EventEmitter(), { anyPeerDrag: true, peerDragOf: (id) => !has('noDrags', id), planDrag: (p) => { p = p.filter((x) => typeof x === 'string'); return good(p) ? { items: Array(good(p)), files: good(p) * 2, bytes: good(p) * 1000, id: 'd' + ++drags } : null; },
      startDrag: (p) => { say('begin', p.id); return p.id; }, cancelDrag: (id) => say('unsent', id) });
    Object.defineProperty(fileSend, 'dragOn', { get: () => b.env.dragSides });
    const drop = { armDrag: () => say('dragHere'), release: () => say('dragDrop'), cancelDrag: () => { ending = true; say('dragGone'); }, dragIn: { get dragging() { return !!b.env.carried; }, cancel: () => { if (!ending) say('dragCancel'); ending = false; }, onDriven: () => say('dragPlaced') } };
    kvm = new KVM.mac({ hub, layoutSync, helper, getSettings: () => settings, clipboard: { sendIfChanged: () => say('clip') }, input: { releaseAll: () => say('releaseInput') }, drop, fileSend });
    kvm.on('change', () => say('change')); kvm.on('linked', (on, here, ble) => say('linked', on, here, !!ble)); kvm.on('lock', (on, mode) => say('lock', on, mode)); kvm.on('where', (m, was) => say('where', m, was));
  } else {
    const dragRecv = { get dragging() { return !!b.env.carried; }, get cur() { return b.env.carried ? { drag: b.env.carried } : null; }, expectHome: (from) => say('dragBack', from), cancel: () => say('dragCancel'), onRelease: () => say('dragDrop'), onHome: () => say('dragGone') };
    kvm = new KVM[os]({ hub, layoutSync, helper, settings, clip: { sendIfChanged: () => say('clip') }, fileRecv: { onRelease() {} }, dragRecv, save: () => say('save', settings.kvm), onChange: () => say('change'),
      fileDrop: { prepareDrag: (p) => (good(p) ? { count: good(p), drag: 'd' + ++drags } : null), beginDrag: (d) => say('begin', d.drag), cancelRelease: () => say('unsent', '') } });
    kvm.onLinked = (on, here, ble) => say('linked', on, here, !!ble); kvm.onLock = (on, mode) => say('lock', on, mode); kvm.onWhere = (m, was) => say('where', m, was);
  }
  kvm.blockEdge = (side) => b.env.blocked === (side || '') || b.env.blocked === 'all';
  kvm.onMoveWindow = (m, to) => say('window', m, to); kvm.onFlick = (m) => say('flick', m); kvm.onStrip = (m) => say('strip', m);
  kvm.fileClip = { intercept: (ev) => ev.code === 'F13', resetKeys: () => { if (!mac) say('fileKeysReset'); } };
  kvm.local = { drives: (id) => id === 'phone' && b.env.bridge, drivable: () => b.env.ready, handle: (m, id) => say('phone', m, id) };
  return { os, kvm, hub, helper, layoutSync, ...rest,
    env: (k, v) => { b.env[k] = v; if (k === 'heard') for (const x of hub.sessions.values()) x.lastRx = v[x.id] || 0; if (k === 'queued') for (const x of hub.sessions.values()) x.bufferedAmount = v; },
    up: (p) => { hub.sessions.set(p.id, { id: p.id, connected: true, transport: p.ble ? 'ble' : 'ip', peerOs: p.os, displayName: () => p.name, lastRx: b.env.heard[p.id] || 0, bufferedAmount: b.env.queued, hosting: p.dialled, hostUp: p.dialled, linkUp: false, meshCapable: p.mesh, lane: () => null, il: null }); peers.emit('welcome', p.id); },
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
    windowTo: (side, offset) => { const pc = destination(kvm, { unit: (to) => to }, { side, offset }), at = pc && layoutSync.cross(side, offset); say('windowTo', pc ? { to: pc, offset: at.offset, displays: layoutSync.displays[pc] || [] } : null); },
    flickTo: (side, at) => say('flickTo', kvm.flickTo(side, at)), displays: (v) => { b.env.mine = v; layoutSync.displaysChanged(); }, place: (id, x, y) => layoutSync.place(id, x, y),
    dragDone: (id) => kvm.fileSend.emit('dragEnd', id), forget: (id) => { kvm.forgetDevice(id); hub.sessions.delete(id); }, shutdown: () => kvm.shutdown() };
}

b.compare({
  what: 'kvm', make, nextStep, steps: 260, modesOf: (k) => [...(k.sub ? ['relay'] : []), ...(k.portalReturn ? ['portal'] : [])],
  first: (os) => {
    const known = some(IDS, int(2, 6)), cells = { pc: { x: 0, y: 0 } };
    for (const [k, id] of known.entries()) cells[id] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }, { x: 2, y: 0 }, { x: -2, y: 0 }][k];
    return { os, known, layout: { rev: 3, by: 'pc', cells }, displays: Object.fromEntries(known.filter(() => r() < 0.85).map((id) => [id, screens()])), settings: settingsOf(), selected: pick(known),
      env: { mine: screens(), noOut: [], noIn: [], noDrags: [], heard: {}, queued: 0, bleQueued: 0, bridge: r() < 0.8, ready: r() < 0.8, blocked: 'none', carried: '', flickOff: false, dragSides: true, dock: r() < 0.5, gestureKeys: r() < 0.3, noLauncher: r() < 0.5 } };
  },
  ups: ({ known }) => some(known, known.length - 1).map((id) => ['up', { id, name: DEVS[id][0], os: DEVS[id][1], ble: false, mesh: true, dialled: r() < 0.5 }]),
});
