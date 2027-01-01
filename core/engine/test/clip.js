// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ clipboard against today's Multi-device one of Linux, Windows and the Mac: the same copies, messages and
// answers at the same made-up times, and what each sends, writes, lists and logs has to be the same, step by step.
// node clip.js <program> [conversations] [seed]
'use strict';

const path = require('path');
const { ROOT, EventEmitter, World, compare, png, PART } = require('./clipworld.js');
const { Mesh } = require(path.join(ROOT, 'shared/mesh.js'));
const CLIP = { linux: require(path.join(ROOT, 'linux/mesh/clip.js')), windows: require(path.join(ROOT, 'windows/mesh/clip.js')), mac: require(path.join(ROOT, 'mac/mesh/clipboard.js')).Clip };

class Many extends World {
  begin({ watched }) {
    Object.assign(this, { sockets: {}, handlers: {} });
    const mesh = this.mesh = new Mesh({ selfId: 'me' });
    const sess = (id) => (this.sockets[id] ? { bufferedAmount: this.state.backlog[id] || 0, transport: this.state.ble[id] ? 'ble' : 'lan', outbound: () => this.sockets[id] } : null);
    const popup = (kind, p) => this.say(['popup', p]);
    const o = {
      bus: {
        on: (t, fn) => { this.handlers[t] = fn; }, onPeer: (e, fn) => { this.handlers[`peer ${e}`] = fn; },
        send: (id, m) => this.send(id, m), connectedIds: () => mesh.peers().map((p) => p.id), selectedId: () => (mesh.peers()[0] || {}).id || null,
      },
      mesh, clipboard: this.board, session: sess, onChange: () => this.say(['change']), popup: (k, t) => popup(k, t),
      getSettings: () => (this.sys === 'mac' ? { clipboard: this.set } : this.set),
      consent: this.state.pairs ? { get: (id, f, dir) => { const p = (this.state.pairs[id] || {})[dir]; return typeof p === 'boolean' ? p : !!this.set[dir === 'out' ? 'send' : 'receive']; } } : null,
      frontExe: async () => this.state.front, helper: this.helper, activePair: (id) => this.state.pairing[id], knownPair: (id, p) => this.state.pairing[id] === p,
    };
    const c = this.clip = new CLIP[this.sys](o);
    if (this.sys === 'mac') { c.on('change', o.onChange); c.on('popup', popup); }
    if (this.sys === 'windows') { c.useHelper(this.helper); c.watched = !!watched; }
  }
  send(id, m) {
    const ok = !!this.mesh.get(id) && !this.state.deaf[id];
    this.say([ok ? 'send' : 'not sent', id, JSON.parse(JSON.stringify(m))]);
    return ok;
  }
  tell(m) {
    if (this.sys === 'mac') this.clip.onLocalCopy({ concealed: !!m.concealed, remote: !!m.remote, initial: !!m.initial });
    else this.helper.emit('event', 'clipboard');
  }
  own(m) {
    const id = m.id;
    switch (m.op) {
      case 'here': this.mesh.addPeer({ id, name: m.name, os: 'win', mesh: m.mesh, send: (x) => this.send(id, x) }); this.sockets[id] = {}; ++this.next; this.handlers['peer welcome'](id, {}); break;
      case 'gone': this.mesh.removePeer(id); delete this.sockets[id]; this.handlers['peer closed'](id); break;
      case 'forgotten': if (this.handlers['peer forgotten']) this.handlers['peer forgotten'](id); break;
      case 'got': if (this.handlers[m.m.t]) this.handlers[m.m.t](m.m, id, m.old ? {} : this.sockets[id]); break;
    }
  }
}

// ---- conversations ----

