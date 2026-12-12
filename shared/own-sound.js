// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › the mixer › This device: this computer's sound on more of its own speakers at once (wired,
// Bluetooth, HDMI…), each with its own volume and delay (to play in step with the others), Windows and the
// Mac. settings.audio.ownMode: 'system' (the system's default output plays it, nothing here: as always, and
// as older TwinDesks expect) or 'custom' (also ownOuts [{id, vol, delay}], speakers by the windows' device
// ids as the settings window lists them, never the default one: it plays the sound itself).
//
// No loops: the copies come only from a capture that leaves TwinDesk's own processes out (Windows: the
// helper's process loopback, windows/syscapture.js; the Mac: the helper's ScreenCaptureKit capture without
// our apps, mac/audiohub.js), so what we play is never captured again or sent to another computer. Where
// that capture can't run, nothing plays and view().unsupported says why. Nothing runs while none is ticked.
//
//   new OwnSound({ settings(), save(), onChange(), capture: {acquire(name, wc) → Promise<bool>, release(name), source?},
//                  dir: the folder with own-sound.html and pcm-worklet.js, unsupported: why when it can't })
// capture.source: Linux, the capture device's label (linux/loopback.js's TwinDesk-Sound, which TwinDesk's own
// streams never reach), opened in the window instead of PCM frames from the main process.
'use strict';

const { BrowserWindow, ipcMain } = require('electron');
const path = require('path');

const NAME = 'own-speakers';
const MAX = 8;

const clean = (v) => (Array.isArray(v) ? v : []).filter((o) => o && typeof o.id === 'string' && o.id && o.id !== 'default').slice(0, MAX)
  .map((o) => ({ id: o.id.slice(0, 200), vol: Math.max(0, Math.min(1, Number(o.vol) || 0)), delay: Math.max(0, Math.min(1000, Math.round(Number(o.delay) || 0))) }));

class OwnSound {
  constructor({ settings, save = () => {}, onChange = () => {}, capture, dir, unsupported = 'This computer can’t capture its sound without TwinDesk’s own, so it would echo' }) {
    Object.assign(this, { settings, save, onChange, capture, dir, why: unsupported });
    this.win = null;
    this.ready = false;
    this.capturing = false;
    this.unsupported = '';
    this.defId = '';
    ipcMain.on('own-sound-ready', (e) => {
      if (!this.win || e.sender !== this.win.webContents) return;
      this.ready = true;
      this._tell();
    });
  }

  // The speakers picked, only while This device is on Choose devices.
  outs() {
    if (this.switchedOff) return []; // the Audio plugin off (setOff, shared/feature-off.js): nothing plays
    const a = (this.settings() || {}).audio || {};
    return a.ownMode === 'custom' ? clean(a.ownOuts).filter((o) => o.id !== this.defId) : [];
  }

  // System default or Choose devices.
  mode(m) {
    const s = this.settings();
    s.audio = { ...(s.audio || {}), ownMode: m === 'custom' ? 'custom' : 'system' };
    this.save();
    this.apply();
  }

  // The speakers picked, each one's volume and delay.
  set(outs) {
    const s = this.settings();
    s.audio = { ...(s.audio || {}), ownOuts: clean(outs).filter((o) => o.id !== this.defId) };
    this.save();
    this.apply();
  }

  // The default output's id as the settings window sees it: never given a copy.
  setDefault(id) {
    const next = typeof id === 'string' ? id : '';
    if (next === this.defId) return;
    this.defId = next;
    this.apply();
  }

  async apply() {
    if (!this.outs().length) { this._stop(); this.onChange(); return; }
    if (!this.win || this.win.isDestroyed()) this._create();
    if (!this.capturing) {
      const ok = await this.capture.acquire(NAME, this.win.webContents);
      if (!this.outs().length || !this.win) { if (ok) this.capture.release(NAME); return; } // unticked meanwhile
      this.capturing = !!ok;
      this.unsupported = ok ? '' : this.why;
      if (!ok) { this._stop(true); this.onChange(); return; }
    }
    this._tell();
    this.onChange();
  }

  _tell() {
    if (this.win && this.ready) this.win.webContents.send('own-sound', { outs: this.outs(), ...(this.capture.source ? { source: this.capture.source } : {}) });
  }

  _create() {
    this.ready = false;
    this.win = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload-own-sound.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    });
    this.win.loadFile(path.join(this.dir, 'own-sound.html'));
    this.win.on('closed', () => { this.win = null; this.ready = false; if (this.capturing) { this.capturing = false; this.capture.release(NAME); } });
  }

  _stop(keepWhy) {
    if (this.capturing) { this.capturing = false; this.capture.release(NAME); }
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
    this.ready = false;
    if (!keepWhy) this.unsupported = '';
  }

  view() {
    const a = (this.settings() || {}).audio || {};
    return { mode: a.ownMode === 'custom' ? 'custom' : 'system', outs: clean(a.ownOuts), playing: this.capturing, unsupported: this.unsupported };
  }
}

require('./feature-off.js').withOffSwitch(OwnSound, 'apply'); // the Audio plugin's switch

module.exports = { OwnSound, clean };
