// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sound routing per edge (Audio › the mixer): on which of a computer's speakers another computer's
// sound plays, and how loud on each, several at once. One copy per edge, inside each platform's sound
// class (windows/sound.js, linux/sound.js, mac/audio.js); one-to-one is the same with one edge.
//
// The receiver owns the route: settings.audio.routes[sender id] = [{id, vol}] (its speakers, by the
// sound window's device ids). Either side edits it: the receiver on its own page, the sender from its
// mixer with `audio.route {outs}`. The receiver keeps it, plays it and tells the sender what it has:
// `audio.outs {outs: [{id, name}], route, lat}` (its speakers, the route, the delay heard, ms). No
// route: the default speakers at the Volume, as before. An older app ignores both messages.
//
// Keep speakers in sync: the sender says `audio.route {sync: ms}` to every receiver; each holds its
// playback to that total delay (sound-outs.js), so speakers of several computers in one room play
// together instead of echoing. Off: as little delay as each can.
'use strict';

const P = require('./protocol.js');

const T = P.T;
const MAX_OUTS = 8;
const MAX_LIST = 16;
const MAX_ROUTES = 32;
const SYNC_MS = 200;
const BUFFERS = [0, 100, 250]; // settings.audio.buffer, ms of the received sound held back: Low latency, Balanced, Steady (#501)
const normBuffer = (v) => (BUFFERS.includes(v) ? v : 0);

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const vol = (v) => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100) / 100;

// [{id, vol}] or null (not a route).
function normOuts(v) {
  if (!Array.isArray(v)) return null;
  const seen = new Set();
  const out = [];
  for (const o of v) {
    if (!o || typeof o !== 'object') continue;
    const id = str(o.id, 200);
    if (seen.has(id)) continue;
    seen.add(id);
    const delay = Math.max(0, Math.min(1000, Math.round(Number(o.delay) || 0)));
    out.push({ id, vol: vol(o.vol), ...(delay ? { delay } : {}) });
    if (out.length >= MAX_OUTS) break;
  }
  return out;
}

// The speakers a sound window lists: [{id, name}].
function normList(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((o) => o && typeof o.id === 'string').slice(0, MAX_LIST).map((o) => ({ id: str(o.id, 200), name: str(o.name, 120) || 'Speaker', ...(o.def ? { def: true } : {}) }));
}

// settings.audio.routes: {sender id: [{id, vol}]}
function normRoutes(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, outs] of Object.entries(v).slice(0, MAX_ROUTES)) {
    const n = normOuts(outs);
    if (k && k.length <= 200 && n) out[k] = n;
  }
  return out;
}

// One headset connected to both devices (#764): each side names it its own way ("Headphones
// (WH-1000XM5)" here, "WH-1000XM5" on the phone). The name left after the generic words, or ''
// when nothing identifies it (built-in speakers of the same model on two computers are two
// outputs, not one headset: only a headset-like name or a model number counts).
const GENERIC = new Set(['headphones', 'headphone', 'headset', 'speaker', 'speakers', 'default', 'communications', 'bluetooth', 'wireless', 'usb', 'hdmi', 'output', 'device', 'audio', 'stereo', 'handsfree', 'hands', 'free', 'a2dp', 'le', 'the']);
function headsetKey(name) {
  const words = String(name || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const hint = words.some((w) => ['headphones', 'headphone', 'headset', 'earbuds', 'airpods', 'buds', 'bluetooth'].includes(w));
  const key = words.filter((w) => !GENERIC.has(w)).join('');
  return key.length >= 3 && (hint || /\d/.test(key)) ? key : '';
}
const sameHeadset = (a, b) => {
  const ka = headsetKey(a), kb = headsetKey(b);
  return !!ka && !!kb && (ka === kb || (ka.length >= 4 && kb.includes(ka)) || (kb.length >= 4 && ka.includes(kb)));
};

function normSync(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1000, Math.round(n))) : 0;
}

