// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone apps page's own requests, through wireless debugging (loaded the first time one comes): the
// apps of the phone's work profile and cloned apps, an app's details, and managing it (Force stop, Clear
// storage, Turn off and on, Uninstall, Remove and Restore). docs/phone-apps.md.
//   const pa = forBridge({ bridge: () => PhoneBridge, views: () => PhoneViews, settings: () => settings.phone, save: (partial) => {} })
//   await pa.act({ a, dev, id, … }) → { ok, error?, … }
//     users | list | info | appInfo | pin | manage {on} | stop | clear | off | on | uninstall {keepData} | remove | restore
// What changes an app runs only with "Manage this phone's apps" on for that phone, never for what the
// phone needs (guard()), and with `sure` for what loses something. Every id is checked here, not in the page.
'use strict';

const P = require('./protocol.js');
const Users = require('./phoneusers.js');
const { SysApps, parseLists, kept } = require('./sysapps.js');

const PROFILES_MS = 4000; // the phone's own list of its profiles' apps, with their icons
const ROLES_MS = 60000; // what the phone uses, as Manage… shows it; before a change it's always asked again
const NO_ADB = 'Turn on wireless debugging for the phone first';
const LOSES = new Set(['clear', 'off', 'uninstall', 'remove']); // asked again in the page
const CHANGES = new Set(['stop', 'on', 'restore', ...LOSES]);
const HOME = ['-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.HOME'];
const LAUNCHER = ['-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER'];

// adb's arguments after `-s <serial> shell`, one by one: pkg and user are checked before.
const ARGS = {
  stop: (pkg, u) => ['am', 'force-stop', '--user', u, pkg],
  clear: (pkg, u) => ['pm', 'clear', '--user', u, pkg],
  off: (pkg, u) => ['pm', 'disable-user', '--user', u, pkg],
  on: (pkg, u) => ['pm', 'enable', '--user', u, pkg],
  uninstall: (pkg, u, keep) => ['pm', 'uninstall', ...(keep ? ['-k'] : []), '--user', u, pkg],
  appInfo: (pkg, u) => ['am', 'start', '--user', u, '-a', 'android.settings.APPLICATION_DETAILS_SETTINGS', '-d', `package:${pkg}`],
};
const argsFor = (a, pkg, user, keep = false) => ARGS[a](pkg, String(user), keep);

// `dumpsys package <pkg>`: the app's version, whether it came with the phone, and its state for a user.
function parsePackage(out, pkg, user = 0) {
  const text = String(out || '');
  const from = text.indexOf(`Package [${pkg}]`);
  if (from < 0) return null;
  const rest = text.slice(from);
  const end = rest.search(/\n(?:Hidden system packages|Queries|Package Changes|Shared users):/); // the version it came with is below
  const part = end > 0 ? rest.slice(0, end) : rest;
  const u = new RegExp(`^\\s*User ${user}:(.*)$`, 'm').exec(part);
  const flag = (name) => (u && (new RegExp(`\\b${name}=(\\w+)`).exec(u[1]) || [])[1]) || '';
  const flags = (/^\s*(?:pkgF|f)lags=\[([^\]]*)\]/m.exec(part) || [])[1] || '';
  const enabled = Number(flag('enabled')) || 0;
  return {
    version: ((/^\s*versionName=(.*)$/m.exec(part) || [])[1] || '').trim().slice(0, 60),
    system: /\bSYSTEM\b/.test(flags),
    state: !u || flag('installed') !== 'true' ? 'removed' : enabled >= 2 ? 'off' : 'on',
    stopped: flag('stopped') === 'true',
  };
}

// `dumpsys diskstats`: what Android counted last (once a day), without asking for each app.
function parseSize(out, pkg) {
  const list = (name) => { try { return JSON.parse((new RegExp(`^${name}: (\\[.*\\])\\s*$`, 'm').exec(String(out || '')) || [])[1]); } catch (_) { return []; } };
  const i = list('Package Names').indexOf(pkg);
  if (i < 0) return null;
  const at = (name) => Number(list(name)[i]) || 0;
  return { app: at('App Sizes'), data: at('App Data Sizes') + at('Cache Sizes') };
}

