// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// foldershare.cpp, shareserver.cpp and mounter.cpp against shared/foldershare.js, shared/drive-folders.js and the mounters of
// */phonedrive.js: made-up sessions, offers, volumes and switches; then the same requests to both file servers, on folders that are the
// same, and through both proxies to one phone.
// node foldershare.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const readline = require('readline');
const F = require('./fakenet.js');
const [bin, count = '120', seed = '1'] = process.argv.slice(2);
const { r, pick, chance } = F.random(seed);
const int = (n) => Math.floor(r() * n);
const ROOT = path.join(__dirname, '../../..');
process.getuid = process.getuid || (() => 1000); // Linux' mounter asks
const { FolderShare } = require(path.join(ROOT, 'shared/foldershare.js'));
const { cleanFolders } = require(path.join(ROOT, 'shared/drive-folders.js'));
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const tick = () => new Promise((ok) => setImmediate(() => setImmediate(ok)));
const die = (...l) => { fs.writeSync(2, `${l.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`); process.exit(1); };

// ---- made-up sessions ----
const real = { mkdirSync: fs.mkdirSync, homedir: os.homedir, hostname: os.hostname, setInterval, clearInterval };
let said = [], env = {}, settings = {}, asked = new Map(), asks = 0;
const say = (...l) => said.push(plain(l));
const ask = () => new Promise((ok) => asked.set(++asks, ok));
function make(have) {
  const beats = [];
  global.setInterval = (fn, ms) => { beats.push(fn); if (ms !== 5000) die('another interval'); return 1; };
  const mounter = {
    mount: async (url, o) => { say('mount', url, o.user, o.password, o.volume, o.port); const a = await ask(); if (!a.at) throw new Error(a.error); return a.at; },
    mountedAt: async (port) => { say('mountedAt', port); return (await ask()).at; },
    unmount: async (at) => { say('unmount', at); await ask(); },
    unmountSync: (at) => say('unmountNow', at), reveal: (at) => say('reveal', at),
  };
  const hub = {
    get settings() { return settings.hub; }, getSettings: () => settings, server: { sendToClient: (m) => say('say', m) },
    get phone() { const p = env.peer; return p ? { deviceId: p.id, address: p.address, transport: p.ble ? 'ble' : 'wifi' } : null; },
    save() { say('set', settings.hub.shareMount, settings.hub.shareServe, settings.hub.shareFolder); },
  };
  const f = new FolderShare(hub, {
    mounter, serialOf: () => env.cable || null, defaultFolder: '/home/me/MacShare', tls: () => null,
    adb: have.adb ? { run: async (a, o) => { say('adb', a.join(' '), o.timeout); const x = await ask(); return { out: x.out || '', err: x.err || '' }; } } : null,
    chooseFolder: have.choose ? async () => { say('choose'); return (await ask()).path; } : null,
    wifi: have.wifi ? async (on) => { say('wifi', on); return on ? !!(await ask()).ok : false; } : null,
  });
  global.setInterval = real.setInterval;
  f.token = 'feedfacefeedfacefeedfacefeedface';
  let ports = 5000, proxies = 6000;
  f._cut = async () => say('cut');
  f._serve = async (on) => {
    if (!on) { if (f.server) say('serve off'); f.server = null; f.port = 0; return; }
    if (f.server) return;
    if (!env.tls) throw new Error('no certificate yet');
    f.server = {}; f.port = ++ports; say('serve', f.port);
  };
  f._proxy = async (to) => {
    if (f.proxy) { say('unproxy'); f.proxy = null; }
    if (!to) return 0;
    f.proxy = {};
    say('proxy', to.host, to.port, crypto.createHash('sha256').update(Buffer.from(to.cert.split('\n').slice(1, -2).join(''), 'base64')).digest('hex'));
    return ++proxies;
  };
  f.on('change', () => say('change'));
  return { f, beat: () => beats.forEach((b) => b()) };
}
const ADDRESSES = ['192.168.1.5', '::ffff:192.168.1.5', '127.0.0.1', '10.0.0.9'];
const NAMES = ['Photos', 'photos', 'Work', 'Ärzte', 'ärzte', 'MacShare', 'Mine', 'CON', 'a b', '日本'];
const CERTS = [0, 1].map((k) => crypto.createHash('sha512').update(`c${k}`).digest().toString('base64').repeat(2).replace(/=/g, 'A'));
const SECRETS = ['a'.repeat(32), '0123456789abcdef', 'b'.repeat(64)];
const theFolders = () => cleanFolders(Array.from({ length: int(4) }, (_, k) => ({ id: `${k}`.repeat(8), name: pick(NAMES), path: chance(0.8) ? `/data/${pick(['a', 'b', 'c'])}` : '', devices: pick(['all', ['P1'], ['P2'], ['P1', 'P2'], []]) })));
const theSettings = () => ({ hub: { shareMount: chance(0.5), shareServe: chance(0.6), shareFolder: pick(['', '', '/data/Mine', '/data/box/']) }, drive: { folders: chance(0.5) ? theFolders() : [] } });
const thePeer = () => ({ id: pick(['P1', 'P1', 'P2', '']), address: pick(['192.168.1.5', '::ffff:192.168.1.5', '127.0.0.1', '10.0.0.9']), ble: chance(0.2) });
const theEnv = () => ({ peer: chance(0.9) ? thePeer() : null, cable: chance(0.8) ? 'USB1' : '', tls: chance(0.95), bad: chance(0.1) ? ['/data/a', '/home/me/MacShare'] : [] });
const theOffer = () => chance(0.12) ? pick([null, {}, { on: true }, { on: true, port: 70000, secret: SECRETS[0], cert: CERTS[0] }, { on: true, port: 1.5, secret: SECRETS[0], cert: CERTS[0] }, { on: true, port: 4000, secret: 'xyz', cert: CERTS[0] }, { on: true, port: 4000, secret: SECRETS[0], cert: 'short' }, { on: true, port: 4000, secret: SECRETS[0].toUpperCase(), cert: CERTS[0] }, { on: false, wifi: 1, name: 7 }])
  : { on: chance(0.75), port: pick([4000, 4000, 4001]), secret: pick(SECRETS.slice(0, chance(0.7) ? 1 : 3)), name: pick(['POCO', 'My: phone/2  x', '', '%#?', 'Ärger 😀'.repeat(12), 'a\u00a0\t b']), cert: pick([CERTS[0], CERTS[0], CERTS[1]]), wifi: chance(0.5) };

