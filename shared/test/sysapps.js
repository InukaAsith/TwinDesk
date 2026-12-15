// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone apps › Preinstalled apps (shared/plugins/phone-apps/sysapps.js): the phone's preinstalled apps through adb: listed with their state; Remove and
// Restore run the right command for a package name only; what the phone needs can't be removed.
// Run: node shared/test/sysapps.js
'use strict';

const assert = require('assert');
const { SysApps, parseLists } = require('../plugins/phone-apps/sysapps.js');

assert.deepStrictEqual(parseLists(
  'package:com.a.gone\npackage:com.b.off\npackage:com.c.on\npackage:android\nnot a line\n',
  'package:com.b.off\npackage:com.c.on\npackage:android\n',
  'package:com.b.off\n',
), [
  { pkg: 'android', state: 'on', keep: true },
  { pkg: 'com.a.gone', state: 'removed', keep: false },
  { pkg: 'com.b.off', state: 'off', keep: false },
  { pkg: 'com.c.on', state: 'on', keep: false },
]);

(async () => {
  const ran = [];
  const adb = { run: async (args) => { ran.push(args); const cmd = args[3]; return { code: 0, out: /uninstall/.test(cmd) ? 'Success\n' : /install-existing/.test(cmd) ? 'Package com.x.y installed for user: 0\n' : 'package:com.x.y\n', err: '' }; } };
  let serial = 'SER1';
  const s = new SysApps({ adb: () => adb, serial: () => serial });
  assert.deepStrictEqual(await s.list(), { ok: true, apps: [{ pkg: 'com.x.y', state: 'off', keep: false }] });
  assert.deepStrictEqual(await s.remove('com.x.y'), { ok: true });
  assert.deepStrictEqual(ran.pop(), ['-s', 'SER1', 'shell', 'pm uninstall -k --user 0 com.x.y']);
  assert.deepStrictEqual(await s.restore('com.x.y'), { ok: true });
  assert.deepStrictEqual(ran.pop(), ['-s', 'SER1', 'shell', 'cmd package install-existing --user 0 com.x.y']);
  const before = ran.length;
  assert.strictEqual((await s.remove('com.x.y; reboot')).ok, false, 'a package name only');
  assert.strictEqual((await s.remove('com.android.systemui')).ok, false, 'the phone needs it');
  assert.strictEqual((await s.remove('com.twindesk.android')).ok, false);
  assert.strictEqual(ran.length, before, 'nothing ran');
  serial = null;
  assert.match((await s.list()).error, /wireless debugging/);
  console.log('sysapps: ok');
})().catch((e) => { console.error(e); process.exit(1); });
