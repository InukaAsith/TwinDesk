// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shortcuts (upstream #430): keys, anywhere on the computer, for TwinDesk's actions, with the device each one
// goes to where it takes one ("Send what's copied" → the phone). One list for the app and the plugins:
//   - a plugin declares its actions in its manifest (actions: [{op, label, keys?, device?}], shared/plugin-model.js);
//     pressing the key runs its ctx.handle(op) with {device, by: 'shortcut'} while it runs;
//   - the app adds its own with app({key, label, keys, run}) and setActive(key, on) (Send window, shared/sendwin.js).
// What the person chose is kept with the plugins' (plugins.json shortcuts: {key: {keys?, device?}}). Default keys
// hold for the app's and the bundled plugins' actions until changed; a plugin added by hand gets a key only when
// the person gives it one, so installing one never takes a key from another app.
//   const s = new Shortcuts({ gs, chosen, save, push, log, t })   gs: Electron's globalShortcut (or a stand-in)
//   s.plugins([{key, label, source, sourceName, keys, device, trusted, run(device)}])   the running plugins' actions
//   s.view(devices) → [{key, label, source, sourceName, keys, default, custom, device, deviceId, deviceName, active, error}]
//   s.set(key, {keys?, device?}) → {ok, error?}     keys: an accelerator, '' (none) or null (the default)
// An action's run may answer {ok: false, why}: said through say(title, text) (a notification), as nothing is in front.
'use strict';

const MODS = { control: 'Control', ctrl: 'Control', commandorcontrol: 'CommandOrControl', cmdorctrl: 'CommandOrControl', command: 'Command', cmd: 'Command', alt: 'Alt', option: 'Alt', altgr: 'AltGr', shift: 'Shift', super: 'Super', meta: 'Super' };
const NAMED = ['Space', 'Tab', 'Backspace', 'Delete', 'Insert', 'Enter', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown', 'Escape', 'Plus', 'PrintScreen'];
const PUNCT = '`-=[]\\;\',./';

// An Electron accelerator, written one way ("Control+Alt+M"), or null. A key alone is refused (it would take that
// key from every app) except F1–F24; Shift alone with a letter too (that's typing).
function accelerator(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 60) return null;
  const parts = raw.split('+').map((x) => x.trim());
  if (parts.some((x) => !x)) {
    // "Control++": the plus key itself
    if (!/\+\+$/.test(raw)) return null;
    parts.splice(parts.length - 2, 2, 'Plus');
  }
  const key = parts.pop();
  const mods = [];
  for (const p of parts) {
    const m = MODS[p.toLowerCase()];
    if (!m || mods.includes(m)) return null;
    mods.push(m);
  }
  let k = null;
  if (/^[a-z0-9]$/i.test(key)) k = key.toUpperCase();
  else if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(key)) k = key.toUpperCase();
  else if (key.length === 1 && PUNCT.includes(key)) k = key;
  else k = NAMED.find((n) => n.toLowerCase() === key.toLowerCase()) || (key.toLowerCase() === 'return' ? 'Enter' : key.toLowerCase() === 'esc' ? 'Escape' : null);
  if (!k) return null;
  const fkey = /^F\d+$/.test(k);
  if (!fkey && (!mods.length || (mods.length === 1 && mods[0] === 'Shift'))) return null;
  const order = ['CommandOrControl', 'Command', 'Control', 'Alt', 'AltGr', 'Shift', 'Super'];
  mods.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...mods, k].join('+');
}

const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));

class Shortcuts {
  constructor({ gs = null, chosen = () => ({}), save = () => {}, push = () => {}, log = console.log, t = fill, say = null } = {}) {
    this.gs = gs;
    this.chosen = chosen;
    this.save = save;
    this.push = push;
    this.log = log;
    this.t = t;
    this.say = say;
    this.apps = new Map(); // key -> {key, label, keys, run, active}
    this.plugged = []; // the running plugins' actions
    this.held = new Map(); // accelerator -> key, registered now
    this.errors = new Map(); // key -> why its keys aren't working
  }

  // ---- what there is ----

  app(def) {
    const old = this.apps.get(def.key);
    this.apps.set(def.key, { source: 'app', sourceName: 'TwinDesk', device: false, trusted: true, ...def, active: old ? old.active : false });
    this.apply();
  }

