// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin that's off isn't in memory (shared/plugin-host.js), for every bundled plugin (shared/plugins/*), on each
// system it runs on:
//   off at start   none of its files loaded, none of its hooks there, its handlers answer 'off'
//   on             its main loaded (it starts, or fails for lack of the app's services here: loaded either way)
//   off again      its files out of require's cache and out of the modules that required them, its hooks gone
//   on again       loaded afresh (a new module, not the old one)
// And no code of the app's own (the mains, shared/*.js, the platforms') requires a plugin's file: only the host
// loads them. Run with: node shared/test/plugins-off.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../plugin-model.js');
const Hooks = require('../app-hooks.js');
const { PluginHost } = require('../plugin-host.js');

const ROOT = path.join(__dirname, '..', '..');
const BUNDLED = path.join(__dirname, '..', 'plugins');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugins-off-'));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const quiet = () => {};
// Every file loaded from a plugin's folder, as it loads (one that fails to start is unloaded at once).
const Module = require('module');
const seenLoad = new Set();
const load = Module._load;
Module._load = function (request, parent, isMain) {
  const out = load.apply(this, arguments);
  try { seenLoad.add(Module._resolveFilename(request, parent, isMain)); } catch (_) {}
  return out;
};

const ids = fs.readdirSync(BUNDLED).filter((d) => fs.existsSync(path.join(BUNDLED, d, 'twindesk-plugin.json'))).sort();
const manifest = (id) => M.manifest(JSON.parse(fs.readFileSync(path.join(BUNDLED, id, 'twindesk-plugin.json'), 'utf8')), { bundled: true }).m;
const loaded = (id) => Object.keys(require.cache).filter((f) => f.startsWith(path.join(BUNDLED, id) + path.sep));
const childOfAny = (id) => Object.values(require.cache).some((m) => m && m.children && m.children.some((c) => c.filename && c.filename.startsWith(path.join(BUNDLED, id) + path.sep)));
// The hooks a plugin provides (ctx.hooks.provide('name', …) in its files).
const hooksOf = (id) => {
  const src = fs.readdirSync(path.join(BUNDLED, id)).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(BUNDLED, id, f), 'utf8')).join('\n');
  return [...src.matchAll(/hooks\.provide\('([\w-]+)'/g)].map((x) => x[1]);
};

// A host whose plugins.json has every bundled plugin off.
function host(name, system) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const off = Object.fromEntries(ids.map((id) => [id, false]));
  fs.writeFileSync(path.join(dir, 'plugins.json'), JSON.stringify({ on: off, enabled: off, settings: {} }));
  return new PluginHost({ system, version: '3.3.4', bundledDir: BUNDLED, userDir: path.join(dir, 'user'), dataDir: dir, services: {}, push() {}, log: quiet });
}

async function system(sys) {
  Hooks._reset();
  const h = host(sys, sys);
  h.start();
  await tick();
  const runs = ids.filter((id) => M.fit(manifest(id), sys, '3.3.4').ok);
  assert.ok(runs.length > 0, `${sys}: some plugins fit`);
  for (const id of ids) {
    // Off at start: nothing of it loaded, its hooks not there, its handlers answer 'off'.
    assert.deepStrictEqual(loaded(id), [], `${sys} ${id}: off, yet loaded`);
    for (const hook of hooksOf(id)) assert.strictEqual(Hooks.has(hook), false, `${sys} ${id}: off, yet its hook ${hook} is there`);
    const r = await h.act({ do: 'call', id, op: 'do', args: {} });
    assert.ok(r && !r.ok, `${sys} ${id}: off, yet it answered`);
  }
  for (const id of runs) {
    // On: its main loaded (it runs, or failed to start here and was unloaded).
    const main = path.join(BUNDLED, id, manifest(id).main);
    seenLoad.clear();
    await h.act({ do: 'set', id, on: true });
    await tick();
    assert.ok(seenLoad.has(main), `${sys} ${id}: on, yet its main wasn't loaded`);
    const p = h.plugins.get(id);
    assert.ok(p.live || p.error, `${sys} ${id}: on, yet neither running nor failed`);
    if (!p.live) assert.deepStrictEqual(loaded(id), [], `${sys} ${id}: failed to start, yet still loaded`);
    const first = require.cache[main] && require.cache[main].exports;
    // Off again: out of memory, its hooks gone.
    await h.act({ do: 'set', id, on: false });
    await tick();
    assert.deepStrictEqual(loaded(id), [], `${sys} ${id}: off, yet still loaded`);
    assert.ok(!childOfAny(id), `${sys} ${id}: off, yet a module still holds it`);
    for (const hook of hooksOf(id)) assert.strictEqual(Hooks.has(hook), false, `${sys} ${id}: off, yet its hook ${hook} stays`);
    const r = await h.act({ do: 'call', id, op: 'do', args: {} });
    assert.ok(r && !r.ok, `${sys} ${id}: off, yet it answered`);
    // On again: loaded afresh, a new module.
    seenLoad.clear();
    await h.act({ do: 'set', id, on: true });
    await tick();
    assert.ok(seenLoad.has(main), `${sys} ${id}: on again, yet not loaded afresh`);
    assert.ok(!first || !require.cache[main] || require.cache[main].exports !== first, `${sys} ${id}: on again, yet the old code`);
    await h.act({ do: 'set', id, on: false });
    await tick();
    assert.deepStrictEqual(loaded(id), [], `${sys} ${id}: off at the end, yet loaded`);
  }
  // One that doesn't fit this system never loads, even asked.
  for (const id of ids.filter((x) => !runs.includes(x))) {
    await h.act({ do: 'set', id, on: true });
    assert.deepStrictEqual(loaded(id), [], `${sys} ${id}: doesn't fit, yet loaded`);
  }
  h.stopAll();
}

// Only the host loads a plugin's files: nothing of the app's requires them.
function nobodyRequires() {
  const skip = new Set(['node_modules', 'dist', 'test', 'plugins', 'build', 'vendor', '.build']);
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (skip.has(e.name) || e.name.startsWith('.')) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name.endsWith('.js')) files.push(f);
    }
  };
  for (const d of ['shared', 'linux', 'windows', 'mac']) walk(path.join(ROOT, d));
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/require\(\s*([`'"])([^`'"]*plugins\/[a-z][\w-]*\/[^`'"]*)\1/g)) bad.push(`${path.relative(ROOT, f)}: ${m[2]}`);
  }
  assert.deepStrictEqual(bad, [], 'the app requires a plugin’s file (only the host may load them)');
}

(async () => {
  nobodyRequires();
  for (const sys of ['linux', 'win', 'mac']) await system(sys);
  console.log(`plugins-off: ok (${ids.length} plugins)`);
  process.exit(0); // a plugin's leftover timer (one that failed to start here) mustn't hold the test
})().catch((e) => { console.error(e); process.exit(1); });
