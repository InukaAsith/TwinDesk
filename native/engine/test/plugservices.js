// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin gets of TwinDesk (docs/plugins.md), ours against today's: one plugin that uses all of it, in each, on the same made-up app and
// through the same steps; what each answers, does to the app, sends and hears. `World.answer` is also what the app has to answer (plugapp.h).
// node plugservices.js <program> [win | linux | mac]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const shared = path.join(__dirname, '../../../shared');
const { PluginHost } = require(path.join(shared, 'plugin-host.js'));
const { PluginServices } = require(path.join(shared, 'plugin-services.js'));
const { PluginInput } = require(path.join(shared, 'plugin-input.js'));
const { T } = require(path.join(shared, 'protocol.js'));

const plain = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const wait = (ms) => new Promise((d) => setTimeout(d, ms));
const until = async (fn, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await fn()) return true; await wait(4); } return false; };
delete process.env.XDG_SESSION_ID;
process.env.XDG_SESSION_TYPE = 'x11';
delete process.env.WAYLAND_DISPLAY;

const PHONE = { id: 'phone1', name: 'Pixel', os: 'android', ble: true }, PC = { id: 'pc2', name: 'Desk', os: 'win', ble: false };
const ALL = ['actions', 'events', 'phone', 'control', 'confirm', 'shortcuts', 'window', 'phonewindow', 'screen', 'input', 'files', 'crossing', 'flick', 'peer', 'notify', 'computer', 'devices', 'clipboard'];
const EXTRA = `'use strict';
exports.activate = (ctx) => {
  require('./full.js').activate(ctx);
  const heard = [];
  ctx.handle('heard', () => heard.splice(0));
  for (const c of ['screen', 'input']) ctx[c].onAllowed((h) => heard.push([c, h]));
  ctx.handle('serve', () => ctx.stream((what) => what === 'song' ? { size: 5, type: 'audio/ogg', read: async (at, n) => Buffer.from('hello').subarray(at, at + n) } : what === 'odd' ? { size: 1, type: 'text/html', read() {} } : null));
  ctx.handle('command', () => ctx.shortcuts.command('open', () => heard.push(['command'])));
  let edge = null;
  ctx.handle('bar', (o) => { edge = ctx.window.open(o); for (const n of ['message', 'closed', 'blur', 'shown', 'hidden', 'drop']) edge.on(n, (x) => heard.push([n, x])); });
  ctx.handle('barDo', async ({ what, args }) => edge[what](...args));
  ctx.handle('shot', async (o) => { const p = await ctx.screen.capture(o); return { ...p, data: p.data.length }; });
  ctx.handle('crash', () => { process.exit(3); });
  ctx.handle('path', () => ctx.can('control'));
};`;

