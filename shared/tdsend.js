// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's screen, sent by native/screen's tdscreen: through TdStream (docs/tdstream.md) to a device whose hello
// said tds: 1, through WebRTC to every other, and when TdStream's packets don't get there. For TwinDesk 4's preview, where
// the engine is still this one. Without the program, through a relay (a phone on the cable, Tailscale, one port), or when
// the program can't, the page does it (sender.js). The picture only: no sound yet.
'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PROGRAM = process.env.TWINDESK_TDSCREEN || path.join(__dirname, '..', 'native', 'screen', 'out', 'tdscreen.exe');

class TdSend {
  static there() { return !!(process.env.TWINDESK_PREVIEW || process.env.TWINDESK_TDSCREEN) && fs.existsSync(PROGRAM); }

  // on: {live(session), state(session, {status, error}), stats(session, stats)} as sender.js says them
  constructor(link, on) {
    this.link = link;
    this.on = on;
    this.runs = new Map(); // session → {proc, live}
    this.off = false; // TdStream's packets don't get through here: WebRTC until the next session, or another way to it
    this.page = false; // nor can the program at all: the page
    for (const ev of ['welcome', 'transport']) link.on(ev, () => { this.off = this.page = false; });
    link.on('tds.answer', (m) => {
      const r = this.runs.get(m.session), c = this._to();
      if (r && !r.rtc && c && Number.isInteger(m.port) && m.port > 0 && m.port < 65536) this._say(r, { op: 'peer', ip: TdSend.ip(c), port: m.port });
    });
    link.on('tds.leave', (m) => {
      const r = this.runs.get(m.session);
      if (!r || r.rtc) return;
      if (!r.live && m.why) this.off = true;
      this._failed(m.session, 'The other device doesn’t get the picture' + (typeof m.why === 'string' ? ': ' + m.why.slice(0, 200) : ''));
    });
  }

  static ip(c) { return String(c.address || '').replace(/^::ffff:/, ''); }

  // The device: `reach` on a link of one of several (windows/mesh/hub.js scoped).
  _to() { return this.link.current || this.link.reach || null; }

