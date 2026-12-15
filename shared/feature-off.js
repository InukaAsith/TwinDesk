// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The switch of a feature engine the app keeps but a plugin turns on and off (Notifications: each system's
// notifs.js; Clipboard: clip.js / clipboard.js). The mains make the engine off (engine.switchedOff = true; not
// `off`, which is EventEmitter's off()) and serve the switch to its plugin (Hooks '<name>' {on(v)}). Off, the
// engine takes and gives nothing and says so to the other devices (its policy); its settings stay as they were.
// setOff(off) → whether it changed; the engine's applySettings() (or the method named) runs then, so its policy
// and watching follow. Audio's engines use it too.
'use strict';

function withOffSwitch(Cls, apply = 'applySettings') {
  Cls.prototype.setOff = function setOff(off) {
    off = !!off;
    if (off === !!this.switchedOff) return false;
    this.switchedOff = off;
    this[apply]();
    return true;
  };
  return Cls;
}

// For engines that read their switches from the app's settings (Apps): a view of the settings in which, while off(),
// the sections named in `over` read with those fields replaced. get() → the settings object. Nothing is written by it:
// writes go to the settings, so turning the plugin on again finds them as they were.
function gatedSettings(get, off, over) {
  const read = (k) => {
    const v = get()[k];
    return off() && over[k] && v && typeof v === 'object' ? { ...v, ...over[k] } : v;
  };
  return new Proxy({}, {
    get: (_, k) => read(k),
    set: (_, k, v) => { get()[k] = v; return true; },
    has: (_, k) => k in get(),
    ownKeys: () => Reflect.ownKeys(get()),
    getOwnPropertyDescriptor: (_, k) => (k in get() ? { value: read(k), writable: true, enumerable: true, configurable: true } : undefined),
  });
}

module.exports = { withOffSwitch, gatedSettings };
