// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drives the iPhone's own notifications, incoming calls, now-playing and battery over Bluetooth, with
// no app on the phone (ANCS/AMS/Battery). Shared by every platform's main process. The native helper
// (windows-helper Ancs.cs, mac-helper Ancs.swift, linux-helper ancs.c) owns the GATT link and forwards
// the raw bytes; shared/ancsfeed.js is the protocol; this ties the two to the helper and hands each
// finished signal to a sink the platform's main provides (a toast for a notification or call, the phone
// tile for battery, the media controls for now-playing). Strictly opt-in: it starts only while a
// signal is switched on in General AND an iPhone's Bluetooth address is known (it links to the phone
// as its central, the opposite role to the TwinDesk pipe, so it's a second link that can disturb the
// main one). Everything is a no-op until both hold, so it can never affect a phone that isn't using it.
'use strict';

const A = require('./ancs.js');
const { AncsFeed } = require('./ancsfeed.js');

class Ancs {
  constructor({ helper, getSettings, sinks }) {
    this.helper = helper;
    this.getSettings = getSettings;
    this.sinks = sinks || {};
    this.addr = ''; // the iPhone's Bluetooth address, hex (from BlePhones); '' when unknown
    this.started = ''; // the addr the helper bridge is running for, '' when stopped
    this.feed = new AncsFeed({
      want: this._want(),
      write: (uuid, bytes) => this.helper.send('ancsWrite', { uuid, data: Buffer.from(bytes).toString('base64') }),
      emit: (kind, payload) => this._emit(kind, payload),
    });
    helper.on('event', (name, ev) => this._event(name, ev));
    helper.on('ready', () => { if (this.started) { this.started = ''; this._apply(); } }); // helper restarted: start the bridge again
    helper.on('exit', () => { if (this.started) { this.started = ''; this.feed.onClosed(); } });
  }

  _want() {
    const a = this.getSettings().ancs || {};
    return { notif: !!a.notif, call: !!a.call, media: !!a.media, battery: !!a.battery };
  }

  _anyOn() {
    const w = this._want();
    return w.notif || w.call || w.media || w.battery;
  }

  // The current iPhone's Bluetooth address ('' when none, or it isn't on the phone-advertising path).
  // Windows/Linux give a 12-hex MAC; macOS gives a CBPeripheral UUID (hex with dashes), so dashes are
  // allowed and the value is passed through for the native helper to parse — only hex and dashes, so
  // nothing that reaches the helper can be anything but an address.
  setDevice(addr) {
    addr = typeof addr === 'string' && /^[0-9a-fA-F-]+$/.test(addr) && /[0-9a-fA-F]/.test(addr) ? addr.toLowerCase() : '';
    if (addr === this.addr) return;
    this.addr = addr;
    this._apply();
  }

  // A setting changed (the four switches): tell the feed, then start/stop/restart the bridge.
  applySettings() {
    this.feed.setWant(this._want());
    this._apply();
  }

  _apply() {
    const target = this._anyOn() ? this.addr : '';
    if (this.started === target) return;
    if (this.started) { this.helper.send('ancsStop', {}); this.feed.onClosed(); this.started = ''; }
    if (target) {
      const w = this._want();
      this.helper.send('ancsStart', { addr: target, notif: w.notif, call: w.call, media: w.media, battery: w.battery });
      this.started = target;
    }
  }

  _event(name, ev) {
    if (name === 'ancs.ready') return this.feed.onReady();
    if (name === 'ancs.closed') return this.feed.onClosed();
    if (name !== 'ancs.data' || !ev) return;
    const uuid = String(ev.uuid || '').toLowerCase();
    let bytes;
    try { bytes = Buffer.from(String(ev.data || ''), 'base64'); } catch (_) { return; }
    if (uuid === A.UUID.notificationSource) this.feed.onNotificationSource(bytes);
    else if (uuid === A.UUID.dataSource) this.feed.onDataSource(bytes);
    else if (uuid === A.UUID.amsEntityUpdate) this.feed.onAmsEntityUpdate(bytes);
    else if (uuid === A.UUID.batteryLevel) this.feed.onBattery(bytes);
  }

  _emit(kind, payload) {
    const fn = this.sinks[kind];
    if (typeof fn === 'function') { try { fn(payload); } catch (e) { /* a sink must never stop the feed */ } }
  }

  // ---- controls from the UI ----
  mediaControl(a) { this.feed.mediaControl(a); }
  callAction(uid, a) { this.feed.callAction(uid, a); }

  get running() { return !!this.started; }
}

module.exports = { Ancs };
