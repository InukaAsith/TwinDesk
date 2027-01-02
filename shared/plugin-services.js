// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the newer plugin capabilities do in TwinDesk (docs/plugins.md): actions, events, phone, control, confirm,
// shortcuts, window, phonewindow, crossing, flick, screen and input. One file for all six apps; loaded by shared/plugins-app.js when a plugin that
// asked for one of them starts, so with no such plugin on nothing here exists. Every source of events is watched
// only while a plugin listens to it, once for all of them.
//
//   new PluginServices({ system, deps, net, windows, log })
//     deps()    what this app has now, read at each use (each main's pluginDeps; anything may be missing):
//       settings, save()           its settings, and writing them (the Deck's layout only)
//       actions                    its window's own calls by name (ipc.js): settings change through those alone
//       phones                     {unit(id) → {phone, views}, all}: each phone's stack (*/phones.js); one-to-one: phone, views
//       discovery                  list() → the devices seen around, connected or not
//       notifs, devctl, kvm, helper, fileRecv | drop, files (the sender; unit(id) in Multi-device), api (the Local API's calls)
//       goTab(page)                TwinDesk's window on one of its pages
//       state()                    what its window is told, where actions.getState isn't there (the Mac)
//       shelf({view, add})         File Shelf, with files put on it (showFileShelf)
//       flash()                    Linux: what draws the crossing animation (linux/edgeflash.js); elsewhere the helper does
//       flick                      shared/flick.js: what draws the animation of files over an edge
//       hub() → PhoneHub, phoneCtx(id), clipboard() where Electron's isn't the one (Wayland), t
//       state() → what the window draws, where actions has no getState (Mac); mesh: Multi-device's hub (its links and sessions)
//     net()     plugin-host.js transportOf()
//     windows() shared/plugin-windows.js
//     plugins() {list(), set(id, on)}: the installed plugins and their switches (shared/plugins-app.js)
//   v2(cap, h) → what ctx has under that capability
'use strict';

const crypto = require('crypto');
const path = require('path');
const { execFile } = require('child_process');
const P = require('./protocol.js');
const { insidePath } = require('./plugin-model.js');

const T = P.T;
const HUB_OF = { calls: 'Calls', messages: 'Messages', media: 'Photos', files: 'Files' };
const ASK_MS = 30000;
const BORROW_MS = 60000;
const PEER = 'peer'; // the one other device, in the one-to-one Local API
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' && v !== undefined ? Math.round(Math.min(hi, Math.max(lo, Number(v)))) : d);
const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 8000, windowsHide: true }, (e, out) => resolve(e ? '' : String(out || ''))));
const refuse = (why) => { throw new Error(why); };

const EVENTS = [
  'device.connected', 'device.disconnected', 'device.near', 'device.away', 'call.ringing', 'call.started', 'call.ended', 'notification', 'sms', 'battery',
  'computer.battery', 'computer.locked', 'computer.unlocked', 'computer.idle', 'computer.awake', 'wifi', 'app.front', 'clipboard', 'file.received', 'media', 'kvm', 'computer.fullscreen', 'computer.windowDrag', 'rezume', 'transfers',
];

// ---- the settings a plugin may change ----
// [path, label, type, extra?]: off: a plugin may only switch it off. Nothing here is a key, a pairing or a password,
// and no switch that lets another device in (or a plugin at the phone's messages) can be switched on from here.
const OFF = { offOnly: true };
const opts = (...a) => ({ options: a });
const SETTINGS = [
  ['kvm.linked', 'Mouse and keyboard sharing', 'switch'],
  ['kvm.mouse', 'Share the mouse', 'switch', OFF],
  ['kvm.keyboard', 'Share the keyboard', 'switch', OFF],
  ['kvm.driveOther', 'Control the other computer from here', 'switch'],
  ['kvm.stayFullscreen', 'Stay here while an app is full screen', 'switch'],
  ['kvm.reverseScroll', 'Reverse scrolling', 'switch'],
  ['kvm.gestures', 'Trackpad gestures', 'switch'],
  ['kvm.crossAnim', 'Crossing animation', 'switch'],
  ['kvm.shakeHome', 'Shake to bring the pointer home', 'switch'],
  ['kvm.hotkeySwitch', 'Double-tap the hotkey to switch the keyboard', 'switch'],
  ['kvm.shakeLevel', 'How hard to shake', 'select', opts('gentle', 'normal', 'firm')],
  ['kvm.syncPads', 'Every mouse moves the one pointer', 'switch'],
  ['kvm.ble', 'Mouse and keyboard over Bluetooth', 'switch'],
  ['kvm.crossingModifier', 'Hold a key to cross', 'select', opts('', 'Command', 'Control', 'Alt', 'Shift')],
  ['kvm.scrollSpeed', 'Scrolling speed', 'number', { min: 0.25, max: 4, step: 0.05 }],
  ['kvm.speed', 'Pointer speed', 'number', { min: 0.25, max: 4, step: 0.05 }],
  ['kvm.resistancePx', 'Edge resistance', 'number', { min: 0, max: 400, step: 10 }],
  ['keys.swapCtrlCmd', 'Swap Control and Command', 'switch'],
  ['keys.hotkey', 'Hotkey', 'select', { options: P.HOTKEYS }],
  ['app.hud', 'Switching popup', 'switch'],
  ['app.keepAwake', 'Keep awake while connected', 'switch'],
  ['app.keepAwakeAlways', 'Keep awake always', 'switch'],
  ['app.lockTogether', 'Lock together', 'switch'],
  ['updates.auto', 'Check for updates', 'switch'],
  ['clipboard.enabled', 'Clipboard sharing', 'switch'],
  ['clipboard.send', 'Send what you copy here', 'switch'],
  ['clipboard.receive', 'Receive what is copied there', 'switch', OFF],
  ['clipboard.images', 'Pictures too', 'switch'],
  ['clipboard.mode', 'When the clipboard is sent', 'select', opts('instant', 'switch')],
  ['clipboard.historyPaused', 'Pause Recent', 'switch'],
  ['clipboard.historySize', 'Copies kept in Recent', 'number', { min: 0, max: 100, step: 1 }],
  ['audio.send', 'Play this computer’s sound on the other device', 'switch'],
  ['audio.receive', 'Play the other device’s sound here', 'switch', OFF],
  ['audio.muteLocal', 'Mute this computer meanwhile', 'switch'],
  ['audio.volume', 'Volume of the other device’s sound', 'number', { min: 0, max: 1, step: 0.01 }],
  ['audio.micSend', 'Microphone to the other device', 'switch', OFF],
  ['monitor.volume', 'Volume of the shared screen', 'number', { min: 0, max: 1, step: 0.01 }],
  ['monitor.mute', 'Mute the shared screen', 'switch'],
  ['monitor.pacing', 'Playback of shared screens', 'select', opts('fast', 'smooth', 'steady')],
  ['sharing.pace', 'Playback of shared screens', 'select', opts('fast', 'smooth', 'steady')],
  ['notifs.send', 'Send notifications', 'switch'],
  ['notifs.receive', 'Show the other device’s notifications', 'switch', OFF],
  ['notifs.hideText', 'Hide what they say', 'switch'],
  ['notifs.batteryAlerts', 'Battery alerts', 'switch'],
  ['notifs.disconnectAlerts', 'Disconnect alerts', 'switch'],
  ['files.shelf', 'File shelf', 'switch'],
  ['files.clipReceived', 'Put received files on the clipboard', 'switch'],
  ['files.reveal', 'Show received files', 'switch'],
  ['files.outboxHours', 'Keep files to send', 'select', opts(0, 1, 24, 168)],
  ['rezume.on', 'ReZume', 'switch', OFF],
  ['phone.sound', 'The phone’s sound with its screen', 'switch'],
  ['phone.bitrateMbps', 'Picture quality of the phone’s screen', 'number', { min: 2, max: 40, step: 1 }],
  ['phone.maxSize', 'Largest picture of the phone’s screen', 'select', opts(0, 1920, 1600, 1280, 1024)],
  ['phone.wallpaper', 'The phone’s wallpaper', 'switch'],
  ['hub.calls', 'Calls', 'switch', OFF],
  ['hub.messages', 'Messages', 'switch', OFF],
  ['hub.media', 'Photos', 'switch', OFF],
  ['hub.files', 'Files on the phone', 'switch', OFF],
  ['net.ble', 'Bluetooth with phones', 'switch'],
  ['net.fallback', 'Network fallback', 'switch'],
  ['ui.style', 'Style', 'select', opts('glass', 'simple')],
  ['ui.theme', 'Theme', 'select', opts('system', 'light', 'dark')],
  ['ui.accent', 'Accent colour', 'color'],
];
// The window's own call that changes each group (*/ipc.js), so it is checked, applied and synced as there.
const SETTERS = {
  kvm: ['setKvm'], keys: ['setKeys'], app: ['setApp'], updates: ['setUpdates'], clipboard: ['setClipboard'], audio: ['setAudio'], monitor: ['setMonitor'],
  sharing: ['setSharingOpts'], notifs: ['setNotifs'], files: ['setFiles'], rezume: ['setReZume', 'setRezume'], phone: ['setPhone'], net: ['setNet'], ui: ['setLook'],
};

