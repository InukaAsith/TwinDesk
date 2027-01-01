// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// decksys.cpp against shared/deck-sys.js on each system: the helper's and the tools' answers made up, in any order, some of them
// failures; what's asked, with which arguments and for how long, and what comes of it. node decksys.js <program> [seed] [scripts]
'use strict';
const assert = require('assert'), cp = require('child_process'), path = require('path'), fs = require('fs'), os = require('os');
const spawnSync = cp.spawnSync, SHARED = path.join(__dirname, '../../../shared/');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 400;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const many = (n, f) => Array.from({ length: n }, (_, k) => f(k));

let w = { zones: [], tools: {}, there: {}, cpu: [0, 0], load: 0, ram: 0, clock: 0 };
const say = (...m) => w.log.push(m);
const ask = (how, what, args, ms) => new Promise((ok, no) => { say(how, ++w.calls, what, args, ms); w.asked.set(w.calls, { how, what, args, ok, no }); });
const real = setImmediate;
const quiet = async () => { for (let k = 0; k < 4; k++) await new Promise((ok) => real(ok)); };
global.setTimeout = (f, ms) => { w.timers.push({ at: w.clock + ms, id: ++w.next, f }); return w.next; };
Date.now = () => w.clock;
const stand = (file, x) => { const p = file === 'electron' ? 'electron' : require.resolve(file); require.cache[p] = { id: p, filename: p, loaded: true, exports: x }; };
const Module = require('module'), load = Module._load;
Module._load = function (name, ...rest) { return name === 'electron' ? { shell: { openExternal: (u) => ask('url', u, null, 0), openPath: (p) => ask('path', p, null, 0).then(() => '', (e) => e.message) } } : load.call(this, name, ...rest); };
stand(path.join(SHARED, '../linux/desktopapps.js'), {
  list: () => { say('apps'); return w.apps.map((a) => a.entry); }, icon: async (e) => w.apps.find((a) => a.entry === e).icon,
  launch: (e) => { say('launch', e); if (e.bad) throw new Error('No command to run'); },
});
cp.execFile = (cmd, args, o, done) => { ask('run', cmd, args, o.timeout).then((v) => done(null, v), (e) => done(e)); };
// This computer, made up: its tools in PATH, its files, its heat, its processor.
const slash = (p) => String(p).replace(/\\/g, '/'); // Windows runs this too
const was = { statSync: fs.statSync, existsSync: fs.existsSync, readdirSync: fs.readdirSync, readFileSync: fs.readFileSync };
fs.statSync = (p, ...a) => { const m = /^\/made-up\/(.*)$/.exec(slash(p)); if (m) { if (!w.tools[m[1]]) throw new Error('ENOENT'); return { isFile: () => true }; } return w.there[p] !== undefined ? { isFile: () => w.there[p] === 2 } : was.statSync(p, ...a); };
fs.existsSync = (p) => (w.there[p] !== undefined ? !!w.there[p] : was.existsSync(p));
fs.readdirSync = (p, ...a) => (p === '/sys/class/thermal' ? ['cooling_device0', ...w.zones.map((_, k) => `thermal_zone${k}`)] : was.readdirSync(p, ...a));
fs.readFileSync = (p, ...a) => { const m = /^\/sys\/class\/thermal\/thermal_zone(\d+)\/(\w+)$/.exec(slash(p)); return m ? (m[2] === 'type' ? w.zones[m[1]][0] + '\n' : String(w.zones[m[1]][1] * 1000) + '\n') : was.readFileSync(p, ...a); };
os.cpus = () => [{ times: { idle: w.cpu[0], user: w.cpu[1] - w.cpu[0], nice: 0, sys: 0, irq: 0 } }];
os.loadavg = () => [w.load]; os.freemem = () => (1 - w.ram) * 1024; os.totalmem = () => 1024;
const { sys } = require(SHARED + 'deck-sys.js');

