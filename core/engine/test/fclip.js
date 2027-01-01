// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ copy and paste of files against today's {linux,windows,mac}/fclip.js, with one device and, through
// shared/fclip-mesh.js, with several: the same shortcuts, messages, windows in front and files that come and go, and what
// each sends, expects, presses, puts on the clipboard and says has to be the same, step by step.
// node fclip.js <program> [conversations] [seed]
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { ROOT, EventEmitter, World, compare, picks } = require('./clipworld.js');
delete process.env.WAYLAND_DISPLAY; process.env.XDG_SESSION_TYPE = 'x11';

let w = null; // the world that's on
const list = (text) => text.trim().split('\r\n').map((u) => decodeURIComponent(new URL(u).pathname));
const Module = require('module'), load = Module._load;
Module._load = function (name, ...a) {
  if (name === 'path') return path.posix; // on Windows too: the world's files are the same everywhere
  if (name === 'ws') return {}; // webhub.js wants it; only its freeName is used here
  if (name !== 'electron') return load.call(this, name, ...a);
  return {
    app: { getPath: (k) => (k === 'desktop' ? '/home/Desktop' : k === 'downloads' ? '/home/Received' : '/tmp') },
    globalShortcut: { register: (acc, fn) => w.grab(acc, fn), unregister: (acc) => w.say(['release', acc]) },
    ClipboardItem: class { constructor(o) { this.o = o; } },
    clipboard: { readText: () => '', availableFormats: () => [], readBuffer: () => Buffer.alloc(0), write: (l) => w.put(list(l[0].o['text/uri-list'])) },
  };
};
os.homedir = () => '/home';
const { execFile } = cp;
cp.execFile = (file, args, o, fn) => (!w || !/osascript$/.test(file) ? execFile(file, args, o, fn) : fn(null, /selection/.test(args[1]) ? w.state.selected.map((p) => `${p}/\n`).join('') : `${w.state.front.folder}\n`)); // Finder
const received = require(path.join(ROOT, 'shared/received.js'));
received.receivedDir = () => '/home/Received';
require(path.join(ROOT, 'shared/web/webhub.js'));
const fm = require(path.join(ROOT, 'linux/fm.js'));
const front = () => { const f = w.state.front; return f && { app: f.app, title: f.title, fm: f.manager, desktop: f.desktop, folder: f.folder }; };
fm.front = () => w.ask('front', front).catch(() => null);
const ONE = { linux: require(path.join(ROOT, 'linux/fclip.js')), windows: require(path.join(ROOT, 'windows/fclip.js')), mac: require(path.join(ROOT, 'mac/fclip.js')).FileClip };
const { meshFileClip } = require(path.join(ROOT, 'shared/fclip-mesh.js'));
const MESH = { linux: meshFileClip(ONE.linux), windows: meshFileClip(ONE.windows), mac: meshFileClip(ONE.mac, { mac: true }) };
// The disk: whatever the world says is there.
const real = { ...fs };
const ours = (p) => /^\/(w|home|paste)\//.test(p);
fs.existsSync = (p) => (ours(p) ? !w.state.gone[p] : real.existsSync(p));
fs.readdirSync = (p, ...a) => { if (/TwinDesk Paste$/.test(p)) throw new Error('none yet'); return real.readdirSync(p, ...a); };
fs.mkdirSync = (p, ...a) => (/TwinDesk Paste$/.test(p) ? undefined : real.mkdirSync(p, ...a));
fs.mkdtempSync = (p, ...a) => { if (!/TwinDesk Paste/.test(p)) return real.mkdtempSync(p, ...a); if (w.state.full) throw new Error('full'); return '/paste/new'; };
fs.promises.cp = async (p, to) => { w.say(['copy', p, path.dirname(to)]); };
crypto.randomUUID = () => `u${++w.ids}`;
Object.defineProperty(process, 'platform', { get: () => (w && w.sys === 'mac' ? 'darwin' : 'linux') });

