// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plugins.cpp against shared/plugins-app.js: a signed store of its own, a settings folder each, and the same random steps in the
// Plugins window and the main one: what each answers, shows, asks of the app, and leaves on the disk. Then what goes wrong.
// node plugins.js <program> [seed] [how many]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const readline = require('readline');
const zlib = require('zlib');

const seed = Number(process.argv[3]) || 1, many = Number(process.argv[4]) || 150;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (l) => l[Math.floor(r() * l.length)];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugins-'));
const STORE = path.join(root, 'store'), D = { cpp: path.join(root, 'c'), js: path.join(root, 'j') };
for (const d of [STORE, D.cpp, D.js]) fs.mkdirSync(d);
const SYSTEM = { win32: 'win', darwin: 'mac' }[process.platform] || 'linux';
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));

// ---- a store ----

function zip(files) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(text), z = zlib.deflateRawSync(data), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0), h.writeUInt16LE(8, 8), h.writeUInt32LE(zlib.crc32(data), 14), h.writeUInt32LE(z.length, 18), h.writeUInt32LE(data.length, 22), h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0), c.writeUInt16LE(8, 10), c.writeUInt32LE(zlib.crc32(data), 16), c.writeUInt32LE(z.length, 20), c.writeUInt32LE(data.length, 24), c.writeUInt16LE(n.length, 28), c.writeUInt32LE(at, 42);
    parts.push(h, n, z), central.push(c, n), at += 30 + n.length + z.length;
  }
  const dir = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0), e.writeUInt16LE(central.length / 2, 8), e.writeUInt16LE(central.length / 2, 10), e.writeUInt32LE(dir.length, 12), e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, e]);
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
const MAIN = `exports.activate = (ctx) => { let n = 0; ctx.page(() => [{ title: 'P', rows: [{ label: 'n', value: ctx.settings().n }, { setting: 'on' }] }]); if (ctx.ui && ctx.id === 'draws') { ctx.ui.page('main', () => [{ title: ctx.version }]); ctx.ui.card('one', () => ({ label: 'c' })); }
  ctx.handle('add', (a) => { n += a.by || 1; ctx.secret.set('k', 's' + n); ctx.save({ n: n % 9 }); return n; }); ctx.handle('no', () => { throw new Error('no'); }); ctx.dataDir(); };`;
const base = (id, version, more = {}) => ({ id, name: { draws: 'Éclair', plain: 'plain one', looks: 'Looks', wide: 'Zed' }[id] || id, version, main: 'main.js', needs: ['notify'], description: `about ${id}`, author: 'A', license: 'MIT', settings: [{ key: 'n', type: 'number', max: 9 }, { key: 'on', type: 'bool' }], ...more });
const DRAWS = { contributes: { pages: [{ id: 'main', title: 'M' }], cards: [{ id: 'one', page: 'general' }] } };
const colours = [{id: 'pastels', name: 'Pastels', radius: 16, colors: ['#b5ead1', '#ffccab', '#d3b8fb'], accents: [{id: 'peach', name: 'Peach', light: '#b0561f', dark: '#ffccab'}, {id: 'lavender', name: 'Lavender', light: '#7a52c7', dark: '#d3b8fb'}], light: {background: '#f4f3f0', sidebar: '#ebeae6', card: '#fdfdfc', control: '#f1f0ed', text: '#1c1c1e', muted: '#63636a', accent: '#257a58', good: '#2c8f63', warn: '#b8691f', bad: '#cf4a4f'}, dark: {background: '#17181a', sidebar: '#111214', card: '#202123', control: '#2c2d30', text: '#f5f5f3', muted: '#a3a3a8', accent: '#b5ead1', good: '#8fdcb8', warn: '#ffccab', bad: '#ff9a9a'}}];
const manifests = { draws: [base('draws', '1.0.0', DRAWS), base('draws', '1.2.0', { ...DRAWS, needs: ['notify', 'open'] })], plain: [base('plain', '2.0.0')], wide: [base('wide', '1.0.0', { wants: ['screen'] })],
  looks: [{ ...base('looks', '1.0.0'), main: undefined, needs: undefined, settings: undefined, contributes: { themes: colours } }], liar: [base('other', '1.0.0')], broken: [base('broken', '1.0.0')], late: [base('late', '1.0.0', { engines: { twindesk: '>=9' } })] };
