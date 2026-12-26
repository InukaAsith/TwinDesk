// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.input (docs/plugins.md): the pointer and the keyboard of this computer, on the native helper's own commands (moveTo, inject,
// type). Nothing is sent before the person at this computer allows it: h.guard (shared/plugin-host.js) asks, remembers and
// refuses. Loaded once a plugin that asked for `input` starts.
//
// Never on TwinDesk itself: with a yes for one click, a plugin could press Always allow in its own question, or change its
// permission in the Plugins window. So nothing is sent while a question is open or one of TwinDesk's windows has the focus,
// nor to a point where one of them is. Looked at again before each event, as is whether it's still allowed.
//
// Points are the desktop's (Electron's DIPs); on Windows the helper works in physical pixels.
'use strict';

const BUTTONS = { left: 0, right: 1, middle: 2 }; // the helpers' k.md numbers
const CODE = /^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|(?:Control|Shift|Alt|Meta)(?:Left|Right)|Enter|Escape|Tab|Backspace|Delete|Insert|Space|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|CapsLock|PrintScreen|ContextMenu|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash)$/;
// What people write ("Ctrl+S", "win", "enter") as key codes.
const NAMES = {
  ctrl: 'ControlLeft', control: 'ControlLeft', shift: 'ShiftLeft', alt: 'AltLeft', option: 'AltLeft',
  win: 'MetaLeft', windows: 'MetaLeft', meta: 'MetaLeft', cmd: 'MetaLeft', command: 'MetaLeft', super: 'MetaLeft',
  enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace',
  delete: 'Delete', del: 'Delete', insert: 'Insert', space: 'Space', home: 'Home', end: 'End',
  pageup: 'PageUp', pagedown: 'PageDown', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
};
const MAX_KEYS = 6;
const MAX_TEXT = 20000;
const TYPE_GAP_MS = 12; // one character at a time: some apps mix up those that come in one burst (Windows 11's Notepad)
const HANDS_MS = 1500; // our own input this recent may be what the idle time saw
const HANDS_OFF_MS = 10e3; // after a yes: the click on it was the person's own input, and TwinDesk may be in front still
const MAX_WAITING = 8;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const inside = (p, r) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
const obj = (v) => (v && typeof v === 'object' ? v : {});
const points = (...v) => { if (!v.every(Number.isFinite)) throw new Error('x and y: numbers, in the desktop’s points'); };
const isWayland = () => process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY);

// "Ctrl+Shift+S" or ['ControlLeft', 'KeyS'] → codes; null when one isn't a key.
function codesOf(v) {
  const parts = Array.isArray(v) ? v : String(v || '').split('+');
  if (!parts.length || parts.length > MAX_KEYS) return null;
  const out = parts.map((raw) => {
    const p = String(raw).trim(), low = p.toLowerCase();
    if (CODE.test(p)) return p;
    if (Object.hasOwn(NAMES, low)) return NAMES[low];
    if (/^[a-z]$/.test(low)) return 'Key' + p.toUpperCase();
    if (/^[0-9]$/.test(p)) return 'Digit' + p;
    return CODE.test(p.toUpperCase()) ? p.toUpperCase() : null; // f5
  });
  return out.includes(null) ? null : out;
}

// TwinDesk's own windows, as Electron has them. windows(): shared/plugin-windows.js.
function ownWindows(el, windows, wayland = isWayland) {
  // On Wayland an app isn't told where its windows are, unless it runs through XWayland.
  const blind = () => wayland() && el.app.commandLine.getSwitchValue('ozone-platform') !== 'x11';
  return {
    asking: () => windows().asks.length > 0,
    focused: () => !!el.BrowserWindow.getFocusedWindow(),
    // null: some are there, and where isn't known. One that never takes the focus (an edge's glow, a notice) can't be used, and
    // the plugins' own windows hold nothing of TwinDesk's.
    places: () => {
      const list = el.BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed() && x.isVisible() && !x.isMinimized() && x.isFocusable() && !windows().all.has(x.webContents.id));
      return list.length && blind() ? null : list.map((x) => x.getBounds());
    },
  };
}