class Routes {
  // send(m): to the peer; toWin(m): to the sound window; peerId(): the peer's device id ('' unknown);
  // cfg(): settings.audio; save(); onChange(); receiving(): its sound plays here now.
  constructor({ send, toWin, peerId, cfg, save = () => {}, onChange = () => {}, receiving = () => false }) {
    Object.assign(this, { send, toWin, peerId, cfg, save, onChange, receiving });
    this.remote = null; // what the receiver told us: {outs, route, lat}
    this.local = { outs: [], lat: 0 }; // what our window plays the peer's sound on
    this.own = []; // this computer's speakers as its settings window lists them (shown before any sound plays)
    this.sync = 0; // the sender's Keep speakers in sync (ms), for its sound here
    this.told = '';
  }

  // The route of the peer's sound here, or null (the default speakers at the Volume).
  route() {
    const id = this.peerId();
    const r = id && this.cfg().routes && this.cfg().routes[id];
    return Array.isArray(r) ? r : null;
  }

  // What plays: the route, else the default speaker at the Volume (so the sender's mixer shows it).
  playing() {
    const r = this.route();
    if (r) return r;
    const list = this.speakers();
    const def = list.find((o) => o.def) || list[0];
    return def ? [{ id: def.id, vol: Math.round((Number(this.cfg().volume) || 0) * 100) / 100 }] : [];
  }

  // The window: where and when to play the peer's sound.
  push() {
    this.toWin({ t: 'route', outs: this.route(), sync: this.sync, buffer: normBuffer(this.cfg().buffer), volume: this.cfg().volume });
  }

  // audio.route from the sender: its pick of our speakers, and/or its sync.
  onRoute(m) {
    if (!m || typeof m !== 'object') return;
    if ('sync' in m) this.sync = normSync(m.sync);
    if (m.clear === true && this.clear()) return; // System default again (an older receiver takes the outs below instead)
    const outs = 'outs' in m ? normOuts(m.outs) : null;
    if (outs && this.setLocal(outs)) return; // kept, played and said
    this.push();
    this.tell(true);
  }

  // Our own page's pick (To this computer), or the sender's: kept, played, said.
  setLocal(outs) {
    const id = this.peerId();
    const n = normOuts(outs);
    if (!id || !n) return false;
    const c = this.cfg();
    c.routes = { ...normRoutes(c.routes), [id]: n };
    this.save();
    this.push();
    this.tell(true);
    this.onChange();
    return true;
  }

  // System default: no route of ours for its sound, the default speaker at the Volume (as before the mixer).
  clear() {
    const id = this.peerId();
    if (!id) return false;
    const c = this.cfg();
    const r = normRoutes(c.routes);
    delete r[id];
    c.routes = r;
    this.save();
    this.push();
    this.tell(true);
    this.onChange();
    return true;
  }

  // audio.outs from the receiver.
  // True when the shared-headset decision changed: the platform re-applies only then.
  onOuts(m) {
    if (!m || typeof m !== 'object') return false;
    const was = this.duplicateSend() || this.duplicateRecv();
    this.remote = { outs: normList(m.outs), route: normOuts(m.route), lat: Math.max(0, Math.min(5000, Math.round(Number(m.lat) || 0))), custom: m.custom === true, choose: typeof m.custom === 'boolean' };
    this.onChange();
    return was !== (this.duplicateSend() || this.duplicateRecv());
  }

  // The window's speakers and delay heard (it lists them when it plays).
  onWin(info) {
    if (!info || typeof info !== 'object') return;
    const next = { outs: normList(info.outs), lat: Math.max(0, Math.round(Number(info.lat) || 0)) };
    const was = this.local;
    this.local = next;
    const listChanged = JSON.stringify(was.outs) !== JSON.stringify(next.outs);
    if (listChanged || Math.abs(was.lat - next.lat) >= 3) {
      this.tell(listChanged);
      this.onChange();
    }
  }