async function scenes() {
  fs.mkdirSync = (p) => { say('mkdir', p); if ((env.bad || []).includes(p)) throw new Error(`EACCES: permission denied, mkdir '${p}'`); };
  os.homedir = () => '/home/me'; os.hostname = () => 'box.local';
  const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const cpp = async (m) => { child.stdin.write(JSON.stringify(m) + '\n'); const l = await lines.next(); if (l.done) die('the program ended'); return JSON.parse(l.value); };
  let steps = 0, js = null, trail = [];
  const kinds = {};
  const inOrder = (l) => { const k = { change: 0, say: 1, adb: 2, serve: 3, mkdir: 3, 'serve off': 3, cut: 3 }; const o = [[], [], [], [], []]; for (const x of l) o[k[x[0]] === undefined ? 4 : k[x[0]]].push(x); return o; };
  const step = async (s, more = {}) => {
    steps++;
    trail.push([s, more]);
    said = [];
    if (more.env) env = more.env;
    if (more.settings) { const hub = settings.hub; settings = plain(more.settings); if (hub && s[0] !== 'new') settings.hub = Object.assign(hub, settings.hub); } // today's keeps it at hand while it waits
    let value = null;
    const [w, a, b] = s;
    if (w === 'new') { if (js) { js.f.stop(); await tick(); } asked.clear(); asks = 0; said = []; js = make(a); }
    else if (w === 'started') js.f.started();
    else if (w === 'stopped') js.f.stopped();
    else if (w === 'offer') { js.f.onOffer(a); js.f.host(); }
    else if (w === 'act') js.f.act(a, b).catch((e) => die(e));
    else if (w === 'pass') for (let k = 0; k < a / 5000; k++) js.beat();
    else if (w === 'answer') { const fn = asked.get(a); asked.delete(a); fn(b); }
    else if (w === 'end') { js.f.stop(); }
    else if (w === 'parse') value = await parse(s);
    await tick();
    for (const x of said) kinds[x[0]] = (kinds[x[0]] || 0) + 1;
    const mine = { did: inOrder(said), value };
    if (js && w !== 'end') {
      mine.view = plain(js.f.view);
      mine.view.phone.message = mine.view.phone.message.replace(/Cannot destructure.*/, 'the phone doesn’t share it any more'); // today's words there are JavaScript's
      mine.states = ADDRESSES.map((x) => plain([js.f._allowed(x), js.f.serving, js.f.folder, js.f._roots()]));
    } else if (js) js = null;
    const theirs = await cpp({ step: s, ...more });
    theirs.did = inOrder(theirs.did);
    if (process.platform === 'win32') for (const l of [mine, theirs]) l.states = l.states && JSON.parse(JSON.stringify(l.states).replace(/\\\\/g, '/')); // the made-up home isn't Windows'
    if (JSON.stringify(mine) !== JSON.stringify(theirs)) {
      for (const k of Object.keys(mine)) if (JSON.stringify(mine[k]) !== JSON.stringify(theirs[k])) console.error(`${k}\n js  ${JSON.stringify(mine[k])}\n c++ ${JSON.stringify(theirs[k])}`);
      die(`different at step ${steps} (seed ${seed}):\n${trail.slice(-14).map((x) => JSON.stringify(x)).join('\n')}`);
    }
    return said;
  };
  for (let n = 0; n < Number(count); n++) {
    trail = [];
    await step(['new', { adb: chance(0.9), choose: chance(0.9), wifi: chance(0.8) }], { env: theEnv(), settings: theSettings() });
    const open = new Map(); // what's asked and not answered: number → kind
    let leaving = false; // the phone went while its folder is being unmounted
    const note = (l) => { let k = asks - l.filter((x) => ['mount', 'mountedAt', 'unmount', 'adb', 'choose'].includes(x[0]) || (x[0] === 'wifi' && x[1])).length; for (const x of l) if (['mount', 'mountedAt', 'unmount', 'adb', 'choose'].includes(x[0]) || (x[0] === 'wifi' && x[1])) open.set(++k, x); };
    const reply = async (k) => {
      const x = open.get(k);
      open.delete(k);
      if (![...open.values()].some((y) => y[0] === 'unmount')) leaving = false;
      const a = x[0] === 'mount' ? (chance(0.8) ? { at: pick(['Z:', '/run/gvfs/x']) } : { error: pick(['no such\nthing', 'refused']) }) : x[0] === 'mountedAt' ? { at: chance(0.7) ? 'Z:' : '' }
        : x[0] === 'adb' ? (/forward/.test(x[1]) ? pick([{ out: '4321\n' }, { out: '4321\n' }, { out: '' }, { err: 'error: no device\n' }, { out: 'x' }]) : chance(0.8) ? {} : { err: 'error: closed' })
          : x[0] === 'wifi' ? { ok: chance(0.7) } : x[0] === 'choose' ? { path: chance(0.8) ? '/data/New' : '' } : {};
      note(await step(['answer', k, a]));
    };
    const settle = async (which) => { for (const k of [...open.keys()]) if (open.has(k) && which(open.get(k))) await reply(k); };
    for (let k = 10 + int(40); k > 0; k--) {
      // Today's code goes on with an answer of adb for a server that's off by then, and ends the next session's while it unmounts: *Found on the way*
      const calm = () => settle((x) => x[0] === 'adb' && /reverse/.test(x[1]));
      const roll = r();
      if (open.size && roll < 0.45) await reply(pick([...open.keys()]));
      else if (roll < 0.55) { if (leaving) await settle((x) => x[0] === 'unmount'); await calm(); note(await step(['offer', theOffer()], chance(0.2) ? { env: theEnv() } : {})); }
      else if (roll < 0.62) { if (leaving) await settle((x) => x[0] === 'unmount'); await calm(); note(await step(['started'], { env: { ...theEnv(), peer: thePeer() } })); }
      else if (roll < 0.68) { await calm(); const l = await step(['stopped'], { env: { ...env, peer: null } }); leaving = l.some((x) => x[0] === 'unmount') || (leaving && [...open.values()].some((x) => x[0] === 'unmount')); note(l); }
      else if (roll < 0.76) note(await step(['pass', 5000 * (1 + int(2))]));
      else {
        if (leaving) await settle((x) => x[0] === 'unmount');
        await calm();
        note(await step(['act', ...pick([['mount', {}], ['open', {}], ['unmount', {}], ['auto', { on: chance(0.6) }], ['serve', { on: chance(0.6) }], ['choose', {}], ['default', {}], ['folder', { path: pick(['/data/It', '', 7]) }], ['odd', {}]])], chance(0.15) ? { settings: theSettings() } : {}));
      }
    }
    await step(['end']);
  }
  // What the systems' programs say
  for (let n = 0; n < 60; n++) for (const kind of ['gvfs', 'netUse', 'table', 'gioError', 'netError', 'labelKey']) await step(['parse', kind, ...words(kind)]);
  child.stdin.end();
  Object.assign(fs, { mkdirSync: real.mkdirSync });
  Object.assign(os, { homedir: real.homedir, hostname: real.hostname });
  return `${steps} steps, ${JSON.stringify(kinds)}`;
}

