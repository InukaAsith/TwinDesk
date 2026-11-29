// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The shared mouse and keyboard on an iPhone or iPad on this Mac's cable (iOS 27: ../iosusb.js and
// ios-control's helper). The device is attached to the mesh here (shared/mesh.js setAttached, main.js):
// every device can place it in the layout, and this Mac drives it, for itself (Kvm's local, as a phone
// bridge) or for a computer that drives this Mac (kvm.js's relay, kvm.take with `via`).
//
// Kvm's local interface, as mesh/phones.js: drives(id), drivable(id), handle(msg, id), and `reply`
// (msg, id), set by kvm.attachLocal, for kvm.accept / kvm.refuse / kvm.home.
//
// The pointer is a finger that isn't down: it moves over the screen (its place in 0…1 of the
// picture, which the helper's touch screen takes as it is) and touches where the left button goes
// down; held, it drags. The middle button is the home button, the wheel scrolls (a short drag), keys
// are a HID keyboard (the device's own layout). Back over the edge it came in by, after a little push:
// kvm.home with where along the edge. iOS draws no pointer of its own for this: 'pointer' ({udid, on,
// x, y}) lets a window showing the device draw it (main.js).
//
// One input session per device: the helper's tunnel and the screen stream that lets the device take
// input. The device's window has one when it's open (borrow), else this opens its own, in the
// background, when the pointer comes and closes it a while after it left (the device shows it's being
// viewed and doesn't lock while one is open).
'use strict';

const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { IosUsbScreen } = require('../iosusb.js');
const { ACTION } = require('../scrcpy');
const { ANDROID } = require('../android-keys.js'); // IosUsbScreen#tap takes Android's keycodes for its buttons

const T = P.T;
const SIDES = ['left', 'right', 'top', 'bottom'];
const IDLE_MS = 30000; // our own session, unused this long after the pointer left: closed

class AttachedIos extends EventEmitter {
  // getSettings(): the settings (kvm.speed, kvm.reverseScroll, kvm.resistancePx); borrow(udid): an open
  // IosUsbScreen that controls that device (its window's), or null.
  constructor({ getSettings, borrow = () => null } = {}) {
    super();
    this.getSettings = getSettings || (() => ({ kvm: {} }));
    this.borrow = borrow;
    this.devices = new Map(); // mesh id -> { udid, name }
    this.own = new Map(); // udid -> IosUsbScreen of ours
    this.idle = new Map(); // udid -> timer
    this.kvm = null; // { id, udid, route, x, y, side, push, down, mouse }: while the pointer is on one
    this.reply = null;
  }

  // list: [{id (mesh id), udid, name}] attached now. One that left: its pointer goes home, its session closes.
  set(list) {
    const next = new Map((list || []).map((d) => [d.id, { udid: d.udid, name: d.name }]));
    if (this.kvm && !next.has(this.kvm.id)) this._end(true);
    for (const [udid, s] of this.own) if (![...next.values()].some((d) => d.udid === udid)) { s.stop(); this.own.delete(udid); }
    this.devices = next;
  }

  attached(id) {
    return !!id && this.devices.has(id);
  }

  drives(id) {
    return this.attached(id);
  }

  drivable(id) {
    return this.attached(id);
  }

  // Another computer watches it (shared/ios-relay.js): its session, started, kept while watched.
  use(udid) {
    this.watched = this.watched || new Map();
    this.watched.set(udid, (this.watched.get(udid) || 0) + 1);
    return this._session(udid);
  }

  // The session there is now for a device already watched (its own one ended): not counted again.
  current(udid) {
    return this._session(udid);
  }

  unuse(udid) {
    const n = ((this.watched && this.watched.get(udid)) || 1) - 1;
    if (n > 0) return void this.watched.set(udid, n);
    if (this.watched) this.watched.delete(udid);
    if (!(this.kvm && this.kvm.udid === udid)) this._idle(udid);
  }

  // The device's window opens (one screen stream per device): our own session gives way.
  release(udid) {
    const s = this.own.get(udid);
    if (!s) return;
    this.own.delete(udid);
    clearTimeout(this.idle.get(udid));
    s.stop();
  }

  _session(udid) {
    const b = this.borrow(udid);
    if (b && !b.closed) return b; // the window's, even while it starts (input waits for it): never a second stream
    clearTimeout(this.idle.get(udid));
    let s = this.own.get(udid);
    if (s && !s.closed) return s;
    s = new IosUsbScreen({ id: udid, control: true });
    this.own.set(udid, s);
    s.on('closed', () => { if (this.own.get(udid) === s) this.own.delete(udid); });
    s.start().then(() => { if (!s.controlled) s.stop(); }, (e) => console.log(`[ios] ${udid}: ${e.message}`));
    return s;
  }

  _idle(udid) {
    clearTimeout(this.idle.get(udid));
    if (!this.own.has(udid) || (this.watched && this.watched.get(udid))) return; // watched from another computer: kept
    const t = setTimeout(() => this.release(udid), IDLE_MS);
    if (t.unref) t.unref();
    this.idle.set(udid, t);
  }

  _toKvm(msg, id) {
    if (this.reply) this.reply(msg, id);
  }