  // Our speakers as the settings window lists them: the sender's mixer shows them before any sound plays.
  // True when the shared-headset decision changed: the platform re-applies only then.
  setOwn(list) {
    const next = normList(list);
    if (JSON.stringify(next) === JSON.stringify(this.own)) return false;
    const was = this.duplicateSend() || this.duplicateRecv();
    this.own = next;
    this.tell();
    this.onChange();
    return was !== (this.duplicateSend() || this.duplicateRecv());
  }

  // Our speakers: the sound window's while it plays, else the settings window's list.
  speakers() {
    return this.local.outs.length ? this.local.outs : this.own;
  }

  // The names a route plays on, from a speaker list; no route: its default speaker.
  _names(list, route) {
    if (!route) { const d = list.find((o) => o.def) || list[0]; return d ? [d.name] : []; }
    return route.map((r) => (list.find((o) => o.id === r.id) || {}).name).filter(Boolean);
  }

  // Sending would only forward our sound to a headset it already reaches directly from here
  // (#764): our default output is that headset and the receiver plays our sound on it too.
  // Muted here while sending is the opposite pick (the forwarded copy is the one heard).
  duplicateSend() {
    if (!this.remote || this.cfg().muteLocal) return false;
    const own = this.speakers();
    const def = own.find((o) => o.def) || own[0];
    const names = this._names(this.remote.outs, this.remote.route);
    return !!def && names.length > 0 && names.every((n) => sameHeadset(def.name, n));
  }

  // The peer's sound already reaches the headset directly from the peer, and we would play the
  // forwarded copy on the same headset: a second, late copy. Its default output is the one its
  // audio.outs names first; ours is where its sound plays here.
  duplicateRecv() {
    if (!this.remote) return false;
    const def = this.remote.outs.find((o) => o.def) || this.remote.outs[0];
    const names = this._names(this.speakers(), this.playing());
    return !!def && names.length > 0 && names.every((n) => sameHeadset(def.name, n));
  }

  // To the sender: our speakers, its route and the delay. Whenever connected, so its mixer lists them
  // all before its sound plays here (said again when they change).
  tell(force) {
    const list = this.speakers();
    if (!list.length) return;
    const route = this.playing();
    const m = { t: T.AUDIO_OUTS, outs: list, route, lat: this.receiving() ? this.local.lat : 0, custom: !!this.route() };
    const key = JSON.stringify(m);
    if (!force && key === this.told) return;
    this.told = key;
    this.send(m);
  }

  // From the sender's mixer: the receiver's speakers for our sound.
  setRemote(outs) {
    const n = normOuts(outs);
    if (!n) return false;
    if (this.remote) this.remote = { ...this.remote, route: n }; // shown at once; the receiver confirms
    this.send({ t: T.AUDIO_ROUTE, outs: n });
    this.onChange();
    return true;
  }

  // From the sender's mixer: the receiver back on its system default. An older receiver ignores clear and
  // takes its default speaker as the route (the same sound, only pinned to that speaker).
  clearRemote() {
    const def = this.remote && (this.remote.outs.find((o) => o.def) || this.remote.outs[0]);
    if (this.remote) this.remote = { ...this.remote, custom: false, route: def ? [{ id: def.id, vol: 1 }] : [] };
    this.send({ t: T.AUDIO_ROUTE, clear: true, ...(def ? { outs: [{ id: def.id, vol: 1 }] } : {}) });
    this.onChange();
    return true;
  }

  // Ours to send: Keep speakers in sync, said to the receiver while we send.
  sayingSync(on) {
    this.send({ t: T.AUDIO_ROUTE, sync: on ? SYNC_MS : 0 });
  }

  // The link went: what the peer said is gone.
  reset() {
    this.remote = null;
    this.sync = 0;
    this.local = { outs: [], lat: 0 };
    this.told = '';
  }

  // The link is up again: what we have, said once more.
  hello() {
    this.told = '';
    this.tell(true);
  }

  view() {
    return { remote: this.remote, local: { outs: this.speakers(), lat: this.local.lat, route: this.playing(), custom: !!this.route() } };
  }
}

module.exports = { Routes, normOuts, normList, normRoutes, normSync, normBuffer, SYNC_MS, MAX_OUTS };
