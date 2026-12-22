// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The session, as TwinDesk TV's Link.kt: a WSS client with the computer's certificate pinned,
// pairing as the initiator (6 digits on both), hello as a phone, pings, and quiet links
// (shared/quiet.js): while nothing is used on either side, one ping every five minutes.
import type { Platform } from './platform';
import type { Endpoint } from './https';
import { Ws } from './ws';
import { commitOf, isHex, OS, PING_MS, randomHex, sasCode, str, TIMEOUT_MS, VERSION } from './proto';
import type { Host, Msg } from './proto';

const QUIET_ACTIVE_MS = 15000;
const QUIET_PING_MS = 5 * 60 * 1000;
const QUIET_TIMEOUT_MS = 11 * 60 * 1000;

export interface Pairing {
  phase: string; // connecting | starting | code | waiting | failed
  address: string;
  port: number;
  name: string;
  code: string;
  error: string; // a text with {address}, {reason}, {code}: args
  args: Record<string, string>;
}

export interface LinkEvents {
  onChange(): void;
  onPaired(host: Host): void;
  onWelcome(host: Host): void;
  onMessage(t: string, m: Msg): void;
  onClosed(host: Host, code: string): void; // code: the computer's error, 'local', or ''
}

export class Link {
  state = 'idle'; // idle | connecting | connected | failed
  message = ''; // a text with {name}, {code}: messageArgs
  messageArgs: Record<string, string> = {};
  pair: Pairing | null = null;
  host: Host | null = null;
  rttMs = -1;
  busyHere: () => boolean = () => false;
  private p: Platform;
  private me: () => { id: string; name: string };
  private ev: LinkEvents;
  private ws: Ws | null = null;
  private mode = ''; // session | pair
  private nw = '';
  private seenFp = '';
  private fx = '';
  private lastRx = 0;
  private lastCode = '';
  private pinger: any = 0;
  private helloTimer: any = 0;
  private peerIdle = false;
  private saidIdle = false;
  private lastUse = 0;
  private quietSince = 0;
  private quietPing = 0;
  private quietEnd = 0;
  private probeAt = 0;
  private probed = false;

  constructor(p: Platform, me: () => { id: string; name: string }, ev: LinkEvents) {
    this.p = p;
    this.me = me;
    this.ev = ev;
  }

  get connected(): boolean { return this.state === 'connected'; }
  get queued(): number { return this.ws ? this.ws.queued : 0; }

  // Where this session's files go as their own requests; null: file.chunk only.
  get endpoint(): Endpoint | null {
    const h = this.host;
    return this.connected && this.fx && h ? { address: h.address, port: h.port, fp: h.fp, token: this.fx } : null;
  }

  connect(h: Host): void {
    if (this.ws && this.mode === 'session' && this.host && this.host.id === h.id) return;
    this.drop('local');
    this.pair = null;
    this.host = h;
    this.set('connecting', '');
    this.open('session', h.address, h.port, h.fp);
  }

  disconnect(): void {
    if (this.mode === 'session' && this.ws) this.raw({ t: 'bye' });
    this.drop('local');
    this.set('idle', '');
  }

  startPairing(address: string, port: number, name: string): void {
    this.drop('local');
    this.host = null;
    this.state = 'idle';
    this.message = '';
    this.pair = { phase: 'connecting', address, port, name, code: '', error: '', args: {} };
    this.ev.onChange();
    this.open('pair', address, port, '');
  }

  // The person saw the same code on both.
  confirmCode(): void {
    if (this.mode !== 'pair' || !this.pair || this.pair.phase !== 'code') return;
    this.raw({ t: 'pair.confirm' });
    this.pair = { ...this.pair, phase: 'waiting' };
    this.ev.onChange();
  }

  cancelPairing(): void {
    if (!this.pair) return;
    if (this.mode === 'pair') { this.raw({ t: 'pair.cancel' }); this.drop('local'); }
    this.pair = null;
    this.ev.onChange();
  }

  send(m: Msg): boolean {
    if (!this.connected || !this.ws) return false;
    if (this.quietSince && !this.probeAt) this.probeAt = Date.now();
    return this.ws.send(JSON.stringify(m));
  }

  // The app came on screen, or something began: out of quiet at once.
  wake(): void { this.lastUse = Date.now(); if (this.connected) this.beat(); }

