// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const { spawn, execFile } = require('child_process');
const { createInterface } = require('readline');
const fs = require('fs');
const path = require('path');
const frames = require('./frames');
const { T } = require('../../shared/protocol');
const { zones } = require('../../shared/kvm-geom');

const { target, fit, describe, describePopup } = require('./geometry');

// Stock Windows ignores remote size changes for 1500 ms after a local resize.
const RESIZE_GUARD_MS = 1600;

const START_MS = 15000;
const MAX_WINDOWS = 6;
const MAX_POPUPS = 6; // Same per-owner stream budget as PcApps.

function eligible(env = process.env) {
  return env.XDG_SESSION_TYPE === 'wayland' && /^KDE$/i.test(env.XDG_CURRENT_DESKTOP || '') &&
    fs.existsSync(frames.binary);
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
  const { mine, theirs, arrange } = kvm.map;
  if (arrange && mine.length && theirs.length &&
      !zones(mine, theirs, arrange).some(([lo, hi]) => offset >= lo && offset <= hi)) return;
  return pcApps;
}

function allows(pc) {
  return pc && pc.macAccepts && pc.settings.pcApps.moveWindows && pc.link.status.state === 'connected' &&
    pc.link.current?.transport !== 'ble';
}

class Moves {
  constructor({ kvm, helper, settings, apps, peers, onChange, component }) {
    Object.assign(this, { kvm, helper, settings, apps, peers, onChange });
    this.windows = new Map();
    this.counter = 0;
    this.receiver = null;
    this.error = '';
    this.component = component ? new component(this) : null;
    this.apply();
  }

  apply() {
    if (this.suspended || this.closed || !this.settings.pcApps.moveWindows ||
        (this.component && !this.component.ready)) return this.shutdown();
    if (!this.settings.pcScreen.input && this.receiver) this.cancel(this.receiver);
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
    for (const pc of new Set([...this.windows.values()].map(w => w.pc))) this.back(pc);
    this.proc?.stdin.end();
    this.proc = null;
  }

  command(w, cmd, args) {
    if (this.proc?.stdin.writable) this.proc.stdin.write(JSON.stringify({ cmd, uuid: w.uuid, ...args }) + '\n');
  }

  event(m) {
    if (m.event === 'backend') return frames.setBinary(m.binary);
    if (m.event === 'ready') { clearTimeout(this.startup); return; }
    if (m.event === 'drag') {
      const proc = this.proc;
      execFile(frames.binary, ['--check'], { timeout: 1000 }, (e, out) => {
        if (this.proc !== proc) return;
        if (e) return this.fail(e.message);
        if (out.trim() === 'held') this.drag(m);
      });
      return;
    }
    if (m.event === 'child') return this.child(m);
    const w = this.windows.get(m.uuid);
    if (!w) return;
    const pc = w.pc;
    if (m.event === 'gone' || !allows(pc)) return this.back(pc, w.wid);
    if (m.event === 'unsupported') return this.lost(w, 'KWin could not attach input to this window');
    if (m.event === 'blocked') return this.cancel(w);
    const old = w.info;
    w.info = m;
    if (m.cmd === 'claim') {
      w.claimed = true;
      this.sync(pc);
      return;
    }
    const menusChanged = old.menus?.length || m.menus?.length;
    if (menusChanged) {
      const next = new Map();
      for (const menu of m.menus || []) {
        if (!w.live || next.size === MAX_POPUPS) break;
        if (menu.excluded || !(menu.width > 0 && menu.height > 0)) continue;
        if (menu.local ? m.minimized : (!m.minimized || w !== this.receiver)) continue;
        const current = w.menus.get(menu.uuid);
        const slot = current && !!current.local === !!menu.local ? current : { wid: ++this.counter, ownerId: w.uuid };
        next.set(menu.uuid, Object.assign(slot, menu));
      }
      w.menus = next;
    }
    if (w.claimed && (menusChanged || old.title !== m.title)) this.sync(pc);
    if (w.live && (m.cmd === 'resize' || old.width !== m.width || old.height !== m.height)) this.settle(w);
    else if (w.live && (menusChanged || old.capture?.width !== m.capture?.width || old.capture?.height !== m.capture?.height ||
             old.scale !== m.scale)) pc.sender.windowGeometry(pc.streams.get(w.wid), m);
    // A taskbar restore gives local input priority without ending the viewer.
    if (!m.minimized && old.minimized) this.cancel(w);
  }

