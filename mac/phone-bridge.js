// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Everything the Mac does to the phone through wireless debugging (adb.js + scrcpy.js), while a
// phone is the peer:
//   setup   find the phone's adb (mDNS), pair once with the code from Developer options, connect,
//           then grant the TwinDesk app what it can't ask for itself (switching wireless debugging
//           on by itself next time, notification access, the pointer overlay, background running).
//   control one control-only scrcpy session: the Mac's mouse and keyboard across the screen edge
//           (Kvm drives the phone through us: kvm.take → we answer kvm.accept, inject the input at
//           positions we keep, and send kvm.home when the pointer comes back over the edge), and
//           the phone's clipboard (scrcpy reads it in the background, which the app can't).
//   windows the phone's screen in a window, and phone apps in windows of their own, each on its
//           own virtual display (phoneview.js).
//   modes   ADB or Native for the mouse and keyboard, the screen and the sound (shared/phonemodes.js).
//           Wireless debugging is only switched on, looked for and asked about while something
//           uses it (adb.bridge need); otherwise this stays 'idle'.
//
// Events: 'change' — this.view changed; 'popup' (kind, text) — for the HUD.
'use strict';

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { Adb } = require('./adb');
const { Session, ACTION } = require('./scrcpy');
const { KeyState, ANDROID } = require('./android-keys');
const chat = require('../shared/phonechat.js');
const { uhidKey } = require('../shared/uhidkbd.js');
const { PhoneInput } = require('../shared/phoneinput.js');
const Modes = require('../shared/phonemodes.js');
const { AdbRest } = require('../shared/adbrest.js');
const { NativeScreen } = require('../shared/nativescreen.js');

const T = P.T;
const APP_ID = 'com.twindesk.android';
const POLL_MS = 3000;
// adb's older TCP mode: unlike wireless debugging it doesn't need a Wi-Fi network (Android switches
// wireless debugging off on a Wi-Fi Direct link), and stays on until the phone restarts.
const TCPIP_PORT = 5555;
// macOS's Local Network privacy: adb (started by TwinDesk) may not open connections on the LAN.
// The phone answers ping, but every connect and pairing attempt fails with EHOSTUNREACH.
const NO_ROUTE = /no route to host/i;
const LAN_BLOCKED = 'macOS is blocking TwinDesk from the local network: System Settings › Privacy & Security › Local Network › TwinDesk on, then Try Again.';
const INPUT_BLOCKED = 'Xiaomi blocks touch and keys: on the phone, Developer options › USB debugging (Security settings)';
const BUTTON = { 0: 1, 1: 2, 2: 4, 3: 8, 4: 16 }; // our button numbers -> MotionEvent.BUTTON_*
const isPhone = (ctx) => !!ctx && ctx.os === P.OS.ANDROID;
const knownFile = () => path.join(require('electron').app.getPath('userData'), 'phone-adb-known.json');
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// TwinDesk for Android with notification access (the "full" build). People download the standard
// build (Play Protect blocks downloaded apps that read notifications); this one we install over it
// through wireless debugging, which Play Protect doesn't check. Downloaded from this version's
// release when Install is pressed, checked and kept (shared/androidfull.js); a copy in vendor/ (an
// older installer) or the checkout's android/dist comes first.
function fullApk(onProgress) {
  return require('../shared/androidfull.js').fullApk({
    vendor: path.join(__dirname, 'vendor', 'twindesk-android-full.apk'),
    dist: path.join(__dirname, '..', 'android', 'dist'),
    ...require('../shared/androidfull.js').appContext(path.join(__dirname, '.')),
    onProgress,
  });
}

class PhoneBridge extends EventEmitter {
  constructor({ server, phone, getSettings, clipboard }) {
    super();
    Object.assign(this, { server, phone, getSettings, clipboard });
    this.adb = new Adb();
    // off | idle (nothing uses it) | missing | waitingWifi | needsPair | connecting | ready | error
    this.state = 'off';
    this.message = '';
    this.serial = null;
    this.control = null; // control-only session
    // Without wireless debugging: the phone applies the input itself (shared/phoneinput.js), when
    // it says it can (phone.input {on}).
    this.input = new PhoneInput((m) => {
      if (this._currentPhone(this.server.current)) this.server.sendToClient(m);
    });
    this.phoneInput = false;
    this.kvm = null; // the pointer while the Mac drives the phone: {route, x, y, push}
    this.keys = new KeyState();
    this.views = null; // phoneview.js sets this
    this.setupDone = new Set(); // serials granted this run
    this.tcpipDone = new Set(); // serials whose TCP mode was checked this run
    this.lastPort = new Map(); // phone address -> the wireless debugging port that last worked
    this.misses = 0; // tries in a row that found no way in
    // Phones (by id) adb has reached before. Android keeps the computer's key (Settings lists it),
    // so not finding one again (wireless debugging back on, at a new port, after a screen lock on
    // MIUI) is "not yet", never "pair again": only adb refusing the key asks for a code. Kept
    // across restarts.
    this.known = new Set(readJson(knownFile(), []));
    server.on(`t:${T.PHONE_INPUT}`, (m, ctx) => {
      if (!this._currentPhone(ctx)) return;
      this.phoneInput = m.on === true;
      this.kbViaPhone = m.on === true && m.kbHide === true; // Hide the on-screen keyboard: typing goes through Accessibility, not a hardware keyboard
      // The phone's choice of input (changed there, or on connecting): the same setting here.
      const ph = this.getSettings().phone;
      if ((m.via === 'adb' || m.via === 'phone') && ph && (ph.input !== m.via || !ph.inputPicked)) { // 'auto' there: as it is here
        ph.input = m.via;
        ph.inputPicked = true;
        this.emit('save');
        this._tellPhone(); // whether wireless debugging is still needed
      }
      this.emit('change');
    });
    server.on('closed', () => {
      // The old phone's socket closes after the new one is already current. Dropping the
      // input path here would clear the phone that just took over.
      if (isPhone(server.current)) return;
      this.phoneInput = false;
    });
    this.canPair = false; // still looking, but the code field shows (its pairing may be gone)
    this.inputBlocked = false; // Xiaomi with “USB debugging (Security settings)” off: touches and keys are refused
    this.wired = null; // wired.js: the phone on the USB cable
    this.install = null; // {state: 'installing'|'done'|'failed', message} for the full build
    // The Android phone this bridge's serial, control session and adb work belong to.
    // authenticate() points current at a new phone before the old socket closes, so the
    // close of the phone that was replaced must not be what drops or keeps this state.
    this._boundId = null;
    this._epoch = 0; // bumps when that phone changes; a result from an older one is dropped

    phone.on('adb', () => this._kick());
    // The pairing code typed on the phone (its guide's notification), with its pairing port.
    server.on(`t:${T.ADB_PAIR}`, (m, ctx) => {
      if (!this._currentPhone(ctx)) return;
      const port = Number(m.port) | 0;
      const address = this.adbAddress();
      this.pair(m.code, port > 0 && port < 65536 ? `${address}:${port}` : '');
    });
    phone.on('info', () => this._kick());
    require('../shared/listenerfix.js').watch(this, phone, `${APP_ID}/${APP_ID}.NotifListener`); // allowed on the phone but not listening since its restart (#759)
    this.setup = false; // set up on purpose this session (Connection's Set Up, a pairing code)
    server.on('client', (ctx) => {
      if (isPhone(ctx)) {
        const id = typeof ctx.deviceId === 'string' ? ctx.deviceId : '';
        // Same phone again (its socket moved, or it connected once more): the adb session is
        // the phone's, not the socket's, so it stays. A different phone takes the session over.
        if (this._boundId && id && id !== this._boundId) this._switchPhone(id);
        else if (id) this._boundId = id;
        this.setup = false;
        if (this.need) this.adb.wake();
        this._tellPhone();
        return this._kick();
      }
      this._stopAll('');
    });
    server.on('closed', () => {
      if (!isPhone(server.current)) {
        this.setup = false;
        NativeScreen.closeAll();
        this._stopAll('');
      }
    });
    // The phone's own screen capture (Mirroring › Native): to its window.
    server.on(`t:${T.PHONE_MIRROR_STATE}`, (m, ctx) => {
      if (!ctx || !P.isPhoneOs(ctx.os) || !m) return;
      if (ctx.os === P.OS.ANDROID && !this._currentPhone(ctx)) return;
      NativeScreen.state(m); // an iPhone's too (its broadcast extension)
    });
    // The phone's sound without wireless debugging (Sound.kt there): asked for while adb can't carry
    // it; what comes plays in a hidden window (phoneview.js netSound).
    this.netSound = { asked: false, on: false, waiting: false, error: '' };
    const soundReset = () => Object.assign(this.netSound, { asked: false, on: false, waiting: false, error: '' });
    server.on(`t:${T.PHONE_SOUND_STATE}`, (m, ctx) => {
      if (!this._currentPhone(ctx)) return;
      Object.assign(this.netSound, { on: m.on === true, waiting: m.waiting === true, error: typeof m.error === 'string' ? m.error.slice(0, 200) : '' });
      this.emit('change');
    });
    server.on(`t:${T.PHONE_SOUND}`, (m, ctx) => this._currentPhone(ctx) && this.netSound.asked && this.views && this.views.netAudio(m));
    // An iPhone's microphone (its app captures it, phone.mic.want): into the same window kind as Android's.
    this.iosMic = { asked: false, on: false, error: '' };
    server.on(`t:${T.PHONE_MIC}`, (m, ctx) => ctx && ctx.os === P.OS.IOS && this.views && this.views.netMicAudio(m));
    server.on(`t:${T.PHONE_MIC_STATE}`, (m, ctx) => {
      if (!ctx || ctx.os !== P.OS.IOS) return;
      Object.assign(this.iosMic, { on: m.on === true, error: typeof m.error === 'string' ? m.error.slice(0, 200) : '' });
      this.emit('change');
    });
    server.on('client', () => Object.assign(this.iosMic, { asked: false, on: false, error: '' }));
    server.on('client', () => { soundReset(); this._sound(); });
    server.on('closed', () => { if (!isPhone(server.current)) soundReset(); this._sound(); });
    server.on('transport', () => this._sound());
    this.rest = new AdbRest(this); // ADB only while something uses it, unless it's kept (shared/adbrest.js)
    this.pollTimer = setInterval(() => this._poll(), POLL_MS);
  }

