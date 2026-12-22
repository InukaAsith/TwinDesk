// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's one object: discovery, the session and what it carries (clipboard, files, the
// computer's notifications, its screen and sound, the remote). To the computers this is a phone
// that says caps ['harmony'] in phone.info (shared/ui-kinds.js), as TwinDesk TV says 'tv'.
import type { Platform } from './platform';
import type { Host, Msg } from './proto';
import { CAP, CLIP_MAX_BYTES, isHex, PHONE_GRACE_MS, randomHex, str } from './proto';
import { Link } from './link';
import { CONTROLS, DEFAULTS, KEYS } from './pad';
import { Files } from './files';
import { Nearby } from './nearby';
import type { Found } from './nearby';

const RETRY_MS = 3000;
const FINAL = ['local', 'identity', 'bad_token', 'released', 'replaced', 'asleep'];

// The switches shared with the computer (pair.sync), told from this side: out = ours there, in =
// theirs here. A direction not listed isn't possible here.
const SYNC: Record<string, string[]> = {
  clipboard: ['out', 'in'],
  notifs: ['in'], // HarmonyOS lets no app read the others' notifications
  audio: ['in'],
  remote: ['out'],
  files: ['out'],
};
const VALUES: Record<string, string> = { pace: 'fast', res: '1080' };

export interface HubEvents {
  onChange(): void;
  onClip(text: string): void; // the computer's copy
  onNotif(id: string, app: string, title: string, body: string): void;
  onPage(page: string, json: string): void; // to the web page: 'viewer', 'remote', 'audio'
  onSession(on: boolean): void;
}

export class Hub {
  link: Link;
  files: Files;
  nearby: Nearby;
  screen: Msg | null = null; // the computer's screen.state
  remoteAllowed: boolean | null = null;
  lastClip = '';
  private p: Platform;
  private ev: HubEvents;
  private deviceId: string;
  private defName: string;
  private info: Msg = {};
  private infoJson = '';
  private retryUntil = 0;
  private retry: any = 0;
  private away = false; // ended on purpose, here or there: opening the app doesn't undo it
  private viewing = false;
  private wantStart = false;
  private startedByUs = false;
  private streamInfo: Msg | null = null;

  constructor(p: Platform, ev: HubEvents, defName: string) {
    this.p = p;
    this.ev = ev;
    this.defName = defName;
    let id = p.getString('deviceId', '');
    if (!isHex(id, 32, 32)) { id = randomHex(p, 16); p.setString('deviceId', id); }
    this.deviceId = id;
    const me = () => ({ id: this.deviceId, name: this.name });
    this.nearby = new Nearby(me);
    this.nearby.onChange = () => this.ev.onChange();
    this.nearby.onInvite = (f: Found) => this.invited(f);
    this.link = new Link(p, me, {
      onChange: () => this.ev.onChange(),
      onPaired: (h: Host) => { this.putHost(h); this.nearby.clearInvite(h.id); },
      onWelcome: (h: Host) => this.welcome(h),
      onMessage: (t: string, m: Msg) => this.message(t, m),
      onClosed: (h: Host, code: string) => this.closed(h, code),
    });
    this.files = new Files(p, this.link);
    this.link.busyHere = () => this.viewing || this.files.busy;
  }

  // ---- what is kept ----

  get name(): string { return this.p.getString('deviceName', '') || this.defName; }
  set name(v: string) { this.p.setString('deviceName', v.trim().slice(0, 64)); this.ev.onChange(); }

  hosts(): Host[] {
    try {
      const l = JSON.parse(this.p.getString('hosts', '[]'));
      return Array.isArray(l) ? l.filter((h: any) => h && h.id && h.token && isHex(h.fp, 64, 64)) : [];
    } catch (e) { return []; }
  }

  private putHost(h: Host): void {
    this.p.setString('hosts', JSON.stringify([h, ...this.hosts().filter((x) => x.id !== h.id)]));
  }

