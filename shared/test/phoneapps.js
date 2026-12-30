// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phoneapps.js and shared/phoneusers.js: the phone's users read from made-up pm and dumpsys
// output, every adb argument list, what can't be changed (what the phone uses now, the switch off,
// not asked again), and an app opened for the right user. No phone: a fake adb records the calls.
// Run: node shared/test/phoneapps.js
'use strict';
const assert = require('assert');
const Users = require('../phoneusers.js');
const { PhoneApps, forBridge, argsFor, parsePackage, parseSize, parseRoles } = require('../phoneapps.js');
const { kept } = require('../sysapps.js');
const { startApp } = require('../appstart.js');

// ---- keys
assert.deepStrictEqual(Users.parseKey('com.whatsapp'), { pkg: 'com.whatsapp', user: 0 }, 'an older pin is user 0');
assert.deepStrictEqual(Users.parseKey('com.whatsapp@999'), { pkg: 'com.whatsapp', user: 999 });
for (const bad of ['', 'com', 'com.a@', 'com.a@x', 'com.a@1;reboot', 'com.a b', '../x', null, 7]) assert.strictEqual(Users.parseKey(bad), null, String(bad));
assert.strictEqual(Users.keyOf('com.a.b', 0), 'com.a.b');
assert.strictEqual(Users.keyOf('com.a.b', 10), 'com.a.b@10');

// ---- users
const PIXEL = 'Users:\n\tUserInfo{0:Owner:4c13} running\n\tUserInfo{10:Work profile:1030} running\n\tUserInfo{11:Private space:1090}\n\tUserInfo{12:Guest:404}\n\tUserInfo{13:Anna:400} running\n';
const PIXEL_DUMP = `Users:
  UserInfo{0:null:4c13} serialNo=0 isPrimary=true
    Type: android.os.usertype.full.SYSTEM
    State: RUNNING_UNLOCKED
  UserInfo{10:Work profile:1030} serialNo=10
    Type: android.os.usertype.profile.MANAGED
    State: RUNNING_UNLOCKED
  UserInfo{11:Private space:1090} serialNo=11
    Type: android.os.usertype.profile.PRIVATE
    State: -1
  UserInfo{12:Guest:404} serialNo=12
    Type: android.os.usertype.full.GUEST
    State: -1
  UserInfo{13:Anna:400} serialNo=13
    Type: android.os.usertype.full.SECONDARY
    State: RUNNING_UNLOCKED
`;
assert.deepStrictEqual(Users.parseUsers(PIXEL, PIXEL_DUMP), [
  { id: 10, name: 'Work profile', kind: 'work', state: '' },
  { id: 11, name: 'Private space', kind: 'private', state: 'paused' },
], 'another person and a guest are left out');
assert.deepStrictEqual(Users.parseUsers('Users:\n UserInfo{0:Mi:c13} running\n UserInfo{999:XSpace:800010} running\n'), [{ id: 999, name: 'XSpace', kind: 'clone', state: '' }], 'Xiaomi');
assert.deepStrictEqual(Users.parseUsers(' UserInfo{95:DUAL_APP:20000030} running\n UserInfo{150:Secure Folder:10000030} running\n', '  UserInfo{150:Secure Folder:10000030} serialNo=150\n    Type: android.os.usertype.profile.MANAGED\n    State: RUNNING_LOCKED\n'), [
  { id: 95, name: 'DUAL_APP', kind: 'clone', state: '' }, { id: 150, name: 'Secure Folder', kind: 'secure', state: 'locked' }], 'Samsung');
assert.strictEqual(Users.parseUsers(' UserInfo{10:Work:10b0} running')[0].state, 'paused', 'quiet mode');
assert.deepStrictEqual(Users.parseUsers('', ''), []);
assert.deepStrictEqual(Users.parseActivities('2 activities found:\n  Activity #0:\n    priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true\n    com.whatsapp/.Main\n  Activity #1:\n    com.whatsapp/com.whatsapp.Other\n    com.b.c/.X\n'), ['com.whatsapp/.Main', 'com.b.c/.X']);

