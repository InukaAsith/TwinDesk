// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Wave 3 (docs/plugins-proposal.md, 2.1): a bundled plugin's window scripts (manifest ui, shared/plugin-ui.js),
// its part of the window's state (ctx.state), the app's hooks (shared/app-hooks.js, ctx.hooks), ctx.t, and
// the AirPlay receiver that left TwinDesk Web for a plugin (shared/plugins/airplay): its settings and
// identity taken over, its handlers, Show screen's hook, and its window part against stand-in UI parts.
// Run with: node shared/test/plugin-airplay.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const M = require('../plugin-model.js');
const Hooks = require('../app-hooks.js');
const { PluginHost } = require('../plugin-host.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-airplay-'));
const quiet = () => {};
const PLUGIN = path.join(__dirname, '..', 'plugins', 'airplay');

function bundled(name, files) {
  const dir = path.join(tmp, name, 'bundled');
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}

// ---- the manifest ----

function manifestTest() {
  const raw = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  assert.deepStrictEqual(r.m.ui, ['ui.js', 'ui.css']);
  assert.ok(M.fit(r.m, 'win', '3.3.4').ok && M.fit(r.m, 'linux', '3.3.4').ok);
  assert.strictEqual(M.fit(r.m, 'mac', '3.3.4').ok, false, 'the Mac has its own receiver');
  assert.deepStrictEqual(M.manifest(raw, { bundled: false }).m.ui, [], 'window code only for plugins that come with TwinDesk');
  assert.strictEqual(M.fit(M.manifest(raw, { bundled: false }).m, 'win', '3.3.4').ok, false, 'electron and hooks are first-party');
  assert.deepStrictEqual(M.manifest({ ...raw, ui: ['../x.js', 'a.html', 'ok/b.js'] }, { bundled: true }).m.ui, ['ok/b.js']);
}

// ---- the host: window scripts, state, hooks, t ----

async function hostTest() {
  Hooks._reset();
  const bdir = bundled('host', {
    'withui/twindesk-plugin.json': { id: 'withui', name: 'With UI', version: '1.0.0', default: true, needs: ['hooks'], ui: ['ui.js'] },
    'withui/main.js': `exports.activate = (ctx) => { ctx.state(() => ({ n: 1, word: ctx.t('Hello {name}', { name: 'nitro' }) })); ctx.hooks.provide('airplayTarget', () => 'nitro'); };`,
    'withui/ui.js': '',
    'paged/twindesk-plugin.json': { id: 'paged', name: 'Paged', version: '1.0.0', default: false, page: { title: 'Paged' }, ui: ['p.js'] },
    'paged/main.js': 'exports.activate = () => {};',
  });
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: bdir, dataDir: path.join(tmp, 'host'), log: quiet, push: () => {},
    services: { t: (text, vars) => `«${text.replace('{name}', vars.name)}»` } });
  h.start();
  let q = JSON.parse(h.pageQuery());
  assert.deepStrictEqual(q.find((x) => x.id === 'withui'), { id: 'withui', page: false, ui: ['ui.js'] });
  // On or off, its window code loads (what it adds shows only while it runs: TdPlugin(id).running).
  assert.deepStrictEqual(q.find((x) => x.id === 'paged').ui, ['p.js'], 'not enabled: its window code all the same');
  await h.act({ do: 'enable', id: 'paged', on: true });
  q = JSON.parse(h.pageQuery());
  assert.deepStrictEqual(q.find((x) => x.id === 'paged').ui, ['p.js']);
  assert.deepStrictEqual(h.view().state.withui, { n: 1, word: '«Hello nitro»' }, 'its state, and the app’s translation');
  assert.strictEqual(Hooks.call('airplayTarget'), 'nitro');
  assert.throws(() => Hooks.provide('airplayTarget', 'Another', () => ''), /With UI’s/);
  await h.act({ do: 'set', id: 'withui', on: false });
  assert.strictEqual(Hooks.has('airplayTarget'), false, 'switched off: the hook goes');
  assert.strictEqual(h.view().state.withui, undefined);
  h.stopAll();
}

// ---- the window's loader ----

