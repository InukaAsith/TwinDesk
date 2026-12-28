// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The clipboard Linux's clipboard sharing reads and writes. On a Wayland desktop with the
// data-control protocol (Hyprland, Sway and other wlroots ones, KDE Plasma) Electron's clipboard
// neither sees other apps' copies nor reaches them, focused or not (#97): there it's wl-clipboard
// (wl-paste / wl-copy), with the same calls as Electron's before 44 (readText, writeText,
// availableFormats, readBuffer, readImage, writeImage), each returning a Promise. GNOME has no
// data-control (wl-clipboard would flash a window to get focus), X11 needs none: Electron's there.
'use strict';

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const MAX = 16 * 1024 * 1024;

function onPath(name) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    try { fs.accessSync(path.join(dir, name), fs.constants.X_OK); return true; } catch (_) { /* not here */ }
  }
  return false;
}

// wl-clipboard is used: Wayland, not GNOME, and wl-paste and wl-copy installed.
function wanted(env = process.env, has = onPath) {
  return !!env.WAYLAND_DISPLAY && !/gnome/i.test(String(env.XDG_CURRENT_DESKTOP || '')) && has('wl-paste') && has('wl-copy');
}

// args → stdout as a Buffer; an empty clipboard (wl-paste exits 1 with "Nothing is copied") is empty.
function paste(args, run = execFile) {
  return new Promise((resolve) => {
    run('wl-paste', args, { encoding: 'buffer', maxBuffer: MAX, timeout: 2000 }, (err, out) => resolve(err ? Buffer.alloc(0) : out));
  });
}

