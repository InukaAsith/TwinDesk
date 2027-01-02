// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone on a USB cable: the whole session goes through it, no Wi-Fi needed, and pairing too.
//   - adb sees a phone over USB (USB debugging allowed for this computer) with TwinDesk on it:
//     `adb reverse` makes the phone's 127.0.0.1:<port> this server, and 127.0.0.1:<TURN_PORT> the
//     relay (shared/turn.js), or other ports where the phone's own connections hold those; a
//     broadcast only adb's shell may send (WiredReceiver) tells the app to connect there. Its pinned certificate and token work as over Wi-Fi.
//   - A phone that isn't paired yet pairs through the same port: its pair.start carries the
//     broadcast's nonce, which only this computer and that phone know (knows()), so the request
//     says it's from the cable and asks only for Allow here (pairing.js).
//   - A session from 127.0.0.1 is a wired phone: offers to it carry the relay (server.js), and
//     this Mac's own WebRTC uses it too (stream.js, audio.js), so the screen and sound go through
//     adb as TCP. The phone tells which USB device it is (phone.wired with the broadcast's nonce),
//     and the bridge drives that one (phone-bridge.js wiredSerial).
//   - Unplugged: the phone's session drops and it resumes over Wi-Fi by itself.
// Plugging in connects once; Disconnect is respected until the cable is plugged in again.
//
// Events: 'change'.
'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const phoneHop = require('../shared/phonehop.js');
const { TurnThread } = require('../shared/turn.js');
const P = require('../shared/protocol.js');
const usbadb = require('../shared/usbadb.js');

const { APP_ID, part } = require('../shared/androidapp.js');
const TURN_PORT = 47802;
const POLL_MS = 2000;
const RETRY_MS = 15000; // a phone without TwinDesk (or not answering yet) is looked at again after this
const TCPIP_PORT = 5555; // adb's TCP mode, where phone-bridge.js reaches the phone on a direct Wi-Fi link

// TWINDESK_EMULATOR=1 (development): this computer's Android emulator counts as a phone on a cable.
const EMU = process.env.TWINDESK_EMULATOR === '1';
const isUsb = (serial) => !/[:]/.test(serial) && (EMU || !serial.startsWith('emulator-')) && !serial.includes('._adb-tls');
const isLoopback = (a) => a === '127.0.0.1' || a === '::1';

class Wired extends EventEmitter {
  // getName: this computer's name, for a phone that pairs through the cable.
  constructor({ adb, raw, peer, getId, getName }) {
    super();
    Object.assign(this, { adb, raw, peer, getId, getName });
    this.plugged = new Map(); // USB serial -> {nonce, at, linked}
    this.byDevice = new Map(); // phone deviceId -> USB serial (from phone.wired)
    this.asked = new WeakSet(); // sessions (ctx) not on the cable that were asked onto it once
    this.turn = new TurnThread({ port: TURN_PORT });
    this.turnOk = false;
    this.phoneTurn = TURN_PORT; // the relay's port on the phone's side of adb reverse
    // Every session from 127.0.0.1 is a phone through adb reverse: its WebRTC uses the relay.
    raw.iceFor = (ctx) => this._iceFor(ctx);
    peer.on('t:phone.wired', (m, ctx) => {
      const hit = [...this.plugged].find(([, p]) => p.nonce && p.nonce === m.nonce);
      if (!hit || !ctx.deviceId) return;
      this.byDevice.set(ctx.deviceId, hit[0]);
      console.log(`[wired] ${ctx.name} is on the cable (${hit[0]})`);
      this.emit('change');
    });
    this.timer = setInterval(() => this._poll().catch((e) => console.log(`[wired] ${e.message}`)), POLL_MS);
    // adb's device feed (adb.js): a cable phone appearing or going is seen at once, not at the next poll.
    if (this.adb.track) this.adb.track.on('change', () => this._poll().catch((e) => console.log(`[wired] ${e.message}`)));
    usbadb.on('change', () => this._poll().catch((e) => console.log(`[wired] ${e.message}`))); // plugged in or out: at once
  }

  // The USB serial of a phone connected through the cable, or null.
  serialOf(deviceId) {
    const c = this.raw.current;
    if (!c || c.deviceId !== deviceId || !c.ice) return null;
    const s = this.byDevice.get(deviceId);
    return s && this.plugged.has(s) ? s : null;
  }

  get wired() {
    const c = this.raw.current;
    return !!(c && P.isPhoneOs(c.os) && c.ice);
  }

  // A nonce we sent through the cable, to a phone that's still on it.
  knows(nonce) {
    return typeof nonce === 'string' && nonce.length > 0 && [...this.plugged.values()].some((p) => p.nonce === nonce);
  }

