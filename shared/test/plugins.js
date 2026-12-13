// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins (shared/plugin-model.js, shared/plugin-host.js): manifests, capabilities per system, two hosts
// talking through a fake mesh and a fake session, the example plugin (shared/plugins/ping), install and
// remove, and the Local API's plugin routes. Run with: node shared/test/plugins.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const { LocalApi } = require('../localapi.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugins-'));
const BUNDLED = path.join(__dirname, '..', 'plugins');
const quiet = () => {};
const tick = () => new Promise((r) => setTimeout(r, 5));

function writePlugin(dir, manifest, main) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, manifest.main || 'main.js'), main);
  return dir;
}

// ---- the model ----

{
  const ok = M.manifest({ id: 'obs', name: 'OBS', version: '1.2.0', needs: ['peer', 'nope'], wants: ['peer', 'notify'], page: { title: 'OBS', icon: 'zzz' } });
  assert.ok(ok.ok, ok.why);
  assert.deepStrictEqual(ok.m.needs, ['peer', 'page'], 'unknown caps dropped; a page needs page');
  assert.deepStrictEqual(ok.m.wants, ['notify'], 'a need isn’t a want too');
  assert.strictEqual(ok.m.page.icon, 'apps', 'unknown icon');
  assert.strictEqual(ok.m.default, false, 'only bundled ones are on by default');
  assert.strictEqual(M.manifest({ id: 'x', name: 'X', version: '1.0.0' }).ok, false, 'id too short');
  assert.strictEqual(M.manifest({ id: 'Bad', name: 'X', version: '1.0.0' }).ok, false, 'uppercase id');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: 'one' }).ok, false, 'version');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', main: '../evil.js' }).ok, false, 'main outside');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', main: '/etc/x.js' }).ok, false, 'absolute main');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', engines: { api: 99 } }).ok, false, 'a newer API');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', platforms: ['android'] }).ok, false, 'phones don’t run plugins');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', settings: [{ key: 'a', type: 'bool' }, { key: 'a', type: 'text' }] }).ok, false, 'two settings, one key');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', default: true }, { bundled: true }).m.default, true);

  assert.ok(M.satisfies('3.3.3', '>=3.3.0'));
  assert.ok(!M.satisfies('3.2.9', '>=3.3.0'));
  assert.ok(M.satisfies('3.3.3', '>=3.0 <4'));
  assert.ok(!M.satisfies('4.0.0', '>=3.0 <4'));
  assert.ok(M.satisfies('3.3.3', '3.3.3'));
  assert.ok(!M.satisfies('3.3.3', '^3.0.0'), 'unknown ranges refuse');

  const m = M.manifest({ id: 'abc', name: 'X', version: '1.0.0', needs: ['peer'], wants: ['clipboard'], platforms: ['linux'], engines: { twindesk: '>=3.3.0' } }).m;
  assert.deepStrictEqual(M.fit(m, 'linux', '3.3.3'), { ok: true, why: '', missing: [], granted: ['peer', 'clipboard'] });
  assert.strictEqual(M.fit(m, 'mac', '3.3.3').ok, false, 'not made for the Mac');
  assert.strictEqual(M.fit(m, 'linux', '3.2.0').ok, false, 'too old a TwinDesk');
  assert.strictEqual(M.fit(m, 'ios', '3.3.3').ok, false, 'iOS runs none');
  for (const id of M.PLATFORMS) assert.ok(M.SYSTEMS[id].runs, id);
  for (const [id, s] of Object.entries(M.SYSTEMS)) if (!s.runs) assert.ok(s.why, `${id} says why`);

  const s = M.manifest({ id: 'abc', name: 'X', version: '1.0.0', settings: [
    { key: 'n', type: 'number', min: 1, max: 10, default: 50 },
    { key: 'c', type: 'choice', options: [{ value: 'a' }, { value: 'b' }], default: 'z' },
    { key: 'b', type: 'bool' },
    { key: 't', type: 'text', max: 3, default: 'hello' },
    { key: 'bad', type: 'color' },
  ] }).m;
  assert.deepStrictEqual(s.settings.map((d) => d.key), ['n', 'c', 'b', 't'], 'unknown type dropped');
  assert.deepStrictEqual(M.settings(s, {}), { n: 10, c: 'a', b: false, t: 'hel' }, 'defaults kept in range');
  assert.deepStrictEqual(M.settings(s, { n: 0, c: 'b', b: 'yes', t: 'abcdef', other: 1 }), { n: 1, c: 'b', b: false, t: 'abc' });

  const pg = M.page([{ title: 'T', note: { kind: 'evil', text: 'n' }, rows: [
    { label: 'a', value: 3, kind: 'good' },
    { label: 'b', button: { op: 'go now', label: 'Go' } },
    { label: 'c', button: { op: 'go', label: 'Go' } },
    { setting: 'n' },
    { label: '<b>x</b>', html: '<script>' },
  ] }]);
  assert.strictEqual(pg[0].note.kind, 'info');
  assert.deepStrictEqual(pg[0].rows[0].value, { text: '3', kind: 'good' });
  assert.strictEqual(pg[0].rows[1].button, undefined, 'a bad op: no button');
  assert.strictEqual(pg[0].rows[2].button.op, 'go');
  assert.strictEqual(pg[0].rows[3].setting, 'n');
  assert.deepStrictEqual(Object.keys(pg[0].rows[4]), ['label', 'hint'], 'only known parts');

  // A chat card: known message kinds and step states, an op for the box and Stop, text only.
  const [ch] = M.page([{ chat: {
    messages: [{ from: 'you', text: ' hi ', at: 5 }, { from: 'html', text: '<b>' }, { from: 'step', label: 'Look', state: 'evil', detail: '{}', html: 'x' }, { from: 'agent', text: '**ok**\n- a' }],
    send: { op: 'run', arg: 'prompt; drop', placeholder: 'Say' }, stop: { op: 'stop now' }, busy: { text: 'Working' },
    actions: [{ op: 'reset', label: 'New' }, { op: 'bad op' }], suggestions: ['x', 3, ''],
  } }]);
  assert.deepStrictEqual(ch.chat.messages.map((m) => m.from), ['you', 'step', 'agent'], 'unknown kinds dropped');
  assert.deepStrictEqual([ch.chat.messages[0].text, ch.chat.messages[0].at], ['hi', 5]);
  assert.strictEqual(ch.chat.messages[1].state, 'ok', 'an unknown state: ok');
  assert.strictEqual(ch.chat.messages[1].html, undefined);
  assert.strictEqual(ch.chat.messages[2].text, '**ok**\n- a', 'Markdown kept as text, lines and all');
  assert.deepStrictEqual(ch.chat.send, { op: 'run', arg: 'text', placeholder: 'Say', label: '' }, 'a bad arg name: text');
  assert.strictEqual(ch.chat.stop, null, 'a bad op: no Stop');
  assert.deepStrictEqual(ch.chat.actions.map((a) => a.op), ['reset']);
  assert.deepStrictEqual(ch.chat.suggestions, ['x']);
  assert.deepStrictEqual(ch.rows, []);
}

