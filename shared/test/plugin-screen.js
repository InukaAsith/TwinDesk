// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.screen (shared/plugin-screen.js) and what the person allows first (shared/plugin-host.js guard), with made-up displays
// and a made-up answer: nothing is taken without a yes. Run with: node shared/test/plugin-screen.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');
const { PluginServices } = require('../plugin-services.js');
const { PluginScreen, union, within, pixels, encode } = require('../plugin-screen.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugin-screen-'));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3600e3;

// A picture whose file is as large as its pixels say.
const image = (width, height, of = '') => ({
  of, getSize: () => ({ width, height }), resize: (s) => image(s.width, s.height, of), crop: (r) => image(r.width, r.height, `${of}@${r.x},${r.y}`),
  toPNG: () => Buffer.alloc(width * height), toJPEG: (q) => Buffer.alloc(Math.round((width * height * q) / 1000)),
});
const DISPLAYS = [
  { id: 11, label: 'Left', bounds: { x: -1000, y: 0, width: 1000, height: 800 }, scaleFactor: 1 },
  { id: 22, label: 'Main', bounds: { x: 0, y: 0, width: 1600, height: 900 }, scaleFactor: 2 },
];

(async () => {
  // ---- where things are ----
  assert.deepStrictEqual(union([{ x: -1000, y: 0, width: 1000, height: 800 }, { x: 0, y: 0, width: 1600, height: 900 }]), { x: -1000, y: 0, width: 2600, height: 900 });
  assert.deepStrictEqual(within({ x: -50, y: 10, width: 100, height: 20 }, { x: 0, y: 0, width: 200, height: 200 }), { x: 0, y: 10, width: 50, height: 20 });
  for (const bad of [{ x: 300, y: 0, width: 10, height: 10 }, { x: 0, y: 0, width: 0, height: 5 }, { x: '0', y: 0, width: 5, height: 5 }, {}]) assert.strictEqual(within(bad, { x: 0, y: 0, width: 200, height: 200 }), null);
  assert.deepStrictEqual(pixels({ x: 100, y: 50, width: 10, height: 10 }, { x: 0, y: 0, width: 200, height: 100 }, { width: 400, height: 200 }), { x: 200, y: 100, width: 20, height: 20 });
  for (const jpeg of [true, false]) {
    const r = encode(image(4000, 2000), { jpeg, quality: 80, most: 180000 });
    assert.ok(r.data.length <= 180000 && r.img.getSize().width > 400, 'smaller until it fits, and no smaller than it has to be');
  }
  assert.throws(() => encode(image(4000, 2000), { jpeg: true, quality: 80, most: 10 }), /too small/);

  // ---- a plugin asks ----
  let sources = [{ display_id: '22', thumbnail: image(3200, 1800, 'main') }, { display_id: '11', thumbnail: image(1000, 800, 'left') }];
  let mac = 'granted', taken = 0;
  const electron = {
    screen: { getPrimaryDisplay: () => DISPLAYS[1], getAllDisplays: () => DISPLAYS },
    desktopCapturer: { getSources: async () => { taken += 1; return sources; } },
    systemPreferences: { getMediaAccessStatus: () => mac }, nativeImage: { createFromBuffer: (b) => image(5200, 1800, String(b)) },
  };
  const services = new PluginServices({ system: 'win', deps: () => ({}), net: () => null, windows: () => ({}), log: () => {}, electron });
  let wayland = false, tool = 'grim';
  services.made.screen = new PluginScreen(services, { wayland: () => wayland, tool: () => tool, shot: async () => { taken += 1; return { bin: 'all' }; }, wait: 0 });
  let answer = null; // what the person presses
  const asked = [];
  const ask = (id, name, cap, q) => { asked.push([id, name, cap, q.why, q.all]); return new Promise((r) => { answer = r; q.signal.addEventListener('abort', () => r('deny')); }); };
  const kept = {};
  const make = (id, needs) => {
    const dir = path.join(tmp, 'plugins', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ id, name: 'Eye', version: '1.0.0', main: 'main.js', needs }));
    fs.writeFileSync(path.join(dir, 'main.js'), `exports.activate = (ctx) => { const heard = [];
      ctx.handle('has', () => !!ctx.screen); if (!ctx.screen) return; ctx.screen.onAllowed((h) => heard.push(h));
      ctx.handle('take', (o) => ctx.screen.capture(o)); ctx.handle('heard', () => heard.splice(0)); ctx.handle('why', () => ctx.screen.why());
      ctx.handle('allowed', () => ctx.screen.allowed()); ctx.handle('displays', () => ctx.screen.displays()); };`);
  };
  make('eye', ['screen']);
  make('blind', ['notify']);
  const host = new PluginHost({ system: 'win', version: '3.4.1', dir: path.join(tmp, 'plugins'), dataDir: path.join(tmp, 'data'), log: () => {}, services: { v2: (c, h) => services.v2(c, h), ask },
    store: { settings: () => ({}), saveSettings() {}, secret: () => '', saveSecret() {}, grants: (id) => kept[id], saveGrants: (id, v) => { kept[id] = JSON.parse(JSON.stringify(v)); } } });
  const op = async (name, args, id = 'eye') => { const r = await host.call(id, name, args); return r.ok ? r.value : r.error; };
  const take = async (how, o = {}) => { answer = null; const p = op('take', o); await tick(); if (answer) answer(how); return p; };
  assert.ok(host.run('eye').ok && host.run('blind').ok);
  assert.strictEqual(await op('has', {}, 'blind'), false, 'one that didn’t ask for it has none');
  assert.strictEqual(host.grant('blind', 'screen', 'always'), false);

  // Looking at what there is asks nothing.
  assert.deepStrictEqual((await op('displays')).map((d) => [d.id, d.name, d.primary, d.scale, d.x]), [[11, 'Left', false, 1, -1000], [22, 'Main', true, 2, 0]]);
  assert.deepStrictEqual([await op('allowed'), await op('why'), asked.length, taken], ['ask', '', 0, 0]);

  // Once: that picture alone, of the main display.
  const p = await take('once', { why: 'To read it' });
  assert.deepStrictEqual(asked, [['eye', 'Eye', 'screen', 'To read it', false]]);
  assert.deepStrictEqual([p.mime, p.width, p.height, p.display, p.area], ['image/png', 3200, 1800, 22, { x: 0, y: 0, width: 1600, height: 900 }]);
  assert.ok(Buffer.isBuffer(p.data) && Math.abs(Date.now() - p.at) < 2000);
  assert.deepStrictEqual([kept, await op('allowed')], [{}, 'ask'], 'nothing kept');
  assert.ok(host.view('eye').grants[0].used > 0, 'the Plugins window says when');

  // No: nothing taken, and no other question for a while.
  let n = taken;
  assert.strictEqual(await take('deny'), 'not allowed');
  assert.strictEqual(await take('once'), 'not allowed');
  assert.deepStrictEqual([taken, asked.length], [n, 2], 'it can’t ask again and again');
  host.grant('eye', 'screen', 'ask'); // the person says it may
  // A wrong display or part isn't worth a question; a part outside is refused.
  assert.strictEqual(await op('take', { display: 99 }), 'No such display');
  assert.strictEqual(asked.length, 2);
  assert.match(await take('once', { rect: { x: 5000, y: 0, width: 5, height: 5 } }), /outside/);
  assert.strictEqual(await take('hello'), 'not allowed', 'an answer that isn’t one is a no');

  // For an hour: no more questions, a part of the other display, small enough for a message.
  host.grant('eye', 'screen', 'ask');
  await op('heard');
  n = asked.length;
  await take('hour');
  assert.ok(Math.abs(kept.eye.screen.until - Date.now() - HOUR) < 2000);
  const q = await op('take', { display: 11, rect: { x: -900, y: 100, width: 5000, height: 100 }, maxSide: 300, format: 'jpeg' });
  assert.deepStrictEqual([q.mime, q.width, q.height, q.display, q.area, asked.length], ['image/jpeg', 300, 33, 11, { x: -900, y: 100, width: 900, height: 100 }, n + 1]);
  assert.ok((await op('take', { maxBytes: 180000, format: 'jpeg' })).data.length <= 180000);
  assert.deepStrictEqual([await op('allowed'), await op('heard')], ['hour', ['hour']]);
  // The hour ends by itself, and the plugin hears it. One set too far ahead (the clock was set back) is over.
  kept.eye = { screen: { how: 'hour', until: Date.now() + 150 } };
  host.run('eye');
  assert.strictEqual(await op('allowed'), 'hour');
  await tick(350);
  assert.deepStrictEqual([await op('allowed'), await op('heard')], ['ask', ['ask']]);
  kept.eye = { screen: { how: 'hour', until: Date.now() + 9 * HOUR } };
  assert.strictEqual(await op('allowed'), 'ask');

  // Two at once: one question. A yes for longer is for both, a yes for once for the first.
  n = asked.length;
  let two = [op('take', {}), op('take', {})];
  await tick(); answer('once');
  assert.deepStrictEqual([(await two[0]).mime, await two[1], asked.length], ['image/png', 'not allowed', n + 1]);
  two = [op('take', {}), op('take', {})];
  await tick(); answer('always');
  assert.deepStrictEqual([(await two[0]).mime, (await two[1]).mime], ['image/png', 'image/png']);
  assert.deepStrictEqual(kept.eye, { screen: { how: 'always', until: 0 } });
  host.run('eye');
  assert.strictEqual(await op('allowed'), 'always', 'kept when it starts again');

  // Taken back while the picture is being taken: it isn't given.
  const slow = electron.desktopCapturer.getSources;
  electron.desktopCapturer.getSources = async () => { await tick(40); return sources; };
  const late = op('take', {});
  await tick();
  assert.ok(host.grant('eye', 'screen', 'no'));
  assert.strictEqual(await late, 'not allowed');
  electron.desktopCapturer.getSources = slow;
  n = asked.length;
  assert.deepStrictEqual([await op('take', {}), asked.length, await op('heard')], ['not allowed', n, ['no']], 'no: not even asked');
  for (const [cap, how] of [['screen', 'forever'], ['input', 'always'], ['notify', 'always'], ['__proto__', 'always']]) assert.strictEqual(host.grant('eye', cap, how), false, `${cap} ${how}`);

  // Answered in the Plugins window, or turned off, while the question is open.
  host.grant('eye', 'screen', 'ask');
  let open = op('take', {});
  await tick();
  host.grant('eye', 'screen', 'always');
  assert.strictEqual((await open).mime, 'image/png', 'allowed there: the question is answered');
  host.grant('eye', 'screen', 'ask');
  open = op('take', {});
  await tick();
  n = taken;
  host.stop('eye');
  assert.deepStrictEqual([await open, taken, kept.eye], ['not allowed', n, {}], 'off: the question goes, nothing taken');
  assert.strictEqual(host.grant('eye', 'screen', 'always'), false, 'off: nothing to change');

  // ---- by system ----
  host.run('eye');
  host.grant('eye', 'screen', 'always');
  services.system = 'mac'; mac = 'denied';
  assert.match(await op('take', {}), /Screen Recording/);
  mac = 'granted';
  assert.strictEqual((await op('take', {})).display, 22);
  services.system = 'linux';
  // X11: one source with every display. Several nobody can tell apart: refused, never another display's.
  sources = [{ display_id: '', thumbnail: image(5200, 1800, 'both') }];
  const x = await op('take', { rect: { x: 0, y: 0, width: 1600, height: 900 } });
  assert.deepStrictEqual([x.display, x.width, x.height], ['all', 3200, 1800]);
  sources = [1, 2, 3].map(() => ({ display_id: '', thumbnail: image(10, 10) }));
  assert.strictEqual(await op('take', {}), 'No picture of that display');
  sources = []; // a locked Mac
  assert.match(await op('take', {}), /locked/);
  sources = [{ display_id: '22', thumbnail: image(0, 0) }];
  assert.match(await op('take', {}), /empty/);
  // Wayland: a tool, all in one, and the question says so.
  wayland = true;
  host.grant('eye', 'screen', 'ask');
  assert.strictEqual((await take('once', { display: 11 })).display, 'all');
  assert.strictEqual(asked.pop()[4], true);
  tool = '';
  assert.match(await op('take', {}), /spectacle/);
  wayland = false;

  // More than a few waiting: refused, not piled up.
  host.grant('eye', 'screen', 'always');
  sources = [{ display_id: '22', thumbnail: image(20, 10) }];
  const many = await Promise.all(Array.from({ length: 8 }, () => op('take', {})));
  assert.deepStrictEqual([many.filter((r) => r.mime).length, many.filter((r) => r === 'Too many pictures at once').length], [4, 4]);
  assert.strictEqual((await op('take', {})).mime, 'image/png', 'and it goes on');
  host.stopAll();
  console.log('plugin-screen: ok');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
