// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// appwindows.cpp against linux/pcapps.js, windows/pcapps.js, mac/appsend.js with shared/movewin.js, mac/movewin.js,
// shared/apps-offer.js and shared/mesh-movewin.js: another computer that opens apps, moves windows and leaves, on a made-up
// desktop whose helper answers when it likes. node appwindows.js <program> [seed] [scripts]
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), { EventEmitter } = require('events');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 240;
const T = require('./pretend.js')(seed), { r, int, pick, many, w, say, quiet } = T;
const ROOT = path.join(__dirname, '../../../');
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const lines = [], want = [], seen = {};
const note = (k) => { seen[k] = (seen[k] || 0) + 1; };

// ---- this computer, made up ----
let x;
const cursor = () => ({ x: x.on.cx, y: x.on.cy });
const spot = (d) => ({ bounds: { x: d.x, y: d.y, width: d.w, height: d.h }, workArea: { width: d.workW, height: d.workH }, scaleFactor: d.scale });
const main = () => spot(x.displays.find((d) => d.main) || x.displays[0]);
const screen = {
  getCursorScreenPoint: cursor, dipToScreenPoint: (p) => p, screenToDipRect: (_, q) => q, getPrimaryDisplay: () => (x.os === 'mac' ? { ...main(), displayFrequency: x.on.hz } : { scaleFactor: 1, displayFrequency: 60 }), getAllDisplays: () => x.displays.map(spot),
  getDisplayMatching(q) { // Linux, Windows: told apart by place, to see which was asked about
    if (x.os !== 'mac') return { workArea: { width: 3000 + q.x, height: 2000 + q.y }, scaleFactor: 1 };
    let best = null, most = 0;
    for (const d of x.displays) { const a = Math.max(0, Math.min(q.x + q.width, d.x + d.w) - Math.max(q.x, d.x)) * Math.max(0, Math.min(q.y + q.height, d.y + d.h) - Math.max(q.y, d.y)); if (a > most) { most = a; best = d; } }
    return best ? spot(best) : main();
  },
};
const Real = { linux: require(ROOT + 'linux/remote-input.js'), win: require(ROOT + 'windows/remote-input.js') };
const input = (R) => class {
  static TYPES = R.TYPES;
  handle(m, move, before, pen, force) { say('input', m.t, !!before, !!force); move(0.5, 0.25); if (before && m.t === 'in.md') before(); }
  release() { say('release'); }
};
const spawn = () => { const c = Object.assign(new EventEmitter(), { unref() {} }); queueMicrotask(() => (x.on.fails ? c.emit('error', new Error('No such program')) : c.emit('spawn'))); say('launch', arguments_()); return c; };
let arguments_ = () => null;
const electron = { desktopCapturer: { getSources: async () => [] }, screen, ipcMain: { on() {} }, BrowserWindow: class {} };
const read = fs.readFileSync, link = fs.readlinkSync;
const pid = (p) => /^\/proc\/(\d+)\//.exec(String(p));
fs.readFileSync = (p, ...a) => { const m = x && pid(p); if (!m) return read(p, ...a); const v = x.on.proc[m[1]]; if (!v) throw new Error('gone'); return `${m[1]} (${v[1]}) S ${v[0]} 1`; };
fs.readlinkSync = (p, ...a) => { const m = x && pid(p); if (!m) return link(p, ...a); return '/opt/' + x.on.proc[m[1]][1]; };
Object.assign(process.env, { ProgramFiles: 'C:\\Program Files', ProgramW6432: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', SystemRoot: 'C:\\Windows' });
delete process.env.XDG_SESSION_TYPE;
const list = () => { if (typeof x.list === 'string') throw new Error(x.list); return x.list; };
let back = T.stand({ electron, './remote-input': input(Real.linux), './pcscreen': { fps: () => 60 }, './desktopapps': { list: () => J(list()), icon: async (a) => 'icon:' + a.id, launch(a) { say('launch', a.id); if (x.on.fails) throw new Error('No such program'); return x.on.started; } } });
// Mended in the new one (the owner's word): on Linux a moved window has a picture also when apps aren't shared, as on Windows and the Mac.
const plain = require.extensions['.js'];
require.extensions['.js'] = (m, f) => {
  if (!/linux[\\/]pcapps\.js$/.test(f)) return plain(m, f);
  const was = 'this.allowed || this.rezumes) ? new Set(offered', s = fs.readFileSync(f, 'utf8');
  assert(s.includes(was)); m._compile(s.replace(was, 'this.allowed || this.rezumes || this.moved.size > 0) ? new Set(offered'), f);
};
const Linux = require(ROOT + 'linux/pcapps.js');
process.env.XDG_SESSION_TYPE = 'wayland'; delete require.cache[require.resolve(ROOT + 'linux/pcapps.js')];
const Wayland = require(ROOT + 'linux/pcapps.js');
back();
back = T.stand({ electron, path: path.win32, './remote-input': input(Real.win), './pcscreen': { fps: () => 60 }, './ps': { script: async () => { const l = list(); return JSON.stringify(l); } }, child_process: { spawn: (exe, args) => { arguments_ = () => args[0].replace('shell:AppsFolder\\', ''); return spawn(); } } });
const Win = require(ROOT + 'windows/pcapps.js');
back();
back = T.stand({ electron });
const { AppSend } = require(ROOT + 'mac/appsend.js');
require(ROOT + 'mac/movewin.js');
back();
const { normHidden } = require(ROOT + 'shared/apps-offer.js'), { meshMoves } = require(ROOT + 'shared/mesh-movewin.js');
T.clock();

const DO = {
  new(os, v) {
    T.fresh();
    x = { os, ...v, sessions: 0 };
    const y = x, helper = Object.assign(new EventEmitter(), { send: (cmd, args) => say('helper', cmd, args), request: (cmd, args) => T.ask(cmd, args || {}) });
    if (os === 'mac') {
      const server = Object.assign(new EventEmitter(), { sendToClient: (m) => say('send', m), keySwap: () => y.on.swap });
      Object.defineProperty(server, 'current', { get: () => (y.on.connected ? { transport: y.on.ble ? 'ble' : 'lan' } : null) });
      const a = new AppSend({ server, helper, getSettings: () => y.settings, allows: () => y.on.allowed, displays: { hold: (_, on) => T.ask('hold', on), virtualBounds: () => y.on.virtual } });
      a._toWin = (m) => { if (m.t === 'start') { const { t, ice, session, codec, ...o } = m; y.sessions = session; say('start', session, o); } };
      a._stop = (n) => { a.live.delete(n); say('stop', n); };
      a.on('change', () => say('changed'));
      Object.assign(y, { a, bus: server, helper });
    } else {
      const bus = Object.assign(new EventEmitter(), { send: (m) => say('send', m), status: { get state() { return y.on.connected ? 'connected' : 'off'; } } });
      Object.defineProperty(bus, 'current', { get: () => ({ transport: y.on.ble ? 'ble' : 'lan' }) });
      const sender = Object.assign(new EventEmitter(), { start: (o) => { say('start', ++y.sessions, o); return y.sessions; }, stop: (n) => say('stop', n), inset: (n, i) => say('inset', n, i === undefined ? null : i) });
      const a = new (os === 'win' ? Win : v.wayland ? Wayland : Linux)({ link: bus, helper, sender, get settings() { return y.settings; }, inputAllowed: () => y.on.input, onChange: () => say('changed'), allows: () => y.on.allowed });
      Object.defineProperty(a, 'settings', { get: () => y.settings });
      Object.assign(y, { a, bus, helper, sender });
    }
  },
  on(v) { Object.assign(x.on, v); }, settings(v) { x.settings = v; }, list(v) { x.list = v; }, displays(v) { x.displays = v; },
  welcome() { x.bus.emit(x.os === 'mac' ? 'client' : 'welcome'); }, closed() { x.bus.emit('closed'); },
  msg(m) { if (!x.bus.emit(x.os === 'mac' ? `t:${m.t}` : m.t, m)) say('not ours'); },
  shown() { x.helper.emit('event', 'winShown'); }, ready() { x.helper.emit('ready'); },
  ended(n, status) {
    if (x.os !== 'mac') return x.sender.emit('state', n, { status });
    if (status === 'ended' || status === 'failed') for (const [wid, s] of x.a.streams) if (s === n) { x.a.streams.delete(wid); x.a.failed.add(wid); x.a._stop(s); }
  },
  apply() { if (x.os === 'mac') x.a.applySettings(); else x.a.apply(); },
  own() { const y = x; Promise.resolve(x.a.ownApps()).then((l) => y === x && say('own', l), (e) => y === x && say('own', e.message)); },
  out(id, b) { const y = x; (x.os === 'mac' ? x.a.moveOut(id, b) : x.a.moveOut(id, b ? { x: b[0], y: b[1] } : undefined)).then((ok) => y === x && say('out', ok)); },
  back(id, home) { x.a.bringBack(id === null ? undefined : id, home); },
  adopt(id) { const y = x; if (x.os !== 'mac') return say('adopt', x.a.adopt(id)); x.a.adopt(id).then((ok) => y === x && say('adopt', ok)); },
  unadopt(id) { x.a.unadopt(id || undefined); }, view() { say('view', x.os === 'mac' ? x.a.view : x.a.view()); }, over() { x.a.shutdown(); },
  answer: T.answer, tick: T.tick,
};
async function step(...q) {
  q = J(q);
  w.log = [];
  lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1));
  await quiet();
  if (q[0] === 'new') w.log = [];
  for (const [a, b, c] of w.log) note(`${x.os} ${a}${a === 'send' ? ' ' + b.t + (b.why ? ' ' + b.why : '') : a === 'helper' ? ' ' + b : a === 'ask' ? ' ' + c : ['out', 'adopt'].includes(a) ? ' ' + b : ''}`);
  want.push(w.log);
}

