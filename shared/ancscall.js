// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's calls in the app's own call window (callwin.js), with no app on the phone. A call is known from
// either of two links, whichever says it first: ANCS (Bluetooth LE, ancsmanager.js: who rings, Answer and
// Decline), and the hands-free, this computer as the phone's headset (windows/callaudio.js, as for an Android
// phone): the call itself, its time, Mute, End, a number to call, and its sound here or on the phone.
// With a microphone or speaker picked (picks), TwinDesk carries the sound itself (bridge: callbridge.js).
//   new AncsCalls({ ancs, makeAudio?, bridge?, picks?, on() (Talk on this computer), show(hub), close(), onChange })
//   canPick: the call's sound (makeAudio) goes to the picked ones by itself (Linux: linux/callaudio.js)
//   rings(): its calls ring this computer, with or without a microphone here (Answer then leaves the call on the iPhone)
//   apply() after any change; act(r) the window's and the Calls page's buttons; now, talk: state.ancs.
// The hands-free runs only while calls over Bluetooth are on. A call answered on the iPhone keeps its sound
// there: only Answer, Call or the window's button here brings it.
'use strict';

const LIVE = ['dialing', 'talking', 'held'];
const LOOK_MS = 4000; // a pairing's call line comes a moment after the rest: looked for until it's there
const APPLE = /VID&0001004c/i; // Windows' id of a paired Apple device
const NUMBER = /^\+?[\d\s().-]{2,30}$/;

class AncsCalls {
  constructor({ ancs, makeAudio, on, show, close, onChange, soundSettings, bridge, picks, rings, canPick }) {
    Object.assign(this, { canPick: !!canPick, rings: rings || (() => false), picks: picks || (() => ({ mic: '', out: '' })), bridge: bridge ? bridge(() => this._bridged()) : null, soundSettings: soundSettings || null, ancs, makeAudio: makeAudio || null, on: on || (() => true), show, close, onChange: onChange || (() => {}) });
    this.audio = null;
    this.device = ''; // the hands-free device this computer has for it
    this.call = null;
    this.ended = null;
    this.muted = false;
    this.here = false; // where a call's sound is wanted
    this.away = false; // this call was moved to the phone
    this.pickKey = this._key();
    this.was = ''; // the hands-free's state before
    this.wasLinked = false;
    this.entry = null; // the call in the log (ancslog.js)
    this.endTimer = null;
    this.look = null;
    this.gap = null; // ringing stopped: a moment for the hands-free to say it was answered
    ancs.hands = this;
  }

  _key() { const p = this.picks(); return `${p.mic}\n${p.out}`; }

  get picked() { const p = this.picks(); return !!(this.bridge && (p.mic || p.out)); }

  // The sound through the ones picked: for a call answered or made here, and one made on the iPhone, which
  // iOS brings to a headset by itself.
  _carry() {
    if (!this.bridge) return;
    const c = this.call;
    const want = this.picked && c && c.state === 'offhook' && !this.away && (this.here || c.dir === 'out') && this.audio && this.audio.view.state === 'ready';
    if (!want) { if (this.bridge.state !== 'off') this.bridge.stop(); return; }
    if (this.bridge.state !== 'off') return;
    const ui = this.audio.view.ui || {};
    this.bridge.start({ phone: ui.targetName || this.ancs.name || 'iPhone', ...this.picks(), muted: this.muted });
  }

  _bridged() {
    // Nothing to hear or say it through: the iPhone gets its call back, never a silent one.
    if (this.bridge.state === 'failed') { this.away = true; this.lost = this.bridge.why; if (this.audio) this.audio.release(); this.bridge.stop(); }
    if (this.call) this.show(this);
    this.onChange();
  }

  // The call's sound, for the windows.
  _sound() {
    const v = this.audio && this.audio.view;
    if (!v || !this.picked) return v || null;
    return { ...v, state: this.call ? 'ready' : v.state, here: this.bridge.state === 'on', canMove: true, canMute: true };
  }

