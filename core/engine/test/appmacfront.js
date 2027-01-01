// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What's in front on the Mac when files are copied, pasted and flicked: FrontApp with FileClip against mac/fclip.js,
// shared/pastefiles.js and mac/drop.js' FlickLand hooks. Finder refuses Automation, has no window or nothing selected;
// a mail draft or TwinDesk itself is in front; the helper fails; another app comes in front in between.
// node appmacfront.js <program> [conversations] [seed]
'use strict';
const assert = require('assert'), cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('events'), Module = require('module');
const count = Number(process.argv[3]) || 1500;
let seed = Number(process.argv[4]) || 23, w = null;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = (l) => l[Math.floor(rnd() * l.length)];
const wait = global.setTimeout, real = { exists: fs.existsSync };
const settle = async () => { for (let k = 0; k < 6; k++) await new Promise((ok) => setImmediate(ok)); };
const list = (text) => text.trim().split('\r\n').map((u) => decodeURIComponent(new URL(u).pathname));
const load = Module._load;
Module._load = function (name, ...a) {
  if (name === 'electron') return {
    app: { getPath: () => '/received' }, shell: {}, globalShortcut: { register: () => true, unregister() {} },
    ClipboardItem: class { constructor(o) { this.o = o; } },
    clipboard: { write: async (l) => { if (!w.board) throw new Error('busy'); w.said.push(['put', list(l[0].o['text/uri-list'])]); } },
  };
  if (name === 'ws') return {};
  return load.call(this, name, ...a);
};
os.homedir = () => '/home/me';
Object.defineProperty(process, 'platform', { value: 'darwin' });
const execFile = cp.execFile;
cp.execFile = (file, args, o, fn) => {
  if (!/osascript$/.test(file)) return execFile(file, args, o, fn);
  assert.strictEqual(o.timeout, 3000);
  w.said.push(['script', args[1]]);
  const out = /selection/.test(args[1]) ? w.now.selection : w.now.folder;
  fn(out === null ? new Error('Not authorized to send Apple events to Finder. (-1743)') : null, out || '');
};
const ours = (p) => /^\/(w|docs|home|paste|received)(\/|$)/.test(p);
fs.existsSync = (p) => (w && ours(p) ? !w.gone.includes(p.replace(/(.)\/$/, '$1')) : real.exists(p));
const mkdtemp = fs.mkdtempSync, mkdir = fs.mkdirSync;
fs.mkdirSync = (p, ...a) => (/TwinDesk Paste$/.test(p) ? undefined : mkdir(p, ...a));
fs.mkdtempSync = (p, ...a) => (/TwinDesk Paste/.test(p) ? '/paste/new' : mkdtemp(p, ...a));
crypto.randomUUID = () => 'u1';
Date.now = () => (w ? w.at : 0);
const { FileClip } = require('../../../mac/fclip.js'), { Drop } = require('../../../mac/drop.js');
require('../../../shared/web/webhub.js');
Drop.cleaned = true;
global.setTimeout = (fn, ms, ...a) => { if (ms !== 500) return wait(fn, ms, ...a); w.said.push(['after', ms]); setImmediate(fn); return { unref() {} }; };

