// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal as a plugin (shared/plugins/terminal: Windows, Linux and the Mac) with stand-in engines, and what it stands on:
// ctx.pairs (Multi-device's per-pair switches, the host's 'pairs' capability) and shared/plugin-gate.js.
// One-to-one: the server side made at start, this computer → the other only once its switch is on (the app's
// 'settings' event), each applied again when the switches change; Set up and Open Terminal; a forgotten device's
// keys taken out; turned off: its keys taken out (not on quit), and the session's messages no longer reach it.
// Multi-device: one Terminal per computer, each with its nickname's alias and its own pair's switch; the selected
// one takes `ssh twindesk`; renamed with the nicknames; the server side reads each pair; a pair changed: both
// again; the page's unit hook. The Mac the same, with its own engines (Remote Login: no Set up), one-to-one
// and Multi-device (a client per computer on its own peer). A module that was off stays off. Run with: node shared/test/plugin-terminal.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const { gate } = require('../plugin-gate.js');
const main = require('../plugins/terminal/main.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-terminal-plugin-'));
const quiet = () => {};

function engines() {
  const made = { sshd: [], term: [] };
  class Sshd {
    constructor(o) { this.o = o; this.calls = []; made.sshd.push(this); }
    apply() { this.calls.push('apply'); }
    setup() { this.calls.push('setup'); return 'set up'; }
    revokeAll() { this.calls.push('revokeAll'); }
    view() { return { service: 'running' }; }
  }
  class Terminal {
    constructor(o) { this.o = o; this.calls = []; this.status = 'ready'; made.term.push(this); }
    apply() { this.calls.push('apply'); }
    open() { this.calls.push('open'); }
    rename(a) { this.calls.push(['rename', a]); }
    takeDefault() { this.calls.push('default'); }
    view() { return { status: this.status, user: 'me' }; }
  }
  return { made, Sshd, Terminal };
}

function context(settings, pairs) {
  const c = { handlers: {}, stops: [], page: null, saved: 0, electron: new EventEmitter() };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: () => ({
      get: () => settings.terminal,
      save: () => { c.saved += 1; },
      onChange: (fn) => c.stops.push(Hooks.on('settings', (sec) => sec === 'terminal' && fn())),
    }),
    pairs,
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Terminal', fn)) },
    electron: { app: c.electron },
    system: { os: 'linux' },
    refresh: () => {},
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.push(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

function fakeLink() {
  const l = new EventEmitter();
  l.sent = [];
  l.send = (m) => l.sent.push(m);
  l.status = { state: 'connected' };
  return l;
}

function gateTest() {
  const heard = [];
  const link = fakeLink();
  const g = gate();
  const l = g.link(link);
  l.on('ssh.key', (m) => heard.push(m));
  assert.strictEqual(l.status.state, 'connected', 'the rest as it is');
  l.send({ t: 'x' });
  assert.deepStrictEqual(link.sent, [{ t: 'x' }]);
  link.emit('ssh.key', 1);
  g.stop();
  link.emit('ssh.key', 2);
  assert.deepStrictEqual(heard, [1]);
  assert.strictEqual(g.alive, false);
}

async function hostTest() {
  Hooks._reset();
  const bdir = path.join(tmp, 'b', 'pp');
  fs.mkdirSync(bdir, { recursive: true });
  fs.writeFileSync(path.join(bdir, 'twindesk-plugin.json'), JSON.stringify({ id: 'pp', name: 'Pairs', version: '1.0.0', default: true, needs: ['pairs'] }));
  fs.writeFileSync(path.join(bdir, 'main.js'), `exports.activate = (ctx) => { globalThis.__pairs = ctx.pairs; globalThis.__heard = []; if (ctx.pairs) ctx.pairs.onChange((id) => globalThis.__heard.push(id)); };`);
  const consent = new EventEmitter();
  consent.get = (id, f, dir) => id === 'a' && f === 'terminal' && dir === 'in';
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(tmp, 'b'), dataDir: tmp, log: quiet, push: () => {}, services: {
    pairs: { get: (id, f, d) => consent.get(id, f, d), on: (fn) => { consent.on('change', fn); return () => consent.off('change', fn); } },
  } });
  h.start();
  const pairs = globalThis.__pairs;
  assert.strictEqual(pairs.get('a', 'terminal', 'in'), true);
  assert.strictEqual(pairs.get('a', 'terminal', 'sideways'), false, 'any other direction: out');
  assert.strictEqual(pairs.get('b', 'terminal', 'in'), false);
  consent.emit('change', 'a');
  assert.deepStrictEqual(globalThis.__heard, ['a']);
  await h.act({ do: 'set', id: 'pp', on: false });
  consent.emit('change', 'b');
  assert.deepStrictEqual(globalThis.__heard, ['a'], 'stopped: not told');
  assert.strictEqual(consent.listenerCount('change'), 0, 'its listener taken back');
  // One-to-one: no pairs (the switches are the settings).
  const h2 = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(tmp, 'b'), dataDir: path.join(tmp, 'h2'), log: quiet, push: () => {}, services: {} });
  fs.mkdirSync(path.join(tmp, 'h2'), { recursive: true });
  h2.start();
  assert.strictEqual(globalThis.__pairs, null);
  h2.stopAll();
}

