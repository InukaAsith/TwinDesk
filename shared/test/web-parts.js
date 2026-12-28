// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's Deck, apps and plugins' pages on the computer (shared/web: webhub.js, appsbus.js, pluginnet.js):
// who may use them, where their messages go, and that a plugin's page gets its own files and nothing else.
// Run with: node shared/test/web-parts.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Writable } = require('stream');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webparts-'));
const ROOT = path.join(__dirname, '../..');
const tick = (ms = 20) => new Promise((r) => { setTimeout(r, ms); });

const { WebHub } = require('../web/webhub.js');
const { PluginHost } = require('../plugin-host.js');

let made = 0, down = 0;
const units = [];
const hub = new WebHub({
  dir: path.join(tmp, 'web'), webRoot: path.join(ROOT, 'web'), tdRoot: path.join(ROOT, 'android/app/src/main/assets/web'),
  getCfg: () => ({}), self: () => ({ id: 'pc', name: 'PC', os: 'win' }),
  apps: (bus, allows) => { made++; const got = []; for (const t of ['papps.list', 'papp.launch', 'papp.policy', 'rtc2.answer', 'in.md']) bus.on(`t:${t}`, (m) => got.push(m)); bus.on('closed', () => got.push('closed')); units.push({ bus, allows, got }); return { shutdown() { down++; } }; },
});
const sent = {};
const join = (id) => {
  sent[id] = [];
  hub.devices.push({ id, name: id, keyHash: 'x', at: 1 });
  const ws = { readyState: 1, dev: id, ip: '10.0.0.5', send: (j) => sent[id].push(JSON.parse(j)) };
  hub.socks.set(id, new Set([ws]));
  return ws;
};
const say = (ws, m) => hub._message(ws, m);
const last = (id) => sent[id][sent[id].length - 1];
const get = async (url, host = '10.0.0.2:47990') => {
  const parts = [];
  const res = new Writable({ write(c, e, cb) { parts.push(c); cb(); } });
  Object.assign(res, { code: 0, head: {}, writeHead(c, h) { this.code = c; Object.assign(this.head, h); return this; } });
  const done = new Promise((r) => { res.on('finish', r); });
  await hub._http({ method: 'GET', url, headers: { host }, socket: { remoteAddress: '10.0.0.5' }, on() {} }, res, false);
  await done;
  res.body = Buffer.concat(parts).toString();
  return res;
};

