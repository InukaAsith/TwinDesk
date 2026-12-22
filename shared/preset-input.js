// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The keyboard of the computer driving this one, one-to-one and Multi-device. Match the driver's physical codes before the
// Ctrl/Command swap, then send ordinary keys through the existing lock/layout path.
'use strict';

const { modKeys, mods, lookup, matchKey, supportsTarget, kind, chordOf, shortCode, domCode, validKey, actionKeys } = require('./key-presets');
const { target } = require('./modmap');
const P = require('./protocol');
const downType = P.T.K_KEY_DOWN,
  upType = P.T.K_KEY_UP;
const isMod = (code) => modKeys.includes(code);
const isTap = (code) => isMod(code) || code === 'Fn';
const vanilla = (code) => code;

class PresetInput {
  constructor(os, send, refresh) {
    this.os = os;
    this.send = send;
    this.refresh = refresh;
    this.actions = actionKeys(os);
    this.held = new Map(); // source -> output chosen on first down, including consumed keys
    this.reset();
  }

  reset(keepRecorder = false) {
    this.held.clear();
    this.tap = null;
    if (!keepRecorder) this.record(null);
  }

  record(done, value = '', physical = []) {
    const old = this.recording;
    this.recording = done;
    this.tap = null;
    if (old) old(value, physical);
  }

  // Modifier-only chords count once, on the last release, and never in Ctrl+Shift+V.
  interrupt() {
    this.tap = null;
  }

  key(down, code, settings, swap, phone) {
    if (typeof code !== 'string' || code.length > 32 || !/^[A-Z][A-Za-z0-9]*$/.test(code)) return null;
    const was = this.held.get(code);
    if (was) {
      if (down) return was.output && !was.alias ? was : null;
      this.held.delete(code);
      if (this.tap && !this.held.size) {
        const tap = this.tap;
        this.tap = null;
        if (tap.record) {
          if (this.recording === tap.record) this.record(null, tap.key, tap.physical);
        } else if (tap.dst) {
          // The last modifier is still down in the helper until our caller emits its up.
          this.fire(tap.dst, was.output);
        }
      }
      if (!was.output || this.owns(was.output)) return null;
      return was;
    }
    const fallback = swap ? P.mapKeyFromOtherPlatform : vanilla;
    const set = !phone && settings.presets;
    const profile = set && set.active !== 'base' && set.profiles.find((p) => p.id === set.active);
    const normal = () => (profile ? fallback(code) : target(settings.modMap, code, fallback));
    if (!down) return { output: normal() }; // pressed before the handoff
    const src = shortCode(code);
    const heldMods = chordOf(this.held);
    const entry = { output: '', mapped: false, managed: !!profile?.explicitIME };
    const first = !this.held.size;
    this.held.set(code, entry);
    const chord = heldMods ? heldMods + '+' + src : src;
    const recorder = !phone && this.recording;
    const tapKey = isMod(code) ? chordOf(this.held) : src;
    const tapOnly = isTap(code) && (first || (this.tap && isMod(code) && this.tap.key !== 'Fn'));
    if (tapOnly) {
      const key = isMod(code) && !tapKey.includes('+') ? code : tapKey;
      this.tap = { key, record: recorder, physical: recorder ? [...this.held.keys()].filter(isMod) : undefined };
    } else this.tap = null;

    if (recorder) {
      if (code === 'Escape') this.record(null);
      else if (!isTap(code) && validKey(chord)) this.record(null, chord, [...this.held.keys()].filter(isMod));
      return null;
    }
    let dst;
    if (profile) {
      let shortcut = false;
      if (isMod(code)) {
        dst = profile.mods && lookup(profile, src);
        if (this.tap && tapKey.includes('+')) {
          const binding = lookup(profile, tapKey);
          if (binding && supportsTarget(this.os, binding)) {
            this.tap.dst = binding;
            for (const key of this.held.values()) key.managed = true;
          }
        }
      } else {
        ({ dst, shortcut } = matchKey(profile, src, heldMods));
        if (!dst && code === 'Fn' && profile.explicitIME) return null;
      }
      if (dst && !supportsTarget(this.os, dst)) dst = undefined;
      if (dst && (!dst.startsWith('key:') || dst.includes('+') || shortcut)) {
        if (isTap(code) && this.tap) {
          if (!tapKey.includes('+')) this.tap.dst = dst;
        } else if (!isMod(code)) this.fire(dst);
        return null;
      }
    }
    if (dst === 'key:Fn') entry.managed = false;
    entry.mapped = !!dst;
    const output = dst ? domCode(dst.slice(4)) : normal();
    entry.alias = this.owns(output);
    entry.output = output;
    return entry.alias ? null : entry;
  }

  owns(output) {
    for (const entry of this.held.values()) if (entry.output === output) return true;
    return false;
  }

  // A shortcut is a tap, not a new held key. Release only extra modifiers and
  // restore them in order, so e.g. Ctrl+Shift+V -> Cmd+V never carries Shift.
  fire(dst, last) {
    if (dst === 'none') return;
    if (this.os === 'mac' && (dst === 'desk' || dst === 'lock')) {
      this.send({ t: dst === 'desk' ? 'showDesktop' : 'lockScreen' });
      return;
    }
    if ((dst === 'ime' || dst === 'key:Fn') && this.os === 'mac') {
      this.send({ t: 'nextInputSource' });
      this.refresh();
      return;
    }
    const match = dst.startsWith('key:') ? dst.slice(4) : this.actions[dst];
    if (!match) return;
    const keys = match.split('+').map((k) => (mods.includes(k) ? k + 'Left' : domCode(k)));
    const held = new Set([...this.held.values()].map((v) => v.output).filter(isMod));
    if (isMod(last)) held.add(last);
    const extra = [...held].filter((k) => !keys.some((c) => kind(c) === kind(k)));
    // Don't send an up for a regular key the driver is already holding.
    if (keys.some((k) => !isMod(k) && this.owns(k))) return;
    const press = keys.filter((k) => ![...held].some((c) => kind(c) === kind(k)));
    const emit = (t, code) => this.send(this.os === 'mac' ? { t, code, preset: true } : { t, code });
    for (const k of extra) emit(upType, k);
    for (const k of press) emit(downType, k);
    for (const k of press.reverse()) emit(upType, k);
    for (const k of extra) emit(downType, k);
    if (dst === 'ime') this.refresh();
  }
}

// Capture is explicitly requested by the settings window and ends on blur, close,
// timeout, Escape, or one completed shortcut. Never stream keystrokes to a page.
function registerRecorder(ipc, kvm) {
  ipc.handle(
    'recordPresetKey',
    (event, on) =>
      new Promise((resolve) => {
        const input = kvm?.presetInput;
        if (on !== true || !input || event.sender.isDestroyed() || !event.sender.isFocused()) {
          if (!on && input) input.record(null);
          return resolve('');
        }
        const stop = () => input.record(null);
        const timer = setTimeout(stop, 60000);
        input.record((value, physical) => {
          clearTimeout(timer);
          for (const name of ['blur', 'destroyed', 'did-start-navigation']) event.sender.off(name, stop);
          resolve(physical.length && value ? { key: value, physical } : value);
        });
        for (const name of ['blur', 'destroyed', 'did-start-navigation']) event.sender.once(name, stop);
      })
  );
}
module.exports = { PresetInput, registerRecorder };
