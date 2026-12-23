// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const { spawn, execFile } = require('child_process');
const { createInterface } = require('readline');
const fs = require('fs');
const path = require('path');
const { binary } = require('./frames');
const { T } = require('../../shared/protocol');

const { target, fit, describe } = require('./geometry');

// Stock Windows ignores remote size changes for 1500 ms after a local resize.
const RESIZE_GUARD_MS = 1600;

const START_MS = 15000;
const INPUT_QUEUE = 64;
const MAX_WINDOWS = 6;

function eligible(env = process.env) {
  return env.XDG_SESSION_TYPE === 'wayland' && /^KDE$/i.test(env.XDG_CURRENT_DESKTOP || '') &&
    fs.existsSync(binary);
}

// A real KWin move finishes with the pointer on the edge. The native helper
// cannot itself cross while a physical button is held. Reuse its ordinary
// edge path after release, including the layout and the device's own policy.
function destination(kvm, pcApps, { side, offset }) {
  if (!Number.isFinite(offset) || offset < 0 || offset > 1 || kvm.mode !== 'home' ||
      kvm.locked || !kvm.cfg.mouse || kvm.blockEdge(side) || kvm.cfg.portalsOn) return;
  if (kvm.layoutSync) {
    const to = kvm.layoutSync.cross(side, offset)?.to;
    if (to && kvm._canDriveTo(to)) return pcApps.unit(to);
    return;
  }
  if (side !== kvm.crossingSide || !kvm._canDrive()) return;
  const zones = kvm.map.zones();
  if (zones && !zones.split(',').some((z) => {
    const [a, b] = z.split('-').map(Number);
    return offset >= a && offset <= b;
  })) return;
  return pcApps;
}

function point(w, x, y) {
  const at = (lo, size, fraction) => Math.round(lo) + Math.round((Math.round(size) - 1) * fraction);
  return { x: at(w.x, w.width, x), y: at(w.y, w.height, y) };
}

function allows(pc) {
  return pc && pc.macAccepts && pc.settings.pcApps.moveWindows && pc.link.status.state === 'connected' &&
    pc.link.current?.transport !== 'ble';
}

class Moves {
  constructor({ kvm, helper, settings, apps, peers, onChange }) {
    Object.assign(this, { kvm, helper, settings, apps, peers, onChange });
    this.windows = new Map();
    this.counter = 0;
    this.request = 0;
    this.error = '';
    this.apply();
  }

  apply() {
    if (!this.settings.pcApps.moveWindows) return this.shutdown();
    if (this.proc) return;
    this.error = '';
    const proc = this.proc = spawn('/usr/bin/python3', ['-u', path.join(__dirname, 'bridge.py')]);
    let reason = '';
    const timeout = setTimeout(() => this.fail('KWin did not load the window script'), 5000);
    this.startup = timeout;
    proc.stderr.on('data', (b) => { reason = (reason + b).slice(-500); });
    const failed = (e) => { if (proc === this.proc) this.fail(e.message); };
    proc.on('error', failed);
    proc.stdin.on('error', failed);
    proc.on('close', () => failed(new Error(reason || 'KWin bridge stopped')));
    createInterface({ input: proc.stdout }).on('line', (line) => {
      if (proc !== this.proc) return;
      try { this.event(JSON.parse(line)); } catch (e) { failed(e); }
    });
  }

  fail(reason) {
    this.error = reason;
    console.warn('[KDE windows]', reason);
    this.shutdown();
    this.onChange();
  }

  shutdown() {
    clearTimeout(this.startup);
    for (const w of [...this.windows.values()]) this.back(w.pc, w.wid);
    this.proc?.stdin.end();
    this.proc = null;
  }

  command(w, cmd, args) {
    if (this.proc?.stdin.writable) this.proc.stdin.write(JSON.stringify({ cmd, uuid: w.uuid, ...args }) + '\n');
  }

