// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plays on this computer, for TwinDesk Web's Now playing (shared/web/webhub.js opts.media) and
// its lock-screen controls: read every few seconds while a web device is open (active(true)), and
// Play, Pause, Next and Previous sent as the media keys (any player takes them).
//   macOS: any app macOS shows in its own Now Playing (a browser's YouTube too), with the artwork:
//   mac-helper's libtwindesk-nowplaying.dylib loaded into /usr/bin/perl (MediaRemote answers only
//   Apple's own processes), which streams each change and takes the controls. Without it: Music
//   and Spotify through AppleScript (only when they're running; nothing is launched).
//   While not active, poll() and Play / Pause start the stream for that question alone (Calls › Pause).
//   Linux: MPRIS over D-Bus (shared/mpris.js, gdbus; playerctl only where there's no gdbus).
//   Windows: the system media session (the player Windows shows in its own volume flyout), read by
//   TwinDesk's own helper (windows-helper/src/DeckMix.cs, deckMedia): no PowerShell or other
//   program. Windows' main hands it over once (PcMedia.useHelper); without it nothing is read.
// new PcMedia({key(code)}) — key presses one media key (MediaPlayPause, MediaTrackNext, …).
// state() → {title, artist, album, playing, app} or {}; art() → a data: URL or ''; do(cmd); active(on);
// position() and seek(seconds): macOS only, while active (the others are asked once: shared/plugin-computer.js).
// Events: 'change'.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { EventEmitter } = require('events');

const NOWPLAYING = path.join(__dirname, '..', '..', 'mac-helper', '.build', 'release', 'libtwindesk-nowplaying.dylib');
const PERL_LOAD = 'require DynaLoader; DynaLoader::dl_load_file($ARGV[0], 0) or die DynaLoader::dl_error(); sleep 1 while 1';

const POLL_MS = 3000;
const FIRST_MS = 2000; // the stream's first line, when it's started for one question
const LINGER_MS = 1500; // and then it stays this long: a command gets through, and Pause follows the read
const str = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : '');

const MAC_SCRIPT = `
function run() {
  const se = Application('System Events');
  const out = [];
  for (const [name, id] of [['Music', 'com.apple.Music'], ['Spotify', 'com.spotify.client']]) {
    if (!se.processes.whose({ bundleIdentifier: id }).length) continue;
    try {
      const a = Application(id);
      const st = String(a.playerState());
      if (st === 'stopped') continue;
      const t = a.currentTrack;
      out.push({ app: name, title: String(t.name() || ''), artist: String(t.artist() || ''), album: String(t.album() || ''), playing: st === 'playing' });
    } catch (e) {}
  }
  out.sort((x, y) => Number(y.playing) - Number(x.playing));
  return JSON.stringify(out[0] || {});
}`;


function readMac() {
  return new Promise((resolve) => execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT], { timeout: 4000 }, (err, out) => resolve(err ? '{}' : out)));
}

function readLinux() {
  return require('../mpris.js').now().then((p) => {
    if (p === undefined) return readPlayerctl(); // no gdbus here
    return p ? JSON.stringify({ app: p.app, title: p.title, artist: p.artist, album: p.album, playing: p.playing }) : '{}';
  });
}

function readPlayerctl() {
  const fmt = '{{status}}\t{{playerName}}\t{{xesam:title}}\t{{xesam:artist}}\t{{xesam:album}}';
  return new Promise((resolve) => execFile('playerctl', ['metadata', '--format', fmt], { timeout: 3000 }, (err, out) => {
    if (err) return resolve('{}');
    const [status, app, title, artist, album] = String(out).trim().split('\t');
    if (!title || status === 'Stopped') return resolve('{}');
    resolve(JSON.stringify({ app, title, artist, album, playing: status === 'Playing' }));
  }));
}

let winHelper = null; // (cmd, args) → Promise, from windows/main.js
function readWin() {
  if (!winHelper) return Promise.resolve('{}');
  return winHelper('deckMedia', {}).then((r) => {
    const p = r && r.playing;
    if (!p || !p.title) return '{}';
    return JSON.stringify({ app: p.app || '', title: p.title, artist: p.artist || '', album: p.album || '', playing: p.state === 'playing' });
  }, () => null);
}

const READ = { darwin: readMac, linux: readLinux, win32: readWin };
const KEYS = { toggle: 'MediaPlayPause', play: 'MediaPlayPause', pause: 'MediaPlayPause', next: 'MediaTrackNext', previous: 'MediaTrackPrevious' };

class PcMedia extends EventEmitter {
  // Windows: the helper's request(cmd, args), once at startup.
  static useHelper(fn) { winHelper = typeof fn === 'function' ? fn : null; }
  static ask(cmd, args = {}) { return winHelper ? winHelper(cmd, args) : Promise.reject(new Error('no helper')); }
  constructor({ key, platform = process.platform } = {}) {
    super();
    this.key = key;
    this.read = READ[platform] || null;
    this.platform = platform;
    this.now = {};
    this.last = '{}';
    this.timer = null;
    this.busy = false;
    this.artUrl = '';
    this.proc = null; // macOS: the Now Playing stream (perl + the dylib), while active or asked a question
    this.held = 0; // questions that keep it running
    this.silent = false; // it gave no answer: commands don't wait for it
    this.streamOk = platform === 'darwin' && fs.existsSync(NOWPLAYING) && fs.existsSync('/usr/bin/perl');
  }

  active(on) {
    this.wanted = !!on; // not this.on: that's the emitter's
    if (this.streamOk) {
      if (on && !this.proc) this._stream();
      if (!on) this._stop();
      if (this.proc || !on) return;
    }
    if (!this.read || !!on === !!this.timer) return;
    if (!on) {
      clearInterval(this.timer);
      this.timer = null;
      return;
    }
    this.timer = setInterval(() => this.poll(), POLL_MS);
    this.timer.unref?.();
    this.poll();
  }

