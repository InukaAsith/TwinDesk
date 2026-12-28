// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins in the apps (docs/plugins.md): the Plugins window (General › Plugins & Modules) and the plugins that are on. The
// same in all six mains. This file is the only part everyone loads, and at start it reads one small file, if it's
// there. The runner (plugin-host.js) is loaded once a plugin is on, the store (plugin-store.js) once the window
// or an update check asks for it, and the window exists only while it's open.
//
//   start({system, hub | link, modules(), language(), name(), id(), updates(), deps()}, () => main window) → {open, query(), argv(list)}
//     query()     what the main window's address carries: the pages, cards and General entries of the plugins that are on
//                 (shared/ui-plugins.js), {} with none. Fixed until the window loads again: a change says Restart needed.
//     deps()      what the newer capabilities work with (shared/plugin-services.js)
//     modules()   shared/modules.js view(): the features that come with TwinDesk. Uninstalling one is switching its
//                 module off and taking it out of the lists; its files stay, so nothing it shares can break.
//                 The main window does the switching (shared/ui-modules.js), the way its own switch does.
//   <userData>/plugins/<id>/ the plugins, plugin-data/<id>/ their files, plugins.json what's on and their settings
'use strict';

const fs = require('fs');
const path = require('path');

const RUN_AFTER = 4000; // plugins start once the app has
const CHECK_AFTER = 90 * 1000;
const CHECK_EVERY = 6 * 60 * 60 * 1000;
// Basic to TwinDesk: switched off at most, never uninstalled.
const BASIC = ['cursor', 'keyboard', 'multi', 'home', 'explore'];

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const errText = (e) => String((e && e.message) || e || 'failed').slice(0, 300);

// Whatever goes wrong here, TwinDesk starts and runs as if there were no plugins.
function start(o, getWin) {
  try { return begin(o, getWin); } catch (e) { (o.log || console.log)('[plugins] ' + ((e && e.stack) || e)); return null; }
}

