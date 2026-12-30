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

const crypto = require('crypto');
const A = require('./ancs.js');
const { AncsFeed } = require('./ancsfeed.js');
const { AncsLog } = require('./ancslog.js');

// How an iPhone's two links are used (the slider on Home, Connection and in the iPhone app):
//   'app' the TwinDesk app only, 'ancs' Bluetooth only (the app connects when it's opened), 'hybrid' both.
const MODES = ['app', 'hybrid', 'ancs'];
const SIGNALS = ['notif', 'call', 'media', 'battery'];
const anyOf = (a) => SIGNALS.some((k) => a[k]);

// The settings, checked (every platform's settings.js / store.js). Older ones have no mode: a signal on
// means both links, as it was.
function clean(a) {
  a = a && typeof a === 'object' ? a : {};
  const out = {};
  for (const k of SIGNALS) out[k] = a[k] === true;
  out.talk = a.talk !== false; // an iPhone's call answered here goes on here, where that's possible (ancscall.js)
  out.ring = a.ring !== false; // its calls ring this computer (callwin.js), with or without a microphone here
  for (const k of ['mic', 'out']) out[k] = typeof a[k] === 'string' ? a[k].slice(0, 200) : ''; // that call's microphone and speaker, by name; '' as Windows has them
  out.book = a.book === true; // the iPhone allowed its contacts here (ancsbook.js): read when it links
  out.mode = MODES.includes(a.mode) ? a.mode : anyOf(out) ? 'hybrid' : 'app';
  const d = a.dev && typeof a.dev === 'object' ? a.dev : {};
  out.off = a.off === true; // Disconnect: not linked until Connect, everything else kept
  out.dev = typeof d.addr === 'string' && /^[0-9a-f-]{12,36}$/i.test(d.addr) // the iPhone picked, or the one it last linked to
    ? { addr: d.addr.toLowerCase(), name: String(d.name || '').slice(0, 100) } : null;
  return out;
}

// A change from the window, the two kept in step: a mode with Bluetooth needs a signal (all four, when none
// was on), a signal switched on needs such a mode, and the last one switched off ends it.
function merge(cur, partial) {
  const was = clean(cur);
  const p = partial && typeof partial === 'object' ? partial : {};
  const next = clean({ ...was, ...p });
  if (!('off' in p) && (MODES.includes(p.mode) || p.dev)) next.off = false; // a mode or an iPhone picked: linked again
  if (MODES.includes(p.mode)) {
    if (p.mode !== 'app' && !anyOf(next)) for (const k of SIGNALS) next[k] = true;
    if (p.mode !== 'app' && was.mode === 'app' && !('notif' in p)) next.notif = true; // what the mode is for
  } else if (SIGNALS.some((k) => k in p)) {
    if (!anyOf(next)) next.mode = 'app';
    else if (was.mode === 'app') next.mode = 'hybrid';
  }
  return next;
}

const RETRY = [5, 15, 30, 60, 120]; // seconds until the bridge is tried again after it closed

