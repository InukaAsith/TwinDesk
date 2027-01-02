// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The state machine over shared/ancs.js: it takes the raw ANCS/AMS/Battery characteristic bytes the
// native helper forwards and turns them into TwinDesk's own signals — a notification, an incoming
// call, now-playing, or a battery level — and it issues the writes the protocol needs back (ask for a
// notification's attributes, subscribe to the media entities, control point actions). No Bluetooth and
// no I/O: `write(uuid, bytes)` hands bytes to the helper, `emit(kind, payload)` hands a finished signal
// to windows/main.js (and the Mac/Linux equivalents) to route into the existing notif/call/media/
// battery UI. Everything here is opt-in and off by default (it needs a second BLE link to the iPhone,
// which can disturb the main one): `want` says which of the four signals are turned on.
'use strict';

const A = require('./ancs.js');
const { when } = require('./ancslog.js');

const DEFAULT_WANT = { notif: true, call: true, media: true, battery: true };

class AncsFeed {
  constructor(opts) {
    opts = opts || {};
    this.write = typeof opts.write === 'function' ? opts.write : () => {};
    this.emit = typeof opts.emit === 'function' ? opts.emit : () => {};
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.maxLen = opts.maxLen == null ? 1024 : opts.maxLen | 0;
    this.want = { ...DEFAULT_WANT, ...(opts.want || {}) };
    this.reset();
  }

  // Which signals are on (notif/call/media/battery); applied live. Turning media on (re)subscribes.
  setWant(want) {
    const was = this.want;
    this.want = { ...this.want, ...(want || {}) };
    if (this.ready && this.want.media && !was.media) this._subscribeMedia();
  }

  reset() {
    this.ready = false;
    this.pending = new Map(); // notificationUID -> { category, call } awaiting its Data Source attributes
    this.calls = new Map(); // notificationUID -> { name, number } of calls ringing now
    this.appNames = new Map(); // appId -> display name (filled lazily by Get App Attributes)
    this.appAsked = new Set(); // appIds a name has already been requested for
    this.track = { title: '', artist: '', album: '', duration: 0 }; // seconds for duration
    this.player = { name: '', playing: false, elapsed: 0, at: 0 };
  }

  // The link is up (bonded and the ANCS/AMS/Battery characteristics are subscribed by the helper).
  onReady() {
    this.ready = true;
    if (this.want.media) this._subscribeMedia();
  }

  // The link dropped: forget per-connection state, keep the app-name cache (it's device-wide).
  onClosed() {
    const names = this.appNames;
    this.reset();
    this.appNames = names;
    if (this.calls.size === 0) this.emit('call', { state: 'idle' }); // clear a stale ringing card
  }

  _subscribeMedia() {
    // Subscribe to the Player (name + playback) and the Track (artist/album/title/duration).
    this.write(A.UUID.amsEntityUpdate, A.buildAmsSubscribe(A.AMS_ENTITY.PLAYER, [A.AMS_PLAYER.NAME, A.AMS_PLAYER.PLAYBACK_INFO]));
    this.write(A.UUID.amsEntityUpdate, A.buildAmsSubscribe(A.AMS_ENTITY.TRACK, [A.AMS_TRACK.ARTIST, A.AMS_TRACK.ALBUM, A.AMS_TRACK.TITLE, A.AMS_TRACK.DURATION]));
  }

  // ---- ANCS ----

  // A Notification Source notify (8 bytes). Added/Modified → ask for attributes; Removed → clear.
  onNotificationSource(bytes) {
    const ns = A.parseNotificationSource(bytes);
    if (!ns) return;
    const isCall = ns.categoryId === A.CATEGORY.INCOMING_CALL;
    if (ns.event === 'removed') {
      if (this.calls.has(ns.uid)) {
        this.calls.delete(ns.uid);
        if (this.calls.size === 0) this.emit('call', { state: 'idle' });
      }
      this.pending.delete(ns.uid);
      return;
    }
    if (isCall) {
      if (!this.want.call) return;
    } else {
      const missed = ns.categoryId === A.CATEGORY.MISSED_CALL;
      if (!(this.want.notif || (missed && this.want.call))) return;
      // No toast for silenced or already-there ones; missed calls and messages are still listed (ancslog.js).
      if ((ns.flags.silent || ns.flags.preExisting) && !missed && ns.categoryId !== A.CATEGORY.SOCIAL) return;
    }
    // Remember what this uid is, then ask for its attributes; the Data Source reply finishes it.
    this.pending.set(ns.uid, { category: ns.categoryId, call: isCall, flags: ns.flags });
    const want = isCall ? ['appId', 'title', 'subtitle'] : ['appId', 'title', 'subtitle', 'message', 'date'];
    this.write(A.UUID.controlPoint, A.buildGetNotificationAttributes(ns.uid, want, this.maxLen));
  }