  // opts as Sender.start's, with relay (WebRTC has to go through one) and codec. False: not this way.
  start(session, opts) {
    const c = this._to();
    if (this.page || !c || c.transport === 'ble' || !opts.rect || !opts.offer || opts.offer.kind !== 'screen') return false;
    const rtc = this.off || !c.tds;
    if (rtc && opts.relay) return false;
    const key = crypto.randomBytes(32).toString('hex'), r = { proc: spawn(PROGRAM, ['share'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), live: false, rtc };
    this.runs.set(session, r);
    const { proc } = r, over = (e) => { if (this.runs.get(session) === r) this._failed(session, 'Capturing: ' + e); };
    proc.stdin.on('error', () => {});
    proc.on('error', (e) => { this.page = true; over(e.message); });
    proc.on('exit', (code) => { if (rtc && !r.live) this.page = true; over(`tdscreen ended (${code})`); });
    proc.stderr.on('data', (d) => console.warn('[tdstream]', String(d).trim().slice(0, 300)));
    require('readline').createInterface({ input: proc.stdout }).on('line', (l) => {
      let m;
      try { m = JSON.parse(l); } catch (_) { return; }
      if (this.runs.get(session) !== r) return;
      if (rtc) this._heard(session, r, m);
      else this._said(session, r, m, { key, width: opts.width, height: opts.height, fps: opts.fps || 60 });
    });
    const b = opts.rect, at = { x: b.x, y: b.y, w: b.width, h: b.height }, what = { width: opts.width, height: opts.height, fps: opts.fps || 60, mbps: opts.mbps };
    // TdStream takes H.265 when the graphics card has it, as native/engine/screens.cpp: the codec picked is WebRTC's.
    if (rtc) this._say(r, { t: 'start', session, ...what, rect: at, codec: opts.codec === 'h264' ? 'h264' : 'h265', steady: !!opts.steady, detailSource: opts.detailSource || null, offer: opts.offer });
    else this._say(r, { op: 'share', key, ...what, h265: true, ...at });
    console.log(`[tdstream] session ${session} to ${c.name || 'the other device'}${rtc ? ' through WebRTC' : ''}: ${opts.width}x${opts.height}, ${opts.fps || 60} fps, up to ${opts.mbps} Mbps`);
    return true;
  }

  // True: it was one of ours.
  stop(session, tell) {
    const r = this.runs.get(session);
    if (!r) return false;
    this.runs.delete(session);
    r.proc.stdin.end(); // it lets go of the screen by itself
    const t = setTimeout(() => r.proc.kill(), 2000);
    r.proc.once('exit', () => clearTimeout(t));
    if (tell && this.link.status.state === 'connected') this.link.send({ t: r.rtc ? 'rtc2.stop' : 'tds.stop', session });
    return true;
  }

  // rtc2.answer, rtc2.ice and rtc.detail for one of ours. False: it isn't.
  tell(m) {
    const r = this.runs.get(m.session);
    if (!r) return false;
    if (r.rtc) this._say(r, m);
    return true;
  }

  // Through WebRTC it speaks as sender-renderer.js does.
  _heard(session, r, m) {
    if (m.t === 'rtc2.offer' || m.t === 'rtc2.ice') this.link.send(m);
    else if (m.status === 'failed' || m.status === 'ended') {
      if (!r.live) this.page = true;
      this._failed(session, m.error || 'No way to the other device', m.status);
    } else if (typeof m.status === 'string') {
      if (m.status === 'live' && !r.live) r.live = true, console.log(`[tdstream] session ${session}: there, through WebRTC`);
      this.on.state(session, { status: m.status, error: '' });
    } else if (!m.t) this.on.stats(session, { ...m, encoder: 'tdRTC' }); // which one it is, on Share screen
  }

  _say(r, m) { r.proc.stdin.write(JSON.stringify(m) + '\n'); }

  _said(session, r, m, o) {
    if (m.say === 'ready') this.link.send({ t: 'tds.offer', session, port: m.port, key: o.key, width: o.width, height: o.height });
    else if (m.say === 'live') {
      r.live = true;
      console.log(`[tdstream] session ${session}: there`);
      this.on.state(session, { status: 'live', error: '' });
    } else if (m.say === 'stats') {
      const fps = r.encoded === undefined ? o.fps : m.encoded - r.encoded;
      r.encoded = m.encoded;
      if (!r.told) console.log(`[tdstream] session ${session}: ${m.codec} ${m.hardware ? 'in hardware' : 'in software'}, ${Number(m.encodeMs).toFixed(1)} ms a picture, ${Number(m.rtt).toFixed(1)} ms there and back`);
      r.told = true;
      // What a freeze or a poor picture came from, for the log.
      const paused = (m.paused || 0) - (r.paused || 0), restarts = (m.restarts || 0) - (r.restarts || 0);
      r.paused = m.paused || 0; r.restarts = m.restarts || 0;
      if ((paused > 0 || restarts > 0) && (r.said = (r.said || 0) + 1) <= 200) console.log(`[tdstream] session ${session}: ${paused > 0 ? `the network paused for ${paused} ms, ` : ''}${restarts} new starts, ${Number(m.mbps).toFixed(1)} Mbps, ${(m.loss * 100).toFixed(1)}% lost, ${Number(m.rtt).toFixed(1)} ms there and back`);
      this.on.stats(session, { session, codec: m.codec, encoder: 'TdStream', hw: !!m.hardware, dropped: m.left, fps, mbps: Math.round(m.mbps * 10) / 10, rttMs: Math.round(m.rtt * 10) / 10, loss: m.loss, width: o.width, height: o.height });
    } else if (m.say === 'failed') {
      if (!r.live) this.off = true; // no way for it, or no encoder here: today's way
      this._failed(session, (m.why === 'capture' ? 'Capturing: ' : '') + m.error);
    }
  }

  _failed(session, error, status = 'failed') {
    const r = this.runs.get(session);
    if (!r) return;
    console.warn(`[tdstream] session ${session} ended: ${error}${this.page ? '; the page from here on' : this.off ? '; WebRTC from here on' : ''}`);
    this.on.state(session, { status, error }); // pcscreen.js stops it and starts again in a while
  }
}

module.exports = TdSend;