  // The Android phone selected now (not a socket it has already replaced).
  _currentPhone(ctx) {
    return isPhone(ctx) && ctx === this.server.current && !!this._boundId && ctx.deviceId === this._boundId;
  }

  _live(epoch) {
    return epoch === this._epoch && isPhone(this.server.current) && this.server.current.deviceId === this._boundId;
  }

  // Buttons, keys and the hover the old phone was still holding. The up and the hover
  // exit go out through whatever is driving it now, and only then does that path drop.
  _releaseInput() {
    this.input.stop();
    if (this.pinch) this.pinch.cancel();
    if (this.kvm) this._kvmEnd(false);
    this.phoneInput = false;
  }

  // Drop the control session before stop(), which closes it at once: its closed handler
  // must not treat that as the phone's link dying and schedule another poll.
  _dropControl() {
    this.views?.releaseAppPanel?.();
    const control = this.control;
    this.control = null;
    if (control && !control.closed) control.stop();
  }

  // phone.info / phone.adb still describe the phone that left. The next one sends its own.
  _resetPhoneInfo() {
    const phone = this.phone;
    if (!phone || (!phone.info && !phone.adb)) return;
    phone.info = null;
    phone.adb = null;
    phone.emit('change');
  }

  // Another Android phone took the session. Rediscovery starts with _kick() from the caller.
  _switchPhone(id) {
    this._epoch++;
    this._releaseInput();
    this._dropControl();
    // Mark a native mirror closed before its window stops, so that stop does not tell the
    // phone that just connected to end a mirror it never started.
    NativeScreen.closeAll();
    if (this.views) this.views.closeAll();
    this.serial = null;
    this.inputBlocked = false;
    this.pairing = null;
    this.misses = 0;
    this.canPair = false;
    this.install = null;
    this._boundId = id;
    this._resetPhoneInfo();
    this._set('off', '');
  }

  get view() {
    return {
      iosMic: this.iosMic, // an iPhone's microphone: {asked, on, error}
      state: this.state, message: this.message, serial: this.serial, available: this.adb.available, canPair: this.canPair, inputBlocked: this.inputBlocked,
      via: this.via, // 'usb' | 'wifi' | null: how adb reaches the phone
      input: this.inputVia, inputMode: this.inputMode, // the mouse and keyboard: what they go through now, and the choice
      // The screen and the sound, the same way ('adb' | 'native', and 'auto' | 'adb' | 'native');
      // nativeMirror: the phone's app can share its screen itself (an older one can't); need: wireless debugging is wanted
      mirror: this.mirrorVia, mirrorMode: this.mirrorMode, nativeMirror: this.nativeMirrorOk,
      soundVia: this.soundVia, soundMode: this.soundMode, need: this.need,
      finger: this.finger ? this.finger.state() : null, // unlock the phone with Touch ID or Windows Hello (shared/phonekey.js)
      control: !!(this.control && !this.control.closed), driving: !!this.kvm,
      install: this.install, fullApk: true, appInstall: this.appInstall || null, // appInstall: Phone › Apps › Install Apps (shared/apkinstall.js)
      windows: this.views ? this.views.list() : [],
      // the phone's sound without adb: asked for, playing, waiting for Start on the phone, or why not
      sound: { net: this.netSound.asked, on: this.netSound.on, waiting: this.netSound.waiting, error: this.netSound.error },
    };
  }

  _set(state, message = '') {
    if (state === this.state && message === this.message) return;
    console.log(`[phone] ${state}${message ? `: ${message}` : ''}`);
    this.state = state;
    this.message = message;
    if (state !== 'connecting') this.canPair = false;
    // The phone's guide shows how it's going.
    this._tellPhone();
    this.emit('change');
  }

