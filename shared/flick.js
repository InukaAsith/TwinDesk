// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick (docs/flick.md): files over the edge of a screen, seen on both screens at once. Held at the edge the file is half
// here and half on the other device, moving along with the hand; let go, it's there. The same in all six mains.
//   Sharing the mouse with that device, a file drag goes on there, the picture with it, and drops anywhere (kvm.js).
//   Not sharing it (or a device whose pointer can't be ours, an iPhone): pulled away from the edge, then thrown at the border
//   and let go there, the files go to its Downloads (files.flickThrow, a switch of its own).
//   Nothing is drawn before the border: a drag that only comes near one is any other drag.
//   A flick (pulled away, then thrown at the border) has its animation (files.flick), with the mouse shared or not. Any other
//   drag that goes over has a small one, at the edge alone (files.dragShow, files.dragStyle); brought back, none.
//   A phone's own: photos flicked off its screen.
// This part only listens: what draws (flick-window.js) is loaded for an animation and its window goes with it. With
// Animation on None neither ever is.
//
//   new Flick({ system, settings(), hub | link, language(), accent(), why(), windows(), dragging(), log, layer() })
//     link        {on(type, fn), send(m), current}, as plugins-app.js has it
//     why()       '' or why nothing can be drawn here (a sentence; Wayland)
//     dragging()  a drag from another computer is held here now
//     layer()     null, or what draws in place of our window (linux/flick-layer.js, on Wayland)
//     windows()   shared/plugin-windows.js, for a plugin's scene
//   cross({side, at, to, toSide, toAt, paths})  a held file drag went over `side` here, `at` along it (0 to 1)
//   strip(m, find, send)                        the helper's strip, where the mouse isn't shared: {do: 'hold', side, offset, paths},
//                                               'at', 'off', 'drop'; 'thrown': the crossing right after it is a flick. find(side, offset) → {to, toSide, toAt}; send(paths, to)
//   setScene(plugin id, {html, data, light} | null, drag)    a plugin's scene in place of ours (ctx.flick, plugin-services.js)
//   preview(arriving, drag)                           → '' or why not
//
// The message `flick` {id, do, …}, sender → receiver, only ever a picture (the files go as they always did; who doesn't know it ignores it):
//   hold {side, at, count, files}   files are held at the receiver's `side`      at {at}   they moved along it
//   go {side, at, count, files, drag?, flick?}  let go: they come in. drag: still held, with the pointer; flick: thrown      off   taken back
//   pics {files}   their small pictures, once made
'use strict';

const path = require('path');
const crypto = require('crypto');
const P = require('./protocol.js');

const SIDES = ['left', 'right', 'top', 'bottom'];
const SHOWN = 3; // files drawn at once: the first ones
const THUMB_PX = 256;
const THUMB_MAX = 64 * 1024; // base64
const GAP_MS = 250; // between two animations asked for from outside
const THROWN_MS = 1500; // from the helper's word of a throw to its crossing (a file manager's drag ends in between)
const AT_MS = 33; // the hand along the edge, told at most this often (Bluetooth: every third)
const PICTURE = /\.(jpe?g|png|gif|webp|bmp|heic|heif|tiff?|avif|mp4|mov|m4v|mkv|webm|avi)$/i;

const unit = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
const text = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').slice(0, n) : '');
const filesOf = (l) => (Array.isArray(l) ? l : []).slice(0, SHOWN).map((f) => {
  const thumb = f && typeof f.thumb === 'string' && f.thumb.length <= THUMB_MAX && /^[A-Za-z0-9+/]+={0,2}$/.test(f.thumb) ? f.thumb : '';
  return { name: text(f && f.name, 200), dir: !!(f && f.dir === true), ...(thumb ? { thumb } : {}) };
});

// What another device said, made safe to draw: null when it can't be.
function clean(m) {
  if (!m || typeof m !== 'object') return null;
  const id = text(m.id, 64), at = unit(m.at);
  if (m.do === 'at') return { do: 'at', id, at };
  if (m.do === 'off') return { do: 'off', id };
  if (m.do === 'pics') return { do: 'pics', id, files: filesOf(m.files) };
  if ((m.do !== 'hold' && m.do !== 'go') || !SIDES.includes(m.side)) return null;
  const files = filesOf(m.files), n = Number(m.count);
  return { do: m.do, id, side: m.side, at, count: Math.max(1, files.length, Number.isSafeInteger(n) ? Math.min(n, 99999) : 1), files, drag: m.do === 'go' && m.drag === true, flick: m.flick === true };
}

