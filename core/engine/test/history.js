// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// history.cpp against shared/{histkeep,histkeeper}.js: made-up copies, notifications and settings. What's shown and what's in the
// files has to be the same after each, and each goes on with the other's files. node history.js <program> [sessions] [seed]
'use strict';
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '../../..');
const { HistKeep } = require(path.join(ROOT, 'shared/histkeep.js'));
const { HistoryKeeper } = require(path.join(ROOT, 'shared/histkeeper.js'));
const Recent = require(path.join(ROOT, 'shared/cliprecent.js'));
const [bin, runs = '60', seed = '1'] = process.argv.slice(2);

let s = Number(seed) | 0, now = 1790000000000, refuses = false, asked = 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const n = (k) => Math.floor(r() * k), chance = (p) => r() < p, pick = (l) => l[n(l.length)];
Date.now = () => now;
const turn = (b) => { if (refuses) throw new Error('no keychain'); return Buffer.from(b.map((x) => x ^ 0x5a)); };
const wrap = { encrypt: turn, decrypt: (b) => { asked++; return turn(b); } };

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'history-'));
let mine = path.join(top, 'a'), its = path.join(top, 'b');
const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [];
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { fs.rmSync(top, { recursive: true, force: true }); if (over && !c) return; console.log(`FAIL history: the program ended: ${c} ${sig} (seed ${seed})`); process.exit(1); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

// What's in a folder, opened with its own key by today's code.
function files(dir) {
  const o = {};
  try { o.cfg = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8')); } catch (_) { o.cfg = null; }
  for (const name of ['clipboard', 'notifications']) {
    const k = new HistKeep({ dir, name, wrap });
    let priv = null;
    try { const j = JSON.parse(fs.readFileSync(k.keyFile, 'utf8')); priv = crypto.createPrivateKey({ key: Buffer.from(Buffer.from(j.priv, 'base64').map((x) => x ^ 0x5a)), format: 'der', type: 'pkcs8' }); o[name + ' key'] = [j.v, fs.statSync(k.keyFile).mode & 0o777, crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).toString('base64') === j.pub]; } catch (_) { o[name + ' key'] = null; }
    try { o[name] = fs.readFileSync(k.file, 'utf8').split('\n').map((l) => { if (!l) return ''; try { const x = JSON.parse(l); return [x.t, Object.keys(x).join(), k._open(x, priv)]; } catch (_) { return 'broken'; } }); o[name].push(fs.statSync(k.file).mode & 0o777); } catch (_) { o[name] = null; }
  }
  o.others = fs.readdirSync(dir).filter((x) => !/^(history\.json|(clipboard|notifications)\.(hist|key))$/.test(x));
  return o;
}

let clip, notifs, keeper, set, steps = 0;
const past = [];
async function step(m, fn) {
  m = { ...m, now, refuses };
  past.push(m); if (past.length > 12) past.shift();
  child.stdin.write(JSON.stringify(m) + '\n');
  const got = fn(), has = JSON.parse(await line());
  steps++;
  if (m.op === 'end') return;
  const want = { got: got || null, view: keeper.view(), clips: clip.history.map((h) => ({ dir: h.dir, at: h.at, text: h.text || '', size: h.size || 0, pinned: !!h.pinned, picture: !!h.image })), notes: notifs.history, asked };
  const [W, H] = [JSON.stringify([want, files(mine)]), JSON.stringify([has, files(its)])].map((x) => x.replace(/\\ud83d(?=")/g, ''));
  if (W === H) return;
  let at = 0;
  while (W[at] === H[at]) at++;
  console.log(`FAIL history, seed ${seed}, step ${steps}:\n${past.map((x) => '  ' + JSON.stringify(x).slice(0, 300)).join('\n')}\n js  ${W.slice(Math.max(0, at - 200), at + 300)}\n cpp ${H.slice(Math.max(0, at - 200), at + 300)}`);
  process.exit(1);
}
const act = (l) => step({ op: 'act', l }, () => { let v; for (const x of l) v = keeper.act(x); return v; });
async function session() {
  [mine, its] = [its, mine]; // each has the other's files now
  fs.mkdirSync(mine, { recursive: true }); fs.mkdirSync(its, { recursive: true });
  if (chance(0.15)) for (const d of [mine, its]) for (const f of ['clipboard.hist', 'notifications.hist']) if (fs.existsSync(path.join(d, f))) fs.appendFileSync(path.join(d, f), '{"t":1790000009000,"k":"AAAA","n":"AAAA","c":"AAAA"}\n{half');
  set = { historySize: pick([5, 20, 20, 0, 3]), historyPaused: false };
  refuses = false;
  const notes = chance(0.3) ? [{ id: 'old', app: 'x', title: 'there already', at: now - 5 }] : [];
  await step({ op: 'begin', dir: its, set, notes }, () => {
    clip = { cfg: set, history: [], _remember(dir, item) { this.history = Recent.add(this.history, dir, item, { cfg: set }); }, clearHistory() { this.history = Recent.clear(this.history); } };
    notifs = { history: notes, clearHistory() { this.history = []; } };
    keeper = new HistoryKeeper({ dir: mine, clip, notifs, wrap });
  });
  const words = ['one', 'two', 'Grüße 💻', 'a\nb', 'z'.repeat(19999) + '💻', ' ', '\u2028"\\'];
  for (let k = 20 + n(30); k--;) {
    const x = r();
    now += pick([0, 1, 1000, 3600000, 86400000]);
    refuses = chance(0.06);
    if (x < 0.35) { const m = { op: 'copy', dir: pick(['in', 'out']), text: chance(0.5) ? 't' + n(1e6) : pick(words), picture: chance(0.1) }; if (m.picture) m.text = ''; await step(m, () => { clip._remember(m.dir, m.picture ? { image: { w: 1, h: 1 }, text: '' } : m.text); }); }
    else if (x < 0.6) { const item = { id: pick(['a', 'b', 'c', 'n' + n(1e6)]), app: 'com.x', appName: 'X', title: pick(words), subtitle: '', body: 'b' + n(100), at: now - n(3000), on: 'Phone', actions: [] }; if (chance(0.1)) delete item.body; await step({ op: 'note', item }, () => { notifs.history = [item, ...notifs.history.filter((y) => y.id !== item.id)].slice(0, 50); }); }
    else if (x < 0.63) await step({ op: 'gone' }, () => { notifs.history = notifs.history.slice(0, -1); });
    else if (x < 0.66) { const at = n(4); await step({ op: 'pin', n: at }, () => { Recent.pin(clip.history, at, true); }); }
    else if (x < 0.69) await step({ op: 'clear clips' }, () => { clip.clearHistory(); });
    else if (x < 0.72) await step({ op: 'clear notes' }, () => { notifs.clearHistory(); });
    else if (x < 0.8) await act([{ do: 'set', save: chance(0.85), days: pick([1, 7, 30, 365, '7', 5]) }]);
    else if (x < 0.84) await act([{ do: 'set', days: pick([1, 7, 30, 365]) }]);
    else if (x < 0.86) await act([{ do: 'clear' }]);
    else if (x < 0.87) await act([{ do: 'what' }]);
    else await act([{ do: 'unlock', what: pick(['clip', 'notifs']) }]);
  }
  // Quit right after: what was copied last is kept.
  const last = { op: 'copy', dir: 'in', text: 'last ' + now, quick: true };
  child.stdin.write(JSON.stringify({ ...last, now, refuses }) + '\n'); await line();
  clip._remember('in', last.text);
  await step({ op: 'end' }, () => {});
}
(async () => {
  for (let k = Number(runs); k--;) await session();
  over = true;
  child.stdin.end();
  console.log(`history: ok, ${steps} steps`);
})();