class World { // the made-up app
  constructor(system) {
    const did = this.did = [], note = (n) => (...a) => { did.push([n, ...plain(a)]); };
    this.system = system, this.idle = 20, this.lock = 'active', this.net = 'Home', this.answers = {}, this.up = [PHONE, PC], this.asking = false, this.front = false, this.rects = [], this.mode = 'home', this.confirms = 'deny';
    const helper = this.helper = Object.assign(new EventEmitter(), {
      request: async (cmd, a) => { did.push(['helper', cmd, plain(a)]); return { deckWinFront: { wid: 7 }, wfdSsid: { ssid: this.net }, deckMedia: { playing: { app: 'Spotify', title: 'Song', artist: 'Who', album: 'Rec', state: 'playing', position: 12.5, duration: 200, art: 'data:image/jpeg;base64,AA' } } }[cmd] || {}; },
      send: (cmd, a) => { did.push(['helper.send', cmd, plain(a)]); return true; },
    });
    const settings = this.settings = {
      kvm: { linked: true, mouse: true, speed: 1, pcSide: 'left', along: 40, crossAnim: true }, keys: { hotkey: 'AltRight' }, clipboard: { enabled: false, receive: false }, notifs: { receive: true }, audio: { phoneMedia: true, volume: 1 },
      hub: { calls: true, messages: false, media: true, files: true }, ui: { theme: 'system', style: 'glass', token: 'x' }, modules: { off: ['deck'] }, rezume: { on: true }, files: { shelf: true },
    };
    this.state = {
      peers: [{ id: 'pc2', name: 'Desk', os: 'win', connected: true, selected: false, role: 'guest', state: 'connected' }, { id: 'c', name: 'C', os: 'mac', connected: false, role: system === 'mac' ? 'host' : 'guest', state: 'stopped' }],
      paired: system === 'mac' ? [{ id: 'pc3', name: 'Old', os: 'win' }] : { macId: 'pc1', macName: 'Mac', os: 'mac', key: 'secret' }, guests: [{ id: 'pc4', name: 'Lap', os: 'win' }], found: [{ id: 'pc3' }, { id: 'pc1' }, { id: 'new', name: 'Stranger', os: 'win' }], guest: { hosts: [] },
      phone: { nearby: [{ id: 'phone1', name: 'Pixel', connected: true }, { id: 'phone2', name: 'Tab' }] }, clipboard: { history: [{ at: 5, dir: 'in', text: 'x'.repeat(900) }, { at: 4, dir: 'out', image: true }] },
      layout: { rev: 1, cells: { me: { x: 0, y: 0 }, pc2: { x: 1, y: 0 } }, map: { arranged: true, skip: true, world: { pc2: { x: 9, y: 0 } }, monitors: [{ dev: 'pc2', id: '1', x: 9, y: 0, w: 10, h: 10 }] } },
      sharing: { on: false }, displayMode: 'mirror', stream: { targets: [{ id: 'pc2', name: 'Desk', mode: 'default' }] }, pcScreen: { mode: 'off', targets: [{ id: 'pc2', name: 'Desk', mode: 'none' }] }, kvmState: { locked: false },
    };
    const acts = this.acts = {};
    for (const n of ['pauseSend', 'wakePeer', 'pair', 'setConsent', 'setTerminal', 'showFileShelf', 'connectAgain', 'connectGuest', 'connectPhone', 'pairWith', 'copyHistory', 'disconnect', 'disconnectPhone', 'setActivePeer', 'selectPeer', 'moveOnMap', 'resetMap', 'setMapSkip', 'openMonitor', 'remoteScreen', 'rezumeDo',
      'setPcScreen', 'setPcScreenMode', 'setSharing']) acts[n] = note(n);
    acts.launchApp = (...a) => { did.push(['launchApp', ...a]); return { fine: 1 }; };
    const set = (n, k) => { acts[n] = (v) => { did.push([n, plain(v)]); Object.assign(settings[k], v); }; };
    set('setKvm', 'kvm'), set('setClipboard', 'clipboard'), set('setLook', 'ui'), set('setKeys', 'keys');
    acts.hub = (a) => { did.push(['hub', plain(a)]); if (a.do === 'set') settings.hub[a.what] = a.on; };
    acts.setLayoutCell = (...a) => { did.push(['setLayoutCell', ...plain(a)]); this.state.layout.rev++; };
    acts.setPcScreenTarget = acts.setStreamTarget = (...a) => { did.push(['target', ...plain(a)]); return { ok: true }; };
    acts.getState = () => this.state;
    const D = (id) => ({ remote: { battery: 50, charging: true, qs: { torch: false, volume: 0.3 }, can: { ring: true, volume: true, lock: false }, volume: 0.4 }, do: (c) => { did.push(['tell', id, plain(c)]); return true; }, peek: () => {} });
    this.ctls = new Map([['phone1', D('phone1')], ['pc2', D('pc2')]]);
    const page = (id) => Object.assign(new EventEmitter(), { id, isDestroyed: () => false, isLoading: () => false, send: (ch, m) => did.push(['page.send', id, plain(m)]), executeJavaScriptInIsolatedWorld: async (w, [{ code, url }]) => { did.push(['page.run', id, w, code.split('\n').filter((l) => l.trim() && !/^\s*\/\//.test(l)).join('\n'), url || '']); }, insertCSS: async (c) => { did.push(['page.css', id, c]); return 'k1'; }, removeInsertedCSS: async (k) => { did.push(['page.uncss', id, k]); } });
    const view = (id, kind) => { const wc = page(id); return { id, kind, app: '', title: `W${id}`, size: { width: 400, height: 800 }, win: { isDestroyed: () => false, isFocused: () => true, webContents: wc } }; };
    this.views = Object.assign(new EventEmitter(), { views: new Map([[1, view(1, 'screen')], [2, view(2, 'sound')]]), activeApp: 'com.chat', openApp: note('openApp'), openScreen: note('openScreen'), _input: (v, m) => did.push(['input', v.id, plain(m)]) });
    this.view = view;
    this.unit = { id: 'phone1', phone: { info: { battery: 80, charging: false }, apps: [{ id: 'com.chat', name: 'Chat', icon: '' }] }, views: this.views };
    this.shortcuts = new Map();
    this.power = Object.assign(new EventEmitter(), { getSystemIdleTime: () => this.idle, getSystemIdleState: () => this.lock });
    this.ipc = new EventEmitter();
    this.displays = [{ id: 11, label: 'Left', bounds: { x: -1000, y: 0, width: 1000, height: 800 }, scaleFactor: 1 }, { id: 22, label: 'Main', bounds: { x: 0, y: 0, width: 1600, height: 900 }, scaleFactor: 2 }];
    const image = this.image = (w, h) => ({ isEmpty: () => !(w > 0), getSize: () => ({ width: w, height: h }), resize: (s) => image(s.width || Math.round(w * s.height / h), s.height || Math.max(1, Math.round((h * s.width) / w))), crop: (r) => image(r.width, r.height), toPNG: () => Buffer.alloc(Math.round(w * h / 4)), toJPEG: (q) => Buffer.alloc(Math.round((w * h * q) / 4000)) });
    const { screen } = this.electron = {
      screen: { getAllDisplays: () => this.displays, getPrimaryDisplay: () => this.displays[1], getDisplayNearestPoint: (p) => this.displays[p.x < 0 ? 0 : 1], getCursorScreenPoint: () => ({ x: 5, y: 6 }), screenToDipPoint: (p) => ({ x: p.x / 2, y: p.y / 2 }), dipToScreenPoint: (p) => ({ x: p.x * 2, y: p.y * 2 }) },
      powerMonitor: this.power, clipboard: { readText: async () => 'copied', writeText: (t) => did.push(['clip', t]) }, app: { isPackaged: true, getAppPath: () => '/app' }, ipcMain: this.ipc,
      globalShortcut: { isRegistered: (a) => this.shortcuts.has(a), register: (a, fn) => { if (a === 'Control+T') return false; this.shortcuts.set(a, fn); return true; }, unregister: (a) => this.shortcuts.delete(a) },
      nativeImage: { createFromPath: () => image(640, 480), createFromBuffer: () => image(2600, 900) }, desktopCapturer: { getSources: async () => [{ display_id: '22', thumbnail: image(3200, 1800) }, { display_id: '11', thumbnail: image(1000, 800) }] },
      systemPreferences: { getMediaAccessStatus: () => 'granted' }, ShareMenu: class { constructor(o) { this.o = o; } popup() { did.push(['share', plain(this.o.filePaths)]); } },
    };
    void screen;
    this.sys = {
      caps: () => ({ audio: true, mixer: true, bright: true, bt: true, windows: true }), wins: async () => ({ windows: [{ wid: 7, app: 'Editor', title: 'a.txt', x: 0, y: 0, w: 5, h: 6 }, { wid: 8, app: 'Browser', title: 'Home', x: 1, y: 2, w: 3, h: 4 }], minimized: [{ wid: 9, app: 'Mail' }], front: this.frontWin || 7 }),
      apps: async () => [{ id: 'x', name: 'X', icon: 'data:,' }], audio: async () => ({ volume: 0.5, muted: false, micVolume: 1, outputs: [{ id: 'a', name: 'Speakers', on: true }], inputs: [] }), displays: () => [{ id: '1', x: 0, y: 0, w: 1000, h: 800 }], perf: () => ({ cpu: 0.1, ram: 0.2 }),
      mix: async () => [{ name: 'Player', level: 1, muted: false, id: 9 }], state: async () => ({ dark: true }), bt: async () => ({ on: true, devices: [{ id: 'b', name: 'Buds', connected: false }] }), bright: async () => [{ id: 'm', name: 'Main', level: 0.7 }], desks: async () => ({ list: [], on: '' }),
      ...Object.fromEntries(['volume', 'setDefault', 'mixSet', 'winOp', 'frame', 'btRadio', 'btConnect', 'setBright', 'deskGo', 'deskMove', 'openApp', 'sys'].map((n) => [n, async (...a) => { did.push([`sys.${n}`, ...plain(a)]); }])),
    };
    this.discovery = Object.assign(new EventEmitter(), { near: [{ id: 'c' }], list: () => this.discovery.near });
    this.tx = Object.assign(new EventEmitter(), { live: new Map([['t1', {}]]), finished: [{ id: 'f1' }] });
    this.drop = new EventEmitter();
    this.kvm = Object.assign(new EventEmitter(), { home: note('home'), jumpTo: (id, to) => { did.push(['jump', id, plain(to)]); return true; }, _theirDisplays: () => [{ id: 'd1', name: 'Dell', x: 0, y: 0, w: 10, h: 20 }], portalView: () => ({ peers: [] }), partner: 'pc2', sub: false });
    Object.defineProperty(this.kvm, 'mode', { get: () => this.mode });
    const rest = (n, v) => ({ get: () => v, post: (x) => { did.push([`api.${n}`, plain(x)]); return { ok: true, body: { done: n } }; } });
    this.api = { layout: { get: () => ({ selfId: 'me', cells: [] }), post: async (v) => { did.push(['api.layout', plain(v)]); return { ok: true }; } }, control: { pair: rest('pair', { pc2: { files: { in: true } } }), audio: rest('audio', { volume: 1, peers: {} }), kvm: rest('kvm', { mode: 'home', partner: 'pc2' }) } };
    this.flick = { setScene: (id, s, drag) => did.push(['scene', plain(s), drag]), cant: () => (this.noFlick || ''), preview: (a, d) => { did.push(['flick', a, d]); return ''; } };
    this.notifs = { history: [{ id: 'n1', o: 'phone1', app: 'a', title: 'Hi', pic: 'data:image/png;base64,AAAA', actions: ['Ok'] }], act: (id, i) => { did.push(['act', id, i]); return true; }, dismiss: (id) => { did.push(['dismiss', id]); return true; }, _takes: () => true };
    this.plugins = { list: () => [{ id: 'p', name: 'P', on: true }], set: (id, on) => { did.push(['plugin', id, on]); return { ok: true }; } };
    this.deps = {
      settings, t: (s) => s, helper, discovery: this.discovery, actions: acts, state: () => this.state, notifs: this.notifs, hub: () => null, phoneCtx: (id) => ({ deviceId: id }), kvm: this.kvm, api: this.api, drop: this.drop,
      devctl: { byId: this.ctls, local: { _readBattery: async () => ({ battery: 41, charging: true }) } }, phones: { unit: (id) => (id === 'phone1' ? this.unit : undefined), get all() { return [w.unit]; } },
      files: { unit: (id) => ({ send: (p) => { did.push(['files', id, plain(p)]); return true; }, sendBatch: (p, k, b) => { did.push(['files', id, plain(p), b]); return true; } }), tx: this.tx }, goTab: note('tab'), shelf: note('shelf'), flick: this.flick, clipboard: () => this.electron.clipboard,
      mesh: { links: new Map([['c', { connect: () => did.push(['connect', 'c']) }]]) },
    };
    const w = this;
    this.windows = {
      asks: [], all: new Map(), confirm: async (id, name, { signal, ...o }) => { did.push(['confirm', plain(o)]); return this.confirms; }, displays: async () => [{ id: 1 }],
      open: (id, { signal, ...o }, call) => { did.push(['open', plain(o)]); this.said = (n, x) => { for (const f of this.fns[n]) call(f, x); }; this.fns = { message: [], closed: [], blur: [], shown: [], hidden: [], drop: [] }; const act = (n) => (x) => { did.push([`win.${n}`, plain(x)]); return n === 'send' || undefined; }; return { on: (n, f) => this.fns[n].push(f), send: act('send'), show: act('show'), hide: act('hide'), close: act('close'), place: act('place'), clickThrough: act('clickThrough') }; },
    };
  }

  // The questions of plugnode/host.inc.
  async answer(m) {
    const { do: what, t, q, now, ...a } = m, d = this.deps, el = this.electron, u = (id) => d.phones.unit(id);
    this.deck ||= new PluginServices({ system: this.system, deps: () => d, net: () => null, windows: () => null, log() {}, electron: el, deckSys: this.sys }).deck();
    const view = (v) => ({ id: v.id, kind: v.kind, app: v.app, title: v.title, size: v.size, focused: true }), D = { volume: (o) => [o], setDefault: (o) => [o.id, o.input], mixSet: (o) => [o], btRadio: (o) => [o.on], btConnect: (o) => [o.id, o.on], setBright: (o) => [o.id, o.level], frame: ({ wid, ...r }) => [wid, r], deskGo: (o) => [o.id], deskMove: (o) => [o.wid, o.id], winOp: (o) => [o.wid, o.op], openApp: (o) => [o.id], sys: (o) => [o.what] };
    const wc = (id) => this.views.views.get(id).win.webContents, win = { send: 'msg', place: 'p', clickThrough: 'on' };
    switch (what) {
      case 'has': return { actions: Object.keys(d.actions), helper: true, flash: false, layout: true };
      case 'settings': return this.settings[a.k];
      case 'state': return this.state[a.k];
      case 'screens': return this.displays.map((x) => ({ ...x, primary: x.id === 22 }));
      case 'pointer': return el.screen.getCursorScreenPoint();
      case 'dip': return a.to === 'dip' ? el.screen.screenToDipPoint(a.p) : el.screen.dipToScreenPoint(a.p);
      case 'idle': return { seconds: this.idle, ...(this.lock === 'unknown' ? {} : { locked: this.lock === 'locked' }) };
      case 'clipText': return 'copied';
      case 'clipPut': return void this.did.push(['clip', a.text]);
      case 'clipSecret': return false;
      case 'keyTaken': return this.shortcuts.has(a.a);
      case 'key': return a.on ? el.globalShortcut.register(a.a, () => this.host.do({ op: 'pressed', key: a.a })) : void el.globalShortcut.unregister(a.a);
      case 'share': return void this.did.push(['share', a.paths]);
      case 'pictureOf': return a.src.file ? [640, 480] : [2600, 900];
      case 'picture': { const [w, h] = a.steps.length ? (a.steps[a.steps.length - 1].size || a.steps[a.steps.length - 1].crop.slice(2)) : a.src.w ? [a.src.w, a.src.h] : a.src.file ? [640, 480] : a.src.shot === 1 ? [1000, 800] : a.src.shot === 0 ? [3200, 1800] : [2600, 900]; return (a.type === 'png' ? this.image(w, h).toPNG() : this.image(w, h).toJPEG(a.q)).toString('base64'); }
      case 'shots': return [{ display: '22', n: 0, w: 3200, h: 1800 }, { display: '11', n: 1, w: 1000, h: 800 }];
      case 'screenAllowed': return true;
      case 'helper': return this.helper.request(a.cmd, a.args);
      case 'helperSend': return void this.helper.send(a.cmd, a.args);
      case 'crossAnim': return void this.helper.send('crossAnim', { anim: a.anim });
      case 'action': return d.actions[a.n](...a.a);
      case 'phones': return d.phones.all.map((x) => x.id);
      case 'phoneInfo': return u(a.id) ? { info: u(a.id).phone.info, activeApp: u(a.id).views.activeApp, views: true } : null;
      case 'phoneApps': return u(a.id).phone.apps;
      case 'phoneWindows': return [...u(a.id).views.views.values()].map(view);
      case 'openApp': return void this.views.openApp(a.app, a.name);
      case 'openScreen': return void this.views.openScreen();
      case 'phoneInput': return void this.views._input({ id: a.win }, a.m);
      case 'pageLoading': return false;
      case 'pageSend': return void wc(a.win).send('', a.m);
      case 'pageRun': return wc(a.win).executeJavaScriptInIsolatedWorld(a.world, [{ code: a.code, url: a.url }]);
      case 'pageCss': return wc(a.win).insertCSS(a.css);
      case 'pageCssOff': return wc(a.win).removeInsertedCSS(a.key);
      case 'remote': return this.ctls.has(a.id) ? { remote: this.ctls.get(a.id).remote } : null;
      case 'tellDevice': return this.ctls.get(a.id).do(a.cmd);
      case 'kvm': return { mode: this.kvm.mode, partner: this.kvm.partner, sub: false };
      case 'kvmHome': return void this.kvm.home();
      case 'kvmTo': return this.kvm.jumpTo(a.id, a.to);
      case 'displaysOf': return this.kvm._theirDisplays();
      case 'portals': return this.kvm.portalView();
      case 'api': return (a.p === 'layout' ? this.api.layout : this.api.control[a.p]).get();
      case 'apiPost': return (a.p === 'layout' ? this.api.layout : this.api.control[a.p]).post(a.v);
      case 'sends': return { live: [...this.tx.live.keys()], last: this.tx.finished[0].id };
      case 'sendFiles': return a.batch === undefined ? d.files.unit(a.id).send(a.paths) : d.files.unit(a.id).sendBatch(a.paths, 'send', a.batch);
      case 'near': return this.discovery.list();
      case 'notifs': return this.notifs.history;
      case 'notifPicture': return this.notifs.history.find((x) => x.id === a.id).pic;
      case 'notifAct': return this.notifs.act(a.id, a.i);
      case 'notifDismiss': return this.notifs.dismiss(a.id);
      case 'takes': return true;
      case 'battery': return d.devctl.local._readBattery();
      case 'goTab': return void d.goTab(a.id);
      case 'shelf': { const { cmd, ...o } = a; return void d.shelf(o); }
      case 'scene': return void this.flick.setScene('full', a.scene, a.drag);
      case 'flickWhy': return this.flick.cant();
      case 'flickPreview': return this.flick.preview(a.arriving, a.drag);
      case 'hubPhone': return '';
      case 'asked': return undefined;
      case 'link': return d.mesh.links.has(a.id);
      case 'peek': return undefined;
      case 'connect': return void d.mesh.links.get(a.id).connect();
      case 'winOpen': { const { placed, floats, files, ...o } = a.o; this.did.push(['open', o]); this.said = (n, x) => this.host.event('win', [a.n, n, ...(x === undefined ? [] : [x])]); return ''; }
      case 'win': return void this.did.push([`win.${a.a}`, win[a.a] ? a[win[a.a]] : null]);
      case 'displays': return [{ id: 1 }];
      case 'confirm': this.did.push(['confirm', a.o]); return this.confirms;
      case 'unconfirm': return undefined;
      case 'deckCaps': return this.sys.caps();
      case 'deckDisplays': return this.sys.displays();
      case 'deckPerf': return this.sys.perf();
      case 'deckSys': return this.sys[a.what](...(a.args && D[a.what] ? D[a.what](a.args) : []));
      case 'deck': return this.deck.exec(a.a);
      case 'styles': return ['glass', 'simple'];
      case 'plugins': return this.plugins.list();
      case 'setPlugin': return this.plugins.set(a.id, a.on);
      case 'ask': this.did.push(['ask', a.cap, a.why, a.all]); return this.says || 'deny'; // the host's own question
      case 'asking': return this.asking;
      case 'ownFocused': return this.front;
      case 'ownPlaces': return this.rects;
      default: throw new Error(`no answer to ${what}`);
    }
  }
}

function put(root) {
  const dir = path.join(root, 'a/plugins/full'), from = path.join(shared, 'test/fixtures/plugins/full');
  fs.cpSync(from, dir, { recursive: true });
  fs.renameSync(path.join(dir, 'main.js'), path.join(dir, 'full.js'));
  fs.writeFileSync(path.join(dir, 'main.js'), EXTRA);
  const m = JSON.parse(fs.readFileSync(path.join(from, 'twindesk-plugin.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ ...m, needs: ALL, wants: [], contributes: { ...m.contributes, pages: [...m.contributes.pages, { id: 'undeclared', title: 'U' }] } }));
}

class Today {
  constructor(world, root) {
    this.w = world, this.sent = [], this.types = new Map(), this.fns = { welcome: [], closed: [] };
    const w = world, has = (id) => w.up.some((d) => d.id === id);
    const services = this.services = new PluginServices({ system: w.system, net: () => this.host.net, log() {}, electron: w.electron, windows: () => w.windows, plugins: () => w.plugins, deckSys: w.sys, deps: () => w.deps });
    services.made.input = new PluginInput(services, { own: { asking: () => w.asking, focused: () => w.front, places: () => w.rects } });
    const kept = { s: {}, g: {} };
    this.host = new PluginHost({ system: w.system, version: '3.5.2', dir: path.join(root, 'a/plugins'), dataDir: path.join(root, 'a/data'), log: (s) => { if (process.env.TD_LOG) console.error('today', s); },
      services: { v2: (c, h) => services.v2(c, h), stopped() {}, notify() {}, name: () => 'me', id: () => 'me', language: () => 'en', clipboard: { read: async () => 'copied', write() {} }, open: async () => '', ask: async (p, n, cap, q) => { w.did.push(['ask', cap, q.why, !!q.all]); return w.says || 'deny'; } },
      store: { settings: (p) => kept.s[p], saveSettings: (p, v) => { kept.s[p] = v; }, secret: () => '', saveSecret() {}, access: () => ({}), saveAccess() {}, grants: (p) => kept.g[p], saveGrants: (p, v) => { kept.g[p] = plain(v); } } });
    this.host.attach({ hub: { peers: () => w.up, bus: { connectedIds: () => w.up.map((d) => d.id), on: (t, fn) => { this.types.set(t, [...(this.types.get(t) || []), fn]); }, onPeer: (e, fn) => this.fns[e].push(fn),
      send: (to, m) => { if (!has(to)) return false; this.sent.push([to, plain(m)]); w.reply(to, m); return true; } } } });
  }

  async open() { const r = this.host.run('full'); assert.ok(r.ok, r.error); }
  call(f, args) { return this.host.callFrom('full', f, args).then((r) => (r.ok && r.value === null ? { ok: true } : r)); }
  async took() { return this.sent.splice(0); }
  async message(from, m) { for (const fn of this.types.get(m.t) || []) fn(plain(m), from); }
  async devices(l) { const was = this.w.up; this.w.up = l; for (const d of was) if (!l.includes(d)) for (const f of this.fns.closed) f(d.id); for (const d of l) if (!was.includes(d)) for (const f of this.fns.welcome) f(d.id); }
  async grant(cap, how) { return this.host.grant('full', cap, how); }
  async event(name, v) {
    const w = this.w;
    if (name === 'pageSaid') return void w.ipc.emit('phoneview:layer', { sender: w.views.views.get(v[0]).win.webContents }, v[1]);
    if (name === 'command') return void this.services.runCommand(v[0]);
    if (name === 'phoneWindowSize') return void w.views.emit('size', w.views.views.get(v[1].id));
    if (name === 'rezume') return void require(path.join(shared, 'rezume.js')).heard.emit('offer', v[0]);
    const [on, n] = { helper: [w.helper, 'event'], lock: [w.power, 'lock-screen'], unlock: [w.power, 'unlock-screen'], resume: [w.power, 'resume'], near: [w.discovery, 'change'], transfers: [w.tx, 'change'], batch: [w.drop, 'batch'], phoneWindows: [w.views, 'change'] }[name];
    on.emit(n, ...v);
  }
  listening() { return [...this.services.heard.keys()]; }
  async stop() { this.host.stop('full'); }
}

class Ours {
  constructor(world, program, root) {
    this.w = world, world.host = this, this.root = root, this.n = 0, this.waits = new Map(), this.watched = new Set(), this.ended = false;
    this.c = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.c.on('exit', (code) => { this.over = true; for (const f of this.waits.values()) f({ ended: code }); });
    readline.createInterface({ input: this.c.stdout }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.app) world.answer(m.app).then((v) => this.put({ op: 'answer', k: m.k, ok: true, v: v === undefined ? null : v }), (e) => { if (/no answer to|not a function|undefined/.test(e.message)) console.error(e); this.put({ op: 'answer', k: m.k, ok: false, v: e.message }); });
      else if (m.watch) { if (m.on) this.watched.add(m.watch); else this.watched.delete(m.watch); } else if (m.ended) this.ended = true;
      else { const f = this.waits.get(m.n); this.waits.delete(m.n); f(m.v); }
    });
  }

  put(m) { if (!this.over) this.c.stdin.write(JSON.stringify(m) + '\n'); }
  do(q) { return new Promise((d) => { this.waits.set(++this.n, d); this.put({ n: this.n, on: 'a', p: 'full', ...q }); }); }
  async open() { await this.do({ op: 'open', dir: this.root, app: this.w.system, actions: Object.keys(this.w.acts) }); await this.do({ op: 'devices', v: this.w.up }); assert.strictEqual(await this.do({ op: 'run' }), ''); }
  call(f, args) { return this.do({ op: 'call', f, args }).then((r) => (r.ok && r.value === null ? { ok: true } : r)); }
  async took() { const l = (await this.do({ op: 'sent' })).map((x) => x.slice(1)); return l; }
  async message(from, m) { await this.do({ op: 'raw', from, m }); }
  async devices(l) { this.w.up = l; await this.do({ op: 'devices', v: l }); }
  grant(cap, how) { return this.do({ op: 'grant', cap, how }); }
  event(name, v) { return this.do({ op: 'event', name, v }); }
  async stop() { await this.do({ op: 'stop' }); }
}

const system = process.argv[3] || 'win';
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugservices-'));
  const roots = ['today', 'ours'].map((x) => path.join(tmp, x));
  roots.forEach(put);
  const worlds = [new World(system), new World(system)];
  const today = new Today(worlds[0], roots[0]), ours = new Ours(worlds[1], process.argv[2], roots[1]);
  process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  setTimeout(() => { console.error('no end in 100 s'); ours.c.kill('SIGKILL'); process.exit(1); }, 100000).unref();
  worlds[0].reply = (to, m) => { const a = worlds[0].answers[m.t]; if (a) setImmediate(() => today.message(to, a(m))); };
  const both = (fn) => Promise.all([fn(today, worlds[0]), fn(ours, worlds[1])]);
  await both((x) => x.open());
  let steps = 0, bad = 0;
  // Times and made-up ids differ, and how long an answer took.
  const even = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v), (k, x) => (k === 'at' && x > 1e12 ? 1 : k === 'ts' ? 1 : k === 'id' && /^plugin-[0-9a-f-]{36}$/.test(x) ? 'made' : typeof x === 'string' && x.startsWith(roots[1]) ? x.replace(roots[1], roots[0]) : x));
  let t0 = Date.now();
  const same = (what, a, b) => { steps++; if (process.env.TD_SLOW && Date.now() - t0 > 300) console.error(`${Date.now() - t0} ms: ${what.slice(0, 120)}`); t0 = Date.now(); try { assert.deepStrictEqual(even(b), even(a)); } catch (e) { bad++; console.error(`${what}\n  today ${JSON.stringify(even(a)).slice(0, 700)}\n  ours  ${JSON.stringify(even(b)).slice(0, 700)}`); } };
  // ours answers what the phone is asked, as today's does
  let polling = true;
  const seen = [];
  const poll = (async () => { while (polling) { for (const [to, m] of await ours.took()) { seen.push([to, m]); const a = worlds[1].answers[m.t]; if (a) await ours.message(to, a(m)); } await wait(5); } })();
  const settle = async () => { await ours.call('path'); await ours.call('path'); await wait(12); await ours.call('path'); };
  const sort = (l) => even(l).map((x) => JSON.stringify(x)).sort();
  const after = async (what) => {
    await settle();
    // both have done the same at last: a slow one isn't a different one
    await until(() => worlds[0].did.length === worlds[1].did.length && today.sent.length === seen.length, 1000);
    same(`did, ${what}`, sort(worlds[0].did.splice(0)), sort(worlds[1].did.splice(0)));
    same(`sent, ${what}`, sort(today.sent.splice(0)), sort(seen.splice(0)));
  };
  const call = async (f, args) => { if (process.env.TD_SLOW > 1) console.error(f, JSON.stringify(args)); const [a, b] = await both((x) => x.call(f, args)), what = `${f} ${JSON.stringify(args) || ''}`; same(what, a, b); await after(what); return a.value; };
  const cap = (p, ...args) => call('cap', { path: p, args });
  const heard = async (what) => { await settle(); for (const f of ['got', 'heard']) { const read = async (x) => (await x.call(f)).value || []; await until(async () => { const [a, b] = await both((x) => (f === 'got' ? read(x) : [])); return a.length === b.length; }, 1000); const [a, b] = await both(read); same(`${f}, ${what}`, sort(a), sort(b)); } };
  const tell = async (name, ...v) => { await both((x) => x.event(name, v)); await heard(`${name} ${JSON.stringify(v).slice(0, 80)}`); await after(name); };
  const message = async (from, m) => { await both((x) => x.message(from, m)); await heard(m.t); await after(m.t); };
  const change = (fn) => both((x, w) => fn(w));

  await call('caps');
  // ---- actions ----
  await cap('actions.catalog'); await cap('actions.apps');
  for (const a of [{ id: 'volume.set', args: { level: 30 } }, { id: 'phone.torch', args: { on: true } }, { id: 'phone.notify', args: { title: 'A', text: 'B' } }, { id: 'nope' }, { id: 'phone.ring', device: 'other' }, { id: 'phone.sendclip' }, { id: 'phone.sendfile', args: { paths: ['/a/b'] } }, { k: 'macro', steps: [{ action: { id: 'phone.lock' } }] }]) await cap('actions.run', a);
  // ---- phone ----
  await cap('phone.devices'); await cap('phone.messages.threads');
  await change((w) => { w.answers[T.CALL_LOG] = (m) => ({ t: T.CALL_LOG, items: [{ n: m.n }] }); w.answers[T.MEDIA_LIST] = (m) => ({ t: T.MEDIA_LIST, kind: m.kind, items: [], more: true, next: '17:4' }); w.answers[T.PHONE_MEDIA_WANT] = () => ({ t: T.PHONE_MEDIA, title: 'Song', playing: true }); });
  await cap('phone.calls.log', 'phone1', 5); await cap('phone.photos.list', {}, 'phone1'); await cap('phone.media.state'); await cap('phone.media.act', 'seek', { pos: 5 }); await cap('phone.media.act', 'x');
  await cap('phone.files.list', '../etc'); await cap('phone.calls.log', 'phone9'); await cap('phone.notifications.list'); await cap('phone.notifications.picture', 'n1', 'phone1');
  await cap('phone.apps.list'); await cap('phone.apps.open', 'com.chat'); await cap('phone.apps.open', 'none'); await cap('phone.toggles.get'); await cap('phone.toggles.set', 'torch', true); await cap('phone.toggles.set', 'volume', 0.5); await cap('phone.screen'); await cap('phone.ring', true); await cap('phone.lock');
  // ---- control ----
  await cap('control.can'); await cap('control.run', 'launchApp', 'x'); await cap('control.run', 'wakePeer', 'pc');
  for (const n of ['pair', 'setConsent', 'constructor', 'getState', 'openMonitor']) await cap('control.run', n, {});
  await cap('control.shelf.open', 'recent'); await cap('control.list');
  for (const [k, v] of [['kvm.speed', 2], ['kvm.speed', 3.5], ['clipboard.receive', true], ['hub.calls', false], ['hub.calls', true], ['ui.style', 'simple'], ['ui.style', 'nights/x'], ['ui.token', 'x'], ['keys.hotkey', 'AltLeft']]) await cap('control.set', k, v);
  await cap('control.get', 'kvm.speed'); await cap('control.get', 'ui.token'); await cap('control.get', '__proto__.x');
  await cap('control.layout.get'); await cap('control.layout.set', { cells: [] }); await cap('control.layout.map');
  for (const v of [{ id: 'pc2', cell: { x: 0, y: 1 } }, { id: 'pc2', x: 100, y: -5 }, { reset: true }, { skip: false }, { id: 'zz', x: 1, y: 1 }]) await cap('control.layout.move', v);
  await cap('control.pairs.get'); await cap('control.pairs.set', 'phone1', 'terminal', { out: true }); await cap('control.pairs.set', 'pc2', 'files', { in: false }); await cap('control.audio.get'); await cap('control.audio.set', { volume: 0.5 }); await cap('control.audio.set', { micSend: true });
  await cap('control.kvm.get'); await cap('control.kvm.home'); await cap('control.kvm.to', 'pc2', { display: 'd1' }); await cap('control.kvm.displays', 'pc2'); await cap('control.kvm.locked'); await cap('control.kvm.lock', true);
  await cap('control.pages.list'); await cap('control.pages.open', 'files'); await cap('control.pages.open', 'deck'); await cap('control.devices'); await cap('control.devices.list');
  for (const id of ['phone2', 'pc1', 'pc3', 'pc4', 'new']) await cap('control.devices.connect', id);
  for (const id of ['phone1', 'pc2', 'phone2']) await cap('control.devices.state', id);
  for (const a of [['ring'], ['volume', 7], ['volume', 'x'], ['lock'], ['wipe']]) await cap('control.devices.do', 'phone1', ...a);
  await cap('control.connect', 'c'); await cap('control.connect', 'new'); await cap('control.disconnect', 'pc2'); await cap('control.monitors'); await cap('control.share.get'); await cap('control.share.start', { mode: 'extend', device: 'pc2' }); await cap('control.share.start', { monitor: '99' }); await cap('control.share.stop');
  await cap('control.plugins.list'); await cap('control.plugins.set', 'p', false); await cap('control.portals.get'); await cap('control.transfers'); await cap('control.send', ['/a/b'], 'pc2'); await cap('control.send', [], 'pc2'); await cap('control.apps');
  await cap('control.clipboard.recent'); await cap('control.clipboard.copy', 4); await cap('control.clipboard.copy', 99); await cap('control.clipboard.get'); await cap('control.clipboard.set', 'new'); await cap('control.clipboard.send', 'pc2', 'text'); await cap('control.clipboard.send', 'pc2');
  // ---- this computer ----
  await cap('computer.can'); await cap('computer.sound.get'); await cap('computer.sound.set', { level: 2 }); await cap('computer.sound.set', {}); await cap('computer.sound.mic', { muted: true }); await cap('computer.sound.output', 'a'); await cap('computer.sound.output', 'nope');
  await cap('computer.mixer.list'); await cap('computer.mixer.set', 'Player', { level: 0.3 }); await cap('computer.windows.list'); await cap('computer.apps.list'); await cap('computer.brightness.list');
  if (system === 'win') { await cap('computer.media.now', { art: true }); await cap('computer.media.act', 'seek', { pos: 30 }); await cap('computer.media.act', 'stop'); }
  // ---- confirm, shortcuts, crossing, flick, windows ----
  await cap('confirm', { title: 'May I?' });
  await call('shortcut', { keys: 'Mod+Shift+KeyK' });
  await change((w) => { const [f] = w.shortcuts.values(); if (f) f(); }); await heard('shortcut');
  await call('shortcut', { keys: 'Ctrl+T' }); same('one kept', [...worlds[0].shortcuts.keys()], [...worlds[1].shortcuts.keys()]);
  await call('shortcut', { keys: 'Ctrl+K' });
  await cap('crossing.set', { clip: 'none' }); await cap('crossing.preview', {});
  for (const s of [{ html: 'ui/small.html', data: { a: 1 } }, { html: '../x.html' }, { html: 'ui/small.html', light: 'red' }, null]) await cap('flick.set', s);
  await cap('flick.setDrag', { html: 'ui/small.html' }); await cap('flick.why'); await cap('flick.preview', { leaving: true }); await cap('window.displays'); await cap('window.pointer');
  await call('bar', { html: 'ui/small.html', at: 'top', width: 200, height: 50 });
  await change((w) => { w.said('message', { x: 1 }); w.said('blur'); w.said('drop', ['/a']); }); await heard('window');
  for (const [what, ...args] of [['send', { hello: 1 }], ['show'], ['hide'], ['place', { x: 5, y: 6 }], ['clickThrough', true]]) await call('barDo', { what, args });
  // ---- events ----
  const listen = (name, seconds) => call('listen', { name, seconds }), unlisten = (name) => call('unlisten', { name });
  if (system === 'win') {
    await listen('app.front'); await change((w) => { w.frontWin = 8; }); await tell('helper', 'sys', { who: 'front', wid: 8 }); await unlisten('app.front');
    await listen('computer.battery'); await tell('helper', 'sys', { who: 'power', level: 41, charging: true }); await cap('events.now', 'computer.battery'); await unlisten('computer.battery');
    await listen('wifi'); await change((w) => { w.net = 'Office'; }); await tell('helper', 'sys', { who: 'net' }); await cap('events.now', 'wifi'); await unlisten('wifi');
    await listen('computer.windowDrag'); await tell('helper', 'winDrag', { at: 'move', wid: 5, x: 10, y: 20 }); await unlisten('computer.windowDrag');
    await listen('computer.fullscreen'); await tell('helper', 'sys', { who: 'fullscreen', on: true }); await unlisten('computer.fullscreen');
  }
  if (system === 'mac') { await listen('app.front'); await change((w) => { w.frontWin = 8; }); await tell('helper', 'front', {}); await unlisten('app.front'); }
  await cap('events.now', 'app.front'); await cap('events.why', 'app.front'); await cap('events.now', 'computer.idle'); await cap('events.now', 'sms');
  for (const l of ['active', 'locked', 'unknown']) { await change((w) => { w.lock = l; }); await cap('events.now', 'computer.locked'); }
  await listen('computer.locked'); await listen('computer.unlocked'); await tell('lock'); await tell('unlock'); await unlisten('computer.locked'); await unlisten('computer.unlocked');
  await listen('computer.awake'); await tell('resume'); await unlisten('computer.awake');
  await listen('device.near'); await change((w) => { w.discovery.near = [{ id: 'c' }, { id: 'pc9', name: 'Lap', os: 'mac' }]; }); await tell('near'); await unlisten('device.near');
  await listen('computer.idle', 10); await heard('idle'); await unlisten('computer.idle');
  await listen('transfers'); await change((w) => { w.tx.live.set('t2', {}); }); await tell('transfers'); await unlisten('transfers');
  await listen('file.received'); await tell('batch', { files: 2, placed: ['/x/a', '/x/b'], from: 'pc2', ok: true }); await unlisten('file.received');
  await listen('rezume'); await tell('rezume', { id: 'o', kind: 'url', title: 'T', url: 'https://a.test', at: 5 }); await unlisten('rezume');
  await listen('call.ringing'); await listen('call.ended'); await message('phone1', { t: T.CALL_STATE, state: 'ringing', number: '123', name: 'Ann' }); await message('phone1', { t: T.CALL_STATE, state: 'idle' }); await unlisten('call.ringing'); await unlisten('call.ended');
  await listen('notification'); await message('phone1', { t: T.NOTIF, id: 'n', app: 'a', title: 'Hi', body: 'there', at: 5 }); await unlisten('notification');
  await listen('battery'); await message('phone1', { t: T.PHONE_INFO, battery: 55, charging: true }); await unlisten('battery');
  await listen('no.such');
  await listen('device.disconnected'); await listen('device.connected');
  await both((x) => x.devices([PC])); await heard('left'); await both((x) => x.devices([PHONE, PC])); await heard('back'); await unlisten('device.disconnected'); await unlisten('device.connected');
  // ---- the phone's windows ----
  await cap('phoneWindow.list');
  await change((w) => { w.views.views.set(3, w.view(3, 'app')); }); await tell('phoneWindows', 'phone1');
  await call('layer', { win: 1 }); await wait(60); await after('layer');
  await tell('pageSaid', 1, { key: '2', m: { t: 'msg', msg: 'hi' } }); await tell('pageSaid', 1, { key: '2', m: { t: 'touch', action: 'down', id: 0, x: 0.5, y: 0.25 } }); await tell('pageSaid', 1, { key: '1', m: { t: 'msg', msg: 'press' } }); await tell('pageSaid', 3, { key: '2', m: { t: 'msg', msg: 'not its window' } });
  await call('layerOff');
  // ---- what the person allows first ----
  await call('hit', { keys: 'Ctrl+S', why: 'to save' });
  for (const c of ['screen', 'input']) { same(`allow ${c}`, ...await both((x) => x.grant(c, 'always'))); }
  await heard('allowed');
  await cap('input.can'); await call('hit', { keys: 'Ctrl+S' }); await cap('input.click', { x: 5, y: 5 }); await cap('input.type', 'ab');
  await change((w) => { w.front = true; }); await call('hit', { keys: 'Ctrl+S' }); await change((w) => { w.front = false; w.mode = 'driving'; }); await call('hit', { keys: 'Ctrl+S' }); await change((w) => { w.mode = 'home'; });
  await cap('screen.displays'); await call('shot', {}); await call('shot', { display: '11', format: 'png' }); await call('shot', { display: '5' });
  for (const c of ['screen', 'input']) await both((x) => x.grant(c, 'no'));
  await heard('taken back'); await call('hit', { keys: 'Ctrl+S' }); await call('shot', {});
  for (const says of ['once', 'hour']) {
    await change((w) => { w.says = says; });
    for (const c of ['screen', 'input']) await both((x) => x.grant(c, 'ask'));
    await call('hit', { keys: 'Ctrl+S', why: 'to save' }); await call('hit', { keys: 'Ctrl+S', why: 'again' }); await call('shot', { why: 'look' }); await heard(says);
  }
  // ---- bytes for its pages; what a command line runs ----
  await call('serve');
  const st = await ours.do({ op: 'stream', v: { what: 'song' } });
  assert.deepStrictEqual(st, { ok: true, value: { n: 1, size: 5, type: 'audio/ogg' } });
  assert.strictEqual(Buffer.from((await ours.do({ op: 'stream', v: { n: 1, at: 1, len: 3 } })).value, 'base64').toString(), 'ell');
  assert.deepStrictEqual([await ours.do({ op: 'stream', v: { what: 'odd' } }), await ours.do({ op: 'stream', v: { what: 'none' } })], Array(2).fill({ ok: true, value: null }));
  // ---- off: nothing of it stays ----
  await listen('call.ringing'); await listen('app.front');
  await both((x) => x.stop());
  await until(() => ours.ended, 4000);
  assert.ok(ours.ended, 'its program is gone');
  polling = false;
  await poll;
  seen.push(...await ours.took());
  await wait(20);
  same('did, at its end', sort(worlds[0].did.splice(0)), sort(worlds[1].did.splice(0)));
  same('sent, at its end', sort(today.sent.splice(0)), sort(seen.splice(0)));
  assert.deepStrictEqual([[...ours.watched], [...worlds[1].shortcuts.keys()], today.listening()], [[], [], []], 'nothing is listened for');
  // One that falls over leaves nothing either: its shortcut, its scene, its animation.
  worlds[1].did.length = 0, ours.ended = false;
  assert.strictEqual(await ours.do({ op: 'run' }), '');
  await ours.call('shortcut', { keys: 'Ctrl+K' }); await ours.call('cap', { path: 'flick.set', args: [{ html: 'ui/small.html' }] }); await ours.call('cap', { path: 'crossing.set', args: [{ clip: 'none' }] });
  assert.strictEqual(worlds[1].shortcuts.size, 1);
  worlds[1].did.length = 0;
  ours.call('crash');
  await until(() => ours.ended && !worlds[1].shortcuts.size && worlds[1].did.some((x) => x[0] === 'scene')).catch(() => {});
  assert.deepStrictEqual([worlds[1].shortcuts.size, worlds[1].did.filter((x) => x[0] === 'scene')], [0, [['scene', null, false]]], 'fell over');
  ours.c.stdin.end();
  if (bad) { console.error(`${system}: ${bad} of ${steps} differ`); process.exit(1); }
  console.log(`what plugins get of TwinDesk, ${system}: ${steps} the same`);
  setTimeout(() => process.exit(), 50);
})().catch((e) => { console.error(e); process.exit(1); });
