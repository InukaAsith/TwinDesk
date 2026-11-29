// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which iPhone is which on a USB cable, for the whole mesh. A computer that finds an iPhone or iPad on
// its cable (usbmuxd: its UDID) can't tell which TwinDesk app it is: no app can read its UDID. So it
// asks the app on it, through the cable, once (shared/iosnet.js askLink: "Link this iPhone's cable?"
// on the device), and the app answers with its device id. That link (UDID -> the app's device id)
// goes to every computer of the mesh and is kept there, so any of them knows that iPhone on its own
// cable from then on, without asking again.
//
// Each computer also says which linked iPhones are on its cable now ({phone, udid, control}: control,
// iOS 27 with the cable's picture and input, ../mac/iosusb.js), so the app's iPhone, wherever its app
// is connected, has its screen through the cable of whichever computer has it (shared/phone-relay.js).
//
//   ios.links {links: {UDID: {phone, name, at}}}   every link this computer knows (an unlinked one:
//                                                  phone ''), merged by `at`, the newer one winning
//   ios.cable {phones: [{phone, udid, control}]}    the linked iPhones on this computer's cable now
//
// Both go to a device when its session starts and to every device when they change.
'use strict';

const { EventEmitter } = require('events');
const P = require('./protocol.js');

const T = P.T;
const ID = /^[0-9A-Za-z_-]{8,128}$/;
const norm = (udid) => String(udid || '').toUpperCase().replace(/[^0-9A-F]/g, '');

class IosLinks extends EventEmitter {
  // hub: the mesh hub (bus, device.id); store: {get() -> links, set(links)} (settings.iosLinks);
  // ask(udid) -> Promise<{id, name} | null> (iosnet.askLink); 'change' when anything changed.
  constructor({ hub, store, ask }) {
    super();
    this.hub = hub;
    this.selfId = hub.device.id;
    this.store = store;
    this.ask = ask || (() => Promise.resolve(null));
    this.links = {};
    for (const [u, l] of Object.entries((store && store.get()) || {})) if (this._ok(l)) this.links[norm(u)] = { phone: l.phone, name: String(l.name || '').slice(0, 80), at: Number(l.at) || 0 };
    this.cables = new Map(); // device id -> [{phone, udid, control}] (ours too)
    this.devs = []; // on our cable now: [{udid, name, control, app}]
    this.asked = new Set(); // UDIDs asked while on the cable with the app answering (a "no" isn't asked again until either changes)
    const bus = hub.bus;
    bus.on(T.IOS_LINKS, (m, from) => this._onLinks(m, from));
    bus.on(T.IOS_CABLE, (m, from) => this._onCable(m, from));
    bus.onPeer('welcome', (id) => this._hello(id));
    bus.onPeer('closed', (id) => { if (this.cables.delete(id)) this.emit('change'); });
  }

  _ok(l) {
    return !!l && typeof l === 'object' && (l.phone === '' || ID.test(String(l.phone || ''))) && Number.isFinite(Number(l.at));
  }

  // ---- what the rest asks ----

  phoneOf(udid) {
    const l = this.links[norm(udid)];
    return l && l.phone ? l.phone : '';
  }

  udidOf(phone) {
    for (const [u, l] of Object.entries(this.links)) if (l.phone === phone) return u;
    return '';
  }

  // Where the app's iPhone `phone` is on a cable now: {at (a device id, ours first), udid, control}, or null.
  where(phone) {
    const mine = (this.cables.get(this.selfId) || []).find((c) => c.phone === phone);
    if (mine) return { at: this.selfId, udid: mine.udid, control: mine.control };
    for (const [at, list] of this.cables) {
      const c = list.find((x) => x.phone === phone);
      if (c) return { at, udid: c.udid, control: c.control };
    }
    return null;
  }

  // ---- our cable ----

