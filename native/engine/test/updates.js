// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// updates.cpp and selfupdate.cpp against shared/{updates,selfupdate}.js: versions, a release's files, made-up weeks of
// checks, skips, downloads and installs, and real downloads with the programs that install them standing in.
// node updates.js <program> [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const program = path.resolve(process.argv[2]), seed = Number(process.argv[3]) || 1, win = process.platform === 'win32';
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = (l) => l[int(0, l.length - 1)];

// What today's runs, before it's loaded: programs do nothing but what the rules say, as in updates.cpp.
let rules = [], log = [], none = [];
const words = (c) => { log.push(['run', c]); const all = JSON.stringify(c), x = rules.find((x) => all.includes(x.has)) || {};
  if (x.app) fs.mkdirSync(path.join(c[c.length - 1], x.app, 'Contents'), { recursive: true });
  if (x.drop) fs.rmSync(path.join(c[2], x.drop), { recursive: true, force: true });
  return x; };
const real = { execFile: cp.execFile, spawn: cp.spawn, accessSync: fs.accessSync };
const { SelfUpdate } = require('../../../shared/selfupdate.js') && (() => {
  cp.execFile = (cmd, args, o, done) => { const x = words([cmd, ...args]); setImmediate(() => done(x.code ? Object.assign(new Error('x'), { code: x.code }) : null, x.out || '', x.err || '')); };
  cp.spawn = (cmd, args) => { log.push(['alone', args[0] === '/d' ? [args[4].slice(1, -1), ...args.slice(5)] : [cmd, ...args]]); return { on() {}, unref() {} }; };
  fs.accessSync = (p, m) => { if (String(p).startsWith('/usr/bin/')) { if (none.includes(p)) throw new Error('no'); return; } return real.accessSync(p, m); };
  delete require.cache[require.resolve('../../../shared/selfupdate.js')];
  return require('../../../shared/selfupdate.js');
})();
const I18n = require('../../../shared/i18n.js');
I18n.create = () => ({ t: (k, v) => k + JSON.stringify(v === undefined ? null : v) });
const { Updates, compare, parse, pickAsset } = require('../../../shared/updates.js');

// Different on purpose: a release taken back, or a newer one, while its file was on the way: that file isn't installed.
Updates.prototype._fetchFile = async function () {
  const d = this.status.download;
  if (this.file && this.status.stage === 'ready' && this.fileFor === d.url) return;
  this._set({ stage: 'downloading', progress: 0, installError: '' });
  const file = await this.self.download(d, (f) => this._set({ progress: f }));
  if (!this._installable() || this.status.download.url !== d.url) { this.file = ''; this._set({ stage: '', progress: 0 }); return new Promise(() => {}); }
  this.file = file, this.fileFor = d.url;
  this._set({ stage: 'ready', progress: 1 });
};

const settle = async () => { for (let k = 0; k < 3; k++) await new Promise((go) => real.immediate(go)); };
real.immediate = setImmediate;
const same = (name, js, cpp) => {
  const at = js.findIndex((x, k) => x !== cpp[k]), k = at < 0 ? js.length : at;
  if (at < 0 && js.length === cpp.length) return;
  console.log(`FAIL ${name} (seed ${seed}), at ${k}\n  js  ${js.slice(Math.max(0, k - 2), k + 1).join('\n      ')}\n  c++ ${cpp.slice(Math.max(0, k - 2), k + 1).join('\n      ')}`);
  process.exit(1);
};
function talk(list) {
  const x = cp.spawnSync(program, { input: list.map((m) => JSON.stringify(m)).join('\n') + '\n', maxBuffer: 1 << 30, encoding: 'utf8' });
  if (x.status !== 0) { console.log(`FAIL the program ended with ${x.status}\n${x.stderr.slice(0, 4000)}`); process.exit(1); }
  return x.stdout.split('\n').slice(0, -1).map((l) => l.replace(/\r$/, ''));
}

