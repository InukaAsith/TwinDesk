// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// deck.cpp against shared/deck.js: devices that come, tap, drag, edit and go, and a system that answers when it likes, or
// says no. What both ask it for and tell the devices is compared after every step. node deck.js <program> [seed] [scripts]
'use strict';
const assert = require('assert'), cp = require('child_process'), path = require('path');
const { EventEmitter } = require('events');
const NOW = 1790000000000, SHARED = path.join(__dirname, '../../../shared/');
Date.now = () => NOW;
const M = require(SHARED + 'deck-model.js');

const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 150;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const many = (n, f) => Array.from({ length: n }, (_, k) => f(k));

// ---- today's Deck, its system and its clock made up ----
let w = null;
const say = (...m) => w.log.push(m);
const ask = (what, args = null) => new Promise((ok, no) => { say('ask', ++w.calls, what, args); w.asked.set(w.calls, { what, args, ok, no }); });
const real = setImmediate;
global.setTimeout = (f, ms) => { w.timers.push({ at: w.clock + ms, id: w.next, f }); return w.next++; };
global.clearTimeout = (id) => { if (w) w.timers = w.timers.filter((t) => t.id !== id); };
const quiet = async () => { for (let k = 0; k < 3; k++) await new Promise((ok) => real(ok)); };
const stand = (file, x) => { const p = require.resolve(SHARED + file); require.cache[p] = { id: p, filename: p, loaded: true, exports: x }; };
stand('obs.js', { Obs: class { state() { return ask('obsState'); } run(what, name) { return ask('obsRun', { what, name: name || '' }); } close() {} }, seal: (v) => 'plain:' + v, unseal: () => '', DEFAULT_PORT: 4455 });
stand('deck-agents.js', { Agents: () => (o) => ask('agents', o), build: (repo, branch) => ask('build', { repo, branch }) });
const { startDeck, Deck } = require(SHARED + 'deck.js');
// Different on purpose (#686): a slider at rest has the levels told again, 300 ms after its last gap.
Deck.prototype._slide = function (id, s, a, value) {
  s.value = Math.max(0, Math.min(1, value));
  if (s.busy) return;
  const go = () => {
    const v = s.value;
    s.value = undefined, s.busy = true;
    this.level(a, v).catch(() => {}).finally(() => {
      s.timer = setTimeout(() => {
        s.timer = null, s.busy = false;
        if (s.value !== undefined) return go();
        clearTimeout(this.rest);
        this.rest = setTimeout(() => { if (Deck.all.has(this)) this.pushState().catch(() => {}); }, 300);
      }, 60);
    });
  };
  go();
};
const sys = {
  caps: () => w.caps, displays: () => w.displays, perf: (st) => ({ cpu: st.cpu || 0 }), winKeys: (k) => ({ min: ['MetaLeft', 'KeyH'], left: ['MetaLeft', 'ArrowLeft'] }[k] || null),
  volume: (o) => ask('volume', o), setDefault: (id, input) => ask('setDefault', { id, input }), mixSet: (o) => ask('mixSet', o), spotify: (o) => ask('spotify', o),
  btRadio: (on) => ask('btRadio', { on }), btConnect: (id, on) => ask('btConnect', { id, on }), setBright: (id, level) => ask('setBright', { id, level }),
  frame: (wid, f) => ask('frame', { wid, ...f }), deskGo: (id) => ask('deskGo', { id }), deskMove: (wid, id) => ask('deskMove', { wid, id }), winOp: (wid, op) => ask('winOp', { wid, op }),
  sys: (what) => ask('sys', { what }), openApp: (id) => ask('openApp', { id }), open: (p) => ask('open', { path: p }), script: (p) => ask('script', { path: p }), url: (url) => ask('url', { url }),
};
for (const k of ['audio', 'mix', 'bt', 'bright', 'wins', 'desks', 'state', 'apps']) sys[k] = () => ask(k);
const helper = { send: (cmd, args) => say('send', cmd, args), request: (cmd, args) => ask(cmd, args) };
const DO = {
  new(platform, settings, caps, displays) {
    for (const d of [...Deck.all]) d.shutdown();
    w = { log: [], settings, caps, displays, helper: true, clock: 0, next: 1, calls: 0, timers: [], asked: new Map(), servers: new Map(), was: JSON.stringify(settings) };
    w.deck = startDeck({
      platform, helper: () => (w.helper ? helper : null), server: null, settings: () => w.settings, readClipboard: () => 'copied ⌘', onChange: () => say('changed'), sys,
      saveSettings: () => { const t = JSON.stringify(w.settings); if (t !== w.was) say('kept', w.settings); w.was = t; },
    });
  },
  join(n, who, web) {
    let v = w.servers.get(n);
    if (v) { v.current = who; v.emit('client', who); return; }
    v = Object.assign(new EventEmitter(), { current: who, sendToClient: (m) => say('to', n, m) });
    w.servers.set(n, v);
    if (web) w.deck.web(v); else w.deck.add(v);
  },
  closed(n) { const v = w.servers.get(n); v.current = null; v.emit('closed'); },
  msg(n, m) { w.servers.get(n).emit(`t:${m.t}`, m); },
  answer(k, why, v) { const a = w.asked.get(k); w.asked.delete(k); if (why) a.no(new Error(why)); else a.ok(v); },
  async tick(ms) {
    const to = w.clock + ms;
    for (;;) {
      const t = w.timers.filter((x) => x.at <= to).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!t) break;
      w.timers.splice(w.timers.indexOf(t), 1);
      w.clock = t.at; t.f(); await quiet();
    }
    w.clock = to;
  },
  helper(on) { w.helper = on; },
  caps(c) { w.caps = c; },
  turn(on) { w.deck.turn(on); },
  save(l) { w.deck.save(l); },
  view() { say('view', w.deck.view()); },
  exec(a) { w.deck.exec(a).then(() => say('did', '', null), (e) => say('did', e.message, null)); },
  state(obs) { w.deck.state(obs).then((v) => say('state', '', v)); },
  gitHub(...v) { say('token', w.deck.gitHub(...v).hasToken); },
  obsConfig() { say('obs', w.deck.obsConfig()); },
  setObs(v) { w.deck.setObs(v).then((x) => say('obsState', '', x)); },
};