  forget(id: string): void {
    if (this.link.host && this.link.host.id === id) { this.disconnect(); this.link.host = null; }
    this.p.setString('hosts', JSON.stringify(this.hosts().filter((x) => x.id !== id)));
    this.p.setString('sync.' + id, '');
    this.ev.onChange();
  }

  // ---- connecting ----

  connect(h: Host): void {
    const f = this.nearby.get(h.id);
    if (f) { h.address = f.address; h.port = f.port; }
    this.stopRetry();
    this.away = false;
    this.link.connect(h);
  }

  pair(address: string, port: number, name: string): void { this.stopRetry(); this.away = false; this.link.startPairing(address, port, name); }

  disconnect(): void { this.stopRetry(); this.away = true; this.link.disconnect(); }

  // The app opened: the computer used last, at its last address.
  auto(): void {
    const h = this.hosts()[0];
    if (h && !this.away && this.link.state === 'idle' && !this.link.pair && !this.retry) this.connect(h);
  }

  private stopRetry(): void { clearTimeout(this.retry); this.retry = 0; this.retryUntil = 0; }

  // The person clicked this device on a computer: a paired one is connected to, another one is shown.
  private invited(f: Found): void {
    const h = this.hosts().find((x) => x.id === f.id);
    if (!h || (this.link.host && this.link.host.id === h.id && (this.link.connected || this.link.state === 'connecting'))) return;
    this.connect(h);
  }

  private welcome(h: Host): void {
    this.retryUntil = Date.now() + PHONE_GRACE_MS;
    this.putHost(h);
    this.nearby.clearInvite(h.id);
    this.screen = null;
    this.streamInfo = null;
    this.remoteAllowed = null;
    this.files.onWelcome();
    this.sendInfo();
    this.link.send({ t: 'pair.sync', feature: 'notifs', dir: 'out', on: false });
    this.policies();
    this.ev.onSession(true);
    this.ev.onChange();
  }

  private closed(h: Host, code: string): void {
    this.files.onClosed();
    this.screen = null;
    this.startedByUs = false;
    this.page('viewer', { t: 'stream.stop' });
    this.page('audio', { t: 'audio.stop' });
    if (code === 'bad_token') this.p.setString('hosts', JSON.stringify(this.hosts().filter((x) => x.id !== h.id)));
    // Dropped by accident: back within the computer's grace.
    if (FINAL.indexOf(code) < 0 && Date.now() < this.retryUntil) {
      clearTimeout(this.retry);
      this.retry = setTimeout(() => {
        this.retry = 0;
        if (this.link.state === 'idle' && !this.link.pair && Date.now() < this.retryUntil) {
          const f = this.nearby.get(h.id);
          if (f) { h.address = f.address; h.port = f.port; }
          this.link.connect(h);
        } else this.ev.onSession(false);
      }, RETRY_MS);
    } else {
      this.stopRetry();
      if (code !== 'local' && FINAL.indexOf(code) >= 0) this.away = true;
      this.ev.onSession(false);
    }
    this.ev.onChange();
  }

  // What the computer shows of this device (model, maker, release, battery, charging, display, app).
  setInfo(json: string): void {
    if (json === this.infoJson) return;
    this.infoJson = json;
    this.info = JSON.parse(json);
    this.sendInfo();
  }

  private sendInfo(): void { this.link.send({ ...this.info, t: 'phone.info', platform: CAP, caps: [CAP] }); }

  // ---- the shared switches ----

  private syncKey(): string { return 'sync.' + (this.link.host ? this.link.host.id : ''); }
  private syncAll(): Record<string, boolean> {
    try { return JSON.parse(this.p.getString(this.syncKey(), '') || '{}'); } catch (e) { return {}; }
  }

  on(feature: string, dir: string): boolean { return this.syncAll()[`${feature}.${dir}`] === true; }

