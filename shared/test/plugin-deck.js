// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Wave 2 (docs/plugins-proposal.md, 2.1): the Deck's extension point (shared/deck-ext.js, ctx.deck) with the
// real Deck (shared/deck.js), secret settings sealed at rest (shared/seal.js), ctx.helper limited to the
// manifest's ops, ctx.open with a bundled plugin's schemes, and the three plugins that came out of the
// Deck: OBS Studio, Coding agents and builds, Spotify. And the Deck itself as a plugin (shared/plugins/deck, Wave 4):
//   positive  a Deck on each phone's session (there at start, made later, a new Multi-device phone) and on TwinDesk
//             Web's bus, each offering itself to a phone there now; its view as its state; the editor's save, run,
//             apps and state through its handlers; a layout saved reaches every device
//   negative  the same session twice gets one Deck; a computer isn't offered a Deck; a bad save or run is refused;
//             turned off: every Deck takes its listeners off (TwinDesk Web then says the Deck is off), nothing joins
//             any more, its hooks' listeners gone; the manifest, migrate, the page and no main holding a Deck
// Run with: node shared/test/plugin-deck.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const X = require('../deck-ext.js');
const Seal = require('../seal.js');
const { PluginHost } = require('../plugin-host.js');
const { startDeck } = require('../deck.js');
const P = require('../protocol.js');

const T = P.T;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-deck-'));
const quiet = () => {};
const tick = () => new Promise((r) => setTimeout(r, 5));

// ---- the registry ----

function registryTest() {
  X._reset();
  let changes = 0;
  X.onChange(() => changes++);
  const off = X.kind('obs', 'OBS Studio', { run: async (a) => `ran ${a.what}`, after: 400 });
  assert.throws(() => X.kind('obs', 'Another', { run: () => {} }), /OBS Studio’s/, 'one owner per kind');
  assert.ok(X.hasKind('obs'));
  assert.strictEqual(X.afterKind('obs'), 400);
  const offCaps = X.caps('Spotify', () => ({ spotify: true }));
  X.caps('Broken', () => { throw new Error('x'); });
  assert.deepStrictEqual(X.allCaps(), { spotify: true }, 'a failing caps says nothing');
  off();
  offCaps();
  assert.ok(!X.hasKind('obs'));
  assert.ok(changes >= 4, 'the Deck hears each change');
  X._reset();
}

// ---- a plugin on the real Deck ----

class FakeServer extends EventEmitter {
  constructor() { super(); this.sent = []; this.current = null; }
  sendToClient(m) { this.sent.push(m); }
  last(t) { return [...this.sent].reverse().find((m) => m.t === t); }
}
const fakeSys = {
  caps: () => ({ audio: false, outputs: false, mic: false, bt: false, bright: false, win: true, windows: true, darkmode: true, dnd: false, screenoff: true }),
  state: async () => ({ dark: false }),
  url: async () => {},
};

function bundled(name, files) {
  const dir = path.join(tmp, name, 'bundled');
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}