let S = null;
const DO = {
  new([platform], c) {
    process.env.PATH = '/made-up';
    if (c.x11) { process.env.DISPLAY = ':0'; process.env.XDG_SESSION_TYPE = 'x11'; } else process.env.XDG_SESSION_TYPE = 'wayland';
    w = { ...c, log: [], clock: 1790000000000, next: 0, calls: 0, timers: [], asked: new Map(), helper: true };
    S = sys(platform, { helper: { request: (cmd, args, ms) => ask('ask', cmd, args, ms) }, press: (codes) => { if (!w.helper) throw new Error('TwinDesk’s helper isn’t running'); say('press', codes); } });
    S.perf({}); // a new program's first look at the processor
  },
  call(name, a, n) {
    const f = { setDefault: () => S.setDefault(a.id, a.input), btRadio: () => S.btRadio(a.on), btConnect: () => S.btConnect(a.id, a.on), setBright: () => S.setBright(a.id, a.level), frame: () => S.frame(a.wid, a), deskGo: () => S.deskGo(a.id), deskMove: () => S.deskMove(a.wid, a.id), winOp: () => S.winOp(a.wid, a.op), sys: () => S.sys(a.what), openApp: () => S.openApp(a.id), open: () => S.open(a.path), script: () => S.script(a.path), url: () => S.url(a.url) }[name] || (() => S[name](a));
    (async () => f())().then((v) => say('answer', n, '', v === undefined ? null : v), (e) => say('answer', n, e.message, null));
  },
  answer(k, why, v) { const a = w.asked.get(k); w.asked.delete(k); if (why) a.no(new Error(why)); else a.ok(v); },
  async tick(ms) {
    const to = w.clock + ms;
    for (;;) {
      const t = w.timers.filter((x) => x.at <= to).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!t) break;
      w.timers.splice(w.timers.indexOf(t), 1); w.clock = t.at; t.f(); await quiet();
    }
    w.clock = to;
  },
  caps() { say('caps', S.caps()); },
  tools(t) { w.tools = t; },
  cpu(c) { w.cpu = c; },
  helper(on) { w.helper = on; },
  perf(st) { say('perf', S.perf(st)); },
  winKeys(what) { say('keys', S.winKeys(what)); },
};

// ---- what they answer ----
const NAMES = ['alsa_output.pci', 'alsa_output.pci.monitor', 'bluez.AA_BB', 'é sink'];
const block = (kind, k) => [`${kind} #${k}`, '\tState: RUNNING', ...(r() < 0.95 ? [`\tName: ${pick(NAMES)}`] : []), ...(r() < 0.8 ? [`\tDescription: ${pick(['Built-in Audio', 'Buds — é', 'A  b '])}`] : []), ...(r() < 0.9 ? [`\tMute: ${pick(['yes', 'no'])}`] : []),
  ...(r() < 0.9 ? [pick([`\tVolume: front-left: 29491 /  ${int(0, 150)}% / -20.81 dB,   front-right: 29491 /  45% / -20.81 dB`, '\tVolume: mono'])] : []), '\t        balance 0.00', '\tBase Volume: 65536 / 100% / 0.00 dB', '\tProperties:', ...(r() < 0.9 ? [`\t\tapplication.name = "${pick(['Spotify', 'Firefox', 'éA', ''])}"`] : []), '\t\tmedia.name = "Name: x"'].join('\n');
