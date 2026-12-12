// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone hub (Hub.kt on the phone), for the Mac, PC and Linux apps alike: what's left once its pieces became
// plugins. It keeps the four switches (settings.hub: calls, messages, media, files; and Calls' callAudio and
// callPause), the phone's permissions for each (hub.state), Allow (hub.ask), and tells the phone which are on
// (hub.policy) as a session starts and whenever one changes. Required by main.js only once a phone connects or
// one of them is switched on, so a computer that never uses them never loads this.
//
// server: the phone-facing session (mac/peer.js, or phone-link.js): on('client'|'closed'), on('t:<type>'),
// sendToClient(), current.
// Each switch's feature is a plugin, which hub.policy asks (shared/app-hooks.js), so the phone offers it only
// while that plugin runs:
//   Calls (call.*, contacts, the call window)            shared/plugins/calls          phoneCalls
//   the calls' sound over Bluetooth                      shared/plugins/calls (sound)  callSound (bt)
//   Messages (sms.*)                                     shared/plugins/messages       phoneMessages
//   Photos (media.*: the viewer's Copy, Share and Open)  shared/plugins/photos         phonePhotos
//   Photo backup                                         shared/plugins/photo-backup   hubBackup (backup)
//   Phone Files (fs.*, Upload)                           shared/plugins/phone-files    phoneFiles
// Internet over USB and the phone's internet here are the Phone internet plugin's; shared folders with the phone,
// the Phone folders plugin's. They hear the switches as the app's 'settings' event for 'hub'.
//
// Events: 'change' (view); 'unasked' (a Save's exception goes: a new session, Stop, the phone's Forget). A main
// emits 'asked' on it for a plugin's Save (phoneLink.asked), which shared/asked-send.js and the file receivers hear.
'use strict';

const { EventEmitter } = require('events');
const P = require('./protocol.js');
const Hooks = require('./app-hooks.js');

const T = P.T;
const WHAT = ['calls', 'messages', 'media', 'files'];
const isPhone = (ctx) => !!ctx && P.isPhoneOs(ctx.os); // an iPhone answers Photos and Files; Calls and Messages it says it can't
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

class PhoneHub extends EventEmitter {
  constructor({ server, getSettings, save }) {
    super();
    Object.assign(this, { server, getSettings, save });
    this.state = null; // hub.state: the phone's permissions (null: no phone, or one too old to know these)

    server.on('client', (ctx) => isPhone(ctx) && this.started());
    server.on('closed', (ctx) => isPhone(ctx) && this.stopped());
    const on = (t, fn) => server.on(`t:${t}`, (m, ctx) => isPhone(ctx) && fn(m));
    on(T.HUB_STATE, (m) => {
      const perm = (x) => (x && ['ok', 'partial', 'ask', 'none'].includes(x.perm) ? x.perm : 'ask');
      const missing = (x) => (x && Array.isArray(x.missing) ? x.missing.filter((s) => typeof s === 'string').slice(0, 8) : []);
      const bt = m.bt && typeof m.bt === 'object' ? m.bt : {};
      this.state = {
        calls: {
          perm: perm(m.calls), missing: missing(m.calls),
          // The SIMs a call can go out on (two or more), and whether Hold and the keypad can work (CallCompanion.kt).
          sims: m.calls && Array.isArray(m.calls.sims) ? m.calls.sims.filter((x) => x && typeof x.id === 'string').slice(0, 4).map((x) => ({ id: str(x.id, 200), label: str(x.label, 40) })) : [],
          companion: !!(m.calls && m.calls.companion),
        },
        messages: {
          perm: perm(m.messages), missing: missing(m.messages),
          sims: m.messages && Array.isArray(m.messages.sims) ? m.messages.sims.filter((x) => x && Number.isInteger(x.id)).slice(0, 4).map((x) => ({ id: x.id, label: str(x.label, 40) })) : [], // texts' SIMs (two or more)
          mms: !!(m.messages && m.messages.mms), // sends pictures and group texts
        },
        media: { perm: perm(m.media), remove: !!(m.media && m.media.remove), backup: !!(m.media && m.media.backup) }, // remove: takes media.delete; backup: media.index, media.has, media.backup
        files: { perm: perm(m.files) },
        bt: {
          allowed: bt.allowed !== false, radio: bt.radio !== false, name: str(bt.name, 100), bonded: bt.bonded === true ? true : bt.bonded === false ? false : null,
          le: !!bt.le, bonding: !!bt.bonding, forget: !!bt.forget, // le: paired over Bluetooth LE only (no calls' sound through it)
        },
        opens: !!m.opens,
      };
      this.emit('change');
    });
    // Switched on or off on the phone: this computer keeps the setting.
    on(T.HUB_SET, (m) => {
      if (!WHAT.includes(m.what)) return;
      this.settings[m.what] = !!m.on;
      this.save();
      Hooks.emit('settings', 'hub'); // the plugins follow their switch
      this.emit('change');
    });
    // Forget on the phone: it forgot this computer (the Calls plugin's sound forgets it too); a Save's exception goes.
    on(T.HUB_BT, (m) => m.unpair && this.emit('unasked'));
  }

