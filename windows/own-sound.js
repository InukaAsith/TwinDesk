// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › the mixer › This device: this PC's sound on more of its own speakers at once (wired, Bluetooth,
// HDMI…), each with its own volume and delay (to play in step with the others). settings.audio.ownOuts =
// [{id, vol, delay}]: speakers by the windows' device ids (the settings window lists them), never the
// system's default one (it plays the sound itself).
//
// No loops: the copies come only from the helper's capture (syscapture.js), which leaves TwinDesk's own
// process tree out, so what we play is never captured again (or sent to another computer). Where the helper
// can't capture (Windows before build 20348, where only Chromium's loopback is left, which hears everything)
// nothing plays: view().unsupported says why. Nothing runs while no speaker is ticked.
'use strict';

const { BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const syscap = require('./syscapture');

const NAME = 'own-speakers';
const MAX = 8;

const clean = (v) => (Array.isArray(v) ? v : []).filter((o) => o && typeof o.id === 'string' && o.id && o.id !== 'default').slice(0, MAX)
  .map((o) => ({ id: o.id.slice(0, 200), vol: Math.max(0, Math.min(1, Number(o.vol) || 0)), delay: Math.max(0, Math.min(1000, Math.round(Number(o.delay) || 0))) }));

class OwnSound {
  // settings(): the app's settings; save(); onChange()
  constructor({ settings, save = () => {}, onChange = () => {} }) {
    Object.assign(this, { settings, save, onChange });
    this.win = null;
    this.ready = false;
    this.capturing = false;
    this.unsupported = '';
    this.defId = '';
    ipcMain.on('sound-ready', (e) => {
      if (!this.win || e.sender !== this.win.webContents) return;
      this.ready = true;
      this._tell();
    });
  }

  // The speakers picked, only while This device is on Choose devices (System default: Windows plays it, nothing here).
  outs() {
    const a = (this.settings() || {}).audio || {};
    return a.ownMode === 'custom' ? clean(a.ownOuts) : [];
  }

  // System default or Choose devices.
  mode(m) {
    const s = this.settings();
    s.audio = { ...(s.audio || {}), ownMode: m === 'custom' ? 'custom' : 'system' };
    this.save();
    this.apply();
  }

  // The mixer: this PC's extra speakers (and each one's volume and delay).
  set(outs) {
    const s = this.settings();
    s.audio = { ...(s.audio || {}), ownOuts: clean(outs).filter((o) => o.id !== this.defId) };
    this.save();
    this.apply();
  }

  async apply() {
    const want = this.outs().length > 0;
    if (!want) return this._stop();
    if (!this.win || this.win.isDestroyed()) this._create();
    if (!this.capturing) {
      const ok = await syscap.acquire(NAME, this.win.webContents);
      if (!this.outs().length) { if (ok) syscap.release(NAME); return; } // unticked meanwhile
      this.capturing = ok;
      this.unsupported = ok ? '' : 'Needs Windows 10 build 20348 or later: TwinDesk would hear its own copies and echo';
      if (!ok) { this._stop(true); this.onChange(); return; }
    }
    this._tell();
    this.onChange();
  }

  _tell() {
    if (this.win && this.ready) this.win.webContents.send('sound', { t: 'own-outs', outs: this.outs() });
  }

  _create() {
    this.ready = false;
    this.win = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload-sound.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    });
    this.win.loadFile(path.join(__dirname, 'own-sound.html'));
    this.win.on('closed', () => { this.win = null; this.ready = false; if (this.capturing) { this.capturing = false; syscap.release(NAME); } });
  }

  _stop(keepWhy) {
    if (this.capturing) { this.capturing = false; syscap.release(NAME); }
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
    this.ready = false;
    if (!keepWhy) this.unsupported = '';
  }

  // The default output's id as the settings window sees it: never given a copy (it plays the sound itself).
  setDefault(id) {
    this.defId = typeof id === 'string' ? id : '';
    if (this.outs().some((o) => o.id === this.defId)) this.set(this.outs());
  }

  view() {
    const a = (this.settings() || {}).audio || {};
    return { mode: a.ownMode === 'custom' ? 'custom' : 'system', outs: clean(a.ownOuts), playing: this.capturing, unsupported: this.unsupported };
  }
}

module.exports = { OwnSound, clean };
