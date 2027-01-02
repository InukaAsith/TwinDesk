// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ clipboard with a single device against today's {linux,windows}/clip.js and mac/clipboard.js, as clip.js does
// for Multi-device: the same copies, messages and answers, and everything each does has to be the same, step by step.
// node clipone.js <program> [conversations] [seed]
'use strict';

const path = require('path');
const { ROOT, EventEmitter, World, compare, png, PART } = require('./clipworld.js');
delete process.env.WAYLAND_DISPLAY; process.env.XDG_SESSION_TYPE = 'x11'; // linux/wlclip.js: Electron's clipboard, which is the world's
const CLIP = { linux: require(path.join(ROOT, 'linux/clip.js')), windows: require(path.join(ROOT, 'windows/clip.js')), mac: require(path.join(ROOT, 'mac/clipboard.js')).Clipboard };

// Today's looks at "Leave out passwords" after the clipboard has answered; the C++ goes by what it was at the copy, so that
// a password copied while it was on stays out.
for (const C of [CLIP.linux, CLIP.windows].map((x) => x.ClipboardSync || x.Clipboard || x)) {
  const was = C.prototype._queueNow;
  C.prototype._queueNow = function () { return was.call(Object.create(this, { cfg: { value: Object.create(this.cfg, { skipConcealed: { value: this.cfg.skipConcealed } }) } })); };
}

let sys = 'linux'; // the one that's played: they look at it
Object.defineProperty(process, 'platform', { get: () => ({ mac: 'darwin', windows: 'win32' }[sys] || 'linux') });

class One extends World {
  begin() {
    sys = this.sys;
    this.ctx = null; this.sessions = 0;
    const popup = (kind, p) => this.say(['popup', p]);
    if (this.sys === 'mac') {
      this.link = Object.assign(new EventEmitter(), {
        current: null, sendToClient: (m) => this.send(m), send: (ctx, m) => this.send(m), outbound: (ctx) => ctx.ws,
      });
      this.clip = new CLIP.mac(this.link, this.helper, () => ({ clipboard: this.set, files: this.state.files }), (ctx) => this.state.pairing || null);
      this.clip.on('change', () => this.say(['change']));
      this.clip.on('popup', popup);
      return;
    }
    this.link = Object.assign(new EventEmitter(), { status: { state: 'waiting' }, current: null, send: (m) => this.send(m) });
    Object.defineProperty(this.link, 'bufferedAmount', { get: () => this.state.backlog });
    this.clip = new CLIP[this.sys](this.link, () => this.set, () => this.say(['change']), { popup, peerName: () => this.name || 'the other device', frontExe: async () => this.state.front });
    this.clip.useHelper(this.helper);
    if (this.sys === 'linux') this.clip.images.o.popup = (kind, text, p) => popup(kind, p); // its words are told whole
  }
  send(m) {
    const ok = !!this.ctx && !this.state.deaf;
    this.say([ok ? 'send' : 'not sent', JSON.parse(JSON.stringify(m))]);
    return ok;
  }
  tell(m) { this.helper.emit('event', 'clipboard', m); }
  own(m) {
    const mac = this.sys === 'mac', state = this.state;
    switch (m.op) {
      case 'here':
        this.name = m.name; ++this.next;
        this.ctx = this.link.current = { n: ++this.sessions, name: m.name, get transport() { return state.ble ? 'ble' : 'lan'; }, get released() { return !!state.released[this.n]; }, ws: { readyState: 1, get bufferedAmount() { return state.backlog; } } };
        if (!mac) this.link.status.state = 'connected';
        this.link.emit(mac ? 'client' : 'welcome', this.ctx);
        break;
      case 'gone': this.ctx = this.link.current = null; if (!mac) this.link.status.state = 'waiting'; this.link.emit('closed'); break;
      case 'got': this.link.emit(mac ? `t:${m.m.t}` : m.m.t, m.m, this.ctx, m.old ? { readyState: 1 } : this.ctx.ws); break;
      case 'watching': this.helper.emit(m.on ? 'ready' : 'exit', { clipWatch: true }); break;
      case 'pairs': this.clip.checkQueuePair(); break;
    }
  }
}

// ---- conversations ----