  // devs: the iPhones and iPads on our cable now, [{udid, name, control (iOS 27), app (TwinDesk answers on it)}].
  // One not linked yet, with the app answering on it: asked once while it stays plugged in.
  local(devs) {
    this.devs = (devs || []).filter((d) => d && d.udid).map((d) => ({ udid: norm(d.udid), name: String(d.name || ''), control: !!d.control, app: !!d.app }));
    // Asked again once it's plugged in again, or once the app answers on it again (it was updated or
    // opened again: an older app closed the question without asking).
    for (const u of [...this.asked]) if (!this.devs.some((d) => d.udid === u && d.app)) this.asked.delete(u);
    for (const d of this.devs) if (!this.phoneOf(d.udid) && d.app && !this.asked.has(d.udid)) this._askLink(d);
    this._cableChanged();
  }

  _askLink(d) {
    this.asked.add(d.udid);
    console.log(`[ios] asking the app on ${d.name || d.udid} to link its cable`);
    this.ask(d.udid).then((r) => {
      if (!r || !ID.test(r.id)) return console.log(`[ios] ${d.name || d.udid}: not linked`);
      console.log(`[ios] ${d.name || d.udid} is ${r.name} (${r.id}): linked`);
      this.link(d.udid, r.id, r.name);
    }, () => {});
  }

  // A change made here is newer than what it replaces even when another computer's clock runs ahead.
  _at(k) {
    return Math.max(Date.now(), ((this.links[k] && this.links[k].at) || 0) + 1);
  }

  link(udid, phone, name) {
    const u = norm(udid);
    // One cable per app: an older link of the same app to another UDID (a new iPhone with the same app data) goes.
    for (const [k, l] of Object.entries(this.links)) if (k !== u && l.phone === phone) this.links[k] = { phone: '', name: l.name, at: this._at(k) };
    this.links[u] = { phone, name: String(name || '').slice(0, 80), at: this._at(u) };
    this._linksChanged();
  }

  unlink(phone) {
    let any = false;
    for (const [k, l] of Object.entries(this.links)) if (l.phone === phone) { this.links[k] = { phone: '', name: l.name, at: this._at(k) }; any = true; }
    if (any) this._linksChanged();
  }

  _mine() {
    return this.devs.filter((d) => this.phoneOf(d.udid)).map((d) => ({ phone: this.phoneOf(d.udid), udid: d.udid, control: d.control }));
  }

  _cableChanged() {
    const mine = this._mine();
    if (JSON.stringify(mine) === JSON.stringify(this.cables.get(this.selfId) || [])) return;
    this.cables.set(this.selfId, mine);
    for (const id of this.hub.bus.connectedIds()) this.hub.bus.send(id, { t: T.IOS_CABLE, phones: mine });
    this.emit('change');
  }

  _linksChanged() {
    if (this.store) this.store.set({ ...this.links });
    for (const id of this.hub.bus.connectedIds()) this.hub.bus.send(id, { t: T.IOS_LINKS, links: this.links });
    this._cableChanged(); // a new link names one on our cable
    this.emit('change');
  }

  // ---- the others ----

  _hello(id) {
    this.hub.bus.send(id, { t: T.IOS_LINKS, links: this.links });
    this.hub.bus.send(id, { t: T.IOS_CABLE, phones: this.cables.get(this.selfId) || [] });
  }

  _onLinks(m) {
    const theirs = m && m.links && typeof m.links === 'object' ? m.links : {};
    let changed = false;
    for (const [u, l] of Object.entries(theirs).slice(0, 200)) {
      const k = norm(u);
      if (!k || !this._ok(l)) continue;
      const mine = this.links[k];
      if (mine && mine.at >= Number(l.at)) continue;
      this.links[k] = { phone: l.phone, name: String(l.name || '').slice(0, 80), at: Number(l.at) };
      changed = true;
    }
    if (changed) this._linksChanged(); // kept, and on to the others (who have it already ignore it)
  }

  _onCable(m, from) {
    const list = (Array.isArray(m && m.phones) ? m.phones : []).slice(0, 20)
      .filter((c) => c && ID.test(String(c.phone || '')) && norm(c.udid))
      .map((c) => ({ phone: c.phone, udid: norm(c.udid), control: !!c.control }));
    if (JSON.stringify(list) === JSON.stringify(this.cables.get(from) || [])) return;
    this.cables.set(from, list);
    console.log(`[ios] cable of ${from}: ${list.map((c) => c.phone + (c.control ? ' (takes input)' : '')).join(', ') || 'none'}`);
    this.emit('change');
  }
}

module.exports = { IosLinks, norm };
