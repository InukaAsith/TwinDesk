// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tailscale WebRTC relay: Android System WebView keeps mDNS hiding on and often fails to pair
// WebRTC ICE candidates over a /32 tun0 VPN interface when iceServers is empty. This starts a
// scoped TCP TURN relay (shared/turn.js) bound strictly to this computer's Tailscale IPv4 address
// (never 0.0.0.0 or the LAN) and hands it only to authenticated paired phones/tablets connected
// from a Tailscale address. It is kept in ctx.tailIce rather than ctx.ice so usb: !!c.ice stays
// false (only wired.js marks a device as plugged in over USB).
'use strict';

const { TurnThread } = require('./turn.js');
const Tailnet = require('./tailnet.js');
const P = require('./protocol.js');

const TAIL_TURN_PORT = 47803;
const cleanIp = (a) => String(a || '').replace(/^::ffff:/, '');
const localTailV4 = () => Tailnet.mine().find((a) => !a.includes(':')) || '';

class TailTurn {
  constructor({ port = TAIL_TURN_PORT, enabled = () => true } = {}) {
    this.port = port;
    this.enabled = enabled;
    this.host = '';
    this.turn = null;
    this.turnOk = false;
    this.starting = null;
  }

  eligible(ctx) {
    if (!ctx || !this.enabled()) return false;
    if (!P.isPhoneOs(ctx.os) || ctx.transport === 'ble') return false;
    const peer = cleanIp(ctx.address);
    return Tailnet.isTailnet(peer) && !!localTailV4();
  }

  _start(host) {
    if (this.turn && this.host === host && this.starting) return this.starting;
    if (this.turn) {
      this.turn.stop();
      this.turn = null;
      this.turnOk = false;
      this.starting = null;
    }
    this.host = host;
    const turn = new TurnThread({ port: this.port, host });
    this.turn = turn;
    this.starting = turn.start().then(() => {
      if (this.turn !== turn) return;
      this.turnOk = true;
      console.log(`[tailturn] relay listening on ${host}:${this.port} (Tailscale only)`);
    }, (e) => {
      if (this.turn !== turn) return;
      console.warn(`[tailturn] relay on ${host}:${this.port} failed: ${e.message}`);
      this.turn = null;
      this.turnOk = false;
      this.starting = null;
    });
    return this.starting;
  }

  // Called during server.authenticate() before sending welcome/offers to a Tailscale device.
  // Returns a Promise while the worker starts, or null when already ready or not applicable.
  waitFor(ctx) {
    if (!this.eligible(ctx)) return null;
    const host = localTailV4();
    if (!host) return null;
    if (this.turn && this.host === host && this.turnOk) return null;
    return this._start(host);
  }

  // Synchronous RTCConfiguration getter for server.authenticate().
  iceFor(ctx) {
    if (!this.eligible(ctx)) return null;
    const host = localTailV4();
    if (!this.turn || !this.turnOk || this.host !== host) return null;
    console.log(`[tailturn] offering relay ${host}:${this.port} to ${ctx.name || ctx.deviceId} (${cleanIp(ctx.address)})`);
    return this.turn.ice();
  }

  stop() {
    if (this.turn) this.turn.stop();
    this.turn = null;
    this.turnOk = false;
    this.starting = null;
    this.host = '';
  }
}

module.exports = { TailTurn, TAIL_TURN_PORT };
