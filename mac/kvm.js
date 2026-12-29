// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shared cursor + keyboard: the state machine for both roles.
//   driving: this Mac's input goes to the PC (owner)
//   driven:  the PC's input drives this Mac
// Ownership model adapted from Beamer (one owner of the input at a time, routes, fail open).
//
// Events: 'change' — this.view changed.
'use strict';

const { WheelScale } = require('../shared/wheelscale.js');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { flickOff } = require('../shared/flick-land.js');
const { Silence } = require('../shared/silence.js');
const { CapsSync } = require('../shared/capsync.js');
const blepipe = require('../shared/blepipe.js');
const { KvmMoves } = require('../shared/kvm-moves.js');
const { LaneDrive, LaneDriven } = require('../shared/inputlane.js');
const { KeyLayout } = require('../shared/keylayout.js');
const CL = require('../shared/cursorlock.js');
const store = require('./store');
const GM = require('./gesture-mode.js');
const { KvmMap } = require('../shared/kvm-map.js');
const Portals = require('../shared/cursor-portals.js');
const PORTAL_VERSION = 3;

// {them} = the other computer's name (Kvm._them).
const REFUSED = { busy: '{them} is using this computer right now', not_allowed: '{them} doesn’t accept input from here' };
const OFF_BLE = 'Cursor sharing is off over Bluetooth';
// Input that goes numbered (es) and fenced when there's an input lane (shared/inputlane.js).
const LANE_EVENTS = new Set([P.T.K_DOWN, P.T.K_UP, P.T.K_WHEEL, P.T.K_KEY_DOWN, P.T.K_KEY_UP, P.T.K_GESTURE, P.T.K_CROSSING_MODIFIERS]);