function copy(type, data, start = spawn) {
  return new Promise((resolve) => {
    const p = start('wl-copy', ['--type', type], { stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('error', (e) => { console.error('[clip] wl-copy:', e.message); resolve(false); });
    p.on('spawn', () => resolve(true)); // wl-copy stays in the background, serving the copy
    p.stdin.on('error', () => {});
    p.stdin.end(data);
  });
}

// opts.run / opts.start: execFile / spawn (tests); opts.nativeImage: Electron's.
function wlClipboard(opts = {}) {
  const run = opts.run || execFile;
  const start = opts.start || spawn;
  const nativeImage = () => opts.nativeImage || require('electron').nativeImage;
  return {
    wayland: true,
    async readText() { return (await paste(['--no-newline', '--type', 'text'], run)).toString('utf8'); },
    writeText(text) { return copy('text/plain;charset=utf-8', String(text), start); },
    async availableFormats() {
      return (await paste(['--list-types'], run)).toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    },
    async readBuffer(type) {
      if (!(await this.availableFormats()).includes(type)) return Buffer.alloc(0);
      return paste(['--type', type], run);
    },
    async readImage() {
      const types = await this.availableFormats();
      if (!types.includes('image/png')) return nativeImage().createEmpty();
      return nativeImage().createFromBuffer(await paste(['--type', 'image/png'], run));
    },
    writeImage(img) { return copy('image/png', img.toPNG(), start); },
  };
}

// KDE Plasma keeps data-control for its own privileged apps, so wl-clipboard can't use it there, and
// Electron's clipboard, from an app in the background, neither reaches the desktop's clipboard nor sees
// other apps' copies: a text from another computer was "on the clipboard" in the log, yet pasting gave
// the old one. Klipper (KDE's clipboard manager) reads and sets it over D-Bus for any app: the text goes
// through it. Pictures (Klipper takes text only) go through X11, whose clipboard KWin hands to Wayland's
// apps (linux/x11clip.js); without Xwayland, Electron's. opts.run: execFile (tests); opts.qdbus: the qdbus to use.
const X11_WAIT_MS = 3000; // a picture onto X11's clipboard, at most; then Electron's
const ARG_MAX = 120 * 1024; // one command-line argument at most, in bytes (Linux: 128 KiB); longer: Electron's
function klipperClipboard(opts = {}) {
  const run = opts.run || execFile;
  const bin = opts.qdbus || (onPath('qdbus6') ? 'qdbus6' : onPath('qdbus') ? 'qdbus' : null);
  const call = (method, ...args) => new Promise((resolve, reject) => {
    if (!bin) return reject(new Error('no qdbus'));
    return run(bin, ['org.kde.klipper', '/klipper', method, ...args], { encoding: 'utf8', maxBuffer: MAX, timeout: 2000 }, (err, out) => (err ? reject(err) : resolve(String(out))));
  });
  return {
    available: () => call('getClipboardContents').then(() => true, () => false),
    // qdbus ends what it prints with a newline of its own
    readText: () => call('getClipboardContents').then((t) => t.replace(/\n$/, ''), () => ''),
    writeText: (text) => call('setClipboardContents', String(text)).then(() => true, (e) => { console.error('[clip] Klipper:', e.message); return false; }),
  };
}

// Wayland where wl-clipboard is needed (not GNOME) but isn't installed: Electron's clipboard is used,
// which doesn't see other apps' copies (#97). The Clipboard tab says so, and the log.
function missing(env = process.env, has = onPath) {
  return !!env.WAYLAND_DISPLAY && !/gnome/i.test(String(env.XDG_CURRENT_DESKTOP || '')) && !(has('wl-paste') && has('wl-copy'));
}

// Does wl-paste reach the clipboard through data-control here? Without it (a compositor that offers
// neither ext- nor wlr-data-control to wl-clipboard), every wl-paste pops up a surface to get focus:
// on KDE each poll is a taskbar entry and closes the launcher, menus and Alt+Tab (#478). wl-paste
// --watch refuses to start in exactly that case ("Watch mode requires … data-control"), and with
// data-control it keeps running, so: still running after `wait` ms → yes; exited → no.
function probeDataControl(start = spawn, wait = 1500) {
  return new Promise((resolve) => {
    let p;
    try { p = start('wl-paste', ['--watch', 'true'], { stdio: 'ignore' }); } catch (_) { return resolve(false); }
    const timer = setTimeout(() => { resolve(true); try { p.kill(); } catch (_) { /* gone */ } }, wait);
    const no = () => { clearTimeout(timer); resolve(false); };
    p.on('error', no);
    p.on('exit', no); // after resolve(true) a later exit (our kill) changes nothing
  });
}

// wl-clipboard's calls, each waiting for the probe first; without data-control, Electron's clipboard
// (it doesn't see other apps' copies there (#97), but it never steals focus).
function probedClipboard(opts = {}) {
  const wl = wlClipboard(opts);
  const { readClipImage, writeClipImage } = require('../shared/clipimage.js');
  const ready = probeDataControl(opts.start, opts.wait).then(async (ok) => {
    if (ok) return wl;
    const electron = opts.electron || require('electron').clipboard;
    const kde = klipperClipboard({ run: opts.run, qdbus: opts.qdbus });
    if (/kde/i.test(String((opts.env || process.env).XDG_CURRENT_DESKTOP || '')) && await kde.available()) {
      const x11 = opts.x11 || require('./x11clip.js').x11Clipboard(opts.env || process.env);
      const viaX = x11.available();
      console.log(`[clip] wl-paste has no data-control here (KDE keeps it for its own apps): texts go through Klipper, pictures through ${viaX ? 'X11 (Xwayland)' : 'Electron’s clipboard'}`);
      const both = {};
      for (const k of ['availableFormats', 'readBuffer', 'readImage', 'writeImage', 'read', 'write']) if (typeof electron[k] === 'function') both[k] = (...a) => electron[k](...a);
      both.readText = kde.readText;
      both.writeText = (text) => (Buffer.byteLength(String(text), 'utf8') > ARG_MAX ? electron.writeText(text) : kde.writeText(text));
      if (viaX) {
        both.writeImage = async (img) => {
          const png = img.toPNG();
          // An X server that takes the connection but never answers mustn't hold the clipboard queue up.
          const late = new Promise((_, no) => { const t = setTimeout(() => no(new Error('X didn’t answer')), X11_WAIT_MS); if (t.unref) t.unref(); });
          try { if (await Promise.race([x11.writePng(png), late])) return true; } catch (e) { console.error('[clip] X11:', e.message); }
          return typeof electron.writeImage === 'function' ? electron.writeImage(img) : writeClipImage(electron, img, png);
        };
      }
      return both;
    }
    console.log('[clip] wl-paste has no data-control here (it would pop up a window for every read): Electron’s clipboard is used, so copies made in other apps may not be seen (#478)');
    return electron;
  });
  const out = { wayland: true, ready };
  for (const k of ['readText', 'writeText', 'availableFormats', 'readBuffer']) {
    out[k] = async (...args) => (await ready)[k](...args);
  }
  // Pictures: Electron 44's clipboard has no readImage/writeImage (read() and write() with a ClipboardItem
  // instead, shared/clipimage.js), and asking it for them threw on every return to this computer.
  const nativeImage = () => opts.nativeImage || require('electron').nativeImage;
  out.readImage = async () => { const c = await ready; return c.readImage ? c.readImage() : readClipImage(c, nativeImage()); };
  out.writeImage = async (img) => { const c = await ready; return c.writeImage ? c.writeImage(img) : writeClipImage(c, img, img.toPNG()); };
  return out;
}

let chosen = null;
// The clipboard to use here (decided once).
function clipboard() {
  if (!chosen) chosen = wanted() ? probedClipboard() : require('electron').clipboard;
  return chosen;
}

module.exports = { clipboard, wlClipboard, probedClipboard, probeDataControl, klipperClipboard, wanted, missing };