  get via() {
    if (!this.serial) return null;
    return /[:]/.test(this.serial) || this.serial.includes('._adb-tls') ? 'wifi' : 'usb';
  }

  // viewed: a phone window is open here (meanwhile the phone keeps its Wi-Fi out of power save);
  // camera: its camera here, for its Camera page ({on, facing, error, virtual}: phoneview.js cameraState).
  _tellPhone() {
    if (!isPhone(this.server.current)) return;
    const viewed = !!(this.views && this.views.list().length);
    const camera = this.views ? this.views.cameraState() : null;
    this.server.sendToClient({ t: T.ADB_BRIDGE, state: this.state, message: this.message, canPair: this.canPair, inputBlocked: this.inputBlocked, viewed, camera, need: this.need });
  }

  // MIUI and HyperOS refuse adb's touches and keys (INJECT_EVENTS) until Developer options ›
  // “USB debugging (Security settings)” is on. It needs a Mi account, and adb can't switch it.
  async _checkInput(serial) {
    const epoch = this._epoch;
    const r = await this.adb.shell(serial, 'getprop ro.product.manufacturer; getprop persist.security.adbinput', { timeout: 4000 });
    if (!this._live(epoch) || serial !== this.serial) return;
    const [maker, on] = (r.out || '').trim().split(/\s+/);
    const blocked = /xiaomi|redmi|poco/i.test(maker || '') && on === '0';
    if (blocked === this.inputBlocked) return;
    this.inputBlocked = blocked;
    if (blocked) this.emit('popup', 'home', { key: INPUT_BLOCKED });
    this._tellPhone();
    this.emit('change');
  }

  _stopAll(message) {
    this.rest.stop();
    this._epoch++; // an adb lookup still running for the phone that left must not land after this
    this._releaseInput(); // before the control session goes: its button up and hover exit
    this._boundId = null;
    this._dropControl();
    if (this.views) this.views.closeAll();
    this.serial = null;
    this.inputBlocked = false;
    this.pairing = null;
    this.misses = 0;
    this.canPair = false;
    this.install = null;
    this._resetPhoneInfo();
    this._set('off', message);
  }

  // ---- setup ----

  _kick() {
    this.rest.kick();
    clearTimeout(this.kickTimer);
    this.kickTimer = setTimeout(() => this._poll(), 50);
  }

  // The phone's sound here when Sound › receive is on (the screen window carries its own): through
  // adb once it's ready, else captured by the phone (Start there), which then stays until it stops.
  // Not through Bluetooth: too much for it.
  // Sound › ADB or Native (soundMode): picked, only that; Automatic as before. A Native screen window
  // with its sound takes the phone's own capture too.
  _sound() {
    if (!this.views) return;
    const c = this.server.current;
    const want = isPhone(c) && !!this.getSettings().audio.receive && !this.views.screenWithSound;
    const adb = this.state === 'ready';
    const mode = this.soundMode;
    const viaNet = mode === 'native' || (mode === 'auto' && (!adb || this.netSound.on));
    const net = isPhone(c) && c.transport !== 'ble' && ((want && viaNet) || !!this.views.nativeScreenSound);
    this.views.sound(want && adb && !net);
    const audio = this.getSettings().audio || {};
    this.views.mic(isPhone(c) && adb && !!audio.micReceive, audio.micOut || ''); // the phone's microphone, here
    const iosMic = !!c && c.os === P.OS.IOS && c.transport !== 'ble' && !!audio.micReceive;
    this.views.netMic(iosMic, audio.micOut || '');
    if (iosMic !== this.iosMic.asked) {
      this.iosMic.asked = iosMic;
      if (!iosMic) Object.assign(this.iosMic, { on: false, error: '' });
      if (c && c.os === P.OS.IOS) this.server.sendToClient({ t: T.PHONE_MIC_WANT, on: iosMic });
      this.emit('change');
    }
    if (net !== this.netSound.asked) {
      this.netSound.asked = net;
      if (!net) Object.assign(this.netSound, { on: false, waiting: false, error: '' });
      if (isPhone(c)) this.server.sendToClient({ t: T.PHONE_SOUND_WANT, on: net });
      this.emit('change');
    }
    this.views.netSound(net && want);
  }

  async _poll() {
    this._sound();
    if (this.polling || !isPhone(this.server.current)) return;
    const epoch = this._epoch;
    if (this.state === 'ready' && (this.rest.resting || (this.control && !this.control.closed)) && await this.rest.poll()) return; // ADB rests
    if (this.state === 'ready' && this.control && !this.control.closed) {
      const usb = this.wired && this.wired.serialOf(this.server.current.deviceId);
      if (usb && usb !== this.serial) {
        // The cable was plugged in: move onto it (windows opened from now on use it too).
        // Same phone, so this does not retire the session; a different phone already went through _switchPhone.
        console.log(`[phone] moving onto the USB cable (${usb})`);
        this._dropControl();
      } else {
        // Watch for the switch going on (no restart needed).
        if (this.inputBlocked && this.serial && (this.blockedTurn = (this.blockedTurn || 0) + 1) % 5 === 0) await this._checkInput(this.serial).catch(() => {});
        return;
      }
    }
    if (!this._live(epoch)) return;
    if (this.rest.slow() && !(this.wired && this.wired.serialOf(this.server.current.deviceId))) return;
    this.polling = true;
    try {
      await this._step(epoch);
    } catch (e) {
      if (this._live(epoch)) {
        console.log(`[phone] ${e.message}`);
        this._set('error', e.message);
      }
    } finally {
      this.polling = false;
      // The phone changed while this lookup ran. Its own poll was skipped because this one
      // still held `polling`, so start it now. Not a delay: the old attempt has finished.
      if (!this._live(epoch) && isPhone(this.server.current)) this._kick();
    }
  }