// ---- names, icons and what the phone sends
const png = 'data:image/png;base64,AAAA';
const phone = { apps: [{ id: 'com.whatsapp', name: 'WhatsApp', icon: png }], users: [], profiles: Users.cleanProfiles([{ user: 10, quiet: true, apps: [{ id: 'com.corp.mail', name: 'Mail', icon: png }, { id: 'bad id', name: 'x' }] }, { user: 0, apps: [] }, 'x']) };
assert.deepStrictEqual(phone.profiles, [{ user: 10, quiet: true, apps: [{ id: 'com.corp.mail', name: 'Mail', icon: png }] }]);
assert.strictEqual(Users.find(phone, 'com.whatsapp').name, 'WhatsApp');
assert.strictEqual(Users.find(phone, 'com.whatsapp@999').name, 'WhatsApp (Clone)');
assert.strictEqual(Users.find(phone, 'com.whatsapp@999').icon, png);
assert.strictEqual(Users.find(phone, 'com.corp.mail@10').name, 'Mail (Work)');
assert.strictEqual(Users.find(phone, 'com.gone.app@10'), null);

// ---- adb arguments
assert.deepStrictEqual(argsFor('stop', 'com.a.b', 0), ['am', 'force-stop', '--user', '0', 'com.a.b']);
assert.deepStrictEqual(argsFor('clear', 'com.a.b', 10), ['pm', 'clear', '--user', '10', 'com.a.b']);
assert.deepStrictEqual(argsFor('off', 'com.a.b', 0), ['pm', 'disable-user', '--user', '0', 'com.a.b']);
assert.deepStrictEqual(argsFor('on', 'com.a.b', 0), ['pm', 'enable', '--user', '0', 'com.a.b']);
assert.deepStrictEqual(argsFor('uninstall', 'com.a.b', 999), ['pm', 'uninstall', '--user', '999', 'com.a.b']);
assert.deepStrictEqual(argsFor('uninstall', 'com.a.b', 0, true), ['pm', 'uninstall', '-k', '--user', '0', 'com.a.b']);
assert.deepStrictEqual(argsFor('appInfo', 'com.a.b', 10), ['am', 'start', '--user', '10', '-a', 'android.settings.APPLICATION_DETAILS_SETTINGS', '-d', 'package:com.a.b']);

// ---- dumpsys package, diskstats
const PKG_DUMP = (pkg, flags, enabled = 0) => `Packages:
  Package [${pkg}] (1a2b3c):
    userId=10234
    versionCode=241 minSdk=21 targetSdk=34
    versionName=2.24.1
    flags=[ ${flags}HAS_CODE ALLOW_CLEAR_USER_DATA ]
    User 0: ceDataInode=1 installed=true hidden=false suspended=false stopped=true notLaunched=false enabled=${enabled} instant=false virtual=false
    User 10: ceDataInode=0 installed=false hidden=false stopped=true enabled=0
Hidden system packages:
  Package [${pkg}] (9f):
    versionName=1.0
    User 0: ceDataInode=1 installed=true stopped=false enabled=0
`;
assert.deepStrictEqual(parsePackage(PKG_DUMP('com.a.b', 'SYSTEM ', 3), 'com.a.b'), { version: '2.24.1', system: true, state: 'off', stopped: true });
assert.strictEqual(parsePackage(PKG_DUMP('com.a.b', ''), 'com.a.b').state, 'on');
assert.strictEqual(parsePackage(PKG_DUMP('com.a.b', ''), 'com.a.b', 10).state, 'removed');
assert.strictEqual(parsePackage('Unable to find package: com.a.b', 'com.a.b'), null);
assert.deepStrictEqual(parseSize('App Size: 5\nPackage Names: ["com.x","com.a.b"]\nApp Sizes: [1,200]\nApp Data Sizes: [1,30]\nCache Sizes: [1,4]\n', 'com.a.b'), { app: 200, data: 34 });
assert.strictEqual(parseSize('garbage', 'com.a.b'), null);

// ---- what's protected
for (const p of ['android', 'com.android.systemui', 'com.android.settings', 'com.android.phone', 'com.google.android.permissioncontroller', 'com.google.android.packageinstaller', 'com.samsung.android.packageinstaller',
  'com.google.android.webview', 'com.google.android.gms', 'com.google.android.gsf', 'com.twindesk.android', 'com.twindesk.android.full']) assert.ok(kept(p), p);
