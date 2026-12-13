// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shortcuts (shared/plugin-shortcuts.js, upstream #430): keys anywhere on the computer for the app's and the
// plugins' actions, with the device each goes to. The keys as written, the list with a stand-in for Electron's
// globalShortcut (defaults, another app's key, two actions on one key, set, clear, default, device), and a real
// host: a bundled plugin's default key held, one added by hand gets none until given, a key runs the plugin's op
// with {device, by}, a plugin turned off lets its keys go, what goes wrong is said. Run: node shared/test/plugin-shortcuts.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../plugin-model.js');
const { Shortcuts, accelerator } = require('../plugin-shortcuts.js');
const { PluginHost } = require('../plugin-host.js');

const tick = () => new Promise((r) => setTimeout(r, 10));

// A stand-in for Electron's globalShortcut: which keys are held, another app's taken ones, and pressing one.
function fakeKeys(taken = []) {
  const held = new Map();
  return {
    held,
    register(k, fn) { if (taken.includes(k) || held.has(k)) return false; held.set(k, fn); return true; },
    unregister(k) { held.delete(k); },
    press(k) { const fn = held.get(k); assert.ok(fn, `${k} is held`); fn(); },
  };
}

// ---- the keys as written ----

assert.strictEqual(accelerator('ctrl+alt+m'), 'Control+Alt+M');
assert.strictEqual(accelerator('Shift+Control+K'), 'Control+Shift+K', 'one order');
assert.strictEqual(accelerator('Alt+Super+1'), 'Alt+Super+1');
assert.strictEqual(accelerator('Option+Cmd+Space'), 'Command+Alt+Space');
assert.strictEqual(accelerator('F9'), 'F9', 'an F key alone');
assert.strictEqual(accelerator('Control+;'), 'Control+;');
assert.strictEqual(accelerator('Control++'), 'Control+Plus');
assert.strictEqual(accelerator('Control+Return'), 'Control+Enter');
for (const bad of ['M', 'Shift+M', 'Control+Alt', 'Control+Control+M', 'Hyper+M', 'Control+Alt+MM', '', 'Control+<', 'x'.repeat(70)]) {
  assert.strictEqual(accelerator(bad), null, JSON.stringify(bad));
}

// ---- the manifest ----

{
  const ok = M.manifest({ id: 'abc', name: 'X', version: '1.0.0', shortcuts: [{ op: 'go', label: 'Go there', keys: 'Control+Alt+G', device: true }, { op: 'now', label: 'Now', keys: '<bad>' }] });
  assert.ok(ok.ok, ok.why);
  assert.deepStrictEqual(ok.m.shortcuts, [{ op: 'go', label: 'Go there', keys: 'Control+Alt+G', device: true }, { op: 'now', label: 'Now', keys: '', device: false }], 'bad keys: none');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', shortcuts: [{ op: 'go' }] }).ok, false, 'a label');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', shortcuts: [{ op: 'go', label: 'A' }, { op: 'go', label: 'B' }] }).ok, false, 'two with one op');
  assert.strictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0', shortcuts: [{ op: '9x', label: 'A' }] }).ok, false, 'an op');
  assert.deepStrictEqual(M.manifest({ id: 'abc', name: 'X', version: '1.0.0' }).m.shortcuts, [], 'none: an empty list');
}

// ---- the list ----

