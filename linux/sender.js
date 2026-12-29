// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Every `rtc2` video session this PC sends (its screen: one per app window)
// runs in one hidden window (sender.html). Session numbers come from one counter, since the Mac
// routes `rtc2.ice` / `rtc2.stop` by session. Answers and candidates from the Mac are routed here.
// Events: 'state' (session, {status, error}), 'stats' (session, stats).
const { BrowserWindow, ipcMain } = require('electron');
const { EventEmitter } = require('events');
const path = require('path');
const P = require('../shared/protocol.js');
const OnePort = require('../shared/oneport.js');
const ScreenCodec = require('../shared/screencodec.js');
const Idle = require('../shared/idlewindow.js');

const T = P.T;

const linkOs = (link) => link.current?.os || link.peerOs;

class Sender extends EventEmitter {
  constructor(link) {
    super();
    this.link = link;
    this.win = null;
    this.ready = false;
    this.queue = [];
    this.counter = 0;
    this.kdeFeeds = new Map();
    this.live = new Set(); // sessions started and not stopped
    this.detailOwners = new Map(); // physical socket for each Android full-screen viewer
    this.windows = new Set(); // the live sessions that are app windows (tagged win: 'send')

    // `win: 'send'` is the other computer's own window sender talking to our viewer (peerapps.js).
    const ours = (m) => this.live.has(m.session) && m.win !== 'send';
    link.on(T.RTC2_ANSWER, (m) => ours(m) && typeof m.sdp === 'string' && this._toWin(m));
    link.on(T.RTC2_ICE, (m) => ours(m) && this._toWin(m));
    link.on(T.RTC_DETAIL, (m, ws) => {
      if (!this.live.has(m.session) || !ws || this.detailOwners.get(m.session) !== ws ||
          this.link.screenSocket?.() !== ws) return;
      this._toWin({ t: T.RTC_DETAIL, session: m.session, height: m.height });
    });
    link.on('closed', () => { for (const s of [...this.live]) this.stop(s, false); });

    ipcMain.on('sender-out', (e, m) => {
      if (!this._fromWin(e) || !m || !this.live.has(m.session)) return;
      if (m.t === T.RTC2_OFFER || m.t === T.RTC2_ICE) this.link.send(this.windows.has(m.session) ? { ...m, win: 'send' } : m);
    });
    ipcMain.on('sender-state', (e, s) => {
      if (!this._fromWin(e) || !s || !this.live.has(s.session)) return;
      if (s.status === 'live') this.kdeFeeds.get(s.session)?.refresh?.();
      this.emit('state', s.session, { status: String(s.status || ''), error: String(s.error || '') });
    });
    ipcMain.on('sender-stats', (e, s) => {
      if (!this._fromWin(e) || !s || !this.live.has(s.session)) return;
      if (s.videoSent) this.kdeFeeds.get(s.session)?.sent?.();
      this.emit('stats', s.session, s);
    });
    ipcMain.on('sender-frame', (e, session) => {
      if (!this._fromWin(e)) return;
      this.kdeFeeds.get(session)?.pull((frame) => {
        if (this.live.has(session) && this._fromWin(e)) e.sender.send('sender', { t: 'frame', session, frame });
      });
    });
    ipcMain.on('sender-ready', (e) => {
      if (!this._fromWin(e)) return;
      this.ready = true;
      for (const m of this.queue.splice(0)) this.win.webContents.send('sender', m);
    });
  }

  // opts: {sourceId, width, height, follow?, inset?, mbps, fps?, audio?, offer: {kind, wid?}} → session number
  start(opts) {
    const session = ++this.counter;
    this.live.add(session);
    Idle.cancel(this);
    const owner = opts.offer?.kind === 'screen' && linkOs(this.link) === P.OS.ANDROID && this.link.screenSocket?.();
    if (owner) this.detailOwners.set(session, owner);
    if (opts.offer && opts.offer.kind === 'window') this.windows.add(session);
    // codec: Share screen › Encoder (settings.pcScreen.codec, shared/screencodec.js), for every session.
    if (opts.kdeWindow) {
      const failed = (error) => {
        if (!this.live.has(session)) return;
        console.warn('[KDE windows] capture failed', session, error);
        this.emit('state', session, { status: 'failed', error });
      };
      const feed = opts.kdeParent
        ? this.kdeFeeds.get(opts.kdeParent).popup(opts.kdeWindow, failed)
        : require('./kde/frames').capture(opts.kdeWindow, opts.fps, failed);
      this.kdeFeeds.set(session, feed);
    }
    this._toWin({ ...opts, detailSource: owner ? opts.detailSource : null, codec: ScreenCodec.mode(this.codec ? this.codec() : undefined), ice: this._ice(), t: 'start', session });
    return session;
  }

  windowGeometry(session, info) {
    this.kdeFeeds.get(session)?.geometry(info);
  }

  // A window's picture cut by [left, right, top, bottom] px from now on (none: whole).
  inset(session, inset) {
    if (this.live.has(session)) this._toWin({ t: 'inset', session, inset: inset || null });
  }

  // A phone on the USB cable (or over Tailscale): WebRTC through its relay, else null.
  _ice() {
    const srv = this.link.hosting && this.link.server;
    if (!srv) return OnePort.of(this.link);
    const c = (this.link.id && srv.clients && srv.clients.get(this.link.id)) || srv.current;
    return (c && (c.ice || c.tailIce)) || OnePort.of(this.link);
  }

  stop(session, tellMac = true) {
    if (!this.live.delete(session)) return;
    this.kdeFeeds.get(session)?.stop();
    this.kdeFeeds.delete(session);
    this.detailOwners.delete(session);
    const win = this.windows.delete(session);
    this._toWin({ t: 'stop', session });
    if (!this.live.size) Idle.soon(this, () => this.live.size > 0, () => { this.ready = false; this.queue = []; }); // nothing sent for a while: no window kept
    if (tellMac && this.link.status.state === 'connected') this.link.send(win ? { t: T.RTC2_STOP, session, win: 'send' } : { t: T.RTC2_STOP, session });
  }

  _fromWin(e) {
    return this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
  }

  _toWin(m) {
    if (!this.win || this.win.isDestroyed()) {
      if (m.t !== 'start') return; // nothing to stop
      this._create();
    }
    if (this.ready) this.win.webContents.send('sender', m);
    else this.queue.push(m);
  }

  _create() {
    this.ready = false;
    this.queue = [];
    const win = this.win = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload-sender.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    this.win.loadFile(path.join(__dirname, 'sender.html'));
    this.win.webContents.on('render-process-gone', () => {
      for (const session of [...this.kdeFeeds.keys()]) this.emit('state', session, { status: 'failed', error: 'Window renderer stopped' });
    });
    win.on('closed', () => { if (this.win === win) { this.win = null; this.ready = false; } });
  }
}

module.exports = Sender;
