// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows 11's first-level right-click menu: "TwinDesk" › Send to <device> (one per paired device,
// phones too) and the classic menu's entries (explorer.js), which Windows 11
// otherwise puts under Show more options. Windows shows
// only a packaged app's IExplorerCommand there, so the menu is windows-helper/shellmenu's DLL in a
// sparse package of its own, for this PC's architecture, registered for this user (pointing at where
// TwinDesk is; the installer trusts its certificate, the calls' one). The DLL reads what to start,
// its labels (in this app's language) and the devices from HKCU\Software\TwinDesk\ShellMenu, which
// this writes (only when they change). Windows 10, the Store's MSIX (which would declare its own) and
// the portable build keep the classic menu only. So does a Windows 11 with its old full menu brought
// back (CLASSIC_KEY, as tweak tools set it): that menu would list both, the classic one and ours (#451),
// so ours is taken away there, and comes back when the old menu goes. Show more options lists both the
// same way, so there is only ever one: the classic entry is taken away once the package is there, and put
// back whenever it isn't (onClassic). What the menu has: settings.app.menu (shared/menuitems.js).
'use strict';

const { app } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launcher, STORE } = require('./storepkg');
const Portable = require('./portable');
const MenuItems = require('../shared/menuitems.js');

const ROOT = path.join(__dirname, '..'); // the package's external location, as the calls' (callaudio.js)
const BIN = path.join(ROOT, 'windows-helper', 'bin');
const PKG = 'TwinDesk.Shell';
const PKG_VERSION = '1.0.0.0'; // as windows-helper/shellmenu/AppxManifest.xml
const KEY = 'HKCU\\Software\\TwinDesk\\ShellMenu';
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x64';
const CLASSIC_KEY = 'HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32'; // Windows 10's menu on 11

// Whether Windows 11's old full right-click menu is brought back for this user.
const classicMenu = () => new Promise((resolve) => execFile('reg.exe', ['query', CLASSIC_KEY], { windowsHide: true }, (e) => resolve(!e)));

// Windows 11 is 10.0.22000 and later.
const win11 = () => process.platform === 'win32' && Number(String(os.release()).split('.')[2] || 0) >= 22000;

class ShellMenu {
  // t(text, vars): the app's translation. markFile: where the last registration is noted (version, place).
  // items() → what the menu has (MenuItems.clean). onClassic(on): whether the classic menu is the one to show.
  constructor({ t, markFile, items, onClassic }) {
    this.t = t || ((s) => s);
    this.items = items || (() => MenuItems.clean());
    this.onClassic = onClassic || (() => {});
    this.peers = null; // as devices() got them last
    this.markFile = markFile;
    this.msix = path.join(BIN, `twindesk-shell-${ARCH}.msix`);
    this.on = win11() && !STORE && !Portable.ON && fs.existsSync(this.msix) && fs.existsSync(path.join(BIN, `twindesk-shell-${ARCH}.dll`));
    this.written = {}; // value name -> what was written this run
  }

  // At start: the values the DLL reads, then the package (again only when its version or place changed).
  start() {
    if (!this.on) return this.onClassic(true);
    this.labels();
    const pre = app.isPackaged ? '' : ` "${path.resolve(process.argv[1] || app.getAppPath())}"`; // a dev copy: electron.exe <app folder>
    this._set('Command', 'REG_SZ', `"${launcher()}"${pre}`);
    this._set('Icon', 'REG_SZ', `${process.execPath},0`);
    let mark = {};
    try { mark = JSON.parse(fs.readFileSync(this.markFile, 'utf8')); } catch {}
    return classicMenu().then((classic) => {
      if (classic) { // the old full menu: the classic entry (explorer.js) is enough
        this.onClassic(true);
        if (mark.classic) return; // taken away already
        console.log('[shellmenu] Windows’ old full menu is on: only the classic TwinDesk entry');
        return this._package({ Remove: true }).then((r) => { // marked only when it's gone: else the next start tries again (#457)
          if (r.ok) this._mark({ classic: true }); // back (registered again) when the old menu goes
          else console.log(`[shellmenu] package: ${r.error || 'not removed'}`);
        });
      }
      return this._register(mark);
    });
  }