class Flick {
  constructor(o) {
    Object.assign(this, o);
    this.scene = null; // {id, html, data, light}
    this.dragScene = null; // the same, for a drag that isn't a flick
    this.thrown = 0; // when files were last thrown at a border the mouse goes over
    this.win = null; // flick-window.js, once something was drawn
    this.last = -Infinity;
    this.mine = null; // what is held at an edge here or went over it: {id, to, side, paths, sentAt, held}
    this.theirs = null; // what another device shows here: {id, from}
    if (this.hub) {
      this.hub.bus.on(P.T.FLICK, (m, from) => this._told(m, from));
      this.hub.bus.onPeer('closed', (id) => this._gone(id));
    } else {
      this.link.on(P.T.FLICK, (m) => this._told(m, ''));
      this.link.on('closed', () => this._gone(''));
    }
  }

  get on() { return this._draws(false); }

  // drag: files carried over, not flicked.
  _draws(drag) { const f = this.settings().files || {}; return drag ? f.dragShow !== false : f.flick !== 'none'; }

  // Files are let in at all: this computer's own switch for them (Mac, then Windows and Linux).
  _takes(from) {
    if (this.takes) return !!this.takes(from);
    const f = this.settings().files || {};
    return !!(f.acceptDrops || f.acceptFromMac);
  }

  // ---- told by another device ----

  // A page of TwinDesk Web: who it is and whether its files are let in, webhub.js has looked at. raw null: it went.
  web(raw, id) { if (raw) this._told(raw, 'web:' + id, true); else this._gone('web:' + id); }

  _told(raw, from, may = false) {
    const m = clean(raw);
    if (!m) return;
    if (m.do === 'hold' || m.do === 'go') {
      if (!this._draws(m.drag && !m.flick)) return;
      const same = this.theirs && this.theirs.from === from && this.theirs.id === m.id;
      const now = Date.now();
      if (!same && (now - this.last < GAP_MS || !(may || this._takes(from)))) return;
      if (!same) this.last = now;
      this.theirs = { id: m.id, from };
      // Held here already: let go from where it is, with no new picture of the screen.
      if (same && m.do === 'go' && !m.drag && this.win && this.win.holding) { this._show({ do: 'at', at: m.at }); return void this._show({ do: 'go' }); }
      return void this._show({ ...m, leaving: false });
    }
    if (!this.theirs || this.theirs.from !== from || this.theirs.id !== m.id) return;
    this._show(m);
    if (m.do === 'off') this.theirs = null;
  }

  // The device went: nothing of it stays on the screen.
  _gone(from) {
    if (this.theirs && this.theirs.from === from) { this.theirs = null; this._show({ do: 'off' }); }
    if (this.mine && this.mine.to === from) { const held = this.mine.held; this.mine = null; if (held) this._show({ do: 'off' }); }
  }

  // ---- ours ----

  cross({ side, at, to = '', toSide, toAt, paths = [] }) {
    if (!SIDES.includes(side)) return;
    const flick = Date.now() - this.thrown < THROWN_MS;
    this.thrown = 0;
    // After what crosses the edge is on its way: nothing here may hold up the pointer or the files.
    setImmediate(() => { try { this._begin('go', { side, at, to, toSide, toAt, paths, drag: true, flick }); } catch (err) { this._log(err); } });
  }

  strip(m, find, send) {
    if (m.do === 'thrown') { this.thrown = Date.now(); return; }
    const c = this.mine && this.mine.held ? this.mine : null;
    if (m.do === 'hold') {
      const paths = Array.isArray(m.paths) ? m.paths.filter((p) => typeof p === 'string') : [];
      const r = paths.length && SIDES.includes(m.side) ? find(m.side, unit(m.offset)) : null;
      if (!r) return;
      this._begin('hold', { side: m.side, at: m.offset, ...r, paths, drag: false });
    } else if (!c) return;
    else if (m.do === 'at') {
      const r = find(c.side, unit(m.offset));
      if (!r || r.to !== c.to) return; // past the end of that device's part of the edge: it stays where it was
      this._show({ do: 'at', at: unit(m.offset) });
      const now = Date.now();
      if (now - c.sentAt < (this._ble(c.to) ? AT_MS * 3 : AT_MS)) return;
      c.sentAt = now;
      this._send(c.to, { do: 'at', id: c.id, at: unit(r.toAt) });
    } else {
      this.mine = null;
      if (m.do === 'drop') send(c.paths, c.to);
      this._show(m.do === 'drop' ? { do: 'go' } : { do: 'off' });
      this._send(c.to, m.do === 'drop' ? { do: 'go', ...c.told } : { do: 'off', id: c.id });
    }
  }