  // ---- the socket ----

  private open(mode: string, address: string, port: number, pin: string): void {
    this.mode = mode;
    this.nw = '';
    this.seenFp = '';
    this.lastCode = '';
    const ws = new Ws(this.p);
    this.ws = ws;
    ws.onText = (s: string) => { if (this.ws === ws) this.onText(s); };
    ws.onClose = (why: string) => { if (this.ws === ws) this.onClose(why); };
    ws.connect(address, port, 5000, (fp: string) => { this.seenFp = fp; return !pin || fp === pin; })
      .then(() => { if (this.ws === ws) this.onOpen(); }, (e: Error) => { if (this.ws === ws) this.onClose(e.message); });
  }

  private raw(m: Msg): void { if (this.ws) this.ws.send(JSON.stringify(m)); }

  private onOpen(): void {
    this.lastRx = Date.now();
    if (this.mode === 'session') return this.hello();
    const me = this.me();
    this.nw = randomHex(this.p, 16);
    this.raw({ t: 'pair.start', v: VERSION, id: me.id, name: me.name, os: OS, commit: commitOf(this.p, this.nw), hm: 1 });
    if (this.pair) this.pair = { ...this.pair, phase: 'starting' };
    this.ev.onChange();
  }

  private hello(): void {
    const h = this.host;
    if (!h) return;
    const me = this.me();
    this.raw({ t: 'hello', v: VERSION, id: me.id, name: me.name, os: OS, token: h.token, fx: 1, hm: 1 });
    clearTimeout(this.helloTimer);
    this.helloTimer = setTimeout(() => { if (!this.connected) this.onClose('No answer'); }, TIMEOUT_MS);
  }

