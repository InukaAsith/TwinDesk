// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The phone's end of the session, shaped as the Mac's phone code (mac/phone.js, phone-bridge.js,
// phoneview.js) uses it: 'client' / 'closed' (ctx) for Android clients, 't:<type>' (msg, ctx) for
// what a phone sends, sendToClient(), inject(), keySwap() and `current` (the phone's server ctx).
//
// A phone is one of many devices (docs/mesh.md), so none of this depends on which device is
// selected: `current` is the phone the user selected when it is a phone, else the most recently
// authenticated phone, else null. Messages go to that phone's own session. Only a phone's messages
// reach the 't:' listeners.
'use strict';

const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');

const isAndroid = (ctx) => !!ctx && P.isPhoneOs(ctx.os);

class PhoneLink extends EventEmitter {
  // hub: hub.js (the sessions and the pooled bus); server: server.js (our host role).
  constructor(hub, server) {
    super();
    this.setMaxListeners(40); // each feature listens once for closed and the like: not a leak
    this.hub = hub;
    this.raw = server;
    this.wired = new Set();
    server.on('client', (ctx) => isAndroid(ctx) && this.emit('client', ctx));
    server.on('closed', (ctx) => isAndroid(ctx) && this.emit('closed', ctx));
    // 't:<type>' listeners: the bus delivers the type from any device; only phones get through.
    this.on('newListener', (ev) => {
      if (typeof ev !== 'string' || !ev.startsWith('t:') || this.wired.has(ev)) return;
      this.wired.add(ev);
      hub.bus.on(ev.slice(2), (m, fromId) => {
        const ctx = this.raw.clients.get(fromId);
        if (isAndroid(ctx)) this.emit(ev, m, ctx);
      });
    });
  }

  // The phone's server ctx: the selected device when it is a phone, else the most recently
  // authenticated phone, else null.
  get current() {
    const sel = this.hub.selectedId ? this.raw.clients.get(this.hub.selectedId) : null;
    if (isAndroid(sel)) return sel;
    let best = null;
    for (const c of this.raw.clients.values()) {
      if (isAndroid(c) && (!best || c.authSeq > best.authSeq)) best = c;
    }
    return best;
  }

  // To that phone's session (its role swap and checks as for any device). Nothing without a phone.
  sendToClient(msg) {
    const c = this.current;
    const s = c && this.hub.sessions.get(c.deviceId);
    if (s) s.send(msg);
  }

  // A message as if that phone had sent it (the phone bridge answers for the phone's input).
  inject(msg) {
    const c = this.current;
    const s = c && this.hub.sessions.get(c.deviceId);
    if (s) s.inject(msg);
  }

  // The phone with this device id when it is connected now, else null.
  ctxOf(id) {
    const c = id ? this.raw.clients.get(id) : null;
    return isAndroid(c) ? c : null;
  }

  // Every phone connected now.
  all() {
    return [...this.raw.clients.values()].filter(isAndroid);
  }

  // The view of one phone: the same API as this object (current, sendToClient, inject, keySwap, 'client',
  // 'closed', 't:<type>') but only that phone, so a bridge, a Phone and a window set can each serve a phone
  // of their own. bind(id) attaches a scoped link made before any phone was there.
  scoped(id = null) {
    return new ScopedPhoneLink(this, id);
  }

  keySwap(settings) {
    const c = this.current;
    return settings.keys.swapCtrlCmd !== false && P.keySwapNeeded(P.OS.WIN, c && c.os);
  }
}

class ScopedPhoneLink extends EventEmitter {
  constructor(parent, id) {
    super();
    this.parent = parent;
    this.id = id;
    this.raw = parent.raw;
    this.hub = parent.hub;
    this.wired = new Set();
    parent.on('client', (ctx) => ctx.deviceId === this.id && this.emit('client', ctx));
    parent.on('closed', (ctx) => ctx.deviceId === this.id && this.emit('closed', ctx));
    this.on('newListener', (ev) => {
      if (typeof ev !== 'string' || !ev.startsWith('t:') || this.wired.has(ev)) return;
      this.wired.add(ev);
      parent.on(ev, (m, ctx) => ctx && ctx.deviceId === this.id && this.emit(ev, m, ctx));
    });
  }

  bind(id) {
    this.id = id;
  }

  get current() {
    return this.parent.ctxOf(this.id);
  }

  sendToClient(msg) {
    const s = this.id && this.hub.sessions.get(this.id);
    if (s && this.current) s.send(msg);
  }

  inject(msg) {
    const s = this.id && this.hub.sessions.get(this.id);
    if (s && this.current) s.inject(msg);
  }

  keySwap(settings) {
    const c = this.current;
    return settings.keys.swapCtrlCmd !== false && P.keySwapNeeded(P.OS.LINUX, c && c.os);
  }
}

module.exports = { PhoneLink, ScopedPhoneLink };