class Kvm extends EventEmitter {
  constructor({ server, helper, getSettings, clipboard, input, drop, fileSend }) {
    super();
    Object.assign(this, { server, helper, getSettings, clipboard, input, drop, fileSend });
    this.presetInput = new (require('../shared/preset-input').PresetInput)('mac', ev => this._injectEv(ev), () => this.keys.refresh());
    this.dragOut = null; // id of our file drag while it is on the PC and not yet dropped
    this.dragOutPaths = null; // …and its files, for when it comes back home still held (kvm.home drag.back)
    this.heldMove = null; // moves while a drag from the PC is starting here (dragin.js arming)
    drop.dragIn.onStarted = () => this._flushHeldMove();
    fileSend.on('policy', () => this.config());
    fileSend.on('dragEnd', (drag) => {
      if (this.dragOut === drag) this.dragOut = null;
    });
    drop.dragIn.isDriven = () => this.mode === 'driven';
    this.mode = 'home';
    this.silent = new Silence();
    this.route = 0;
    this.peerRoute = 0;
    this.message = '';
    this.tapError = null;
    this.acceptTimer = null;
    // k.mm summed while driving, sent as one (shared/kvm-moves.js): paced for Bluetooth, and held
    // (still summed) while the socket is backed up, so the pointer never replays old moves.
    this.moves = new KvmMoves({
      send: (m) => this.mode === 'driving' && this._driveMove(m),
      delay: () => (this._movesBle() ? P.KVM_MOVE_BLE_MS : 0),
      backlog: () => (this.lane.quiet ? 0 : this._movesBle() ? blepipe.backlog() : this._movesQueued()),
      limit: () => (this._movesBle() ? P.KVM_BLE_BACKLOG : P.KVM_IP_BACKLOG),
      maxWait: () => (this._movesBle() ? Infinity : P.KVM_MOVE_MAX_WAIT_MS),
    });
    // The input lane (shared/inputlane.js), with an app that has one: moves over UDP, events on both.
    this.lane = new LaneDrive(() => this._lane());
    this.laneIn = new LaneDriven({
      route: () => this.peerRoute,
      move: (dx, dy) => this._onK({ t: P.T.K_MOVE, dx, dy }),
      deliver: (m) => (m.t === P.T.K_GESTURE ? this._onGesture(m) : this._onK(m)),
      native: () => { const l = this._lane(); return l && l.native ? l : null; }, // P3: the helper's lane
      speed: () => this.cfg.speed,
    });
    const il = server.il;
    let laneSettled;
    this.laneReady = new Promise((r) => (laneSettled = r)); // the helper's lane asked for: main.js starts the first session after
    if (il) {
      // The helper's own lane (native/tdfast, P3) when it has one: an older helper answers "unknown cmd".
      const native = () => il.useNative(helper).then(laneSettled, laneSettled);
      helper.on('ready', native);
      if (helper.running) native();
      il.on('start', () => this.laneIn.reset());
      il.on('move', (s) => this.laneIn.move(s));
      il.on('event', (m) => LANE_EVENTS.has(m.t) && this.laneIn.event(m, true));
    } else laneSettled();
    // … and on the driven side, the moves that came in the same turn go to the helper as one.
    this.injectMoves = new KvmMoves({
      send: (m) => this.mode === 'driven' && this.helper.send('inject', { ev: { t: P.T.K_MOVE, dx: m.dx, dy: m.dy } }),
    });
    this.keys = new KeyLayout((cmd, args) => this.helper.request(cmd, args), (cmd, args) => this.helper.send(cmd, args)); // shortcuts and alphabets across layouts
    this.local = null; // phone-bridge.js: drives a phone itself (its input goes through adb, not the link)
    this.locked = false; // cursor lock (shared/cursorlock.js): the pointer stays on the computer it is on
    this.lockAt = 0;
    this.lockKey = new CL.LockKey(() => this.getSettings().keys.lockKeys);
    this.drivenMouse = false; // driven with the mouse too (not keyboard only): the way back is watched
    this.drivenModifierState = false; // the driver can report physical modifier state
    this.portalReturn = null;
    this.pendingPortal = null;
    this.helperPortalVersion = 0;
    this.helperPortalGeneration = 0;
    // The crossing map: both computers' monitors, where they touch (shared/kvm-map.js).
    this.map = new KvmMap({
      electron: require('electron'),
      portalVersion: 0,
      send: (m) => server.current && server.sendToClient(m),
      side: () => this.cfg.pcSide,
      getAlong: () => (typeof this.cfg.along === 'number' ? this.cfg.along : null),
      setAlong: (v) => {
        this.cfg.along = v;
        store.saveSettings(this.getSettings());
      },
    });
    this.map.on('change', () => {
      this.config();
      this._rearmReturn();
      this.emit('change');
    });

    this.ticker = null; // the 250 ms keepalive and silence check: only away from home (_setMode), as on Windows and Linux
    // The host tells the layout on connect; after that either side sends it when its user changes it.
    // Cursor sharing is remembered per pair: on connect take this pair's value, and the
    // host tells it so both computers agree; after that kvm.link keeps them in step.
    server.on('client', (ctx) => {
      if (this.mode === 'driven') this._drivenHome('');
      this.peerRoute = 0;
      this.wheel = null;
      this.lastName = ctx.name;
      // So a session that is "connected but the keyboard is dead" can be told from a healthy one in the log (#337).
      console.log(`[kvm] ${ctx.name} connected: ${this.mode}, cursor sharing ${this.linked ? 'on' : 'off'}${this.locked ? ', locked' : ''}`);
      this.map.reset();
      this.map.sendDisplays();
      const by = this.cfg.linkedBy || {};
      if (ctx.deviceId in by && by[ctx.deviceId] !== this.linked) this.setLinked(by[ctx.deviceId], false, false);
      if (ctx.role !== 'host') {
        this._sendLayout();
        server.sendToClient({ t: P.T.KVM_LINK, on: this.linked });
      }
      this.config();
    });
    server.on('closed', () => {
      if (server.current) return;
      this.pendingPortal = null;
      this.portalReturn = null;
      this.locked = false;
      this.config();
      if (this.mode === 'driving') this.goHome(this._them('{them} disconnected'));
      else if (this.mode === 'driven') this._drivenHome(this._them('{them} disconnected'));
    });
    // Onto Bluetooth with Over Bluetooth off: everything home; back on Wi-Fi it crosses again.
    server.on('transport', () => this._bleCheck());
    const on = (t, fn) => server.on(`t:${t}`, fn);
    on(P.T.KVM_TAKE, (m) => this._onTake(m));
    on(P.T.KVM_LINK, (m) => this.setLinked(m.on !== false, false));
    // kvm.layout {pcSide, along} = the sender's crossing side and where we are along it; ours is the
    // opposite side and -along (no echo). An older sender has no along: a new side starts centred.
    on(P.T.KVM_LAYOUT, (m) => {
      const side = P.opposite(m.pcSide);
      if (!side) return;
      const k = this.cfg;
      let along = typeof m.along === 'number' && Number.isFinite(m.along) ? -m.along : m.along === null ? null : undefined;
      if (along === undefined) along = side === k.pcSide ? k.along : null;
      if (side === k.pcSide && along === k.along) return;
      k.pcSide = side;
      k.along = along;
      store.saveSettings(this.getSettings());
      this.config();
      this._rearmReturn();
      this.emit('change');
    });
    on(P.T.KVM_DISPLAYS, (m) => this.map.onDisplays(m));
    on(P.T.KVM_IDENTIFY, () => this.map.identify(false));
    // Caps Lock follows the input (shared/capsync.js, #131): after the handlers above.
    this.caps = new CapsSync({ helper: this.helper, platform: 'mac' });
    on(P.T.KVM_TAKE, () => { if (this.mode === 'driven') this.caps.expect(); });
    on(P.T.KVM_HOME, () => { if (this.mode === 'home') this.caps.expect(); });
    on(P.T.KVM_CAPS, (m) => this.caps.onPeer(m));
    on(P.T.KVM_ACCEPT, (m) => {
      if (this.mode === 'driving' && m.route === this.route) {
        clearTimeout(this.acceptTimer);
        if (m.crossingModifierV1 === true) this.helper.send('crossingWatch', {});
      }
    });
    on(P.T.KVM_REFUSE, (m) => {
      if (this.mode === 'driving' && m.route === this.route) this.goHome(this._them(REFUSED[m.why] || '{them} refused'), false);
    });
    on(P.T.KVM_HOME, (m) => {
      if (this.mode !== 'driving' || m.route !== this.route) return;
      const k = this.cfg;
      // Our file drag came back with the button still held: it goes on here as Finder's own drag.
      const back = m.drag && m.drag.back && m.drag.back === this.dragOut ? this.dragOutPaths : null;
      if (back) {
        this.fileSend.forgetDrag(this.dragOut);
        this.dragOut = null;
      }
      if (m.drag && m.drag.count) this.drop.dragIn.expectHome(); // the PC's files follow as a drag here
      this.helper.send('capture', typeof m.offset === 'number' ? { on: false, side: k.pcSide, offset: this.map.land(m.offset) } : { on: false }); // on the edge that touches it
      this._setMode('home', '');
      if (back) {
        console.log(`[drag] back home: ${back.length} item(s)`);
        this.helper.send('dragLocal', { drag: 'back', paths: back });
      }
    });
    on(P.T.KVM_RELEASE, (m) => {
      if (this.pendingPortal && m.route >= this.pendingPortal.route) this.pendingPortal = null;
      if (this.mode === 'driven' && m.route >= this.peerRoute) this._drivenHome('');
    });
    for (const t of [P.T.K_MOVE, P.T.K_DOWN, P.T.K_UP, P.T.K_WHEEL, P.T.K_KEY_DOWN, P.T.K_KEY_UP]) on(t, (m) => this._onWire(m));
    on(P.T.K_GESTURE, (m) => this._onWire(m));
    on(P.T.K_CROSSING_MODIFIERS, (m) => this._onWire(m));
    on(P.T.KVM_LOCK, (m) => {
      if (this.mode !== 'home') this.setLocked(m.on === true, false);
    });

    const checkPortalHelper = () => {
      const generation = ++this.helperPortalGeneration;
      this.helperPortalVersion = 0;
      this.map.portalVersion = 0;
      this.helper.request('portalCapabilities', {}, 1000).then((reply) => {
        if (generation !== this.helperPortalGeneration) return;
        this.helperPortalVersion = reply.version === PORTAL_VERSION ? PORTAL_VERSION : 0;
        this.map.portalVersion = this.helperPortalVersion;
        this.map.sendDisplays();
        this.config();
      }, () => { if (generation === this.helperPortalGeneration) { this.map.sendDisplays(); this.config(); } });
    };
    helper.on('ready', () => { checkPortalHelper(); setTimeout(() => this.config(), 150); });
    if (helper.running) checkPortalHelper();
    helper.on('exit', () => {
      ++this.helperPortalGeneration;
      this.helperPortalVersion = 0;
      this.map.portalVersion = 0;
      this.map.sendDisplays();
      if (this.mode === 'driving') this.goHome('The helper stopped');
      else if (this.mode === 'driven') this._drivenHome('The helper stopped');
    });
    helper.on('event', (name, ev) => this._onHelper(name, ev));
  }

  get cfg() {
    return this.getSettings().kvm;
  }

