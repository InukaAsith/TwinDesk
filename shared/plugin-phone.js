// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's page on a phone (docs/plugins.md, "phone" in its manifest). The plugin runs here; the phone's app shows the page
// (PluginPages.kt) in a web view with no network, and everything it asks comes back over the session, to the ops the
// plugin gave the phone (ctx.phonePage.handle) and no others. Loaded by plugin-host.js when a plugin with such a page starts:
// without one nothing is loaded, kept or sent. A device of TwinDesk Web (os 'web') is a phone here too: it gets url, the page's address
// here, in the place of files (shared/web/pluginnet.js).
//   here → phone  {k: 'pages', pages: [{p, name, title, desc, color, icon, html, ver, files: [[path, size]], uses}]}   what there is, again when it changes
//                 …, scenes: [{p, …, html, ver, files, look}]   apart from them, scenes for flicked files (phone.scene; docs/flick.md). look: the plugin's {data, light}
//                 Also the scene a plugin without such a page draws flicks with here (ctx.flick.set): drawn(), below.
//                 {k: 'ask', p, i, title, text, yes, no}   a notification with two buttons    {k: 'unask', p, i}   it's settled    {k: 'notify', p, i, title, text}
//                 {k: 'a', q, d | e}   an answer    {k: 'state', p, s}   while that page is open there
//   phone → here  {k: 'get', q, p, f, at}   a part of a file    {k: 'open' | 'close', p}    {k: 'call', q, p, op, a}    {k: 'asked', p, i, ok}
'use strict';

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

// The files next to the page's html and below: what the phone gets. Nothing beside that folder ever goes there.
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

// The same for a plugin that only set its scene here, which may be a page at the top of the plugin: what a page can load,
// and not the plugin's own code or its tests.
const LOADS = /\.(html|js|mjs|css|json|svg|png|jpe?g|webp|gif|woff2?|ttf)$/i, ASIDE = ['node_modules', 'test', 'pictures'];
function sceneFiles(dir, html, main) {
  if (path.posix.dirname(html) !== '.') return filesOf(dir, html);
  return pack(dir, '', (rel, e) => (e.isDirectory() ? !ASIDE.includes(e.name) : LOADS.test(e.name) && rel !== main && rel !== 'twindesk-plugin.json'));
}

class PluginPhone {
  // host: {live, net(), may(id, dev), refused(id, dev), fits(m), safe(live, fn, …)}
  constructor(host) {
    this.host = host;
    this.pages = new Map(); // plugin id → {live, ops, state, info, open: Set of devices, timer}
    this.told = new Map(); // device → what it was told last
    this.asks = new Map(); // i → {id, m, to: Set of devices, done, timer}
    this.seq = crypto.randomInt(1, 2 ** 30); // an answer that comes late, after a restart here, is never another question's
  }

  // For a plugin that starts: its ctx.phonePage.
  api(id, live) {
    const x = { live, ops: new Map(), state: null, open: new Set(), timer: null, info: null };
    this.pages.set(id, x);
    const mine = () => this.pages.get(id) === x;
    return {
      handle: (op, fn) => { if (M.OP.test(op) && typeof fn === 'function') x.ops.set(op, fn); },
      state: (fn) => { x.state = fn; },
      refresh: () => { if (mine() && x.live.m.phone.scene) return this.tell(); if (mine() && x.open.size && !x.timer) x.timer = setTimeout(() => { x.timer = null; for (const dev of [...x.open]) this._state(id, dev); }, SOON); },
      open: () => [...x.open],
      // The phones with TwinDesk that may use it, connected now.
      devices: () => (mine() ? this._for(id) : []).map((dev) => ({ id: dev, ...this.host.net().info(dev) })),
      // A question on the phone, its page open or not → true (Allow), false (Deny), or null: nobody answered. The first answer counts.
      ask: (o) => (mine() ? this._ask(id, x, o || {}) : Promise.resolve(null)),
      notify: (o) => (mine() ? this._notify(id, x, o || {}) : 0),
    };
  }

  // A plugin set its scene for flicked files on this computer, {html, data, light} or null (plugin-services.js): the phones draw
  // it too, at once, with no page for them in its manifest.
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
  // To the phones that haven't heard it: also one that comes back while it waits.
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

  // The phones hear what there is for them; one that had nothing and gets nothing isn't told.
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

  // What a scene is drawn with, small: it goes with the offer.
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

  // A file of its page, for a web device: {path, html: the page itself}, or null.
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