  event(m) {
    if (m.event === 'ready') { clearTimeout(this.startup); return; }
    if (m.event === 'drag') {
      const proc = this.proc;
      execFile(binary, ['--check'], { timeout: 1000 }, (e, out) => {
        if (this.proc !== proc) return;
        if (e) return this.fail(e.message);
        if (out.trim() === 'held') this.drag(m);
      });
      return;
    }
    const w = this.windows.get(m.uuid);
    if (!w) return;
    const pc = w.pc;
    if (m.event === 'gone' || !allows(pc)) return this.back(pc, w.wid);
    const old = w.info;
    w.info = m;
    if (m.cmd === 'claim') {
      w.claimed = true;
      this.sync(pc);
      return;
    }
    if (w.claimed && old.title !== m.title) this.sync(pc);
    if (w.live && (m.cmd === 'resize' || old.width !== m.width || old.height !== m.height)) this.settle(w);
    if (m.cmd === 'focus' && w.pending && m.request === w.request) {
      clearTimeout(w.focusTimer);
      const queued = w.pending;
      w.pending = null;
      if (!this.canDrive(w) || !this.settings.pcScreen.input || !m.active || m.minimized) {
        if (!m.minimized) this.park(w);
        return;
      }
      w.focused = true;
      for (const msg of queued) this.input(pc, msg);
    } else if (w.focused && (!m.active || m.minimized)) {
      pc.input.release();
      this.cancel(w);
      if (!m.minimized) this.command(w, 'park');
    }
  }

  drag(m) {
    if (!this.settings.pcApps.moveWindows || this.windows.has(m.uuid)) return;
    const pc = destination(this.kvm, this.apps(), m);
    if (!pc || !this.helper.running) return;
    if (m.pid === process.pid) {
      // Only the focused local BrowserWindow can return a peer's proxy.
      const peers = this.peers();
      const peer = peers.byId ? peers.byId.get(pc.link.current?.deviceId) : peers;
      if (!peer?.returnFocused()) return;
    } else {
      if (!allows(pc) || this.windows.size >= MAX_WINDOWS) return;
      const wid = ++this.counter;
      const display = target(this.kvm, pc, m);
      const home = m.home || m;
      const w = { pc, wid, uuid: m.uuid, info: m, target: display, size: fit(home.width, home.height, display) };
      this.windows.set(m.uuid, w);
      pc.moved.set(wid, w);
      w.timer = setTimeout(() => this.lost(w, 'No connection to the window viewer'), START_MS);
      this.command(w, 'claim', w.size);
    }
    if (this.helper.send('capture', { on: true, mouse: true, keyboard: !!this.kvm.cfg.keyboard }) === false) {
      const w = this.windows.get(m.uuid);
      if (w) this.lost(w, 'Could not switch the pointer');
      return;
    }
    this.kvm._onHelper('edge', { side: m.side, offset: m.offset });
  }

  sync(pc) {
    const list = [];
    for (const w of pc.moved.values()) {
      if (!w.claimed) continue;
      list.push(describe(w));
    }
    pc._sync(list);
  }

  back(pc, wid) {
    for (const w of [...pc.moved.values()]) {
      if (wid !== undefined && w.wid !== wid) continue;
      this.windows.delete(w.uuid);
      pc.moved.delete(w.wid);
      clearTimeout(w.timer);
      this.cancel(w);
      clearTimeout(w.settled);
      this.command(w, 'return');
    }
    pc.input.release();
    this.sync(pc);
  }

  lost(w, message) {
    if (!this.windows.has(w.uuid)) return;
    if (message) {
      this.error = message;
      console.warn('[KDE windows]', message);
    }
    this.back(w.pc, w.wid);
  }

  state(pc, session, s) {
    for (const [wid, id] of pc.streams) {
      if (id !== session) continue;
      const w = pc.moved.get(wid);
      if (!w) return;
      if (s.status === 'live') {
        clearTimeout(w.timer);
        if (w.live) return;
        w.live = true;
        this.command(w, 'park', w.size);
        this.settle(w);
        this.error = '';
        this.onChange();
      } else if (s.status === 'disconnected') {
        w.live = false;
        this.park(w);
        clearTimeout(w.timer);
        w.timer = setTimeout(() => this.lost(w, 'Window connection lost'), 4000);
      } else if (['failed', 'ended', 'closed'].includes(s.status)) {
        this.lost(w, s.error || 'Window stream ended');
      }
      return;
    }
  }

