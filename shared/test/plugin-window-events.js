// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A bundled plugin's messages to its window scripts: ctx.toWindow in the host (shared/plugin-host.js) and
// TdPlugin(id).on(type, fn) in the window (shared/plugin-ui.js).
//   positive  a bundled plugin with window scripts gets ctx.toWindow; what it sends reaches services.toWindow with
//             its id; in the window each message reaches the fns of its plugin and type, in order
//   negative  a plugin without window scripts, or one added by hand, has no ctx.toWindow; once it's off, what it
//             sends goes nowhere; in the window another plugin's or another type's fns don't hear it, a message
//             without m is ignored, and a fn that throws doesn't stop the others
// Run with: node shared/test/plugin-window-events.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { PluginHost } = require('../plugin-host.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugin-events-'));
const tick = () => new Promise((r) => setTimeout(r, 5));

function writePlugin(root, id, manifest, src) {
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { api: 1 }, platforms: ['linux'], main: 'main.js', ...manifest }));
  fs.writeFileSync(path.join(dir, 'main.js'), src);
  if (manifest.ui) for (const f of manifest.ui) fs.writeFileSync(path.join(dir, f), '');
}

async function host() {
  const bundled = path.join(tmp, 'bundled');
  const user = path.join(tmp, 'user');
  const keep = 'exports.activate = (ctx) => { global.__ctx = global.__ctx || {}; global.__ctx[ctx.id] = ctx; };';
  writePlugin(bundled, 'withui', { ui: ['ui.js'] }, keep);
  writePlugin(bundled, 'noui', {}, keep);
  writePlugin(user, 'added', { ui: ['ui.js'] }, keep);
  const sent = [];
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: bundled, userDir: user, dataDir: tmp, services: { toWindow: (id, m) => sent.push([id, m]) }, push() {}, log() {} });
  h.start();
  for (const id of ['withui', 'noui', 'added']) await h.act({ do: 'set', id, on: true });
  await tick();
  const ctx = global.__ctx;
  assert.strictEqual(typeof ctx.withui.toWindow, 'function', 'bundled with window scripts: ctx.toWindow');
  assert.strictEqual(ctx.noui.toWindow, undefined, 'no window scripts: none');
  assert.strictEqual(ctx.added.toWindow, undefined, 'added by hand: none');
  ctx.withui.toWindow({ t: 'x.one', a: 1 });
  ctx.withui.toWindow(null);
  ctx.withui.toWindow('text');
  assert.deepStrictEqual(sent, [['withui', { t: 'x.one', a: 1 }]], 'only objects go');
  await h.act({ do: 'set', id: 'withui', on: false });
  ctx.withui.toWindow({ t: 'x.two' });
  assert.strictEqual(sent.length, 1, 'off: goes nowhere');
  h.stopAll();
}

function window() {
  let deliver = null;
  const win = { macshare: { onPlugin: (fn) => { deliver = fn; } }, console: { error() {} } };
  win.window = win;
  win.document = { currentScript: { src: 'file:///app/shared/plugin-ui.js' }, write() {} };
  win.location = { search: '' };
  win.URLSearchParams = URLSearchParams;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'plugin-ui.js'), 'utf8'), win);
  const heard = [];
  const A = win.TdPlugin('a');
  A.on('x.one', (m) => heard.push(['a1', m.n]));
  A.on('x.one', () => { throw new Error('boom'); });
  A.on('x.one', (m) => heard.push(['a1b', m.n]));
  A.on('x.two', (m) => heard.push(['a2', m.n]));
  win.TdPlugin('b').on('x.one', (m) => heard.push(['b1', m.n]));
  assert.strictEqual(typeof deliver, 'function', 'listens once a fn is there');
  deliver({ id: 'a', m: { t: 'x.one', n: 1 } });
  deliver({ id: 'b', m: { t: 'x.one', n: 2 } });
  deliver({ id: 'a', m: { t: 'x.two', n: 3 } });
  deliver({ id: 'a', m: { t: 'x.three', n: 4 } }); // nobody
  deliver({ id: 'a' });
  deliver(null);
  assert.deepStrictEqual(heard, [['a1', 1], ['a1b', 1], ['b1', 2], ['a2', 3]]);
}

// Who made each tab (TdPlugin.owners, for the sidebar's animation): the plugin whose window script calls UI.tab.
function owners() {
  const made = [];
  const win = { console, URLSearchParams, location: { search: '' }, UI: { tab: (d) => { made.push(d.id); return 'ok'; } } };
  win.window = win;
  win.document = { currentScript: { src: 'file:///app/shared/plugin-ui.js' }, write() {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'plugin-ui.js'), 'utf8'), win);
  // Positive: a plugin's script makes its tab: it's that plugin's, and the tab is still made.
  win.document.currentScript = { src: 'file:///app/shared/plugins/calls/ui.js' };
  assert.strictEqual(win.UI.tab({ id: 'calls' }), 'ok');
  win.document.currentScript = { src: 'file:///app/shared/plugins/phone-files/ui.js' };
  win.UI.tab({ id: 'pfiles' });
  assert.deepStrictEqual({ ...win.TdPlugin.owners }, { calls: 'calls', pfiles: 'phone-files' });
  // Negative: the app's own pages (a script outside plugins/, or none running) and a tab without an id own nothing.
  win.document.currentScript = { src: 'file:///app/shared/ui-camera.js' };
  win.UI.tab({ id: 'camera' });
  win.document.currentScript = null;
  win.UI.tab({ id: 'later' });
  win.document.currentScript = { src: 'file:///app/shared/plugins/calls/ui.js' };
  win.UI.tab({});
  assert.deepStrictEqual(made, ['calls', 'pfiles', 'camera', 'later', undefined], 'every tab still made');
  assert.deepStrictEqual(Object.keys(win.TdPlugin.owners).sort(), ['calls', 'pfiles']);
}

(async () => {
  await host();
  window();
  owners();
  console.log('plugin-window-events: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