const pack = (m) => zip({ 'twindesk-plugin.json': JSON.stringify(m), 'main.js': MAIN, 'README.md': `# ${m.name}\n\nWhat it is.`, 'lib/a.js': '1' });
function publish(newest) {
  const plugins = Object.entries(manifests).map(([id, l]) => ({
    id, name: l[0].name, description: 'd', author: 'A', downloads: 3, icon: id === 'plain' ? 'data:image/svg+xml;base64,PHN2Zy8+' : undefined, about: `long ${id}`, theme: id === 'looks',
    pictures: id === 'draws' ? [{ file: 'media/draws/a.png', sha256: sha('picture'), text: 'one' }, { file: 'media/draws/b.png', sha256: sha('other'), text: 'two' }] : undefined,
    versions: l.slice(0, newest ? 9 : 1).map((m) => {
      const b = pack(m), f = `${id}-${m.version}.tdplugin`;
      fs.writeFileSync(path.join(STORE, f), id === 'broken' ? b.subarray(0, 80) : b);
      return { version: m.version, notes: 'n', needs: m.needs, twindesk: id === 'late' ? '>=9.0.0' : undefined, files: [{ os: 'any', arch: 'any', url: `https://store/${f}`, sha256: sha(id === 'broken' && r() < 0.5 ? b : fs.readFileSync(path.join(STORE, f))), size: b.length }] };
    }),
  }));
  const text = JSON.stringify({ format: 1, serial: newest ? 2 : 1, plugins });
  fs.writeFileSync(path.join(STORE, 'index.json'), text), fs.writeFileSync(path.join(STORE, 'index.json.sig'), crypto.sign(null, Buffer.from(text), privateKey).toString('base64'));
}
fs.mkdirSync(path.join(STORE, 'media/draws'), { recursive: true });
fs.writeFileSync(path.join(STORE, 'media/draws/a.png'), 'picture'), fs.writeFileSync(path.join(STORE, 'media/draws/b.png'), 'changed');
fs.writeFileSync(path.join(STORE, 'releases'), JSON.stringify([{ tag_name: 'draws-1.0.0', assets: [{ download_count: 40 }] }]));
// What's picked by hand: a file, a folder, and what isn't either.
const own = path.join(root, 'own');
fs.mkdirSync(path.join(own, '.git'), { recursive: true }), fs.mkdirSync(path.join(own, 'node_modules/x'), { recursive: true });
fs.writeFileSync(path.join(own, 'twindesk-plugin.json'), JSON.stringify(base('byhand', '0.1.0'))), fs.writeFileSync(path.join(own, 'main.js'), MAIN), fs.writeFileSync(path.join(own, 'icon.svg'), '<svg/>'), fs.writeFileSync(path.join(own, '.git/x'), 'x'), fs.writeFileSync(path.join(own, 'README.md'), '# Mine\n\nText');
fs.writeFileSync(path.join(root, 'a.tdplugin'), pack(base('zipped', '0.2.0'))), fs.writeFileSync(path.join(root, 'bad.tdplugin'), 'no zip');
const PICKS = ['', path.join(own, 'twindesk-plugin.json'), path.join(own, 'twindesk-plugin.json'), path.join(root, 'a.tdplugin'), path.join(root, 'bad.tdplugin'), path.join(own, 'main.js')];

// ---- today's, with Electron played ----