  private adopt(feature: string, dir: string, on: boolean): void {
    if (!SYNC[feature] || SYNC[feature].indexOf(dir) < 0) return;
    const all = this.syncAll();
    all[`${feature}.${dir}`] = on;
    this.p.setString(this.syncKey(), JSON.stringify(all));
  }

  setOn(feature: string, dir: string, on: boolean): void {
    this.adopt(feature, dir, on);
    this.link.send({ t: 'pair.sync', feature, dir, on });
    this.policies();
    this.ev.onChange();
  }

  value(k: string): string { return this.p.getString('value.' + k, VALUES[k] || ''); }

  private policies(): void {
    this.link.send({ t: 'clip.policy', accept: this.on('clipboard', 'in'), images: false });
    this.link.send({ t: 'notif.policy', accept: this.on('notifs', 'in') });
    this.link.send({ t: 'audio.policy', accept: this.on('audio', 'in') });
    if (!this.on('audio', 'in')) this.page('audio', { t: 'audio.stop' });
  }

  private onSync(m: Msg): void {
    const value = (k: string, v: any) => {
      if (VALUES[k] !== undefined && (typeof v === 'string' || typeof v === 'number')) this.p.setString('value.' + k, String(v));
    };
    if (m.key !== undefined) value(str(m.key, 40), m.value);
    else if (m.all && typeof m.all === 'object') {
      const vals = m.all.values;
      if (vals && typeof vals === 'object') for (const k of Object.keys(vals)) value(k, vals[k]);
      for (const f of Object.keys(SYNC)) {
        const v = m.all[f];
        if (v && typeof v === 'object') { this.adopt(f, 'out', v.in === true); this.adopt(f, 'in', v.out === true); }
      }
    } else if (m.dir === 'out' || m.dir === 'in') this.adopt(str(m.feature, 40), m.dir === 'out' ? 'in' : 'out', m.on === true);
    this.policies();
    this.ev.onChange();
  }

  // ---- the session's messages ----

  private message(t: string, m: Msg): void {
    if (this.files.onMessage(t, m)) return;
    switch (t) {
      case 'pair.sync': return this.onSync(m);
      case 'clip': {
        const text = typeof m.text === 'string' ? m.text : '';
        if (!text || !this.on('clipboard', 'in') || this.p.utf8(text).length > CLIP_MAX_BYTES) return;
        this.lastClip = text;
        this.ev.onClip(text);
        return this.ev.onChange();
      }
      case 'notif': {
        if (!this.on('notifs', 'in')) return;
        const body = [str(m.subtitle, 200), str(m.body, 1000)].filter((x) => x).join('\n');
        return this.ev.onNotif(str(m.id, 200), str(m.appName, 80) || str(m.app, 80), str(m.title, 300), body);
      }
      case 'remote.state':
        this.remoteAllowed = m.allowed === true;
        this.page('remote', m);
        return this.ev.onChange();
      case 'screen.state':
        this.screen = m;
        this.page('viewer', m);
        if (this.wantStart) this.startScreen();
        return this.ev.onChange();
      case 'stream.info': this.streamInfo = m; return this.page('viewer', m);
      case 'rtc.offer': case 'rtc.ice': case 'stream.stop': return this.page('viewer', m);
      default:
        if (t.indexOf('audio.') === 0 && m.dir === 'm2w' && (t === 'audio.stop' || this.on('audio', 'in'))) this.page('audio', m);
    }
  }

  // ---- clipboard ----

  sendClip(text: string): boolean {
    if (!text || this.p.utf8(text).length > CLIP_MAX_BYTES) return false;
    return this.link.send({ t: 'clip', text });
  }

  // ---- the web pages (viewer.html, remote.html, audio.html) ----

  private page(name: string, m: Msg): void { this.ev.onPage(name, JSON.stringify(m)); }

