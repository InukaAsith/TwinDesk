// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What works between devices, plugin by plugin (shared/plugin-pairs.js and the plugin host's peer/pair/pairsView):
//   positive  a plugin on both sides works; one that needs another plugin there works when that one is on; one that
//             needs only this side works alone; a phone's app and an older TwinDesk count as having their side built
//             in; plugin.hi carries every plugin's state (ps) and a device hears it change; ctx.devices.peer/pair;
//             the manifest's pair (string or object, devices) parsed; every bundled plugin's pair is valid
//   negative  off there: ask it (askThere); not there: update it; failed there: check it; off-line: wake it; off
//             here: turn it on here; a plugin for phones isn't listed against a computer; an unknown device: null;
//             a bad pair reads 'none'; a hello's states with junk are dropped
// Run with: node shared/test/plugin-pairs.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pairStatus } = require('../plugin-pairs.js');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');

const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const quiet = () => {};

function pure() {
  const on = { online: true, plugins: { x: { v: '1.0.0', state: 'on' }, y: { v: '1.0.0', state: 'on' } } };
  const both = { mode: 'both' };
  assert.deepStrictEqual(pairStatus({ id: 'x', pair: both, here: 'on', peer: on }), { mode: 'both', here: 'on', there: 'on', ok: true, fix: '' });
  assert.strictEqual(pairStatus({ id: 'x', pair: both, here: 'off', peer: on }).fix, 'turnOnHere', 'off here: turn it on here');
  assert.strictEqual(pairStatus({ id: 'x', pair: both, here: 'unfit', peer: on }).fix, '', 'it doesn’t fit here: nothing to do');
  const off = { online: true, plugins: { x: { v: '1.0.0', state: 'off' } } };
  assert.deepStrictEqual(pairStatus({ id: 'x', pair: both, here: 'on', peer: off }), { mode: 'both', here: 'on', there: 'off', ok: false, fix: 'askThere' });
  assert.strictEqual(pairStatus({ id: 'x', pair: both, here: 'on', peer: { online: true, plugins: {} } }).fix, 'updateThere', 'not there: update it');
  assert.strictEqual(pairStatus({ id: 'x', pair: both, here: 'on', peer: { online: true, plugins: { x: { state: 'error' } } } }).fix, 'checkThere');
  assert.deepStrictEqual(pairStatus({ id: 'x', pair: both, here: 'on', peer: { online: false } }), { mode: 'both', here: 'on', there: 'offline', ok: false, fix: 'wake' });
  assert.deepStrictEqual(pairStatus({ id: 'x', pair: { mode: 'one' }, here: 'on', peer: { online: false, phone: true } }), { mode: 'one', here: 'on', there: 'offline', ok: false, fix: 'connect' }, 'a phone off-line: nothing works with it, open its app');
  assert.strictEqual(pairStatus({ id: 'x', pair: both, here: 'on', peer: { online: true, phone: true } }).there, 'builtin', 'a phone’s app');
  assert.strictEqual(pairStatus({ id: 'x', pair: both, here: 'on', peer: { online: true, phone: true } }).ok, true);
  assert.deepStrictEqual(pairStatus({ id: 'x', pair: both, here: 'on', peer: { online: true, older: true } }), { mode: 'both', here: 'on', there: 'older', ok: true, fix: '' });
  const withY = { mode: 'with', with: 'y' };
  assert.strictEqual(pairStatus({ id: 'x', pair: withY, here: 'on', peer: on }).ok, true, 'the other plugin there');
  assert.strictEqual(pairStatus({ id: 'x', pair: withY, here: 'on', peer: off }).there, 'missing', 'y isn’t there');
  assert.deepStrictEqual(pairStatus({ id: 'x', pair: { mode: 'one' }, here: 'on', peer: off }), { mode: 'one', here: 'on', there: 'off', ok: true, fix: '' }, 'this side is enough');
  assert.deepStrictEqual(pairStatus({ id: 'x', pair: { mode: 'none' }, here: 'on', peer: null }), { mode: 'none', here: 'on', there: 'n/a', ok: true, fix: '' });
  assert.strictEqual(pairStatus({ id: 'x', pair: { mode: 'weird' }, here: 'nope', peer: on }).mode, 'none', 'junk: none, off');
}