class Today {
  constructor() {
    this.modules = {}, this.ui = {}, this.pick = '', this.main = true, this.did = [];
    const me = this;
    class Win extends EventEmitter {
      constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { send: (t, v) => { if (t === 'plugins-show') me.did.push(['show', v]); }, setWindowOpenHandler() {} }); this.gone = false; }
      isDestroyed() { return this.gone; }
      show() {} focus() {} setMenuBarVisibility() {}
      loadFile(f, { query }) { me.did.push(['window', { accent: query.accent, show: query.show || '' }]); me.win = this; }
    }
    this.mainWin = { isDestroyed: () => !me.main, webContents: { send: (t, v) => me.did.push(t === 'plugins-ui' ? ['main', v.restart] : ['feature', v]) } };
    const app = Object.assign(new EventEmitter(), { getPath: () => D.js, getVersion: () => '3.5.0', isPackaged: false, relaunch() {}, quit() {} });
    const electron = { app, ipcMain: { handle: (_, fn) => { me.ask = fn; } }, BrowserWindow: Win, shell: {}, nativeTheme: {}, clipboard: {},
      dialog: { showOpenDialog: async () => ({ canceled: !me.pick, filePaths: me.pick ? [me.pick] : [] }) },
      net: { fetch: async (u) => { try { return new Response(fs.readFileSync(path.join(STORE, u.slice(14).split('?')[0]))); } catch (_) { return new Response('', { status: 404 }); } } } };
    const load = Module._load;
    class PluginWindows { openPage() { return false; } view() { return false; } stop() {} } // the app's own windows: not here
    Module._load = function (q, ...a) { return q === 'electron' ? electron : /plugin-windows\.js$/.test(q) ? { PluginWindows } : load.call(this, q, ...a); };
    process.env.TWINDESK_PLUGIN_STORE = 'https://store/', process.env.TWINDESK_PLUGIN_KEY = KEY;
    const Look = require('../../../shared/look.js'), set = Look.setSkins;
    Look.setSkins = (l) => { me.did.push(['skins', JSON.parse(JSON.stringify(l))]); set(l); };
    const link = Object.assign(new EventEmitter(), { send: () => false });
    app.emitQuit = () => app.emit('before-quit');
    this.app = app;
    this.p = require('../../../shared/plugins-app.js').start({ system: SYSTEM, link, hub: { peers: () => [], bus: { connectedIds: () => [], on() {}, onPeer() {}, send: () => false } }, modules: () => me.modules, language: () => 'en', name: () => 'here', id: () => 'me', updates: () => true, log: process.env.TD_LOG ? console.error : () => {},
      deps: () => ({ settings: { ui: me.ui }, actions: { setLook: async (v) => { me.did.push(['look', v]); } }, goTab: (t) => me.did.push(['tab', t]) }) }, () => me.mainWin);
  }

  async do({ op, a, ...x }) {
    if (op === 'did') return this.did.splice(0);
    if (op === 'put') { Object.assign(this, x); return true; }
    if (op === 'query') return this.p.query();
    if (op === 'main') return this.ask({ sender: this.mainWin.webContents }, a);
    if (op === 'window') return this.win ? this.ask({ sender: this.win.webContents }, a) : null;
    if (op === 'close') { if (this.win) { this.win.gone = true; const w = this.win; this.win = null; w.emit('closed'); } return true; }
    return this.app.emitQuit(), true;
  }
}
class Ours {
  constructor(program) {
    this.c = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.n = 0, this.waits = new Map();
    this.ended = new Promise((d) => { this.c.on('exit', (code) => { d(code); if (this.waits.size) { console.error(`it ended: ${code}`); process.exit(1); } }); });
    readline.createInterface({ input: this.c.stdout }).on('line', (l) => { const { n, v } = JSON.parse(l), w = this.waits.get(n); this.waits.delete(n); if (w) w(v); });
  }

  do(q) { return new Promise((d) => { const n = ++this.n; this.waits.set(n, d); this.c.stdin.write(JSON.stringify({ n, ...q }) + '\n'); }); }
}

// ---- the same? ----

// Times differ, and so do the system's own words for what can't be read.
const even = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v), (k, x) => (k === 'until' || k === 'used' ? !!x : k === 'error' && /^(ENOENT|Unexpected|its twindesk|Expected)/.test(x) ? 'unread' : x));
function disk(d) {
  const o = {};
  const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const q = path.join(p, e.name), n = path.relative(d, q); if (e.isDirectory()) { o[n] = 'folder'; walk(q); } else o[n] = /^plugins\.json$|icons\.json$/.test(n) ? even(JSON.parse(fs.readFileSync(q, 'utf8'))) : sha(fs.readFileSync(q)); } };
  walk(d);
  return o;
}
const IDS = [...Object.keys(manifests), 'byhand', 'zipped', 'none', '../x', ''];
const TODO = {
  get: () => ({}), icons: () => ({}), about: () => ({ id: pick(IDS) }), picture: () => ({ id: pick(['draws', 'plain']), n: pick([0, 1, 2, 'x']) }), refresh: () => ({}), install: () => ({ id: pick(IDS) }), update: () => ({ id: pick(IDS) }), manual: () => ({}),
  uninstall: () => ({ id: pick(IDS) }), theme: () => ({ theme: pick([`looks/${colours[0].id}`, 'x', null]) }), set: () => ({ id: pick(IDS), on: pick([true, true, false, 1]) }), allowManual: () => ({ on: r() < 0.7 }), setting: () => ({ id: pick(IDS), key: pick(['n', 'on', 'x']), value: pick([5, true, 'x', null]) }),
  allow: () => ({ id: pick(IDS), device: 'd', how: 'no' }), grant: () => ({ id: pick(['wide', 'plain']), cap: 'screen', how: pick(['no', 'hour', 'always', 'ask', 'x']) }), call: () => ({ id: pick(IDS), op: pick(['add', 'add', 'no', 'none']), args: pick([{ by: 2 }, null, undefined]) }), page: () => ({ id: pick(['draws', 'draws', 'none']) }), nothing: () => ({}),
};
const step = () => pick([
  () => { const w = pick([...Object.keys(TODO), 'install', 'install', 'install', 'set', 'call', 'call', 'manual']); return { op: 'window', a: { do: w, ...TODO[w]() } }; }, () => { const w = pick(['install', 'uninstall', 'set', 'call', 'about']); return { op: 'window', a: { do: w, ...TODO[w]() } }; },
  () => ({ op: 'main', a: { do: pick(['restart', 'state', 'set', 'surface', 'call', 'view', 'x']), id: pick(IDS), on: r() < 0.6, op: 'add', kind: pick(['page', 'card']), what: pick(['main', 'one', 'x']), accent: pick(['#123456', 'x']) } }),
  () => ({ op: 'main', a: { do: 'open', known: pick([undefined, [...require('../../../shared/modules.js').LIST.map((m) => m.id), 5, 'nope']]), accent: '#ABCDEF', show: pick([undefined, 'draws', '../x']), icons: { files: ['M0 0', 'linear-gradient(#fff, #000)', 'file'], deck: ['<x>', 'linear-gradient(#fff, #000)'], a1: [] } } }),
  () => (r() < 0.3 ? { op: 'close' } : { op: 'query' }), () => ({ op: 'put', pick: pick(PICKS) }), () => ({ op: 'put', modules: pick([{}, { off: ['files'], gone: ['files'], atStart: [] }, { off: ['deck'], atStart: ['deck'] }]) }), () => ({ op: 'put', ui: pick([{}, { style: `looks/${colours[0].id}`, themeAccent: 'red' }, { themeAccent: '-x' }]) }),
])();

