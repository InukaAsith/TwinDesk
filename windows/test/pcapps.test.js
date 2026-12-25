'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const P = require('../../shared/protocol');
let capture, launch;
const load = Module._load;
Module._load = function(id, ...args) {
  if (id === 'electron') return { desktopCapturer: { getSources: () => capture() }, screen: { getPrimaryDisplay: () => ({ displayFrequency: 60 }) } };
  if (id === 'child_process') return { spawn: (...a) => launch(...a) };
  if (id === './pcscreen') return { fps: () => 60 };
  return load.call(this, id, ...args);
};
const PcApps = require('../pcapps');
Module._load = load;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(t) {
  const sent = [], started = [], stopped = [];
  capture = async () => [{ id: 'window:1:0' }];
  launch = () => { const child = Object.assign(new EventEmitter(), { unref() {} }); queueMicrotask(() => child.emit('spawn')); return child; };
  const link = Object.assign(new EventEmitter(), { status: { state: 'connected' }, send: m => sent.push(m) });
  const helper = Object.assign(new EventEmitter(), { send() {}, request: async () => ({ windows: [] }) });
  const sender = Object.assign(new EventEmitter(), { start: o => { started.push(o); return 'session'; }, stop: s => stopped.push(s) });
  const settings = { pcApps: { allow: true }, pcScreen: { mbps: 10, input: true }, keys: {} };
  const apps = new PcApps({ link, helper, sender, settings, inputAllowed: () => true, onChange() {} });
  apps.macAccepts = true; apps._apps = async () => [{ id: 'app', exe: '' }];
  t.after(() => apps.shutdown());
  return { apps, link, helper, settings, sent, started, stopped };
}
for (const action of ['policy', 'disconnect', 'disable', 'shutdown']) {
  test('pending capture cannot restart after ' + action, async t => {
    const f = fixture(t), wait = deferred(); capture = () => wait.promise;
    const sync = f.apps._sync([{ wid: 1 }]);
    if (action === 'policy') f.link.emit(P.T.PAPP_POLICY, { accept: false });
    if (action === 'disconnect') f.link.emit('closed');
    if (action === 'disable') { f.settings.pcApps.allow = false; f.apps.apply(); }
    if (action === 'shutdown') f.apps.shutdown();
    wait.resolve([{ id: 'window:1:0' }]); await sync; assert.equal(f.started.length, 0);
  });
}
test('overlapping window refreshes share one capture lookup and start only once', async t => {
  const f = fixture(t), first = deferred(); let calls = 0;
  capture = () => { calls++; return first.promise; };
  const old = f.apps._sync([{ wid: 1 }]), current = f.apps._sync([{ wid: 1 }]);
  first.resolve([{ id: 'window:1:0' }]); await Promise.all([old, current]);
  assert.equal(f.started.length, 1); assert.equal(calls, 1);
});

test('disconnect during app lookup prevents launch', async t => {
  const f = fixture(t), wait = deferred(); f.apps._apps = () => wait.promise;
  let calls = 0; launch = () => { calls++; throw new Error('must not launch'); };
  const pending = f.apps._launch('app'); f.link.emit('closed'); wait.resolve([{ id: 'app' }]); await pending;
  assert.equal(calls, 0); assert.equal(f.apps.launched.size, 0);
});
test('disable during window lookup prevents launch', async t => {
  const f = fixture(t), wait = deferred(); f.helper.request = () => wait.promise;
  let calls = 0; launch = () => { calls++; throw new Error('must not launch'); };
  const pending = f.apps._launch('app'); await Promise.resolve(); await Promise.resolve();
  f.settings.pcApps.allow = false; f.apps.apply(); wait.resolve({ windows: [] }); await pending;
  assert.equal(calls, 0);
});
test('duplicate launch requests open one app', async t => {
  const f = fixture(t); let calls = 0; const original = launch; launch = (...a) => { calls++; return original(...a); };
  await Promise.all([f.apps._launch('app'), f.apps._launch('app')]); assert.equal(calls, 1);
});
test('asynchronous spawn failure returns failure instead of crashing', async t => {
  const f = fixture(t); launch = () => { const child = new EventEmitter(); queueMicrotask(() => child.emit('error', new Error('missing explorer'))); return child; };
  await f.apps._launch('app'); assert.equal(f.apps.launched.size, 0);
  assert.equal(f.sent.at(-1).ok, false); assert.match(f.sent.at(-1).why, /missing explorer/);
});
test('catalogue completing after disconnect is not sent to another session', async t => {
  const f = fixture(t), wait = deferred(); f.apps._build = () => wait.promise;
  const pending = f.apps._list(); f.link.emit('closed'); wait.resolve([{ id: 'app' }]); await pending;
  assert.equal(f.sent.some(m => m.t === P.T.PAPPS_RESULT), false);
});