async function oneToOne() {
  Hooks._reset();
  const settings = { terminal: { enabled: false, allowMac: true } };
  const { made, Sshd, Terminal } = engines();
  const link = fakeLink();
  Hooks.serve('terminal', { link });
  const c = context(settings, null);
  await main.activate(c.ctx, { Sshd, Terminal });

  // The server side at start; this computer → the other not while its switch is off.
  assert.strictEqual(made.sshd.length, 1);
  const sshd = made.sshd[0];
  assert.strictEqual(sshd.o.settings.terminal, settings.terminal, 'the live switches');
  assert.strictEqual(sshd.o.bus, undefined, 'one-to-one');
  assert.strictEqual(made.term.length, 0);
  assert.deepStrictEqual(c.page(), { view: { status: 'off', message: '', command: 'ssh twindesk' }, server: { service: 'running' } });
  sshd.o.save();
  assert.strictEqual(c.saved, 1);
  // The engines listen on the link through the plugin.
  let keys = 0;
  sshd.o.link.on('ssh.key', () => { keys += 1; });
  link.emit('ssh.key', {});
  assert.strictEqual(keys, 1);

  // Open a terminal on {name}: on (the app's switch, then its event).
  settings.terminal.enabled = true;
  Hooks.emit('settings', 'terminal');
  assert.strictEqual(made.term.length, 1);
  const term = made.term[0];
  assert.deepStrictEqual(term.calls, ['apply']);
  assert.deepStrictEqual(sshd.calls, ['apply']);
  Hooks.emit('settings', 'terminal');
  assert.deepStrictEqual([made.term.length, term.calls.length, sshd.calls.length], [1, 2, 2], 'applied again, not made again');
  assert.deepStrictEqual(c.page().view, { status: 'ready', user: 'me' });

  // Set up, Open Terminal; this device forgotten.
  assert.strictEqual(await c.handlers.setup(), 'set up');
  c.handlers.open();
  assert.strictEqual(term.calls.at(-1), 'open');
  Hooks.emit('forgotten');
  assert.strictEqual(sshd.calls.at(-1), 'revokeAll');

  // Turned off: its keys out, and the link no longer reaches it.
  sshd.calls.length = 0;
  c.stop();
  assert.deepStrictEqual(sshd.calls, ['revokeAll']);
  link.emit('ssh.key', {});
  assert.strictEqual(keys, 1, 'stopped: not heard');
  Hooks.emit('settings', 'terminal');
  assert.strictEqual(term.calls.filter((x) => x === 'apply').length, 2, 'stopped: not told');
}

async function quitting() {
  Hooks._reset();
  const settings = { terminal: { enabled: false } };
  const { made, Sshd, Terminal } = engines();
  Hooks.serve('terminal', { link: fakeLink() });
  const c = context(settings, null);
  await main.activate(c.ctx, { Sshd, Terminal });
  c.electron.emit('before-quit');
  c.stop();
  assert.ok(!made.sshd[0].calls.includes('revokeAll'), 'on quit its keys stay (no administrator prompt at every quit)');
  assert.strictEqual(c.electron.listenerCount('before-quit'), 0);
}