function* talk(any, world) {
  const chance = (p) => any() < p, pick = (l) => l[Math.floor(any() * l.length)], n = (k) => Math.floor(any() * k);
  const words = ['one', 'two', 'three', 'Grüße 💻', 'a\nb', 'x'.repeat(299) + '💻y', 'k'.repeat(3000), 'https://a.example/'];
  const text = () => (chance(0.04) ? 'z'.repeat(256 * 1024 + n(3) - 1) : chance(0.1) ? `t${n(1e6)}` : pick(words));
  const ids = ['aaaaaaaaaaaa', 'b', 'c', 'd'], seqs = {};
  const here = () => world.mesh.peers().map((p) => p.id);
  const arrive = (id) => ({ op: 'here', id, name: id === 'c' ? '' : `PC ${id}`, mesh: id !== 'd' });
  const copy = () => {
    const o = { op: 'copy', tell: chance(0.85) && world.sys !== 'linux', concealed: chance(0.12), remote: world.sys === 'mac' && chance(0.12), initial: chance(0.08) };
    if (chance(0.62)) return { ...o, text: text(), formats: ['text/plain', 'text/html'].slice(0, 1 + n(2)) };
    if (chance(0.1)) return { ...o, text: '', formats: [] };
    return { ...o, png: png(n(6), chance(0.15) ? PART * (1 + n(2)) + n(3) : 60).toString('base64'), huge: chance(0.04), formats: chance(0.8) ? ['image/png'] : ['text/html', 'image/png'] };
  };
  const stamp = () => {
    const o = pick([...ids, 'far', 'me']), was = seqs[o] || (seqs[o] = 1000);
    const m = { o, s: chance(0.2) ? was - n(4) : ++seqs[o], d: ids.filter(() => chance(0.4)), h: pick([0, 0, 1, 8, 9]) };
    if (chance(0.8)) m.ts = world.time + pick([0, 5, -20, -3000, -6000, 4000, 3e6, -3e6]) + n(5);
    if (chance(0.03)) m.ts = pick([0, -1, 2 ** 53, 'x', null]);
    if (chance(0.2)) m.on = pick(['Far PC', '', 5, 'n'.repeat(120)]);
    return m;
  };
  let half = null; // a picture coming in
  const pictureIn = (id) => {
    const b = chance(0.1) ? png(n(6), 60, [1, 1], 'BAD') : chance(0.08) ? png(n(6), 60, pick([[50000, 50000], [0, 5]])) : chance(0.05) ? Buffer.alloc(60) : png(n(6), chance(0.3) ? PART * (1 + n(2)) + n(100) : 60);
    const m = { t: 'clip.image', id: `p${n(1e6)}`, w: pick([0, 40, 70000, -5, 3.7]), h: pick([0, 30, undefined]) };
    if (chance(0.3)) m.shot = true;
    if (chance(0.6)) Object.assign(m, { ts: world.time + pick([0, 50, -4000, 9e5]), o: pick([id, 'far', 'me']) });
    if (chance(0.25)) return { op: 'got', id, m: { ...m, png: chance(0.1) ? pick(['', '!!', 'iVBOR']) : b.toString('base64') } };
    half = { id, pic: m.id, b, i: 0, parts: Math.ceil(b.length / PART) };
    return { op: 'got', id, m: { ...m, bytes: chance(0.05) ? pick([5, 1e9, 60.5, null]) : b.length, parts: chance(0.04) ? 7 : half.parts } };
  };
  const partIn = () => {
    const p = half, i = chance(0.06) ? p.i + 1 : p.i, end = p.i + 1 >= p.parts;
    let b = p.b.subarray(p.i * PART, (p.i + 1) * PART);
    if (chance(0.05)) b = b.subarray(0, b.length - 1);
    if (++p.i >= p.parts) half = null;
    return { op: 'got', id: p.id, m: { t: 'clip.image.part', id: chance(0.03) ? 'other' : p.pic, i, data: b.toString(end && chance(0.3) ? 'base64url' : 'base64') } };
  };
  if (chance(0.9)) yield arrive('aaaaaaaaaaaa');
  if (chance(0.6)) yield arrive('b');
  for (const id of here()) yield { op: 'got', id, m: { t: 'clip.policy', accept: true, images: chance(0.8), queue: true } };
  for (let k = 0; k < 55; k++) {
    const on = here(), id = on.length ? pick(on) : null, r = any();
    if (half && here().includes(half.id) && chance(0.7)) {
      // A picture takes a while to open: more comes meanwhile. (No copy here: it's on the clipboard before the picture with both,
      // as nothing stops another program, which this world can't show.)
      const ops = [partIn()], x = pick(on);
      while (chance(0.6)) ops.push(pick([() => ({ op: 'switch', why: pick(['switch', 'request']) }), () => ({ op: 'got', id: x, m: { t: 'clip', text: text(), ...stamp() } }), () => ({ op: 'got', id: x, m: { t: 'clip.policy', accept: true, images: chance(0.7), queue: true } }),
        () => ({ op: 'pin', n: n(4), on: chance(0.5) }), () => ({ op: 'clear' }), () => ({ op: 'again', n: n(4) }), () => ({ op: 'got', id: x, m: { t: 'clip.request' } })])());
      yield ops.length > 1 ? { op: 'meanwhile', ops } : ops[0];
    }
    else if (r < 0.2) { yield copy(); if (chance(0.5)) yield { op: 'switch', why: pick(['switch', 'request', 'instant']) }; }
    else if (r < 0.34) yield { op: 'pass', ms: pick([1, 15, 60, 400, 500, 501, 1200, 2000, 4100, 61000]) };
    else if (r < 0.46 && id) yield { op: 'got', id, m: { t: 'clip', text: chance(0.04) ? pick([null, 5, undefined]) : chance(0.15) ? world.clip.lastSync.sent || 'one' : text(), ...(chance(0.8) ? stamp() : {}) } };
    else if (r < 0.53 && id) yield pictureIn(id);
    else if (r < 0.59 && id) yield { op: 'got', id, old: chance(0.15), m: { t: 'clip.policy', accept: pick([true, true, true, false, undefined]), images: pick([true, true, false, 1]), queue: pick([true, true, false]) } };
    else if (r < 0.63 && id) yield { op: 'got', id, old: chance(0.15), m: { t: 'clip.queue', items: chance(0.1) ? pick([null, [], [null, {}, { text: '' }]]) : Array.from({ length: 1 + n(chance(0.1) ? 60 : 4) }, () => ({ text: text(), at: pick([world.time - 5000, world.time + 9e6, 0, undefined, null]) })) } };
    else if (r < 0.65 && id) yield { op: 'got', id, m: { t: 'clip.request' } };
    else if (r < 0.72) { const x = pick(ids); yield here().includes(x) ? { op: 'gone', id: x } : arrive(x); if (here().includes(x)) yield { op: 'got', id: x, m: { t: 'clip.policy', accept: true, images: true, queue: true } }; }
    else if (r < 0.77) { const s = pick([{ mode: 'instant' }, { mode: 'switch' }, { send: false }, { receive: false }, { send: true, receive: true, enabled: true }, { enabled: false }, { images: false }, { images: true }, { historySize: n(6) }, { historyPaused: true }, { historyPaused: false }, { historyToTop: chance(0.5) }, { skipConcealed: chance(0.5) }, { queue: chance(0.5) }, { queueLatest: true }, { maxKB: pick([1, 2, 256]) }, { skipApps: ['bad.exe'] }]); yield { op: 'set', set: s, apply: chance(0.9) }; if (chance(0.7)) yield { op: 'set', set: { enabled: true, send: true, receive: true, historySize: 5, historyPaused: false }, apply: true }; }
    else if (r < 0.81) yield { op: 'state', state: pick([{ ble: { b: chance(0.5) } }, { backlog: { aaaaaaaaaaaa: chance(0.5) ? 6e5 : 0 } }, { deaf: { b: chance(0.5) } }, { front: pick(['Bad.EXE', 'good.exe', '']) }, { pairing: { ...world.state.pairing, b: pick(['p2', 'p3', undefined]) } }]) };
    else if (r < 0.85) yield { op: 'board', hold: chance(0.6), lost: chance(0.3), anew: chance(0.4) };
    else if (r < 0.87) yield { op: 'quiet', text: pick(['one', 'two', '']) };
    else if (r < 0.89) yield { op: 'again', n: n(5) };
    else if (r < 0.92) yield { op: 'pin', n: n(5), on: chance(0.7) };
    else if (r < 0.93) yield { op: 'clear' };
    else if (r < 0.94) yield { op: 'request' };
    else if (r < 0.95) yield { op: 'forgotten', id: pick(ids) };
    if (chance(0.03)) yield { op: 'kept', max: pick([5, 1, 20]), items: Array.from({ length: n(5) }, () => ({ dir: pick(['in', 'out']), at: world.time - n(5000), text: text(), size: n(99), ...(chance(0.2) ? { pinned: true } : {}) })).sort((x, y) => y.at - x.at) };
    while (world.asked.length && chance(0.6)) yield { op: 'answer', n: 1 + n(3), fails: chance(0.06) };
  }
  yield { op: 'board' };
  yield { op: 'answer', n: 1000 };
  yield { op: 'pass', ms: 5000 };
}

const begin = (any, sys) => {
  const chance = (p) => any() < p;
  return { op: 'begin', sys, watched: chance(0.5), backlog: {}, ble: {}, deaf: {}, front: '', pairing: { aaaaaaaaaaaa: 'p1', b: 'p2', c: 'p3' },
    pairs: chance(0.3) ? { b: { out: chance(0.7), in: chance(0.5) }, c: { in: true } } : undefined,
    set: { enabled: true, send: true, receive: true, images: chance(0.85), mode: chance(0.6) ? 'instant' : 'switch', historySize: 5, maxKB: 256, skipConcealed: chance(0.8), queueLatest: chance(0.4), queue: true } };
};

compare({ World: Many, begin, talk, what: 'clip' });
