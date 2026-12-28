// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's page on a phone (shared/plugin-phone.js, ctx.phonePage), with a fake mesh. Run with: node shared/test/plugin-phone.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugph-'));
const tick = (ms = 25) => new Promise((r) => { setTimeout(r, ms); });
const PHONE_JS = require.resolve('../plugin-phone.js');

function plugin(id, more, main) {
  const d = path.join(tmp, 'plugins', id);
  fs.mkdirSync(path.join(d, 'ui/sub'), { recursive: true });
  fs.writeFileSync(path.join(d, 'twindesk-plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', ...more }));
  fs.writeFileSync(path.join(d, 'main.js'), main);
  fs.writeFileSync(path.join(d, 'ui/index.html'), '<head></head>hi');
  fs.writeFileSync(path.join(d, 'ui/sub/big.js'), 'x'.repeat(200000));
}

(async () => {
  const man = (phone) => M.manifest({ id: 'demo', name: 'Demo', version: '1.0.0', phone });
  assert.deepStrictEqual(man({ html: 'ui/index.html' }).m.phone, { title: 'Demo', desc: '', html: 'ui/index.html', uses: [], away: false });
  assert.strictEqual(man({ html: 'ui/index.html', away: true }).m.phone.away, true);
  assert.strictEqual(man({ html: 'ui/index.html', away: 'yes' }).m.phone.away, false);
  assert.deepStrictEqual(man({ html: 'ui/index.html', uses: ['root', 'voice', 'notify'] }).m.phone.uses, ['notify', 'voice']);
  assert.strictEqual(man(undefined).m.phone, null);
  for (const html of ['../x.html', 'index.html', '/ui/x.html', 'ui/x.js', undefined]) assert.ok(!man({ html }).ok, `${html} refused`);

  const devs = [{ id: 'ph', name: 'Pixel', os: 'android' }, { id: 'pc', name: 'PC', os: 'win' }, { id: 'tv', name: 'TV', os: 'tv' }];
  const bus = new EventEmitter(), peerEv = new EventEmitter(), sent = [], access = {};
  let up = devs.map((d) => d.id), ble = '';
  const hub = {
    peers: () => devs, sessions: { get: (id) => ({ transport: id === ble ? 'ble' : 'lan' }) },
    bus: { connectedIds: () => up, send: (id, m) => { sent.push([id, JSON.parse(JSON.stringify(m))]); }, on: (t, fn) => bus.on(t, fn), onPeer: (t, fn) => peerEv.on(t, fn) },
  };
  const host = new PluginHost({ system: 'win', version: '9.9.9', dir: path.join(tmp, 'plugins'), dataDir: path.join(tmp, 'data'), log: () => {}, store: { settings: () => ({}), access: (id) => access[id] || {}, saveAccess: (id, a) => { access[id] = a; } } });
  const say = (m, from = 'ph') => bus.emit(M.T.PHONE, { t: M.T.PHONE, ...m }, from);
  const got = (k) => sent.filter(([, m]) => m.t === M.T.PHONE && m.k === k);
  const ask = async (m, from = 'ph') => { sent.length = 0; say({ q: 7, ...m }, from); await tick(); const a = got('a'); assert.ok(a.length <= 1); return a[0] && a[0][1]; };

  // Without such a plugin: nothing loaded, nothing sent.
  plugin('plain', {}, 'exports.activate = (c) => { if (c.phonePage) throw new Error("no"); };');
  host.attach({ hub });
  assert.ok(host.run('plain').ok);
  assert.ok(!require.cache[PHONE_JS] && !host.phones, 'not even loaded');
  say({ k: 'call', p: 'plain', op: 'x', q: 1 });
  await tick();
  assert.strictEqual(sent.length, 0);

  plugin('board', { phone: { title: 'Board', html: 'ui/index.html', uses: ['notify'] }, contributes: { pages: [{ id: 'main', title: 'B', icon: { line: 'M1 1h3' }, color: '#112233' }] } }, `let n = 0;
exports.activate = (c) => {
  c.handle('secret', () => 'no');
  c.phonePage.handle('add', (a, dev) => { n += a.n; c.phonePage.refresh(); return { n, dev }; });
  c.phonePage.handle('bad', () => { throw new Error('Not today.'); });
  c.phonePage.handle('huge', () => 'x'.repeat(300000));
  c.phonePage.state(() => ({ n }));
  c.handle('ask', (a) => c.phonePage.ask(a)); c.handle('notify', (a) => c.phonePage.notify(a));
};`);
  assert.ok(host.run('board').ok);
  assert.deepStrictEqual(got('pages').map(([to]) => to), ['ph'], 'only the phone that can show it hears');
  const page = got('pages')[0][1].pages[0];
  assert.ok(!('away' in page), 'only a plugin that says so opens without its computer');
  assert.deepStrictEqual([page.p, page.title, page.color, page.icon.line, page.html, page.files], ['board', 'Board', '#112233', 'M1 1h3', 'ui/index.html', [['ui/index.html', 15], ['ui/sub/big.js', 200000]]], 'and only the page’s folder');

  // files, in parts
  const a = await ask({ k: 'get', p: 'board', f: 'ui/sub/big.js', at: 0 }), b = await ask({ k: 'get', p: 'board', f: 'ui/sub/big.js', at: 153600 });
  assert.strictEqual(Buffer.from(a.d.data, 'base64').length + Buffer.from(b.d.data, 'base64').length, a.d.size);
  for (const f of ['main.js', '../plain/main.js', 'ui/../main.js', 'twindesk-plugin.json']) assert.strictEqual((await ask({ k: 'get', p: 'board', f })).e, 'no such file');

  // calls: the ops for the phone and no others
  assert.deepStrictEqual((await ask({ k: 'call', p: 'board', op: 'add', a: { n: 2 } })).d, { n: 2, dev: 'ph' });
  assert.strictEqual((await ask({ k: 'call', p: 'board', op: 'secret' })).e, 'no secret');
  assert.strictEqual((await ask({ k: 'call', p: 'board', op: 'bad' })).e, 'Not today.');
  assert.strictEqual((await ask({ k: 'call', p: 'board', op: 'huge' })).e, 'answer too large');
  assert.strictEqual(await ask({ k: 'call', p: 'board', op: 'add', a: { n: 1 } }, 'pc'), undefined, 'not from a computer');

  // its state: only while the page is open there, many changes at once as one
  sent.length = 0; say({ k: 'open', p: 'board' });
  assert.deepStrictEqual(got('state')[0][1].s, { n: 2 });
  sent.length = 0;
  for (let i = 0; i < 5; i++) say({ k: 'call', p: 'board', op: 'add', a: { n: 1 }, q: i });
  await tick(120);
  assert.deepStrictEqual(got('state').map(([, m]) => m.s.n), [7]);
  say({ k: 'close', p: 'board' });
  await ask({ k: 'call', p: 'board', op: 'add', a: { n: 1 } }); await tick(80);
  assert.strictEqual(got('state').length, 0);

  // a question on the phone, its page closed: Allow, Deny, nobody, and a phone that comes back meanwhile
  const put = async (a) => { sent.length = 0; const r = host.call('board', 'ask', a); await tick(); return { r, m: got('ask').map(([, m]) => m) }; };
  let one = await put({ title: 'Send it?', text: 'To Ada', allow: 'Send' });
  assert.deepStrictEqual([one.m.length, one.m[0].title, one.m[0].yes, one.m[0].no], [1, 'Send it?', 'Send', '']);
  say({ k: 'asked', p: 'plain', i: one.m[0].i, ok: true }); say({ k: 'asked', p: 'board', i: one.m[0].i, ok: true }, 'pc');
  say({ k: 'asked', p: 'board', i: one.m[0].i, ok: true });
  assert.strictEqual((await one.r).value, true); assert.strictEqual(got('unask').length, 1);
  one = await put({ title: 'Again?' }); say({ k: 'asked', p: 'board', i: one.m[0].i, ok: 'yes' }); assert.strictEqual((await one.r).value, false, 'only a plain yes is one');
  assert.strictEqual((await (await put({ title: 'Anyone?', timeout: 1 })).r).value, null);
  up = ['pc']; peerEv.emit('closed', 'ph'); one = await put({ title: 'Away?' }); assert.strictEqual(one.m.length, 0);
  up = ['pc', 'ph']; peerEv.emit('welcome', 'ph'); assert.strictEqual(got('ask').length, 1, 'it hears it when it is back');
  say({ k: 'asked', p: 'board', i: got('ask')[0][1].i, ok: true }); assert.strictEqual((await one.r).value, true);
  sent.length = 0; for (let i = 0; i < 30; i++) await host.call('board', 'notify', { title: 'x' }); assert.strictEqual(got('notify').length, 20, 'no flood');

  // a scene for flicked files: apart from the pages, with how it looks, and gone when the plugin leaves it to TwinDesk
  plugin('ufo', { phone: { scene: true, html: 'ui/index.html' } }, `let look = { data: { style: 'ufo' }, light: '#2bff77' };
exports.activate = (c) => { c.phonePage.state(() => look); c.handle('off', () => { look = null; c.phonePage.refresh(); }); };`);
  sent.length = 0; assert.ok(host.run('ufo').ok); host.allow('ufo', 'ph', 'always'); await tick();
  const offer = got('pages').pop()[1];
  assert.ok(!offer.pages.some((p) => p.p === 'ufo'), 'no page to open');
  assert.deepStrictEqual(offer.scenes.map((p) => [p.p, p.look]), [['ufo', { data: { style: 'ufo' }, light: '#2bff77' }]]);
  sent.length = 0; await host.call('ufo', 'off'); await tick();
  assert.strictEqual(got('pages').pop()[1].scenes, undefined);
  host.stop('ufo');

  // a scene set for this computer only (ctx.flick.set), its page at the plugin's top: the phones get it at once, without the plugin's own code
  plugin('rocket', {}, 'exports.activate = () => {};');
  const top = path.join(tmp, 'plugins/rocket');
  fs.writeFileSync(path.join(top, 'scene.html'), '<script src="run.js"></script>'); fs.writeFileSync(path.join(top, 'run.js'), '1'); fs.writeFileSync(path.join(top, 'README.md'), 'x');
  for (const d of ['test', 'pictures', 'media']) { fs.mkdirSync(path.join(top, d)); fs.writeFileSync(path.join(top, d, 'a.webp'), 'w'); }
  assert.ok(host.run('rocket').ok); host.allow('rocket', 'ph', 'always');
  const drawn = (s) => { sent.length = 0; host._phones().drawn('rocket', host.live.get('rocket'), s); return got('pages').pop(); };
  let there = drawn({ html: 'scene.html', data: { style: 'rocket' }, light: '#ff9f0a' })[1];
  assert.ok(!there.pages.some((p) => p.p === 'rocket'));
  assert.deepStrictEqual(there.scenes.map((p) => [p.p, p.html, p.look]), [['rocket', 'scene.html', { data: { style: 'rocket' }, light: '#ff9f0a' }]]);
  assert.deepStrictEqual(there.scenes[0].files.map((f) => f[0]).sort(), ['media/a.webp', 'run.js', 'scene.html', 'ui/index.html', 'ui/sub/big.js']);
  assert.ok((await ask({ k: 'get', p: 'rocket', f: 'run.js', at: 0 })).d);
  assert.ok((await ask({ k: 'get', p: 'rocket', f: 'main.js', at: 0 })).e, 'not its own code');
  there = drawn({ html: 'scene.html', data: { style: 'comet' } })[1];
  assert.strictEqual(there.scenes[0].look.data.style, 'comet', 'another animation chosen');
  assert.strictEqual(drawn(null)[1].scenes, undefined);
  drawn({ html: 'scene.html', data: {} }); sent.length = 0; host.stop('rocket');
  assert.strictEqual(got('pages').pop()[1].scenes, undefined, 'off: gone');

  // over Bluetooth alone it waits
  ble = 'ph';
  assert.strictEqual((await ask({ k: 'get', p: 'board', f: 'ui/index.html' })).e, 'wifi');
  ble = '';

  // the person says no: it goes from the phone, and comes back
  assert.deepStrictEqual(host.view('board').devices.map((d) => d.id), ['ph'], 'the phone is in its list');
  assert.strictEqual(host.view('plain').devices, null);
  sent.length = 0; assert.ok(host.allow('board', 'ph', 'no'));
  assert.deepStrictEqual(got('pages')[0][1].pages, []);
  assert.strictEqual((await ask({ k: 'call', p: 'board', op: 'add', a: {} })).e, 'not allowed');
  sent.length = 0; host.allow('board', 'ph', 'always');
  assert.strictEqual(got('pages')[0][1].pages.length, 1);

  // back after it was away; off
  up = ['pc']; peerEv.emit('closed', 'ph');
  up = ['pc', 'ph']; sent.length = 0; peerEv.emit('welcome', 'ph');
  assert.strictEqual(got('pages').length, 1);
  sent.length = 0; host.stop('board');
  assert.deepStrictEqual(got('pages')[0][1].pages, []);
  assert.strictEqual((await ask({ k: 'call', p: 'board', op: 'add' })).e, 'off');
  host.stopAll();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-phone: ok');
})().catch((e) => { console.error(e); process.exit(1); });
