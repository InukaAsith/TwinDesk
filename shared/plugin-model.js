// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins (docs/plugins.md): the checks on what a plugin brings (its twindesk-plugin.json, its settings, the
// page it describes) and whether it fits this computer. No I/O. The format is icariantk's (#497), cut down to
// what store plugins use. Loaded only with the plugin window or a plugin that's on.
'use strict';

const API = 1; // engines.api: a change old plugins can't ignore raises it

// What a plugin may ask for. listed: shown to the person, but not something the host can hold back (a plugin
// runs in TwinDesk's own process, which is why only reviewed ones are in the store). since: the first TwinDesk that has it
// (none: from the start); the store's check wants it of a plugin that needs it.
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
// What a page on a phone may use there, once its manifest names it (phone.uses).
const PHONE_USES = ['notify', 'voice', 'record', 'motion', 'clipboard', 'share', 'open'];
const T = { HI: 'plugin.hi', MSG: 'plugin', PHONE: 'plugin.ph' };
const MAX_MSG = 256 * 1024; // a plugin message's JSON

const ID = /^[a-z][a-z0-9-]{1,39}$/;
const OP = /^[a-zA-Z][\w.-]{0,63}$/;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const capsOf = (v) => [...new Set((Array.isArray(v) ? v : []).filter((c) => typeof c === 'string' && Object.hasOwn(CAPS, c)))];
const unknownCaps = (v) => (Array.isArray(v) ? v : []).filter((c) => c !== 'page' && !(typeof c === 'string' && Object.hasOwn(CAPS, c)));

// -1 | 0 | 1 (a pre-release counts as its release).
function compare(a, b) {
  const x = SEMVER.exec(String(a || '')), y = SEMVER.exec(String(b || ''));
  if (!x || !y) return !x && !y ? 0 : !x ? -1 : 1;
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i]) ? -1 : 1;
  return 0;
}

// engines.twindesk: '>=3.3.0' or '>=3.3.0 <4'. Anything else: refused.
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

// Colours to pick from: {value, label, color}. value is an id or #rrggbb, color what's shown (a #rrggbb value itself without
// it; nothing: the window's accent), or colors: 2 to 6 of them in one. Any other #rrggbb can be picked too.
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

// ---- what a plugin adds to TwinDesk's window: contributes {pages, cards, general, themes} ----

const CONTRIB_ID = /^[a-z][a-z0-9-]{0,19}$/;
const PAGE = /^[a-z][a-z0-9-]{0,39}$/;
// A name in the window: {me} and {name} would be filled in as TwinDesk's own names are.
const title = (v, max) => str(typeof v === 'string' ? v.replace(/[{}]/g, '') : '', max);
const tabId = (plugin, id) => `p-${plugin}-${id}`;
// A theme: colours, and nothing that runs. Refused when it couldn't be read: its text on its background and cards
// needs the contrast WCAG asks for (4.5), its accent 3 on a card.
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
// An icon of its own for the sidebar: SVG path data on 64 × 64, {line} drawn as lines and {fill} filled, in the sidebar's colours.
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

// Themes and nothing else: the Plugins window has them in a tab of their own.
const onlyThemes = (m) => !m.main && !!(m.contributes && m.contributes.themes);

// A twindesk-plugin.json, checked and cleaned → {ok, m, why}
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
  // Its page on a phone (plugin-phone.js): with the files of the folder it is in, and nothing else of the plugin.
  // scene: no page to open, but what the phone draws files with as they are flicked (docs/flick.md).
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

// The first TwinDesk a range takes: '>=3.4.2 <4' → '3.4.2'.
const from = (range) => { const m = />=(\d+(?:\.\d+){0,2})/.exec(String(range || '')); return m ? m[1].split('.').concat(['0', '0']).slice(0, 3).join('.') : ''; };

const LABELS = { mac: 'Mac', win: 'Windows', linux: 'Linux' };
// Can it run on this system ('mac' | 'win' | 'linux') and this TwinDesk → {ok, why}
function fit(m, system, version) {
  if (!m.platforms.includes(system)) return { ok: false, why: `Not made for ${LABELS[system] || system}` };
  if (m.twindesk && !satisfies(version, m.twindesk)) return { ok: false, why: from(m.twindesk) && !satisfies(version, `>=${from(m.twindesk)}`) ? `Requires TwinDesk ${from(m.twindesk)} or later` : 'Not made for this version of TwinDesk' };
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

// A page as a plugin describes it: cards of rows, each a label, a hint, an icon and its controls: a value, buttons,
// a switch, a select, pictures to pick from, a slider, an input, a colour, a shortcut recorder, a menu, or one of its settings. Every control names
// one of the plugin's ops (ctx.handle). Text only: everything else is dropped.
const KINDS = ['', 'good', 'warn', 'bad'];
const ICON_MAX = 32 * 1024;
const LIST_MAX = 1000;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const scalar = (v) => (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? v : typeof v === 'string' ? v.slice(0, 4000) : null);
// {op, args} of a control, or null when it names no op.
const run = (x) => (isObj(x) && typeof x.op === 'string' && OP.test(x.op) ? { op: x.op, args: isObj(x.args) ? x.args : {} } : null);
const icon = (v) => (typeof v === 'string' && v.length <= Math.ceil(ICON_MAX / 3) * 4 + 30 && /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : '');
// The picture of a choice: also an SVG, which as an <img> runs and loads nothing.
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
// What ctx.ui.card and ctx.ui.general return: rows, or one card {note, rows, list}.
const one = (model) => card(Array.isArray(model) ? { rows: model } : isObj(model) ? model : {});

// A plugin's README as its page in the Plugins window shows it: without its title and the bold line under it (the page has the
// description), the pictures (they're shown above it)
// and what only makes sense on GitHub.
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