  async _step(epoch = this._epoch) {
    const live = () => this._live(epoch);
    if (!live()) return;
    if (!this.adb.available) return this._set('missing', 'adb or the scrcpy server is missing from this build.');
    const a = this.phone.adb;
    if (!a) return this._set('connecting', 'Waiting for the phone…');
    // Nothing uses wireless debugging: don't switch it on, look for it or ask for a code. Already on
    // for a phone this computer reached before: connect quietly (Automatic then goes through it).
    // ReZume's phone apps (Mirror apps) open through it as well: with wireless debugging on there,
    // it's used even when the mouse, the screen and the sound are all Limited.
    if (!this.need && !(a.wifi && ((!!this.server.current && this.known.has(this.server.current.deviceId)) || this._rzApps()))) {
      this.misses = 0;
      return this._set('idle', 'Not in use: the mouse and keyboard, the screen and the sound are set to Limited.');
    }
    this.adb.wake();
    const address = this.adbAddress();
    const ready = await this._findDevice(address);
    if (!live()) return;
    if (ready) {
      this._known(true);
      this.serial = ready;
      await this._setup(ready);
      if (!live()) return;
      if (await this._tcpip(ready)) return; // adbd restarts: found again on the next poll
      if (!live()) return;
      await this._checkInput(ready);
      if (!live()) return;
      return this._startControl();
    }
    // TCP mode, switched on the last time we were in (USB cable or wireless debugging): works on a
    // direct Wi-Fi link too, where wireless debugging can't (though its switch may still say on).
    // Only at the session's own network address: on Bluetooth or the cable that's 127.0.0.1, where
    // port 5555 is this computer's Android emulator, and the phone's Wi-Fi address is out of reach.
    const c = this.server.current;
    const sessionIp = c && c.transport !== 'ble' && c.address && !/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(c.address) ? c.address.replace(/^::ffff:/, '') : '';
    if (sessionIp && sessionIp === address) {
      const serial = `${address}:${TCPIP_PORT}`;
      const r = await this.adb.connect(address, TCPIP_PORT);
      if (!live()) return;
      if (r.ok && await this._findDevice(address)) {
        if (live()) this._kick();
        return;
      }
      if (!live()) return;
      // Not allowed yet ("failed to authenticate", kept as unauthorized): the phone asks; keep that connection.
      if ((await this.adb.devices()).some((d) => d.serial === serial && d.state === 'unauthorized')) {
        if (!live()) return;
        return this._set('waitingWifi', 'Tap Allow on the phone (“Allow USB debugging?”).');
      }
      if (!live()) return;
      if (r.ok) await this.adb.disconnect(serial);
      if (!live()) return;
    }
    // A direct Wi-Fi link without a Wi-Fi network on the phone: wireless debugging can’t come on. (On
    // its own Wi-Fi as well it can, reached at the session's address; older apps don't say: the address.)
    const direct = a.net === false || (!a.wifi && /^192\.168\.(49|137)\./.test(address));
    if (!a.wifi || direct) {
      if (a.canEnable) this.server.sendToClient({ t: T.ADB_ENABLE, on: true }); // also refreshes adb.state
      if (a.canEnable && !direct) return this._set('connecting', 'Turning on wireless debugging…');
      // Android keeps wireless debugging off without a Wi-Fi network: a Wi-Fi Direct group isn't one.
      if (direct) return this._set('waitingWifi', 'On a direct Wi-Fi link the phone can’t turn wireless debugging on (it needs a Wi-Fi network). Connect it once by USB cable or on the same Wi-Fi, and it works here too until the phone restarts. Meanwhile the mouse and keyboard work through Accessibility.');
      return this._set('waitingWifi', a.devOptions ? 'Turn on USB debugging and Wireless debugging on the phone (both).' : 'Turn on Developer options, then USB debugging and Wireless debugging on the phone (both).');
    }
    // Wireless debugging is on: connect where it listens. The phone tells us its port (it finds
    // itself over mDNS), our own mDNS may see it, and the port that worked last time is worth a try.
    // It moves to a new port every time it's switched on, and mDNS misses phones often (MIUI,
    // One UI), so a refused or unseen port only means "not yet": only adb's "failed to
    // authenticate", or a phone never reached, asks for the pairing code again.
    await this._dropStale(address);
    if (!live()) return;
    const services = await this.adb.mdns();
    if (!live()) return;
    const seen = services.filter((s) => s.type === 'connect' && s.address === address).map((s) => s.port);
    const ports = [...new Set([a.port, ...seen, this.lastPort.get(address)])].filter((n) => n > 0 && n < 65536);
    let unpaired = false;
    for (const port of ports) {
      const r = await this.adb.connect(address, port);
      if (!live()) return;
      if (r.ok && await this._findDevice(address)) {
        if (!live()) return;
        this.lastPort.set(address, port);
        this.misses = 0;
        return this._kick();
      }
      if (!live()) return;
      if (/authenticat|unauthorized/i.test(r.text)) unpaired = true;
      if (NO_ROUTE.test(r.text)) return this._set('error', LAN_BLOCKED);
    }
    if (!live()) return;
    // Just paired: the pairing screen can linger in mDNS caches for a while; it's connecting now.
    const justPaired = Date.now() - (this.pairedAt || 0) < 60000;
    this.pairing = justPaired ? null : services.find((s) => s.type === 'pairing' && s.address === address) || null;
    this.misses++;
    // Paired before (this phone reached us since TwinDesk started): keep looking, with the code
    // field there in case its pairing really was removed.
    if (unpaired) this._known(false);
    const known = !unpaired && (!!this.server.current && this.known.has(this.server.current.deviceId));
    if (!unpaired && !this.pairing && (known || this.lastPort.has(address) || this.misses < 5)) {
      this.canPair = this.misses >= 5; // the code field (here and on the phone), in case its pairing really is gone
      return this._set('connecting', this.canPair
        ? 'Can’t reach the phone’s wireless debugging. Check it’s on (same Wi-Fi), or pair again if it was reset.'
        : 'Looking for the phone’s wireless debugging…');
    }
    this._set('needsPair', unpaired ? 'Pair this Mac with the phone once: on the phone, Wireless debugging › Pair device with pairing code.'
      : this.pairing ? 'Type the code the phone shows.'
        : 'On the phone: Settings › Developer options › Wireless debugging › Pair device with pairing code.');
  }

  _known(on) {
    const id = this.server.current && this.server.current.deviceId;
    if (!id || this.known.has(id) === on) return;
    if (on) this.known.add(id);
    else this.known.delete(id);
    try {
      fs.writeFileSync(knownFile(), JSON.stringify([...this.known]));
    } catch {}
  }

  // Old connections to this phone's earlier ports linger as "offline" and get in the way.
  async _dropStale(address) {
    const epoch = this._epoch;
    for (const d of await this.adb.devices()) {
      if (!this._live(epoch)) return;
      if (d.state !== 'device' && d.serial.startsWith(`${address}:`)) await this.adb.disconnect(d.serial);
    }
  }

  async _findDevice(address) {
    const list = await this.adb.devices();
    // On the USB cable (wired.js knows which device it is): that one, Wi-Fi or not.
    const usb = this.wired && this.server.current && this.wired.serialOf(this.server.current.deviceId);
    if (usb && list.some((x) => x.serial === usb && x.state === 'device')) return usb;
    const d = (address && list.find((x) => x.state === 'device' && x.serial.startsWith(`${address}:`)))
      // The address as a whole (an IPv6 one in brackets…): 192.168.8.17 isn't 192.168.8.175, another phone (#239).
      || (address && list.find((x) => x.state === 'device' && new RegExp(`(^|[^0-9a-f.])${address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9a-f.])`, 'i').test(x.serial)))
      || (process.env.TWINDESK_ADB_SERIAL && list.find((x) => x.serial === process.env.TWINDESK_ADB_SERIAL && x.state === 'device'));
    if (d) return d.serial;
    // Plugged in with a USB cable: the same phone if its Wi-Fi address is the one on the link.
    for (const x of list.filter((y) => y.state === 'device' && !/[:]/.test(y.serial) && !y.serial.startsWith('emulator-'))) {
      const r = await this.adb.shell(x.serial, 'ip -4 addr show wlan0', { timeout: 4000 });
      if (address && new RegExp(`inet ${address.replace(/\./g, '\\.')}/`).test(r.out)) return x.serial;
    }
    return null;
  }