  // This phone's USB serial while it's on a cable here, whichever way its session runs (Internet
  // over USB, shared/tether.js), or null.
  cableSerial(deviceId) {
    return deviceId ? this._serialFor(deviceId) : null;
  }

  // The USB serial this phone is on, or null: known from phone.wired, else the only phone on a
  // cable here that isn't known as another.
  _serialFor(deviceId) {
    const known = this.byDevice.get(deviceId);
    if (known) return this.plugged.has(known) ? known : null;
    const taken = new Set(this.byDevice.values());
    // A phone without TwinDesk on the cable (one that only shares its internet, say) isn't this one.
    const free = [...this.plugged.keys()].filter((s) => !taken.has(s) && !(this.plugged.get(s) || {}).noApp);
    return free.length === 1 ? free[0] : null;
  }

  // TwinDesk isn't on the phone on this cable: kept as plugged (looked at again after RETRY_MS), never
  // taken for the phone a session is with.
  _noApp(serial) {
    const p = this.plugged.get(serial) || { nonce: '', linked: false };
    this.plugged.set(serial, { ...p, at: Date.now(), noApp: true });
    if (!p.noApp) this.emit('change');
  }

  // The session with this phone is on Bluetooth or Wi-Fi while it's on a cable here: ask it onto
  // the cable (netlink.js asks this before making a direct Wi-Fi link). False: no cable for it.
  toCable(deviceId) {
    const s = this._serialFor(deviceId);
    if (!s) return false;
    const p = this.plugged.get(s);
    if (!p || Date.now() - p.at > 5000) this._invite(s).catch((e) => console.log(`[wired] ${e.message}`));
    return true;
  }

  // The tile was clicked with the phone on the cable: ask it through the cable again.
  connect(deviceId) {
    const s = this.byDevice.get(deviceId);
    if (!s || !this.plugged.has(s)) return false;
    this._invite(s).catch(() => {});
    return true;
  }

  // Every session from 127.0.0.1 is a phone through adb reverse: its WebRTC uses the relay. So does a
  // phone through a phone hop (shared/phonehop.js), at the hop's relay address too.
  _iceFor(ctx) {
    if (!P.isPhoneOs(ctx.os) || ctx.transport === 'ble') return null;
    const hop = phoneHop.match(ctx.address);
    if (!isLoopback(ctx.address) && !hop) return null;
    if (!this.turnOk) {
      if (hop) this._relay(); // _hopIce() gives it to the session once it's up
      return null;
    }
    return phoneHop.ice(this._ice(), hop);
  }

  // A session through a phone hop that began before the relay was up (or the hop): the relay now.
  _hopIce() {
    for (const c of [this.raw.current]) {
      if (c && !c.ice && phoneHop.match(c.address)) c.ice = this._iceFor(c);
    }
  }

  async _poll() {
    this._hopIce();
    if (this.polling || !this.adb.available) return;
    this.polling = true;
    try {
      // adb only for a phone that's here: linked now, or one with USB debugging on the cable
      // (asked of the system, not adb). Until then no adb server runs.
      const linked = !!(this.raw.current && this.raw.current.os === P.OS.ANDROID);
      const here = linked || EMU || await usbadb.present();
      const usb = !here ? [] : (await this.adb.devices()).filter((d) => d.state === 'device' && isUsb(d.serial)).map((d) => d.serial);
      for (const s of [...this.plugged.keys()]) {
        if (usb.includes(s)) continue;
        this.plugged.delete(s);
        for (const [id, x] of this.byDevice) if (x === s) this.byDevice.delete(id);
        console.log(`[wired] ${s} unplugged`);
        this.emit('change');
      }
      if (usb.length) await this._relay(); // started for the first phone on the cable, kept from then on
      // A session with a phone that's on a cable here but not through it (it came back over
      // Bluetooth or Wi-Fi after its app restarted, say): asked onto the cable, once per session.
      const c = this.raw.current;
      const offCable = c && c.os === P.OS.ANDROID && !(isLoopback(c.address) && c.transport !== 'ble') && !this.asked.has(c);
      for (const s of usb) {
        const p = this.plugged.get(s);
        if (p && p.linked && offCable && this._serialFor(c.deviceId) === s && Date.now() - p.at > RETRY_MS) {
          this.asked.add(c);
          console.log(`[wired] ${c.name} is on the cable but not through it`);
          await this._invite(s);
          continue;
        }
        if (p && (p.linked || Date.now() - p.at < RETRY_MS)) continue;
        const fresh = !p;
        this.plugged.set(s, { nonce: p ? p.nonce : '', at: Date.now(), linked: false, noApp: !!(p && p.noApp) });
        if (fresh) this.emit('change');
        await this._invite(s);
      }
    } finally {
      this.polling = false;
    }
  }