  setActive(key, on) {
    const a = this.apps.get(key);
    if (!a || a.active === !!on) return;
    a.active = !!on;
    this.apply();
  }

  plugins(list) {
    this.plugged = list.map((a) => ({ ...a, active: true }));
    this.apply();
  }

  all() {
    return [...this.apps.values(), ...this.plugged];
  }

  // The keys an action has now: the person's, else its default (only if trusted), else none.
  keysOf(a) {
    const c = (this.chosen() || {})[a.key];
    if (c && typeof c.keys === 'string') return c.keys;
    return a.trusted ? accelerator(a.keys || '') || '' : '';
  }

  deviceOf(a) {
    const c = (this.chosen() || {})[a.key];
    return a.device && c && typeof c.device === 'string' ? c.device : '';
  }

  errorOf(key) {
    return this.errors.get(key) || '';
  }

  // ---- holding the keys ----

  apply() {
    const want = new Map(); // accelerator -> action
    this.errors.clear();
    for (const a of this.all()) {
      const k = this.keysOf(a);
      if (!k || !a.active) continue;
      const other = want.get(k);
      if (other) { this.errors.set(a.key, this.t('{keys} is already {action}’s', { keys: k, action: this.t(other.label) })); continue; }
      want.set(k, a);
    }
    for (const [k, key] of [...this.held]) {
      const a = want.get(k);
      if (a && a.key === key) continue;
      try { if (this.gs) this.gs.unregister(k); } catch (_) { /* gone */ }
      this.held.delete(k);
    }
    for (const [k, a] of want) {
      if (this.held.get(k) === a.key) continue;
      let ok = false;
      try { ok = this.gs ? this.gs.register(k, () => this.run(a.key)) !== false : true; } catch (_) { ok = false; }
      if (ok) this.held.set(k, a.key);
      else this.errors.set(a.key, this.t('{keys} is taken by another app', { keys: k }));
    }
  }

  run(key) {
    const a = this.all().find((x) => x.key === key);
    if (!a || !a.active) return;
    this.log(`[shortcuts] ${this.keysOf(a)}: ${a.label}${a.device ? ` → ${this.deviceOf(a) || 'every device'}` : ''}`);
    try {
      Promise.resolve(a.run(this.deviceOf(a))).then((r) => {
        if (r && r.ok === false && r.why && this.say) this.say(this.t(a.label), this.t(r.why));
      }, (e) => this.log(`[shortcuts] ${a.label}: ${(e && e.message) || e}`));
    } catch (e) { this.log(`[shortcuts] ${a.label}: ${(e && e.message) || e}`); }
  }

  stop() {
    for (const k of this.held.keys()) { try { if (this.gs) this.gs.unregister(k); } catch (_) { /* gone */ } }
    this.held.clear();
  }

  // ---- the page ----

  view(devices = []) {
    const name = (id) => (devices.find((d) => d.id === id) || {}).name || '';
    return this.all().map((a) => {
      const def = a.trusted ? accelerator(a.keys || '') || '' : '';
      const keys = this.keysOf(a);
      const deviceId = this.deviceOf(a);
      return {
        key: a.key, label: a.label, source: a.source, sourceName: a.sourceName, keys, default: def, custom: keys !== def,
        device: !!a.device, deviceId, deviceName: deviceId ? name(deviceId) || deviceId.slice(0, 8) : '',
        active: !!a.active, error: this.errorOf(a.key),
      };
    });
  }

  set(key, o = {}) {
    if (typeof key !== 'string' || !this.all().some((a) => a.key === key)) return { ok: false, error: 'no such action' };
    const all = { ...(this.chosen() || {}) };
    const c = { ...(all[key] || {}) };
    if (o.keys === null) delete c.keys;
    else if (o.keys === '') c.keys = '';
    else if (o.keys !== undefined) {
      const k = accelerator(o.keys);
      if (!k) return { ok: false, error: this.t('Use a key with Ctrl, Alt or ⌘ (or F1–F24)') };
      c.keys = k;
    }
    if (o.device !== undefined) {
      if (typeof o.device !== 'string' || o.device.length > 100) return { ok: false, error: 'device' };
      if (o.device) c.device = o.device; else delete c.device;
    }
    if (Object.keys(c).length) all[key] = c; else delete all[key];
    this.save(all);
    this.apply();
    this.push();
    return { ok: true, error: this.errorOf(key) };
  }
}

module.exports = { Shortcuts, accelerator };