// ---- the actions' settings, by kind (shared/deck-model.js) ----
const F = {
  combo: { key: 'combo', type: 'keys', label: 'Shortcut' }, name: { key: 'name', type: 'text', label: 'Name' }, level: { key: 'level', type: 'number', label: 'Level', min: 0, max: 100 },
  step: { key: 'step', type: 'number', label: 'Step', min: 1, max: 25 }, path: (label) => ({ key: 'path', type: 'path', label }), deviceId: { key: 'id', type: 'text', label: 'Device' },
};
const FIELDS = {
  'keys': [F.combo], 'text': [{ key: 'text', type: 'text', label: 'Text', multiline: true }, { key: 'enter', type: 'switch', label: 'Press Enter after it' }],
  'macro': [{ key: 'steps', type: 'steps', label: 'Steps' }],
  'volume.set': [F.level], 'volume.up': [F.step], 'volume.down': [F.step], 'output': [F.deviceId], 'input': [F.deviceId], 'bt.connect': [F.deviceId], 'bt.disconnect': [F.deviceId], 'bt.toggleconn': [F.deviceId],
  'bright.set': [F.level], 'mix.toggle': [F.name], 'mix.mute': [F.name], 'mix.unmute': [F.name], 'spotify.play': [{ key: 'uri', type: 'text', label: 'Spotify link' }],
  'app': [{ key: 'id', type: 'app', label: 'App' }], 'url': [{ key: 'url', type: 'text', label: 'Website' }], 'open': [F.path('File or folder')], 'script': [F.path('Script')],
  'obs.scene': [F.name], 'obs.mute': [F.name],
};
const DEV = { key: 'device', type: 'device', label: 'Phone' };
const ON = { key: 'on', type: 'switch', label: 'On' };
// What a phone can be told: {k: 'phone', what, device?, …}. device: '' or none is the only one connected, or the last one.
const PHONE = [
  ['ring', 'Ring the phone', []], ['ringstop', 'Stop ringing', []], ['lock', 'Lock the phone', []],
  ['dnd', 'Do Not Disturb on the phone', [ON]], ['torch', 'Torch', [ON]],
  ['volume', 'Volume of the phone', [{ key: 'level', type: 'number', label: 'Level', min: 0, max: 100 }]],
  ['sendfile', 'Send files to the phone', [{ key: 'paths', type: 'paths', label: 'Files' }]],
  ['sendclip', 'Send the clipboard to the phone', []],
  ['notify', 'Show a notification on the phone', [{ key: 'title', type: 'text', label: 'Title' }, { key: 'text', type: 'text', label: 'Text' }]],
];

const phonePath = (v) => {
  const parts = typeof v === 'string' && v.length <= 1000 ? v.split('/').filter((p) => p && p !== '.') : ['..'];
  return parts.some((p) => p === '..' || /[\u0000-\u001f]/.test(p)) ? refuse('path') : parts.join('/');
};
const mediaIds = (v) => { const l = (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && /^[a-z]?\d{1,18}$/.test(x)).slice(0, 300); return l.length ? l : refuse('ids'); };
const localPaths = (v) => { const l = (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && path.isAbsolute(x)).slice(0, 1000); return l.length ? l : refuse('No files'); };

class PluginServices {
  constructor(o) {
    Object.assign(this, o);
    this.types = new Map(); // message type → the functions that hear it
    this.heard = new Map(); // event name → {fns, stop}
    this.borrowed = new Map(); // phone id → timer: asked past the phone the pages are on
    this.holds = 0; // events that keep every phone's calls and messages coming
    this.keys = new Map(); // accelerator → the plugin that has it
    this.commands = new Map(); // 'plugin/name' → what `twindesk --plugin=…` runs (Linux)
    this.made = {};
  }

  v2(cap, h) { return Object.hasOwn(CAPS, cap) ? CAPS[cap](this, h) : null; }

  offerOf(o) { return offerOf(o); }
  get d() { return this.deps() || {}; }
  get el() { return this.electron || require('electron'); }
  call(name, ...a) { const fn = this.d.actions && this.d.actions[name]; return typeof fn === 'function' ? fn.call(this.d.actions, ...a) : refuse('Not in this app'); }
  t(s) { try { return this.d.t ? this.d.t(s) : s; } catch (_) { return s; } }

