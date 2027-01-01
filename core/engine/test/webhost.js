// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web on this computer in C++ (webhost, webcap, webrecv, pcmedia, mpris) against today's (shared/web/webwire.js, webcap.js,
// webrecv.js with their windows' scripts, pcmedia.js, mpris.js): with the same devices at a real server, the same
// clicks in the window, offers, players and streams. What pages, programs and the window get must be the same.
// node test/webhost.js out/webhost-test
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), assert = require('assert');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const repo = path.join(__dirname, '..', '..', '..');
const base = (p) => (p ? path.basename(p) : '');

if (process.argv[2] === 'js') { // ---- today's, as test/webhost.cpp ----
  const Module = require('module'), was = Module._resolveFilename;
  Module._resolveFilename = function (r, ...a) { if (r === 'electron') return 'electron'; try { return was.call(this, r, ...a); } catch (e) { return was.call(this, path.join(__dirname, '..', 'out', 'node_modules', r), ...a); } };
  const say = (...j) => process.stdout.write(JSON.stringify(j) + '\n');
  const [dir, received, tdRoot] = process.argv.slice(3);
  for (const k of ['log', 'warn', 'error']) console[k] = (...a) => process.stderr.write(a.join(' ') + '\n');
  let cfg = {}, screens = [], pick = [], canExtend = true, failSound = false, playing = null, stream = null, media = null, host = null;
  const programs = {}, conns = {};
  // the system's programs
  const cp = require('child_process');
  cp.execFile = (cmd, args, o, fn) => {
    const k = cmd === '/usr/bin/osascript' ? 'osascript' : [cmd, ...args].join(' ');
    if (!/Get-NetAdapter|listallhardwareports/.test(k)) say('ran', k); // which of a Windows' ways is a cable: the real system's question, not the made-up one's
    setImmediate(() => (k in programs && typeof programs[k] === 'string' ? fn(null, programs[k]) : fn(new Error('no'), '')));
  };
  cp.spawn = (cmd) => {
    say('stream', 'begun', cmd);
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { write: (t) => say('stream', t) }), kill: () => { say('stream', 'killed'); setImmediate(() => p.emit('exit')); } });
    return (stream = p);
  };
  // the windows, with their real scripts and a made-up WebRTC
  const ipcMain = new EventEmitter();
  let handler = null;
  class Window extends EventEmitter {
    constructor(o) {
      super();
      Object.assign(this, { title: o.title, gone: false, visible: false, full: false, webContents: Object.assign(new EventEmitter(), { send: (ch, m) => setImmediate(() => !this.gone && this.on_ && this.on_(ch, m)) }) });
    }
    async loadFile(f) {
      const kind = base(f), wc = this.webContents, on = {};
      const out = (ch) => (m) => ipcMain.emit(ch, { sender: wc }, JSON.parse(JSON.stringify(m)));
      this.on_ = (ch, m) => on[ch] && on[ch](m && JSON.parse(JSON.stringify(m)));
      if (kind === 'webscreen.html') say('scr', 'title', this.title);
      const name = (sdp) => (kind === 'webcap.html' ? 'cap' : kind === 'webscreen.html' ? 'scr' : sdp);
      class PC {
        constructor() { this.connectionState = 'new'; this.kind = name('?'); if (this.kind !== '?') conns[this.kind] = this; }
        addTransceiver(t) { return { setCodecPreferences() {}, sender: { getParameters: () => ({}), setParameters: async () => {} } }; }
        async createOffer() { return { sdp: 'offer' }; }
        async createAnswer() { return { sdp: 'answer to ' + this.offered }; }
        async setLocalDescription(d) { this.localDescription = d; }
        async setRemoteDescription(d) {
          if (d.sdp === 'bad') throw new Error('bad sdp');
          if (this.kind === '?') conns[(this.kind = d.sdp.slice(0, 3))] = this;
          this.offered = d.sdp;
          say(this.kind, d.type, d.sdp);
        }
        async addIceCandidate(c) { say(this.kind, 'ice', c); }
        close() { if (this.kind !== 'cap' && this.kind !== 'scr' && this.kind !== '?') say(this.kind, 'stop'); if (conns[this.kind] === this) delete conns[this.kind]; this.closed = true; }
      }
      const track = (k) => ({ kind: k, stop() {}, readyState: 'live' });
      const el = () => ({ play: async () => {}, setSinkId: async (id) => say('mic', 'sink', id), set muted(v) { say('scr', 'sound', !v); } });
      const box = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, RTCPeerConnection: PC, RTCRtpSender: { getCapabilities: () => ({ codecs: [] }) },
        MediaStream: class { constructor(l = []) { this.l = l; } addTrack(t) { this.l.push(t); } getTracks() { return this.l; } getVideoTracks() { return this.l.filter((t) => t.kind === 'video'); } getAudioTracks() { return this.l.filter((t) => t.kind === 'audio'); } },
        document: { getElementById: el, addEventListener() {} },
        navigator: { mediaDevices: {
          enumerateDevices: async () => [{ kind: 'audiooutput', deviceId: 'a', label: 'Speakers' }, { kind: 'audiooutput', deviceId: 'b', label: 'BlackHole 2ch' }, { kind: 'audioinput', deviceId: 's', label: 'x twindesk_sound' }],
          getUserMedia: async () => new box.MediaStream([track('audio')]),
          getDisplayMedia: () => new Promise((ok, no) => handler({ audioRequested: false }, (r) => (r.video ? (this.picked = r.video.id, ok(new box.MediaStream([track('video')]))) : no(new Error('Could not start video source'))))),
        } },
        webcap: { onPcm() {}, onStart: (f) => { on.start = async (m) => { this.picked = null; const p = f(m); await p; if (m.video && !this.picked) return; }; }, onStop: (f) => { on.stop = () => { say('cap', 'stop'); f(); }; }, onRemote: (f) => { on.remote = f; }, send: out('webcap:out'), state: out('webcap:state') },
        webrecv: { on: (f) => { on['webrecv:in'] = f; }, send: out('webrecv:out') },
      };
      if (kind === 'webcap.html') { // what it's told to start, once it knows the screen
        const send = box.webcap.send, begin = box.webcap.onStart;
        let last = null;
        box.webcap.onStart = (f) => begin((m) => { last = m; return f(m); });
        box.webcap.send = (m) => { if (m.t === 'rtc.offer') last.video ? say('cap', 'start', this.picked, last.fps, last.mbps, last.label) : say('cap', 'start', null, null, null, last.label); send(m); };
      }
      box.window = box;
      vm.createContext(box);
      for (const s of kind === 'webcap.html' ? ['screencodec.js', 'web/webcap-renderer.js'] : kind === 'webscreen.html' ? ['web/webscreen-renderer.js'] : ['web/webrecv-renderer.js']) vm.runInContext(fs.readFileSync(path.join(repo, 'shared', s), 'utf8'), box);
    }
    isDestroyed() { return this.gone; } isVisible() { return this.visible; } isMinimized() { return false; } isFullScreen() { return this.full; } focus() {}
    setTitle(t) { say('scr', 'title', t); }
    show() { this.visible = true; say('scr', 'show'); }
    setAlwaysOnTop(v) { say('scr', 'top', v); }
    setFullScreen(v) { this.full = v; say('scr', 'full', v); }
    destroy() { if (this.gone) return; this.gone = true; if (this.title !== undefined) say('scr', 'window gone'); this.emit('closed'); }
  }
  let windows = [];
  const display = (d) => ({ id: d.id, label: d.label, bounds: { x: d.x, y: d.y, width: d.w, height: d.h }, size: { width: d.w, height: d.h }, scaleFactor: d.scale || 1 });
  const dialog = async (kind, o) => { say('dialog', kind, o.buttonLabel, o.properties || [], base(o.defaultPath)); return { canceled: !pick.length, filePaths: pick, filePath: pick[0] }; };
  const electron = {
    BrowserWindow: class extends Window { constructor(o) { super(o); windows.push(this); } }, ipcMain, session: { fromPartition: () => ({ setDisplayMediaRequestHandler: (f) => { handler = f; } }) },
    desktopCapturer: { getSources: async () => [...screens, ...(canExtend ? [{ id: 'virtual' }] : [])].map((d) => ({ id: d.id, display_id: d.id })) },
    screen: { getPrimaryDisplay: () => display(screens.find((d) => d.main) || screens[0]), getAllDisplays: () => screens.map(display) },
    dialog: { showOpenDialog: (o) => dialog('open', o), showSaveDialog: (o) => dialog('save', o) },
    clipboard: { readText: () => '', writeText: (t) => say('write', t.length > 100 ? String(Buffer.byteLength(t)) : t) },
    nativeImage: { createFromPath: (p) => (say('image', base(p)), { isEmpty: () => true }) }, systemPreferences: {},
  };
  require.cache.electron = Object.assign(new Module('electron'), { exports: electron, loaded: true, filename: 'electron' });
  const { PcMedia } = require(path.join(repo, 'shared/web/pcmedia.js'));
  const { startWeb } = require(path.join(repo, 'shared/web/webwire.js'));
  const RemoteInput = require(path.join(repo, 'linux/remote-input.js')), P = require(path.join(repo, 'shared/protocol.js'));
  PcMedia.useHelper(async () => { if (!playing) throw new Error('no'); return { playing }; });
  let engine = 'helper', mute = false;
  const make = () => startWeb({
    dir, root: tdRoot, settings: () => ({ web: cfg }), save: () => say('save', cfg), pushState() {}, self: () => ({ id: 'ab12cd34-ef', name: 'Désk', os: 'linux', version: '9.9' }), receivedDir: () => received,
    say: (a, b, f) => { let r = ''; if (f) { const s = web.reveal; web.reveal = (p) => { r = base(p); }; f(); web.reveal = s; } say('say', a, b, r); }, reveal: (p) => web.reveal(p), open: (p) => say('open', base(p)), touch: true,
    capture: { audio: 'source', source: { acquire: async () => { say('sound', 'acquire'); if (failSound) throw new Error('no pactl'); return 'twindesk_sound'; }, release: () => say('sound', 'release') },
      engines: { list: () => ['helper', 'system'].map((id) => ({ id, label: id, hint: '', mute: true })), get: () => engine, set: (v) => { engine = v; say('engine', v); }, mute: () => mute, setMute: (v) => { mute = v; say('mute', v); } } },
    extend: { can: () => canExtend, display: async (d) => { say('extend', d.w, d.h); return canExtend ? display({ id: 'virtual', x: 1920, y: 0, w: 800, h: 600 }) : null; }, release: () => say('extend', 'release') },
    input: (bus, target) => { // linux/web.js
      const home = () => true, settings = () => ({ web: cfg });
      const ri = new RemoteInput({ link: { get peerOs() { return bus.current && ['ios', 'ipados', 'mac'].includes(bus.current.os) ? P.OS.MAC : P.OS.WIN; } }, helper: { send: (c, a) => say('helper', c, a) }, settings: { pcScreen: { input: true }, keys: {} }, inputAllowed: () => settings().web.control !== false && home() });
      const at = (r, x, y) => ({ x: Math.round(r.x + x * (r.width - 1)), y: Math.round(r.y + y * (r.height - 1)) }), send = (c, a) => say('helper', c, a);
      for (const ty of RemoteInput.TYPES) bus.on(`t:${ty}`, (m) => {
        if (m.wid != null) return;
        const d = target();
        if (!d) return;
        const k = d.scaleFactor, r = { x: Math.round(d.bounds.x * k), y: Math.round(d.bounds.y * k), width: Math.round(d.bounds.width * k), height: Math.round(d.bounds.height * k) };
        ri.handle(m, (x, y) => send('moveTo', at(r, x, y)), null, (x, y, pen) => send('pen', { ...at(r, x, y), pen }), false, (l) => send('touch', RemoteInput.touchCmd(l, (x, y) => at(r, x, y), undefined)));
      });
      bus.on('closed', () => ri.release());
    },
    remote: () => ({ view: { pad: false }, setPad: (on) => say('pad', on) }),
    key: (c) => say('key', c), vcam: () => say('vcam'), fileClip: { offerLocal: ([p], from) => say('paste', base(p), from) },
    share: { view: () => ({ on: true, folder: '/x' }), set: (on) => say('share', on), choose: async (f) => say('share.folder', base(f)) },
    airplay: { view: () => ({ on: true, music: 'x' }), set: (on) => say('air', on), end: () => say('air.end'), options: () => say('air.options'), shutdown: () => say('air.shutdown'), ctl: (c) => (say('air.ctl', c), c === 'next') },
  });
  const web = { reveal: (p) => say('reveal', base(p)) };
  const state = (k, s) => { const c = conns[k]; if (!c) return; c.connectionState = s; if (s === 'connected' && c.ontrack) for (const kind of k === 'mic' ? ['audio'] : k === 'cam' ? [] : ['video']) c.ontrack({ track: { kind } }); c.onconnectionstatechange(); };
  const ops = {
    cfg: (x) => { cfg = x; }, screens: (x) => { screens = x; }, begin: () => { // what plays here: as on Linux
      const p = Object.getOwnPropertyDescriptor(process, 'platform');
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
      host = make(), Object.defineProperty(process, 'platform', p);
    }, end: () => { host.shutdown(); say('ended'); },
    act: async (n, a) => { if (!host.actions[n]) return say('did', 'unknown'); const r = await host.actions[n](a); say('did', r === undefined ? null : r); }, view: () => say('view', host.view()),
    pick: (x) => { pick = x; }, programs: (x) => Object.assign(programs, x), canExtend: (x) => { canExtend = x; }, failSound: (x) => { failSound = x; }, state,
    ice: (k, c) => conns[k] && conns[k].onicecandidate({ candidate: { toJSON: () => c } }), capEnded: () => ipcMain.emit('webcap:state', { sender: windows[0].webContents }, { session: host.capture.session, status: 'error: capture ended' }),
    closeWindow: () => { const w = windows.find((v) => v.title !== undefined && !v.gone); if (w) w.destroy(); },
    media: (platform, dylib) => { media = new PcMedia({ key: (c) => say('key', c), platform: { mac: 'darwin', win: 'win32' }[platform] || platform }); media.streamOk = !!dylib; stream = null; const m = media; media.on('change', () => say('now', m.state(), m.art())); },
    'm.active': (x) => media.active(x), 'm.act': (x) => media.do(x), 'm.poll': () => { media.poll(); }, 'm.position': () => { media.position().then((p) => say('position', p)); }, 'm.seek': (x) => media.seek(x),
    'm.line': (x) => stream && stream.stdout.emit('data', x + '\n'), 'm.gone': () => stream && stream.emit('exit'), 'm.playing': (x) => { playing = x; }, sync: () => say('sync'),
  };
  require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const [op, ...a] = JSON.parse(l); ops[op](...a); }).on('close', () => process.exit(0));
  return;
}