// ---- two hosts: a fake mesh (hub.bus) between A and B ----

function fakeMesh() {
  const nodes = new Map(); // id -> {handlers, peerHandlers, connected:Set}
  const node = (id) => {
    const n = { id, handlers: new Map(), peer: new Map(), connected: new Set(), name: id.toUpperCase() };
    nodes.set(id, n);
    n.hub = {
      bus: {
        on: (t, fn) => { if (!n.handlers.has(t)) n.handlers.set(t, []); n.handlers.get(t).push(fn); },
        onPeer: (e, fn) => { if (!n.peer.has(e)) n.peer.set(e, []); n.peer.get(e).push(fn); },
        send: (to, m) => {
          if (!n.connected.has(to)) return false;
          const json = JSON.stringify(m); // the wire: JSON
          setImmediate(() => { const dst = nodes.get(to); for (const fn of dst.handlers.get(m.t) || []) fn(JSON.parse(json), id); });
          return true;
        },
        connectedIds: () => [...n.connected],
      },
      peers: () => [...n.connected].map((x) => ({ id: x, name: nodes.get(x).name, os: 'linux', connected: true })),
    };
    return n;
  };
  const connect = (a, b) => {
    a.connected.add(b.id); b.connected.add(a.id);
    for (const fn of a.peer.get('welcome') || []) fn(b.id);
    for (const fn of b.peer.get('welcome') || []) fn(a.id);
  };
  const cut = (a, b) => {
    a.connected.delete(b.id); b.connected.delete(a.id);
    for (const fn of a.peer.get('closed') || []) fn(b.id);
    for (const fn of b.peer.get('closed') || []) fn(a.id);
  };
  return { node, connect, cut };
}