function loaderTest() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'plugin-ui.js'), 'utf8');
  const written = [];
  const query = JSON.stringify([
    { id: 'airplay', page: false, ui: ['ui.js', 'ui.css', '../../evil.js', 'x.html'] },
    { id: 'Bad id', ui: ['ui.js'] },
    { id: 'power', title: 'Power' },
  ]);
  const ctx = {
    document: { currentScript: { src: 'file:///opt/twindesk/shared/plugin-ui.js' }, write: (s) => written.push(s) },
    location: { search: '?plugins=' + encodeURIComponent(query) },
    URLSearchParams,
  };
  ctx.window = ctx;
  vm.runInNewContext(src, ctx);
  assert.deepStrictEqual(written, [
    '<script src="file:///opt/twindesk/shared/plugins/airplay/ui.js"></script>',
    '<link rel="stylesheet" href="file:///opt/twindesk/shared/plugins/airplay/ui.css">',
  ]);
  const calls = [];
  ctx.UI = { api: { plugin: (a) => { calls.push(JSON.parse(JSON.stringify(a))); return Promise.resolve(true); } } };
  const P = ctx.TdPlugin('airplay');
  assert.strictEqual(P.state({ plugins: { state: { airplay: { on: true } } } }).on, true);
  assert.strictEqual(P.state({}), null);
  P.call('set', { on: true });
  assert.deepStrictEqual(calls, [{ do: 'call', id: 'airplay', op: 'set', args: { on: true } }]);
}

// ---- the AirPlay plugin ----

async function airplayTest() {
  Hooks._reset();
  const main = require('../plugins/airplay/main.js');
  // Taken over: its switches from TwinDesk Web's settings, its identity into its folder.
  const app = path.join(tmp, 'app');
  const data = path.join(app, 'plugin-data', 'airplay');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(app, 'airplay-identity.json'), '{"pk":"x"}');
  assert.deepStrictEqual(main.migrate({ web: { airplay: true, airplayMusic: false, airplayFull: true } }, { dataDir: () => data, appDir: app }), { on: true, music: false, sound: true, full: true });
  assert.strictEqual(fs.readFileSync(path.join(data, 'airplay-identity.json'), 'utf8'), '{"pk":"x"}', 'devices know it still');
  assert.deepStrictEqual(main.migrate({}, {}), { on: false, music: true, sound: true, full: false });

  // Through a stand-in host (./viewer.js opens Electron windows).
  const calls = [];
  let made = null;
  const make = (o) => {
    made = o;
    return { set: (on) => calls.push(['set', on]), options: () => calls.push(['options', o.opts()]), end: () => calls.push(['end']), ctl: async (a) => calls.push(['ctl', a]) && true, shutdown: () => calls.push(['shutdown']),
      view: () => ({ on: true, session: null, error: '' }) };
  };
  let settings = { on: true, music: true, sound: true, full: false };
  const handlers = {};
  let onSettings = null;
  let state = null;
  const stops = [];
  const ctx = {
    system: { os: 'linux', name: () => 'nitro' },
    electron: { fake: true },
    dataDir: () => data,
    t: (s) => s,
    refresh: () => {},
    notify: () => {},
    settings: () => settings,
    save: (v) => { settings = { ...settings, ...v }; if (onSettings) onSettings(settings); },
    onSettings: (fn) => { onSettings = fn; },
    onStop: (fn) => stops.push(fn),
    handle: (op, fn) => { handlers[op] = fn; },
    state: (fn) => { state = fn; },
    hooks: { provide: (name, fn) => stops.push(Hooks.provide(name, 'AirPlay receiver', fn)) },
  };
  main.activate(ctx, { make });
  assert.strictEqual(made.electron.fake, true, 'its windows through ctx.electron');
  assert.strictEqual(made.dir, data);
  assert.deepStrictEqual(calls.shift(), ['set', true], 'on: the receiver starts');
  handlers.opt({ full: true, bogus: 1 });
  assert.deepStrictEqual(calls.shift(), ['options', { music: true, sound: true, full: true }]);
  handlers.set({ on: false });
  assert.deepStrictEqual(calls.shift(), ['set', false]);
  await handlers.ctl({ a: 'next' });
  handlers.stop();
  assert.deepStrictEqual(calls.splice(0), [['ctl', 'next'], ['end']]);
  assert.deepStrictEqual(state(), { on: true, session: null, error: '', name: 'nitro', music: true, sound: true, full: true });
  // An iPhone's Show screen: the receiver comes on, and its name goes to the phone.
  assert.strictEqual(Hooks.call('airplayTarget'), 'nitro');
  assert.deepStrictEqual(calls.shift(), ['set', true]);
  for (const fn of stops) fn();
  assert.deepStrictEqual(calls.shift(), ['shutdown']);
  assert.strictEqual(Hooks.has('airplayTarget'), false);
}