  // The code from "Pair device with pairing code" (and its address:port when mDNS can't see it).
  // Paired some other way (wireless debugging's QR code, shared/adbqr.js): connect as after a code.
  pairedNow() {
    const epoch = this._epoch;
    this.setup = true;
    this.pairedAt = Date.now();
    this.misses = 0;
    this._known(true);
    this._set('connecting', 'Paired. Connecting…');
    setTimeout(() => { if (this._live(epoch)) this._kick(); }, 1000);
  }

  async pair(code, where) {
    const epoch = this._epoch;
    this.setup = true;
    code = String(code || '').replace(/\D/g, '');
    if (code.length !== 6) return this._set('needsPair', 'The pairing code has six digits.');
    let address, port;
    const m = /^([\d.]+):(\d+)$/.exec(String(where || '').trim());
    if (m) [address, port] = [m[1], Number(m[2])];
    else {
      const a = this.phone.adb || {};
      const services = await this.adb.mdns();
      if (!this._live(epoch)) return;
      const p = services.find((s) => s.type === 'pairing' && (s.address === a.address || s.address === this.adbAddress())) || this.pairing;
      if (!p) return this._set('needsPair', 'Can’t see the phone’s pairing code screen. Keep it open, or type its address and port.');
      [address, port] = [this.adbAddress() || p.address, p.port];
    }
    if (!this._live(epoch)) return;
    this._set('connecting', 'Pairing…');
    const r = await this.adb.pair(address, port, code);
    if (!this._live(epoch)) return;
    if (!r.ok && NO_ROUTE.test(r.text)) return this._set('needsPair', LAN_BLOCKED);
    if (!r.ok) return this._set('needsPair', `Pairing didn’t work (${r.text.split('\n').pop() || 'no answer'}). Try a new code.`);
    this.pairedAt = Date.now();
    this.misses = 0;
    this._known(true);
    this._set('connecting', 'Paired. Connecting…');
    setTimeout(() => { if (this._live(epoch)) this._kick(); }, 1000);
  }

  async _setup(serial) {
    const epoch = this._epoch;
    if (this.setupDone.has(serial)) return;
    this._set('connecting', 'Setting up the phone…');
    const cmds = [
      `pm grant ${APP_ID} android.permission.WRITE_SECURE_SETTINGS`,
      // Android forgets a computer's pairing after 7 days without a connection; 0 keeps it.
      'settings put global adb_allowed_connection_time 0',
      `pm grant ${APP_ID} android.permission.POST_NOTIFICATIONS`,
      `appops set ${APP_ID} SYSTEM_ALERT_WINDOW allow`,
      `cmd notification allow_listener ${APP_ID}/${APP_ID}.NotifListener`,
      `dumpsys deviceidle whitelist +${APP_ID}`,
      `appops set ${APP_ID} RUN_ANY_IN_BACKGROUND allow`,
      // Overview's most used apps, auto-rotate and Do not disturb from the computer (DevCtl.kt).
      `appops set ${APP_ID} GET_USAGE_STATS allow`,
      `appops set ${APP_ID} WRITE_SETTINGS allow`,
      `cmd notification allow_dnd ${APP_ID}`,
      // Hold and the keypad on calls from the computer (CallCompanion.kt, Android 12+; older ones say no).
      `appops set ${APP_ID} MANAGE_ONGOING_CALLS allow`,
      // Android 15+ hides a one-time code's text from notification listeners it doesn't trust; this
      // lets the code reach Copy code. allow_listener again so Android reads the new trust (older
      // phones say no to the first line, which is fine).
      `appops set ${APP_ID} RECEIVE_SENSITIVE_NOTIFICATIONS allow`,
      `cmd notification allow_listener ${APP_ID}/${APP_ID}.NotifListener`,
    ];
    if (this.getSettings().phone && this.getSettings().phone.wallpaper !== false) cmds.push(`appops set ${APP_ID} MANAGE_EXTERNAL_STORAGE allow`);
    for (const c of cmds) {
      await this.adb.shell(serial, c, { timeout: 8000 });
      if (!this._live(epoch) || this.serial !== serial) return;
    }
    this.setupDone.add(serial);
    setTimeout(() => {
      if (this._live(epoch)) this.server.sendToClient({ t: T.PHONE_APPS_LIST });
    }, 500);
  }

  // TCP mode on (once per phone restart), for a direct Wi-Fi link later. True: adbd restarts now.
  // On the USB cable wired.js has done it before the session moved onto it (here it would restart adbd under it).
  async _tcpip(serial) {
    const epoch = this._epoch;
    if (this.tcpipDone.has(serial) || !serial.includes(':')) return false;
    this.tcpipDone.add(serial);
    const r = await this.adb.shell(serial, 'getprop service.adb.tcp.port', { timeout: 4000 });
    if (!this._live(epoch) || this.serial !== serial) return false;
    if (r.out.trim() === String(TCPIP_PORT)) return false;
    this._set('connecting', 'Setting up the phone for Wi-Fi Direct…');
    await this.adb.run(['-s', serial, 'tcpip', String(TCPIP_PORT)], { timeout: 8000 });
    if (!this._live(epoch) || this.serial !== serial) return false;
    setTimeout(() => { if (this._live(epoch)) this._kick(); }, 2000);
    return true;
  }

  async _startControl() {
    const epoch = this._epoch;
    const serial = this.serial;
    if (this.control && !this.control.closed) return this._set('ready');
    if (!this._live(epoch) || !serial) return;
    this._set('connecting', 'Connecting to the phone’s screen…');
    // powerOn false: scrcpy presses the power key as it starts, and this session restarts whenever
    // the phone's adb drops (adb tcpip too), so a phone lying locked kept lighting up its lock screen.
    const s = new Session(this.adb, serial, { video: false, audio: false, control: true, clipboardAutosync: true, powerOn: false });
    s.on('clipboard', (text) => {
      if (this.control === s) this._phoneCopied(text);
    });
    s.on('closed', (why) => {
      if (this.control !== s) return;
      this.control = null;
      if (this.kvm) this._kvmEnd(true);
      this._set('error', `The phone connection stopped (${why}).`);
      setTimeout(() => { if (this._live(epoch)) this._kick(); }, 2000);
    });
    await s.start();
    // Another phone was selected while this session was opening: it belongs to the old one.
    if (!this._live(epoch) || this.serial !== serial) {
      s.stop();
      return;
    }
    this.control = s;
    if (!this.clipWatch) this.clipWatch = require('../shared/clippoll.js').clipWatch(this); // copies a missing listener doesn't report (#257)
    // A session that ended without its hover exit (the Wi-Fi gone, the app quit) left Android a mouse
    // hovering over the status bar or the gesture area: edges and gesture navigation stop answering
    // until the phone restarts. Any hover exit from here clears it.
    const d = this._display();
    if (d) s.mouse(ACTION.HOVER_EXIT, 0, 0, d.w, d.h, 0, 0);
    this._set('ready');
    this.rest.woke();
  }