function host(name, system, extra = {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  let pushes = 0;
  const h = new PluginHost({ system, version: '3.3.3', bundledDir: BUNDLED, userDir: path.join(dir, 'plugins'), dataDir: dir, services: extra.services || {}, push: () => { pushes += 1; }, log: quiet });
  h.pushes = () => pushes;
  return h;
}

async function meshTest() {
  const net = fakeMesh();
  const a = net.node('a'), b = net.node('b');
  const A = host('A', 'linux'), B = host('B', 'win');
  A.start(); B.start();
  A.attach({ hub: a.hub }); B.attach({ hub: b.hub });

  const ping = A.view().list.find((p) => p.id === 'ping');
  assert.ok(ping, 'the bundled example is found');
  assert.strictEqual(ping.on, false, 'off until switched on');
  assert.strictEqual(ping.running, false);
  assert.ok(JSON.parse(A.pageQuery()).some((p) => p.id === 'ping'), 'its page is registered even while off');

  assert.deepStrictEqual(await A.act({ do: 'set', id: 'ping', on: true }), { ok: true, error: '' });
  await B.act({ do: 'set', id: 'ping', on: true });
  net.connect(a, b);
  await tick();
  assert.strictEqual(A.view().list.find((p) => p.id === 'ping').devices, 1, 'B said it has Ping');

  const r = await A.act({ do: 'call', id: 'ping', op: 'now' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.value.length, 1);
  assert.strictEqual(r.value[0].id, 'b');
  assert.strictEqual(r.value[0].has, true);
  assert.strictEqual(typeof r.value[0].ms, 'number', 'a round trip');
  const cards = A.view().list.find((p) => p.id === 'ping').cards;
  assert.strictEqual(cards[0].rows[0].label, 'B');
  assert.strictEqual(cards[0].rows[0].value.kind, 'good');

  // Settings: saved through the host, out of range clamped, the plugin hears it.
  assert.deepStrictEqual(await A.act({ do: 'setting', id: 'ping', key: 'every', value: 99999 }), { ok: true });
  assert.strictEqual(A.view().list.find((p) => p.id === 'ping').values.every, 3600);
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'A', 'plugins.json'), 'utf8'));
  assert.deepStrictEqual(saved, { on: { ping: true }, enabled: { ping: true }, settings: { ping: { every: 3600 } }, grants: {}, grantFor: {}, shortcuts: {} });

  // Enabled (the Plugins page) and on (its page's switch): a page shows once enabled, and runs only
  // while both are; disabled, it stops and its page goes; on again needs nothing more.
  const pingA = () => A.view().list.find((p) => p.id === 'ping');
  await A.act({ do: 'enable', id: 'ping', on: false });
  assert.deepStrictEqual([pingA().enabled, pingA().on, pingA().running], [false, false, false]);
  await A.act({ do: 'enable', id: 'ping', on: true });
  assert.deepStrictEqual([pingA().enabled, pingA().on, pingA().running], [true, true, true], 'its own switch was still on');
  await A.act({ do: 'set', id: 'ping', on: false });
  await A.act({ do: 'enable', id: 'ping', on: false });
  await A.act({ do: 'enable', id: 'ping', on: true });
  assert.deepStrictEqual([pingA().enabled, pingA().running], [true, false], 'enabling a page only shows it');
  await A.act({ do: 'set', id: 'ping', on: true });
  assert.strictEqual(pingA().running, true);

  // B switches it off: A hears so, and a question to B is refused, not left hanging.
  await B.act({ do: 'set', id: 'ping', on: false });
  await tick();
  assert.strictEqual(A.view().list.find((p) => p.id === 'ping').devices, 0);
  const r2 = await A.act({ do: 'call', id: 'ping', op: 'now' });
  assert.deepStrictEqual(r2.value, [{ id: 'b', name: 'B', has: false }], 'not asked: B doesn’t have it on');

  // A message for a plugin that's off there gets an error answer.
  await B.act({ do: 'set', id: 'ping', on: true });
  await tick();
  await B.act({ do: 'set', id: 'ping', on: false }); // B off, but A hasn't heard yet when it asks
  const ctxless = await new Promise((resolve) => {
    const p = A.plugins.get('ping');
    A.peers.set('b', { ping: '1.0.0' }); // A still thinks B has it
    A._peerApi(p).ask('b', 'ping', {}).then(() => resolve('answered'), (e) => resolve(e.message));
  });
  assert.strictEqual(ctxless, 'not on there');

  net.cut(a, b);
  assert.strictEqual(A.peers.size, 0, 'a device gone: forgotten');
  A.stopAll(); B.stopAll();
}