const MAC = () => many(6, () => pick(['AA', '0f', 'B2'])).join(':');
const said = ({ what, args }) => {
  const a = args.join(' ');
  if (what === 'pactl') {
    if (args[1] === 'sink-inputs') return many(int(0, 5), (k) => block('Sink Input', k + 7)).join(pick(['\n', '\n\n'])) + '\n';
    if (args[0] === 'list') return many(int(0, 4), (k) => block(args[1] === 'sinks' ? 'Sink' : 'Source', k)).join('\n\n') + '\n';
    if (/^get-default/.test(a)) return pick(NAMES) + '\n';
  }
  if (what === 'bluetoothctl') {
    if (a === 'show') return pick(['Controller AA\n\tPowered: yes\n', 'Controller AA\n\tPowered: no\n', 'No default controller available\n']);
    if (/evices/.test(a)) return r() < 0.3 ? pick(['', 'Invalid command\n']) : many(int(1, 3), () => pick([`Device ${MAC()} Buds — ${int(0, 9)}  x`, `device ${MAC()}   y `, 'Device ZZ no', `Device ${MAC()}`])).join('\n') + '\n';
    if (args[0] === 'info') return `Device\n\tName: x\n\tIcon: ${pick(['audio-headset', 'input-mouse'])}\n\tConnected: ${pick(['yes', 'no'])}\n`;
  }
  if (what === 'brightnessctl' && args[0] === '-m') return pick(['', 'intel_backlight,backlight,400,42%,937\nacpi,backlight,1,x%,2\nshort,1\n']);
  if (what === 'gsettings') return pick(["'prefer-dark'\n", "'default'\n", 'true\n', 'false\n']);
  if (what === 'gdbus') return pick(['(<true>,)\n', '(<false>,)\n', "(<'None'>,)\n", "(<'Track'>,)\n"]);
  return pick(['', 'ok\n']);
};
const win = () => ({ wid: int(1, 9), pid: 3, title: 'é', ...(r() < 0.7 ? { cls: pick(['Firefox', 'ÉA', '']) } : {}), ...(r() < 0.5 ? { inst: 'Navi' } : {}), ...(r() < 0.2 ? { popup: true } : {}), x: 1, y: 2, w: 3, h: 4 });
const reply = (q) => {
  if (q.how === 'run') return said(q);
  if (q.how !== 'ask') return null;
  switch (q.what) {
    case 'deckMix': return r() < 0.1 ? {} : { apps: many(int(0, 3), () => ({ name: pick(['Spotify', 'éA', null]), level: pick([0.5, '0.25', null, 1]), muted: pick([true, 0, 1]), id: pick(['a', 5]) })) };
    case 'windows': return r() < 0.1 ? {} : { windows: many(int(0, 4), win) };
    case 'deckMinWins': return pick([{}, { windows: [win()] }]);
    case 'deckWins': return pick([{}, { windows: [win()], minimized: [win()], front: 4 }]);
    case 'activeWindow': case 'deckWinFront': return pick([{}, { wid: 7 }]);
    case 'deckDesks': return r() < 0.1 ? {} : { desks: many(int(1, 5), (k) => ({ id: `d${k}`, name: `W${k}`, on: k === w.on })), windows: [win()] };
    case 'spacesLook': return { separate: r() < 0.9, ...(r() < 0.1 ? { error: 'x' } : {}), displays: many(int(1, 2), (k) => ({ cgId: pick([k + 1, k + 1, k + 1, 0]), spaces: many(int(2, 4), (n) => `${k}${n}`), current: `${k}0` })) };
    case 'appsList': case 'deckApps': return { apps: many(pick([0, 2, 15, 33]), (k) => ({ id: `App.${k}`, name: `N${k}`, ...(r() < 0.5 ? { icon: 'data:x' } : {}) })) };
    case 'icons': return pick([{}, { icons: q.args.paths.map((_, k) => (k % 3 ? `data:${k}` : '')) }]);
    default: return pick([{}, { on: true }, null]);
  }
};
const lvl = () => ({ ...(r() < 0.7 ? { level: pick([0, 0.374, 1.5, -1, 0.995]) } : {}), ...(r() < 0.5 ? { mute: r() < 0.5 } : {}) });
const CALLS = {
  audio: () => ({}), setDefault: () => ({ id: 'x', input: r() < 0.5 }), volume: () => ({ input: r() < 0.5, ...lvl() }), mix: () => ({}), mixSet: () => ({ name: pick(['spotify', 'FIREFOX', 'Éa', '']), ...lvl() }),
  spotify: () => pick([{ what: 'play', uri: 'spotify:track:1' }, { what: 'play', uri: '' }, { what: 'shuffle' }, { what: 'repeat' }]), bt: () => ({}), btRadio: () => ({ on: r() < 0.5 }), btConnect: () => ({ id: pick([MAC(), 'zz', '--help']), on: r() < 0.5 }),
  bright: () => ({}), setBright: () => ({ id: pick(['', 'intel_backlight']), level: pick([0.333, 2, 0]) }), wins: () => ({}), frame: () => ({ wid: int(0, 2), x: 1.5, y: -2.5, w: 100.49, h: 3 }), desks: () => ({}),
  deskGo: () => ({ id: pick(['new', 'd0', 'd3', ...(S.platform === 'mac' ? ['1:01', '1:01', '2:11', '1:02'] : ['d1', 'd2']), '1:00']) }), deskMove: () => ({ wid: 4, id: 'd1' }), winOp: () => ({ wid: int(0, 2), op: pick(['min', 'max', 'restore', 'close', 'full']) }),
  sys: () => ({ what: pick(['lock', 'sleep', 'screenoff', 'desktop', 'switcher', 'overview', 'screenshot', 'shotarea', 'darkmode', 'dnd']) }), state: () => ({}), apps: () => ({}), openApp: () => ({ id: pick(['App.1', 'a.desktop', 'b.desktop', 'no such', 'x'.repeat(201)]) }),
  open: () => ({ path: pick(Object.keys(w.there).concat('rel/a', '')) }), script: () => ({ path: pick(Object.keys(w.there)) }), url: () => ({ url: 'https://a.b/' }),
};
const TOOLS = ['pactl', 'bluetoothctl', 'brightnessctl', 'gdbus', 'gsettings'];
const tools = () => Object.fromEntries(TOOLS.filter(() => r() < 0.85).map((t) => [t, true]));
const lines = [], want = [], seen = {};
async function step(...q) {
  q = JSON.parse(JSON.stringify(q));
  if (q[0] !== 'new') w.log = [];
  lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1));
  await quiet();
  for (const m of w.log) { const k = ['ask', 'run'].includes(m[0]) ? `${m[0]} ${m[2]}` : m[0]; seen[k] = (seen[k] || 0) + 1; }
  want.push(JSON.stringify(w.log));
}
(async () => {
  let n = 0;
  for (let k = 0; k < count; k++) {
    const platform = pick(['mac', 'win', 'linux', 'linux']), hot = many(int(0, 4), () => [pick(['x86_pkg_temp', 'acpitz', 'SOC-thermal', 'iwlwifi_1']), pick([45, 62.5, 0, 131])]);
    await step('new', [platform, r() < 0.5], {
      x11: r() < 0.7, zones: hot, tools: tools(), cpu: [100, 400], load: 0.25, ram: 0.5, on: int(-1, 3), there: { '/a/f': 2, '/a/d': 1, '/a/none': 0 },
      apps: [{ id: 'a.desktop', name: 'A', icon: 'data:a', entry: { id: 'a.desktop', name: 'A', exec: 'a' } }, { id: 'b.desktop', name: 'B', icon: '', entry: { id: 'b.desktop', name: 'B', bad: true } }],
    });
    await step('perf', {}); // both begin to count
    for (let x = 0; x < 14; x++) {
      const p = r();
      if (p < 0.75) { const name = r() < 0.12 ? 'deskGo' : pick(Object.keys(CALLS)); await step('call', name, CALLS[name](), ++n); }
      else if (p < 0.8) await step('caps');
      else if (p < 0.82) await step('tools', tools());
      else if (p < 0.86) { await step('cpu', [int(100, 200), int(200, 900)]); await step('perf', pick([{}, { memUsed: 0.7, temp: 51.5 }])); }
      else if (p < 0.88) await step('helper', r() < 0.7);
      else if (p < 0.92) await step('winKeys', pick(['left', 'min', 'close', 'nothing']));
      else await step('tick', pick([100, 140, 6000, 61000]));
      for (let turn = 0; turn < 6; turn++) for (const q of [...w.asked.keys()].sort(() => r() - 0.5)) if (r() < 0.85) await step('answer', q, r() < 0.07 ? pick(['Nope', 'Command failed: x']) : '', reply(w.asked.get(q)));
      if (r() < 0.5) await step('tick', 140);
    }
  }
  const out = spawnSync(process.argv[2], { input: lines.join('\n') + '\n', maxBuffer: 1 << 30, encoding: 'utf8' });
  if (out.status !== 0) { console.error(out.stderr, out.status, out.signal, lines[out.stdout.split('\n').length - 1]); process.exit(1); }
  const got = out.stdout.trimEnd().split('\n');
  for (let k = 0; k < lines.length; k++) if (got[k] !== want[k]) {
    // The same, its keys in another order?
    try { assert.deepStrictEqual(JSON.parse(got[k]), JSON.parse(want[k])); continue; } catch (_) { /* no */ }
    let from = k; while (!lines[from].startsWith('["new"')) from--;
    console.error(`FAIL decksys, seed ${seed}, line ${k}\n${[lines[from], ...lines.slice(Math.max(from + 1, k - 6), k + 1)].map((x) => x.slice(0, 500)).join('\n')}\nJS  ${want[k].slice(0, 700)}\nC++ ${(got[k] || '').slice(0, 700)}`);
    process.exit(1);
  }
  for (const k of ['ask spacesCommit', 'ask spacesAbort', 'ask deckMixSet', 'run brightnessctl', 'run gdbus', 'ask icons', 'press', 'launch', 'url', 'path']) assert.ok(seen[k] > 0, `${k}: ${seen[k]}`);
  console.log(`decksys: ${count} scripts, ${lines.length} steps the same (seed ${seed})`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
