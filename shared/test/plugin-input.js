// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.input (shared/plugin-input.js) on a real host, with a made-up helper, made-up windows and a made-up answer: no event without a
// yes, and none on TwinDesk itself. What's asked and kept is in plugin-screen.js too. Run with: node shared/test/plugin-input.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');
const { PluginServices } = require('../plugin-services.js');
const { PluginInput, ownWindows, codesOf } = require('../plugin-input.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugin-input-'));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // ---- keys ----
  assert.deepStrictEqual(codesOf('Ctrl+Shift+s'), ['ControlLeft', 'ShiftLeft', 'KeyS']);
  assert.deepStrictEqual(codesOf(['MetaLeft', 'f5', '1']), ['MetaLeft', 'F5', 'Digit1']);
  for (const bad of ['', 'Ctrl+Banana', 'Ctrl+', 'constructor', [], null, {}, 'a+b+c+d+e+f+g']) assert.strictEqual(codesOf(bad), null, String(bad));

  // ---- TwinDesk's windows ----
  const win = (o) => ({ isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocusable: () => true, getBounds: () => ({ x: 1, y: 2, width: 3, height: 4 }), webContents: { id: 1 }, ...o });
  let list = [], platform = 'x11';
  const el = { app: { commandLine: { getSwitchValue: () => platform } }, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => list } };
  const plugins = { asks: [], all: new Map([[7, {}]]) };
  const W = ownWindows(el, () => plugins, () => true);
  list = [win({ isVisible: () => false }), win({ isMinimized: () => true }), win({ isFocusable: () => false }), win({ isDestroyed: () => true }), win({ webContents: { id: 7 } })];
  platform = '';
  assert.deepStrictEqual(W.places(), [], 'hidden ones, edges and the plugins’ own don’t count');
  list = [win({})];
  assert.strictEqual(W.places(), null, 'Wayland doesn’t say where');
  platform = 'x11';
  assert.deepStrictEqual(W.places(), [{ x: 1, y: 2, width: 3, height: 4 }]);
  assert.deepStrictEqual([W.asking(), W.focused()], [false, false]);
  plugins.asks.push({});
  assert.strictEqual(W.asking(), true);

  // ---- a plugin asks ----
  const sent = [];
  const helper = { send: (c, a) => sent.push(a.ev ? [a.ev.t, a.ev.code || a.ev.b] : [c, a.text || a.x]) };
  const deps = { helper, kvm: { mode: 'home' } };
  const own = { open: false, front: false, rects: [], asking: () => own.open, focused: () => own.front, places: () => own.rects };
  let idle = 5, wayland = false, cursor = { x: 5, y: 5 }, answer = null;
  const electron = { screen: { dipToScreenPoint: (p) => ({ x: p.x * 2, y: p.y * 2 }), getCursorScreenPoint: () => cursor } };
  const services = new PluginServices({ system: 'win', deps: () => deps, net: () => null, windows: () => ({}), log: () => {}, electron });
  services.made.input = new PluginInput(services, { own, idle: () => idle, wayland: () => wayland, handsOff: 900 });
  const asked = [];
  const ask = (id, name, cap, q) => { asked.push([id, name, cap, q.why]); own.open = true; return new Promise((r) => { answer = r; q.signal.addEventListener('abort', () => r('deny')); }).finally(() => { own.open = false; }); };
  const kept = {};
  for (const [id, needs] of [['hand', ['input']], ['none', ['notify']]]) {
    const dir = path.join(tmp, 'plugins', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ id, name: 'Hand', version: '1.0.0', main: 'main.js', needs }));
    fs.writeFileSync(path.join(dir, 'main.js'), `exports.activate = (ctx) => { const heard = []; ctx.handle('has', () => !!ctx.input); if (!ctx.input) return;
      ctx.input.onAllowed((h) => heard.push(h)); ctx.handle('do', ({ what, args }) => ctx.input[what](...args)); ctx.handle('heard', () => heard.splice(0)); };`);
  }
  const host = new PluginHost({ system: 'win', version: '3.5.2', dir: path.join(tmp, 'plugins'), dataDir: path.join(tmp, 'data'), log: () => {}, services: { v2: (c, h) => services.v2(c, h), ask },
    store: { settings: () => ({}), saveSettings() {}, secret: () => '', saveSecret() {}, grants: (id) => kept[id], saveGrants: (id, v) => { kept[id] = JSON.parse(JSON.stringify(v)); } } });
  const op = async (name, args, id = 'hand') => { const r = await host.call(id, name, args); return r.ok ? r.value : r.error; };
  const act = (what, ...args) => op('do', { what, args });
  const say = async (how, what, ...args) => { answer = null; const p = act(what, ...args); await tick(); if (answer) answer(how); return p; };
  const set = (how) => host.grant('hand', 'input', how);
  const events = () => sent.splice(0);
  assert.ok(host.run('hand').ok && host.run('none').ok);
  assert.deepStrictEqual([await op('has', {}, 'none'), host.grant('none', 'input', 'always')], [false, false], 'one that didn’t ask for it has none');

  // Looking at what there is asks nothing.
  assert.deepStrictEqual(await act('can'), { pointer: true, keys: true, type: true, why: '' });
  assert.deepStrictEqual([await act('allowed'), asked.length], ['ask', 0]);

  // Once: that call alone.
  assert.strictEqual(await say('once', 'keys', 'Ctrl+S', { why: 'To save' }), undefined);
  assert.deepStrictEqual(asked, [['hand', 'Hand', 'input', 'To save']]);
  assert.deepStrictEqual(events(), [['k.kd', 'ControlLeft'], ['k.kd', 'KeyS'], ['k.ku', 'KeyS'], ['k.ku', 'ControlLeft']]);
  assert.deepStrictEqual([kept, await act('allowed')], [{}, 'ask'], 'nothing kept');
  assert.ok(host.view('hand').grants[0].used > 0, 'the Plugins window says when');

  // No: nothing sent, and no other question for a while.
  assert.strictEqual(await say('deny', 'click', 100, 100), 'not allowed');
  assert.strictEqual(await say('once', 'click', 100, 100), 'not allowed');
  assert.deepStrictEqual([events(), asked.length], [[], 2]);
  set('ask'); // the person says it may ask

  // What can't be done isn't worth a question.
  const n = asked.length;
  for (const [what, ...args] of [['click', 'a', 1], ['move', NaN, 1], ['drag', 1, 1, 1], ['keys', 'Ctrl+Banana'], ['type', ''], ['type', 5], ['type', 'x'.repeat(20001)]]) assert.match(await act(what, ...args), /points|keys:|text:/, what);
  for (const kvm of [{ mode: 'driving' }, { mode: 'driven', sub: { to: 'phone' } }]) { deps.kvm = kvm; assert.match(await act('wheel', 0, 1), /another device/); }
  deps.kvm = null; deps.helper = null;
  assert.match(await act('wheel', 0, 1), /helper/);
  deps.helper = helper;
  services.system = 'mac';
  assert.match(await act('move', 1, 1), /Mac/);
  services.system = 'linux'; wayland = true;
  assert.match(await act('type', 'x'), /Wayland/);
  services.system = 'win'; wayland = false;
  assert.deepStrictEqual([asked.length, events()], [n, []]);

  // For an hour: no more questions. On Windows a point is in the helper's pixels.
  await op('heard');
  await say('hour', 'click', 100, 100, { button: 'right', count: 2 });
  assert.deepStrictEqual(events(), [['moveTo', 200], ['k.md', 1], ['k.mu', 1], ['k.md', 1], ['k.mu', 1]]);
  assert.strictEqual(kept.hand.input.how, 'hour');
  await act('type', 'h😀\r\n\t');
  assert.deepStrictEqual(events(), [['type', 'h'], ['type', '😀'], ['k.kd', 'Enter'], ['k.ku', 'Enter'], ['k.kd', 'Tab'], ['k.ku', 'Tab']]);
  await act('wheel', 0, 5000);
  assert.deepStrictEqual([events().length, asked.length, await op('heard')], [1, n + 1, ['hour']]);

  // ---- never on TwinDesk itself ----
  set('always');
  own.rects = [{ x: 200, y: 200, width: 100, height: 100 }];
  assert.match(await act('click', 250, 250), /TwinDesk’s own window is there/);
  assert.deepStrictEqual(events(), []);
  assert.match(await act('drag', 10, 10, 250, 250), /TwinDesk’s own window is there/);
  const e = events();
  assert.deepStrictEqual([e.filter((x) => x[0] === 'k.md').length, e.pop()], [1, ['k.mu', 0]], 'stopped at its edge, the button let go');
  cursor = { x: 210, y: 210 };
  assert.match(await act('wheel', 0, 1), /own window is there/, 'where the pointer already is');
  assert.deepStrictEqual(events(), []);
  await act('keys', 'A');
  assert.strictEqual(events().length, 2, 'the keyboard goes to the window in front');
  cursor = { x: 5, y: 5 };
  own.front = true;
  for (const a of [['keys', 'Enter'], ['type', 'x'], ['click', 5, 5]]) assert.match(await act(...a), /in front/, a[0]);
  own.front = false;
  own.open = true;
  for (const a of [['keys', 'Enter'], ['click', 5, 5]]) assert.match(await act(...a), /question/, a[0]);
  own.open = false;
  own.rects = null;
  assert.match(await act('click', 5, 5), /Wayland/);
  own.rects = [];
  assert.deepStrictEqual(events(), []);
  // A window that opens between the move and the press.
  const p = act('click', 50, 50);
  await tick(10);
  own.rects = [{ x: 0, y: 0, width: 100, height: 100 }];
  assert.match(await p, /own window is there/);
  assert.deepStrictEqual(events(), [['moveTo', 100]]);
  own.rects = [];

  // ---- taken back halfway ----
  const typing = act('type', 'x'.repeat(200));
  await tick(60);
  set('no');
  assert.strictEqual(await typing, 'not allowed');
  assert.ok(events().length < 50, 'it stopped there');
  assert.deepStrictEqual([await act('keys', 'A'), events(), asked.length], ['not allowed', [], n + 1], 'no: not even asked');
  set('always');
  const drag = act('drag', 0, 0, 90, 90);
  await tick(120);
  host.stop('hand');
  await drag;
  assert.deepStrictEqual(events().pop(), ['k.mu', 0], 'turned off: the button isn’t left down');
  host.run('hand');

  // ---- the person's own hands ----
  // The click on the yes was theirs: it waits until they are off, and not for ever.
  set('ask');
  await tick(1600); // what we sent last is no longer what the idle time saw
  idle = 0;
  assert.match((await act('can')).why, /Someone/);
  let open = say('once', 'keys', 'A');
  await tick(150);
  assert.deepStrictEqual(events(), []);
  idle = 1;
  await open;
  assert.strictEqual(events().length, 2);
  // TwinDesk's window has the focus again after the yes: time to go to the app it's for.
  own.front = true;
  open = say('once', 'keys', 'A');
  await tick(150);
  assert.deepStrictEqual(events(), []);
  own.front = false;
  await open;
  assert.strictEqual(events().length, 2);
  // For a moment no window has the focus, before TwinDesk's has it again.
  open = say('once', 'keys', 'A');
  await tick(150);
  own.front = true;
  await tick(300);
  assert.deepStrictEqual(events(), []);
  own.front = false;
  await open;
  assert.strictEqual(events().length, 2);
  own.front = true;
  assert.match(await say('once', 'keys', 'A'), /in front/);
  own.front = false;
  set('always');
  await tick(1600);
  idle = 0;
  assert.match(await act('keys', 'A'), /Someone is using/);
  idle = 5;
  assert.deepStrictEqual(events(), []);

  // Another computer's mouse and keyboard used here: the same person. Halfway, this one starts to drive another: it stops.
  deps.kvm = { mode: 'driven' };
  const long = act('type', 'x'.repeat(100));
  await tick(60);
  deps.kvm = { mode: 'driving' };
  assert.match(await long, /another device/);
  const typed = events().length;
  assert.ok(typed > 0 && typed < 50);
  deps.kvm = { mode: 'home' };

  // One at a time, and not piled up.
  const many = await Promise.all(Array.from({ length: 12 }, () => act('keys', 'A')));
  assert.deepStrictEqual([many.filter((r) => r === undefined).length, many.filter((r) => r === 'Too many actions at once').length], [8, 4]);
  assert.ok(events().every((x, i) => x[0] === (i % 2 ? 'k.ku' : 'k.kd')));
  host.stopAll();
  console.log('plugin-input: ok');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