// ---- one session (link) and a plugin the person installs ----

function fakeLinks() {
  const mk = () => ({ handlers: new Map(), current: null, other: null,
    on(t, fn) { if (!this.handlers.has(t)) this.handlers.set(t, []); this.handlers.get(t).push(fn); },
    emit(t, m) { for (const fn of this.handlers.get(t) || []) fn(m); },
    send(m) { const o = this.other; if (!o.current) return false; const j = JSON.stringify(m); setImmediate(() => o.emit(m.t, JSON.parse(j))); return true; } });
  const x = mk(), y = mk();
  x.other = y; y.other = x;
  return {
    x, y,
    up() { x.current = { deviceId: 'y', name: 'Y', os: 'mac' }; y.current = { deviceId: 'x', name: 'X', os: 'linux' }; x.emit('welcome', {}); y.emit('welcome', {}); },
    down() { x.current = null; y.current = null; x.emit('closed', {}); y.emit('closed', {}); },
  };
}

async function sessionTest() {
  const src = writePlugin(path.join(tmp, 'src', 'echo'), {
    id: 'echo', name: 'Echo', version: '1.0.0', needs: ['peer', 'localApi'], wants: ['clipboard', 'exec'],
    settings: [{ key: 'prefix', type: 'text', default: '>' }],
  }, `exports.activate = (ctx) => {
    global.echoCtx = ctx;
    ctx.peer.on('echo', (d) => ctx.settings().prefix + d);
    ctx.handle('ask', (b) => ctx.peer.ask(ctx.peer.devices()[0].id, 'echo', b.text));
    ctx.handle('boom', () => { throw new Error('boom'); });
    return { dispose() { global.echoDisposed = (global.echoDisposed || 0) + 1; } };
  };`);
  const L = fakeLinks();
  const X = host('X', 'linux'), Y = host('Y', 'mac');
  for (const [H, link] of [[X, L.x], [Y, L.y]]) { H.start(); H.attach({ link }); }

  assert.deepStrictEqual(await X.act({ do: 'install', path: path.join(tmp, 'nothing') }), { ok: false, error: 'No twindesk-plugin.json in that folder' });
  for (const H of [X, Y]) {
    const r = await H.act({ do: 'install', path: src });
    assert.deepStrictEqual(r, { ok: true, id: 'echo', version: '1.0.0' });
    const v = H.view().list.find((p) => p.id === 'echo');
    assert.strictEqual(v.source, 'user');
    assert.strictEqual(v.on, false, 'installed off');
    assert.deepStrictEqual(v.granted, ['peer', 'localApi', 'clipboard', 'exec'], 'the system gives its wants too');
    await H.act({ do: 'set', id: 'echo', on: true });
  }
  assert.ok(!global.echoCtx.notify, 'not asked for: not given');
  assert.ok(!global.echoCtx.open);
  assert.strictEqual(typeof global.echoCtx.peer.send, 'function');

  L.up();
  await tick();
  await Y.act({ do: 'setting', id: 'echo', key: 'prefix', value: 'Y says ' });
  assert.deepStrictEqual(await X.act({ do: 'call', id: 'echo', op: 'ask', args: { text: 'hi' } }), { ok: true, value: 'Y says hi' });
  assert.deepStrictEqual(await X.act({ do: 'call', id: 'echo', op: 'boom' }), { ok: false, error: 'boom' }, 'a handler’s error, not a crash');
  assert.deepStrictEqual(await X.act({ do: 'call', id: 'echo', op: 'missing' }), { ok: false, error: 'no missing' });

  // The Local API: GET /v1/plugins and POST /v1/plugins/<id>/<op>.
  const api = new LocalApi({ dir: path.join(tmp, 'X'), actions: { status: () => ({}), send: () => null, clipboard: () => {}, plugins: X } });
  await api.start();
  const req = (method, url, body) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: api.port, path: url, method, headers: { authorization: `Bearer ${api.token}`, 'content-type': 'application/json' } }, (res) => {
      let s = '';
      res.on('data', (c) => { s += c; });
      res.on('end', () => resolve({ code: res.statusCode, body: JSON.parse(s) }));
    });
    r.on('error', reject);
    r.end(body ? JSON.stringify(body) : undefined);
  });
  const list = await req('GET', '/v1/plugins');
  assert.deepStrictEqual(list.body.find((p) => p.id === 'echo'), { id: 'echo', name: 'Echo', version: '1.0.0', on: true, ops: ['ask', 'boom'], tools: [], devices: [] });
  assert.deepStrictEqual(await req('POST', '/v1/plugins/echo/ask', { text: 'api' }), { code: 200, body: 'Y says api' });
  assert.deepStrictEqual(await req('POST', '/v1/plugins/echo/boom', {}), { code: 500, body: { error: 'boom' } });
  assert.strictEqual((await req('POST', '/v1/plugins/ping/now', {})).code, 404, 'off');
  assert.strictEqual((await req('POST', '/v1/plugins/nope/x', {})).code, 404);
  await api.stop();

  // Off: disposed, its handlers gone; removed: its folder and its settings too.
  await X.act({ do: 'set', id: 'echo', on: false });
  assert.strictEqual(global.echoDisposed, 1);
  assert.deepStrictEqual(await X.act({ do: 'call', id: 'echo', op: 'ask', args: {} }), { ok: false, error: 'off' });
  assert.deepStrictEqual(await X.act({ do: 'remove', id: 'echo' }), { ok: true });
  assert.ok(!fs.existsSync(path.join(tmp, 'X', 'plugins', 'echo')));
  assert.ok(!X.view().list.some((p) => p.id === 'echo'));
  assert.deepStrictEqual(await X.act({ do: 'remove', id: 'ping' }), { ok: false }, 'a bundled one can’t be removed');

  L.down();
  assert.strictEqual(Y.peers.size, 0);
  X.stopAll(); Y.stopAll();
}