class Ancs {
  // onChange(): the link, the scan or a live value changed (view). save(dev): the iPhone it linked to.
  // selfRetry: the helper tries again by itself (the Mac's).
  constructor({ helper, getSettings, sinks, onChange, save, selfRetry }) {
    this.onChange = onChange || (() => {});
    this.save = save || (() => {});
    this.selfRetry = !!selfRetry;
    this.linked = false; // the iPhone is really there (ancs.ready), not only asked for
    this.name = '';
    this.why = ''; // why it isn't
    this.ringing = null; // the call ringing there now
    this.log = new AncsLog(); // calls and texts, for the pages
    this.hands = null; // its calls here (ancscall.js)
    this.book = null; // its contacts and past calls (ancsbook.js), where the helper can read them
    this.text = null; // answering its texts (ancstext.js), where the helper can
    this.app = null; // the TwinDesk app there (ancsapp.js)
    this.media = null;
    this.level = null;
    this.caps = null; // what this computer's Bluetooth can do (scan)
    this.found = null; // iPhones paired with this computer (scan), null: not looked, or the helper can't
    this.pair = null; // the Bluetooth pairing going on or just ended (bond)
    this.tries = 0;
    this.timer = null;
    this.helper = helper;
    this.getSettings = getSettings;
    this.sinks = sinks || {};
    this.had = !!(getSettings().ancs || {}).dev; // an iPhone was picked
    this.addr = ''; // the iPhone's Bluetooth address, hex (from BlePhones); '' when unknown
    this.started = ''; // the addr the helper bridge is running for, '' when stopped
    this.feed = new AncsFeed({
      want: this._want(),
      write: (uuid, bytes) => this.helper.send('ancsWrite', { uuid, data: Buffer.from(bytes).toString('base64') }),
      emit: (kind, payload) => this._emit(kind, payload),
    });
    helper.on('event', (name, ev) => this._event(name, ev));
    helper.on('ready', () => { this._down(''); if (this.started) this.started = ''; this._apply(); }); // helper restarted: start the bridge again
    helper.on('exit', () => { if (this._pairing()) this.pair = { ...this.pair, state: 'failed', why: 'helper' }; this._down(''); if (this.started) { this.started = ''; this.feed.onClosed(); } });
  }

  _want() {
    const a = this.getSettings().ancs || {};
    if (a.mode === 'app' || a.off) return { notif: false, call: false, media: false, battery: false }; // the TwinDesk app only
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
    const dev = this.getSettings().ancs.dev;
    if (!dev && this.had) { this.addr = process.platform === 'win32' ? '000000000000' : ''; this.name = ''; } // Unlink: no longer that iPhone (Windows: whichever is paired)
    this.had = !!dev;
    if (dev && !this.selfRetry && dev.addr !== this.addr) { this.addr = dev.addr; this.name = ''; } // another iPhone picked
    this.feed.setWant(this._want());
    this._apply();
    if (this.app) this.app.tell();
  }

  _apply() {
    // While an iPhone is being paired, nothing else here holds its Bluetooth (it got in the pairing's way).
    const target = this._anyOn() && !this._pairing() ? this.addr : '';
    if (this.started === target) return;
    clearTimeout(this.timer);
    if (this.started) { this.started = ''; this.helper.send('ancsStop', {}); this.feed.onClosed(); this._down(''); }
    if (target) {
      const w = this._want();
      this.helper.send('ancsStart', { addr: target, notif: w.notif, call: w.call, media: w.media, battery: w.battery });
      this.started = target;
    }
  }

  _event(name, ev) {
    if (name === 'ancs.caps') { this.caps = { self: !!(ev && ev.selfBond), radio: !!(ev && ev.radio), le: !(ev && ev.le === false), central: !(ev && ev.central === false) }; return this.onChange(); }
    if (name === 'ancs.found') {
      this.found = (ev && Array.isArray(ev.devices) ? ev.devices : []).slice(0, 10).map((d) => ({ addr: String(d.addr || '').toLowerCase(), name: String(d.name || 'iPhone').slice(0, 100), bond: !!d.bond, on: !!d.on }));
      return this.onChange();
    }
    if (name === 'ancs.bond') { this._bond(ev || {}); return this.onChange(); }
    if (name === 'ancs.ready') {
      if (!this.started) return;
      this.tries = 0;
      this.linked = true;
      this.why = '';
      const dev = this.getSettings().ancs.dev;
      this.name = String((ev && ev.name) || (dev && dev.name) || 'iPhone').slice(0, 100);
      if (ev && ev.addr) this.save({ addr: String(ev.addr), name: this.name });
      this.feed.onReady();
      if (this.book) this.book.linked();
      return this.onChange();
    }
    if (name === 'ancs.closed') {
      this.feed.onClosed();
      this._down(String((ev && ev.why) || ''));
      if (this.started && !this.selfRetry) { // it stays wanted: out of range, asleep, Bluetooth off
        clearTimeout(this.timer);
        this.timer = setTimeout(() => { if (this.started) { this.started = ''; this._apply(); } }, RETRY[Math.min(this.tries++, RETRY.length - 1)] * 1000);
        if (this.timer.unref) this.timer.unref();
      }
      return;
    }
    if (name !== 'ancs.data' || !ev) return;
    const uuid = String(ev.uuid || '').toLowerCase();
    let bytes;
    try { bytes = Buffer.from(String(ev.data || ''), 'base64'); } catch (_) { return; }
    if (uuid === A.UUID.notificationSource) this.feed.onNotificationSource(bytes);
    else if (uuid === A.UUID.dataSource) this.feed.onDataSource(bytes);
    else if (uuid === A.UUID.amsEntityUpdate) this.feed.onAmsEntityUpdate(bytes);
    else if (uuid === A.UUID.batteryLevel) this.feed.onBattery(bytes);
  }