(async () => {
  const a = join('a'), b = join('b');

  // ---- apps ----
  assert.strictEqual(hub._pcInfo().apps, true);
  assert.strictEqual(made, 0, 'nothing made before a device asks');
  say(a, { t: 'papp.policy', accept: true });
  assert.strictEqual(made, 0, 'it asks for the apps first');
  say(a, { t: 'papps.list' });
  assert.strictEqual(made, 1);
  const { bus, allows, got } = units[0];
  assert.ok(allows() && bus.current.id === 'a' && bus.status.state === 'connected');
  bus.send({ t: 'papps.result', apps: [] });
  assert.strictEqual(last('a').t, 'papps.result');
  assert.strictEqual(sent.b.length, 0, 'only to the device that has them');
  say(a, { t: 'in.md', b: 0, x: 0.5, y: 0.5, wid: 7 });
  assert.strictEqual(got[got.length - 1].wid, 7, 'input for a window');
  const n = got.length;
  say(a, { t: 'in.md', b: 0, x: 0.5, y: 0.5 });
  say(a, { t: 'papp.windows', windows: [] });
  say(b, { t: 'in.md', b: 0, x: 0.5, y: 0.5, wid: 7 });
  say(b, { t: 'rtc2.answer', session: 1, sdp: '' });
  assert.strictEqual(got.length, n, 'not the screen’s input, not the computer’s own messages, not another device’s');
  say(b, { t: 'papps.list' });
  assert.strictEqual(sent.a[sent.a.length - 1].taken, true, 'the one before hears that another has them');
  assert.ok(got.includes('closed') && bus.current.id === 'b' && made === 1);
  // Not allowed: said, and what's open is let go. Without control neither: a window takes the mouse and keys.
  for (const key of ['apps', 'control']) {
    hub.setAllow('b', { [key]: false });
    assert.strictEqual(bus.current, null, `${key} off ends it`);
    assert.ok(sent.b.some((m) => m.t === 'papp.windows' && !m.windows.length), 'and its windows close there');
    sent.b.length = 0;
    say(b, { t: 'papps.list' });
    assert.deepStrictEqual(last('b'), { t: 'papps.result', apps: [], why: 'off' });
    assert.ok(!allows());
    hub.setAllow('b', { [key]: true });
    say(b, { t: 'papps.list' });
    assert.strictEqual(bus.current.id, 'b', 'allowed again');
  }
  hub.socks.delete('b');
  hub._devGone('b');
  assert.strictEqual(bus.current, null, 'gone with its connection');

  // ---- the Deck: the page shows it only while its module is on ----
  assert.strictEqual(hub._pcInfo().deck, false);
  const f = () => {};
  hub.deckBus.on('t:deck.hello', f);
  await tick();
  assert.deepStrictEqual(last('a'), { t: 'pc.has', deck: true });
  hub.deckBus.removeListener('t:deck.hello', f);
  await tick();
  assert.deepStrictEqual(last('a'), { t: 'pc.has', deck: false });
  for (const x of ['deck-model.js', 'deck-catalog.js', 'deck-icons.js']) assert.strictEqual((await get(`/shared/${x}`)).code, 200, x);
  for (const x of ['deck.js', 'plugin-host.js', '../package.json', 'lang/de.js']) assert.notStrictEqual((await get(`/shared/${x}`)).code, 200, `${x} isn’t served`);
  const win = {};
  new Function('window', (await get('/deck-lang/fr.js')).body.toString())(win);
  assert.ok(win.TwinDeskDeckWords['Keyboard shortcut'], 'the actions’ names, in French');
  for (const x of ['..%2Fen.js', 'xx.js', 'fr.js/..']) assert.strictEqual((await get(`/deck-lang/${x}`)).code, 404);

  // ---- plugins' pages ----
  const dir = path.join(tmp, 'plugins/demo');
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ id: 'demo', name: 'Demo', version: '1.0.0', phone: { html: 'ui/index.html', uses: ['notify'] } }));
  fs.writeFileSync(path.join(dir, 'main.js'), `exports.activate = (c) => { let n = 0; c.phonePage.handle('add', (a, dev) => ({ n: n += a.n, dev })); c.phonePage.state(() => ({ n })); };`);
  fs.writeFileSync(path.join(dir, 'ui/index.html'), '<!doctype html><html><head><title>x</title></head><body></body></html>');
  fs.writeFileSync(path.join(dir, 'ui/a.js'), '1');
  const access = {};
  const host = new PluginHost({ system: 'win', version: '9.9.9', dir: path.join(tmp, 'plugins'), dataDir: path.join(tmp, 'data'), log() {}, store: { settings: () => ({}), access: (id) => access[id] || {}, saveAccess: (id, v) => { access[id] = v; } } });
  hub.pluginNet.hello('a');
  assert.deepStrictEqual(last('a'), { t: 'plugin.ph', k: 'pages', pages: [] }, 'none: said, so a page left from before goes');
  const phones = new EventEmitter();
  host.attach({ hub: { peers: () => [], sessions: { get: () => null }, bus: { connectedIds: () => [], send() {}, on: (t, fn) => phones.on(t, fn), onPeer() {} } } });
  host.attachWeb(hub.pluginNet);
  assert.ok(host.run('demo').ok);
  const page = last('a').pages[0];
  assert.ok(page.p === 'demo' && !page.files && /^\/pp\/[\w-]{24}\/ui\/index\.html$/.test(page.url), 'its address, not its files');
  assert.deepStrictEqual(host.net.ids(), [], 'to the rest of a plugin a web device isn’t a connected device');
  say(a, { t: 'plugin.ph', k: 'open', p: 'demo' });
  assert.deepStrictEqual(last('a').s, { n: 0 });
  say(a, { t: 'plugin.ph', k: 'call', p: 'demo', op: 'add', a: { n: 2 }, q: 5 });
  await tick();
  assert.deepStrictEqual(last('a').d, { n: 2, dev: 'a' });

  const html = await get(page.url);
  assert.strictEqual(html.code, 200);
  assert.ok(/<head><script src="\/pp\/[\w-]+\/@bridge\.js"><\/script><title>/.test(html.body), 'the bridge comes first');
  const csp = html.head['Content-Security-Policy'], key = page.url.split('/')[2];
  assert.ok(csp.startsWith('sandbox allow-scripts;') && !csp.includes('allow-same-origin'), 'an origin of its own, also opened by itself');
  assert.ok(csp.includes(`connect-src http://10.0.0.2:47990/pp/${key}/ blob: data:;`), 'only its own files on any network');
  assert.strictEqual((await get(`/pp/${key}/ui/a.js`)).code, 200);
  assert.ok((await get(`/pp/${key}/@bridge.js`)).body.includes('window.TwinDesk = {'));
  for (const x of ['main.js', 'ui/../main.js', 'ui/%2e%2e/main.js', 'twindesk-plugin.json', '']) assert.strictEqual((await get(`/pp/${key}/${x}`)).code, 404, `${x} isn’t the page’s`);
  assert.strictEqual((await get('/pp/AAAAAAAAAAAAAAAAAAAAAAAA/ui/index.html')).code, 404, 'nor without the key');
  assert.strictEqual((await get(page.url, 'x; script-src *')).code, 421, 'a made-up address can’t loosen its rules');
  // Not for this device any more, or it's away: nothing is served.
  assert.ok(host.allow('demo', 'a', 'no'));
  assert.strictEqual((await get(page.url)).code, 404);
  assert.deepStrictEqual(last('a').pages, []);
  host.allow('demo', 'a', 'always');
  assert.strictEqual((await get(page.url)).code, 200);
  hub.socks.delete('a');
  hub._devGone('a');
  assert.strictEqual((await get(page.url)).code, 404, 'only while it’s connected');

  hub.appsBus.shutdown();
  assert.strictEqual(down, 1);
  await tick(50);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('web-parts: apps, Deck and plugins’ pages on a web device passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