// ---- plain questions ----
const start = () => ({ Name: pick(['Word', 'word', 'Édit', 'Uninstall Word', 'Helpful', 'Help', 'Read Me first', 'unsupported', 'Pack support_x', '1st', 'Zed']), AppID: pick(['{6D809377-6AF0-444B-8957-A3773F02200E}\\Go\\Chrome.EXE', '{7c5a40ef-a0fb-4bfc-874a-c0f2e0b9fa8e}\\x\\a.exe', '{00000000-6AF0-444B-8957-A3773F02200E}\\b.exe', 'C:\\a\\é.exe', 'Calc_8we!App', 'a.b.C', 'x\\y.chm', 'http.url', 'Microsoft.Office', '{6D809377-6AF0-444B-8957-A3773F02200E}\\doc.txt', 'Z.7z', 'q.EXE', 'D:\\x']) });
const folders = { '{6D809377-6AF0-444B-8957-A3773F02200E}': 'C:\\Program Files', '{905E63B6-C1BF-494E-B29C-65B732D3D21A}': 'C:\\Program Files', '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}': 'C:\\Program Files (x86)', '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}': 'C:\\Windows\\System32', '{F38BF404-1D43-42F2-9305-67DE0B28FC23}': 'C:\\Windows', '{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}': 'C:\\Windows\\SysWOW64' };
async function questions() {
  for (let k = 0; k < 300; k++) {
    const raw = r() < 0.05 ? start() : many(int(0, 9), () => (r() < 0.05 ? pick([null, { Name: 1 }]) : start()));
    x = { list: raw, on: { proc: {} } };
    lines.push(JSON.stringify(['start', raw, folders])), want.push(J(await Win.prototype._apps.call({})));
    const h = pick([null, 'x', many(int(0, 5), () => pick(['a', 'b', '', 5, 'x'.repeat(1025), 'é'.repeat(1024)])), many(600, String)]);
    lines.push(JSON.stringify(['hidden', h])), want.push(normHidden(h));
    const bus = Object.assign(new EventEmitter(), { onPeer(_, f) { this.gone = f; } }), hub = { bus, selectedId: 'a', select(id) { return id !== 'x' && (this.selectedId = id, true); } }, m = meshMoves(hub, { PAPP_POLICY: 'p' }), out = [];
    const ops = many(12, () => pick([['policy', pick(['a', 'b', 'x']), { accept: pick([true, false, 1]) }], ['closed', pick(['a', 'b'])], ['select', pick(['a', 'b', ''])], ['ready', pick(['a', 'b', 'x', ''])], ['ready', pick(['a', 'b', ''])]]));
    for (const [what, id, v] of ops) {
      if (what === 'policy') bus.emit('p', v, id); else if (what === 'closed') bus.gone(id); else if (what === 'select') hub.selectedId = id;
      else { let said = null; const ok = m.ready(id || null, (y) => { said = y; }); out.push([ok, said, hub.selectedId, m.accepts(id)]); }
    }
    lines.push(JSON.stringify(['mesh', ops])), want.push(out);
  }
}