class Files extends World {
  begin() {
    w = this;
    Object.assign(this, { peers: [], ids: 0, handlers: {}, closers: [] });
    const { mesh } = this.state, mac = this.sys === 'mac', world = this;
    const say = (...m) => this.say(m);
    const helper = Object.assign(new EventEmitter(), {
      send: (n, { ev }) => { say('press', ev.code, ev.t === 'k.kd'); if (ev.code === 'KeyC' && ev.t === 'k.kd' && this.state.answers) this.state.copied = this.state.selected; },
      request: (n, a) => this.request(n, a),
    });
    Object.defineProperty(helper, 'running', { get: () => !this.state.helperless });
    this.keysHelper = helper;
    const plan = (paths) => {
      const names = paths.map((p) => path.basename(p)).filter((x) => x[0] !== 'e');
      if (mac && !names.length) return null;
      const l = names.map((rel) => ({ rel, size: 5 }));
      return { items: names.map((name) => ({ name, dir: false, size: 5 })), list: l, dirs: [], jobs: l, files: l.length, bytes: 5 * l.length };
    };
    const sender = (id) => ({ plan, planDrag: plan, batches: { has: (b) => this.state.sending[id] === b }, sendBatch: (l, kind, b) => { say('batch', id, l, b); return !this.state.stuck; } });
    const expect = (id) => (mac ? (b, dir, into) => say('expect', id, b, dir, into) : (b, dir, bytes, flag) => say('expect', id, b, dir, bytes, flag));
    const start = (id) => ({ startPaste: (x) => { if (this.state.foreign) return false; say('start paste', id, JSON.parse(JSON.stringify(x))); return true; } });
    const popup = (kind, p) => say('popup', kind, p);
    const onChange = () => say('change');
    const peerName = () => (this.peers.length ? `PC ${this.peers[0]}` : 'the other computer');
    const base = { helper, settings: { get files() { return world.set; } }, getSettings: () => ({ files: this.set }), peerName, popup, onChange, fileDrop: sender(''), fileSend: sender('') };
    const drop = this.drop = new EventEmitter();
    // The Mac's says things while it's being made, before it can be listened to.
    const emit = EventEmitter.prototype.emit, C = (mesh ? MESH : ONE)[this.sys];
    if (mac) C.prototype.emit = function (name, ...a) { if (name === 'change') onChange(); else if (name === 'popup') popup(...a); return emit.call(this, name, ...a); };
    if (mesh) {
      const byId = { get: (id) => (this.peers.includes(id) ? mac ? { expectBatch: expect(id) } : { fileRecv: { expectBatch: expect(id) }, dragRecv: start(id) } : null) };
      this.clip = new C({
        ...base, makeSender: sender, files: { byId, on: (n, fn) => drop.on(n, fn) },
        hub: {
          get selectedId() { return world.peers[0] || null; }, sessions: { get: (id) => ({ displayName: () => `PC ${id}` }) },
          bus: { on: (t, fn) => { (this.handlers[t] = this.handlers[t] || []).push(fn); }, onPeer: (e, fn) => this.closers.push(fn), send: (id, m) => this.send(id, m), connectedIds: () => this.peers },
        },
      });
    } else if (mac) {
      this.server = Object.assign(new EventEmitter(), { sendToClient: (m) => this.send('', m) });
      Object.defineProperty(this.server, 'current', { get: () => (this.peers.length ? { name: peerName() } : null) });
      this.clip = new C({ ...base, server: this.server, drop: Object.assign(drop, { expectBatch: expect('') }) });
    } else {
      this.server = Object.assign(new EventEmitter(), { send: (m) => this.send('', m), status: { get state() { return world.peers.length ? 'connected' : 'waiting'; } } });
      this.clip = new C({ ...base, link: this.server, fileRecv: { expectBatch: expect('') }, dragRecv: start('') });
    }
    Object.defineProperty(this.clip, 'kvm', { get: () => { const k = this.state.kvm; return k && { mode: k.mode, partner: k.partner, local: { drives: () => k.keyboard } }; } });
  }
  put(l, ...more) { return this.ask('put', () => { this.say(['put files', l, ...more]); }); }
  request(n, a) {
    const { state } = this, f = state.front || {}, at = f.manager ? state.selected : [];
    if (n === 'clipFiles') return this.ask('source', () => ({ text: state.copied.map((p) => `file://${encodeURI(p)}`).join('\n') }));
    if (n === 'pasteFiles') return this.put(a.paths, a.hwnd);
    if (n === 'frontFolder') return this.ask('front', () => { const x = state.front; return x && { path: x.folder, app: x.app, title: x.title, hwnd: 7, pid: x.ours ? process.pid : -1 }; });
    if (this.sys === 'windows') return this.ask('source', () => ({ explorer: !!(state.front || {}).manager, selection: (state.front || {}).manager ? state.selected : at, files: state.copied }));
    // The Mac's: who is in front, and the files on the clipboard.
    return this.ask(this.asking, () => { const x = state.front || {}; return { front: x.manager ? 'com.apple.finder' : x.ours ? 'org.macshare.app' : x.app || '', files: state.copied }; });
  }
  grab(acc, fn) {
    const ok = !this.state.taken[acc];
    this.say(['grab', acc, /copy/.test(String(fn)) ? 'copy' : 'paste', ok]);
    return ok;
  }
  send(id, m) {
    const ok = (this.state.mesh ? this.peers.includes(id) : this.peers.length > 0) && !this.state.deaf[id];
    this.say([ok ? 'send' : 'not sent', id, JSON.parse(JSON.stringify(m))]);
    return ok;
  }
  get asking() { return this.asks; }
  async op(m) {
    const end = this.said.length;
    await super.op(m);
    if (m.op !== 'landed') return;
    const l = this.said.splice(end), view = l.pop(), popups = l.filter((x) => x[0] === 'popup'); // see fclip.cpp
    this.said.push(...l.filter((x) => x[0] !== 'popup'), ...popups, view);
  }
  hear(m, id) {
    if (this.state.mesh) for (const fn of this.handlers[m.t] || []) fn(m, id);
    else this.server.emit(this.sys === 'mac' ? `t:${m.t}` : m.t, m);
  }
  own(m) {
    const c = this.clip, { mesh } = this.state;
    const sync = () => c.syncConnected && c.syncConnected(this.peers.length > 0);
    // fileSource is asked by both on a Mac: what for is known from what was pressed.
    this.asks = (m.action || (m.m || {}).action) === 'copy' ? 'source' : 'front';
    switch (m.op) {
      case 'here': this.peers.push(m.id); sync(); break;
      case 'gone':
        this.peers.splice(this.peers.indexOf(m.id), 1);
        if (mesh) for (const fn of this.closers) fn(m.id); else this.server.emit('closed');
        sync();
        break;
      case 'got': this.hear(m.m, m.id); break;
      case 'shortcut': if (this.sys === 'linux') this.keysHelper.emit('event', 'shortcut', { action: m.action }); else c.shortcut(m.action); break;
      case 'key': this.say(['used', c.intercept({ t: m.down ? 'k.kd' : 'k.ku', code: m.code })]); break;
      case 'reset': if (c.resetKeys) c.resetKeys(); else { c.held = new Set(); c.eaten = new Set(); } break;
      case 'landed': if (this.sys === 'mac') this.drop.emit('batch', { kind: 'paste', ...m }); else c.pasted(m); break;
      case 'local': c.offerLocal(m.paths, 'Phone'); break;
    }
  }
}