  drag(m) {
    if (!this.settings.pcApps.moveWindows || this.component?.busy || this.windows.has(m.uuid)) return;
    const pc = destination(this.kvm, this.apps(), m);
    if (!pc || !this.helper.running) return;
    if (m.pid === process.pid) {
      // Only the focused local BrowserWindow can return a peer's proxy.
      const peers = this.peers();
      const peer = peers.byId ? peers.byId.get(pc.link.current?.deviceId) : peers;
      if (!peer?.returnFocused()) return;
    } else {
      if (!allows(pc) || this.windows.size >= MAX_WINDOWS) return;
      const w = this.track(pc, m, target(this.kvm, pc, m));
      this.command(w, 'claim', w.size);
    }
    if (this.helper.send('capture', { on: true, mouse: true, keyboard: !!this.kvm.cfg.keyboard }) === false) {
      const w = this.windows.get(m.uuid);
      if (w) this.lost(w, 'Could not switch the pointer');
      return;
    }
    this.kvm._onHelper('edge', { side: m.side, offset: m.offset });
  }

  track(pc, m, display, parent) {
    const wid = ++this.counter;
    const home = m.home || m;
    const w = { pc, wid, uuid: m.uuid, info: m, menus: new Map(), target: display,
      size: fit(home.width, home.height, display), parent };
    this.windows.set(m.uuid, w);
    pc.moved.set(wid, w);
    w.timer = setTimeout(() => this.lost(w, 'No connection to the window viewer'), START_MS);
    return w;
  }

  child(m) {
    if (this.windows.has(m.uuid)) return;
    const parent = this.windows.get(m.owner);
    if (!parent || parent !== this.receiver || !this.canControl(parent) || !parent.info.minimized ||
        !m.minimized || m.pid !== parent.info.pid || !(m.pid > 0) || this.windows.size >= MAX_WINDOWS) {
      // The parent may have been returned while the KWin event was in flight.
      this.command(m, 'return');
      return;
    }
    const child = this.track(parent.pc, m, parent.target, parent);
    child.claimed = true;
    this.sync(parent.pc);
  }

  sync(pc) {
    const list = [];
    for (const w of pc.moved.values()) {
      if (!w.claimed) continue;
      list.push(describe(w));
      for (const menu of w.menus.values()) if (!menu.failed) list.push(describePopup(w, menu));
    }
    pc._sync(list);
  }

  popup(pc, wid) {
    for (const w of pc.moved.values()) {
      if (!w.live) continue;
      for (const menu of w.menus.values()) {
        if (menu.wid === wid && !menu.failed && (menu.local || this.receiver === w)) return menu;
      }
    }
  }

  menuFailed(menu, reason) {
    // A new id makes the stock viewer discard its old window and queued ICE.
    // A tooltip going away must never dismiss the menu beneath it.
    const w = this.windows.get(menu.ownerId);
    menu.pressed = null;
    if (!menu.retried) {
      console.warn('[KDE windows] retrying popup', menu.wid, reason);
      menu.retried = true;
      menu.wid = ++this.counter;
    } else {
      console.warn('[KDE windows] popup unavailable', menu.wid, reason);
      menu.failed = true;
      if (!menu.local && ![...w.menus.values()].some(m => !m.failed && !m.local)) return this.cancel(w);
    }
    this.sync(w.pc);
  }