// ---- the mounters ----
const PORT = 41234;
function words(kind) {
  const port = pick([PORT, PORT, 4123]), said1 = () => pick(['', '\n', 'gio: location is not mountable\n', "x: Operation isn't supported\n", 'Operation isn’t supported\nmore\n', 'No such backend', 'Error 67\r\n\r\nThe network name\r\n', 'code 167', 'Systemfehler 67 aufgetreten.\r\n', '  words \n\n', 'not supported\n']);
  if (kind === 'gvfs') return [Array.from({ length: int(4) }, () => pick([`dav:host=127.0.0.1,port=${port},ssl=false,prefix=%2Fx`, 'smb-share:server=x', `dav:host=127.0.0.1,port=${port}1,ssl=false`, `dav:host=10.0.0.1,port=${port},ssl=false`, `sftp:host=127.0.0.1,port=${port},`])), port];
  if (kind === 'netUse') return [Array.from({ length: 1 + int(4) }, () => pick(['Status  Local  Remote  Network', '-----', `OK   Z:   \\\\127.0.0.1@${port}\\abc\\POCO`, `OK           y:        \\\\127.0.0.1@${port}\\DavWWWRoot  Web Client`, `     \\\\127.0.0.1@${port}\\abc`, `X: \\\\server\\share`, `OK W: \r\n \\\\127.0.0.1@${port}\\a`])).join('\r\n'), port];
  if (kind === 'table') return [Array.from({ length: 1 + int(4) }, () => pick(['/dev/disk1s1 on / (apfs, local)', `http://127.0.0.1:${port}/s/POCO/ on /Volumes/POCO (webdav, nodev)`, `http://127.0.0.1:${port}/s/A%20on%20b/ on /Volumes/A on b (2) (webdav)`, `http://127.0.0.1:${port}1/x on /Volumes/x (webdav)`, `127.0.0.1:${port}/ off`])).join('\n'), port];
  if (kind === 'gioError') return [said1(), said1(), chance(0.5)];
  if (kind === 'netError') return [said1(), said1()];
  return [`http://127.0.0.1:${port}/${SECRETS[1]}/${encodeURIComponent(pick(['POCO', 'Ä b', "a'b(c)", '😀 x']))}`];
}
const mounters = {};
let program = () => ({}), list = [];
{ // the modules with programs that are ours
  const execFile = cp.execFile;
  cp.execFile = (file, args, o, done) => {
    const fn = typeof o === 'function' ? o : done, x = program(file, args);
    setImmediate(() => fn(x.err || null, x.out || '', x.errOut || ''));
    return { stdin: { end() {} }, kill() {} };
  };
  for (const s of ['linux', 'windows', 'mac']) mounters[s] = require(path.join(ROOT, s, 'phonedrive.js')).mounter;
  cp.execFile = execFile;
}
async function parse([, kind, a, b, c]) {
  const readdirSync = fs.readdirSync, wait = setTimeout;
  try {
    if (kind === 'gvfs') { fs.readdirSync = () => a; const at = await mounters.linux.mountedAt(b); return at && path.basename(at); }
    if (kind === 'netUse') { program = () => ({ out: a }); return await mounters.windows.mountedAt(b); }
    if (kind === 'table') { program = () => ({ out: a }); return await mounters.mac.mountedAt(b); }
    if (kind === 'gioError') { fs.readdirSync = () => []; global.setTimeout = (fn) => setImmediate(fn); program = () => ({ err: c ? new Error('x') : null, out: b, errOut: a }); return await mounters.linux.mount('http://x', { port: 1 }).catch((e) => e.message); }
    if (kind === 'netError') { program = (f, args) => (args[1] === '*' ? { out: b, errOut: a } : {}); return await mounters.windows.mount('http://127.0.0.1:1/x', { port: 1, volume: 'x' }).catch((e) => e.message); }
    let key = '';
    program = (f, args) => { if (args[0] === 'add') key = args[1]; return {}; };
    await mounters.windows.mount(a, { port: 1, volume: 'x' }).catch(() => {});
    return key;
  } finally { fs.readdirSync = readdirSync; global.setTimeout = wait; }
}

