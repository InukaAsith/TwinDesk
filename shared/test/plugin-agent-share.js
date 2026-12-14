// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent sharing one of the person's plugins through the mesh (agent_plugin_share, ctx.plugins.share in
// shared/plugin-host.js): refused until the person on the other computer allows it (plugin.install), then
// installed there and switched on, a newer version replacing it, left off on request; an hour's permission that
// ran out, another plugin's, a bundled id, bad paths and sizes refused; and Debug › Permissions' list and revoke.
// Run with: node shared/test/plugin-agent-share.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');
const { WHAT } = require('../perm-asks.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-share-'));
process.env.TWINDESK_AGENT_SDK_DIR = path.join(tmp, 'sdk');
process.env.TWINDESK_API_FILE = path.join(tmp, 'local-api.json');
const BUNDLED = path.join(__dirname, '..', 'plugins');

// Two computers on a fake mesh (hub.bus): messages go as JSON, a tick later.
function fakeMesh() {
  const nodes = new Map();
  const node = (id) => {
    const n = { id, handlers: new Map(), peer: new Map(), connected: new Set() };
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
      peers: () => [...n.connected].map((x) => ({ id: x, name: x === 'nitro-id' ? 'nitro' : 'AMX', os: 'win', connected: true })),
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

const host = (name, system) => {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  return new PluginHost({ system, version: '3.3.4', bundledDir: BUNDLED, userDir: path.join(dir, 'plugins'), dataDir: dir, services: { name: () => name }, push: () => {}, log: () => {} });
};
const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

const MANIFEST = (version) => JSON.stringify({ id: 'hello', name: 'Hello', version, description: 'Says hello.', engines: { api: 1 }, platforms: ['mac', 'win', 'linux'], main: 'main.js', needs: [], page: { title: 'Hello', icon: 'apps' } });
const MAIN = (word) => `exports.activate = (ctx) => { ctx.handle('${word}', async () => ({ said: '${word}' })); };\n`;

(async () => {
  try {
    const mesh = fakeMesh();
    const nA = mesh.node('nitro-id');
    const nB = mesh.node('amx-id');
    const A = host('nitro', 'linux');
    const B = host('AMX', 'win');
    A.attach({ hub: nA.hub });
    B.attach({ hub: nB.hub });
    A.start();
    B.start();
    mesh.connect(nA, nB);
    assert.ok((await A.act({ do: 'set', id: 'agent', on: true })).ok);
    await A.act({ do: 'setting', id: 'agent', key: 'makePlugins', value: true });
    const call = (op, args) => A.act({ do: 'call', id: 'agent', op, args });
    const ok = async (op, args) => { const r = await call(op, args); assert.ok(r.ok, `${op}: ${r.error}`); return r.value; };
    await until(() => A.peers.has('amx-id'));

    // The manifest and the ask.
    const m = JSON.parse(fs.readFileSync(path.join(BUNDLED, 'agent', 'twindesk-plugin.json'), 'utf8'));
    for (const op of ['plugin_devices', 'plugin_share']) assert.ok(m.tools.some((t) => t.op === op && !t.remote), `tool ${op}`);
    assert.ok(WHAT.includes('plugin.install'), 'plugin.install can be asked for');

    // A plugin made here.
    await ok('plugin_write', { id: 'hello', file: 'twindesk-plugin.json', text: MANIFEST('1.0.0') });
    await ok('plugin_write', { id: 'hello', file: 'main.js', text: MAIN('hi') });
    await ok('plugin_write', { id: 'hello', file: 'lib/words.txt', text: 'hi there\n' });
    assert.ok((await ok('plugin_load', { id: 'hello' })).ok);
    let dv = await ok('plugin_devices', { id: 'hello' });
    assert.deepStrictEqual([dv.here, dv.devices], ['1.0.0', [{ name: 'AMX', has: '', on: false }]]);

    // Not allowed there yet: it says how to ask, and nothing is written there.
    let r = await ok('plugin_share', { id: 'hello' });
    assert.deepStrictEqual([r.results.length, r.results[0].device, r.results[0].ok], [1, 'AMX', false]);
    assert.match(r.results[0].error, /not allowed: .*device_request what=plugin\.install plugin=hello/);
    assert.ok(!fs.existsSync(path.join(tmp, 'AMX', 'plugins', 'hello')));
    // Allowed for another plugin only: still not.
    assert.ok((await B.act({ do: 'allowInstall', id: 'other', device: 'nitro-id', until: 0 })).ok);
    assert.strictEqual((await ok('plugin_share', { id: 'hello' })).results[0].ok, false);

    // The window there gets the new page (its sidebar's tabs are made at load): once, with hello in the list.
    const reloads = [];
    B.onPages = (q) => reloads.push(JSON.parse(q || '[]').map((p) => p.id));

    // The person there allowed it (the ask's apply): installed there, every file, switched on.
    assert.ok((await B.act({ do: 'allowInstall', id: 'hello', device: 'nitro-id', until: 0 })).ok);
    r = await ok('plugin_share', { id: 'hello' });
    assert.deepStrictEqual(r.results[0], { device: 'AMX', ok: true, version: '1.0.0', running: true });
    assert.strictEqual(fs.readFileSync(path.join(tmp, 'AMX', 'plugins', 'hello', 'lib', 'words.txt'), 'utf8'), 'hi there\n');
    assert.deepStrictEqual((await B.act({ do: 'call', id: 'hello', op: 'hi' })).value, { said: 'hi' });
    const bv = B.view().list.find((p) => p.id === 'hello');
    assert.deepStrictEqual([bv.source, bv.enabled, bv.on, bv.running], ['user', true, true, true]);
    assert.strictEqual(B.plugins.get('hello').dir, path.join(tmp, 'AMX', 'plugins', 'hello'), 'found in its own folder, not the one it came in');
    assert.deepStrictEqual(fs.readdirSync(path.join(tmp, 'AMX', 'plugins')), ['hello'], 'nothing else in the plugins folder');
    assert.deepStrictEqual(fs.readdirSync(path.join(tmp, 'AMX', 'plugin-incoming')), [], 'the unpacked copy gone');
    assert.strictEqual(reloads.length, 1, 'the window loaded again, once');
    assert.ok(reloads[0].includes('hello') && reloads[0].includes('agent'), 'with the new page among the others');
    // Loaded again there (its files read afresh): still runs, from its own folder.
    B._stop(B.plugins.get('hello'));
    assert.ok(B._run(B.plugins.get('hello')) && B.plugins.get('hello').live, 'loads again after the copy it came in is gone');
    await until(() => ((A.peerStates.get('amx-id') || {}).hello || {}).state === 'on');
    dv = await ok('plugin_devices', { id: 'hello' });
    assert.deepStrictEqual(dv.devices, [{ name: 'AMX', has: '1.0.0', on: true }]);
    assert.match(A.view().list.find((p) => p.id === 'agent').cards[0].chat.messages.pop().text, /hello: installed on AMX/i);

    // A newer version here: shared again, it replaces the one there, running its new code.
    await ok('plugin_write', { id: 'hello', file: 'twindesk-plugin.json', text: MANIFEST('1.1.0') });
    await ok('plugin_write', { id: 'hello', file: 'main.js', text: MAIN('hey') });
    await ok('plugin_load', { id: 'hello' });
    r = await ok('plugin_share', { id: 'hello', devices: ['AMX'] });
    assert.deepStrictEqual([r.results[0].ok, r.results[0].version, r.results[0].running], [true, '1.1.0', true]);
    assert.deepStrictEqual((await B.act({ do: 'call', id: 'hello', op: 'hey' })).value, { said: 'hey' });
    assert.strictEqual((await B.act({ do: 'call', id: 'hello', op: 'hi' })).ok, false, 'the old code is gone');

    assert.strictEqual(reloads.length, 1, 'a newer version: the same pages, no reload');
    await B.act({ do: 'set', id: 'hello', on: false });
    await B.act({ do: 'set', id: 'hello', on: true });
    assert.strictEqual(reloads.length, 1, 'switching it off and on: none');

    // on: false: installed there, left off.
    await B.act({ do: 'set', id: 'hello', on: false });
    r = await ok('plugin_share', { id: 'hello', on: false });
    assert.deepStrictEqual([r.results[0].ok, r.results[0].running], [true, false]);

    // Refused: a device that isn't there, a bundled plugin, an hour that's over.
    assert.match((await ok('plugin_share', { id: 'hello', devices: ['Ryzen9'] })).results[0].error, /no connected device Ryzen9/);
    assert.match((await call('plugin_share', { id: 'agent' })).error, /comes with TwinDesk/);
    assert.ok((await B.act({ do: 'allowInstall', id: 'hello', device: 'nitro-id', until: Date.now() - 1000 })).ok);
    assert.match((await ok('plugin_share', { id: 'hello' })).results[0].error, /not allowed/);
    assert.deepStrictEqual(B.installsView().map((x) => x.plugin), ['other'], 'Permissions lists only what still holds');
    assert.strictEqual((await B.act({ do: 'allowInstall', id: 'agent', device: 'nitro-id' })).ok, false, 'never for a bundled plugin');

    // A sender can't write outside the plugin's folder, or send sizes that don't add up.
    await B.act({ do: 'allowInstall', id: 'hello', device: 'nitro-id', until: 0 });
    const raw = (files, bin) => A._ask('amx-id', '$plugins', { op: 'install', d: { id: 'hello', files, on: true } }, 5000, bin);
    await assert.rejects(raw([{ file: '../../evil.js', size: 2 }], Buffer.from('x;')), /a file’s path/);
    await assert.rejects(raw([{ file: 'main.js', size: 50 }], Buffer.from('x;')), /don’t add up/);
    await assert.rejects(raw([{ file: '/abs.js', size: 2 }], Buffer.from('x;')), /a file’s path/);
    assert.ok(!fs.existsSync(path.join(tmp, 'evil.js')) && !fs.existsSync(path.join(tmp, 'AMX', 'evil.js')));
    await assert.rejects(A._ask('amx-id', '$plugins', { op: 'install', d: { id: 'agent', files: [{ file: 'x.js', size: 1 }], on: true } }, 5000, Buffer.from('x')), /not allowed|comes with TwinDesk/);

    // Taken back (Debug › Permissions › Revoke): refused again.
    assert.ok((await B.act({ do: 'allowInstall', id: 'hello', device: 'nitro-id', on: false })).ok);
    assert.ok(!B.installsView().some((x) => x.plugin === 'hello'));
    assert.match((await ok('plugin_share', { id: 'hello' })).results[0].error, /not allowed/);
    // Kept in plugins.json.
    assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(tmp, 'AMX', 'plugins.json'), 'utf8')).installs), ['other']);

    // Through Debug's real asks (shared/debug-start.js): nitro asks, the person on the AMX answers For an hour,
    // Permissions lists it, Revoke takes it back; a bundled plugin can't be asked for.
    const { startDebug } = require('../debug-start.js');
    const sent = [];
    const dhub = { bus: { on() {}, onPeer() {}, send: (to, m) => { sent.push(m); return true; }, connectedIds: () => [] }, sessions: new Map(), peers: () => [{ id: 'nitro-id', name: 'nitro' }] };
    const dbg = startDebug({ app: { getPath: () => tmp, getVersion: () => '3.3.4' }, hub: dhub, device: { id: 'amx-id', name: 'AMX' }, settings: {}, save() {}, plugins: () => B });
    const quiet = console.log;
    console.log = () => {};
    try {
      dbg.asks._onAsk({ t: 'perm.ask', req: 'r1', from: 'nitro-id', to: 'amx-id', what: 'plugin.install', args: { plugin: 'agent' }, why: 'x' }, 'nitro-id');
      assert.match(sent.pop().error, /comes with TwinDesk here/);
      dbg.asks._onAsk({ t: 'perm.ask', req: 'r2', from: 'nitro-id', to: 'amx-id', what: 'plugin.install', args: { plugin: 'hello' }, why: 'the same plugin on every computer' }, 'nitro-id');
      const pend = dbg.view().requests.pending;
      assert.strictEqual(pend.length, 1);
      assert.match(pend[0].label, /^install the plugin hello \(Hello 1\.1\.0 is here now\) from nitro, and its later versions, and switch it on: it runs inside TwinDesk here$/);
      assert.ok((await dbg.perm({ answer: { id: pend[0].id, choice: 'hour' } })).ok);
      assert.deepStrictEqual([sent.pop().ok], [true], 'nitro hears yes');
      const g = B.installsView().find((x) => x.plugin === 'hello');
      assert.ok(g && g.until > Date.now() + 59 * 60e3, 'for an hour');
      const perm = dbg.view().permissions.find((x) => x.what === 'plugin.install' && x.plugin === 'hello');
      assert.deepStrictEqual([perm.pluginName, perm.name, perm.id], ['Hello', 'nitro', 'nitro-id']);
      assert.strictEqual((await ok('plugin_share', { id: 'hello' })).results[0].ok, true, 'and the share goes through');
      dbg.asks._onAsk({ t: 'perm.ask', req: 'r3', from: 'nitro-id', to: 'amx-id', what: 'plugin.install', args: { plugin: 'hello' } }, 'nitro-id');
      assert.strictEqual(sent.pop().ok, true, 'asked again while allowed: yes at once');
      assert.ok((await dbg.perm({ revoke: { what: 'plugin.install', id: 'nitro-id', plugin: 'hello' } })).ok);
      assert.ok(!dbg.view().permissions.some((x) => x.what === 'plugin.install' && x.plugin === 'hello'));
      assert.match((await ok('plugin_share', { id: 'hello' })).results[0].error, /not allowed/);
    } finally { console.log = quiet; dbg.asks.stop(); }

    // Removed there (Plugins › Remove): the window loads again without its page.
    const before = reloads.length;
    assert.ok((await B.act({ do: 'remove', id: 'hello' })).ok);
    assert.strictEqual(reloads.length, before + 1, 'Remove: the window loads again');
    assert.ok(!reloads[reloads.length - 1].includes('hello'), 'its page gone from the list');

    // A yes that comes after the asker stopped waiting (the agent had finished): the asker's TwinDesk sends the
    // plugin then, switched on. Both computers run Debug's real asks over the mesh.
    nA.hub.sessions = new Map();
    nB.hub.sessions = new Map();
    const quiet2 = console.log;
    const logged = [];
    console.log = (l) => logged.push(String(l));
    const dA = startDebug({ app: { getPath: () => tmp, getVersion: () => '3.3.4' }, hub: nA.hub, device: { id: 'nitro-id', name: 'nitro' }, settings: {}, save() {}, plugins: () => A });
    const dB = startDebug({ app: { getPath: () => tmp, getVersion: () => '3.3.4' }, hub: nB.hub, device: { id: 'amx-id', name: 'AMX' }, settings: {}, save() {}, plugins: () => B });
    try {
      await A.act({ do: 'setting', id: 'agent', key: 'makePlugins', value: true });
      await ok('plugin_write', { id: 'notes', file: 'twindesk-plugin.json', text: MANIFEST('2.0.0').replace(/"hello"/, '"notes"').replace(/"Hello"/g, '"Notes"') });
      await ok('plugin_write', { id: 'notes', file: 'main.js', text: MAIN('note') });
      assert.ok((await ok('plugin_load', { id: 'notes' })).ok);
      const waited = await dA.asks.ask('amx-id', 'plugin.install', { plugin: 'notes' }, 'notes everywhere', 1000);
      assert.strictEqual(waited.error, 'waiting', 'the asker stopped waiting: no answer yet');
      assert.ok(!B.plugins.get('notes'), 'nothing there before the yes');
      await until(() => dB.view().requests.pending.length === 1);
      const late = dB.view().requests.pending[0];
      assert.ok((await dB.perm({ answer: { id: late.id, choice: 'always' } })).ok);
      await until(() => B.plugins.get('notes') && B.plugins.get('notes').live, 8000);
      assert.deepStrictEqual((await B.act({ do: 'call', id: 'notes', op: 'note' })).value, { said: 'note' }, 'sent and running after the late yes');
      await until(() => logged.some((l) => /AMX allowed it: notes 2\.0\.0 sent there, running/.test(l)));
      await until(() => ((A.peerStates.get('amx-id') || {}).notes || {}).state === 'on');
      // Asked again while that version runs there: the yes comes at once, nothing is sent twice.
      const sends = logged.filter((l) => /sent there/.test(l)).length;
      const trail = (B.trails.get('notes') || []).length;
      assert.strictEqual((await dA.asks.ask('amx-id', 'plugin.install', { plugin: 'notes' }, '', 3000)).ok, true);
      await new Promise((r) => setTimeout(r, 300));
      assert.strictEqual(logged.filter((l) => /sent there/.test(l)).length, sends, 'not sent again');
      assert.strictEqual((B.trails.get('notes') || []).length, trail, 'not installed again');
      // A yes to something else sends nothing.
      dA.asks.onAllowed({ to: 'amx-id', name: 'AMX', what: 'plugin.on', args: { plugin: 'notes' }, until: 0 });
      await new Promise((r) => setTimeout(r, 100));
      assert.strictEqual(logged.filter((l) => /sent there/.test(l)).length, sends);
    } finally { console.log = quiet2; dA.asks.stop(); dB.asks.stop(); }

    // Make plugins off: no sharing either.
    await A.act({ do: 'setting', id: 'agent', key: 'makePlugins', value: false });
    assert.match((await call('plugin_share', { id: 'hello' })).error, /making plugins is off/);

    console.log('plugin-agent-share: ok');
    process.exit(0);
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
})();
