// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// kvm.cpp against {linux,windows,mac}/kvm.js, one device: as kvm.js. node kvm1.js <program> [seed] [scenes]
'use strict';
const Module = require('module');
const { EventEmitter } = require('events');
const b = require('./kvmbench.js');
const { P, say, int, pick, some, often, r, SIDES, DEVS, IDS, screens, end, rules, inputEv, offset, drag, answers, good, then } = b;
// The monitors, as Electron says them.
const screen = Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ id: Number(b.env.mine[0].id) }),
  getAllDisplays: () => b.env.mine.map((d) => ({ id: Number(d.id), bounds: { x: d.x, y: d.y, width: d.w, height: d.h }, scaleFactor: d.scale, label: d.name })) });
const load = Module._load;
Module._load = (name, ...a) => (name === 'electron' ? { screen } : load(name, ...a));
let last = '', busy = ''; // who it was; … while a new one comes
b.stub('shared/quiet.js', { hold: (who, on) => say('busy', busy, on) });
const { destination } = require('../../../linux/kde/moves.js'); // KDE's own moving
const KVM = { linux: require('../../../linux/kvm.js'), windows: require('../../../windows/kvm.js'), mac: require('../../../mac/kvm.js').Kvm };

const settingsOf = (os) => {
  const s = b.settingsOf(), k = s.kvm;
  delete k.jumps; delete k.portalKeys;
  Object.assign(k, { mouse: r() < 0.88, pcSide: pick(os === 'mac' ? SIDES : [...SIDES, ...SIDES, null]), along: pick([null, null, 0, 300, -500, int(-2500, 2500)]), hotkeySwitch: r() < 0.5, driveOther: r() < 0.95, beDriven: r() < 0.95 });
  for (const id of IDS) if (r() < 0.4) k.portalsByPeer[id] = Array.from({ length: pick([0, 1, 1, 2]) }, (_, n) => ({ id: `r${n}`, source: { ...end(), display: '1' }, target: { ...end(), display: '1' }, modifiers: [], key: '' }));
  return s;
};
const crossing = () => (r() < 0.6 ? { crossingModifierV1: true, crossingFlags: pick([0, 1, 9, 99, 1.5, -1]) } : {});