// ---- for real ----
const DAY = new Date('2024-05-06T07:08:09.123Z');
function tree(at) { // two that are the same
  for (const d of ['MacShare/Keep/deep', 'MacShare/Bare', 'Photos/2024', 'Out']) fs.mkdirSync(path.join(at, d), { recursive: true });
  const w = (f, b) => fs.writeFileSync(path.join(at, f), b);
  w('MacShare/a.txt', 'hello'); w('MacShare/empty', ''); w('MacShare/Keep/b.bin', Buffer.alloc(700000, 'xyz')); w(`MacShare/Keep/deep/ü & +${process.platform === 'win32' ? '' : '?'}.txt`, 'odd'); w('MacShare/.DS_Store', 'x'); w('MacShare/._a', 'x'); w('MacShare/Desktop.ini', 'x');
  w('Photos/cat.jpg', 'meow'); w('Out/secret', 'no');
  if (process.platform !== 'win32') { fs.symlinkSync(path.join(at, 'Out'), path.join(at, 'MacShare/way out')); fs.symlinkSync(path.join(at, 'MacShare/Keep'), path.join(at, 'MacShare/inner')); fs.symlinkSync(path.join(at, 'nowhere'), path.join(at, 'MacShare/broken')); }
  const old = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n), s = fs.lstatSync(p); if (s.isDirectory()) old(p); if (!s.isSymbolicLink()) fs.utimesSync(p, DAY, DAY); } };
  old(at);
}
function look(at) {
  const o = {};
  const walk = (d) => { for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n), s = fs.lstatSync(p), k = path.relative(at, p); if (s.isSymbolicLink()) o[k] = `-> ${path.relative(at, fs.readlinkSync(p))}`; else if (s.isDirectory()) { o[k] = 'dir'; walk(p); } else o[k] = crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex'); } };
  walk(at);
  return JSON.stringify(o);
}
const ports = []; // today's and ours
const request = (lib, o, body, agent) => new Promise((done) => {
  const slow = setTimeout(() => die(`no answer (seed ${seed}): ${o.method} ${o.path} at ${o.port} (today's at ${ports[0]}, ours at ${ports[1]})`), 60000), ok = (x) => { clearTimeout(slow); done(x); };
  const q = lib.request({ host: '127.0.0.1', rejectUnauthorized: false, agent, ...o }, (a) => {
    const l = [];
    a.on('data', (d) => l.push(d));
    a.on('error', () => {});
    a.on('close', () => ok({ code: a.statusCode, words: a.statusMessage, headers: a.headers, body: Buffer.concat(l), whole: a.complete }));
  });
  q.on('error', (e) => ok({ error: e.code || e.message }));
  if (body && body.pieces) { for (const b of body.pieces) q.write(b); q.end(); } else q.end(body || undefined);
});
const until = async (what, fn) => { for (let k = 0; k < 400; k++) { const v = await fn(); if (v) return v; await new Promise((ok) => setTimeout(ok, 25)); } die(`never: ${what}`); };