const WS = require(path.join(__dirname, '..', 'out', 'node_modules', 'ws'));
const http = require('http');
const program = process.argv[2];
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhost-'));
process.on('exit', () => fs.rmSync(top, { recursive: true, force: true }));
const PORTS = 10000 + (process.pid % 9000) * 6, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

class Side {
  constructor(name, of) {
    Object.assign(this, { port: PORTS + (name === 'js' ? 0 : 3), name, dir: path.join(top, name + of), log: [], got: [], pages: {}, err: '', at: 0, rest: '' });
    for (const d of ['web', 'received', 'mine', 'to', 'root/web', 'root/android-web']) fs.mkdirSync(path.join(this.dir, d), { recursive: true });
    for (const [f, t] of [['mine/a.txt', 'hello'], ['mine/b.png', 'png']]) fs.writeFileSync(path.join(this.dir, f), t);
    const a = ['web', 'received'].map((d) => path.join(this.dir, d));
    this.child = name === 'js' ? spawn(process.execPath, [__filename, 'js', this.dir, a[1], path.join(this.dir, 'root')]) : spawn(program, [...a, path.join(this.dir, 'root/android-web'), repo]);
    this.child.stdout.setEncoding('utf8').on('data', (d) => {
      const l = (this.rest + d).split('\n');
      this.rest = l.pop();
      for (const x of l) { const j = JSON.parse(x); this.at = Date.now(); if (this.wait && this.wait[0] === j[0]) { const w = this.wait; this.wait = null; w[1](j[1]); } else this.got.push(j); }
    });
    this.child.stderr.on('data', (d) => { this.err += d; });
    this.child.on('exit', (c) => { if (!this.ending) { console.error(`FAIL ${name} ended (${c}) at ${this.what}:\n${this.err.slice(-4000)}`); process.exit(1); } });
  }
  raw(...a) { this.child.stdin.write(JSON.stringify(a) + '\n'); }
  ask(what, ...a) { return new Promise((ok) => { this.wait = [what, ok]; this.raw(...a); }); }
  async settle(ms = 45) { await this.ask('sync', 'sync'); this.at = Date.now(); for (const end = Date.now() + 4000; Date.now() < end;) { await sleep(12); if (Date.now() - this.at > ms) break; } }
  same(v) {
    const ids = Object.fromEntries(Object.entries(this.pages).filter(([, p]) => p.id).map(([n, p]) => [p.id, `<${n}>`]));
    const go = (x, k) => (typeof x === 'string' ? (['fid', 'code', 'token', 'key', 'n', 'vapid', 'ca'].includes(k) || (k === 'id' && /^[0-9a-f-]{36}$/.test(x) && !ids[x]) ? `<${k}>` : ids[x] || x.split(this.dir).join('<dir>'))
      : x === this.port ? '<port>' : typeof x === 'number' && ['at', 'pairedAt', 'lastSeen', 'rtt', 'time'].includes(k) ? `<${k}>` : Array.isArray(x) ? x.map((y) => go(y)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([j]) => !['links', 'peers', 'ip', 'code', 'addresses', 'codeUntil', 'session'].includes(j)).map(([j, y]) => [ids[j] || j, go(y, j)])) : x);
    return go(JSON.parse(JSON.stringify(v)));
  }
  async note(what, extra, ms) {
    await this.settle(ms);
    const pages = Object.fromEntries(Object.entries(this.pages).filter(([, p]) => p.got.length).map(([n, p]) => [n, p.got.splice(0)]));
    // each speaker's words are in their order; which of them spoke first isn't told apart
    const by = {};
    for (const j of this.got.splice(0)) (by[j[0]] = by[j[0]] || []).push(j.slice(1));
    // What plays is read every few seconds, whatever the script is at: seen in what it says of it.
    if (by.ran && !(by.ran = by.ran.filter(([x]) => !/ListNames|GetAll|metadata|osascript/.test(x))).length) delete by.ran;
    // A new offer ends the one before by itself; the microphone's window says a little more than its page hears.
    if (/\.offer/.test(JSON.stringify(what))) for (const k of ['cam', 'mic']) if (by[k] && !(by[k] = by[k].filter((x) => x[0] !== 'stop')).length) delete by[k];
    for (const n of Object.keys(pages)) if (!(pages[n] = pages[n].filter((m, i, l) => m.t !== 'mic.state' || (m.status !== 'connecting' && !(m.status === 'live' && l[i + 1] && l[i + 1].t === 'mic.state' && l[i + 1].status === 'live')))).length) delete pages[n];
    this.log.push(this.same({ what, by: Object.fromEntries(Object.entries(by).sort()), pages, extra }));
  }
  async step(...a) { this.what = JSON.stringify(a).slice(0, 200); this.raw(...a); await this.note(a); }
  async act(name, arg) { this.what = name; this.raw('act', name, arg); await this.note([name, arg]); }
  async page(name, os2 = 'android') {
    const code = (await this.ask('view', 'view')).code;
    const p = (this.pages[name] = { got: [] });
    await new Promise((ok) => {
      p.ws = new WS(`ws://127.0.0.1:${this.port + 1}/ws`, { perMessageDeflate: false });
      p.ws.on('message', (d) => { this.at = Date.now(); const m = JSON.parse(String(d)); p.got.push(m); if (m.t === 'nonce') p.ws.send(JSON.stringify({ t: 'pair', code, name, os: os2, model: 'M', w: 800, h: 1200 })); if (m.token) { Object.assign(p, { id: m.id || (m.dev && m.dev.id) || p.id, token: m.token }); ok(); } });
      p.ws.on('close', () => { this.at = Date.now(); p.got.push('closed'); ok(); }), p.ws.on('error', (e) => { p.got.push(e.message); ok(); });
    });
    await sleep(50);
    await this.note('pair ' + name);
  }
  async say(name, m) { this.what = name + ' ' + JSON.stringify(m).slice(0, 200); this.pages[name].ws.send(JSON.stringify(m)); await sleep(15); await this.note([name, m]); }
  async up(name, file, body) {
    const p = this.pages[name];
    const r = await new Promise((ok) => http.request({ host: '127.0.0.1', port: this.port + 1, method: 'POST', path: `/api/up?name=${encodeURIComponent(file)}&size=${body.length}`, headers: { authorization: 'Bearer ' + p.token, 'content-length': body.length } }, (q) => { q.resume(); ok(q.statusCode); }).on('error', (e) => ok(e.message)).end(body));
    await this.note('up ' + file, r);
  }
  async view(what) { const v = await this.ask('view', 'view'); await this.note(what, v); return v; }
  async end() { await this.ask('ended', 'end'); await this.note('end'); this.ending = true; const gone = new Promise((ok) => this.child.once('exit', ok)); this.child.stdin.end(); const c = await gone; if (c) { console.error(`FAIL ${this.name} ended with ${c}\n${this.err.slice(-4000)}`); process.exit(1); } }
}