async function multiDevice() {
  Hooks._reset();
  const settings = { terminal: { enabled: true, allowMac: true } };
  const { made, Sshd, Terminal } = engines();
  // A mesh: two computers and a phone connected; each one's own link (hub.scoped).
  const hub = new EventEmitter();
  hub.selectedId = 'a';
  const sessions = new Map([['a', { connected: true, peerOs: 'win', displayName: () => 'Ryzen9' }], ['b', { connected: true, peerOs: 'mac', displayName: () => 'MacBook' }], ['p', { connected: true, peerOs: 'android', displayName: () => 'Pixel' }]]);
  hub.sessions = sessions;
  const scoped = {};
  hub.scoped = (id) => { const l = fakeLink(); scoped[id] = l; return l; };
  hub._connectedIds = () => ['a', 'b', 'p'];
  hub.bus = { on() {}, onPeer() {}, send: () => true };
  const pairsBus = new EventEmitter();
  const allowed = { a: true, b: false };
  const pairs = { get: (id, f, dir) => f === 'terminal' && dir === 'in' && !!allowed[id], onChange: (fn) => pairsBus.on('change', fn) };
  const names = { alias: (id, name) => 'twindesk-' + (id === 'b' ? 'mac' : name.toLowerCase()) };
  Hooks.serve('terminal', { link: fakeLink(), hub, names });
  const c = context(settings, pairs);
  await main.activate(c.ctx, { Sshd, Terminal });

  // One per computer, none for the phone, each with its alias and its own pair's switch.
  assert.deepStrictEqual(made.term.map((t) => t.o.alias), ['twindesk-ryzen9', 'twindesk-mac']);
  assert.deepStrictEqual(made.term.map((t) => t.o.enabled()), [true, false]);
  assert.deepStrictEqual(made.term.map((t) => t.o.isDefault()), [true, false]);
  assert.strictEqual(made.term[1].o.peerName(), 'MacBook', 'its own link’s device');
  // The server side: every device's key by its own pair.
  const sshd = made.sshd[0];
  assert.strictEqual(sshd.o.consent.get('a', 'terminal', 'in'), true);
  assert.ok(sshd.o.bus, 'the mesh’s bus');
  // Selected: `ssh twindesk` is that one's.
  hub.emit('selected', 'b');
  assert.strictEqual(made.term[1].calls.at(-1), 'default');
  // Renamed: its alias again.
  names.alias = (id, name) => 'twindesk-new-' + name.toLowerCase();
  Hooks.emit('termNames', ['b']);
  assert.deepStrictEqual(made.term[1].calls.at(-1), ['rename', 'twindesk-new-macbook']);
  // A pair changed: both sides again.
  pairsBus.emit('change', 'a');
  assert.strictEqual(sshd.calls.at(-1), 'apply');
  assert.strictEqual(made.term[0].calls.at(-1), 'apply');
  // The page's unit hook; the selected one's view.
  assert.deepStrictEqual(Hooks.call('terminalUnit', 'a'), { ready: true, why: 'ready' });
  assert.strictEqual(Hooks.call('terminalUnit', 'p'), null, 'no Terminal for a phone');
  // Stopped: the mesh's events no longer reach it.
  c.stop();
  hub.emit('selected', 'a');
  assert.notStrictEqual(made.term[0].calls.at(-1), 'default');
  assert.strictEqual(Hooks.call('terminalUnit', 'a'), undefined);
}

// The Mac: ./mac/server.js (keys into authorized_keys for Remote Login) and ./mac/client.js.
function macEngines() {
  const made = { server: [], client: [] };
  class MacServer extends EventEmitter {
    constructor(peer, getSettings, mesh) { super(); Object.assign(this, { peer, getSettings, mesh, calls: [] }); made.server.push(this); }
    applySettings() { this.calls.push('apply'); }
    forget(id) { this.calls.push(['forget', id]); }
    revokeAll() { this.calls.push('revokeAll'); }
    stop() { this.calls.push('stop'); }
    get view() { return { remoteLogin: true, installed: 1 }; }
  }
  class MacClient extends EventEmitter {
    constructor(peer, getSettings, mesh) { super(); Object.assign(this, { peer, getSettings, mesh, calls: [], status: { ready: true, why: null } }); made.client.push(this); }
    applySettings() { this.calls.push('apply'); }
    openShell() { this.calls.push('open'); }
    rename(a) { this.calls.push(['rename', a]); }
    takeDefault() { this.calls.push('default'); }
    get view() { return { ready: true, user: 'me' }; }
  }
  return { made, MacServer, MacClient };
}