test('stopping window sharing releases held remote keys', async t => {
  const f = fixture(t); let releases = 0;
  f.helper.send = cmd => { if (cmd === 'releaseAll') releases++; };
  await f.apps._sync([{ wid: 1 }]); f.apps.input.held = true;
  f.link.emit(P.T.PAPP_POLICY, { accept: false });
  assert.equal(releases, 1); assert.equal(f.apps.streams.size, 0);
});

test('a capture lookup is released after failure so a later request can retry', async t => {
  const f = fixture(t); let calls = 0;
  capture = async () => { calls++; throw new Error('temporarily unavailable'); };
  await f.apps._sync([{ wid: 1 }]);
  await f.apps._sync([]); await f.apps._sync([{ wid: 2 }]);
  assert.equal(calls, 2);
});
test('many overlapping capture refreshes start only the latest requested windows', async t => {
  const f = fixture(t), wait = deferred(); let calls = 0;
  capture = () => { calls++; return wait.promise; };
  const pending = Array.from({length: 20}, (_, n) => f.apps._sync([{ wid: n + 1 }]));
  wait.resolve([{ id: 'window:20:0' }]); await Promise.all(pending);
  assert.equal(calls, 1); assert.equal(f.started.length, 1);
  assert.equal(f.started[0].sourceId, 'window:20:0');
});
test('opening a minimized app restores it instead of relaunching', async t => {
  const f = fixture(t);
  let launches = 0;
  const raised = [];
  launch = () => { launches++; throw new Error('must not relaunch minimized app'); };
  f.helper.send = (cmd, arg) => { if (cmd === 'winRaise') raised.push(arg.wid); };
  f.helper.request = async (cmd) => (cmd === 'deckMinWins'
    ? { windows: [{ wid: 42, pid: 100, ppid: 1, exe: 'c:\\app.exe', aumid: 'app' }] }
    : { windows: [] });
  await f.apps._launch('app');
  assert.equal(launches, 0);
  assert.deepEqual(raised, [42]);
  assert.equal(f.apps.launched.has('app'), true);
  assert.equal(f.sent.at(-1).ok, true);
});
test('an app hidden in Apps is neither listed nor opened, and the list follows', async t => {
  const f = fixture(t); f.apps._build = async () => [{ id: 'app', name: 'A', icon: '' }, { id: 'other', name: 'B', icon: '' }];
  f.settings.pcApps.hidden = ['app'];
  await f.apps._list(); assert.deepEqual(f.sent.at(-1).apps.map(a => a.id), ['other']);
  assert.equal((await f.apps.ownApps()).length, 2);
  let calls = 0; launch = () => { calls++; throw new Error('must not launch'); };
  await f.apps._launch('app'); assert.equal(calls, 0); assert.equal(f.sent.at(-1).ok, false);
  f.settings.pcApps.hidden = []; f.apps.apply(); await new Promise(r => setTimeout(r, 900));
  assert.deepEqual(f.sent.at(-1).apps.map(a => a.id), ['app', 'other']);
});

const computer = 'Microsoft.Windows.Computer';
const folder = { wid: 1, pid: 100, ppid: 50, exe: 'C:\\Windows\\EXPLORER.EXE', aumid: computer,
  x: 10, y: 10, w: 400, h: 300 };
const sibling = { ...folder, wid: 2, aumid: 'Microsoft.Windows.Explorer' };
const editor = { wid: 3, pid: 200, ppid: 100, exe: 'C:\\editor.exe', aumid: 'editor' };