{
  const gs = fakeKeys(['Control+Alt+T']); // another app holds Control+Alt+T
  let chosen = {};
  let ran = [];
  const s = new Shortcuts({ gs, chosen: () => chosen, save: (m) => { chosen = m; }, log: () => {} });
  s.app({ key: 'app/sendwin', label: 'Send window', keys: 'Control+Alt+M', run: () => ran.push('sendwin') });
  assert.strictEqual(gs.held.size, 0, 'the app’s, not active yet: not held');
  s.setActive('app/sendwin', true);
  assert.ok(gs.held.has('Control+Alt+M'), 'active: its default key held');
  s.plugins([
    { key: 'drop/send', label: 'Send what’s copied', source: 'drop', sourceName: 'Drop', keys: 'Control+Alt+D', device: true, trusted: true, run: (d) => ran.push('drop:' + d) },
    { key: 'mine/go', label: 'Go', source: 'mine', sourceName: 'Mine', keys: 'Control+Alt+G', device: false, trusted: false, run: () => ran.push('mine') },
    { key: 'term/t', label: 'Terminal', source: 'term', sourceName: 'Term', keys: 'Control+Alt+T', device: false, trusted: true, run: () => {} },
  ]);
  assert.ok(gs.held.has('Control+Alt+D'), 'a bundled plugin’s default held');
  assert.ok(!gs.held.has('Control+Alt+G'), 'a plugin added by hand: no key until given one');
  assert.match(s.errorOf('term/t'), /Control\+Alt\+T is taken by another app/);
  const v = s.view([{ id: 'phone', name: 'Pixel' }]);
  assert.deepStrictEqual(v.map((a) => [a.key, a.keys, a.default, a.custom, a.device]), [
    ['app/sendwin', 'Control+Alt+M', 'Control+Alt+M', false, false],
    ['drop/send', 'Control+Alt+D', 'Control+Alt+D', false, true],
    ['mine/go', '', '', false, false],
    ['term/t', 'Control+Alt+T', 'Control+Alt+T', false, false],
  ]);

  gs.press('Control+Alt+D');
  assert.deepStrictEqual(ran, ['drop:'], 'no device picked: the plugin decides (every device)');
  assert.deepStrictEqual(s.set('drop/send', { device: 'phone' }), { ok: true, error: '' });
  gs.press('Control+Alt+D');
  assert.strictEqual(ran.pop(), 'drop:phone', 'the device picked');
  assert.strictEqual(s.view([{ id: 'phone', name: 'Pixel' }]).find((a) => a.key === 'drop/send').deviceName, 'Pixel');

  // Given keys: held; the old ones let go; the person's kept (saved).
  assert.strictEqual(s.set('mine/go', { keys: 'ctrl+shift+g' }).ok, true);
  assert.ok(gs.held.has('Control+Shift+G'));
  gs.press('Control+Shift+G');
  assert.strictEqual(ran.pop(), 'mine');
  assert.deepStrictEqual(chosen['mine/go'], { keys: 'Control+Shift+G' });
  assert.strictEqual(s.set('app/sendwin', { keys: 'Alt+Super+S' }).ok, true);
  assert.ok(!gs.held.has('Control+Alt+M') && gs.held.has('Alt+Super+S'), 'changed: the old key let go');
  assert.strictEqual(s.view().find((a) => a.key === 'app/sendwin').custom, true);
  // Two actions, one key: the second says whose it is.
  s.set('drop/send', { keys: 'Alt+Super+S' });
  assert.match(s.errorOf('drop/send'), /already Send window/);
  assert.ok(!gs.held.has('Control+Alt+D'));
  // None, and back to the default.
  s.set('drop/send', { keys: '' });
  assert.strictEqual(s.view().find((a) => a.key === 'drop/send').keys, '');
  s.set('drop/send', { keys: null });
  assert.ok(gs.held.has('Control+Alt+D'), 'Default: its own again');
  assert.strictEqual(chosen['drop/send'].keys, undefined);
  // Refused: keys without a modifier, an unknown action, a bad device.
  assert.strictEqual(s.set('mine/go', { keys: 'G' }).ok, false);
  assert.strictEqual(s.set('nope/x', { keys: 'Control+X' }).ok, false);
  assert.strictEqual(s.set('drop/send', { device: 7 }).ok, false);
  // The app's action off (Move windows off): its key let go; a plugin's list without one: its keys too.
  s.setActive('app/sendwin', false);
  assert.ok(!gs.held.has('Alt+Super+S'));
  s.plugins([]);
  assert.strictEqual(gs.held.size, 0, 'nothing held');
  s.setActive('app/sendwin', true);
  s.stop();
  assert.strictEqual(gs.held.size, 0, 'quitting: everything let go');
}

// An app action that can't run says why (ReZume's Send with nothing open), through say().
{
  const gs = fakeKeys();
  const said = [];
  const s = new Shortcuts({ gs, chosen: () => ({ 'app/rezume-send': { keys: 'Control+Alt+R' } }), log: () => {}, say: (title, text) => said.push([title, text]) });
  s.app({ key: 'app/rezume-send', label: 'Send what’s open here (ReZume)', keys: '', run: async () => ({ ok: false, why: 'Nothing open here to send' }) });
  s.setActive('app/rezume-send', true);
  assert.ok(gs.held.has('Control+Alt+R'), 'the person’s key, no default');
  gs.press('Control+Alt+R');
  setImmediate(() => assert.deepStrictEqual(said, [['Send what’s open here (ReZume)', 'Nothing open here to send']]));
}