async function servers() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-share-')));
  const key = path.join(base, 'key.pem'), cert = path.join(base, 'cert.pem');
  cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=MacShare', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const tls = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  const homes = ['js', 'cpp'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); tree(d); return d; });
  // Both, told the same
  const heard = [{}, {}];
  let phone = { deviceId: 'P1', address: '127.0.0.1', transport: 'usb' };
  const mine = { hub: {}, drive: { folders: [] } };
  const adb = { run: async (a) => ({ out: a[2] === 'forward' ? `${a[4].slice(4)}\n` : '', err: '' }) };
  const js = new FolderShare({ get settings() { return mine.hub; }, getSettings: () => mine, get phone() { return phone; }, server: { sendToClient: (m) => { heard[0].say = m; } }, save() {} },
    { mounter: { mount: async (url) => { heard[0].mount = url; return 'Z:'; }, mountedAt: async () => 'Z:', unmount: async () => {}, unmountSync() {}, reveal() {} }, adb, serialOf: () => 'usb', defaultFolder: path.join(homes[0], 'MacShare'), tls: () => tls });
  const child = cp.spawn(bin, [key, cert, homes[1]], { stdio: ['pipe', 'pipe', 'inherit'] });
  child.on('exit', (code) => { if (code) die(`the program ended with ${code}`); });
  readline.createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m.log === undefined) Object.assign(heard[1], m); });
  const log = console.log;
  console.log = (...l) => { if (!/^\[share\]/.test(String(l[0]))) log(...l); };
  const tell = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  const both = (hub, folders = []) => {
    mine.hub = { ...hub }; mine.drive.folders = folders.map((f) => ({ ...f, path: path.join(homes[0], f.path) }));
    tell({ settings: { hub, drive: { folders: folders.map((f) => ({ ...f, path: path.join(homes[1], f.path) })) } } });
  };
  const peer = (address, ble = false) => { phone = address ? { deviceId: 'P1', address, transport: ble ? 'ble' : 'usb' } : null; tell({ env: { peer: address ? { id: 'P1', address, ble } : null, tls: true } }); };
  const start = async () => {
    heard[0].say = heard[1].say = null;
    js.started(); tell({ started: true });
    await until('both serve', () => heard[0].say && heard[1].say);
    ports.splice(0, 2, heard[0].say.port, heard[1].say.port);
  };
  peer('127.0.0.1');
  both({ shareServe: true });
  await start();
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) die(`different (seed ${seed}): ${what}\n js  ${JSON.stringify(a).slice(0, 1500)}\n c++ ${JSON.stringify(b).slice(0, 1500)}`); };
  const known = (k) => ({ ...heard[k].say, port: 0, token: '' });
  same('share.host', known(0), known(1));
  if (!heard[1].say.on) die('not served', heard[1].say);
  const agents = [0, 1].map(() => new https.Agent({ keepAlive: true, maxSockets: 4 }));
  const seen = (a) => {
    if (a.error) return { error: true };
    const h = Object.fromEntries(['content-type', 'content-length', 'accept-ranges', 'content-range'].map((k) => [k, a.headers[k]]));
    let body = a.body.toString('latin1');
    if (/json/.test(h['content-type'] || '') && body) {
      const o = JSON.parse(a.body), now = (x) => { if (typeof x.mtime === 'number' && x.mtime !== +DAY && Math.abs(Date.now() - x.mtime) < 600000) x.mtime = 'now'; };
      now(o); for (const x of o.items || []) now(x);
      if (o.free) { o.free = o.free > 0; }
      body = JSON.stringify(o); delete h['content-length'];
    }
    if (a.code === 500) return { code: 500 };
    return { code: a.code, words: a.words, h, body, whole: a.whole };
  };
  const go = async (method, url, body, headers = {}) => {
    const [a, b] = await Promise.all([0, 1].map((k) => request(https, { method, port: heard[k].say.port, path: url.replace('TOKEN', heard[k].say.token), headers }, body, agents[k])));
    same(`${method} ${url} ${JSON.stringify(headers)}`, seen(a), seen(b));
    return a;
  };
  const PLACES = ['', 'a.txt', 'empty', 'Keep', 'Keep/b.bin', 'Keep/deep', 'Keep/deep/ü & +?.txt', 'Bare', 'way out', 'way out/secret', 'inner', 'inner/b.bin', 'broken', 'new', 'new/x', 'n2', 'Keep/n3', '..', '../Out/secret', 'Keep/../a.txt', './a.txt', '/a.txt', '//Keep//', 'a\\b', 'x\u0001', 'nowhere/at/all', 'a.txt/x', 'Photos', 'Photos/cat.jpg', 'Mac', 'MacShare', 'MacShare/a.txt'];
  const WIN = process.platform === 'win32';
  if (WIN) PLACES.splice(PLACES.indexOf('Keep/deep/ü & +?.txt'), 1, 'Keep/deep/ü & +.txt');
  const RANGES = ['bytes=0-3', 'bytes=2-', 'bytes=-3', 'bytes=-', 'bytes=9-', 'bytes=3-1', 'bytes=0-99999999999999999999', 'bytes=-0', 'bytes=-99999999', 'bytes=1-2,4-5', 'chars=1-2', 'bytes=300000-699999', 'bytes=99999999999999999999-'];
  let asks = 0;
  const some = async (n) => {
    for (; n > 0; n--, asks++) {
      const p = encodeURIComponent(pick(PLACES)), at = chance(0.97) ? 'TOKEN' : pick(['', 'x'.repeat(32), 'TOKENx', './TOKEN']);
      const q = pick([`p=${p}`, `p=${p}`, `p=${p}&x=1`, `&p=${p}&p=a.txt`, 'q=1', 'p=%zz%41+b', 'p=%ff', `p=${p}#p=x`]);
      const roll = r();
      if (roll < 0.25) await go('GET', `/${at}/list?${q}`);
      else if (roll < 0.35) await go('GET', `/${at}/stat?${q}`);
      else if (roll < 0.55) await go(chance(0.8) ? 'GET' : 'HEAD', `/${at}/file?${q}`, null, chance(0.6) ? { Range: pick(RANGES) } : {});
      else if (roll < 0.7) { const b = pick([Buffer.alloc(0), Buffer.from('some'), Buffer.alloc(200000, 'q')]); await go('PUT', `/${at}/file?${q}`, chance(0.5) ? b : { pieces: [b.length ? b : Buffer.from('.'), Buffer.from('more')] }); }
      else if (roll < 0.78) await go('POST', `/${at}/mkdir?${q}`);
      else if (roll < 0.84) await go('POST', `/${at}/delete?${q}`);
      else if (roll < 0.95) await go('POST', `/${at}/rename?${q}&name=${pick(['n2', 'new', 'A.TXT', 'a.txt', '', '.', '..', 'a%2Fb', 'a%5Cb', '%C3%BC', 'x'.repeat(300)])}`);
      else await go(pick(['DELETE', 'GET', 'POST', 'PATCH']), `/${at}/${pick(['', 'odd', 'file', 'list'])}?${q}`);
      if (asks % 10 === 9) same('the folders', look(homes[0]), look(homes[1]));
    }
  };
  await some(250);
  // Shared folders beside it: seen by name, whatever else
  both({ shareServe: true }, [{ id: 'aaaaaaaa', name: 'Photos', path: 'Photos', devices: ['P1'] }, { id: 'bbbbbbbb', name: 'Out', path: 'Out', devices: ['P2'] }, { id: 'cccccccc', name: 'macshare', path: 'Third', devices: 'all' }]);
  await start();
  same('share.host with folders', known(0), known(1));
  await some(200);
  same('the folders', look(homes[0]), look(homes[1]));
  // Big ones, and what's on its way when it isn't shared any more
  for (const h of homes) { fs.writeFileSync(path.join(h, 'Photos/big'), Buffer.alloc(30e6, 'big one ')); }
  await go('GET', '/TOKEN/file?p=Photos/big');
  await go('PUT', '/TOKEN/file?p=Photos/big2', Buffer.alloc(20e6, 'other way '));
  same('the big ones', look(homes[0]), look(homes[1]));
  const begun = [0, 0]; // the big file's answer came
  const cutOff = [0, 1].map((k) => {
    const o = { host: '127.0.0.1', rejectUnauthorized: false, port: heard[k].say.port, agent: false }, u = (p) => `/${heard[k].say.token}/file?p=${p}`;
    const down = new Promise((ok) => { const q = https.get({ ...o, path: u('Photos/big') }, (a) => { begun[k] = a.statusCode; a.pause(); a.on('close', () => ok(a.complete ? 'whole' : 'cut')); a.on('error', () => {}); setTimeout(() => a.resume(), 1500); }); q.on('error', () => ok('cut')); });
    const stays = new Promise((ok) => { const q = https.get({ ...o, path: u('macshare%202/big') }, (a) => { let n = 0; a.pause(); a.on('data', (d) => { n += d.length; }); a.on('close', () => ok(n)); a.on('error', () => {}); setTimeout(() => a.resume(), 1500); }); q.on('error', () => ok('cut')); });
    const up = new Promise((ok) => { const q = https.request({ ...o, method: 'PUT', path: u('Photos/half'), headers: { 'Content-Length': 5e6 } }, (a) => { a.resume(); ok(a.statusCode); }); q.on('error', () => ok('cut')); q.write(Buffer.alloc(1e6)); });
    return { down, stays, up };
  });
  for (const h of homes) fs.writeFileSync(path.join(h, 'Third/big'), Buffer.alloc(12e6, 'third ')); // before the requests get there or after: a 404 or all of it
  await until('both read', () => begun[0] && begun[1]);
  same('the big file, begun', begun, [200, 200]);
  await until('both write', () => homes.every((h) => fs.existsSync(path.join(h, 'Photos/half.twindesk-part'))));
  both({ shareServe: true }, [{ id: 'cccccccc', name: 'macshare 2', path: 'Third', devices: 'all' }]);
  js.host(); tell({ act: ['odd', {}] }); tell({ act: ['serve', { on: true }] });
  for (const [k, c] of cutOff.entries()) { const who = k ? 'ours' : 'today’s'; if (await c.down !== 'cut') die(`a file of a folder that isn’t shared any more went on (${who}, seed ${seed})`); if (await c.up !== 'cut') die(`one that came went on (${who}, seed ${seed})`); }
  await until('no half files', () => homes.every((h) => !fs.existsSync(path.join(h, 'Photos/half.twindesk-part'))));
  same('what stays shared', typeof await cutOff[0].stays, typeof await cutOff[1].stays);
  same('the folders after that', look(homes[0]), look(homes[1]));

  // A whole disk: today's shows nothing of it, and on Windows says it shares nothing at all (*Found on the way*)
  const disk = path.parse(base).root;
  both({ shareServe: true, shareFolder: disk });
  await start();
  const none = process.platform === 'win32' && heard[0].say.on === false && { code: 400 }; // no server there to ask
  const inDisk = await Promise.all([0, 1].map((k) => (!k && none) || request(https, { port: heard[k].say.port, path: `/${heard[k].say.token}/stat?p=${encodeURIComponent(path.relative(disk, homes[1]).split(path.sep).join('/'))}` }, null, false))); // not on a line kept from before, which today's may be closing
  if (inDisk[0].code !== 400 || inDisk[1].code !== 200 || JSON.parse(inDisk[1].body).name !== 'cpp') die('a whole disk', inDisk.map((x) => x.code || x.error));

  // The phone's folder, through both proxies
  const seenThere = [];
  const there = https.createServer(tls, (q, a) => {
    const l = [];
    q.on('data', (d) => l.push(d));
    q.on('error', () => {});
    q.on('end', () => {
      const h = { ...q.headers };
      delete h.host; delete h.connection;
      seenThere.push({ method: q.method, url: q.url, h, n: Buffer.concat(l).length, sum: crypto.createHash('md5').update(Buffer.concat(l)).digest('hex') });
      const how = Number((/how=(\d+)/.exec(q.url) || [])[1] || 0);
      if (how === 1) { a.writeHead(207, { 'Content-Type': 'application/xml', DAV: '1,2' }); a.write('<a>'); setTimeout(() => a.end('</a>'), 5); }
      else if (how === 2) { a.writeHead(204, { ETag: '"x"' }); a.end(); }
      else if (how === 3) { a.writeHead(200, { 'Content-Length': 3e6, 'Last-Modified': DAY.toUTCString() }); a.end(q.method === 'HEAD' ? undefined : Buffer.alloc(3e6, 'down ')); }
      else if (how === 4) { a.writeHead(200, { 'Content-Length': 100 }); a.write('abc'); setTimeout(() => a.destroy(), 20); }
      else if (how === 5) q.socket.destroy();
      else if (how === 6) { a.writeHead(423, 'Odd words', { 'Content-Length': 2 }); a.end(q.method === 'HEAD' ? undefined : 'no'); }
      else if (how === 7) { a.writeHead(200, { Connection: 'close' }); a.end('last'); }
      else { a.writeHead(200, { 'Content-Length': 2 }); a.end(q.method === 'HEAD' ? undefined : 'ok'); }
    });
  });
  await new Promise((ok) => there.listen(0, '127.0.0.1', ok));
  const der = (pem) => String(pem).replace(/-----[^-]+-----|\s/g, '');
  const offer = { on: true, port: there.address().port, secret: SECRETS[0], name: 'My phone', cert: der(tls.cert) };
  js.onOffer(offer); js.act('open'); tell({ offer }); tell({ act: ['open', {}] });
  await until('both mounted', () => heard[0].mount && heard[1].mount);
  const urls = heard.map((h) => new URL(h.mount));
  same('the volume', urls[0].pathname, urls[1].pathname);
  const plainAgents = [0, 1].map(() => new http.Agent({ keepAlive: true }));
  let through = 0;
  const pass = async (method, url, headers, body) => {
    const got = [], half = /how=4/.test(url); // a phone that goes in the middle: today's leaves the file manager waiting (*Found on the way*)
    for (const k of half ? [1] : [0, 1]) {
      const n = seenThere.length, a = await request(http, { method, port: urls[k].port, path: url, headers: { ...headers, ...(headers.Destination ? { Destination: headers.Destination.replace('PORT', urls[k].port) } : {}) } }, body, plainAgents[k]);
      const h = { ...a.headers };
      delete h.date; delete h.connection; delete h['keep-alive'];
      got.push({ code: a.code, words: a.words, h, n: a.body && a.body.length, sum: a.body && crypto.createHash('md5').update(a.body).digest('hex'), whole: a.whole, there: seenThere.slice(n) });
    }
    if (half) { if (got[0].whole && method !== 'HEAD') die('half an answer passed as a whole one', method, got[0]); return; }
    same(`through: ${method} ${url} ${JSON.stringify(headers)}`, got[0], got[1]);
    through++;
  };
  for (let n = 0; n < 120; n++) {
    const method = pick(['GET', 'HEAD', 'PROPFIND', 'PUT', 'MOVE', 'DELETE', 'OPTIONS', 'LOCK']), how = int(9);
    const headers = { Depth: '1', 'User-Agent': 'gvfs/1', ...(method === 'MOVE' ? { Destination: pick(['http://127.0.0.1:PORT/s/a%20b', '/s/x', 'http://127.0.0.1:PORT/s/../y?z', 'http://[bad']) } : {}) };
    const b = ['PUT', 'PROPFIND', 'LOCK'].includes(method) ? pick([Buffer.from('<x/>'), Buffer.alloc(900000, 'up '), { pieces: [Buffer.from('a'), Buffer.alloc(300000, 'b'), Buffer.from('c')] }]) : null;
    if (b && Buffer.isBuffer(b)) headers['Content-Length'] = b.length;
    else if (b) headers['Transfer-Encoding'] = 'chunked';
    await pass(method, `/${SECRETS[0]}/My%20phone/${pick(['', 'a.txt', 'ä'.replace(/ä/, '%C3%A4')])}?how=${how}`, headers, b);
  }
  // Another certificate: nothing goes to it
  const wrong = { ...offer, cert: der(fs.readFileSync(cert)).replace(/^(.{200})./, (m, a) => a + (m[200] === 'A' ? 'B' : 'A')) };
  heard[1].mount = null;
  tell({ offer: wrong }); tell({ act: ['open', {}] });
  await until('mounted again', () => heard[1].mount);
  const n = seenThere.length, a = await request(http, { port: new URL(heard[1].mount).port, path: '/x' });
  if (a.code !== 502 || seenThere.length !== n) die('another certificate was talked to', a);
  there.closeAllConnections(); there.close();

  // Only the phone's address, and nobody once it left
  const old = heard.map((h) => ({ ...h.say }));
  peer('10.1.2.3');
  await until('told', () => true);
  for (const k of [0, 1]) for (const ag of [agents[k], undefined]) { const x = await request(https, { port: old[k].port, path: `/${old[k].token}/list?p=` }, null, ag); if (!x.error) die(`another address was answered (${k})`, x.code); }
  peer(null); js.stopped(); tell({ stopped: true });
  await until('closed', async () => (await request(https, { port: old[1].port, path: '/' }, null, false)).error === 'ECONNREFUSED');
  js.stop(); child.stdin.end();
  await new Promise((ok) => child.on('close', ok));
  for (const x of [...agents, ...plainAgents]) x.destroy();
  console.log = log;
  fs.rmSync(base, { recursive: true, force: true });
  return `${asks} requests to both servers, ${through} through both proxies`;
}

(async () => {
  const a = await scenes();
  const b = await servers();
  console.log(`foldershare: ${count} scenes the same, ${a}; ${b} (seed ${seed})`);
  process.exit(0);
})().catch((e) => die(e));
