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
  if (cmd.do === 'unlock') return unlock(adb, serial, cmd);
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

// Unlock the phone from the computer (the mirror blacks out on the secure keyguard, so there's nothing
// to tap). Wake, swipe the lock screen up, then type the PIN/password if one was given and press Enter.
// Not a bypass: a credential still has to be supplied, and biometrics can't be driven this way.
// cmd.pin: digits (a numeric PIN) or, with cmd.alpha, a password; sanitised before it reaches the shell.
async function unlock(adb, serial, cmd) {
  const sh = (line) => adb.shell(serial, line, { timeout: 8000 }).then((r) => !r.code, () => false);
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await sh('input keyevent 224'); // KEYCODE_WAKEUP
    await pause(250); // the screen has to be on before the swipe takes
    await sh('input keyevent 82'); // KEYCODE_MENU: dismisses a swipe-only keyguard, else shows the pad
    const pin = pinOf(cmd);
    if (!pin) return true; // no credential: a swipe-only or unlocked phone is now in
    await sh('input swipe 500 1500 500 300'); // reveal the entry (coords are rough; most layouts accept it)
    await pause(150);
    await sh(`input text ${pin}`);
    await sh('input keyevent 66'); // KEYCODE_ENTER: submit
    return true;
  } catch (e) {
    return false;
  }
}

// Only characters safe to hand to `input text` as one shell word: digits always; letters and a few
// more when cmd.alpha (a password) is set. Anything else is dropped, so nothing can break out of the word.
function pinOf(cmd) {
  if (typeof cmd.pin !== 'string') return '';
  const allowed = cmd.alpha ? /[^A-Za-z0-9@._-]/g : /[^0-9]/g;
  return cmd.pin.replace(allowed, '').slice(0, 32);
}

module.exports = { viaAdb };