  get portalRules() {
    const cur = this.server.current;
    const id = cur && cur.deviceId;
    if (!this.cfg.portalsOn || !cur || P.isPhoneOs(cur.os)) return []; // off, or a phone: no portals
    const byPeer = this.cfg.portalsByPeer || {};
    const rules = id && byPeer[id] !== undefined ? Portals.normalize(byPeer[id]) : [];
    const named = rules && Portals.withNames(this.map.mine, this.map.theirs, rules);
    if (named) {
      this.cfg.portalsByPeer = { ...byPeer, [id]: named };
      store.saveSettings(this.getSettings());
    }
    return rules && Portals.resolve(this.map.mine, this.map.theirs, named || rules);
  }

  get portalsReady() {
    const rules = this.portalRules;
    return !!rules && (!rules.length || (this.helperPortalVersion === PORTAL_VERSION && this.map.peerPortalVersion === PORTAL_VERSION && rules.every((r) =>
      Portals.usableSource(this.map.mine, r) && Portals.usableTarget(this.map.theirs, r.target))));
  }

  // Messages name the other computer (it may be gone already: the last name we knew).
  _them(text) {
    if (this.server.current) this.lastName = this.server.current.name;
    return text.replace(/\{them\}/g, this.lastName || 'The other computer');
  }

  get view() {
    return { where: this.mode, message: this.message, tapError: this.tapError, paused: this.paused, locked: this.locked, map: this.map.view,
      portals: this.portalView() };
  }

  // The Cursor portals card (ui-cursor-portals.js): the same shape as Multi-device's, with the one peer.
  portalView() {
    const cur = this.server.current;
    const byPeer = this.cfg.portalsByPeer || {};
    const peer = cur && cur.deviceId && !P.isPhoneOs(cur.os) ? cur : null;
    return { supported: this.helperPortalVersion === PORTAL_VERSION && this.map.peerPortalVersion === PORTAL_VERSION, on: !!this.cfg.portalsOn,
      mine: this.map.mine, rules: this.portalRules,
      peers: peer ? [{ id: peer.deviceId, name: peer.name, os: peer.os, displays: this.map.theirs, rules: Portals.resolve(this.map.mine, this.map.theirs, (byPeer[peer.deviceId] !== undefined && Portals.normalize(byPeer[peer.deviceId])) || []) }] : [] };
  }

  // Cursor lock: at home the edge doesn't cross, driven the way back isn't watched, driving the
  // other computer is told (kvm.lock) and stops watching its way back. tell: no echo of a kvm.lock.
  setLocked(on, tell = true) {
    on = !!on;
    if (on === this.locked || (on && !this.server.current)) return;
    this.locked = on;
    if (tell && this.mode === 'driving') this._drive({ t: P.T.KVM_LOCK, on });
    else if (tell && this.mode === 'driven') this.server.sendToClient({ t: P.T.KVM_LOCK, on });
    if (this.mode === 'driven' && this.drivenMouse) {
      this.helper.send('armReturn', on ? { on: false } : this._returnCfg());
    }
    this.config();
    this.emit('lock', on, this.mode); // main.js: the popup
    this.emit('change');
  }

  // The lock key (main.js's global shortcut, or the driver's keyboard): a press and its echo count once.
  toggleLock() {
    const now = Date.now();
    if (now - this.lockAt < CL.TOGGLE_GAP_MS) return;
    this.lockAt = now;
    this.setLocked(!this.locked);
  }

  // This device's own lock key, typed on the keyboard of the computer that drives it (ev in our key
  // codes): used up here, the app in front never gets it.
  _lockKeyHere(ev) {
    const hit = this.lockKey.intercept(ev);
    if (hit === 'press') this.toggleLock();
    return !!hit;
  }

  // Flick (shared/flick.js): files thrown at the border go to the PC, the mouse not shared with it (a switch of its own,
  // beside dragEdge). What is at that place of an edge.
  flickTo(side, at) {
    return side === this.cfg.pcSide && this.server.current && !flickOff() && (this.getSettings().files || {}).flickThrow === true ? { to: '', toSide: P.opposite(side), toAt: this.map.toPeer(at) } : null;
  }

  // Tell the helper where the crossing side is and whether edge crossing is armed.
  // Call after settings.kvm or the link changed.
  config() {
    const k = this.cfg;
    const rules = this.portalRules;
    const portalsReady = this.portalsReady;
    const drive = !!(portalsReady && this.linked && k.driveOther && k.mouse && this.server.current && this.server.current.os !== P.OS.IOS && !this.paused && !(this.locked && this.mode === 'home'));
    this.helper.request('flickSides', { sides: !drive && this.flickTo(k.pcSide, 0.5) ? [k.pcSide] : [] }).catch(() => {});
    this.helper
      .request('kvmConfig', {
        side: k.pcSide, resistancePx: k.resistancePx, keyboard: !!k.keyboard,
        crossingModifier: k.portalsOn ? '' : k.crossingModifier || '', // portals have their own keys
        stayFullscreen: !!k.stayFullscreen, // #373 (FullscreenGuard.swift)
        driveOther: drive,
        hotkey: this.getSettings().keys.hotkey || P.HOTKEY_MAC,
        emergencyKeys: require('./emergency-shortcut').valid(this.getSettings().keys.emergencyKeys),
        cooldownMs: k.crossCooldownMs,
        arrivalGuardMs: k.arrivalGuardMs,
        arrivalGuardPx: k.arrivalGuardPx,
        dwellMs: P.KVM_EDGE_DWELL_MS,
        zones: this.map.zones(), // only where the monitors touch (null: anywhere on the side)
        portals: portalsReady && rules ? rules : [],
        flash: k.crossAnim !== false, // Crossing animation (Flash.swift)
        gestures: k.gestures !== false, // Trackpad gestures go over as k.ge
        takeBack: !k.syncPads, // off with Sync touchpads: our own trackpad never takes the computer back (the 'local' watch)
        dragFiles: this.fileSend.dragOn && this.fileSend.peerDrag, // drag.policy, both sides
      })
      .then(() => this._setTapError(null), (e) => this._setTapError(e.message));
  }

  // Mouse and keyboard sharing as a whole (the hotkey's double-tap): off = everything home and
  // nothing crosses either way. `tell`: also switch the other computer (kvm.link), which follows.
  get linked() {
    return this.cfg.linked !== false;
  }