  // The phone copied something (scrcpy sees it even with TwinDesk in the background): it goes
  // through the Mac's clipboard rules as if the app had sent it.
  _phoneCopied(text) {
    if (!text || typeof text !== 'string') return;
    if (text === this.lastPhoneClip) return;
    this.lastPhoneClip = text;
    this.server.inject({ t: T.CLIP, text });
  }

  // Install the full build over the phone's TwinDesk: settings and pairing stay (same app, same
  // signature). The app restarts, so we grant notification access, open it and invite it back.
  async installFull() {
    const epoch = this._epoch;
    const c = this.server.current;
    if (!this.serial || !isPhone(c)) return this._install('failed', 'Set up wireless debugging first.', { key: 'Set up wireless debugging first.' });
    const id = c.deviceId;
    const serial = this.serial;
    this._install('installing', 'Downloading the Android app…');
    let apk;
    try {
      apk = await fullApk((p) => { this.install = { state: 'installing', message: `Downloading the Android app… ${Math.round(p * 100)}%` }; this.emit('change'); });
    } catch (e) {
      console.warn('[phone] full APK:', e.message);
      return this._install('failed', `Couldn’t install (${e.message})`, { key: 'Couldn’t install ({error})', vars: { error: e.message } });
    }
    if (this.serial !== serial) return this._install('failed', 'Set up wireless debugging first.', { key: 'Set up wireless debugging first.' }); // the phone went meanwhile
    this._install('installing', `Installing on ${c.name}…`);
    const r = await this.adb.run(['-s', serial, 'install', '-r', apk], { timeout: 180000 });
    if (!this._live(epoch) || this.serial !== serial) return;
    const text = `${r.out}${r.err}`.trim();
    if (!/Success/.test(text)) {
      const why = /INSTALL_FAILED_USER_RESTRICTED/.test(text) ? 'The phone refused: allow “Install via USB” in Developer options (Xiaomi), then try again.'
        : (text.split('\n').pop() || 'no answer');
      return this._install('failed', `Couldn’t install (${why})`, { key: 'Couldn’t install ({error})', vars: { error: /INSTALL_FAILED_USER_RESTRICTED/.test(text) ? { key: why } : text.split('\n').pop() || { key: 'no answer' } } });
    }
    await this.adb.shell(serial, `cmd notification allow_listener ${APP_ID}/${APP_ID}.NotifListener`, { timeout: 8000 });
    if (!this._live(epoch) || this.serial !== serial) return;
    await this.adb.shell(serial, `am start -n ${APP_ID}/.HomeActivity 2>&1 | grep -q Error && am start -n ${APP_ID}/.MainActivity`, { timeout: 8000 });
    if (!this._live(epoch) || this.serial !== serial) return;
    this._install('done', 'Installed. The phone’s notifications can show here now.', { key: 'Installed. The phone’s notifications can show here now.' });
    setTimeout(() => { if (this._live(epoch)) this.phone.connect(id); }, 3000); // the app restarted: ask it to come back
  }

  _install(state, message, presentation) {
    this.install = { state, message };
    this.emit('change');
    if (state !== 'installing') this.emit('popup', state === 'done' ? 'driven' : 'home', presentation || message);
  }

  // ---- the Mac's mouse and keyboard on the phone (Kvm drives us) ----

  drives() {
    return isPhone(this.server.current);
  }

  _display() {
    const info = this.phone.info;
    return info && info.display;
  }

  handle(m) {
    // A pinch's fingers are down (shared/pinch.js): the pointer and the wheel wait; a click or a
    // key lifts them first.
    if (this.pinch && this.pinch.active) {
      if (m.t === T.K_MOVE || m.t === T.K_WHEEL) return;
      if (m.t === T.K_DOWN || m.t === T.K_KEY_DOWN || m.t === T.KVM_TAKE || m.t === T.KVM_RELEASE) this.pinch.cancel();
    }
    switch (m.t) {
      case T.KVM_TAKE: return this._take(m);
      case T.KVM_RELEASE: return this._kvmEnd(false);
      case T.K_MOVE: return this._move(m);
      case T.K_DOWN: case T.K_UP: return this._button(m);
      case T.K_WHEEL: return this._wheel(m);
      case T.K_KEY_DOWN: case T.K_KEY_UP: return this._key(m);
      case T.K_GESTURE: return this._gesture(m);
      case T.KVM_LOCK: if (this.kvm) this.kvm.locked = m.on === true; return; // cursor lock: the way back isn't taken
      default: break;
    }
  }

  // Where the Mac's input goes: wireless debugging (scrcpy), else the phone itself.
  // Where the phone's wireless debugging is reached: the session's own address while it's on a
  // network (on a direct Wi-Fi link the Wi-Fi address the phone reports is on another network,
  // or it has none), else that one (the session on the cable or Bluetooth, 127.0.0.1).
  adbAddress() {
    const c = this.server.current;
    const a = this.phone.adb || {};
    const onNet = c && c.address && c.address !== '127.0.0.1' && c.address !== '::1' && c.transport !== 'ble';
    return (onNet ? c.address.replace(/^::ffff:/, '') : '') || a.address || (c && c.address) || '';
  }

  // settings.phone.input 'phone': always the phone itself (its Accessibility service), on Wi-Fi too.
  get ctl() {
    if (!this.viaPhone && this.control && !this.control.closed) return this.control;
    return this.phoneInput ? this.input : null;
  }

  // The input choice changed here: to the phone, so its toggle shows the same.
  tellVia() {
    if (isPhone(this.server.current)) this.server.sendToClient({ t: T.PHONE_INPUT_VIA, via: this.inputMode });
  }

  get viaPhone() {
    return (this.getSettings().phone || {}).input === 'phone';
  }

  // 'auto' until one is picked (here or on the phone): ADB once wireless debugging is ready, else
  // Accessibility, whose permission the phone asks for only then. An 'adb' saved before it could
  // be picked is 'auto'.
  get inputMode() {
    const ph = this.getSettings().phone || {};
    return ph.input === 'phone' ? 'phone' : ph.input === 'adb' && ph.inputPicked ? 'adb' : 'auto';
  }

  // What the mouse and keyboard go through now, for the window's toggle.
  get inputVia() {
    const m = this.inputMode;
    return m === 'auto' ? (this.state === 'ready' ? 'adb' : 'phone') : m;
  }

  // ---- ADB or Native (shared/phonemodes.js) ----

  get mirrorMode() {
    return Modes.picked(this.getSettings().phone, 'mirror');
  }

  get soundMode() {
    return Modes.picked(this.getSettings().phone, 'soundVia');
  }

  // The phone's app shares its screen itself (phone.info caps; an older one doesn't say).
  get nativeMirrorOk() {
    return Modes.caps(this.phone.info).has('mirror.native');
  }

  get mirrorVia() {
    if (this.server.current && this.server.current.os === P.OS.IOS) return 'native'; // the iPhone's Share Screen: its only way
    return Modes.resolve(this.mirrorMode, { adbReady: this.state === 'ready', nativeOk: this.nativeMirrorOk });
  }

  get soundVia() {
    return Modes.resolve(this.soundMode, { adbReady: this.state === 'ready' });
  }