// ---- a plugin that can't run here, one that fails, one that clashes ----

async function edgesTest() {
  const H = host('E', 'mac');
  const user = path.join(tmp, 'E', 'plugins');
  writePlugin(path.join(user, 'linux-only'), { id: 'linux-only', name: 'L', version: '1.0.0', platforms: ['linux'] }, 'exports.activate = () => {};');
  writePlugin(path.join(user, 'crash'), { id: 'crash', name: 'C', version: '1.0.0' }, 'exports.activate = () => { throw new Error("nope"); };');
  writePlugin(path.join(user, 'late'), { id: 'late', name: 'Late', version: '1.0.0' }, 'exports.activate = async () => { await null; throw new Error("later"); };');
  writePlugin(path.join(user, 'ping'), { id: 'ping', name: 'Fake ping', version: '9.0.0' }, 'exports.activate = () => {};');
  writePlugin(path.join(user, 'broken'), { id: 'broken' }, '');
  H.start();
  const v = (id) => H.view().list.find((p) => p.id === id);
  assert.strictEqual(v('linux-only').ok, false);
  assert.strictEqual(v('linux-only').why, 'Not made for Mac');
  assert.deepStrictEqual(await H.act({ do: 'set', id: 'linux-only', on: true }), { ok: false, error: 'Not made for Mac' });
  assert.strictEqual(await H.act({ do: 'set', id: 'crash', on: true }).then((r) => r.error), 'nope');
  assert.strictEqual(v('crash').running, false);
  await H.act({ do: 'set', id: 'late', on: true });
  await tick();
  assert.strictEqual(v('late').running, false, 'a promise that fails stops it too');
  assert.strictEqual(v('late').error, 'later');
  assert.strictEqual(v('ping').version, '1.0.0', 'the bundled one wins');
  assert.ok(!v('broken'), 'a bad manifest is skipped');
  H.stopAll();
}

// ---- bytes in answers, tools for agents, and the person's permission ----

