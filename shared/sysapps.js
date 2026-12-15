// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's preinstalled apps, through wireless debugging (Connection › the phone's wireless debugging
// card, shared/ui-adb.js): every one that came with the phone, by package name, whether it's on, off or
// removed; Remove takes one away for this phone's user (pm uninstall -k --user 0: its data stays, the
// phone's own copy stays, a factory reset brings it back) and Restore brings it back (cmd package
// install-existing). Android itself, its settings, phone and system UI and TwinDesk can't be removed here.
//   const s = new SysApps({ adb: () => adb, serial: () => serial | null })
//   await s.list() → {ok, apps: [{pkg, state: 'on'|'off'|'removed'}], error}
//   await s.remove(pkg) / s.restore(pkg) → {ok, error}
'use strict';

const PKG = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/; // also keeps anything else out of the shell
const KEEP = new Set([
  'android', 'com.android.systemui', 'com.android.settings', 'com.android.phone', 'com.android.shell',
  'com.android.providers.settings', 'com.android.packageinstaller', 'com.google.android.packageinstaller',
  'com.android.permissioncontroller', 'com.google.android.permissioncontroller', 'com.android.server.telecom',
  'com.twindesk.android', 'com.twindesk.android.full',
]);

const pkgsOf = (out) => new Set(String(out || '').split('\n').map((l) => l.trim().replace(/^package:/, '')).filter((p) => /^[A-Za-z][A-Za-z0-9_.]*$/.test(p))); // "android" too

// The three listings → the apps, removed ones included, in name order.
function parseLists(all, installed, disabled) {
  const ins = pkgsOf(installed), dis = pkgsOf(disabled);
  return [...pkgsOf(all)].sort().map((pkg) => ({
    pkg,
    state: !ins.has(pkg) ? 'removed' : dis.has(pkg) ? 'off' : 'on',
    keep: KEEP.has(pkg),
  }));
}

class SysApps {
  constructor({ adb, serial }) {
    this.adb = adb;
    this.serial = serial;
  }

  async _sh(cmd, timeout = 20000) {
    const adb = this.adb(), serial = this.serial();
    if (!adb || !serial) return { code: -1, out: '', err: 'Turn on wireless debugging for the phone first' };
    return adb.run(['-s', serial, 'shell', cmd], { timeout });
  }

  async list() {
    const [all, ins, dis] = await Promise.all([
      this._sh('pm list packages -s -u --user 0'),
      this._sh('pm list packages -s --user 0'),
      this._sh('pm list packages -s -d --user 0'),
    ]);
    if (all.code !== 0) return { ok: false, apps: [], error: (all.err || all.out).trim().split('\n').pop() || 'The phone didn’t answer' };
    return { ok: true, apps: parseLists(all.out, ins.out, dis.out) };
  }

  async remove(pkg) {
    if (!PKG.test(String(pkg || ''))) return { ok: false, error: 'Not a package name' };
    if (KEEP.has(pkg)) return { ok: false, error: 'The phone needs this one' };
    const r = await this._sh(`pm uninstall -k --user 0 ${pkg}`);
    return /Success/.test(r.out) ? { ok: true } : { ok: false, error: (r.out || r.err).trim().split('\n').pop() || 'Not removed' };
  }

  async restore(pkg) {
    if (!PKG.test(String(pkg || ''))) return { ok: false, error: 'Not a package name' };
    const r = await this._sh(`cmd package install-existing --user 0 ${pkg}`);
    return /installed for user/i.test(r.out) ? { ok: true } : { ok: false, error: (r.out || r.err).trim().split('\n').pop() || 'Not restored' };
  }
}

module.exports = { SysApps, parseLists, PKG, KEEP };