function begin(o, getWin) {
  const { app, ipcMain, BrowserWindow, shell, dialog, net } = require('electron');
  const log = o.log || console.log;
  const root = app.getPath('userData');
  const dir = path.join(root, 'plugins');
  const file = path.join(root, 'plugins.json');
  // A dev checkout may try another store (tools/build.js of twindesk-plugins makes one); a built app never does.
  const dev = !app.isPackaged && process.env.TWINDESK_PLUGIN_STORE ? { base: process.env.TWINDESK_PLUGIN_STORE, key: process.env.TWINDESK_PLUGIN_KEY || undefined } : {};

  const cfg = (() => {
    let v = {};
    try { v = obj(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) { /* no plugins yet */ }
    const installed = {};
    for (const [id, p] of Object.entries(obj(v.installed))) if (/^[a-z][a-z0-9-]{1,39}$/.test(id) && p && typeof p.version === 'string') installed[id] = { version: p.version, name: String(p.name || id).slice(0, 60), source: p.source === 'store' ? 'store' : 'manual', on: p.on === true };
    // The computers a plugin's rows say something else than "Always allowed" for: {plugin id: {device id: {how, until, name}}}.
    const access = {};
    for (const [id, devs] of Object.entries(obj(v.access))) {
      if (!installed[id]) continue;
      const ok = Object.entries(obj(devs)).filter(([dev, a]) => dev.length <= 100 && a && typeof a === 'object');
      // One that can't be read stays not allowed: a damaged file never lets anyone in.
      access[id] = Object.fromEntries(ok.map(([dev, a]) => [dev, { how: a.how === 'hour' && Number.isSafeInteger(a.until) ? 'hour' : 'no', until: Number.isSafeInteger(a.until) ? a.until : 0, name: String(a.name || '').slice(0, 100) }]));
    }
    // What the person said of the capabilities a plugin has to ask for: {plugin id: {capability: {how, until}}}. What can't be read asks again.
    const grants = {};
    for (const [id, caps] of Object.entries(obj(v.grants))) {
      if (!installed[id]) continue;
      grants[id] = Object.fromEntries(Object.entries(obj(caps)).filter(([, a]) => a && (['always', 'no'].includes(a.how) || (a.how === 'hour' && Number.isSafeInteger(a.until)))).map(([cap, a]) => [cap, { how: a.how, until: a.how === 'hour' ? a.until : 0 }]));
    }
    return { installed, access, grants, settings: obj(v.settings), secrets: obj(v.secrets), manual: v.manual === true, serial: Number.isSafeInteger(v.serial) ? v.serial : 0 };
  })();
  const save = () => {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  };

  let host = null;
  let win = null;
  let opened = { known: [], accent: '', icons: {} };
  let list = null; // the store's plugins that fit here, once asked
  let listError = '';
  let working = ''; // the id being installed
  let pushTimer = null;
  let quitting = false;
  let loaded = null; // what the main window was loaded with (query())
  let windows = null; // plugin-windows.js, once a plugin has a window
  let services = null; // plugin-services.js, once a plugin has one of its capabilities
  const changed = new Set(); // plugins the main window hasn't heard of yet
  let mainTimer = null;
  let arm = () => {};
  let told = false; // the main window: that a restart is needed

  const push = (id) => {
    if (loaded && (loaded !== '[]' || restart() !== told)) { // the main window shows something of a plugin, or waits for a restart
      if (id) changed.add(id);
      mainTimer ||= setTimeout(() => {
        mainTimer = null;
        const w = getWin();
        if (w && !w.isDestroyed()) w.webContents.send('plugins-ui', { restart: told = restart(), changed: [...changed] });
        changed.clear();
      }, 60);
    }
    if (!win || pushTimer) return;
    pushTimer = setTimeout(() => { pushTimer = null; if (win && !win.isDestroyed()) win.webContents.send('plugins', view()); }, 60);
  };
  const may = (id) => { const p = cfg.installed[id]; return !!p && p.on && (p.source === 'store' || cfg.manual); };

  // What the plugins that are on add to the main window (manifest contributes).
  const manifestOf = (id) => { try { return require('./plugin-model.js').manifest(JSON.parse(fs.readFileSync(path.join(dir, id, 'twindesk-plugin.json'), 'utf8'))).m || null; } catch (_) { return null; } };
  function contributions() {
    const out = [];
    for (const id of Object.keys(cfg.installed).filter(may)) {
      let adds = false; // most add nothing here: known without loading what checks a manifest
      try { adds = !!JSON.parse(fs.readFileSync(path.join(dir, id, 'twindesk-plugin.json'), 'utf8')).contributes; } catch (_) { /* gone from the disk */ }
      const m = adds && manifestOf(id);
      if (m && m.id === id && m.contributes && require('./plugin-model.js').fit(m, o.system, app.getVersion()).ok) {
        const { themes, ...c } = m.contributes; // themes need no restart: setLooks()
        if (c.pages.length || c.cards.length || c.general.length) out.push({ id, name: m.name, v: m.version, ...c });
      }
    }
    return out;
  }
  // The themes of the plugins that are on (General › Appearance › Style): colours only, and no code. Read once per plugin,
  // then when one is installed, switched or uninstalled; the window changes at once.
  const themes = new Map(); // plugin id → its themes
  const codeless = new Set(); // the plugins with nothing to run
  const Look = require('./look.js');
  function readLooks(id) {
    themes.delete(id);
    codeless.delete(id);
    let has = false;
    try { has = may(id) && !!JSON.parse(fs.readFileSync(path.join(dir, id, 'twindesk-plugin.json'), 'utf8')).contributes.themes; } catch (_) { /* none */ }
    const m = has && manifestOf(id);
    if (!m || m.id !== id || !m.contributes || !m.contributes.themes || !require('./plugin-model.js').fit(m, o.system, app.getVersion()).ok) return;
    themes.set(id, m.contributes.themes.map((x) => ({ ...x, id: `${id}/${x.id}` })));
    if (!m.main) codeless.add(id);
  }
  const looks = () => [...themes.values()].flat();
  function setLooks(id) {
    const was = JSON.stringify(looks());
    readLooks(id);
    if (JSON.stringify(looks()) === was) return;
    Look.setSkins(looks());
    try { o.deps().actions.setLook({}); } catch (_) { /* the window isn't there yet */ }
  }
  function query() {
    try {
      const list = contributions();
      loaded = JSON.stringify(list);
      return { ...(list.length ? { plug: loaded } : {}), ...(themes.size ? { skins: JSON.stringify(looks()), themeAccent: Look.themeAccent(obj(obj(o.deps ? o.deps() : {}).settings).ui?.themeAccent) } : {}) };
    } catch (e) { log('[plugins] ' + errText(e)); loaded = '[]'; return {}; }
  }
  const restart = () => loaded !== null && JSON.stringify(contributions()) !== loaded;
  const stale = (id) => { const mine = (l) => JSON.stringify(l.find((x) => x.id === id) || null); return loaded !== null && mine(contributions()) !== mine(JSON.parse(loaded)); };

  function theWindows() {
    if (!windows) windows = new (require('./plugin-windows.js').PluginWindows)({ host: () => host, mainWin: getWin, language: o.language, accent: () => opened.accent, log });
    return windows;
  }
  // ctx.control.plugins: the switches of the Plugins window.
  const theirs = () => ({
    list: () => Object.entries(cfg.installed).map(([id, p]) => ({ id, name: p.name, version: p.version, source: p.source, on: p.on, running: !!host && host.view(id).running })),
    set: (id, on) => {
      const p = Object.hasOwn(cfg.installed, id) ? cfg.installed[id] : null;
      if (!p) return { ok: false, why: 'No such plugin' };
      if (on && p.source !== 'store' && !cfg.manual) return { ok: false, why: 'Developer mode is off' };
      if (p.on === on) return { ok: true, restart: restart() };
      p.on = on;
      save();
      setImmediate(() => { if (on) run(id); else stop(id); }); // it may be the one that asked
      return { ok: true, restart: restart() };
    },
  });
  function v2(cap, h) {
    if (!services) services = new (require('./plugin-services.js').PluginServices)({ system: o.system, deps: o.deps || (() => ({})), net: () => host && host.net, windows: theWindows, plugins: theirs, log });
    return services.v2(cap, h);
  }

  function theHost() {
    if (host) return host;
    const { PluginHost } = require('./plugin-host.js');
    const Seal = require('./seal.js');
    const parent = () => (win && !win.isDestroyed() ? win : getWin() || undefined);
    host = new PluginHost({
      system: o.system, version: app.getVersion(), dir, dataDir: path.join(root, 'plugin-data'), push, log,
      store: {
        settings: (id) => cfg.settings[id],
        saveSettings: (id, v) => { cfg.settings[id] = v; save(); },
        access: (id) => cfg.access[id],
        saveAccess: (id, devs) => { if (Object.keys(devs).length) cfg.access[id] = devs; else delete cfg.access[id]; save(); },
        grants: (id) => cfg.grants[id],
        saveGrants: (id, caps) => { if (Object.keys(caps).length) cfg.grants[id] = caps; else delete cfg.grants[id]; save(); },
        secret: (id, key) => Seal.unseal(obj(cfg.secrets[id])[key]),
        saveSecret: (id, key, text) => { cfg.secrets[id] = { ...obj(cfg.secrets[id]), [key]: Seal.seal(text) }; if (!text) delete cfg.secrets[id][key]; save(); },
      },
      services: {
        name: o.name, id: o.id, language: o.language,
        notify: (title, body, onClick) => { const { Notification } = require('electron'); const n = new Notification({ title, body }); if (onClick) n.on('click', onClick); n.show(); },
        open: (t) => (/^https?:\/\//i.test(t) ? shell.openExternal(t) : path.isAbsolute(t) ? shell.openPath(t) : Promise.resolve('')),
        openPage,
        ask: (id, name, cap, q) => theWindows().allow(id, name, cap, q),
        v2, stopped: (id) => { if (windows) windows.stop(id); },
        pick: async ({ folders = false } = {}) => { const r = await dialog.showOpenDialog(parent(), { properties: [...(folders ? ['openDirectory', 'createDirectory'] : ['openFile']), 'multiSelections'] }); return r.canceled ? [] : r.filePaths; },
        received: () => { // General › Received files; the Mac's own name for it is files.folder
          const s = obj((o.deps ? o.deps() : {}).settings), f = o.system === 'mac' && obj(s.files).folder;
          return f || require('./received.js').receivedDir(s, app.getPath('downloads'));
        },
        clipboard: { read: async () => require('electron').clipboard.readText(), write: (t) => require('electron').clipboard.writeText(String(t || '')) },
      },
    });
    host.attach(o.hub ? { hub: o.hub } : { link: o.link });
    require('./web/pluginnet.js').whenReady((n) => host.attachWeb(n));
    return host;
  }
  const run = (id) => { setLooks(id); if (may(id) && !quitting && !codeless.has(id)) theHost().run(id); arm(); push(id); };
  const stop = (id) => { if (!quitting) setLooks(id); if (host) host.stop(id); push(id); };

  // ---- the store ----

  let asking = null;
  function refresh() {
    asking ||= (async () => {
      const Store = require('./plugin-store.js');
      try {
        const index = await Store.fetchIndex({ fetch: (u, x) => net.fetch(u, x), minSerial: dev.base ? 0 : cfg.serial, ...dev });
        if (!dev.base && index.serial !== cfg.serial) { cfg.serial = index.serial; save(); }
        list = Store.pick(index, o.system, process.arch, app.getVersion());
        listError = '';
        putCounts();
        keepIcons();
      } catch (e) { listError = errText(e); log('[plugins] store: ' + listError); }
    })().finally(() => { asking = null; push(); });
    return asking;
  }
  // The downloads as they are now: only for someone looking (the window opens, or Refresh), at most once a minute.
  let counted = {};
  let countedAt = 0;
  const putCounts = () => { for (const e of list || []) if (Object.hasOwn(counted, e.id) && counted[e.id] > (e.downloads || 0)) e.downloads = counted[e.id]; };
  async function count() {
    if (Date.now() - countedAt < 60 * 1000) return;
    countedAt = Date.now();
    try {
      counted = await require('./plugin-store.js').counts({ fetch: (u, x) => net.fetch(u, x), ...(dev.base ? { url: dev.base + 'releases' } : {}) });
      putCounts();
      push();
    } catch (e) { log('[plugins] downloads: ' + errText(e)); } // the store's own numbers stay
  }
  // The installed plugins' icons, for when the store can't be reached. Only the Plugins window reads them.
  const iconFile = path.join(root, 'plugin-icons.json');
  let kept = null;
  const keptIcons = () => { if (!kept) { try { kept = obj(JSON.parse(fs.readFileSync(iconFile, 'utf8'))); } catch (_) { kept = {}; } } return kept; };
  function keepIcons() {
    const now = Object.fromEntries((list || []).filter((e) => cfg.installed[e.id] && e.icon).map((e) => [e.id, e.icon]));
    if (JSON.stringify(now) === JSON.stringify(keptIcons())) return;
    kept = now;
    fs.writeFile(iconFile, JSON.stringify(now), () => {});
  }
  // An icon.svg or icon.png in a plugin's folder: one loaded in developer mode.
  function ownIcon(id) {
    for (const [f, type] of [['icon.svg', 'svg+xml'], ['icon.png', 'png']]) {
      try { const b = fs.readFileSync(path.join(dir, id, f)); if (b.length <= 64 * 1024) return `data:image/${type};base64,${b.toString('base64')}`; } catch (_) { /* none */ }
    }
    return '';
  }
  function icons() {
    const out = {};
    for (const e of list || []) if (e.icon) out[e.id] = e.icon;
    for (const id of Object.keys(cfg.installed)) out[id] = (cfg.installed[id].source === 'store' && (out[id] || keptIcons()[id])) || ownIcon(id);
    return out;
  }
  // What a plugin's page shows besides the lists: its README and which pictures it has.
  function about(id) {
    const e = (list || []).find((x) => x.id === id);
    const p = cfg.installed[id];
    if (e && !(p && p.source === 'manual')) return { text: e.about, pictures: e.pictures.map((x) => x.text) };
    let text = '';
    if (p) try { text = require('./plugin-model.js').about(fs.readFileSync(path.join(dir, id, 'README.md'), 'utf8')); } catch (_) { /* none */ }
    return { text, pictures: [] };
  }
  async function picture(id, n) {
    const e = (list || []).find((x) => x.id === id);
    const p = e && e.pictures[n];
    if (!p) return '';
    return require('./plugin-store.js').picture({ fetch: (u, x) => net.fetch(u, x), picture: p, ...(dev.base ? { base: dev.base } : {}) });
  }
  const updateOf = (id) => {
    const p = cfg.installed[id];
    const e = p && p.source === 'store' && list ? list.find((x) => x.id === id && x.version) : null;
    return e && require('./plugin-model.js').compare(e.version, p.version) > 0 ? e : null;
  };

  // A program of the plugin may take a moment to let go of its folder (Windows).
  async function settle(fn) {
    for (let i = 0; ; i++) {
      try { return await fn(); } catch (e) { if (i >= 20 || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e; }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  // Puts a plugin in place: made beside it first, so a failure leaves the one that was there, still running. The mouse
  // and keyboard go on meanwhile (this is the main process): its files are written, copied and deleted asynchronously.
  async function place(source, fill, want) {
    const M = require('./plugin-model.js');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    // One left by a TwinDesk that closed meanwhile (one install at a time: act).
    for (const n of fs.readdirSync(dir)) if (n.startsWith('.new-')) await fs.promises.rm(path.join(dir, n), { recursive: true, force: true }).catch(() => {});
    const tmp = fs.mkdtempSync(path.join(dir, '.new-'));
    let id = '';
    let old = '';
    try {
      await fill(tmp);
      if (quitting) throw new Error('TwinDesk is closing');
      const r = M.manifest(JSON.parse(fs.readFileSync(path.join(tmp, 'twindesk-plugin.json'), 'utf8')));
      if (!r.ok) throw new Error(r.why);
      if (want && (r.m.id !== want.id || r.m.version !== want.version)) throw new Error('The download isn’t the plugin the store lists');
      const fit = M.fit(r.m, o.system, app.getVersion());
      if (!fit.ok) throw new Error(fit.why);
      id = r.m.id;
      const to = path.join(dir, id);
      stop(id);
      if (fs.existsSync(to)) { old = path.join(dir, `.old-${id}-${Date.now()}`); await settle(() => fs.renameSync(to, old)); }
      try { await settle(() => fs.renameSync(tmp, to)); } catch (e) { if (old) { fs.renameSync(old, to); old = ''; } throw e; }
      const had = cfg.installed[id];
      cfg.installed[id] = { version: r.m.version, name: r.m.name, source, on: had ? had.on : true };
      save();
      log(`[plugins] ${id} ${r.m.version} installed (${source})`);
      return { ok: true };
    } finally {
      for (const d of [tmp, old]) if (d) await settle(() => fs.promises.rm(d, { recursive: true, force: true })).catch(() => {});
      if (id) run(id); // the new one, or the one that was there
    }
  }

  async function install(id) {
    if (!list) await refresh();
    const e = (list || []).find((x) => x.id === id && x.version);
    if (!e) throw new Error(listError || 'It isn’t in the plugin store');
    const Store = require('./plugin-store.js');
    const buf = await Store.download({ fetch: (u, x) => net.fetch(u, x), entry: e });
    return place('store', (tmp) => Store.unzip(buf, tmp), e);
  }

  async function manual() {
    if (!cfg.manual) throw new Error('off');
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'TwinDesk plugin', extensions: ['tdplugin', 'json'] }] });
    if (r.canceled || !r.filePaths[0]) return { ok: true };
    const f = r.filePaths[0];
    if (/\.tdplugin$/i.test(f)) return place('manual', async (tmp) => require('./plugin-store.js').unzip(await fs.promises.readFile(f), tmp));
    if (path.basename(f) !== 'twindesk-plugin.json') throw new Error('Pick a .tdplugin file, or the twindesk-plugin.json of a plugin’s folder');
    return place('manual', (tmp) => fs.promises.cp(path.dirname(f), tmp, { recursive: true, filter: (s) => !/[\\/](\.git|node_modules)$/.test(s) }));
  }

  async function uninstall(id) {
    if (!cfg.installed[id]) return { ok: false };
    stop(id);
    await settle(() => fs.rmSync(path.join(dir, id), { recursive: true, force: true }));
    await settle(() => fs.rmSync(path.join(root, 'plugin-data', id), { recursive: true, force: true }));
    delete cfg.installed[id];
    setLooks(id);
    delete cfg.settings[id];
    delete cfg.access[id];
    delete cfg.grants[id];
    delete cfg.secrets[id];
    save();
    log(`[plugins] ${id} uninstalled`);
    push(id);
    return { ok: true };
  }

  // ---- the features that come with TwinDesk ----

  // Professional has Login & UAC and Phone unlock built in; the standard build only has their pages.
  const pro = () => fs.existsSync(path.join(__dirname, 'fullkvm', 'svc-link.js'));
  function features() {
    const Mods = require('./modules.js');
    const v = obj(o.modules());
    const fixed = pro() ? [...BASIC, 'fullkvm', 'phoneunlock'] : BASIC;
    return Mods.LIST.filter((m) => opened.known.includes(m.id)).map((m) => ({
      id: m.id, label: m.label, fixed: fixed.includes(m.id), pro: !pro() && ['fullkvm', 'phoneunlock'].includes(m.id),
      on: !(v.off || []).includes(m.id), gone: (v.gone || []).includes(m.id),
      restart: (v.off || []).includes(m.id) !== (v.atStart || []).includes(m.id),
    }));
  }
  async function feature(id, on, gone) {
    const f = features().find((x) => x.id === id);
    const w = getWin();
    if (!f || (gone && (on || f.fixed))) return { ok: false };
    if (!w || w.isDestroyed()) throw new Error('Open TwinDesk’s window first');
    w.webContents.send('plugins-feature', { id, on, gone });
    for (let i = 0; i < 40; i++) { // the main window switches it, then saves
      const x = features().find((y) => y.id === id);
      if (x.on === on && x.gone === gone) return { ok: true };
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('Open TwinDesk’s window first');
  }

  // ---- the windows ----

  // A plugin's page: its place in TwinDesk's sidebar (there after a restart). A window of its own only for one without.
  function openPage(id) {
    const m = manifestOf(id);
    const p = m && m.contributes && m.contributes.pages[0];
    const { goTab } = o.deps ? o.deps() : {};
    if (!p || !goTab) return theWindows().openPage(id);
    if (stale(id)) return false;
    goTab(`p-${id}-${p.id}`);
    return true;
  }

  function view() {
    const plugins = Object.entries(cfg.installed).map(([id, p]) => {
      const v = host && !codeless.has(id) ? host.view(id) : { running: false, error: '', cards: [], settings: [], values: {}, devices: null, grants: [] };
      const m = manifestOf(id); // null: gone from the disk
      const u = updateOf(id);
      return {
        id, ...p, ...v, themes: (themes.get(id) || []).map((x) => ({ id: x.id, name: x.name, using: obj(obj(o.deps ? o.deps() : {}).settings).ui?.style === x.id })), theme: !!m && require('./plugin-model.js').onlyThemes(m), blocked: p.source === 'manual' && !cfg.manual, missing: !m, unfit: m ? require('./plugin-model.js').fit(m, o.system, app.getVersion()).why : '',
        description: m ? m.description : '', author: m ? m.author : '', license: m ? m.license : '', needs: m ? [...m.needs, ...m.wants] : [], systems: m ? m.platforms : [], homepage: m ? m.homepage : '', html: !!(m && m.page && m.page.html), tab: !!(m && m.contributes && m.contributes.pages.length), adds: !!(m && m.contributes), restart: !!(m && m.contributes) && stale(id), needs: m ? [...m.needs, ...m.wants] : [],
        update: u ? { version: u.version, notes: u.notes, needs: u.needs.filter((c) => !m || ![...m.needs, ...m.wants].includes(c)) } : null,
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    const caps = Object.fromEntries(Object.entries(require('./plugin-model.js').CAPS).map(([k, c]) => [k, c.label]));
    return { features: features(), plugins, store: list && list.map((e) => ({ ...e, url: undefined, sha256: undefined, icon: undefined, about: undefined, pictures: undefined, installed: !!cfg.installed[e.id] })), storeError: listError, manual: cfg.manual, working, caps, system: o.system, restart: restart() };
  }

  const lock = (w) => {
    w.setMenuBarVisibility(false);
    w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    w.webContents.on('will-navigate', (e) => e.preventDefault());
  };

  // The main window's own icons for the features: {id: [an SVG path, the tile's colour, the icon's name in shared/ui-icons.js]}.
  const featureIcons = (v) => Object.fromEntries(Object.entries(obj(v)).filter(([k, x]) => /^[a-z]{1,30}$/.test(k) && Array.isArray(x) && /^[MmLlHhVvCcSsQqTtAaZz\d\s.,-]{1,2000}$/.test(x[0]) && /^linear-gradient\([\w#\s.,%-]{1,100}\)$/.test(x[1]) && (x[2] === undefined || /^[\w-]{1,30}$/.test(x[2]))));

  function open(a) {
    if (a && Array.isArray(a.known)) opened = { known: a.known.filter((x) => typeof x === 'string'), accent: /^#[0-9a-f]{6}$/i.test(a.accent || '') ? a.accent : '', icons: featureIcons(a.icons) };
    const show = a && /^[a-z][a-z0-9-]{1,39}$/.test(a.show || '') ? a.show : ''; // one plugin's page
    if (win && !win.isDestroyed()) { win.show(); win.focus(); if (show) win.webContents.send('plugins-show', show); return; }
    win = new BrowserWindow({
      width: 840, height: 680, minWidth: 560, minHeight: 420, show: false, title: 'Plugins & Modules', autoHideMenuBar: true,
      backgroundColor: require('electron').nativeTheme.shouldUseDarkColors ? '#151518' : '#eef0f7',
      webPreferences: { preload: path.join(__dirname, 'plugins-preload.js'), contextIsolation: true, sandbox: true },
    });
    lock(win);
    win.once('ready-to-show', () => { if (win) win.show(); });
    win.on('closed', () => { win = null; clearTimeout(pushTimer); pushTimer = null; });
    win.loadFile(path.join(__dirname, 'plugins-window.html'), { query: { language: o.language(), accent: opened.accent, ...(show ? { show } : {}) } });
    refresh();
    count();
  }

  async function act(a) {
    const id = String(a.id || '');
    const p = cfg.installed[id];
    switch (a.do) {
      case 'get': return { ok: true };
      case 'icons': return { ok: true, plugins: icons(), features: opened.icons };
      case 'about': return { ok: true, ...about(id) };
      case 'picture': return { ok: true, src: await picture(id, Number(a.n)) };
      case 'refresh': await Promise.all([refresh(), count()]); return { ok: true };
      case 'install': case 'update': case 'manual': {
        if (working) return { ok: false, error: '' };
        working = a.do === 'manual' ? '*' : id;
        push();
        try { return a.do === 'manual' ? await manual() : await install(id); } finally { working = ''; }
      }
      case 'uninstall': return uninstall(id);
      case 'theme': // Use, on a theme
        if (!looks().some((x) => x.id === a.theme)) return { ok: false };
        await o.deps().actions.setLook({ style: a.theme });
        return { ok: true };
      case 'set':
        if (!p) return { ok: false };
        p.on = a.on === true;
        save();
        if (p.on) run(id); else stop(id);
        return { ok: true };
      case 'allowManual':
        cfg.manual = a.on === true;
        save();
        for (const [k, x] of Object.entries(cfg.installed)) if (x.source === 'manual') { if (may(k)) run(k); else stop(k); }
        return { ok: true };
      case 'setting': return { ok: !!host && host.setSettings(id, { [String(a.key)]: a.value }) };
      case 'allow': return { ok: !!host && host.allow(id, String(a.device), String(a.how)) };
      case 'grant': return { ok: !!host && host.grant(id, String(a.cap), String(a.how)) };
      case 'call': return host ? host.callFrom(id, String(a.op), a.args) : { ok: false, error: 'off' };
      case 'page': return { ok: !!host && openPage(id) };
      case 'feature': return feature(id, a.on === true, a.gone === true);
      case 'relaunch': app.relaunch({ args: process.argv.slice(1).filter((x) => x !== '--hidden') }); app.quit(); return { ok: true };
      default: return { ok: false };
    }
  }

  // The main window: opening the Plugins window (General › Plugins & Modules), and what plugins draw there (ui-plugins.js).
  async function fromMain(a) {
    if (a.do === 'open') { open(a); return null; }
    const id = String(a.id || '');
    if (a.do === 'restart') return { restart: restart() };
    if (!loaded || loaded === '[]' || !cfg.installed[id]) return null;
    if (/^#[0-9a-f]{6}$/i.test(a.accent || '')) opened.accent = a.accent;
    switch (a.do) {
      case 'state': return { on: may(id) };
      case 'set': return theirs().set(id, a.on === true); // the switch on its page
      case 'surface': return { on: may(id), ...(host ? host.surface(id, String(a.kind), String(a.what)) : { running: false, error: '', cards: [] }) };
      case 'call': return host ? host.callFrom(id, String(a.op), a.args) : { ok: false, error: 'off' };
      case 'view': return { ok: !!host && (a.rect || windows ? theWindows().view(id, String(a.what), a.rect && typeof a.rect === 'object' ? a.rect : null) : false) };
      default: return null;
    }
  }

  ipcMain.handle('plugins', async (e, a) => {
    if (!a || typeof a !== 'object') return null;
    const main = getWin();
    if (main && !main.isDestroyed() && e.sender === main.webContents) { try { return await fromMain(a); } catch (x) { return { ok: false, error: errText(x) }; } }
    if (!win || e.sender !== win.webContents) return null;
    let r;
    if (['icons', 'about', 'picture'].includes(a.do)) { try { return await act(a); } catch (x) { return { ok: false, error: errText(x) }; } }
    try { r = await act(a); } catch (x) { r = { ok: false, error: errText(x) }; }
    return { ...r, view: view() };
  });
  // ---- at start ----

  const timers = [];
  const keep = (t) => { if (t.unref) t.unref(); timers.push(t); };
  const ids = Object.keys(cfg.installed);
  for (const id of ids) readLooks(id);
  if (themes.size) Look.setSkins(looks());
  if (ids.some(may)) keep(setTimeout(() => { for (const id of ids) if (cfg.installed[id]) run(id); }, RUN_AFTER));
  // Updates of store plugins, with the app's own checks: only when there is one, and not when those are off.
  const check = async () => {
    if (!Object.values(cfg.installed).some((p) => p.source === 'store') || !o.updates()) return;
    const had = new Set(Object.keys(cfg.installed).filter(updateOf));
    await refresh();
    const now = Object.keys(cfg.installed).filter((id) => updateOf(id) && !had.has(id));
    if (now.length) log('[plugins] updates: ' + now.join(', '));
  };
  let armed = false;
  arm = () => { if (armed) return; armed = true; keep(setTimeout(check, CHECK_AFTER)); keep(setInterval(check, CHECK_EVERY)); }; // no plugin: no timer
  if (ids.length) arm();
  app.on('before-quit', () => { quitting = true; for (const t of timers) { clearTimeout(t); clearInterval(t); } if (host) host.stopAll(); if (services) services.stop(); });
  // `twindesk --plugin=<id>/<name>` (ctx.shortcuts.command, Linux): for the TwinDesk that is open. true: it was one.
  const argv = (list) => {
    const m = /^--plugin=([a-z][a-z0-9-]{1,39}\/[a-z][a-z0-9-]{0,19})$/.exec((list || []).find((x) => typeof x === 'string' && x.startsWith('--plugin=')) || '');
    if (m && services) services.runCommand(m[1]);
    return !!m;
  };
  return { open, query, argv };
}

module.exports = { start, BASIC };