async function toolsTest() {
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', tools: [{ op: 'go' }] }).ok, false, 'a tool says what it does');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', tools: [{ op: 'go', description: 'd', input: { type: 'array' } }] }).ok, false, 'input: an object schema');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', tools: [{ op: 'go', description: 'd' }, { op: 'go', description: 'e' }] }).ok, false, 'one op, one tool');
  const tm = M.manifest({ id: 'abc', name: 'X', version: '1.0.0', tools: [{ op: 'go', description: 'd' }] }).m;
  assert.ok(tm.needs.includes('localApi'), 'tools are reached through the Local API');
  assert.deepStrictEqual(tm.tools[0], { op: 'go', description: 'd', input: { type: 'object', properties: {} }, remote: false });

  const net = fakeMesh();
  const a = net.node('a'), b = net.node('b'), c = net.node('c');
  const plugin = {
    id: 'shots', name: 'Shots', version: '1.0.0', needs: ['peer'],
    tools: [
      { op: 'shot', description: 'A picture', input: { type: 'object', properties: { size: { type: 'number' } } }, remote: true },
      { op: 'local', description: 'Only here' },
    ],
  };
  const main = `exports.activate = (ctx) => {
    const pic = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = i % 251; return b; };
    ctx.handle('shot', (args, from) => ctx.bin({ w: 10, from: from || 'self' }, pic(Number(args.size) || 10), 'image/png'));
    ctx.handle('local', () => 'here');
    ctx.peer.on('big', (n) => ctx.bin({ n }, pic(n)));
    ctx.peer.on('size', (d, from, bin) => ({ d, n: bin ? bin.length : 0, b5: bin ? bin[5] : null, last: bin ? bin[bin.length - 1] : null }));
    ctx.onRevoke(() => { global.revoked = (global.revoked || 0) + 1; });
    global['ctx_' + ctx.system.os] = ctx;
  };`;
  const hosts = {};
  for (const [name, sys, node] of [['TA', 'linux', a], ['TB', 'win', b], ['TC', 'mac', c]]) {
    const H = host(name, sys);
    writePlugin(path.join(tmp, name, 'plugins', 'shots'), plugin, main);
    H.start();
    H.attach({ hub: node.hub });
    await H.act({ do: 'set', id: 'shots', on: true });
    hosts[name] = H;
  }
  const { TA, TB, TC } = hosts;
  net.connect(a, b);
  net.connect(a, c);
  await tick();

  // 5 MB through peer.ask, in pieces, back as {data, bin, mime}.
  const big = await global.ctx_linux.peer.ask('b', 'big', 5 * 1024 * 1024 + 7);
  assert.strictEqual(big.bin.length, 5 * 1024 * 1024 + 7);
  assert.strictEqual(big.bin[1000], 1000 % 251);
  assert.deepStrictEqual(big.data, { n: 5 * 1024 * 1024 + 7 });
  await assert.rejects(global.ctx_linux.peer.ask('b', 'big', 17 * 1024 * 1024), /answer too large/, 'at most 16 MB');

  // A question with bytes (3 MB, in pieces): the handler gets them whole.
  const q3 = Buffer.alloc(3 * 1024 * 1024 + 3, 7);
  q3[5] = 42;
  q3[q3.length - 1] = 99;
  assert.deepStrictEqual(await global.ctx_linux.peer.ask('b', 'size', { lang: 'es' }, 10000, q3), { d: { lang: 'es' }, n: q3.length, b5: 42, last: 99 });
  assert.deepStrictEqual(await global.ctx_linux.peer.ask('b', 'size', 1), { d: 1, n: 0, b5: null, last: null }, 'without bytes, as before');
  await assert.rejects(global.ctx_linux.peer.ask('b', 'size', 1, 1000, 'text'), /Buffer/);

  // Through Bluetooth: small ones only.
  b.hub.sessions = new Map([['a', { transport: 'ble', bufferedAmount: 0 }]]);
  await assert.rejects(global.ctx_linux.peer.ask('b', 'big', 100000), /bluetooth/);
  assert.strictEqual((await global.ctx_linux.peer.ask('b', 'big', 1000)).bin.length, 1000);
  a.hub.sessions = new Map([['b', { transport: 'ble', bufferedAmount: 0 }]]);
  await assert.rejects(global.ctx_linux.peer.ask('b', 'size', 1, 1000, Buffer.alloc(100000)), /bluetooth/, 'nor big questions');
  delete a.hub.sessions;
  delete b.hub.sessions;

  // An agent's call here, and the list the MCP server reads.
  const here = await TA.tool('shots', 'shot', 'self', { size: 3 });
  assert.deepStrictEqual(here, { code: 200, body: { data: { w: 10, from: 'self' }, bin: Buffer.from([0, 1, 2]).toString('base64'), mime: 'image/png' } });
  assert.deepStrictEqual(await TA.tool('shots', 'local', '', {}), { code: 200, body: { data: 'here' } });
  const listed = TA.apiList().find((p) => p.id === 'shots');
  assert.deepStrictEqual(listed.tools.map((t) => [t.op, t.remote]), [['shot', true], ['local', false]]);
  assert.deepStrictEqual(listed.devices.sort(), ['B', 'C'], 'the devices it can be used on');

  // On B: not without B's person's permission.
  const no = await TA.tool('shots', 'shot', 'B', {});
  assert.strictEqual(no.code, 403);
  assert.match(no.body.error, /doesn’t let this computer use Shots there/);
  assert.strictEqual(TB.view().list.find((p) => p.id === 'shots').refused.name, 'A', 'B shows who asked');
  assert.strictEqual((await TA.tool('shots', 'local', 'b', {})).code, 400, 'a local tool isn’t for other devices');
  assert.strictEqual((await TA.tool('shots', 'shot', 'nobody', {})).code, 404);

  // B allows A (for an hour): by name or id, 2 MB back.
  await TB.act({ do: 'grant', id: 'shots', device: 'a', on: true });
  const g = TB.view().list.find((p) => p.id === 'shots').grants.find((x) => x.id === 'a');
  assert.ok(g.allowed && g.until > Date.now() + 3500e3 && g.until <= Date.now() + 3600e3, 'an hour');
  const yes = await TA.tool('shots', 'shot', 'b', { size: 2 * 1024 * 1024 });
  assert.strictEqual(yes.code, 200);
  assert.strictEqual(Buffer.from(yes.body.bin, 'base64').length, 2 * 1024 * 1024);
  assert.deepStrictEqual(yes.body.data, { w: 10, from: 'a' }, 'the handler knows who asked');
  const use = TB.view().list.find((p) => p.id === 'shots').use;
  assert.strictEqual(use.name, 'A');
  assert.strictEqual(use.now, true, 'in use now');
  assert.deepStrictEqual(TB.inUse().map((u) => [u.id, u.device, u.op]), [['shots', 'A', 'shot']], 'the indicator’s list');
  let shown = 0;
  TB.indicator = { update: () => { shown += 1; } };
  assert.strictEqual((await TA.tool('shots', 'shot', 'C', {})).code, 403, 'C didn’t allow it');

  // Until switched off; an expired grant goes; Stop takes them all back and tells the plugin.
  await TB.act({ do: 'grantFor', id: 'shots', value: 'always' });
  await TB.act({ do: 'grant', id: 'shots', device: 'a', on: true });
  assert.strictEqual(TB.view().list.find((p) => p.id === 'shots').grants.find((x) => x.id === 'a').until, 0);
  TC.cfg.grants.shots = { a: Date.now() - 1 };
  assert.strictEqual((await TA.tool('shots', 'shot', 'c', {})).code, 403, 'expired');
  assert.deepStrictEqual(TC.cfg.grants.shots, {}, 'and forgotten');
  global.revoked = 0;
  await TB.act({ do: 'stopUse', id: 'shots' });
  assert.strictEqual(global.revoked, 1);
  assert.ok(shown >= 1, 'Stop updates the indicator');
  assert.deepStrictEqual(TB.inUse(), [], 'and it has nothing left to show');
  assert.strictEqual((await TA.tool('shots', 'shot', 'b', {})).code, 403, 'Stop');
  assert.ok(!JSON.parse(fs.readFileSync(path.join(tmp, 'TB', 'plugins.json'), 'utf8')).grants.shots, 'saved');

  // Off on B: A is told it isn't there.
  await TB.act({ do: 'set', id: 'shots', on: false });
  await tick();
  assert.strictEqual((await TA.tool('shots', 'shot', 'b', {})).code, 409);
  for (const H of [TA, TB, TC]) H.stopAll();
}

