// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf's logic (fileshelf.h) against shared/file-shelf.js, by a random script on real files.
//   node test/fileshelf.js out/fileshelf-test [steps] [seed]
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module'), { EventEmitter } = require('events');
const [exe, steps = '400', seed = String(Date.now() % 1000000)] = process.argv.slice(2);
let r = Number(seed) >>> 0;
const rnd = (n) => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return Math.floor(r / 4294967296 * n); }, any = (l) => l[rnd(l.length)], some = (l) => l.filter(() => rnd(3) === 0);
const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'td-shelf-'));

const ipc = new EventEmitter(), handles = new Map(); ipc.handle = (n, fn) => handles.set(n, fn);
let out = [], next = null, wid = 0, dark = false;
class Win extends EventEmitter {
  constructor(o) { super(); this.o = o; this.id = ++wid; this.webContents = Object.assign(new EventEmitter(), { id: this.id, mainFrame: {}, send: (c, s) => out.push({ state: s, id: this.id }), setWindowOpenHandler() {}, startDrag: (x) => out.push({ drag: x.files || [x.file], id: this.id }) }); setImmediate(() => { if (!this.gone) { const s = handles.get('file-shelf:read')(this.ev()); out.push({ made: { x: o.x, y: o.y, width: o.width, height: o.height }, id: this.id }, { state: s, id: this.id }); this.emit('ready-to-show'); } }); }
  ev() { return { sender: this.webContents, senderFrame: this.webContents.mainFrame }; }
  loadFile() { return Promise.resolve(); } isDestroyed() { return !!this.gone; } show() { this.seen = true; } showInactive() { this.asleep = true; } focus() { out.push({ focus: 1, id: this.id }); } setBounds() {} close() { this.destroy(); } destroy() { if (this.gone) return; this.gone = true; out.push({ gone: 1, id: this.id }); this.emit('closed'); }
}
const take = () => { const v = next; next = null; return v; };
const el = { BrowserWindow: Win, ipcMain: ipc, screen: { getCursorScreenPoint: () => ({ x: 1, y: 1 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
  nativeImage: { createFromPath: () => ({ resize() { return this; }, isEmpty: () => false }) }, shell: { showItemInFolder: (p) => out.push({ reveal: p }) },
  dialog: { showOpenDialog: async (w, o) => { out.push({ dialog: o.title, id: w.id }); const v = take(); return { canceled: !v, filePaths: v || [] }; }, showMessageBox: (w, o) => out.push({ message: o.message, id: w.id }) },
  Menu: { buildFromTemplate: (l) => ({ popup: ({ window }) => { out.push({ menu: l.map((x) => x.label || ''), id: window.id }); const n = take(); setImmediate(() => { if (n !== null) l[n].click(); }); } }) } };
const load = Module._load; Module._load = function (n) { return n === 'electron' ? el : load.apply(this, arguments); };
const { FileShelves } = require('../../../shared/file-shelf.js');
let recent = [], devices = [], clip = [];
const js = new FileShelves({ recent: () => recent, devices: () => devices, t: (k, v) => k.replace(/\{(\w+)\}/g, (_, n) => v[n]), icon: 'x', send: (p, to) => out.push({ send: p, to }), portal: (p, to) => out.push({ portal: p, to }), copyFiles: (p) => { out.push({ copy: p }); }, clipFiles: async () => clip });

const p = cp.spawn(exe, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', got = null; p.stdout.on('data', (d) => { buf += d; for (let k; (k = buf.indexOf('\n')) >= 0; buf = buf.slice(k + 1)) got(JSON.parse(buf.slice(0, k))); });
const ask = (m) => new Promise((ok) => { got = ok; p.stdin.write(JSON.stringify(m) + '\n'); });
// The same things in the same words: ids are each one's own.
const plain = (l, ids) => l.map((x) => {
  const o = {};
  if (x.op) {
    if (x.op === 'shelf.new') return JSON.stringify({ made: x.bounds, id: x.id }); if (x.op === 'shelf.gone') return JSON.stringify({ gone: 1, id: x.id }); if (x.op === 'shelf.show') return JSON.stringify({ focus: 1, id: x.id });
    if (x.op === 'shelf.drag') return x.files.length ? JSON.stringify({ drag: x.files, id: x.id }) : ''; if (x.op === 'reveal') return JSON.stringify({ reveal: x.path });
    if (x.op === 'dialog') return JSON.stringify({ dialog: x.title, id: x.win }); if (x.op === 'message') return JSON.stringify({ message: x.message, id: x.win }); if (x.op === 'menu') return JSON.stringify({ menu: x.items.map((i) => i.label || ''), id: x.win });
    if (x.op === 'shelf.state') { x = { state: x.state, id: x.id }; }
  }
  if (x.state) { ids.set(x.id, x.state); const s = JSON.parse(JSON.stringify(x.state)); delete s.dark; for (const i of s.items) i.id = 'x'; return JSON.stringify({ state: s, id: x.id }); }
  return JSON.stringify(Object.assign(o, x));
}).filter((s) => s && !/"focus"/.test(s));
const quiet = async () => { for (let n = -1, same = 0; same < 4; ) { await new Promise((ok) => setImmediate(ok)); await new Promise((ok) => setTimeout(ok, 1)); same = n === out.length ? same + 1 : 0; n = out.length; } };

(async () => {
  const names = ['a.txt', 'b.tar.gz', '.hidden', 'c', 'Grüße & 漢字.pdf', 'd.JPEG', 'e.', 'f.verylongextension', 'folder', 'g.éß', 'sub.dir'], at = (n) => path.join(dir, n), say = [new Map(), new Map()], before = [new Map(), new Map()], file = {};
  fs.mkdirSync(at('to')); fs.mkdirSync(at('to2'));
  const put = (n) => { fs.rmSync(at(n), { recursive: true, force: true }); if (n === 'folder' || n === 'sub.dir') { fs.mkdirSync(at(n)); fs.writeFileSync(path.join(at(n), 'in.txt'), 'x'); } else fs.writeFileSync(at(n), 'x'.repeat(rnd(3000))); };
  names.forEach(put); try { fs.symlinkSync(at('a.txt'), at('link')); } catch { /* Windows: not everyone may */ }
  const every = [...names, 'link', 'missing'].map(at).concat(['relative.txt', dir + path.sep + ['folder', '..', 'a.txt'].join(path.sep)]);
  try {
    if (process.platform !== 'win32') for (const t of ['file:///a%20b\r\nfile:///c\r\n#x\nhttp://no\nfile://host/x\nfile://localhost/y', 'file:///%E6%BC%A2']) {
      const mine = (await ask({ do: 'files', text: t })).out[0], theirs = t.split(/\r?\n/).filter((l) => l.startsWith('file://')).map((l) => { try { return require('url').fileURLToPath(l.trim()); } catch { return ''; } }).filter(Boolean);
      if (JSON.stringify(mine) !== JSON.stringify(theirs)) throw new Error(JSON.stringify({ t, mine, theirs }));
    }
    for (const n of [...names, '..', '..a', 'a..', '.a.b', '']) { const m = (await ask({ do: 'ext', name: n })).out[0]; if (m !== path.extname(n)) throw new Error('extname ' + n + ': ' + m); }
    for (let k = 0; k < Number(steps); k++) {
      const m = {}, wins = js.open.map((s) => s.win).filter(Boolean), w = any(wins), what = !w ? 0 : js.open.length > 3 ? 2 + rnd(14) : rnd(16);
      if (what < 2) { Object.assign(m, { do: 'show', view: any(['shelf', 'recent', '']) }); if (rnd(3) === 0) m.at = { x: rnd(1200) - 100, y: rnd(1000) - 100 }; if (rnd(3) === 0) m.add = some(every); }
      else if (what === 2) { const l = some(every); m.do = 'refresh'; m.recent = l; }
      else if (what === 3) { m.do = 'refresh'; m.devices = some(['pc', 'mac', 'phone']).map((id) => ({ id, name: 'The ' + id, os: { pc: 'win', mac: 'mac', phone: 'android' }[id], portal: rnd(2) === 0 })); }
      else if (what === 4) { m.do = 'refresh'; const n = any(names); if (rnd(2)) put(n); else fs.rmSync(at(n), { recursive: true, force: true }); }
      else {
        const all = [say[0].get(w.id), say[1].get(w.id)], n = all[0].items.length, l = some([...Array(n).keys()]), one = n ? rnd(n) : -1;
        const pick = (side, x) => (x < 0 || !all[side].items[x] ? 'none' : all[side].items[x].id);
        const v = any(['shelf', 'recent']), d = any(['pc', 'mac', 'phone', 'none']), add = some(every);
        const [c, make] = { 5: ['add', () => ({ paths: add })], 6: ['add', () => ({ paths: add })], 7: ['view', () => ({ view: v })], 8: ['reveal', (s) => ({ id2: pick(s, one) })], 9: ['drag', (s) => ({ ids: l.map((x) => pick(s, x)) })], 10: ['paste', () => ({})],
          11: ['remove', (s) => ({ ids: l.map((x) => pick(s, x)) })], 12: rnd(4) ? ['drag', (s) => ({ ids: l.map((x) => pick(s, x)) })] : rnd(2) ? ['close', () => ({})] : ['clear', () => ({})], 13: ['menu', (s) => ({ item: pick(s, one) })], 14: ['portal', (s) => ({ device: d, ids: l.map((x) => pick(s, x)) })], 15: ['send', (s) => ({ device: d, ids: l.map((x) => pick(s, x)), paths: some(add).length ? [every[0]] : [] })] }[what];
        const seedNow = r, mine = make(1); r = seedNow; const theirs = make(0);
        m.do = 'said'; m.clip = add; m.m = { e: 'shelf', id: w.id, do: c, ...mine }; if (c === 'reveal') m.m.item = mine.id2;
        if (c === 'menu') { m.next = any([null, 0, 1, 2, 4, 5]); if (m.next !== null) m.next += 0; }
        file.theirs = [c, theirs, w];
      }
      out = []; next = null;
      if (m.recent) recent = m.recent.map((x) => ({ path: x, ok: true })); if (m.devices) devices = m.devices; if (m.clip) clip = m.clip;
      const [c, x, win] = m.do === 'said' ? file.theirs : [];
      let sent = { ...m };
      if (c === 'menu') { sent.next = m.next === null ? 0 : m.next + 1 > 3 ? m.next : m.next + 1; next = m.next; }
      if (c === 'reveal') sent.m = { e: 'shelf', id: win.id, do: c, id2: undefined, item: x.id2 && say[1].get(win.id).items[say[0].get(win.id).items.findIndex((i) => i.id === x.id2)]?.id || 'none' };
      // The C++ one on the same files first: what copies or moves is undone for the other (never: the dialog is only answered by nobody here).
      const mine = await ask(sent);
      if (m.do === 'show') js.show({ view: m.view, at: m.at, add: m.add });
      else if (m.do === 'refresh') js.refresh();
      else { const v = { add: () => x.paths, view: () => x.view, reveal: () => x.id2, drag: () => x.ids, remove: () => x.ids, menu: () => x.item, portal: () => x, send: () => x }[c]; ipc.emit('file-shelf:' + c, win.ev(), v && v()); }
      // An empty first look of a new window comes with it; the order of two windows' news isn't kept.
      const key = (l) => JSON.stringify([...new Set(l)].sort());
      const last = (l, side) => { const s = new Map(), o = []; for (const q of l) { const j = JSON.parse(q); if (j.state) s.set(j.id, q); else o.push(q); } for (const [id, q] of s) { if (before[side].get(id) === q) s.delete(id); else before[side].set(id, q); } return [...o, ...s.values()]; }; // what it showed already is no news
      // Today's looks at its files by and by: on a busy computer that takes longer than a few milliseconds, so it's given up to three seconds.
      const had = before.map((m) => new Map(m)), end = Date.now() + 3000;
      let a, b;
      for (;;) {
        await quiet();
        had.forEach((m, side) => { before[side] = new Map(m); });
        a = last(plain(out, say[0]), 0), b = last(plain(mine.out, say[1]), 1);
        if ((key(a) === key(b) && mine.open === js.open.length) || Date.now() > end) break;
      }
      if (key(a) !== key(b) || mine.open !== js.open.length) { console.log(`FAIL step ${k}, seed ${seed}: ${JSON.stringify(sent)}\ntoday's: ${a.filter((q) => !b.includes(q)).join('\n  ')}\nmine: ${b.filter((q) => !a.includes(q)).join('\n  ')}\nopen ${js.open.length} ${mine.open}`); process.exitCode = 1; break; }
      if (k + 1 === Number(steps)) console.log(`${steps} steps of File Shelf the same, seed ${seed}`);
    }
  } finally { p.stdin.end(); p.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
})();