// ---- in the host ----

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-shortcuts-'));
  const write = (dir, m, main) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify(m));
    fs.writeFileSync(path.join(dir, 'main.js'), main);
  };
  write(path.join(tmp, 'bundled', 'sender'), { id: 'sender', name: 'Sender', version: '1.0.0', default: true, shortcuts: [{ op: 'send', label: 'Send it', keys: 'Control+Alt+S', device: true }, { op: 'fail', label: 'Fail', keys: 'Control+Alt+F' }] },
    "exports.activate = (ctx) => { ctx.handle('send', (a) => { global.__sent = a; return { ok: true }; }); ctx.handle('fail', () => ({ ok: false, why: 'Nothing copied to send' })); };");
  write(path.join(tmp, 'user', 'mine'), { id: 'mine', name: 'Mine', version: '1.0.0', shortcuts: [{ op: 'go', label: 'Go', keys: 'Control+Alt+G' }] },
    "exports.activate = (ctx) => { ctx.handle('go', () => { global.__went = (global.__went || 0) + 1; }); };");
  const gs = fakeKeys();
  const notes = [];
  const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(tmp, 'bundled'), userDir: path.join(tmp, 'user'), dataDir: tmp,
    services: { globalShortcut: gs, notify: (title, body) => notes.push([title, body]) }, push: () => {}, log: () => {} });
  h.start();
  await tick();
  assert.ok(gs.held.has('Control+Alt+S') && gs.held.has('Control+Alt+F'), 'a bundled plugin’s defaults held');
  let v = h.view().shortcuts;
  assert.deepStrictEqual(v.list.map((a) => a.key).sort(), ['sender/fail', 'sender/send'], 'one added by hand is off: not listed');

  gs.press('Control+Alt+S');
  await tick();
  assert.deepStrictEqual(global.__sent, { device: '', by: 'shortcut' }, 'its op, with no device picked');
  assert.deepStrictEqual((await h.act({ do: 'shortcut', key: 'sender/send', device: 'dev-1' })).ok, true);
  gs.press('Control+Alt+S');
  await tick();
  assert.strictEqual(global.__sent.device, 'dev-1', 'the device picked');
  gs.press('Control+Alt+F');
  await tick();
  assert.deepStrictEqual(notes.pop(), ['Sender', 'Nothing copied to send'], 'what went wrong is said');

  // One added by hand: on, listed, no key until given.
  await h.act({ do: 'enable', id: 'mine', on: true });
  await tick();
  v = h.view().shortcuts;
  const go = v.list.find((a) => a.key === 'mine/go');
  assert.ok(go && go.keys === '' && go.default === '', 'its own default isn’t taken');
  assert.ok(!gs.held.has('Control+Alt+G'));
  await h.act({ do: 'shortcut', key: 'mine/go', keys: 'Control+Alt+G' });
  gs.press('Control+Alt+G');
  await tick();
  assert.strictEqual(global.__went, 1);

  // Kept: a new host on the same folder reads the person's choices.
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'plugins.json'), 'utf8')).shortcuts;
  assert.deepStrictEqual(saved, { 'sender/send': { device: 'dev-1' }, 'mine/go': { keys: 'Control+Alt+G' } });

  // Off: its keys let go (and nothing of its code held by the list).
  await h.act({ do: 'enable', id: 'sender', on: false });
  await tick();
  assert.ok(!gs.held.has('Control+Alt+S') && !gs.held.has('Control+Alt+F'), 'off: its keys let go');
  assert.ok(gs.held.has('Control+Alt+G'));
  h.stopAll();
  assert.ok(!gs.held.has('Control+Alt+G'), 'all stopped: none held');

  // The bundled ones that have shortcuts: Ping (no key).
  const ping = M.manifest(JSON.parse(fs.readFileSync(path.join(__dirname, '../plugins/ping/twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.deepStrictEqual(ping.m.shortcuts, [{ op: 'now', label: 'Ping every device', keys: '', device: false }]);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-shortcuts: ok');
})().catch((e) => { console.error(e); process.exit(1); });