  handle(m, id) {
    if (!m) return;
    if (m.t === T.KVM_TAKE) return this._take(m, id);
    const k = this.kvm;
    if (!k || k.id !== id) return;
    switch (m.t) {
      case T.KVM_RELEASE: return this._end(false);
      case T.K_MOVE: return this._move(m);
      case T.K_DOWN: case T.K_UP: return this._button(m);
      case T.K_WHEEL: return this._wheel(m);
      case T.K_KEY_DOWN: case T.K_KEY_UP:
        if (typeof m.code === 'string') this._s().keyCode(m.code, m.t === T.K_KEY_DOWN);
        return;
      case T.KVM_LOCK: k.locked = m.on === true; return;
      default: return;
    }
  }

  _s() {
    return this._session(this.kvm.udid);
  }

  _take(m, id) {
    const dev = this.devices.get(id);
    if (!dev) return setImmediate(() => this._toKvm({ t: T.KVM_REFUSE, route: m.route, why: P.REFUSE.NOT_ALLOWED }, id));
    if (this.kvm && this.kvm.id !== id) this._end(false);
    const off = Math.max(0, Math.min(1, Number(m.offset) || 0.5));
    const side = SIDES.includes(m.side) ? m.side : 'left';
    const x = side === 'left' ? 0 : side === 'right' ? 1 : off;
    const y = side === 'top' ? 0 : side === 'bottom' ? 1 : off;
    this.kvm = { id, udid: dev.udid, route: m.route, x, y, side, push: 0, down: false, mouse: m.mouse !== false, locked: false };
    this._session(dev.udid);
    // After Kvm's _take returns: it starts its "no answer" timer right after sending kvm.take.
    setImmediate(() => this._toKvm({ t: T.KVM_ACCEPT, route: m.route }, id));
    this._pointer();
  }

  // The screen in points, for the pointer's speed: the picture's pixels over the usual scale.
  _points() {
    const s = this._s();
    const z = s && s.size;
    if (!z) return { w: 390, h: 844 };
    const short = Math.min(z.width, z.height);
    const phone = Math.max(z.width, z.height) / short > 1.7; // an iPad is about 4:3
    const scale = phone && short >= 1000 ? 3 : 2; // an SE or an 11 at 2x, the rest of the iPhones at 3x, iPads at 2x
    return { w: z.width / scale, h: z.height / scale };
  }

  _move(m) {
    const k = this.kvm;
    if (!k.mouse) return;
    const cfg = this.getSettings().kvm || {};
    const pt = this._points();
    const speed = cfg.speed || 1;
    const dx = ((Number(m.dx) || 0) * speed) / pt.w;
    const dy = ((Number(m.dy) || 0) * speed) / pt.h;
    // Back over the edge it came in by, after a little push (the resistance), when no finger is down.
    const back = { left: [dx, k.x <= 0, -1], right: [dx, k.x >= 1, 1], top: [dy, k.y <= 0, -1], bottom: [dy, k.y >= 1, 1] }[k.side];
    if (back && back[1] && Math.sign(back[0]) === back[2] && !k.down) {
      k.push += Math.abs(back[0]) * (k.side === 'left' || k.side === 'right' ? pt.w : pt.h);
      if (k.push > Math.max(8, (cfg.resistancePx ?? P.RESISTANCE_PX) / 3) && !k.locked) return this._goHome();
    } else k.push = 0;
    k.x = Math.max(0, Math.min(1, k.x + dx));
    k.y = Math.max(0, Math.min(1, k.y + dy));
    if (k.down) this._s().touch(ACTION.MOVE, -1, k.x, k.y, 1, 1);
    this._pointer();
  }

  _button(m) {
    const k = this.kvm;
    const down = m.t === T.K_DOWN;
    const b = Number(m.b) | 0;
    if (b === P.BUTTON.MIDDLE) return void (down && this._s().tap(ANDROID.HOME)); // home
    if (b !== P.BUTTON.LEFT) return;
    if (down === k.down) return;
    k.down = down;
    this._s().touch(down ? ACTION.DOWN : ACTION.UP, -1, k.x, k.y, 1, 1);
    this._pointer();
  }

  _wheel(m) {
    const k = this.kvm;
    if (k.down) return;
    const line = m.mode === 'line';
    const rev = (this.getSettings().kvm || {}).reverseScroll ? -1 : 1;
    const hs = (-(Number(m.dx) || 0) / (line ? 1 : 40)) * rev;
    const vs = (-(Number(m.dy) || 0) / (line ? 1 : 40)) * rev;
    if (hs || vs) this._s().scroll(k.x, k.y, 1, 1, hs, vs);
  }

  _goHome() {
    const k = this.kvm;
    const offset = k.side === 'left' || k.side === 'right' ? k.y : k.x;
    const { route, id } = k;
    this._end(false);
    this._toKvm({ t: T.KVM_HOME, route, offset }, id);
  }

  // The pointer leaves: a finger still down lifts, held keys go up, our session idles.
  _end(tellKvm) {
    const k = this.kvm;
    if (!k) return;
    this.kvm = null;
    const s = this.borrow(k.udid) || this.own.get(k.udid);
    if (s && !s.closed) {
      if (k.down) s.touch(ACTION.UP, -1, k.x, k.y, 1, 1);
      for (const code of ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']) s.keyCode(code, false);
    }
    this.emit('pointer', { udid: k.udid, on: false });
    this._idle(k.udid);
    if (tellKvm) this._toKvm({ t: T.KVM_HOME, route: k.route }, k.id);
  }

  _pointer() {
    const k = this.kvm;
    if (k) this.emit('pointer', { udid: k.udid, on: true, x: k.x, y: k.y, down: k.down });
  }
}

module.exports = { AttachedIos };
