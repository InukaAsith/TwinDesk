// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// rezume.cpp against shared/rezume.js: made-up devices, apps in front and answers, with a clock of their own.
// node rezume.js <program> [scenes] [seed]
'use strict';
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process'), { EventEmitter } = require('node:events'), fs = require('node:fs');
const [, , exe, count = 200, seed = 1] = process.argv;
let n = +seed;
const rand = (m) => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) >>> 8) % m;
const pick = (l) => l[rand(l.length)], chance = (p) => rand(100) < p * 100;
const mediapos = require('../../../shared/mediapos.js');
mediapos.position = async () => 83;
const { ReZume, normalize } = require('../../../shared/rezume.js');
console.log = () => {}; console.error = () => {};
let now, timers, ids, events, env, rz, link, names, changed;
const real = { immediate: setImmediate, stat: fs.statSync, exists: fs.existsSync };
Date.now = () => now;
global.setTimeout = (fn, ms) => { timers.set(++ids, { at: now + ms, fn }); return ids; };
global.clearTimeout = global.clearInterval = (id) => { timers.delete(id); };
global.setInterval = (fn, ms) => { const id = ++ids, t = { at: now + ms, fn: () => { t.at = now + ms; timers.delete(id); timers.set(id, t); fn(); } }; timers.set(id, t); return id; };
const settle = async () => { for (let k = 0; k < 4; k++) await new Promise((ok) => real.immediate(ok)); }; // detect takes one
const made = (p) => /^\/d\//.test(p);
fs.statSync = (p, ...r) => { if (!made(p)) return real.stat(p, ...r); if (/gone/.test(p)) throw Error('ENOENT'); return { isFile: () => true, size: /big/.test(p) ? 3e9 : 5 }; };
fs.existsSync = (p) => (made(p) ? !/gone/.test(p) : real.exists(p));
const say = (...e) => events.push(structuredClone(e));
const name = (id) => { if (id.length !== 16) return id; if (!names.has(id)) names.set(id, String(names.size + 1)); return names.get(id); };