async function today(c) {
  w = { ...c, said: [], now: null, at: 0 };
  const said = w.said, copy = (x) => JSON.parse(JSON.stringify(x));
  const helper = Object.assign(new EventEmitter(), {
    request: async (cmd) => { assert.strictEqual(cmd, 'fileSource'); said.push(['fileSource']); if (w.now.front === null) throw new Error('no helper'); return { front: w.now.front, files: w.now.files }; },
    send: (cmd, { ev }) => { assert.strictEqual(cmd, 'inject'); said.push(['press', ev.code, ev.t === 'k.kd']); },
  });
  const server = Object.assign(new EventEmitter(), { current: { name: 'PC' }, sendToClient: (m) => said.push(['send', copy(m)]) });
  const settings = { files: { shortcuts: false, flickOpen: true, folder: '/received' } };
  const batches = Object.assign(new EventEmitter(), { expectBatch: (id, dir, app) => said.push(['expect', id, dir, app]) });
  const planDrag = (paths) => { const l = paths.map((p) => ({ name: path.basename(p), rel: path.basename(p), size: 5, dir: false })); return { items: l.map(({ name, dir, size }) => ({ name, dir, size })), list: l, dirs: [], files: l.length, bytes: 5 * l.length }; };
  const clip = new FileClip({ server, helper, drop: batches, fileSend: { planDrag, sendBatch: () => true }, getSettings: () => settings });
  clip.on('popup', (kind, what) => said.push(['popup', kind, copy(what)]));
  const drop = new Drop({ server: new EventEmitter(), helper, displays: {}, getSettings: () => settings, partials: { on() {} }, tx: { on() {} } });
  for (const s of c.steps) {
    w.now = s, w.at++;
    if (s.op === 'copy') clip.copy();
    else if (s.op === 'paste') clip.paste();
    else if (s.op === 'local') { clip.offerLocal(['/w/a b.txt', '/w/é.png'], 'Phone'); clip.paste(); }
    else if (s.op === 'offer') server.emit('t:fclip.offer', { id: 'x1', items: [{ name: 'f', size: 5 }], files: 1, bytes: 5 });
    else if (s.op === 'landed') batches.emit('batch', { kind: 'paste', ok: true, files: 1, count: 1, placed: s.placed });
    else if (s.op === 'flick') {
      const f = await drop.land.front().catch(() => null);
      w.app = f && f.app || '';
      said.push(['front', f && f.dir || '', w.app]);
    } else if (w.app) await drop.land.into(s.placed, w.app).catch(() => {});
    await settle();
  }
  clearTimeout(clip.localTimer);
  clip.removeAllListeners();
  return said;
}
fs.promises.cp = async (p, to) => { w.said.push(['copy', p, path.dirname(to).replace(/^\.$/, '/')]); }; // a Mac app's own folder is /

const apps = ['com.apple.finder', 'com.apple.finder', 'com.apple.mail', 'com.tinyspeck.slackmacgap', 'org.macshare.mac', '', null];
const conversation = () => {
  const steps = [], n = 2 + Math.floor(rnd() * 7);
  const step = (op, more) => steps.push({
    op, front: pick(apps), files: pick([[], [], ['/w/a b.txt'], ['/w/gone', '/w/é.png']]),
    selection: pick([null, '', '\n', '/w/a b.txt\n', '/w/dir/\n/w/é.png\n\n', '/w/gone\n', '  /w/a b.txt  \n']),
    folder: pick([null, '', '\n', '/docs/\n', '/docs/x, y/\n', '/docs/gone/\n', '/\n']),
    placed: pick([[], ['/w/a b.txt'], ['/w/gone'], ['/w/é.png', '/w/gone']]), ...more,
  });
  for (let k = 0; k < n; k++) {
    const op = pick(['copy', 'copy', 'paste', 'paste', 'flick', 'flick', 'local']);
    if (op === 'paste') { step('offer'); step('paste'); if (rnd() < 0.8) step('landed'); }
    else if (op === 'flick') { step('flick'); const was = steps[steps.length - 1].front; step('into', rnd() < 0.6 ? { front: was } : {}); }
    else step(op);
  }
  return { steps: steps.filter((s, i) => s.op !== 'local' || i === steps.length - 1), gone: ['/w/gone', '/docs/gone'], board: rnd() < 0.9 };
};
(async () => {
  const cases = Array.from({ length: count }, conversation), want = [];
  for (const c of cases) want.push(await today(c));
  const r = cp.spawnSync(process.argv[2], { input: cases.map((c) => JSON.stringify(c) + '\n').join(''), encoding: 'utf8', timeout: 40000, maxBuffer: 1 << 28 });
  assert.strictEqual(r.status, 0, r.stderr);
  const got = r.stdout.trim().split('\n').map((x) => JSON.parse(x));
  assert.strictEqual(got.length, want.length);
  got.forEach((x, i) => assert.deepStrictEqual(x, want[i], `conversation ${i}: ${JSON.stringify(cases[i])}`));
  const all = want.flat(), n = (f) => all.filter(f).length;
  // Every way out was really taken.
  const ways = { scripts: n((m) => m[0] === 'script'), pastes: n((m) => m[0] === 'press' && m[1] === 'MetaLeft' && m[2]), nothing: n((m) => m[0] === 'popup' && m[2].key === 'Select files in Finder first'), clipboard: n((m) => m[0] === 'popup' && /on the clipboard/.test(m[2].key)), desktop: n((m) => m[0] === 'expect' && m[2] === '/home/me/Desktop'), folders: n((m) => m[0] === 'expect' && m[2].startsWith('/docs')) };
  for (const [k, v] of Object.entries(ways)) assert(v > 10, `${k}: ${v}`);
  console.log(`Mac copy, paste and Flick into what's in front matched: ${got.length} conversations`, JSON.stringify(ways));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