// The MCP server lists a plugin's tools and calls them (a real Local API, its file in a temp folder).
async function mcpTest() {
  const H = host('MCP', 'linux');
  writePlugin(path.join(tmp, 'MCP', 'plugins', 'pic'), { id: 'pic', name: 'Pic', version: '1.0.0', tools: [{ op: 'snap', description: 'A picture of the screen', input: { type: 'object', properties: { scale: { type: 'number' } } }, remote: true }] },
    'exports.activate = (ctx) => { ctx.handle("snap", (a) => ctx.bin({ scale: a.scale || 1 }, Buffer.from("png!"), "image/png")); };');
  H.start();
  await H.act({ do: 'set', id: 'pic', on: true });
  const api = new LocalApi({ dir: path.join(tmp, 'MCP'), actions: { status: () => ({}), send: () => null, clipboard: () => {}, plugins: H } });
  await api.start();
  process.env.TWINDESK_API_FILE = api.file;
  const mcp = require('../../tools/twindesk-mcp/server.js');
  const out = [];
  const write = process.stdout.write;
  process.stdout.write = (l) => { out.push(JSON.parse(l)); return true; };
  try {
    await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const t = out.pop().result.tools.find((x) => x.name === 'pic_snap');
    assert.ok(t, 'listed as <plugin>_<op>');
    assert.ok(t.description.includes('A picture of the screen'));
    assert.ok(t.inputSchema.properties.device && t.inputSchema.properties.scale, 'its arguments, and which device');
    await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pic_snap', arguments: { scale: 2 } } });
    const r = out.pop().result;
    assert.deepStrictEqual(r.content.find((x) => x.type === 'image'), { type: 'image', data: Buffer.from('png!').toString('base64'), mimeType: 'image/png' });
    assert.ok(r.content.find((x) => x.type === 'text').text.includes('"scale": 2'));
    await mcp.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pic_snap', arguments: { device: 'Nowhere' } } });
    const e = out.pop().result;
    assert.strictEqual(e.isError, true);
    assert.match(e.content[0].text, /no connected device Nowhere/);
  } finally {
    process.stdout.write = write;
    delete process.env.TWINDESK_API_FILE;
    await api.stop();
    H.stopAll();
  }
}