assert.ok(!kept('com.whatsapp'));
const ROLES = { home: 'priority=0\ncom.miui.home/.launcher.Launcher\n', homes: '', keyboard: 'com.touchtype.swiftkey/com.touchtype.KeyboardService\n', sms: ['com.google.android.apps.messaging\n', null], dialer: ['null\n', 'com.google.android.dialer\n'], webview: '  Current WebView package (name, version): (com.android.chrome, 120.0)\n' };
assert.deepStrictEqual([...parseRoles(ROLES)].sort(), ['com.android.chrome', 'com.google.android.apps.messaging', 'com.google.android.dialer', 'com.miui.home', 'com.touchtype.swiftkey']);
assert.deepStrictEqual([...parseRoles({ ...ROLES, home: 'android/com.android.internal.app.ResolverActivity', homes: 'com.h.one/.A\ncom.h.two/.B' })].slice(0, 2), ['com.h.one', 'com.h.two'], 'no home app picked: every one of them');
assert.strictEqual(parseRoles({ ...ROLES, home: null, homes: null }), null, 'no answer: nothing may be changed');
assert.strictEqual(parseRoles({ ...ROLES, keyboard: 'null' }), null);
assert.ok(parseRoles({ ...ROLES, keyboard: 'null' }, 10), 'a profile may have no keyboard of its own');
assert.strictEqual(parseRoles({ ...ROLES, sms: [null, null], dialer: [null, null] }), null);