  // The link is gone: nothing live is kept.
  _down(why) {
    const was = this.linked || this.media || this.level != null || this.why !== why;
    this.linked = false;
    this.why = why;
    this.media = null;
    this.level = null;
    if (was) this.onChange();
  }

  // What this computer's Bluetooth can do and the iPhones paired with it, asked when a window shows them.
  scan() {
    this.helper.send('ancsCaps', {});
    this.helper.send('ancsFind', {});
  }

  _pairing() { return !!this.pair && Date.now() < this.pair.until + 10000 && ['starting', 'looking', 'pairing'].includes(this.pair.state); }

  // ---- pairing the iPhone over Bluetooth, from TwinDesk itself (windows-helper Bond.cs) ----
  // With the TwinDesk app there: a key the iPhone gets from the QR code (or tell(), its session), advertises
  // with, and is found by. watch: no app, this computer shows itself as an accessory. -> what the popup shows.
  bond(name, { watch = false, tell } = {}) {
    if (this._pairing() && this.pair.watch === watch && Date.now() < this.pair.until) return this.pair;
    const key = watch ? '' : crypto.randomBytes(8).toString('hex');
    const url = watch ? '' : 'twindesk://ancs?' + new URLSearchParams({ k: key, n: name });
    this.pair = { state: 'starting', watch, url, until: Date.now() + 115000, name: '', pin: '', why: '' };
    this._apply(); // the link goes first
    this.helper.send('ancsBond', { key, watch });
    if (tell && !watch) tell({ k: key, n: name });
    this.onChange();
    return this.pair;
  }

  bondStop(tell) {
    if (!this.pair) return;
    this.pair = null;
    this.helper.send('ancsBondStop', {});
    this._apply(); // back as it was
    if (tell) tell({ off: true });
    this.onChange();
  }

  _bond(ev) {
    if (!this.pair || !['looking', 'pairing', 'done', 'failed'].includes(ev.state)) return;
    this.pair = { ...this.pair, state: ev.state, name: String(ev.name || '').slice(0, 100), pin: /^\d{1,6}$/.test(ev.pin) ? ev.pin.padStart(6, '0') : '', why: String(ev.why || '').slice(0, 60) };
    if (ev.state !== 'done') return this._apply(); // failed: the link is back as it was
    if (/^[0-9a-f]{12}$/i.test(ev.addr || '')) { // that iPhone from now on; the link starts afresh with it
      const addr = ev.addr.toLowerCase();
      this.save({ addr, name: this.pair.name || 'iPhone' });
      this.name = '';
      this.tries = 0;
      this.addr = addr;
    }
    this._apply();
    this.scan();
  }