// A plugin that says its state only once the app has served it what it waits for: the window gets that state as soon
// as it has started, not at some later push (the sidebar's slide-in waits for it: shared/ui-plugin-moves.js).
async function startedTest() {
  const dir = path.join(tmp, 'started');
  const states = [];
  const h = new PluginHost({ system: 'linux', version: '3.3.3', bundledDir: path.join(dir, 'plugins'), userDir: path.join(dir, 'user'), dataDir: dir, services: {}, push: () => states.push(h.view().state.late || null), log: quiet });
  writePlugin(path.join(dir, 'plugins', 'late'), { id: 'late', name: 'Late', version: '1.0.0', main: 'main.js' },
    "exports.activate = async (ctx) => { await new Promise((r) => setTimeout(r, 20)); ctx.state(() => ({ ready: true })); };");
  writePlugin(path.join(dir, 'plugins', 'stops'), { id: 'stops', name: 'Stops', version: '1.0.0', main: 'main.js' },
    "exports.activate = async (ctx) => { await new Promise((r) => setTimeout(r, 20)); ctx.state(() => ({ ready: true })); };");
  h.start();
  await h.act({ do: 'set', id: 'late', on: true });
  assert.strictEqual(h.view().state.late, undefined, 'running, no state yet');
  await new Promise((r) => setTimeout(r, 60));
  assert.deepStrictEqual(states[states.length - 1], { ready: true }, 'pushed once started, with its state');
  // Negative: stopped before it finished starting: no push for it afterwards.
  await h.act({ do: 'set', id: 'stops', on: false });
  await h.act({ do: 'set', id: 'stops', on: true });
  await h.act({ do: 'set', id: 'stops', on: false });
  const n = states.length;
  await new Promise((r) => setTimeout(r, 60));
  assert.strictEqual(states.length, n, 'stopped meanwhile: nothing pushed for it');
  h.stopAll();
}

(async () => {
  try {
    await startedTest();
    await toolsTest();
    await mcpTest();
    await meshTest();
    await sessionTest();
    await edgesTest();
    console.log('plugins: ok');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