// ---- what happens ----
const APPS = { mac: [['com.a.Notes', 'Notes'], ['com.b.Web', 'Web'], ['org.c.Edit', 'Edit']], win: [['{6D809377-6AF0-444B-8957-A3773F02200E}\\Go\\Chrome.exe', 'Chrome'], ['Calc_8we!App', 'Calculator'], ['Other', 'Other']], linux: [['org.gnome.Files.desktop', 'Files'], ['firefox.desktop', 'Firefox'], ['x.y.Term.desktop', 'Terminal']] };
const KEYS = { mac: ['com.a.Notes', 'com.b.Web', 'com.evil'], win: ['C:\\Program Files\\Go\\chrome.exe', 'calc_8WE!App', 'C:\\evil.exe', 'Other'], linux: ['files', 'firefox', 'org.gnome.files', 'evil', 'termx'] };
let os = 'mac', nextWid = 1;
const box = () => ({ x: int(-50, 1500), y: int(-20, 700), w: int(100, 1400), h: int(80, 900) });
const win = (min) => {
  const k = pick(KEYS[os]), title = pick(['A', 'B — é', '', 'x'.repeat(130), '💻'.repeat(70)]);
  return { wid: r() < 0.7 ? int(1, 6) : nextWid++ + 10, pid: int(1, 9), ...(r() < 0.8 ? { app: k.split(/[.\\]/).pop() } : {}), ...(os === 'mac' ? { bundle: k } : os === 'win' ? (k.includes('\\') ? { exe: k } : { exe: 'C:\\w\\host.exe', aumid: k }) : { cls: k }), title, ...(min ? {} : box()) };
};
const once = (l) => { const seen = new Set(); return l.filter((x) => !seen.has(x.wid) && seen.add(x.wid)); };
const audio = () => ({ outputs: many(int(0, 3), (k) => ({ id: `o${k}`, name: `Out ${k}`, on: r() < 0.4 })), inputs: many(int(0, 3), (k) => ({ id: `i${k}`, name: `In ${k}`, on: r() < 0.4 })), ...(r() < 0.9 ? { volume: int(0, 100) / 100, muted: r() < 0.5 } : {}), ...(r() < 0.8 ? { micVolume: 0.5, micMuted: r() < 0.5 } : {}) });
const reply = ({ what, args }) => {
  switch (what) {
    case 'audio': return audio();
    case 'mix': return many(int(0, 3), (k) => ({ name: pick(['Spotify', 'firefox', 'Éa']), level: k / 4, muted: r() < 0.5, id: k }));
    case 'bt': return { radio: r() < 0.5, devices: many(int(0, 3), (k) => ({ id: `b${k}`, name: `Buds ${k}`, connected: r() < 0.5 })) };
    case 'bright': return r() < 0.1 ? {} : { displays: many(int(0, 2), (k) => ({ id: `${k + 1}`, name: 'Screen', level: int(0, 10) / 10 })) };
    case 'state': return { ...(r() < 0.8 ? { dark: r() < 0.5 } : {}), ...(r() < 0.5 ? { dnd: r() < 0.5 } : {}), cpu: 0.25 };
    case 'wins': { const windows = once(many(int(0, 5), () => win())), minimized = once(many(int(0, 2), () => win(true))).filter((m) => !windows.some((x) => x.wid === m.wid)); return { windows, ...(r() < 0.8 ? { minimized } : {}), front: windows.length && r() < 0.8 ? pick(windows).wid : 0 }; }
    case 'desks': return r() < 0.4 ? { desks: [], windows: [], can: {} } : { desks: many(int(1, 3), (k) => ({ id: `d${k}`, name: k ? `Work ${k}` : '', on: k === 0, ...(r() < 0.3 ? { display: '1' } : {}) })), windows: many(int(0, 4), () => ({ ...win(), desk: `d${int(0, 3)}` })), can: { add: true } };
    case 'apps': return APPS[os].filter(() => r() < 0.9).map(([id, name]) => ({ id, name, icon: r() < 0.6 ? `data:${name}` : '', ...(os === 'linux' ? { entry: { wmClass: name === 'Terminal' ? 'TermX' : '' } } : {}) }));
    case 'icons': return { icons: args.paths.map((p, k) => (r() < 0.7 ? `data:${k}` : '')) };
    case 'obsState': return { on: true, record: r() < 0.5 };
    case 'agents': return { sessions: [], usage: [] };
    case 'build': return r() < 0.3 ? null : { repo: args.repo, url: r() < 0.7 ? 'https://github.com/a/b/actions/runs/1' : '' };
    default: return null;
  }
};
const zone = () => ({ x: int(0, 11), y: int(0, 11), w: int(1, 12), h: int(1, 12) });
const NAMED = ['Spotify', 'Firefox', 'éA', ''];
function action(depth = 0) {
  const k = pick(depth ? M.KINDS : [...M.KINDS, 'macro', 'win', 'win', 'volume', 'slider', 'bright', 'widget', 'clip', 'clip']), a = { k };
  if (M.WHATS[k]) a.what = pick(M.WHATS[k]);
  if (k === 'clip' && r() < 0.5) a.what = 'send';
  if (k === 'keys') a.combo = pick(['Mod+KeyS', 'F5', '']);
  if (k === 'text') Object.assign(a, { text: pick(['Hi ✌', '']), enter: r() < 0.5 });
  if (k === 'macro') a.steps = many(int(0, 3), () => ({ action: action(1), wait: pick([0, 0, 30, 100]) }));
  if (['volume', 'bright'].includes(k)) Object.assign(a, { level: int(0, 100), step: int(1, 25) });
  if (['output', 'input', 'bt', 'app'].includes(k)) a.id = pick(['', 'o1', 'b1', APPS[os][0][0]]);
  if (['bright', 'slider'].includes(k)) a.display = pick(['', '1', '2']);
  if (['mix', 'slider', 'obs'].includes(k)) a.name = pick(NAMED);
  if (k === 'spotify') a.uri = 'spotify:track:37i9dQZF1DXcBWIGoYBM5M';
  if (k === 'url') a.url = pick(['example.com', '']);
  if (M.LOCAL.includes(k)) a.path = pick(['/x/y.sh', '']);
  if (k === 'widget') { a.repo = pick(['a/b', 'c/d', '']); a.branch = pick(['', 'main']); }
  return a;
}
const layout = () => M.normalize({
  spaces: [
    { id: 's1', kind: 'tiles', name: 'S', pages: [{ id: 'p1', cols: 8, rows: 5, tiles: many(int(2, 14), (k) => ({ id: `t${k}`, x: k % 8, y: Math.floor(k / 8), action: action() })) }] },
    ...(r() < 0.7 ? [{ id: 'w1', kind: 'windows', sets: many(int(0, 2), (k) => ({ id: `z${k}`, items: many(int(1, 3), () => ({ key: pick(KEYS[os]), name: pick(['One', '']), zone: zone() })) })) }] : []),
  ],
});
const caps = () => { const c = { audio: true, outputs: true, mic: true, mixer: os !== 'mac', spotify: true, bt: true, bright: true, win: true, windows: true, darkmode: true, dnd: os !== 'mac', screenoff: os !== 'linux' }; for (const k of Object.keys(c)) if (r() < 0.08) c[k] = !c[k]; return c; };
const ids = () => M.normalize(w.settings.deck).spaces.flatMap((x) => (x.pages || []).flatMap((p) => p.tiles));
const lines = [], want = [], seen = {};
async function step(...q) {
  q = JSON.parse(JSON.stringify(q));
  if (q[0] !== 'new') w.log = [];
  lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1));
  await quiet();
  for (const [a, , b] of w.log) { const k = a === 'ask' ? `ask ${b}` : a === 'to' ? b.t : a; seen[k] = (seen[k] || 0) + 1; }
  want.push(JSON.stringify(w.log));
}
async function answers(p) { // some of what's open, in any order
  for (const k of [...w.asked.keys()].sort(() => r() - 0.5)) if (r() < p) {
    const a = w.asked.get(k), never = ['obsState'].includes(a.what);
    await step('answer', k, !never && r() < 0.08 ? pick(['No such thing', 'Kaputt']) : '', reply(a));
  }
}
const whom = () => pick([...w.servers.keys()]);
const EV = [
  [8, async () => { const t = ids(); await step('msg', whom(), { t: 'deck.run', id: r() < 0.95 ? pick(t).id : 'gone' }); }],
  [5, async () => {
    const l = ids().filter((t) => t.action.k === 'slider' || (t.action.k === 'widget' && t.action.what === 'mixer')), n = whom();
    if (l.length) { const t = pick(l), app = t.action.k === 'widget' ? pick(NAMED) : undefined; for (let k = int(1, 4); k--;) await step('msg', n, { t: 'deck.set', id: t.id, value: pick([0.1, 0.5, 1.4, -1, '0.3', null, 'x']), ...(app ? { app } : {}), ...(app && r() < 0.3 ? { mute: r() < 0.5 } : {}) }); }
  }],
  [3, () => step('msg', whom(), { t: 'deck.state', ...(r() < 0.3 ? { obs: true } : {}), ...(r() < 0.3 ? { mix: true } : {}) })],
  [2, () => step('msg', whom(), { t: 'deck.apps' })],
  [5, () => step('msg', whom(), { t: 'deck.wins' })],
  [6, () => step('msg', whom(), { t: 'deck.place', wid: pick([1, 2, 3, 4, '5', 99, 0]), ...(r() < 0.7 ? { display: pick(['1', '2', 1, 'gone']) } : {}), ...(r() < 0.5 ? { zone: pick([zone(), {}, 5]) } : {}), ...(r() < 0.15 ? { restore: true } : {}), ...(r() < 0.25 ? { op: pick(['close', 'min', 'max', 'full', 'rm', null]) } : {}), ...(r() < 0.3 ? { desk: pick(['d1', 'new', null]) } : {}) })],
  [6, () => step('msg', whom(), { t: 'deck.arrange', display: pick(['1', '2', '']), items: r() < 0.05 ? pick([null, {}, [null, 5]]) : many(int(1, 7), () => ({ key: pick(KEYS[os]), ...(r() < 0.4 ? { wid: int(1, 6) } : {}), ...(r() < 0.95 ? { zone: zone() } : {}) })) })],
  [2, async () => { const n = whom(), l = M.forDevice(w.settings.deck, { windows: r() < 0.7 }), t = l.spaces.flatMap((x) => (x.pages || []).flatMap((p) => p.tiles)); if (t.length) pick(t).label = pick(['New', 'é']); await step('msg', n, { t: 'deck.save', layout: r() < 0.95 ? l : null }); }],
  [2, () => step('msg', whom(), { t: 'deck.hello' })],
  [1, () => step('closed', whom())],
  [2, () => step('join', whom(), { os: pick(['android', 'ios', 'win32', 'web']), name: pick(['Pixel', 'Tab', '']), ...(r() < 0.2 ? { transport: 'ble' } : {}) })],
  [1, () => step('turn', r() < 0.6)],
  [1, () => step('helper', r() < 0.7)],
  [1, () => step('caps', caps())],
  [1, () => step('save', layout())],
  [2, () => step('view')],
  [4, () => step('exec', action())],
  [1, () => step('state', r() < 0.5)],
  [0.5, () => step('gitHub', ...pick([[], [null], [''], [' abc '], ['x'.repeat(400)]]))],
  [0.5, () => step('obsConfig')],
  [0.5, () => step('setObs', pick([{ port: 5000, pass: 'geheim' }, { port: 'x', pass: null }, { port: 70000 }, { port: '4444', pass: '' }]))],
  [14, () => step('tick', pick([10, 40, 60, 400, 1000]))],
];
const total = EV.reduce((a, e) => a + e[0], 0);
(async () => {
  for (let k = 0; k < count; k++) {
    os = pick(['mac', 'win', 'linux']);
    const displays = [{ id: '1', name: 'Built-in', main: r() < 0.8, x: 0, y: 25, w: 1200, h: 775 }, { id: '2', name: 'Studio', main: false, x: 1200, y: 0, w: 2400, h: 1300 }].slice(0, r() < 0.05 ? 0 : int(1, 2));
    await step('new', os, { deck: r() < 0.05 ? null : layout(), deckOff: r() < 0.1, deckObs: pick([null, { port: 4460, pass: 'plain:x' }]), deckGitHub: '' }, caps(), displays);
    const web = r() < 0.3;
    if (r() < 0.2) await step('exec', action()); // the page before any device is here
    if (r() < 0.1) await step('view');
    await step('join', 0, { os: 'android', name: 'Pixel', ...(r() < 0.15 ? { transport: 'ble' } : {}) }, false);
    await step('msg', 0, { t: 'deck.hello' });
    if (r() < 0.5) { await step('join', 1, { os: web ? 'web' : 'ios', name: 'Two' }, web); await step('msg', 1, { t: 'deck.hello' }); }
    for (let n = 0; n < 45; n++) {
      let x = r() * total;
      await EV.find((e) => (x -= e[0]) < 0)[1]();
      await answers(r() < 0.7 ? 0.9 : 0.3);
    }
    for (let n = 0; n < 6 && r() < 0.8; n++) { await answers(1); await step('tick', 400); }
  }
  const out = cp.spawnSync(process.argv[2], { input: lines.join('\n') + '\n', maxBuffer: 1 << 30, encoding: 'utf8' });
  if (out.status !== 0) { console.error(out.stderr, out.status, out.signal, out.stdout.split('\n').length, lines[out.stdout.split('\n').length - 1]); process.exit(1); }
  const got = out.stdout.trimEnd().split('\n');
  // Today's code trips there and says so in JavaScript's words; ours has its own.
  const words = (t) => t.replace(/Cannot read properties of undefined \(reading 'x'\)/g, 'No display').replace(/this\.server\.sendToClient is not a function/g, 'Not on this computer');
  const whole = (t) => t.replace(/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])/g, ''); // half a letter at a cut: js.h
  const NEW = new RegExp(`"([tpslwz])${NOW.toString(36)}[0-9a-z]{1,2}"`, 'g');
  const same = (t) => { const m = new Map(); return whole(t).replace(NEW, (x, p) => { if (!m.has(x)) m.set(x, `"${p}#${m.size}"`); return m.get(x); }); };
  for (let k = 0; k < lines.length; k++) if (same(got[k] || '') !== same(words(want[k]))) {
    const a = same(words(want[k])), b = same(got[k] || '');
    let n = 0; while (a[n] === b[n]) n++;
    let from = k; while (!lines[from].startsWith('["new"')) from--;
    console.error(`FAIL deck, seed ${seed}, line ${k} (script from ${from})\n${lines.slice(Math.max(from + 1, k - 6), k + 1).map((x) => x.slice(0, 300)).join('\n')}\nJS  …${a.slice(Math.max(0, n - 200), n + 250)}\nC++ …${b.slice(Math.max(0, n - 200), n + 250)}`);
    process.exit(1);
  }
  for (const k of ['ask frame', 'ask openApp', 'ask mixSet', 'ask deskGo', 'ask setBright', 'deck.done', 'deck.wins', 'deck.offer', 'deck.layout', 'kept', 'send', 'view']) assert.ok(seen[k] > count / 40, `${k}: ${seen[k]}`);
  assert.ok(seen['deck.clip'] > 0, 'no clipboard was sent');
  console.log(`deck: ${count} scripts, ${lines.length} steps the same (seed ${seed})`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