  setLinked(on, tell = true, card = true) {
    const c = this.server.current;
    if (c) this.cfg.linkedBy = { ...(this.cfg.linkedBy || {}), [c.deviceId]: on };
    if (on === this.linked) {
      if (c) store.saveSettings(this.getSettings());
      return;
    }
    if (!on) this.home();
    this.cfg.linked = on;
    store.saveSettings(this.getSettings());
    if (tell) this.server.sendToClient({ t: P.T.KVM_LINK, on });
    this.config();
    if (card) this.emit('linked', on, tell); // hud.js: the big card
    this.emit('change');
  }

  // Over Bluetooth (kvm.ble, the same on both: pair.sync 'ble'): off, nothing crosses either way
  // while the session runs through Bluetooth, and it crosses again once it's on Wi-Fi.
  get onBle() {
    const c = this.server.current;
    return !!c && c.transport === 'ble';
  }

  get paused() {
    return this.cfg.ble === false && this.onBle;
  }

  // The one switch (the Cursor tab, the menu bar, the hotkey's double-tap). Through Bluetooth, with
  // cursor sharing on, it is Over Bluetooth: off there leaves it on for Wi-Fi.
  setShared(on) {
    if (this.onBle && this.linked) return this._setBle(on);
    if (on && this.onBle) this.cfg.ble = true; // saved by setLinked
    this.setLinked(on);
  }

  _setBle(on) {
    if (on === (this.cfg.ble !== false)) return;
    this.cfg.ble = on;
    store.saveSettings(this.getSettings());
    this._bleCheck(); // off: everything home first
    this.emit('linked', on, true, true);
    this.emit('change');
  }

  _bleCheck() {
    this.config();
    if (!this.paused) return;
    if (this.mode === 'driving') this.goHome(OFF_BLE);
    else if (this.mode === 'driven') this._sendHome(undefined, OFF_BLE);
  }

  settingsChanged(prev) {
    if (prev && prev.linked !== this.cfg.linked) {
      const on = this.linked;
      this.cfg.linked = prev.linked; // setLinked does the work (home first, tell the peer)
      return this.setLinked(on);
    }
    if (prev && prev.pcSide !== this.cfg.pcSide && prev.along === this.cfg.along) this.cfg.along = null; // a new side starts centred
    if (!prev || prev.pcSide !== this.cfg.pcSide || prev.along !== this.cfg.along) {
      this._sendLayout();
      this._rearmReturn();
    }
    this._bleCheck(); // config() too
    const k = this.cfg;
    if (this.mode === 'driving' && !k.driveOther) this.goHome('Turned off');
    if (this.mode === 'driven' && !k.beDriven) this._sendHome(undefined, 'Turned off');
  }

  _setTapError(err) {
    if (this.tapError === err) return;
    this.tapError = err;
    this.emit('change');
  }

  _sendLayout() {
    this.server.sendToClient({ t: P.T.KVM_LAYOUT, pcSide: this.cfg.pcSide, along: typeof this.cfg.along === 'number' ? this.cfg.along : null });
  }

  // The Cursor tab dragged the other computer: to `side`, `along` it (points, shared/kvm-geom.js).
  moveTo(side, along) {
    if (P.SIDES.includes(side) && side !== this.cfg.pcSide) this.cfg.pcSide = side;
    if (this.map.move(along) === null) return;
    this._sendLayout();
    this.config();
    this._rearmReturn();
    this.emit('change');
  }

  // armReturn while driven: the way back, only where the monitors touch.
  _returnCfg() {
    if (this.portalReturn) {
      const target = this.portalReturn.target;
      if (!Portals.usableTarget(this.map.mine, target)) return { on: false };
      const from = Portals.desktopOffset(this.map.mine, target, target.from);
      const to = Portals.desktopOffset(this.map.mine, target, target.to);
      if (from === null || to === null) return { on: false };
      return { on: true, side: target.side, resistancePx: this.cfg.resistancePx,
        zones: `${from.toFixed(6)}-${to.toFixed(6)}`, portal: target, requireModifier: this.drivenModifierState };
    }
    return { on: true, side: this.cfg.pcSide, resistancePx: this.cfg.resistancePx, zones: this.map.zones(), requireModifier: this.drivenModifierState };
  }

  // The layout or the monitors changed while driven: the way back follows.
  _rearmReturn() {
    if (this.mode === 'driven' && this.portalReturn && !Portals.usableTarget(this.map.mine, this.portalReturn.target)) {
      this._sendHome(undefined, 'The portal display is no longer available');
      return;
    }
    if (this.mode === 'driven' && this.drivenMouse && !this.locked) this.helper.send('armReturn', this._returnCfg());
  }

  _setMode(mode, message) {
    const prev = this.mode;
    if (process.env.TWINDESK_DEBUG_KVM && prev !== mode) console.log(`[kvm] ${prev} -> ${mode}${message ? ` (${message})` : ''}`);
    this.mode = mode;
    this.silent.start(); // the silence watch counts from here
    require('../shared/quiet.js').hold('kvm', mode !== 'home'); // input shared either way: the session pings every second (#143)
    if (mode === 'home') { clearInterval(this.ticker); this.ticker = null; this.portalReturn = null; }
    else if (!this.ticker) this.ticker = setInterval(() => this._tick(), 250);
    if (prev !== mode && this.locked) { // moved by the hotkey, the menu bar or a disconnect: the lock was for where it was
      this.locked = false;
      if (prev === 'home') this.config();
    }
    if (prev !== mode) this.lockKey.reset();
    if (prev !== mode) this.helper.send('emergencyActive', { on: mode !== 'home' });
    if (prev !== mode) { // crossing either way: what our keys type (the layout may have changed)
      this.presetInput.reset(mode === 'driven');
      this.keys.reset();
      if (mode !== 'home') this.keys.refresh();
    }
    if (prev !== mode) this.emit('where', mode, prev); // hud.js shows it
    if (this.server.il) this.server.il.active(mode !== 'home');
    if (prev === 'driving' && mode !== 'driving') this.lane.idle(); // the helper's lane: no more moves from the tap
    if (prev === 'driven' && mode !== 'driven') this.laneIn.home(); // … and none injected
    this.message = message || '';
    if (mode !== 'driving') {
      clearTimeout(this.acceptTimer);
      this.moves.drop();
    }
    this.emit('change');
  }

  _tick() {
    if (this.mode === 'home') return;
    if (this.mode === 'driving') this.helper.send('keepalive');
    const c = this.server.current;
    if (!c || this.silent.ms(c.lastRx) > (c.transport === 'ble' ? P.KVM_SILENCE_BLE_MS : P.KVM_SILENCE_MS)) {
      if (this.mode === 'driving') this.goHome(this._them('{them} stopped answering'));
      else {
        if (c) this.server.sendToClient({ t: P.T.KVM_HOME, route: this.peerRoute }); // the link may only have hiccupped: tell the driver too, or it goes on driving a computer that let go (only the emergency keys bring it back)
        this._drivenHome(this._them('{them} stopped answering'));
      }
    }
  }