  // ReZume on, taking the phone's apps into windows here (shared/rezume.js DEFAULTS: apps, mirror on).
  _rzApps() {
    const rz = this.getSettings().rezume || {};
    return !!rz.on && rz.receive !== false && rz.apps !== false && rz.mirror !== false;
  }

  // Wireless debugging is wanted now: switched on, looked for, asked for (see phonemodes.js).
  get need() {
    const c = this.server.current;
    if (!isPhone(c)) return false;
    const audio = this.getSettings().audio || {};
    const views = this.views ? this.views.list() : [];
    const adbOnly = views.some((v) => v.kind === 'app' || v.kind === 'camera') || !!audio.micReceive
      || !!(this.install && this.install.state === 'installing')
      || (this.mirrorVia === 'adb' && views.some((v) => v.kind === 'screen'));
    return Modes.need({ ph: this.getSettings().phone, known: this.known.has(c.deviceId), setup: this.setup, adbOnly });
  }

  // Connection's Try Again / Set Up: set it up now, wanted or not.
  retry() {
    this.setup = true;
    this._tellPhone();
    this._kick();
  }

  // A choice changed (here or on the phone): the phone hears whether it's still needed, the sound
  // goes the new way, and the bridge looks again.
  modesChanged() {
    this._tellPhone();
    this._sound();
    this._kick();
    this.emit('change');
  }

  _take(m) {
    const d = this._display();
    if ((!this.ctl && !this.rest.resting) || !d) {
      setImmediate(() => this.server.inject({ t: T.KVM_REFUSE, route: m.route, why: P.REFUSE.NOT_ALLOWED }));
      if (d && (this.viaPhone || (this.state !== 'ready' && this.inputMode !== 'adb'))) { // no wireless debugging (Bluetooth), or chosen: the phone does it itself, once allowed
        this.server.sendToClient({ t: T.PHONE_INPUT_ASK });
        this.emit('popup', 'home', { key: 'On the phone, allow TwinDesk to control it (the notification there)' });
      } else {
        this.emit('popup', 'home', { key: this.state === 'ready' ? 'The phone isn’t ready yet' : 'Set up wireless debugging on the Phone page first' });
      }
      return;
    }
    const off = Math.max(0, Math.min(1, Number(m.offset) || 0.5));
    const side = m.side || 'left';
    const x = side === 'left' ? 0 : side === 'right' ? d.w - 1 : off * (d.w - 1);
    const y = side === 'top' ? 0 : side === 'bottom' ? d.h - 1 : off * (d.h - 1);
    this.kvm = { route: m.route, x, y, side, push: 0, buttons: 0, mouse: m.mouse !== false };
    this.keys.clear();
    if (this.inputBlocked) this.emit('popup', 'home', { key: INPUT_BLOCKED });
    // Answer after Kvm's _take returns: it starts its "no answer" timer right after sending kvm.take.
    setImmediate(() => this.server.inject({ t: T.KVM_ACCEPT, route: m.route }));
    // The screen on for the pointer, and the PIN pad when it's locked (shared/phonewake.js).
    (this.phoneWake || (this.phoneWake = new (require('../shared/phonewake.js').PhoneWake)(this))).take();
    this._hover();
    this.rest.took();
    this.emit('change');
  }

  // The pointer is where we say; the app draws it there.
  _pointer(on) {
    const k = this.kvm;
    const now = Date.now();
    const gap = this.ctl === this.input ? 40 : 16; // through the session (maybe Bluetooth): fewer
    if (on && now - (this.lastPointer || 0) < gap) {
      clearTimeout(this.pointerTimer);
      this.pointerTimer = setTimeout(() => this._pointer(true), gap);
      return;
    }
    this.lastPointer = now;
    this.server.sendToClient(on && k ? { t: T.PHONE_POINTER, on: true, x: Math.round(k.x), y: Math.round(k.y) } : { t: T.PHONE_POINTER, on: false });
  }

  _hover() {
    const k = this.kvm;
    const d = this._display();
    if (!k || !d || !this.ctl) return;
    if (k.buttons) this.ctl.mouse(ACTION.MOVE, k.x, k.y, d.w, d.h, 0, k.buttons);
    else if ((this.getSettings().phone || {}).hover !== false) this.ctl.mouse(ACTION.HOVER_MOVE, k.x, k.y, d.w, d.h, 0, 0); // Phone › Hover (#330)
    this._pointer(true);
  }

  _move(m) {
    const k = this.kvm;
    const d = this._display();
    if (!k || !d || !k.mouse) return;
    const cfg = this.getSettings().kvm;
    const scale = Math.max(1, Math.min(3.5, (d.dpi || 420) / 160)) * (cfg.speed || 1);
    const dx = (Number(m.dx) || 0) * scale;
    const dy = (Number(m.dy) || 0) * scale;
    // Back over the edge toward the Mac (after a little push, the resistance).
    const back = { left: [dx, k.x <= 0, -1], right: [dx, k.x >= d.w - 1, 1], top: [dy, k.y <= 0, -1], bottom: [dy, k.y >= d.h - 1, 1] }[k.side];
    if (back && back[1] && Math.sign(back[0]) === back[2]) {
      k.push += Math.abs(back[0]);
      if (k.push > Math.max(8, (cfg.resistancePx ?? P.RESISTANCE_PX) / 3) && !k.locked) {
        return this._goHome();
      }
    } else k.push = 0;
    k.x = Math.max(0, Math.min(d.w - 1, k.x + dx));
    k.y = Math.max(0, Math.min(d.h - 1, k.y + dy));
    this._hover();
  }

  _goHome() {
    const k = this.kvm;
    const d = this._display();
    if (!k) return;
    const offset = k.side === 'left' || k.side === 'right' ? k.y / Math.max(1, d.h - 1) : k.x / Math.max(1, d.w - 1);
    const route = k.route;
    this._kvmEnd(false);
    this.server.inject({ t: T.KVM_HOME, route, offset });
  }

  _kvmEnd(tellKvm) {
    if (this.pinch) this.pinch.cancel();
    const k = this.kvm;
    if (!k) return;
    const d = this._display();
    if (k.buttons && d && this.ctl) this.ctl.mouse(ACTION.UP, k.x, k.y, d.w, d.h, k.buttons, 0);
    // The pointer leaves: without a hover exit Android keeps a mouse hovering where it was.
    if (d && this.ctl) this.ctl.mouse(ACTION.HOVER_EXIT, k.x, k.y, d.w, d.h, 0, 0);
    for (const code of [...this.keys.held]) this._key({ t: T.K_KEY_UP, code });
    this.kvm = null;
    clearTimeout(this.pointerTimer);
    this._pointer(false);
    if (tellKvm) this.server.inject({ t: T.KVM_HOME, route: k.route });
    this.emit('change');
  }

