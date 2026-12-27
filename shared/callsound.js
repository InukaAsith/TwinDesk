// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A call's sound here over TwinDesk's own connection, without Bluetooth: the phone line's, or a call or
// voice chat's in one app. A helper on the phone (native/call-sound, started over wireless debugging or the
// cable, as phone apps are) takes the call's sound there; a hidden window here (callsound.html) plays it
// and gives it this computer's microphone. Android 13 or later. Whether the phone line can be reached is up
// to the phone's maker; a phone that can't says so, and the sound stays on it.
// Made by phonehub.js with the first call it's needed for. Between calls there is no window, no process
// on the phone, no timer and no connection.
//
// opts: adb (adb.js), serial() → the connected phone's or null, askMic?() → Promise<bool> (macOS).
// view: {state: 'off'|'starting'|'on'|'failed', app (the app's package; '' for the phone line), error}
// Events: 'change'.
'use strict';

const path = require('path');
const net = require('net');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

const JAR = 'twindesk-callsound.jar';
const REMOTE = `/data/local/tmp/${JAR}`;
const START_MS = 20000;
const PACKAGE = /^[A-Za-z][\w]*(\.[\w]+)+$/;

// What the helper answers (its codes), as said here.
const WHY = {
  old: 'Needs Android 13 or later',
  phone: 'This phone keeps the sound of its calls to itself',
  nocall: 'The phone has no call now',
  nochat: 'The app isn’t in a call now',
  sound: 'The phone stopped giving the call’s sound',
  mic: 'The phone stopped taking this computer’s microphone',
  adb: 'Needs wireless debugging or a USB cable (Connection)',
  micOff: 'Allow TwinDesk to use the microphone',
  noMic: 'This computer’s microphone couldn’t be used',
  failed: 'The call’s sound couldn’t be brought here',
};