  // ---- owner: this Mac drives the PC ----

  _canDrive() {
    return this.mode === 'home' && !!this.server.current && this.server.current.os !== P.OS.IOS && !!this.cfg.driveOther && this.linked && !this.paused; // an iPhone can't be driven
  }

  _take(fields) {
    const k = this.cfg;
    this.route++;
    this.lane.reset(this.route);
    this._setMode('driving', '');
    this.input.releaseAll();
    const take = { t: P.T.KVM_TAKE, route: this.route, mouse: !!fields.mouse, keyboard: !!k.keyboard, crossingModifierV1: true, crossingFlags: fields.crossingFlags || 0, ...fields.where };
    const plan = fields.paths && fields.paths.length ? this.fileSend.planDrag(fields.paths) : null;
    if (plan) take.drag = { count: plan.items.length };
    this._drive(take);
    if (!(this.local && this.local.drives())) this.caps.handOver((m) => this.server.sendToClient(m)); // our Caps Lock, there
    if (plan) {
      this.dragOut = this.fileSend.startDrag(plan); // drag.start right after kvm.take
      this.dragOutPaths = fields.paths;
      if (this.onFlick && fields.where.side) this.onFlick({ side: P.opposite(fields.where.side), at: fields.at === undefined ? fields.where.offset : fields.at, toAt: fields.where.offset, paths: fields.paths }); // shared/flick.js
      console.log(`[drag] out ${this.dragOut}: ${plan.items.length} item(s), ${plan.files} file(s), ${plan.bytes} bytes`);
    } else if (fields.paths && fields.paths.length) console.log('[drag] out: nothing sendable in', fields.paths);
    this.clipboard.sendIfChanged('switch');
    clearTimeout(this.acceptTimer);
    const route = this.route;
    this.acceptTimer = setTimeout(() => {
      if (this.mode === 'driving' && this.route === route) this.goHome(this._them('{them} didn’t answer'));
    }, P.KVM_TAKE_TIMEOUT_MS);
  }

  // File Shelf's portal (shared/file-shelf.js): files held over a device's Portal go on as a drag there,
  // the pointer with them (as a file drag pushed through the screen edge), still held: let go drops them.
  canPortalDrag() { return !!this.portalsReady && this._canDrive() && !!this.cfg.mouse && !this.locked && !!this.fileSend.dragOn && !!this.fileSend.peerDrag; }
  portalDrag(paths) {
    if (!this.canPortalDrag() || !Array.isArray(paths) || !paths.length) return false;
    this.helper.send('capture', { on: true, mouse: true, keyboard: !!this.cfg.keyboard, swallowDrag: true });
    this._take({ mouse: true, where: { side: P.opposite(this.cfg.pcSide), offset: 0.5 }, paths });
    return true;
  }

  // Row 9: take our input home (helper stops capturing). Tells the PC unless it refused.
  goHome(message, tellPeer = true) {
    if (this.mode !== 'driving') return;
    if (this.dragOut) {
      this.fileSend.cancelDrag(this.dragOut, true); // came back without dropping the files on the PC
      this.dragOut = null;
    }
    this.helper.send('capture', { on: false });
    if (tellPeer && this.server.current) this._drive({ t: P.T.KVM_RELEASE, route: ++this.route });
    this._setMode('home', message);
  }

  // Moves through Bluetooth (not to the phone bridge): paced for the radio.
  _movesBle() {
    return this.onBle && !(this.local && this.local.drives());
  }

  // Bytes waiting on the session's socket.
  _movesQueued() {
    if (this.local && this.local.drives()) return 0;
    const c = this.server.current;
    return c && c.ws ? c.ws.bufferedAmount || 0 : 0;
  }

  // The link now, for the log's line every 30 s (shared/applog.js): null when not connected.
  linkSample() {
    const c = this.server.current;
    const lane = this._lane();
    return c ? { rtt: c.rttMs, lane: lane && lane.up ? lane.rttMs : null, queued: c.ws ? c.ws.bufferedAmount || 0 : 0 } : null;
  }

  _flushMove() {
    this.moves.flush();
  }

  // To the helper: a move summed with the others of this turn; anything else after them. The phone
  // Remote's moves (smooth: the helper eases them out) go as they are.
  _injectEv(ev) {
    if (ev.t === P.T.K_MOVE && !ev.smooth) return this.injectMoves.add(ev.dx, ev.dy);
    this.injectMoves.flush();
    this.helper.send('inject', { ev });
  }

  // The input lane, when this session has one and the peer is a computer (not the phone bridge).
  _lane() {
    if (this.local && this.local.drives()) return null;
    return this.server.lane ? this.server.lane() : null;
  }

  // A summed move while driving: on the input lane when there is one, else as always.
  _driveMove(m) {
    if (!this.lane.move(m.dx, m.dy, (x) => this.server.sendToClient(x))) this._drive({ t: P.T.K_MOVE, dx: m.dx, dy: m.dy });
  }

  // A click, key, wheel or gesture while driving: numbered for the lane when there is one.
  _driveEvent(msg) {
    if (!LANE_EVENTS.has(msg.t) || !this._lane()) return this._drive(msg);
    this.lane.event(msg, (x) => this.server.sendToClient(x));
  }

  // Input from the other computer on WSS: numbered or with totals (an app with the input lane)
  // through the lane's order, the rest as always.
  _onWire(m) {
    const il = this.server.il;
    if (il && il.started) {
      if (m.t === P.T.K_MOVE && Number.isInteger(m.mn)) return this.laneIn.wssMove(m);
      if (Number.isInteger(m.es)) return this.laneIn.event(m);
    }
    if (m.t === P.T.K_GESTURE) this._onGesture(m);
    else this._onK(m);
  }

  // Input while driving goes to the other computer, or to the phone bridge when a phone is the peer.
  _drive(msg) {
    if (this.local && this.local.drives()) {
      let m = msg;
      if (msg.t === P.T.K_KEY_DOWN && msg.code) {
        const k = this.keys.press(msg.code); // the text it types, dead keys composed (shared/keylayout.js)
        m = k.swallow ? { ...msg, dead: true } : { ...msg, tc: k.text };
      }
      this.local.handle(m);
    } else this.server.sendToClient(msg);
  }

