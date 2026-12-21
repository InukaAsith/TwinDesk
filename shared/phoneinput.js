// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's mouse and keyboard on a phone without wireless debugging (the session through
// Bluetooth, or adb not set up): the same calls phone-bridge.js makes on scrcpy's control channel,
// sent as phone.in messages that TwinDesk on the phone applies itself (its Accessibility service:
// taps, drags, scrolls, typing, Back/Home/Recents). The pointer is drawn as always (phone.pointer).
// A drag is replayed as one gesture when the button comes up (Accessibility can't hold a touch
// open across messages); moves while a button is down are thinned to keep Bluetooth light.
//   phone.in {a: 'd'|'m'|'u', x, y}            touch down / move / up (phone pixels)
//   phone.in {a: 's', x, y, h, v}              scroll (wheel steps, + = up / left)
//   phone.in {a: 'k', d: 0|1, k, m, c?}        key (Android keycode, meta state); c: the text it types on this computer's layout
//   phone.in {a: 'g', n}                       system action: back | home | recents | prevApp | notifications | quickSettings
//   phone.in {a: 'z', x, y, from, to, vert}    pinch: two fingers from `from` px off (x, y) to `to`,
//                                              up and down when vert is 1 (shared/pinch.js)
'use strict';

const P = require('./protocol.js');

const ACTION = { DOWN: 0, UP: 1, MOVE: 2, HOVER_MOVE: 7, HOVER_EXIT: 10 }; // scrcpy.js's
const MOVE_MS = 30;
const SCROLL_MS = 60;

class PhoneInput {
  // send(msg): to the phone (the session)
  constructor(send) {
    this.send = send;
    this.closed = false;
    this.lastMove = 0;
    this.pendingMove = null;
    this.moveTimer = null;
    this.scrollAcc = null;
  }

  _clearMove() {
    if (this.moveTimer) clearTimeout(this.moveTimer);
    this.moveTimer = null;
    this.pendingMove = null;
  }

  _flushMove() {
    const m = this.pendingMove;
    this._clearMove();
    if (!m || this.closed) return;
    this.lastMove = Date.now();
    this.send({ t: P.T.PHONE_IN, a: 'm', x: m.x, y: m.y });
  }

  mouse(action, x, y, w, h, actionButton, buttons) {
    if (![x, y, w, h].every(Number.isFinite)) return;
    x = Math.max(0, Math.min(Math.max(0, w - 1), Math.round(x)));
    y = Math.max(0, Math.min(Math.max(0, h - 1), Math.round(y)));
    if (action === ACTION.HOVER_MOVE || action === ACTION.HOVER_EXIT) return; // only the pointer moves (phone.pointer)
    if (action === ACTION.MOVE) {
      const now = Date.now();
      const wait = MOVE_MS - (now - this.lastMove);
      if (wait > 0) {
        this.pendingMove = { x, y };
        if (!this.moveTimer) {
          this.moveTimer = setTimeout(() => {
            this.moveTimer = null;
            this._flushMove();
          }, wait);
        }
        return;
      }
      this._clearMove();
      this.lastMove = now;
      return this.send({ t: P.T.PHONE_IN, a: 'm', x, y });
    }
    if (actionButton !== 1) return; // the left button touches; the others are mapped to keys by the bridge
    if (action === ACTION.DOWN) this._clearMove();
    else if (this.pendingMove) this._flushMove();
    this.send({ t: P.T.PHONE_IN, a: action === ACTION.DOWN ? 'd' : 'u', x, y });
  }

  scroll(x, y, w, h, hs, vs) {
    if (![x, y, w, h, hs, vs].every(Number.isFinite)) return;
    const acc = this.scrollAcc || (this.scrollAcc = { x, y, h: 0, v: 0 });
    acc.h = Math.max(-1000, Math.min(1000, acc.h + hs));
    acc.v = Math.max(-1000, Math.min(1000, acc.v + vs));
    if (acc.timer) return;
    acc.timer = setTimeout(() => {
      this.scrollAcc = null;
      if (acc.h || acc.v) this.send({ t: P.T.PHONE_IN, a: 's', x: Math.round(acc.x), y: Math.round(acc.y), h: acc.h, v: acc.v });
    }, SCROLL_MS);
  }