// ---- versions and files ----
const NUM = ['0', '1', '2', '10', '007', '4', '9007199254740991', '9007199254740992', '99999999999999999999', ''], PRE = ['alpha', 'beta', 'beta.1', 'beta.2', 'beta.10', 'rc-1', '1', '01', 'a..b', '', 'Beta', '99999999999999999999', '100000000000000000000', 'x.', '0', 'b\u00e9'];
const ver = () => (r() < 0.3 ? pick(['v', 'V', ' ', 'vv', '\n']) : '') + Array.from({ length: pick([1, 2, 3, 3, 3, 4, 5]) }, () => (r() < 0.8 ? String(int(0, 3)) : pick(NUM))).join('.') + (r() < 0.5 ? '-' + pick(PRE) : '') + (r() < 0.2 ? '+' + pick(PRE) : '') + (r() < 0.05 ? pick([' ', 'x', '-', '\t']) : '');
const PARTS = ['TwinDesk', '-FullKVM', '-Portable', '-Setup', '-4.0.0', '-arm64', '-x64', '-x86_64', '-amd64', '-ia32', '-x86', '-aarch64', '_intel', '-Universal', '-mac', '-Darwin', '-armv7', '-i686', 'é', '-apple'];
const ENDS = ['.exe', '.dmg', '.AppImage', '.deb', '.zip', '.msi', '.apk', '.EXE', '.exe.blockmap', '', '.DEB'];
const asset = () => { const x = r(); return x < 0.03 ? null : x < 0.06 ? 'x' : x < 0.09 ? { name: 5, browser_download_url: 'u' } : { name: PARTS[0] + PARTS.slice(1).filter(() => r() < 0.15).join('') + pick(ENDS), browser_download_url: r() < 0.97 ? `https://x/${int(0, 99)}` : '',
  ...(r() < 0.9 ? { size: pick([0, 5, 1e8, null, '7']) } : {}), ...(r() < 0.8 ? { digest: pick(['sha256:' + 'a'.repeat(64), null, 5, '']) } : {}) }; };
const assets = () => (r() < 0.1 ? pick([null, undefined, []]) : Array.from({ length: int(1, 12) }, asset));

