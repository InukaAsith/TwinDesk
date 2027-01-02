R"js(// What today's own code behind the plugins (app.h) asks of the app, as it knows it: Electron's names and the parts of TwinDesk
// that shared/plugin-services.js calls deps(). Each of them is a question over the host's line (plugapp.h has what each does):
//   io.now(what, args)   answered while the script waits, as there: the app answers at once
//   io.ask(what, args)   → a Promise       io.tell(what, args)   nothing comes back
//   io.here()            what the app said of itself        io.live()   the plugin that runs, or null
const EE = require('events');
const path = require('path');
const { insidePath, OP } = require('./plugin-model.js');
const { T, isPhoneOs } = require('./protocol.js');

module.exports = (io) => {
  const { here, now, ask, tell, log, safe } = io;
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const plain = (v) => { try { return JSON.parse(JSON.stringify(v)); } catch (_) { return null; } };

  // ---- what it says by itself ----
  const heard = new Map(); // name → those who listen
  const watch = (name, fn) => {
    let set = heard.get(name);
    if (!set) { heard.set(name, set = new Set()); tell('watch', { n: name, on: true }); }
    set.add(fn);
    return () => { if (set.delete(fn) && !set.size && heard.get(name) === set) { heard.delete(name); tell('watch', { n: name, on: false }); } };
  };
  const event = (name, v) => { for (const fn of [...(heard.get(name) || [])]) { try { const r = fn(...v); if (r && r.catch) r.catch((e) => log(io.told(e))); } catch (e) { log(io.told(e)); } } };
  // on/removeListener of something of the app's: its events by our names for them; pick: what its listener is given.
  const speaks = (names, pick = (n, v) => v) => {
    const offs = [];
    return {
      on(n, fn) { if (Object.hasOwn(names, n)) offs.push([n, fn, watch(names[n], (...v) => fn(...pick(n, v)))]); return this; },
      removeListener(n, fn) { const k = offs.findIndex((x) => x[0] === n && x[1] === fn); if (k >= 0) offs.splice(k, 1)[0][2](); return this; },
    };
  };

  // Asked once for all that a function reads before it waits for anything.
  const kept = new Map();
  const one = (what, args) => {
    const k = `${what} ${args ? JSON.stringify(args) : ''}`;
    if (!kept.has(k)) { if (!kept.size) Promise.resolve().then(() => kept.clear()); kept.set(k, now(what, args)); }
    return kept.get(k);
  };
  const put = (what, args) => { kept.clear(); return ask(what, args).finally(() => kept.clear()); };
  let has = null;
  const app = () => (has ||= { actions: [], ...now('has') }); // what this app has: {actions, helper, flash, layout, mesh, modules}
  const lazy = (what, key = 'k') => new Proxy({}, { get: (_, k) => (typeof k === 'string' ? one(what, { [key]: k }) ?? undefined : undefined) });

  // ---- the session, or the mesh ----
  const find = (id) => here().devices.find((d) => d.id === id) || null;
  const ups = [], downs = [];
  const net = {
    get mesh() { return !!here().system.mesh; },
    ids: () => here().devices.map((d) => d.id),
    info: (id) => { const d = find(id); return { name: (d && d.name) || '', os: (d && d.os) || '' }; },
    ble: (id) => !!(find(id) || {}).ble,
    send: (id, m) => { if (!find(id)) return false; if (m.t === T.HUB_POLICY) tell('policy', { to: id, m }); else tell('say', { to: id, m }); return true; },
    on: (type, fn) => watch(`msg:${type}`, fn),
    onUp: (fn) => ups.push(fn),
    onDown: (fn) => downs.push(fn),
  };
  const changed = (was) => { // the devices are others now
    const a = new Set(was.map((d) => d.id)), b = new Set(net.ids());
    for (const id of a) if (!b.has(id)) for (const fn of downs) safe(fn, id);
    for (const id of b) if (!a.has(id)) for (const fn of ups) safe(fn, id);
  };

  // ---- Electron ----
  const near = (p, b) => { const x = Math.max(b.x - p.x, 0, p.x - (b.x + b.width)), y = Math.max(b.y - p.y, 0, p.y - (b.y + b.height)); return x * x + y * y; };
  const screens = () => one('screens') || [];
  const eventsOf = { 'lock-screen': 'lock', 'unlock-screen': 'unlock', resume: 'resume' };
  const keys = new Map(); // accelerator → what it does
)js" R"js(
  // A picture the app has; what's done to it is done as it's written out.
  class Image {
    constructor(src, w, h, steps = []) { Object.assign(this, { src, w, h, steps }); }
    isEmpty() { return !(this.w > 0 && this.h > 0); }
    getSize() { return { width: this.w, height: this.h }; }
    resize({ width, height }) {
      const w = Math.max(1, Math.round(width || (this.w * height) / this.h)), h = Math.max(1, Math.round(height || (this.h * width) / this.w));
      return new Image(this.src, w, h, [...this.steps, { size: [w, h] }]);
    }
    crop(r) { return new Image(this.src, r.width, r.height, [...this.steps, { crop: [r.x, r.y, r.width, r.height] }]); }
    _bytes(type, q) { const b = now('picture', { src: this.src, steps: this.steps, type, q }); if (!b) throw new Error('The picture is gone'); return Buffer.from(b, 'base64'); }
    toJPEG(q) { return this._bytes('jpeg', q); }
    toPNG() { return this._bytes('png', 0); }
    toBitmap() { return this._bytes('raw', 0); } // BGRA
    toDataURL() { return `data:image/png;base64,${this.toPNG().toString('base64')}`; }
  }
  const image = (src) => { const s = now('pictureOf', { src }) || [0, 0]; return new Image(src, s[0], s[1]); };
  const pages = new Map(); // a phone's window → its page
  const pageOf = (win) => {
    let p = pages.get(win);
    if (!p) {
      const loaded = [];
      pages.set(win, p = {
        gone: false,
        isDestroyed: () => p.gone, isLoading: () => !!now('pageLoading', { win }),
        once: (n, fn) => { if (n !== 'did-finish-load') return; const off = watch('pageLoaded', (w) => { if (w !== win) return; off(); fn(); }); loaded.push(off); },
        send: (ch, m) => tell('pageSend', { win, m }),
        executeJavaScriptInIsolatedWorld: (world, [{ code, url }]) => ask('pageRun', { win, world, code, url }),
        insertCSS: (css) => ask('pageCss', { win, css }), removeInsertedCSS: (key) => ask('pageCssOff', { win, key }),
      });
    }
    return p;
  };
  const el = {
    screen: {
      getAllDisplays: () => screens(),
      getPrimaryDisplay: () => screens().find((d) => d.primary) || screens()[0],
      getDisplayNearestPoint: (p) => [...screens()].sort((a, b) => near(p, a.bounds) - near(p, b.bounds))[0],
      getCursorScreenPoint: () => now('pointer') || { x: 0, y: 0 },
      screenToDipPoint: (p) => now('dip', { p, to: 'dip' }) || p, dipToScreenPoint: (p) => now('dip', { p, to: 'screen' }) || p,
    },
    powerMonitor: {
      ...speaks(eventsOf),
      getSystemIdleTime: () => (now('idle') || {}).seconds || 0,
      getSystemIdleState: (n) => { const i = now('idle'); return !i || typeof i.locked !== 'boolean' ? 'unknown' : i.locked ? 'locked' : i.seconds >= n ? 'idle' : 'active'; },
    },
    clipboard: { readText: () => ask('clipText'), writeText: (text) => tell('clipPut', { text }) },
    globalShortcut: {
      isRegistered: (a) => keys.has(a) || !!now('keyTaken', { a }),
      register: (a, fn) => { if (!now('key', { a, on: true })) return false; if (!keys.size) watch('key', (k) => { const f = keys.get(k); if (f) f(); }); keys.set(a, fn); return true; },
      unregister: (a) => { if (keys.delete(a)) tell('key', { a, on: false }); },
    },
    app: { isPackaged: true, commandLine: { getSwitchValue: () => '' } },
    ShareMenu: class { constructor(o) { this.o = o; } popup() { tell('share', { paths: this.o.filePaths }); } },
    nativeImage: { createFromPath: (file) => image({ file }), createFromBuffer: (b) => image({ b64: b.toString('base64') }) },
    desktopCapturer: { getSources: async ({ thumbnailSize: s }) => ((await ask('shots', { w: s.width, h: s.height })) || []).map((x) => ({ display_id: x.display, thumbnail: new Image({ shot: x.n }, x.w, x.h) })) },
    systemPreferences: { getMediaAccessStatus: () => (now('screenAllowed') ? 'granted' : 'denied') },
    ipcMain: { on: (ch, fn) => watch('pageSaid', (win, m) => fn({ sender: pageOf(win) }, m)) },
  };

  // What a plugin gets for require('electron'), which those of TwinDesk 3 ask for: what only reads or draws, of the app's own. No windows and no
  // pages of TwinDesk's: ctx.window and ctx.look() are for that. The person's yes to the screen counts here as everywhere (plugapp.cpp needs()).
  const tellers = (names, pick) => { const s = speaks(names, pick), x = { on: (n, fn) => { s.on(n, fn); return x; }, off: (n, fn) => { s.removeListener(n, fn); return x; }, once: (n, fn) => { const f = (...a) => { x.off(n, f); fn(...a); }; return x.on(n, f); } }; x.addListener = x.on; x.removeListener = x.off; return x; };
  const bytesOf = (b) => { const s = now('pictureOf', { src: { b64: b } }) || [0, 0]; return new Image({ b64: b }, s[0], s[1]); };
  const electron = () => ({
    screen: Object.assign(tellers({ 'display-added': 'displays', 'display-removed': 'displays', 'display-metrics-changed': 'displays' }, () => []), el.screen),
    nativeTheme: Object.defineProperties(tellers({ updated: 'theme' }, () => []), {
      shouldUseDarkColors: { get: () => !!(one('dark') || {}).app }, shouldUseDarkColorsForSystemIntegratedUI: { get: () => !!(one('dark') || {}).bar },
    }),
    powerMonitor: el.powerMonitor, nativeImage: { ...el.nativeImage, createEmpty: () => new Image(null, 0, 0) }, desktopCapturer: el.desktopCapturer, systemPreferences: el.systemPreferences,
    clipboard: { ...el.clipboard, writeImage: (i) => tell('clipPicture', { b64: i.toPNG().toString('base64') }) },
    app: Object.assign(tellers({}), { isPackaged: true, getVersion: () => here().system.version, getFileIcon: async (file) => bytesOf((await ask('fileIcon', { path: String(file) })) || '') }),
    BrowserWindow: { getAllWindows: () => [] },
  });

  // ---- TwinDesk ----
  const helper = {
    ...speaks({ event: 'helper', ready: 'helperReady' }),
    request: (cmd, args, ms) => put('helper', { cmd, args: args || {}, ms: ms || 5000 }),
    send: (cmd, args) => { if (cmd === 'crossAnim') tell('crossAnim', { anim: args.anim }); else tell('helperSend', { cmd, args: args || {} }); return true; },
  };
  const actions = new Proxy({}, { get: (_, n) => (typeof n === 'string' && app().actions.includes(n) ? (...a) => put('action', { n, a: plain(a) }) : undefined) });
  const units = new Map(); // phone → {id, phone, views}
  const windowsOf = (id) => ({ // */phoneview.js
    ...speaks({ change: 'phoneWindows', size: 'phoneWindowSize' }, (n, [dev, v]) => (n === 'size' ? [view(v)] : [])),
    get views() { return new Map((one('phoneWindows', { id }) || []).map((v) => [v.id, view(v)])); },
    get activeApp() { return (one('phoneInfo', { id }) || {}).activeApp || ''; },
    openApp: (app, name) => tell('openApp', { id, app, name }),
    openScreen: () => tell('openScreen', { id }),
    _input: (v, m) => tell('phoneInput', { win: v.id, m }),
  });
  const view = (v) => ({ ...v, win: { isDestroyed: () => false, isFocused: () => !!v.focused, webContents: pageOf(v.id) } });
  const unit = (id) => {
    if (!id || !one('phoneInfo', { id })) return undefined;
    let u = units.get(id);
    if (!u) {
      const views = windowsOf(id);
      units.set(id, u = { id, phone: { get info() { return (one('phoneInfo', { id }) || {}).info || {}; }, get apps() { return one('phoneApps', { id }) || []; } }, get views() { return (one('phoneInfo', { id }) || {}).views ? views : null; } });
    }
    return u;
  };
  const ctl = (id) => { const r = one('remote', { id }); return r ? { remote: r.remote || null, do: (cmd) => put('tellDevice', { id, cmd }), peek: () => tell('peek', { id }) } : undefined; };
  let where = null; // kvm.onWhere, as Windows' and Linux' has it
  const kvm = {
    ...speaks({ where: 'where' }),
    get onWhere() { return where ? where.fn : undefined; },
    set onWhere(fn) { if (where) where.off(); where = typeof fn === 'function' ? { fn, off: watch('where', fn) } : null; },
    get partner() { return (one('kvm') || {}).partner || ''; }, get mode() { return (one('kvm') || {}).mode || ''; }, get sub() { return !!(one('kvm') || {}).sub; },
    home: () => tell('kvmHome'), jumpTo: (id, to) => !!now('kvmTo', { id, to }), _theirDisplays: (id) => now('displaysOf', { id }) || [], portalView: () => now('portals') || { peers: [] },
  };
  const api = (p) => ({ get: () => now('api', { p }), post: (v) => put('apiPost', { p, v }) });
  const live = { get size() { return (one('sends') || {}).live.length; }, keys: () => (one('sends') || {}).live };
  const tx = { ...speaks({ change: 'transfers' }), live, get finished() { return [{ id: (one('sends') || {}).last || '' }]; } };
  const sends = (id) => ({ send: (paths) => now('sendFiles', { id, paths }), sendBatch: (paths, kind, batch) => now('sendFiles', { id, paths, batch }) });
  const d = {
    get settings() { return lazy('settings'); },
    actions, state: () => lazy('state'),
    phones: { unit, get all() { return (one('phones') || []).map(unit).filter(Boolean); } },
    discovery: { ...speaks({ change: 'near' }), list: () => one('near') || [] },
    notifs: { get history() { return one('notifs') || []; }, act: (id, i) => put('notifAct', { id, i }), dismiss: (id) => put('notifDismiss', { id }), _takes: (id) => !!one('takes', { id }) },
    devctl: { byId: { get: ctl }, local: { _readBattery: () => ask('battery') } },
    kvm, files: { unit: sends, tx }, drop: speaks({ batch: 'batch' }),
    get helper() { return app().helper ? helper : null; },
    padEdges: (o) => put('padEdges', o),
    api: { get layout() { return app().layout ? api('layout') : undefined; }, control: { pair: api('pair'), audio: api('audio'), kvm: api('kvm') } },
    goTab: (id) => tell('goTab', { id }), shelf: (o) => tell('shelf', o), clipboard: () => el.clipboard,
    get flash() { return app().flash ? () => ({ why: () => now('flashWhy') || '', setAnim: (anim) => tell('crossAnim', { anim }), play: (o) => tell('flashPlay', o) }) : undefined; },
    flick: { setScene: (_, scene, drag) => tell('scene', { scene: plain(scene), drag }), cant: () => now('flickWhy') || '', preview: (arriving, drag) => now('flickPreview', { arriving, drag }) || '' },
    hub: () => ({ get phone() { const id = one('hubPhone'); return id ? { deviceId: id } : null; }, emit: (n, x) => tell('asked', { id: x && x.deviceId }) }), phoneCtx: (id) => ({ deviceId: id }),
    mesh: { links: { get: (id) => (one('link', { id }) ? { connect: () => tell('connect', { id }) } : undefined) } },
    t: words,
  };
  const known = new Map();
  let lang = '';
  function words(s) {
    s = String(s);
    if (lang !== here().language) { known.clear(); lang = here().language; }
    if (!s || !lang || lang === 'en') return s;
    if (!known.has(s)) known.set(s, now('words', { s }) || s);
    return known.get(s);
  }
)js" R"js(
  // ---- its windows ---- (shared/plugin-windows.js: what it refuses is refused here, the app does the rest)
  const EDGES = ['top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
  let count = 0;
  const wins = new Map();
  const wants = (c) => { const { m } = here(); return m.needs.includes(c) || m.wants.includes(c); };
  function open(id, o, call) {
    if (!io.live()) throw new Error('off');
    o = isObj(o) ? o : {};
    const draws = o.draw === true; // no page: what win.draw() is given
    if (!draws && !insidePath(o.html, /\.html$/)) throw new Error('html: an .html file inside the plugin');
    if (wins.size >= 6) throw new Error('Too many windows open');
    if (!wins.size && !heard.has('win')) watch('win', (k, name, ...a) => { const w = wins.get(k); if (w) w(name, a); });
    const n = ++count, placed = EDGES.includes(o.at) || (!!o.at && typeof o.at === 'object'), floats = placed || o.desktop === true || o.over === true || o.transparent === true || o.clickThrough === true || draws;
    const fns = { message: [], closed: [], blur: [], shown: [], hidden: [], drop: [], pointer: [] };
    const sizing = new Map(); // what was asked how wide it is
    let shows = false, sizings = 0;
    wins.set(n, (name, a) => {
      if (name === 'measured') { const r = sizing.get(a[0].n); sizing.delete(a[0].n); if (r) r(a[0].wide); return; }
      if (name === 'shown') shows = true; else if (name === 'hidden' || name === 'closed') shows = false;
      if (name === 'closed') { wins.delete(n); for (const r of sizing.values()) r([]); sizing.clear(); }
      if (name === 'drop' && !wants('files')) return;
      for (const fn of (fns[name] || []).slice()) call(fn, ...a);
    });
    const { signal, ...rest } = o, why = now('winOpen', { n, o: { ...plain(rest), placed, floats, files: wants('files') } });
    if (why) { wins.delete(n); throw new Error(why); }
    const is = () => wins.has(n), act = (what, x) => { if (is()) tell('win', { n, a: what, ...x }); }, floating = (w) => { if (!floats) throw new Error(`${w}: open it with at, over or transparent`); };
    return {
      send: (msg) => { if (!is() || draws) return false; act('send', { msg: msg === undefined ? null : msg }); return true; },
      on: (name, fn) => {
        if (!Object.hasOwn(fns, name) || typeof fn !== 'function') throw new Error(`on: ${Object.keys(fns).join(', ')}`);
        fns[name].push(fn);
        return () => { fns[name] = fns[name].filter((x) => x !== fn); };
      },
      close: () => act('close'),
      show: () => act('show'),
      hide: () => act('hide'),
      visible: () => is() && shows,
      place: (p) => { if (!placed) throw new Error('place: open it with at'); if (isObj(p)) act('place', { p: plain(p) }); },
      shape: (r) => { floating('shape'); if (here().system.os === 'mac') return false; act('shape', { r: isObj(r) ? plain(r) : null }); return true; },
      keyboard: (yes) => { floating('keyboard'); act('keyboard', { on: yes === true }); },
      clickThrough: (yes) => { floating('clickThrough'); act('clickThrough', { on: yes === true }); },
      material: (kind, r) => { floating('material'); if (kind && !materials().includes(kind)) return false; act('material', { kind: kind || '', r: isObj(r) ? plain(r) : null }); return true; },
      taskbar: (yes) => { floating('taskbar'); if (here().system.os !== 'win') return false; act('taskbar', { on: yes === true }); return true; },
      ...(draws && {
        draw: (list) => { if (!Array.isArray(list)) throw new Error('draw: a list'); act('draw', { list }); },
        measure: (list) => { if (!Array.isArray(list) || list.length > 64) throw new Error('measure: a list, 64 at most'); return new Promise((r) => { if (!is()) return r([]); sizing.set(++sizings, r); act('measure', { q: sizings, list }); }); },
        image: (name, data) => { if (typeof name !== 'string' || !(data === null || (typeof data === 'string' && /^data:image\/[\w.+-]+;base64,/.test(data)))) throw new Error('image: a name, and a data: address or null'); act('image', { name, data }); },
      }),
      drag: async (paths) => {
        if (!wants('files')) throw new Error('drag: needs files');
        const files = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && path.isAbsolute(p) && require('fs').existsSync(p)).slice(0, 200);
        return files.length && is() ? !!(await ask('winDrag', { n, files })) : false;
      },
    };
  }
  const materials = () => (here().system.os === 'win' && Number(require('os').release().split('.')[2]) >= 22621 ? ['mica', 'acrylic'] : []); // Windows 11 22H2
  let questions = 0;
  const windows = {
    asks: [], all: new Map(), open,
    displays: () => ask('displays'),
    confirm: (id, name, o) => {
      o = isObj(o) ? o : {};
      const { signal, ...rest } = o, n = ++questions, off = () => tell('unconfirm', { n });
      if (signal && signal.aborted) return Promise.resolve('deny');
      if (signal) signal.addEventListener('abort', off);
      return ask('confirm', { n, o: plain(rest) }).finally(() => { if (signal) signal.removeEventListener('abort', off); });
    },
  };

  // ---- the Deck's way into this computer ---- (engine deck.h)
  const D = { // shared/deck-sys.js → DeckSys
    volume: (o) => o, setDefault: (id, input) => ({ id, input }), mixSet: (o) => o, btRadio: (on) => ({ on }), btConnect: (id, on) => ({ id, on }), setBright: (id, level) => ({ id, level }), keyLight: 0, setKeyLight: (level) => ({ level }), frame: (wid, r) => ({ wid, ...r }),
    deskGo: (id) => ({ id }), deskMove: (wid, id) => ({ wid, id }), winOp: (wid, op) => ({ wid, op }), openApp: (id) => ({ id }), sys: (what) => ({ what }), audio: 0, mix: 0, bt: 0, bright: 0, wins: 0, desks: 0, state: 0, apps: 0,
  };
  const sys = { caps: () => one('deckCaps') || {}, displays: () => now('deckDisplays') || [], perf: (st) => now('deckPerf', { st }) || {} };
  for (const [k, of] of Object.entries(D)) sys[k] = (...a) => ask('deckSys', { what: k, args: of ? of(...a) : null });
  const deck = { sys, get caps() { return one('deckCaps') || {}; }, exec: (a) => put('deck', { a: plain(a) }), board: () => ask('deckBoard') };

  const OWN = {
    electron: () => el,
    './rezume.js': () => ({ heard: speaks({ offer: 'rezume' }) }),
    './eclip.js': () => ({ isConcealed: () => ask('clipSecret') }),
    './look.js': () => ({ styles: () => now('styles') || [] }),
    './locksync.js': () => ({ escapePath: (s) => String(s).replace(/[^A-Za-z0-9]/g, (c) => '_' + c.charCodeAt(0).toString(16).padStart(2, '0')) }),
    './debuglocal.js': () => ({ waylandTool: () => now('shotTool') || '', waylandShot: async () => ({ bin: Buffer.from((await ask('shotAll')) || '', 'base64') }) }),
    './quiet.js': () => ({ hold: (k, on) => tell('quiet', { k, on: !!on }) }),
    './awake.js': () => ({ touch: () => tell('awake') }),
  };

  let S = null, files = null, phone = null, stream = null, made = false;
  const services = () => {
    if (S) return S;
    S = new (io.app('plugin-services').PluginServices)({ system: here().system.os, deps: () => d, net: () => net, windows: () => windows, plugins: () => ({ list: () => now('plugins') || [], set: (id, on) => now('setPlugin', { id, on }) }), log, electron: el });
    S.made.deck = deck;
    if (wants('shortcuts')) watch('command', (k) => S.runCommand(k));
    let input = null;
    Object.defineProperty(S.made, 'input', { get: () => (input ||= new (io.app('plugin-input').PluginInput)(S, { own: { asking: () => !!now('asking'), focused: () => !!now('ownFocused'), places: () => now('ownPlaces') } })), set: () => {} });
    return S;
  };
  const fits = (m) => { try { return Buffer.byteLength(JSON.stringify(m)) <= 256 * 1024; } catch (_) { return false; } };
  const may = (id, dev) => typeof dev === 'string' && !here().no.includes(dev);

  // ---- the same plugin's files, there ----
  const carry = () => {
    if (!files) {
      const { PeerFiles } = io.app('plugin-peer-files');
      files = new PeerFiles({
        send: (to, m) => { if (!find(to)) return false; tell('file', { to, m }); return true; }, can: (dev) => !!(find(dev) || {}).files, may, refused: (_, dev) => tell('refused', { dev }), ble: net.ble, dir: () => here().data, fits: (x) => fits({ d: x }),
        takes: (_, op) => { const l = io.live(); return l && ((l.files && l.files.get(op)) || null); },
      });
    }
    return files;
  };

  // ---- its page on phones ---- What there is on each phone is put together by the host, for all plugins at once.
  const all = { ids: () => (here().everyone || here().devices).map((x) => x.id), info: (id) => { const x = (here().everyone || here().devices).find((y) => y.id === id); return { name: (x && x.name) || '', os: (x && x.os) || '' }; },
    ble: (id) => !!(((here().everyone || here().devices).find((y) => y.id === id)) || {}).ble, send: (to, m) => { if (!all.ids().includes(to)) return false; tell('page', { to, m }); return true; } };
  const phones = () => {
    if (phone) return phone;
    const { PluginPhone } = io.app('plugin-phone');
    phone = new (class extends PluginPhone {
      tell(only) {
        const { id } = here().m, x = this.pages.get(id), info = x && this._info(id, x), scene = !!x && this._scene(x), look = info && scene ? this._look(id) : null;
        const say = JSON.stringify(!info ? null : scene ? (look ? { scene: { ...info, look } } : null) : { page: info });
        if (say !== this.said) { this.said = say; tell('pages', { x: JSON.parse(say) }); }
        if (only) for (const i of this.asks.keys()) this._askOn(i, only);
      }
    })({ net: () => all, log, may, refused: (_, dev) => tell('refused', { dev }), fits, safe: (_, fn, ...a) => safe(fn, ...a) });
    return phone;
  };

  const V2 = { actions: 'actions', events: 'events', phone: 'phone', control: 'control', confirm: 'confirm', shortcuts: 'shortcuts', window: 'window', phonewindow: 'phoneWindow', crossing: 'crossing', flick: 'flick', computer: 'computer', screen: 'screen', input: 'input', trackpad: 'trackpad' };
  let shown = null;
  return {
    own: OWN, event, changed, V2, electron: () => (shown ||= electron()),
    // What ctx has beside plugctx.h's own.
    give(ctx, l, can) {
      made = true;
      const { m, id } = here();
      if (ctx.peer) {
        ctx.peer.sendFile = async (...a) => { if (io.live() !== l) throw new Error('plugin stopped'); return (l.carry ||= carry().api(id, l)).sendFile(...a); };
        ctx.peer.onFile = (...a) => { if (io.live() === l) (l.carry ||= carry().api(id, l)).onFile(...a); };
      }
      ctx.look = () => ask('look');
      ctx.stream = (fn) => { stream = typeof fn === 'function' ? fn : null; };
      const pl = { m, dir: here().dir };
      if (m.phone) { ctx.phonePage = phones().api(id, pl); phones().tell(); }
      const h = {
        id, m, dir: here().dir, net: () => net, alive: () => io.live() === l,
        drawn: (s) => { if (!m.phone && (s || phone)) phones().drawn(id, pl, s); },
        call: async (op, args) => { const fn = l.ops.get(op); if (!fn) return { ok: false, error: io.live() === l ? `no ${op}` : 'off' }; try { return { ok: true, value: await fn(isObj(args) ? args : {}) }; } catch (e) { return { ok: false, error: String((e && e.message) || e || 'failed').slice(0, 300) }; } },
        safe: (fn, ...a) => (io.live() === l ? safe(fn, ...a) : undefined),
        onStop: (fn) => { if (io.live() === l) l.stops.push(fn); else fn(); },
        guard: async (cap, q) => {
          const r = await ask('guard', { cap, why: q && typeof q.why === 'string' ? q.why : '', all: !!q && q.all === true });
          return { asked: r.asked, check: () => { if (io.live() !== l || !now('still', { cap, once: r.once })) throw new Error('not allowed'); }, used: () => tell('used', { cap }) };
        },
        allowed: (cap) => now('granted', { cap }),
        onAllowed: (cap, fn) => { if (typeof fn !== 'function') return () => {}; const x = { cap, fn }; l.onAllowed.add(x); return () => l.onAllowed.delete(x); },
      };
      for (const [cap, name] of Object.entries(V2)) {
        if (!can(cap)) continue;
        try { const x = services().v2(cap, h); if (x) ctx[name] = x; } catch (e) { log(`${cap}: ${io.told(e)}`); }
      }
      if (ctx.window) {
        ctx.window.materials = materials;
        ctx.window.draws = ctx.window.lens = true; // {draw: true} is known, and a {lens} in it
        ctx.window.pid = () => now('windowPid') || 0;
        ctx.window.pill = (fn) => { // TwinDesk's own pill at the top: is it there, and fn(on) as it comes and goes
          if (typeof fn !== 'function') return !!now('pill');
          const off = watch('pill', (on) => h.safe(fn, on === true));
          h.onStop(off);
          return off;
        };
      }
      if (ctx.computer) ctx.computer = Object.assign(Object.create(ctx.computer), { onDevices: (fn) => { const off = watch('devices', () => h.safe(fn)); h.onStop(off); return off; } }); // Windows: some device came or went
      if (ctx.phone) { const l = ctx.phone.notifications, was = l.picture; l.picture = (n, dev) => (was(n, dev) ? now('notifPicture', { id: n }) || '' : ''); }
    },
    file: (m, from) => carry().message(m, from),
    phone: (m, from) => { if (phone) phone.message(m, from); },
    up: (id) => { if (phone) phone.tell(id); },
    started: () => { if (phone) phone.tell(); }, // its look is known now
    down: (id) => { if (files) files.gone(id); if (phone) phone.gone(id); },
    revoked: (dev) => { if (files) files.revoked(here().id, dev); if (phone) phone.revoked(here().id, dev); },
    stopping: () => { if (files) files.stopped(here().id); if (phone) phone.stopped(here().id); stream = null; },
    stopped: () => { if (S) S.stop(); },
    // Bytes for its own pages (shared/plugin-stream.js): what it gives for `what`, then its parts.
    stream: (() => {
      const open = new Map();
      let n = 0;
      return async (m) => {
        if (m.off !== undefined) { open.delete(m.off); return null; }
        if (m.what !== undefined) {
          const fn = stream, x = fn ? await fn(m.what) : null;
          if (!x || !Number.isSafeInteger(x.size) || x.size < 0 || typeof x.read !== 'function' || !/^(audio|video|image)\/[\w.+-]{1,60}$/.test(x.type)) return null;
          open.set(++n, { fn, x });
          return { n, size: x.size, type: x.type };
        }
        const o = open.get(m.n);
        if (!o || o.fn !== stream) throw new Error('off');
        const b = await o.x.read(m.at, m.len);
        if (!b || !b.length || b.length > m.len) throw new Error('no bytes');
        return Buffer.from(b).toString('base64');
      };
    })(),
  };
};
)js"