  _register(mark) {
    const force = mark.root !== ROOT || mark.arch !== ARCH; // moved, or another architecture's: registered again
    return this._package({ Force: force }).then((r) => {
      if (r.ok) this._mark({ version: PKG_VERSION, root: ROOT, arch: ARCH });
      else console.log(`[shellmenu] package: ${r.error || 'not added'}`);
      this.onClassic(!r.ok); // one entry: this one, or the classic one when it couldn't be added
    });
  }

  // calls-register.ps1 for the package (added, or taken away with Remove): its last line, {ok} or {error}.
  _package(args) {
    return require('./ps').script('calls-register', { Name: PKG, Version: PKG_VERSION, Msix: this.msix, Root: ROOT, ...args }, 90000)
      .then((out) => { try { return JSON.parse(String(out).trim().split('\n').pop()) || {}; } catch { return {}; } })
      .catch((e) => ({ error: e.message }));
  }

  _mark(m) { try { fs.writeFileSync(this.markFile, JSON.stringify(m)); } catch {} }

  // The labels in the app's language (again when it changes).
  labels() {
    if (!this.on) return;
    this._set('Title', 'REG_SZ', 'TwinDesk');
    this._set('SendLabel', 'REG_SZ', this.t('Send to {name}', { name: '{name}' }));
    this._set('ShareLabel', 'REG_SZ', this.t('Share folder'));
    this._set('ImportLabel', 'REG_SZ', this.t('Import from phone'));
    this._set('CaptureLabel', 'REG_SZ', this.t('Capture from phone'));
    this.apply();
  }

  // What the menu has (again when a switch in General changes it).
  apply() {
    if (!this.on) return;
    this._set('Items', 'REG_SZ', MenuItems.names(this.items()).filter((k) => ['import', 'capture', 'share'].includes(k)).join(' '));
    if (this.peers) this.devices(this.peers.list);
  }

  // The paired devices, as sendto.js gets them: a name (one-to-one) or [{id, name}] (Multi-device).
  devices(peers) {
    if (!this.on) return;
    this.peers = { list: peers };
    const has = MenuItems.names(this.items());
    const list = (!has.includes('send') ? [] : Array.isArray(peers) ? peers : peers ? [{ id: '', name: peers }] : [])
      .map((p) => ({ id: String(p.id || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64), name: String(p.name || '').replace(/[\x00-\x1f\\]/g, ' ').trim().slice(0, 80) }))
      .filter((p) => p.name)
      .slice(0, 10);
    // And Share by QR code, paired or not (the DLL titles the device "qr" by its name; sendto.js takes it).
    if (has.includes('qr')) list.push({ id: 'qr', name: this.t('Share by QR code') });
    if (list.length) this._set('Devices', 'REG_MULTI_SZ', list.map((p) => `${p.id}\t${p.name}`).join('\\0'));
    else this._del('Devices'); // none: reg add takes no empty list
  }

  // written notes a value only once reg.exe took it: a write that failed is forgotten, so
  // the next sync (the devices are pushed with every state change) writes it again instead
  // of the menu staying stale for the whole run. A newer value written since is kept.
  _set(name, type, data) {
    if (this.written[name] === data) return;
    this.written[name] = data;
    execFile('reg.exe', ['add', KEY, '/v', name, '/t', type, '/d', data, '/f'], { windowsHide: true }, (e) => {
      if (!e) return;
      if (this.written[name] === data) delete this.written[name];
      console.log(`[shellmenu] ${name}: ${e.message}`);
    });
  }

  _del(name) {
    if (this.written[name] === null) return;
    this.written[name] = null;
    execFile('reg.exe', ['delete', KEY, '/v', name, '/f'], { windowsHide: true }, (e) => {
      if (e && this.written[name] === null) delete this.written[name];
    });
  }
}

module.exports = { ShellMenu, win11 };
