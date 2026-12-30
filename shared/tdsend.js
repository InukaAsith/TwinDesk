// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's screen through TdStream (docs/tdstream.md), sent by native/screen's tdscreen, to a device whose hello
// said tds: 1. For TwinDesk 4's preview, where the engine is still this one: without
// the program there's none of this. When its packets don't get through, the session goes on with WebRTC (sender.js). The picture only: no sound yet.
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
    this.off = false; // its packets don't get through here: WebRTC until the next session, or another way to it
    for (const ev of ['welcome', 'transport']) link.on(ev, () => { this.off = false; });
    link.on('tds.answer', (m) => {
      const r = this.runs.get(m.session), c = link.current;
      if (r && c && Number.isInteger(m.port) && m.port > 0 && m.port < 65536) this._say(r, { op: 'peer', ip: TdSend.ip(c), port: m.port });
    });
    link.on('tds.leave', (m) => {
      const r = this.runs.get(m.session);
      if (!r) return;
      if (!r.live && m.why) this.off = true;
      this._failed(m.session, 'The other device doesn’t get the picture' + (typeof m.why === 'string' ? ': ' + m.why.slice(0, 200) : ''));
    });
  }

  static ip(c) { return String(c.address || '').replace(/^::ffff:/, ''); }

  // opts as Sender.start's. False: not this way.
  start(session, opts) {
    const c = this.link.current;
    if (this.off || !c || !c.tds || c.transport === 'ble' || !opts.rect || !opts.offer || opts.offer.kind !== 'screen') return false;
    const key = crypto.randomBytes(32).toString('hex'), r = { proc: spawn(PROGRAM, ['share'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), live: false };
    this.runs.set(session, r);
    const { proc } = r, over = (e) => { if (this.runs.get(session) === r) this._failed(session, 'Capturing: ' + e); };
    proc.stdin.on('error', () => {});
    proc.on('error', (e) => { this.off = true; over(e.message); });
    proc.on('exit', (code) => over(`tdscreen ended (${code})`));
    proc.stderr.on('data', (d) => console.warn('[tdstream]', String(d).trim().slice(0, 300)));
    require('readline').createInterface({ input: proc.stdout }).on('line', (l) => {
      let m;
      try { m = JSON.parse(l); } catch (_) { return; }
      if (this.runs.get(session) === r) this._said(session, r, m, { key, width: opts.width, height: opts.height, fps: opts.fps || 60 });
    });
    const b = opts.rect;
    this._say(r, { op: 'share', key, width: opts.width, height: opts.height, fps: opts.fps || 60, mbps: opts.mbps, h265: true, x: b.x, y: b.y, w: b.width, h: b.height });
    console.log(`[tdstream] session ${session} to ${c.name || 'the other device'}: ${opts.width}x${opts.height}, ${opts.fps || 60} fps, up to ${opts.mbps} Mbps`);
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
    if (tell && this.link.status.state === 'connected') this.link.send({ t: 'tds.stop', session });
    return true;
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
      this.on.stats(session, { session, codec: m.codec, encoder: 'TdStream' + (m.hardware ? '' : ' (software)'), fps, mbps: Math.round(m.mbps * 10) / 10, rtt: m.rtt, loss: m.loss, width: o.width, height: o.height });
    } else if (m.say === 'failed') {
      if (!r.live) this.off = true; // no way for it, or no encoder here: today's way
      this._failed(session, (m.why === 'capture' ? 'Capturing: ' : '') + m.error);
    }
  }

  _failed(session, error) {
    const r = this.runs.get(session);
    if (!r) return;
    console.warn(`[tdstream] session ${session} ended: ${error}${this.off ? '; WebRTC from here on' : ''}`);
    this.on.state(session, { status: 'failed', error }); // pcscreen.js stops it and starts again in a while
  }
}

module.exports = TdSend;
