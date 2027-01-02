// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Made by test/plugapp.js from shared/*.js, without the lines that are only a comment. Don't edit it here.
// Pieces of one name belong together: Microsoft's compiler takes 16 KB of text in one.
#pragma once

namespace td::plug {

inline const NodeModule kApp[] = {
    {"protocol", R"js('use strict';
const T = {"CALL_DO":"call.do","CALL_DONE":"call.done","CALL_LOG":"call.log","CALL_STATE":"call.state","CLIP":"clip","CONTACTS":"contacts","FS_DO":"fs.do","FS_DONE":"fs.done","FS_EXPECT":"fs.expect","FS_LIST":"fs.list","FS_SAVE":"fs.save","HUB_POLICY":"hub.policy","MEDIA_DELETE":"media.delete","MEDIA_LIST":"media.list","MEDIA_SAVE":"media.save","MEDIA_THUMB":"media.thumb","NOTIF":"notif","PHONE_ACTIVE_APP":"phone.activeApp","PHONE_INFO":"phone.info","PHONE_MEDIA":"phone.media","PHONE_MEDIA_CTL":"phone.media.ctl","PHONE_MEDIA_WANT":"phone.media.want","SMS_NEW":"sms.new","SMS_SEND":"sms.send","SMS_SENT":"sms.sent","SMS_THREAD":"sms.thread","SMS_THREADS":"sms.threads"};
module.exports = { T, SIDES: ["left","right","top","bottom"], HOTKEYS: ["AltRight","AltLeft","Alt","ControlRight","ControlLeft","Control","ShiftRight","ShiftLeft","Shift","MetaRight","MetaLeft","Meta"], isPhoneOs: (os) => ["android","ios"].includes(os), opposite: (s) => ({"left":"right","right":"left","top":"bottom","bottom":"top"})[s] };
)js"},
    {"plugin-services", R"js('use strict';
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
const SETTERS = {
  kvm: ['setKvm'], keys: ['setKeys'], app: ['setApp'], updates: ['setUpdates'], clipboard: ['setClipboard'], audio: ['setAudio'], monitor: ['setMonitor'],
  sharing: ['setSharingOpts'], notifs: ['setNotifs'], files: ['setFiles'], rezume: ['setReZume', 'setRezume'], phone: ['setPhone'], net: ['setNet'], ui: ['setLook'],
};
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
  hear(type, fn) {
    let set = this.types.get(type);
    if (!set) {
      this.types.set(type, set = new Set());
      this.net().on(type, (m, from) => { for (const f of [...set]) { try { f(m || {}, from); } catch (e) { this.log(`[plugins] ${type}: ${e.message}`); } } });
    }
    set.add(fn);
    return () => set.delete(fn);
  }
  _coming(which, fn) {
    this.ups ||= { onUp: new Set(), onDown: new Set() };
    if (!this.coming) { this.coming = true; for (const k of ['onUp', 'onDown']) this.net()[k]((id) => { for (const f of [...this.ups[k]]) f(id); }); }
    this.ups[which].add(fn);
    return () => this.ups[which].delete(fn);
  }
  onUp(fn) { return this._coming('onUp', fn); }
  onDown(fn) { return this._coming('onDown', fn); }
  phoneIds() { const n = this.net(); return n ? n.ids().filter((id) => P.isPhoneOs(n.info(id).os)) : []; }
  phone(id) {
    const ids = this.phoneIds();
    if (id) return ids.includes(id) ? id : refuse('That phone isn’t connected');
    return ids[ids.length - 1] || refuse('No phone is connected');
  }
  gate(what) { const s = this.d.settings; if (!s || !s.hub || !s.hub[what]) refuse(`${HUB_OF[what]} is off in TwinDesk`); }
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
  ctl(id) { const c = this.d.devctl; return c ? (c.byId ? c.byId.get(id) || null : c) : null; }
  tell(id, cmd) { const c = this.ctl(id); return c ? c.do(cmd) : refuse('Not on that phone'); }
  view() { const { state, actions: a } = this.d; const v = state ? state() : a && a.getState ? a.getState() : null; return isObj(v) ? v : {}; }
  stateOf(id) { const c = this.ctl(id); return (c && c.remote) || null; }
  units() { const { phones, phone, views } = this.d; return phones ? phones.all || [] : phone ? [{ phone, views }] : []; }
  unit(id) { const { phones } = this.d; return (phones ? phones.unit(id) : this.units()[0]) || {}; }
  send(paths, id, batch) {
    const f = this.d.files, u = f && (f.unit ? f.unit(id) : f);
    if (!u) return refuse('Not in this app');
    return (batch ? !!u.sendBatch(paths, 'send', batch) : u.send(paths) !== false) || refuse('Nothing to send');
  }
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
function actions(S) {
  const Cat = require('./deck-catalog.js');
  const M = require('./deck-model.js');
  const LOCAL = Cat.ENTRIES.filter((x) => !x.device && !['widgets', 'deck'].includes(x.group) && x.id !== 'clip.send' && x.action.k !== 'slider');
)js"},
    {"plugin-services", R"js(  const group = (id) => S.t((Cat.GROUPS.find((g) => g.id === id) || {}).name || id);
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
  const parse = (a) => {
    if (!isObj(a)) return refuse('Unknown action');
    const id = typeof a.k === 'string' ? a.k + (a.what ? `.${a.what}` : '') : String(a.id || '');
    if (id.startsWith('phone.')) { const what = id.slice(6).toLowerCase(); return PHONE.some((p) => p[0] === what) ? { ...a, k: 'phone', what } : refuse('Unknown action'); }
    const x = LOCAL.find((e) => e.id === id);
    if (!x) return refuse('Unknown action');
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
const watch = () => require('./plugin-watch.js'); // the system's own word, not a look every few seconds
const both = (...fns) => () => { for (const f of fns) f(); };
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
)js"},
    {"plugin-services", R"js(      say(frontOf(windows.find((w) => w.wid === front)));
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
  const why = (name) => (EVENTS.includes(name) ? S.t(watch().unavailable(S, name)) : S.t('No such event'));
  const now = async (name) => {
    if (!Object.hasOwn(NOW, name)) refuse(`Nothing to read for "${String(name).slice(0, 40)}"`);
    try { return await NOW[name](S); } catch (_) { return null; }
  };
  return { names: EVENTS.slice(), on, why, now };
}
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
)js"},
    {"plugin-services", R"js(      get: (dev) => { const s = S.stateOf(S.phone(dev)); if (!s) refuse('The phone hasn’t said yet'); const q = s.qs || {}; const out = {}; for (const k of ['wifi', 'bluetooth', 'data', 'hotspot', 'torch', 'dnd', 'rotate', 'saver', 'volume', 'ringer']) if (q[k] !== undefined) out[k] = q[k]; return out; },
      set: (k, v, dev) => {
        const id = S.phone(dev);
        if (k === 'volume') return S.tell(id, { do: 'volume', level: Math.max(0, Math.min(1, Number(v) || 0)), stream: 'media' });
        if (k === 'ringer') return S.tell(id, { do: 'ringer', mode: ['normal', 'vibrate', 'silent'].includes(v) ? v : refuse('normal, vibrate or silent') });
        if (!['wifi', 'bluetooth', 'data', 'hotspot', 'torch', 'dnd', 'rotate', 'saver'].includes(k)) refuse(`No switch "${k}"`);
        return S.tell(id, { do: 'qs', id: k, on: v === true });
      },
    },
    screen: (dev) => { const { views } = S.unit(S.phone(dev)); if (!views || !views.openScreen) refuse('Not on this phone'); views.openScreen(); return true; },
    ring: (on, dev) => S.tell(S.phone(dev), { do: on === false ? 'ringStop' : 'ring' }),
    lock: (dev) => S.tell(S.phone(dev), { do: 'lock' }),
  };
}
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
  if (Array.isArray(v.paired)) for (const d of [...v.paired, ...list(isObj(v.guest) && v.guest.hosts)]) put(d && d.id, d && d.name, d && d.os, false, ['pairWith', d && d.id]);
  else if (isObj(v.paired)) put(v.paired.macId, v.paired.macName, v.paired.os, false, ['connectAgain']);
  for (const d of list(v.guests)) put(d && d.id, d && d.name, d && d.os, false, ['connectGuest', d && d.id]);
  return out;
}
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
  const only = () => S.net().ids()[0] || '';
  const inner = (id) => (S.net().mesh ? id : id && id === only() ? PEER : id);
  const outer = (o) => (S.net().mesh || !o || !o[PEER] ? o : only() ? { [only()]: o[PEER] } : {});
  const lets = (o) => o.in === true;
  const NO = { ok: false, why: 'Only you can switch this on, in TwinDesk' };
  const { SIDES } = P;
  const more = require('./plugin-control.js').extras(S, refuse);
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
    devices: Object.assign(() => more.devices(), {
      list: () => [...known(S).values()].map(({ go, ...d }) => ({ ...d, connect: !!go && !d.connected && d.near, ...(d.connected ? power(d.id) : { battery: null, charging: false }) })),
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
      to: (id, to) => (typeof S.d.kvm.jumpTo === 'function' ? !!S.d.kvm.jumpTo(String(id), isObj(to) ? to : undefined) : refuse('Not in this app')),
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
      recent: () => { const l = (S.view().clipboard || {}).history; return (Array.isArray(l) ? l : []).slice(0, 100).map((h) => ({ at: Number(h.at) || 0, dir: h.dir === 'in' ? 'in' : 'out', image: !!h.image, text: h.image ? '' : str(h.text, 300) })); },
      copy: async (at) => { const l = (S.view().clipboard || {}).history, i = Array.isArray(l) ? l.findIndex((h) => Number(h.at) === at) : -1; if (i < 0) refuse('That copy is gone'); await S.call('copyHistory', i); return true; },
      send: (dev, text) => { const id = dev || S.net().ids()[0] || refuse('No device is connected'); return sendClip(S, id, text === undefined ? S.clipText() : String(text)); },
    },
  };
}
function shortcuts(S, h) {
  const { globalShortcut } = S.el;
  const mine = new Map(); // id → accelerator
  const drop = (id) => { const a = mine.get(id); if (!a) return; mine.delete(id); S.keys.delete(a); try { globalShortcut.unregister(a); } catch (_) { /* the app is quitting */ } };
  h.onStop(() => { for (const id of [...mine.keys()]) drop(id); for (const k of [...S.commands.keys()]) if (k.startsWith(`${h.id}/`)) S.commands.delete(k); });
  const wayland = () => S.system === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY);
  return {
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
function accel(v, system) {
  const MODS = { mod: 'CommandOrControl', ctrl: 'Control', control: 'Control', alt: 'Alt', option: 'Alt', shift: 'Shift', meta: 'Super', super: 'Super', win: 'Super', command: 'Command', cmd: 'Command', commandorcontrol: 'CommandOrControl', cmdorctrl: 'CommandOrControl' };
)js"},
    {"plugin-services", R"js(  const CODES = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`' };
  const parts = String(v).split('+').map((x) => x.trim());
  const key = parts.pop();
  const mods = [];
  for (const p of parts) { let m = MODS[p.toLowerCase()]; if (!m) return ''; if (m === 'Super' && system === 'mac') m = 'Command'; if (!mods.includes(m)) mods.push(m); }
  const k = (/^Key([A-Z])$/.exec(key) || /^Digit([0-9])$/.exec(key) || [])[1] || CODES[key] || (/^[a-z]$/.test(key) ? key.toUpperCase() : key);
  if (!k || MODS[k.toLowerCase()]) return '';
  if (!mods.some((m) => m !== 'Shift') && !/^F([1-9]|1\d|2[0-4])$/.test(k) && !/^Media/.test(k)) return '';
  return [...mods, k].join('+');
}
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
)js"},
    {"plugin-control", R"js('use strict';
const P = require('./protocol.js');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const SIDES = P.SIDES;
const CALLS = [
  'pauseSend', 'resumeSend', 'forgetSend', 'cancelDrop', 'transfer', 'pinHistory', 'muteNotifApp', 'openReceivedFolder', 'openDrive',
  'listApps', 'launchApp', 'wakePeer', 'refreshFound', 'openMonitor', 'remoteScreen', 'iosScreen', 'identifyDisplays',
  'addVirtual', 'resizeVirtual', 'removeVirtual', 'checkUpdates',
];
const plain = (v) => { try { return JSON.parse(JSON.stringify(v)); } catch (_) { return null; } };
function extras(S, refuse) {
  const mac = () => S.system === 'mac';
  const mesh = () => !!S.net().mesh;
  const state = () => (S.d.state ? S.d.state() : S.call('getState')) || {};
  const up = (id) => S.net().ids().includes(id);
  function devices() {
    const st = state(), out = new Map();
    const add = (id, name, os, x) => {
      if (typeof id !== 'string' || !id) return;
      const o = out.get(id) || { id, name: '', os: '', phone: false, paired: false, connected: false, selected: false, nearby: false, dial: false };
      out.set(id, { ...o, ...x, name: o.name || String(name || ''), os: o.os || String(os || ''), phone: P.isPhoneOs(o.os || os) });
    };
    for (const id of S.net().ids()) { const i = S.net().info(id); add(id, i.name, i.os, { connected: true, paired: true }); }
    if (mesh()) for (const p of st.peers || []) add(p.id, p.name, p.os, { paired: p.state !== 'via', connected: !!p.connected, selected: !!p.selected, dial: p.role === (mac() ? 'host' : 'guest'), ...(p.via ? { via: p.via.map(String) } : {}) });
    else if (mac()) {
      for (const h of (st.guest && st.guest.hosts) || []) add(h.id, h.name, h.os, { paired: true, dial: true });
      for (const g of st.paired || []) add(g.id, g.name, g.os, { paired: true });
    } else {
      if (st.paired) add(st.paired.macId, st.paired.macName, st.paired.os, { paired: true, dial: true });
      for (const g of st.guests || []) add(g.id, g.name, g.os, { paired: true });
    }
    for (const f of st.found || []) add(f.id, f.name, f.os, { nearby: true });
    return [...out.values()];
  }
  const known = (id) => devices().find((d) => d.id === id) || refuse('No such device');
  function connect(id) {
    const d = known(id);
    if (d.connected) return true;
    if (!d.paired) refuse('Pair it in TwinDesk first');
    if (d.phone) S.call('connectPhone', id);
    else if (mesh() && d.dial && S.d.mesh && S.d.mesh.links.get(id)) S.d.mesh.links.get(id).connect(true);
    else if (!mesh() && d.dial) S.call('connectAgain');
    else if (!d.nearby) refuse('It isn’t nearby. Open TwinDesk on it');
    else if (mac()) S.call('pairWith', id);
    else S.call('connectGuest', id);
    return true;
  }
  function disconnect(id) {
    const d = known(id);
    if (!d.connected) return true;
    if (mesh() && !d.selected) S.call(mac() ? 'selectPeer' : 'setActivePeer', id);
    S.call(d.phone ? 'disconnectPhone' : 'disconnect');
    return true;
  }
  function monitors() {
    const { fromElectron } = require('./screen-mesh.js');
    const one = (device) => (d) => ({ device, id: d.id, name: d.name || '', x: d.x, y: d.y, width: d.w, height: d.h, scale: d.scale || 1, primary: d.primary === true });
    const mine = fromElectron(S.el.screen).map(one(''));
    if (mesh()) return mine;
    const st = state(), v = mac() ? st.input && st.input.map : st.kvmState && st.kvmState.map;
    return [...mine, ...((v && v.theirs) || []).map(one(S.net().ids()[0] || ''))];
  }
  function map() {
    const m = mesh() && state().layout && state().layout.map;
    return m ? { arranged: !!m.arranged, skip: m.skip !== false, positions: m.world, monitors: (m.monitors || []).map((x) => ({ device: x.dev, id: x.id, x: x.x, y: x.y, width: x.w, height: x.h })) } : null;
  }
  async function move(v) {
    if (!isObj(v)) refuse('move({…})');
    const go = (name, ...a) => (mac() && !name.startsWith('setMap') ? S.call(name, a.length > 2 ? { id: a[0], x: a[1], y: a[2], ...(a.length > 3 ? { snap: a[3] } : {}) } : a[0]) : S.call(name, ...a));
    if (!mesh()) {
      if (!SIDES.includes(v.side) || !Number.isFinite(v.along)) return { ok: false, why: `side: ${SIDES.join(', ')}, and along` };
      await S.call('moveKvm', { side: v.side, along: Math.round(v.along) });
      return { ok: true };
    }
    if (v.reset === true) { await S.call('resetMap'); return { ok: true }; }
    if (typeof v.skip === 'boolean') { await S.call('setMapSkip', v.skip); return { ok: true }; }
    const cells = () => state().layout.cells;
    if (typeof v.id !== 'string' || !cells()[v.id]) return { ok: false, why: 'No such device' };
    if (isObj(v.cell)) {
      const { x, y } = v.cell;
      if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: false, why: 'cell: {x, y}' };
      const was = state().layout.rev;
      await go('setLayoutCell', v.id, x, y);
      return state().layout.rev !== was ? { ok: true } : { ok: false, why: 'It has to be next to another device' };
    }
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return { ok: false, why: 'x and y' };
    await go('moveOnMap', v.id, v.x, v.y, ...(Number.isFinite(v.snap) ? [v.snap] : []));
    return { ok: true };
  }
  const share = {
    get() {
      const st = state();
      const p = mac() ? st.stream || {} : st.pcScreen || {};
      const on = mac() ? !!(st.sharing && st.sharing.on) : !!p.mode && p.mode !== 'off';
      const word = (m) => ({ virtual: 'extend', none: 'off', default: st.displayMode || 'mirror' }[m] || m || 'off');
      const targets = Array.isArray(p.targets) ? p.targets.map((t) => ({ device: t.id, name: t.name || '', mode: mac() && !on ? 'off' : word(t.mode), status: String(t.status || '') })) : [];
      return { on: on || targets.some((t) => t.mode !== 'off'), mode: on ? (mac() ? word(st.displayMode) : p.mode) : 'off', status: String(p.status || ''), error: String(p.error || ''), targets };
    },
    async start(o) {
      const { mode = 'mirror', device = '', monitor = '' } = isObj(o) ? o : {};
      if (!['mirror', 'extend'].includes(mode)) return { ok: false, why: 'mode: mirror, extend' };
      if (!S.net().ids().length) return { ok: false, why: 'No device is connected' };
      if (device && !up(device)) return { ok: false, why: 'That device isn’t connected' };
      const mine = monitors().filter((m) => !m.device);
      if (monitor && !mine.some((m) => m.id === String(monitor))) return { ok: false, why: 'No such monitor' };
      const screen = monitor || (mine.find((m) => m.primary) || mine[0] || {}).id || '';
      if (mac()) {
        if (mesh() && device) {
          if (!state().sharing.on) for (const t of (state().stream || {}).targets || []) if (t.id !== device && t.mode === 'default') await S.call('setStreamTarget', { id: t.id, choice: { mode: 'none' } });
          const r = await S.call('setStreamTarget', { id: device, choice: mode === 'extend' ? { mode: 'virtual' } : { mode, displayId: screen } });
          if (r && r.ok === false) return { ok: false, why: String(r.error || 'failed') };
        } else {
          await S.call('setDisplayMode', mode);
          if (monitor && mode === 'mirror') await S.call('selectDisplay', Number(monitor));
        }
        if (!state().sharing.on) await S.call('setSharing', true);
        return { ok: true, value: share.get() };
      }
      if (mesh() && device) {
        const r = await S.call('setPcScreenTarget', device, { mode, ...(mode === 'mirror' ? { displayId: screen } : {}) });
        if (r && r.ok === false) return { ok: false, why: r.error === 'virtual-limit' ? 'The virtual display is already used by another device' : String(r.error || 'failed') };
      } else {
        if (monitor && mode === 'mirror') await S.call('setPcScreen', { monitor: String(monitor) });
        await S.call('setPcScreenMode', mode);
      }
      const now = share.get();
      return now.on ? { ok: true, value: now } : { ok: false, why: now.error || 'TwinDesk didn’t start it', value: now };
    },
    async stop(device = '') {
      const on = share.get();
      if (device && mesh()) await (mac() ? S.call('setStreamTarget', { id: device, choice: { mode: 'none' } }) : S.call('setPcScreenTarget', device, { mode: 'off' }));
      else if (mac()) await S.call('setSharing', false);
      else {
        for (const t of on.targets) if (t.mode !== 'off') await S.call('setPcScreenTarget', t.device, { mode: 'off' });
        if (share.get().on) await S.call('setPcScreenMode', 'off');
      }
      return { ok: true, value: share.get() };
    },
  };
  const plugins = {
    list: () => (S.plugins ? S.plugins().list() : []),
    set: (id, on) => (S.plugins ? S.plugins().set(String(id), on === true) : { ok: false, why: 'Not in this app' }),
  };
  const lock = {
    get: () => { const st = state(), v = (mac() ? st.input : st.kvmState) || {}; return v.locked === true; },
    set: async (on) => {
      if (on && !S.net().ids().length) return { ok: false, why: 'No device is connected' };
      await S.call('setKvm', { locked: on === true });
      return { ok: true };
    },
  };
  const portals = {
    get: () => plain(S.d.kvm.portalView()),
    set: async (rules, device) => {
      if (!Array.isArray(rules)) refuse('rules: a list');
      await S.call('setPortals', { rules, ...(device === undefined ? {} : { peer: String(device) }) });
      const now = (S.d.kvm.portalView().peers || []).find((x) => device === undefined || x.id === String(device));
      return now && JSON.stringify(now.rules.map((x) => x.id)) === JSON.stringify(rules.map((x) => x && x.id)) ? { ok: true } : { ok: false, why: 'TwinDesk didn’t take it' };
    },
  };
  const shelf = {
    open: (view) => { S.call('showFileShelf', view === 'shelf' ? 'shelf' : 'recent'); return true; },
    add: (paths) => { if (typeof S.d.shelf !== 'function') refuse('Not in this app'); S.d.shelf({ view: 'shelf', add: (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string').slice(0, 200) }); return true; },
  };
  const own = () => S.d.actions || {};
  const can = () => CALLS.filter((n) => typeof own()[n] === 'function');
  const run = async (name, ...a) => plain((await (CALLS.includes(name) ? S.call(name, ...a) : refuse('Not something a plugin may do'))) ?? null);
  const transfers = () => plain((state().files || {}).transfers) || [];
  const apps = () => plain((state().apps || {}).list) || [];
  function screen(id) {
    const d = known(id);
    if (!d.connected) refuse('That device isn’t connected');
    if (d.phone) refuse('ctx.phone.screen(id) for a phone');
    if (mesh() && !d.selected) S.call(mac() ? 'selectPeer' : 'setActivePeer', id);
    if (typeof own().openMonitor === 'function') S.call('openMonitor');
    else S.call('remoteScreen', { share: true });
    return true;
  }
  const rezume = {
    offer: () => { const r = state().rezume || {}; return r.on && r.incoming ? S.offerOf(r.incoming) : null; },
    take: () => { S.call('rezumeDo', { a: 'take' }); return true; },
    dismiss: () => { S.call('rezumeDo', { a: 'dismiss' }); return true; },
  };
  return { screen, rezume, devices, connect, disconnect, monitors, map, move, share, plugins, lock, portals, shelf, transfers, apps, run, can };
}
module.exports = { extras };
)js"},
    {"plugin-computer", R"js('use strict';
const refuse = (why) => { throw new Error(why); };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const level = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : refuse('level: 0 to 1'));
const COVER = 300, COVER_MAX = 5 * 1024 * 1024;
const ACTS = ['play', 'pause', 'toggle', 'next', 'prev', 'seek'];
function api(S) {
  const sys = () => S.deck().sys;
  const win = S.system === 'win', mac = S.system === 'mac';
  const helper = (cmd, args) => (S.d.helper || refuse('TwinDesk’s helper isn’t running')).request(cmd, args, 8000);
  const devices = (l) => (Array.isArray(l) ? l : []).map((x) => ({ id: String(x.id), name: str(x.name, 200), on: !!x.on }));
  const change = (input) => async (o) => {
    if (!isObj(o)) refuse('{level, muted}');
    const v = { input, ...(o.level !== undefined ? { level: level(o.level) } : {}), ...(o.muted !== undefined ? { mute: o.muted === true } : {}) };
    if (v.level === undefined && v.mute === undefined) refuse('{level, muted}');
    await sys().volume(v);
    return true;
  };
  const known = async (id, input) => {
    const a = await sys().audio();
    return ((input ? a.inputs : a.outputs) || []).some((x) => String(x.id) === id) ? id : refuse('No such sound device');
  };
  const sound = {
    get: async () => {
      const a = (await sys().audio()) || {};
      const n = (v) => (Number.isFinite(v) ? v : null);
      return { level: n(a.volume), muted: !!a.muted, mic: { level: n(a.micVolume), muted: !!a.micMuted }, outputs: devices(a.outputs), inputs: devices(a.inputs) };
    },
    set: change(false),
    mic: change(true),
    output: async (id) => { await sys().setDefault(await known(String(id), false), false); return true; },
    input: async (id) => { await sys().setDefault(await known(String(id), true), true); return true; },
  };
  const mixer = {
    list: async () => (mac ? [] : (await sys().mix()).map((a) => ({ name: a.name, level: a.level, muted: a.muted }))),
    set: async (name, o) => {
      if (mac) refuse('A Mac has no volume for each app');
      if (!isObj(o)) refuse('{level, muted}');
      await sys().mixSet({ name: str(name, 200), ...(o.level !== undefined ? { level: level(o.level) } : {}), ...(o.muted !== undefined ? { mute: o.muted === true } : {}) });
      return true;
    },
  };
  const cover = (url) => {
    try {
      if (!/^file:\/\//i.test(url)) return '';
      const file = require('url').fileURLToPath(url);
      if (require('fs').statSync(file).size > COVER_MAX) return '';
      const img = S.el.nativeImage.createFromPath(file);
      if (img.isEmpty()) return '';
      const { width, height } = img.getSize();
      const small = Math.max(width, height) > COVER ? img.resize(width > height ? { width: COVER } : { height: COVER }) : img;
      return `data:image/jpeg;base64,${small.toJPEG(82).toString('base64')}`;
    } catch (_) { return ''; }
  };
  async function onMac(fn) {
    if (S.made.pc) return fn(S.made.pc);
    const { PcMedia } = require('./web/pcmedia.js');
    const pc = new PcMedia({ key() {} });
    try {
      await new Promise((resolve) => { pc.once('change', resolve); setTimeout(resolve, 1500); pc.active(true); });
      return await fn(pc);
    } finally { pc.active(false); }
  }
  const time = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
  const media = {
    now: async (o) => {
      const art = !!(o && o.art === true);
      const of = (p, x) => ({ app: str(p.app, 200), title: str(p.title, 300), artist: str(p.artist, 300), album: str(p.album, 300), playing: p.playing === true, position: null, duration: null, ...x });
      if (win) {
        const p = ((await helper('deckMedia', art ? { art: true } : {})) || {}).playing;
        if (!p || !p.title) return null;
        const length = p.duration > 0 ? p.duration : null; // an app that tells Windows no time says 0 of 0
        return of({ ...p, playing: p.state === 'playing' }, { position: length || p.position > 0 ? time(p.position) : null, duration: length, ...(art ? { art: str(p.art, 400000) } : {}) });
      }
      if (mac) {
        return onMac(async (pc) => {
          const p = pc.state();
          if (!p.title) return null;
          const t = (await pc.position()) || {};
          return of(p, { position: time(t.position), duration: t.duration > 0 ? t.duration : null, ...(art ? { art: pc.art() } : {}) });
        });
      }
      const p = await require('./mpris.js').now();
      return p ? of(p, { position: time(p.position), duration: p.duration > 0 ? p.duration : null, ...(art ? { art: cover(p.artUrl) } : {}) }) : null;
    },
    act: async (a, o) => {
      if (!ACTS.includes(a)) refuse(`${ACTS.slice(0, -1).join(', ')} or seek`);
      const pos = a === 'seek' ? (Number.isFinite(o && o.pos) ? Math.min(1e6, Math.max(0, o.pos)) : refuse('seek: {pos}')) : 0;
      if (win) { await helper('deckMediaCtl', { a, ...(a === 'seek' ? { pos } : {}) }); return true; }
      if (mac) { await onMac((pc) => (a === 'seek' ? pc.seek(pos) : pc.proc ? pc.do(a === 'prev' ? 'previous' : a) : S.deck().exec({ k: 'media', what: { toggle: 'play', play: 'play', pause: 'play' }[a] || a }))); return true; }
      const m = require('./mpris.js');
      return (a === 'seek' ? await m.seek(pos) : await m.act(a === 'prev' ? 'previous' : a)) || refuse('Nothing is playing');
    },
  };
  const brightness = {
    list: async () => (((await sys().bright()) || {}).displays || []).map((d) => ({ id: String(d.id), name: str(d.name, 200), level: d.level, internal: !!d.internal })),
    set: async (v, id) => { await sys().setBright(id === undefined ? '' : String(id), level(v)); return true; },
  };
  const keyboard = {
    get: async () => { const k = (await sys().keyLight()) || {}; return Number.isFinite(k.level) ? { level: k.level } : null; },
    set: async (v) => { await sys().setKeyLight(level(v)); return true; },
  };
  const bluetooth = {
    get: async () => { const b = (await sys().bt()) || {}; return { on: !!b.radio, devices: (b.devices || []).map((d) => ({ id: String(d.id), name: str(d.name, 200), connected: !!d.connected, audio: !!d.audio })) }; },
    set: async (on) => { await sys().btRadio(on === true); return true; },
    connect: async (id, on = true) => { await sys().btConnect(String(id), on === true); return true; },
  };
  const windows = {
    list: async () => {
      const w = await sys().wins();
      const one = (min) => (x) => ({ id: x.wid, app: str(x.app, 300), title: str(x.title, 300), minimized: min, front: !min && x.wid === w.front, ...(min ? {} : { x: x.x, y: x.y, width: x.w, height: x.h }) });
      return [...w.windows.map(one(false)), ...w.minimized.map(one(true))];
    },
    board: async () => {
      const b = await S.deck().board();
      return {
        apps: b.apps.map((a) => ({ name: str(a.name, 200), icon: str(a.icon, 200000), windows: a.windows.map((w) => ({ id: w.wid, title: str(w.title, 200), minimized: !!w.min, front: w.wid === b.front, display: w.display, ...(w.f ? { x: w.f[0], y: w.f[1], width: w.f[2], height: w.f[3] } : {}) })) })),
        displays: b.displays.map((d) => ({ id: d.id, name: str(d.name, 200), primary: !!d.main, width: d.w, height: d.h })),
        desktops: (b.desks || []).map((d) => ({ id: d.id, name: str(d.name, 200), current: !!d.on, ...(d.display ? { display: d.display } : {}),
          windows: d.windows.map((w) => { const a = [...b.apps, ...b.known].find((x) => x.key === w.key) || {}; return { id: w.wid, title: str(w.title, 200), app: str(a.name, 200), icon: str(a.icon, 200000), display: w.display, ...(w.f ? { x: w.f[0], y: w.f[1], width: w.f[2], height: w.f[3] } : {}) }; }) })),
        can: { add: !!(b.deskCan && b.deskCan.add), move: !!(b.deskCan && b.deskCan.move) },
      };
    },
    desktop: async (desk, id) => {
      if (typeof desk !== 'string' || !desk || (id !== undefined && !Number.isFinite(id))) refuse('a desktop, and maybe a window');
      await (id === undefined ? sys().deskGo(desk) : sys().deskMove(id, desk));
      return true;
    },
    act: async (id, what) => {
      if (what === 'front' && win) { (S.d.helper || refuse('TwinDesk’s helper isn’t running')).send('winRaise', { wid: Number.isFinite(id) ? id : refuse('id') }); return true; }
      const op = { minimize: 'min', restore: 'restore', front: 'restore', close: 'close' }[what] || refuse('front, minimize, restore or close');
      await sys().winOp(Number.isFinite(id) ? id : refuse('id'), op);
      return true;
    },
    place: async (id, r) => {
      if (!Number.isFinite(id) || !isObj(r) || ![r.x, r.y, r.width, r.height].every(Number.isFinite)) refuse('id, {x, y, width, height}');
      await sys().frame(id, { x: r.x, y: r.y, w: r.width, h: r.height });
      return true;
    },
    snap: async (id, r, o) => {
      const part = isObj(r) ? r : null, n = part && [part.x, part.y, part.width, part.height];
      if (!Number.isFinite(id) || (n && !n.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))) refuse('id, {x, y, width, height} from 0 to 1');
      const all = await sys().wins(), w = { x: 0, y: 0, w: 900, h: 650, ...([...all.windows, ...all.minimized].find((x) => x.wid === id) || refuse('That window is gone')) }, ds = sys().displays();
      if (!ds.length) refuse('No display');
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2, on = Math.max(0, ds.findIndex((d) => cx >= d.x && cx < d.x + d.w && cy >= d.y && cy < d.y + d.h));
      const from = ds[on], to = o && o.next === true ? ds[(on + 1) % ds.length] : (o && ds.find((d) => d.id === String(o.display))) || from, fit = (v) => Math.min(1, Math.max(0, v));
      const p = part || { x: fit((w.x - from.x) / from.w), y: fit((w.y - from.y) / from.h), width: Math.min(1, w.w / to.w), height: Math.min(1, w.h / to.h) };
      const x = Math.min(p.x, 1 - p.width), y = Math.min(p.y, 1 - p.height);
      await sys().frame(id, { x: Math.round(to.x + x * to.w), y: Math.round(to.y + y * to.h), w: Math.round(p.width * to.w), h: Math.round(p.height * to.h) });
      return true;
    },
  };
  const apps = {
    list: async (o) => (await sys().apps()).map((a) => ({ id: a.id, name: a.name, ...(o && o.icons === true ? { icon: str(a.icon, 200000) } : {}) })),
    open: async (id) => { await sys().openApp(String(id)); return true; },
  };
  const share = async (paths) => {
    const l = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && require('path').isAbsolute(p) && require('fs').existsSync(p)).slice(0, 200);
    if (!l.length) refuse('No files');
    if (mac) new S.el.ShareMenu({ filePaths: l }).popup();
    else if (win) (S.d.helper || refuse('TwinDesk’s helper isn’t running')).send('share', { paths: l, title: require('path').basename(l[0]) });
    else refuse('This system has no Share');
    return true;
  };
  const can = () => {
    const c = sys().caps();
    return { sound: !!c.audio, mixer: !!c.mixer, media: true, brightness: !!c.bright, keyboard: mac || (!win && !!c.bright), bluetooth: !!c.bt, windows: !!c.windows, apps: true, share: mac || win };
  };
  const state = async () => {
    const st = (await sys().state()) || {}, p = sys().perf(st);
    return { dark: !!st.dark, cpu: p.cpu, memory: p.ram, temp: Number.isFinite(p.temp) ? p.temp : null };
  };
  return { can, sound, mixer, media, brightness, keyboard, bluetooth, windows, apps, share, state };
}
module.exports = { api };
)js"},
    {"plugin-watch", R"js('use strict';
const { spawn } = require('child_process');
const SLOW_MS = 30000, BACK_MS = 15000, CLIP_MS = 2000, SETTLE_MS = 800;
const quiet = (t) => { if (t && t.unref) t.unref(); return t; };
const DBUS = (path, iface) => ['--profile', `type='signal',path='${path}',interface='${iface}'`];
const PROGRAMS = {
  mac: {
    wifi: ['/sbin/route', ['-n', 'monitor'], /RTM_(NEWADDR|DELADDR|IFINFO)/],
    power: ['/usr/bin/pmset', ['-g', 'pslog'], /%/],
  },
  linux: {
    front: ['xprop', ['-root', '-spy', '_NET_ACTIVE_WINDOW'], /_NET_ACTIVE_WINDOW/],
    wifi: ['nmcli', ['monitor'], /\S/],
    power: ['dbus-monitor', ['--system', ...DBUS('/org/freedesktop/UPower/devices/DisplayDevice', 'org.freedesktop.DBus.Properties')], /PropertiesChanged/],
    media: ['dbus-monitor', ['--session', ...DBUS('/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties')], /PropertiesChanged/],
  },
};
function follow(S, what, look) {
  let stopped = false, proc = null, slow = null, settle = null, busy = false, again = false;
  const go = async (m) => {
    if (stopped) return;
    if (busy) { again = true; return; }
    busy = true;
    try { await look(m); } catch (_) { /* at the next change */ }
    busy = false;
    if (again) { again = false; go(); }
  };
  const byLook = () => { if (!stopped && !slow) slow = quiet(setInterval(go, SLOW_MS)); };
  const offs = [];
  const { helper } = S.d;
  const viaHelper = (cmd, args, mine) => {
    const arm = () => Promise.resolve(helper.request(cmd, { ...args, on: true }, 5000)).then(() => { clearInterval(slow); slow = null; }, byLook); // an older helper
    const heard = (name, m) => { if (mine(name, m || {})) go(m); };
    helper.on('event', heard);
    helper.on('ready', arm); // a restarted helper watches again
    arm();
    offs.push(() => { helper.removeListener('event', heard); helper.removeListener('ready', arm); Promise.resolve(helper.request(cmd, { ...args, on: false }, 5000)).catch(() => {}); });
  };
  const program = (S.system === 'mac' ? PROGRAMS.mac : PROGRAMS.linux)[what];
  const who = what === 'wifi' ? 'net' : what; // the helper's word for it
  if (S.system === 'win' && helper) viaHelper('sysWatch', { who }, (name, m) => name === 'sys' && m.who === who);
  else if (S.system === 'mac' && what === 'front' && helper) viaHelper('frontWatch', { who: 'plugins' }, (name) => name === 'front');
  else if (S.system !== 'win' && program) {
    const [cmd, args, re] = program;
    const p = proc = (S.spawn || spawn)(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    p.on('error', () => { if (proc === p) { proc = null; byLook(); } });
    p.on('exit', () => { if (proc === p) { proc = null; byLook(); } });
    p.stdout.on('data', (d) => { if (!settle && re.test(String(d))) settle = quiet(setTimeout(() => { settle = null; go(); }, what === 'front' ? 100 : SETTLE_MS)); });
  } else byLook();
  go();
  return () => {
    stopped = true;
    clearInterval(slow);
    clearTimeout(settle);
    for (const f of offs) f();
    const p = proc;
    proc = null;
    if (p) p.kill();
  };
}
function unavailable(S, name) {
  if (name === 'computer.windowDrag') return S.system !== 'linux' ? '' : 'Only Windows and macOS tell of windows being dragged';
  if (name === 'computer.fullscreen') return S.system === 'win' ? '' : 'Only Windows tells of apps in full screen';
  if (name !== 'app.front') return '';
  if (S.system === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY)) return 'Wayland doesn’t tell which app is in front';
  return '';
}
function idle(S, secs, fn) {
  let is = false, timer = null, stopped = false;
  const look = () => {
    if (stopped) return;
    const s = S.el.powerMonitor.getSystemIdleTime();
    if ((s >= secs) !== is) { is = s >= secs; fn({ idle: is, seconds: s }); }
    if (!stopped) timer = quiet(setTimeout(look, is ? BACK_MS : Math.max(1, secs - s) * 1000));
  };
  look();
  return () => { stopped = true; clearTimeout(timer); };
}
function clipboard(S, look) {
  const { helper } = S.d;
  if (S.system === 'win' && helper) {
    const heard = (name) => { if (name === 'clipboard') setTimeout(() => Promise.resolve(look()).catch(() => {}), 60); };
    helper.on('event', heard);
    Promise.resolve(look()).catch(() => {});
    return () => helper.removeListener('event', heard);
  }
  let count = null, busy = false;
  const go = async () => {
    if (busy) return;
    busy = true;
    try {
      if (S.system === 'mac' && helper) {
        const { changeCount } = await helper.request('clipboardInfo', {}, 3000);
        if (changeCount !== undefined && changeCount === count) return;
        count = changeCount;
      }
      await look();
    } catch (_) { /* next time */ } finally { busy = false; }
  };
  const t = quiet(setInterval(go, CLIP_MS));
  go();
  return () => clearInterval(t);
}
module.exports = { follow, unavailable, idle, clipboard, SLOW_MS, BACK_MS, CLIP_MS };
)js"},
    {"plugin-screen", R"js('use strict';
const GONE_MS = 250; // the question's window leaves the screen before the picture is taken
const MAX_WAITING = 4;
const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const isWayland = () => process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY);
function union(list) {
  const x = Math.min(...list.map((d) => d.x)), y = Math.min(...list.map((d) => d.y));
  return { x, y, width: Math.max(...list.map((d) => d.x + d.width)) - x, height: Math.max(...list.map((d) => d.y + d.height)) - y };
}
function within(rect, area) {
  const r = ['x', 'y', 'width', 'height'].map((k) => rect[k]);
  if (!r.every(Number.isFinite) || r[2] <= 0 || r[3] <= 0) return null;
  const x = Math.max(r[0], area.x), y = Math.max(r[1], area.y);
  const width = Math.min(r[0] + r[2], area.x + area.width) - x, height = Math.min(r[1] + r[3], area.y + area.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}
function pixels(rect, area, size) {
  const sx = size.width / area.width, sy = size.height / area.height;
  const x = Math.min(size.width - 1, Math.round((rect.x - area.x) * sx)), y = Math.min(size.height - 1, Math.round((rect.y - area.y) * sy));
  return { x, y, width: Math.max(1, Math.min(size.width - x, Math.round(rect.width * sx))), height: Math.max(1, Math.min(size.height - y, Math.round(rect.height * sy))) };
}
const smaller = (img, k) => { const s = img.getSize(); return img.resize({ width: Math.max(1, Math.round(s.width * k)), height: Math.max(1, Math.round(s.height * k)), quality: 'best' }); };
function encode(img, { jpeg, quality, most }) {
  let q = quality;
  for (;;) {
    const data = jpeg ? img.toJPEG(q) : img.toPNG();
    if (!most || data.length <= most) return { img, data };
    const s = img.getSize();
    if (Math.max(s.width, s.height) <= 64) throw new Error('maxBytes is too small for a picture');
    if (jpeg && q > 50) q = Math.max(50, q - 15);
    else img = smaller(img, Math.min(0.9, Math.max(0.3, Math.sqrt(most / data.length) * 0.95)));
  }
}
class PluginScreen {
  constructor(S, { shot, tool, wayland = isWayland, wait = GONE_MS } = {}) {
    this.S = S;
    this.wayland = wayland;
    this.wait = wait;
    this.shot = shot || (() => require('./debuglocal.js').waylandShot());
    this.tool = tool || (() => require('./debuglocal.js').waylandTool());
    this.last = Promise.resolve();
    this.waiting = 0;
  }
  displays() {
    const { screen } = this.S.el;
    const first = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d) => ({ id: d.id, name: d.label || '', ...d.bounds, scale: d.scaleFactor, primary: d.id === first }));
  }
  why() {
    if (this.S.system === 'mac' && this.S.el.systemPreferences.getMediaAccessStatus('screen') !== 'granted') return 'Screen Recording isn’t allowed for TwinDesk in System Settings';
    if (this.wayland() && !this.tool()) return 'Wayland: needs spectacle, grim or gnome-screenshot';
    return '';
  }
  async _grab(want, list) {
    const { desktopCapturer, nativeImage } = this.S.el;
    const all = { display: list.length === 1 ? want.id : 'all', area: union(list) };
    if (this.wayland()) return { img: nativeImage.createFromBuffer((await this.shot()).bin), ...all };
    const area = all.area, scale = Math.max(...list.map((d) => d.scale));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(area.width * scale), height: Math.round(area.height * scale) } });
    if (!sources.length) throw new Error('No picture: this computer may be locked, or its displays off');
    const one = sources.find((s) => String(s.display_id) === String(want.id)) || (sources.length === list.length ? sources[list.indexOf(want)] : null);
    if (one) return { img: one.thumbnail, display: want.id, area: { x: want.x, y: want.y, width: want.width, height: want.height } };
    if (sources.length !== 1) throw new Error('No picture of that display');
    return { img: sources[0].thumbnail, ...all };
  }
  async _take(o, want, list) {
    const g = await this._grab(want, list);
    let img = g.img, area = g.area;
    const taken = img.getSize();
    if (!taken.width || !taken.height) throw new Error('The picture is empty');
    if (o.rect) {
      const r = within(o.rect, area);
      if (!r) throw new Error('rect is outside the picture');
      img = img.crop(pixels(r, area, taken));
      area = r;
    }
    const s = img.getSize(), side = num(o.maxSide, 16, 32768, 0);
    if (side && Math.max(s.width, s.height) > side) img = smaller(img, side / Math.max(s.width, s.height));
    const jpeg = o.format === 'jpeg';
    const out = encode(img, { jpeg, quality: Math.round(num(o.quality, 30, 95, 80)), most: num(o.maxBytes, 1, Infinity, 0) });
    return { data: out.data, mime: jpeg ? 'image/jpeg' : 'image/png', ...out.img.getSize(), display: g.display, area, at: Date.now() };
  }
  _next(fn) {
    if (this.waiting >= MAX_WAITING) return Promise.reject(new Error('Too many pictures at once'));
    this.waiting += 1;
    const p = this.last.then(fn);
    this.last = p.catch(() => {}).then(() => { this.waiting -= 1; });
    return p;
  }
  api(h) {
    return {
      displays: () => this.displays(),
      why: () => this.why(),
      allowed: () => h.allowed('screen'),
      onAllowed: (fn) => h.onAllowed('screen', fn),
      capture: async (o) => {
        o = o && typeof o === 'object' ? { ...o } : {};
        const why = this.why();
        if (why) throw new Error(why);
        const pick = () => {
          const list = this.displays();
          const want = o.display === undefined ? list.find((d) => d.primary) || list[0] : list.find((d) => d.id === o.display);
          if (!want) throw new Error('No such display');
          return [want, list];
        };
        const [, list] = pick(); // a wrong display isn't worth a question
        const pass = await h.guard('screen', { why: o.why, all: this.wayland() && list.length > 1 });
        return this._next(async () => {
          if (pass.asked && this.wait) await new Promise((r) => setTimeout(r, this.wait));
          pass.check(); // taken back while it waited
          const r = await this._take(o, ...pick());
          pass.check();
          pass.used();
          return r;
        });
      },
    };
  }
}
module.exports = { PluginScreen, union, within, pixels, encode };
)js"},
    {"plugin-input", R"js('use strict';
const BUTTONS = { left: 0, right: 1, middle: 2 }; // the helpers' k.md numbers
const CODE = /^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|(?:Control|Shift|Alt|Meta)(?:Left|Right)|Enter|Escape|Tab|Backspace|Delete|Insert|Space|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|CapsLock|PrintScreen|ContextMenu|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash)$/;
const NAMES = {
  ctrl: 'ControlLeft', control: 'ControlLeft', shift: 'ShiftLeft', alt: 'AltLeft', option: 'AltLeft',
  win: 'MetaLeft', windows: 'MetaLeft', meta: 'MetaLeft', cmd: 'MetaLeft', command: 'MetaLeft', super: 'MetaLeft',
  enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace',
  delete: 'Delete', del: 'Delete', insert: 'Insert', space: 'Space', home: 'Home', end: 'End',
  pageup: 'PageUp', pagedown: 'PageDown', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
};
const MAX_KEYS = 6;
const MAX_TEXT = 20000;
const TYPE_GAP_MS = 12; // one character at a time: some apps mix up those that come in one burst (Windows 11's Notepad)
const HANDS_MS = 1500; // our own input this recent may be what the idle time saw
const HANDS_OFF_MS = 10e3; // after a yes: the click on it was the person's own input, and TwinDesk may be in front still
const MAX_WAITING = 8;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const inside = (p, r) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
const obj = (v) => (v && typeof v === 'object' ? v : {});
const points = (...v) => { if (!v.every(Number.isFinite)) throw new Error('x and y: numbers, in the desktop’s points'); };
const isWayland = () => process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY);
function codesOf(v) {
  const parts = Array.isArray(v) ? v : String(v || '').split('+');
  if (!parts.length || parts.length > MAX_KEYS) return null;
  const out = parts.map((raw) => {
    const p = String(raw).trim(), low = p.toLowerCase();
    if (CODE.test(p)) return p;
    if (Object.hasOwn(NAMES, low)) return NAMES[low];
    if (/^[a-z]$/.test(low)) return 'Key' + p.toUpperCase();
    if (/^[0-9]$/.test(p)) return 'Digit' + p;
    return CODE.test(p.toUpperCase()) ? p.toUpperCase() : null; // f5
  });
  return out.includes(null) ? null : out;
}
function ownWindows(el, windows, wayland = isWayland) {
  const blind = () => wayland() && el.app.commandLine.getSwitchValue('ozone-platform') !== 'x11';
  return {
    asking: () => windows().asks.length > 0,
    focused: () => !!el.BrowserWindow.getFocusedWindow(),
    places: () => {
      const list = el.BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed() && x.isVisible() && !x.isMinimized() && x.isFocusable() && !windows().all.has(x.webContents.id));
      return list.length && blind() ? null : list.map((x) => x.getBounds());
    },
  };
}
class PluginInput {
  constructor(S, { own, idle, wayland = isWayland, handsOff = HANDS_OFF_MS } = {}) {
    this.S = S;
    this.own = own || ownWindows(S.el, S.windows, wayland);
    this.idle = idle || (() => S.el.powerMonitor.getSystemIdleTime()); // whole seconds, our own input counts too
    this.wayland = wayland;
    this.handsOff = handsOff;
    this.sentAt = 0;
    this.last = Promise.resolve();
    this.waiting = 0;
  }
  can() {
    const pointer = this.S.system !== 'mac'; // the Mac's helper doesn't put the pointer at a place yet
    return { pointer, keys: true, type: !this.wayland(), why: this.why() || (this.hands() ? 'Someone is using this computer now' : '') };
  }
  why() {
    const { helper, kvm } = this.S.d;
    if (!helper) return 'TwinDesk’s helper isn’t running';
    return !kvm || !kvm.mode || kvm.mode === 'home' || (kvm.mode === 'driven' && !kvm.sub) ? '' : 'This mouse and keyboard are in use on another device: not now';
  }
  hands() {
    try { return this.idle() === 0 && Date.now() - this.sentAt > HANDS_MS; } catch (_) { return false; }
  }
  _clear(at) {
    if (this.own.asking()) throw new Error('A question of TwinDesk’s is open: not now');
    if (this.own.focused()) throw new Error('TwinDesk’s own window is in front: plugins can’t use it');
    if (!at) return;
    const places = this.own.places();
    if (!places) throw new Error('A window of TwinDesk’s is open, and Wayland doesn’t say where: close it first');
    if (places.some((r) => inside(at, r))) throw new Error('TwinDesk’s own window is there: plugins can’t use it');
  }
  _hand(pass) {
    const { S } = this;
    const held = new Map(); // key or button → what lets go of it
    let pointer = null; // where it put the pointer
    const send = (at, cmd, args) => {
      pass.check();
      const why = this.why();
      if (why) throw new Error(why);
      if (this.hands()) throw new Error('Someone is using this computer: not now');
      this._clear(at);
      this.sentAt = Date.now();
      S.d.helper.send(cmd, args);
    };
    const here = () => pointer || S.el.screen.getCursorScreenPoint();
    return {
      move(x, y) {
        const p = S.system === 'win' ? S.el.screen.dipToScreenPoint({ x, y }) : { x, y };
        send({ x, y }, 'moveTo', { x: Math.round(p.x), y: Math.round(p.y) });
        pointer = { x, y };
      },
      button(b, down) {
        send(here(), 'inject', { ev: { t: down ? 'k.md' : 'k.mu', b } });
        if (down) held.set(b, { t: 'k.mu', b }); else held.delete(b);
      },
      key(code, down) {
        send(null, 'inject', { ev: { t: down ? 'k.kd' : 'k.ku', code } });
        if (down) held.set(code, { t: 'k.ku', code }); else held.delete(code);
      },
      wheel: (dx, dy) => send(here(), 'inject', { ev: { t: 'k.wh', dx, dy, mode: 'line' } }),
      text: (text) => send(null, 'type', { text }),
      letGo() { if (S.d.helper) for (const ev of [...held.values()].reverse()) S.d.helper.send('inject', { ev }); held.clear(); },
    };
  }
  _next(fn) {
    if (this.waiting >= MAX_WAITING) return Promise.reject(new Error('Too many actions at once'));
    this.waiting += 1;
    const p = this.last.then(fn);
    this.last = p.catch(() => {}).then(() => { this.waiting -= 1; });
    return p;
  }
  async _settled(pass) {
    const end = Date.now() + this.handsOff;
    for (let calm = 0; calm < 3 && Date.now() < end;) {
      await wait(100);
      pass.check();
      calm = this.hands() || this.own.asking() || this.own.focused() ? 0 : calm + 1;
    }
  }
  async _do(h, why, need, act) {
    const can = this.can();
    if (need && !can[need]) throw new Error(need === 'type' ? 'Wayland: no typing of text, press keys instead' : 'The pointer can’t be moved on a Mac yet');
    const not = this.why();
    if (not) throw new Error(not);
    const pass = await h.guard('input', { why });
    return this._next(async () => {
      if (pass.asked) await this._settled(pass);
      const hand = this._hand(pass);
      try { await act(hand); } finally { hand.letGo(); }
      pass.used();
    });
  }
  api(h) {
    const button = (v) => (Object.hasOwn(BUTTONS, v) ? BUTTONS[v] : 0);
    const lines = (v) => Math.max(-100, Math.min(100, Number(v) || 0));
    const press = (hand, code) => { hand.key(code, true); hand.key(code, false); };
    return {
      can: () => this.can(),
      allowed: () => h.allowed('input'),
      onAllowed: (fn) => h.onAllowed('input', fn),
      move: async (x, y, o) => { points(x, y); return this._do(h, obj(o).why, 'pointer', (hand) => hand.move(x, y)); },
      click: async (x, y, o) => {
        points(x, y);
        const b = button(obj(o).button), count = Math.max(1, Math.min(3, Math.round(Number(obj(o).count)) || 1));
        return this._do(h, obj(o).why, 'pointer', async (hand) => {
          hand.move(x, y);
          await wait(40);
          for (let i = 0; i < count; i++) { hand.button(b, true); await wait(30); hand.button(b, false); await wait(60); }
        });
      },
      drag: async (x0, y0, x1, y1, o) => {
        points(x0, y0, x1, y1);
        const b = button(obj(o).button), steps = 12;
        return this._do(h, obj(o).why, 'pointer', async (hand) => {
          hand.move(x0, y0);
          await wait(50);
          hand.button(b, true);
          for (let i = 1; i <= steps; i++) { hand.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await wait(25); }
          await wait(50);
          hand.button(b, false);
        });
      },
      wheel: async (dx, dy, o) => this._do(h, obj(o).why, '', (hand) => hand.wheel(lines(dx), lines(dy))),
      keys: async (v, o) => {
        const codes = codesOf(v);
        if (!codes) throw new Error(`keys: ${JSON.stringify(v)} (up to ${MAX_KEYS}, like Ctrl+S or ['ControlLeft', 'KeyS'])`);
        return this._do(h, obj(o).why, '', async (hand) => {
          for (const c of codes) hand.key(c, true);
          await wait(40);
          for (const c of codes.slice().reverse()) hand.key(c, false);
        });
      },
      type: async (text, o) => {
        if (typeof text !== 'string' || !text || text.length > MAX_TEXT) throw new Error(`text: 1 to ${MAX_TEXT} characters`);
        return this._do(h, obj(o).why, 'type', async (hand) => {
          for (const c of text.replace(/\r\n/g, '\n')) { // whole characters: an emoji is two of a string's units
            if (c === '\n') press(hand, 'Enter'); else if (c === '\t') press(hand, 'Tab'); else hand.text(c);
            await wait(TYPE_GAP_MS);
          }
        });
      },
    };
  }
}
module.exports = { PluginInput, ownWindows, codesOf };
)js"},
    {"plugin-trackpad", R"js('use strict';
const EDGES = ['left', 'right', 'top', 'bottom'];
const SIZE = [0.02, 0.2];
function api(S, h) {
  const on = new Set(); // {edges, size, fn}
  let off = null, pads = 0, denied = false;
  const ask = async () => {
    const edges = EDGES.filter((e) => [...on].some((x) => x.edges.includes(e)));
    const r = await S.d.padEdges({ edges, size: Math.max(0, ...[...on].map((x) => x.size)) });
    pads = (r && r.pads) || 0;
    denied = !!(r && r.denied);
  };
  const quietly = () => ask().catch(() => {});
  const heard = (name, m) => {
    if (name !== 'padEdge' || !m || !EDGES.includes(m.edge)) return;
    const n = (v) => (Number.isFinite(v) ? v : 0);
    for (const x of [...on]) if (x.edges.includes(m.edge)) h.safe(x.fn, { at: m.at, edge: m.edge, by: n(m.by), pos: n(m.pos) });
  };
  const listen = () => {
    const { helper } = S.d;
    if (off || !helper) return;
    helper.on('event', heard);
    helper.on('ready', quietly); // a helper that started again knows nothing of it
    off = () => { helper.removeListener('event', heard); helper.removeListener('ready', quietly); off = null; };
  };
  const why = () => (pads ? '' : denied ? S.t('TwinDesk can’t read the touchpad yet. Allow mouse and keyboard access in Settings.') : S.t('No trackpad found'));
  return {
    edges: (o, fn) => {
      const edges = EDGES.filter((e) => o && Array.isArray(o.edges) && o.edges.includes(e));
      if (!edges.length || typeof fn !== 'function') throw new Error('{edges: left, right, top or bottom}, and a function');
      const x = { edges, size: Math.min(SIZE[1], Math.max(SIZE[0], Number.isFinite(o.size) ? o.size : 0.06)), fn };
      on.add(x);
      listen();
      quietly();
      const stop = () => { if (!on.delete(x)) return; if (!on.size && off) off(); quietly(); };
      h.onStop(stop);
      return stop;
    },
    info: async () => { await ask(); return { here: pads > 0, why: why() }; },
  };
}
module.exports = { api };
)js"},
    {"plugin-phonewindow", R"js('use strict';
const fs = require('fs');
const path = require('path');
const P = require('./protocol.js');
const CH = 'phoneview:layer';
const PRELOAD_WORLD = 999; // Electron's context isolation
const HIDDEN = ['sound', 'netsound', 'mic']; // they only play the phone's sound
const NAMES = ['open', 'close', 'app', 'rotate'];
const ACT = { down: 0, up: 1, move: 2, cancel: 3 };
const MAX_JS = 2 * 1024 * 1024;
const num = (v) => (Number.isFinite(v) ? v : 0);
const unit = (v) => Math.max(0, Math.min(1, num(v)));
function LAYER(host, data, run) {
  const canvas = document.getElementById('screen');
  const fns = { message: [], size: [], lock: [], stop: [] };
  const emit = (n, x) => { for (const f of fns[n].slice()) { try { f(x); } catch (e) { host.send({ t: 'error', text: String((e && e.stack) || e) }); } } };
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:40';
  document.body.appendChild(root);
  let seen = null, last = null, swallowed = false, dead = false;
  const pressed = new Set(); // mouse buttons it kept from the phone: their release is told wherever the pointer is by then
  const locked = () => document.pointerLockElement === canvas;
  const mods = (e) => ({ shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
  const ask = (e, x) => {
    let eat = false;
    try { eat = seen(x) === true; } catch (err) { host.send({ t: 'error', text: String((err && err.stack) || err) }); }
    if (eat) { e.preventDefault(); e.stopImmediatePropagation(); }
    return eat;
  };
  const key = (e) => ask(e, { type: e.type, code: e.code, key: e.key, repeat: e.repeat, ...mods(e) });
  const mouse = (e) => {
    if (e.target !== canvas && !locked() && !(pressed.size && /^pointer(up|cancel|move)$/.test(e.type))) return; // the bars stay TwinDesk's
    const r = canvas.getBoundingClientRect();
    const x = { type: { pointerdown: 'mousedown', pointerup: 'mouseup', pointercancel: 'mouseup', pointermove: 'mousemove', wheel: 'wheel' }[e.type], x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, dx: e.movementX || 0, dy: e.movementY || 0, button: e.button, buttons: e.buttons, pointer: e.pointerType || 'mouse', ...mods(e) };
    if (e.type === 'wheel') { x.deltaX = e.deltaX; x.deltaY = e.deltaY; }
    if (e.type === 'pointermove' && e.button >= 0) x.type = e.buttons & ([1, 4, 2, 8, 16][e.button] || 0) ? 'mousedown' : 'mouseup';
    const eat = ask(e, x);
    if (e.type === 'pointerdown') swallowed = eat;
    if (x.type === 'mousedown' && eat) pressed.add(e.button);
    else if (e.type === 'pointerup' || e.type === 'pointercancel') pressed.clear(); // the last one
    else if (x.type === 'mouseup') pressed.delete(e.button);
  };
  const menu = (e) => { if (swallowed) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const blur = () => { pressed.clear(); try { seen({ type: 'blur' }); } catch (_) { /* its own trouble */ } };
  const ALL = [['keydown', key], ['keyup', key], ['pointerdown', mouse], ['pointerup', mouse], ['pointercancel', mouse], ['pointermove', mouse], ['wheel', mouse], ['contextmenu', menu]];
  const listen = (on) => {
    const f = on ? 'addEventListener' : 'removeEventListener';
    for (const [n, fn] of ALL) window[f](n, fn, { capture: true, passive: false });
    window[f]('blur', blur);
  };
  const lockChange = () => emit('lock', locked());
  document.addEventListener('pointerlockchange', lockChange);
  const layer = {
    data, root,
    get canvasRect() { const r = canvas.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; },
    get size() { return last || { width: canvas.width, height: canvas.height }; },
    get locked() { return locked(); },
    capture(fn) { if (dead) return; if (seen) listen(false); seen = typeof fn === 'function' ? fn : null; if (seen) listen(true); },
    touch: (action, id, x, y) => host.send({ t: 'touch', action, id, x, y }),
    scroll: (x, y, dx, dy) => host.send({ t: 'scroll', x, y, dx, dy }),
    pointerLock: async (on) => { try { if (on) await canvas.requestPointerLock(); else if (locked()) document.exitPointerLock(); return true; } catch (_) { return false; } },
    send: (msg) => host.send({ t: 'msg', msg }),
    on: (n, fn) => { if (!fns[n]) throw new Error('on: ' + Object.keys(fns).join(', ')); fns[n].push(fn); return () => { fns[n] = fns[n].filter((f) => f !== fn); }; },
  };
  host.on((m) => {
    if (m.t === 'msg') emit('message', m.msg);
    else if (m.t === 'size') { last = m.size; emit('size', m.size); } else if (m.t === 'stop' && !dead) {
      emit('stop');
      dead = true;
      if (seen) listen(false);
      seen = null;
      document.removeEventListener('pointerlockchange', lockChange);
      if (locked()) document.exitPointerLock();
      root.remove();
    }
  });
  try { run(layer); } catch (e) { host.send({ t: 'error', text: String((e && e.stack) || e) }); }
}
const BUTTON_CSS = `.td-plugin-ctl { -webkit-app-region: no-drag; --app-region: no-drag; width: 26px; height: 24px; border: 0; border-radius: 6px; background: none; display: grid; place-items: center; padding: 0; flex: none; }
.td-plugin-ctl:hover { background: var(--hover); }
.td-plugin-ctl svg { width: 15px; height: 15px; fill: none; stroke: var(--text); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }`;
function BUTTON(layer) {
  const { title, d } = layer.data;
  const b = document.createElement('button');
  b.className = 'ctl td-plugin-ctl';
  b.title = title;
  b.setAttribute('aria-label', title);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  svg.appendChild(p);
  b.appendChild(svg);
  b.addEventListener('click', (e) => { if (e.isTrusted) layer.send('press'); });
  const at = document.getElementById('b-rail');
  at.parentNode.insertBefore(b, at);
  layer.on('stop', () => b.remove());
}
class PhoneWindows {
  constructor(S) {
    this.S = S;
    this.subs = new Set(); // {name, fn}
    this.known = new Map(); // window id → what the plugins were told of it
    this.watched = new Map(); // PhoneViews → its listeners
    this.layers = new Map(); // key → layer
    this.stops = new WeakSet(); // plugins (h) whose layers go when they stop
    this.seq = 0;
    this.offs = [];
  }
  units() { return this.S.units().filter((u) => u && u.views && u.views.views); }
  _device(u) { return u.id || (u.link && u.link.id) || this.S.phoneIds()[0] || ''; }
  _find(win) {
    const id = win && typeof win === 'object' ? win.id : win;
    for (const u of this.units()) { const v = u.views.views.get(Number(id)) || u.views.views.get(id); if (v && !HIDDEN.includes(v.kind) && v.win && !v.win.isDestroyed()) return { u, v }; }
    return null;
  }
  _view(u, v) {
    const s = v.size || {};
    return { id: v.id, device: this._device(u), kind: v.kind, app: v.app || (v.kind === 'screen' ? u.views.activeApp || '' : ''), title: String(v.title || ''), width: s.width || 0, height: s.height || 0, focused: !!v.win && !v.win.isDestroyed() && v.win.isFocused(),
      fingers: v.native || v.relay || v.usb ? 1 : 10 }; // only wireless debugging and the USB cable to an Android phone hold several
  }
  list() {
    const out = [];
    for (const u of this.units()) for (const v of u.views.views.values()) if (!HIDDEN.includes(v.kind) && v.win && !v.win.isDestroyed()) out.push(this._view(u, v));
    return out;
  }
  _watch() {
    for (const { views } of this.units()) {
      if (this.watched.has(views)) continue;
      const l = { change: () => this._look(), size: (v) => this._size(v) };
      views.on('change', l.change);
      views.on('size', l.size);
      this.watched.set(views, l);
    }
  }
  _start() {
    if (this.offs.length) return;
    this._watch();
    this.known = new Map(this.list().map((w) => [w.id, w]));
    this.offs.push(
      this.S.onUp(() => setTimeout(() => { if (this.offs.length) { this._watch(); this._look(); } }, 500)),
      this.S.hear(P.T.PHONE_ACTIVE_APP, () => setImmediate(() => this._look())),
    );
  }
  _maybeStop() {
    if (this.subs.size || this.layers.size) return;
    for (const f of this.offs.splice(0)) f();
    for (const [views, l] of this.watched) { views.removeListener('change', l.change); views.removeListener('size', l.size); }
    this.watched.clear();
    this.known.clear();
  }
  _emit(name, w) { for (const s of [...this.subs]) if (s.name === name) s.fn(w); }
  _look() {
    const now = new Map(this.list().map((w) => [w.id, w]));
    for (const [id, w] of this.known) if (!now.has(id)) { this.known.delete(id); for (const x of [...this.layers.values()]) if (x.win === id) this._drop(x, true); this._emit('close', w); }
    for (const [id, w] of now) {
      const was = this.known.get(id);
      this.known.set(id, w);
      if (!was) this._emit('open', w);
      else if (was.app !== w.app) this._emit('app', w);
    }
  }
  _size(v) {
    const f = this._find(v);
    if (!f) return;
    const w = this._view(f.u, f.v), was = this.known.get(w.id);
    for (const x of this.layers.values()) if (x.win === w.id) x.post({ t: 'size', size: { width: w.width, height: w.height } });
    this._look();
    this.known.set(w.id, w);
    if (was && was.width && (was.width > was.height) !== (w.width > w.height)) this._emit('rotate', w);
  }
  _put(h, win, { body, css, data, url, onMessage, onClose }) {
    const f = this._find(win);
    if (!f) throw new Error('That window is closed');
    if (!this.ipc) {
      this.ipc = true;
      this.S.el.ipcMain.on(CH, (e, m) => { const x = m && this.layers.get(m.key); if (x && e.sender === x.wc) this._from(x, m); });
    }
    const wc = f.v.win.webContents;
    const key = `${++this.seq}`;
    const x = { key, win: f.v.id, wc, world: 1200 + this.seq, down: new Map(), ready: false, queue: [], onMessage, onClose, h };
    x.post = (m) => { if (!x.ready) x.queue.push(m); else if (!wc.isDestroyed()) wc.send(CH, { key, m }); };
    x.end = () => {
      if (wc.isDestroyed()) return;
      wc.send(CH, { key, m: { t: 'stop' } });
      if (x.css) wc.removeInsertedCSS(x.css).catch(() => {});
    };
    const gone = () => { if (this.layers.has(key)) return false; x.end(); return true; };
    x.start = async () => {
      await wc.executeJavaScriptInIsolatedWorld(PRELOAD_WORLD, [{ code: `twindeskLayers(${JSON.stringify(key)}, ${x.world}, ${JSON.stringify(h.m.name)})` }]);
      if (gone()) return;
      if (css) x.css = await wc.insertCSS(css);
      if (gone()) return;
      const code = `(${LAYER})(globalThis.twindeskLayer, ${JSON.stringify(data === undefined ? null : data)}, function (layer) {\n${body}\n})`;
      await wc.executeJavaScriptInIsolatedWorld(x.world, [{ code, ...(url ? { url } : {}) }]);
      if (gone()) return;
      x.ready = true;
      for (const m of x.queue.splice(0)) x.post(m);
    };
    this.layers.set(key, x);
    this._start();
    const go = () => { if (!wc.isDestroyed() && this.layers.has(key)) x.start().catch((e) => { this.S.log(`[plugins] ${h.id}: phone window: ${e.message}`); this._drop(x); x.end(); }); };
    if (wc.isLoading()) wc.once('did-finish-load', go); else go();
    if (!this.stops.has(h)) { this.stops.add(h); h.onStop(() => { for (const l of [...this.layers.values()]) if (l.h === h) this._drop(l); }); }
    return x;
  }
  _from(x, m) {
    const d = m.m || {};
    const f = this._find(x.win);
    if (d.t === 'msg') return x.onMessage(d.msg);
    if (d.t === 'error') return this.S.log(`[plugins] ${x.h.id}: phone window: ${String(d.text).slice(0, 1000)}`);
    if (!f || !f.v.size || !x.h.alive()) return undefined;
    const { width, height } = f.v.size;
    if (d.t === 'scroll') return f.u.views._input(f.v, { t: 'scroll', x: unit(d.x) * width, y: unit(d.y) * height, hs: num(d.dx), vs: num(d.dy) });
    if (d.t !== 'touch' || !Object.hasOwn(ACT, d.action) || !Number.isInteger(d.id) || d.id < 0 || d.id > 9) return undefined;
    return this._touch(x, f, d.action, d.id, unit(d.x), unit(d.y));
  }
  _touch(x, f, action, id, px, py) {
    if (action === 'down') x.down.set(id, [px, py]);
    else if (!x.down.has(id)) return; // never pressed, or let go already
    else if (action === 'move') x.down.set(id, [px, py]);
    else x.down.delete(id);
    const up = action === 'up' || action === 'cancel';
    f.u.views._input(f.v, { t: 'touch', action: ACT[action], pointer: id, x: px * f.v.size.width, y: py * f.v.size.height, buttons: up ? 0 : 1, actionButton: 0 });
  }
  _drop(x, closed = false) {
    if (!this.layers.delete(x.key)) return;
    const f = closed ? null : this._find(x.win);
    if (f && f.v.size) for (const [id, [px, py]] of [...x.down]) this._touch(x, f, 'up', id, px, py); // no finger stays on the phone
    if (x.ready) x.end();
    if (x.onClose) x.onClose();
    this._maybeStop();
  }
  api(h) {
    return {
      on: (name, fn) => {
        if (!NAMES.includes(name) || typeof fn !== 'function') throw new Error(`on: ${NAMES.join(', ')}`);
        const s = { name, fn: (w) => h.safe(fn, w) };
        this.subs.add(s);
        this._start();
        const off = () => { if (this.subs.delete(s)) this._maybeStop(); };
        h.onStop(off);
        return off;
      },
      list: () => this.list(),
      button: (win, o) => {
        const icons = require('./deck-icons.js');
        const d = String((o && icons.PATHS && icons.PATHS[o.icon]) || (o && o.icon) || '');
        if (!/^[Mm][0-9A-Za-z ,.\-]{4,4000}$/.test(d)) throw new Error('icon');
        const x = this._put(h, win, {
          body: `(${BUTTON})(layer)`, css: BUTTON_CSS, data: { title: String((o && o.title) || h.m.name).slice(0, 80), d },
          onMessage: () => { const f = this._find(x.win); if (f) h.call(String(o.op), { ...(o.args && typeof o.args === 'object' ? o.args : {}), win: this._view(f.u, f.v) }).then((r) => { if (!r.ok) this.S.log(`[plugins] ${h.id}: ${r.error}`); }); },
        });
        return { remove: () => this._drop(x) };
      },
      layer: (win, o) => {
        const { insidePath } = require('./plugin-model.js');
        const file = (p, re) => { if (!insidePath(p, re)) throw new Error(`a file inside the plugin: ${p}`); const t = fs.readFileSync(path.join(h.dir, ...p.split('/')), 'utf8'); if (t.length > MAX_JS) throw new Error('too large'); return t; };
        const fns = { message: [], closed: [] };
        const x = this._put(h, win, {
          body: file(o && o.js, /\.js$/), css: o.css ? file(o.css, /\.css$/) : '', data: o.data, url: `twindesk-plugin://${h.id}/${o.js}`,
          onMessage: (m) => { for (const f of fns.message) h.safe(f, m); }, onClose: () => { for (const f of fns.closed) h.safe(f); },
        });
        return {
          send: (msg) => { if (!this.layers.has(x.key)) return false; x.post({ t: 'msg', msg }); return true; },
)js"},
    {"plugin-phonewindow", R"js(          on: (n, fn) => { if (!fns[n] || typeof fn !== 'function') throw new Error('on: message, closed'); fns[n].push(fn); return () => { fns[n] = fns[n].filter((f) => f !== fn); }; },
          remove: () => this._drop(x),
        };
      },
    };
  }
}
module.exports = { PhoneWindows, LAYER, BUTTON, CH };
)js"},
    {"plugin-peer-files", R"js('use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const M = require('./plugin-model.js');
const Quiet = require('./quiet.js');
const awake = require('./awake.js');
const MAX_FILE = 4 * 1024 ** 3;
const DEFAULT_MAX = 100 * 1024 ** 2; // what onFile() takes when it doesn't say
const PIECE = 64 * 1024;
const WINDOW = 384 * 1024;
const STALL_MS = 30000;
const ACCEPT_MS = 130000; // the other side may ask the person first
const DONE_MS = 10 * 60000; // its handler, with the file
const BLE_MAX = 64 * 1024;
const SPARE = 256 * 1024 ** 2; // disk space left free
const INCOMING = 4; // files from one computer at once (offers waiting for an answer too), per plugin
const PROGRESS_MS = 100;
const text = (e) => String((e && e.message) || e || 'failed').slice(0, 300);
function cleanName(s) {
  const n = Array.from(String(s || '').split(/[\\/]/).pop()).filter((c) => c >= ' ' && c !== '\x7f').join('')
    .replace(/[<>:"|?*]/g, '_').replace(/[. ]+$/, '');
  const ext = path.extname(n).slice(0, 20);
  const stem = Array.from(n.slice(0, n.length - path.extname(n).length));
  while (Buffer.byteLength(stem.join('') + ext) > 200) stem.length = Math.min(stem.length - 1, 200);
  const short = stem.join('') + ext;
  return !short || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `_${short || 'file'}` : short;
}
class PeerFiles {
  constructor(host) {
    this.h = { stallMs: STALL_MS, spare: SPARE, ...host };
    this.out = new Map(); // transfer -> what we send
    this.in = new Map(); // "from|transfer" -> what we receive
    this.turns = new Map(); // "plugin|device" -> its last file for it, done or not
  }
  api(pid, live) {
    live.files = new Map(); // op -> {max, accept, onProgress, fn}
    this._clean(pid);
    return {
      sendFile: (to, op, file, o = {}) => (live.off ? Promise.reject(new Error('plugin stopped')) : this._send(pid, to, op, file, o || {})),
      onFile: (op, o, fn) => {
        if (typeof o === 'function') { fn = o; o = {}; }
        if (!M.OP.test(op || '') || typeof fn !== 'function') throw new Error('peer.onFile(op, {max, accept, onProgress}, fn)');
        const max = Number(o && o.max);
        live.files.set(op, { max: max > 0 ? Math.min(max, MAX_FILE) : DEFAULT_MAX, accept: o && o.accept, onProgress: o && o.onProgress, fn });
      },
    };
  }
  async _send(pid, to, op, file, { data = null, name = '', onProgress = null, signal = null }) {
    if (!M.OP.test(op || '')) throw new Error(`op: ${op}`);
    if (!Buffer.isBuffer(file) && typeof file !== 'string') throw new Error('peer.sendFile: a path or a Buffer');
    if (!this.h.fits(data)) throw new Error('message too large');
    const t = { i: crypto.randomUUID(), pid, to, op, acked: 0, wake: null, reply: null, error: null };
    const stop = () => this._endOut(t, 'cancelled', true);
    if (signal && signal.aborted) throw new Error('cancelled');
    this._check(t);
    this.out.set(t.i, t);
    if (signal) signal.addEventListener('abort', stop, { once: true });
    const line = `${pid}|${to}`;
    const before = this.turns.get(line) || Promise.resolve();
    let release;
    const mine = new Promise((r) => { release = r; });
    const turn = before.then(() => mine);
    this.turns.set(line, turn);
    let fd = null;
    const key = `plugin-file:${t.i}`;
    try {
      await this._until(t, before, 0);
      if (typeof file === 'string') {
        fd = await fs.promises.open(file, 'r');
        const st = await fd.stat();
        if (!st.isFile()) throw new Error('not a file');
        t.size = st.size;
      } else t.size = file.length;
      if (t.size > MAX_FILE) throw new Error('file too large');
      if (this.h.ble(to) && t.size > BLE_MAX) throw new Error('bluetooth');
      if (t.error) throw t.error;
      Quiet.hold(key, true); // the link stays awake while it goes
      this._say(t, 'offer', { o: op, n: cleanName(name || (typeof file === 'string' ? path.basename(file) : 'file')), s: t.size, d: data });
      await this._reply(t, 'ok', ACCEPT_MS);
      await this._bytes(t, fd || file, onProgress);
      return (await this._reply(t, 'done', DONE_MS)).d;
    } catch (e) {
      this._endOut(t, text(e), !t.error);
      throw t.error;
    } finally {
      Quiet.hold(key, false);
      this.out.delete(t.i);
      if (signal) signal.removeEventListener('abort', stop);
      if (fd) await fd.close().catch(() => {});
      release();
      if (this.turns.get(line) === turn) this.turns.delete(line);
    }
  }
  async _bytes(t, from, onProgress) {
    const hash = crypto.createHash('sha256');
    let told = 0;
    const progress = (last) => {
      if (typeof onProgress !== 'function' || (!last && Date.now() - told < PROGRESS_MS)) return;
      told = Date.now();
      try { onProgress({ sent: t.acked, size: t.size }); } catch (_) { /* the plugin's */ }
    };
    let sent = 0;
    for (let k = 0; sent < t.size; k++) {
      let b;
      if (Buffer.isBuffer(from)) b = from.subarray(sent, sent + PIECE);
      else {
        const r = await from.read(Buffer.allocUnsafe(Math.min(PIECE, t.size - sent)), 0, Math.min(PIECE, t.size - sent), sent);
        b = r.buffer.subarray(0, r.bytesRead);
        if (!b.length) throw new Error('the file changed while it was sent');
      }
      hash.update(b);
      this._say(t, 'b', { k, b: b.toString('base64') });
      sent += b.length;
      awake.touch();
      while (sent - t.acked > WINDOW - PIECE) { await this._woken(t, this.h.stallMs); progress(); }
    }
    this._say(t, 'end', { h: hash.digest('hex') });
    while (t.acked < t.size) { await this._woken(t, this.h.stallMs); progress(); }
    progress(true);
  }
  _check(t) {
    if (t.error) throw t.error;
    if (!this.h.can(t.to, t.pid)) throw new Error('not on there');
    if (!this.h.may(t.pid, t.to)) throw new Error('not allowed');
  }
  _say(t, f, more) {
    this._check(t);
    if (!this.h.send(t.to, { t: M.T.MSG, p: t.pid, f, i: t.i, ...more })) throw new Error('not connected');
  }
  _woken(t, ms) {
    if (t.error) return Promise.reject(t.error);
    return this._until(t, new Promise((r) => { t.wake = r; }), ms);
  }
  _until(t, promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = ms ? setTimeout(() => reject(new Error('no answer')), ms) : null;
      t.fail = (e) => { clearTimeout(timer); reject(e); };
      promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  }
  async _reply(t, f, ms) {
    const end = Date.now() + ms;
    while (!t.reply || t.reply.f !== f) await this._woken(t, Math.max(1, end - Date.now()));
    return t.reply;
  }
  _endOut(t, why, tell) {
    if (t.error) return;
    t.error = new Error(why);
    this.out.delete(t.i);
    if (tell) this.h.send(t.to, { t: M.T.MSG, p: t.pid, f: 'halt', i: t.i, e: why });
    if (t.fail) t.fail(t.error);
  }
  message(m, from) {
    if (typeof m.i !== 'string' || m.i.length > 64) return;
    if (m.f === 'offer' || m.f === 'b' || m.f === 'end' || m.f === 'halt') return void this._incoming(m, from);
    const t = this.out.get(m.i);
    if (!t || t.to !== from || t.pid !== m.p) return;
    if (m.f === 'no') return void this._endOut(t, text(m.e), false);
    if (m.f === 'ack') { if (Number.isSafeInteger(m.n) && m.n > t.acked && m.n <= t.size) t.acked = m.n; else return; }
    else if (m.f === 'ok' || m.f === 'done') t.reply = m;
    else return;
    if (t.wake) t.wake();
  }
  _incoming(m, from) {
    const key = `${from}|${m.i}`;
    if (m.f === 'offer') return void this._offer(m, from, key);
    const r = this.in.get(key);
    if (!r || r.pid !== m.p) return;
    if (m.f === 'halt') return void this._endIn(r, text(m.e), false);
    if (!r.ready || r.ended) return void this._endIn(r, 'pieces out of order', true);
    this._stall(r);
    if (m.f === 'end') {
      r.ended = true;
      r.work = r.work.then(() => this._finish(r, m.h)).catch((e) => this._endIn(r, text(e), true));
      return;
    }
    const b = Buffer.from(typeof m.b === 'string' ? m.b : '', 'base64');
    if (m.k !== r.k || !b.length || r.got + b.length > r.size) return void this._endIn(r, 'pieces out of order', true);
    if (r.got + b.length - r.wrote > WINDOW * 2) return void this._endIn(r, 'too fast', true); // it doesn't wait for the acks
    if (!this.h.may(r.pid, from)) return void this._endIn(r, 'not allowed', true);
    r.k += 1;
    r.got += b.length;
    r.work = r.work.then(async () => {
      if (r.over) return;
      await r.fd.writeFile(b); // goes on where the last one ended
      r.hash.update(b);
      r.wrote += b.length;
      if (r.over) return;
      awake.touch();
      this._tell(r, 'ack', { n: r.wrote });
      if (typeof r.on.onProgress === 'function' && (r.wrote === r.size || Date.now() - r.told >= PROGRESS_MS)) {
        r.told = Date.now();
        try { r.on.onProgress({ name: r.name, got: r.wrote, size: r.size }, r.from); } catch (_) { /* the plugin's */ }
      }
    }).catch((e) => this._endIn(r, text(e), true));
  }
  async _offer(m, from, key) {
    const no = (e) => this.h.send(from, { t: M.T.MSG, p: m.p, f: 'no', i: m.i, e });
    const on = M.OP.test(m.o || '') ? this.h.takes(m.p, m.o) : null;
    if (on === undefined) return void no('not on there');
    if (!this.h.may(m.p, from)) { this.h.refused(m.p, from); return void no('not allowed'); }
    if (!on) return void no(`no ${String(m.o).slice(0, 64)} there`);
    if (!Number.isSafeInteger(m.s) || m.s < 0 || this.in.has(key)) return void no('bad offer');
    if (m.s > on.max) return void no('file too large');
    if ([...this.in.values()].filter((x) => x.from === from && x.pid === m.p).length >= INCOMING) return void no('too many files at once');
    const r = { key, i: m.i, pid: m.p, from, on, name: cleanName(m.n), size: m.s, data: m.d === undefined ? null : m.d, got: 0, wrote: 0, k: 0, told: 0, hash: crypto.createHash('sha256'), work: Promise.resolve(), over: false, fd: null, file: '' };
    this.in.set(key, r);
    try {
      if (typeof on.accept === 'function') {
        const yes = await on.accept({ name: r.name, size: r.size, data: r.data }, from);
        if (r.over) return;
        if (!yes) return void this._endIn(r, 'refused', true);
      }
      const dir = this._dir(r.pid);
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
      const s = await fs.promises.statfs(dir).catch(() => null); // unknown there: the write says it
      if (s && s.bavail * s.bsize < r.size + this.h.spare) throw new Error('not enough space there');
      if (r.over) return;
      const file = path.join(dir, crypto.randomUUID());
      r.fd = await fs.promises.open(file, 'wx', 0o600);
      r.file = file;
      if (r.over) return void this._drop(r); // stopped while it was made
      r.ready = true;
      Quiet.hold(`plugin-file:${r.i}`, true);
      this._stall(r);
      this._tell(r, 'ok');
    } catch (e) { this._endIn(r, text(e), true); }
  }
  async _finish(r, hash) {
    if (r.over) return;
    clearTimeout(r.timer);
    if (r.wrote !== r.size || r.hash.digest('hex') !== hash) throw new Error('the file didn’t arrive whole');
    const fd = r.fd;
    r.fd = null;
    await fd.close();
    if (r.over) return;
    if (!this.h.may(r.pid, r.from)) throw new Error('not allowed');
    Quiet.hold(`plugin-file:${r.i}`, false);
    r.handed = true; // its handler has the file: it stays until the handler is done, whatever ends meanwhile
    let d;
    try { d = await r.on.fn({ path: r.file, name: r.name, size: r.size, data: r.data }, r.from); } finally {
      r.handed = false;
      if (r.over) this._drop(r);
    }
    if (r.over) return;
    if (!this.h.fits(d)) throw new Error('answer too large');
    this._tell(r, 'done', { d: d === undefined ? null : d });
    this._endIn(r, '', false);
  }
  _tell(r, f, more) { this.h.send(r.from, { t: M.T.MSG, p: r.pid, f, i: r.i, ...more }); }
  _stall(r) {
    clearTimeout(r.timer);
    r.timer = setTimeout(() => this._endIn(r, 'no answer', true), this.h.stallMs);
  }
  _endIn(r, why, tell) {
    if (r.over) return;
    r.over = true;
    clearTimeout(r.timer);
    this.in.delete(r.key);
    Quiet.hold(`plugin-file:${r.i}`, false);
    if (tell) this._tell(r, 'no', { e: why });
    if (!r.handed) this._drop(r);
  }
  _drop(r) {
    const { fd, file } = r;
    r.fd = null;
    r.on = null; // the plugin's functions
    Promise.resolve(fd && fd.close()).catch(() => {}).then(() => file && fs.promises.rm(file, { force: true })).catch(() => {});
  }
  _dir(pid) { return path.join(this.h.dir(pid), '.incoming'); }
  _clean(pid) {
    try { fs.rmSync(this._dir(pid), { recursive: true, force: true }); } catch (_) { /* next time */ }
  }
  _end(which, why, tell) {
    for (const t of [...this.out.values()]) if (which(t.pid, t.to)) this._endOut(t, why, tell);
    for (const r of [...this.in.values()]) if (which(r.pid, r.from)) this._endIn(r, why, tell);
  }
  gone(dev) { this._end((_, d) => d === dev, 'not connected', false); }
  stopped(pid) { this._end((p) => p === pid, 'plugin stopped', true); }
  revoked(pid, dev) { this._end((p, d) => p === pid && d === dev, 'not allowed', true); }
}
module.exports = { PeerFiles, MAX_FILE, DEFAULT_MAX, cleanName };
)js"},
    {"plugin-phone", R"js('use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const M = require('./plugin-model.js');
const PART = 150 * 1024; // of a file, in one message
const MAX_FILES = 200, MAX_SIZE = 8 * 1024 * 1024;
const SOON = 40; // ms between two states
const PHONES = ['android', 'ios', 'web'];
const ASKS = 8, NOTES = 20; // waiting at once; in a minute
const NAME = /^[\w@+-][\w@+. -]*$/;
function filesOf(dir, html) {
  const top = path.posix.dirname(html);
  if (top === '.') throw new Error('phone.html: in a folder of its own');
  return pack(dir, top, () => true);
}
function pack(dir, top, takes) {
  const out = [], h = crypto.createHash('sha1');
  let size = 0;
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const f = rel ? `${rel}/${e.name}` : e.name;
      if (!NAME.test(e.name) || e.isSymbolicLink() || !takes(f, e)) continue;
      if (e.isDirectory()) { walk(f); continue; }
      const b = fs.readFileSync(path.join(dir, f));
      size += b.length;
      if (out.length >= MAX_FILES || size > MAX_SIZE) throw new Error('its page is too large for a phone');
      out.push([f, b.length]);
      h.update(`${f}\n${b.length}\n`).update(b);
    }
  };
  walk(top);
  return { files: out, ver: h.digest('hex').slice(0, 16) };
}
const LOADS = /\.(html|js|mjs|css|json|svg|png|jpe?g|webp|gif|woff2?|ttf)$/i, ASIDE = ['node_modules', 'test', 'pictures'];
function sceneFiles(dir, html, main) {
  if (path.posix.dirname(html) !== '.') return filesOf(dir, html);
  return pack(dir, '', (rel, e) => (e.isDirectory() ? !ASIDE.includes(e.name) : LOADS.test(e.name) && rel !== main && rel !== 'twindesk-plugin.json'));
}
class PluginPhone {
  constructor(host) {
    this.host = host;
    this.pages = new Map(); // plugin id → {live, ops, state, info, open: Set of devices, timer}
    this.told = new Map(); // device → what it was told last
    this.asks = new Map(); // i → {id, m, to: Set of devices, done, timer}
    this.seq = crypto.randomInt(1, 2 ** 30); // an answer that comes late, after a restart here, is never another question's
  }
  api(id, live) {
    const x = { live, ops: new Map(), state: null, open: new Set(), timer: null, info: null };
    this.pages.set(id, x);
    const mine = () => this.pages.get(id) === x;
    return {
      handle: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') x.ops.set(op, fn); },
      state: (fn) => { x.state = fn; },
      refresh: () => { if (mine() && x.live.m.phone.scene) return this.tell(); if (mine() && x.open.size && !x.timer) x.timer = setTimeout(() => { x.timer = null; for (const dev of [...x.open]) this._state(id, dev); }, SOON); },
      open: () => [...x.open],
      devices: () => (mine() ? this._for(id) : []).map((dev) => ({ id: dev, ...this.host.net().info(dev) })),
      ask: (o) => (mine() ? this._ask(id, x, o || {}) : Promise.resolve(null)),
      notify: (o) => (mine() ? this._notify(id, x, o || {}) : 0),
    };
  }
  drawn(id, live, s) {
    let x = this.pages.get(id);
    if (!s) { if (x && x.auto) { this.pages.delete(id); this.tell(); } return; }
    if (!x || x.live !== live) this.pages.set(id, x = { live, auto: '', ops: new Map(), state: null, open: new Set(), timer: null, info: null });
    if (x.auto !== s.html) { x.auto = s.html; x.info = null; }
    x.state = () => ({ data: s.data, light: s.light });
    this.tell();
  }
  _scene(x) { return !!x.auto || !!x.live.m.phone.scene; }
  stopped(id) {
    const x = this.pages.get(id);
    if (!x) return;
    clearTimeout(x.timer);
    for (const [i, a] of this.asks) if (a.id === id) this._settle(i, null);
    this.pages.delete(id);
    this.tell();
  }
  gone(dev) { this.told.delete(dev); for (const x of this.pages.values()) x.open.delete(dev); for (const a of this.asks.values()) a.to.delete(dev); }
  revoked(id, dev) { const x = this.pages.get(id); if (x) x.open.delete(dev); for (const a of this.asks.values()) if (a.id === id && a.to.delete(dev)) this._send(dev, { k: 'unask', p: id, i: a.m.i }); this.tell(); }
  _send(dev, m) { const net = this.host.net(); return !!net && net.send(dev, { t: M.T.PHONE, ...m }) !== false; }
  _for(id, only) { const net = this.host.net(); return !net ? [] : net.ids().filter((dev) => PHONES.includes(net.info(dev).os) && (!only || dev === only) && this.host.may(id, dev)); }
  _needs(x) { if (!x.live.m.phone.uses.includes('notify')) throw new Error('phone.uses: notify'); }
  _ask(id, x, { title, text, allow, deny, timeout, device }) {
    this._needs(x);
    if ([...this.asks.values()].filter((a) => a.id === id).length >= ASKS) return Promise.reject(new Error('too many questions at once'));
    const i = ++this.seq, one = (v, n) => String(v || '').trim().slice(0, n), m = { k: 'ask', p: id, i, title: one(title, 100) || x.live.m.name, text: one(text, 600), yes: one(allow, 24), no: one(deny, 24) };
    return new Promise((done) => {
      const timer = setTimeout(() => this._settle(i, null), Math.min(3600000, Math.max(1000, Number(timeout) || 300000)));
      this.asks.set(i, { id, m, to: new Set(), device: device || '', done, timer });
      this._askOn(i);
    });
  }
  _askOn(i, only) { const a = this.asks.get(i); for (const dev of this._for(a.id, a.device)) if (!a.to.has(dev) && (!only || only === dev) && this._send(dev, a.m)) a.to.add(dev); }
  _settle(i, ok) {
    const a = this.asks.get(i);
    if (!a) return;
    this.asks.delete(i);
    clearTimeout(a.timer);
    for (const dev of a.to) this._send(dev, { k: 'unask', p: a.id, i });
    a.done(ok);
  }
  _notify(id, x, { title, text, device }) {
    this._needs(x);
    const now = Date.now();
    x.notes = (x.notes || []).filter((t) => t > now - 60000);
    if (x.notes.length >= NOTES) return 0;
    x.notes.push(now);
    const m = { k: 'notify', p: id, i: ++this.seq, title: String(title || x.live.m.name).slice(0, 100), text: String(text || '').slice(0, 600) };
    return this._for(id, device).filter((dev) => this._send(dev, m)).length;
  }
  _info(id, x) {
    if (!x.info) {
      const { m, dir } = x.live, p = x.auto ? { title: m.name, desc: '', html: x.auto, uses: [] } : m.phone, own = ((m.contributes && m.contributes.pages) || [])[0] || {};
      try { x.info = { p: id, name: m.name, title: p.title, desc: p.desc, color: own.color || '', uses: p.uses, ...(p.away ? { away: true } : {}), icon: own.icon && typeof own.icon === 'object' ? own.icon : null, html: p.html, ...(x.auto ? sceneFiles(dir, p.html, m.main) : filesOf(dir, p.html)) }; } catch (e) { this.host.log(`[plugins] ${id}: ${e.message}`); x.info = { bad: true }; }
    }
    return x.info.bad ? null : x.info;
  }
  tell(only) {
    const net = this.host.net();
    if (!net) return;
    for (const dev of only ? [only] : net.ids()) {
      if (!PHONES.includes(net.info(dev).os)) continue;
      const all = [...this.pages].filter(([id]) => this.host.may(id, dev)), of = (scene) => all.filter(([, x]) => this._scene(x) === scene).map(([id, x]) => this._info(id, x)).filter(Boolean);
      const pages = of(false), scenes = of(true).map((p) => ({ ...p, look: this._look(p.p) })).filter((p) => p.look); // none: the plugin leaves it to TwinDesk
      const key = pages.map((p) => `${p.p}:${p.ver}`).concat(scenes.map((p) => `${p.p}:${p.ver}:${JSON.stringify(p.look)}`)).join();
      if ((this.told.get(dev) || '') === key && !(only && key)) continue;
      if (net.send(dev, { t: M.T.PHONE, k: 'pages', pages, ...(scenes.length ? { scenes } : {}) }) !== false) this.told.set(dev, key);
    }
    if (only) for (const i of this.asks.keys()) this._askOn(i, only);
  }
  _look(id) {
    const x = this.pages.get(id), l = x.state ? this.host.safe(x.live, x.state, '') : null;
    return l && typeof l === 'object' && JSON.stringify(l).length < 4096 ? { data: l.data === undefined ? null : l.data, light: /^#[0-9a-f]{6}$/i.test(l.light || '') ? l.light : '' } : null;
  }
  _state(id, dev) {
    const x = this.pages.get(id), net = this.host.net();
    if (!x || !net || net.ble(dev) || !this.host.may(id, dev)) return;
    const s = x.state ? this.host.safe(x.live, x.state, dev) : null, m = { t: M.T.PHONE, k: 'state', p: id, s: s === undefined ? null : s };
    if (this.host.fits(m)) net.send(dev, m); else this.host.log(`[plugins] ${id}: its phone page’s state is too large`);
  }
  file(id, dev, name) {
    const x = this.pages.get(id), info = x && this._for(id, dev).length ? this._info(id, x) : null;
    return info && info.files.some(([n]) => n === name) ? { path: path.join(x.live.dir, name), html: name === info.html } : null;
  }
  message(m, dev) {
    const net = this.host.net();
    if (!net || !m || typeof m.p !== 'string' || !PHONES.includes(net.info(dev).os)) return undefined;
    const answer = (a) => { if (typeof m.q === 'number') net.send(dev, { t: M.T.PHONE, k: 'a', q: m.q, ...a }); };
    const x = this.pages.get(m.p);
    if (!x) return answer({ e: 'off' });
    if (m.k === 'close') { x.open.delete(dev); return undefined; }
    if (!this.host.may(m.p, dev)) { this.host.refused(x.live, dev); return answer({ e: 'not allowed' }); }
    if (m.k === 'asked') { const a = this.asks.get(m.i); if (a && a.id === m.p && a.to.has(dev)) this._settle(m.i, m.ok === true); return undefined; }
    if (net.ble(dev)) return answer({ e: 'wifi' }); // Bluetooth alone is for the pointer and the keys
    if (m.k === 'open') { x.open.add(dev); return this._state(m.p, dev); }
    if (m.k === 'get') {
      const info = this._info(m.p, x), f = info && info.files.find(([n]) => n === m.f);
      if (!f) return answer({ e: 'no such file' });
      const at = Math.max(0, Math.floor(Number(m.at) || 0));
      return fs.readFile(path.join(x.live.dir, f[0]), (e, b) => answer(e ? { e: 'no such file' } : { d: { size: b.length, data: b.subarray(at, at + PART).toString('base64') } }));
    }
    if (m.k !== 'call') return undefined;
    const fn = x.ops.get(m.op);
    if (!fn) return answer({ e: `no ${String(m.op).slice(0, 40)}` });
    return Promise.resolve().then(() => fn(m.a && typeof m.a === 'object' && !Array.isArray(m.a) ? m.a : {}, dev)).then((d) => {
      if (this.pages.get(m.p) !== x || !this.host.may(m.p, dev)) return answer({ e: 'not allowed' });
      const a = { d: d === undefined ? null : d };
      return answer(this.host.fits(a) ? a : { e: 'answer too large' });
    }, (e) => answer({ e: String((e && e.message) || e || 'failed').slice(0, 300) }));
  }
}
module.exports = { PluginPhone, filesOf, PART, PHONES };
)js"},
    {"plugin-model", R"js('use strict';
const API = 1; // engines.api: a change old plugins can't ignore raises it
const CAPS = {
  peer: { label: 'Communicate with this plugin on your other computers' },
  notify: { label: 'Show notifications' },
  open: { label: 'Open links and files' },
  files: { label: 'Access files you select' },
  clipboard: { label: 'Read and change the clipboard' },
  devices: { label: 'View your connected devices' },
  actions: { label: 'Perform actions on this computer and your phones: apps, files, scripts, key presses, sound and windows' },
  events: { label: 'Receive events: devices, calls, notifications, messages, battery, the active app and clipboard changes' },
  phone: { label: 'Access your phones: notifications, messages, calls, photos, files, media and apps, where enabled' },
  control: { label: 'View and change TwinDesk’s settings, and send files and the clipboard' },
  computer: { label: 'View and change this computer’s sound, playing media, brightness, Bluetooth, windows and apps', since: '3.4.2' },
  confirm: { label: 'Ask for your confirmation' },
  shortcuts: { label: 'Register keyboard shortcuts that work in every app' },
  window: { label: 'Open its own windows' },
  phonewindow: { label: 'Read and send keyboard, mouse and touch input in your phone’s windows' },
  crossing: { label: 'Change the animation shown when the pointer crosses to another computer' },
  flick: { label: 'Change the animation shown when files are dragged or flicked to another device, with their names and small pictures', since: '3.6.0' },
  screen: { label: 'See this computer’s screen, once you allow it', since: '3.5.0', ask: true }, // ask: nothing of it before the person says yes
  input: { label: 'Use this computer’s mouse and keyboard, once you allow it', since: '3.5.2', ask: true },
  trackpad: { label: 'Use the edges of this computer’s trackpad as sliders', since: '4.0.0' },
  net: { label: 'Access the local network or the internet', listed: true },
  exec: { label: 'Run programs on this computer', listed: true },
};
const PLATFORMS = ['mac', 'win', 'linux'];
const PHONE_USES = ['notify', 'voice', 'record', 'motion', 'clipboard', 'share', 'open'];
const T = { HI: 'plugin.hi', MSG: 'plugin', PHONE: 'plugin.ph' };
const MAX_MSG = 256 * 1024; // a plugin message's JSON
const ID = /^[a-z][a-z0-9-]{1,39}$/;
const OP = /^[a-zA-Z][\w.-]{0,63}$/;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const capsOf = (v) => [...new Set((Array.isArray(v) ? v : []).filter((c) => typeof c === 'string' && Object.hasOwn(CAPS, c)))];
const unknownCaps = (v) => (Array.isArray(v) ? v : []).filter((c) => c !== 'page' && !(typeof c === 'string' && Object.hasOwn(CAPS, c)));
function compare(a, b) {
  const x = SEMVER.exec(String(a || '')), y = SEMVER.exec(String(b || ''));
  if (!x || !y) return !x && !y ? 0 : !x ? -1 : 1;
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i]) ? -1 : 1;
  return 0;
}
function satisfies(version, range) {
  if (!range) return true;
  const parts = String(range).trim().split(/\s+/);
  return parts.length <= 2 && parts.every((p) => {
    const m = /^(>=|<)(\d+(?:\.\d+){0,2})$/.exec(p);
    if (!m) return false;
    const c = compare(version, m[2].split('.').concat(['0', '0']).slice(0, 3).join('.'));
    return m[1] === '<' ? c < 0 : c >= 0;
  });
}
function colors(list) {
  return (Array.isArray(list) ? list : []).slice(0, 12).filter((x) => x && typeof x.value === 'string' && x.value)
    .map((x) => ({ value: HEX6.test(x.value) ? x.value.toLowerCase() : x.value.slice(0, 40), label: str(x.label, 60) || x.value.slice(0, 40), color: [x.color, x.value].find((c) => typeof c === 'string' && HEX6.test(c)) || '',
      ...(Array.isArray(x.colors) && x.colors.length > 1 && x.colors.length < 7 && x.colors.every((c) => typeof c === 'string' && HEX6.test(c)) ? { colors: x.colors.map((c) => c.toLowerCase()) } : {}) }));
}
const colorOf = (list, v) => (typeof v !== 'string' ? '' : HEX6.test(v) ? v.toLowerCase() : list.some((x) => x.value === v) ? v : '');
function setting(s) {
  if (!s || typeof s !== 'object' || !/^[a-zA-Z]\w{0,39}$/.test(s.key || '')) return null;
  const o = { key: s.key, type: s.type, label: str(s.label, 80) || s.key, hint: str(s.hint, 300) };
  if (s.type === 'bool') o.default = s.default === true;
  else if (s.type === 'text') { o.max = Math.min(2000, Math.max(1, Number(s.max) || 200)); o.default = str(s.default, o.max); }
  else if (s.type === 'number') {
    o.min = Number.isFinite(s.min) ? s.min : 0;
    o.max = Number.isFinite(s.max) ? s.max : 1e9;
    if (o.max < o.min) return null;
    o.default = Math.min(o.max, Math.max(o.min, Number.isFinite(s.default) ? s.default : o.min));
  } else if (s.type === 'choice') {
    o.options = (Array.isArray(s.options) ? s.options : []).slice(0, 20).filter((x) => x && typeof x.value === 'string')
      .map((x) => ({ value: x.value.slice(0, 40), label: str(x.label, 60) || x.value }));
    if (!o.options.length) return null;
    o.default = o.options.some((x) => x.value === s.default) ? s.default : o.options[0].value;
  } else if (s.type === 'color') {
    o.options = colors(s.options);
    o.default = colorOf(o.options, s.default) || (o.options[0] ? o.options[0].value : '#0a84ff');
  } else return null;
  return o;
}
const insidePath = (v, ext) => typeof v === 'string' && v.length <= 200 && ext.test(v) && /^[\w][\w./-]*$/.test(v) && !v.split('/').some((x) => !x || x === '.' || x === '..');
const CONTRIB_ID = /^[a-z][a-z0-9-]{0,19}$/;
const PAGE = /^[a-z][a-z0-9-]{0,39}$/;
const title = (v, max) => str(typeof v === 'string' ? v.replace(/[{}]/g, '') : '', max);
const tabId = (plugin, id) => `p-${plugin}-${id}`;
const HEX6 = /^#[0-9a-f]{6}$/i;
const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const SHADES = ['background', 'card', 'text', 'accent', 'sidebar', 'control', 'muted', 'good', 'warn', 'bad']; // the first four: needed
function themes(list) {
  const bad = (why) => ({ ok: false, why: `contributes.themes: ${why}` });
  if (!Array.isArray(list) || list.length > 8) return bad('a list of up to 8');
  const out = [];
  for (const x of list) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !CONTRIB_ID.test(x.id) || out.some((o) => o.id === x.id)) return bad('each needs an id of its own, 1–20 lowercase letters, digits and dashes');
    const o = { id: x.id, name: title(x.name, 40), radius: Number.isFinite(x.radius) ? Math.min(24, Math.max(0, Math.round(x.radius))) : 10 };
    if (!o.name) return bad(`${x.id}: name`);
    if (x.base !== undefined) { if (!['glass', 'simple'].includes(x.base)) return bad(`${x.id}.base: glass, simple, or none`); o.base = x.base; }
    for (const k of ['light', 'dark']) {
      const c = x[k] && typeof x[k] === 'object' ? x[k] : {};
      for (const [i, s] of SHADES.entries()) if (c[s] === undefined ? i < 4 : typeof c[s] !== 'string' || !HEX6.test(c[s])) return bad(`${x.id}.${k}.${s}: a colour like #1e1e1f`);
      o[k] = Object.fromEntries(SHADES.filter((s) => c[s]).map((s) => [s, c[s].toLowerCase()]));
      for (const [a, b, least] of [['text', 'background', 4.5], ['text', 'card', 4.5], ['text', 'sidebar', 4.5], ['text', 'control', 4.5], ['muted', 'card', 4.5], ['accent', 'card', 3]]) {
        if (c[a] && c[b] && contrast(c[a], c[b]) < least) return bad(`${x.id}.${k}: ${a} can’t be read on ${b} (contrast ${contrast(c[a], c[b]).toFixed(1)}, at least ${least})`);
      }
    }
    if (x.colors !== undefined) {
      if (!Array.isArray(x.colors) || x.colors.length !== 3 || !x.colors.every((c) => typeof c === 'string' && HEX6.test(c))) return bad(`${x.id}.colors: three colours`);
      o.colors = x.colors.map((c) => c.toLowerCase());
    }
    if (x.accents !== undefined) { // what Accent colour offers beside the theme's own; without them there's no such setting
      if (!Array.isArray(x.accents) || x.accents.length > 12) return bad(`${x.id}.accents: a list of up to 12`);
      o.accents = [];
      for (const a of x.accents) {
        const n = { id: a && a.id, name: title(a && a.name, 40) };
        if (typeof n.id !== 'string' || !CONTRIB_ID.test(n.id) || !n.name || o.accents.some((y) => y.id === n.id)) return bad(`${x.id}.accents: each needs a name, and an id of its own`);
        for (const k of ['light', 'dark']) {
          if (typeof a[k] !== 'string' || !HEX6.test(a[k])) return bad(`${x.id}.accents.${n.id}.${k}: a colour like #1e1e1f`);
          if (contrast(a[k], o[k].card) < 3) return bad(`${x.id}.accents.${n.id}.${k}: can’t be read on card (contrast ${contrast(a[k], o[k].card).toFixed(1)}, at least 3)`);
          n[k] = a[k].toLowerCase();
        }
        o.accents.push(n);
      }
      if (!o.accents.length) delete o.accents;
    }
    out.push(o);
  }
  return { ok: true, list: out };
}
function drawing(v) {
  const o = {};
  for (const k of ['line', 'fill']) if (v && typeof v[k] === 'string' && v[k].length <= 1500 && /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 .,-]*$/.test(v[k])) o[k] = v[k];
  return o.line || o.fill ? o : null;
}
function contributes(raw, name) {
  const out = { pages: [], cards: [], general: [] };
  if (raw === undefined || raw === null) return { ok: true, c: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: 'contributes: an object of pages, cards, general and themes' };
  if (raw.themes !== undefined) {
    const r = themes(raw.themes);
    if (!r.ok) return r;
    if (r.list.length) out.themes = r.list;
  }
  const { ICONS } = require('./navlayout.js');
  for (const [kind, max] of [['pages', 8], ['cards', 20], ['general', 8]]) {
    if (raw[kind] === undefined) continue;
    if (!Array.isArray(raw[kind]) || raw[kind].length > max) return { ok: false, why: `contributes.${kind}: a list of up to ${max}` };
    const ids = new Set();
    for (const x of raw[kind]) {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !CONTRIB_ID.test(x.id) || ids.has(x.id)) return { ok: false, why: `contributes.${kind}: each needs an id of its own, 1–20 lowercase letters, digits and dashes` };
      ids.add(x.id);
      const o = { id: x.id, title: title(x.title, 40) || name };
      if (kind === 'pages') {
        o.desc = title(x.desc, 300);
        o.icon = ICONS.includes(x.icon) ? x.icon : drawing(x.icon) || 'apps';
        o.color = /^#[0-9a-f]{6}$/i.test(x.color || '') ? x.color : '#6e6e73';
        if (x.html !== undefined) {
          if (!insidePath(x.html, /\.html$/)) return { ok: false, why: 'contributes.pages: html is an .html file inside the plugin' };
          o.html = x.html;
        }
      } else if (kind === 'cards') {
        if (typeof x.page !== 'string' || !PAGE.test(x.page)) return { ok: false, why: 'contributes.cards: page is the id of a TwinDesk page' };
        o.page = x.page;
        if (typeof x.tab === 'string' && PAGE.test(x.tab)) o.tab = x.tab;
      }
      out[kind].push(o);
    }
  }
  return { ok: true, c: out.pages.length || out.cards.length || out.general.length || out.themes ? out : null };
}
const onlyThemes = (m) => !m.main && !!(m.contributes && m.contributes.themes);
function manifest(raw) {
  const bad = (why) => ({ ok: false, m: null, why });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('not a JSON object');
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return bad('id: 2–40 lowercase letters, digits and dashes, starting with a letter');
  if (typeof raw.version !== 'string' || !SEMVER.test(raw.version)) return bad('version: like 1.0.0');
  const name = str(raw.name, 60);
  if (!name) return bad('name');
  const con = contributes(raw.contributes, name.replace(/[{}]/g, ''));
  if (!con.ok) return bad(con.why);
  const main = raw.main || (con.c && con.c.themes && !raw.page ? '' : 'main.js'); // only themes: no code at all
  if (main && !insidePath(main, /\.js$/)) return bad('main: a .js file inside the plugin');
  const eng = raw.engines && typeof raw.engines === 'object' ? raw.engines : {};
  if (eng.api !== undefined && eng.api !== API) return bad(`engines.api: this TwinDesk has plugin API ${API}`);
  const platforms = Array.isArray(raw.platforms) ? raw.platforms.filter((p) => PLATFORMS.includes(p)) : PLATFORMS.slice();
  if (!platforms.length) return bad('platforms: mac, win and/or linux');
  const odd = [...unknownCaps(raw.needs)];
  if (odd.length) return bad(`needs: this TwinDesk doesn’t give ${odd.map(String).join(', ').slice(0, 100)}`);
  const needs = capsOf(raw.needs);
  let page = null;
  if (raw.page && typeof raw.page === 'object') {
    page = { title: str(raw.page.title, 40) || name, desc: str(raw.page.desc, 300) };
    if (raw.page.html !== undefined) {
      if (!insidePath(raw.page.html, /\.html$/)) return bad('page.html: an .html file inside the plugin');
      page.html = raw.page.html;
    }
  }
  let phone = null;
  if (raw.phone && typeof raw.phone === 'object') {
    if (!insidePath(raw.phone.html, /\.html$/) || !raw.phone.html.includes('/')) return bad('phone.html: an .html file in a folder of the plugin');
    phone = { title: str(raw.phone.title, 40) || name, desc: str(raw.phone.desc, 200), html: raw.phone.html, uses: PHONE_USES.filter((u) => Array.isArray(raw.phone.uses) && raw.phone.uses.includes(u)), away: raw.phone.away === true, ...(raw.phone.scene === true ? { scene: true } : {}) };
  }
  const settings = (Array.isArray(raw.settings) ? raw.settings : []).slice(0, 80).map(setting).filter(Boolean);
  if (new Set(settings.map((s) => s.key)).size !== settings.length) return bad('settings: two with the same key');
  return {
    ok: true, why: '',
    m: {
      id: raw.id, name, version: raw.version, main, platforms, needs, wants: capsOf(raw.wants).filter((c) => !needs.includes(c)), page, phone, contributes: con.c, settings,
      description: str(raw.description, 300), author: str(raw.author, 100), license: str(raw.license, 40),
      homepage: /^https:\/\//.test(raw.homepage || '') ? str(raw.homepage, 300) : '', twindesk: str(eng.twindesk, 40),
    },
  };
}
const from = (range) => { const m = />=(\d+(?:\.\d+){0,2})/.exec(String(range || '')); return m ? m[1].split('.').concat(['0', '0']).slice(0, 3).join('.') : ''; };
const LABELS = { mac: 'Mac', win: 'Windows', linux: 'Linux' };
function fit(m, system, version) {
  if (!m.platforms.includes(system)) return { ok: false, why: `Not made for ${LABELS[system] || system}` };
)js"},
    {"plugin-model", R"js(  if (m.twindesk && !satisfies(version, m.twindesk)) return { ok: false, why: from(m.twindesk) && !satisfies(version, `>=${from(m.twindesk)}`) ? `Requires TwinDesk ${from(m.twindesk)} or later` : 'Not made for this version of TwinDesk' };
  return { ok: true, why: '' };
}
function value(d, v) {
  if (d.type === 'bool') return typeof v === 'boolean' ? v : d.default;
  if (d.type === 'text') return typeof v === 'string' ? v.slice(0, d.max) : d.default;
  if (d.type === 'number') return v !== '' && v !== null && Number.isFinite(Number(v)) ? Math.min(d.max, Math.max(d.min, Number(v))) : d.default;
  if (d.type === 'color') return colorOf(d.options, v) || d.default;
  return d.options.some((o) => o.value === v) ? v : d.default;
}
function settings(m, saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return Object.fromEntries(m.settings.map((d) => [d.key, value(d, s[d.key])]));
}
const KINDS = ['', 'good', 'warn', 'bad'];
const ICON_MAX = 32 * 1024;
const LIST_MAX = 1000;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const scalar = (v) => (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? v : typeof v === 'string' ? v.slice(0, 4000) : null);
const run = (x) => (isObj(x) && typeof x.op === 'string' && OP.test(x.op) ? { op: x.op, args: isObj(x.args) ? x.args : {} } : null);
const icon = (v) => (typeof v === 'string' && v.length <= Math.ceil(ICON_MAX / 3) * 4 + 30 && /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : '');
const picture = (v) => icon(v) || (typeof v === 'string' && v.length <= Math.ceil(ICON_MAX / 3) * 4 + 30 && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : '');
function button(b) {
  const r = run(b);
  if (!r) return null;
  const o = { label: str(b.label, 40) || r.op, ...r, primary: b.primary === true };
  if (b.danger === true) o.danger = true;
  if (typeof b.confirm === 'string' && b.confirm.trim()) o.confirm = str(b.confirm, 300);
  return o;
}
function options(list) {
  return (Array.isArray(list) ? list : []).slice(0, 200).map((x) => (isObj(x) ? { value: scalar(x.value), label: str(x.label, 80) } : { value: scalar(x), label: '' }))
    .filter((x) => x.value !== null).map((x) => ({ value: x.value, label: x.label || String(x.value) }));
}
function row(r) {
  if (!isObj(r)) return null;
  const o = { label: str(r.label, 120), hint: str(r.hint, 300) };
  if (r.icon && icon(r.icon)) o.icon = icon(r.icon);
  if (r.value !== undefined && r.value !== null) o.value = { text: str(String(r.value), 200), kind: KINDS.includes(r.kind) ? r.kind : '' };
  else if (r.button && button(r.button)) o.button = button(r.button);
  else if (typeof r.setting === 'string') o.setting = r.setting.slice(0, 40);
  const many = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map(button).filter(Boolean);
  if (many(r.buttons, 6).length) o.buttons = many(r.buttons, 6);
  if (many(r.menu, 20).length) o.menu = many(r.menu, 20);
  let x = run(r.switch);
  if (x) o.switch = { ...x, value: r.switch.value === true, ...(r.switch.disabled === true ? { disabled: true } : {}) };
  x = run(r.select);
  if (x && options(r.select.options).length) o.select = { ...x, value: scalar(r.select.value), options: options(r.select.options) };
  x = run(r.pick);
  if (x) {
    const list = (Array.isArray(r.pick.options) ? r.pick.options : []).slice(0, 40).filter((y) => isObj(y) && scalar(y.value) !== null && picture(y.image))
      .map((y) => ({ value: scalar(y.value), label: str(y.label, 40) || String(scalar(y.value)), image: picture(y.image) }));
    if (list.length) o.pick = { ...x, value: scalar(r.pick.value), options: list };
  }
  x = run(r.slider);
  if (x) {
    const min = num(r.slider.min, 0), max = num(r.slider.max, 100);
    if (max > min) o.slider = { ...x, min, max, step: num(r.slider.step, 1) > 0 ? num(r.slider.step, 1) : 1, value: Math.min(max, Math.max(min, num(r.slider.value, min))) };
  }
  x = run(r.input);
  if (x) o.input = { ...x, value: typeof r.input.value === 'string' || typeof r.input.value === 'number' ? String(r.input.value).slice(0, 4000) : '', placeholder: str(r.input.placeholder, 120), max: Math.round(Math.min(4000, Math.max(1, num(r.input.max, 200)))), ...(r.input.password === true ? { password: true } : {}) };
  x = run(r.color);
  if (x) { const list = colors(r.color.options); o.color = { ...x, value: colorOf(list, r.color.value), options: list }; }
  x = run(r.keys);
  if (x) o.keys = { ...x, value: str(r.keys.value, 80), ...(r.keys.any === true ? { any: true } : {}) }; // any: one key on its own, by its code
  return o;
}
const rows = (list, max = 50) => (Array.isArray(list) ? list : []).slice(0, max).map(row).filter(Boolean);
function card(c) {
  const o = { title: str(c && c.title, 80), note: c && c.note ? { kind: KINDS.includes(c.note.kind) ? c.note.kind : '', text: str(c.note.text, 500) } : null, rows: rows(c && c.rows) };
  if (c && Array.isArray(c.list)) o.list = rows(c.list, LIST_MAX); // long: it scrolls in a box of its own
  return o;
}
const page = (model) => (Array.isArray(model) ? model : []).slice(0, 20).map(card);
const one = (model) => card(Array.isArray(model) ? { rows: model } : isObj(model) ? model : {});
function about(md) {
  const out = [];
  let skip = false;
  let picture = false;
  for (const l of String(md || '').replace(/\r/g, '').replace(/^\s*# .*\n+(\*\*[^*\n]+\*\*\n)?/, '').split('\n')) {
    if (/^## /.test(l)) skip = /^## (Install|Pictures|Tests)\s*$/.test(l);
    const caption = picture && /^\*[^*].*\*$/.test(l);
    picture = /^!\[.*\]\(.*\)\s*$/.test(l);
    if (!skip && !picture && !caption) out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 20000);
}
module.exports = { onlyThemes, API, CAPS, PHONE_USES, PLATFORMS, T, MAX_MSG, ID, OP, SEMVER, compare, satisfies, from, manifest, fit, settings, value, page, one, tabId, insidePath, about };
)js"},
    {"crossanim", R"js('use strict';
const CLIPS = ['leave', 'arrive', 'leaveSpot', 'arriveSpot'];
const REACH = 200; // the window drawn in goes this far from the pointer
const MAX_FRAMES = 90;
const MAX_SHAPES = 80; // a frame
const MAX_NUMBERS = 260; // a shape
const MAX_JSON = 200 * 1024; // the Full KVM service takes lines up to 256 KB
const bad = (why) => { throw new Error(`crossing: ${why}`); };
const num = (v, lo, hi, digits) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) bad('a number is missing');
  const k = 10 ** digits;
  return Math.round(Math.min(hi, Math.max(lo, v)) * k) / k || 0; // || 0: no -0
};
function shape(s) {
  if (!Array.isArray(s) || ![0, 1, 2, 3].includes(s[0])) return bad('a shape is [kind, colour, alpha, width, …]');
  const n = s.length - 4;
  if (s[0] === 0 || s[0] === 3 ? n !== 3 : n < 4 || n % 2 || n > MAX_NUMBERS) bad('a shape has the wrong count of numbers');
  return [s[0], s[1] === -1 ? -1 : num(s[1], 0, 0xffffff, 0), num(s[2], 0, 1, 2), num(s[3], 0, 40, 1),
    ...s.slice(4).map((v, i) => num(v, i === 2 && (s[0] === 0 || s[0] === 3) ? 0 : -REACH, REACH, 1))];
}
function clip(c) {
  if (!c || !Array.isArray(c.frames) || !c.frames.length || c.frames.length > MAX_FRAMES) return bad(`a clip has 1 to ${MAX_FRAMES} frames`);
  return { ms: num(c.ms, 100, 1500, 0), frames: c.frames.map((f) => (Array.isArray(f) && f.length <= MAX_SHAPES ? f.map(shape) : bad(`a frame has up to ${MAX_SHAPES} shapes`))) };
}
function clean(a) {
  if (!a || typeof a !== 'object') return bad('leave and arrive');
  const out = {};
  for (const k of CLIPS) if (a[k] || k === 'leave' || k === 'arrive') out[k] = clip(a[k]);
  if (JSON.stringify(out).length > MAX_JSON) bad('too much to draw (200 KB)');
  return out;
}
function nearest(p, b) {
  const d = [['left', p.x - b.x], ['right', b.x + b.width - 1 - p.x], ['top', p.y - b.y], ['bottom', b.y + b.height - 1 - p.y]].sort((x, y) => x[1] - y[1])[0][0];
  return { side: d, x: d === 'left' ? b.x : d === 'right' ? b.x + b.width - 1 : p.x, y: d === 'top' ? b.y : d === 'bottom' ? b.y + b.height - 1 : p.y };
}
class CrossAnim {
  constructor(S) {
    this.S = S;
    this.owner = '';
    this.anim = null;
    this.helper = null;
  }
  _tell() {
    const { flash, helper } = this.S.d;
    if (flash) return flash().setAnim(this.anim);
    if (!helper) return undefined;
    if (this.helper !== helper) {
      this.helper = helper;
      helper.on('ready', () => { if (this.anim) helper.send('crossAnim', { anim: this.anim }); });
    }
    return helper.send('crossAnim', { anim: this.anim });
  }
  set(id, a) {
    const next = a === null || a === undefined ? null : clean(a);
    if (!next && this.owner !== id) return;
    this.owner = next ? id : '';
    this.anim = next;
    this._tell();
  }
  why() {
    const { settings, flash } = this.S.d;
    if (settings && settings.kvm && settings.kvm.crossAnim === false) return 'Crossing animation is off on the Mouse page';
    return flash ? flash().why() : '';
  }
  preview(id, leaving) {
    const why = this.why() || (this.owner === id ? '' : 'Nothing to show');
    if (why) throw new Error(this.S.t(why));
    const { screen } = this.S.el;
    const p = screen.getCursorScreenPoint();
    const at = nearest(p, screen.getDisplayNearestPoint(p).bounds);
    const { flash, helper } = this.S.d;
    if (flash) return void flash().play({ side: at.side, leaving, at, composited: true });
    const px = this.S.system === 'win' && screen.dipToScreenPoint ? screen.dipToScreenPoint({ x: at.x, y: at.y }) : at;
    helper.send('crossAnimPlay', { x: px.x, y: px.y, side: at.side, leaving });
    return undefined;
  }
  api(h) {
    h.onStop(() => this.set(h.id, null));
    return { set: (a) => { if (h.alive()) this.set(h.id, a); }, preview: (o) => this.preview(h.id, !(o && o.arriving === true)), why: () => { const w = this.why(); return w && this.S.t(w); } };
  }
}
module.exports = { CrossAnim, clean, nearest, CLIPS, REACH, MAX_JSON };
)js"},
    {"deck-catalog", R"js('use strict';
(function (root) {
  const GROUPS = [
    { id: 'keyboard', name: 'Keyboard' },
    { id: 'media', name: 'Media' },
    { id: 'sound', name: 'Sound' },
    { id: 'spotify', name: 'Spotify' },
    { id: 'bluetooth', name: 'Bluetooth' },
    { id: 'display', name: 'Display' },
    { id: 'windows', name: 'Windows' },
    { id: 'system', name: 'System' },
    { id: 'open', name: 'Apps and websites' },
    { id: 'files', name: 'Files and scripts' },
    { id: 'clipboard', name: 'Clipboard' },
    { id: 'obs', name: 'OBS Studio' },
    { id: 'widgets', name: 'Widgets' },
    { id: 'deck', name: 'Deck navigation' },
  ];
  const e = (group, name, desc, action, o = {}) => ({ id: action.k + (action.what ? '.' + action.what : ''), group, name, desc, action, ...o });
  const OVERVIEW = { mac: 'Mission Control', win: 'Task view', linux: 'Activities overview' };
  const ENTRIES = [
    e('keyboard', 'Keyboard shortcut', 'Presses a key combination. Record it or type it.', { k: 'keys', combo: '' }),
    e('keyboard', 'Type text', 'Types a snippet as if from the keyboard, optionally followed by Return.', { k: 'text', text: '' }),
    e('keyboard', 'Multi-action', 'Runs several actions in order, with a pause before any of them.', { k: 'macro', steps: [] }),
    e('media', 'Play or pause', 'Toggles playback in the app that is playing.', { k: 'media', what: 'playpause' }),
    e('media', 'Next track', 'Skips to the next track.', { k: 'media', what: 'next' }),
    e('media', 'Previous track', 'Goes back to the previous track.', { k: 'media', what: 'prev' }),
    e('media', 'Stop', 'Stops playback.', { k: 'media', what: 'stop' }),
    e('sound', 'Volume slider', 'A slider for the output volume, live as you drag.', { k: 'slider', what: 'volume' }, { needs: 'audio', wide: true }),
    e('sound', 'Volume up', 'Raises the output volume by a set step.', { k: 'volume', what: 'up', step: 6 }, { needs: 'audio' }),
    e('sound', 'Volume down', 'Lowers the output volume by a set step.', { k: 'volume', what: 'down', step: 6 }, { needs: 'audio' }),
    e('sound', 'Set volume', 'Sets the output volume to an exact level.', { k: 'volume', what: 'set', level: 50 }, { needs: 'audio' }),
    e('sound', 'Mute or unmute', 'Toggles the output mute. The tile shows whether it is muted.', { k: 'volume', what: 'toggle' }, { needs: 'audio' }),
    e('sound', 'Mute', 'Mutes the output.', { k: 'volume', what: 'mute' }, { needs: 'audio' }),
    e('sound', 'Unmute', 'Unmutes the output.', { k: 'volume', what: 'unmute' }, { needs: 'audio' }),
    e('sound', 'Microphone mute', 'Toggles the default microphone. The tile shows whether it is live.', { k: 'mic', what: 'toggle' }, { needs: 'mic' }),
    e('sound', 'Mute microphone', 'Mutes the default microphone.', { k: 'mic', what: 'mute' }, { needs: 'mic' }),
    e('sound', 'Unmute microphone', 'Unmutes the default microphone.', { k: 'mic', what: 'unmute' }, { needs: 'mic' }),
    e('sound', 'Microphone level', 'A slider for the input level of the default microphone.', { k: 'slider', what: 'mic' }, { needs: 'mic', wide: true }),
    e('sound', 'App volume slider', 'A slider for one app’s volume, as the volume mixer has it. Type the app’s name, or pick one that is playing.', { k: 'slider', what: 'app', name: '' }, { needs: 'mixer', wide: true }),
    e('sound', 'Mute an app', 'Mutes or unmutes one app, such as a game or a browser, leaving the rest.', { k: 'mix', what: 'toggle', name: '' }, { needs: 'mixer' }),
    e('sound', 'Audio output', 'Makes a chosen speaker or headset the default output, or cycles through them.', { k: 'output', id: '', name: '' }, { needs: 'outputs' }),
    e('sound', 'Audio input', 'Makes a chosen microphone the default input.', { k: 'input', id: '', name: '' }, { needs: 'outputs' }),
    e('spotify', 'Play a playlist, album or song', 'Opens it in the Spotify app: paste its link (Share › Copy link). Spotify’s own link, nothing goes over the internet from TwinDesk.', { k: 'spotify', what: 'play', uri: '', name: '' }, { needs: 'spotify' }),
    e('spotify', 'Play or pause', 'Plays or pauses Spotify, or what is playing.', { k: 'media', what: 'playpause' }),
    e('spotify', 'Next song', 'Skips to the next song.', { k: 'media', what: 'next' }),
    e('spotify', 'Previous song', 'Goes back to the previous song.', { k: 'media', what: 'prev' }),
    e('spotify', 'Shuffle', 'Turns Spotify’s shuffle on or off.', { k: 'spotify', what: 'shuffle' }, { needs: 'spotifyModes' }),
    e('spotify', 'Repeat', 'Turns Spotify’s repeat on or off.', { k: 'spotify', what: 'repeat' }, { needs: 'spotifyModes' }),
    e('bluetooth', 'Connect or disconnect', 'Connects a paired device, or disconnects it if it is connected.', { k: 'bt', what: 'toggleconn', id: '', name: '' }, { needs: 'bt' }),
    e('bluetooth', 'Connect device', 'Connects a paired device, such as headphones or a speaker.', { k: 'bt', what: 'connect', id: '', name: '' }, { needs: 'bt' }),
    e('bluetooth', 'Disconnect device', 'Disconnects a paired device.', { k: 'bt', what: 'disconnect', id: '', name: '' }, { needs: 'bt' }),
    e('bluetooth', 'Bluetooth on or off', 'Toggles Bluetooth on this computer.', { k: 'bt', what: 'toggle' }, { needs: 'bt' }),
    e('display', 'Brightness slider', 'A slider for one display’s brightness, or all of them. External monitors work over DDC/CI.', { k: 'slider', what: 'bright', display: '' }, { needs: 'bright', wide: true }),
    e('display', 'Brightness up', 'Raises the brightness by 10%.', { k: 'bright', what: 'up', display: '' }, { needs: 'bright' }),
    e('display', 'Brightness down', 'Lowers the brightness by 10%.', { k: 'bright', what: 'down', display: '' }, { needs: 'bright' }),
    e('display', 'Set brightness', 'Sets the brightness to an exact level.', { k: 'bright', what: 'set', level: 70, display: '' }, { needs: 'bright' }),
    e('display', 'Turn displays off', 'Turns the screens off until the mouse or keyboard wakes them.', { k: 'sys', what: 'screenoff' }, { needs: 'screenoff' }),
    e('display', 'Dark mode', 'Switches between the light and dark appearance.', { k: 'sys', what: 'darkmode' }, { needs: 'darkmode' }),
    e('windows', 'Left half', 'Moves the front window to the left half of its display.', { k: 'win', what: 'left' }, { needs: 'win' }),
    e('windows', 'Right half', 'Moves the front window to the right half of its display.', { k: 'win', what: 'right' }, { needs: 'win' }),
    e('windows', 'Top half', 'Moves the front window to the top half of its display.', { k: 'win', what: 'top' }, { needs: 'windows' }),
    e('windows', 'Bottom half', 'Moves the front window to the bottom half of its display.', { k: 'win', what: 'bottom' }, { needs: 'windows' }),
    e('windows', 'Top-left quarter', 'Moves the front window to the top-left quarter.', { k: 'win', what: 'tl' }, { needs: 'windows' }),
    e('windows', 'Top-right quarter', 'Moves the front window to the top-right quarter.', { k: 'win', what: 'tr' }, { needs: 'windows' }),
    e('windows', 'Bottom-left quarter', 'Moves the front window to the bottom-left quarter.', { k: 'win', what: 'bl' }, { needs: 'windows' }),
    e('windows', 'Bottom-right quarter', 'Moves the front window to the bottom-right quarter.', { k: 'win', what: 'br' }, { needs: 'windows' }),
    e('windows', 'First third', 'Moves the front window to the left third.', { k: 'win', what: 'third1' }, { needs: 'windows' }),
    e('windows', 'Center third', 'Moves the front window to the center third.', { k: 'win', what: 'third2' }, { needs: 'windows' }),
    e('windows', 'Last third', 'Moves the front window to the right third.', { k: 'win', what: 'third3' }, { needs: 'windows' }),
    e('windows', 'Fill the display', 'Sizes the front window to fill its display, keeping the menu bar and taskbar.', { k: 'win', what: 'max' }, { needs: 'win' }),
    e('windows', 'Center', 'Centers the front window on its display.', { k: 'win', what: 'center' }, { needs: 'windows' }),
    e('windows', 'Full screen', 'Toggles full screen (maximize on Windows).', { k: 'win', what: 'full' }, { needs: 'windows' }),
    e('windows', 'Minimize', 'Minimizes the front window.', { k: 'win', what: 'min' }, { needs: 'win' }),
    e('windows', 'Next display', 'Moves the front window to the next display, keeping its place and size.', { k: 'win', what: 'nextdisplay' }, { needs: 'win' }),
    e('windows', 'Close window', 'Closes the front window.', { k: 'win', what: 'close' }, { needs: 'win' }),
    e('windows', 'Show desktop', 'Moves every window aside to show the desktop.', { k: 'sys', what: 'desktop' }),
    e('windows', OVERVIEW, 'Shows every open window.', { k: 'sys', what: 'overview' }),
    e('windows', 'Previous app', 'Switches to the app used last.', { k: 'sys', what: 'switcher' }),
    e('system', 'Lock screen', 'Locks this computer.', { k: 'sys', what: 'lock' }),
    e('system', 'Sleep', 'Puts this computer to sleep.', { k: 'sys', what: 'sleep' }),
    e('system', 'Screenshot', 'Takes a screenshot of the whole screen.', { k: 'sys', what: 'screenshot' }),
    e('system', 'Screenshot of a selection', 'Starts a screenshot of a part of the screen you select.', { k: 'sys', what: 'shotarea' }),
    e('system', 'Do Not Disturb', 'Toggles notification banners.', { k: 'sys', what: 'dnd' }, { needs: 'dnd' }),
    e('open', 'Open app', 'Opens an app on this computer, or brings it to the front.', { k: 'app', id: '', name: '' }),
    e('open', 'Open website', 'Opens a web address in the default browser.', { k: 'url', url: '' }),
    e('files', 'Open file or folder', 'Opens a file in its app, or a folder in the file manager.', { k: 'open', path: '' }, { local: true }),
    e('files', 'Run script', { mac: 'Runs a script file you saved, as a double-click in Finder would: save it as a .command file.', win: 'Runs a script file you saved (.bat or .cmd), as a double-click in File Explorer would.', linux: 'Runs a script file you saved, as a double-click in the file manager would. Make it executable first.' },
      { k: 'script', path: '' }, { local: true }),
    e('clipboard', 'Copy', 'Copies the selection.', { k: 'clip', what: 'copy' }),
    e('clipboard', 'Cut', 'Cuts the selection.', { k: 'clip', what: 'cut' }),
    e('clipboard', 'Paste', 'Pastes the clipboard.', { k: 'clip', what: 'paste' }),
    e('clipboard', 'Send clipboard to the phone', 'Sends what is copied on this computer to the device’s clipboard.', { k: 'clip', what: 'send' }),
    e('obs', 'Record', 'Starts or stops recording in OBS Studio. The tile shows whether it records.', { k: 'obs', what: 'record' }),
    e('obs', 'Pause recording', 'Pauses or resumes the recording in OBS Studio.', { k: 'obs', what: 'pause' }),
    e('obs', 'Stream', 'Starts or stops streaming in OBS Studio. The tile shows whether it is live.', { k: 'obs', what: 'stream' }),
    e('obs', 'Scene', 'Switches OBS Studio to a scene.', { k: 'obs', what: 'scene', name: '' }),
    e('obs', 'Mute a source', 'Mutes or unmutes one of OBS Studio’s audio sources, like a microphone.', { k: 'obs', what: 'mute', name: '' }),
    e('obs', 'Save replay', 'Saves the replay buffer in OBS Studio (turn the replay buffer on in OBS first).', { k: 'obs', what: 'replay' }),
    e('obs', 'Virtual camera', 'Starts or stops OBS Studio’s virtual camera.', { k: 'obs', what: 'vcam' }),
    e('widgets', 'Clock', 'The time and date, on the device.', { k: 'widget', what: 'clock' }, { device: true, wide: true }),
    e('widgets', 'Media player', 'What is playing on this computer, with play, pause and skip.', { k: 'widget', what: 'media' }, { device: true, wide: true }),
    e('widgets', 'CPU', 'How busy this computer’s processor is, live.', { k: 'widget', what: 'cpu' }, { device: true, needs: 'perf' }),
    e('widgets', 'Memory', 'How much of this computer’s memory is in use, live.', { k: 'widget', what: 'ram' }, { device: true, needs: 'perf' }),
    e('widgets', 'Temperature', 'How hot this computer’s processor is, live.', { k: 'widget', what: 'temp' }, { device: true, needs: 'temp' }),
    e('widgets', 'Volume mixer', 'Each app playing sound, with its own volume to drag and a tap to mute it.', { k: 'widget', what: 'mixer' }, { device: true, needs: 'mixer', wide: true }),
    e('widgets', 'Coding agents', 'Claude Code and Codex sessions on this computer: which are working and which wait for you.', { k: 'widget', what: 'agents', tool: '' }, { device: true, wide: true }),
    e('widgets', 'Agent usage', 'When the coding agents’ usage limits reset, and how much is used where the agent reports it.', { k: 'widget', what: 'quota', tool: '' }, { device: true, wide: true }),
    e('widgets', 'Build status', 'The latest GitHub Actions runs of a repository. Tap to open the run on this computer.', { k: 'widget', what: 'build', repo: '', branch: '' }, { device: true, wide: true }),
    e('deck', 'Go to page', 'Opens another page of this space.', { k: 'nav', what: 'page', to: '' }, { device: true }),
    e('deck', 'Go to space', 'Opens another space.', { k: 'nav', what: 'space', to: '' }, { device: true }),
    e('deck', 'Next page', 'Opens the next page.', { k: 'nav', what: 'next' }, { device: true }),
    e('deck', 'Previous page', 'Opens the previous page.', { k: 'nav', what: 'prev' }, { device: true }),
    e('deck', 'Next space', 'Opens the next space.', { k: 'nav', what: 'nextspace' }, { device: true }),
    e('deck', 'Previous space', 'Opens the previous space.', { k: 'nav', what: 'prevspace' }, { device: true }),
    e('deck', 'Label only', 'A tile that does nothing, for a heading or a gap.', { k: 'none' }, { device: true }),
  ];
  const text = (v, platform) => (v && typeof v === 'object' ? v[platform] || v.mac : v);
  function available(x, caps, platform) {
    if (x.needs && caps && caps[x.needs] === false) {
      return { ok: false, why: platform === 'linux' && x.needs === 'screenoff' ? 'Not on Linux' : platform === 'linux' && x.needs === 'windows' ? 'Not on Wayland' : platform === 'mac' && x.needs === 'dnd' ? 'macOS has no switch for apps' : 'Not on this computer' };
    }
    return { ok: true };
  }
  function entry(a) {
    if (!a) return null;
    return ENTRIES.find((x) => x.action.k === a.k && (x.action.what === undefined || x.action.what === a.what)) || null;
  }
  const name = (a, platform) => { const x = entry(a); return x ? text(x.name, platform) : ''; };
  const api = { GROUPS, ENTRIES, available, entry, name, text };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeckCatalog = api;
})(typeof window !== 'undefined' ? window : globalThis);
)js"},
    {"deck-model", R"js('use strict';
(function (root) {
  const KINDS = ['keys', 'text', 'macro', 'media', 'volume', 'mic', 'output', 'input', 'bt', 'bright', 'slider', 'mix', 'spotify', 'app', 'url', 'open', 'script', 'sys', 'win', 'clip', 'obs', 'nav', 'widget', 'none'];
  const LOCAL = ['open', 'script']; // only set on this computer, never sent to a device
  const DEVICE = ['nav', 'widget', 'none']; // the device does these itself
  const MEDIA = { playpause: 'MediaPlayPause', next: 'MediaTrackNext', prev: 'MediaTrackPrevious', stop: 'MediaStop' };
  const WHATS = {
    media: Object.keys(MEDIA),
    volume: ['up', 'down', 'set', 'mute', 'unmute', 'toggle'],
    mic: ['mute', 'unmute', 'toggle'],
    bt: ['on', 'off', 'toggle', 'connect', 'disconnect', 'toggleconn'],
    bright: ['up', 'down', 'set'],
    slider: ['volume', 'mic', 'bright', 'app'], // app: one app's volume (name)
    mix: ['toggle', 'mute', 'unmute'], // one app's mute, by its name (Windows, Linux)
    spotify: ['play', 'shuffle', 'repeat'], // play: a playlist, album, song… (uri)
    sys: ['lock', 'sleep', 'screenoff', 'desktop', 'switcher', 'overview', 'screenshot', 'shotarea', 'darkmode', 'dnd'],
    win: ['left', 'right', 'top', 'bottom', 'max', 'center', 'min', 'full', 'tl', 'tr', 'bl', 'br', 'third1', 'third2', 'third3', 'nextdisplay', 'close'],
    clip: ['copy', 'cut', 'paste', 'send'],
    obs: ['record', 'pause', 'stream', 'replay', 'vcam', 'scene', 'mute'], // OBS Studio (shared/obs.js)
    nav: ['page', 'space', 'next', 'prev', 'nextspace', 'prevspace'],
    widget: ['clock', 'media', 'cpu', 'ram', 'temp', 'mixer', 'agents', 'quota', 'build'],
  };
  const MODS = ['Mod', 'Ctrl', 'Alt', 'Shift', 'Meta'];
  const MOD_CODE = { Ctrl: 'ControlLeft', Alt: 'AltLeft', Shift: 'ShiftLeft', Meta: 'MetaLeft' };
  const CODE = /^[A-Za-z0-9]{1,32}$/;
  const MAX_SPACES = 12, MAX_PAGES = 20, MAX_STEPS = 20, MAX_LAYOUTS = 16, MAX_ZONES = 12, MAX_SETS = 24, MAX_SET_APPS = 6;
  const GRID = [2, 8], SPAN = 4, ZONE_GRID = 12;
  const COLORS = ['#2c2c2e', '#0a84ff', '#30b94d', '#ff9f0a', '#ff3b30', '#bf5af2', '#5e5ce6', '#64d2ff', '#ff2d55', '#ffd60a', '#a2845e', '#8e8e93'];
  const SYMBOLS = [
    'play', 'pause', 'next', 'prev', 'stop', 'volume', 'volumeDown', 'mute', 'mic', 'micOff', 'speaker', 'headphones',
    'bluetooth', 'sun', 'sunDim', 'moon', 'clock', 'cpu', 'memory', 'thermo', 'lock', 'sleep', 'power', 'desktop', 'windows', 'switcher', 'camera', 'crop',
    'keyboard', 'command', 'text', 'macro', 'globe', 'app', 'folder', 'terminal', 'copy', 'cut', 'paste', 'send',
    'left', 'right', 'up', 'down', 'maximize', 'minimize', 'display', 'grid', 'star', 'bolt', 'bell', 'bellOff', 'record', 'broadcast',
    'agent', 'gauge', 'build', 'sliders', 'search', 'none',
  ];
  const str = (v, max) => (typeof v === 'string' ? v.replace(/\p{Cc}/gu, (c) => (c === '\n' || c === '\t' ? c : '')).slice(0, max) : '');
  const line = (v, max) => str(v, max).replace(/[\n\t]/g, ' ');
  const int = (v, lo, hi, d) => (v !== null && v !== '' && v !== undefined && Number.isInteger(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
  const idOf = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : '');
  function spotifyUri(v) {
    const m = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?|spotify:)(track|album|playlist|artist|episode|show)[/:]([A-Za-z0-9]{22})/.exec(String(v || ''));
    return m ? `spotify:${m[1]}:${m[2]}` : '';
  }
  const TOOLS = ['', 'claude', 'codex']; // the coding agents the agents and quota widgets read
  function repoOf(v) {
    const m = /^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?\/?$/.exec(String(v || '').trim());
    return m ? `${m[1]}/${m[2]}` : '';
  }
  const pickOf = (k, v, d) => (WHATS[k].includes(v) ? v : d);
  let seq = 0;
  const newId = (p = 't') => `${p}${Date.now().toString(36)}${(seq++ % 1296).toString(36)}`;
  function combo(v) {
    const parts = String(v || '').split('+').map((x) => x.trim()).filter(Boolean);
    if (parts.some((p) => !MODS.includes(p) && !CODE.test(p))) return '';
    const mods = MODS.filter((m) => parts.includes(m));
    const keys = parts.filter((p) => !MODS.includes(p));
    if (keys.length !== 1 && !(keys.length === 0 && mods.length)) return '';
    return [...mods, ...keys].join('+');
  }
  function codesOf(c, mac) {
    return combo(c).split('+').filter(Boolean).map((p) => (p === 'Mod' ? (mac ? 'MetaLeft' : 'ControlLeft') : MOD_CODE[p] || p));
  }
  function url(v) {
    const s = str(v, 2000).trim();
    if (!s) return '';
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(s) ? s : `https://${s}`);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
    } catch (_) { return ''; }
  }
  function action(a, depth = 0) {
    const k = a && KINDS.includes(a.k) ? a.k : 'none';
    const what = (d) => pickOf(k, a.what, d);
    switch (k) {
      case 'keys': return { k, combo: combo(a.combo) };
      case 'text': return { k, text: str(a.text, 4000), enter: !!a.enter };
      case 'macro': {
        if (depth) return { k: 'none' }; // no macro inside a macro
        const steps = (Array.isArray(a.steps) ? a.steps : []).slice(0, MAX_STEPS)
          .map((s) => ({ action: action(s && s.action, 1), wait: int(s && s.wait, 0, 10000, 0) }))
          .filter((s) => !DEVICE.includes(s.action.k) && s.action.k !== 'slider');
        return { k, steps };
      }
      case 'media': return { k, what: what('playpause') };
      case 'volume': return { k, what: what('up'), level: int(a.level, 0, 100, 50), step: int(a.step, 1, 25, 6) };
      case 'mic': return { k, what: what('toggle') };
      case 'output': case 'input': return { k, id: str(a.id, 300), name: line(a.name, 80) };
      case 'bt': return { k, what: what('toggle'), id: str(a.id, 100), name: line(a.name, 80) };
      case 'bright': return { k, what: what('up'), level: int(a.level, 0, 100, 70), display: str(a.display, 100) };
      case 'slider': { const w = what('volume'); return w === 'app' ? { k, what: w, name: line(a.name, 80) } : { k, what: w, display: str(a.display, 100) }; }
      case 'mix': return { k, what: what('toggle'), name: line(a.name, 80) };
      case 'spotify': { const w = what('play'); return w === 'play' ? { k, what: w, uri: spotifyUri(a.uri), name: line(a.name, 80) } : { k, what: w }; }
      case 'app': return { k, id: str(a.id, 500), name: line(a.name, 80) };
      case 'url': return { k, url: url(a.url) };
      case 'open': return { k, path: str(a.path, 2000).trim() };
      case 'script': return { k, path: str(a.path, 2000).trim() };
      case 'sys': return { k, what: what('lock') };
      case 'win': return { k, what: what('max') };
      case 'clip': return { k, what: what('copy') };
      case 'obs': {
        const w = what('record');
        return w === 'scene' || w === 'mute' ? { k, what: w, name: line(a.name, 120) } : { k, what: w };
      }
      case 'nav': {
        const w = what('next');
        const to = idOf(a.to);
        return w === 'page' || w === 'space' ? { k, what: w, to: to || '' } : { k, what: w };
      }
      case 'widget': {
        const w = what('clock');
        if (w === 'agents' || w === 'quota') return { k, what: w, tool: TOOLS.includes(a.tool) ? a.tool : '' };
        if (w === 'build') return { k, what: w, repo: repoOf(a.repo), branch: line(a.branch, 100).trim() };
        return { k, what: w };
      }
      default: return { k: 'none' };
    }
  }
  function tiles(list, cols, rows) {
    const taken = new Set();
    const out = [];
    for (const t of Array.isArray(list) ? list : []) {
      if (!t || typeof t !== 'object') continue;
      const x = Number(t.x), y = Number(t.y);
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= cols || y >= rows) continue; // off a smaller grid: gone
      const w = int(t.w, 1, Math.min(SPAN, cols - x), 1), h = int(t.h, 1, Math.min(SPAN, rows - y), 1); // past its edge: smaller
      const cells = [];
      for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) cells.push((y + dy) * cols + x + dx);
      if (cells.some((c) => taken.has(c))) continue;
      cells.forEach((c) => taken.add(c));
      out.push({
        id: idOf(t.id) || newId(), x, y, w, h,
        label: line(t.label, 40),
        icon: line(t.icon, 16).trim(),
        color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color.toLowerCase() : COLORS[0],
        action: action(t.action),
      });
    }
    return out;
  }
  function zone(z) {
    const x = int(z && z.x, 0, ZONE_GRID - 1, 0), y = int(z && z.y, 0, ZONE_GRID - 1, 0);
    return { x, y, w: int(z && z.w, 1, ZONE_GRID - x, ZONE_GRID - x), h: int(z && z.h, 1, ZONE_GRID - y, ZONE_GRID - y) };
  }
  const uniq = (ids, p, v) => { let id = idOf(v) || newId(p); while (ids.has(id)) id = newId(p); ids.add(id); return id; };
  const ASPECT = 16 / 9;
  function fit(n, orient) {
    const k = Math.min(GRID[1], Math.max(GRID[0], Math.round(n * ASPECT)));
    return orient === 'portrait' ? { cols: n, rows: k } : { cols: k, rows: n };
  }
  function shape(p, cols, rows, orient) {
    let list = Array.isArray(p.tiles) ? p.tiles : [];
    if ((p.fit === 'landscape' || p.fit === 'portrait') && p.fit !== orient) {
      [cols, rows] = [rows, cols];
      list = list.map((t) => (t && typeof t === 'object' ? { ...t, x: t.y, y: t.x, w: t.h, h: t.w } : t));
    }
    const [a, b] = orient === 'portrait' ? [rows, cols] : [cols, rows]; // the long side, the short one
    let long = a, short = b;
    if (long < Math.round(short * ASPECT)) long = Math.min(GRID[1], Math.round(short * ASPECT));
    if (long > short * ASPECT * 1.35) short = Math.min(GRID[1], Math.max(short, Math.round(long / ASPECT)));
    return orient === 'portrait' ? { cols: short, rows: long, list } : { cols: long, rows: short, list };
  }
  function fromV1(l) {
    const cols = int(l.cols, GRID[0], GRID[1], 4), rows = int(l.rows, GRID[0], GRID[1], 3);
    return {
      v: 2,
      spaces: [{ id: 'deck', name: 'Deck', kind: 'tiles', pages: (Array.isArray(l.pages) ? l.pages : []).map((p) => p && ({
        id: p.id, name: p.name, cols, rows,
        tiles: (Array.isArray(p.buttons) ? p.buttons : []).map((b) => b && ({
          ...b, x: Number(b.slot) % cols, y: Math.floor(Number(b.slot) / cols), w: 1, h: 1,
          action: b.action && b.action.k === 'page' ? { k: 'nav', what: 'page', to: b.action.to }
            : b.action && b.action.k === 'media' && /^vol|mute/.test(b.action.what) ? { k: 'volume', what: { volup: 'up', voldown: 'down', mute: 'toggle' }[b.action.what] }
              : b.action,
        })),
      })) }],
    };
  }
  function normalize(l) {
    let src = l && typeof l === 'object' ? l : {};
    if (!Array.isArray(src.spaces) && Array.isArray(src.pages)) src = fromV1(src);
    const sw = src.swipe && typeof src.swipe === 'object' ? src.swipe : {};
    const ids = new Set();
    const orient = src.orient === 'portrait' ? 'portrait' : 'landscape';
    const spaces = (Array.isArray(src.spaces) ? src.spaces : []).slice(0, MAX_SPACES).map((s, i) => {
      if (!s || typeof s !== 'object') return null;
      const id = uniq(ids, 's', s.id);
      const name = line(s.name, 30) || `Space ${i + 1}`;
      if (s.kind === 'windows') {
        const lids = new Set();
        const layouts = (Array.isArray(s.layouts) ? s.layouts : []).slice(0, MAX_LAYOUTS).map((x, j) => x && ({
          id: uniq(lids, 'l', x.id), name: line(x.name, 30) || `Layout ${j + 1}`,
          zones: (Array.isArray(x.zones) ? x.zones : []).slice(0, MAX_ZONES).map(zone),
        })).filter((x) => x && x.zones.length);
        const sids = new Set();
        const sets = (Array.isArray(s.sets) ? s.sets : []).slice(0, MAX_SETS).map((x) => {
          if (!x || typeof x !== 'object') return null;
          const items = (Array.isArray(x.items) ? x.items : []).slice(0, MAX_SET_APPS)
            .map((it) => it && line(it.key, 300) && { key: line(it.key, 300), name: line(it.name, 60), zone: zone(it.zone) }).filter(Boolean);
          if (!items.length) return null;
          return { id: uniq(sids, 'w', x.id), name: line(x.name, 60) || items.map((it) => it.name || '?').join(' + ').slice(0, 60), display: line(x.display, 80), items };
        }).filter(Boolean);
        return { id, name, kind: 'windows', layouts: layouts.length ? layouts : starterLayouts(), sets };
      }
      const pages = (Array.isArray(s.pages) ? s.pages : []).slice(0, MAX_PAGES).map((p, j) => {
        if (!p || typeof p !== 'object') return null;
        const g = shape(p, int(p.cols, GRID[0], GRID[1], 4), int(p.rows, GRID[0], GRID[1], 4), orient);
        return { id: uniq(ids, 'p', p.id), name: line(p.name, 30) || `Page ${j + 1}`, cols: g.cols, rows: g.rows, fit: orient, tiles: tiles(g.list, g.cols, g.rows) };
      }).filter(Boolean);
      return { id, name, kind: 'tiles', pages: pages.length ? pages : [{ id: uniq(ids, 'p'), name: 'Page 1', ...fit(4, orient), fit: orient, tiles: [] }] };
    }).filter(Boolean);
    const out = { v: 2, swipe: { pages: sw.pages !== false, spaces: sw.spaces !== false }, orient, look: look(src.look), spaces };
    if (!spaces.length) return normalize(starter());
    const fix = (a) => {
      if (a.k === 'nav' && (a.what === 'page' || a.what === 'space') && a.to && !ids.has(a.to)) return { ...a, to: '' };
      return a;
    };
    for (const s of spaces) for (const p of s.pages || []) for (const t of p.tiles) t.action = fix(t.action);
    return out;
  }
  const LOOK = { style: 'solid', text: 1, gap: 8, radius: 16, bg: '', dim: 28, alpha: 0, blur: 0 };
  const STYLES = ['solid', 'glass', 'outline'];
  function look(v) {
    const o = v && typeof v === 'object' ? v : {};
    const n = (x, lo, hi, d) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
    return {
      style: STYLES.includes(o.style) ? o.style : LOOK.style,
      text: Math.round(n(o.text, 0.8, 1.5, LOOK.text) * 20) / 20,
      gap: Math.round(n(o.gap, 0, 24, LOOK.gap)),
      radius: Math.round(n(o.radius, 0, 28, LOOK.radius)),
      bg: /^#[0-9a-f]{6}$/i.test(o.bg) ? o.bg.toLowerCase() : '',
      dim: Math.round(n(o.dim, 0, 90, LOOK.dim)),
      alpha: typeof o.alpha === 'number' && o.alpha >= 10 ? Math.round(Math.min(100, o.alpha)) : 0, // under 10: the device picks
      blur: Math.round(n(o.blur, 0, 30, LOOK.blur)),
    };
  }
  const LOOKS = {
    classic: { ...LOOK },
    glass: { style: 'glass', text: 1, gap: 10, radius: 22, bg: '#101826', dim: 35, alpha: 0, blur: 0 },
    minimal: { style: 'outline', text: 0.95, gap: 12, radius: 12, bg: '#000000', dim: 55, alpha: 0, blur: 0 },
    big: { style: 'solid', text: 1.3, gap: 6, radius: 18, bg: '', dim: 28, alpha: 0, blur: 0 },
    dashboard: { style: 'glass', text: 1.05, gap: 12, radius: 24, bg: '#0b1220', dim: 45, alpha: 55, blur: 18 },
  };
  const TEMPLATES = ['media', 'dev', 'gaming', 'stream'];
)js"},
    {"deck-model", R"js(  function template(name, orient = 'landscape', o = {}) {
    const t = (x, y, w, h, label, icon, color, a) => ({ x, y, w, h, label, icon, color, action: a });
    const D = '#2c2c2e';
    const pages = {
      media: ['Media', [
        t(0, 0, 4, 4, '', '', '#1c1c1e', { k: 'widget', what: 'media' }),
        t(4, 0, 3, 1, 'Volume', '', D, { k: 'slider', what: 'volume' }),
        t(4, 1, 1, 1, 'Previous', '', D, { k: 'media', what: 'prev' }),
        t(5, 1, 1, 1, 'Play or pause', '', '#0a84ff', { k: 'media', what: 'playpause' }),
        t(6, 1, 1, 1, 'Next', '', D, { k: 'media', what: 'next' }),
        ...(o.mixer === false ? [
          t(4, 2, 1, 1, 'Mute', '', '#ff3b30', { k: 'volume', what: 'toggle' }),
          t(5, 2, 1, 1, 'Next output', '', '#5e5ce6', { k: 'output', id: '', name: '' }),
          t(6, 2, 1, 1, 'Microphone', '', '#ff9f0a', { k: 'mic', what: 'toggle' }),
          t(4, 3, 2, 1, 'Brightness', '', D, { k: 'slider', what: 'bright' }),
          t(6, 3, 1, 1, 'Do not disturb', '', '#bf5af2', { k: 'sys', what: 'dnd' }),
        ] : [
          t(4, 2, 3, 2, '', '', '#1c1c1e', { k: 'widget', what: 'mixer' }),
        ]),
      ]],
      dev: ['Development', [
        t(0, 0, 3, 2, '', '', '#1c1c1e', { k: 'widget', what: 'agents', tool: '' }),
        t(3, 0, 2, 1, '', '', '#1c1c1e', { k: 'widget', what: 'quota', tool: '' }),
        t(5, 0, 2, 2, '', '', '#1c1c1e', { k: 'widget', what: 'build', repo: '', branch: '' }),
        t(3, 1, 2, 1, '', '', '#1c1c1e', { k: 'widget', what: 'cpu' }),
        t(0, 2, 1, 1, 'Commands', 'keyboard', '#0a84ff', { k: 'keys', combo: 'Mod+Shift+KeyP' }),
        t(1, 2, 1, 1, 'Go to file', 'search', '#0a84ff', { k: 'keys', combo: 'Mod+KeyP' }),
        t(2, 2, 1, 1, 'Search files', 'search', '#0a84ff', { k: 'keys', combo: 'Mod+Shift+KeyF' }),
        t(3, 2, 1, 1, 'Terminal', 'terminal', D, { k: 'keys', combo: 'Ctrl+Backquote' }),
        t(4, 2, 1, 1, 'Save', '', D, { k: 'keys', combo: 'Mod+KeyS' }),
        t(5, 2, 1, 1, 'Run', 'play', '#30b94d', { k: 'keys', combo: 'F5' }),
        t(6, 2, 1, 1, 'Stop', 'stop', '#ff3b30', { k: 'keys', combo: 'Shift+F5' }),
        t(0, 3, 2, 1, 'Switch apps', '', '#5e5ce6', { k: 'sys', what: 'switcher' }),
        t(2, 3, 1, 1, 'Left half', '', '#5e5ce6', { k: 'win', what: 'left' }),
        t(3, 3, 1, 1, 'Right half', '', '#5e5ce6', { k: 'win', what: 'right' }),
        t(4, 3, 1, 1, 'Screenshot', '', D, { k: 'sys', what: 'shotarea' }),
        t(5, 3, 1, 1, 'Microphone', '', '#ff9f0a', { k: 'mic', what: 'toggle' }),
        t(6, 3, 1, 1, 'Do not disturb', '', '#bf5af2', { k: 'sys', what: 'dnd' }),
      ]],
      gaming: ['Gaming', [
        t(0, 0, 3, 2, '', '', '#1c1c1e', { k: 'widget', what: 'cpu' }),
        t(3, 0, 2, 2, '', '', '#1c1c1e', { k: 'widget', what: 'ram' }),
        t(5, 0, 2, 2, '', '', '#1c1c1e', { k: 'widget', what: 'temp' }),
        t(0, 2, 3, 1, 'Volume', '', D, { k: 'slider', what: 'volume' }),
        t(3, 2, 1, 1, 'Microphone', '', '#ff9f0a', { k: 'mic', what: 'toggle' }),
        t(4, 2, 1, 1, 'Mute', '', '#ff3b30', { k: 'volume', what: 'toggle' }),
        t(5, 2, 1, 1, 'Screenshot', '', '#5e5ce6', { k: 'sys', what: 'screenshot' }),
        t(6, 2, 1, 1, 'Play or pause', '', D, { k: 'media', what: 'playpause' }),
        t(0, 3, 2, 1, '', '', '#1c1c1e', { k: 'widget', what: 'clock' }),
        t(2, 3, 1, 1, 'Previous', '', D, { k: 'media', what: 'prev' }),
        t(3, 3, 1, 1, 'Next', '', D, { k: 'media', what: 'next' }),
        t(4, 3, 1, 1, 'Next output', '', '#5e5ce6', { k: 'output', id: '', name: '' }),
        t(5, 3, 1, 1, 'Do not disturb', '', '#bf5af2', { k: 'sys', what: 'dnd' }),
        t(6, 3, 1, 1, 'Switch apps', '', D, { k: 'sys', what: 'switcher' }),
      ]],
      stream: ['Streaming', [
        t(0, 0, 2, 1, 'Record', '', '#ff3b30', { k: 'obs', what: 'record' }),
        t(2, 0, 2, 1, 'Go live', '', '#bf5af2', { k: 'obs', what: 'stream' }),
        t(4, 0, 3, 1, '', '', '#1c1c1e', { k: 'widget', what: 'cpu' }),
        t(0, 1, 1, 1, 'Pause', '', D, { k: 'obs', what: 'pause' }),
        t(1, 1, 1, 1, 'Replay', '', D, { k: 'obs', what: 'replay' }),
        t(2, 1, 1, 1, 'Virtual camera', '', D, { k: 'obs', what: 'vcam' }),
        t(3, 1, 1, 1, 'Microphone', '', '#ff9f0a', { k: 'mic', what: 'toggle' }),
        t(4, 1, 3, 1, 'Volume', '', D, { k: 'slider', what: 'volume' }),
        t(0, 2, 4, 2, '', '', '#1c1c1e', { k: 'widget', what: 'media' }),
        t(4, 2, 1, 1, 'Screenshot', '', '#5e5ce6', { k: 'sys', what: 'shotarea' }),
        t(5, 2, 2, 1, '', '', '#1c1c1e', { k: 'widget', what: 'clock' }),
        t(4, 3, 1, 1, 'Do not disturb', '', '#bf5af2', { k: 'sys', what: 'dnd' }),
        t(5, 3, 1, 1, 'Mute', '', '#ff3b30', { k: 'volume', what: 'toggle' }),
        t(6, 3, 1, 1, 'Lock', '', D, { k: 'sys', what: 'lock' }),
      ]],
    };
    const def = pages[name] || pages.media;
    const one = normalize({ orient, spaces: [{ id: 'x', name: 'x', kind: 'tiles', pages: [{ name: def[0], cols: 7, rows: 4, fit: 'landscape', tiles: def[1] }] }] });
    const p = one.spaces[0].pages[0];
    for (const tl of p.tiles) tl.id = newId();
    p.id = newId('p');
    return p;
  }
  function pageFile(l, spaceId, pageId) {
    const p = pageOf(forDevice(l), spaceId, pageId);
    return p ? { twindesk: 'deck-page', v: 1, page: p } : null;
  }
  function deckFile(l) {
    const out = forDevice(l);
    out.spaces = out.spaces.filter((s) => s.kind !== 'windows'); // window sets name this computer's apps
    return { twindesk: 'deck', v: 1, layout: out };
  }
  function fromFile(obj, l, spaceId) {
    const cur = normalize(l);
    if (obj && obj.twindesk === 'deck-page' && obj.page && typeof obj.page === 'object') {
      const s = space(cur, spaceId) || cur.spaces.find((x) => x.kind === 'tiles');
      if (!s || s.kind !== 'tiles') throw new Error('No tile space to add the page to');
      if (s.pages.length >= MAX_PAGES) throw new Error('This space has as many pages as it can');
      const src = { ...obj.page, id: newId('p'), tiles: (Array.isArray(obj.page.tiles) ? obj.page.tiles : []).map((t) => t && ({ ...t, id: newId() })) };
      s.pages.push(src);
      const out = normalize(cur);
      return { layout: out, pageId: out.spaces.find((x) => x.id === s.id).pages.slice(-1)[0].id, spaceId: s.id };
    }
    if (obj && obj.twindesk === 'deck' && obj.layout && typeof obj.layout === 'object') {
      const n = normalize(obj.layout);
      for (const s of cur.spaces) if (s.kind === 'windows' && !n.spaces.some((x) => x.kind === 'windows')) n.spaces.push(s);
      const out = normalize(n);
      return { layout: out, pageId: '', spaceId: '' };
    }
    throw new Error('Not a TwinDesk Deck file');
  }
  function starterLayouts() {
    const z = (x, y, w, h) => ({ x, y, w, h });
    return [
      { id: 'full', name: 'Full', zones: [z(0, 0, 12, 12)] },
      { id: 'halves', name: 'Halves', zones: [z(0, 0, 6, 12), z(6, 0, 6, 12)] },
      { id: 'thirds', name: 'Thirds', zones: [z(0, 0, 4, 12), z(4, 0, 4, 12), z(8, 0, 4, 12)] },
      { id: 'focus', name: 'Main and side', zones: [z(0, 0, 8, 12), z(8, 0, 4, 12)] },
      { id: 'quarters', name: 'Quarters', zones: [z(0, 0, 6, 6), z(6, 0, 6, 6), z(0, 6, 6, 6), z(6, 6, 6, 6)] },
      { id: 'center', name: 'Centered', zones: [z(2, 1, 8, 10)] },
    ];
  }
  function starter() {
    const t = (id, x, y, w, h, label, icon, color, a) => ({ id, x, y, w, h, label, icon, color, action: a });
    return {
      v: 2,
      swipe: { pages: true, spaces: true },
      orient: 'landscape',
      spaces: [
        { id: 'deck', name: 'Deck', kind: 'tiles', pages: [
          { id: 'main', name: 'Main', cols: 4, rows: 4, tiles: [
            t('play', 0, 0, 2, 1, 'Play or pause', '', '#2c2c2e', { k: 'media', what: 'playpause' }),
            t('prev', 2, 0, 1, 1, 'Previous', '', '#2c2c2e', { k: 'media', what: 'prev' }),
            t('next', 3, 0, 1, 1, 'Next', '', '#2c2c2e', { k: 'media', what: 'next' }),
            t('vol', 0, 1, 2, 1, 'Volume', '', '#2c2c2e', { k: 'slider', what: 'volume' }),
            t('bright', 2, 1, 2, 1, 'Brightness', '', '#2c2c2e', { k: 'slider', what: 'bright' }),
            t('mute', 0, 2, 1, 1, 'Mute', '', '#ff3b30', { k: 'volume', what: 'toggle' }),
            t('mic', 1, 2, 1, 1, 'Microphone', '', '#ff9f0a', { k: 'mic', what: 'toggle' }),
            t('shot', 2, 2, 1, 1, 'Screenshot', '', '#5e5ce6', { k: 'sys', what: 'shotarea' }),
            t('lock', 3, 2, 1, 1, 'Lock', '', '#2c2c2e', { k: 'sys', what: 'lock' }),
            t('copy', 0, 3, 1, 1, 'Copy', '', '#30b94d', { k: 'clip', what: 'copy' }),
            t('paste', 1, 3, 1, 1, 'Paste', '', '#30b94d', { k: 'clip', what: 'paste' }),
            t('desk', 2, 3, 1, 1, 'Desktop', '', '#0a84ff', { k: 'sys', what: 'desktop' }),
            t('keys', 3, 3, 1, 1, 'Shortcuts', 'keyboard', '#bf5af2', { k: 'nav', what: 'page', to: 'keys' }),
          ] },
          { id: 'keys', name: 'Shortcuts', cols: 4, rows: 4, tiles: [
            t('esc', 0, 0, 1, 1, 'Esc', '', '#2c2c2e', { k: 'keys', combo: 'Escape' }),
            t('tab', 1, 0, 1, 1, 'Tab', '', '#2c2c2e', { k: 'keys', combo: 'Tab' }),
            t('undo', 2, 0, 1, 1, 'Undo', '', '#2c2c2e', { k: 'keys', combo: 'Mod+KeyZ' }),
            t('redo', 3, 0, 1, 1, 'Redo', '', '#2c2c2e', { k: 'keys', combo: 'Mod+Shift+KeyZ' }),
            t('up', 1, 1, 1, 1, 'Up', 'up', '#2c2c2e', { k: 'keys', combo: 'ArrowUp' }),
            t('left', 0, 2, 1, 1, 'Left', 'left', '#2c2c2e', { k: 'keys', combo: 'ArrowLeft' }),
            t('down', 1, 2, 1, 1, 'Down', 'down', '#2c2c2e', { k: 'keys', combo: 'ArrowDown' }),
            t('right', 2, 2, 1, 1, 'Right', 'right', '#2c2c2e', { k: 'keys', combo: 'ArrowRight' }),
            t('save', 3, 1, 1, 1, 'Save', '', '#0a84ff', { k: 'keys', combo: 'Mod+KeyS' }),
            t('find', 3, 2, 1, 1, 'Find', '', '#0a84ff', { k: 'keys', combo: 'Mod+KeyF' }),
            t('switch', 0, 3, 2, 1, 'Switch apps', '', '#5e5ce6', { k: 'sys', what: 'switcher' }),
            t('newtab', 2, 3, 1, 1, 'New tab', '', '#0a84ff', { k: 'keys', combo: 'Mod+KeyT' }),
            t('back', 3, 3, 1, 1, 'Main', 'left', '#bf5af2', { k: 'nav', what: 'page', to: 'main' }),
          ] },
        ] },
        { id: 'windows', name: 'Windows', kind: 'windows', layouts: starterLayouts(), sets: [] },
      ],
    };
  }
  function forDevice(l, opts = {}) {
    const out = JSON.parse(JSON.stringify(normalize(l)));
    const strip = (a) => (LOCAL.includes(a.k) ? { k: a.k, set: !!a.path } : a);
    for (const s of out.spaces) {
      for (const p of s.pages || []) for (const t of p.tiles) {
        t.action = strip(t.action);
        if (t.action.k === 'macro') t.action.steps = t.action.steps.map((x) => ({ ...x, action: strip(x.action) }));
      }
    }
    if (opts.windows === false) out.spaces = out.spaces.filter((s) => s.kind !== 'windows');
    if (!out.spaces.length) out.spaces = [{ id: 'deck', name: 'Deck', kind: 'tiles', pages: [{ id: 'main', name: 'Page 1', cols: 4, rows: 4, tiles: [] }] }];
    return out;
  }
  function fromDevice(kept, incoming) {
    const old = normalize(kept);
    const mine = new Map();
    for (const s of old.spaces) for (const p of s.pages || []) for (const t of p.tiles) mine.set(t.id, t.action);
    const keep = (id, a) => {
      if (!a || !LOCAL.includes(a.k)) return a;
      const m = mine.get(id);
      return m && m.k === a.k ? m : { k: a.k };
    };
    const n = JSON.parse(JSON.stringify(incoming || {}));
    if (Array.isArray(n.spaces)) {
      for (const s of n.spaces) {
        for (const p of (s && Array.isArray(s.pages) ? s.pages : [])) for (const t of (Array.isArray(p && p.tiles) ? p.tiles : [])) {
          if (!t || !t.action) continue;
          if (t.action.k === 'macro') {
            const m = mine.get(t.id);
            if (m && m.k === 'macro') t.action = m; // a macro's steps may hold paths: only edited here
            else t.action = { k: 'macro', steps: (t.action.steps || []).filter((x) => x && x.action && !LOCAL.includes(x.action.k)) };
          } else t.action = keep(t.id, t.action);
        }
      }
      for (const s of old.spaces) if (s.kind === 'windows' && !n.spaces.some((x) => x && x.id === s.id)) n.spaces.push(s);
    }
    return normalize(n);
  }
  const space = (l, id) => (l.spaces || []).find((s) => s.id === id) || null;
  const pageOf = (l, spaceId, pageId) => { const s = space(l, spaceId); return (s && (s.pages || []).find((p) => p.id === pageId)) || null; };
  function find(l, id) {
    for (const s of l.spaces || []) for (const p of s.pages || []) { const t = p.tiles.find((x) => x.id === id); if (t) return t; }
    return null;
  }
  function widgets(l) {
    const out = [];
    for (const s of l.spaces || []) for (const p of s.pages || []) for (const t of p.tiles) if (t.action.k === 'widget') out.push(t.action);
    return out;
  }
  function uses(l, k) {
    for (const s of l.spaces || []) for (const p of s.pages || []) for (const t of p.tiles) {
      if (t.action.k === k || (t.action.k === 'macro' && (t.action.steps || []).some((x) => x.action.k === k))) return true;
    }
    return false;
  }
  function where(l, id) {
    for (const s of l.spaces || []) for (const p of s.pages || []) if (p.tiles.some((x) => x.id === id)) return { space: s, page: p };
    return null;
  }
  const covers = (t, x, y) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h;
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  function fits(p, x, y, w, h, except) {
    if (x < 0 || y < 0 || x + w > p.cols || y + h > p.rows) return false;
    return !p.tiles.some((t) => t.id !== except && overlaps(t, { x, y, w, h }));
  }
  function free(p, w = 1, h = 1) {
    for (let y = 0; y + h <= p.rows; y++) for (let x = 0; x + w <= p.cols; x++) if (fits(p, x, y, w, h)) return { x, y };
    return null;
  }
  function move(l, id, toPage, x, y) {
    const out = normalize(l);
    const from = where(out, id);
    let to = null;
    for (const s of out.spaces) for (const p of s.pages || []) if (p.id === toPage) to = p;
    if (!from || !to) return out;
    const t = from.page.tiles.find((v) => v.id === id);
    if (x === undefined) { const f = free(to, Math.min(t.w, to.cols), Math.min(t.h, to.rows)); if (!f) return out; ({ x, y } = f); }
    const w = Math.min(t.w, to.cols), h = Math.min(t.h, to.rows);
    const other = to.tiles.find((v) => v.id !== id && covers(v, x, y));
    if (other && other.w === t.w && other.h === t.h && other.x === x && other.y === y && from.page === to) {
      other.x = t.x; other.y = t.y; t.x = x; t.y = y;
      return out;
    }
    if (!fits(to, x, y, w, h, id)) return out;
    if (from.page !== to) { from.page.tiles = from.page.tiles.filter((v) => v !== t); to.tiles.push(t); }
    Object.assign(t, { x, y, w, h });
    return out;
  }
  function resize(l, id, w, h) {
    const out = normalize(l);
)js"},
    {"deck-model", R"js(    const at = where(out, id);
    if (!at) return out;
    const t = at.page.tiles.find((v) => v.id === id);
    w = Math.max(1, Math.min(SPAN, w)); h = Math.max(1, Math.min(SPAN, h));
    if (fits(at.page, t.x, t.y, w, h, id)) Object.assign(t, { w, h });
    return out;
  }
  function symbolOf(a) {
    const w = a && a.what;
    switch (a && a.k) {
      case 'keys': return 'command';
      case 'text': return 'text';
      case 'macro': return 'macro';
      case 'media': return { playpause: 'play', next: 'next', prev: 'prev', stop: 'stop' }[w];
      case 'volume': return { up: 'volume', down: 'volumeDown', set: 'volume', mute: 'mute', unmute: 'volume', toggle: 'mute' }[w];
      case 'mic': return w === 'unmute' ? 'mic' : 'micOff';
      case 'output': return 'speaker';
      case 'input': return 'mic';
      case 'bt': return 'bluetooth';
      case 'bright': return w === 'down' ? 'sunDim' : 'sun';
      case 'slider': return { volume: 'volume', mic: 'mic', bright: 'sun', app: 'volume' }[w];
      case 'mix': return w === 'unmute' ? 'volume' : 'mute';
      case 'spotify': return { play: 'play', shuffle: 'switcher', repeat: 'macro' }[w] || 'play';
      case 'app': return 'app';
      case 'url': return 'globe';
      case 'open': return 'folder';
      case 'script': return 'terminal';
      case 'sys': return { lock: 'lock', sleep: 'sleep', screenoff: 'display', desktop: 'desktop', switcher: 'switcher', overview: 'windows', screenshot: 'camera', shotarea: 'crop', darkmode: 'moon', dnd: 'bellOff' }[w];
      case 'win': return { left: 'left', right: 'right', top: 'up', bottom: 'down', max: 'maximize', min: 'minimize', full: 'maximize', nextdisplay: 'display', close: 'none' }[w] || 'grid';
      case 'clip': return { copy: 'copy', cut: 'cut', paste: 'paste', send: 'send' }[w];
      case 'obs': return { record: 'record', pause: 'pause', stream: 'broadcast', replay: 'star', vcam: 'camera', scene: 'display', mute: 'mic' }[w];
      case 'widget': return { clock: 'clock', media: 'play', cpu: 'cpu', ram: 'memory', temp: 'thermo', mixer: 'sliders', agents: 'agent', quota: 'gauge', build: 'build' }[w];
      case 'nav': return { page: 'grid', space: 'windows', next: 'right', prev: 'left', nextspace: 'down', prevspace: 'up' }[w];
      default: return 'none';
    }
  }
  const iconOf = (t) => (t.icon || symbolOf(t.action) || 'none');
  const api = {
    KINDS, LOCAL, DEVICE, MEDIA, WHATS, MODS, COLORS, SYMBOLS, GRID, SPAN, ZONE_GRID,
    normalize, fit, starter, starterLayouts, look, LOOK, LOOKS, STYLES, template, TEMPLATES, pageFile, deckFile, fromFile, action, combo, codesOf, url, forDevice, fromDevice,
    space, pageOf, find, uses, widgets, repoOf, TOOLS, where, fits, free, move, resize, symbolOf, iconOf, newId,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeckModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
)js"},
    {"deck-icons", R"js('use strict';
(function (root) {
  const P = {
    play: 'M8 5.5v13l10.5-6.5z',
    pause: 'M8 5.5v13M16 5.5v13',
    next: 'M6 6l8.5 6L6 18zM18 6v12',
    prev: 'M18 6l-8.5 6L18 18zM6 6v12',
    stop: 'M7 7h10v10H7z',
    volume: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
    volumeDown: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6',
    mute: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5',
    mic: 'M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM6 11.5a6 6 0 0 0 12 0M12 17.5v3M9 20.5h6',
    micOff: 'M15 10V6.5a3 3 0 0 0-5.6-1.5M9 9v2.5a3 3 0 0 0 4.7 2.5M6 11.5a6 6 0 0 0 9.6 4.8M18 11.5a6 6 0 0 1-.5 2.3M12 17.5v3M9 20.5h6M4 4l16 16',
    speaker: 'M7 3.5h10a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM12 7.5h.01M12 11a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z',
    headphones: 'M4 15v-3a8 8 0 0 1 16 0v3M4 15h3v5H5a1 1 0 0 1-1-1zM20 15h-3v5h2a1 1 0 0 0 1-1z',
    bluetooth: 'M7 7.5l10 9-5 4.5v-18l5 4.5-10 9',
    sun: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
    sunDim: 'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM12 5h.01M12 19h.01M5 12h.01M19 12h.01M7 7h.01M17 17h.01M7 17h.01M17 7h.01',
    moon: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z',
    clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7v5l3.5 2',
    cpu: 'M7 7h10v10H7zM10 10h4v4h-4zM9.5 4v3M14.5 4v3M9.5 17v3M14.5 17v3M4 9.5h3M4 14.5h3M17 9.5h3M17 14.5h3',
    memory: 'M3.5 7.5h17v8h-17zM7 10.5v2M10.5 10.5v2M14 10.5v2M17.5 10.5v2M6 15.5v3M18 15.5v3',
    thermo: 'M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0zM12 9v7.5',
    lock: 'M6.5 10.5h11a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8.5 10.5v-3a3.5 3.5 0 0 1 7 0v3',
    record: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z',
    broadcast: 'M12 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9 9 0 0 0 0 13M18.5 5.5a9 9 0 0 1 0 13',
    sleep: 'M20 13.5A8 8 0 1 1 10.5 4a6.5 6.5 0 0 0 9.5 9.5zM15 4h4l-4 4h4',
    power: 'M12 3v8M6.8 6.5a7.5 7.5 0 1 0 10.4 0',
    desktop: 'M3.5 4.5h17a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1zM9 20.5h6M12 16.5v4',
    windows: 'M3.5 4.5h7v6h-7zM13.5 4.5h7v6h-7zM3.5 13.5h7v6h-7zM13.5 13.5h7v6h-7z',
    switcher: 'M4 7.5h13M13.5 4l3.5 3.5-3.5 3.5M20 16.5H7M10.5 13L7 16.5l3.5 3.5',
    camera: 'M4 7.5h3l1.5-2.5h7L17 7.5h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1zM12 10a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z',
    crop: 'M6.5 2.5v14a1 1 0 0 0 1 1h14M2.5 6.5h14a1 1 0 0 1 1 1v14',
    keyboard: 'M3.5 6.5h17a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8',
    command: 'M9 9h6v6H9zM9 9V6.5A2.5 2.5 0 1 0 6.5 9zM15 9V6.5A2.5 2.5 0 1 1 17.5 9zM9 15v2.5A2.5 2.5 0 1 1 6.5 15zM15 15v2.5a2.5 2.5 0 1 0 2.5-2.5z',
    text: 'M5 6.5V5h14v1.5M12 5v14M9.5 19h5',
    macro: 'M4 6.5h9M4 12h9M4 17.5h9M16 5l4 4-4 4',
    globe: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
    app: 'M5.5 3.5h13a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2zM8.5 12h7M12 8.5v7',
    folder: 'M3.5 6.5a1 1 0 0 1 1-1h5l2 2.5h8a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z',
    terminal: 'M3.5 4.5h17a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM7 9.5l3 2.5-3 2.5M12.5 15h4.5',
    copy: 'M9 8.5h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1zM16 8.5v-3a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3',
    cut: 'M6.5 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM17.5 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM8.5 15.5L18 4M15.5 15.5L6 4',
    paste: 'M9 4.5H6.5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-14a1 1 0 0 0-1-1H15M9 3.5h6v3H9zM9 12h6M9 15.5h4',
    send: 'M20.5 3.5l-17 7 7 3 3 7zM10.5 13.5l10-10',
    left: 'M19 12H5M11 6l-6 6 6 6',
    right: 'M5 12h14M13 6l6 6-6 6',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    maximize: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    minimize: 'M5 18.5h14',
    display: 'M3.5 4.5h17a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1zM8 20.5h8',
    grid: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
    star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z',
    bolt: 'M13 2.5L5 13.5h6l-1 8 8-11h-6z',
    bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0',
    bellOff: 'M8.5 5.6A6 6 0 0 1 18 11v4M6 11v5.5l-1.5 2H17M10 20.5a2 2 0 0 0 4 0M4 4l16 16',
    agent: 'M11 3.5l1.9 5.1 5.1 1.9-5.1 1.9L11 17.5l-1.9-5.1L4 10.5l5.1-1.9zM18 15l.8 2.2 2.2.8-2.2.8L18 21l-.8-2.2-2.2-.8 2.2-.8z',
    gauge: 'M4 17a8 8 0 1 1 16 0M12 17l4-5.5M3.5 20.5h17',
    build: 'M14 3.5l6.5 6.5-2.5 2.5L11.5 6zM12.8 7.3L3.9 16.2a1.5 1.5 0 0 0 0 2.1l1.8 1.8a1.5 1.5 0 0 0 2.1 0l8.9-8.9',
    sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
    search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5L20 20',
    none: 'M6.5 12h11',
  };
  const FILLED = new Set(['play', 'stop']);
  function svg(name, size = 24) {
    const d = P[name];
    if (!d) return null;
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', size);
    s.setAttribute('height', size);
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', FILLED.has(name) ? 'currentColor' : 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.8');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    s.append(p);
    return s;
  }
  const api = { PATHS: P, svg, has: (n) => !!P[n] };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeckIcons = api;
})(typeof window !== 'undefined' ? window : globalThis);
)js"},
    {"search-index", R"js('use strict';
(function () {
const PAGES = {
  overview: { desk: 'overview', android: 'Overview', ios: 'overview' },
  connection: { desk: 'connection', android: 'Connection', ios: 'connection' },
  calls: { desk: 'calls', android: 'Calls' },
  messages: { desk: 'messages', android: 'Messages', ios: 'messages' },
  photos: { desk: 'media', android: 'Photos', ios: 'photos' },
  phonefiles: { desk: 'pfiles', android: 'FileAccess' },
  mount: { desk: 'mount' },
  mirror: { desk: 'mirror', android: 'Screen', ios: 'share' }, // the phone's screen on the computer
  phoneapps: { desk: 'papps' },
  viewpc: { android: 'Screen', ios: 'receive' }, // the computer's screen on the phone
  sharescreen: { mac: 'share', win: 'pc-mac' }, // this computer's screen on the other one
  receivescreen: { mac: 'receive', win: 'mac-pc' },
  apps: { desk: 'apps' },
  cursor: { desk: 'cursor', android: 'Cursor', ios: 'remote' },
  keyboard: { desk: 'keyboard', android: 'Keyboard', ios: 'remote' },
  remote: { desk: 'remote', android: 'Remote', ios: 'remote' },
  deck: { desk: 'deck', android: 'Deck', ios: 'deck' },
  clipboard: { desk: 'clipboard', android: 'Clipboard', ios: 'clipboard' },
  notifications: { desk: 'notifications', android: 'Notifications', ios: 'notifications' },
  activity: { desk: 'activity', android: 'Activity', ios: 'activity' }, // every app (Android ActivityPage.kt, iPhone ActivityView.swift)
  files: { desk: 'files', android: 'Files', ios: 'files' },
  drop: { desk: 'drop', android: 'Drop', ios: 'drop' },
  rezume: { desk: 'rezume', android: 'Rezume' },
  audio: { desk: 'audio', android: 'Sound', ios: 'audio' },
  camera: { desk: 'camera', android: 'Camera', ios: 'camera' },
  nowplaying: { android: 'Media', ios: 'media' },
  terminal: { desk: 'terminal', android: 'Terminal', ios: 'terminal' },
  multi: { desk: 'multi' },
  fullkvm: { win: 'fullkvm' }, // Windows and Linux (the Full KVM build)
  meshmgr: { desk: 'meshmgr' },
  web: { desk: 'web' },
  airplay: { desk: 'airplay', ios: 'airplay' },
  shortcuts: { ios: 'shortcuts' },
  general: { desk: 'general', android: 'General', ios: 'general' },
  about: { desk: 'about', android: 'About', ios: 'about' },
};
const ENTRIES = [
  { t: 'Play the computer’s sound on the phone', page: 'audio', dir: 'c2p', k: 'share pc audio to phone, computer sound on phone, listen to laptop on mobile, speaker, music, stream audio, headphones' },
  { t: 'Play the phone’s sound on the computer', page: 'audio', dir: 'p2c', k: 'phone audio on pc, mobile sound on computer, share phone audio, music from phone, speakers' },
  { t: 'Hear one computer on the other', page: 'audio', on: 'desk', k: 'share audio, computer sound, other computer, pc to mac, mac to pc' },
  { t: 'Several speakers at once', page: 'audio', on: 'desk', k: 'play on multiple speakers, two headphones, bluetooth and tv, multi output, party, mixer' },
  { t: 'Use the phone as a microphone', page: 'audio', dir: 'p2c', k: 'phone mic on pc, share mic, microphone, voice, talk, call' },
  { t: 'Switch the computer’s sound output', page: 'deck', k: 'audio output, speakers, headphones, change output, default device' },
  { t: 'See the phone’s screen on the computer', page: 'mirror', dir: 'p2c', k: 'mirror phone, phone screen on pc, cast phone, share phone screen, scrcpy, control phone' },
  { t: 'Open phone apps on the computer', page: 'phoneapps', dir: 'p2c', k: 'phone apps on pc, android apps, run app, window' },
  { t: 'Open the computer’s apps on the phone', page: 'phoneapps', on: 'desk', k: 'share apps, computer apps on phone, pc apps on ipad, windows apps, hide apps, choose apps' },
  { t: 'See the computer’s screen on the phone', page: 'viewpc', dir: 'c2p', k: 'view pc, remote desktop, computer screen on phone, control computer, vnc, share screen' },
  { t: 'Use this computer as a second screen', page: 'sharescreen', on: 'desk', k: 'share screen, extend display, second monitor, extra display, see my screen on other computer' },
  { t: 'See the other computer’s screen here', page: 'receivescreen', on: 'desk', k: 'receive screen, view other computer, remote desktop, window' },
  { t: 'Apps from the other computer', page: 'apps', on: 'desk', k: 'open app, other computer apps, window, run app remotely' },
  { t: 'One mouse and keyboard for both computers', page: 'cursor', on: 'desk', k: 'share mouse, cursor, pointer, move between computers, edges, kvm, synergy, barrier' },
  { t: 'Cursor portals', page: 'cursor', on: 'desk', k: 'portal, edge, jump, teleport, monitor edge, display edge, cross to other computer, hold key' },
  { t: 'Type on the other computer', page: 'keyboard', k: 'keyboard, type, typing, keys, layout' },
  { t: 'Use the phone as a touchpad', page: 'remote', dir: 'p2c', k: 'phone as mouse, trackpad, touchpad, remote control, pointer, air mouse' },
  { t: 'Air mouse', page: 'remote', dir: 'p2c', k: 'gyro, point phone, motion, wave, laser, pointer' },
  { t: 'Present slides', page: 'remote', dir: 'p2c', k: 'presentation, slides, powerpoint, keynote, clicker, laser pointer, next slide' },
  { t: 'Gamepad', page: 'gamepad', dir: 'p2c', k: 'game controller, joystick, play games, xbox' },
  { t: 'Deck: buttons on the phone for the computer', page: 'deck', dir: 'p2c', k: 'stream deck, macro, shortcuts, buttons, tiles, launcher, hotkeys' },
  { t: 'Open the Deck', page: 'deck', on: 'android ios', k: 'deck full screen, stream deck, buttons' },
  { t: 'Snap windows from the phone', page: 'deck', dir: 'p2c', k: 'window layout, tile windows, arrange windows, split screen, snap' },
  { t: 'Shared clipboard', page: 'clipboard', k: 'copy paste, copy on phone paste on pc, universal clipboard, clipboard sync' },
  { t: 'Clipboard history', page: 'clipboard', k: 'copied before, recent copies, paste history, past clips' },
  { t: 'Keep history, encrypted', page: 'clipboard', k: 'save clipboard history, save notifications history, remember, keep, encrypted, restart' },
  { t: 'Phone notifications on the computer', page: 'notifications', dir: 'p2c', k: 'notifications on pc, alerts, mirror notifications, messages on computer' },
  { t: 'Phone battery alerts', page: 'notifications', on: 'desk', k: 'low battery, fully charged, charging, battery level' },
  { t: 'Computer notifications on the phone', page: 'notifications', dir: 'c2p', k: 'pc notifications on phone, alerts' },
  { t: 'Follow the phone’s Do Not Disturb', page: 'notifications', on: 'desk', k: 'dnd, silent, quiet, focus, mute notifications, calls' },
  { t: 'Notification history', page: 'notifications', k: 'past notifications, missed, old alerts, history' },
  { t: 'Activity', page: 'activity', k: 'activity timeline, recent activity, what happened, newest first' },
  { t: 'Send files', page: 'files', k: 'send file, transfer, share file, airdrop, drag and drop, upload, photos to pc' },
  { t: 'Flick (file drags)', page: 'files', on: 'desk', k: 'flick, drag files to another computer, file drop animation, throw files, namedrop, ufo, rocket, black hole' },
  { t: 'Flick without a shared cursor', page: 'files', on: 'desk', k: 'flick, throw a file at the edge, drag without mouse sharing' },
  { t: 'Received files', page: 'files', k: 'downloads, where are files, received folder, save to' },
  { t: 'Message all your devices', page: 'drop', k: 'drop, chat, group chat, message, send text, send link, note to self, pictures, conversation, every device' },
  { t: 'Browse the phone’s storage', page: 'phonefiles', dir: 'p2c', k: 'phone files, file manager, storage, copy from phone, sd card' },
  { t: 'The phone as a drive', page: 'mount', dir: 'p2c', k: 'mount phone, finder, explorer, drive, disk' },
  { t: 'Phone photos on the computer', page: 'photos', dir: 'p2c', k: 'gallery, pictures, videos, copy photos' },
  { t: 'Use the phone as a webcam', page: 'camera', dir: 'p2c', k: 'phone camera on pc, webcam, video call, zoom, share camera, virtual camera' },
  { t: 'Scan document to PDF', page: 'camera', on: 'desk android', dir: 'p2c', k: 'scan document, document scanner, continuity camera, multi page pdf, phone camera scan, pages to pdf' },
  { t: 'Use the computer’s camera on the phone', page: 'camera', dir: 'c2p', k: 'pc camera on phone, webcam' },
  { t: 'Calls on the computer', page: 'calls', dir: 'p2c', k: 'answer calls on pc, phone calls, dial, ringing' },
  { t: 'Call sound through', page: 'calls', on: 'desk', k: 'call audio, call without bluetooth, hear call on pc, microphone, speakers, headset' },
  { t: 'Voice chats in apps and games', page: 'calls', on: 'desk', k: 'discord, whatsapp call, game chat, party chat, voice chat on pc' },
  { t: 'Back up contacts', page: 'calls', on: 'desk', k: 'contacts, vcard, vcf, address book, export contacts, backup' },
  { t: 'Back up texts and calls', page: 'messages', on: 'desk', k: 'export texts, sms backup, call history, save conversations' },
  { t: 'Text messages on the computer', page: 'messages', dir: 'p2c', k: 'sms, texts, whatsapp, chat, send message' },
  { t: 'What’s playing on the computer', page: 'nowplaying', dir: 'c2p', k: 'media controls, play pause, music, spotify, volume, next track' },
  { t: 'Pick up where you left off', page: 'rezume', k: 'rezume, continue, handoff, resume, tabs, documents' },
  { t: 'A shell on the other computer', page: 'terminal', on: 'desk', k: 'terminal, ssh, command line, shell, console' },
  { t: 'The computer’s terminal on the phone', page: 'terminal', on: 'android ios', dir: 'c2p', k: 'terminal, ssh, command line, shell, console, bash, powershell, termux, remote shell, run command' },
  { t: 'Several devices at once', page: 'multi', on: 'desk', k: 'multi device, mesh, three computers, many phones' },
  { t: 'TwinDesk Web for any browser', page: 'web', on: 'desk', k: 'iphone browser, ipad, web client, no app' },
  { t: 'AirPlay to this computer', page: 'airplay', k: 'airplay receiver, cast, smb, files app, iphone' },
  { t: 'Shortcuts on Home', page: 'overview', k: 'quick actions, tiles, home buttons, add shortcut, rows' },
  { t: 'Shortcuts app actions', page: 'shortcuts', on: 'ios', k: 'siri, automation, shortcuts app' },
  { t: 'Pair a device', page: 'connection', k: 'pair, connect, add phone, add computer, qr code, link, setup' },
  { t: 'Connect over Bluetooth or Wi-Fi Direct', page: 'connection', k: 'no wifi, offline, bluetooth, wifi direct, hotspot, cable, usb' },
  { t: 'Wake the other computer', page: 'overview', k: 'wake on lan, turn on, sleep, power' },
  { t: 'Ring the phone', page: 'overview', on: 'desk', k: 'find my phone, lost phone, ring, locate' },
  { t: 'Lock or sleep the computer', page: 'overview', k: 'lock screen, sleep, shut down, restart, power' },
  { t: 'Biometric unlock', page: 'general', on: 'android ios', k: 'unlock computer with fingerprint, face id, touch id, unlock pc from phone, lock screen, login' },
  { t: 'Biometric unlock', page: 'fullkvm', on: 'desk', k: 'unlock this computer with phone, fingerprint, face id, windows hello, touch id, lock screen, login, allow phones, allow computers' },
  { t: 'Unlock this phone from a computer', page: 'general', on: 'android', k: 'touch id, windows hello, fingerprint, pin, password, pattern, app lock, lock screen' },
  { t: 'Unlock with a fingerprint', page: 'mirror', on: 'mac windows', k: 'unlock phone, touch id, windows hello, phone pin, pattern, lock screen, app lock' },
  { t: 'Unlock other computers', page: 'overview', on: 'desk', k: 'unlock pc with touch id, windows hello, unlock other computer, lock screen' },
  { t: 'Mesh managers', page: 'multi', on: 'desk', k: 'mesh manager, admin, permissions, who manages, manage computers, unlock permission' },
  { t: 'Mesh manager', page: 'meshmgr', on: 'desk', k: 'manage the mesh, wake, lock, restart, shut down other computers, pairings' },
  { t: 'Language', page: 'general', sec: 'Language', k: 'language, translate, english, russian, turkish, chinese, portuguese' },
  { t: 'Dark mode', page: 'general', sec: 'Appearance', k: 'theme, appearance, light, dark, look' },
  { t: 'Accent colour', page: 'general', sec: 'Appearance', k: 'color, accent, tint, look, appearance' },
  { t: 'Style', page: 'general', sec: 'Appearance', on: 'desk', k: 'aether, simple look, theme, glass, transparency, blur, appearance' },
  { t: 'New badges', page: 'general', sec: 'Appearance', on: 'desk', k: 'new pill, badge, hide new, highlights' },
  { t: 'Update reminders', page: 'general', sec: 'Appearance', on: 'desk', k: 'updates, notification, banner, pop-up, stop asking, reminder' },
  { t: 'Arrange the pages', page: 'general', sec: 'Appearance', k: 'sidebar order, bottom bar, reorder, customize tabs, arrange, move tabs' },
  { t: 'Modules: turn pages off', page: 'general', sec: 'Plugins & Modules', k: 'modules, hide pages, disable features, lighter' },
  { t: 'Plugins & Modules', page: 'general', sec: 'Plugins & Modules', on: 'desk', k: 'plugins, plugin store, add-ons, uninstall a feature, install' },
  { t: 'Tour of TwinDesk', page: 'general', sec: 'Tutorial', on: 'desk', k: 'tutorial, tour, guide, help, getting started, introduction, how to use, what is new, whats new, new features, changelog' },
  { t: 'Open at login', page: 'general', sec: 'Startup', on: 'desk', k: 'startup, launch at login, autostart, boot' },
  { t: 'Lock Mac when the phone disconnects', page: 'general', sec: 'Security', on: 'mac', k: 'proximity lock, auto lock, walk away, security, paired phone' },
  { t: 'Lock this computer when the phone disconnects', page: 'general', sec: 'Security', on: 'windows linux', k: 'proximity lock, auto lock, walk away, security, paired phone' },
  { t: 'Lock when the phone moves away', page: 'general', sec: 'Security', on: 'desk', k: 'proximity lock, auto lock, walk away, near, bluetooth signal, security' },
  { t: 'Desk clock', page: 'deck', on: 'android', k: 'bedside clock, stand, dock, tasks, to-do list, reminder, always on clock, night clock' },
  { t: 'Run in the background', page: 'general', on: 'android', k: 'background, battery, stay connected, keep running' },
  { t: 'Battery and performance', page: 'general', sec: 'Connections', k: 'battery saver, power, prioritize performance, ping, idle' },
  { t: 'Permissions', page: 'general', sec: 'Permissions', k: 'allow, access, privacy, accessibility, screen recording, permission' },
  { t: 'Device name', page: 'general', sec: 'This computer', k: 'rename, name, computer name, phone name' },
  { t: 'Software update', page: 'about', k: 'update, new version, upgrade, release, download' },
  { t: 'Help and feedback', page: 'about', k: 'report bug, support, github, issue, contact, version' },
];
const SYN = {
  pc: 'computer', laptop: 'computer', desktop: 'computer', mac: 'computer', macbook: 'computer', linux: 'computer', computers: 'computer',
  mobile: 'phone', android: 'phone', iphone: 'phone', cell: 'phone', smartphone: 'phone', tablet: 'phone', ipad: 'phone', phones: 'phone',
)js"},
    {"search-index", R"js(  sound: 'audio', music: 'audio', speaker: 'audio', speakers: 'audio', volume: 'audio', hear: 'audio', listen: 'audio',
  mic: 'microphone', microphones: 'microphone',
  cam: 'camera', webcam: 'camera',
  display: 'screen', monitor: 'screen', screens: 'screen',
  mirror: 'mirror', mirroring: 'mirror', cast: 'mirror', casting: 'mirror',
  send: 'share', sharing: 'share', stream: 'share', streaming: 'share', transfer: 'share', sync: 'share', shared: 'share',
  copy: 'clipboard', paste: 'clipboard', copied: 'clipboard', clip: 'clipboard', clips: 'clipboard',
  notification: 'notifications', notif: 'notifications', notifs: 'notifications', alert: 'notifications', alerts: 'notifications',
  file: 'files', document: 'files', documents: 'files', folder: 'files',
  mouse: 'pointer', cursor: 'pointer', trackpad: 'pointer', touchpad: 'pointer',
  sms: 'messages', text: 'messages', texts: 'messages', message: 'messages',
  photo: 'photos', picture: 'photos', pictures: 'photos', image: 'photos', images: 'photos', gallery: 'photos',
  colour: 'color', theme: 'look', appearance: 'look',
  settings: 'setting', options: 'setting', preferences: 'setting',
};
const STOP = new Set('the a an to on onto my this that of for from in into with and or how i me do can want is it its use using make set turn get my your here there what where which be at as by'.split(' '));
const TO = new Set(['to', 'on', 'onto', 'into', 'at']);
const DEV = { computer: 'c', phone: 'p' };
const LIGHT = new Set(['share', 'computer', 'phone', 'see', 'open', 'play', 'other']);
function tokens(s, keepStop = false) {
  const out = [];
  for (const raw of String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u)) {
    if (!raw) continue;
    if (!keepStop && STOP.has(raw)) continue;
    let w = SYN[raw] || raw;
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
    out.push({ raw, w: SYN[w] || w });
  }
  return out;
}
const words = (s, keepStop = false) => tokens(s, keepStop).map((x) => x.w);
function direction(q) {
  const ws = words(q, true);
  const devs = [];
  ws.forEach((w, i) => { if (DEV[w]) devs.push({ d: DEV[w], to: i > 0 && TO.has(ws[i - 1]) }); });
  if (!devs.length) return '';
  if (devs.length === 1) return devs[0].to ? (devs[0].d === 'p' ? 'c2p' : 'p2c') : (devs[0].d === 'p' ? 'p2c' : 'c2p');
  const a = devs[0].d, b = devs.find((x) => x.d !== a);
  if (!b) return '';
  const dest = devs.find((x) => x.to && devs.some((y) => y.d !== x.d));
  if (dest) return dest.d === 'p' ? 'c2p' : 'p2c';
  return a === 'c' ? 'c2p' : 'p2c';
}
function match(q, entries, title = (e) => e.t) {
  const qt = tokens(q).filter((x, i, a) => a.findIndex((y) => y.w === x.w) === i);
  const qs = qt.map((x) => x.w);
  if (!qs.length) return [];
  const dir = direction(q);
  const out = [];
  entries.forEach((e, i) => {
    const tk = [...tokens(e.t), ...tokens(e.k), ...tokens(title(e)), ...tokens(e.pageTitle || '')];
    const bag = new Set(tk.map((x) => x.w));
    const all = [...bag, ...tk.map((x) => x.raw)];
    let s = 0;
    let most = 0;
    for (const { w, raw } of qt) {
      const wt = LIGHT.has(w) ? 0.4 : 1;
      most += wt;
      if (bag.has(w)) s += wt;
      else if (raw.length >= 2 && all.some((x) => x.startsWith(raw) || x.startsWith(w))) s += 0.7 * wt;
      else if (w.length >= 4 && all.some((x) => x.length >= 4 && w.startsWith(x))) s += 0.5 * wt;
    }
    let score = s / most;
    if (score < (qs.length >= 3 ? 0.6 : 0.5)) return;
    if (dir && e.dir) score += e.dir === dir ? 0.3 : -0.3;
    if (words(title(e)).join(' ').startsWith(qs.join(' '))) score += 0.2;
    out.push({ e, score, i });
  });
  return out.sort((a, b) => b.score - a.score || a.i - b.i).map((x) => x.e);
}
function forApp(app) {
  const desk = ['mac', 'windows', 'linux'].includes(app);
  return ENTRIES.flatMap((e) => {
    const on = e.on && e.on.split(' ');
    if (on && !on.includes(app) && !(desk && on.includes('desk'))) return [];
    const p = PAGES[e.page] || {};
    const id = desk ? (app === 'mac' ? p.mac : p.win) || p.desk : p[app];
    return id ? [{ ...e, id }] : [];
  });
}
const API = { tokens, PAGES, ENTRIES, SYN, STOP: [...STOP], TO: [...TO], LIGHT: [...LIGHT], words, direction, match, forApp };
if (typeof module === 'object' && module.exports) module.exports = API;
else window.TDSearch = API;
})();
)js"},
    {"modules", R"js('use strict';
(function (root) {
  const WIN = (typeof process === 'object' && process.platform === 'win32') || (typeof navigator === 'object' && /Windows/.test(navigator.userAgent || ''));
  const LIST = [
    { id: 'home', label: 'Home', pages: ['home'] }, // off: TwinDesk opens to Connection (shared/ui/ui-home.js)
    { id: 'explore', label: 'Explore', pages: ['explore'] }, // off: no Explore page, card or preview (shared/ui/ui-explore.js)
    { id: 'share', label: 'Share screen', pages: ['share', 'pc-mac'] },
    { id: 'receive', label: 'Receive screen', pages: ['receive', 'mac-pc'] },
    { id: 'apps', label: 'Apps', pages: ['apps'] },
    { id: 'cursor', label: 'Cursor', pages: ['cursor'] },
    { id: 'keyboard', label: 'Keyboard', pages: ['keyboard'] },
    { id: 'remote', label: 'Remote', pages: ['remote', 'gamepad'] },
    { id: 'activity', label: 'Activity', pages: ['activity'] },
    { id: 'clipboard', label: 'Clipboard', pages: ['clipboard'] },
    { id: 'notifications', label: 'Notifications', pages: ['notifications'] },
    { id: 'files', label: 'Files', pages: ['files'] },
    { id: 'edgeflick', label: 'Flick (file drags)', pages: [], part: 'files' }, // off: no Flick tab, nothing drawn, files flicked here are refused (shared/flick-land.js)
    { id: 'fileshelf', label: 'File Shelf', pages: [], part: 'files' }, // off: no tab, no window, no tray item, the pointer isn't watched
    { id: 'mount', label: 'Mount', pages: ['mount'] },
    { id: 'audio', label: 'Audio', pages: ['audio'] },
    { id: 'camera', label: 'Camera', pages: ['camera'] },
    { id: 'controller', label: 'Controller', pages: ['controller'] },
    { id: 'rezume', label: 'ReZume', pages: ['rezume'] },
    { id: 'terminal', label: 'Terminal', pages: ['terminal'] },
    { id: 'calls', label: 'Calls', pages: ['calls', 'ios-calls'] },
    { id: 'messages', label: 'Messages', pages: ['messages', 'ios-messages'] },
    { id: 'media', label: 'Media', pages: ['media'] },
    { id: 'pfiles', label: 'Phone files', pages: ['pfiles'] },
    { id: 'papps', label: 'Phone apps', pages: ['papps', 'ios-papps'] },
    { id: 'mirror', label: 'Phone screen', pages: ['mirror', 'ios-mirror'] },
    { id: 'deck', label: 'Deck', pages: ['deck'] },
    { id: 'drop', label: 'Drop', pages: ['drop'] }, // off: no conversation with other devices (shared/drop-host.js isn't started)
    { id: 'debug', label: 'Debug', pages: ['debug'] }, // off: no Debug page (remote debugging of this device stays as set)
    { id: 'web', label: 'TwinDesk Web', pages: ['web', 'wd-overview', 'wd-drop'] },
    { id: 'airplay', label: 'AirPlay', pages: ['airplay'] },
    { id: 'iossign', label: 'TwinDesk iPhone', pages: ['iossign'] },
    { id: 'multi', label: 'Multi-device', pages: ['multi'] },
    { id: 'fullkvm', label: WIN ? 'Login & UAC' : 'Login & admin', pages: ['fullkvm'] }, // TwinDesk Professional, Windows and Linux (shared/ui/ui-fullkvm.js: Login & UAC and Biometric unlock); off: the app doesn't use the service either (shared/edition.js)
    { id: 'phoneunlock', label: 'Phone unlock', pages: ['biounlock'] }, // TwinDesk Professional: a phone's fingerprint or Face ID unlocks this computer (shared/ui/ui-fullkvm.js)
  ];
  const FIXED = ['general', 'about', 'connection', 'overview', 'android-overview', 'ios-overview', 'ancs-home', 'phone', 'setup'];
  const SCRIPTS = {
    'ui-display.js': ['share'], 'ui-share.js': ['share'], 'ui-fullkvm.js': ['fullkvm', 'phoneunlock'],
    'ui-display-pc.js': ['receive'], 'ui-receive.js': ['receive'],
    'kvm-geom.js': ['cursor'], 'kvm-map-ui.js': ['cursor'], 'cursor-portals.js': ['cursor'], 'ui-cursor-portals.js': ['cursor'], 'ui-cursor.js': ['cursor'], 'mesh-intro.js': ['cursor', 'multi'],
    'ui-keyboard.js': ['keyboard'], 'key-presets.js': ['keyboard'], 'ui-key-presets.js': ['keyboard'], 'ui-timeline.js': ['activity'], 'timeline.js': ['activity'], 'ui-clipboard.js': ['clipboard'], 'ui-notifs.js': ['notifications'],
    'ui-mic.js': ['audio'], 'ui-audio.js': ['audio'], 'ui-camera.js': ['camera'], 'ui-pads.js': ['controller'], 'ui-remote.js': ['remote'],
    'ui-terminal.js': ['terminal'], 'ui-files.js': ['files'], 'ui-drive.js': ['files'], 'ui-qrshare.js': ['files'], 'ui-flick.js': ['edgeflick'], 'ui-shelf.js': ['fileshelf'], 'ui-mount.js': ['mount'], 'ui-apps.js': ['apps'],
    'ui-mirror.js': ['mirror', 'papps'], 'ui-papps.js': ['papps'], 'ui-apps-share.js': ['papps'], 'ui-ios-screen.js': ['mirror'], 'ui-multi.js': ['multi'],
    'ui-calls.js': ['calls'], 'ui-messages.js': ['messages'], 'ui-media.js': ['media'], 'ui-pfiles.js': ['pfiles'],
    'ui-deck.js': ['deck'], 'deck-model.js': ['deck'], 'deck-catalog.js': ['deck'], 'deck-icons.js': ['deck', 'keyboard'],
    'ui-ios-sign.js': ['iossign'],
    'ui-drop.js': ['drop'], 'ui-debug.js': ['debug'],
  };
  const IDS = LIST.map((m) => m.id);
  const byPage = {};
  for (const m of LIST) for (const p of m.pages) byPage[p] = m.id;
  const ids = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => IDS.includes(x)))];
  const normalize = (v) => {
    const off = ids(v && v.off);
    const gone = ids(v && v.gone).filter((id) => off.includes(id));
    return { off, was: ids(v && v.was), ...(gone.length ? { gone } : {}) };
  };
  const isOn = (cfg, id) => !normalize(cfg).off.includes(id);
  const ofPage = (page) => byPage[page] || null;
  const pageOff = (off, page) => { const m = ofPage(page); return !!m && off.includes(m); };
  const scriptOn = (off, src) => {
    const base = String(src).split('/').pop();
    const of = SCRIPTS[base];
    return !of || of.some((m) => !off.includes(m));
  };
  const offQuery = (cfg) => normalize(cfg).off.join(',');
  function set(cfg, id, on, wasOn, gone) {
    const c = normalize(cfg);
    if (!IDS.includes(id)) return c;
    const others = (c.gone || []).filter((x) => x !== id);
    delete c.gone;
    if (!on && gone) others.push(id);
    if (others.length) c.gone = others;
    if (on) c.off = c.off.filter((x) => x !== id);
    else if (!c.off.includes(id) || wasOn) {
      c.off = [...new Set([...c.off, id])];
      c.was = wasOn ? [...new Set([...c.was, id])] : c.was.filter((x) => x !== id);
    }
    return c;
  }
  const restore = (cfg, offAtStart) => { const c = normalize(cfg); return c.was.filter((id) => !c.off.includes(id) && !offAtStart.includes(id)); };
  const restored = (cfg, id) => { const c = normalize(cfg); c.was = c.was.filter((x) => x !== id); return c; };
  function view(cfg, atStart) {
    const c = normalize(cfg);
    const a = ids(atStart);
    return { off: c.off, atStart: a, restart: c.off.length !== a.length || c.off.some((x) => !a.includes(x)), restore: restore(c, a), ...(c.gone ? { gone: c.gone } : {}) };
  }
  const api = { view, LIST, FIXED, IDS, SCRIPTS, normalize, isOn, ofPage, pageOff, scriptOn, offQuery, set, restore, restored };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TdModules = api;
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof window !== 'undefined' && window.TdModules) {
  (function () {
    const q = new URLSearchParams(location.search).get('off') || '';
    TdModules.keep = /\/mesh\/[^/]+\.html$/.test(location.pathname) ? ['multi'] : [];
    TdModules.off = TdModules.normalize({ off: q.split(',') }).off.filter((id) => !TdModules.keep.includes(id));
    TdModules.skipped = []; // modules whose pages or scripts this window has but didn't load
    if (typeof UI === 'undefined' || !UI.tab) return;
    const register = UI.tab;
    UI.tab = function (def) {
      if (def && TdModules.pageOff(TdModules.off, def.id)) { TdModules.skipped.push(TdModules.ofPage(def.id)); return undefined; }
      return register.apply(UI, arguments);
    };
  })();
}
)js"},
    {"screen-mesh", R"js('use strict';
const SIDES = ['left', 'right', 'top', 'bottom'];
const MODES = ['none', 'mirror', 'virtual', 'all'];
const MAX_DISPLAYS = 8;
const MAX_DEVICES = 10; // P.MAX_DEVICES: the targets a table can hold
const VIRTUAL_LIMIT = 1; // one virtual display adapter per computer for now
const POS_LIMIT = 32768;
const MIN_SIZE = 16;
const MAX_SIZE = 16384;
const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
function fromElectron(screen) {
  if (!screen || typeof screen.getAllDisplays !== 'function') return [];
  const primary = screen.getPrimaryDisplay ? screen.getPrimaryDisplay().id : null;
  return normalizeDisplays(screen.getAllDisplays().map((d) => ({
    id: String(d.id), name: d.label || String(d.id),
    x: Math.round(d.bounds.x), y: Math.round(d.bounds.y), w: Math.round(d.bounds.width), h: Math.round(d.bounds.height),
    scale: d.scaleFactor, primary: d.id === primary,
  })));
}
function normalizeDisplays(list) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(list)) return out;
  for (const d of list) {
    if (out.length >= MAX_DISPLAYS) break;
    if (!d || typeof d !== 'object') continue;
    const id = typeof d.id === 'string' ? d.id.slice(0, 64) : typeof d.id === 'number' ? String(d.id) : '';
    if (!id || seen.has(id)) continue;
    if (!isInt(d.x, -POS_LIMIT, POS_LIMIT) || !isInt(d.y, -POS_LIMIT, POS_LIMIT)) continue;
    if (!isInt(d.w, MIN_SIZE, MAX_SIZE) || !isInt(d.h, MIN_SIZE, MAX_SIZE)) continue;
    const scale = typeof d.scale === 'number' && d.scale > 0 && d.scale <= 4 ? d.scale : 1;
    seen.add(id);
    out.push({
      id,
      name: typeof d.name === 'string' ? d.name.slice(0, 80) : id,
      x: d.x,
      y: d.y,
      w: d.w,
      h: d.h,
      scale,
      primary: d.primary === true,
    });
  }
  if (out.length && !out.some((d) => d.primary)) {
    const origin = out.find((d) => d.x === 0 && d.y === 0);
    (origin || out[0]).primary = true;
  }
  return out;
}
function bounds(displays) {
  if (!displays.length) return null;
  const x0 = Math.min(...displays.map((d) => d.x));
  const y0 = Math.min(...displays.map((d) => d.y));
  const x1 = Math.max(...displays.map((d) => d.x + d.w));
  const y1 = Math.max(...displays.map((d) => d.y + d.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function arrange(displays, box) {
  const b = bounds(displays);
  if (!b) return [];
  const k = Math.min((box.w - 8) / b.w, (box.h - 8) / b.h);
  const offX = (box.w - b.w * k) / 2;
  const offY = (box.h - b.h * k) / 2;
  return displays.map((d) => ({
    id: d.id,
    x: Math.round(offX + (d.x - b.x) * k),
    y: Math.round(offY + (d.y - b.y) * k),
    w: Math.max(1, Math.round(d.w * k)),
    h: Math.max(1, Math.round(d.h * k)),
    primary: d.primary,
  }));
}
function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
function place(displays, anchorId, side, size) {
  const anchor = displays.find((d) => d.id === anchorId);
  if (!anchor || !SIDES.includes(side)) return null;
  if (!isInt(size && size.w, MIN_SIZE, MAX_SIZE) || !isInt(size && size.h, MIN_SIZE, MAX_SIZE)) return null;
  const { w, h } = size;
  let rect;
  if (side === 'left') rect = { x: anchor.x - w, y: anchor.y, w, h };
  else if (side === 'right') rect = { x: anchor.x + anchor.w, y: anchor.y, w, h };
  else if (side === 'top') rect = { x: anchor.x, y: anchor.y - h, w, h };
  else rect = { x: anchor.x, y: anchor.y + anchor.h, w, h };
  if (!isInt(rect.x, -POS_LIMIT, POS_LIMIT) || !isInt(rect.y, -POS_LIMIT, POS_LIMIT)) return null;
  return displays.some((d) => overlaps(rect, d)) ? null : rect;
}
function nudge(displays, anchorId, side, rect, offset) {
  if (!Number.isInteger(offset) || Math.abs(offset) > POS_LIMIT) return null;
  const moved = side === 'left' || side === 'right' ? { ...rect, y: rect.y + offset } : { ...rect, x: rect.x + offset };
  if (!isInt(moved.x, -POS_LIMIT, POS_LIMIT) || !isInt(moved.y, -POS_LIMIT, POS_LIMIT)) return null;
  const others = displays.filter((d) => d.id !== anchorId);
  return others.some((d) => overlaps(moved, d)) ? null : moved;
}
function validChoice(choice, displays, virtualCount) {
  if (!choice || typeof choice !== 'object' || !MODES.includes(choice.mode)) return { ok: false, error: 'mode' };
  if (choice.mode === 'none') return { ok: true, choice: { mode: 'none' } };
  if (choice.mode === 'all') return { ok: true, choice: { mode: 'all' } };
  if (choice.mode === 'mirror') {
    const d = displays.find((x) => x.id === choice.displayId);
    return d ? { ok: true, choice: { mode: 'mirror', displayId: d.id } } : { ok: false, error: 'display' };
  }
  if (virtualCount >= VIRTUAL_LIMIT) return { ok: false, error: 'virtual-limit' };
  if (!isInt(choice.size && choice.size.w, MIN_SIZE, MAX_SIZE) || !isInt(choice.size && choice.size.h, MIN_SIZE, MAX_SIZE)) {
    return { ok: false, error: 'size' };
  }
  return { ok: true, choice: { mode: 'virtual', size: { w: choice.size.w, h: choice.size.h } } };
}
function prune(table, knownIds, displays) {
  const known = new Set(knownIds);
  const out = {};
  let virtuals = 0;
  for (const id of Object.keys(table || {}).sort()) {
    if (!known.has(id) || Object.keys(out).length >= MAX_DEVICES) continue;
    const r = validChoice(table[id], displays, virtuals);
    if (!r.ok) continue;
    if (r.choice.mode === 'virtual') virtuals += 1;
    out[id] = r.choice;
  }
  return out;
}
function setChoice(table, deviceId, choice, knownIds, displays) {
  if (!knownIds.includes(deviceId)) return { ok: false, table: prune(table, knownIds, displays), error: 'device' };
  const rest = { ...(table || {}) };
  delete rest[deviceId];
  const others = prune(rest, knownIds, displays);
  const virtuals = Object.values(others).filter((c) => c.mode === 'virtual').length;
  const r = validChoice(choice, displays, virtuals);
  if (!r.ok) return { ok: false, table: prune(table, knownIds, displays), error: r.error };
  if (r.choice.mode === 'none') return { ok: true, table: others };
  if (Object.keys(others).length >= MAX_DEVICES) return { ok: false, table: others, error: 'full' };
  return { ok: true, table: { ...others, [deviceId]: r.choice } };
}
function streams(table, knownIds, displays) {
  const t = prune(table, knownIds, displays);
  return Object.keys(t).sort().map((deviceId) => ({ deviceId, ...t[deviceId] }));
}
function phoneDisplays(info) {
  const d = info && info.display;
  if (!d || !Number.isInteger(d.w) || !Number.isInteger(d.h) || d.w <= 0 || d.h <= 0) return [];
  const dpi = Number.isInteger(d.dpi) && d.dpi >= 80 && d.dpi <= 1000 ? d.dpi : 160;
  const w = Math.round(d.w * 160 / dpi), h = Math.round(d.h * 160 / dpi);
  return normalizeDisplays([{ id: 'screen', x: 0, y: 0, w, h }]);
}
module.exports = { phoneDisplays,
  SIDES, MODES, MAX_DISPLAYS, MAX_DEVICES, VIRTUAL_LIMIT,
  normalizeDisplays, fromElectron, bounds, arrange, overlaps, place, nudge, validChoice, prune, setChoice, streams,
};
)js"},
    {"navlayout", R"js('use strict';
(function (root) {
  const SPACE = '|', RULE = '||';
  const isMark = (x) => x === SPACE || x === RULE;
  const ICONS = ['folder', 'apps', 'deck', 'explore', 'overview', 'display', 'phone', 'multi', 'link', 'globe', 'cursor', 'keyboard', 'remote',
    'message', 'call', 'bell', 'photo', 'camera', 'audio', 'files', 'doc', 'clipboard', 'activity', 'terminal', 'rezume', 'pin', 'general'];
  const PAGE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/i; // a plugin's page: p-<plugin>-<id> (shared/plugin-model.js), up to 63
  const OWN_ID = /^x-[a-z0-9]{1,16}$/;
  const isPageId = (x) => typeof x === 'string' && PAGE_ID.test(x) && !OWN_ID.test(x);
  const newId = () => 'x-' + Math.random().toString(36).slice(2, 10).padEnd(4, '0');
  const cleanName = (s, kind) => String(s == null ? '' : s).replace(/[{}\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || (kind === 'page' ? 'Page' : 'Group');
  function cleanItems(v) {
    const out = [];
    const seen = new Set();
    const once = (id) => isPageId(id) && !seen.has(id) && !!seen.add(id);
    for (const x of (Array.isArray(v) ? v : []).slice(0, 300)) {
      if (isMark(x)) {
        if (!out.length) continue;
        if (isMark(out[out.length - 1])) { if (x === RULE) out[out.length - 1] = RULE; } else out.push(x);
      } else if (typeof x === 'string') { if (once(x)) out.push(x); } else if (x && typeof x === 'object' && OWN_ID.test(x.id) && !seen.has(x.id)) {
        seen.add(x.id);
        const k = x.k === 'page' ? 'page' : 'group';
        out.push({ k, id: x.id, name: cleanName(x.name, k), icon: ICONS.includes(x.icon) ? x.icon : 'folder', view: x.view === 'list' ? 'list' : 'grid',
          items: (Array.isArray(x.items) ? x.items : []).slice(0, 100).filter(once) });
      }
    }
    while (out.length && isMark(out[out.length - 1])) out.pop();
    return out;
  }
  const flat = (items) => items.flatMap((x) => (isMark(x) ? [] : typeof x === 'string' ? [x] : [x.id, ...x.items]));
  function place(saved, ids) {
    const items = cleanItems(cleanItems(saved).map((x) => (typeof x === 'string' ? x : { ...x, items: x.items.filter((i) => ids.includes(i)) }))
      .filter((x) => typeof x !== 'string' || isMark(x) || ids.includes(x)));
    ids.forEach((id, i) => {
      if (flat(items).includes(id)) return;
      const before = ids[i - 1];
      const at = items.findIndex((x) => x === before || (x.items && x.items.includes(before)));
      items.splice(at + 1, 0, id);
    });
    return items;
  }
  const api = { SPACE, RULE, isMark, ICONS, newId, cleanItems, flat, place };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NavLayout = api;
})(typeof window !== 'undefined' ? window : globalThis);
)js"},
    {"mpris", R"js('use strict';
const { execFile } = require('child_process');
const run = (args, timeout = 3000) => new Promise((resolve) => {
  execFile('gdbus', args, { timeout }, (err, out) => resolve(err ? null : String(out || '')));
});
const call = (dest, method, ...args) => run(['call', '--session', '--dest', dest, '--object-path', '/org/mpris/MediaPlayer2', '--method', method, ...args]);
function unquote(s) {
  const q = s[0];
  return s.slice(1, -1).replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c)).replace(q === '"' ? /\\"/g : /\\'/g, q);
}
const STR = String.raw`('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")`;
function field(text, key) {
  const m = new RegExp(String.raw`'${key}': <(?:@?[a-z0-9]+ )?${STR}>`).exec(text);
  return m ? unquote(m[1]) : '';
}
function list(text, key) {
  const m = new RegExp(String.raw`'${key}': <(?:@as )?\[((?:[^\]'"]|${STR})*)\]>`).exec(text); // a ] inside a name isn't the end (#593)
  if (!m) return [];
  return (m[1].match(new RegExp(STR, 'g')) || []).map(unquote);
}
function num(text, key) {
  const m = new RegExp(String.raw`'${key}': <(?:@?[a-z0-9]+ )?(-?\d+)>`).exec(text);
  return m ? Number(m[1]) : null;
}
async function players() {
  const out = await run(['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.ListNames']);
  if (out === null) return null; // no gdbus or no session bus
  return (out.match(/'org\.mpris\.MediaPlayer2\.[^']+'/g) || []).map((s) => s.slice(1, -1));
}
const lastPlaying = new Map(); // bus name -> when it was last seen playing
async function read(name) {
  const out = await call(name, 'org.freedesktop.DBus.Properties.GetAll', 'org.mpris.MediaPlayer2.Player');
  if (!out) return null;
  const status = field(out, 'PlaybackStatus');
  const title = field(out, 'xesam:title');
  if (!title || !status || status === 'Stopped') return null;
  if (status === 'Playing') lastPlaying.set(name, Date.now());
  const pos = num(out, 'Position');
  const app = name.slice('org.mpris.MediaPlayer2.'.length).split('.')[0];
  return { name, app, title, artist: list(out, 'xesam:artist').join(', '), album: field(out, 'xesam:album'), playing: status === 'Playing', position: pos === null ? null : Math.floor(pos / 1e6), duration: Math.floor((num(out, 'mpris:length') || 0) / 1e6), artUrl: field(out, 'mpris:artUrl'), track: field(out, 'mpris:trackid') };
}
async function pick(prefer) {
  const names = await players();
  if (names === null) return undefined;
  const all = (await Promise.all(names.map(read))).filter(Boolean);
  if (!all.length) return null;
  const rank = (p) => (p.playing ? 2 : 0) + (prefer && prefer.test(p.app) ? 1 : 0);
  all.sort((a, b) => rank(b) - rank(a) || (lastPlaying.get(b.name) || 0) - (lastPlaying.get(a.name) || 0));
  return all[0];
}
async function now(prefer) {
  return pick(prefer);
}
async function act(cmd) {
  const method = { toggle: 'PlayPause', play: 'Play', pause: 'Pause', next: 'Next', previous: 'Previous' }[cmd];
  if (!method) return false;
  const p = await pick();
  if (!p) return false;
  return (await call(p.name, `org.mpris.MediaPlayer2.Player.${method}`)) !== null;
}
async function seek(sec) {
  const p = await pick();
  if (!p) return false;
  const to = Math.round(Math.max(0, Number(sec) || 0) * 1e6), M = 'org.mpris.MediaPlayer2.Player';
  if (/^\/[\w/]*$/.test(p.track) && await call(p.name, `${M}.SetPosition`, `objectpath '${p.track}'`, `int64 ${to}`) !== null) return true;
  return p.position !== null && await call(p.name, `${M}.Seek`, `int64 ${to - p.position * 1e6}`) !== null;
}
module.exports = { now, act, seek, players, _parse: { field, list, num } };
)js"},
    {"web/pcmedia", R"js('use strict';
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { EventEmitter } = require('events');
const NOWPLAYING = path.join(__dirname, '..', '..', 'mac-helper', '.build', 'release', 'libtwindesk-nowplaying.dylib');
const PERL_LOAD = 'require DynaLoader; DynaLoader::dl_load_file($ARGV[0], 0) or die DynaLoader::dl_error(); sleep 1 while 1';
const POLL_MS = 3000;
const FIRST_MS = 2000; // the stream's first line, when it's started for one question
const LINGER_MS = 1500; // and then it stays this long: a command gets through, and Pause follows the read
const str = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : '');
const MAC_SCRIPT = `
function run() {
  const se = Application('System Events');
  const out = [];
  for (const [name, id] of [['Music', 'com.apple.Music'], ['Spotify', 'com.spotify.client']]) {
    if (!se.processes.whose({ bundleIdentifier: id }).length) continue;
    try {
      const a = Application(id);
      const st = String(a.playerState());
      if (st === 'stopped') continue;
      const t = a.currentTrack;
      out.push({ app: name, title: String(t.name() || ''), artist: String(t.artist() || ''), album: String(t.album() || ''), playing: st === 'playing' });
    } catch (e) {}
  }
  out.sort((x, y) => Number(y.playing) - Number(x.playing));
  return JSON.stringify(out[0] || {});
}`;
function readMac() {
  return new Promise((resolve) => execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT], { timeout: 4000 }, (err, out) => resolve(err ? '{}' : out)));
}
function readLinux() {
  return require('../mpris.js').now().then((p) => {
    if (p === undefined) return readPlayerctl(); // no gdbus here
    return p ? JSON.stringify({ app: p.app, title: p.title, artist: p.artist, album: p.album, playing: p.playing }) : '{}';
  });
}
function readPlayerctl() {
  const fmt = '{{status}}\t{{playerName}}\t{{xesam:title}}\t{{xesam:artist}}\t{{xesam:album}}';
  return new Promise((resolve) => execFile('playerctl', ['metadata', '--format', fmt], { timeout: 3000 }, (err, out) => {
    if (err) return resolve('{}');
    const [status, app, title, artist, album] = String(out).trim().split('\t');
    if (!title || status === 'Stopped') return resolve('{}');
    resolve(JSON.stringify({ app, title, artist, album, playing: status === 'Playing' }));
  }));
}
let winHelper = null; // (cmd, args) → Promise, from windows/main.js
function readWin() {
  if (!winHelper) return Promise.resolve('{}');
  return winHelper('deckMedia', {}).then((r) => {
    const p = r && r.playing;
    if (!p || !p.title) return '{}';
    return JSON.stringify({ app: p.app || '', title: p.title, artist: p.artist || '', album: p.album || '', playing: p.state === 'playing' });
  }, () => '{}');
}
const READ = { darwin: readMac, linux: readLinux, win32: readWin };
const KEYS = { toggle: 'MediaPlayPause', play: 'MediaPlayPause', pause: 'MediaPlayPause', next: 'MediaTrackNext', previous: 'MediaTrackPrevious' };
class PcMedia extends EventEmitter {
  static useHelper(fn) { winHelper = typeof fn === 'function' ? fn : null; }
  static ask(cmd, args = {}) { return winHelper ? winHelper(cmd, args) : Promise.reject(new Error('no helper')); }
  constructor({ key, platform = process.platform } = {}) {
    super();
    this.key = key;
    this.read = READ[platform] || null;
    this.platform = platform;
    this.now = {};
    this.last = '{}';
    this.timer = null;
    this.busy = false;
    this.artUrl = '';
    this.proc = null; // macOS: the Now Playing stream (perl + the dylib), while active or asked a question
    this.held = 0; // questions that keep it running
    this.silent = false; // it gave no answer: commands don't wait for it
    this.streamOk = platform === 'darwin' && fs.existsSync(NOWPLAYING) && fs.existsSync('/usr/bin/perl');
  }
  active(on) {
    this.wanted = !!on; // not this.on: that's the emitter's
    if (this.streamOk) {
      if (on && !this.proc) this._stream();
      if (!on) this._stop();
      if (this.proc || !on) return;
    }
    if (!this.read || !!on === !!this.timer) return;
    if (!on) {
      clearInterval(this.timer);
      this.timer = null;
      return;
    }
    this.timer = setInterval(() => this.poll(), POLL_MS);
    this.timer.unref?.();
    this.poll();
  }
  _stop() {
    const p = this.proc;
    if (!p || this.wanted || this.held) return;
    this.proc = null;
    try { p.kill(); } catch (_) {}
  }
  async _withStream() {
    if (!this.streamOk) return false;
    if (!this.proc) this._stream();
    const p = this.proc;
    if (!p) return false;
    this.held += 1;
    let t;
    const ok = await Promise.race([p.first, new Promise((r) => { t = setTimeout(r, FIRST_MS, false); })]);
    clearTimeout(t);
    const done = () => { this.held -= 1; this._stop(); };
    this.silent = !ok;
    if (ok) setTimeout(done, LINGER_MS).unref?.();
    else done();
    return ok;
  }
  _stream() {
    let p;
    try { p = spawn('/usr/bin/perl', ['-e', PERL_LOAD, NOWPLAYING], { stdio: ['pipe', 'pipe', 'ignore'] }); } catch (_) { this.streamOk = false; return; }
    this.proc = p;
    let buf = '';
    let got = false;
    let answer;
    p.first = new Promise((r) => { answer = r; });
    p.waiting = true;
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m = {};
        try { m = JSON.parse(line) || {}; } catch (_) { continue; }
        if (m.error) continue;
        if ('position' in m && !m.title) { const f = this.asked; this.asked = null; if (f) f(m); continue; } // position()'s answer
        got = true;
        this._set(m, typeof m.art === 'string' && m.art.startsWith('data:image/') && m.art.length < 400000 ? m.art : '');
        p.waiting = false;
        this.silent = false;
        answer(true);
      }
      if (buf.length > 1000000) buf = '';
    });
    p.stdin.on('error', () => {});
    p.on('exit', () => {
      answer(false);
      if (this.proc !== p) return; // stopped
      this.proc = null;
      if (!got) this.streamOk = false; // it never worked here: AppleScript from now on
      setTimeout(() => this.wanted && this.active(true), got ? 2000 : 0);
    });
  }
  _set(m, art) {
    const next = m.title ? { title: str(m.title), artist: str(m.artist), album: str(m.album), app: str(m.app, 100), playing: m.playing !== false && m.playing !== 0 } : {};
    const k = JSON.stringify(next);
    if (k === this.last && art === this.artUrl) return;
    this.last = k;
    this.now = next;
    this.artUrl = next.title ? art : '';
    this.emit('change');
  }
  art() {
    return this.artUrl;
  }
  async poll() {
    if (this.streamOk && await this._withStream()) return; // the stream keeps the state
    if (this.busy || !this.read) return;
    this.busy = true;
    let m = {};
    try { m = JSON.parse(String(await this.read()).trim() || '{}') || {}; } catch (_) { m = {}; }
    this.busy = false;
    this._set(m, '');
  }
  state() {
    return this.now;
  }
  position() {
    if (!this.proc || this.asked) return Promise.resolve(null);
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.asked = null; resolve(null); }, 700);
      this.asked = (m) => { clearTimeout(t); resolve(Number.isFinite(m.position) ? m : null); };
      try { this.proc.stdin.write('position\n'); } catch (_) { /* the time is up */ }
    });
  }
  seek(sec) {
    if (this.proc) try { this.proc.stdin.write(`seek ${Number(sec) || 0}\n`); } catch (_) { /* gone */ }
  }
  do(cmd) {
    const kept = this.wanted && this.proc && !this.proc.waiting;
    if (this.streamOk && !this.silent && !kept && (cmd === 'play' || cmd === 'pause')) {
      this._withStream().then((ok) => { if (!ok || this.now.title) this._send(cmd); }); // nothing there: nothing is started
      return;
    }
    this._send(cmd);
  }
  _send(cmd) {
    if (cmd === 'play' && this.now.playing === true) return;
    if (cmd === 'pause' && this.now.playing === false) return;
    if (this.proc && !(this.silent && this.proc.waiting)) { // one known to give no answer gets the key instead
      try { this.proc.stdin.write(`${cmd}\n`); } catch (_) {}
      return;
    }
    if (this.silent && this.now.title && (cmd === 'play' || cmd === 'pause')) this._set({ ...this.now, playing: cmd === 'play' }, this.artUrl);
    if (this.platform === 'linux') {
      const pc = { toggle: 'play-pause', play: 'play', pause: 'pause', next: 'next', previous: 'previous' }[cmd];
      require('../mpris.js').act(cmd).then((ok) => {
        if (!ok) execFile('playerctl', [pc], { timeout: 3000 }, (err) => { if (err && KEYS[cmd]) this.key(KEYS[cmd]); });
      });
    } else if (KEYS[cmd]) {
      this.key(KEYS[cmd]);
    }
    setTimeout(() => this.poll(), 600);
  }
}
module.exports = { PcMedia };
)js"},
};

} // namespace td::plug
