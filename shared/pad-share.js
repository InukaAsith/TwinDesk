// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Controller sharing (Camera and controllers): a controller plugged into one computer plays on another, as a
// real Xbox 360 or DualShock 4 controller there, through the driver Real gamepad uses (windows/gamepad.js,
// linux/gamepad.js). A Mac has no such driver: it only sends.
// The sender reads its controller in any open TwinDesk window (the Gamepad API, shared/pad-read.js) and main
// sends the states on; nothing runs while nothing is shared. Each state goes on the session and, when it is up,
// on the input lane too (UDP, shared/inputlane.js PAD): numbered, the receiver keeps the newest copy, so a lost
// packet on Wi-Fi never holds a stick back.
//   pad.state {n, b, lx, ly, rx, ry, lt, rt} → the receiver (buttons as remote.pad: A B X Y LB RB Back Start L3 R3
//                                           Up Down Left Right, bits 0..13; sticks -1..1 with y down; triggers 0..1)
//   pad.off   {}                           → the receiver: unplug now
// settings.pads = { to: device id or '' (where this computer's controller plays), receive: bool, kind: 'xbox' | 'ds4' }
//
//   const p = new PadShare({ send(id, msg), on(type, fn(msg, from)), connected(id), lane?(id) → InputLane, getSettings, save, loadPad?, onChange })
//   p.fromWindow(state)   a state read in a window; p.set({to?, receive?, kind?}); p.view(); p.stop()
'use strict';

const { padBytes } = require('./phone-remote.js');

const T = { STATE: 'pad.state', OFF: 'pad.off' };
const IDLE_MS = 30000; // no state this long: the controller is unplugged there
const MIN_GAP_MS = 8; // at most 125 states a second

function clean(v) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    to: typeof o.to === 'string' ? o.to.slice(0, 80) : '',
    receive: o.receive === true,
    kind: o.kind === 'ds4' ? 'ds4' : 'xbox',
  };
}

class PadShare {
  constructor(o) {
    Object.assign(this, { onChange: () => {}, loadPad: null, save: () => {}, lane: () => null }, o);
    this.n = 0; // our states' number
    this.lastN = new Map(); // sender → the newest number applied
    this.heard = new WeakSet(); // lanes whose PAD we listen to
    this.driver = null;
    this.proc = null;
    this.busy = '';
    this.message = '';
    this.from = ''; // who plays here now
    this.sentAt = 0;
    this.lastKey = '';
    this.idle = null;
    this.on(T.STATE, (m, from) => this._heard(m, from));
    this.on(T.OFF, (m, from) => { if (from === this.from) this._unplug(); });
  }

  get cfg() {
    const s = this.getSettings();
    const c = clean(s.pads);
    if (JSON.stringify(c) !== JSON.stringify(s.pads)) s.pads = c;
    return s.pads;
  }

  set(p) {
    const c = this.cfg;
    const before = c.to;
    if ('to' in p) c.to = clean({ to: p.to }).to;
    if ('receive' in p) c.receive = p.receive === true;
    if ('kind' in p) c.kind = p.kind === 'ds4' ? 'ds4' : 'xbox';
    this.save();
    if (before && before !== c.to) this.send(before, { t: T.OFF });
    if (!c.receive) this._unplug();
    if ('kind' in p && this.proc) this._unplug(); // plugged in again as the other one on the next state
    this.onChange();
  }

  // ---- sending ----
  fromWindow(st) {
    const to = this.cfg.to;
    if (!to || !st || typeof st !== 'object' || !this.connected(to)) return;
    const msg = { t: T.STATE, b: (Number(st.b) >>> 0) & 0x3fff, lx: +st.lx || 0, ly: +st.ly || 0, rx: +st.rx || 0, ry: +st.ry || 0, lt: +st.lt || 0, rt: +st.rt || 0 };
    const key = JSON.stringify(msg);
    const now = Date.now();
    if (key === this.lastKey && now - this.sentAt < 1000) return; // unchanged: once a second keeps it plugged in
    if (now - this.sentAt < MIN_GAP_MS && key !== this.lastKey && msg.b === JSON.parse(this.lastKey || '{"b":-1}').b) return; // sticks only: thinned
    this.lastKey = key;
    this.sentAt = now;
    msg.n = ++this.n;
    const lane = this.lane(to);
    if (lane && lane.sendPad) lane.sendPad(msg.n, padBytes(msg)); // the fast copy
    this.send(to, msg); // the sure one
  }

  // ---- receiving ----
  _listen(from) {
    const lane = this.lane(from);
    if (!lane || !lane.on || this.heard.has(lane)) return;
    this.heard.add(lane);
    lane.on('pad', (n, bytes) => this._apply(from, n, bytes));
  }

  // The newest copy only: one that comes after a newer one (the other path was faster) is dropped. A number far
  // below the newest is the sender starting again.
  _fresh(from, n) {
    if (!Number.isInteger(n)) return true; // an older sender: no number
    const last = this.lastN.get(from) || 0;
    if (n <= last && last - n < 10000) return false;
    this.lastN.set(from, n);
    return true;
  }

  async _heard(m, from) {
    this._listen(from);
    return this._apply(from, m.n, padBytes(m));
  }

  async _apply(from, n, bytes) {
    if (!this.cfg.receive || !this.loadPad) return;
    if (this.from && this.from !== from && this.proc) return; // one controller at a time: the first one keeps it
    this.from = from;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this._unplug(), IDLE_MS);
    if (!this._fresh(from, n)) return;
    if (!this.proc) await this._plug();
    if (this.proc) this.proc.stdin.write(bytes);
  }

  async _plug() {
    if (this.busy || this.proc) return;
    try {
      if (!this.driver) this.driver = this.loadPad();
      this.busy = 'Checking…';
      this.onChange();
      const c = await this.driver.check();
      if (!c.supported) throw new Error(c.message || 'Not on this computer');
      if (!c.installed) { this.busy = 'Installing…'; this.onChange(); await this.driver.install(); }
      this.busy = '';
      this.message = '';
      if (!this.cfg.receive) return;
      const p = this.driver.feed(() => { if (this.proc === p) { this.proc = null; this.onChange(); } }, this.cfg.kind);
      this.proc = p;
    } catch (e) {
      this.busy = '';
      this.message = e.message || String(e);
      this.cfg.receive = false; // not installed: off again, and why
      this.save();
    }
    this.onChange();
  }

  _unplug() {
    clearTimeout(this.idle);
    const p = this.proc;
    this.proc = null;
    this.from = '';
    this.lastN.clear();
    if (p) { try { p.stdin.write(padBytes({})); p.stdin.end(); } catch (_) { /* gone */ } }
    this.onChange();
  }

  stop() { if (this.cfg.to) this.send(this.cfg.to, { t: T.OFF }); this._unplug(); }

  view() {
    const c = this.cfg;
    return { to: c.to, receive: c.receive, kind: c.kind, canReceive: !!this.loadPad, busy: this.busy, message: this.message, playing: this.proc ? this.from : '' };
  }
}

module.exports = { PadShare, T, clean };
