// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins (docs/plugins.md): the manifest, the signed store, unpacking, the runner over a session and a mesh, and
// what everyone's start costs. Run with: node shared/test/plugins.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const M = require('../plugin-model.js');
const Store = require('../plugin-store.js');
const { PluginHost } = require('../plugin-host.js');
const Mods = require('../modules.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugins-'));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const base = { id: 'demo', name: 'Demo', version: '1.0.0' };

function zip(list) { // [{name, data, mode?, lie?}]
  const parts = [], dirs = [];
  let at = 0;
  for (const { name, data, mode = 0o100644, lie } of list) {
    const n = Buffer.from(name), d = Buffer.from(data), z = zlib.deflateRawSync(d);
    const l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(zlib.crc32(d), 14); l.writeUInt32LE(z.length, 18); l.writeUInt32LE(d.length, 22); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(zlib.crc32(d), 16); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(lie || d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE((mode << 16) >>> 0, 38); c.writeUInt32LE(at, 42);
    parts.push(l, n, z); dirs.push(c, n); at += 30 + n.length + z.length;
  }
  const dir = Buffer.concat(dirs), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(list.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, e]);
}

(async () => {
  // ---- the manifest ----
  assert.ok(M.manifest(base).ok);
  for (const [bad, what] of [[{ id: '../x' }, 'id'], [{ id: 'A' }, 'id'], [{ version: '1' }, 'version'], [{ main: '../main.js' }, 'main'], [{ main: '/etc/x.js' }, 'main'], [{ needs: ['camera'] }, 'needs'], [{ needs: ['constructor'] }, 'needs'], [{ engines: { api: 2 } }, 'engines'], [{ page: { html: '../a.html' } }, 'page.html'], [{ platforms: ['ios'] }, 'platforms']]) {
    const r = M.manifest({ ...base, ...bad });
    assert.ok(!r.ok && r.why.startsWith(what), `${JSON.stringify(bad)} refused: ${r.why}`);
  }
  const fits = (x, sys = 'win', v = '3.3.5') => M.fit(M.manifest({ ...base, ...x }).m, sys, v).ok;
  assert.ok(fits({ engines: { twindesk: '>=3.3.0 <4' } }) && !fits({ engines: { twindesk: '>=3.4.0' } }) && !fits({ platforms: ['mac'] }) && !fits({ engines: { twindesk: '*' } }));
  const why = (twindesk) => M.fit(M.manifest({ ...base, engines: { twindesk } }).m, 'win', '3.4.1').why;
  assert.deepStrictEqual(['>=3.4.1', '>=3.4.2', '>=4', '>=3 <3.4'].map(why), ['', 'Requires TwinDesk 3.4.2 or later', 'Requires TwinDesk 4.0.0 or later', 'Not made for this version of TwinDesk']);
  assert.deepStrictEqual(M.page([{ title: 'T', rows: [{ label: '<b>', button: { op: 'go', label: 'Go' } }, { label: 'x', button: { op: '../x' } }] }])[0].rows.map((r) => !!r.button), [true, false]);

  // ---- the store ----
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const key = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const sign = (t) => crypto.sign(null, Buffer.from(t), privateKey).toString('base64');
  const pkg = zip([{ name: 'twindesk-plugin.json', data: JSON.stringify(base) }, { name: 'main.js', data: 'exports.activate = () => {};' }]);
  const file = (o) => ({ os: 'any', arch: 'any', url: 'https://x.test/a', sha256: crypto.createHash('sha256').update(pkg).digest('hex'), size: pkg.length, ...o });
  const index = { format: 1, serial: 5, plugins: [
    { id: 'demo', name: 'Demo', homepage: 'javascript:alert(1)', versions: [{ version: '1.2.0', files: [file()] }, { version: '1.10.0', files: [file()] }, { version: '2.0.0', twindesk: '>=9.0.0', files: [file()] }] },
    { id: 'maconly', versions: [{ version: '1.0.0', files: [file({ os: 'mac' })] }] },
    { id: 'plain', versions: [{ version: '1.0.0', files: [file({ url: 'http://x.test/a' })] }] },
  ] };
  const text = JSON.stringify(index);
  assert.strictEqual(Store.parseIndex(text, sign(text), key).serial, 5);
  assert.throws(() => Store.parseIndex(text + ' ', sign(text), key), /signed/, 'a changed list');
  assert.throws(() => Store.parseIndex(text, sign(text)), /signed/, 'another key');
  assert.throws(() => Store.parseIndex(text, '', key), /signed/, 'no signature');
  assert.throws(() => Store.parseIndex(text, sign(text), key, 6), /older/, 'an old list again');
  const list = Store.pick(index, 'win', 'x64', '3.3.5');
  assert.deepStrictEqual(list.map((x) => [x.id, x.version, x.why, x.homepage]), [['demo', '1.10.0', undefined, ''], ['maconly', '', 'system', ''], ['plain', '', 'system', '']], 'the newest that fits, https only');
  // One that can't run here is never offered, and says what it takes.
  const only = (...versions) => { const [x] = Store.pick({ plugins: [{ id: 'demo', versions: versions.map((v, i) => ({ version: `1.${i}.0`, files: [file()], ...v })) }] }, 'win', 'x64', '3.4.1'); return [x.version, x.why, x.min]; };
  assert.deepStrictEqual(only({ twindesk: '>=3.4.2' }, { twindesk: '>=3.10.0' }), ['', 'newer', '3.4.2'], 'the lowest that will do');
  assert.deepStrictEqual(only({ twindesk: '>=3.3.0 <3.4' }), ['', 'old', '']);
  assert.deepStrictEqual(only({ must: ['peer', 'telepathy'], needs: ['peer', 'telepathy'] }), ['', 'newer', ''], 'it needs what this TwinDesk doesn’t have');
  assert.deepStrictEqual(only({ api: M.API + 1 }), ['', 'newer', '']);
  assert.deepStrictEqual(only({ must: ['peer'], needs: ['peer', 'telepathy'], api: M.API }), ['1.0.0', undefined, undefined], 'only wants it: fine without');
  assert.deepStrictEqual(only({}, { twindesk: '>=3.4.2' }), ['1.0.0', undefined, undefined], 'its last version that fits');
  const answers = { 'https://x.test/a': pkg, 'https://s.test/index.json': Buffer.from(text), 'https://s.test/index.json.sig': Buffer.from(sign(text)) };
  const fetch = async (u) => new Response(answers[u] || '', { status: answers[u] ? 200 : 404 });
  assert.strictEqual((await Store.fetchIndex({ fetch, base: 'https://s.test/', key })).serial, 5);
  assert.deepStrictEqual(await Store.download({ fetch, entry: list[0] }), pkg);
  await assert.rejects(Store.download({ fetch, entry: { ...list[0], sha256: '0'.repeat(64) } }), /match/, 'a swapped download');
  // What its page shows: only a plain icon, pictures of the store's own media folder, each as the list has it.
  const show = (x) => Store.pick({ plugins: [{ ...index.plugins.find((p) => p.id === 'demo'), ...x }] }, 'win', 'x64', '3.3.5')[0];
  assert.deepStrictEqual([show({}).icon, show({}).about, show({}).pictures], ['', '', []], 'a list from before pages');
  assert.strictEqual(show({ icon: 'data:image/svg+xml;base64,PHN2Zy8+' }).icon, 'data:image/svg+xml;base64,PHN2Zy8+');
  for (const icon of ['https://x.test/a.svg', 'data:text/html;base64,AAAA', 'data:image/svg+xml;base64,"x', 5]) assert.strictEqual(show({ icon }).icon, '', String(icon));
  const pic = Buffer.from('a picture');
  const shot = { file: 'media/demo/a-1.png', sha256: crypto.createHash('sha256').update(pic).digest('hex'), text: 'A' };
  assert.deepStrictEqual(show({ pictures: [shot, { ...shot, file: '../a.png' }, { ...shot, file: 'https://x.test/a.png' }, { ...shot, sha256: 'x' }, null] }).pictures, [shot]);
  answers['https://s.test/media/demo/a-1.png'] = pic;
  assert.strictEqual(await Store.picture({ fetch, base: 'https://s.test/', picture: shot }), 'data:image/png;base64,' + pic.toString('base64'));
  await assert.rejects(Store.picture({ fetch, base: 'https://s.test/', picture: { ...shot, sha256: '0'.repeat(64) } }), /match/, 'a changed picture');
  assert.strictEqual(M.about('# Demo\n\n**Short.**\n\n## What you get\n\nText\n\n![a](media/demo/a.png)\n*caption*\n\n## Install\n\nsteps\n\n## Limits\n\nnone\n'), '## What you get\n\nText\n\n## Limits\n\nnone');
  assert.strictEqual(Store.publicKey(Store.KEY).asymmetricKeyType, 'ed25519', 'the app has a real store key');

  // ---- unpacking ----
  const into = () => fs.mkdtempSync(path.join(tmp, 'u-'));
  const good = into();
  await Store.unzip(pkg, good);
  assert.deepStrictEqual(fs.readdirSync(good).sort(), ['main.js', 'twindesk-plugin.json']);
  for (const name of ['../evil.js', '/evil.js', 'a/../../evil.js', 'C:/evil.js', 'a\\..\\evil.js', 'con.js', 'x.', '.hidden']) await assert.rejects(() => Store.unzip(zip([{ name, data: 'x' }]), into()), /damaged/, name);
  await assert.rejects(() => Store.unzip(zip([{ name: 'l', data: '/etc/passwd', mode: 0o120777 }]), into()), /damaged/, 'a link');
  await assert.rejects(() => Store.unzip(zip([{ name: 'A.js', data: 'x' }, { name: 'a.js', data: 'y' }]), into()), /damaged/, 'one name twice');
  await assert.rejects(() => Store.unzip(zip([{ name: 'b', data: Buffer.alloc(1e6), lie: 10 }]), into()), /damaged/, 'more than it says');
  await assert.rejects(() => Store.unzip(Buffer.from('nothing'), into()), /damaged/);
  assert.ok(!fs.existsSync(path.join(tmp, 'evil.js')));
  // The mouse and keyboard go through the main process: it isn't held up while a slow disk (or an antivirus) takes each file.
  {
    const sync = ['mkdirSync', 'writeFileSync'].map((k) => [k, fs[k]]);
    const write = fs.promises.writeFile;
    let held = 0;
    let turns = 0;
    let on = true;
    (function turn() { turns++; if (on) setImmediate(turn); })();
    const big = zip(Array.from({ length: 20 }, (_, i) => ({ name: `d${i % 4}/f${i}.js`, data: `// ${i}` })));
    const to = into();
    for (const [k, f] of sync) fs[k] = (...a) => { held++; return f(...a); };
    fs.promises.writeFile = async (...a) => { await tick(5); return write(...a); };
    try { await Store.unzip(big, to); } finally { on = false; fs.promises.writeFile = write; for (const [k, f] of sync) fs[k] = f; }
    assert.deepStrictEqual([held, fs.readdirSync(to).length, fs.readFileSync(path.join(to, 'd3', 'f19.js'), 'utf8')], [0, 4, '// 19']);
    assert.ok(turns > 20, `the rest goes on between the files (${turns})`);
  }

  // ---- running, over a mesh of three and over one session ----
  const CODE = `exports.activate = (ctx) => {
    globalThis.tdLive = (globalThis.tdLive || 0) + 1;
    ctx.peer.on('hi', (d, from) => { if (d.boom) throw new Error('boom'); return { me: ctx.system.name(), from, d }; });
    ctx.handle('ask', ({ to, d }) => ctx.peer.ask(to, 'hi', d || {}));
    ctx.handle('devices', () => ctx.peer.devices());
    ctx.every(300, () => { globalThis.tdTicks = (globalThis.tdTicks || 0) + 1; });
    ctx.page(() => [{ title: 'P', rows: [{ label: 'v', value: ctx.settings().n }] }]);
    ctx.handle('gave', () => Object.keys(ctx));
    return { dispose() { globalThis.tdLive -= 1; } };
  };`;
  const dirs = {};
  const make = (name, code = CODE, extra = {}) => {
    const root = path.join(tmp, name), dir = path.join(root, 'plugins', 'demo');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ ...base, needs: ['peer'], settings: [{ key: 'n', type: 'number', max: 9, default: 1 }], ...extra }));
    fs.writeFileSync(path.join(dir, 'main.js'), code);
    dirs[name] = dir;
    const kept = {}, secrets = {}, access = {};
    return new PluginHost({ system: 'win', version: '3.3.5', dir: path.join(root, 'plugins'), dataDir: path.join(root, 'data'), log: () => {}, services: { name: () => name, notify() {} },
      store: { settings: (id) => kept[id], saveSettings: (id, v) => { kept[id] = v; }, access: (id) => access[id], saveAccess: (id, v) => { access[id] = JSON.parse(JSON.stringify(v)); }, secret: (id, k) => secrets[id + k] || '', saveSecret: (id, k, v) => { secrets[id + k] = v; } } });
  };
  const sent = [];
  const mesh = {};
  const hubOf = (id) => {
    const types = new Map(), peerFns = { welcome: [], closed: [] };
    mesh[id] = { types, peerFns };
    return { peers: () => Object.keys(mesh).filter((x) => x !== id).map((x) => ({ id: x, name: x.toUpperCase(), os: 'win' })),
      bus: { connectedIds: () => Object.keys(mesh).filter((x) => x !== id), on: (t, fn) => types.set(t, fn), onPeer: (e, fn) => peerFns[e].push(fn),
        send: (to, m) => { sent.push(m); const s = JSON.stringify(m); setImmediate(() => { const f = mesh[to] && mesh[to].types.get(m.t); if (f) f(JSON.parse(s), id); }); return true; } } };
  };
  const [a, b, c] = ['a', 'b', 'c'].map((n) => { const h = make(n); h.attach({ hub: hubOf(n) }); return h; });
  assert.strictEqual(sent.length, 0, 'a computer with no plugin on sends nothing');
  assert.deepStrictEqual(a.run('demo'), { ok: true });
  await tick();
  assert.strictEqual((await a.call('demo', 'devices')).value.filter((d) => d.has).length, 0);
  b.run('demo');
  await tick();
  assert.deepStrictEqual((await a.call('demo', 'devices')).value.map((d) => [d.id, d.has]), [['b', true], ['c', false]], 'on there, whichever came first');
  assert.deepStrictEqual(await a.call('demo', 'ask', { to: 'b', d: { x: 1 } }), { ok: true, value: { me: 'b', from: 'a', d: { x: 1 } } });
  assert.strictEqual((await a.call('demo', 'ask', { to: 'b', d: { boom: 1 } })).error, 'boom');
  assert.strictEqual((await a.call('demo', 'ask', { to: 'c' })).error, 'not on there');
  assert.strictEqual((await a.call('demo', 'ask', { to: 'b', d: { big: 'x'.repeat(M.MAX_MSG) } })).error, 'message too large');
  assert.ok(!(await a.call('demo', 'gave')).value.some((k) => ['notify', 'clipboard', 'open'].includes(k)), 'only what it asked for');
  a.setSettings('demo', { n: 50, other: 1 });
  assert.deepStrictEqual(a.view('demo').values, { n: 9 });
  assert.strictEqual(a.view('demo').cards[0].rows[0].value.text, '9');

  // Off: nothing of it stays.
  b.stop('demo');
  await tick();
  assert.strictEqual((await a.call('demo', 'ask', { to: 'b' })).error, 'not on there');
  a.stop('demo');
  assert.strictEqual(globalThis.tdLive, 0, 'disposed');
  const ticks = globalThis.tdTicks || 0;
  await tick(650);
  assert.strictEqual(globalThis.tdTicks || 0, ticks, 'its timers are gone');
  assert.ok(!Object.keys(require.cache).some((f) => f.startsWith(dirs.a) || f.startsWith(dirs.b)), 'its code is out of memory');
  fs.writeFileSync(path.join(dirs.a, 'main.js'), "exports.activate = (ctx) => ctx.handle('v', () => 2);");
  a.run('demo');
  assert.strictEqual((await a.call('demo', 'v')).value, 2, 'an update runs its new code');
  a.stopAll(); c.stopAll();

  // One that fails says why, and only it stops.
  for (const code of ['syntax error here', 'exports.x = 1', "exports.activate = () => { throw new Error('no'); }"]) { const h = make('bad', code); assert.ok(!h.run('demo').ok); assert.ok(h.view('demo').error && !h.view('demo').running); }
  const late = make('late', "exports.activate = async () => { throw new Error('later'); }");
  late.run('demo');
  await tick();
  assert.strictEqual(late.view('demo').error, 'later');

  // Turned off while it's still starting: its timers don't start, and what it cleans up is cleaned up.
  const slow = make('slow', `exports.activate = async (ctx) => {
    await new Promise((r) => setTimeout(r, 30));
    ctx.every(250, () => { globalThis.tdSlow = 'every'; });
    ctx.after(0, () => { globalThis.tdSlow = 'after'; });
    ctx.onStop(() => { globalThis.tdSlowStopped = (globalThis.tdSlowStopped || 0) + 1; });
  };`);
  slow.run('demo');
  slow.stop('demo');
  await tick(400);
  assert.strictEqual(globalThis.tdSlow, undefined, 'no timer of a plugin that is off');
  assert.strictEqual(globalThis.tdSlowStopped, 1, 'its onStop ran, once');

  // Which computers may use it here: all of them, until the person here changes one.
  const RCODE = `exports.activate = (ctx) => {
    const gone = [];
    ctx.handle('ask', ({ to, op }) => ctx.peer.ask(to, op || 'use', {}));
    ctx.peer.on('use', (d, from) => 'used by ' + from);
    ctx.peer.on('slow', () => new Promise((r) => { globalThis.tdAnswer = r; }));
    ctx.peer.onRevoke((dev) => gone.push(dev));
    ctx.handle('gone', () => gone);
    ctx.handle('may', ({ dev }) => ctx.peer.allowed(dev));
  };`;
  for (const k of Object.keys(mesh)) delete mesh[k];
  const [here, r1, r2] = ['here', 'r1', 'r2'].map((n) => { const h = make(n, RCODE); h.attach({ hub: hubOf(n) }); h.run('demo'); return h; });
  const saved = () => here.store.access('demo') || {};
  const use = async (h, op) => { const r = await h.call('demo', 'ask', { to: 'here', op }); return r.ok ? r.value : r.error; };
  await tick();
  assert.deepStrictEqual(here.view('demo').devices.map((d) => [d.id, d.name, d.how, d.away]), [['r1', 'R1', 'always', false], ['r2', 'R2', 'always', false]]);
  assert.deepStrictEqual([await use(r1), await use(r2), saved()], ['used by r1', 'used by r2', {}], 'all of them at first, nothing kept');
  for (const [dev, how] of [['nobody', 'no'], ['r1', 'forever'], ['__proto__', 'no'], [undefined, 'hour']]) assert.strictEqual(here.allow('demo', dev, how), false, `${dev} ${how}`);
  // Not allowed: that one only, also while it was being answered, and the plugin hears it.
  const slowly = use(r1, 'slow');
  await tick();
  assert.ok(here.allow('demo', 'r1', 'no'));
  globalThis.tdAnswer('a picture');
  assert.strictEqual(await slowly, 'not allowed');
  assert.deepStrictEqual([await use(r1), await use(r2)], ['not allowed', 'used by r2']);
  assert.deepStrictEqual((await here.call('demo', 'gone')).value, ['r1']);
  assert.deepStrictEqual(saved(), { r1: { how: 'no', until: 0, name: 'R1' } });
  assert.deepStrictEqual([(await here.call('demo', 'may', { dev: 'r1' })).value, (await here.call('demo', 'may', { dev: 'r2' })).value], [false, true]);
  assert.strictEqual((await here.call('demo', 'ask', { to: 'r1' })).value, 'used by here', 'this one may still use it there');
  here.run('demo');
  await tick();
  assert.strictEqual(await use(r1), 'not allowed', 'kept when it starts again');
  // For an hour: over by itself, and never longer because the clock was set back.
  here.allow('demo', 'r1', 'hour');
  assert.ok(Math.abs(saved().r1.until - Date.now() - 3600e3) < 2000);
  assert.strictEqual(await use(r1), 'used by r1');
  here.store.saveAccess('demo', { r1: { how: 'hour', until: Date.now() + 200, name: 'R1' }, r2: { how: 'hour', until: Date.now() + 9e6, name: 'R2' } });
  here.run('demo');
  await tick();
  assert.deepStrictEqual([await use(r1), await use(r2)], ['used by r1', 'not allowed']);
  await tick(400);
  assert.deepStrictEqual((await here.call('demo', 'gone')).value, ['r1'], 'the plugin hears the hour end');
  assert.strictEqual(await use(r1), 'not allowed');
  // Away: still in the list, to change back.
  delete mesh.r1;
  assert.deepStrictEqual(here.view('demo').devices.map((d) => [d.name, d.how, d.away]), [['R2', 'no', false], ['R1', 'no', true]]);
  assert.ok(here.allow('demo', 'r2', 'always') && here.allow('demo', 'r1', 'always'));
  assert.deepStrictEqual([await use(r2), saved()], ['used by r2', {}]);
  here.stop('demo');
  assert.strictEqual(here.allow('demo', 'r2', 'no'), false, 'off: nothing to change');
  r1.stopAll(); r2.stopAll();

  // One-to-one.
  const pair = [new EventEmitter(), new EventEmitter()];
  pair.forEach((l, i) => { const o = pair[1 - i]; l.current = { deviceId: i ? 'one' : 'two', name: i ? 'One' : 'Two', os: 'mac' }; l.send = (m) => { const s = JSON.stringify(m); setImmediate(() => o.emit(m.t, JSON.parse(s))); return true; }; });
  const one = make('one'), two = make('two');
  one.attach({ link: pair[0] }); two.attach({ link: pair[1] });
  one.run('demo'); two.run('demo');
  await tick();
  assert.strictEqual((await one.call('demo', 'ask', { to: 'two' })).value.me, 'two', 'the same plugin over one session');
  const asking = one.call('demo', 'ask', { to: 'two' });
  pair[0].send = () => true; // the question is lost, then the session
  const lost = one.call('demo', 'ask', { to: 'two' });
  pair[0].current = null; pair[0].emit('closed');
  assert.strictEqual((await lost).error, 'disconnected');
  await asking;
  one.stopAll(); two.stopAll();

  // ---- files: folders too, and where TwinDesk puts what arrives; only for a plugin that asked for files ----
  for (const needs of [['files'], ['open']]) {
    const dir = path.join(tmp, `pick-${needs[0]}`);
    fs.mkdirSync(path.join(dir, 'picker'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'picker/twindesk-plugin.json'), JSON.stringify({ id: 'picker', name: 'Picker', version: '1.0.0', needs }));
    fs.writeFileSync(path.join(dir, 'picker/main.js'), "exports.activate = (ctx) => { ctx.handle('go', async () => (ctx.pickFiles ? [await ctx.pickFiles(), await ctx.pickFiles({ folders: true }), ctx.receivedFolder()] : [typeof ctx.receivedFolder])); };");
    const h = new PluginHost({ system: 'win', version: '3.5.0', dir, dataDir: path.join(tmp, 'pick-data'), log: () => {}, services: { pick: async (o) => (o.folders ? ['/folder'] : ['/file']), received: () => '/in' }, store: { settings: () => ({}), saveSettings() {}, secret: () => '', saveSecret() {} } });
    assert.ok(h.run('picker').ok);
    assert.deepStrictEqual((await h.call('picker', 'go')).value, needs[0] === 'files' ? [['/file'], ['/folder'], '/in'] : ['undefined']);
    h.stopAll();
  }

  // ---- the features that come with TwinDesk ----
  let m = Mods.set({}, 'camera', false, true, true);
  assert.deepStrictEqual(m, { off: ['camera'], was: ['camera'], gone: ['camera'] });
  assert.deepStrictEqual(Mods.set(m, 'camera', false, false, true).was, ['camera'], 'asked twice: its page’s switch is still remembered');
  m = Mods.set(m, 'deck', false, false);
  assert.deepStrictEqual([m.off, m.gone], [['camera', 'deck'], ['camera']], 'off alone isn’t uninstalled');
  m = Mods.set(m, 'camera', true);
  assert.ok(!m.gone && Mods.view(m, []).restore.includes('camera'), 'installed again: as it was');
  assert.ok(!Mods.normalize({ off: [], gone: ['camera'] }).gone, 'never uninstalled and on');

  // ---- what everyone pays at start ----
  for (const f of ['windows', 'linux', 'mac', 'windows/mesh', 'linux/mesh', 'mac/mesh']) {
    const s = fs.readFileSync(path.join(__dirname, '../..', f, 'main.js'), 'utf8');
    assert.strictEqual(s.split('plugins-app.js').length - 1, 2, `${f}: wired once`);
    assert.ok(!/plugin-(host|store|model)/.test(s), `${f}: loads nothing more itself`);
    assert.ok(new RegExp(`plugins-app\\.js'\\)\\.start\\(\\{.*${f.includes('/') ? ', hub,' : 'link'}`).test(s), `${f}: its own connection`);
  }
  const top = fs.readFileSync(path.join(__dirname, '../plugins-app.js'), 'utf8').split('function start(')[0];
  assert.deepStrictEqual([...top.matchAll(/require\('([^']+)'\)/g)].map((x) => x[1]), ['fs', 'path']);
  console.log('plugins: ok');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