// The packages the phone uses now as its home screen, keyboard, SMS and phone app and WebView.
// null: it couldn't say, and then nothing is changed.
function parseRoles({ home, homes, keyboard, sms, dialer, webview }, user = 0) {
  const pkg = (line) => { const m = /^\s*([A-Za-z][\w.]*)\/[\w.$]+/.exec(line); return m ? m[1] : ''; };
  const last = (out) => String(out || '').trim().split('\n').pop().trim();
  const out = new Set();
  let h = pkg(last(home));
  if (h === 'android') h = ''; // no default picked: the chooser answers
  if (h) out.add(h);
  else for (const c of Users.parseActivities(homes)) out.add(c.split('/')[0]);
  if (!out.size) return null;
  const k = last(keyboard);
  const kb = pkg(k);
  if (kb) out.add(kb);
  else if (user === 0 || (k && k !== 'null')) return null;
  let said = false;
  for (const one of [sms, dialer]) {
    for (const line of one) {
      if (line === null) continue; // that way of asking isn't on this Android
      said = true;
      for (const p of String(line).split(/[\n,;]/).map((x) => x.trim())) if (Users.PKG.test(p)) out.add(p);
    }
  }
  if (!said) return null;
  const w = /Current WebView package[^:]*:\s*\(?([\w.]+)/.exec(String(webview || ''));
  if (w && Users.PKG.test(w[1])) out.add(w[1]);
  return out;
}

function why(r, fallback) {
  const text = `${r.out || ''}\n${r.err || ''}`.trim();
  if (/SecurityException|does not have permission|not allowed|Permission Denial/i.test(text)) return 'The phone didn’t allow it';
  if (/DEVICE_POLICY|OWNER_BLOCKED|device admin/i.test(text)) return 'The phone keeps this app: it’s a device admin there, or whoever manages the phone blocks it';
  return text.split('\n').pop().trim().slice(0, 200) || fallback;
}

class PhoneApps {
  // phone: () → { adb, serial, dev, phone } (dev: the phone's device id; phone: phone.js) or null
  constructor({ phone, views, settings, save }) {
    Object.assign(this, { phone, views, settings, save });
    this.kept = null; // {dev, of (its session), users, sizes, roles}: what was asked in this phone's session, not asked again
  }

  managed(dev) {
    const l = (this.settings() || {}).manageApps;
    return !!dev && Array.isArray(l) && l.includes(dev);
  }

  async act(o) {
    if (!o || typeof o !== 'object') return { ok: false, error: '' };
    const c = this.phone();
    if (!c || !c.dev) return { ok: false, error: 'No phone is connected' };
    if (o.dev !== undefined && o.dev !== c.dev) return { ok: false, error: 'Another phone is shown now' };
    if (o.a === 'manage') return this._manage(c.dev, o.on === true);
    if (o.a === 'pin') {
      const v = this.views && this.views();
      if (!Users.KEY.test(String(o.id || '')) || !v || !v.pin) return { ok: false, error: '' };
      v.pin(o.id, String(o.name || o.id).slice(0, 100));
      return { ok: true };
    }
    if (!c.adb || !c.serial) return { ok: false, error: NO_ADB };
    const run = (...args) => c.adb.run(['-s', c.serial, 'shell', ...args], { timeout: 20000 });
    if (!this.kept || this.kept.dev !== c.dev || this.kept.of !== c.of) this.kept = { dev: c.dev, of: c.of, users: null, sizes: null, roles: new Map() };
    if (o.a === 'users') {
      if (!this.kept.users || o.fresh === true) {
        const r = await this._users(c, run);
        if (!r.ok) return r;
        this.kept.users = r;
      }
      return this.kept.users;
    }
    if (o.a === 'list') return this._list(run);
    const k = Users.parseKey(o.id);
    if (!k) return { ok: false, error: 'Not a package name' };
    if (o.a === 'info') return this._info(run, k, c.dev);
    if (o.a === 'appInfo') {
      const r = await run(...argsFor('appInfo', k.pkg, k.user));
      return r.code === 0 && !/Error|Exception/i.test(`${r.out}${r.err}`) ? { ok: true } : { ok: false, error: why(r, 'The phone didn’t answer') };
    }
    if (CHANGES.has(o.a)) return this._change(c, run, k, o);
    return { ok: false, error: '' };
  }

  _manage(dev, on) {
    const l = ((this.settings() || {}).manageApps || []).filter((x) => x !== dev);
    this.save({ manageApps: on ? [...l, dev].slice(-32) : l });
    return { ok: true, on };
  }

  // The apps with an icon of every other user that's running.
  async _users(c, run) {
    const l = await run('pm', 'list', 'users');
    if (!/UserInfo\{/.test(l.out || '')) return { ok: false, error: why(l, 'The phone didn’t answer'), users: [], apps: [] };
    // A phone with one user, as most are: that was all.
    const users = /UserInfo\{[1-9]/.test(l.out) ? Users.parseUsers(l.out, (await run('dumpsys', 'user')).out) : [];
    if (c.phone) c.phone.users = users;
    const found = [];
    for (const u of users) {
      if (u.state) continue;
      const user = String(u.id);
      const r = await run('cmd', 'package', 'query-activities', '--brief', '--user', user, ...LAUNCHER);
      if (/SecurityException|does not have permission|INTERACT_ACROSS/i.test(`${r.out}${r.err}`)) { u.state = 'refused'; continue; }
      let pkgs = Users.parseActivities(r.out).map((x) => x.split('/')[0]);
      if (u.kind === 'clone') { // the space holds the phone's own apps too: only what was cloned
        const own = await run('pm', 'list', 'packages', '-3', '--user', user);
        const mine = new Set(String(own.out || '').split('\n').map((x) => x.trim().replace(/^package:/, '')));
        pkgs = pkgs.filter((p) => mine.has(p));
      }
      for (const pkg of pkgs) {
        if (/^com\.twindesk\.android(\.full)?$/.test(pkg)) continue;
        found.push({ id: Users.keyOf(pkg, u.id), pkg, user: u.id, kind: u.kind });
      }
    }
    // Names and icons: the phone's own apps have a cloned one's; the rest are asked for, once.
    if (c.profiles && found.some((x) => !Users.find(c.phone, x.id))) await c.profiles(PROFILES_MS);
    const apps = found.map(({ pkg, ...x }) => { const a = Users.find(c.phone, x.id); return { ...x, name: a ? a.base : pkg, icon: a ? a.icon : '' }; });
    return { ok: true, users, apps };
  }

  // Every preinstalled app and every app that's turned off, with its state.
  async _list(run) {
    const pm = (...a) => run('pm', 'list', 'packages', ...a, '--user', '0');
    const [all, ins, dis, off] = await Promise.all([pm('-s', '-u'), pm('-s'), pm('-s', '-d'), pm('-3', '-d')]);
    if (all.code !== 0) return { ok: false, error: why(all, 'The phone didn’t answer'), apps: [] };
    const apps = parseLists(all.out, ins.out, dis.out).map((a) => ({ ...a, system: true }));
    for (const a of parseLists(off.out, off.out, off.out)) apps.push({ ...a, system: false });
    return { ok: true, apps };
  }

  async _info(run, k, dev) {
    const manage = this.managed(dev);
    if (!k.user && this.kept.sizes === null) this.kept.sizes = run('dumpsys', 'diskstats').then((r) => r.out || '', () => ''); // Android counts once a day
    let roles = this.kept.roles.get(k.user);
    if (manage && !kept(k.pkg) && (!roles || Date.now() - roles.at > ROLES_MS)) this.kept.roles.set(k.user, roles = { at: Date.now(), p: this._roles(run, k.user) });
    const [d, s, prot] = await Promise.all([run('dumpsys', 'package', k.pkg), k.user ? '' : this.kept.sizes, manage && roles ? roles.p : new Set()]);
    const p = parsePackage(d.out, k.pkg, k.user);
    if (!p) return { ok: false, error: why({ out: '', err: d.err }, 'The phone doesn’t have this app') };
    return { ok: true, ...p, pkg: k.pkg, user: k.user, size: parseSize(s, k.pkg), keep: this._kept(k.pkg, prot), manage };
  }

  async _roles(run, user) {
    const u = String(user);
    const ask = async (...a) => { const r = await run(...a).catch(() => null); return r && r.code === 0 && !/Unknown command|Exception|^Error/im.test(`${r.out}${r.err}`) ? r.out : null; };
    // The second way of asking only where the first one says nothing.
    const or = async (a, ...b) => { const x = await a; return x && Users.PKG.test(x.trim()) ? [x, null] : [x, await ask(...b)]; };
    const homeOf = async () => { const x = await ask('cmd', 'package', 'resolve-activity', '--brief', '--user', u, ...HOME); return x && /\w\/[\w.]/.test(x) && !/^android\//m.test(x) ? [x, ''] : [x, await ask('cmd', 'package', 'query-activities', '--brief', '--user', u, ...HOME)]; };
    const [[home, homes], keyboard, sms, dialer, webview] = await Promise.all([
      homeOf(),
      ask('settings', 'get', '--user', u, 'secure', 'default_input_method'),
      or(ask('settings', 'get', '--user', u, 'secure', 'sms_default_application'), 'cmd', 'role', 'get-role-holders', '--user', u, 'android.app.role.SMS'),
      or(ask('settings', 'get', '--user', u, 'secure', 'dialer_default_application'), 'cmd', 'role', 'get-role-holders', '--user', u, 'android.app.role.DIALER'),
      ask('dumpsys', 'webviewupdate'),
    ]);
    return parseRoles({ home, homes, keyboard, sms, dialer, webview }, user);
  }

  // '' it may be changed | 'needed' | 'unknown': the phone couldn't say what it uses.
  _kept(pkg, roles) {
    return kept(pkg) || (roles && roles.has(pkg)) ? 'needed' : roles ? '' : 'unknown';
  }

  async _change(c, run, k, o) {
    const { a } = o;
    if (!this.managed(c.dev)) return { ok: false, error: 'Turn on “Manage this phone’s apps” first', needsSwitch: true };
    if (LOSES.has(a) && o.sure !== true) return { ok: false, error: '' };
    if (kept(k.pkg)) return { ok: false, error: 'The phone needs this one' }; // before anything runs
    const back = a === 'on' || a === 'restore';
    if (!back) {
      const keep = this._kept(k.pkg, await this._roles(run, k.user));
      if (keep) return { ok: false, error: keep === 'needed' ? 'The phone needs this one' : 'The phone didn’t say which apps it needs, so nothing was changed' };
    }
    if (a === 'remove' || a === 'restore') {
      const sys = new SysApps({ adb: () => c.adb, serial: () => c.serial });
      return sys[a](k.pkg, k.user);
    }
    if (a === 'uninstall') { // a preinstalled app goes with Remove, which keeps the phone's copy
      const p = parsePackage((await run('dumpsys', 'package', k.pkg)).out, k.pkg, k.user);
      if (!p || p.system) return { ok: false, error: p ? 'It came with the phone: use Remove' : 'The phone doesn’t have this app' };
    }
    const r = await run(...argsFor(a, k.pkg, k.user, o.keepData === true));
    const said = `${r.out || ''}\n${r.err || ''}`;
    if (k.user) this.kept.users = null; // its list may have changed
    const ok = a === 'stop' ? r.code === 0 && !/Error|Exception/i.test(said)
      : a === 'off' ? /new state: disabled/i.test(said) : a === 'on' ? /new state: (enabled|default)/i.test(said) : /^Success/m.test(said);
    return ok ? { ok: true } : { ok: false, error: why(r, 'The phone didn’t answer') };
  }
}

// One for a main process: the phone its bridge is with (in Multi-device the phone the pages show).
function forBridge({ bridge, views, settings, save }) {
  return new PhoneApps({
    views, settings, save,
    phone: () => {
      const b = bridge();
      const cur = b && b.server && b.server.current;
      if (!cur || !cur.deviceId) return null;
      const ready = b.state === 'ready' && b.serial;
      const ph = b.phone;
      const can = ph && ph.once && ph.info && (ph.info.caps || []).includes('profiles') && cur.transport !== 'ble';
      return {
        adb: ready ? b.adb : null, serial: ready ? b.serial : null, dev: cur.deviceId, phone: ph, of: cur,
        profiles: !can ? null : (ms) => new Promise((done) => {
          const end = () => { clearTimeout(t); ph.removeListener('profiles', end); done(); };
          const t = setTimeout(end, ms);
          ph.once('profiles', end);
          b.server.sendToClient({ t: P.T.PHONE_APPS_LIST, profiles: true });
        }),
      };
    },
  });
}

module.exports = { PhoneApps, forBridge, argsFor, parsePackage, parseSize, parseRoles };