  // A message type, heard only while someone wants it: the transport can't be left, so each is joined once.
  hear(type, fn) {
    let set = this.types.get(type);
    if (!set) {
      this.types.set(type, set = new Set());
      this.net().on(type, (m, from) => { for (const f of [...set]) { try { f(m || {}, from); } catch (e) { this.log(`[plugins] ${type}: ${e.message}`); } } });
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  // A device came or went: the same way.
  _coming(which, fn) {
    this.ups ||= { onUp: new Set(), onDown: new Set() };
    if (!this.coming) { this.coming = true; for (const k of ['onUp', 'onDown']) this.net()[k]((id) => { for (const f of [...this.ups[k]]) f(id); }); }
    this.ups[which].add(fn);
    return () => this.ups[which].delete(fn);
  }
  onUp(fn) { return this._coming('onUp', fn); }
  onDown(fn) { return this._coming('onDown', fn); }

  // ---- phones ----

  phoneIds() { const n = this.net(); return n ? n.ids().filter((id) => P.isPhoneOs(n.info(id).os)) : []; }
  phone(id) {
    const ids = this.phoneIds();
    if (id) return ids.includes(id) ? id : refuse('That phone isn’t connected');
    return ids[ids.length - 1] || refuse('No phone is connected');
  }
  // Calls, Messages, Photos or Files: only while the person has it on.
  gate(what) { const s = this.d.settings; if (!s || !s.hub || !s.hub[what]) refuse(`${HUB_OF[what]} is off in TwinDesk`); }

  // A phone sends calls, messages, photos and files to the one computer page it is told is open: the pages follow one
  // phone at a time, so another is told for as long as it is asked.
  borrow(id) {
    const hub = this.d.hub && this.d.hub();
    if (hub && hub.phone && hub.phone.deviceId === id) return;
    clearTimeout(this.borrowed.get(id));
    const s = this.d.settings.hub;
    if (!this.borrowed.has(id)) this.net().send(id, { t: T.HUB_POLICY, calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, bt: false });
    const timer = setTimeout(() => this.giveBack(id), BORROW_MS);
    if (timer.unref) timer.unref();
    this.borrowed.set(id, timer);
  }
  giveBack(id) {
    clearTimeout(this.borrowed.get(id));
    if (this.holds) { this.borrowed.set(id, null); return; }
    this.borrowed.delete(id);
    const hub = this.d.hub && this.d.hub();
    if (!(hub && hub.phone && hub.phone.deviceId === id)) this.net().send(id, { t: T.HUB_POLICY, calls: false, messages: false, media: false, files: false, bt: false });
  }

  // Asks one phone and waits for the answer that is its (match).
  ask(id, msg, type, match = () => true, ms = ASK_MS) {
    return new Promise((resolve, reject) => {
      let timer = null;
      const end = (fn, v) => { clearTimeout(timer); off(); fn(v); };
      const off = this.hear(type, (m, from) => { if (from === id && match(m)) end(resolve, m); });
      timer = setTimeout(() => end(reject, new Error('The phone didn’t answer')), ms);
      if (!this.net().send(id, msg)) end(reject, new Error('That phone isn’t connected'));
    });
  }
  hubAsk(what, dev, msg, type, match, ms) {
    this.gate(what);
    const id = this.phone(dev);
    this.borrow(id);
    return this.ask(id, msg, type, match, ms);
  }

  // The device's Overview controls (shared/devctl.js): one for it in Multi-device.
  ctl(id) { const c = this.d.devctl; return c ? (c.byId ? c.byId.get(id) || null : c) : null; }
  tell(id, cmd) { const c = this.ctl(id); return c ? c.do(cmd) : refuse('Not on that phone'); }
  // What TwinDesk's window shows, asked for once: only a few lists of it are ever handed on.
  view() { const { state, actions: a } = this.d; const v = state ? state() : a && a.getState ? a.getState() : null; return isObj(v) ? v : {}; }
  stateOf(id) { const c = this.ctl(id); return (c && c.remote) || null; }
  units() { const { phones, phone, views } = this.d; return phones ? phones.all || [] : phone ? [{ phone, views }] : []; }
  unit(id) { const { phones } = this.d; return (phones ? phones.unit(id) : this.units()[0]) || {}; }

  // Files to a device; into a folder of a phone's under the batch it was told of.
  send(paths, id, batch) {
    const f = this.d.files, u = f && (f.unit ? f.unit(id) : f);
    if (!u) return refuse('Not in this app');
    return (batch ? !!u.sendBatch(paths, 'send', batch) : u.send(paths) !== false) || refuse('Nothing to send');
  }

  // ---- this computer ----

  // The Deck's own code, without its module or a device: never seen by the Deck page (Deck.all).
  deck() {
    if (this.made.deck) return this.made.deck;
    const { Deck } = require('./deck.js');
    const helper = {
      send: (...a) => (this.d.helper || refuse('TwinDesk’s helper isn’t running')).send(...a),
      request: async (...a) => (this.d.helper || refuse('TwinDesk’s helper isn’t running')).request(...a),
    };
    let deck = null;
    const obs = () => {
      const O = require('./obs.js');
      this.made.obs ||= new O.Obs({ config: () => { const c = this.d.settings.deckObs || {}; return { port: c.port, pass: O.unseal(c.pass) }; } });
      return this.made.obs;
    };
    deck = new Deck({
      helper, platform: this.system, load: () => null, save() {}, onChange() {}, readClipboard: () => '',
      sys: this.deckSys || require('./deck-sys.js').sys(this.system, { helper, press: (codes) => deck._press(codes) }),
      obs: { run: (...a) => obs().run(...a) }, server: new (require('events').EventEmitter)(),
    });
    Deck.all.delete(deck);
    this.made.deck = deck;
    return deck;
  }

  get clipboard() { return this.made.clipboard ||= this.d.clipboard ? this.d.clipboard() : this.el.clipboard; }
  runCommand(k) { const fn = this.commands.get(k); if (fn) fn(); }
  async clipText() { return String((await this.clipboard.readText()) || ''); }

  stop() {
    for (const [name, e] of this.heard) { this.heard.delete(name); e.stop(); }
    for (const id of [...this.borrowed.keys()]) { this.holds = 0; this.giveBack(id); }
    if (this.made.obs) this.made.obs.close();
  }
}

// ---- actions ----

function actions(S) {
  const Cat = require('./deck-catalog.js');
  const M = require('./deck-model.js');
  const LOCAL = Cat.ENTRIES.filter((x) => !x.device && !['widgets', 'deck'].includes(x.group) && x.id !== 'clip.send' && x.action.k !== 'slider');
  const group = (id) => S.t((Cat.GROUPS.find((g) => g.id === id) || {}).name || id);
  const catalog = () => {
    const caps = S.deck().caps;
    return [
      ...LOCAL.map((x) => {
        const a = Cat.available(x, caps, S.system);
        return { id: x.id, label: S.t(Cat.text(x.name, S.system)), desc: S.t(Cat.text(x.desc, S.system)), group: group(x.group), fields: (FIELDS[x.id] || []).map((f) => ({ ...f, label: S.t(f.label) })), ok: a.ok, ...(a.ok ? {} : { why: S.t(a.why) }) };
      }),
      ...PHONE.map(([what, label, fields]) => ({ id: `phone.${what}`, label: S.t(label), desc: '', group: S.t('Phone'), fields: [DEV, ...fields].map((f) => ({ ...f, label: S.t(f.label) })), ok: true })),
    ];
  };
  async function phone(a) {
    const id = S.phone(str(a.device, 100));
    switch (a.what) {
      case 'ring': return S.tell(id, { do: 'ring' });
      case 'ringstop': return S.tell(id, { do: 'ringStop' });
      case 'lock': return S.tell(id, { do: 'lock' });
      case 'dnd': return S.tell(id, { do: 'dnd', on: a.on !== false });
      case 'torch': return S.tell(id, { do: 'qs', id: 'torch', on: a.on !== false });
      case 'volume': return S.tell(id, { do: 'volume', level: int(a.level, 0, 100, 50) / 100, stream: 'media' });
      case 'sendfile': return S.send(localPaths(a.paths || a.path), id);
      case 'sendclip': return sendClip(S, id, S.clipText());
      case 'notify': return S.net().send(id, { t: T.NOTIF, id: `plugin-${crypto.randomUUID()}`, app: 'TwinDesk', appName: 'TwinDesk', title: str(a.title, 200) || 'TwinDesk', subtitle: '', body: str(a.text, 1000), at: Date.now() }) || refuse('That phone isn’t connected');
      default: return refuse('Unknown action');
    }
  }
  // {id: 'sys.lock', …fields}, or the Deck's own {k, what, …}.
  const parse = (a) => {
    if (!isObj(a)) return refuse('Unknown action');
    const id = typeof a.k === 'string' ? a.k + (a.what ? `.${a.what}` : '') : String(a.id || '');
    if (id.startsWith('phone.')) { const what = id.slice(6).toLowerCase(); return PHONE.some((p) => p[0] === what) ? { ...a, k: 'phone', what } : refuse('Unknown action'); }
    const x = LOCAL.find((e) => e.id === id);
    if (!x) return refuse('Unknown action');
    // The action's own id (an app, a sound output) goes beside the catalogue's as args.id.
    const own = isObj(a.args) ? a.args : typeof a.k === 'string' ? a : { ...a, id: undefined };
    return x.action.k === 'macro' ? { k: 'macro', steps: (Array.isArray(own.steps) ? own.steps : []).slice(0, 20) } : M.action({ ...x.action, ...own, k: x.action.k, what: x.action.what });
  };
  async function one(a, depth = 0) {
    const x = parse(a);
    if (x.k === 'phone') return phone(isObj(a.args) ? { ...a.args, what: x.what } : x);
    if (x.k !== 'macro') return S.deck().exec(x);
    if (depth) refuse('No steps inside steps');
    for (const st of x.steps) {
      const wait = int(st && st.wait, 0, 10000, 0);
      if (wait) await new Promise((r) => setTimeout(r, wait));
      await one(st && st.action, 1);
    }
    return undefined;
  }
  return {
    catalog,
    apps: async () => (await S.deck().sys.apps()).map((x) => ({ id: x.id, name: x.name })),
    run: async (a) => { try { await one(a); return { ok: true }; } catch (e) { return { ok: false, why: S.t(String((e && e.message) || e)) }; } },
  };
}

async function sendClip(S, id, text) {
  text = await text;
  if (typeof text !== 'string' || !text) refuse('Nothing is copied');
  if (Buffer.byteLength(text) > 256 * 1024) refuse('Too much text');
  if (!S.net().send(id, { t: T.CLIP, text, ...(S.net().mesh ? { ts: Date.now() } : {}) })) refuse('That device isn’t connected');
  return true;
}

// ---- events ----

// Each: (services, emit) → stop. They start with the first listener and stop with the last.
const watch = () => require('./plugin-watch.js'); // the system's own word, not a look every few seconds
const both = (...fns) => () => { for (const f of fns) f(); };

// Every phone tells of its calls and messages while one of these is listened to.
function held(S) {
  S.holds++;
  const all = () => { const s = S.d.settings.hub || {}; if (s.calls || s.messages) for (const id of S.phoneIds()) S.borrow(id); };
  all();
  const off = S.onUp((id) => { if (S.phoneIds().includes(id)) setTimeout(() => S.holds && all(), 1500); });
  return () => { off(); S.holds--; if (!S.holds) for (const id of [...S.borrowed.keys()]) S.giveBack(id); };
}
function calls(S, emit) {
  const was = new Map();
  return both(held(S), S.hear(T.CALL_STATE, (m, device) => {
    if (!S.d.settings.hub.calls) return;
    const before = was.get(device) || 'idle';
    if (m.state === before) return;
    was.set(device, m.state);
    const x = { device, number: str(m.number, 60), name: str(m.name, 200), dir: m.dir === 'out' ? 'out' : 'in' };
    if (m.state === 'ringing') emit('call.ringing', x);
    else if (m.state === 'offhook') emit('call.started', x);
    else if (m.state === 'idle') emit('call.ended', { ...x, missed: before === 'ringing' });
  }));
}
function lockState(S, emit) {
  let last = null, at = 0;
  const say = (locked) => { if (last === locked && Date.now() - at < 3000) return; last = locked; at = Date.now(); emit(locked ? 'computer.locked' : 'computer.unlocked', {}); };
  const { powerMonitor } = S.el;
  const a = () => say(true), b = () => say(false);
  powerMonitor.on('lock-screen', a);
  powerMonitor.on('unlock-screen', b);
  let proc = null;
  const sid = process.env.XDG_SESSION_ID;
  if (S.system === 'linux' && sid) { // logind's word, as Lock together hears it (shared/locksync.js)
    try {
      proc = require('child_process').spawn('gdbus', ['monitor', '--system', '--dest', 'org.freedesktop.login1', '--object-path', '/org/freedesktop/login1/session/' + require('./locksync.js').escapePath(sid)], { stdio: ['ignore', 'pipe', 'ignore'] });
      proc.on('error', () => {});
      proc.stdout.on('data', (d) => { const m = /'LockedHint':\s*<(true|false)>/.exec(String(d)); if (m) say(m[1] === 'true'); });
    } catch (_) { proc = null; }
  }
  return () => { powerMonitor.removeListener('lock-screen', a); powerMonitor.removeListener('unlock-screen', b); if (proc) proc.kill(); };
}
async function ssid(S) {
  if (S.system === 'win') { const r = await S.d.helper.request('wfdSsid', {}, 5000); return typeof r.ssid === 'string' ? r.ssid : ''; }
  if (S.system === 'linux') return ((/^yes:(.*)$/m.exec(await run('nmcli', ['-t', '-f', 'ACTIVE,SSID', 'device', 'wifi'])) || [])[1] || '').replace(/\\:/g, ':');
  const dev = (/Wi-Fi\s*\nDevice: (\S+)/.exec(await run('/usr/sbin/networksetup', ['-listallhardwareports'])) || [])[1] || 'en0';
  const a = (/^\s*SSID : (.+)$/m.exec(await run('/usr/sbin/ipconfig', ['getsummary', dev])) || [])[1];
  return a && !/redacted/i.test(a) ? a : (/Network: (.+)$/m.exec(await run('/usr/sbin/networksetup', ['-getairportnetwork', dev])) || [])[1] || '';
}
async function battery(S) { // not Windows: its helper says it with the change
  if (S.system === 'mac') { const o = await run('/usr/bin/pmset', ['-g', 'batt']); const m = /InternalBattery[^\n]*?(\d+)%/.exec(o); return m ? { battery: Number(m[1]), charging: /AC Power/.test(o) } : {}; }
  const l = S.d.devctl && S.d.devctl.local;
  return l && l._readBattery ? l._readBattery() : {};
}
// events.now(name): read once, when asked, and nothing watched for it. null: this computer can't tell.
const NOW_MS = 3000;
const NOW = {
  'wifi': async (S) => { const name = await ssid(S); return { device: '', ssid: name, connected: !!name }; },
  'app.front': async (S) => {
    if (watch().unavailable(S, 'app.front')) return null;
    const { windows, front } = await S.deck().sys.wins();
    const w = windows.find((x) => x.wid === front);
    return w ? frontOf(w) : null;
  },
  'computer.battery': async (S) => {
    if (S.system !== 'win') { const b = await battery(S); return Number.isFinite(b.battery) && b.battery >= 0 ? { level: Math.round(b.battery), charging: !!b.charging } : null; }
    if (S.power && S.heard.has('computerBattery')) return S.power;
    return new Promise((resolve) => { // Windows' helper says it at once when it's asked to watch
      let off = null, timer = null, over = false;
      const end = (x) => { if (over) return; over = true; clearTimeout(timer); if (off) off(); resolve(x); };
      timer = setTimeout(() => end(null), NOW_MS);
      off = listen(S, 'computer.battery', end);
      if (over) off();
    });
  },
  'computer.locked': async (S) => { const s = S.el.powerMonitor.getSystemIdleState(60); return s === 'unknown' ? null : { locked: s === 'locked' }; },
  'computer.idle': async (S) => ({ seconds: S.el.powerMonitor.getSystemIdleTime() }),
};
// One more listener of an event's source, which starts with the first and stops with the last → stop.
function listen(S, name, fn) {
  const [key, src] = Object.entries(SOURCES).find(([, x]) => x.names.includes(name));
  const l = { name, fn };
  let e = S.heard.get(key);
  if (!e) {
    e = { fns: new Set(), stop: () => {} };
    S.heard.set(key, e);
    try { e.stop = src.start(S, (n, x) => { for (const y of [...e.fns]) if (y.name === n) y.fn(x); }); } catch (err) { S.heard.delete(key); throw err; }
  }
  e.fns.add(l);
  return () => { if (e.fns.delete(l) && !e.fns.size && S.heard.get(key) === e) { S.heard.delete(key); e.stop(); } };
}

const AWAY_MS = 20000;
const offerOf = (o) => (isObj(o) ? { id: str(o.id, 64), kind: str(o.kind, 10), title: str(o.title, 300), name: str(o.name, 255), url: str(o.url, 8192), app: str(o.appName, 100), icon: str(o.icon, 200000), at: Number(o.at) || 0 } : null);
const frontOf = (w) => ({ device: '', app: str(w && w.app, 300), title: str(w && w.title, 300) });

const SOURCES = {
  devices: { names: ['device.connected', 'device.disconnected'], start: (S, emit) => {
    const who = new Map(S.net().ids().map((id) => [id, S.net().info(id)])); // its name is gone once it left
    return both(
      S.onUp((id) => { const i = S.net().info(id); who.set(id, i); emit('device.connected', { device: id, name: i.name, os: i.os, phone: P.isPhoneOs(i.os) }); }),
      S.onDown((id) => { const i = who.get(id) || { name: '', os: '' }; who.delete(id); emit('device.disconnected', { device: id, name: i.name, os: i.os, phone: P.isPhoneOs(i.os) }); }),
    );
  } },
  near: { names: ['device.near', 'device.away'], start: (S, emit) => { // as the app's own search for devices says
    const now = () => {
      const m = new Map();
      for (const x of (S.d.discovery ? S.d.discovery.list() : [])) if (x && x.id) m.set(x.id, { device: x.id, name: x.name || '', os: x.os || '' });
      for (const id of S.net().ids()) m.set(id, { device: id, ...S.net().info(id) });
      return m;
    };
    let was = now(), timer = null;
    const gone = new Map(); // id → since when: AWAY_MS without it is away
    const look = () => {
      clearTimeout(timer);
      const n = now(), t = Date.now();
      let next = 0;
      for (const [id, x] of n) { gone.delete(id); if (!was.has(id)) emit('device.near', x); }
      for (const [id, x] of was) {
        if (n.has(id)) continue;
        if (!gone.has(id)) gone.set(id, t);
        const left = gone.get(id) + AWAY_MS - t;
        if (left <= 0) { gone.delete(id); emit('device.away', x); } else { n.set(id, x); next = Math.max(next, left); }
      }
      was = n;
      if (next) { timer = setTimeout(look, next + 50); if (timer.unref) timer.unref(); }
    };
    const d = S.d.discovery;
    if (d && d.on) d.on('change', look);
    return both(S.onUp(look), S.onDown(look), () => { clearTimeout(timer); if (d && d.on) d.removeListener('change', look); });
  } },
  calls: { names: ['call.ringing', 'call.started', 'call.ended'], start: calls },
  sms: { names: ['sms'], start: (S, emit) => both(held(S), S.hear(T.SMS_NEW, (m, device) => {
    if (!S.d.settings.hub.messages) return;
    const x = isObj(m.msg) ? m.msg : {}, s = isObj(m.summary) ? m.summary : {};
    if (x.out) return;
    emit('sms', { device, thread: str(m.thread, 40) || String(m.thread || ''), from: str(x.from, 100) || str((s.addrs || [])[0], 100), name: str(s.name, 200), text: str(x.body, 5000), at: Number(x.at) || Date.now() });
  })) },
  notification: { names: ['notification'], start: (S, emit) => {
    const seen = new Set();
    return S.hear(T.NOTIF, (m, from) => {
      if (!takes(S, from)) return;
      const key = `${from}/${m.id}/${m.title}/${m.body}`; // progress and repeats of one
      if (seen.has(key)) return;
      seen.add(key);
      if (seen.size > 300) seen.delete(seen.values().next().value);
      emit('notification', { device: str(m.o, 100) || from, id: str(m.id, 200), app: str(m.app, 200), appName: str(m.appName, 100), title: str(m.title, 200), text: str(m.body, 1000), at: Number(m.at) || Date.now(), reply: m.reply === true });
    });
  } },
  battery: { names: ['battery'], start: (S, emit) => {
    const was = new Map();
    const say = (device, l, charging) => {
      if (!Number.isFinite(l)) return;
      const level = Math.round(l <= 1 && l > 0 && !Number.isInteger(l) ? l * 100 : l), k = `${level}/${!!charging}`;
      if (was.get(device) === k) return;
      was.set(device, k);
      emit('battery', { device, level, charging: !!charging });
    };
    return both(S.hear(T.PHONE_INFO, (m, id) => say(id, Number(m.battery), m.charging)), S.hear('dev.state', (m, id) => m.battery != null && say(id, Number(m.battery), m.charging)));
  } },
  computerBattery: { names: ['computer.battery'], start: (S, emit) => {
    let was = '';
    return watch().follow(S, 'power', async (m) => {
      const b = m && Number.isFinite(m.level) ? { battery: m.level, charging: m.charging } : S.system === 'win' ? {} : await battery(S);
      const k = `${b.battery}/${!!b.charging}`;
      if (!Number.isFinite(b.battery) || b.battery < 0 || k === was) return;
      was = k;
      emit('computer.battery', S.power = { level: Math.round(b.battery), charging: !!b.charging });
    });
  } },
  lock: { names: ['computer.locked', 'computer.unlocked'], start: lockState },
  awake: { names: ['computer.awake'], start: (S, emit) => {
    const { powerMonitor } = S.el, up = () => emit('computer.awake', {});
    powerMonitor.on('resume', up);
    return () => powerMonitor.removeListener('resume', up);
  } },
  wifi: { names: ['wifi'], start: (S, emit) => {
    const was = new Map();
    const say = (device, name) => { if (was.get(device) === name) return; const first = !was.has(device); was.set(device, name); if (!first) emit('wifi', { device, ssid: name, connected: !!name }); };
    return both(
      watch().follow(S, 'wifi', async () => say('', await ssid(S))),
      S.hear('dev.state', (m, id) => { if (isObj(m.info) && 'wifi' in m.info) say(id, str(m.info.wifi, 64)); }),
    );
  } },
  front: { names: ['app.front'], start: (S, emit) => {
    let was = '', wid = null;
    const say = (x) => { const k = `${x.device}/${x.app}/${x.title}`; if (k !== was && x.app) { was = k; emit('app.front', x); } };
    const phones = S.hear(T.PHONE_ACTIVE_APP, (m, device) => m.pkg && emit('app.front', { device, app: str(m.pkg, 200), title: '' }));
    if (watch().unavailable(S, 'app.front')) return phones; // phones still say theirs
    const sys = S.deck().sys;
    const look = watch().follow(S, 'front', async (m) => {
      if (S.system === 'win') { const f = m && m.wid ? m : await S.d.helper.request('deckWinFront', {}, 4000); if (f.wid === wid) return; wid = f.wid; }
      const { windows, front } = await sys.wins();
      say(frontOf(windows.find((w) => w.wid === front)));
    });
    return both(look, phones);
  } },
  clipboard: { names: ['clipboard'], start: (S, emit) => {
    const { clipboard } = S;
    let last = null;
    const look = async () => {
      if (await require('./eclip.js').isConcealed(clipboard)) return;
      const text = await S.clipText();
      if (typeof text !== 'string' || text === last) return;
      const first = last === null;
      last = text;
      if (!first && text) emit('clipboard', { device: '', text: text.slice(0, 100000) });
    };
    return watch().clipboard(S, look);
  } },
  files: { names: ['file.received'], start: (S, emit) => {
    const say = (b) => {
      if (!b || !b.files || b.kind === 'backup' || b.to) return;
      emit('file.received', { device: str(b.from, 100) || S.net().ids()[0] || '', paths: (b.placed || []).slice(0, 1000), count: b.files, complete: b.ok !== false });
    };
    const { drop, fileRecv } = S.d;
    if (drop && drop.on) { drop.on('batch', say); return () => drop.removeListener('batch', say); }
    if (!fileRecv) return () => {};
    const was = fileRecv.onBatch;
    const mine = (b) => { try { say(b); } catch (_) { /* the app's own part follows */ } return was && was(b); };
    fileRecv.onBatch = mine;
    return () => { if (fileRecv.onBatch === mine) fileRecv.onBatch = was; };
  } },
  // File Sharing › Transfers: one started, ended or stopped. How far it is: control.transfers(), asked while one moves.
  transfers: { names: ['transfers'], start: (S, emit) => {
    const f = S.d.files, tx = f && f.tx;
    if (!tx || !tx.on) return () => {};
    let was = '';
    const say = () => {
      const now = [...tx.live.keys()].join('/') + '|' + ((tx.finished[0] || {}).id || '');
      if (now === was) return;
      was = now;
      emit('transfers', { moving: tx.live.size });
    };
    tx.on('change', say);
    return () => tx.removeListener('change', say);
  } },
  fullscreen: { names: ['computer.fullscreen'], start: (S, emit) => { // an app filling a screen, as the helper's own look for the pointer says
    const { helper } = S.d;
    if (watch().unavailable(S, 'computer.fullscreen') || !helper) return () => {};
    let was = false;
    const heard = (name, m) => { if (name === 'sys' && m && m.who === 'fullscreen' && (m.on === true) !== was) { was = !was; emit('computer.fullscreen', { on: was }); } };
    const arm = () => Promise.resolve(helper.request('sysWatch', { who: 'fullscreen', on: true }, 5000)).catch(() => {}); // an older helper: never told, and nothing polled
    helper.on('event', heard);
    const again = () => { if (was) { was = false; emit('computer.fullscreen', { on: false }); } arm(); }; // a restarted helper says it afresh
    helper.on('ready', again);
    arm();
    return () => { helper.removeListener('event', heard); helper.removeListener('ready', again); Promise.resolve(helper.request('sysWatch', { who: 'fullscreen', on: false }, 5000)).catch(() => {}); };
  } },
  // A window held by its title bar, and where the pointer is meanwhile. Listened for only while a plugin does.
  windowDrag: { names: ['computer.windowDrag'], start: (S, emit) => {
    const { helper } = S.d;
    if (watch().unavailable(S, 'computer.windowDrag') || !helper) return () => {};
    const dip = (p) => { try { return S.el.screen.screenToDipPoint(p); } catch (_) { return p; } };
    const heard = (name, m) => { if (name === 'winDrag' && m) { const p = dip({ x: m.x, y: m.y }); emit('computer.windowDrag', { at: m.at, id: m.wid, x: Math.round(p.x), y: Math.round(p.y) }); } };
    const ask = (on) => Promise.resolve(helper.request('deckDragWatch', { on }, 5000)).catch(() => {});
    const arm = () => ask(true);
    helper.on('event', heard);
    helper.on('ready', arm);
    arm();
    return () => { helper.removeListener('event', heard); helper.removeListener('ready', arm); ask(false); };
  } },
  rezume: { names: ['rezume'], start: (S, emit) => { // what the other device offers to go on with; null: nothing now
    const { heard } = require('./rezume.js');
    const say = (o) => emit('rezume', { offer: offerOf(o) });
    heard.on('offer', say);
    return () => heard.removeListener('offer', say);
  } },
  media: { names: ['media'], start: (S, emit) => {
    const was = new Map();
    const say = (x) => { const k = JSON.stringify([x.title, x.artist, x.playing, x.app]); if (was.get(x.device) === k) return; was.set(x.device, k); emit('media', x); };
    const { PcMedia } = require('./web/pcmedia.js');
    const pc = S.made.pc = new PcMedia({ key() {} });
    pc.on('change', () => { const s = pc.state(); say({ device: '', app: s.app || '', title: s.title || '', artist: s.artist || '', album: s.album || '', playing: s.playing === true }); });
    // The Mac streams each change; Windows and Linux say when, and it's read then.
    const off = pc.streamOk ? (pc.active(true), () => pc.active(false)) : watch().follow(S, 'media', () => pc.poll());
    return both(off, () => { S.made.pc = null; }, S.hear(T.PHONE_MEDIA, (m, device) => {
      if (S.d.settings.audio && S.d.settings.audio.phoneMedia === false) return;
      say({ device, app: str(m.appName, 100) || str(m.app, 200), title: m.none ? '' : str(m.title, 200), artist: str(m.artist, 200), album: str(m.album, 200), playing: m.playing === true });
    }));
  } },
  kvm: { names: ['kvm'], start: (S, emit) => {
    const { kvm } = S.d;
    if (!kvm) return () => {};
    const say = (mode) => emit('kvm', { mode, device: mode === 'home' ? '' : str(kvm.partner, 100) || S.net().ids()[0] || '' });
    if (S.system === 'mac') { kvm.on('where', say); return () => kvm.removeListener('where', say); }
    const was = kvm.onWhere;
    const mine = (...a) => { try { say(a[0]); } catch (_) { /* the app's own part follows */ } return was && was(...a); };
    kvm.onWhere = mine;
    return () => { if (kvm.onWhere === mine) kvm.onWhere = was; };
  } },
};
// This computer shows that device's notifications (the person's switch, per pair in Multi-device).
function takes(S, from) { const n = S.d.notifs; return !!n && (typeof n._takes === 'function' ? n._takes(from) : !!S.d.settings.notifs.receive); }

function events(S, h) {
  const on = (name, fn, o) => {
    if (!EVENTS.includes(name)) refuse(`No event "${name}"`);
    if (typeof fn !== 'function') refuse('on(name, fn)');
    let off;
    if (name === 'computer.idle') { // each listener its own time: {seconds}, 5 minutes unless it says
      const secs = int(o && o.seconds, 10, 86400, 300);
      off = watch().idle(S, secs, (x) => h.safe(fn, x));
    } else {
      off = listen(S, name, (x) => h.safe(fn, x));
    }
    let gone = false;
    const once = () => { if (!gone) { gone = true; off(); } };
    h.onStop(once);
    return once;
  };
  // why(name): '' when this computer tells of it, else a sentence for the person.
  const why = (name) => (EVENTS.includes(name) ? S.t(watch().unavailable(S, name)) : S.t('No such event'));
  // now(name): how it is at this moment, for the names in NOW → the event's own payload, or null when it can't be told.
  const now = async (name) => {
    if (!Object.hasOwn(NOW, name)) refuse(`Nothing to read for "${String(name).slice(0, 40)}"`);
    try { return await NOW[name](S); } catch (_) { return null; }
  };
  return { names: EVENTS.slice(), on, why, now };
}

// ---- phone ----

function phone(S) {
  const ref = () => crypto.randomUUID();
  const done = async (p) => { const m = await p; return m.ok === false ? refuse(str(m.error, 300) || 'The phone couldn’t') : m; };
  const notifs = (dev) => { const id = S.phone(dev); if (!takes(S, id)) refuse('Notifications is off in TwinDesk'); return id; };
  const mine = (h, id) => !h.from || h.from === id;
  const item = (id, nid) => { const x = (S.d.notifs.history || []).find((n) => n.id === nid && mine(n, id)); return x || refuse('That notification is gone'); };
  const media = new Map(); // phone → what it last said plays
  const fs = (dev, msg) => { const r = ref(); return done(S.hubAsk('files', dev, { t: T.FS_DO, ref: r, ...msg }, T.FS_DONE, (m) => m.ref === r)).then(() => true); };
  const name = (v) => (typeof v === 'string' && v.trim() && v.length <= 255 && !/[/\u0000-\u001f]/.test(v) && !['.', '..'].includes(v.trim()) ? v.trim() : refuse('name'));
  const call = async (dev, msg) => { const m = await S.hubAsk('calls', dev, { t: T.CALL_DO, ...msg }, T.CALL_DONE, (x) => !x.a || x.a === msg.a); return m.ok === false ? refuse(str(m.error, 300) || 'The phone couldn’t') : true; };
  const saved = (what, dev, msg) => { // the files come back as a Send, taken because they were asked for here
    S.gate(what);
    const id = S.phone(dev);
    S.borrow(id);
    const hub = S.d.hub();
    if (hub && hub.emit) hub.emit('asked', S.d.phoneCtx ? S.d.phoneCtx(id) : hub.phone);
    return S.net().send(id, msg) || refuse('That phone isn’t connected');
  };
  return {
    devices: () => S.phoneIds().map((id) => {
      const s = S.stateOf(id) || {}, i = (S.unit(id).phone || {}).info || {};
      const b = Number.isFinite(i.battery) ? i.battery : s.battery;
      return { id, ...S.net().info(id), battery: Number.isFinite(b) ? b : null, charging: !!(i.charging || s.charging) };
    }),
    notifications: {
      list: (dev) => { const id = notifs(dev); return (S.d.notifs.history || []).filter((x) => mine(x, id)).map((x) => ({ id: x.id, app: x.app, appName: x.appName, title: x.title, text: x.body, at: x.at, reply: !!x.reply, picture: !!x.pic, actions: (x.actions || []).map((a, i) => ({ i, label: typeof a === 'string' ? a : str(a && (a.title || a.label || a.t), 100) })) })); },
      // The picture it came with (a photo in a chat, a video's), a data URL or ''. Only when asked: they are large.
      picture: (nid, dev) => { const id = notifs(dev), x = (S.d.notifs.history || []).find((y) => y.id === nid && mine(y, id)); return (x && x.pic) || ''; },
      reply: (nid, text, dev) => { item(notifs(dev), nid); return S.call('notifReply', { id: String(nid), text: str(text, 2000) }); },
      act: (nid, i, dev) => { item(notifs(dev), nid); return S.d.notifs.act(nid, Number(i)); },
      dismiss: (nid, dev) => { item(notifs(dev), nid); return S.d.notifs.dismiss(nid); },
    },
    messages: {
      threads: async (dev, n) => (await S.hubAsk('messages', dev, { t: T.SMS_THREADS, n: int(n, 1, 300, 60) }, T.SMS_THREADS)).items || [],
      thread: async (id, o, dev) => { const m = await S.hubAsk('messages', dev, { t: T.SMS_THREAD, id: String(id).slice(0, 20), before: int(o && o.before, 0, 1e15, 0), n: int(o && o.n, 1, 200, 50) }, T.SMS_THREAD, (x) => String(x.id) === String(id)); return { items: m.items || [], more: !!m.more }; },
      send: async (to, text, dev) => {
        if (!str(to, 60).trim() || !str(text, 5000)) refuse('to, text');
        const r = ref();
        await done(S.hubAsk('messages', dev, { t: T.SMS_SEND, to: str(to, 60).trim(), body: str(text, 5000), ref: r }, T.SMS_SENT, (m) => m.ref === r, 60000));
        return true;
      },
    },
    calls: {
      log: async (dev, n) => (await S.hubAsk('calls', dev, { t: T.CALL_LOG, n: int(n, 1, 300, 100) }, T.CALL_LOG)).items || [],
      contacts: async (q, dev) => (await S.hubAsk('calls', dev, { t: T.CONTACTS, q: str(q, 80) }, T.CONTACTS, (m) => m.q === undefined || m.q === str(q, 80))).items || [],
      dial: (number, dev) => { const n = str(number, 40).replace(/[^0-9+*#]/g, ''); return n ? call(dev, { a: 'dial', number: n }) : Promise.reject(new Error('number')); },
      answer: (dev) => call(dev, { a: 'answer' }),
      hangup: (dev) => call(dev, { a: 'end' }),
    },
    photos: {
      list: async (o, dev) => { const x = isObj(o) ? o : {}; const kind = ['all', 'photos', 'videos', 'screenshots'].includes(x.kind) ? x.kind : 'all'; const m = await S.hubAsk('media', dev, { t: T.MEDIA_LIST, kind, before: str(x.before, 40), n: int(x.n, 1, 500, 120) }, T.MEDIA_LIST, (y) => !y.kind || y.kind === kind); return { items: m.items || [], more: !!m.more, next: str(m.next, 40) }; },
      thumb: async (id, dev) => { const [one] = mediaIds(id); const m = await S.hubAsk('media', dev, { t: T.MEDIA_THUMB, ids: [one] }, T.MEDIA_THUMB, (y) => y.id === one); return str(m.data, 2e6); },
      save: async (ids, dev) => saved('media', dev, { t: T.MEDIA_SAVE, ids: mediaIds(ids) }),
      delete: async (ids, dev) => { const m = await S.hubAsk('media', dev, { t: T.MEDIA_DELETE, ids: mediaIds(ids) }, T.MEDIA_DELETE, () => true, 60000); return { gone: m.ids || [], failed: m.failed || 0, confirm: m.confirm === true }; },
    },
    files: {
      list: async (dir, dev) => { const p = phonePath(dir || ''); const m = await S.hubAsk('files', dev, { t: T.FS_LIST, path: p, hidden: false }, T.FS_LIST, (y) => (y.path || '') === p); return m.error ? refuse(str(m.error, 300)) : { path: p, items: m.items || [], free: m.free || 0, total: m.total || 0 }; },
      save: async (paths, dev) => saved('files', dev, { t: T.FS_SAVE, paths: (Array.isArray(paths) ? paths : [paths]).slice(0, 500).map(phonePath).filter(Boolean) }),
      upload: async (dir, paths, dev) => {
        S.gate('files');
        const id = S.phone(dev), p = phonePath(dir || ''), list = localPaths(paths), batch = crypto.randomUUID();
        S.borrow(id);
        S.net().send(id, { t: T.FS_EXPECT, batch, path: p });
        return S.send(list, id, batch);
      },
      rename: async (p, to, dev) => fs(dev, { a: 'rename', path: phonePath(p) || refuse('path'), name: name(to) }),
      mkdir: async (dir, n, dev) => fs(dev, { a: 'mkdir', path: phonePath(dir || ''), name: name(n) }),
      delete: async (paths, dev) => { const l = (Array.isArray(paths) ? paths : [paths]).slice(0, 500).map(phonePath).filter(Boolean); return l.length ? fs(dev, { a: 'delete', path: l[0].split('/').slice(0, -1).join('/'), paths: l }) : refuse('paths'); },
    },
    media: {
      state: async (dev) => {
        if (S.d.settings.audio.phoneMedia === false) refuse('Media controls is off in TwinDesk');
        const id = S.phone(dev);
        if (!media.has(id)) { media.set(id, null); S.hear(T.PHONE_MEDIA, (m, from) => { if (from === id) { if (m.art === undefined && media.get(id) && media.get(id).title === m.title) m = { ...m, art: media.get(id).art }; media.set(id, m); } }); } // a cover comes only when it changed
        // Asked again, the phone says it afresh.
        const m = await S.ask(id, { t: T.PHONE_MEDIA_WANT, on: true }, T.PHONE_MEDIA, undefined, 3000).catch(() => media.get(id));
        return m && !m.none ? { app: str(m.app, 200), appName: str(m.appName, 100), title: str(m.title, 200), artist: str(m.artist, 200), album: str(m.album, 200), playing: m.playing === true, duration: Number(m.duration) || 0, position: Number(m.position) || 0, art: str(m.art === undefined ? (media.get(id) || {}).art : m.art, 400000) } : null;
      },
      act: async (a, o, dev) => {
        if (S.d.settings.audio.phoneMedia === false) refuse('Media controls is off in TwinDesk');
        if (!['play', 'pause', 'toggle', 'next', 'prev', 'seek'].includes(a)) refuse('play, pause, toggle, next, prev or seek');
        return S.net().send(S.phone(dev), { t: T.PHONE_MEDIA_CTL, a, ...(a === 'seek' ? { pos: int(o && o.pos, 0, 1e9, 0) } : {}) });
      },
    },
    apps: {
      list: (dev) => ((S.unit(S.phone(dev)).phone || {}).apps || []).map((a) => ({ id: a.id, name: a.name, icon: str(a.icon, 200000) })),
      open: (pkg, dev) => {
        const u = S.unit(S.phone(dev)), a = ((u.phone || {}).apps || []).find((x) => x.id === pkg);
        if (!a) refuse('That app isn’t on the phone');
        if (!u.views || !u.views.openApp) refuse('Not on this phone');
        u.views.openApp(a.id, a.name);
        return true;
      },
    },
    toggles: {
      get: (dev) => { const s = S.stateOf(S.phone(dev)); if (!s) refuse('The phone hasn’t said yet'); const q = s.qs || {}; const out = {}; for (const k of ['wifi', 'bluetooth', 'data', 'hotspot', 'torch', 'dnd', 'rotate', 'saver', 'volume', 'ringer']) if (q[k] !== undefined) out[k] = q[k]; return out; },
      set: (k, v, dev) => {
        const id = S.phone(dev);
        if (k === 'volume') return S.tell(id, { do: 'volume', level: Math.max(0, Math.min(1, Number(v) || 0)), stream: 'media' });
        if (k === 'ringer') return S.tell(id, { do: 'ringer', mode: ['normal', 'vibrate', 'silent'].includes(v) ? v : refuse('normal, vibrate or silent') });
        if (!['wifi', 'bluetooth', 'data', 'hotspot', 'torch', 'dnd', 'rotate', 'saver'].includes(k)) refuse(`No switch "${k}"`);
        return S.tell(id, { do: 'qs', id: k, on: v === true });
      },
    },
    // The phone's screen in a window here, as from its page.
    screen: (dev) => { const { views } = S.unit(S.phone(dev)); if (!views || !views.openScreen) refuse('Not on this phone'); views.openScreen(); return true; },
    ring: (on, dev) => S.tell(S.phone(dev), { do: on === false ? 'ringStop' : 'ring' }),
    lock: (dev) => S.tell(S.phone(dev), { do: 'lock' }),
  };
}

// ---- control ----

// The devices this computer is paired with: connected, or near and ready to be connected. Never a new pairing.
function known(S) {
  const v = S.view(), out = new Map();
  const list = (x) => (Array.isArray(x) ? x : isObj(x) ? [x] : []);
  const near = new Set([...list(v.found), ...(S.d.discovery && S.d.discovery.list ? S.d.discovery.list() : [])].map((d) => d && d.id));
  const put = (id, name, os, connected, go) => {
    if (typeof id !== 'string' || !id || out.has(id)) return;
    out.set(id, { id, name: str(name, 100), os: str(os, 20), phone: P.isPhoneOs(os), connected, near: connected || near.has(id), go });
  };
  for (const id of S.net().ids()) { const i = S.net().info(id); put(id, i.name, i.os, true, null); }
  for (const d of list(isObj(v.phone) && v.phone.nearby)) { near.add(d.id); put(d.id, d.name, d.os || 'android', d.connected === true, ['connectPhone', d.id]); }
  // The Mac's paired list and the computers it is a guest of; elsewhere the one it is a guest of, and its own guests.
  if (Array.isArray(v.paired)) for (const d of [...v.paired, ...list(isObj(v.guest) && v.guest.hosts)]) put(d && d.id, d && d.name, d && d.os, false, ['pairWith', d && d.id]);
  else if (isObj(v.paired)) put(v.paired.macId, v.paired.macName, v.paired.os, false, ['connectAgain']);
  for (const d of list(v.guests)) put(d && d.id, d && d.name, d && d.os, false, ['connectGuest', d && d.id]);
  return out;
}

// TwinDesk's pages and what is on them, as its own search has it (shared/search-index.js).
function places(S) {
  const { LIST, ofPage, isOn } = require('./modules.js');
  const { PAGES, forApp } = require('./search-index.js');
  const mac = S.system === 'mac', out = [], names = {};
  const label = { overview: 'Overview', connection: 'Connection', general: 'General', about: 'About', cursor: 'Mouse', files: 'File Sharing', camera: 'Camera', controller: 'Controller' }; // as the sidebar has them
  for (const p of Object.values(PAGES)) {
    const id = (mac ? p.mac : p.win) || p.desk;
    if (!id || names[id] || id === 'fullkvm') continue; // Professional's own
    const m = LIST.find((x) => x.id === ofPage(id));
    if (m ? !isOn(S.d.settings.modules, m.id) : !label[id]) continue;
    names[id] = S.t(label[id] || m.label);
    out.push({ id, title: names[id], page: '', words: '' });
  }
  for (const e of forApp(mac ? 'mac' : 'windows')) if (names[e.id]) out.push({ id: e.id, title: S.t(e.t), page: names[e.id], words: str(e.k, 500) });
  return out;
}

function control(S) {
  const here = (p) => { const [g, k] = p.split('.'); const s = S.d.settings; return s && isObj(s[g]) && s[g][k] !== undefined ? s[g][k] : undefined; };
  const can = (e) => { const g = e[0].split('.')[0]; const a = S.d.actions || {}; return g === 'hub' ? typeof a.hub === 'function' : (SETTERS[g] || []).some((n) => typeof a[n] === 'function'); };
  const find = (p) => { const e = SETTINGS.find((x) => x[0] === p); return e && here(p) !== undefined && can(e) ? e : refuse(`No setting "${String(p).slice(0, 60)}"`); };
  const most = (p, x) => (p === 'kvm.speed' && S.system !== 'mac' ? 3 : x.max); // what each app keeps (*/settings.js)
  const valid = ([p, , type, x = {}], v) => {
    if (type === 'switch') return typeof v === 'boolean' && !(x.offOnly && v);
    if (type === 'number') return Number.isFinite(v) && v >= x.min && v <= most(p, x);
    if (p === 'ui.style') return require('./look.js').styles().includes(v); // a plugin's theme too
    if (type === 'select') return x.options.includes(v);
    return v === '' || /^#[0-9a-f]{6}$/i.test(v);
  };
  const set = async (p, v) => {
    let e;
    try { e = find(p); } catch (x) { return { ok: false, why: x.message }; }
    if (!valid(e, v)) return { ok: false, why: e[3] && e[3].offOnly && v === true ? 'Only you can switch this on, in TwinDesk' : 'Not a value for it', value: here(p) };
    const [g, k] = p.split('.');
    try {
      if (g === 'hub') await S.call('hub', { do: 'set', what: k, on: v });
      else await S.call(SETTERS[g].find((n) => typeof S.d.actions[n] === 'function'), { [k]: v });
    } catch (x) { return { ok: false, why: x.message, value: here(p) }; }
    const now = here(p);
    return now === v || (typeof v === 'number' && Math.abs(now - v) < 0.51) ? { ok: true, value: now } : { ok: false, why: 'TwinDesk didn’t take it', value: now };
  };
  const api = (name) => { const a = S.d.api || {}; return (a.control && a.control[name]) || refuse('Not in this app'); };
  const post = (r) => (r && r.ok ? { ok: true, value: r.body } : { ok: false, why: String((r && r.error) || 'failed') });
  // The one-to-one Local API calls the other device "peer": here it has its id, as everywhere.
  const only = () => S.net().ids()[0] || '';
  const inner = (id) => (S.net().mesh ? id : id && id === only() ? PEER : id);
  const outer = (o) => (S.net().mesh || !o || !o[PEER] ? o : only() ? { [only()]: o[PEER] } : {});
  const lets = (o) => o.in === true;
  const NO = { ok: false, why: 'Only you can switch this on, in TwinDesk' };
  const { SIDES } = P;
  const more = require('./plugin-control.js').extras(S, refuse);
  // Overview's controls of that very device (shared/devctl.js): one-to-one has one DevCtl, whichever it is with.
  const side = (id) => {
    const c = S.d.devctl;
    if (!c || !S.net().ids().includes(id)) return null;
    if (c.byId) return c.byId.get(id) || null;
    const on = (c.link && c.link.current) || {};
    return on.deviceId ? (on.deviceId === id ? c : null) : S.net().ids().length === 1 ? c : null;
  };
  const DEVICE_DO = ['ring', 'ringStop', 'lock', 'sleep', 'bluetooth', 'dnd', 'volume'];
  const power = (id) => {
    const r = (side(id) || {}).remote || {}, i = P.isPhoneOs((S.net().info(id) || {}).os) ? (S.unit(id).phone || {}).info || {} : {};
    const b = Number.isFinite(i.battery) ? i.battery : r.battery;
    return { battery: Number.isFinite(b) && b >= 0 ? b : null, charging: !!(i.charging || r.charging) };
  };
  return {
    pages: {
      list: () => places(S),
      open: (id) => { if (!places(S).some((x) => x.id === id)) refuse('No such page'); return typeof S.d.goTab === 'function' ? (S.d.goTab(id), true) : refuse('Not in this app'); },
    },
    // devices() the whole list (plugin-control.js); .list and .connect what the palette shows.
    devices: Object.assign(() => more.devices(), {
      list: () => [...known(S).values()].map(({ go, ...d }) => ({ ...d, connect: !!go && !d.connected && d.near, ...(d.connected ? power(d.id) : { battery: null, charging: false }) })),
      // What that phone or computer says of itself, and what it can be asked to do; null before it has said.
      state: (id) => {
        const c = side(id), r = c && c.remote;
        if (!r) return null;
        if (typeof c.peek === 'function') c.peek();
        const v = r.qs && r.qs.volume !== undefined ? r.qs.volume : r.volume, off = (x) => (x === undefined ? null : x);
        return { can: DEVICE_DO.filter((k) => r.can && r.can[k] === true), volume: off(v), bluetooth: off(r.bluetooth), dnd: off(r.dnd), ringing: !!r.ringing, ...power(id) };
      },
      do: async (id, what, value) => {
        const c = side(id), r = c && c.remote;
        if (!DEVICE_DO.includes(what)) refuse(DEVICE_DO.join(', '));
        if (!r) refuse('That device isn’t connected');
        const media = what === 'volume' && r.qs && r.qs.volume !== undefined;
        if (!media && !(r.can && r.can[what])) refuse('That device can’t');
        if (what === 'volume' && !Number.isFinite(value)) refuse('volume: 0 to 1');
        await c.do({ do: what, ...(what === 'volume' ? { level: Math.max(0, Math.min(1, value)), ...(media ? { stream: 'media' } : {}) } : ['bluetooth', 'dnd'].includes(what) ? { on: value === true } : {}) });
        return true;
      },
      connect: async (id) => {
        const d = known(S).get(id);
        if (!d) refuse('Not paired with this computer');
        if (d.connected) return true;
        if (!d.near) refuse('That device isn’t near');
        await S.call(...d.go);
        return true;
      },
    }),

    get: (p) => { find(p); return here(p); },
    set,
    list: () => SETTINGS.filter((e) => here(e[0]) !== undefined && can(e)).map(([p, label, type, x = {}]) => ({ path: p, type, label: S.t(label), value: here(p), ...x, ...(type === 'number' ? { max: most(p, x) } : {}) })),
    // Multi-device: {selfId, cells: [{id, x, y}]} as the Local API's /v1/layout. One-to-one: {side, along}, where the other computer is.
    // (kvm.pcSide is that on a Mac; on Windows and Linux it's where this one is, seen from the other.)
    layout: {
      get: () => { const l = (S.d.api || {}).layout; if (l) { const r = l.get(); return r && r.error ? refuse(r.error) : r; } const { pcSide, along } = S.d.settings.kvm; return { side: !pcSide ? '' : S.system === 'mac' ? pcSide : P.opposite(pcSide), along: Number.isFinite(along) ? along : null }; },
      set: async (v) => {
        const l = (S.d.api || {}).layout;
        if (l) { const r = await l.post(isObj(v) ? v : {}); return r && (r.ok === false || r.error) ? { ok: false, why: String(r.error || 'failed') } : { ok: true, value: l.get() }; }
        const side = isObj(v) ? v.side : v;
        if (!SIDES.includes(side)) return { ok: false, why: `side: ${SIDES.join(', ')}` };
        const a = S.d.actions || {};
        if (typeof a.setLayout === 'function') await a.setLayout(side); else await S.call('setKvm', { pcSide: S.system === 'mac' ? side : P.opposite(side) });
        return { ok: true, value: { side } };
      },
      map: more.map,
      move: more.move,
    },
    pairs: {
      get: () => outer(api('pair').get()),
      set: async (id, feature, x) => (!isObj(x) || lets(x) || feature === 'terminal' ? NO : post(await api('pair').post({ id: inner(id), feature, ...('out' in x ? { out: x.out } : {}), ...('in' in x ? { in: x.in } : {}) }))),
    },
    audio: {
      get: () => { const a = api('audio').get(); return { ...a, peers: outer(a.peers) }; },
      set: async (x) => {
        if (!isObj(x) || x.receive === true || x.micSend === true || x.micReceive === true || x.peers !== undefined) return NO;
        return post(await api('audio').post(x));
      },
    },
    kvm: {
      get: () => { const k = api('kvm').get(); return { mode: k.mode, device: k.partner === PEER ? only() : k.partner || '' }; },
      home: () => { S.d.kvm.home(); return true; },
      // The keyboard and mouse straight to a computer, as its jump shortcut does. to: {display, side, offset}, where the
      // pointer comes out there (control.kvm.displays); without it, where it would over the edge.
      to: (id, to) => (typeof S.d.kvm.jumpTo === 'function' ? !!S.d.kvm.jumpTo(String(id), isObj(to) ? to : undefined) : refuse('Not in this app')),
      // Another computer's displays: [{id, name, x, y, w, h}].
      displays: (id) => { const k = S.d.kvm; const l = typeof k._theirDisplays === 'function' ? k._theirDisplays(String(id)) : String(id) === only() && k.map ? k.map.theirs : []; return (l || []).map((d) => ({ id: d.id, name: d.name || '', x: d.x, y: d.y, w: d.w, h: d.h })); },
      locked: more.lock.get,
      lock: more.lock.set,
    },
    portals: more.portals,
    screen: more.screen,
    rezume: more.rezume,
    shelf: more.shelf,
    transfers: more.transfers,
    apps: more.apps,
    can: more.can,
    run: more.run,
    connect: more.connect,
    disconnect: more.disconnect,
    monitors: more.monitors,
    share: more.share,
    plugins: more.plugins,
    send: async (paths, dev) => {
      const list = localPaths(paths), ids = S.net().ids();
      const id = dev || ids[0] || refuse('No device is connected');
      if (!ids.includes(id)) refuse('That device isn’t connected');
      return S.send(list, id);
    },
    clipboard: {
      get: () => S.clipText(),
      set: (text) => { S.clipboard.writeText(String(text || '').slice(0, 1e6)); return true; },
      // Recent, newest first: the start of each text. copy(at) puts one back on the clipboard.
      recent: () => { const l = (S.view().clipboard || {}).history; return (Array.isArray(l) ? l : []).slice(0, 100).map((h) => ({ at: Number(h.at) || 0, dir: h.dir === 'in' ? 'in' : 'out', image: !!h.image, text: h.image ? '' : str(h.text, 300) })); },
      copy: async (at) => { const l = (S.view().clipboard || {}).history, i = Array.isArray(l) ? l.findIndex((h) => Number(h.at) === at) : -1; if (i < 0) refuse('That copy is gone'); await S.call('copyHistory', i); return true; },
      send: (dev, text) => { const id = dev || S.net().ids()[0] || refuse('No device is connected'); return sendClip(S, id, text === undefined ? S.clipText() : String(text)); },
    },
  };
}

// ---- shortcuts ----

function shortcuts(S, h) {
  const { globalShortcut } = S.el;
  const mine = new Map(); // id → accelerator
  const drop = (id) => { const a = mine.get(id); if (!a) return; mine.delete(id); S.keys.delete(a); try { globalShortcut.unregister(a); } catch (_) { /* the app is quitting */ } };
  h.onStop(() => { for (const id of [...mine.keys()]) drop(id); for (const k of [...S.commands.keys()]) if (k.startsWith(`${h.id}/`)) S.commands.delete(k); });
  const wayland = () => S.system === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY);
  return {
    // A command that runs fn in the TwinDesk that is open, for a shortcut of the system's own: Linux, where Wayland
    // lets no app have one. '' elsewhere.
    command: (id, fn) => {
      if (S.system !== 'linux' || typeof fn !== 'function' || !/^[a-z][a-z0-9-]{0,19}$/.test(id)) return '';
      S.commands.set(`${h.id}/${id}`, () => h.safe(fn));
      const q = (s) => (/^[\w./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
      const { app } = S.el;
      const own = process.env.APPIMAGE || process.execPath;
      return [own, ...(app && app.isPackaged === false ? [path.resolve(process.argv[1] || '.')] : [])].map(q).join(' ') + ` --plugin=${h.id}/${id}`;
    },
    set: (id, accelerator, fn) => {
      id = String(id);
      drop(id);
      if (!accelerator) return { ok: true };
      if (typeof fn !== 'function') return { ok: false, why: 'fn' };
      if (wayland()) return { ok: false, why: S.t('Wayland lets no app have shortcuts that work everywhere') };
      const a = accel(accelerator, S.system);
      if (!a) return { ok: false, why: S.t('Not a shortcut: at least Ctrl, Alt or Command and a key') };
      if (S.keys.has(a) || globalShortcut.isRegistered(a)) return { ok: false, why: S.t('Another part of TwinDesk uses it') };
      let ok = false;
      try { ok = globalShortcut.register(a, () => h.safe(fn)); } catch (_) { return { ok: false, why: S.t('Not a shortcut: at least Ctrl, Alt or Command and a key') }; }
      if (ok === false) return { ok: false, why: S.t('Another app uses it') };
      mine.set(id, a);
      S.keys.set(a, h.id);
      return { ok: true };
    },
  };
}
// Electron's words, or what row.keys records (Mod+Shift+KeyK): → Electron's, or ''.
function accel(v, system) {
  const MODS = { mod: 'CommandOrControl', ctrl: 'Control', control: 'Control', alt: 'Alt', option: 'Alt', shift: 'Shift', meta: 'Super', super: 'Super', win: 'Super', command: 'Command', cmd: 'Command', commandorcontrol: 'CommandOrControl', cmdorctrl: 'CommandOrControl' };
  const CODES = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`' };
  const parts = String(v).split('+').map((x) => x.trim());
  const key = parts.pop();
  const mods = [];
  for (const p of parts) { let m = MODS[p.toLowerCase()]; if (!m) return ''; if (m === 'Super' && system === 'mac') m = 'Command'; if (!mods.includes(m)) mods.push(m); }
  const k = (/^Key([A-Z])$/.exec(key) || /^Digit([0-9])$/.exec(key) || [])[1] || CODES[key] || (/^[a-z]$/.test(key) ? key.toUpperCase() : key);
  if (!k || MODS[k.toLowerCase()]) return '';
  if (!mods.some((m) => m !== 'Shift') && !/^F([1-9]|1\d|2[0-4])$/.test(k) && !/^Media/.test(k)) return '';
  return [...mods, k].join('+');
}

// ---- flick ---- (shared/flick.js, docs/flick.md)
// A scene: a page of the plugin's that draws the animation where files leave or come in. Its data goes with every play.
function flick(S, h) {
  const f = () => S.d.flick || refuse('Not in this app');
  h.onStop(() => { if (S.d.flick) for (const drag of [false, true]) S.d.flick.setScene(h.id, null, drag); });
  const set = (drag) => (s) => {
    if (!h.alive()) return;
    if (s && !insidePath(s.html, /\.html$/)) refuse('html: an .html file inside the plugin');
    const data = s && s.data !== undefined ? JSON.stringify(s.data) : 'null';
    if (data.length > 64 * 1024) refuse('data: 64 KB at most');
    if (s && s.light && !/^#[0-9a-f]{6}$/i.test(s.light)) refuse('light: a colour, as #ff3b2f');
    f().windows = S.windows;
    const scene = s ? { html: s.html, data: JSON.parse(data), light: s.light } : null;
    f().setScene(h.id, scene, drag);
    if (!drag && h.drawn) h.drawn(scene); // the phones' flicks look the same
  };
  return {
    set: set(false), setDrag: set(true),
    why: () => { const w = f().cant(); return w && S.t(w); },
    preview: (o) => { const w = f().preview(!(o && o.leaving === true), !!(o && o.drag === true)); if (w) refuse(S.t(w)); },
  };
}

const CAPS = {
  actions, events, phone, control, shortcuts,
  confirm: (S, h) => (o) => S.windows().confirm(h.id, h.m.name, o),
  window: (S, h) => ({
    open: (o) => S.windows().open(h.id, o, h.safe),
    displays: () => S.windows().displays(S.system === 'mac' ? S.d.helper : null),
    pointer: () => { const p = S.el.screen.getCursorScreenPoint(); return { x: p.x, y: p.y }; },
  }),
  computer: (S) => (S.made.computer ||= require('./plugin-computer.js').api(S)),
  crossing: (S, h) => (S.made.crossing ||= new (require('./crossanim.js').CrossAnim)(S)).api(h),
  flick: (S, h) => flick(S, h),
  screen: (S, h) => (S.made.screen ||= new (require('./plugin-screen.js').PluginScreen)(S)).api(h),
  trackpad: (S, h) => require('./plugin-trackpad.js').api(S, h),
  input: (S, h) => (S.made.input ||= new (require('./plugin-input.js').PluginInput)(S)).api(h),
  phonewindow: (S, h) => (S.made.pw ||= new (require('./plugin-phonewindow.js').PhoneWindows)(S)).api(h),
};

module.exports = { PluginServices, EVENTS, SETTINGS, SETTERS, SOURCES, accel };