function start() {
  now = 1700000000000; timers = new Map(); ids = 0; names = new Map(); changed = null;
  link = new EventEmitter();
  const sends = () => env.sends;
  rz = new ReZume({
    link: { on: (t, fn) => link.on(t, fn), send: (m) => { m = { ...m }; if (/offer|clear|done/.test(m.t)) m.id = name(m.id); say('send', m); }, peer: () => env.peer, welcome: (fn) => link.on('welcome', fn), closed: (fn) => link.on('closed', fn) },
    cfg: () => env.cfg, save: () => say('save'), detect: () => new Promise((ok) => real.immediate(() => ok(env.front))), appIcon: async (a) => (a === 'noicon' ? '' : 'data:image/png;base64,QQ=='),
    open: { url: (u) => say('url', u), file: (u) => say('file', u), phoneApp: (a, b) => say('phoneApp', a, b) },
    sendFile: (p, b) => { say('sendFile', p, 'rz-' + name(b.slice(3))); return sends(); }, expectFile: (b) => say('expect', b),
    adb: () => (env.adb ? { ready: true, front: async () => env.phoneFront, openUrl: async (u) => { say('adbUrl', u); if (!sends()) throw Error('no'); } } : null),
    phoneApps: () => env.apps, pick: async (o, ways) => { say('pick', o.name, ways); return env.how; },
    shortcuts: () => ({ register: (k) => { say('hold', k); return env.holds; }, unregister: (k) => say('release', k) }),
    window: env.windows ? { canSend: () => env.canSend, send: (a) => { say('winSend', a); return sends(); }, accept: async (on) => { say('winAccept', on); }, stop: (a) => say('winStop', a || '') } : null,
    live: env.liveHere ? { share: async (p) => { say('share', p); if (!sends()) throw Error('no'); return { port: 1 }; }, mount: async (i) => { say('mount', i); if (!sends()) throw Error('no'); return '/mnt/x'; }, stop: () => say('liveStop') } : null,
    ...(env.watch ? { watch: { start: async (fn) => { say('watch'); changed = fn; return env.holds; }, stop: () => say('unwatch') } } : {}),
  });
  rz.on('offer', (o) => say('offer', o.id)); rz.on('gone', () => say('gone')); rz.on('opened', (o) => say('opened', o.title, o.how));
}
async function run([op, a, b, c]) {
  events = [];
  if (op === 'start') { env = structuredClone(a); start(); }
  else if (op === 'env') Object.assign(env, structuredClone(a));
  else if (op === 'cfg') { Object.assign(env.cfg, structuredClone(a)); rz.apply(); }
  else if (op === 'welcome' || op === 'closed') link.emit(op);
  else if (op === 'msg') { const m = structuredClone(a); for (const [k, v] of names) if (v === m.id) m.id = k; link.emit(m.t, m); }
  else if (op === 'take') rz.take(undefined, a);
  else if (op === 'dismiss') rz.dismiss();
  else if (op === 'push') rz.push();
  else if (op === 'front') rz.sendFront();
  else if (op === 'allow') rz.allow(a, b, c);
  else if (op === 'forget') rz.forget(a, b);
  else if (op === 'received') rz.received(a);
  else if (op === 'changed') { if (changed) changed(); }
  else if (op === 'shutdown') rz.shutdown();
  else if (op === 'advance') {
    const end = now + a;
    for (;;) {
      const next = [...timers].sort((x, y) => x[1].at - y[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn(); await settle();
    }
    now = end;
  } else assert.fail(op);
  await settle();
  const v = rz.view;
  await settle();
  return structuredClone([events, v]);
}

const flag = (p = 0.8) => chance(p);
const APPS = ['org.note', '/usr/bin/edit', 'noicon', 'Ω'];
const front = () => pick([
  () => null, () => ({ why: 'No access' }),
  () => ({ kind: 'web', url: pick(['https://a.org/x y', 'http://b.org', 'ftp://no', 'https://www.youtube.com/watch?v=abc', 'nonsense']), title: pick(['', 'A page']), app: 'browser', appName: 'Browser' }),
  () => ({ kind: 'doc', path: pick(['/d/a.txt', '/d/gone.txt', '/d/big.iso', 'rel.txt', '/d/x/Ω b.pdf']), title: pick(['', 'A doc']), app: pick(['', ...APPS]), appName: pick(['', 'Note']) }),
  () => ({ kind: 'app', app: pick(['', ...APPS]), appName: pick(['', 'Note']), title: pick(['', 'T\u0001']) }),
])();
const msg = () => {
  const id = pick(['1', '2', '3', '9', 'x1', 'x2', 'x3']), on = () => pick([true, true, true, false, undefined]);
  return pick([
    () => ({ t: 'rz.policy', on: flag(), web: on(), docs: on(), apps: on(), push: on(), detect: on(), windows: on(), live: on() }),
    () => ({ t: 'rz.offer', id: pick(['x1', 'x2', 'x3', '']), kind: pick(['web', 'doc', 'app', 'window', 'window', 'no']), title: pick(['T', '', 5]), app: pick(['com.x.mail', 'com.a.launcher', 'a b', '']), appName: pick(['', 'Mail']),
      icon: pick(['', 'data:image/png;base64,QUI=', 'data:text/html;base64,QQ==']), url: pick(['https://c.org', 'javascript:1', 4]), name: pick(['../a.txt', '', 'b.txt']), size: pick([5, -1, undefined]), live: on(), window: on(), push: flag(0.3) }),
    () => ({ t: 'rz.offer', id: pick(['x4', 'x5', 'x6']), kind: 'doc', title: 'D', app: 'e', appName: 'E', name: 'd.txt', size: 9, live: on(), window: on() }),
    () => ({ t: 'rz.clear', id }), () => ({ t: 'rz.take', id, how: pick(['copy', 'live', 'window', undefined]) }),
    () => ({ t: 'rz.done', id: pick(['x4', 'x5', 'x6', id]), ok: flag(0.6), why: pick([undefined, 'Because']), live: pick([undefined, { port: 4 }]) }),
  ])();
};
const cfg = () => ({ on: flag(0.9), send: flag(0.9), receive: flag(0.9), web: flag(), docs: flag(), apps: flag(), mirror: flag(), push: flag(), tray: flag(), video: flag(), windows: flag(0.7), newWindows: flag(), newFiles: flag(), live: flag(0.6), hotkey: pick(['', 'Control+Alt+K', 'Control+Alt+J']) });
const world = () => ({
  peer: chance(0.85) ? { os: pick(['linux', 'windows', 'darwin', 'android']), name: 'Desk' } : null, front: front(), sends: flag(), adb: flag(0.6), phoneFront: pick(['com.x.mail', '', 'com.a.launcher', 'com.none']),
  apps: [{ id: 'com.x.mail', name: 'Mail', icon: 'data:image/png;base64,QUJD' }], how: pick(['copy', 'live', 'window', '']), holds: flag(), canSend: flag(),
});
(async () => {
  const script = [], expected = [];
  const step = async (...s) => { script.push(JSON.stringify(s)); expected.push(await run(JSON.parse(script.at(-1)))); };
  for (let s = 0; s < +count; s++) {
    await step('start', { ...world(), cfg: { ...normalize({}), ...cfg() }, windows: flag(), liveHere: flag(0.6), watch: flag(0.4) });
    await step('welcome');
    for (let k = 0; k < 40; k++) {
      const w = rand(20);
      if (w < 3) await step('advance', pick([50, 300, 1500, 2600, 5000, 5000, 130000, 700000]));
      else if (w < 6) { await step('env', { front: front() }); await step('advance', 5100); }
      else if (w < 12) await step('msg', msg());
      else if (w === 12) await step('cfg', chance(0.5) ? cfg() : { on: true, send: true, receive: true, docs: true, windows: true, live: true });
      else if (w === 13) await step('env', world());
      else if (w === 14) await step(pick(['take', 'take', 'dismiss']), pick(['', 'copy', 'live']));
      else if (w === 15) await step(pick(['push', 'front']));
      else if (w === 16) await step('allow', pick(['windows', 'files', 'no']), pick(APPS), flag(0.5));
      else if (w === 17) await step('received', { kind: pick(['rezume', 'rezume', 'send']), ok: flag(), placed: pick([['/r/a'], []]) });
      else if (w === 18) await step('changed');
      else await step(...pick([['closed'], ['welcome'], ['welcome'], ['forget', 'files', pick(['', ...APPS])]]));
    }
    await step('shutdown');
  }
  if (process.env.KEEP) fs.writeFileSync(process.env.KEEP, script.join('\n') + '\n');
  const r = spawnSync(exe, [], { timeout: 60000, input: script.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 30 });
  assert.equal(r.status, 0, r.stderr);
  const got = r.stdout.trim().split('\n').map((x) => JSON.parse(x));
  assert.equal(got.length, expected.length);
  // What one step says comes in another order where today's awaits: compared as a set.
  const plain = ([e, v]) => JSON.parse(JSON.stringify([e.map((x) => JSON.stringify(sorted(JSON.parse(JSON.stringify(x))))).sort(), sorted(JSON.parse(JSON.stringify(v)))]));
  const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
  got.forEach((v, i) => assert.deepEqual(plain(v), plain(expected[i]), i + '\n' + script.slice(script.slice(0, i + 1).findLastIndex((s) => s.startsWith('["start"')), i + 1).join('\n')));
  process.stdout.write(`${count} ReZume scenes, ${got.length} steps the same, seed ${seed}\n`);
})().catch((e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
