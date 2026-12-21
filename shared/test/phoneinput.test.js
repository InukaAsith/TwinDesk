// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Regression tests for:
//   - PhoneInput throttled move retention & flush (on timer / UP / stop)
//   - NativeScreen Quick Settings simple action & cleanup
//   - Bridge mouse injection (HOVER_EXIT + FINGER -2 for left touch on scrcpy / NativeScreen)
//   - Launcher / ALL_APPS behavior & labeled Home fallback in both ADB and Accessibility modes
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PhoneInput, POINTER_FINGER, launcherState, openLauncher } = require('../phoneinput.js');
const { NativeScreen } = require('../nativescreen.js');
const P = require('../protocol.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ACTION = { DOWN: 0, UP: 1, MOVE: 2, HOVER_MOVE: 7, HOVER_EXIT: 10 };
const ANDROID_ALL_APPS = 284;
const ANDROID_HOME = 3;

async function testThrottledMoveRetention() {
  const sent = [];
  const input = new PhoneInput((m) => sent.push(m));

  input.mouse(ACTION.DOWN, 10, 20, 1080, 2400, 1, 1);
  input.mouse(ACTION.MOVE, 30, 40, 1080, 2400, 0, 1); // sent immediately (lastMove was 0)
  input.mouse(ACTION.MOVE, 50, 60, 1080, 2400, 0, 1); // throttled
  input.mouse(ACTION.MOVE, 90, 100, 1080, 2400, 0, 1); // overwrites pending throttled move

  assert.deepStrictEqual(sent, [
    { t: P.T.PHONE_IN, a: 'd', x: 10, y: 20 },
    { t: P.T.PHONE_IN, a: 'm', x: 30, y: 40 },
  ], 'only first move passes immediately while newer moves are retained');

  await wait(45);
  assert.deepStrictEqual(sent, [
    { t: P.T.PHONE_IN, a: 'd', x: 10, y: 20 },
    { t: P.T.PHONE_IN, a: 'm', x: 30, y: 40 },
    { t: P.T.PHONE_IN, a: 'm', x: 90, y: 100 },
  ], 'latest throttled move flushes on timer');

  // Pending move inside window flushes before UP so drag endpoint is never dropped.
  input.mouse(ACTION.MOVE, 120, 140, 1080, 2400, 0, 1);
  input.mouse(ACTION.MOVE, 150, 180, 1080, 2400, 0, 1);
  input.mouse(ACTION.UP, 150, 180, 1080, 2400, 1, 0);
  assert.deepStrictEqual(sent.slice(-2), [
    { t: P.T.PHONE_IN, a: 'm', x: 150, y: 180 },
    { t: P.T.PHONE_IN, a: 'u', x: 150, y: 180 },
  ], 'pending move flushes before UP');

  // stop() cancels any queued move timer cleanly.
  await wait(40);
  const countBeforeStop = sent.length;
  input.mouse(ACTION.DOWN, 10, 10, 1080, 2400, 1, 1);
  input.mouse(ACTION.MOVE, 20, 20, 1080, 2400, 0, 1);
  input.mouse(ACTION.MOVE, 30, 30, 1080, 2400, 0, 1);
  input.stop();
  await wait(45);
  assert.strictEqual(sent.length, countBeforeStop + 2, 'stop cancels pending throttled move');
}

function testNativeScreenSimpleAndStop() {
  const sent = [];
  const server = new EventEmitter();
  server.current = { os: P.OS.ANDROID };
  server.sendToClient = (m) => sent.push(m);
  const ns = new NativeScreen(server, {});
  ns.simple(6); // EXPAND_SETTINGS
  assert.ok(sent.some((m) => m.t === P.T.PHONE_IN && m.a === 'qs'), 'EXPAND_SETTINGS forwards Quick Settings action');

  ns.input.mouse(ACTION.DOWN, 5, 5, 100, 100, 1, 1);
  ns.input.mouse(ACTION.MOVE, 15, 15, 100, 100, 0, 1);
  ns.input.mouse(ACTION.MOVE, 25, 25, 100, 100, 0, 1);
  const beforeClose = sent.length;
  ns.stop();
  assert.strictEqual(ns.input.pendingMove, null, 'NativeScreen.stop clears PhoneInput pendingMove');
  assert.strictEqual(ns.input.moveTimer, null, 'NativeScreen.stop clears PhoneInput moveTimer');
  assert.ok(sent.length >= beforeClose, 'stop completes cleanly');
}

async function testBridgeMouseAndLauncherModes() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-bridge-test-'));
  const realLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: { getPath: () => userData }, BrowserWindow: class {}, screen: {}, clipboard: {} };
    return realLoad.call(this, request, parent, isMain);
  };
  try {
    for (const dir of ['windows', 'mac', 'linux', path.join('windows', 'mesh'), path.join('mac', 'mesh'), path.join('linux', 'mesh')]) {
      const { PhoneBridge } = require(path.join(__dirname, '..', '..', dir, 'phone-bridge.js'));
      const server = new EventEmitter();
      server.current = { deviceId: 'ph-1', name: 'Moto G64', os: P.OS.ANDROID, transport: 'ip', address: '172.25.197.119' };
      const sent = [];
      server.sendToClient = (m) => sent.push(m);
      server.inject = () => {};
      const phone = new EventEmitter();
      phone.info = { sdk: 35, caps: ['mirror.native', 'allApps'], display: { w: 1080, h: 2400, dpi: 400 } };
      phone._reset = () => {};
      const settings = { phone: { input: 'adb', inputPicked: true, hover: true }, audio: {}, kvm: {} };

      const adbCalls = [];
      const adbStub = {
        available: true,
        wake() {},
        stop() {},
        close() {},
        async shell(serial, cmd) {
          adbCalls.push({ serial, cmd });
          if (cmd.includes('ACTION.ALL_APPS') || cmd.includes('action.ALL_APPS')) return { code: 0, out: 'No activity found\n' };
          if (cmd.includes('category.HOME')) return { code: 0, out: 'com.motorola.launcher3/com.android.launcher3.CustomizationPanelLauncher\n' };
          if (cmd.includes('dumpsys window displays')) return { code: 0, out: '  mCurrentFocus=Window{abc u0 com.android.settings/com.android.settings.Settings}\n' };
          if (cmd.includes('call-system-action 14')) return { code: 0, out: '' };
          return { code: 0, out: '' };
        },
      };

      const bridge = new PhoneBridge({ server, phone, getSettings: () => settings, clipboard: null });
      bridge.adb = adbStub;
      bridge.views = new Proxy({ closeAll() {}, list: () => [] }, { get: (t, k) => (k in t ? t[k] : () => {}) });
      server.emit('client', server.current);

      // 1. ADB mode mouse injection: HOVER_EXIT + FINGER (-2) touch down/move/up for Notification Shade, Quick Center & PiP
      const events = [];
      bridge.serial = '172.25.197.119:5555';
      bridge.state = 'ready';
      bridge.control = {
        closed: false,
        stop() { this.closed = true; },
        mouse(action, x, y, w, h, ab, btns) { events.push({ kind: 'mouse', action, x, y, ab, btns }); },
        touch(action, pid, x, y, w, h, p) { events.push({ kind: 'touch', action, pid, x, y, p }); },
        tap(key) { events.push({ kind: 'tap', key }); },
        backOrScreenOn() {},
      };
      bridge.kvm = { mouse: true, x: 540, y: 12, buttons: 0, route: 'r1' };

      bridge._hover(); // HOVER_MOVE (-1 via mouse)
      bridge._button({ t: P.T.K_DOWN, b: 0 }); // left down -> HOVER_EXIT + FINGER DOWN
      bridge.kvm.x = 540;
      bridge.kvm.y = 650;
      bridge._hover(); // drag -> FINGER MOVE
      bridge._button({ t: P.T.K_UP, b: 0 }); // left up -> FINGER UP

      assert.deepStrictEqual(events, [
        { kind: 'mouse', action: ACTION.HOVER_MOVE, x: 540, y: 12, ab: 0, btns: 0 },
        { kind: 'mouse', action: ACTION.HOVER_EXIT, x: 540, y: 12, ab: 0, btns: 0 },
        { kind: 'touch', action: ACTION.DOWN, pid: POINTER_FINGER, x: 540, y: 12, p: 1 },
        { kind: 'touch', action: ACTION.MOVE, pid: POINTER_FINGER, x: 540, y: 650, p: 1 },
        { kind: 'touch', action: ACTION.UP, pid: POINTER_FINGER, x: 540, y: 650, p: 0 },
      ], `${dir}: ADB left-click exits hover and injects FINGER (-2) for SystemUI/PiP`);

      // 2. Launcher in ADB mode on Moto Android 15 (ACTION_ALL_APPS missing -> Home then system action 14)
      events.length = 0;
      adbCalls.length = 0;
      const r1 = await openLauncher(bridge, ANDROID_ALL_APPS, ANDROID_HOME);
      assert.strictEqual(r1.mode, 'adb', `${dir}: launcher ran in ADB mode`);
      assert.strictEqual(r1.action, 'accessibility_all_apps', `${dir}: uses Accessibility all-apps system action when ACTION_ALL_APPS unresolved`);
      assert.strictEqual(events[0].key, ANDROID_HOME, `${dir}: returns phone from in-app screen to Home before system action 14`);
      assert.ok(adbCalls.some((c) => c.cmd.includes('call-system-action 14')), `${dir}: calls system action 14 over ADB`);
      assert.strictEqual(bridge.view.launcherAction, 'app-drawer', `${dir}: exposes app-drawer launcherAction`);

      // Verify _gesture({ g: 'launcher' }) routes through PhoneBridge as well
      adbCalls.length = 0;
      bridge._gesture({ g: 'launcher', phase: 'end' });
      await wait(260);
      assert.ok(adbCalls.some((c) => c.cmd.includes('call-system-action 14')), `${dir}: _gesture launcher invokes ADB app-drawer`);

      // 3. Launcher in ADB mode fallback when device doesn't support any app-drawer action (SDK 29, no ACTION_ALL_APPS)
      events.length = 0;
      bridge._launcherCaps = null;
      bridge._launcherAction = null;
      phone.info = { sdk: 29, caps: ['mirror.native'] };
      const rFallback = await openLauncher(bridge, ANDROID_ALL_APPS, ANDROID_HOME);
      assert.strictEqual(rFallback.action, 'home_fallback', `${dir}: falls back to Home when unsupported`);
      assert.strictEqual(events[0].key, ANDROID_HOME, `${dir}: sends HOME tap on fallback`);
      assert.strictEqual(bridge.view.launcherAction, 'home-fallback', `${dir}: clearly labels home-fallback state`);

      // 4. Launcher in Accessibility mode (ctl === this.input)
      settings.phone.input = 'phone';
      bridge.phoneInput = true;
      phone.info = { sdk: 35, caps: ['mirror.native', 'allApps'] };
      bridge._launcherAction = null;
      sent.length = 0;
      const rA11y = await openLauncher(bridge, ANDROID_ALL_APPS, ANDROID_HOME);
      assert.strictEqual(rA11y.mode, 'accessibility', `${dir}: launcher ran in Accessibility mode`);
      assert.strictEqual(rA11y.action, 'all_apps', `${dir}: supported device invokes ALL_APPS keycode`);
      assert.ok(sent.some((m) => m.t === P.T.PHONE_IN && m.a === 'k' && m.k === ANDROID_ALL_APPS && m.d === 1), `${dir}: sends KEYCODE_ALL_APPS (284) over Accessibility`);

      sent.length = 0;
      bridge._gesture({ g: 'launcher', phase: 'end' });
      assert.ok(sent.some((m) => m.t === P.T.PHONE_IN && m.a === 'k' && m.k === ANDROID_ALL_APPS && m.d === 1), `${dir}: _gesture launcher sends KEYCODE_ALL_APPS over Accessibility`);

      // Accessibility mode on older Android (< 31, no allApps cap) still sends keycode and reports home_fallback label
      phone.info = { sdk: 29, caps: ['mirror.native'] };
      assert.strictEqual(launcherState(bridge), 'home-fallback', `${dir}: labels Home fallback for older Android over Accessibility`);

      // Ensure _stopAll stops throttled move timer cleanly
      bridge.input.mouse(ACTION.DOWN, 1, 1, 100, 100, 1, 1);
      bridge.input.mouse(ACTION.MOVE, 5, 5, 100, 100, 0, 1);
      bridge.input.mouse(ACTION.MOVE, 9, 9, 100, 100, 0, 1);
      server.current = null;
      bridge._stopAll('');
      clearTimeout(bridge.kickTimer);
      clearTimeout(bridge.pointerTimer);
      assert.strictEqual(bridge.input.pendingMove, null, `${dir}: _stopAll clears PhoneInput pendingMove`);
    }
  } finally {
    Module._load = realLoad;
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

function T_OR(v) { return P.T.K_DOWN === v ? P.T.K_DOWN : P.T.K_UP; }

(async () => {
  await testThrottledMoveRetention();
  testNativeScreenSimpleAndStop();
  await testBridgeMouseAndLauncherModes();
  console.log('phoneinput + bridge launcher/mouse tests ok');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
