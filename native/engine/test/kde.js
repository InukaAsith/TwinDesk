// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// kdemoves.cpp with appwindows.cpp against linux/kde/{moves,component,geometry}.js with linux/pcapps.js: windows dragged out
// to two devices, their menus and dialogs, used from there, resized, lost, brought back; KWin's part installed and taken out.
// node kde.js <program> [seed] [scripts]
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 260;
const T = require('./pretend.js')(seed), { r, int, pick, many, w, say, quiet } = T;
const ROOT = path.join(__dirname, '../../../');
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const lines = [], want = [], seen = {};
const note = (k) => { seen[k] = (seen[k] || 0) + 1; };
let x;

// ---- this computer, made up ----
const area = { bounds: { x: 0, y: 0, width: 1, height: 1 }, workArea: { width: 1, height: 1 }, scaleFactor: 1, displayFrequency: 60 };
const electron = { screen: { getPrimaryDisplay: () => area, getDisplayMatching: () => area, getCursorScreenPoint: () => ({ x: 0, y: 0 }) }, desktopCapturer: { getSources: async () => [] } };
class Input { static TYPES = require(ROOT + 'linux/remote-input.js').TYPES; constructor(o) { this.o = o; } release() { say('release', this.o.id); } handle() {} }
process.env.XDG_SESSION_TYPE = 'wayland';
let binary = 'kde-capture';
const spawn = () => {
  const y = x, p = Object.assign(new EventEmitter(), { id: ++y.bridges, stdout: new EventEmitter(), stderr: new EventEmitter() });
  p.stdin = Object.assign(new EventEmitter(), { writable: true, write: (s) => say('bridge', p.id, JSON.parse(s)), end() { if (p.stdin.writable) say('bridge end', p.id); p.stdin.writable = false; } });
  p.kill = () => say('bridge kill', p.id);
  y.bridge[p.id] = p;
  say('bridge start', p.id);
  return p;
};
let back = T.stand({ electron, './remote-input': Input, './pcscreen': { fps: () => 60 }, './desktopapps': { list: () => [], icon: async () => '' }, './frames': { get binary() { return binary; }, setBinary(b) { binary = b === undefined ? '' : String(b); } },
  child_process: { spawn, execFile: (f, a, o, done) => T.ask('check', f).then((out) => done(null, out), done) },
  readline: { createInterface: ({ input }) => ({ on: (_, f) => input.on('line', f) }) } });
const { Moves, eligible } = require(ROOT + 'linux/kde/moves.js'), { Component } = require(ROOT + 'linux/kde/component.js'), G = require(ROOT + 'linux/kde/geometry.js');
const PcApps = require(ROOT + 'linux/pcapps.js');
back();
T.clock();
Object.defineProperty(process, 'pid', { value: 77 });
console.warn = () => {};
process.on('unhandledRejection', (e) => { console.error(e); process.exit(1); });

