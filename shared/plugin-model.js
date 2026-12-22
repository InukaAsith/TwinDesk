// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins (docs/plugins.md): the checks on what a plugin brings (its twindesk-plugin.json, its settings, the
// page it describes) and whether it fits this computer. No I/O. The format is icariantk's (#497), cut down to
// what store plugins use. Loaded only with the plugin window or a plugin that's on.
'use strict';

const API = 1; // engines.api: a change old plugins can't ignore raises it

// What a plugin may ask for. listed: shown to the person, but not something the host can hold back (a plugin
// runs in TwinDesk's own process, which is why only reviewed ones are in the store).
const CAPS = {
  peer: { label: 'Talk to this plugin on your other computers' },
  remote: { label: 'Be used from your other computers: only the ones you allow' },
  notify: { label: 'Show notifications' },
  open: { label: 'Open links and files' },
  files: { label: 'Ask you to pick files' },
  clipboard: { label: 'Read and change what you copy' },
  devices: { label: 'See your connected devices' },
  net: { label: 'Use the internet', listed: true },
  exec: { label: 'Run its own program on this computer', listed: true },
};
const PLATFORMS = ['mac', 'win', 'linux'];
const T = { HI: 'plugin.hi', MSG: 'plugin' };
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
  } else return null;
  return o;
}

const insidePath = (v, ext) => typeof v === 'string' && v.length <= 200 && ext.test(v) && /^[\w][\w./-]*$/.test(v) && !v.split('/').some((x) => !x || x === '.' || x === '..');

// A twindesk-plugin.json, checked and cleaned → {ok, m, why}
function manifest(raw) {
  const bad = (why) => ({ ok: false, m: null, why });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('not a JSON object');
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return bad('id: 2–40 lowercase letters, digits and dashes, starting with a letter');
  if (typeof raw.version !== 'string' || !SEMVER.test(raw.version)) return bad('version: like 1.0.0');
  const name = str(raw.name, 60);
  if (!name) return bad('name');
  const main = raw.main || 'main.js';
  if (!insidePath(main, /\.js$/)) return bad('main: a .js file inside the plugin');
  const eng = raw.engines && typeof raw.engines === 'object' ? raw.engines : {};
  if (eng.api !== undefined && eng.api !== API) return bad(`engines.api: this TwinDesk has plugin API ${API}`);
  const platforms = Array.isArray(raw.platforms) ? raw.platforms.filter((p) => PLATFORMS.includes(p)) : PLATFORMS.slice();
  if (!platforms.length) return bad('platforms: mac, win and/or linux');
  const odd = [...unknownCaps(raw.needs)];
  if (odd.length) return bad(`needs: this TwinDesk doesn’t give ${odd.map(String).join(', ').slice(0, 100)}`);
  const needs = capsOf(raw.needs);
  if ([...needs, ...capsOf(raw.wants)].includes('remote') && !needs.includes('peer')) return bad('needs: remote goes with peer');
  let page = null;
  if (raw.page && typeof raw.page === 'object') {
    page = { title: str(raw.page.title, 40) || name, desc: str(raw.page.desc, 300) };
    if (raw.page.html !== undefined) {
      if (!insidePath(raw.page.html, /\.html$/)) return bad('page.html: an .html file inside the plugin');
      page.html = raw.page.html;
    }
  }
  const settings = (Array.isArray(raw.settings) ? raw.settings : []).slice(0, 40).map(setting).filter(Boolean);
  if (new Set(settings.map((s) => s.key)).size !== settings.length) return bad('settings: two with the same key');
  return {
    ok: true, why: '',
    m: {
      id: raw.id, name, version: raw.version, main, platforms, needs, wants: capsOf(raw.wants).filter((c) => !needs.includes(c)), page, settings,
      description: str(raw.description, 300), author: str(raw.author, 100), license: str(raw.license, 40),
      homepage: /^https:\/\//.test(raw.homepage || '') ? str(raw.homepage, 300) : '', twindesk: str(eng.twindesk, 40),
    },
  };
}

const LABELS = { mac: 'Mac', win: 'Windows', linux: 'Linux' };
// Can it run on this system ('mac' | 'win' | 'linux') and this TwinDesk → {ok, why}
function fit(m, system, version) {
  if (!m.platforms.includes(system)) return { ok: false, why: `Not made for ${LABELS[system] || system}` };
  if (m.twindesk && !satisfies(version, m.twindesk)) return { ok: false, why: `Needs TwinDesk ${m.twindesk}` };
  return { ok: true, why: '' };
}

function value(d, v) {
  if (d.type === 'bool') return typeof v === 'boolean' ? v : d.default;
  if (d.type === 'text') return typeof v === 'string' ? v.slice(0, d.max) : d.default;
  if (d.type === 'number') return v !== '' && v !== null && Number.isFinite(Number(v)) ? Math.min(d.max, Math.max(d.min, Number(v))) : d.default;
  return d.options.some((o) => o.value === v) ? v : d.default;
}
function settings(m, saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return Object.fromEntries(m.settings.map((d) => [d.key, value(d, s[d.key])]));
}

// A page as a plugin describes it: cards of rows, each a label, a hint and at most one of a value, a button (one
// of its ops) or one of its settings. Text only: everything else is dropped.
const KINDS = ['', 'good', 'warn', 'bad'];
function page(model) {
  return (Array.isArray(model) ? model : []).slice(0, 20).map((c) => ({
    title: str(c && c.title, 80),
    note: c && c.note ? { kind: KINDS.includes(c.note.kind) ? c.note.kind : '', text: str(c.note.text, 500) } : null,
    rows: (c && Array.isArray(c.rows) ? c.rows : []).slice(0, 50).filter((r) => r && typeof r === 'object').map((r) => {
      const row = { label: str(r.label, 120), hint: str(r.hint, 300) };
      if (r.value !== undefined) row.value = { text: str(String(r.value), 200), kind: KINDS.includes(r.kind) ? r.kind : '' };
      else if (r.button && OP.test(r.button.op || '')) row.button = { label: str(r.button.label, 40) || r.button.op, op: r.button.op, args: r.button.args && typeof r.button.args === 'object' ? r.button.args : {}, primary: r.button.primary === true };
      else if (typeof r.setting === 'string') row.setting = r.setting.slice(0, 40);
      return row;
    }),
  }));
}

module.exports = { API, CAPS, PLATFORMS, T, MAX_MSG, ID, OP, SEMVER, compare, satisfies, manifest, fit, settings, value, page };