  pinch(x, y, from, to, vertical) {
    if (![x, y, from, to].every(Number.isFinite)) return;
    if (!this.closed) this.send({ t: P.T.PHONE_IN, a: 'z', x: Math.round(x), y: Math.round(y), from: Math.round(from), to: Math.round(to), vert: vertical ? 1 : 0 });
  }

  key(action, keycode, meta = 0, text = '') {
    if (!Number.isFinite(keycode) || !Number.isFinite(meta)) return;
    const m = { t: P.T.PHONE_IN, a: 'k', d: action === ACTION.DOWN ? 1 : 0, k: keycode, m: meta };
    if (text && action === ACTION.DOWN) m.c = String(text).slice(0, 8);
    this.send(m);
  }

  tap(keycode, meta = 0) {
    this.key(ACTION.DOWN, keycode, meta);
    this.key(ACTION.UP, keycode, meta);
  }

  // A system action on the phone (Accessibility): back | home | recents | prevApp | notifications | quickSettings.
  system(name) {
    if (['back', 'home', 'recents', 'prevApp', 'notifications', 'quickSettings'].includes(name)) this.send({ t: P.T.PHONE_IN, a: 'g', n: name });
  }

  backOrScreenOn(action) {
    if (action === ACTION.DOWN) this.tap(4); // KEYCODE_BACK
  }

  stop() {
    this._clearMove();
    if (this.scrollAcc) clearTimeout(this.scrollAcc.timer);
    this.scrollAcc = null;
    this.lastMove = 0;
  }
}

// scrcpy's synthetic finger id: SystemUI surfaces (notification shade, Quick Settings, PiP menu,
// freeform pill) and edge gestures ignore or misroute injected POINTER_MOUSE (-1) touches.
const POINTER_FINGER = -2;
const ALL_APPS_ACTION = 14; // AccessibilityService.GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS (Android 12+)

function bridgeHover(ctl, k, d, hover) {
  if (k.buttons) {
    if ((k.buttons & 1) && typeof ctl.touch === 'function') ctl.touch(ACTION.MOVE, POINTER_FINGER, k.x, k.y, d.w, d.h, 1, 0, 0);
    const rest = typeof ctl.touch === 'function' ? (k.buttons & ~1) : k.buttons;
    if (rest) ctl.mouse(ACTION.MOVE, k.x, k.y, d.w, d.h, 0, rest);
  } else if (hover) {
    ctl.mouse(ACTION.HOVER_MOVE, k.x, k.y, d.w, d.h, 0, 0); // Phone › Hover (#330)
  }
}

function bridgeMouseEnd(ctl, k, d) {
  if (k.buttons) {
    if ((k.buttons & 1) && typeof ctl.touch === 'function') ctl.touch(ACTION.UP, POINTER_FINGER, k.x, k.y, d.w, d.h, 0, 0, 0);
    const rest = typeof ctl.touch === 'function' ? (k.buttons & ~1) : k.buttons;
    if (rest) ctl.mouse(ACTION.UP, k.x, k.y, d.w, d.h, rest, 0);
  }
  ctl.mouse(ACTION.HOVER_EXIT, k.x, k.y, d.w, d.h, 0, 0);
}

function bridgeButton(ctl, k, d, bit, down) {
  if (bit === 1 && typeof ctl.touch === 'function') {
    if (down) ctl.mouse(ACTION.HOVER_EXIT, k.x, k.y, d.w, d.h, 0, 0);
    ctl.touch(down ? ACTION.DOWN : ACTION.UP, POINTER_FINGER, k.x, k.y, d.w, d.h, down ? 1 : 0, 0, 0);
    return;
  }
  ctl.mouse(down ? ACTION.DOWN : ACTION.UP, k.x, k.y, d.w, d.h, bit, k.buttons);
}

