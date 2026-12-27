// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's call through the microphone and speaker picked on its Calls page (shared/ancscall.js): Windows
// plays a call only through its default ones, and not at all with a Bluetooth headset connected, so TwinDesk
// carries the sound itself, between those and the phone's call line. A hidden window, there only during a call.
//   new CallBridge(onChange) · start({phone, mic, out, muted}) · mute(on) · stop() · state, why
'use strict';

const path = require('path');

class CallBridge {
  constructor(onChange) { this.onChange = onChange; this.win = null; this.want = null; this.state = 'off'; this.why = ''; }

  start(o) {
    this.want = o;
    this._set('starting');
    if (this.win) { if (this.ready) this._tell({ do: 'start', ...o }); return; }
    const { BrowserWindow, ipcMain } = require('electron');
    this.ready = false;
    const win = this.win = new BrowserWindow({ show: false, width: 200, height: 100, skipTaskbar: true, webPreferences: {
      preload: path.join(__dirname, 'preload-callbridge.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required',
    } });
    const heard = (e, s) => {
      if (win.isDestroyed() || e.sender !== win.webContents || !s) return;
      if (s.state === 'ready') { this.ready = true; if (this.want) this._tell({ do: 'start', ...this.want }); return; }
      if (this.want && ['on', 'failed'].includes(s.state)) this._set(s.state, String(s.why || '').slice(0, 120), s);
    };
    ipcMain.on('callbridge-state', heard);
    win.on('closed', () => { ipcMain.removeListener('callbridge-state', heard); if (this.win === win) this.win = null; });
    win.loadFile(path.join(__dirname, 'callbridge.html'));
  }

  _tell(m) { if (this.win && !this.win.isDestroyed()) this.win.webContents.send('callbridge', m); }

  _set(state, why = '', s = {}) {
    this.state = state;
    this.why = why;
    if (state === 'on') console.log(`[calls] sound here: ${s.mic} and ${s.out}`);
    if (state === 'failed') console.log(`[calls] sound here failed: ${why}`);
    this.onChange();
  }

  mute(on) { if (this.want) this.want.muted = !!on; this._tell({ do: 'mute', on: !!on }); }

  stop() {
    this.want = null;
    this.state = 'off';
    this.why = '';
    const w = this.win;
    this.win = null;
    if (w && !w.isDestroyed()) w.destroy();
  }
}

module.exports = { CallBridge };
