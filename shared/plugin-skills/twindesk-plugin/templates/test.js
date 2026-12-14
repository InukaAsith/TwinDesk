// A standalone test for a TwinDesk plugin (no TwinDesk needed): `node test.js` next to twindesk-plugin.json.
// A fake ctx records what the plugin registers; the checks are positive (it does its job), negative (bad input,
// devices without it, missing optional capabilities), stop (nothing left behind) and the manifest.
// Adapt the "positive" and "negative" parts to your plugin; keep the "stop" and "manifest" parts.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'twindesk-plugin.json'), 'utf8'));
const plugin = require(path.join(__dirname, manifest.main || 'main.js'));

// ---- the fake ctx ----
function fakeCtx({ devices = [], settings = {}, caps = manifest.needs.concat(manifest.wants || []) } = {}) {
  const defs = Object.fromEntries((manifest.settings || []).map((d) => [d.key, d.default]));
  const st = { ...defs, ...settings };
  const r = { handlers: new Map(), peerOn: new Map(), timers: new Set(), stops: [], pages: null, refreshes: 0, sent: [], notes: [], askFails: new Set() };
  const ctx = {
    id: manifest.id, version: manifest.version, dir: __dirname,
    system: { os: 'linux', mesh: true, version: '3.3.4', api: 1, id: () => 'me', name: () => 'This PC', language: () => 'en' },
    can: (c) => caps.includes(c),
    log: () => {},
    dataDir: () => path.join(__dirname, '.test-data'),
    settings: () => ({ ...st }), save: (v) => Object.assign(st, v), onSettings: () => {},
    handle: (op, fn) => r.handlers.set(op, fn),
    page: (fn) => { r.pages = fn; }, refresh: () => { r.refreshes += 1; },
    state: () => {}, t: (s) => s,
    every: (ms, fn) => { const h = setInterval(fn, ms); r.timers.add(h); return () => { clearInterval(h); r.timers.delete(h); }; },
    after: (ms, fn) => { const h = setTimeout(fn, ms); r.timers.add(h); return () => { clearTimeout(h); r.timers.delete(h); }; },
    onStop: (fn) => r.stops.push(fn),
    deviceName: (id) => (devices.find((d) => d.id === id) || {}).name || '',
    peer: {
      devices: () => devices.map((d) => ({ ...d })),
      on: (op, fn) => r.peerOn.set(op, fn),
      onChange: () => {},
      send: (to, op, data) => { r.sent.push([to, op, data]); return 1; },
      ask: async (to, op, data) => {
        r.sent.push([to, op, data]);
        if (r.askFails.has(to)) throw new Error('No answer');
        const fn = r.peerOn.get(op); // the same plugin answers on the other side
        return fn ? fn(data, 'me') : null;
      },
    },
  };
  if (caps.includes('notify')) ctx.notify = (t, b) => r.notes.push([t, b]);
  r.stop = () => { for (const fn of r.stops) fn(); for (const h of r.timers) { clearInterval(h); clearTimeout(h); } r.timers.clear(); };
  return { ctx, r };
}

(async () => {
  // ---- positive: it does its job ----
  {
    const { ctx, r } = fakeCtx({ devices: [{ id: 'b', name: 'Ryzen9', os: 'win', has: true }, { id: 'c', name: 'Mac', os: 'mac', has: false }] });
    await plugin.activate(ctx);
    assert.ok(r.handlers.has('hello'), 'handles hello');
    const out = await r.handlers.get('hello')({});
    assert.deepStrictEqual(out.map((x) => x.device), ['Ryzen9'], 'only devices that have it are asked');
    assert.ok(!r.sent.some(([to]) => to === 'c'), 'nothing sent to a device without it');
    const cards = r.pages();
    assert.ok(Array.isArray(cards) && cards.every((c) => c && (c.rows || c.chat)), 'page cards');
    assert.ok(r.refreshes > 0, 'the page refreshed after an answer');
    r.stop();
  }

  // ---- negative: nothing to talk to, a device that doesn't answer, no notify ----
  {
    const { ctx, r } = fakeCtx({ devices: [], caps: ['peer'] });
    await plugin.activate(ctx);
    await assert.rejects(() => r.handlers.get('hello')({}), /No connected device/, 'says why, doesn’t crash');
    assert.strictEqual(ctx.notify, undefined, 'works without notify');
    r.stop();
  }
  {
    const { ctx, r } = fakeCtx({ devices: [{ id: 'b', name: 'Ryzen9', os: 'win', has: true }] });
    r.askFails.add('b');
    await plugin.activate(ctx);
    const out = await r.handlers.get('hello')({});
    assert.ok(out[0].error, 'a device that doesn’t answer is shown, not thrown');
    r.stop();
  }

  // ---- stop: nothing left behind ----
  {
    const { ctx, r } = fakeCtx({ devices: [] });
    const ret = await plugin.activate(ctx);
    if (ret && ret.dispose) ret.dispose();
    r.stop();
    assert.strictEqual(r.timers.size, 0, 'no timer left');
  }

  // ---- manifest ----
  assert.match(manifest.id, /^[a-z][a-z0-9-]{1,39}$/, 'id');
  assert.match(manifest.version, /^\d+\.\d+\.\d+(-[\w.]+)?$/, 'version');
  assert.strictEqual(manifest.engines && manifest.engines.api, 1, 'engines.api');
  assert.match((manifest.engines && manifest.engines.twindesk) || '', /^>=\d+\.\d+(\.\d+)?( <\d+(\.\d+)*)?$/, 'engines.twindesk');
  for (const p of manifest.platforms || []) assert.ok(['mac', 'win', 'linux'].includes(p), 'platform ' + p);
  const firstParty = ['messages', 'app', 'hooks', 'settings', 'electron', 'helper', 'shell', 'screen', 'input', 'windows', 'accessibility', 'power', 'pairs', 'plugins'];
  for (const c of [...(manifest.needs || []), ...(manifest.wants || [])]) assert.ok(!firstParty.includes(c), c + ' is only for plugins that come with TwinDesk');
  const { ctx, r } = fakeCtx({ devices: [] });
  await plugin.activate(ctx);
  const ops = new Set();
  for (const c of r.pages ? r.pages() : []) for (const row of c.rows || []) { if (row.button) ops.add(row.button.op); if (row.toggle) ops.add(row.toggle.op); }
  for (const t of manifest.tools || []) ops.add(t.op);
  for (const op of ops) assert.ok(r.handlers.has(op), `op "${op}" has a ctx.handle`);
  r.stop();
  console.log(manifest.id + ': ok');
})().catch((e) => { console.error(e); process.exit(1); });
