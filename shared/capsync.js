// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Caps Lock and Num Lock follow the pointer (#131): the computer handing its input over (taking the
// other one, or sending it home) says whether its Caps Lock and Num Lock are on (`kvm.caps` {on, num}),
// and the one getting it turns its own that way, so the lights, the letters and the numpad match on
// both. Numpad keys go over as their physical keys: with Num Lock off there, 1 was End and 8 an arrow.
//   Windows         the helper's `caps` command: {set?, num?} → {on, num} (Native.Caps, Native.Num)
//   macOS           the helper's `caps` command: {set?} → {on}; no Num Lock, its numpad always types
//                   digits: it hands over num: true and leaves a num it gets alone
//   Linux           the keyboard's lights (/sys/class/leds/*::capslock, *::numlock, which the desktop
//                   keeps), and a Caps Lock or Num Lock tap through the helper to change them
// An older helper (no `caps`, or no num in its answer), an older peer (no num), or a Linux with no
// such light: that one doesn't change.
'use strict';

const fs = require('fs');
const path = require('path');
const P = require('./protocol.js');

const LEDS = '/sys/class/leds';

// A lock's light on any keyboard ('capslock', 'numlock'): true/false, or null with no such light.
function linuxLed(name, dir = LEDS) {
  try {
    const re = new RegExp('::' + name + '$');
    const leds = fs.readdirSync(dir).filter((n) => re.test(n));
    if (!leds.length) return null;
    return leds.some((n) => { try { return Number(fs.readFileSync(path.join(dir, n, 'brightness'), 'utf8')) > 0; } catch (_) { return false; } });
  } catch (_) { return null; }
}

const linuxCaps = (dir = LEDS) => linuxLed('capslock', dir);

class CapsSync {
  // helper: request(cmd, args) → Promise, send(cmd, args); platform: 'mac'|'win'|'linux'
  constructor({ helper, platform, leds = LEDS }) {
    Object.assign(this, { helper, platform, leds });
    this.until = 0; // a kvm.caps counts only just after we took the input (a take accepted, or home)
  }

  // We were just taken (driven), or our input came home: the other side's kvm.caps follows.
  expect(ms = 3000) {
    this.until = Date.now() + ms;
  }

  // {on, num}: each true/false, or null when this computer can't tell.
  async get() {
    if (this.platform === 'linux') return { on: linuxLed('capslock', this.leds), num: linuxLed('numlock', this.leds) };
    try {
      const r = await this.helper.request('caps', {});
      const ok = r && r.ok !== false;
      return {
        on: ok && typeof r.on === 'boolean' ? r.on : null,
        num: this.platform === 'mac' ? (ok ? true : null) : ok && typeof r.num === 'boolean' ? r.num : null,
      };
    } catch (_) { return { on: null, num: null }; }
  }

  // on: Caps Lock, num: Num Lock; one that isn't true/false stays as it is.
  async set(on, num) {
    const caps = typeof on === 'boolean', numl = typeof num === 'boolean' && this.platform !== 'mac';
    if (!caps && !numl) return;
    if (this.platform !== 'linux') {
      const a = {};
      if (caps) a.set = on;
      if (numl) a.num = num;
      try { await this.helper.request('caps', a); } catch (_) { /* an older helper */ }
      return;
    }
    const tap = (code) => {
      this.helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
      this.helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
    };
    if (caps) { const now = linuxLed('capslock', this.leds); if (now !== null && now !== on) tap('CapsLock'); }
    if (numl) { const now = linuxLed('numlock', this.leds); if (now !== null && now !== num) tap('NumLock'); }
  }

  // Our input goes over (send: the message's way there): tell the other computer our Caps Lock and Num Lock.
  async handOver(send) {
    const { on, num } = await this.get();
    if (typeof on !== 'boolean' && typeof num !== 'boolean') return;
    const m = { t: P.T.KVM_CAPS };
    if (typeof on === 'boolean') m.on = on;
    if (typeof num === 'boolean') m.num = num;
    send(m);
  }

  // kvm.caps from the other computer: used only right after expect() (a refused take, a stale one: no).
  onPeer(m) {
    if (Date.now() > this.until || !m || (typeof m.on !== 'boolean' && typeof m.num !== 'boolean')) return;
    this.until = 0;
    this.set(m.on, m.num);
  }
}

module.exports = { CapsSync, linuxCaps, linuxLed };