  _button(m) {
    const k = this.kvm;
    const d = this._display();
    if (!k || !d || !this.ctl) return;
    const down = m.t === T.K_DOWN;
    const b = Number(m.b) | 0;
    // Like scrcpy: right = Back, middle = Home; left (and the side buttons) are the mouse's.
    if (b === 1) return this.ctl.backOrScreenOn(down ? ACTION.DOWN : ACTION.UP);
    if (b === 2) return void (down && this.ctl.tap(ANDROID.HOME));
    if (b === 3) return void (down && this.ctl.tap(ANDROID.BACK));
    const bit = BUTTON[b] || 1;
    if (down) k.buttons |= bit;
    else k.buttons &= ~bit;
    this.ctl.mouse(down ? ACTION.DOWN : ACTION.UP, k.x, k.y, d.w, d.h, bit, k.buttons);
  }

  _wheel(m) {
    const k = this.kvm;
    const d = this._display();
    if (!k || !d || !this.ctl) return;
    const line = m.mode === 'line';
    const rev = this.getSettings().kvm.reverseScroll ? -1 : 1;
    const hs = (-(Number(m.dx) || 0) / (line ? 1 : 40)) * rev;
    const vs = (-(Number(m.dy) || 0) / (line ? 1 : 40)) * rev;
    if (hs || vs) this.ctl.scroll(k.x, k.y, d.w, d.h, hs, vs, k.buttons);
  }

  _key(m) {
    if (!this.kvm || !this.ctl || typeof m.code !== 'string') return;
    const swap = this.server.keySwap(this.getSettings());
    let code = swap ? P.mapKeyFromOtherPlatform(m.code) : m.code;
    const down = m.t === T.K_KEY_DOWN;

    // A dead key (' on US International) types nothing by itself: the next key's text carries it (kvm.js, KeyLayout.press).
    // Text that goes as it is (é, ç) is typed whole where keys can't make it, and its release goes with it.
    const held = this.swallowed || (this.swallowed = new Set());
    if (m.dead) { held.add(m.code); return; }
    if (!down && held.delete(m.code)) return;
    if (down && m.tc && /[^\x00-\x7f]/.test(m.tc) && this.ctl !== this.input && !(this.kbViaPhone) && typeof this.ctl.text === 'function') {
      held.add(m.code);
      return this.ctl.text(m.tc);
    }

    // Enter in a chat app sends (shared/phonechat.js; the setting is the phone windows' one). Its
    // release goes with it. Through the phone's own input (Accessibility) there's no text to type:
    // Shift+Enter is a key there, which it makes a new line itself.
    const pad = !!this.phoneWake && this.phoneWake.key(code, down); // its PIN pad is up: Enter only confirms
    if (!pad && chat.isEnter(code)) {
      if (!down && this.enterEaten) {
        this.enterEaten = false;
        return;
      }
      const views = this.views || {};
      const ctl = this.ctl;
      if (down && chat.enter({
        on: (this.getSettings().phone || {}).enterSends !== false,
        all: (this.getSettings().phone || {}).enterAll === true,
        pkg: views.activeApp,
        shift: this.keys.held.has('ShiftLeft') || this.keys.held.has('ShiftRight'),
        a11y: !!views.a11y,
        phoneSend: (all) => this.server.sendToClient(all ? { t: T.PHONE_SEND, all: true } : { t: T.PHONE_SEND }),
        tap: (k) => this.ctl === ctl && ctl.tap(k),
        text: typeof ctl.text === 'function' ? (t) => ctl.text(t) : null,
      })) {
        this.enterEaten = true;
        return;
      }
    }

    // Phone › Type as a hardware keyboard: a HID keyboard on the phone, its own layout (#123).
    const uhid = (this.getSettings().phone || {}).uhid === true;
    // Else letters by what they type here (an AZERTY Ctrl+A is Ctrl+A there, shared/phonetype.js, #260).
    if (!uhid) code = (this.keyType || (this.keyType = new (require('../shared/phonetype.js').PhoneType)())).fromHelper(code, down, m.ch).code || code;
    const e = this.keys.event(code, down);
    // With the phone's on-screen keyboard hidden, Android would hand a hardware keyboard's keys to that keyboard
    // (and show it): the text goes through the phone's Accessibility instead, whatever the mouse goes through.
    const kb = this.kbViaPhone && !uhid ? this.input : this.ctl;
    if (kb === this.ctl && uhidKey(this.ctl, uhid, code, down)) return;
    if (e) kb.key(down ? ACTION.DOWN : ACTION.UP, e.keycode, e.meta, !uhid && kb === this.input && !chat.isEnter(code) ? m.tc : '');
  }

  _gesture(m) {
    // A pinch: two fingers on the phone (shared/pinch.js, #222).
    if (m.g === 'zoom') return void (this.pinch || (this.pinch = new (require('../shared/pinch.js').Pinch)())).feed(this.ctl, m, this.kvm, this._display());
    // The Mac's 3 and 4-finger swipes arrive as 'dock' and say what they meant when they end.
    let g = m.g;
    if (g === 'dock') {
      if (m.phase !== 'end' || typeof m.mean !== 'string') return;
      g = m.mean;
    } else if (!this.ctl || m.phase === 'begin' || m.phase === 'change') return;
    if (!this.ctl) return;
    // What each Mac gesture does on the phone (phone.in, through Accessibility): swipe up = recent apps,
    // down = notifications, sideways = the app before, spread = home, pinch in = home; two fingers sideways = Back.
    const system = { back: 'back', overview: 'recents', appWindows: 'notifications', spaceLeft: 'prevApp', spaceRight: 'prevApp', desktop: 'home', launcher: 'home' }[g];
    if (system && this.ctl === this.input && typeof this.input.system === 'function') return this.input.system(system);
    const key = { back: ANDROID.BACK, overview: ANDROID.APP_SWITCH, appWindows: ANDROID.APP_SWITCH, desktop: ANDROID.HOME, launcher: ANDROID.ALL_APPS }[g];
    if (key) this.ctl.tap(key);
  }

  // ---- windows (phoneview.js) ----

  // Options for a new screen/app/camera session, from settings.
  sessionOpts(kind, extra = {}) {
    const ph = this.getSettings().phone || {};
    // direct: Skip adbd over wireless debugging (scrcpy.js); lowLatency: the encoder's low-latency profile.
    const base = { video: true, control: true, maxFps: 60, videoBitRate: (ph.bitrateMbps || 8) * 1000000, direct: !!ph.direct, lowLatency: !!ph.lowLatency };
    if (kind === 'camera') return { ...base, audio: false, stayAwake: true, flex: false, ...extra };
    if (kind === 'screen') return { ...base, audio: !!ph.sound, maxSize: ph.maxSize || 0, stayAwake: true, ...extra };
    return { ...base, audio: false, flex: true, stayAwake: true, ...extra }; // an app window: the screen timeout doesn't end its display (#247)
  }

  async listCameras() {
    const epoch = this._epoch;
    const serial = this.serial;
    if (!serial || this.state !== 'ready') return [];
    try {
      const { Session } = require('./scrcpy');
      const cameras = await Session.listCameras(this.adb, serial);
      if (!this._live(epoch) || this.serial !== serial) return [];
      return cameras;
    } catch (e) {
      console.log('[phone-bridge] listCameras failed:', e && e.message);
      return [];
    }
  }

  setupView() {
    return { state: this.state, message: this.message, pairing: !!this.pairing };
  }
}

module.exports = { PhoneBridge };