(async () => {
  // A phone made of answers. calls: every argument list.
  const calls = [];
  const changes = () => calls.filter((c) => /force-stop|clear|disable-user|enable|uninstall|install-existing/.test(c.join(' ')));
  let silent = false;
  const adb = {
    run: async (args) => {
      assert.deepStrictEqual(args.slice(0, 3), ['-s', 'SER', 'shell']);
      calls.push(args.slice(3));
      const c = args.slice(3).join(' ');
      const ok = (out) => ({ code: 0, out, err: '' });
      if (silent) return { code: 1, out: '', err: 'error: device offline' };
      if (c === 'pm list users') return ok(PIXEL.replace('11:Private space:1090}', '95:DUAL_APP:20000030} running'));
      if (c === 'dumpsys user') return ok('');
      if (/query-activities.*--user 10.*LAUNCHER/.test(c)) return ok('com.corp.mail/.Main\ncom.twindesk.android/.Main\n');
      if (/query-activities.*--user 95.*LAUNCHER/.test(c)) return ok('com.whatsapp/.Main\ncom.sec.gallery/.Main\n');
      if (c === 'pm list packages -3 --user 95') return ok('package:com.whatsapp\n');
      if (/resolve-activity.*HOME/.test(c)) return ok('com.miui.home/.L\n');
      if (/default_input_method/.test(c)) return ok('com.kb.board/.Svc\n');
      if (/sms_default/.test(c)) return ok('com.sms.app\n');
      if (/dialer_default/.test(c)) return ok('com.dial.app\n');
      if (/^cmd role/.test(c)) return { code: 255, out: '', err: 'Unknown command: get-role-holders' };
      if (/^dumpsys package/.test(c)) return ok(PKG_DUMP(c.split(' ').pop(), /came\.with/.test(c) ? 'SYSTEM ' : ''));
      if (/^pm disable-user/.test(c)) return ok('Package com.a.b new state: disabled-user\n');
      if (/^pm enable/.test(c)) return ok('Package com.a.b new state: enabled\n');
      if (/uninstall|clear/.test(c)) return ok(/com\.boss/.test(c) ? 'Failure [DELETE_FAILED_DEVICE_POLICY_MANAGER]\n' : 'Success\n');
      if (/install-existing/.test(c)) return ok('Package com.came.with installed for user: 0\n');
      return ok('');
    },
  };
  let settings = { manageApps: [] };
  const pins = [];
  const bridge = { server: { current: { deviceId: 'D1' } }, state: 'ready', serial: 'SER', adb, phone: { ...phone, users: [] } };
  const pa = forBridge({ bridge: () => bridge, views: () => ({ pin: (...a) => pins.push(a) }), settings: () => settings, save: (p) => { settings = { ...settings, ...p }; } });
  assert.ok(pa instanceof PhoneApps);

  // The other users' apps: cloned ones only from a clone space, TwinDesk itself left out.
  const u = await pa.act({ a: 'users', dev: 'D1' });
  assert.deepStrictEqual(u.apps, [{ id: 'com.corp.mail@10', user: 10, kind: 'work', name: 'Mail', icon: png }, { id: 'com.whatsapp@95', user: 95, kind: 'clone', name: 'WhatsApp', icon: png }]);

  // Asked once for each connection: opening the page again runs nothing. A phone with one user costs one call.
  const after = calls.length;
  await pa.act({ a: 'users' });
  assert.strictEqual(calls.length, after);
  assert.strictEqual(after, 5, 'two users, their apps, and what was cloned');
  await pa.act({ a: 'users', fresh: true });
  assert.strictEqual(calls.length, after * 2, 'Check again');
  {
    const ran = [], told = [];
    const ph = Object.assign(new (require('events').EventEmitter)(), { apps: [], profiles: [], users: [], info: { caps: ['profiles'] } });
    let list = 'UserInfo{0:Me:c13} running';
    const cur = { deviceId: 'D9' };
    const b = { server: { current: cur, sendToClient: (m) => { told.push(m); ph.profiles = [{ user: 10, quiet: false, apps: [{ id: 'com.corp.mail', name: 'Mail', icon: png }] }]; setImmediate(() => ph.emit('profiles')); } }, state: 'ready', serial: 'S', phone: ph,
      adb: { run: async (a) => { ran.push(a.slice(3).join(' ')); return { code: 0, err: '', out: /list users/.test(a.join(' ')) ? list : /query/.test(a.join(' ')) ? 'com.corp.mail/.M' : '' }; } } };
    const one = forBridge({ bridge: () => b, views: () => null, settings: () => ({}), save() {} });
    assert.deepStrictEqual((await one.act({ a: 'users' })).users, []);
    assert.deepStrictEqual(ran, ['pm list users']);
    assert.strictEqual(told.length, 0, 'and nothing of the phone’s app');
    list += '\nUserInfo{10:Work profile:1030} running';
    b.server.current = { deviceId: 'D9' }; // it connected again
    const u2 = await one.act({ a: 'users' });
    assert.deepStrictEqual(u2.apps.map((x) => [x.id, x.name]), [['com.corp.mail@10', 'Mail']]);
    assert.strictEqual(told.length, 1, 'the icons are asked for once, only when one is missing');
    const n0 = ran.length;
    await one.act({ a: 'info', id: 'com.x.y' });
    await one.act({ a: 'info', id: 'com.x.z' });
    assert.deepStrictEqual(ran.slice(n0), ['dumpsys package com.x.y', 'dumpsys diskstats', 'dumpsys package com.x.z'].sort((x, y) => ran.indexOf(x) - ran.indexOf(y)), 'the sizes once');
  }

  // Off until switched on for this phone.
  const off = await pa.act({ a: 'stop', id: 'com.a.b' });
  assert.ok(!off.ok && off.needsSwitch);
  assert.strictEqual(changes().length, 0);
  assert.strictEqual((await pa.act({ a: 'info', id: 'com.a.b' })).manage, false);
  await pa.act({ a: 'manage', on: true });
  assert.deepStrictEqual(settings.manageApps, ['D1']);

  assert.ok((await pa.act({ a: 'stop', id: 'com.a.b' })).ok);
  assert.deepStrictEqual(changes().pop(), ['am', 'force-stop', '--user', '0', 'com.a.b']);
  const n = changes().length;
  assert.strictEqual((await pa.act({ a: 'clear', id: 'com.a.b' })).ok, false, 'not without being asked again');
  for (const p of ['com.miui.home', 'com.kb.board', 'com.sms.app', 'com.dial.app', 'com.android.systemui', 'com.google.android.gms', 'com.twindesk.android']) {
    for (const a of ['stop', 'clear', 'off', 'uninstall', 'remove']) assert.strictEqual((await pa.act({ a, id: p, sure: true })).ok, false, `${a} ${p}`);
    assert.strictEqual((await pa.act({ a: 'info', id: p })).keep, 'needed');
  }
  assert.strictEqual((await pa.act({ a: 'clear', id: 'com.a.b; reboot', sure: true })).ok, false);
  assert.strictEqual((await pa.act({ a: 'clear', id: 'com.a.b', sure: true, dev: 'D2' })).ok, false, 'the page was about another phone');
  assert.strictEqual((await pa.act({ a: 'uninstall', id: 'com.came.with', sure: true })).ok, false, 'a preinstalled one goes with Remove');
  assert.strictEqual(changes().length, n, 'none of those ran anything');

  assert.ok((await pa.act({ a: 'clear', id: 'com.a.b@95', sure: true })).ok);
  assert.deepStrictEqual(changes().pop(), ['pm', 'clear', '--user', '95', 'com.a.b']);
  assert.ok((await pa.act({ a: 'off', id: 'com.a.b', sure: true })).ok);
  assert.ok((await pa.act({ a: 'on', id: 'com.a.b' })).ok);
  assert.ok((await pa.act({ a: 'uninstall', id: 'com.a.b', sure: true, keepData: true })).ok);
  assert.deepStrictEqual(changes().pop(), ['pm', 'uninstall', '-k', '--user', '0', 'com.a.b']);
  assert.match((await pa.act({ a: 'uninstall', id: 'com.boss.app', sure: true })).error, /device admin/);
  assert.ok((await pa.act({ a: 'remove', id: 'com.came.with', sure: true })).ok);
  assert.deepStrictEqual(changes().pop(), ['pm uninstall -k --user 0 com.came.with']);
  assert.ok((await pa.act({ a: 'restore', id: 'com.came.with' })).ok);
  await pa.act({ a: 'pin', id: 'com.whatsapp@95', name: 'WhatsApp (Clone)' });
  assert.deepStrictEqual(pins, [['com.whatsapp@95', 'WhatsApp (Clone)']]);
  silent = true;
  const m = changes().length;
  assert.match((await pa.act({ a: 'off', id: 'com.a.b', sure: true })).error, /didn’t say which apps/);
  assert.strictEqual(changes().length, m, 'the phone said nothing: nothing changed');
  bridge.state = 'connecting';
  assert.match((await pa.act({ a: 'list' })).error, /wireless debugging/);

  // ---- opened for the right user, never user 0's in its place
  const open = async (answers, app = 'com.whatsapp@95', maker = 'samsung') => {
    const cmds = [], said = [];
    let scrcpy = null;
    await startApp({ log: ['New display: 1x1/1 (id=9)'], startApp: (x) => { scrcpy = x; } }, {
      adb: { shell: async (_s, c) => { if (!c.startsWith('dumpsys ')) cmds.push(c); return { out: '', err: '', ...answers(c) }; } }, serial: 'x', maker, app, fail: (x) => said.push(x),
    });
    assert.strictEqual(scrcpy, null, 'scrcpy opens user 0’s');
    return { cmds, said };
  };
  const good = (c) => (/^am get/.test(c) ? { out: 'RUNNING_UNLOCKED' } : /resolve/.test(c) ? { out: 'com.whatsapp/.Main' } : { out: 'Starting: Intent' });
  let r = await open(good);
  assert.deepStrictEqual(r.cmds, ['am get-started-user-state 95', 'cmd package resolve-activity --brief --user 95 -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.whatsapp', 'am start --user 95 --display 9 -n com.whatsapp/.Main']);
  assert.deepStrictEqual(r.said, []);
  r = await open(good, 'com.whatsapp@999', 'Xiaomi');
  assert.strictEqual(r.cmds.pop(), 'am start --user 999 --display 9 --windowingMode 1 -n com.whatsapp/.Main');
  r = await open(() => ({ out: 'User is not started: 10' }), 'com.corp.mail@10');
  assert.match(r.said[0], /paused or locked/);
  assert.strictEqual(r.cmds.length, 1);
  r = await open((c) => (/^am get/.test(c) ? { out: 'RUNNING_UNLOCKED' } : { err: 'java.lang.SecurityException: Shell does not have permission to access user 150' }), 'com.a.b@150');
  assert.match(r.said[0], /doesn’t let a computer/);
  console.log('phoneapps: ok');
})().catch((e) => { console.error(e); process.exit(1); });