  get settings() {
    return this.getSettings().hub;
  }

  get phone() {
    const c = this.server.current;
    return isPhone(c) ? c : null;
  }

  // A phone's session started (or this was loaded while one is connected).
  started() {
    this.emit('unasked'); // a new connection does not keep the previous Save
    this.state = null;
    this.policy();
    this.emit('change');
  }

  stopped() {
    this.emit('unasked'); // Stop: the Save's files may no longer arrive on this session
    this.state = null;
    this.emit('change');
  }

  // Which the phone offers: each switch, and only while its plugin runs.
  policy() {
    const s = this.settings;
    this.server.sendToClient({
      t: T.HUB_POLICY,
      calls: !!(s.calls && Hooks.call('phoneCalls')), messages: !!(s.messages && Hooks.call('phoneMessages')),
      media: !!(s.media && Hooks.call('phonePhotos')), files: !!(s.files && Hooks.call('phoneFiles')),
      backup: !!(s.media && Hooks.call('hubBackup')), bt: !!(s.calls && Hooks.call('callSound')), // bt: be this computer's hands-free (the Calls plugin's sound, where it can)
    });
  }

  // ---- from the window ----

  // {do: 'set', what, on} | {do: 'opt', callAudio?, callPause?} | {do: 'ask', what}
  act(r) {
    if (!r || typeof r !== 'object') return;
    const s = this.settings;
    switch (r.do) {
      case 'set':
        if (!WHAT.includes(r.what)) return;
        s[r.what] = !!r.on;
        this.save();
        if (this.phone) this.policy();
        Hooks.emit('settings', 'hub'); // the plugins follow their switch
        return this.emit('change');
      case 'opt':
        if (typeof r.callAudio === 'boolean') s.callAudio = r.callAudio; // Calls › Talk and listen here (the Calls plugin's sound)
        if (typeof r.callPause === 'boolean') s.callPause = r.callPause; // Calls › Pause what plays here (the Calls plugin, shared/plugins/calls/callpause.js)
        this.save();
        if (this.phone) this.policy();
        Hooks.emit('settings', 'hub');
        return this.emit('change');
      case 'ask':
        if (WHAT.includes(r.what) || r.what === 'bt') this.server.sendToClient({ t: T.HUB_ASK, what: r.what });
        return;
      default:
    }
  }

  get view() {
    const s = this.settings;
    return {
      calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, callAudio: !!s.callAudio, callPause: !!s.callPause,
      connected: !!this.phone, name: this.phone ? this.phone.name : '',
      supported: !!this.state, // the phone app answered (an older one doesn't know these)
      perm: this.state,
    };
  }
}

module.exports = { PhoneHub };