  _stop() {
    const p = this.proc;
    if (!p || this.wanted || this.held) return;
    this.proc = null;
    try { p.kill(); } catch (_) {}
  }

  // The stream, running and past its first line, for one question; then it stops, unless it's wanted.
  // false: no stream here, or no answer in time.
  async _withStream() {
    if (!this.streamOk) return false;
    if (!this.proc) this._stream();
    const p = this.proc;
    if (!p) return false;
    this.held += 1;
    let t;
    const ok = await Promise.race([p.first, new Promise((r) => { t = setTimeout(r, FIRST_MS, false); })]);
    clearTimeout(t);
    const done = () => { this.held -= 1; this._stop(); };
    this.silent = !ok;
    if (ok) setTimeout(done, LINGER_MS).unref?.();
    else done();
    return ok;
  }

  // macOS's Now Playing, a JSON line on each change (mac-helper/Sources/twindesk-nowplaying).
  _stream() {
    let p;
    try { p = spawn('/usr/bin/perl', ['-e', PERL_LOAD, NOWPLAYING], { stdio: ['pipe', 'pipe', 'ignore'] }); } catch (_) { this.streamOk = false; return; }
    this.proc = p;
    let buf = '';
    let got = false;
    let answer;
    p.first = new Promise((r) => { answer = r; });
    p.waiting = true;
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m = {};
        try { m = JSON.parse(line) || {}; } catch (_) { continue; }
        if (m.error) continue;
        if ('position' in m && !m.title) { const f = this.asked; this.asked = null; if (f) f(m); continue; } // position()'s answer
        got = true;
        this._set(m, typeof m.art === 'string' && m.art.startsWith('data:image/') && m.art.length < 400000 ? m.art : '');
        p.waiting = false;
        this.silent = false;
        answer(true);
      }
      if (buf.length > 1000000) buf = '';
    });
    p.stdin.on('error', () => {});
    p.on('exit', () => {
      answer(false);
      if (this.proc !== p) return; // stopped
      this.proc = null;
      if (!got) this.streamOk = false; // it never worked here: AppleScript from now on
      setTimeout(() => this.wanted && this.active(true), got ? 2000 : 0);
    });
  }

  _set(m, art) {
    const next = m.title ? { title: str(m.title), artist: str(m.artist), album: str(m.album), app: str(m.app, 100), playing: m.playing !== false && m.playing !== 0 } : {};
    const k = JSON.stringify(next);
    if (k === this.last && art === this.artUrl) return;
    this.last = k;
    this.now = next;
    this.artUrl = next.title ? art : '';
    this.emit('change');
  }

  art() {
    return this.artUrl;
  }

  async poll() {
    if (this.streamOk && await this._withStream()) return; // the stream keeps the state
    if (this.busy || !this.read) return;
    this.busy = true;
    let raw = null;
    try { raw = await this.read(); } catch (_) { raw = null; }
    this.busy = false;
    if (raw == null) return; // transient read failure: keep the last known state
    let m = {};
    try { m = JSON.parse(String(raw).trim() || '{}') || {}; } catch (_) { return; }
    this._set(m, '');
  }

  state() {
    return this.now;
  }

  // macOS, while its stream runs: {position, duration} in seconds, or null (an older dylib never answers).
  position() {
    if (!this.proc || this.asked) return Promise.resolve(null);
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.asked = null; resolve(null); }, 700);
      this.asked = (m) => { clearTimeout(t); resolve(Number.isFinite(m.position) ? m : null); };
      try { this.proc.stdin.write('position\n'); } catch (_) { /* the time is up */ }
    });
  }

  seek(sec) {
    if (this.proc) try { this.proc.stdin.write(`seek ${Number(sec) || 0}\n`); } catch (_) { /* gone */ }
  }

  do(cmd) {
    // The stream is off or only just started: Play and Pause ask it what plays first, so both reach Now Playing.
    const kept = this.wanted && this.proc && !this.proc.waiting;
    if (this.streamOk && !this.silent && !kept && (cmd === 'play' || cmd === 'pause')) {
      this._withStream().then((ok) => { if (!ok || this.now.title) this._send(cmd); }); // nothing there: nothing is started
      return;
    }
    this._send(cmd);
  }

  _send(cmd) {
    // Play while playing (or Pause while paused) would toggle it the wrong way: nothing to do.
    if (cmd === 'play' && this.now.playing === true) return;
    if (cmd === 'pause' && this.now.playing === false) return;
    if (this.proc && !(this.silent && this.proc.waiting)) { // one known to give no answer gets the key instead
      try { this.proc.stdin.write(`${cmd}\n`); } catch (_) {}
      return;
    }
    // Its re-read waits for the stream first: note now what the key did, or a short call's Play is dropped.
    if (this.silent && this.now.title && (cmd === 'play' || cmd === 'pause')) this._set({ ...this.now, playing: cmd === 'play' }, this.artUrl);
    if (this.platform === 'linux') {
      const pc = { toggle: 'play-pause', play: 'play', pause: 'pause', next: 'next', previous: 'previous' }[cmd];
      require('../mpris.js').act(cmd).then((ok) => {
        if (!ok) execFile('playerctl', [pc], { timeout: 3000 }, (err) => { if (err && KEYS[cmd]) this.key(KEYS[cmd]); });
      });
    } else if (KEYS[cmd]) {
      this.key(KEYS[cmd]);
    }
    setTimeout(() => this.poll(), 600);
  }
}

module.exports = { PcMedia };