async function deckTest() {
  X._reset();
  const ran = [];
  const bdir = bundled('deck', {
    'tdeck/twindesk-plugin.json': { id: 'tdeck', name: 'Test deck', version: '1.0.0', default: true, needs: ['deck'] },
    'tdeck/main.js': `exports.activate = (ctx) => {
      ctx.deck.kind('obs', { run: (a) => { globalThis.__ran.push(a.what + ':' + (a.name || '')); }, after: 1 });
      ctx.deck.state('obs', { want: ({ uses, req }) => req.obs || uses('obs'), get: async () => ({ on: true, scenes: ['Game'] }) });
      ctx.deck.state('never', { want: () => false, get: async () => { throw new Error('asked'); } });
      ctx.deck.widget('build', { run: async (a) => { globalThis.__ran.push('build ' + a.repo); } });
      ctx.deck.caps(() => ({ spotify: true }));
    };`,
  });
  globalThis.__ran = ran;
  const host = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: bdir, dataDir: path.join(tmp, 'deck'), services: {}, push: () => {}, log: quiet });

  const server = new FakeServer();
  const settings = { deck: { spaces: [{ id: 's', name: 'Main', pages: [{ id: 'p', name: 'One', tiles: [
    { id: 't1', x: 0, y: 0, action: { k: 'obs', what: 'scene', name: 'Game' } },
    { id: 't2', x: 1, y: 0, action: { k: 'widget', what: 'build', repo: 'icariantk/TwinDesk' } },
  ] }] }] } };
  const d = startDeck({ platform: 'linux', helper: { send() {}, request: async () => ({}) }, server, settings: () => settings, saveSettings: () => {}, readClipboard: () => '', onChange: () => {}, sys: fakeSys });
  server.current = { os: 'android', name: 'Pixel' };
  server.emit('client', server.current);
  server.emit(`t:${T.DECK_HELLO}`, {});

  // No plugin: OBS isn't offered, its tile says why, and no state is asked for.
  assert.ok(!server.last(T.DECK_LAYOUT).can.includes('obs'));
  assert.ok(!server.last(T.DECK_LAYOUT).can.includes('spotify'));
  await assert.rejects(d.exec({ k: 'obs', what: 'record' }), /Not on this computer/);
  assert.strictEqual((await d.state(true)).obs, undefined);

  // The plugin on: offered (the layout goes to the device again), run, its state there, a widget's tap.
  host.start();
  await tick();
  const lay = server.last(T.DECK_LAYOUT);
  assert.ok(lay.can.includes('obs') && lay.caps.spotify, 'the device is told at once');
  assert.ok(!lay.can.includes('spotify'), 'caps alone don’t offer a kind no plugin runs');
  await d.exec({ k: 'obs', what: 'scene', name: 'Game' });
  await d.exec({ k: 'widget', what: 'build', repo: 'icariantk/TwinDesk' });
  assert.deepStrictEqual(ran, ['scene:Game', 'build icariantk/TwinDesk']);
  const st = await d.state();
  assert.deepStrictEqual(st.obs, { on: true, scenes: ['Game'] }, 'a tile uses OBS');
  assert.ok(!('never' in st), 'not wanted: not asked');
  // A device's tap runs it, and its state follows.
  server.sent = [];
  server.emit(`t:${T.DECK_RUN}`, { id: 't1' });
  await tick(); await tick();
  assert.deepStrictEqual(server.last(T.DECK_DONE), { t: T.DECK_DONE, id: 't1', ok: true });
  assert.ok(server.last(T.DECK_STATE), 'after: its state again');

  // Switched off: gone from the Deck again.
  await host.act({ do: 'set', id: 'tdeck', on: false });
  assert.ok(!server.last(T.DECK_LAYOUT).can.includes('obs'));
  await assert.rejects(d.exec({ k: 'obs', what: 'record' }), /Not on this computer/);
  host.stopAll();
  X._reset();
}

// ---- secret settings, the helper, schemes ----