function model() {
  const base = { id: 'zz-test', version: '1.0.0', name: 'T', engines: { api: 1 }, platforms: ['linux'], main: 'main.js' };
  const pr = (pair) => M.manifest({ ...base, pair }, { bundled: true }).m.pair;
  assert.deepStrictEqual(pr(undefined), { mode: 'none', devices: 'all' });
  assert.deepStrictEqual(pr('both'), { mode: 'both', devices: 'all' });
  assert.deepStrictEqual(pr({ mode: 'one', devices: 'phones' }), { mode: 'one', devices: 'phones' });
  assert.deepStrictEqual(pr({ with: 'other-one', devices: 'computers' }), { mode: 'with', with: 'other-one', devices: 'computers' });
  assert.deepStrictEqual(pr({ with: 'Bad!', devices: 'cats' }), { mode: 'none', devices: 'all' }, 'a bad one: none');
  // Every bundled plugin's pair is valid, and the one it needs there exists.
  const dir = path.join(__dirname, '..', 'plugins');
  const ids = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'twindesk-plugin.json')));
  for (const id of ids) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, id, 'twindesk-plugin.json'), 'utf8'));
    const r = M.manifest(raw, { bundled: true });
    assert.ok(r.ok, `${id}: ${r.why}`);
    if (raw.pair !== undefined) assert.notStrictEqual(r.m.pair.mode, 'none', `${id}: its pair reads`);
    if (r.m.pair.with) assert.ok(ids.includes(r.m.pair.with), `${id}: needs ${r.m.pair.with}, which exists`);
  }
}