function nextStep(o) {
  const q = step(o);
  if (q[0] !== 'identify' && !(q[1] && q[1].t === 'kvm.identify')) return q;
  then.push(q);
  return ['pass', 301]; // today's says where the monitors are now, while the map waits for the last change
}
function step(o) {
  const k = o.kvm, up = o.peer(), route = often(0.95, k.route, k.route - 1), n = r(), mac = o.os === 'mac';
  if (n < 0.1) return answers();
  if (o.os === 'linux' && n > 0.99) return ['windowTo', often(0.8, k.crossingSide || 'left', pick(SIDES)), offset()];
  if (n < 0.14) return ['pass', pick([1, 20, 60, 150, 260, 301, 1001, 2300, 6200])];
  if (n < 0.19) return ['turn'];
  if (!up || (mac && n < 0.195)) { if (r() < 0.6) { const id = often(0.4, last || 'mac', pick(IDS)); return ['up', { id, name: DEVS[id][0], os: DEVS[id][1], ble: r() < 0.15, dialled: r() < 0.5 }]; } }
  else if (n < 0.205) return ['down'];
  else if (n < 0.215) return ['ble', r() < 0.4];
  if (n < 0.225) return ['settings', settingsOf(o.os)];
  if (n < 0.235 && k.mode === 'driven') { // held modifiers alone are a preset's too, unless something was clicked meanwhile
    const e = (m) => ['msg', m], q = [e({ t: 'k.kd', code: 'ShiftLeft' }), e({ t: 'k.kd', code: 'MetaLeft' }), e({ t: 'k.md', b: 0 }), e({ t: 'k.ku', code: 'MetaLeft' }), e({ t: 'k.ku', code: 'ShiftLeft' })];
    if (r() < 0.5) q.splice(2, 1);
    then.push(...q.slice(1));
    return q[0];
  }
  if (n < 0.245 && mac && k.mode === 'driven') { // a drag starts here: the moves wait
    then.push(['msg', { t: 'k.mm', dx: 3, dy: 1 }], ['msg', { t: 'k.mm', dx: 2, dy: 'x' }], ...pick([[['home']], []]), ['dragStarted']);
    return ['env', 'arming', true];
  }
  if (n < 0.255 && up && k.mode === 'home') { // through a portal that's there on both
    const end = (from) => ({ display: '1', side: pick(SIDES), from, to: 0.75 }), id = `p${int(0, 9)}`, out = r() < 0.5;
    if (out) then.push(['portals', [{ id, source: end(0.25), target: end(0), modifiers: [], key: '' }], last], ...(r() < 0.2 ? [['env', 'blocked', '']] : []), ['helper', 'portal', { id, offset: pick([0, 0.25, 0.5, 0.75, 1]), crossingFlags: 3 }], ['env', 'blocked', 'no']);
    else {
      const m = (route) => ['msg', { t: 'kvm.take', route, side: 'left', offset: 0.5, portal: { target: end(0.25), offset: pick([0, 0.5, 0.5, 0.5, 1]) }, ...crossing() }], q = k.peerRoute + 1;
      const back = ['up', { id: last, name: DEVS[last][0], os: DEVS[last][1], ble: false, dialled: false }];
      then.push(m(q), ...pick([[], [m(q + 1)], [['down'], back], mac ? [back] : [], [['down']], [['msg', { t: 'kvm.release', route: q }]], [['displays', screens()], ['pass', 301]]]), answers());
    }
    return ['msg', { t: 'kvm.displays', displays: screens(), portalVersion: 3 }];
  }
  if (n < 0.27) return ['env', ...pick([() => ['carried', pick(['', '', 'x9'])], () => ['blocked', pick(['', 'no', 'no', 'no'])], () => ['queued', pick([0, 0, 70000])], () => ['bleQueued', pick([0, 600])], () => ['bridge', r() < 0.8], () => ['flickOff', r() < 0.2], () => ['dragSides', r() < 0.6], () => ['heard', { [last]: b.now() }], () => ['heard', { [last]: b.now() }]])()];
  if (n < 0.3) return pick([['config'], ['ready'], ['exit'], ['view'], ['view'], ['flickTo', pick([k.crossingSide || k.cfg.pcSide || 'left', pick(SIDES)]), offset()], ['displays', screens()], ['identify'], ...(up ? [['msg', { t: 'kvm.identify' }]] : [])]);
  if (n < 0.32) return mac ? ['moveTo', often(0.8, pick(SIDES), 'x'), often(0.9, int(-2500, 2500), null)] : pick([['layout', often(0.9, pick(SIDES), 'x')], ['moveTo', often(0.9, pick(SIDES), 'x'), often(0.9, int(-2500, 2500), null)]]);
  if (n < 0.34) return pick([['shared', r() < 0.7], ['linked', r() < 0.7], ['locked', r() < 0.5], ['locked', false], ['toggle']]);
  if (n < 0.36) return ['portals', often(0.95, some(rules(), pick([0, 1, 1, 2])), 'x'), often(0.8, last, pick(IDS))];
  if (n < 0.38) return ['jump', pick([last, last, last, 'self', 'none']), often(0.7, null, { display: '1', side: pick(SIDES), offset: offset() })];
  if (n < 0.385) return ['home'];
  if (n < 0.395 && mac) return ['portalDrag', pick([['/a', '/b'], ['bad'], []])];
  if (up && n < 0.4 && k.mode === 'home') { then.push(['msg', { t: 'kvm.caps', on: true }]); return ['msg', { t: 'kvm.home', route: 99 }]; }
  if (up && n < 0.45) return ['msg', pick([{ t: 'kvm.link', on: r() < 0.8 }, { t: 'kvm.lock', on: r() < 0.4 }, { t: 'kvm.lock', on: false }, { t: 'kvm.caps', on: true, num: false }, { t: 'drag.policy', accept: r() < 0.7 },
    { t: 'kvm.displays', displays: screens(), portalVersion: 3 }, { t: 'kvm.displays', displays: screens(), portalVersion: 3 }, { t: 'kvm.displays', displays: screens(), ...pick([{}, { portalVersion: 2 }, { portalVersion: 'x' }]) }, { t: 'kvm.displays', displays: 'x' },
    { t: 'kvm.layout', pcSide: pick([...SIDES, 'x']), ...pick([{}, { along: null }, { along: int(-900, 900) }, { along: 0 }, { along: 'x' }]) }])];
  if (k.mode === 'home') {
    if (n < 0.65) { const p = k.portalRules || []; if (p.length && r() < 0.6) return ['helper', 'portal', { id: often(0.95, pick(p).id, 'x'), offset: pick([0, 0.25, 0.5, 0.5, 0.75, 1, 'x']), crossingFlags: pick([3, undefined]) }]; return ['helper', 'edge', { side: 'left', offset: offset(), crossingFlags: pick([undefined, 5, 77]), ...(r() < 0.2 ? { moving: true } : {}), ...(r() < 0.3 ? { drag: pick([{ paths: ['/a', '/b'] }, { paths: ['bad'] }, { paths: ['/a', 'bad'] }, {}]) } : {}) }]; }
    if (up && n < 0.88) { // it takes us
      const m = { t: 'kvm.take', route: k.peerRoute + int(1, 2), side: pick([...SIDES, ...SIDES, undefined, 'x']), offset: offset(), mouse: r() < 0.93, keyboard: true, ...(r() < 0.1 ? { drag: { count: 2 } } : {}), ...crossing() };
      if (r() < 0.35) { const target = { ...end(), ...often(0.8, { display: '1' }, {}) }; m.portal = { target, offset: pick([target.from, target.to, 0.5, 0.5, 2, 'x']) }; if (r() < 0.2) then.push(pick([['msg', { t: 'kvm.release', route: m.route + int(-1, 0) }], ['displays', screens()], ['down']])); then.push(answers()); }
      return ['msg', m];
    }
  } else if (k.mode === 'driving') {
    if (up && n < 0.55) return ['msg', { t: 'kvm.accept', route, crossingModifierV1: r() < 0.5 }];
    if (up && n < 0.57) return ['msg', { t: 'kvm.refuse', route, why: pick(['busy', 'not_allowed', 'odd']) }];
    if (up && n < 0.575) return ['msg', { t: 'kvm.take', route: k.peerRoute + 1, side: 'left', offset: 0.5 }];
    if (up && n < 0.61) { if (r() < 0.5) then.push(['msg', { t: 'kvm.caps', on: false, num: true }]); const mine = mac ? k.dragOut : k.fileDrop.drag && k.fileDrop.drag.drag; return ['msg', { t: 'kvm.home', route, offset: pick([undefined, offset(), offset()]), ...(r() < 0.5 ? { drag: pick([{ count: 3 }, { back: often(0.8, mine || 'd1', 'd0') }, { back: mine || 'd1' }, 'x']) } : {}) }]; }
    if (n < 0.62 && mac && k.dragOut) return ['dragDone', k.dragOut];
    if (n < 0.93) return ['helper', 'ev', { ev: inputEv(true) }];
  } else if (up) {
    if (n < 0.49) return ['helper', 'return', { offset: often(0.9, offset(), undefined), ...(r() < 0.2 ? { moving: true } : {}), ...drag(o.os) }];
    if (n < 0.505) return ['msg', { t: 'kvm.release', route: k.peerRoute + int(-1, 1) }];
    if (n < 0.54) return ['msg', { t: 'kvm.take', route: k.peerRoute + int(0, 1), side: pick([...SIDES, undefined]), offset: offset(), ...crossing(), ...(r() < 0.1 ? { portal: { target: end(), offset: 0.5 } } : {}) }];
    if (n < 0.93) return ['msg', inputEv()];
  }
  return ['helper', ...pick([['local', {}], ['shake', {}], ['emergency', {}], ['hotkey', {}], ['hotkey', {}], ['hotkey', {}], ['captureEnded', { reason: pick(['deadman', 'grab', 'secureDesktop', undefined]) }], ['shortcut', { action: 'lock' }], ['flick', { side: 'left' }], ['ev', { ev: inputEv(true) }], ['ev', {}], ['released', {}],
    ['adminWindow', {}], ['letGo', { buttons: 1, silentMs: 900 }], ['secureDesktop', { on: r() < 0.7 }], ['odd', {}]])];
}