const SCREENS = [{ id: '7', label: 'Dell', x: 0, y: 0, w: 1920, h: 1080, scale: 1, main: true }, { id: '9', label: '', x: 1920, y: 0, w: 1280, h: 720, scale: 2, main: false }];

async function host(s) {
  await s.step('cfg', { on: false, port: s.port, airplay: true }), await s.step('screens', SCREENS), await s.step('begin');
  await s.view('off');
  await s.act('webSet', { on: 1, nonsense: 4 });
  await sleep(300);
  await s.view('on');
  await s.page('Ann'), await s.page('Bob', 'ios');
  const A = s.pages.Ann.id, B = s.pages.Bob.id;
  assert.ok(A && B, 'the pages know their ids');
  await s.view('two');
  // the switches
  for (const x of [{ port: 80 }, { port: 'x' }, { screen: 0 }, { screen: 'y', control: true }, { camera: false, mic: false }, null, {}]) await s.act('webSet', x);
  await s.view('switches');
  for (const k of ['cam', 'mic']) await s.say('Ann', { t: k + '.offer', sdp: k + ' one' });
  await s.act('webSet', { camera: true, mic: true });
  // this screen, this sound
  await s.say('Ann', { t: 'screen.start', video: true, audio: true });
  await s.step('ice', 'cap', { candidate: 'c1', sdpMid: '0' });
  await s.say('Ann', { t: 'rtc.answer', sdp: 'yes', session: 1 }), await s.say('Ann', { t: 'rtc.ice', candidate: { candidate: 'x' }, session: 1 }), await s.say('Ann', { t: 'rtc.ice', candidate: { candidate: 'old' }, session: 7 });
  for (const x of ['connecting', 'connected']) await s.step('state', 'cap', x);
  await s.view('screen');
  for (const m of [{ t: 'in.mm', x: 0.5, y: 0.25 }, { t: 'in.md', x: 0.5, y: 0.25, b: 0 }, { t: 'in.mu', x: 1, y: 1, b: 0 }, { t: 'in.wh', dx: 1, dy: -3 }, { t: 'in.kd', code: 'KeyA' }, { t: 'in.mm', x: 0, y: 0, wid: 3 }, { t: 'in.tc', p: [{ id: 1, x: 0.5, y: 0.5, s: 'd' }] }]) await s.say('Ann', m);
  await s.step('capEnded');
  await s.act('webStopScreen', A);
  await s.act('webAllow', { id: A, display: '9', maxH: 720, fps: 30, mbps: 8 });
  await s.say('Ann', { t: 'screen.start', video: true, audio: false }), await s.say('Ann', { t: 'in.mm', x: 1, y: 1 }), await s.act('webSet', { control: false }), await s.say('Ann', { t: 'in.mm', x: 0, y: 1 }), await s.act('webSet', { control: true });
  await s.say('Bob', { t: 'screen.start', video: true, audio: true, mode: 'extend', w: 390, h: 844 }), await s.step('state', 'cap', 'connected'), await s.say('Bob', { t: 'in.kd', code: 'MetaLeft' }), await s.say('Bob', { t: 'in.mm', x: 1, y: 1 });
  await s.say('Bob', { t: 'screen.stop' });
  await s.step('canExtend', false), await s.view('no extend'), await s.say('Bob', { t: 'screen.start', video: true, mode: 'extend' }), await s.act('webStopScreen', null), await s.step('canExtend', true);
  await s.say('Ann', { t: 'screen.start', video: false, audio: true }), await s.say('Ann', { t: 'rtc.answer', sdp: 'yes', session: 5 }), await s.step('ice', 'cap', { candidate: 'c2' }), await s.step('state', 'cap', 'connected'), await s.step('state', 'cap', 'disconnected');
  await s.step('failSound', true), await s.say('Ann', { t: 'screen.start', video: true, audio: true }), await s.say('Ann', { t: 'screen.stop' }), await s.step('failSound', false);
  await s.act('webAllow', { id: A, screen: false }), await s.say('Ann', { t: 'screen.start', video: true }), await s.act('webAllow', { id: A, screen: true });
  // a camera, a microphone, a screen
  for (const k of ['cam', 'mic', 'scr']) {
    await s.say('Ann', { t: k + '.ice', candidate: { candidate: 'early' } });
    await s.say('Ann', { t: k + '.offer', sdp: k + ' of A' }), await s.say('Ann', { t: k + '.ice', candidate: { candidate: 'a' } }), await s.say('Bob', { t: k + '.ice', candidate: { candidate: 'b' } });
    await s.step('ice', k, { candidate: 'c3' }), await s.step('state', k, 'connecting'), await s.step('state', k, 'connected');
    await s.view(k + ' live');
    if (k === 'scr') await s.act('webAllow', { id: A, scrTop: true, scrFull: true, scrSound: false }), await s.act('webShowScr');
    await s.say('Bob', { t: k + '.stop' });
    await s.say('Bob', { t: k + '.offer', sdp: k + ' of B' }), await s.step('state', k, 'connected'), await s.say('Ann', { t: k + '.stop' });
    await s.view(k + ' B');
    if (k === 'scr') await s.step('closeWindow'), await s.view('window closed');
    else await s.say('Bob', { t: k + '.stop' });
    await s.say('Ann', { t: k + '.offer', sdp: 'bad' }), await s.view(k + ' bad');
    await s.say('Ann', { t: k + '.offer', sdp: k + ' again' }), await s.step('state', k, 'connected'), await s.act('webStopCam', { id: A, kind: k }), await s.view(k + ' stopped');
    await s.say('Ann', { t: k + '.offer', sdp: k + ' last' }), await s.act('webAllow', { id: A, camera: false, mic: false, share: false }), await s.view(k + ' not allowed'), await s.act('webAllow', { id: A, camera: true, mic: true, share: true });
  }
  await s.say('Ann', { t: 'scr.offer', sdp: 'scr f' }), await s.step('state', 'scr', 'failed'), await s.view('failed');
  for (const k of ['cam', 'mic', 'scr']) await s.say('Ann', { t: k + '.offer', sdp: k + ' x' });
  await s.act('webStopCam', { id: A }), await s.act('webStopCam', null), await s.act('webStopCam', { id: B, kind: 'cam' }), await s.view('all stopped');
  // files, words
  await s.up('Ann', 'a photo.JPG', 'x'), await s.up('Ann', 'text.txt', 'abc');
  await s.act('webAllow', { id: A, clipIn: false }), await s.up('Ann', 'c.png', 'abc');
  await s.act('webSendText', { id: A, text: ' hi ' }), await s.act('webSendText', { id: A, text: '  ' }), await s.act('webSendText', { id: 'x', text: 'hi' }), await s.act('webSendText');
  const mine = (f) => path.join(s.dir, 'mine', f);
  await s.act('webSendFiles', { id: A, paths: [mine('a.txt'), 5, mine('none'), mine('')] }), await s.act('webSendFiles', { id: A, paths: [mine('b.png')], kind: 'drop' }), await s.act('webSendFiles', { id: A, paths: 'x' });
  await s.step('pick', [mine('a.txt'), mine('b.png')]), await s.act('webChooseFiles', A), await s.act('webChooseFiles', { id: B, kind: 'drop' }), await s.act('webChooseFiles', 'none');
  let v = await s.view('chats');
  const chat = v.devices.find((d) => d.id === A).chat, item = chat.find((x) => x.file && x.file.name === 'a.txt'), text = chat.find((x) => x.text);
  assert.ok(item && text);
  const to = path.join(s.dir, 'to', 'saved.txt');
  s.raw('pick', [to]);
  for (const x of [{ id: A, item: item.id }, { id: B, item: item.id }, { id: A, item: text.id }, null, { id: A }]) s.raw('act', 'webSaveItem', x), await s.note('save'), s.raw('act', 'webOpenItem', x), await s.note('open'), s.raw('act', 'webOpenItem', { ...x, reveal: true }), await s.note('reveal');
  assert.strictEqual(fs.readFileSync(to, 'utf8'), 'hello');
  s.raw('pick', []), s.raw('act', 'webSaveItem', { id: A, item: item.id }), await s.note('not saved');
  s.raw('pick', [path.join(s.dir, 'no', 'folder')]), s.raw('act', 'webSaveItem', { id: A, item: item.id }), await s.note('cannot be saved');
  s.raw('act', 'webDeleteItem', { id: A, item: item.id }), await s.note('delete');
  await s.act('webChooseFolder', A), await s.act('webChooseFolder', 'x'), await s.act('webShareFolder'), await s.step('pick', []), await s.act('webChooseFolder', A), await s.act('webChooseFiles', A), await s.act('webShareFolder');
  await s.act('webRename', { id: A, name: 'Anna' }), await s.act('webRename'), await s.act('webClearChat', A), await s.act('webClearChat', {});
  await s.view('named');
  for (const [n, ...l] of [['webNewCode', undefined], ['webShareSet', true, 1], ['webAirplaySet', true, 'x'], ['webAirplayStop', undefined], ['webAirplayCtl', 'next', 'toggle', null], ['webAirplayOpt', { music: false, sound: 1, full: true }, null, 'x'], ['webRemotePad', true, 'on'],
    ['webAudio', { engine: 'system', mute: true }, { engine: 'none', mute: 1 }, null], ['webCopy', 'text', 5, 'é'.repeat(1 << 20) + 'more'], ['webNothing', 1]]) for (const x of l) await s.act(n, x);
  await s.view('settings');
  // what plays here
  s.raw('programs', PLAYERS);
  await sleep(3100), await s.note('players', undefined, 100);
  for (const c of ['toggle', 'next', 'play', 'nothing']) await s.say('Ann', { t: 'media.do', cmd: c }), await sleep(650), await s.note('after ' + c);
  // and out
  await s.act('webDisconnect', 'x'), s.raw('act', 'webDisconnect', B), s.raw('act', 'webForget', B), s.raw('act', 'webForget', null);
  for (const end = Date.now() + 5000; s.pages.Bob.ws.readyState !== 3 && Date.now() < end;) await sleep(10); // its page is closed 200 ms after
  await s.note('Bob is out');
  await s.say('Ann', { t: 'cam.offer', sdp: 'cam z' }), await s.say('Ann', { t: 'screen.start', video: true, audio: true });
  s.pages.Ann.ws.close(), await sleep(80), await s.note('left');
  await s.view('left');
  await s.act('webSet', { on: false }), await s.view('off again');
  await s.act('webSet', { on: true }), await sleep(200), await s.view('on again');
}

