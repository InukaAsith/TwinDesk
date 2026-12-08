// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins (docs/plugins.md): what a plugin may ask for, which systems give it, and the checks on what a
// plugin brings (its manifest, its settings, the page it describes). No I/O here: shared/plugin-host.js
// loads and runs plugins, shared/ui-plugins.js draws them.
//   CAPS        every capability a plugin can ask for: needs (required) or wants (used when there)
//   SYSTEMS     each kind of TwinDesk: whether plugins run there, and the capabilities it gives
//   manifest(raw, {bundled}) → {ok, m, why}         a twindesk-plugin.json, checked and cleaned
//   fit(m, system, version) → {ok, why, missing, granted}   can it run here, and with what
//   settings(m, saved) → values                     the plugin's settings, defaults filled, out of range dropped
//   page(model) → cards                             a page as a plugin describes it, kept to known shapes
//   tool(raw) → {op, description, input, remote} | null   one of the manifest's tools (MCP, docs/plugins.md)
// CommonJS in main and tests, a plain <script> in renderers (window.TdPlugins).
'use strict';

(function (root) {
  const API = 1; // the host API's version (engines.api); a change old plugins can't ignore raises it

  // risk: how it's shown when a plugin asks for it. enforced: false where the host can't stop a plugin
  // that doesn't ask (a plugin runs in TwinDesk's own process): it's listed so people know. firstParty:
  // only plugins that come with TwinDesk get it (the screen, later input): never one added by hand.
  const CAPS = {
    peer: { label: 'Talk to this plugin on your other devices', risk: 'low', enforced: true },
    page: { label: 'A page in the sidebar', risk: 'low', enforced: true },
    notify: { label: 'Show notifications', risk: 'low', enforced: true },
    open: { label: 'Open links and files', risk: 'medium', enforced: true },
    files: { label: 'Ask you to pick files', risk: 'medium', enforced: true },
    clipboard: { label: 'Read and change what you copy', risk: 'high', enforced: true },
    localApi: { label: 'Answer your scripts through the Local API', risk: 'medium', enforced: true },
    net: { label: 'Use the network', risk: 'medium', enforced: false },
    exec: { label: 'Run programs on this computer', risk: 'high', enforced: false },
    screen: { label: 'See this computer’s screen', risk: 'high', enforced: true, firstParty: true },
    input: { label: 'Move the pointer, click and type on this computer', risk: 'high', enforced: true, firstParty: true },
    windows: { label: 'See, move and close this computer’s windows, and open apps', risk: 'high', enforced: true, firstParty: true },
    accessibility: { label: 'Read and use the controls of this computer’s apps (buttons, fields, menus)', risk: 'high', enforced: true, firstParty: true },
  };
  const DESKTOP = Object.keys(CAPS);

  // Every kind of TwinDesk. Plugins run on the computers, alone or in Multi-device; the phones, TVs
  // and browsers have their features built in (iOS can't load code at all), so there a plugin is only
  // what its computer shows them.
  const SYSTEMS = {
    mac: { label: 'Mac', runs: true, caps: DESKTOP },
    win: { label: 'Windows', runs: true, caps: DESKTOP },
    linux: { label: 'Linux', runs: true, caps: DESKTOP },
    android: { label: 'Android', runs: false, caps: [], why: 'Plugins run on computers; the phone’s features are built into its app' },
    ios: { label: 'iPhone and iPad', runs: false, caps: [], why: 'iOS doesn’t let apps load code' },
    tv: { label: 'Android TV', runs: false, caps: [], why: 'Plugins run on computers' },
    web: { label: 'TwinDesk Web', runs: false, caps: [], why: 'Plugins run on computers' },
  };
  const PLATFORMS = ['mac', 'win', 'linux'];
  const ICONS = ['apps', 'deck', 'display', 'cursor', 'keyboard', 'clipboard', 'activity', 'files', 'terminal', 'audio', 'bell', 'phone', 'message', 'photo', 'doc', 'folder', 'camera', 'remote', 'globe', 'link', 'multi', 'debug', 'drive'];

  // The messages: one hello per session (which plugins are on, with their versions) and one envelope
  // for every plugin's own messages. An app without plugins ignores both.
  const T = { HI: 'plugin.hi', MSG: 'plugin' };
  const MAX_MSG = 256 * 1024; // a plugin message's JSON, either way
  const MAX_BIN = 16 * 1024 * 1024; // the bytes of an answer made with ctx.bin() (a screenshot), in pieces

  const ID = /^[a-z][a-z0-9-]{1,39}$/;
  const OP = /^[a-zA-Z][\w.-]{0,63}$/;
  const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const capsOf = (v) => [...new Set((Array.isArray(v) ? v : []).filter((c) => typeof c === 'string' && CAPS[c]))];

  // 1.2.3 against 1.10.0: -1 | 0 | 1 (pre-releases count as their release).
  function compare(a, b) {
    const x = SEMVER.exec(String(a || '')), y = SEMVER.exec(String(b || ''));
    if (!x || !y) return !x && !y ? 0 : !x ? -1 : 1;
    for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i]) ? -1 : 1;
    return 0;
  }
  // engines.twindesk: '>=3.3.0', or '>=3.3.0 <4.0.0'. Anything else: refused.
  function satisfies(version, range) {
    if (!range) return true;
    const parts = String(range).trim().split(/\s+/);
    if (!parts.length || parts.length > 2) return false;
    return parts.every((p) => {
      const m = /^(>=|<|>|<=|=)?(\d+(?:\.\d+){0,2})$/.exec(p);
      if (!m) return false;
      const want = m[2].split('.').concat(['0', '0']).slice(0, 3).join('.');
      const c = compare(version, want);
      switch (m[1]) {
        case '<': return c < 0;
        case '>': return c > 0;
        case '<=': return c <= 0;
        case '>=': return c >= 0;
        default: return c === 0;
      }
    });
  }

  const TYPES = ['bool', 'text', 'number', 'choice'];
  function setting(s) {
    if (!s || typeof s !== 'object' || !/^[a-zA-Z][\w]{0,39}$/.test(s.key || '') || !TYPES.includes(s.type)) return null;
    const o = { key: s.key, type: s.type, label: str(s.label, 80) || s.key, hint: str(s.hint, 300) };
    if (s.type === 'bool') o.default = s.default === true;
    if (s.type === 'text') { o.max = Math.min(2000, Math.max(1, Number(s.max) || 200)); o.default = str(s.default, o.max); o.secret = s.secret === true; }
    if (s.type === 'number') {
      o.min = Number.isFinite(s.min) ? s.min : 0;
      o.max = Number.isFinite(s.max) ? s.max : 1e9;
      if (o.max < o.min) return null;
      o.default = Math.min(o.max, Math.max(o.min, Number.isFinite(s.default) ? s.default : o.min));
    }
    if (s.type === 'choice') {
      o.options = (Array.isArray(s.options) ? s.options : []).slice(0, 20)
        .filter((x) => x && typeof x.value === 'string').map((x) => ({ value: x.value.slice(0, 40), label: str(x.label, 60) || x.value }));
      if (!o.options.length) return null;
      o.default = o.options.some((x) => x.value === s.default) ? s.default : o.options[0].value;
    }
    return o;
  }

  // A tool for agents (MCP): an op of the plugin's ctx.handle(), what it does, its arguments as JSON
  // Schema (an object), and remote: other devices may call it here (only those the person allowed).
  function tool(t) {
    if (!t || typeof t !== 'object' || !OP.test(t.op || '')) return null;
    const description = str(t.description, 1000);
    if (!description) return null;
    const input = t.input === undefined ? { type: 'object', properties: {} } : t.input;
    if (!input || typeof input !== 'object' || Array.isArray(input) || input.type !== 'object') return null;
    let json;
    try { json = JSON.stringify(input); } catch (_) { return null; }
    if (json.length > 8192) return null;
    return { op: t.op, description, input: JSON.parse(json), remote: t.remote === true };
  }

  // A twindesk-plugin.json. bundled: one that came with the app (may be on by default).
  function manifest(raw, { bundled = false } = {}) {
    const bad = (why) => ({ ok: false, m: null, why });
    if (!raw || typeof raw !== 'object') return bad('not a JSON object');
    if (!ID.test(raw.id || '')) return bad('id: 2–40 lowercase letters, digits and dashes, starting with a letter');
    if (!SEMVER.test(raw.version || '')) return bad('version: like 1.0.0');
    const name = str(raw.name, 60);
    if (!name) return bad('name');
    const main = str(raw.main || 'main.js', 200);
    if (!/^[\w./-]+\.js$/.test(main) || main.split('/').includes('..') || main.startsWith('/')) return bad('main: a .js file inside the plugin');
    const eng = raw.engines && typeof raw.engines === 'object' ? raw.engines : {};
    if (eng.api !== undefined && eng.api !== API) return bad(`engines.api: this TwinDesk has plugin API ${API}`);
    const platforms = Array.isArray(raw.platforms) ? raw.platforms.filter((p) => PLATFORMS.includes(p)) : PLATFORMS.slice();
    if (!platforms.length) return bad('platforms: mac, win and/or linux');
    const needs = capsOf(raw.needs);
    const wants = capsOf(raw.wants).filter((c) => !needs.includes(c));
    let page = null;
    if (raw.page && typeof raw.page === 'object') {
      page = { title: str(raw.page.title, 40) || name, desc: str(raw.page.desc, 300), icon: ICONS.includes(raw.page.icon) ? raw.page.icon : 'apps' };
      if (!needs.includes('page')) needs.push('page');
    }
    const settings = (Array.isArray(raw.settings) ? raw.settings : []).slice(0, 40).map(setting).filter(Boolean);
    if (new Set(settings.map((s) => s.key)).size !== settings.length) return bad('settings: two with the same key');
    const tools = (Array.isArray(raw.tools) ? raw.tools : []).slice(0, 40).map(tool);
    if (tools.some((x) => !x)) return bad('tools: each one an op, a description and input as a JSON Schema object');
    if (new Set(tools.map((x) => x.op)).size !== tools.length) return bad('tools: two with the same op');
    if (tools.length && !needs.includes('localApi')) needs.push('localApi'); // agents reach them through the Local API
    return {
      ok: true,
      why: '',
      m: {
        id: raw.id, name, version: raw.version, main, platforms, needs, wants, page, settings, tools,
        description: str(raw.description, 300), author: str(raw.author, 100), homepage: /^https:\/\//.test(raw.homepage || '') ? str(raw.homepage, 300) : '',
        twindesk: str(eng.twindesk, 40), api: API,
        default: bundled && raw.default === true,
        bundled: !!bundled,
      },
    };
  }

  // Can m run on this system (an id of SYSTEMS) of this TwinDesk version, and which capabilities it gets:
  // its needs, plus the wants the system has.
  function fit(m, system, version) {
    const sys = SYSTEMS[system];
    const no = (why, missing = []) => ({ ok: false, why, missing, granted: [] });
    if (!sys || !sys.runs) return no(sys ? sys.why : 'unknown system');
    if (!m.platforms.includes(system)) return no(`Not made for ${sys.label}`);
    if (m.twindesk && version && !satisfies(version, m.twindesk)) return no(`Needs TwinDesk ${m.twindesk}`);
    const missing = m.needs.filter((c) => !sys.caps.includes(c));
    if (missing.length) return no(`${sys.label} can’t give it: ${missing.join(', ')}`, missing);
    const own = (c) => !CAPS[c].firstParty || m.bundled;
    const theirs = m.needs.filter((c) => !own(c));
    if (theirs.length) return no(`Only plugins that come with TwinDesk can use: ${theirs.join(', ')}`, theirs);
    return { ok: true, why: '', missing: [], granted: [...m.needs, ...m.wants.filter((c) => sys.caps.includes(c) && own(c))] };
  }

  // The plugin's settings: saved values that fit, defaults for the rest.
  function settings(m, saved) {
    const s = saved && typeof saved === 'object' ? saved : {};
    const out = {};
    for (const d of m.settings) out[d.key] = value(d, s[d.key]);
    return out;
  }
  function value(d, v) {
    if (d.type === 'bool') return typeof v === 'boolean' ? v : d.default;
    if (d.type === 'text') return typeof v === 'string' ? v.slice(0, d.max) : d.default;
    if (d.type === 'number') return Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(d.max, Math.max(d.min, Number(v))) : d.default;
    if (d.type === 'choice') return d.options.some((o) => o.value === v) ? v : d.default;
    return undefined;
  }

  // A page as a plugin describes it: cards of rows, each row a label, a hint, and at most one of a
  // value (text), a button (an op of the plugin) or a setting (by key). Everything else is dropped,
  // so the window only ever draws known parts with text in them (no HTML).
  // A card may instead be a chat (an agent, a bot): its messages, a box whose text goes to an op, and
  // while busy a line saying so and Stop. Agent text is drawn with a little Markdown (paragraphs,
  // lists, **bold**, `code`, code blocks), still as text.
  const KINDS = ['', 'good', 'warn', 'bad'];
  const FROM = ['you', 'agent', 'step', 'error', 'note'];
  const STEP = ['running', 'ok', 'failed', 'stopped'];
  const button = (b) => (b && OP.test(b.op || '') ? { label: str(b.label, 40) || b.op, op: b.op, args: b.args && typeof b.args === 'object' ? b.args : {}, primary: b.primary === true } : null);
  function chat(c) {
    const msgs = (Array.isArray(c.messages) ? c.messages : []).slice(-150).filter((m) => m && FROM.includes(m.from)).map((m) => {
      const out = { from: m.from, text: str(m.text, 6000), at: Number.isFinite(m.at) ? m.at : 0 };
      if (m.from === 'step') Object.assign(out, { label: str(m.label, 80), sub: str(m.sub, 80), state: STEP.includes(m.state) ? m.state : 'ok', detail: str(m.detail, 2000), result: str(m.result, 2000) });
      return out;
    });
    const send = c.send && OP.test(c.send.op || '') ? { op: c.send.op, arg: /^[a-z]\w{0,30}$/i.test(c.send.arg || '') ? c.send.arg : 'text', placeholder: str(c.send.placeholder, 120), label: str(c.send.label, 20) } : null;
    return {
      status: c.status ? { text: str(c.status.text, 120), kind: KINDS.includes(c.status.kind) ? c.status.kind : '' } : null,
      messages: msgs,
      busy: c.busy ? { text: str(c.busy.text, 120) } : null,
      send, stop: button(c.stop),
      link: c.link && OP.test(c.link.op || '') ? { op: c.link.op } : null, // a link in a message: this op gets {url}
      disabled: str(c.disabled, 300),
      actions: (Array.isArray(c.actions) ? c.actions : []).slice(0, 4).map(button).filter(Boolean),
      suggestions: (Array.isArray(c.suggestions) ? c.suggestions : []).slice(0, 6).map((x) => str(x, 200)).filter(Boolean),
      empty: c.empty ? { title: str(c.empty.title, 80), text: str(c.empty.text, 300) } : null,
    };
  }
  function page(model) {
    const cards = Array.isArray(model) ? model : model && Array.isArray(model.cards) ? model.cards : [];
    return cards.slice(0, 20).map((c) => ({
      title: str(c && c.title, 80),
      note: c && c.note ? { kind: KINDS.includes(c.note.kind) ? c.note.kind || 'info' : 'info', text: str(c.note.text, 500) } : null,
      ...(c && c.chat && typeof c.chat === 'object' ? { chat: chat(c.chat) } : {}),
      // Settings that don't apply now (another provider's key): not drawn under Settings either.
      ...(c && Array.isArray(c.hide) ? { hide: c.hide.filter((k) => typeof k === 'string').slice(0, 40).map((k) => k.slice(0, 40)) } : {}),
      rows: (c && Array.isArray(c.rows) ? c.rows : []).slice(0, 50).map((r) => {
        const row = { label: str(r && r.label, 120), hint: str(r && r.hint, 300) };
        if (!r || typeof r !== 'object') return row;
        if (r.value !== undefined) row.value = { text: str(String(r.value), 200), kind: KINDS.includes(r.kind) ? r.kind : '' };
        else if (button(r.button)) row.button = button(r.button);
        else if (typeof r.setting === 'string') row.setting = r.setting.slice(0, 40);
        return row;
      }),
    }));
  }

  const api = { API, CAPS, SYSTEMS, PLATFORMS, ICONS, T, MAX_MSG, MAX_BIN, ID, OP, compare, satisfies, manifest, tool, fit, settings, value, page };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TdPlugins = api;
})(typeof window !== 'undefined' ? window : globalThis);