  _onHelper(name, ev) {
    const k = this.cfg;
    switch (name) {
      case 'portal': {
        const rule = (this.portalRules || []).find((r) => r.id === ev.id);
        if (!this.portalsReady || !this._canDrive() || !k.mouse || this.locked || (this.blockEdge && this.blockEdge()) ||
            this.helperPortalVersion !== PORTAL_VERSION || this.map.peerPortalVersion !== PORTAL_VERSION || !rule ||
            !Number.isFinite(ev.offset) || ev.offset < rule.source.from || ev.offset > rule.source.to ||
            !this.map.theirs.some((d) => d.id === rule.target.display)) {
          this.helper.send('capture', { on: false });
          return;
        }
        const offset = Portals.mapOffset(rule, ev.offset);
        this._take({ mouse: true, where: { portal: { target: rule.target, offset } }, crossingFlags: ev.crossingFlags });
        break;
      }
      case 'flick': // files held over an edge whose device the mouse isn't shared with (shared/flick.js)
        if (this.onStrip) this.onStrip(ev);
        break;
      case 'edge':
        // The helper already captures (it started at the edge); undo that if we can't cross.
        if (!this.portalsReady || !this._canDrive() || !k.mouse || this.locked || (!ev.moving && this.blockEdge && this.blockEdge())) {
          this.helper.send('capture', { on: false });
          if (!this.server.current) this._setMode('home', 'Nothing connected');
          return;
        }
        this._take({ mouse: true, where: { side: P.opposite(k.pcSide), offset: this.map.toPeer(ev.offset) }, at: ev.offset, paths: ev.drag && ev.drag.paths, crossingFlags: ev.crossingFlags });
        // A window grabbed with the move key crossed with the pointer (main.js onMoveWindow).
        if (ev.moving && this.onMoveWindow) this.onMoveWindow(ev);
        break;
      // Double-tap: switches mouse and keyboard sharing off (everything home)
      // and on again. In keyboard-only mode (Cursor off + "Switch the keyboard with the hotkey") it
      // moves the keyboard over and back instead.
      case 'hotkey':
        if (!this.server.current) break; // nothing connected: the hotkey does nothing (no sharing to switch)
        if (k.hotkeySwitch && !k.mouse && k.keyboard && this.linked) {
          if (this.mode === 'home') {
            if (!this._canDrive()) return;
            this.helper.send('capture', { on: true, mouse: false, keyboard: true });
            this._take({ mouse: false, where: {} });
          } else this.home();
          break;
        }
        // Off (by the switch, the hotkey or the other computer) → on, cursor included: the same
        // state the Cursor tab's one switch shows. On → off. Through Bluetooth: Over Bluetooth.
        if (this.onBle && this.linked && k.mouse) {
          this.setShared(this.paused);
          break;
        }
        if (this.onBle) k.ble = true; // off → on: Over Bluetooth too (saved below)
        if (this.linked && k.mouse) this.setLinked(false);
        else {
          if (!k.mouse) {
            k.mouse = true;
            this.config();
          }
          if (this.linked) {
            store.saveSettings(this.getSettings());
            this.emit('linked', true, true);
            this.emit('change');
          } else this.setLinked(true);
        }
        break;
      case 'ev': {
        if (!ev.ev) return;
        const e = ev.ev;
        const wss = (x) => this.server.sendToClient(x);
        if (this.mode !== 'driving') return this.lane.skip(e, wss); // numbered by the helper: its number goes all the same
        if (this.local && this.local.drives() && this._lockKeyHere(e)) return; // a phone has no lock key: ours counts there
        if (this.fileClip && this.fileClip.intercept(e)) return this.lane.skip(e, wss); // copy/paste shortcut: done over there
        if (e.t === P.T.K_MOVE) {
          this.lane.nativeTotals(e); // the helper's lane is down: its totals go with the move
          this.moves.add(e.dx, e.dy);
          return;
        }
        this._flushMove();
        if (this.dragOut && e.t === P.T.K_UP && e.b === 0) this.dragOut = null; // dropped on the PC (drag.end follows)
        this._driveEvent(this.keys.tag(e)); // keys with the letter they type here (shared/keylayout.js)
        break;
      }
      // Shaken while driving (the helper's capture spots it, natively): the pointer comes home (kvm.shakeHome).
      case 'shake':
        if (this.mode === 'driving' && this.cfg.shakeHome !== false) this.goHome('');
        break;
      case 'captureEnded':
        if (this.mode === 'driving') this.goHome(ev.reason === 'deadman' ? 'Input came back by itself (safety timeout)' : '');
        break;
      case 'emergency':
        this.home(); // helper has already stopped capturing or released injected keys locally
        if (this.linked) this.setLinked(false); // keep it off until explicitly re-enabled
        this.helper.send('emergencyActive', { on: false }); // also acknowledge if capture stopped before main changed mode
        break;
      // This computer's own mouse or trackpad moved or clicked while driven (the helper's return
      // watch): it takes the computer back. The driver's pointer comes back where it left, ours stays
      // where the driver left it, and the two pointers work apart again: either one crosses over.
      // Sync touchpads on (kvm.syncPads): every mouse moves the one pointer, nobody takes it back.
      case 'local':
        if (this.mode === 'driven' && !this.locked && !this.cfg.syncPads) this._sendHome(undefined, '');
        break;
      case 'return':
        if (this.mode === 'driven' && !this.locked) {
          this._sendHome(ev.offset, '', ev.drag || {});
          // A window grabbed with the move key crossed with the pointer, home (main.js onMoveWindow).
          if (ev.moving && this.onMoveWindow) this.onMoveWindow(ev);
        }
        break;
    }
  }

  // ---- driven: the PC drives this Mac ----