async function hostTest() {
  const fakeSafe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from([...s].reverse().join('')), decryptString: (b) => [...b.toString()].reverse().join('') };
  Seal._use(fakeSafe);
  assert.strictEqual(Seal.unseal(Seal.seal('hunter2')), 'hunter2');
  assert.ok(Seal.seal('hunter2').startsWith('enc:'));
  assert.strictEqual(Seal.unseal('plain:abc'), 'abc');
  assert.strictEqual(Seal.unseal('written before'), 'written before', 'a secret kept before sealing');

  const opened = [];
  const helperCalls = [];
  const dir = path.join(tmp, 'host');
  const bdir = bundled('host', {
    'sec/twindesk-plugin.json': { id: 'sec', name: 'Secrets', version: '1.0.0', default: true, needs: ['open'], helper: ['deckMediaCtl'], schemes: ['spotify', 'javascript'],
      settings: [{ key: 'token', type: 'text', secret: true }, { key: 'n', type: 'number', default: 1 }] },
    'sec/main.js': 'exports.activate = (ctx) => { globalThis.__sec = ctx; };',
  });
  const h = new PluginHost({ system: 'win', version: '3.3.4', bundledDir: bdir, dataDir: dir, log: quiet, push: () => {},
    services: { open: async (t) => { opened.push(['open', t]); }, openLink: async (t) => { opened.push(['link', t]); }, helper: () => ({ request: async (op, a) => { helperCalls.push([op, a]); return 'ok'; } }) } });
  h.start();
  const ctx = globalThis.__sec;
  assert.ok(ctx, h.view().list[0].why || h.view().list[0].error);
  await h.act({ do: 'setting', id: 'sec', key: 'token', value: 'ghp_secret' });
  const kept = JSON.parse(fs.readFileSync(path.join(dir, 'plugins.json'), 'utf8')).settings.sec;
  assert.ok(kept.token.startsWith('enc:') && !JSON.stringify(kept).includes('ghp_secret'), 'sealed at rest');
  assert.deepStrictEqual(Object.keys(kept), ['token'], 'only what was set');
  assert.strictEqual(ctx.settings().token, 'ghp_secret', 'the plugin reads it in the clear');
  assert.strictEqual(h.view().list[0].values.token, '••••••', 'never to the window');
  assert.strictEqual((await h.act({ do: 'setting', id: 'sec', key: 'token', value: 'ghp_secret' })).ok, false, 'the same again: unchanged');
  // The helper: only the ops it named.
  assert.strictEqual(await ctx.helper.request('deckMediaCtl', { a: 'shuffle' }), 'ok');
  await assert.rejects(ctx.helper.request('deckBtRadio', { on: false }), /isn’t in sec’s manifest/);
  assert.deepStrictEqual(helperCalls, [['deckMediaCtl', { a: 'shuffle' }]]);
  // Links: its own scheme to the system; javascript: is never one; the rest as before.
  await ctx.open('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M');
  await ctx.open('javascript:alert(1)');
  await ctx.open('https://example.org');
  assert.deepStrictEqual(opened, [['link', 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M'], ['open', 'javascript:alert(1)'], ['open', 'https://example.org']]);
  h.stopAll();
  // Added by hand: no schemes, no helper.
  const M = require('../plugin-model.js');
  const mine = M.manifest({ id: 'mine', name: 'Mine', version: '1.0.0', helper: ['deckMediaCtl'], schemes: ['spotify'] }).m;
  assert.deepStrictEqual(mine.schemes, []);
  assert.strictEqual(M.fit(mine, 'win', '3.3.4').ok, false, 'helper is first-party');
  Seal._use(undefined);
}

// ---- the three plugins, each with a stand-in ctx ----

function fakeCtx(osName, settings = {}) {
  const reg = { kinds: {}, states: {}, widgets: {}, caps: null, refreshed: 0, opened: [], runs: [], helper: [] };
  let onSettings = null;
  const ctx = {
    system: { os: osName },
    settings: () => settings,
    onSettings: (fn) => { onSettings = fn; },
    handle: (op, fn) => { reg[op] = fn; },
    page: (fn) => { reg.page = fn; },
    refresh: () => {},
    onStop: () => {},
    open: async (t) => { reg.opened.push(t); },
    deck: {
      kind: (k, o) => { reg.kinds[k] = o; },
      state: (k, o) => { reg.states[k] = o; },
      widget: (w, o) => { reg.widgets[w] = o; },
      caps: (fn) => { reg.caps = fn; },
      refresh: () => { reg.refreshed++; },
    },
    helper: { request: async (op, a) => { reg.helper.push([op, a]); } },
    shell: { run: async (f, args) => { reg.runs.push([f, ...args]); return args.includes('org.freedesktop.DBus.Properties.Get') ? '(<true>,)' : ''; } },
  };
  return { ctx, reg, set: (v) => { Object.assign(settings, v); if (onSettings) onSettings(settings); } };
}

async function pluginsTest() {
  // OBS Studio: its settings from the Deck's, its kind, its state when a tile or an editor wants it.
  const obs = require('../plugins/obs/main.js');
  assert.deepStrictEqual(obs.migrate({ deckObs: { port: 4460, pass: 'plain:pw' } }, { unseal: Seal.unseal }), { port: 4460, pass: 'pw' });
  assert.deepStrictEqual(obs.migrate({}, { unseal: Seal.unseal }), { port: 4455, pass: '' });
  const o = fakeCtx('mac', { port: 4455, pass: 'pw' });
  const made = [];
  obs.activate(o.ctx, { make: (cfg) => { const x = { cfg, closed: 0, run: async (w, n) => made.push([w, n]), state: async () => ({ on: true, scenes: [] }), close() { this.closed++; } }; made.push(x); return x; } });
  await o.reg.kinds.obs.run({ k: 'obs', what: 'scene', name: 'Game' });
  assert.deepStrictEqual(made[0].cfg.config(), { port: 4455, pass: 'pw' });
  assert.deepStrictEqual(made[1], ['scene', 'Game']);
  assert.strictEqual(o.reg.kinds.obs.after, 400);
  assert.strictEqual(o.reg.states.obs.want({ uses: () => false, req: { obs: false } }), false, 'nothing tried otherwise');
  assert.strictEqual(o.reg.states.obs.want({ uses: () => false, req: { obs: true } }), true, 'an editor asks');
  assert.deepStrictEqual(await o.reg.states.obs.get(), { on: true, scenes: [] });
  assert.match(JSON.stringify(o.reg.page()), /Connected to OBS Studio/);
  o.set({ port: 4456 });
  assert.strictEqual(made[0].closed, 1, 'new settings: connected again with them');
  assert.strictEqual(o.reg.refreshed, 1);

  // Coding agents and builds: the agents while a widget shows them; builds, a token, a tap.
  const dev = require('../plugins/dev-widgets/main.js');
  assert.deepStrictEqual(dev.migrate({ deckGitHub: 'plain:ghp_x' }, { unseal: Seal.unseal }), { githubToken: 'ghp_x' });
  const g = fakeCtx('linux', { githubToken: 'ghp_x' });
  const asked = [];
  dev.activate(g.ctx, {
    agentsOf: () => async (w) => ({ sessions: [], usage: [], quota: w.quota }),
    build: async (repo, branch, token) => { asked.push([repo, branch, token]); return { repo, url: 'https://github.com/x/y/actions/runs/1' }; },
  });
  const ws = [{ what: 'quota' }, { what: 'build', repo: 'x/y', branch: '' }, { what: 'build', repo: 'x/y', branch: '' }, { what: 'clock' }];
  assert.ok(g.reg.states.agents.want({ widgets: ws }));
  assert.deepStrictEqual(await g.reg.states.agents.get({ widgets: ws }), { sessions: [], usage: [], quota: true });
  assert.strictEqual(g.reg.states.builds.want({ widgets: [{ what: 'clock' }] }), false);
  assert.strictEqual((await g.reg.states.builds.get({ widgets: ws })).length, 1, 'the same repository once');
  await g.reg.widgets.build.run({ k: 'widget', what: 'build', repo: 'x/y', branch: 'main' });
  assert.deepStrictEqual(g.reg.opened, ['https://github.com/x/y/actions/runs/1']);
  assert.deepStrictEqual(asked.at(-1), ['x/y', 'main', 'ghp_x']);

  // Spotify: play opens the link; shuffle and repeat by system.
  const sp = require('../plugins/spotify/main.js');
  const w = fakeCtx('win');
  sp.activate(w.ctx, { has: () => false });
  assert.deepStrictEqual(w.reg.caps(), { spotify: true, spotifyModes: true });
  await w.reg.kinds.spotify.run({ k: 'spotify', what: 'play', uri: 'spotify:album:1' });
  await w.reg.kinds.spotify.run({ k: 'spotify', what: 'shuffle' });
  assert.deepStrictEqual(w.reg.opened, ['spotify:album:1']);
  assert.deepStrictEqual(w.reg.helper, [['deckMediaCtl', { a: 'shuffle', app: 'Spotify' }]]);
  await assert.rejects(w.reg.kinds.spotify.run({ k: 'spotify', what: 'play', uri: '' }), /No playlist/);
  const l = fakeCtx('linux');
  sp.activate(l.ctx, { has: (n) => n === 'gdbus' });
  assert.strictEqual(l.reg.caps().spotifyModes, true);
  await l.reg.kinds.spotify.run({ k: 'spotify', what: 'play', uri: 'spotify:album:1' });
  await l.reg.kinds.spotify.run({ k: 'spotify', what: 'shuffle' });
  assert.deepStrictEqual(l.reg.opened, [], 'MPRIS opened it');
  assert.ok(l.reg.runs[0].includes('org.mpris.MediaPlayer2.Player.OpenUri'));
  assert.deepStrictEqual(l.reg.runs.at(-1).slice(-1), ['<false>'], 'shuffle was on: off');
  const m = fakeCtx('mac');
  sp.activate(m.ctx, { has: () => true });
  assert.strictEqual(m.reg.caps().spotifyModes, false);
  await assert.rejects(m.reg.kinds.spotify.run({ k: 'spotify', what: 'repeat' }), /Not on this computer/);

  // The bundled manifests are valid and on by default.
  const M = require('../plugin-model.js');
  for (const id of ['obs', 'dev-widgets', 'spotify']) {
    const r = M.manifest(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', id, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
    assert.ok(r.ok, `${id}: ${r.why}`);
    assert.ok(r.m.default && r.m.needs.includes('deck'));
    for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, `${id} on ${sys}`);
  }
}

// A session as the Deck sees it: a phone's, or TwinDesk Web's bus.
function session(current) {
  const s = new EventEmitter();
  s.current = current;
  s.sent = [];
  s.sendToClient = (m) => s.sent.push(m);
  return s;
}

async function deckPluginTest() {
  const Hooks = require('../app-hooks.js');
  const main = require('../plugins/deck/main.js');
  const { startDeck, Deck } = require('../deck.js');
  for (const d of [...Deck.all]) d.shutdown(); // the tests above' Decks
  Hooks._reset();
  const settings = { deck: null };
  const sys = { caps: () => ({ audio: true }), apps: async () => [{ id: 'a', name: 'A' }], run: async () => {}, state: async () => ({ volume: 1 }) };
  const pixel = { os: 'android', deviceId: 'p1', name: 'Pixel' };
  const one = session(pixel); // there at start
  let web = null;
  let refreshed = 0;
  Hooks.serve('deck', {
    make: (onChange) => startDeck({ platform: 'linux', helper: () => null, server: null, settings: () => settings, saveSettings() {}, readClipboard: () => '', onChange, sys }),
    phones: () => [one],
    web: () => web,
  });
  const c = { handlers: {}, stops: [], page: null };
  const ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    refresh: () => { refreshed += 1; },
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  await main.activate(ctx, { electron: null });
  // Positive: the phone there at start offered a Deck now.
  assert.ok(one.sent.some((m) => m.t === P.T.DECK_OFFER), 'a phone there now: offered');
  one.emit(`t:${P.T.DECK_HELLO}`, {});
  assert.deepStrictEqual(c.page().surface, ['Pixel'], 'its view: the device with a Deck');
  // A phone's session made later (one-to-one), a new Multi-device phone, TwinDesk Web's bus.
  const two = session(pixel);
  Hooks.emit('deckPhone', two);
  Hooks.emit('deckPhone', two); // the same again: one Deck
  const three = session({ os: 'android', deviceId: 'p3', name: 'Other' });
  Hooks.emit('phoneUnit', { link: three });
  web = session({ os: 'web', name: 'iPad' });
  Hooks.emit('deckWeb', web);
  assert.strictEqual(two.listenerCount(`t:${P.T.DECK_HELLO}`), 1, 'one Deck per session');
  assert.strictEqual(three.listenerCount(`t:${P.T.DECK_HELLO}`), 1);
  assert.strictEqual(web.listenerCount(`t:${P.T.DECK_HELLO}`), 1, 'TwinDesk Web’s bus: the Deck is on');
  assert.ok(!web.sent.some((m) => m.t === P.T.DECK_OFFER), 'a web device isn’t offered one: it asks');
  // Negative: a computer isn't offered one.
  const pc = session({ os: 'linux', deviceId: 'pc', name: 'PC' });
  Hooks.emit('deckPhone', pc);
  assert.ok(!pc.sent.some((m) => m.t === P.T.DECK_OFFER), 'a computer has no Deck to show');
  // The editor: save reaches every device with a Deck; run, apps, state.
  const before = one.sent.length;
  assert.strictEqual(c.handlers.save({ layout: { spaces: [] } }), true);
  assert.ok(one.sent.slice(before).some((m) => m.t === P.T.DECK_LAYOUT), 'a layout saved here reaches the device');
  assert.ok(settings.deck, 'kept in the app’s settings');
  assert.strictEqual(c.handlers.save({ layout: 'x' }), false, 'not a layout: refused');
  assert.deepStrictEqual(await c.handlers.run({}), { ok: false }, 'no action: refused');
  assert.deepStrictEqual(await c.handlers.apps({}), [{ id: 'a', name: 'A' }]);
  assert.strictEqual(typeof (await c.handlers.state({ obs: false })), 'object');
  assert.strictEqual(await c.handlers.pick({ kind: 'any' }), '', 'no Electron here: nothing picked');
  // Turned off: every Deck takes its listeners off; TwinDesk Web then says the Deck is off; nothing joins.
  for (const fn of c.stops.splice(0)) fn();
  for (const s of [one, two, three, web]) assert.strictEqual(s.listenerCount(`t:${P.T.DECK_HELLO}`), 0, 'its listeners off');
  assert.strictEqual(one.listenerCount('client'), 0);
  const late = session(pixel);
  Hooks.emit('deckPhone', late);
  assert.strictEqual(late.listenerCount(`t:${P.T.DECK_HELLO}`), 0, 'off: nothing joins');
  assert.strictEqual(require('../deck.js').Deck.view(), null, 'no Deck left');

  // The manifest, migrate, the page, and the mains: none holds a Deck, each serves its maker.
  const M = require('../plugin-model.js');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'deck', 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys2 of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys2, '3.3.4').ok, sys2);
  assert.deepStrictEqual(r.m.ui, ['ui.css', 'ui.js']);
  assert.ok(/places\(\['deck'\]\)/.test(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'deck', 'ui.js'), 'utf8')));
  assert.deepStrictEqual(main.migrate({ modules: { off: ['deck'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: [] } }), {});
  const root = path.join(__dirname, '..', '..');
  for (const f of ['linux/main.js', 'windows/main.js', 'mac/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js', 'mac/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/loadDeck|svc\.deck\b|\bdeck\.(add|attach|web|view)\(/.test(src), `${f} holds no Deck`);
    assert.ok(/Hooks\.serve\('deck'/.test(src), `${f} serves the Deck's maker`);
    // TwinDesk Web still gets its settings beside the Deck's bus (a comment once hid them: startWeb threw at start).
    // The Mac's mains call startWeb themselves, one key a line.
    if (!src.includes('setupWeb({')) continue;
    const call = src.slice(src.indexOf('setupWeb({'), src.indexOf('});', src.indexOf('setupWeb({')));
    const code = call.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
    for (const k of ['deck:', 'settings:', 'save:', 'pushState']) assert.ok(code.includes(k), `${f}: setupWeb gets ${k}`);
  }
  Hooks._reset();
}

(async () => {
  registryTest();
  await deckTest();
  await hostTest();
  await pluginsTest();
  await deckPluginTest();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-deck: ok');
})().catch((e) => { console.error(e); process.exit(1); });