  canDrive(w) {
    return w.live && this.windows.get(w.uuid) === w && allows(w.pc) &&
      this.kvm.mode === 'driving' && !this.kvm.keyboardOnly &&
      (!this.kvm.partner || this.kvm.partner === w.pc.link.current?.deviceId);
  }

  modeChanged() {
    for (const w of this.windows.values()) {
      if (!this.canDrive(w) && (w.focused || w.pending)) this.park(w);
    }
  }

  cancel(w) {
    clearTimeout(w.focusTimer);
    w.pending = null;
    w.pointer = null;
    w.focused = false;
  }

  park(w) {
    this.cancel(w);
    w.pc.input.release();
    this.command(w, 'park');
  }

  settle(w) {
    clearTimeout(w.settled);
    const delay = Math.max(200, (w.resizeUntil || 0) - Date.now());
    w.settled = setTimeout(() => {
      if (!w.live || this.windows.get(w.uuid) !== w) return;
      // Terminals and fixed-size apps can quantize or refuse a resize.
      const width = Math.round(w.info.width), height = Math.round(w.info.height);
      if (width === w.size.width && height === w.size.height) return;
      w.size = { width, height };
      this.sync(w.pc);
    }, delay);
  }

  resize(w, width, height) {
    if (!w) return;
    const { scale } = w.target;
    w.size = { width: Math.round(Math.min(width, w.target.width) / scale),
      height: Math.round(Math.min(height, w.target.height) / scale) };
    w.resizeUntil = Date.now() + RESIZE_GUARD_MS;
    this.sync(w.pc);
    if (w.live) {
      this.command(w, 'resize', w.size);
      this.settle(w);
    }
  }

  input(pc, msg) {
    const w = pc.moved.get(msg.wid);
    if (!w || !this.canDrive(w) || !this.settings.pcScreen.input) return;
    if ([T.IN_MOVE, T.IN_DOWN, T.IN_UP].includes(msg.t) &&
        (!Number.isFinite(msg.x) || !Number.isFinite(msg.y))) return;
    if ([T.IN_MOVE, T.IN_DOWN, T.IN_UP].includes(msg.t)) w.pointer = { x: msg.x, y: msg.y };
    if (!w.focused || !w.info.active || w.info.minimized || w.pending) {
      if (!w.pending) {
        if (msg.t !== T.IN_DOWN || !Number.isInteger(msg.b) || !w.info.minimized) return;
        w.pending = [];
        w.request = ++this.request;
        w.focusTimer = setTimeout(() => this.park(w), 1500);
        this.command(w, 'focus', { request: w.request });
      }
      if (msg.t === T.IN_MOVE && w.pending.at(-1)?.t === T.IN_MOVE) w.pending.pop();
      if (w.pending.length < INPUT_QUEUE) w.pending.push(msg);
      else this.park(w);
      return;
    }
    if (msg.t === T.IN_WHEEL) {
      const p = w.pointer || { x: 0.5, y: 0.5 };
      this.helper.send('moveTo', point(w.info, Math.max(0, Math.min(1, p.x)), Math.max(0, Math.min(1, p.y))));
    }
    pc.input.handle(msg, (x, y) => this.helper.send('moveTo', point(w.info, x, y)), null, undefined, true);
  }
}

function create(opts) {
  if (!eligible()) return null;
  const moves = new Moves(opts);
  const { powerMonitor } = require('electron');
  for (const ev of ['lock-screen', 'suspend']) powerMonitor.on(ev, () => moves.shutdown());
  for (const ev of ['unlock-screen', 'resume']) powerMonitor.on(ev, () => moves.apply());
  return moves;
}
module.exports = { create, eligible, Moves, destination, point };
