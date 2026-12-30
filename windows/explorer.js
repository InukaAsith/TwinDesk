// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Explorer's right-click › TwinDesk (Show more options on Windows 11): one menu with
//   Send to phone        files and folders: the Send files flow, as Send to's shortcut (sendto.js)
//   Import from phone    a folder, or a folder's background: Phone Files opens, and what's saved
//                        from the phone goes into that folder (received.js redirectTo)
//   Capture from phone   the same: the phone's camera opens (cam.capture), every photo taken comes
//                        into that folder until the camera is closed there
//   Share folder         a folder, or a folder's background: TwinDesk opens Share <folder> with…, which
//                        devices get it (shared/folders-host.js; --td share is main.js's, not this file's)
// On Windows 11 the first-level menu has the same through TwinDesk's own IExplorerCommand
// (windows-helper/shellmenu, shellmenu.js), which Show more options lists too: this one is written only
// where that one isn't there, and taken away where it is, so there is one TwinDesk, never two. General ›
// Right-click menu says which entries it has (settings.app.menu, shared/menuitems.js).
// The keys are the user's own (HKCU\Software\Classes), written from one .reg file, and the
// uninstaller takes them away (installer.nsh). The commands start TwinDesk with --td <what> <path>;
// a running TwinDesk gets them through second-instance (main.js).
'use strict';

const { app } = require('electron');
const { execFile } = require('child_process');
const { launcher } = require('./storepkg');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { redirectTo, redirected } = require('../shared/received.js');
const MenuItems = require('../shared/menuitems.js');

const ARG = '--td';
const IMPORT_MS = 10 * 60000;
const CAPTURE_MS = 20 * 60000;
const MENU_ITEM = { '1send': 'send', '2import': 'import', '3capture': 'capture', '4share': 'share' }; // key -> shared/menuitems.js

let files = 0; // .reg files written this run, one each

class Explorer {
  // opts: phoneOn() → a phone is connected; send(msg) to it; on(type, fn) from it; goTab(tab);
  //   popup(kind, text, sub); onChange(); items() → what the menu has (MenuItems.clean)
  constructor(opts) {
    Object.assign(this, opts);
    this.on('cam.capture', (m) => {
      if (m && m.on === false && (redirected() || {}).why === 'capture') {
        redirectTo('', 0);
        this.onChange();
      }
    });
  }

  // The menu in the registry (again at every start: the app may have moved), or taken out of it
  // (on false: Windows 11's first-level menu has it).
  install(on = true) {
    if (process.env.TWINDESK_PREVIEW) return; // beside an installed TwinDesk, whose entries these are (native/shell/node/start.js)
    this.classic = on;
    const has = on ? MenuItems.names(this.items ? this.items() : MenuItems.clean()) : [];
    const exe = launcher(); // the Store's MSIX: its alias (storepkg.js); the icon is this exe's
    const pre = app.isPackaged ? '' : `"${path.resolve(process.argv[1] || app.getAppPath())}" `; // a dev copy: electron.exe <app folder>
    const esc = (t) => t.replace(/\\/g, '\\\\').replace(/"/g, '\\"'); // a .reg string's escapes
    const cmd = (args) => `"${esc(`"${exe}" ${pre}${args}`)}"`;
    const icon = `"${esc(process.execPath)},0"`;
    const key = (root, ...sub) => '[' + ['HKEY_CURRENT_USER', 'Software', 'Classes', root, 'shell', 'TwinDesk', ...sub].join('\\') + ']';
    // Each written whole: the old one goes first ([-key]), so an entry switched off isn't left there.
    const menu = (root, all) => [
      '[-' + key(root).slice(1), '',
      ...(all.some(([id]) => has.includes(MENU_ITEM[id])) ? [key(root), '"MUIVerb"="TwinDesk"', `"Icon"=${icon}`, '"SubCommands"=""', ''] : []),
      ...all.filter(([id]) => has.includes(MENU_ITEM[id])).flatMap(([id, label, args, ico]) => [
        key(root, 'shell', id), `"MUIVerb"="${label}"`, `"Icon"="${esc(ico)}"`, '',
        key(root, 'shell', id, 'command'), `@=${cmd(args)}`, '',
      ]),
    ];
    const send = ['1send', 'Send to phone', '--send-files "%1"', 'shell32.dll,-16761'];
    const imp = (v) => ['2import', 'Import from phone', `${ARG} import "${v}"`, 'shell32.dll,-16752'];
    const cap = (v) => ['3capture', 'Capture from phone', `${ARG} capture "${v}"`, 'imageres.dll,-5359'];
    const share = (v) => ['4share', 'Share folder', `${ARG} share "${v}"`, 'imageres.dll,-1023'];
    const reg = ['Windows Registry Editor Version 5.00', '',
      ...menu('*', [send]),
      ...menu('Directory', [send, imp('%1'), cap('%1'), share('%1')]),
      ...menu('Directory\\Background', [imp('%V'), cap('%V'), share('%V')]),
    ].join('\r\n');
    const file = path.join(os.tmpdir(), `twindesk-explorer-${process.pid}-${++files}.reg`);
    try {
      fs.writeFileSync(file, '﻿' + reg, 'utf16le');
    } catch (e) {
      return;
    }
    // One after the other: a switch right after another reads the file it wrote.
    this.writing = (this.writing || Promise.resolve()).then(() => new Promise((done) => execFile('reg.exe', ['import', file], { windowsHide: true }, (err) => {
      fs.unlink(file, () => {});
      done();
      if (err) console.log('[explorer] menu: ' + err.message);
    })));
  }

  // A switch in General changed what the menu has.
  apply() { if (this.classic) this.install(true); }

  // argv with --td <what> <folder>: true when it was ours. A running TwinDesk gets a second copy's argv
  // with the switches first, so <what> <folder> can come later than right after --td.
  handle(argv) {
    const list = argv || [];
    const i = list.indexOf(ARG);
    if (i < 0) return false;
    const j = list.findIndex((a, k) => k > i && (a === 'import' || a === 'capture' || a === 'share'));
    const what = j < 0 ? '' : list[j];
    if (what === 'share') return false; // Share folder: main.js (shared/foldermenu.js)
    const dir = String(j < 0 ? '' : list[j + 1] || '').replace(/"$/, '');
    if (!path.isAbsolute(dir)) return true;
    if (what === 'import') this.import(dir);
    else if (what === 'capture') this.capture(dir);
    return true;
  }

  import(dir) {
    redirectTo(dir, IMPORT_MS, 'import');
    this.goTab('pfiles');
    if (!this.phoneOn()) this.popup('phoneOff', 'Connect your phone', 'Then choose files in Phone Files');
    this.onChange();
  }

  capture(dir) {
    if (!this.phoneOn()) {
      this.goTab('connection');
      return this.popup('phoneOff', 'Connect your phone', 'Capture from phone needs it');
    }
    redirectTo(dir, CAPTURE_MS, 'capture');
    this.send({ t: 'cam.capture', on: true });
    this.popup('camera', 'Take photos on your phone', 'They come into ' + path.basename(dir));
    this.onChange();
  }

  cancel() {
    const r = redirected();
    if (r && r.why === 'capture' && this.phoneOn()) this.send({ t: 'cam.capture', on: false });
    redirectTo('', 0);
    this.onChange();
  }

  get view() {
    const r = redirected();
    return r ? { dir: r.dir, name: path.basename(r.dir) || r.dir, why: r.why, until: r.until } : null;
  }
}

module.exports = { Explorer, ARG };
