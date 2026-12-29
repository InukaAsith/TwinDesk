// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What Flick draws with on Wayland (docs/flick.md), in place of shared/flick-window.js's window: linux-helper/flick, a
// layer-shell surface, where the compositor has that (Hyprland, KDE, niri, sway; not GNOME) and gtk-layer-shell is installed.
// It runs for an animation and goes LINGER_MS after it. A plugin's scene is a page, which it can't show: ours plays instead.
//   check()     looks once, off the main thread; `able` until then and without it: false, and Flick says why() as before
'use strict';

const { execFile, spawn } = require('child_process');
const path = require('path');

const BIN = path.join(__dirname, '..', 'linux-helper', 'bin', 'twindesk-flick');
const LINGER_MS = 2500; // the next flick in a row starts at once
const LAST_MS = 28000; // the helper takes its picture away by itself before that (LAST_MS there); this is for one that hangs
const SIDES = ['left', 'right', 'top', 'bottom'];

let able = false, checked = null;
function check(bin = BIN) {
  return (checked ||= new Promise((resolve) => {
    execFile(bin, ['--check'], { timeout: 5000 }, (err) => resolve((able = !err)));
  }));
}

// Of a file only what's drawn: its kind and its small picture, never its name.
function filesOf(l) {
  const out = { files: l.length };
  l.forEach((f, i) => {
    if (f.dir) out['dir' + i] = true;
    else if (f.thumb) out['thumb' + i] = f.thumb;
    else out['kind' + i] = ((/\.([a-z0-9]{1,5})$/i.exec(f.name) || [])[1] || '').toUpperCase();
  });
  return out;
}

class FlickLayer {
  constructor({ bin = BIN, args = [], linger = LINGER_MS, log = console.log } = {}) {
    Object.assign(this, { bin, args, linger, log });
    this.p = null;
    this.e = null; // what it shows: {do, over}
    this.n = 0;
    this.broken = false;
  }

  get holding() { return !!this.e && this.e.do === 'hold' && !this.e.over; }

  close() {
    clearTimeout(this.gone);
    clearTimeout(this.last);
    const p = this.p;
    this.p = this.e = null;
    if (!p) return;
    p.stdin.end(); // it goes with its stdin
    const kill = setTimeout(() => p.kill('SIGKILL'), 1000);
    p.once('exit', () => clearTimeout(kill));
  }

  _start() {
    const p = this.p = spawn(this.bin, this.args, { stdio: ['pipe', 'pipe', 'ignore'] });
    const lost = (why) => {
      if (this.p !== p) return;
      this.broken = true; // not again and again: the files go all the same
      this.log('[flick] the layer-shell helper stopped: ' + why);
      this.close();
    };
    p.on('error', (err) => lost(err.message));
    p.on('exit', (code, signal) => lost(signal || code));
    p.stdin.on('error', () => {});
    p.stdout.on('data', (d) => { if (this.p === p && this.e && String(d).split('\n').includes('done ' + this.n)) this._done(); });
  }

  _done() {
    this.e = null;
    clearTimeout(this.last);
    clearTimeout(this.gone);
    this.gone = setTimeout(() => this.close(), this.linger);
  }

  _say(m) { if (this.p) this.p.stdin.write(JSON.stringify(m) + '\n'); }

  // As FlickWindow's, which the scene is for.
  async show(m, _scene) {
    if (this.broken) return;
    if (m.do === 'hold' || (m.do === 'go' && m.side)) {
      if (!SIDES.includes(m.side)) return;
      clearTimeout(this.gone);
      clearTimeout(this.last);
      if (!this.p) this._start();
      this.e = { do: m.do, over: '' };
      this.last = setTimeout(() => this.close(), LAST_MS);
      return this._say({ do: m.do, id: ++this.n, side: m.side, at: m.at, count: m.count, leaving: !!m.leaving, edge: !!m.edge, ...filesOf(m.files || []) });
    }
    if (!this.e || this.e.over) return;
    if (m.do === 'at') return this._say({ do: 'at', at: m.at });
    if (m.do === 'pics') return this._say({ do: 'pics', ...filesOf(m.files || []) });
    if (m.do !== 'go' && m.do !== 'off') return;
    this.e.over = m.do;
    this._say({ do: m.do });
  }
}

module.exports = { FlickLayer, check, get able() { return able; } };