  private onText(s: string): void {
    let m: Msg;
    try { m = JSON.parse(s); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    this.lastRx = Date.now();
    const t = str(m.t, 60);
    switch (t) {
      case 'pair.nonce': return this.onNonce(m);
      case 'pair.ok': return this.onPairOk(m);
      case 'pair.cancel': return this.pairFailed('Pairing was cancelled on the computer.');
      case 'welcome': return this.onWelcome(m);
      case 'error': return this.onError(m);
      case 'ping': if (this.connected) this.raw({ t: 'pong', ts: m.ts }); return;
      case 'pong': if (typeof m.ts === 'number') this.rttMs = Math.max(0, Date.now() - m.ts); return;
      case 'idle': this.peerIdle = m.on === true; if (this.connected) this.beat(); return;
      default: if (this.connected) this.ev.onMessage(t, m);
    }
  }

  private onNonce(m: Msg): void {
    if (this.mode !== 'pair' || !this.pair || this.pair.phase !== 'starting') return;
    if (!isHex(m.nonce, 32, 128)) return this.pairFailed('The computer sent an invalid pairing response.');
    this.raw({ t: 'pair.reveal', nonce: this.nw });
    this.pair = { ...this.pair, phase: 'code', code: sasCode(this.p, this.seenFp, this.nw, m.nonce) };
    this.ev.onChange();
  }

  private onPairOk(m: Msg): void {
    const p = this.pair;
    if (this.mode !== 'pair' || !p || p.phase !== 'waiting') return; // never before the person confirmed here
    const token = str(m.token, 200), id = str(m.macId, 64);
    if (!token || !id) return this.pairFailed('The computer sent an invalid pairing response.');
    this.host = { id, name: str(m.macName, 64) || p.name, os: str(m.os, 10) || 'mac', address: p.address, port: p.port, fp: this.seenFp, token };
    this.pair = null;
    this.mode = 'session';
    this.ev.onPaired(this.host);
    this.set('connecting', '');
    this.hello();
  }

  private onWelcome(m: Msg): void {
    if (this.mode !== 'session' || this.connected || !this.host) return;
    clearTimeout(this.helloTimer);
    const name = str(m.macName, 64);
    if (name) this.host.name = name;
    this.fx = isHex(m.fx, 32, 32) ? m.fx : '';
    this.rttMs = -1;
    this.peerIdle = false;
    this.saidIdle = false;
    this.quietSince = 0;
    this.quietEnd = 0;
    this.quietPing = 0;
    this.probeAt = 0;
    this.probed = false;
    this.lastUse = Date.now();
    this.pinger = setInterval(() => this.beat(), PING_MS);
    this.set('connected', '');
    this.ev.onWelcome(this.host);
  }

  private onError(m: Msg): void {
    const code = str(m.code, 40);
    if (this.mode === 'pair') {
      return this.pairFailed(code === 'pair_refused' ? 'Pairing was refused.'
        : code === 'pair_timeout' ? 'Pairing timed out.'
        : code === 'busy' ? 'That computer is busy pairing with another device.'
        : code === 'version_mismatch' ? 'That computer runs a different version of TwinDesk. Update both devices.'
        : 'Pairing failed ({code}).', { code });
    }
    this.lastCode = code;
    this.messageArgs = { name: this.host ? this.host.name : '', code };
    this.message = code === 'bad_token' ? '{name} forgot this phone. Pair again.'
      : code === 'busy' ? str(m.message) || 'Busy with another device'
      : code === 'replaced' ? str(m.message) || 'Another device connected'
      : code === 'released' ? 'Disconnected from {name}'
      : code === 'asleep' ? '{name} is asleep'
      : 'Closed ({code})';
  }

  private pairFailed(error: string, args: Record<string, string> = {}): void {
    if (!this.pair) return;
    const p = this.pair;
    this.drop('local');
    this.pair = { ...p, phase: 'failed', error, args, code: '' };
    this.ev.onChange();
  }

  // Quiet links: what this side says, and the ping that is due.
  private beat(): void {
    if (!this.connected) return;
    const now = Date.now();
    const mine = !this.busyHere() && now - this.lastUse >= QUIET_ACTIVE_MS;
    if (mine !== this.saidIdle) { this.saidIdle = mine; this.raw({ t: 'idle', on: mine }); }
    const quiet = mine && this.peerIdle;
    if (quiet && !this.quietSince) this.quietSince = now;
    if (!quiet && this.quietSince) { this.quietSince = 0; this.quietEnd = now; this.probeAt = 0; this.probed = false; }
    const rx = Math.max(this.lastRx, this.quietEnd);
    if (!quiet) {
      if (now - rx > TIMEOUT_MS) return this.onClose('Not responding');
      return this.raw({ t: 'ping', ts: now });
    }
    if (this.probeAt) { // something went out while quiet: is anyone there?
      if (rx >= this.probeAt) { this.probeAt = 0; this.probed = false; }
      else if (!this.probed) { this.probed = true; this.quietPing = now; return this.raw({ t: 'ping', ts: now }); }
      else { if (now - this.probeAt > TIMEOUT_MS) this.onClose('Not responding'); return; }
    }
    if (now - rx > QUIET_TIMEOUT_MS) return this.onClose('Not responding');
    if (now - Math.max(this.quietPing, this.quietSince) >= QUIET_PING_MS) { this.quietPing = now; this.raw({ t: 'ping', ts: now }); }
  }

  private onClose(why: string): void {
    if (this.mode === 'pair') {
      const p = this.pair;
      if (p && p.phase !== 'failed') this.pairFailed(p.phase === 'connecting' ? 'Couldn’t connect to {address}{reason}.' : 'The connection closed.', { address: p.address, reason: '' });
      return;
    }
    const h = this.host, code = this.lastCode, said = this.message, args = this.messageArgs;
    this.drop('');
    if (why === 'identity') this.set('failed', '{name} looks different now. Forget it and pair again.', { name: h ? h.name : '' });
    else this.set('idle', said || why, args);
    if (h) this.ev.onClosed(h, why === 'identity' ? 'identity' : code);
  }

  // The socket and everything of its session. 'local': tell the features now (onClose does it otherwise).
  private drop(code: string): void {
    clearInterval(this.pinger);
    clearTimeout(this.helloTimer);
    const ws = this.ws, was = this.connected, h = this.host;
    this.ws = null;
    this.mode = '';
    this.fx = '';
    this.quietSince = 0;
    this.lastCode = '';
    if (was) this.state = 'idle';
    if (ws) ws.close();
    if (was && h && code) this.ev.onClosed(h, code);
  }

  private set(state: string, message: string, args: Record<string, string> = {}): void {
    this.state = state;
    this.message = message;
    this.messageArgs = args;
    this.ev.onChange();
  }
}