async function openApp(t, id, before, minimized = [], exe = '') {
  const { apps, helper } = fixture(t);
  apps._apps = async () => [{ id, exe }];
  helper.request = async cmd => ({ windows: cmd === 'deckMinWins' ? minimized : before });
  apps._poll = () => {}; // drive each window-list refresh explicitly
  await apps._launch(id);
  return list => {
    apps._match(list);
    return apps.windows.map(w => w.wid);
  };
}

test('This PC never expands to other Explorer windows or applications started by the shell', async t => {
  const before = [sibling, editor, { ...editor, wid: 4, pid: 300, exe: 'other.exe' },
    { ...editor, wid: 5, pid: 400, ppid: 30 }];
  const refresh = await openApp(t, computer, before);
  const all = [folder, ...before];
  assert.deepEqual(refresh(all), [1]);
  assert.deepEqual(refresh(all), [1]);
  assert.deepEqual(refresh([{ ...folder, aumid: '' }, ...before]), [1]);
  assert.deepEqual(refresh([{ ...folder, pid: 110 }, ...before]), []);
  assert.deepEqual(refresh(before), []);
});

test('a shell launch can reuse a running folder process without learning another new application', async t => {
  const refresh = await openApp(t, computer, [sibling]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 2000 });
  assert.deepEqual(refresh([sibling, editor]), []);
  assert.deepEqual(refresh([sibling, editor, { ...folder, aumid: sibling.aumid }]), [1]);
});

test('restoring a minimized folder keeps its own dialogs and menus, excluding another folder’s', async t => {
  const refresh = await openApp(t, computer, [sibling, editor], [folder]);
  const menu = { ...folder, wid: 6, popup: true, owner: 1 };
  const all = [sibling, folder, editor, { ...menu, wid: 7, owner: 2 }, menu,
    { ...menu, wid: 8, popup: false }, { ...menu, wid: 9, owner: 0, x: 900 }];
  assert.deepEqual(refresh(all), [1, 8, 6]);
  assert.deepEqual(refresh(all), [1, 8, 6]);
});

test('an Explorer exe launch follows the new folder even with identical existing folders', async t => {
  const exe = folder.exe.toLowerCase();
  const refresh = await openApp(t, exe, [sibling], [], exe);
  assert.deepEqual(refresh([sibling]), []);
  assert.deepEqual(refresh([sibling, folder]), [1]);
  assert.deepEqual(refresh([folder, sibling, editor]), [1]);
});

test('ambiguous folders and a missing pre-launch snapshot do not select an arbitrary folder', async t => {
  const refresh = await openApp(t, computer, []);
  assert.deepEqual(refresh([folder, { ...folder, wid: 2 }]), []);
  assert.deepEqual(refresh([sibling, folder]), [1]);
  const restored = await openApp(t, computer, [], [sibling]);
  assert.deepEqual(restored([sibling]), []);
  assert.deepEqual(restored([sibling, folder]), [1]);
  const missing = await openApp(t, computer, undefined);
  assert.deepEqual(missing([folder]), []);
});

test('ownerless menus follow the topmost folder at the menu origin', async t => {
  const refresh = await openApp(t, computer, [sibling]);
  const menu = { ...folder, wid: 6, popup: true, owner: 0, x: 50, y: 50 };
  assert.deepEqual(refresh([menu, sibling, folder]), [1]);
  assert.deepEqual(refresh([menu, folder, sibling]), [1, 6]);
});

test('ReZume still follows all Explorer folders without taking its child apps', t => {
  const { apps } = fixture(t);
  apps.adopt(folder.exe);
  for (let i = 0; i < 2; i++) {
    apps._match([folder, sibling, editor]);
    assert.deepEqual(apps.windows.map(w => w.wid), [1, 2]);
  }
});

test('a regular app still includes its other windows and child processes', async t => {
  const refresh = await openApp(t, editor.aumid, [sibling]);
  const all = [sibling, editor, { ...editor, wid: 4, aumid: '' },
    { ...editor, wid: 5, pid: 300, ppid: editor.pid, aumid: '', exe: 'child.exe' }];
  assert.deepEqual(refresh(all), [3]);
  assert.deepEqual(refresh(all), [3, 4, 5]);
  assert.deepEqual(refresh([...all, { ...folder, ppid: editor.pid }]), [3, 4, 5]);
});