// ---- conversations ----

function* talk(any, world) {
  const { chance, pick, n } = picks(any), { sys, state } = world;
  const paths = () => Array.from({ length: n(4) }, () => pick(['/w/a.txt', '/w/b c.txt', '/w/ü.png', '/w/empty', '/w/dir']));
  const fronts = [null, { app: 'files', title: 'Docs', folder: '/home/Docs', manager: true }, { app: 'files', title: '', folder: '', manager: true }, { app: 'desk', title: '', folder: '/home/Desktop', desktop: true, manager: sys === 'mac' },
    { app: 'chat', title: 'Chat - Slack', folder: '' }, { app: 'mail', title: `  ${'long '.repeat(12)}`, folder: '' }, { app: 'mail', title: '', folder: '' }, { app: 'TwinDesk', title: 'TwinDesk', folder: '', ours: true }]
    .map((f) => f && { manager: false, desktop: false, ours: false, ...f });
  const ids = state.mesh ? ['A', 'B', 'C'] : ['A'];
  const items = () => Array.from({ length: n(3) }, (_, i) => pick([{ name: `f${i}`, size: 5 }, { name: 'd', dir: true, size: 9 }, { name: 'n'.repeat(250), size: 1 }, { name: 7, dir: 1 }, {}]));
  const offered = () => (world.clip.incoming || {}).id || 'x1';
  const got = (id) => ({ op: 'got', id: state.mesh ? id : '', m: pick([
    () => ({ t: 'fclip.offer', ...(chance(0.05) ? { id: 'x0', items: null } : { id: pick(['x1', 'x2', 'x3', 5]), items: items() }), files: pick([1, 1, 2, 3, null]), bytes: pick([10, 0, null]), ...(chance(0.6) ? { list: [{ rel: 'f0', size: 5 }], dirs: pick([[], undefined, 'x']) } : {}) }),
    () => ({ t: 'fclip.offer', id: pick(['x1', 'x2', 'x3']), items: [{ name: 'one', size: 5 }], files: 1, bytes: 5, list: [{ rel: 'one', size: 5 }], dirs: [] }),
    () => ({ t: 'fclip.gone', id: pick([offered(), 'x2']) }),
    () => ({ t: 'fclip.paste', id: pick([(world.clip.offer || {}).id || 'u1', 'u1', 'u9']) }),
    () => ({ t: 'fclip.key', action: pick(['copy', 'paste', 'x']) }),
  ])() });
  const codes = ['ControlLeft', 'ControlRight', 'AltLeft', 'ShiftLeft', 'MetaLeft', 'KeyC', 'KeyV', 'Digit1', 'F5', 'KeyX'];
  yield { op: 'here', id: 'A' };
  for (let k = 0; k < 60; k++) {
    const r = any(), on = world.peers;
    if (r < 0.2) yield { op: 'shortcut', action: pick(['copy', 'paste', 'paste']) };
    else if (r < 0.4) { if (on.length) yield got(pick(on)); }
    else if (r < 0.52) yield { op: 'state', state: { front: pick(fronts), selected: paths(), copied: paths(), answers: chance(0.7) } };
    else if (r < 0.58) { const x = pick(ids); yield on.includes(x) ? { op: 'gone', id: x } : { op: 'here', id: x }; }
    else if (r < 0.66) yield { op: 'pass', ms: pick([1, 79, 80, 300, 500, 900, 31 * 60000]) };
    else if (r < 0.74) { const p = world.clip.pasting; yield { op: 'landed', batch: chance(0.85) && p ? p.id : 'x9', ok: chance(0.7), files: n(3), count: 3, placed: paths() }; }
    else if (r < 0.78) yield { op: 'local', paths: paths() };
    else if (r < 0.84) { for (const code of pick([['ControlLeft', 'AltLeft', 'KeyC'], ['AltLeft', 'ControlRight', 'ControlLeft', 'KeyV'], ['ShiftLeft', 'F5'], ['MetaLeft', 'Digit1'], [pick(codes), pick(codes)]])) yield { op: 'key', code, down: true }; for (let i = n(5); i--;) yield { op: 'key', code: pick(codes), down: false }; if (chance(0.5)) yield { op: 'reset' }; }
    else if (r < 0.89) yield { op: 'state', state: pick([{ gone: Object.fromEntries(paths().concat(chance(0.3) ? ['/home/Docs'] : []).map((p) => [p, true])) }, { gone: {} }, { deaf: { A: chance(0.4) } }, { stuck: chance(0.4) }, { foreign: chance(0.5) }, { full: chance(0.4) }, { taken: { 'Control+Alt+C': chance(0.5), 'Control+Alt+V': chance(0.5) } }, { sending: { [state.mesh ? 'A' : '']: pick(['u1', 'u2']) } }, { helperless: chance(0.5) }]) };
    else if (r < 0.93) yield { op: 'state', state: { kvm: pick([null, { mode: 'off' }, { mode: 'driving', partner: pick(ids), keyboard: chance(0.5) }, { mode: 'driven', partner: pick(ids) }]) } };
    else if (r < 0.96) yield { op: 'set', set: pick([{ shortcuts: chance(0.7) }, { shortcuts: true }, { copyKeys: pick(['Control+Alt+C', 'Super+1', 'Command+1', 'Shift+F5']) }, { pasteKeys: 'Control+Alt+V' }]), apply: chance(0.8) };
    else yield { op: 'board', hold: chance(0.6) };
    while (world.asked.length && chance(0.6)) yield { op: 'answer', n: 1 + n(2), fails: chance(0.08) };
  }
  yield { op: 'board' };
  yield { op: 'answer', n: 1000 };
  yield { op: 'pass', ms: 5000 };
}

const begin = (any, sys) => ({
  op: 'begin', sys, mesh: any() < 0.5, front: null, selected: [], copied: [], gone: {}, deaf: {}, taken: {}, sending: {}, kvm: null,
  set: { shortcuts: true, copyKeys: 'Control+Alt+C', pasteKeys: 'Control+Alt+V' },
});

compare({ World: Files, begin, talk, what: 'fclip' });