const face = 'org.mpris.MediaPlayer2', call = (dest, method, ...a) => ['gdbus call --session --dest', dest, '--object-path /org/mpris/MediaPlayer2 --method', method, ...a].join(' ');
const LIST = 'gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.ListNames', ALL = (n) => call(n, 'org.freedesktop.DBus.Properties.GetAll', face + '.Player');
const song = (status, title, more = '') => `({'PlaybackStatus': <'${status}'>, 'Metadata': <{'mpris:trackid': <objectpath '/org/x/1'>, 'xesam:title': <${title}>, 'xesam:artist': <['A, B', "C]'s"]>, 'xesam:album': <'Al\\'b\\n'>, 'mpris:length': <int64 200500000>${more}}>, 'Position': <int64 61000000>},)\n`;
const PLAYERS = { [LIST]: `(['org.freedesktop.DBus', '${face}.firefox.instance_1_2', ':1.5', '${face}.vlc', '${face}.dead'],)\n`, [ALL(face + '.firefox.instance_1_2')]: song('Paused', `"It's"`), [ALL(face + '.vlc')]: song('Playing', `'Söng \\\\ \\'q\\''`), [call(face + '.vlc', face + '.Player.PlayPause')]: '()\n' };

async function media(s) { // PcMedia by itself, as on each system
  const m = (n, ...a) => s.step('m.' + n, ...a);
  await s.step('media', 'linux'), await m('poll'), await m('act', 'play'), await sleep(650), await s.note('later');
  s.raw('programs', PLAYERS), await m('active', true), await m('active', true), await m('act', 'play'), await m('act', 'toggle'), await sleep(650), await s.note('later');
  s.raw('programs', { [ALL(face + '.vlc')]: song('Stopped', `'x'`) }), await m('poll'), await m('act', 'next'), await sleep(650), await s.note('later');
  s.raw('programs', { [ALL(face + '.vlc')]: song('Paused', `'x'`) }), await m('poll'); // the last that played
  s.raw('programs', { [ALL(face + '.vlc')]: `({'PlaybackStatus': <'Playing'>, 'Metadata': <{'xesam:title': <"${'long '.repeat(80)}">, 'xesam:artist': <@as []>}>},)` }), await m('poll');
  s.raw('programs', { [LIST]: '(@as [],)\n' }), await m('poll');
  const ctl = 'playerctl metadata --format {{status}}\t{{playerName}}\t{{xesam:title}}\t{{xesam:artist}}\t{{xesam:album}}';
  s.raw('programs', { [LIST]: null, [ctl]: 'Playing\tvlc\tT\tA\tB\n', 'playerctl next': '' }), await m('poll'), await m('act', 'next'), await sleep(650), await s.note('later');
  for (const x of ['Paused\tvlc\tT', 'Stopped\tvlc\tT\tA\tB', 'Playing\tvlc', '']) s.raw('programs', { [ctl]: x }), await m('poll');
  await m('active', false), await m('position'), await m('seek', 5);
  await s.step('media', 'win'), await m('poll');
  for (const x of [{ title: 'T', state: 'playing', app: 'Spotify' }, { title: 'T', state: 'paused', artist: 'A' }, { title: '' }]) await m('playing', x), await m('poll');
  for (const c of ['play', 'pause', 'previous']) await m('act', c), await sleep(650), await s.note('later');
  // the Mac: its stream
  const line = (o) => m('line', typeof o === 'string' ? o : JSON.stringify(o));
  await s.step('media', 'mac', true), await m('active', true), await line({ title: 'S', artist: 'A', app: 'Music', playing: 1, art: 'data:image/png;base64,AA' }), await line({ title: 'S', artist: 'A', app: 'Music', playing: 0, art: 'http://x' });
  await line('{bad'), await line({ error: 'x', title: 'E' }), await m('act', 'play'), await m('act', 'pause'), await m('act', 'next'), await m('seek', 12.5), await m('seek', 'x');
  await m('position'), await m('position'), await line({ position: 3, duration: 9 }), await m('position'), await sleep(750), await s.note('no answer'), await line({ position: 4 });
  await line({}), await m('active', false);
  await m('act', 'play'), await line({ title: 'S', playing: false }), await s.note('asked first'), await sleep(1600), await s.note('gone after it');
  await m('act', 'pause'), await line({}), await sleep(1600), await s.note('nothing there');
  s.raw('programs', { osascript: '{"app":"Music","title":"M","playing":true}\n' });
  await m('act', 'play'), await sleep(2100), await s.note('silent'), await sleep(2700), await s.note('its poll'), await m('act', 'pause'), await sleep(2800), await s.note('silent again');
  await m('active', true), await line({ title: 'Z' }), await m('gone'), await sleep(2100), await s.note('again'), await m('gone'), await sleep(80), await s.note('it never worked now'), await m('act', 'next'), await sleep(650), await s.note('AppleScript'), await m('active', false);
  s.raw('programs', { osascript: 'not json' }), await m('poll');
}

(async () => {
  const run = async (name, fn) => {
    const s = new Side(name, fn.name);
    await fn(s);
    if (fn === host) await s.end();
    else s.ending = true, s.child.stdin.end();
    return s;
  };
  const [a, b, c, d] = await Promise.all([run('js', host), run('cpp', host), run('js', media), run('cpp', media)]), web = [a, b], now = [c, d];
  let bad = 0;
  for (const [what, [a, b]] of Object.entries({ web, now }))
    for (let k = 0; k < Math.max(a.log.length, b.log.length); k++) {
      try { assert.deepStrictEqual(b.log[k], a.log[k]); } catch (e) { if (++bad <= (Number(process.env.SHOW) || 3)) console.error([`FAIL ${what} ${k} ${JSON.stringify(a.log[k] && a.log[k].what)}`, ` js  ${JSON.stringify(a.log[k])}`, ` c++ ${JSON.stringify(b.log[k])}`].map((x) => x.slice(0, 3000)).join('\n')); }
    }
  if (bad) { console.error(`${bad} steps differ`); process.exit(1); }
  console.log(`webhost: ${web[0].log.length + now[0].log.length} steps the same`);
  process.exit(0);
})();
