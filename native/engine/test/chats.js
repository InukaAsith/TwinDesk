// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// chats.cpp against shared/chats.js: made-up phones and conversations, one device at a time and several. What's sent, shown and
// kept has to be the same after each step, and each goes on with the other's file. node chats.js <program> [sessions] [seed]
'use strict';
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Chats } = require('../../../shared/chats.js');
const [bin, runs = '60', seed = '1'] = process.argv.slice(2);

let s = Number(seed) | 0, now = 1790000000000, ids = 0, timers = [];
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const n = (k) => Math.floor(r() * k), chance = (p) => r() < p, pick = (l) => l[n(l.length)];
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { at: now + ms, id: ++ids, fn }; timers.push(t); return t; };
global.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
const pass = (ms) => { for (const end = now + ms; ;) { const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t) { now = end; return; } timers = timers.filter((x) => x !== t); now = t.at; t.fn(); } };

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'chats-'));
let mine = path.join(top, 'a'), its = path.join(top, 'b');
fs.mkdirSync(mine); fs.mkdirSync(its);
const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [];
child.stdin.on('error', () => {});
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { fs.rmSync(top, { recursive: true, force: true }); if (over && !c) return; console.log(`FAIL chats: the program ended: ${c} ${sig} (seed ${seed})`); process.exit(1); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort((a, b) => (a.includes('|') ? 0 : a < b ? -1 : 1)).map((k) => [k, sorted(x[k])])) : x);
const plain = (x) => JSON.stringify(sorted(JSON.parse(JSON.stringify(x)))).replace(/"(p[0-9a-z]{8})[0-9a-z]{4}"/g, '"$1...."').replace(/\\ud83d(?=")/g, '');

let env, chats, on, said, refs = [], steps = 0, solo;
const past = [];
async function step(m, fn) {
  m = { ...m, env, now };
  past.push(m); if (past.length > 12) past.shift();
  child.stdin.write(JSON.stringify(m) + '\n');
  said = [];
  const got = fn();
  const read = () => { try { return JSON.parse(fs.readFileSync(path.join(mine, 'chats.json'), 'utf8')); } catch (_) { return null; } };
  const view = m.op === 'begin' ? null : chats.view();
  const want = { got: m.op === 'reply' ? got : null, view, said, file: m.op === 'pass' || m.op === 'stop' ? read() : null };
  const W = plain(want), H = plain(JSON.parse(await line()));
  steps++;
  if (W === H) return;
  let at = 0;
  while (W[at] === H[at]) at++;
  console.log(`FAIL chats, seed ${seed}, step ${steps}:\n${past.map((x) => '  ' + JSON.stringify(x).slice(0, 400)).join('\n')}\n js  ${W.slice(Math.max(0, at - 300), at + 300)}\n cpp ${H.slice(Math.max(0, at - 300), at + 300)}`);
  process.exit(1);
}
const JPEG = 'data:image/jpeg;base64,';
async function session() {
  [mine, its] = [its, mine];
  solo = chance(0.4);
  env = { want: chance(0.7), who: 'p1', deaf: '' };
  const up = new Set();
  await step({ op: 'begin', dir: its, solo }, () => {
    on = {};
    const send = (id, m) => { if (m.t === 'chat.pic') refs.push(m.ref); said.push([id, m]); return env.deaf !== id; };
    const h = { dir: mine, want: () => env.want, onChange: () => said.push('change') };
    chats = new Chats(solo ? { ...h, link: { on: (t, f) => { on[t] = f; }, send: (m) => send('', m), get current() { return env.who ? { deviceId: env.who } : null; } } }
      : { ...h, who: () => env.who, mesh: { isPhone: (id) => id[0] === 'p', bus: { on: (t, f) => { on[t] = f; }, onPeer: (t, f) => { on[t] = f; }, send, connectedIds: () => [] } } });
  });
  const words = ['Yes', 'ok', 'Grüße 💻', ' two  words ', 'x'.repeat(3999) + '💻', '\u3000', ''], people = ['Mum', 'Dad', ''];
  const many = chance(0.1), names = Array.from({ length: many ? 130 : 5 }, (_, k) => `c${k}`);
  const send = (id, m, how = {}) => step({ op: 'message', id, m, ...how }, () => { if (on[m.t]) on[m.t](how.nth === undefined ? m : { ...m, ref: refs.length ? refs[how.nth % refs.length] : '' }, id); });
  const keys = () => { const v = chats.phones[env.who]; return v ? Object.keys(v) : []; };
  for (let k = many ? 220 : 30 + n(40); k--;) {
    const x = r(), id = pick(['p1', 'p2', 'p3', 'c1']);
    if (chance(0.5)) now += pick([1, 400, 1400, 60000]);
    if (x < 0.1) { const there = solo ? up.size > 0 : up.has(id); if (there) { up.delete(solo ? '' : id); await step({ op: 'closed', id }, () => on.closed(id)); } else { up.add(solo ? '' : id); await step({ op: 'welcome', id }, () => on.welcome(id)); } }
    else if (x < 0.55 || many) {
      const items = chance(0.03) ? pick([null, {}, [null, 5, {}]]) : Array.from({ length: n(chance(0.1) ? 200 : 5) }, () => ({ at: pick([now - n(4000), now - n(4000), now + 0.5, 0, 'x', String(now - 7), undefined]), from: pick(people), text: pick(words), me: chance(0.3) }));
      const m = { t: 'chat.conv', app: pick(['com.whatsapp', 'com.whatsapp', 'com.viber.voip', 'org.telegram.messenger', 'com.android.mms', 'nope', '9.x', 'a..b', 'a.b.', 'a.b_9']), key: pick(names), items, reply: pick([true, true, false, 1]), group: pick([true, false, undefined]), pic: chance(0.7) };
      if (chance(0.8)) m.appName = pick(['WhatsApp', '', 'n'.repeat(70)]);
      if (chance(0.8)) m.name = pick(['Family', 'Ann', '', 5]);
      if (chance(0.8)) m.id = pick(['k1', 'k2', '', 7]);
      if (chance(0.3)) m.avatar = pick([JPEG + 'AAAA', JPEG, JPEG + 'A'.repeat(60000), JPEG + 'no no', 'x']);
      await send(id, m);
    }
    else if (x < 0.72) await step({ op: 'reply', key: chance(0.9) ? pick(keys().concat('none')) : 'none', text: pick([...words, 5, null]), image: chance(0.3) ? pick([JPEG + 'AAAA', JPEG + '!', 5, 'x']) : undefined, remove: chance(0.05) }, function () { const m = past[past.length - 1]; return chats.reply(m.key, m.text, m.image, m.remove); });
    else if (x < 0.78) await send(id, { t: 'chat.picd', ok: chance(0.6), opened: chance(0.3), error: pick(['no', undefined, 'e'.repeat(200)]) }, { nth: n(20) });
    else if (x < 0.8) await step({ op: 'clear' }, () => { chats.clear(); });
    else if (x < 0.86) { env = { ...env, who: pick(['p1', 'p2', 'p3', '']) }; await step({ op: 'none' }, () => {}); }
    else if (x < 0.9) { env = { ...env, want: chance(0.5), deaf: pick(['', '', 'p2']) }; await step({ op: 'sync' }, () => chats.sync()); }
    else { const ms = pick([100, 1499, 1500, 4000]); await step({ op: 'pass', ms }, () => pass(ms)); }
  }
  if (chance(0.5)) await step({ op: 'pass', ms: 1500 }, () => pass(1500));
  await step({ op: 'stop' }, () => { chats.stop(); });
  timers = [];
}
(async () => {
  for (let k = Number(runs); k--;) await session();
  over = true;
  child.stdin.end();
  console.log(`chats: ok, ${steps} steps`);
})();