  // Settings, the link or a pairing changed.
  apply() {
    const a = this.ancs;
    const back = a.linked && !this.wasLinked;
    this.wasLinked = a.linked;
    if (!(this.makeAudio && this.on() && a.wantsCalls)) {
      if (this.audio) { this.audio.stop(); this.audio = null; this._look(false); if (this.bridge) this.bridge.stop(); this._sync(); }
      return;
    }
    const key = this._key();
    const other = key !== this.pickKey;
    this.pickKey = key;
    if (this.audio) {
      if (other) { if (this.bridge) this.bridge.stop(); this._carry(); }
      if ((back || other) && !(this.call && this.call.state === 'offhook')) this.audio.start(a.name || 'iPhone'); // in range again: the call line too
      return;
    }
    try { this.audio = this.makeAudio({ device: () => this.device, save: (id) => { this.device = id; } }); } catch (e) { console.log(`[ancs] calls here: ${e.message}`); }
    if (!this.audio) { this.makeAudio = null; return; }
    this.was = '';
    this.audio.on('change', () => this._audio());
    this.audio.start(a.name || 'iPhone');
  }

  _audio() {
    if (!this.audio) return;
    const v = this.audio.view;
    if (v.state !== this.was) {
      this.was = v.state;
      // Its process starts with calls here, and may start again: told where they go each time it connects.
      if (this.audio.end && (v.state === 'connecting' || v.state === 'ready')) this.audio.transfer(this.here);
      this._look(['needs-pair', 'choose'].includes(v.state));
    }
    if (v.state === 'choose' && !this.device) { // by another name: the one Apple device there is
      const apple = (v.devices || []).filter((d) => APPLE.test(d.id));
      if (apple.length === 1) { this.device = apple[0].id; this.audio.check(); }
    }
    this._sync();
    this._carry();
    this.onChange();
  }

  _look(on) {
    clearInterval(this.look);
    this.look = on ? setInterval(() => { if (this.audio && this.ancs.linked) this.audio.check(); }, LOOK_MS) : null;
    if (this.look && this.look.unref) this.look.unref();
  }

  _name(n) { return n && this.ancs.nameOf ? this.ancs.nameOf(n) : ''; }

  _where(here) {
    this.here = here;
    if (this.audio && this.audio.end) this.audio.transfer(here && !this.picked); // picked: not Windows too
  }

  // ANCS: a call rings, or doesn't any more.
  ring() {
    clearTimeout(this.gap);
    this.gap = null;
    if (!this.ancs.ringing && this.call && this.call.state === 'ringing' && this.audio && this.audio.view.state === 'ready') {
      this.gap = setTimeout(() => { this.gap = null; this._sync(); }, 2000);
      return;
    }
    this._sync();
  }

  _sync() {
    const a = this.audio;
    const st = (a && a.status) || '';
    const who = (a && a.who) || {}; // the hands-free's: {name, number, out}
    const r = this.ancs.ringing;
    const was = this.call;
    const log = this.ancs.log;
    if (LIVE.includes(st)) {
      clearTimeout(this.gap);
      this.gap = null;
      const going = was && was.state === 'offhook';
      const rang = was && was.state === 'ringing';
      const out = going ? was.dir === 'out' : !rang && (st === 'dialing' || !!who.out);
      this.call = { state: 'offhook', dir: out ? 'out' : 'in', name: (was && was.name) || who.name || this._name(who.number), number: (was && was.number) || who.number || '', can: [], held: st === 'held', since: going ? was.since : Date.now() };
      if (!going) { if (!rang || !this.entry) this.entry = log.call({ type: out ? 'out' : 'in' }); log.change(this.entry, { name: this.call.name, number: this.call.number }); }
    } else if (r || st === 'incoming') {
      const same = was && was.state === 'ringing';
      const c = { state: 'ringing', dir: 'in', name: (r && r.name) || (same && was.name) || who.name || this._name(who.number), number: who.number || (same && was.number) || '', can: [], since: same ? was.since : Date.now(), uid: r ? r.uid : same ? was.uid : null };
      if (same && c.name === was.name && c.number === was.number && c.uid === was.uid) return; // nothing new to show
      this.call = c;
      if (!same) this.entry = log.call({ name: c.name, number: c.number }); else log.change(this.entry, { name: c.name, number: c.number });
    } else if (this.gap) return;
    else this.call = null;
    if (!this.call && !was) return;
    if (!was || !this.call || was.state !== this.call.state) console.log(`[ancs] call: ${this.call ? this.call.state : 'over'} (notification ${r ? 'yes' : 'no'}, hands-free ${st || 'silent'})`);
    if (!this.call) {
      this.muted = false;
      this._where(false);
      if (this.away && a) a.start(this.ancs.name || 'iPhone'); // let go of for this call
      this.away = false;
      this._carry();
      if (a) a.mute(false);
      const e = this.entry;
      this.entry = null;
      // Ringing that stopped: iOS doesn't say how (its Missed call comes by itself), so the window goes without a word.
      if (was.state === 'ringing') { this.ended = null; return this.close(); }
      log.change(e, { dur: Math.round((Date.now() - was.since) / 1000) });
      this.ended = { ...was, missed: false };
      clearTimeout(this.endTimer);
      this.endTimer = setTimeout(() => { this.ended = null; }, 2500); // then the window is another phone's again
      if (this.endTimer.unref) this.endTimer.unref();
    } else { clearTimeout(this.endTimer); this.ended = null; }
    this.show(this);
  }