  get turnPort() { return TURN_PORT; }

  // The relay for an iPhone on a cable too (iosnet.js): started once, kept from then on.
  relay() { return this._relay(); }

  _relay() {
    if (!this.relayStart) {
      this.relayStart = this.turn.start().then(() => { this.turnOk = true; }, (e) => {
        console.error(`[wired] relay on ${TURN_PORT}: ${e.message}`);
        this.relayStart = null; // tried again with the next poll
      });
    }
    return this.relayStart;
  }

  // The relay as both sides reach it: here on TURN_PORT, on the phone on phoneTurn (each side's
  // other address refuses at once).
  _ice() {
    const ice = this.turn.ice();
    const [s] = ice.iceServers;
    if (this.phoneTurn !== TURN_PORT) ice.iceServers.push({ ...s, urls: s.urls.replace(`:${TURN_PORT}?`, `:${this.phoneTurn}?`) });
    return ice;
  }

  // The phone's port for `adb reverse` to ours: the same number when it's free there, else one
  // adb picks. Android's own outgoing connections use ports in this range (32768–60999).
  async _reverse(serial, port) {
    const list = await this.adb.run(['-s', serial, 'reverse', '--list'], { timeout: 5000 });
    const m = new RegExp(`tcp:(\\d+) tcp:${port}\\s*$`, 'm').exec(list.out);
    if (m) return Number(m[1]);
    let r;
    for (const p of [port, 0]) {
      r = await this.adb.run(['-s', serial, 'reverse', `tcp:${p}`, `tcp:${port}`], { timeout: 5000 });
      if (!r.code) return p || Number(r.out.trim());
    }
    throw new Error(`adb reverse ${port}: ${(r.err || r.out).trim()}`);
  }

  // TCP mode on, for a direct Wi-Fi link later (Android keeps wireless debugging off there): it
  // stays on until the phone restarts. Switching it on restarts adbd, which ends every adb reverse,
  // so it's done before the session comes onto the cable, not under it.
  async _tcpip(serial) {
    const prop = await this.adb.shell(serial, 'getprop service.adb.tcp.port', { timeout: 4000 });
    if (prop.code || prop.out.trim() === String(TCPIP_PORT)) return;
    console.log(`[wired] ${serial}: adb's TCP mode on (${TCPIP_PORT})`);
    await this.adb.run(['-s', serial, 'tcpip', String(TCPIP_PORT)], { timeout: 8000 });
    await new Promise((r) => setTimeout(r, 1500)); // adbd goes away, then comes back on the cable
    await this.adb.run(['-s', serial, 'wait-for-device'], { timeout: 15000 });
  }

  async _invite(serial) {
    const has = await this.adb.shell(serial, `pm path ${APP_ID}`, { timeout: 5000 });
    if (!/package:/.test(has.out)) return this._noApp(serial);
    await this._tcpip(serial);
    const port = await this._reverse(serial, this.raw.port);
    this.phoneTurn = await this._reverse(serial, TURN_PORT);
    // One per plug-in: a phone still pairing with the last broadcast's nonce keeps it valid.
    const nonce = (this.plugged.get(serial) || {}).nonce || crypto.randomBytes(8).toString('hex');
    const name = `'${String(this.getName() || 'Computer').replace(/'/g, `'\\''`)}'`; // a single-quoted shell word
    // An app that isn't running (never opened, or stopped) may not start its service from a
    // broadcast (Android's background limits), and is frozen before it connects: on the power
    // allowlist for a moment, it may. (Setup puts it there for good once it's paired: phone-bridge.js.)
    await this.adb.shell(serial, `cmd deviceidle tempwhitelist -d 30000 ${APP_ID}`, { timeout: 5000 });
    // Known before the broadcast: the phone may answer (pair.start) before adb returns.
    this.plugged.set(serial, { nonce, at: Date.now(), linked: false });
    const r = await this.adb.shell(serial, `am broadcast -f 32 -n ${part('WiredReceiver')} --es host ${this.getId()} --ei port ${port} --es nonce ${nonce} --es name ${name}`, { timeout: 8000 });
    if (!/Broadcast completed/.test(r.out)) throw new Error(`broadcast: ${(r.out || r.err || '').trim()}`);
    this.plugged.set(serial, { nonce, at: Date.now(), linked: true });
    console.log(`[wired] asked ${serial} to connect through the cable`);
  }

  stop() {
    clearInterval(this.timer);
    this.turn.stop();
  }
}

module.exports = { Wired };