function launcherState(bridge) {
  if (bridge._launcherAction) return bridge._launcherAction;
  const info = bridge.phone && bridge.phone.info;
  const caps = Array.isArray(info && info.caps) ? info.caps : [];
  if (info && info.sdk > 0 && info.sdk < 31 && !caps.includes('allApps')) return 'home-fallback';
  return 'app-drawer';
}

async function openLauncher(bridge, allAppsCode, homeCode) {
  const ctl = bridge.ctl;
  if (!ctl) return { ok: false, action: 'none' };
  if (ctl !== bridge.control || !bridge.adb || !bridge.serial) {
    ctl.tap(allAppsCode);
    const action = launcherState(bridge) === 'home-fallback' ? 'home_fallback' : 'all_apps';
    return { ok: true, mode: 'accessibility', action };
  }
  const serial = bridge.serial;
  try {
    if (!bridge._launcherCaps || bridge._launcherCaps.serial !== serial) {
      const res = await bridge.adb.shell(serial, 'cmd package resolve-activity --brief -a android.intent.action.ALL_APPS', { timeout: 2500 });
      const hasIntent = !!(res && res.code === 0 && /\//.test(res.out || '') && !/no activity found/i.test(res.out || ''));
      const homeRes = hasIntent ? null : await bridge.adb.shell(serial, 'cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME', { timeout: 2500 });
      const homeLine = ((homeRes && homeRes.out) || '').trim().split(/\r?\n/).find((l) => l.includes('/')) || '';
      const homePkg = homeLine.split('/')[0].trim();
      let sdk = Number((bridge.phone && bridge.phone.info && bridge.phone.info.sdk) || 0);
      if (!sdk) {
        const sdkRes = await bridge.adb.shell(serial, 'getprop ro.build.version.sdk', { timeout: 2000 });
        sdk = parseInt(((sdkRes && sdkRes.out) || '').trim(), 10) || 0;
      }
      bridge._launcherCaps = { serial, hasIntent, homePkg, sdk };
    }
    const caps = bridge._launcherCaps;
    if (caps.hasIntent) {
      if (bridge._launcherAction !== 'app-drawer') { bridge._launcherAction = 'app-drawer'; bridge.emit('change'); }
      if (bridge.ctl === ctl) ctl.tap(allAppsCode);
      return { ok: true, mode: 'adb', action: 'intent_all_apps' };
    }
    if (caps.sdk >= 31) {
      const d = bridge._display();
      const dpi = Number((bridge.phone && bridge.phone.info && bridge.phone.info.display && bridge.phone.info.display.dpi) || 160);
      const swDp = d ? (Math.min(d.w, d.h) * 160 / Math.max(120, dpi)) : 400;
      if (swDp < 600 && caps.homePkg) {
        const winRes = await bridge.adb.shell(serial, 'dumpsys window displays', { timeout: 2500 });
        const focusMatch = /(?:mCurrentFocus|mFocusedApp)=.*?u\d+\s+([^\s/}]+)/.exec((winRes && winRes.out) || '');
        if (focusMatch && focusMatch[1] !== caps.homePkg) {
          if (bridge.ctl === ctl) ctl.tap(homeCode);
          await new Promise((r) => setTimeout(r, 220));
        }
      }
      const act = await bridge.adb.shell(serial, `cmd accessibility call-system-action ${ALL_APPS_ACTION}`, { timeout: 2500 });
      if (act && act.code === 0 && !/error|exception|unknown|false/i.test(act.out || '')) {
        if (bridge._launcherAction !== 'app-drawer') { bridge._launcherAction = 'app-drawer'; bridge.emit('change'); }
        return { ok: true, mode: 'adb', action: 'accessibility_all_apps' };
      }
    }
  } catch {}
  if (bridge.ctl === ctl) ctl.tap(homeCode);
  if (bridge._launcherAction !== 'home-fallback') {
    bridge._launcherAction = 'home-fallback';
    bridge.emit('change');
  }
  return { ok: true, mode: 'adb', action: 'home_fallback' };
}

module.exports = { PhoneInput, POINTER_FINGER, bridgeHover, bridgeMouseEnd, bridgeButton, launcherState, openLauncher };