  _onTake(m, portalAccepted = false) {
    const refuse = (why) => this.server.sendToClient({ t: P.T.KVM_REFUSE, route: m.route, why });
    if (this.mode === 'driving') {
      if (portalAccepted) this.portalReturn = null;
      return refuse(P.REFUSE.BUSY);
    }
    if (!this.cfg.beDriven || !this.linked || this.paused) {
      if (portalAccepted) this.portalReturn = null;
      return refuse(P.REFUSE.NOT_ALLOWED);
    }
    if (this.mode === 'driven' && !(m.route > this.peerRoute)) return;
    if (m.portal && !portalAccepted) return this._onPortalTake(m, refuse);
    const first = this.mode !== 'driven';
    if (!first) {
      this.helper.send('releaseAll');
      this.presetInput.reset();
      this.lockKey.reset();
      this.keys.reset();
    }
    this.peerRoute = m.route;
    this.wheel = null; // no partial lines or pixels from the previous crossing
    if (m.drag) console.log(`[drag] in: the PC crossed with a drag of ${m.drag.count} item(s)`);
    if (m.drag) this.drop.armDrag();
    this._setMode('driven', '');
    this.server.sendToClient({ t: P.T.KVM_ACCEPT, route: m.route, crossingModifierV1: true });
    if (first) this.input.releaseAll();
    this.drivenMouse = m.mouse !== false;
    this.drivenModifierState = m.crossingModifierV1 === true;
    this.helper.send('crossingFlags', { flags: this.drivenModifierState && Number.isInteger(m.crossingFlags) ? m.crossingFlags & 15 : 0 });
    if (m.mouse !== false) {
      if (portalAccepted) { /* the portal placement was acknowledged before accepting input */ }
      else if (typeof m.side === 'string') this.helper.send('place', { side: m.side, offset: Number(m.offset) || 0.5 });
      else if (first) this.helper.send('place', { center: true });
      if (!this.locked) this.helper.send('armReturn', this._returnCfg());
    }
    this.drop.dragIn.onDriven(); // after 'place': the native drag starts where the pointer came in
    this.laneIn.take(m.route); // the lane's totals start again (a move that came ahead goes now)
    if (this.drop.dragIn.arming) this.laneIn.hold(true); // the helper's lane holds its moves too
  }

  _onPortalTake(m, refuse) {
    const target = Portals.endpoint(m.portal && m.portal.target);
    const offset = m.portal && m.portal.offset;
    if (this.helperPortalVersion !== PORTAL_VERSION || this.map.peerPortalVersion !== PORTAL_VERSION || this.mode !== 'home' || this.pendingPortal || !target ||
        !Number.isFinite(offset) || offset < target.from || offset > target.to ||
        !Portals.entryPoint(this.map.mine, target, offset) || !Portals.usableTarget(this.map.mine, target)) return refuse(P.REFUSE.NOT_ALLOWED);
    const from = Portals.desktopOffset(this.map.mine, target, target.from);
    const to = Portals.desktopOffset(this.map.mine, target, target.to);
    if (from === null || to === null) return refuse(P.REFUSE.NOT_ALLOWED);
    const pending = { peer: this.server.current, route: m.route };
    this.pendingPortal = pending;
    this.helper.request('placePortal', { display: target.display, side: target.side, offset, deadlineMs: Date.now() + 700 }, 750).then(() => {
      if (this.pendingPortal !== pending) return;
      this.pendingPortal = null;
      if (this.server.current !== pending.peer || this.mode !== 'home') return;
      if (!Portals.usableTarget(this.map.mine, target)) return refuse(P.REFUSE.NOT_ALLOWED);
      this.portalReturn = { target };
      this._onTake(m, true);
    }, () => {
      if (this.pendingPortal !== pending) return;
      this.pendingPortal = null;
      refuse(P.REFUSE.NOT_ALLOWED);
    });
  }

  _onK(m) {
    if (this.mode !== 'driven') return;
    const k = this.cfg;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    let ev;
    switch (m.t) {
      case P.T.K_CROSSING_MODIFIERS:
        if (this.drivenModifierState && Number.isInteger(m.flags) && m.flags >= 0 && m.flags <= 15) {
          this.injectMoves.flush();
          this.helper.send('crossingFlags', { flags: m.flags });
        }
        return;
      case P.T.K_MOVE:
        ev = { t: m.t, dx: num(m.dx) * k.speed, dy: num(m.dy) * k.speed };
        if (this.drop.dragIn.arming) { // the drag starts where the pointer came in; these follow once it has
          this.heldMove = { dx: ev.dx + (this.heldMove ? this.heldMove.dx : 0), dy: ev.dy + (this.heldMove ? this.heldMove.dy : 0) };
          return;
        }
        break;
      case P.T.K_DOWN:
      case P.T.K_UP:
        if (m.t === P.T.K_DOWN) this.presetInput.interrupt();
        ev = { t: m.t, b: Math.max(0, Math.min(4, num(m.b) | 0)) };
        if (m.t === P.T.K_UP && ev.b === 0) this.drop.release(); // a drag from the PC ends here
        break;
      case P.T.K_WHEEL: {
        const s = k.reverseScroll ? -1 : 1;
        const mode = m.mode === 'line' ? 'line' : 'pixel';
        if (!this.wheel || this.wheel.mode !== mode) this.wheel = Object.assign(new WheelScale(), { mode }); // Scrolling speed here (#315)
        const w = this.wheel.scale(num(m.dx) * s, num(m.dy) * s, k.scrollSpeed);
        if (!w.dx && !w.dy) return; // less than a line so far: it adds up
        ev = { t: m.t, dx: w.dx, dy: w.dy, mode };
        break;
      }
      default:
        if (typeof m.code !== 'string' || m.code.length > 32) return;
        // Esc during a drag from the PC cancels it (injected, it would go to the frontmost app).
        if (m.code === 'Escape' && this.drop.dragIn.dragging) {
          if (m.t === P.T.K_KEY_DOWN) this.drop.dragIn.cancel();
          return;
        }
        {
          const settings = this.getSettings();
          const down = m.t === P.T.K_KEY_DOWN;
          const key = this.presetInput.key(down, m.code, settings.keys, this.server.keySwap(settings), P.isPhoneOs(this.server.current?.os));
          if (!key) return;
          ev = { t: m.t, code: key.output };
          if (key.managed) ev.preset = true;
          if (this._lockKeyHere(ev)) return;
          ev.code = key.mapped ? this.keys.code(down, ev.code) : this.keys.code(down, ev.code, m.ch, m.tx, m.im);
        }
        if (!ev.code) return; // another alphabet's letter: typed as it is
    }
    this._injectEv(ev);
  }