  // For the windows (state.ancs): the settings, and what's live.
  view(near = []) {
    const a = clean(this.getSettings().ancs);
    return { ...a, running: this.linked, wanted: this._anyOn(), name: this.name || (a.dev && a.dev.name) || '', why: this.why, near, found: this.found, caps: this.caps, bond: this.pair, nowPlaying: this._now(), level: this.level,
      talk: this.hands ? this.hands.talk : null, now: this.hands ? this.hands.now : null, stamp: this.log.stamp + (this.book ? this.book.stamp : 0), unread: this.log.unread,
      contacts: this.book ? { state: this.book.state, count: this.book.contacts.length } : null, app: !!(this.app && this.app.any()), replies: !!this.text };
  }

  // The Calls and Messages pages: {do: 'log'} -> what they list; {do: 'seen', key} | {do: 'clear', what};
  // the rest is the call's (ancscall.js act).
  act(m) {
    if (!m || typeof m !== 'object') return;
    if (m.do === 'log') { const v = this.log.view(); return this.book ? { ...v, calls: this.book.merge(v.calls) } : v; }
    if (m.do === 'contacts') return this.book ? this.book.contacts : [];
    if (m.do === 'pull') return void (this.book && this.book.pull(m.force === true));
    if (m.do === 'media') return void (this.media && this.mediaControl(String(m.a || ''))); // the card on the iPhone's own Home
    if (m.do === 'reply') return this.text ? this.text.reply(m.key, m.text).then((r) => { this.onChange(); return r; }) : { why: 'failed' };
    if (m.do === 'seen') this.log.seen(String(m.key || ''));
    else if (m.do === 'clear') { if (this.book && m.what === 'calls') { this.book.calls = []; this.book.stamp++; } this.log.clear(m.what === 'calls' ? 'calls' : 'texts'); }
    else return void (this.hands && this.hands.act(m));
    this.onChange();
  }

  _emit(kind, payload) {
    if (kind === 'call') {
      const was = this.ringing;
      this.ringing = payload && payload.state === 'ringing' ? payload : null;
      if (!was && !this.ringing) return;
    }
    if (kind === 'media') { this.media = payload && !payload.none ? payload : null; this.onChange(); }
    if (kind === 'battery') { this.level = payload && Number.isFinite(payload.level) ? payload.level : null; this.onChange(); }
    if (kind === 'notif') {
      if (payload.missed) this.log.missed(payload); else this.log.text(payload);
      this.onChange();
      if (payload.old || payload.quiet || !this._want().notif) return; // listed, no toast
    }
    const fn = this.sinks[kind];
    if (typeof fn === 'function') { try { fn(payload); } catch (e) { /* a sink must never stop the feed */ } }
  }

  // ---- controls from the UI ----
  mediaControl(a) { this.feed.mediaControl(a); }
  callAction(uid, a) { this.feed.callAction(uid, a); }

  // What plays, for the media card (state.phoneMedia): the TwinDesk app's when it says something, else this.
  phoneMedia(view) {
    if ((view && view.now) || !this.media) return view;
    return { on: true, why: '', now: this._now(), ancs: true }; // ancs: shown by the Bluetooth side's own switch (Now playing), not Audio's
  }

  // What the iPhone plays, as the media card takes it (shared/nowplaying.js's); null: nothing.
  _now() {
    const m = this.media;
    return m && { title: m.title, artist: m.artist, album: m.album, app: '', appName: m.appName, next: true, prev: true, playing: m.playing, position: m.position * 1000, duration: m.duration * 1000, at: m.positionAt, speed: 1, seek: false, art: '' };
  }

  // Its buttons: true when they were for this.
  mediaButton(view, a) {
    if (this.phoneMedia(view) === view) return false;
    this.mediaControl(a);
    return true;
  }

  // A caller's name from the contacts, when the call says only the number.
  nameOf(number) { return this.book ? this.book.nameOf(number) : ''; }

  // Calls over Bluetooth are on, with an iPhone to take them from (ancscall.js).
  get wantsCalls() { return this._want().call && !!this.addr && !this._pairing(); }

  get running() { return !!this.started; }
}

module.exports = { Ancs, clean, merge, MODES };