function* talk(any, world) {
  const chance = (p) => any() < p, pick = (l) => l[Math.floor(any() * l.length)], n = (k) => Math.floor(any() * k);
  const { sys } = world, mac = sys === 'mac';
  const words = ['one', 'two', 'three', 'Grüße 💻', 'a\nb', 'x'.repeat(299) + '💻y', 'k'.repeat(3000), 'https://a.example/'];
  const text = () => (chance(0.04) ? 'z'.repeat(256 * 1024 + n(3) - 1) : chance(0.1) ? `t${n(1e6)}` : pick(words));
  const last = (way) => (mac ? world.clip[way === 'sent' ? 'lastSent' : 'lastReceived'] : world.clip.lastSync[way]) || 'one';
  const arrive = () => ({ op: 'here', name: !mac && chance(0.1) ? '' : pick(['PC', 'Phone']) }); // a Mac's always has one
  const policy = (images) => ({ op: 'got', m: { t: 'clip.policy', accept: true, images, queue: true } });
  const copy = () => {
    const o = { op: 'copy', tell: chance(0.85), concealed: chance(0.12), remote: mac && chance(0.15), initial: chance(0.08), files: mac && chance(0.08) };
    if (chance(0.62)) return { ...o, text: text(), formats: ['text/plain', 'text/html'].slice(0, 1 + n(2)) };
    if (chance(0.1)) return { ...o, text: '', formats: [] };
    return { ...o, png: png(n(6), chance(0.15) ? PART * (1 + n(2)) + n(3) : 60).toString('base64'), huge: chance(0.04), formats: chance(0.8) ? ['image/png'] : ['text/html', 'image/png'] };
  };
  let half = null; // a picture coming in
  const pictureIn = () => {
    const b = chance(0.1) ? png(n(6), 60, [1, 1], 'BAD') : chance(0.08) ? png(n(6), 60, pick([[50000, 50000], [0, 5]])) : chance(0.05) ? Buffer.alloc(60) : png(n(6), chance(0.3) ? PART * (1 + n(2)) + n(100) : 60);
    const m = { t: 'clip.image', id: `p${n(1e6)}`, w: pick([0, 40, 70000, -5, 3.7]), h: pick([0, 30, undefined]) };
    if (chance(0.3)) m.shot = true;
    if (chance(0.25)) return { op: 'got', m: { ...m, png: chance(0.1) ? pick(['', '!!', 'iVBOR']) : b.toString('base64') } };
    half = { pic: m.id, b, i: 0, parts: Math.ceil(b.length / PART) };
    return { op: 'got', m: { ...m, bytes: chance(0.05) ? pick([5, 1e9, 60.5, null]) : b.length, parts: chance(0.04) ? 7 : half.parts } };
  };
  const partIn = () => {
    const p = half, i = chance(0.06) ? p.i + 1 : p.i;
    let b = p.b.subarray(p.i * PART, (p.i + 1) * PART);
    if (chance(0.05)) b = b.subarray(0, b.length - 1);
    if (++p.i >= p.parts) half = null;
    return { op: 'got', m: { t: 'clip.image.part', id: chance(0.03) ? 'other' : p.pic, i, data: b.toString('base64') } };
  };
  if (mac || chance(0.1)) yield { op: 'set', set: {}, apply: true };
  if (chance(0.9)) { yield arrive(); yield policy(chance(0.8)); }
  for (let k = 0; k < 60; k++) {
    const on = !!world.ctx, r = any();
    if (half && on && chance(0.7)) {
      // A picture takes a while to open: more comes meanwhile (no copy here: see clip.js).
      const ops = [partIn()];
      while (chance(0.6)) ops.push(pick([() => ({ op: 'switch', why: pick(['switch', 'request']) }), () => ({ op: 'got', m: { t: 'clip', text: text() } }), () => policy(chance(0.7)),
        () => ({ op: 'pin', n: n(4), on: chance(0.5) }), () => ({ op: 'clear' }), () => ({ op: 'again', n: n(4) }), () => ({ op: 'got', m: { t: 'clip.request' } })])());
      yield ops.length > 1 ? { op: 'meanwhile', ops } : ops[0];
    }
    else if (r < 0.24) { yield copy(); if (chance(0.45)) yield { op: 'switch', why: pick(['switch', 'request', 'instant']) }; }
    else if (r < 0.4) yield { op: 'pass', ms: pick([1, 15, 60, 400, 500, 501, 1200, 2000, 3000, 4100, 61000]) };
    else if (r < 0.52 && on) yield { op: 'got', m: { t: 'clip', text: chance(0.04) ? pick([null, 5, undefined]) : chance(0.15) ? last('sent') : chance(0.1) ? last('received') : text() } };
    else if (r < 0.58 && on) yield pictureIn();
    else if (r < 0.62 && on) yield { op: 'got', old: chance(0.15), m: { t: 'clip.policy', accept: pick([true, true, true, false, undefined]), images: pick([true, true, false, 1]), queue: pick([true, true, false]) } };
    else if (r < 0.66 && on) yield { op: 'got', old: chance(0.15), m: { t: 'clip.queue', items: chance(0.1) ? pick([null, [], [null, {}, { text: '' }]]) : Array.from({ length: 1 + n(chance(0.1) ? 60 : 4) }, () => ({ text: text(), at: pick([world.time - 5000, world.time + 9e6, 0, undefined, null]) })) } };
    else if (r < 0.68 && on) yield { op: 'got', m: { t: 'clip.request' } };
    else if (r < 0.75) {
      if (on) {
        yield { op: 'gone' }; half = null;
        if (chance(0.15)) yield { op: 'state', state: { released: { [world.sessions]: true } } };
        for (let i = n(4); i--;) { yield copy(); if (chance(0.5)) yield { op: 'pass', ms: pick([500, 2000, 4100]) }; }
      } else { yield arrive(); if (chance(0.9)) yield policy(true); }
    }
    else if (r < 0.8) { const s = pick([{ mode: 'instant' }, { mode: 'switch' }, { send: false }, { send: false }, { receive: false }, { enabled: false }, { images: false }, { images: true }, { historySize: n(6) }, { historyPaused: true }, { historyPaused: false }, { historyToTop: chance(0.5) }, { skipConcealed: chance(0.5) }, { queue: chance(0.5) }, { queueLatest: true }, { maxKB: pick([1, 2, 256]) }, { skipApps: ['bad.exe'] }]); yield { op: 'set', set: s, apply: chance(0.9) }; if (chance(0.5)) yield { op: 'set', set: { enabled: true, send: true, receive: true, historySize: 5, historyPaused: false }, apply: true }; }
    else if (r < 0.84) { yield { op: 'state', state: pick([{ ble: chance(0.5) }, { backlog: chance(0.5) ? 6e5 : 0 }, { deaf: chance(0.5) }, { front: pick(['Bad.EXE', 'good.exe', '']) }, { files: pick([{}, { shortcuts: true, copyKeys: pick(['Control+Alt+C', 'Super+Scrolllock', '']), pasteKeys: 'Command+Shift+V' }]) }, { pairing: pick(['p1', 'p2', '']) }]) }; if (mac && chance(0.6)) yield { op: 'pairs' }; }
    else if (r < 0.88) yield { op: 'board', hold: chance(0.6), lost: chance(0.3), anew: chance(0.4) };
    else if (r < 0.9) yield { op: 'quiet', text: pick(['one', 'two', '']) };
    else if (r < 0.93) yield { op: 'again', n: n(5) };
    else if (r < 0.95) yield { op: 'pin', n: n(5), on: chance(0.7) };
    else if (r < 0.96) yield { op: 'clear' };
    else if (r < 0.97 && !mac) yield { op: 'request' };
    else if (r < 0.98 && sys === 'windows') yield { op: 'watching', on: chance(0.5) };
    if (chance(0.03)) yield { op: 'kept', max: pick([5, 1, 20]), items: Array.from({ length: n(5) }, () => ({ dir: pick(['in', 'out']), at: world.time - n(5000), text: text(), size: n(99), ...(chance(0.2) ? { pinned: true } : {}) })).sort((x, y) => y.at - x.at) };
    while (world.asked.length && chance(0.6)) yield { op: 'answer', n: 1 + n(3), fails: chance(0.1) };
  }
  yield { op: 'board' };
  yield { op: 'answer', n: 1000 };
  yield { op: 'pass', ms: 5000 };
}

const begin = (any, sys) => {
  const chance = (p) => any() < p;
  return { op: 'begin', sys, backlog: 0, ble: false, deaf: false, front: '', files: {}, pairing: 'p1', released: {},
    set: { enabled: true, send: true, receive: true, images: chance(0.85), mode: chance(0.6) ? 'instant' : 'switch', historySize: 5, maxKB: 256, skipConcealed: chance(0.8), queueLatest: chance(0.4), queue: true } };
};

compare({ World: One, begin, talk, what: 'clipone' });