const DO = {
  new(v) {
    T.fresh();
    binary = 'kde-capture';
    const y = x = { ...v, bridges: 0, bridge: {}, sessions: 0, pcs: {} };
    const onChange = () => say('changed');
    y.kvm.cfg = { mouse: true, get keyboard() { return y.kvm.keyboard; } };
    y.kvm.blockEdge = () => false; y.kvm._canDriveTo = () => true;
    y.kvm.layoutSync = { cross: () => y.crossing, get displays() { return y.crossing ? { [y.crossing.to]: y.crossing.displays } : {}; } };
    y.kvm._onHelper = (_, m) => say('go', m.side, m.offset);
    const helper = { get running() { return y.on.helper; }, send: () => !y.on.stuck };
    const peers = { byId: { get: (id) => ({ returnFocused: () => { say('return focused', id); return y.on.focused; } }) } };
    y.moves = new Moves({ kvm: y.kvm, helper, settings: y.settings, apps: () => ({ unit: (id) => y.pcs[id] }), peers: () => peers, onChange,
      component: v.component && class extends Component { constructor(m) { super(m, (a) => T.ask('component', a)); } } });
    for (const id of ['a', 'b']) {
      const link = Object.assign(new EventEmitter(), { send: (m) => say('send', id, m), status: { get state() { return y.on.up[id] ? 'connected' : 'off'; } }, current: { deviceId: id, get transport() { return y.on.ble[id] ? 'ble' : 'lan'; } } });
      const sender = Object.assign(new EventEmitter(), { start: (o) => { say('start', id, o); return ++y.sessions; }, stop: (n) => say('stop', id, n), inset() {}, windowGeometry: (n, i) => n !== undefined && say('geometry', id, [n, i]) });
      const h = Object.assign(new EventEmitter(), { send: (cmd, args) => say('helper', id, { ...args, cmd }), request: async () => ({ windows: [] }) });
      y.pcs[id] = new PcApps({ id, kdeMoves: y.moves, link, helper: h, sender, settings: y.settings, inputAllowed: () => true, onChange, allows: () => y.on.allowed });
    }
  },
  set(what, v) { Object.assign(what === 'on' ? x.on : x.kvm, v); }, crossing(v) { x.crossing = v; }, settings(v) { Object.assign(x.settings, v); },
  apply() { for (const id of ['a', 'b']) x.pcs[id].apply(); },
  said(n, m) { const p = x.bridge[n]; if (p) p.stdout.emit('line', typeof m === 'string' ? m : JSON.stringify(m)); },
  closed(n, why) { const p = x.bridge[n]; if (!p) return; delete x.bridge[n]; p.stdin.writable = false; if (why) p.stderr.emit('data', why); p.emit('close'); },
  msg(id, m) { x.pcs[id].link.emit(m.t, m); }, up(id) { x.pcs[id].link.emit('welcome'); }, down(id) { x.pcs[id].link.emit('closed'); },
  state(id, n, status, error) { x.pcs[id].sender.emit('state', n, { status, error }); },
  act(a) { if (x.moves.component) x.moves.component.act(a); }, mode() { x.moves.modeChanged(); },
  suspend(on) { x.moves.suspended = on; if (on) x.moves.shutdown(); else x.moves.apply(); }, quit() { x.moves.closed = true; x.moves.shutdown(); },
  answer: T.answer, tick: T.tick,
  view() { const c = x.moves.component; say('view', c ? c.view() : null, c ? c.ready : true, x.moves.error, x.pcs.a.view(), x.pcs.b.view()); },
};
async function step(...q) {
  q = J(q);
  w.log = [];
  lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1));
  await quiet();
  if (q[0] === 'new') w.log = [];
  for (const [a, b, c] of w.log) note(a === 'send' ? `send ${c.t}` : a === 'bridge' ? `bridge ${c.cmd}${c.input ? ' ' + c.input.t + (c.input.click ? ' click' : '') : ''}` : a === 'ask' ? `ask ${c}` : a === 'start' ? (c.kdeParent ? 'start menu' : 'start') : a);
  want.push(J(w.log));
}

// ---- plain questions ----
const display = (k) => ({ id: String(k), x: int(-2, 2) * 960, y: int(-1, 1) * 540, w: pick([1280, 1920, 2560, 9000]), h: pick([720, 1080, 1440]), scale: pick([1, 1.25, 1.333333, 2, 5, 0]), primary: r() < 0.3 });
const SIDES = ['left', 'right', 'top', 'bottom'];
function questions() {
  binary = '/bin/sh'; // it's there
  for (const e of [['wayland', 'KDE'], ['wayland', 'kde'], ['x11', 'KDE'], ['wayland', 'KDE:x'], ['', '']]) lines.push(JSON.stringify(['eligible', ...e])), want.push(eligible({ XDG_SESSION_TYPE: e[0], XDG_CURRENT_DESKTOP: e[1] }));
  for (let k = 0; k < 1500; k++) {
    const displays = many(int(0, 4), display), offset = pick([null, 0, 1, r()]), side = pick(SIDES);
    const m = { side, offset: 0.5, width: int(1, 4000), height: int(1, 3000), scale: pick([1, 1.5, 9, undefined]), ...(r() < 0.6 ? { screenWidth: int(600, 4000), screenHeight: int(400, 2400) } : {}) };
    const t = G.target({ layoutSync: { cross: () => ({ offset }), displays: { p: displays } } }, { link: { current: { deviceId: 'p' } } }, m), f = G.fit(m.width, m.height, t);
    lines.push(JSON.stringify(['target', displays, offset, side, m])), want.push([t.width, t.height, t.scale, f.width, f.height]);
  }
}