function jarPath(adb) {
  return [adb && adb.server && path.join(path.dirname(adb.server), JAR), path.join(__dirname, '..', process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux', 'vendor', JAR),
    path.join(__dirname, '..', 'mac', 'vendor', JAR)].find((p) => p && fs.existsSync(p)) || null;
}

class CallSound extends EventEmitter {
  constructor({ adb, serial, askMic, makeWindow, log = (s) => console.log(`[callsound] ${s}`) }) {
    super();
    Object.assign(this, { adb, serial, askMic: askMic || null, makeWindow: makeWindow || openWindow, log });
    this.view = { state: 'off', app: '', error: '' };
    this.run = null; // what goes on now: {serial, proc, socket, port, win}; another start or a stop replaces it
    this.muted = false;
    this.pushed = ''; // the phone the helper is on
  }

  // Whether there's a way to the phone at all (the phone itself may still say no).
  get can() { return !!(this.adb && this.adb.available !== false && this.serial()); }

  _set(state, app, error = '') {
    this.view = { state, app, error };
    this.emit('change');
  }

  // The call's sound here (app: an app's package, '' the phone line's). Resolves to whether it came.
  async start(app = '') {
    if (app && !PACKAGE.test(app)) return false;
    if (this.run && this.view.app === app && ['starting', 'on'].includes(this.view.state)) return true;
    this._drop();
    const run = this.run = { app };
    this._set('starting', app);
    try {
      await this._start(run);
      if (this.run !== run) return false;
      this._set('on', app);
      return true;
    } catch (e) {
      if (this.run !== run) return false; // stopped meanwhile
      this._fail(run, e.code2 || 'failed', e.message);
      return false;
    }
  }

  _fail(run, code, detail) {
    if (this.run !== run) return;
    this.log(`${run.app || 'phone line'}: ${code} ${detail || ''}`);
    this._drop();
    if (code === 'closed' || code === 'left') this._set('off', '');
    else this._set('failed', run.app, WHY[code] || WHY.failed);
  }

  // The sound goes back to the phone (its helper ends with the connection).
  stop() {
    if (!this.run && this.view.state === 'off') return;
    this._drop();
    this.muted = false;
    this._set('off', '');
  }

  mute(on) {
    this.muted = !!on;
    if (this.run && this.run.win) this.run.win.send({ mute: this.muted });
  }

  _drop() {
    const r = this.run;
    this.run = null;
    if (!r) return;
    if (r.halt) r.halt();
    if (r.win) r.win.close();
    if (r.socket) r.socket.destroy();
    if (r.proc) { try { r.proc.stdin.end(); } catch (_) { /* gone */ } }
    // It gives the phone its volume back first; one that hangs is ended.
    if (r.proc) { const p = r.proc; const t = setTimeout(() => { try { p.kill(); } catch (_) { /* gone */ } }, 4000); if (t.unref) t.unref(); p.once('exit', () => clearTimeout(t)); }
    if (r.port) Promise.resolve(this.adb.unforward(r.serial, r.port)).catch(() => {});
  }

  async _push(serial) {
    const local = jarPath(this.adb);
    if (!local) throw fail('failed', `${JAR} is missing`);
    if (this.pushed === serial) return;
    const r = await this.adb.push(serial, local, REMOTE);
    if (r.code !== 0) throw fail('adb', (r.err || r.out || '').trim());
    this.pushed = serial;
  }

  // `adb shell` with stdin (adb.js's spawnShell has none).
  _spawn(serial, args) {
    const p = spawn(this.adb.bin, ['-s', serial, 'shell', `CLASSPATH=${REMOTE} app_process / com.twindesk.callsound.CallSound ${args}`], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    if (this.adb.use) this.adb.use.child(serial, p); // ADB stays while it runs (shared/adbrest.js)
    p.on('error', () => {});
    p.stdin.on('error', () => {});
    return p;
  }

  async _start(run) {
    const live = () => { if (this.run !== run) throw fail('closed', 'stopped'); };
    const serial = this.can && this.serial();
    if (!serial) throw fail('adb', 'no wireless debugging');
    run.serial = serial;
    if (this.askMic && !(await this.askMic())) throw fail('micOff', '');
    live();
    await this._push(serial);
    live();
    // The microphone first: a computer without one leaves the call where it is.
    run.win = this.makeWindow({
      sound: (pcm) => { if (run.socket && run.on && run.socket.writableLength < 16000) run.socket.write(pcm); }, // half a second behind: dropped, not queued
      failed: (e) => this._fail(run, 'noMic', e),
    });
    if (this.muted) run.win.send({ mute: true });
    await Promise.race([run.win.ready, new Promise((_, no) => { run.halt = () => no(fail('closed', 'stopped')); })]);
    live();
    const name = `twindesk_call_${crypto.randomBytes(6).toString('hex')}`;
    const key = crypto.randomBytes(32);
    const p = run.proc = this._spawn(serial, run.app ? `app ${name} ${run.app}` : `call ${name}`);
    p.stdin.write(key.toString('hex') + '\n'); // then held open: closed, the helper ends
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fail('failed', 'the phone didn’t answer')), START_MS);
      const no = (e) => { clearTimeout(timer); reject(e); this._fail(run, e.code2, e.message); };
      lines(p.stdout, async (l) => {
        const [kind, code = '', ...rest] = l.split(' ');
        if (kind === 'LISTEN') {
          try {
            const port = await this.adb.forward(serial, name);
            if (this.run !== run) { Promise.resolve(this.adb.unforward(serial, port)).catch(() => {}); return; }
            run.port = port;
            const s = run.socket = net.connect({ host: '127.0.0.1', port });
            s.setNoDelay(true);
            s.on('error', () => {});
            s.once('connect', () => s.write(key));
            s.on('data', (d) => run.win && run.win.send({ pcm: d }));
          } catch (e) { no(fail('adb', e.message)); }
        } else if (kind === 'OK') {
          this.log(`${run.app || 'phone line'} here (${l.slice(3)})`);
          run.on = true;
          clearTimeout(timer);
          resolve();
        } else if (kind === 'ERR' || kind === 'END') no(fail(code, rest.join(' ')));
        else if (kind === 'NOTE') this.log(l);
      });
      let err = '';
      p.stderr.on('data', (d) => { err = (err + d).slice(-400); });
      p.on('exit', () => no(fail('failed', err.trim() || 'the helper stopped')));
    });
  }

  // The apps in a call or voice chat on the phone now: [{pkg, name}]. Asked once, by a click.
  async chats() {
    const serial = this.can && this.serial();
    if (!serial) throw fail('adb', WHY.adb);
    await this._push(serial);
    const p = this._spawn(serial, 'chats');
    const out = [];
    return new Promise((resolve, reject) => {
      const no = (code, text) => { clearTimeout(timer); reject(Object.assign(fail(code, WHY[code] || WHY.failed), { detail: text })); };
      const timer = setTimeout(() => { p.kill(); no('failed'); }, 10000);
      lines(p.stdout, (l) => {
        const [kind, a = '', ...rest] = l.split(' ');
        if (kind === 'CHAT' && PACKAGE.test(a) && out.length < 16) out.push({ pkg: a, name: rest.join(' ').slice(0, 60) || a });
        else if (kind === 'DONE') { clearTimeout(timer); resolve(out); }
        else if (kind === 'ERR') no(a, rest.join(' '));
      });
      p.on('exit', () => no('failed'));
    });
  }
}

const fail = (code2, message) => Object.assign(new Error(message || code2), { code2 });

function lines(stream, fn) {
  let rest = '';
  stream.on('data', (d) => {
    const parts = (rest + d).split(/\r?\n/);
    rest = parts.pop().slice(-2000);
    for (const l of parts) if (l.trim()) fn(l.trim());
  });
}

// The hidden window with the speakers and the microphone, there while a call's sound is here.
function openWindow({ sound, failed }) {
  const { BrowserWindow, ipcMain } = require('electron');
  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload-callsound.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  const ours = (e) => !win.isDestroyed() && e.sender === win.webContents;
  let open;
  const ready = new Promise((r) => { open = r; });
  const onSound = (e, pcm) => { if (ours(e) && pcm && pcm.byteLength <= 8192) sound(Buffer.from(pcm)); };
  const onState = (e, s) => { if (!ours(e) || !s) return; if (s.error) failed(String(s.error).slice(0, 200)); else open(); };
  ipcMain.on('callsound:mic', onSound);
  ipcMain.on('callsound:state', onState);
  win.on('closed', () => { ipcMain.removeListener('callsound:mic', onSound); ipcMain.removeListener('callsound:state', onState); });
  win.loadFile(path.join(__dirname, 'callsound.html')).catch((e) => failed(e.message));
  return {
    ready,
    send: (m) => { if (!win.isDestroyed()) win.webContents.send('callsound', m); },
    close: () => { if (!win.isDestroyed()) win.destroy(); },
  };
}

module.exports = { CallSound, WHY };