class PluginInput {
  // S: PluginServices (el, system, d: its deps' helper and kvm). own, idle, wayland and handsOff: for the tests.
  constructor(S, { own, idle, wayland = isWayland, handsOff = HANDS_OFF_MS } = {}) {
    this.S = S;
    this.own = own || ownWindows(S.el, S.windows, wayland);
    this.idle = idle || (() => S.el.powerMonitor.getSystemIdleTime()); // whole seconds, our own input counts too
    this.wayland = wayland;
    this.handsOff = handsOff;
    this.sentAt = 0;
    this.last = Promise.resolve();
    this.waiting = 0;
  }

  can() {
    const pointer = this.S.system !== 'mac'; // the Mac's helper doesn't put the pointer at a place yet
    return { pointer, keys: true, type: !this.wayland(), why: this.why() || (this.hands() ? 'Someone is using this computer now' : '') };
  }

  // '' or why nothing can be sent. While another computer's mouse and keyboard are used here it can: that's the same person.
  // Not while this one drives another, or passes its input on to a phone: it could end up there.
  why() {
    const { helper, kvm } = this.S.d;
    if (!helper) return 'TwinDesk’s helper isn’t running';
    return !kvm || !kvm.mode || kvm.mode === 'home' || (kvm.mode === 'driven' && !kvm.sub) ? '' : 'This mouse and keyboard are in use on another device: not now';
  }

  // Someone used a mouse or keyboard in the last second, and it wasn't us.
  hands() {
    try { return this.idle() === 0 && Date.now() - this.sentAt > HANDS_MS; } catch (_) { return false; }
  }

  // Throws when the next event would reach TwinDesk. at: where the pointer goes, or is; null for the keyboard.
  _clear(at) {
    if (this.own.asking()) throw new Error('A question of TwinDesk’s is open: not now');
    if (this.own.focused()) throw new Error('TwinDesk’s own window is in front: plugins can’t use it');
    if (!at) return;
    const places = this.own.places();
    if (!places) throw new Error('A window of TwinDesk’s is open, and Wayland doesn’t say where: close it first');
    if (places.some((r) => inside(at, r))) throw new Error('TwinDesk’s own window is there: plugins can’t use it');
  }

  // What one action sends with. Everything is looked at again before each event; letGo() lets go of what it left held.
  _hand(pass) {
    const { S } = this;
    const held = new Map(); // key or button → what lets go of it
    let pointer = null; // where it put the pointer
    const send = (at, cmd, args) => {
      pass.check();
      const why = this.why();
      if (why) throw new Error(why);
      if (this.hands()) throw new Error('Someone is using this computer: not now');
      this._clear(at);
      this.sentAt = Date.now();
      S.d.helper.send(cmd, args);
    };
    const here = () => pointer || S.el.screen.getCursorScreenPoint();
    return {
      move(x, y) {
        const p = S.system === 'win' ? S.el.screen.dipToScreenPoint({ x, y }) : { x, y };
        send({ x, y }, 'moveTo', { x: Math.round(p.x), y: Math.round(p.y) });
        pointer = { x, y };
      },
      button(b, down) {
        send(here(), 'inject', { ev: { t: down ? 'k.md' : 'k.mu', b } });
        if (down) held.set(b, { t: 'k.mu', b }); else held.delete(b);
      },
      key(code, down) {
        send(null, 'inject', { ev: { t: down ? 'k.kd' : 'k.ku', code } });
        if (down) held.set(code, { t: 'k.ku', code }); else held.delete(code);
      },
      wheel: (dx, dy) => send(here(), 'inject', { ev: { t: 'k.wh', dx, dy, mode: 'line' } }),
      text: (text) => send(null, 'type', { text }),
      letGo() { if (S.d.helper) for (const ev of [...held.values()].reverse()) S.d.helper.send('inject', { ev }); held.clear(); },
    };
  }