  act(r) {
    if (!r) return;
    const a = this.audio;
    const c = this.call;
    if (r.do === 'sound') { if (this.soundSettings) this.soundSettings(); return; }
    if (r.do === 'connect') { if (a) a.start(this.ancs.name || 'iPhone'); return; }
    if (r.do === 'dial') {
      if (c || !a || !a.dial || a.view.state !== 'ready' || !NUMBER.test(String(r.number || '').trim())) return;
      this._where(true); // called from here: its sound too, where it can be
      return a.dial(String(r.number).trim());
    }
    if (!c) return;
    if (r.do === 'audio') { 
      if (!['here', 'phone'].includes(r.a)) return;
      this.here = r.a === 'here';
      if (!this.picked) { if (a) a.transfer(this.here); return; }
      this.away = !this.here;
      if (this.away) { this.bridge.stop(); a.release(); } else if (a.view.state === 'ready') this._carry(); else a.start(this.ancs.name || 'iPhone');
      this.onChange();
      return this.show(this);
    }
    if (r.do !== 'call') return;
    const ui = a && a.view.ui;
    if (r.a === 'answer' && c.state === 'ringing') {
      this._where(true); // answered here: its sound too
      // Answered as a headset the sound comes along; with no microphone here it's better left to the iPhone.
      if (a && a.answer && a.status === 'incoming' && (c.uid == null || this.picked || !ui || ui.local !== false)) a.answer();
      else if (c.uid != null) this.ancs.callAction(c.uid, 'answer');
    } else if (r.a === 'end') {
      if (c.state === 'ringing') this.ancs.log.change(this.entry, { type: 'rejected' });
      if (c.state === 'ringing' && c.uid != null) this.ancs.callAction(c.uid, 'end');
      else if (a && a.end) a.end();
    } else if (r.a === 'mute' && a) { this.muted = !!r.on; a.mute(this.muted); if (this.bridge) this.bridge.mute(this.muted); this.show(this); this.onChange(); }
  }

  // callwin.js's hub.view, and the Calls page's (UI.callNow)
  get view() {
    return { call: this.call, ended: this.ended, muted: this.muted, audio: this._sound(), callAudio: false, link: null, name: this.ancs.name, callRing: this.rings(), ringOut: this.picks().out };
  }

  // The call going on, for the windows: null without one.
  get now() {
    if (!this.call) return null;
    const v = this._sound();
    return { call: this.call, muted: this.muted, audio: v ? { state: v.state, here: !!v.here, canMove: v.canMove !== false } : null };
  }

  // state.ancs.talk: null where this computer can't be the hands-free
  get talk() {
    if (!this.makeAudio) return null;
    const v = this.audio && this.audio.view;
    return { on: this.on(), state: v ? v.state : 'off', local: v ? !v.ui || v.ui.local !== false : true, error: v && v.ui ? v.ui.error || '' : '', why: v && v.ui ? v.ui.why || '' : '', dial: !!(this.audio && this.audio.dial), sound: !!this.soundSettings, picks: this.bridge || this.canPick ? this.picks() : null };
  }

  stop() { clearTimeout(this.gap); clearTimeout(this.endTimer); this._look(false); if (this.bridge) this.bridge.stop(); if (this.audio) this.audio.stop(); this.audio = null; }
}

module.exports = { AncsCalls };