// ---- its window part, with stand-in UI parts ----

function windowTest() {
  const src = fs.readFileSync(path.join(PLUGIN, 'ui.js'), 'utf8');
  const calls = [];
  const node = (tag, props = {}, kids = []) => ({ tag, props, kids: [].concat(kids).filter(Boolean), hidden: !!props.hidden, textContent: props.text || '', style: {}, classList: { toggle() {}, add() {} }, setAttribute() {}, replaceChildren(...k) { this.kids = k; }, append(...k) { this.kids.push(...k); }, firstChild: { style: {} }, querySelector: () => null });
  const row = (label, hint) => ({ label: { textContent: label }, hint, hidden: false, setHint(h) { this.hint = h; } });
  const sw = () => ({ el: node('input'), on: null, set(v) { this.on = v; } });
  const UI = {
    el: node,
    switch: (fn) => { const s = sw(); s.fn = fn; return s; },
    row,
    card: (title, rows) => ({ title, rows }),
    button: (label, fn) => ({ label, fn, disabled: false }),
    mirrorGuide: () => ({ el: node('div'), target(n) { this.name = n; } }),
  };
  const ctx = {
    UI, I18n: { t: (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? v[k] : m)) },
    TdPlugin: (id) => ({ state: (s) => (s && s.plugins && s.plugins.state && s.plugins.state[id]) || null, running: (s) => !!(s && s.plugins && s.plugins.state && s.plugins.state[id]), places() {}, call: (op, args) => calls.push(JSON.parse(JSON.stringify([op, args === undefined ? null : args]))) }),
    document: { createElementNS: () => ({ setAttribute() {} }) },
    localStorage: { getItem: () => null, setItem() {} },
    setInterval: () => 0,
    matchMedia: () => ({ matches: false }),
  };
  ctx.window = ctx;
  vm.runInNewContext(src, ctx);
  assert.ok(UI.airplayCard && UI.airplayMacTip && UI.airplayPlaying, 'the app’s three slots are filled');
  const card = UI.airplayCard();
  const s = { name: 'nitro', plugins: { state: { airplay: { on: true, name: 'nitro', music: true, sound: false, full: false, error: '', session: { name: 'iPhone', mirroring: true, since: 0, via: 'wifi' } } } } };
  card.update(s);
  const airCard = card.els[2];
  const [airRow] = airCard.rows;
  assert.match(airRow.hint, /Screen Mirroring › nitro/);
  airRow.hidden = false;
  const live = airCard.rows.find((r) => r.label && r.label.textContent === 'Mirroring');
  assert.match(live.hint, /iPhone · since .*, over Wi-Fi/);
  // Off: the receiver's own switches hide.
  card.update({ plugins: { state: { airplay: { on: false, name: 'nitro', session: null } } } });
  assert.ok(airCard.rows.slice(-3).every((r) => r.hidden), 'off: music, sound, full screen hidden');
  // The Mac tip: only while a Mac is the other computer, and its button turns the receiver on.
  const tip = UI.airplayMacTip();
  tip.update({ peer: { os: 'win' }, plugins: { state: { airplay: { on: false } } } });
  assert.strictEqual(tip.el.hidden, true);
  tip.update({ peer: { os: 'mac', name: 'MacBook' }, plugins: { state: { airplay: { on: false, name: 'nitro' } } } });
  assert.strictEqual(tip.el.hidden, false);
  const onBtn = tip.el.kids[1].kids[3].kids[0];
  onBtn.fn();
  assert.deepStrictEqual(calls.at(-1), ['set', { on: true }]);
  // Music: shown only while something plays.
  const np = UI.airplayPlaying();
  np.update({ plugins: { state: { airplay: { on: true, session: null } } } });
  assert.strictEqual(np.el.hidden, true);
  np.update({ plugins: { state: { airplay: { on: true, session: { name: 'iPhone', now: { title: 'Song', artist: 'A', album: 'B', playing: true, position: 0, duration: 100, at: Date.now(), control: true } } } } } });
  assert.strictEqual(np.el.hidden, false);
}

(async () => {
  manifestTest();
  await hostTest();
  loaderTest();
  await airplayTest();
  windowTest();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-airplay: ok');
})().catch((e) => { console.error(e); process.exit(1); });