// Three stand-in plugins, laid out as bundled ones: clip (both), cam-only-phones (one, phones), shr (with rcv), rcv.
function bundled() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pairs-'));
  const dir = path.join(tmp, 'plugins');
  const make = (id, pair, needs = []) => {
    fs.mkdirSync(path.join(dir, id), { recursive: true });
    fs.writeFileSync(path.join(dir, id, 'twindesk-plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { api: 1, twindesk: '>=3.3.0' }, platforms: ['linux', 'win', 'mac'], main: 'main.js', default: true, needs, ...(pair ? { pair } : {}) }));
    fs.writeFileSync(path.join(dir, id, 'main.js'), "exports.activate = () => {};\n");
  };
  make('clip', 'both', ['devices']);
  make('phonely', { mode: 'one', devices: 'phones' });
  make('shr', { with: 'rcv' });
  make('rcv');
  return { tmp, dir };
}

function fakeMesh() {
  const nodes = new Map();
  const node = (id, osName) => {
    const n = { id, os: osName, handlers: new Map(), peer: new Map(), connected: new Set() };
    nodes.set(id, n);
    n.hub = {
      bus: {
        on: (t, fn) => { if (!n.handlers.has(t)) n.handlers.set(t, []); n.handlers.get(t).push(fn); },
        onPeer: (e, fn) => { if (!n.peer.has(e)) n.peer.set(e, []); n.peer.get(e).push(fn); },
        send: (to, m) => {
          if (!n.connected.has(to)) return false;
          const json = JSON.stringify(m);
          setImmediate(() => { for (const fn of nodes.get(to).handlers.get(m.t) || []) fn(JSON.parse(json), id); });
          return true;
        },
        connectedIds: () => [...n.connected],
      },
      peers: () => [...nodes.values()].filter((x) => x.id !== id).map((x) => ({ id: x.id, name: x.id.toUpperCase(), os: x.os, connected: n.connected.has(x.id), state: n.connected.has(x.id) ? 'connected' : 'waiting' })),
    };
    return n;
  };
  const connect = (a, b) => {
    a.connected.add(b.id); b.connected.add(a.id);
    for (const fn of a.peer.get('welcome') || []) fn(b.id);
    for (const fn of b.peer.get('welcome') || []) fn(a.id);
  };
  return { node, connect };
}

async function hosts() {
  const { tmp, dir } = bundled();
  const host = (name) => {
    const d = path.join(tmp, name);
    fs.mkdirSync(d, { recursive: true });
    return new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: dir, dataDir: d, log: quiet, push: () => {}, services: { id: () => name, name: () => name } });
  };
  const net = fakeMesh();
  const a = net.node('aa', 'linux'), b = net.node('bb', 'win'), old = net.node('oo', 'mac'), ph = net.node('pp', 'android'), gone = net.node('gg', 'win');
  const A = host('aa');
  const B = host('bb');
  A.start(); A.attach({ hub: a.hub });
  B.start(); B.attach({ hub: b.hub });
  // B has rcv off, so A's shr doesn't work with it; an older TwinDesk sends a hello without states.
  await B.act({ do: 'set', id: 'rcv', on: false });
  net.connect(a, b);
  net.connect(a, old);
  old.hub.bus.send('aa', { t: 'plugin.hi', v: 1, pl: {} });
  net.connect(a, ph);
  await tick(40);

  assert.deepStrictEqual(A.peer('bb').plugins.clip, { v: '1.0.0', state: 'on' }, 'B’s states heard');
  assert.strictEqual(A.peer('bb').plugins.rcv.state, 'off');
  assert.strictEqual(A.peer('bb').app, 'plugins');
  assert.strictEqual(A.peer('oo').app, 'older');
  assert.strictEqual(A.peer('pp').app, 'phone');
  assert.strictEqual(A.peer('gg').online, false, 'known, not connected');
  assert.strictEqual(A.peer('nobody'), null);
  assert.strictEqual(A.pair('clip', 'bb').ok, true, 'clip on both');
  assert.deepStrictEqual(A.pair('shr', 'bb'), { mode: 'with', here: 'on', there: 'off', ok: false, fix: 'askThere' }, 'rcv off on B: ask it');
  assert.strictEqual(A.pair('shr', 'oo').ok, true, 'an older TwinDesk: built in');
  assert.strictEqual(A.pair('clip', 'gg').fix, 'wake', 'off-line: wake it');
  assert.strictEqual(A.pair('nope', 'bb'), null);

  // B turns rcv on: A hears it at once.
  await B.act({ do: 'set', id: 'rcv', on: true });
  await tick(30);
  assert.strictEqual(A.pair('shr', 'bb').ok, true, 'on there now');

  // The view: phones get the phones' plugins, computers the computers'.
  const v = A.pairsView();
  const of = (id) => v.devices.find((d) => d.id === id);
  assert.ok(of('pp').plugins.phonely && !of('pp').plugins.rcv, 'a phone: phonely (rcv needs nothing)');
  assert.ok(!of('bb').plugins.phonely, 'a computer: no phone-only plugin');
  assert.ok(of('bb').plugins.clip && of('bb').plugins.shr, 'a computer: clip and shr');
  assert.strictEqual(of('gg').online, false);

  // A plugin's own view of devices (ctx.devices.peer/pair), as the host gives a plugin with 'devices'.
  const p = A.plugins.get('clip');
  const ctx = A._ctx(p);
  assert.strictEqual(ctx.devices.pair('bb').ok, true, 'ctx.devices.pair');
  assert.strictEqual(ctx.devices.peer('bb').name, 'BB', 'ctx.devices.peer');
  assert.strictEqual(ctx.devices.pair('nobody'), null);

  // Junk in a hello's states is dropped; a hello without them: an older app again.
  b.hub.bus.send('aa', { t: 'plugin.hi', v: 1, pl: {}, ps: { clip: ['1.0.0', 'on'], 'Bad!': ['x', 'on'], rcv: 'on', shr: [5, 'on'] } });
  await tick(20);
  assert.deepStrictEqual(Object.keys(A.peer('bb').plugins), ['clip'], 'only the well-formed one');
  b.hub.bus.send('aa', { t: 'plugin.hi', v: 1, pl: {} });
  await tick(20);
  assert.strictEqual(A.peer('bb').app, 'older');
  A.stopAll(); B.stopAll();
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  pure();
  model();
  await hosts();
  console.log('plugin-pairs: ok');
})().catch((e) => { console.error(e); process.exit(1); });