  // A trackpad gesture from the other computer, done the Mac way. Pinches and
  // system swipes become real macOS gesture events (Gesture.swift), so macOS itself zooms and
  // moves Spaces / Mission Control with the fingers. One-off gestures (from a PC), and everything
  // when MACSHARE_GESTURE_KEYS=1, use Mac keys (no Ctrl/Cmd swap) and Mission Control's own app.
  // macOS 27 ignores the synthetic system swipes, so there they go the keys way too (#529).
  _onGesture(m) {
    if (this.mode !== 'driven' || this.cfg.gestures === false || typeof m.g !== 'string') return;
    const native = !process.env.MACSHARE_GESTURE_KEYS;
    const num = (v) => (Number.isFinite(v) ? v : 0);
    const PH = ['begin', 'change', 'end', 'cancel'];
    if (native && m.g === 'dock' && GM.nativeDockSwipes()) {
      const motion = [1, 2, 3, 4].includes(m.motion) ? (m.motion === 4 ? 3 : m.motion) : 0;
      if (!motion) return;
      this.helper.send('gesture', { kind: 'dock', motion, v: num(m.v), exit: num(m.exit), phase: PH.includes(m.phase) ? m.phase : 'change' });
      return;
    }
    if (native && m.g === 'zoom') {
      // A pinch from a PC may come without phases: begin it, and end it when the steps stop.
      if (!this.pinching || m.phase === 'begin') {
        this.pinching = true;
        this.helper.send('gesture', { kind: 'zoom', v: 0, phase: 'begin' });
      }
      if (m.phase !== 'begin') this.helper.send('gesture', { kind: 'zoom', v: num(m.v), phase: 'change' });
      clearTimeout(this.pinchTimer);
      const end = () => {
        this.pinching = false;
        this.helper.send('gesture', { kind: 'zoom', v: 0, phase: 'end' });
      };
      if (m.phase === 'end') end();
      else this.pinchTimer = setTimeout(end, 250);
      return;
    }
    if (m.g === 'dock') { // keys mode: only the meaning, at the end
      if (m.phase !== 'end' || typeof m.mean !== 'string') return;
      return this._onGesture({ g: m.mean });
    }
    const combo = (...codes) => {
      for (const code of codes) this.helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
      for (const code of codes.slice().reverse()) this.helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
    };
    const mc = (arg) => GM.missionControl(arg);
    switch (m.g) {
      case 'zoom': { // pinch: ⌘+ / ⌘− for every 0.15 of magnification
        if (m.phase === 'begin') this.zoomAcc = 0;
        this.zoomAcc = (this.zoomAcc || 0) + (Number.isFinite(m.v) ? m.v : 0);
        while (this.zoomAcc >= 0.15) { combo('MetaLeft', 'Equal'); this.zoomAcc -= 0.15; }
        while (this.zoomAcc <= -0.15) { combo('MetaLeft', 'Minus'); this.zoomAcc += 0.15; }
        break;
      }
      case 'smartZoom': combo('MetaLeft', 'Digit0'); break;
      case 'back': combo('MetaLeft', 'BracketLeft'); break;
      case 'forward': combo('MetaLeft', 'BracketRight'); break;
      case 'overview': mc(); break;
      case 'appWindows': mc('2'); break;
      case 'desktop': mc('1'); break;
      case 'spaceLeft': combo('ControlLeft', 'ArrowLeft'); break;
      case 'spaceRight': combo('ControlLeft', 'ArrowRight'); break;
      case 'launcher': { // Apps (macOS 26+), else Launchpad, else Spotlight
        const open = (app, next) => require('child_process').execFile('/usr/bin/open', ['-a', app], (err) => err && next());
        open('Apps', () => open('Launchpad', () => combo('MetaLeft', 'Space')));
        break;
      }
      default: break; // rotate: no Mac-wide meaning
    }
  }

  // Rows 8c: send the input home to the PC (return edge or hotkey). `drag` (the helper's return):
  // the PC's button still held in a file drag, which carries on there — its own drag from it comes
  // back (`back`), or a Finder drag here ended at the edge and its files follow (`paths`).
  _sendHome(offset, message, drag) {
    if (this.mode !== 'driven') return;
    const msg = { t: P.T.KVM_HOME, route: this.peerRoute };
    if (typeof offset === 'number' && !this.portalReturn) msg.offset = this.map.toPeer(offset);
    let plan = null;
    if (drag && this.drop.dragIn.dragging) msg.drag = { back: this.drop.dragIn.cur.id }; // not dropped yet: the PC's button still holds it
    else if (drag && Array.isArray(drag.paths) && this.fileSend.dragOn && this.fileSend.peerDrag) {
      plan = this.fileSend.planDrag(drag.paths.filter((p) => typeof p === 'string'));
      if (plan) msg.drag = { count: plan.items.length };
    }
    this.server.sendToClient(msg);
    this.caps.handOver((c) => this.server.sendToClient(c), true); // our Caps Lock, home
    if (plan) { // after kvm.home: drag.start, then the files
      const id = this.fileSend.startDrag(plan);
      if (this.onFlick && typeof offset === 'number') this.onFlick({ side: this.cfg.pcSide, at: offset, toAt: this.map.toPeer(offset), paths: drag.paths });
      console.log(`[drag] back ${id}: ${plan.items.length} item(s), ${plan.files} file(s), ${plan.bytes} bytes`);
    }
    this._drivenHome(message);
  }

  // The drag from the PC started here (or never will): the moves held meanwhile go on.
  _flushHeldMove() {
    const h = this.heldMove;
    this.heldMove = null;
    this.laneIn.hold(false);
    if (h && this.mode === 'driven') this._injectEv({ t: P.T.K_MOVE, dx: h.dx, dy: h.dy });
  }

  // Rows 8b / 9b: stop being driven.
  _drivenHome(message) {
    if (this.mode !== 'driven') return;
    this.heldMove = null;
    this.wheel = null;
    this.drop.cancelDrag();
    this.drop.dragIn.cancel(); // before releaseAll: the held button must not drop the files
    this.helper.send('releaseAll');
    this.helper.send('armReturn', { on: false });
    this._setMode('home', message);
    this.clipboard.sendIfChanged('switch');
  }

  // Menu bar "Bring Mouse and Keyboard Back".
  // The keyboard and mouse straight to the other device (ctx.control.kvm.to), as Multi-device's jump.
  jumpTo(id, to) {
    if (id === 'self') { this.home(); return true; }
    const s = this.server.current;
    if (!s || String(s.deviceId) !== id || this.locked || !this.cfg.mouse) return false;
    if (this.mode === 'driving') return true;
    if (!this._canDrive()) return false;
    const at = to ? this.map.peerPortalVersion === PORTAL_VERSION && Portals.landing(this.map.theirs, to) : { side: P.opposite(this.cfg.pcSide), offset: 0.5 };
    if (!at) return false;
    this.helper.send('capture', { on: true, mouse: true, keyboard: !!this.cfg.keyboard });
    this._take({ mouse: true, where: at });
    return true;
  }

  home() {
    if (this.mode === 'driving') this.goHome('');
    else if (this.mode === 'driven') this._sendHome(undefined, '');
  }

  // App quitting: give everything back.
  shutdown() {
    if (this.mode === 'driving') this.goHome('');
    else if (this.mode === 'driven') this._sendHome(undefined, '');
  }
}

module.exports = { Kvm };