(async () => {
  publish(false);
  // A file from today's, some of it damaged.
  const kept = JSON.stringify({ installed: { draws: { version: '0.9.0', source: 'store', on: false }, 'Bad Id': { version: '1' }, none: { version: 5 } }, access: { draws: { d: { how: 'sometimes' }, e: 5 }, gone: { d: {} } }, grants: { draws: { screen: { how: 'hour', until: 'x' }, input: { how: 'always' } } }, settings: [], manual: 1, serial: 'x' });
  for (const d of [D.cpp, D.js]) fs.writeFileSync(path.join(d, 'plugins.json'), kept);
  const ours = new Ours(process.argv[2]), today = new Today();
  assert.ok(today.p, 'today’s starts');
  await ours.do({ op: 'open', root: D.cpp, store: STORE, key: KEY, system: SYSTEM, pro: fs.existsSync(path.join(__dirname, '../../../shared/fullkvm/svc-link.js')) });
  let done = 0;
  const same = async (q) => {
    const told = `seed ${seed}, ${done}: ${JSON.stringify(q).slice(0, 300)}`;
    const limit = (p) => Promise.race([p, sleep(20000).then(() => 'no answer in 20 s')]);
    const [x, y] = await Promise.all([limit(ours.do(q)), limit(today.do(q))]);
    const { view: v1, ...a } = even(x) || {}, { view: v2, ...b } = even(y) || {};
    assert.deepStrictEqual(a, b, told);
    assert.strictEqual(!!v1, !!v2, told);
    // What starts, fails or is drawn meanwhile: until it's the same, or never.
    for (let k = 0; ; k++) {
      try {
        const g = { op: 'window', a: { do: 'get' } };
        assert.deepStrictEqual(even(await ours.do(g)), even(await today.do(g)), `the window, ${told}`);
        assert.deepStrictEqual(disk(D.cpp), disk(D.js), `the disk, ${told}`);
        break;
      } catch (e) { if (k > 60) throw e; await sleep(20); }
    }
    // What was asked of the app, without how often the main window was told.
    const asked = (l) => even(l).filter((z) => z[0] !== 'main').map((z) => JSON.stringify(z)).sort();
    assert.deepStrictEqual(asked(await ours.do({ op: 'did' })), asked(await today.do({ op: 'did' })), `asked, ${told}`);
    done++;
  };
  await same({ op: 'query' });
  await same({ op: 'main', a: { do: 'open', known: ['cursor', 'files', 'deck'], accent: '#abcdef', icons: {} } });
  await same({ op: 'window', a: { do: 'refresh' } });
  while (done < many) {
    if (done === Math.floor(many / 2)) { publish(true); await same({ op: 'window', a: { do: 'refresh' } }); }
    await same(step());
  }
  // Both ways to the same file: ours goes on with today's folder.
  await ours.do({ op: 'quit' }), await today.do({ op: 'quit' });
  ours.c.stdin.end();
  assert.strictEqual(await ours.ended, 0);
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`plugins in the app, seed ${seed}: ${done} steps the same`);
  process.exit(0);
})().catch((e) => { console.error(e); if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true }); process.exit(1); });