  // What a page sends (window.TD.send): only the messages these pages have a use for.
  fromPage(page: string, json: string): void {
    let m: Msg;
    try { m = JSON.parse(json); } catch (e) { return; }
    const t = str(m && m.t, 60);
    if (/^(rtc|in|screen|stream|remote|audio)\./.test(t)) this.link.send(m);
    else this.p.log(`${page}: "${t}" isn't sent`);
  }

  // w, h: this screen in pixels, landscape: the shape the computer gives Extend.
  viewerOpened(w: number, h: number): void {
    this.viewing = true;
    this.link.wake();
    this.page('viewer', { t: 'opts', name: this.link.host ? this.link.host.name : '', sound: true, pacing: this.value('pace'), touch: 'direct', speed: 1, tap: true, pen: true, penFast: false });
    if (this.streamInfo) this.page('viewer', this.streamInfo);
    if (this.screen) this.page('viewer', this.screen);
    this.link.send({ t: 'screen.policy', accept: true, width: Math.max(w, h), height: Math.min(w, h) });
    if (this.screen) this.startScreen(); else this.wantStart = true;
  }

  viewerClosed(): void {
    if (!this.viewing) return;
    this.viewing = false;
    this.wantStart = false;
    this.link.send({ t: 'screen.policy', accept: false });
    if (this.startedByUs && this.screen && this.screen.on === true) this.link.send({ t: 'screen.ctl', share: false });
    this.startedByUs = false;
  }

  private startScreen(): void {
    this.wantStart = false;
    const s = this.screen;
    if (!this.viewing || !s || s.on === true || s.remote === false) return;
    const modes = this.screenModes;
    this.startedByUs = true;
    this.link.send({ t: 'screen.ctl', share: true, mode: modes.indexOf('mirror') >= 0 ? 'mirror' : modes[0] || 'mirror' });
  }

  get sharing(): boolean { return !!this.screen && this.screen.on === true; }
  get screenMode(): string { return this.screen ? str(this.screen.mode, 20) : ''; }
  get screenModes(): string[] {
    const m = this.screen && this.screen.modes;
    return Array.isArray(m) ? m.filter((x: any) => x === 'mirror' || x === 'extend') : ['mirror', 'extend'];
  }

  // The viewer's on-screen keyboard.
  keyboard(on: boolean): void { this.page('viewer', { t: 'keyboard', on }); }

  // Mirror or Extend, from the viewer's bar.
  pickMode(mode: string): void { this.link.send({ t: 'screen.ctl', share: true, mode }); }

  // mode: 'pad' (touchpad and keyboard), 'gamepad', 'voice', 'present', 'air'
  remoteOpened(mode: string, tr: (s: string) => string): void {
    this.link.wake();
    const pad: Record<string, string> = { ...DEFAULTS, ...this.padSet() };
    const h = this.link.host;
    this.page('remote', {
      t: 'opts', mode, name: h ? h.name : '', me: this.name, connected: this.link.connected, os: h ? h.os : '', ble: false,
      speed: 1, tap: true, flip: false, smooth: true, pad, layout: this.kept('remote.layout'), bt: false, btName: '',
      controls: CONTROLS.map((c) => [c[0], tr(c[1])]), keys: KEYS.map((k) => [k[0], tr(k[1])]),
    });
    this.link.send({ t: 'remote.hello' });
  }

  private kept(key: string): Msg {
    try { return JSON.parse(this.p.getString(key, '') || '{}'); } catch (e) { return {}; }
  }
  private padSet(): Msg { return this.kept('remote.pad'); }

  // The gamepad page's Keys and Edit layout.
  setPad(id: string, code: string): void {
    if (!CONTROLS.some((c) => c[0] === id) || !KEYS.some((k) => k[0] === code)) return;
    this.p.setString('remote.pad', JSON.stringify({ ...this.padSet(), [id]: code }));
  }
  resetPad(): void { this.p.setString('remote.pad', ''); }
  setLayout(json: string): void { if (json.length <= 32000) this.p.setString('remote.layout', json); }

  remoteClosed(): void { this.link.send({ t: 'remote.release' }); }
}