// ---- what happens ----
const settingsOf = () => ({ pcApps: { moveWindows: r() < 0.93, moveKey: '', hidden: [], allow: false }, pcScreen: { input: r() < 0.93, mbps: 20 }, monitor: { pacing: pick(['steady', 'smooth']) } });
const crossing = () => (r() < 0.05 ? null : { to: pick(['a', 'a', 'b', 'c']), offset: r(), displays: many(int(0, 3), display) });
const KWIN = [...'abcdefghij'].map((c) => 'uuid-' + c);
(async () => {
  questions();
  for (let n = 0; n < count; n++) {
    const component = r() < 0.7, windows = new Map(); // KWin's
    await step('new', { component, settings: { ...settingsOf(), pcApps: { moveWindows: true, moveKey: '', hidden: [], allow: false } }, crossing: crossing(), on: { up: { a: true, b: true }, ble: { a: false, b: false }, helper: true, stuck: false, focused: true, allowed: r() < 0.5 }, kvm: { mode: 'home', partner: '', locked: false, keyboard: true, keyboardOnly: false } });
    const reply = async (id) => {
      const a = w.asked.get(id), bad = r() < 0.05;
      const info = { state: pick(['installed', 'installed', 'installed', 'external', 'missing', 'update', 'deps', 'failed']), managed: r() < 0.7 };
      await step('answer', id, bad ? 'It said no ' + 'é'.repeat(pick([1, 900])) : '', bad ? null : a.what === 'check' ? pick(['held\n', 'held\n', 'held\n', 'held', 'up\n']) : info);
    };
    const now = () => x.bridges; // the newest bridge
    const status = (id, more = {}) => ({ event: 'status', uuid: id, ...windows.get(id), ...more });
    if (component) { await step('act', 'check'); await step('answer', w.calls, '', { state: 'installed', managed: true }); }
    await step('said', now(), { event: 'ready' });
    for (const id of ['a', 'b']) await step('msg', id, { t: 'papp.policy', accept: true });
    const drag = async (id) => {
      const o = { pid: r() < 0.04 ? 77 : int(1, 3), title: pick(['Doc', 'Édit']), x: int(0, 500), y: int(0, 500), width: int(80, 3000), height: int(60, 2000), scale: pick([1, 1.5]), minimized: false, menus: [] };
      windows.set(id, o);
      await step('crossing', crossing());
      await step('said', now(), { event: 'drag', uuid: id, ...o, side: pick(SIDES), offset: pick([0, 0.3, 1, r(), 1.2, null]), screenWidth: 1920, screenHeight: 1080, ...(r() < 0.2 ? { home: { width: 600, height: 400 } } : {}) });
      if (r() < 0.95) for (const [k, a] of [...w.asked]) if (a.what === 'check') await step('answer', k, '', 'held\n');
      if (r() < 0.95) await step('said', now(), status(id, { cmd: 'claim' }));
      if (r() < 0.9) await live(id);
    };
    const mine = (id) => x.moves.windows.get(id);
    const live = async (id) => { // its picture is there, and it's put away
      const m = mine(id), s = m && m.pc.streams.get(m.wid);
      if (!s) return;
      await step('state', m.pc.input.o.id, s, 'live', '');
      windows.get(id).minimized = true;
      if (r() < 0.95) await step('said', now(), status(id, { cmd: 'park' }));
    };
    const moved = () => [...x.moves.windows.values()];
    const any = () => { // a stream's window over there: one, or a menu's
      const l = moved().flatMap((m) => [[m.pc.input.o.id, m.wid], ...[...m.menus.values()].flatMap((q) => [[m.pc.input.o.id, q.wid], [m.pc.input.o.id, q.wid]])]);
      return l.length && r() < 0.97 ? pick(l) : [pick(['a', 'b']), int(1, 9)];
    };
    const input = (t, at) => ({ t, x: at ? 0.5 : pick([0, 0.25, 1, r(), 1.5, null]), y: 0.5, b: r() < 0.8 ? 0 : pick([1, 4, 5, 1.5]), dx: 1, dy: pick([2, 2, null]), code: pick(['KeyA', 'F1', 'bad-code', '', 'x'.repeat(41)]) });
    for (let k = int(40, 120); k--;) {
      const c = r(), ws = moved();
      if (c < 0.03 && w.asked.size) await reply(pick([...w.asked.keys()]));
      else if (c < 0.12 && ws.length < 7) await drag(pick(KWIN));
      else if (c < 0.2) await step('tick', pick([1, 100, 180, 200, 700, 1600, 4000, 5000, 15000].slice(0, r() < 0.8 ? 6 : 9)));
      else if (c < 0.45) { // used from there
        const [id, wid] = any(), kind = r();
        if (kind < 0.6) { // a click, a drag
          const d = input('in.md', r() < 0.8);
          await step('msg', id, { ...d, wid });
          if (r() < 0.3) await step('msg', id, { ...input('in.mm', r() < 0.5), wid });
          if (r() < 0.15) await step('tick', 180);
          if (r() < 0.9) await step('msg', id, { ...d, t: 'in.mu', ...(r() < 0.1 ? { b: 2 } : {}), wid });
        } else await step('msg', id, { ...input(pick(['in.mm', 'in.wh', 'in.kd', 'in.ku', 'in.md', 'in.odd']), false), wid });
      } else if (c < 0.62 && ws.length) { // KWin says how it is
        const m = pick(ws), o = windows.get(m.uuid) || { width: 1, height: 1, menus: [] };
        const local = r() < 0.4;
        if (r() < 0.5) o.menus = many(int(0, pick([2, 2, 8])), (i) => ({ uuid: 'menu-' + pick([i, i, 'x']), local: local || undefined, x: int(-99, 900), y: int(-99, 900), width: int(0, 300), height: int(1, 300), ...(r() < 0.05 ? { excluded: true } : {}) }));
        if (r() < 0.2) o.width = int(50, 900) + pick([0, 0.4, 0.5]);
        if (r() < 0.1) o.title = pick(['Doc', 'New']);
        if (r() < 0.12) o.minimized = !o.minimized;
        if (r() < 0.1) o.scale = pick([1, 1.5, 2]);
        if (r() < 0.2) o.capture = { width: int(1, 3), height: 5 };
        windows.set(m.uuid, o);
        await step('said', now(), status(m.uuid, r() < 0.2 ? { cmd: 'resize' } : {}));
      } else if (c < 0.67) { // a dialog
        const parent = x.moves.receiver || ws[0], id = pick(KWIN);
        if (parent) {
          const o = { pid: often(parent.info.pid), title: 'Ask', width: int(50, 700), height: int(50, 500), scale: 1, minimized: r() < 0.95, menus: [] };
          if (!mine(id)) windows.set(id, o);
          await step('said', now(), { event: 'child', owner: parent.uuid, uuid: id, ...o });
          if (r() < 0.9) await live(id);
        }
      } else if (c < 0.7 && ws.length) await step('said', now(), { event: pick(['gone', 'gone', 'unsupported', 'blocked', 'odd']), uuid: pick(ws).uuid });
      else if (c < 0.76) { const id = pick(['a', 'b']), s = [...x.pcs[id].streams.values()]; await step('state', id, s.length ? pick(s) : 1, pick(['live', 'live', 'disconnected', 'failed', 'ended', 'closed', 'connecting']), pick(['', '', 'Why'])); }
      else if (c < 0.82) { const [id, wid] = any(); await step('msg', id, { t: pick(['papp.close', 'papp.return', 'papp.focus']), wid }); }
      else if (c < 0.86) { const [id, wid] = any(); await step('msg', id, { t: 'papp.size', wid, w: pick([800, 5000, 49, 700.5]), h: pick([600, 16384, 16385]) }); }
      else if (c < 0.89) { await step('set', 'kvm', pick([{ mode: 'home' }, { mode: 'home', locked: false, keyboardOnly: false, partner: '' }, { mode: 'driving', partner: pick(['', 'a', 'b']) }, { mode: 'driven' }, { locked: r() < 0.5 }, { keyboard: r() < 0.7 }, { keyboardOnly: r() < 0.5 }])); if (r() < 0.6) await step('mode'); }
      else if (c < 0.905) await step('set', 'on', pick([{ helper: r() < 0.7 }, { stuck: r() < 0.3 }, { focused: r() < 0.7 }, { allowed: r() < 0.5 }, { ble: { a: r() < 0.2, b: false } }]));
      else if (c < 0.92) { await step('settings', settingsOf()); await step('apply'); }
      else if (c < 0.925) await step('msg', pick(['a', 'b']), { t: 'papp.policy', accept: r() < 0.8 });
      else if (c < 0.94) { const id = pick(['a', 'b']); await step('set', 'on', { up: { ...x.on.up, [id]: false } }); await step('down', id); await step('set', 'on', { up: { a: true, b: true } }); await step('up', id); await step('msg', id, { t: 'papp.policy', accept: true }); }
      else if (c < 0.96) await step('act', pick(['check', 'deps', 'install', 'remove', 'odd']));
      else if (c < 0.965) { await step('suspend', true); await step('tick', 10); await step('suspend', false); }
      else if (c < 0.975) { const l = Object.keys(x.bridge); if (l.length) await step('closed', Number(r() < 0.8 ? l[0] : pick(l)), pick(['', 'It broke'])); if (r() < 0.8) await step('apply'); await step('said', now(), { event: 'ready' }); }
      else if (c < 0.98) await step('said', now(), pick([{ event: 'backend', binary: '/usr/lib/kde-capture' }, { event: 'ready' }, 'not JSON']));
      else await step('view');
      for (const [id, a] of [...w.asked]) if (a.what === 'component' && r() < 0.5) await step('answer', id, '', { state: 'installed', managed: true });
    }
    if (r() < 0.5) await step('quit');
    await step('view');
  }
  // What went wrong with a line that isn't one is said in our own words.
  const own = (v) => { if (typeof v === 'string' && /^(Unexpected|KWin bridge: not understood)/.test(v)) return 'not understood'; if (Array.isArray(v)) return v.map(own); if (v && typeof v === 'object') for (const k of Object.keys(v)) v[k] = own(v[k]); return v; };
  T.compare(process.argv[2], lines, want, (l) => { l = own(l); if (Array.isArray(l) && l[0] && l[0][0] === 'view' && !x0(l)) l[0][1] = null; return l; });
  for (const k of ['start', 'start menu', 'stop', 'go', 'geometry', 'return focused', 'ask check', 'ask component', 'bridge claim', 'bridge park', 'bridge resize', 'bridge return', 'bridge kill', 'bridge input release', 'bridge input in.md click', 'bridge input in.md', 'bridge input in.mu', 'bridge input in.mm', 'bridge input in.wh', 'bridge input in.kd'])
    assert.ok(seen[k] > 0, `never: ${k} ${JSON.stringify(seen)}`);
  if (process.platform === 'linux') real();
  console.log(`kde: 1500 questions, ${count} scripts, ${lines.length} lines the same (seed ${seed})`, process.env.SEEN ? seen : '');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
const often = (v) => (r() < 0.95 ? v : 9);
const x0 = (l) => l[0][1] && 'state' in l[0][1] && l[0][1].state !== 'checking'; // without a component today's has no view

// Its programs, run as they are.
function real() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kde-'));
  try {
    fs.writeFileSync(path.join(dir, 'bridge.py'), 'import sys\nprint(\'"go"\', flush=True)\nfor l in sys.stdin: print(l.strip(), flush=True)\nsys.stderr.write("bye")\n');
    fs.writeFileSync(path.join(dir, 'component.py'), 'import sys, json, os\nif sys.argv[1] == "bad": sys.exit("No way")\nprint(json.dumps({"action": sys.argv[1], "by": json.loads(sys.argv[2])[-1], "path": os.environ["PATH"], "lib": os.environ.get("LD_LIBRARY_PATH")}))\n');
    fs.writeFileSync(path.join(dir, 'kde-capture'), '#!/bin/sh\necho held\n', { mode: 0o755 });
    const run = cp.spawnSync(process.argv[2], ['real', dir], { encoding: 'utf8', env: { ...process.env, LD_LIBRARY_PATH: '/nothing' } });
    assert.strictEqual(run.stdout, '"go"|{"n":1}|{"n":2}|closed:bye|\n/held\n/{"action":"check","by":"/usr/bin/pkexec","path":"/usr/bin:/bin","lib":null}\nNo way\n', run.stderr);
    assert.strictEqual(run.status, 0, run.stderr);
  } finally { fs.rmSync(dir, { recursive: true }); }
}
