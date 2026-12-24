// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// `in.*` from a Mac window that shows something of this PC (the screen: an app
// window), injected by the helper. Only while KVM is at home and "Let the Mac control it" is on;
// keys go through P.mapKeyFromOtherPlatform when Ctrl/Cmd swapping is on.
const P = require('../shared/protocol.js');

const T = P.T;
const POINTER = new Set([T.IN_MOVE, T.IN_DOWN, T.IN_UP]);

class RemoteInput {
  // opts: link (peer.js), helper, settings (shared), inputAllowed() (KVM at home)
  constructor(opts) {
    Object.assign(this, opts);
    this.keyCodes = new Map(); // keys down from the viewer: its code → the code pressed here
    this.held = false; // keys/buttons may be held down by the Mac
  }

  get allowed() {
    return this.settings.pcScreen.input && this.inputAllowed();
  }

  // move(x, y): put the pointer at x,y normalized over what the Mac sees (helper command).
  // before(): called before a button/key goes down (e.g. raise the app window).
  // pen(x, y, state): a phone's stylus at x,y normalized, its P.penOf state (the helper's `pen`);
  // without it, the stylus is a mouse.
  // force: a window moved there with Move windows (shared/movewin.js), whose copy takes input even
  // while this computer drives the other one (it is the only place that window is used).
  // touch(list): in.tc's fingers [[id, x, y], …] normalized (P.touchesOf), [] = all lifted; without
  // it (an app window) touch is ignored (the viewer only sends it where screen.state says touch).
  handle(m, move, before, pen, force, touch) {
    if (!force && !this.allowed) return;
    if (force) this.forced = true;
    const ev = (e) => this.helper.send('inject', { ev: e });
    if (m.t === T.IN_TOUCH) {
      const list = touch && P.touchesOf(m.p);
      if (!list) return;
      if (list.length && !this.touching && before) before();
      this.touching = list.length > 0;
      touch(list);
      this.held = true;
      return;
    }
    if (POINTER.has(m.t)) {
      const x = Number(m.x), y = Number(m.y);
      const st = pen && P.penOf(m.pen);
      if (st) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (m.t === T.IN_DOWN && before) before();
        if (m.t === T.IN_MOVE) for (const q of P.penPoints(m.pts, st)) pen(q.x, q.y, q.pen); // the stroke's samples before this one
        pen(Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)), st);
        if (m.t === T.IN_DOWN) this.held = true;
        return;
      }
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (m.t === T.IN_DOWN && before) before();
        move(Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)));
      }
      if (m.t !== T.IN_MOVE && Number.isInteger(m.b)) {
        ev({ t: m.t === T.IN_DOWN ? T.K_DOWN : T.K_UP, b: m.b });
        this.held = true;
      }
    } else if (m.t === T.IN_WHEEL) {
      ev({ t: T.K_WHEEL, dx: Number(m.dx) || 0, dy: Number(m.dy) || 0, mode: 'pixel' });
    } else if (typeof m.code === 'string') {
      if (m.t === T.IN_KEY_DOWN && before) before();
      if (m.t === T.IN_KEY_DOWN && Number.isInteger(m.mods)) this._settleMods(m.mods, m.code, ev);
      const code = this.keyCodes.get(m.code) || (this.settings.keys.swapCtrlCmd && P.keySwapNeeded(P.OS.LINUX, this.link.peerOs) ? P.mapKeyFromOtherPlatform(m.code) : m.code);
      if (m.t === T.IN_KEY_DOWN) this.keyCodes.set(m.code, code);
      else this.keyCodes.delete(m.code);
      ev({ t: m.t === T.IN_KEY_DOWN ? T.K_KEY_DOWN : T.K_KEY_UP, code });
      this.held = true;
    }
  }

  // in.kd's mods (1 Shift, 2 Control, 4 Option/Alt, 8 Command/Meta): the modifiers down on the viewer. One
  // held here that isn't down there lost its key-up on the way: let go (windows/remote-input.js). A stuck
  // Shift made digits symbols and Enter Shift+Enter.
  _settleMods(mods, pressing, ev) {
    for (const [there, code] of [...this.keyCodes]) {
      const bit = RemoteInput.MOD_BIT[there.replace(/(Left|Right)$/, '')];
      if (!bit || there === pressing || (mods & bit)) continue;
      this.keyCodes.delete(there);
      ev({ t: T.K_KEY_UP, code });
    }
  }

  // Let go of anything the Mac still holds (a session ended, input switched off).
  release() {
    this.keyCodes.clear();
    if (!this.held) return;
    this.held = false;
    if (this.inputAllowed() || this.forced) this.helper.send('releaseAll');
    this.forced = false;
  }
}

// The helper's `touch` command: in.tc's fingers at the helper's pixels (at(x, y) → {x, y}), as
// "id,x,y;id,x,y" (the helpers' JSON readers take no arrays).
// multi: real touch with several screens too (pcScreen.multitouch, linux-helper touch.c)
RemoteInput.touchCmd = (list, at, multi) => ({ ...(multi ? { multi: true } : {}), p: list.map(([i, x, y]) => { const a = at(x, y); return `${i},${a.x},${a.y}`; }).join(';') });

RemoteInput.MOD_BIT = { Shift: 1, Control: 2, Alt: 4, Meta: 8 };

RemoteInput.TYPES = [T.IN_TOUCH, T.IN_MOVE, T.IN_DOWN, T.IN_UP, T.IN_WHEEL, T.IN_KEY_DOWN, T.IN_KEY_UP];
module.exports = RemoteInput;