function make(o) {
  b.env = o.env;
  last = busy = '';
  screen.removeAllListeners();
  const os = o.os, mac = os === 'mac';
  let settings = o.settings, drags = 0, ending = false, cur = null, kvm = null;
  const { helper, ...rest } = b.around(), tell = helper.send;
  helper.send = (cmd, args) => (cmd === 'inject' && args.ev.t === 'k.mm' && !args.ev.smooth ? say('move', args.ev.dx, args.ev.dy) : tell(cmd, args)); // a hook of its own
  const send = (m) => cur && say('send', cur.deviceId, m);
  const bus = new EventEmitter();
  const session = () => ({ status: { state: cur ? 'connected' : 'idle' }, authed: !!cur, current: cur, hosting: !!cur && cur.role !== 'host', peerOs: cur ? cur.os : null, lastRx: b.env.heard[last] || 0, bufferedAmount: b.env.queued, send, snapshot: () => ({ session: cur && { id: cur.deviceId, name: cur.name, os: cur.os } }) });
  if (mac) {
    const fileSend = Object.assign(new EventEmitter(), { peerDrag: true, planDrag: (p) => (good(p) ? { items: Array(good(p)), files: good(p) * 2, bytes: good(p) * 1000, id: 'd' + ++drags } : null),
      startDrag: (p) => { say('begin', p.id); return p.id; }, cancelDrag: (id) => say('unsent', id), forgetDrag: (id) => say('forgetDrag', id) });
    Object.defineProperty(fileSend, 'dragOn', { get: () => b.env.dragSides });
    const drop = { armDrag: () => say('dragHere'), release: () => say('dragDrop'), cancelDrag: () => { ending = true; say('dragGone'); }, dragIn: { get arming() { return !!b.env.arming; }, get dragging() { return !!b.env.carried; }, get cur() { return { id: b.env.carried }; },
      expectHome: () => say('dragBack', last), cancel: () => { if (!ending) say('dragCancel'); ending = false; }, onDriven: () => say('dragPlaced') } };
    const server = Object.assign(bus, { sendToClient: send, keySwap: (s) => { const c = cur; return s.keys.swapCtrlCmd !== false && P.keySwapNeeded(P.OS.MAC, c && c.os); } });
    Object.defineProperty(server, 'current', { get: () => cur });
    kvm = new KVM.mac({ server, helper, getSettings: () => settings, clipboard: { sendIfChanged: () => say('clip') }, input: { releaseAll: () => say('releaseInput') }, drop, fileSend });
    kvm.on('change', () => say('change')); kvm.on('linked', (on, here, ble) => say('linked', on, here, !!ble)); kvm.on('lock', (on, mode) => say('lock', on, mode)); kvm.on('where', (m, was) => say('where', m, was));
  } else {
    const dragRecv = { get dragging() { return !!b.env.carried; }, get cur() { return b.env.carried ? { drag: b.env.carried } : null; }, expectHome: () => say('dragBack', last), cancel: () => say('dragCancel'), onRelease: () => say('dragDrop'), onHome: () => say('dragGone') };
    const link = Object.assign(bus, {});
    for (const f of Object.keys(session())) Object.defineProperty(link, f, { get: () => session()[f] });
    const fileDrop = { drag: null, prepareDrag: (p) => (good(p) ? { count: good(p), drag: 'd' + ++drags } : null), beginDrag: (d) => { fileDrop.drag = d; say('begin', d.drag); }, cancelRelease: () => { fileDrop.drag = null; say('unsent', ''); } };
    kvm = new KVM[os]({ link, helper, settings, clip: { sendIfChanged: () => say('clip') }, fileRecv: { onRelease() {} }, dragRecv, fileDrop, save: () => say('save', settings.kvm), onChange: () => say('change') });
    kvm.onLinked = (on, here, ble) => say('linked', on, here, !!ble); kvm.onLock = (on, mode) => say('lock', on, mode); kvm.onWhere = (m, was) => say('where', m, was);
  }
  if (mac) kvm.keys.dead = {}; // until the helper's first answer today's has none, and a key to a phone throws: the C++ one's is empty
  kvm.map.identifyHere = (list) => { say('numbers', list); return true; };
  kvm.blockEdge = () => b.env.blocked === '';
  kvm.onMoveWindow = (m) => say('window', m, last); kvm.onFlick = (m) => say('flick', m); kvm.onStrip = (m) => say('strip', m);
  kvm.fileClip = { intercept: (ev) => ev.code === 'F13', resetKeys: () => { if (!mac) say('fileKeysReset'); } };
  kvm.local = { drives: () => !!cur && cur.deviceId === 'phone' && b.env.bridge, handle: (m) => say('phone', m, last) };
  return { os, kvm, helper, ...rest, peer: () => cur,
    env: (k, v) => { b.env[k] = v; if (cur) { cur.lastRx = b.env.heard[last] || 0; cur.ws.bufferedAmount = b.env.queued; } },
    up: (p) => { last = p.id; if (kvm.mode !== 'driven') busy = last; cur = { deviceId: p.id, name: p.name, os: p.os, transport: p.ble ? 'ble' : 'ip', role: p.dialled ? 'guest' : 'host', lastRx: b.env.heard[p.id] || 0, ws: { bufferedAmount: b.env.queued } }; if (mac) bus.emit('client', cur); else bus.emit('welcome', {}); busy = last; },
    down: () => { cur = null; bus.emit('closed', {}); },
    ble: (on) => { if (cur) cur.transport = on ? 'ble' : 'ip'; bus.emit('transport'); },
    settings: (v) => { if (mac) { const was = settings.kvm; settings = v; kvm.settingsChanged(was); } else { Object.assign(settings, v); kvm.applyConfig(); } },
    config: () => (mac ? kvm.config() : kvm.applyConfig()),
    msg: (m) => {
      if (!mac || m.t !== 'kvm.home') return bus.emit(mac ? `t:${m.t}` : m.t, m);
      // Different on purpose: the Caps Lock comes home too, as it's asked for once the crossing is over; today's asks before.
      const caps = kvm.caps, expect = caps.expect;
      caps.expect = () => {};
      try { bus.emit('t:kvm.home', m); } finally { caps.expect = expect; }
      if (kvm.mode === 'home') caps.expect();
    },
    ready: () => helper.emit('ready'), exit: () => helper.emit('exit'),
    shared: (on) => kvm.setShared(on), linked: (on) => kvm.setLinked(on), locked: (on) => kvm.setLocked(on), toggle: () => kvm.toggleLock(),
    portals: (v, id) => { // the Mac's page does it itself (ipc.js), the same
      if (!mac) return say('set', kvm.setPortals(v, id));
      Object.assign(kvm, { _peerSession: () => cur && { id: cur.deviceId }, save: () => say('save', settings.kvm), applyConfig: () => kvm.config(), onChange: () => say('change') });
      say('set', KVM.linux.prototype.setPortals.call(kvm, v, id));
      delete kvm.save; delete kvm.applyConfig; delete kvm.onChange;
    },
     
    jump: (id, to) => { // Linux' with one device never starts the capture, so nothing goes over (its mesh/kvm.js does): the C++ one does
      if (os === 'linux') { const take = kvm._take; kvm._take = (at) => { helper.send('capture', { on: true, mouse: true, keyboard: !!settings.kvm.keyboard }); take.call(kvm, at); }; }
      say('jump', kvm.jumpTo(id, to));
      if (os === 'linux') delete kvm._take;
    },
    home: () => kvm.home(),
    view: () => { const v = mac ? kvm.view : kvm.view(); delete v.helper; say('view', v, mac ? true : kvm.peerDrags); },
    windowTo: (side, offset) => { const pc = destination(kvm, 'it', { side, offset }); say('windowTo', pc ? { to: cur.deviceId, offset: kvm.map.toPeer(offset), displays: kvm.map.theirs } : null); },
    flickTo: (side, at) => say('flickTo', kvm.flickTo(side, at)), displays: (v) => { b.env.mine = v; screen.emit('display-added'); },
    layout: (side) => kvm.setLayout(side), moveTo: (side, along) => kvm.moveTo(side, along), identify: () => kvm.map.identify(),
    dragDone: (id) => kvm.fileSend.emit('dragEnd', id), dragStarted: () => { b.env.arming = false; kvm.drop.dragIn.onStarted(); },
    portalDrag: (paths) => { const can = kvm.canPortalDrag(), did = kvm.portalDrag(paths); say('portalDrag', can, did); }, shutdown: () => kvm.shutdown() };
}

b.compare({
  what: 'one device', make, nextStep, steps: 260, modesOf: (k) => (k.portalReturn ? ['portal'] : []),
  first: (os) => ({ os, one: true, settings: settingsOf(os), env: { mine: screens(), heard: {}, queued: 0, bleQueued: 0, bridge: r() < 0.8, blocked: 'no', carried: '', arming: false, flickOff: false, dragSides: true, dock: r() < 0.5, gestureKeys: r() < 0.3, noLauncher: r() < 0.5 } }),
  ups: () => [],
});
