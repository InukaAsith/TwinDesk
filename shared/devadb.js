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

const CLOSE_PAD = 'input -d 0 keyevent 4'; // Back

// Has Android bring its PIN pad up on a phone that's awake (a swipe-only lock screen just goes).
// An open app window has a display of its own, and on Android 12 and later that one can keep the keyboard
// while the phone is locked: the PIN never reached the PIN pad ("Still locked"). So the phone's own screen
// (-d 0) is touched in its corner first, taken back before it's a tap. Before the PIN pad comes up, as it
// could close it. again: after a wrong try, closed first. Resolves to '-d 0 ' for `input` where that's so.
async function openPad(adb, serial, again = false) {
  const sh = (line) => adb.shell(serial, line, { timeout: 8000 }).then((r) => !r.code, () => false);
  const sdk = await adb.shell(serial, 'getprop ro.build.version.sdk', { timeout: 8000 }).then((r) => Number(String(r.out).trim()) || 0, () => 0);
  const on = sdk >= 31 ? '-d 0 ' : '';
  if (on && again) await sh(CLOSE_PAD);
  if (on) await sh('input -d 0 motionevent DOWN 1 1; input -d 0 motionevent CANCEL 1 1');
  if (!await sh('wm dismiss-keyguard')) await sh('input keyevent 82'); // Android 7 and earlier: KEYCODE_MENU
  return on;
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
  const on = await openPad(adb, serial);
  await pause(700); // the PIN pad slides in
  if (word) {
    await sh(`input ${on}text ${word}`);
    await pause(150);
    await sh(`input ${on}keyevent 66`); // KEYCODE_ENTER
  }
  let now = null;
  for (let i = 0; i < 6; i++) {
    await pause(400);
    now = await lockState(adb, serial);
    if (!now || !now.locked) break;
  }
  // Android 14's PIN pad takes no more typing after a wrong try until it's opened again: Back closes it.
  if (now && now.locked && on) await sh(CLOSE_PAD);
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
//   With finger: true the computer's Touch ID or Windows Hello does it, no PIN (by in the answer: it can).
//   send({lock: {locked, secure, why?}}) for shared/phone-unlock-ui.js; nothing when the phone doesn't say.
function windowLock(bridge, m, send) {
  const ask = m.t === 'lockcheck';
  if (!ask && !(m.t === 'nav' && m.key === 'unlock')) return false;
  const { adb, serial, finger } = bridge || {};
  const by = finger && finger.ready ? finger.state().kind : ''; // Touch ID or Windows Hello opens it (shared/phonekey.js)
  if (!ask && m.finger === true) {
    const said = (r) => send({ lock: { locked: !r.ok, secure: true, done: true, by: r.ok ? by : '', why: r.ok ? '' : r.why === 'wrong' ? 'wrong' : 'pin' } });
    if (by) finger.open().then(said); else said({ ok: false });
    return true;
  }
  if (!adb || !serial) { if (!ask) send({ lock: { locked: true, secure: true, done: true, why: 'adb' } }); return true; }
  if (ask) lockState(adb, serial).then((s) => s && send({ lock: by ? { ...s, by } : s }));
  else unlock(adb, serial, m).then((r) => send({ lock: { locked: !r.ok, secure: true, done: true, why: r.why || '' } }), () => send({ lock: { locked: true, secure: true, done: true, why: 'adb' } }));
  return true;
}

module.exports = { viaAdb, lockState, openPad, unlock, windowLock };