  back(pc, wid) {
    // Parents are inserted before descendants. Return the entire branch,
    // including a dialog whose first WebRTC frame is still pending.
    const returning = new Set();
    for (const w of pc.moved.values()) {
      if (wid === undefined || w.wid === wid || returning.has(w.parent)) returning.add(w);
    }
    for (const w of returning) {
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
      if (!w) {
        const menu = this.popup(pc, wid);
        if (menu && ['failed', 'ended', 'closed', 'disconnected'].includes(s.status)) {
          this.menuFailed(menu, s.error || s.status);
        }
        return;
      }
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
        this.cancel(w);
        clearTimeout(w.timer);
        w.timer = setTimeout(() => this.lost(w, 'Window connection lost'), 4000);
      } else if (['failed', 'ended', 'closed'].includes(s.status)) {
        this.lost(w, s.error || 'Window stream ended');
      }
      return;
    }
  }

  canControl(w) {
    if (!w.live || this.kvm.locked || this.windows.get(w.uuid) !== w || !allows(w.pc) ||
        !this.settings.pcScreen.input) return false;
    // The peer may be using a mouse of its own (including RDP).
    if (this.kvm.mode === 'home') return true;
    return this.kvm.mode === 'driving' && !this.kvm.keyboardOnly &&
      (!this.kvm.partner || this.kvm.partner === w.pc.link.current?.deviceId);
  }

  modeChanged() {
    // End the previous gesture. Only a new button press can start another.
    for (const w of this.windows.values()) {
      for (const menu of w.menus.values()) menu.pressed = null;
    }
    if (this.receiver) this.cancel(this.receiver);
  }

  cancel(w) {
    if (this.receiver !== w) return;
    this.receiver = null;
    this.command(w, 'input', { input: { t: 'release' } });
    this.clearPress(w);
    const size = w.menus.size;
    for (const [id, menu] of w.menus) if (!menu.local) w.menus.delete(id);
    if (w.menus.size !== size) this.sync(w.pc);
  }

  settle(w) {
    w.pc.sender.windowGeometry(w.pc.streams.get(w.wid), w.info);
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
    // A large viewer can cover more logical pixels than the source screen.
    // Keep the viewer aspect ratio so contain-fit video fills its content.
    const ratio = Math.min(1, w.target.width / width, w.target.height / height);
    w.size = { width: Math.max(1, Math.round(width * ratio / scale)),
      height: Math.max(1, Math.round(height * ratio / scale)) };
    w.resizeUntil = Date.now() + RESIZE_GUARD_MS;
    this.sync(w.pc);
    if (w.live) {
      this.command(w, 'resize', w.size);
      this.settle(w);
    }
  }

  input(pc, msg) {
    const menu = this.popup(pc, msg.wid);
    const w = menu ? this.windows.get(menu.ownerId) : pc.moved.get(msg.wid);
    if (!w || !this.canControl(w)) return;
    const { t, x, y, b, code, dx, dy } = msg;
    if (![T.IN_MOVE, T.IN_DOWN, T.IN_UP, T.IN_WHEEL, T.IN_KEY_DOWN, T.IN_KEY_UP].includes(t)) return;
    if ([T.IN_MOVE, T.IN_DOWN, T.IN_UP].includes(t) &&
        (!Number.isFinite(x) || x < 0 || x > 1 || !Number.isFinite(y) || y < 0 || y > 1)) return;
    if ([T.IN_DOWN, T.IN_UP].includes(t) && (!Number.isInteger(b) || b < 0 || b > 4)) return;
    if ([T.IN_KEY_DOWN, T.IN_KEY_UP].includes(t) && (!this.kvm.cfg.keyboard || typeof code !== 'string' || !/^[A-Za-z0-9]{1,40}$/.test(code))) return;
    if (t === T.IN_WHEEL && (!Number.isFinite(dx) || !Number.isFinite(dy))) return;
    if (menu && (menu.local || b === 0)) {
      if (t === T.IN_DOWN) menu.pressed = b;
      if (t === T.IN_UP && menu.pressed === b) {
        menu.pressed = null;
        this.command(w, 'input', { input: { t: T.IN_DOWN, x, y, b, popup: menu.uuid, click: true, local: !!menu.local } });
      }
      if (menu.local || t === T.IN_DOWN || t === T.IN_UP) return;
    }
    if (t === T.IN_DOWN && this.receiver !== w) {
      if (this.receiver) this.cancel(this.receiver);
      this.receiver = w;
    }
    if (this.receiver !== w) return;
    const input = t === T.IN_WHEEL ? { t, dx, dy } :
      [T.IN_KEY_DOWN, T.IN_KEY_UP].includes(t) ? { t, code } : { t, x, y, b: t === T.IN_MOVE ? undefined : b };
    if (menu) {
      if (t === T.IN_KEY_DOWN || t === T.IN_KEY_UP) return;
      input.popup = menu.uuid;
    }
    if (w.parent && !menu && this.dialogClick(w, input)) return;
    this.command(w, 'input', { input });
  }

  clearPress(w) {
    clearTimeout(w.pressTimer);
    w.press = null;
  }

  // Qt can request xdg_activation between press and release. Send ordinary
  // dialog clicks together. Drags and long presses retain the normal stream.
  dialogClick(w, input) {
    const down = w.press;
    if (down) {
      if (input.t === T.IN_MOVE && down.x === input.x && down.y === input.y) return true;
      this.clearPress(w);
      if (input.t === T.IN_UP && input.b === down.b) {
        this.command(w, 'input', { input: { ...down, click: true } });
        return true;
      }
      this.command(w, 'input', { input: down });
    }
    if (input.t !== T.IN_DOWN || input.b !== 0) return false;
    w.press = input;
    w.pressTimer = setTimeout(() => {
      this.clearPress(w);
      if (this.receiver === w && this.canControl(w)) this.command(w, 'input', { input });
    }, 180);
    return true;
  }
}

function create(opts) {
  if (!eligible()) return null;
  const { Component } = require('./component');
  const moves = new Moves({ ...opts, component: Component });
  const { powerMonitor, ipcMain, app } = require('electron');
  // Only the settings window can request an install. Never expose it to plugin IPC.
  ipcMain.handle('kwinComponent', (event, action) => {
    const win = opts.window();
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame) return;
    return moves.component.act(action);
  });
  for (const ev of ['lock-screen', 'suspend']) powerMonitor.on(ev, () => {
    moves.suspended = true;
    moves.shutdown();
  });
  for (const ev of ['unlock-screen', 'resume']) powerMonitor.on(ev, () => {
    moves.suspended = false;
    moves.apply();
  });
  app.once('before-quit', () => { moves.closed = true; });
  // Off: nothing runs at start; the pages ask for the check when they show it (UI.kwinCheck).
  if (opts.settings.pcApps.moveWindows) setImmediate(() => moves.component.act('check'));
  return moves;
}
module.exports = { create, eligible, Moves, destination };
