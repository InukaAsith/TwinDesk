// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// More than one screen of a computer to the same device (Multi-device, Windows and Linux): each extra
// screen is a stream of its own, numbered (ch 1…MAX), on the same device link. channel(link, ch) is that
// link seen by one stream: what it sends carries ch, and it hears only messages with its ch. Stream 0 is
// the one there always was: it sends no ch (the bytes on the wire don't change), and hears only messages
// without one, so an extra stream's messages never reach it. A device gets extra streams only after its
// viewer says it takes them (screen.policy multi: true); otherwise a second screen replaces the first.
// 'welcome', 'closed', 'transport' and 'client' are the device's own and go to every stream.
'use strict';

const MAX = 3; // extra streams per device (so up to 4 screens of one computer on one device)
const OWN = new Set(['welcome', 'closed', 'transport', 'client']);

function channel(link, ch) {
  const n = Number.isInteger(ch) && ch > 0 && ch <= MAX ? ch : 0;
  const mine = (m) => (n ? !!m && m.ch === n : !(m && m.ch));
  return new Proxy(link, {
    get(target, prop) {
      if (prop === 'on') {
        return (type, fn) => target.on(type, OWN.has(type) ? fn : (m, ...rest) => { if (mine(m)) fn(m, ...rest); });
      }
      if (prop === 'send' && n) return (obj) => target.send(obj && typeof obj === 'object' ? { ...obj, ch: n } : obj);
      if (prop === 'ch') return n;
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
}

module.exports = { channel, MAX };
