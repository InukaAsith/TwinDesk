// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's quick settings Android doesn't let an app switch (Wi-Fi, mobile data, Bluetooth on
// Android 13+, battery saver), and Lock without its Accessibility service: switched from here over
// wireless debugging when it's ready (shared/devctl.js otherwise asks the phone, which opens the
// setting's panel). The phone tells the new state itself (DevCtl.kt watches for it).
//   viaAdb(adb, serial, cmd) → Promise<boolean>: done here.
'use strict';

const QS = {
  wifi: (on) => `svc wifi ${on ? 'enable' : 'disable'}`,
  data: (on) => `svc data ${on ? 'enable' : 'disable'}`,
  // svc bluetooth is Android 13+; the manager command before that.
  bluetooth: (on) => `svc bluetooth ${on ? 'enable' : 'disable'} 2>/dev/null || cmd bluetooth_manager ${on ? 'enable' : 'disable'}`,
  saver: (on) => `cmd power set-mode ${on ? 1 : 0} 2>/dev/null || settings put global low_power ${on ? 1 : 0}`,
  autobright: (on) => `settings put system screen_brightness_mode ${on ? 1 : 0}`,
  rotate: (on) => `settings put system accelerometer_rotation ${on ? 1 : 0}`,
};

async function viaAdb(adb, serial, cmd) {
  if (!adb || !serial || !cmd) return false;
  if (cmd.do === 'unlock') return unlock(adb, serial, cmd).then((r) => r.ok, () => false);
  let line = '';
  if (cmd.do === 'qs' && QS[cmd.id]) line = QS[cmd.id](!!cmd.on);
  else if (cmd.do === 'lock') line = 'input keyevent 223'; // KEYCODE_SLEEP: the screen off, locked
  if (!line) return false;
  try {
    const r = await adb.shell(serial, line, { timeout: 8000 });
    return !r.code;
  } catch (e) {
    return false;
  }
}

// Whether the phone's lock screen is up, and whether it wants a PIN, pattern or password:
// {locked, secure}, null when it can't be told (some makers' dumps, no answer).
async function lockState(adb, serial) {
  if (!adb || !serial) return null;
  try {
    const r = await adb.shell(serial, 'dumpsys window policy | grep -E "^ *(showing|secure|mIsShowing)="', { timeout: 6000 });
    const out = String((r && r.out) || '');
    const flag = (k) => { const m = out.match(new RegExp(`^\\s*${k}=(true|false)`, 'm')); return m ? m[1] === 'true' : null; };
    const locked = flag('showing') ?? flag('mIsShowing');
    return locked === null ? null : { locked, secure: flag('secure') !== false };
  } catch (e) {
    return null;
  }
}

// Unlock the phone from the computer: Android leaves its PIN pad out of the picture (a secure window), so
// there's nothing to see or tap. Wakes it, has Android itself bring the PIN pad up (wm dismiss-keyguard;
// a swipe-only lock screen just goes), types what was given and presses Enter. Not a bypass: the PIN or
// password is still needed. Resolves to {ok, why}: ok is the phone's own word where it tells one;
// why: 'pin' it wants one, 'wrong' it's still locked, 'chars' it can't be typed, 'adb' no answer.
async function unlock(adb, serial, cmd) {
  const sh = (line) => adb.shell(serial, line, { timeout: 8000 }).then((r) => !r.code, () => false);
  const pause = (ms) => new Promise((r) => setTimeout(r, cmd.quick ? 0 : ms));
  const pin = typeof cmd.pin === 'string' ? cmd.pin : '';
  const word = pin ? wordOf(pin) : '';
  if (pin && !word) return { ok: false, why: 'chars' };
  if (!await sh('input keyevent 224')) return { ok: false, why: 'adb' }; // KEYCODE_WAKEUP
  await pause(300); // the screen has to be on first
  const before = await lockState(adb, serial);
  if (before && !before.locked) return { ok: true };
  if (!await sh('wm dismiss-keyguard')) await sh('input keyevent 82'); // Android 7 and earlier: KEYCODE_MENU
  await pause(700); // the PIN pad slides in
  if (word) {
    await sh(`input text ${word}`);
    await pause(150);
    await sh('input keyevent 66'); // KEYCODE_ENTER
  }
  let now = null;
  for (let i = 0; i < 6; i++) {
    await pause(400);
    now = await lockState(adb, serial);
    if (!now || !now.locked) break;
  }
  if (now && now.locked) return { ok: false, why: word ? 'wrong' : 'pin' };
  return { ok: true };
}

// The PIN or password as one quoted word for `input text` on the phone's shell; '' when it can't be typed
// that way (only printable ASCII can; a "%s" would become a space). Refused whole, never shortened: a
// PIN with something left out would count as a wrong try.
function wordOf(pin) {
  if (pin.length > 64 || !/^[\x20-\x7e]+$/.test(pin) || pin.includes('%s')) return '';
  return `'${pin.replace(/ /g, '%s').replace(/'/g, "'\\''")}'`;
}

// A phone window's lock messages (every platform's phoneview.js): true when m was one.
//   {t: 'lockcheck'}: is it locked?  {t: 'nav', key: 'unlock', pin}: unlock it. Both answer with
//   send({lock: {locked, secure, why?}}) for shared/phone-unlock-ui.js; nothing when the phone doesn't say.
function windowLock(bridge, m, send) {
  const ask = m.t === 'lockcheck';
  if (!ask && !(m.t === 'nav' && m.key === 'unlock')) return false;
  const { adb, serial } = bridge || {};
  if (!adb || !serial) { if (!ask) send({ lock: { locked: true, secure: true, done: true, why: 'adb' } }); return true; }
  if (ask) lockState(adb, serial).then((s) => s && send({ lock: s }));
  else unlock(adb, serial, m).then((r) => send({ lock: { locked: !r.ok, secure: true, done: true, why: r.why || '' } }), () => send({ lock: { locked: true, secure: true, done: true, why: 'adb' } }));
  return true;
}

module.exports = { viaAdb, lockState, unlock, windowLock };