async function mac() {
  Hooks._reset();
  const settings = { terminal: { allowPc: true, connectPc: true } };
  const { made, MacServer, MacClient } = macEngines();
  const peer = fakeLink();
  Hooks.serve('terminal', { server: peer });
  const c = context(settings, null);
  c.ctx.system.os = 'mac';
  await main.activate(c.ctx, { MacServer, MacClient });
  const [server] = made.server;
  const [client] = made.client;
  assert.strictEqual(server.getSettings().terminal, settings.terminal, 'the live switches');
  assert.strictEqual(server.mesh, undefined, 'one-to-one');
  assert.deepStrictEqual(c.page(), { view: { remoteLogin: true, installed: 1 }, toPc: { ready: true, user: 'me' } });
  // Through the plugin: the peer's messages; Open; the switches (its page, a pair's switch); a forgotten device.
  let keys = 0;
  server.peer.on('t:ssh.key', () => { keys += 1; });
  peer.emit('t:ssh.key', {});
  c.handlers.open();
  assert.deepStrictEqual(client.calls, ['open']);
  Hooks.emit('settings', 'terminal');
  assert.deepStrictEqual([server.calls.at(-1), client.calls.at(-1)], ['apply', 'apply']);
  Hooks.emit('forgotten', 'pc-1');
  assert.deepStrictEqual(server.calls.at(-1), ['forget', 'pc-1']);
  // Turned off: no more looking at Remote Login, its keys out; the peer no longer reaches it.
  server.calls.length = 0;
  c.stop();
  assert.deepStrictEqual(server.calls, ['stop', 'revokeAll']);
  peer.emit('t:ssh.key', {});
  assert.strictEqual(keys, 1);
}

async function macMulti() {
  Hooks._reset();
  const settings = { terminal: { allowPc: true, connectPc: true } };
  const { made, MacServer, MacClient } = macEngines();
  const hub = new EventEmitter();
  hub.selectedId = 'w';
  const sessions = new Map([['w', { connected: true, peerOs: 'win', displayName: () => 'Ryzen9' }], ['p', { connected: true, peerOs: 'ios', displayName: () => 'iPhone' }]]);
  sessions.list = () => [...sessions.entries()].map(([id, x]) => ({ id, ...x }));
  hub.sessions = sessions;
  const welcome = [];
  hub.bus = { on() {}, onPeer: (e, fn) => e === 'welcome' && welcome.push(fn), send: () => true, connectedIds: () => ['w'] };
  const bound = [];
  const pairsBus = new EventEmitter();
  const pairs = { get: (id, f, dir) => f === 'terminal' && (dir === 'in' ? id === 'w' : id === 'l'), onChange: (fn) => pairsBus.on('change', fn) };
  Hooks.serve('terminal', { server: fakeLink(), hub, names: { alias: (id, name) => 'twindesk-' + name.toLowerCase() }, scopedPeer: () => { const p = fakeLink(); p.bind = (id) => bound.push(id); return p; } });
  const c = context(settings, pairs);
  c.ctx.system.os = 'mac';
  await main.activate(c.ctx, { MacServer, MacClient });
  const [server] = made.server;
  assert.strictEqual(server.mesh.consent.get('l', 'terminal', 'out'), true, 'each device’s own pair');
  assert.strictEqual(server.mesh.consent.get('l', 'clipboard', 'out'), false, 'its own feature only');
  // A client per computer there (not the iPhone), bound to it after it listens.
  assert.deepStrictEqual(made.client.map((u) => u.mesh.alias), ['twindesk-ryzen9']);
  assert.deepStrictEqual(bound, ['w']);
  assert.strictEqual(made.client[0].mesh.enabled(), true);
  // Another computer connects.
  sessions.set('l', { connected: true, peerOs: 'linux', displayName: () => 'nitro' });
  welcome[0]('l');
  assert.deepStrictEqual(made.client.map((u) => u.mesh.alias), ['twindesk-ryzen9', 'twindesk-nitro']);
  assert.strictEqual(made.client[1].mesh.enabled(), false);
  hub.emit('selected', 'l');
  assert.strictEqual(made.client[1].calls.at(-1), 'default');
  Hooks.emit('termNames', ['l']);
  assert.deepStrictEqual(made.client[1].calls.at(-1), ['rename', 'twindesk-nitro']);
  pairsBus.emit('change', 'l');
  assert.strictEqual(server.calls.at(-1), 'apply');
  assert.deepStrictEqual(Hooks.call('terminalUnit', 'w'), { ready: true, why: '' });
  c.stop();
  welcome[0]('x');
  assert.strictEqual(made.client.length, 2, 'stopped: the mesh no longer reaches it');
}

function manifest() {
  assert.deepStrictEqual(main.migrate({ modules: { off: ['terminal'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: [] } }), {});
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'terminal', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.ui, ['ui.js', 'ui-mac.js']);
  assert.strictEqual(M.fit(M.manifest(raw).m, 'linux', '3.3.4').ok, false, 'pairs and settings are first-party');
}

(async () => {
  gateTest();
  await hostTest();
  await oneToOne();
  await quitting();
  await multiDevice();
  await mac();
  await macMulti();
  manifest();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-terminal: ok');
})().catch((e) => { console.error(e); process.exit(1); });