// ---- what happens ----
const APPS = {
  linux: [{ id: 'org.gnome.Files.desktop', name: 'Files', exec: '/usr/bin/Nautilus --new %U', wmClass: '' }, { id: 'ed.desktop', name: 'Editor', exec: 'ed', wmClass: 'Ed-Klass' }, { id: 'wrap.desktop', name: 'Wrapped', exec: 'sh -c x' }],
  win: [{ Name: 'Chrome', AppID: '{6D809377-6AF0-444B-8957-A3773F02200E}\\Go\\Chrome.exe' }, { Name: 'Calculator', AppID: 'Calc_8we!App' }, { Name: 'This PC', AppID: 'Microsoft.Windows.Computer' }, { Name: 'File Explorer', AppID: 'Microsoft.Windows.Explorer' }],
  mac: [{ id: 'com.a.Notes', name: 'Notes', icon: 'i' }, { id: 'com.b.Web', name: 'Web' }],
};
const PROGRAMS = { linux: ['nautilus', 'ed', 'sh', 'real'], win: ['C:\\Program Files\\Go\\chrome.exe', 'C:\\w\\calc.exe', 'C:\\Windows\\explorer.exe', 'C:\\other.exe'], mac: [1] };
let wins, nextWid, os;
const place = () => ({ x: int(-50, 2500), y: int(-20, 900), w: int(40, 1400), h: int(40, 900) });
function open(popup, near) {
  const id = nextWid++, p = int(1, 6), o = { wid: id, pid: near ? near.pid : p, title: pick(['A', 'B — é', '']), ...place() };
  if (near) { o.x = near.x + int(0, Math.max(1, near.w - 1)); o.y = near.y + int(0, near.h); if (r() < 0.5) o.owner = near.wid; }
  if (popup) { o.popup = true; if (r() < 0.3) o.w = o.h = 30; }
  if (os === 'linux') { o.cls = pick(['Ed-Klass', 'org.gnome.files', 'Other', 'Real', '']); o.inst = pick(['ed-klass', 'x']); if (r() < 0.4) o.inset = pick([[0, 0, 0, 0], [10, 10, 8, 12], [1, -2, 3, 4], [1]]); }
  if (os === 'win') { o.exe = PROGRAMS.win[(o.pid - 1) % 4]; o.scale = pick([1, 1.5]); if (r() < 0.5) o.aumid = o.exe.includes('calc') ? 'Calc_8we!App' : pick(['Microsoft.Windows.Computer', 'Microsoft.Windows.Explorer', 'z']); if (r() < 0.3) o.ppid = int(1, 6); }
  wins.push(o);
}
function change() {
  const k = r();
  if (k < 0.45 || !wins.length) open(false); else if (k < 0.7) open(true, pick(wins.filter((v) => !v.popup).concat(wins).slice(0, 5)));
  else if (k < 0.85) wins.splice(int(0, wins.length - 1), 1); else Object.assign(pick(wins), place());
}
(async () => {
  await questions();
  for (let n = 0; n < count; n++) {
    os = ['linux', 'win', 'mac'][n % 3]; wins = []; nextWid = 1;
    const ids = os === 'win' ? APPS.win.map((a) => a.AppID) : APPS[os].map((a) => a.id);
    const kept = () => {
      const c = { hidden: r() < 0.2 ? [pick(ids)] : [], moveWindows: r() < 0.9, moveKey: 'MetaRight', offer: true, allow: true };
      return { pcApps: c, apps: c, pcScreen: { mbps: 20 }, monitor: { pacing: pick(['steady', 'smooth']) }, bitrateMbps: 30 };
    };
    const displays = () => [{ x: 0, y: 0, w: 1512, h: 982, main: true, scale: 2, workW: 1512, workH: 944 }, ...(r() < 0.5 ? [{ x: 1512, y: -100, w: 1920, h: 1080, main: false, scale: 1, workW: 1920, workH: 1055 }] : [])];
    const proc = Object.fromEntries(many(6, (k) => [k + 1, [r() < 0.3 ? int(1, 6) : 0, pick(PROGRAMS.linux)]]));
    const list = os === 'win' ? APPS.win : APPS[os];
    await step('new', os, { on: { connected: true, ble: false, allowed: true, input: true, swap: r() < 0.2, cx: int(0, 1500), cy: int(0, 40), virtual: r() < 0.5 ? { x: 5000, y: 0 } : null, hz: pick([60, 120, 144, 0]), fails: false, started: { pid: 3, exe: 'Ed' }, proc }, settings: kept(), displays: displays(), list, wayland: os === 'linux' && r() < 0.06 });
    for (let k = int(0, 3); k--;) open(false);
    // The Windows answer to 'windows' is a fresh object each time; the program gets a parsed one.
    const reply = async (id) => {
      const a = w.asked.get(id), bad = r() < 0.04 && a.what !== 'hold';
      const v = { windows: { windows: a.args && a.args.minimized ? wins.filter((q) => q.wid % 7 === 6) : wins }, deckMinWins: { windows: wins.filter((q) => q.wid % 7 === 6) }, icons: { icons: a.args && a.args.paths && a.args.paths.map((p) => 'i' + p.length) }, appsList: { apps: APPS.mac }, appLaunch: { pid: int(1, 6) }, appWindows: { windows: a.args && a.args.pids ? wins.filter((q) => a.args.pids.includes(q.pid)) : [] } }[a.what] || null;
      await step('answer', id, bad ? 'It said no' : '', bad ? null : v);
    };
    // On the Mac a look that's asked for while one is under way starts a second round today; here it doesn't.
    const settle = async () => { if (os === 'mac') for (let id; (id = [...w.asked].find(([, a]) => a.what === 'appWindows' || a.what === 'hold')?.[0]);) await reply(id); };
    await step('msg', { t: 'papp.policy', accept: true });
    const wid = () => (wins.length ? pick(wins).wid : 1), copied = () => (x.a.windows.length && r() < 0.95 ? pick(x.a.windows).wid : wid());
    for (let k = int(30, 90); k--;) {
      await settle();
      const c = r();
      if (c < 0.3 && w.asked.size) await reply(pick([...w.asked.keys()]));
      else if (c < 0.48) await step('tick', pick([1, 60, 250, 250, 700, 1600, 3200, 5000]));
      else if (c < 0.58) { change(); if (os !== 'mac') await step('shown'); }
      else if (c < 0.66) await step('msg', { t: 'papp.launch', id: r() < 0.95 ? pick(ids) : 'nope' });
      else if (c < 0.72) await step('out', wid(), os === 'mac' ? (wins.find((v) => v.wid === 1) || { pid: int(1, 6) }).pid : r() < 0.5 ? [int(0, 99) + 0.5, 7.2] : null);
      else if (c < 0.735) await step('msg', { t: 'papps.list' });
      else if (c < 0.785) await step('msg', { t: pick(['in.mm', 'in.md', 'in.mu', 'in.wh', 'in.kd', 'in.ku']), wid: copied(), x: 0.25, y: 0.5, b: pick([0, 1, 9, -3, 2.7]), dx: 1, dy: 2, code: pick(['KeyA', 'MetaLeft', 'ControlLeft', 'x'.repeat(33)]) });
      else if (c < 0.83) await step('msg', { t: pick(['papp.focus', 'papp.close', 'papp.close', 'papp.return']), wid: copied() });
      else if (c < 0.845) await step('msg', { t: 'papp.size', wid: copied(), w: pick([49, 50, 800, 900.5]), h: pick([600, 16385]) });
      else if (c < 0.865) await step('adopt', os === 'mac' ? pick(['com.a.Notes', 'com.c', 'a b', '']) : os === 'win' ? pick([PROGRAMS.win[0], PROGRAMS.win[1], PROGRAMS.win[3], 'x']) : pick(['Ed-Klass', 'Other', '']));
      else if (c < 0.872) await step('unadopt', r() < 0.5 ? '' : 'Other');
      else if (c < 0.885) await step('back', r() < 0.5 ? null : copied(), r() < 0.3);
      else if (c < 0.9) await step('ended', int(1, Math.max(1, x.sessions)), pick(['failed', 'ended', 'connected']));
      else if (c < 0.915) { await step('on', { allowed: r() < 0.6 }); await step('apply'); }
      else if (c < 0.93) { await step('settings', kept()); await step('apply'); }
      else if (c < 0.94) await step('msg', { t: 'papp.policy', accept: r() < 0.7 });
      else if (c < 0.95) await step('view');
      else if (c < 0.96) await step('own');
      else if (c < 0.97) { await step('on', { connected: false }); await step('closed'); await step('tick', pick([1, 400])); await step('on', { connected: true }); await step('welcome'); await step('msg', { t: 'papp.policy', accept: true }); }
      else if (c < 0.975) await step('ready');
      else if (c < 0.98) await step('list', r() < 0.3 ? 'Kaputt' : list);
      else await step('on', pick([{ ble: r() < 0.3 }, { fails: r() < 0.3 }, { input: r() < 0.7 }, { cx: int(0, 1500) }]));
    }
    await settle();
    await step('over'); await step('view');
  }
  const program = process.argv[2];
  // Today a stream starts a turn after what else happens at that moment (it looks the window up first): each kind in its own order.
  const sorted = (a) => { a.pids.sort((p, q) => p - q); }; // which processes, in no order that matters
  const kind = (e) => (e[0] === 'ask' ? 0 : e[0] === 'start' ? 1 : e[0] === 'changed' ? 2 : 3);
  T.compare(program, lines, want, (l) => (Array.isArray(l) && Array.isArray(l[0]) && typeof l[0][0] === 'string' ? [0, 1, 2, 3].map((k) => l.filter((e) => kind(e) === k).map((e) => (e[0] === 'ask' && e[3] && e[3].pids && sorted(e[3]), e))) : l));
  for (const k of ['linux', 'win']) for (const v of ['start', 'stop', 'launch', 'out true', 'out false', 'adopt true', 'helper winPark', 'helper winPlace', 'helper winClose', 'helper winMove', 'send papp.windows', 'send papps.result']) assert.ok(seen[`${k} ${v}`] > 0, `never: ${k} ${v} ${JSON.stringify(seen)}`);
  for (const v of ['start', 'stop', 'out true', 'adopt true', 'ask hold', 'ask appPlace', 'ask appClose', 'helper input', 'send papp.windows']) assert.ok(seen[`mac ${v}`] > 0, `never: mac ${v} ${JSON.stringify(seen)}`);
  console.log(`appwindows: 900 questions, ${count} scripts, ${lines.length} lines the same (seed ${seed})`, process.env.SEEN ? seen : '');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