  _begin(what, { side, at, to = '', toSide, toAt, paths, drag, flick = false }) {
    const id = crypto.randomBytes(6).toString('hex');
    const files = paths.slice(0, SHOWN).map((p) => ({ name: path.basename(p), dir: isDir(p) }));
    const told = { id, side: SIDES.includes(toSide) ? toSide : P.opposite(side), at: unit(toAt === undefined ? at : toAt), count: paths.length || 1, files, ...(drag ? { drag: true } : {}), ...(flick ? { flick: true } : {}) };
    const c = this.mine = { id, to, side, paths, told, sentAt: 0, held: what === 'hold', drag };
    this._send(to, { do: what, ...told });
    this._show({ do: what, side, at: unit(at), count: told.count, files, drag, flick, leaving: true });
    this._pictures(paths.slice(0, SHOWN), files).then((pics) => {
      if (!pics) return;
      c.told.files = pics;
      if (this.shown === c) this._show({ do: 'pics', files: pics });
      if (!this._ble(to)) this._send(to, { do: 'pics', id, files: pics }); // not over Bluetooth: it would wait in front of the pointer
    }).catch((err) => this._log(err));
    this.shown = c;
  }

  _send(to, m) { m = { t: P.T.FLICK, ...m }; if (this.hub) this.hub.bus.send(to, m); else this.link.send(m); }

  _ble(to) {
    const s = this.hub ? this.hub.sessions && this.hub.sessions.get(to) : this.link.current;
    return !!s && (s.transport === 'ble' || String(s.address || '').startsWith('ble:'));
  }

  // The files with small pictures of what are pictures, from the system's own thumbnails (Linux has none here: read and
  // made small). null: none is.
  async _pictures(paths, files) {
    const { nativeImage } = require('electron');
    const out = await Promise.all(files.map(async (f, i) => {
      if (f.dir || !PICTURE.test(f.name)) return f;
      try {
        let img;
        if (process.platform !== 'linux') img = await nativeImage.createThumbnailFromPath(paths[i], { width: THUMB_PX, height: THUMB_PX });
        else {
          if (require('fs').statSync(paths[i]).size > 8e6) return f; // decoding a big one would hold up the app
          img = nativeImage.createFromPath(paths[i]);
          const s = img.getSize();
          img = img.isEmpty() ? null : img.resize(s.width > s.height ? { width: THUMB_PX } : { height: THUMB_PX });
        }
        const b = img && !img.isEmpty() ? img.toJPEG(78).toString('base64') : '';
        return b && b.length <= THUMB_MAX ? { ...f, thumb: b } : f;
      } catch (_) { return f; } // drawn as a file
    }));
    return out.some((f) => f.thumb) ? out : null;
  }

  // ---- drawing ----

  setScene(id, s, drag = false) {
    const k = drag ? 'dragScene' : 'scene';
    if (!s && (!this[k] || this[k].id !== id)) return; // another plugin's
    this[k] = s ? { id, html: s.html, data: s.data, light: s.light || '' } : null;
    if (this.win) this.win.close();
  }

  // Half a second at the edge, as if held there, then over it.
  // drag: carried over instead.
  preview(arriving, drag = false) {
    const why = this.cant(drag);
    if (why) return why;
    let side = 'right', at = 0.5;
    if (!this.layer || !this.layer()) { // Wayland doesn't say where the pointer is
      const { screen } = require('electron');
      const p = screen.getCursorScreenPoint(), b = screen.getDisplayNearestPoint(p).bounds;
      side = p.x - b.x < b.width / 2 ? 'left' : 'right';
      at = unit((p.y - b.y) / b.height);
    }
    const e = { side, at, count: 1, files: [{ name: 'TwinDesk.jpg', dir: false }], leaving: !arriving, ...(drag ? { drag: true } : {}) };
    clearTimeout(this.previewing);
    if (!drag) this._show({ do: 'hold', ...e });
    require('./wallpaper.js').thumb().then((url) => { // a photo to see it with: this computer's desktop picture
      if (!url) return;
      e.files = [{ ...e.files[0], thumb: url.slice(url.indexOf(',') + 1) }];
      this._show({ do: 'pics', files: e.files });
    }, () => {});
    if (drag) this._show({ do: 'go', ...e });
    else this.previewing = setTimeout(() => this._show({ do: 'go', ...e }), 900);
    return '';
  }

  // '' or why nothing shows here.
  cant(drag = false) { return this._draws(drag) ? (this.why ? this.why() : '') : 'Animation is off'; }

  _show(m) {
    const begins = m.do === 'hold' || (m.do === 'go' && !!m.side);
    if (!begins && !this.win) return;
    const drag = begins ? !!m.drag && !m.flick : !!this.carried;
    if (begins) { if (this.cant(drag)) return; this.carried = drag; clearTimeout(this.previewing); this.shown = null; }
    if (!this.win) this.win = (this.layer && this.layer()) || new (require('./flick-window.js').FlickWindow)(this);
    const scene = drag ? this.dragScene : this.scene;
    this.win.show(begins && drag && !scene && (this.settings().files || {}).dragStyle !== 'glow' ? { ...m, edge: true } : m, scene).catch((err) => this._log(err));
  }

  _log(err) { (this.log || console.log)('[flick] ' + ((err && err.message) || err)); }
}

function isDir(p) { try { return require('fs').statSync(p).isDirectory(); } catch (_) { return false; } }

module.exports = { Flick, clean, SIDES, THUMB_MAX };