(async () => {
  let ops = [], want = [];
  for (let k = 0; k < 20000; k++) { const a = ver(), b = r() < 0.2 ? a + pick(['.0', '-beta', '+1', '']) : ver(); ops.push({ op: 'version', a, b }); want.push(JSON.stringify([!!parse(a), Math.sign(compare(a, b))])); }
  for (let k = 0; k < 20000; k++) {
    const q = { assets: assets(), platform: pick(['mac', 'win', 'linux', 'other']), arch: pick(['x64', 'arm64', 'ia32', 'arm']), prefer: pick(['', 'deb', 'portable', 'appimage']), full: r() < 0.3 };
    ops.push({ op: 'pick', ...q }); want.push(JSON.stringify(pickAsset(q.assets, q.platform, q.arch, q.prefer, q.full)));
  }
  same('versions and files', want, talk(ops));

  // ---- weeks of it ----
  let now = 1.7e12, timers = new Map(), id = 0;
  const g = { setTimeout, setInterval, clearTimeout, clearInterval, now: Date.now };
  const add = (fn, ms, every) => { timers.set(++id, { at: now + Math.max(ms, 1), fn, every, n: id }); return Object.assign(Object(id), { unref() {} }); };
  const fake = (on) => { if (on) { global.setTimeout = (f, ms) => add(f, ms); global.setInterval = (f, ms) => add(f, ms, ms); global.clearTimeout = global.clearInterval = (t) => timers.delete(Number(t)); Date.now = () => now; }
    else { Object.assign(global, { setTimeout: g.setTimeout, setInterval: g.setInterval, clearTimeout: g.clearTimeout, clearInterval: g.clearInterval }); Date.now = g.now; } };
  const tick = async (ms) => { const end = now + ms; for (;;) { const t = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at || a[1].n - b[1].n)[0]; if (!t) break; now = t[1].at; timers.delete(t[0]); if (t[1].every) timers.set(t[0], { ...t[1], at: now + t[1].every, n: ++id }); t[1].fn(); await settle(); } now = end; log.push(['ticked']); };
  const release = () => { const x = r(); if (x < 0.04) return pick(['', '{', 'null', '5', '"x"', '[]', '{}', '{"tag_name":"x"}', '{"tag_name":"v9","assets":{}}', '{"tag_name":"v9","assets":"abc"}', '{"tag_name":5}']);
    return JSON.stringify({ ...(r() < 0.95 ? { tag_name: pick(['v4.0.0', 'v4.0.1', '4.1.0', 'V4.1.0', 'v4.1.0-beta.2', 'v5.0.0', 'v3.9.9']) } : {}), name: pick(['TwinDesk 4.1', '4.2.0', '', null, 7]), body: pick(['notes “é”', '', null]), published_at: pick(['2027-01-01T00:00:00Z', null]), html_url: pick(['https://github.com/x', '', undefined]),
      assets: r() < 0.1 ? assets() : ['TwinDesk-Setup-4.1.0.exe', 'TwinDesk-4.1.0-x64.dmg', 'TwinDesk-4.1.0-x86_64.AppImage', pick(['TwinDesk-4.1.0-amd64.deb', 'odd-4.1.0-amd64.deb'])].map((name) => ({ name, browser_download_url: `https://x/${pick(['a', 'b'])}/${name}`, size: 9, digest: 'sha256:' + 'b'.repeat(64) })) }); };
  let u, settings, busy, idle, asks, self, seen = {};
  const out = []; ops = []; want = [];
  log = out;
  const DO = {
    new: (m) => {
      timers.clear(); settings = JSON.parse(JSON.stringify(m.settings)); busy = false; idle = 0; asks = [];
      self = typeof m.self !== 'string' ? null : { kind: m.self, checked: null, check() { out.push(['self check']); return new Promise((go) => { this.checked = go; }); }, markStarted() { out.push(['started']); },
        fits: (d) => !String(d.name).includes('odd'), download(d, p) { out.push(['download', d.url]); this.progress = p; return new Promise((go, no) => { this.loaded = [go, no]; }); }, install(f, v) { out.push(['install', f, v || '']); return new Promise((go, no) => { this.put = [go, no]; }); } };
      u = null;
      u = new Updates({ ...m.o, getSettings: () => settings, save: () => out.push(['save', settings.updates]), onChange: () => out.push(['changed', u.view]), notify: (a, b) => out.push(['notify', a, b]), openUrl: (x) => out.push(['open', x]),
        onShowModal: () => out.push(['modal']), isBusy: () => busy, idle: () => idle, selfUpdate: self, fetch: (url, o) => { out.push(['ask', url, o.headers]); return new Promise((go, no) => asks.push([go, no])); } });
      if (m.o.store) self = null;
    },
    start: () => u.start(), check: (m) => { u.check(m.manual); }, skip: (m) => u.skip(m.v), unskip: () => u.unskip(), open: () => { u.open(); }, setInstall: (m) => u.setInstall(m.on),
    setting: (m) => { if (!settings.updates || typeof settings.updates !== 'object') settings.updates = {}; settings.updates[m.k] = m.v; }, use: (m) => { busy = m.busy; idle = m.idle; }, tick: (m) => tick(m.ms),
    answer: (m) => { const a = asks.shift(); if (!a) return; if (!m.status) return a[1](new Error(m.error)); a[0]({ ok: m.status >= 200 && m.status < 300, status: m.status, json: async () => { const x = JSON.parse(m.body); return x; } }); },
    checked: (m) => { if (self && self.checked) { self.kind = m.kind; const f = self.checked; self.checked = null; f(); } }, progress: (m) => { if (self && self.progress) self.progress(m.f); },
    loaded: (m) => { if (self && self.loaded) { const f = self.loaded; self.loaded = self.progress = null; m.error ? f[1](new Error(m.error)) : f[0](m.file); } }, installed: (m) => { if (self && self.put) { const f = self.put; self.put = null; m.error ? f[1](new Error(m.error)) : f[0](); } },
  };
  const NOT_READ = /^(Unexpected|Expected|Cannot read|Bad|\(assets \|\| \[\]\)|.*is not a function|.*JSON)/; // its own words for an answer that can't be read
  fake(true);
  for (let n = 0; n < 500; n++) {
    ops.push({ op: 'new', self: pick(['win', 'mac', 'deb?', 'appimage', 'win', '', null]), settings: pick([{}, { updates: 5 }, { updates: null }, ...Array(6).fill(0).map(() => ({ updates: { auto: r() < 0.8, remind: r() < 0.8, notified: pick(['', '4.1.0']), skipped: pick(['', '4.1.0', 7]), install: r() < 0.6 } }))]),
      o: { current: pick(['4.0.0', '4.0.0-beta.1', 'dev']), platform: pick(['win', 'mac', 'linux']), arch: 'x64', prefer: pick(['', 'deb', 'portable']), full: r() < 0.1, store: r() < 0.05 } });
    for (let k = 0; k < 60; k++) ops.push(pick([
      () => ({ op: 'start' }), () => ({ op: 'check', manual: r() < 0.6 }), () => ({ op: 'check', manual: r() < 0.6 }), ...Array(5).fill(() => (r() < 0.8 ? { op: 'answer', status: 200, body: release() } : { op: 'answer', status: pick([0, 0, 404, 403, 500, 304]), body: '{}', error: 'No network' })),
      () => ({ op: 'skip', v: pick(['', '4.1.0', 'v4.1.0', '5.0.0']) }), () => ({ op: 'unskip' }), () => ({ op: 'open' }), () => ({ op: 'open' }), () => ({ op: 'setInstall', on: r() < 0.7 }), () => ({ op: 'setting', ...pick([{ k: 'auto', v: r() < 0.5 }, { k: 'remind', v: r() < 0.5 }, { k: 'install', v: true }]) }),
      () => ({ op: 'use', busy: r() < 0.3, idle: pick([0, 299, 300, 1e4]) }), () => ({ op: 'use', busy: false, idle: 300 }), () => ({ op: 'tick', ms: pick([1, 14999, 15000, 60000, 119999, 120000, 6 * 3600e3, 24 * 3600e3]) }), () => ({ op: 'tick', ms: 60000 }),
      () => ({ op: 'checked', kind: pick(['deb', 'win', '']) }), () => ({ op: 'progress', f: pick([0.25, 0.5]) }), ...Array(3).fill(() => (r() < 0.8 ? { op: 'loaded', file: '/d/f' + int(0, 9) } : { op: 'loaded', error: 'It broke off' })), () => ({ op: 'installed', error: r() < 0.5 ? 'It didn’t work' : '' })])());
  }
  // One that goes all the way on Windows, where its question is declined: ready again after two minutes, not before.
  ops.push({ op: 'new', self: 'win', settings: {}, o: { current: '4.0.0', platform: 'win', arch: 'x64', prefer: '', full: false, store: false } }, { op: 'check', manual: true },
    { op: 'answer', status: 200, body: JSON.stringify({ tag_name: 'v9.0.0', assets: [{ name: 'TwinDesk-Setup-9.0.0.exe', browser_download_url: 'https://x/9' }] }) }, { op: 'open' }, { op: 'loaded', file: '/d/9' }, { op: 'installed', error: '' }, { op: 'tick', ms: 119999 }, { op: 'tick', ms: 1 });
  for (const m of ops) { out.length = 0; const x = DO[m.op](m); if (m.op === 'tick') await x; await settle(); for (const l of out) { seen[l[0]] = (seen[l[0]] || 0) + 1; }
    want.push(...out.map((l) => { if (l[0] === 'changed' && NOT_READ.test(l[1].error)) l = ['changed', { ...l[1], error: 'GitHub’s answer can’t be read' }]; return JSON.stringify(l); })); }
  fake(false);
  same('weeks', want.map((l) => l), talk(ops));
  assert.ok(seen.install > 100 && seen.notify > 100 && seen.open > 50, JSON.stringify(seen));

  // ---- the real one: real downloads, stand-ins for the programs ----
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-updates-')));
  const file = crypto.randomBytes(3 * 1024 * 1024), sha = crypto.createHash('sha256').update(file).digest('hex');
  const server = http.createServer((q, a) => {
    if (q.url.startsWith('/moved/')) return a.writeHead(302, { location: q.url.slice(6) }).end();
    if (q.url.startsWith('/none/')) return a.writeHead(404).end('no');
    if (q.url.startsWith('/unsaid/')) return a.end(file); // chunked? no: end() says it. Two writes don't
    if (q.url.startsWith('/chunks/')) { a.write(file.subarray(0, 1000)); return setTimeout(() => a.end(file.subarray(1000)), 20); }
    if (q.url.startsWith('/broken/')) { a.writeHead(200, { 'content-length': file.length }); a.write(file.subarray(0, 100000)); return setTimeout(() => a.destroy(), 50); }
    if (q.url.startsWith('/empty/')) return a.end();
    return a.end(file);
  }).listen(0, '127.0.0.1');
  await new Promise((go) => server.once('listening', go));
  const base = `http://127.0.0.1:${server.address().port}`;
  const child = real.spawn(program, { stdio: ['pipe', 'pipe', 'inherit'] });
  let got = '', heard = [];
  child.stdout.on('data', (b) => { got += b; const l = got.split('\n'); got = l.pop(); heard.push(...l.map((x) => x.replace(/\r$/, ''))); });
  const ask = async (m) => { heard = []; child.stdin.write(JSON.stringify(m) + '\n'); const at = Date.now(); while (!heard.includes('["done"]')) { if (Date.now() - at > 20000) throw new Error(`no answer to ${JSON.stringify(m)}: ${heard}`); await new Promise((go) => setTimeout(go, 2)); } return heard.slice(0, -1); };
  const tree = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true, withFileTypes: true }).map((e) => { const p = path.join(e.parentPath || e.path, e.name); return `${path.relative(d, p)} ${e.isDirectory() ? 'folder' : `${fs.statSync(p).size} ${win ? '' : (fs.statSync(p).mode & 0o777).toString(8)}`}`; }).sort() : []);
  const clean = (l, dir) => l.map((x) => x.split(JSON.stringify(dir).slice(1, -1)).join('DIR').replace(/twindesk-update-[A-Za-z0-9]{6}/g, 'MOUNT').replace(/TwinDesk-update-\d+\.app/g, 'TwinDesk-update-PID.app').replace(/("twindesk-update",)"\d+"/g, '$1"PID"'));

  const errors = /^(ENOENT|EACCES|terminated|fetch failed|other side)/; // the network's and the disk's own words differ
  let count = 0;
  async function scene(name, o) {
    const said = [];
    for (const who of ['js', 'cpp']) {
      const dir = path.join(root, `${++count}`), exe = o.exe ? path.join(dir, ...o.exe.split('/')) : path.join(dir, 'opt', 'twindesk');
      fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, 'old');
      const image = o.appimage ? path.join(dir, 'My Apps', 'Twin Desk.AppImage') : '';
      if (image) { fs.mkdirSync(path.dirname(image)); fs.writeFileSync(image, 'old'); }
      const updates = path.join(dir, 'settings', 'updates');
      fs.mkdirSync(updates, { recursive: true }); fs.writeFileSync(path.join(updates, 'older.exe'), 'x');
      if (o.failed) fs.writeFileSync(path.join(dir, 'settings', '.update-failed'), o.failed);
      const d = o.d && { name: o.d.name, url: base + o.d.url, size: o.d.size === undefined ? file.length : o.d.size, digest: o.d.digest === undefined ? 'sha256:' + sha : o.d.digest };
      if (d && o.had) fs.writeFileSync(path.join(updates, d.name), o.had === 'good' ? file : 'half');
      const l = [];
      if (who === 'js') {
        log = l; rules = o.rules || []; none = o.none || [];
        const was = process.execPath, env = process.env.APPIMAGE;
        process.execPath = exe; if (image) process.env.APPIMAGE = image; else delete process.env.APPIMAGE;
        timers = new Map(); const app = { isPackaged: o.installed !== false, getPath: () => dir, quit: () => l.push(['quit']), exit: () => l.push(['exit']), relaunch: (x) => l.push(['relaunch', x ? x.execPath : exe]) };
        const u = new SelfUpdate({ platform: o.platform, dir: updates, app, fetch, log: (...a) => l.push(['log', a.join(' ')]) });
        l.push(['kind', u.kind]); l.push(['failed', u.markStarted()]);
        await u.check(); l.push(['kind', u.kind]);
        if (d) {
          l.push(u.fits(d)); let last = 0, f = '', e = '';
          try { f = await u.download(d, (x) => { last = x; }); } catch (x) { e = x.message; }
          l.push(['got', f, e, last]);
          if (f) { let put = ''; const t = setTimeout; global.setTimeout = (fn, ms) => (ms > 100 ? { unref() {} } : t(fn, ms)); try { await u.install(f, '4.1.0'); } catch (x) { put = x.message; } global.setTimeout = t; l.push(['put', put]); }
        }
        process.execPath = was; if (env !== undefined) process.env.APPIMAGE = env; else delete process.env.APPIMAGE;
        said.push([clean(l.map((x) => JSON.stringify(x)), dir), tree(dir)]);
      } else {
        const to = async (m) => l.push(...await ask(m));
        child.stdin.write(JSON.stringify({ op: 'self', platform: o.platform, dir: updates, exe, appimage: image, installed: o.installed !== false, rules: o.rules || [], none: o.none || [] }) + '\n' + JSON.stringify({ op: 'mark' }) + '\n');
        await to({ op: 'end' }); await to({ op: 'kind' });
        if (d) {
          child.stdin.write(JSON.stringify({ op: 'fits', d }) + '\n'); await to({ op: 'end' });
          await to({ op: 'get', d });
          const f = JSON.parse(l[l.length - 1])[1];
          if (f) await to({ op: 'put', file: f, version: '4.1.0' });
        }
        said.push([clean(l, dir), tree(dir)]);
      }
    }
    // In the C++ one what was run is told at the end of it: in the same order among themselves, the same rest in its order.
    const apart = ([l, t]) => { const x = l.map((a) => { const v = JSON.parse(a); if (v[0] === 'got' && !v[1]) v[3] = 0, v[2] = /failed \(|match/.test(v[2]) ? v[2] : 'broke off'; return JSON.stringify(v); }); const ran = (a) => a.startsWith('["run"') || a.startsWith('["alone"'); return [...x.filter(ran), '--', ...x.filter((a) => !ran(a)), '--', ...t.map((a) => a.replace(/(\.update-started) \d+/, '$1').replace(/-update-\d+\.app/, '-update-PID.app'))]; };
    if (o.left) { assert.ok(said[0][1].some((x) => x.includes('-update-')), 'today’s leaves it'); said[0][1] = said[0][1].filter((x) => !x.includes('-update-')); } // different on purpose
    same(name, apart(said[0]), apart(said[1]));
  }
  const dmg = { name: 'TwinDesk-4.1.0-arm64.dmg', url: '/f/x.dmg' }, exe = 'Applications/TwinDesk.app/Contents/MacOS/TwinDesk';
  const mac = (more = [], app = 'TwinDesk.app') => ({ platform: 'mac', exe, d: dmg, rules: [...more, { has: '"attach"', app }, { has: '"detach"', drop: app }, { has: 'ditto', app: '.' }, { has: '"-d","-r-"', err: 'Executable=/x\n# designated => no\ndesignated => identifier "org.macshare.mac" and certificate leaf = H"ab"\n' }, { has: 'CFBundleIdentifier', out: 'org.macshare.mac\n' }, { has: 'CFBundleShortVersionString', out: '4.1.0\n' }] });
  const good = { has: '"-d","-r-"', err: 'Executable=/x\ndesignated => identifier "org.macshare.mac" and certificate leaf = H"ab"\n' };
  if (!win) {
    await scene('mac', mac([good]));
    await scene('mac, a version that did not start', { ...mac([good]), failed: ' 4.0.9\n' });
    await scene('mac, the image does not open', mac([{ has: '"attach"', code: 1 }]));
    await scene('mac, no app in it', mac([good], 'Read me'));
    await scene('mac, the copy fails', { ...mac([good, { has: 'ditto', code: 1, app: '.' }]), left: true });
    await scene('mac, a bad signature', mac([good, { has: '--strict', code: 1 }]));
    await scene('mac, signed ad hoc', mac([{ has: '"-d","-r-"', err: 'designated => cdhash H"12"\n' }]));
    await scene('mac, not signed', mac([{ has: '"-d","-r-"', code: 1, err: 'code object is not signed at all\n' }]));
    await scene('mac, signed by another', mac([good, { has: '--test-requirement', code: 3 }]));
    await scene('mac, another app', mac([good, { has: '-update-', out: '' }, { has: 'x' }]));
    await scene('mac, another version', mac([good, { has: 'CFBundleShortVersionString', out: '3.9.0\n' }]));
    await scene('mac, not in an app', { platform: 'mac', d: dmg });
    const deb = { platform: 'linux', d: { name: 'TwinDesk-4.1.0-amd64.deb', url: '/f/x' } };
    await scene('deb', deb);
    await scene('deb, no apt', { ...deb, none: ['/usr/bin/apt-get'] });
    await scene('deb, not from a package', { ...deb, rules: [{ has: 'dpkg-query', code: 1 }] });
    await scene('deb, no pkexec', { ...deb, none: ['/usr/bin/pkexec'] });
    await scene('deb, declined', { ...deb, rules: [{ has: 'pkexec', code: 126 }] });
    await scene('deb, broken', { ...deb, rules: [{ has: 'pkexec', code: 100, out: 'a\nb', err: 'E: one\nE: the last \n\n' }] });
    await scene('deb, broken without a word', { ...deb, rules: [{ has: 'pkexec', code: 100 }] });
    const image = { platform: 'linux', appimage: true, d: { name: 'TwinDesk-4.1.0-x86_64.AppImage', url: '/f/x' } };
    await scene('appimage', image);
    await scene('appimage, another kind of file', { ...image, d: { ...image.d, name: 'x.deb' } });
  }
  const setup = { platform: 'win', exe: 'TwinDesk/TwinDesk.exe', d: { name: 'TwinDesk-Setup-4.1.0.exe', url: '/f/x' } };
  if (!win) await scene('win', setup); // there it would really run
  const only = { ...setup, installed: false }; // a download, and nothing that can install it
  for (const url of ['/f/x', '/moved/f/x', '/chunks/x', '/unsaid/x', '/none/x', '/broken/x', '/empty/x']) for (const digest of [undefined, '', 'sha256:' + 'c'.repeat(64), 'SHA256:' + sha.toUpperCase(), 'md5:1'])
    await scene(`download ${url} ${digest}`, { ...only, d: { ...setup.d, url, digest } });
  for (const had of ['good', 'half']) for (const digest of [undefined, '']) await scene(`had: ${had} ${digest}`, { ...only, had, d: { ...setup.d, digest } });
  await scene('another size', { ...only, d: { ...setup.d, digest: '', size: 5 } });
  await scene('no size', { ...only, had: 'good', d: { ...setup.d, digest: '', size: 0 } });
  await scene('an odd name', { ...only, d: { ...setup.d, name: '../../a b/Ünï $x"💻.exe' } });
  child.stdin.end();

  // ---- HTTPS: nobody whose certificate the system doesn't know, and no way back to http ----
  const dir = path.join(root, 'tls'); fs.mkdirSync(dir);
  const one = (...a) => { const x = cp.spawnSync(program, ['get', ...a], { encoding: 'utf8' }); if (x.status !== 0) throw new Error(`get ${a}: ${x.status} ${x.stderr.slice(0, 2000)}`); return JSON.parse(x.stdout); };
  const made = cp.spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k'), '-out', path.join(dir, 'c'), '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  if (made.status === 0) {
    const w = cp.fork(path.join(__dirname, 'updates-tls.js'), [dir]);
    const port = await new Promise((go) => w.once('message', go));
    const x = one(`https://localhost:${port}/`, path.join(dir, 'f'));
    assert.ok(x.status === 0 && x.error && x.got === 0 && !fs.existsSync(path.join(dir, 'f')), `a certificate nobody knows: ${JSON.stringify(x)}`);
    w.kill();
  } else console.log('no openssl here: a stranger’s certificate not tried');
  const near = base.replace('127.0.0.1', 'localhost'); // an address the program doesn't take for the test's
  for (const u of [near, 'file:///etc/passwd', 'ftp://localhost/x', '']) assert.strictEqual(one(u || ' ').error, 'The address isn’t a safe one', u);
  // ---- the desktop's proxy (KDE's file), only where the environment doesn't name one: that goes first ----
  if (process.platform === 'linux' && !Object.keys(process.env).some((k) => /^(https|all)_proxy$/i.test(k))) {
    const w = cp.fork(path.join(__dirname, 'updates-tls.js'), ['proxy', path.join(dir, 'asked')]);
    const port = await new Promise((go) => w.once('message', go));
    fs.writeFileSync(path.join(dir, 'kioslaverc'), `[Other]\nhttpsProxy=http://no 1\n[Proxy Settings]\nNoProxyFor=near.invalid\nProxyType=1\nhttpsProxy=http://127.0.0.1 ${port}\n`);
    const was = { ...process.env };
    Object.assign(process.env, { XDG_CURRENT_DESKTOP: 'KDE', XDG_CONFIG_HOME: dir });
    assert.ok(one('https://far.invalid/x').error && one('https://near.invalid/x').error);
    process.env = was;
    w.kill();
    assert.strictEqual(fs.readFileSync(path.join(dir, 'asked'), 'utf8'), 'far.invalid:443\n', 'through the proxy, but for what it isn’t for');
  }
  server.close(); fs.rmSync(root, { recursive: true, force: true });
  console.log(`updates: 40000 versions and files, 500 lives of 60 steps, ${count / 2} downloads and installs the same (seed ${seed}): ${JSON.stringify(seen)}`);
  process.exit(0);
})().catch((e) => { console.log(`FAIL ${e.stack}`); process.exit(1); });