  // A Data Source notify: the attributes we asked for (a notification's, or an app's display name).
  onDataSource(bytes) {
    const ds = A.parseDataSource(bytes);
    if (!ds) return;
    if (ds.command === 'app') {
      if (ds.appId) this.appNames.set(ds.appId, (ds.attrs.displayName || '').trim());
      return;
    }
    if (ds.command !== 'notif') return;
    const info = this.pending.get(ds.uid);
    this.pending.delete(ds.uid);
    if (!info) return; // we never asked for this, or it was removed meanwhile
    const a = ds.attrs || {};
    const appId = (a.appId || '').trim();
    this._ensureAppName(appId);
    if (info.call) {
      const name = (a.title || a.subtitle || '').trim();
      this.calls.set(ds.uid, { name });
      this.emit('call', { state: 'ringing', dir: 'in', name, number: '', uid: ds.uid, can: this._callActions(info.flags) });
      return;
    }
    this.emit('notif', {
      id: 'ancs:' + ds.uid,
      uid: ds.uid,
      app: appId,
      appName: this.appNames.get(appId) || '',
      title: (a.title || '').trim(),
      subtitle: (a.subtitle || '').trim(),
      body: (a.message || '').trim(),
      at: when(a.date, this.now()),
      ...(info.category === A.CATEGORY.MISSED_CALL ? { missed: true } : {}),
      ...(info.flags.preExisting ? { old: true } : {}),
      ...(info.flags.silent ? { quiet: true } : {}),
    });
  }

  // Which actions a ringing call offers, from its notification's action flags.
  _callActions(flags) {
    const can = [];
    if (flags && flags.positiveAction) can.push('answer');
    if (flags && flags.negativeAction) can.push('end');
    return can;
  }

  // Ask once for an app's human-readable name (used to label future notifications from it).
  _ensureAppName(appId) {
    if (!appId || this.appNames.has(appId) || this.appAsked.has(appId)) return;
    this.appAsked.add(appId);
    this.write(A.UUID.controlPoint, A.buildGetAppAttributes(appId));
  }

  // ---- AMS (now-playing) ----

  onAmsEntityUpdate(bytes) {
    if (!this.want.media) return;
    const up = A.parseAmsEntityUpdate(bytes);
    if (!up || !up.attr) return;
    if (up.entity === 'track') {
      if (up.attr === 'duration') this.track.duration = parseFloat(up.value) || 0;
      else this.track[up.attr] = up.value; // title / artist / album
    } else if (up.entity === 'player') {
      if (up.attr === 'name') this.player.name = up.value;
      else if (up.attr === 'playbackInfo') {
        const pb = A.parsePlaybackInfo(up.value);
        if (pb) { this.player.playing = pb.playing; this.player.elapsed = pb.elapsed == null ? this.player.elapsed : pb.elapsed; this.player.at = this.now(); }
      }
    } else return; // queue/volume: nothing shown
    this._emitMedia();
  }

  _emitMedia() {
    const t = this.track;
    if (!t.title && !t.artist && !this.player.name) { this.emit('media', { none: true }); return; }
    this.emit('media', {
      title: t.title || '',
      artist: t.artist || '',
      album: t.album || '',
      appName: this.player.name || '',
      playing: !!this.player.playing,
      duration: t.duration || 0, // seconds
      position: this.player.elapsed || 0, // seconds, at `positionAt`
      positionAt: this.player.at || this.now(),
      at: this.now(),
    });
  }

  // ---- Battery ----

  onBattery(bytes) {
    if (!this.want.battery) return;
    const level = A.parseBatteryLevel(bytes);
    if (level == null) return;
    this.emit('battery', { level });
  }

  // ---- controls from the PC UI → the phone ----

  // Media transport from the now-playing card.
  mediaControl(a) {
    const map = { play: 'play', pause: 'pause', toggle: 'toggle_play_pause', next: 'next', prev: 'previous', previous: 'previous' };
    const bytes = A.buildAmsRemoteCommand(map[a] || a);
    if (bytes) this.write(A.UUID.amsRemoteCommand, bytes);
  }

  // Answer or decline a ringing call (ANCS positive/negative action on its notification).
  callAction(uid, a) {
    if (!this.calls.has(uid) && uid != null) { /* may already be gone; still attempt */ }
    this.write(A.UUID.controlPoint, A.buildPerformNotificationAction(uid, a === 'answer' ? 'positive' : 'negative'));
  }

  // Act on a notification (its positive/negative action).
  notifAction(uid, action) {
    this.write(A.UUID.controlPoint, A.buildPerformNotificationAction(uid, action));
  }
}

module.exports = { AncsFeed, DEFAULT_WANT };