  // One action at a time, whoever asks.
  _next(fn) {
    if (this.waiting >= MAX_WAITING) return Promise.reject(new Error('Too many actions at once'));
    this.waiting += 1;
    const p = this.last.then(fn);
    this.last = p.catch(() => {}).then(() => { this.waiting -= 1; });
    return p;
  }

  // After a yes: until the person's hands are off and TwinDesk isn't in front, for a moment, as no window has the focus
  // between the question's end and the window before it.
  async _settled(pass) {
    const end = Date.now() + this.handsOff;
    for (let calm = 0; calm < 3 && Date.now() < end;) {
      await wait(100);
      pass.check();
      calm = this.hands() || this.own.asking() || this.own.focused() ? 0 : calm + 1;
    }
  }

  async _do(h, why, need, act) {
    // What can't be done isn't worth a question.
    const can = this.can();
    if (need && !can[need]) throw new Error(need === 'type' ? 'Wayland: no typing of text, press keys instead' : 'The pointer can’t be moved on a Mac yet');
    const not = this.why();
    if (not) throw new Error(not);
    const pass = await h.guard('input', { why });
    return this._next(async () => {
      if (pass.asked) await this._settled(pass);
      const hand = this._hand(pass);
      try { await act(hand); } finally { hand.letGo(); }
      pass.used();
    });
  }

  api(h) {
    const button = (v) => (Object.hasOwn(BUTTONS, v) ? BUTTONS[v] : 0);
    const lines = (v) => Math.max(-100, Math.min(100, Number(v) || 0));
    const press = (hand, code) => { hand.key(code, true); hand.key(code, false); };
    return {
      can: () => this.can(),
      allowed: () => h.allowed('input'),
      onAllowed: (fn) => h.onAllowed('input', fn),
      move: async (x, y, o) => { points(x, y); return this._do(h, obj(o).why, 'pointer', (hand) => hand.move(x, y)); },
      click: async (x, y, o) => {
        points(x, y);
        const b = button(obj(o).button), count = Math.max(1, Math.min(3, Math.round(Number(obj(o).count)) || 1));
        return this._do(h, obj(o).why, 'pointer', async (hand) => {
          hand.move(x, y);
          await wait(40);
          for (let i = 0; i < count; i++) { hand.button(b, true); await wait(30); hand.button(b, false); await wait(60); }
        });
      },
      drag: async (x0, y0, x1, y1, o) => {
        points(x0, y0, x1, y1);
        const b = button(obj(o).button), steps = 12;
        return this._do(h, obj(o).why, 'pointer', async (hand) => {
          hand.move(x0, y0);
          await wait(50);
          hand.button(b, true);
          for (let i = 1; i <= steps; i++) { hand.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await wait(25); }
          await wait(50);
          hand.button(b, false);
        });
      },
      wheel: async (dx, dy, o) => this._do(h, obj(o).why, '', (hand) => hand.wheel(lines(dx), lines(dy))),
      keys: async (v, o) => {
        const codes = codesOf(v);
        if (!codes) throw new Error(`keys: ${JSON.stringify(v)} (up to ${MAX_KEYS}, like Ctrl+S or ['ControlLeft', 'KeyS'])`);
        return this._do(h, obj(o).why, '', async (hand) => {
          for (const c of codes) hand.key(c, true);
          await wait(40);
          for (const c of codes.slice().reverse()) hand.key(c, false);
        });
      },
      type: async (text, o) => {
        if (typeof text !== 'string' || !text || text.length > MAX_TEXT) throw new Error(`text: 1 to ${MAX_TEXT} characters`);
        return this._do(h, obj(o).why, 'type', async (hand) => {
          for (const c of text.replace(/\r\n/g, '\n')) { // whole characters: an emoji is two of a string's units
            if (c === '\n') press(hand, 'Enter'); else if (c === '\t') press(hand, 'Tab'); else hand.text(c);
            await wait(TYPE_GAP_MS);
          }
        });
      },
    };
  }
}

module.exports = { PluginInput, ownWindows, codesOf };
