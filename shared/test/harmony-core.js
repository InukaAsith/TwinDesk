// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The HarmonyOS app's core (harmonyos/entry/src/main/ets/core, plain TypeScript) against the
// computers' real server.js and hostpair.js / pairing.js (Mac, Windows, Linux) over TLS: pairing by
// code, the pinned certificate, the session, shared switches, the clipboard, notifications; and files
// both ways against Windows' filedrop.js and filerecv.js, as HTTPS requests and as file.chunk.
// Needs Node 22.18 or later (it runs TypeScript as it is).
// Run with: node shared/test/harmony-core.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');
const Module = require('module');
const { execFileSync } = require('child_process');

if (!process.features.typescript) {
  if (process.env.CI) throw new Error(`Node ${process.version} can't run TypeScript: 22.18 or later is needed`);
  console.log(`harmony-core: skipped (Node ${process.version} can't run TypeScript)`);
  process.exit(0);
}

const ROOT = path.join(__dirname, '..', '..');
process.env.NODE_PATH = ['mac', 'windows', 'linux'].map((a) => path.join(ROOT, a, 'node_modules')).concat(process.env.NODE_PATH || []).join(path.delimiter);
Module._initPaths();

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-harmony-'));
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* temp */ } });

// Stubs: Electron, and each app's store.js (nothing touches the real settings).
const electronPath = path.join(dir, 'electron.js');
require.cache[electronPath] = { exports: { app: { getPath: (n) => path.join(dir, n), getVersion: () => '0' } }, loaded: true, id: electronPath, filename: electronPath };
const resolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) { return req === 'electron' ? electronPath : resolve.call(this, req, ...rest); };
for (const a of ['windows', 'linux', 'mac']) {
  const p = require.resolve(path.join(ROOT, a, 'store.js'));
  require.cache[p] = { exports: { read: (n, fb) => fb, write: () => true, remove: () => {}, filePath: (n) => path.join(dir, a, n) }, loaded: true, id: p, filename: p };
}
// HarmonyOS's imports have no extension.
Module.registerHooks({
  resolve(spec, ctx, next) {
    return next(spec.startsWith('./') && ctx.parentURL && ctx.parentURL.includes('/ets/core/') && !spec.endsWith('.ts') ? spec + '.ts' : spec, ctx);
  },
});

const P = require('../protocol.js');
const { FastFiles } = require('../fastfile.js');
const CORE = path.join(ROOT, 'harmonyos', 'entry', 'src', 'main', 'ets', 'core');
const { Hub } = require(path.join(CORE, 'hub.ts'));
const { cleanName } = require(path.join(CORE, 'files.ts'));

const ssl = (...a) => execFileSync('openssl', a, { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
function identity(name) {
  const key = path.join(dir, `${name}.key`), cert = path.join(dir, `${name}.crt`), pfx = path.join(dir, `${name}.pfx`);
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test', '-keyout', key, '-out', cert);
  ssl('pkcs12', '-export', '-inkey', key, '-in', cert, '-out', pfx, '-passout', 'pass:x');
  const k = fs.readFileSync(key), c = fs.readFileSync(cert);
  return { key: k, cert: c, keyPem: k, certPem: c, pfx: fs.readFileSync(pfx), passphrase: 'x', fp: P.normFingerprint(new crypto.X509Certificate(c).fingerprint256) };
}

const until = async (cond, what, ms = 8000) => {
  const t = Date.now();
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---- the phone: platform.ts on Node ----

function phone(ports) { // ports: every connection made, for the pin's test
  const store = new Map();
  const got = []; // files kept: {place, data}
  const dropped = [];
  const p = {
    sock() {
      let s = null, closed = false;
      const o = {
        onData: () => {}, onClose: () => {},
        connect: (address, port, ms) => new Promise((ok, no) => {
          s = tls.connect({ host: address, port, rejectUnauthorized: false });
          const c = { port, wrote: 0 };
          o.c = c;
          ports.push(c);
          s.setTimeout(ms, () => { if (!o.up) s.destroy(new Error('timeout')); });
          s.once('secureConnect', () => { o.up = true; s.setTimeout(0); ok(sha(s.getPeerCertificate().raw)); });
          s.on('error', (e) => { o.err = e.message; no(e); });
          s.on('data', (b) => o.onData(new Uint8Array(b)));
          s.on('close', () => { if (!closed) { closed = true; o.onClose(o.err || ''); } });
        }),
        write: (b) => new Promise((ok, no) => { o.c.wrote += b.length; s.write(b, (e) => (e ? no(e) : ok())); }),
        close: () => { closed = true; if (s) s.destroy(); },
      };
      return o;
    },
    sha256: () => { const h = crypto.createHash('sha256'); return { update: (b) => h.update(b), hex: () => h.digest('hex') }; },
    random: (n) => new Uint8Array(crypto.randomBytes(n)),
    utf8: (s) => new Uint8Array(Buffer.from(s, 'utf8')),
    text: (b) => Buffer.from(b).toString('utf8'),
    base64: (b) => Buffer.from(b).toString('base64'),
    unbase64: (s) => new Uint8Array(Buffer.from(s, 'base64')),
    createFile: async (folders, name) => {
      const parts = [];
      return {
        write: async (b) => { await new Promise((r) => setImmediate(r)); parts.push(Buffer.from(b)); },
        keep: async () => { const place = [...folders, name].join('/'); got.push({ place, data: Buffer.concat(parts) }); return place; },
        drop: async () => { dropped.push(name); },
      };
    },
    getString: (k, d) => (store.has(k) ? store.get(k) : d),
    setString: (k, v) => { store.set(k, v); },
    log: () => {},
  };
  const ev = { clips: [], notifs: [], pages: [], sessions: [], onChange() {}, onClip: (t) => ev.clips.push(t), onNotif: (...a) => ev.notifs.push(a), onPage: (page, json) => ev.pages.push([page, JSON.parse(json)]), onSession: (on) => ev.sessions.push(on) };
  const hub = new Hub(p, ev, 'Pura');
  return { hub, ev, got, dropped, store, p };
}

const source = (name, data) => {
  let at = 0;
  const s = { name, size: data.length, closed: false, read: async (n) => { const b = data.subarray(at, at + n); at += b.length; return new Uint8Array(b); }, close: async () => { s.closed = true; } };
  return s;
};

// ---- a computer ----

let nextPort = 21000 + (process.pid % 20000);
async function computer(app, id) {
  for (let tries = 0; ; tries++) {
    const port = ++nextPort;
    process.env.MACSHARE_DEV_PORT = String(port);
    const f = path.join(ROOT, app, 'server.js');
    delete require.cache[require.resolve(f)];
    const { Server } = require(f);
    const { Pairing } = require(path.join(ROOT, app, app === 'mac' ? 'pairing.js' : 'hostpair.js'));
    const server = new Server(id);
    const up = await new Promise((r) => { server.once('listening', () => r(true)); server.once('listenError', () => r(false)); });
    if (!up) { server.closed = true; if (tries > 20) throw new Error('no free port'); continue; }
    const pairing = new Pairing(server, { id: `host-${app}`, name: `My ${app}`, macId: `host-${app}`, macName: `My ${app}`, fp: id.fp });
    return { app, server, pairing, port, id };
  }
}

async function pairUp(c, ph) {
  ph.hub.pair('127.0.0.1', c.port, 'Near');
  await until(() => ph.hub.link.pair && ph.hub.link.pair.phase === 'code' && c.pairing.pending && c.pairing.pending.code, `${c.app}: the codes`);
  assert.match(ph.hub.link.pair.code, /^\d{6}$/);
  assert.strictEqual(ph.hub.link.pair.code, c.pairing.pending.code, `${c.app}: the same code on both`);
  ph.hub.link.confirmCode();
  await until(() => c.pairing.pending && c.pairing.pending.confirmed, `${c.app}: confirmed`);
  assert.strictEqual(ph.hub.hosts().length, 0, `${c.app}: nothing kept before Allow there`);
  c.pairing.respond(true);
  await until(() => ph.hub.link.connected && c.server.current, `${c.app}: the session`);
}

async function session(app, id, other) {
  const conns = [];
  const ph = phone(conns);
  const c = await computer(app, id);
  const seen = [];
  c.server.on('message', (m) => seen.push(m));
  await pairUp(c, ph);
  const cur = c.server.current;
  assert.strictEqual(cur.os, 'android', 'a phone to the computer');
  assert.strictEqual(cur.name, 'Pura');
  assert.strictEqual(ph.hub.link.host.name, `My ${app}`);
  const h = ph.hub.hosts()[0];
  assert.strictEqual(h.fp, id.fp);
  await until(() => seen.some((m) => m.t === 'phone.info'), 'phone.info');
  assert.deepStrictEqual(seen.find((m) => m.t === 'phone.info').caps, ['harmony']);

  // Off until the computer's switches say so; then on, both ways.
  const say = (m) => c.server.send(c.server.current, m);
  say({ t: 'clip', text: 'not yet' });
  say({ t: 'pair.sync', all: { clipboard: { in: true, out: true }, notifs: { in: false, out: true }, audio: { out: false }, values: { res: 1440, nope: 1 } } });
  await until(() => ph.hub.on('clipboard', 'in') && seen.some((m) => m.t === 'clip.policy' && m.accept), 'clip.policy');
  assert.deepStrictEqual(ph.ev.clips, []);
  assert.strictEqual(ph.hub.on('clipboard', 'out'), true);
  assert.strictEqual(ph.hub.on('notifs', 'out'), false);
  assert.strictEqual(ph.hub.value('res'), '1440');
  const long = 'ශ්‍රී 中文 🎉 '.repeat(9000); // over 65535 bytes: the frame's long form both ways
  say({ t: 'clip', text: long });
  await until(() => ph.ev.clips.length === 1, 'the clip');
  assert.strictEqual(ph.ev.clips[0], long);
  assert.ok(ph.hub.sendClip(long));
  await until(() => seen.some((m) => m.t === 'clip'), 'the clip there');
  assert.strictEqual(seen.find((m) => m.t === 'clip').text, long);
  say({ t: 'notif', id: 'n1', app: 'mail', appName: 'Mail', title: 'Hi', body: 'there' });
  await until(() => ph.ev.notifs.length === 1, 'a notification');
  assert.deepStrictEqual(ph.ev.notifs[0], ['n1', 'Mail', 'Hi', 'there']);

  // A page can't send just anything.
  ph.hub.fromPage('remote', JSON.stringify({ t: 'pair.sync', feature: 'files', dir: 'out', on: true }));
  ph.hub.remoteOpened('gamepad', (x) => x);
  const opts = ph.ev.pages.find(([page, m]) => page === 'remote' && m.t === 'opts')[1];
  assert.ok(opts.controls.every(([k]) => opts.keys.some(([code]) => code === opts.pad[k])), 'every control has a key that is offered');
  ph.hub.setPad('a', 'KeyZ');
  ph.hub.setPad('a', 'nope');
  ph.hub.remoteOpened('gamepad', (x) => x);
  assert.strictEqual(ph.ev.pages.filter(([page, m]) => page === 'remote' && m.t === 'opts').pop()[1].pad.a, 'KeyZ');
  ph.hub.fromPage('remote', JSON.stringify({ t: 'remote.mm', dx: 1, dy: 2 }));
  await until(() => seen.some((m) => m.t === 'remote.mm'), 'remote.mm');
  assert.ok(!seen.some((m) => m.t === 'pair.sync' && m.feature === 'files'));

  // The screen: asked for once the page is open, stopped with it.
  say({ t: 'screen.state', on: false, modes: ['mirror', 'extend'] });
  await until(() => ph.hub.screen, 'screen.state');
  ph.hub.viewerOpened(1260, 2720);
  ph.hub.viewerClosed();
  await until(() => seen.filter((m) => m.t === 'screen.policy').length === 2, 'screen.policy');
  assert.deepStrictEqual(seen.filter((m) => m.t.startsWith('screen.')), [{ t: 'screen.policy', accept: true, width: 2720, height: 1260 }, { t: 'screen.ctl', share: true, mode: 'mirror' }, { t: 'screen.policy', accept: false }]);

  // Dropped by accident: back by itself.
  c.server.current.ws.terminate();
  await until(() => !ph.hub.link.connected, 'the drop');
  await until(() => ph.hub.link.connected && c.server.current, 'back again');

  // Disconnect is on purpose: it stays away. Connect works with the token.
  ph.hub.disconnect();
  await until(() => !c.server.current, 'gone there');
  assert.strictEqual(ph.hub.link.state, 'idle');
  ph.hub.auto();
  assert.strictEqual(ph.hub.link.state, 'idle', 'opening the app doesn’t undo Disconnect');
  ph.hub.connect(ph.hub.hosts()[0]);
  await until(() => ph.hub.link.connected, 'connected again');
  ph.hub.disconnect();
  await until(() => !c.server.current, 'gone again');

  // Another computer at that address: nothing at all is said to it.
  const evil = await computer(app, other);
  const before = conns.length;
  ph.hub.connect({ ...h, port: evil.port });
  await until(() => ph.hub.link.state === 'failed', 'refused');
  assert.match(ph.hub.link.message, /looks different/);
  assert.strictEqual(conns.length, before + 1);
  assert.strictEqual(conns[before].wrote, 0, 'no token to a computer with another certificate');

  // Forgotten there: forgotten here.
  c.pairing.paired = [];
  ph.hub.connect({ ...h });
  await until(() => ph.hub.hosts().length === 0, 'the pairing is gone');
  assert.match(ph.hub.link.message, /Pair again/);

  // Refused there: nothing kept.
  ph.hub.pair('127.0.0.1', c.port, 'Near');
  await until(() => c.pairing.pending && c.pairing.pending.code, 'the code');
  c.pairing.respond(false);
  await until(() => ph.hub.link.pair && ph.hub.link.pair.phase === 'failed', 'refused');
  assert.strictEqual(ph.hub.hosts().length, 0);
  ph.hub.link.cancelPairing();
  for (const x of [c, evil]) { x.server.closed = true; x.server.https.close(); }
  console.log(`  ${app}: pairing, session, switches, clipboard, screen, return, pin ok`);
}

// ---- files, with the Windows app's own sender and receiver ----

async function files(id, fast) {
  const ph = phone([]);
  const c = await computer('windows', id);
  const FileDrop = require(path.join(ROOT, 'windows', 'filedrop.js'));
  const FileRecv = require(path.join(ROOT, 'windows', 'filerecv.js'));
  const on = new Map();
  const deliver = (m) => { for (const fn of on.get(m.t) || []) fn(m); };
  const link = {
    on: (t, fn) => on.set(t, [...(on.get(t) || []), fn]),
    send: (m) => { if (!c.server.current) return false; c.server.send(c.server.current, m); return true; },
    get status() { return { state: c.server.current ? 'connected' : 'idle' }; },
    get current() { return c.server.current; },
    get bufferedAmount() { return c.server.current ? c.server.current.ws.bufferedAmount : 0; },
  };
  c.server.fxOn = fast;
  link.fx = new FastFiles({ session: () => { const x = c.server.current; return x && x.fx ? { host: true, token: x.fx, transport: 'ip', address: x.address } : null; }, deliver, send: link.send });
  let requests = 0, chunks = 0;
  c.server.https.on('request', (req, res) => { requests++; if (!link.fx.request(req, res)) { res.writeHead(404); res.end(); } });
  c.server.on('message', (m) => { if (m.t === 'file.chunk') chunks++; if (!link.fx.incoming(m)) deliver(m); });
  const down = path.join(dir, fast ? 'down-fx' : 'down-chunk');
  fs.mkdirSync(down);
  const settings = { files: { dropToMac: true, acceptFromMac: true, sendDir: down, dir: down }, drag: {} };
  const drop = new FileDrop({ link, settings, outboxFile: path.join(dir, 'outbox.json'), peer: () => ({ id: 'x', name: 'Pura' }), onProgress() {} });
  new FileRecv({ link, settings, helper: { send() {}, on() {} }, onChange() {}, saveDir: down });
  await pairUp(c, ph);

  // In: a folder with a big file, an empty one and a name from another alphabet.
  const src = path.join(dir, fast ? 'src-fx' : 'src-chunk');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  const big = crypto.randomBytes(3 * 1024 * 1024 + 17);
  fs.writeFileSync(path.join(src, 'big.bin'), big);
  fs.writeFileSync(path.join(src, 'empty.txt'), '');
  fs.writeFileSync(path.join(src, 'sub', '中文 100% #1.txt'), 'hello');
  assert.ok(drop.sendBatch([src], 'send'));
  await until(() => ph.got.length === 3, 'three files here', 20000);
  const base = path.basename(src);
  const by = Object.fromEntries(ph.got.map((g) => [g.place, g.data]));
  assert.strictEqual(sha(by[`${base}/big.bin`]), sha(big));
  assert.strictEqual(by[`${base}/empty.txt`].length, 0);
  assert.strictEqual(String(by[`${base}/sub/中文 100% #1.txt`]), 'hello');
  await until(() => drop.batches.size === 0, 'files.done there');
  assert.strictEqual(fast, requests > 0, 'as requests only with a token');

  // Out.
  const list = [source(`${base}.jpg`, big), source(`${base}.dat`, Buffer.alloc(0)), source(`${base} 中.txt`, Buffer.from('hi'))];
  assert.ok(ph.hub.files.send(list));
  const find = (n) => fs.readdirSync(dir, { recursive: true }).map((x) => path.join(dir, x)).find((x) => path.basename(x) === n && fs.statSync(x).isFile());
  await until(() => list.every((s) => s.closed) && find(`${base}.jpg`) && find(`${base} 中.txt`) && find(`${base}.dat`), 'three files there', 20000);
  assert.strictEqual(sha(fs.readFileSync(find(`${base}.jpg`))), sha(big));
  assert.strictEqual(fs.readFileSync(find(`${base} 中.txt`), 'utf8'), 'hi');
  assert.strictEqual(chunks > 0, !fast);
  await until(() => !ph.hub.files.busy, 'nothing left');

  // A wrong hash isn't kept, and a kind of drop this phone didn't ask for is refused.
  const n = ph.got.length;
  const back = [];
  c.server.on('message', (m) => back.push(m));
  link.send({ t: 'file.offer', id: 'bad', name: '../../x.txt', rel: '../../x.txt', size: 2, drop: 'send' });
  await until(() => back.some((m) => m.t === 'file.accept' && m.id === 'bad'), 'accepted');
  link.send({ t: 'file.chunk', id: 'bad', seq: 0, data: Buffer.from('hi').toString('base64') });
  link.send({ t: 'file.end', id: 'bad', sha256: sha('ho') });
  await until(() => back.some((m) => m.t === 'file.done' && m.id === 'bad'), 'answered');
  assert.strictEqual(back.find((m) => m.t === 'file.done' && m.id === 'bad').ok, false);
  assert.strictEqual(ph.got.length, n);
  assert.deepStrictEqual(ph.dropped, ['x.txt']);
  link.send({ t: 'file.offer', id: 'odd', name: 'x', size: 2, drop: 'release' });
  await until(() => back.some((m) => m.t === 'file.refuse' && m.id === 'odd'), 'refused');

  ph.hub.disconnect();
  await until(() => !c.server.current, 'gone');
  c.server.closed = true;
  c.server.https.close();
  console.log(`  files as ${fast ? 'HTTPS requests' : 'file.chunk'}: both ways ok`);
}

// ---- discovery ----

function nearby() {
  const { hub } = phone([]);
  const n = hub.nearby, sent = [];
  n.send = (text, address, port) => sent.push([JSON.parse(text), address, port]);
  const beacon = { t: 'beacon', v: 1, id: 'pc1', name: 'PC', os: 'win', port: 47800, fp: 'AB:'.repeat(31) + 'AB', role: 'host' };
  n.heard(JSON.stringify(beacon), '192.0.2.5', 47801);
  assert.deepStrictEqual(n.list().map((f) => [f.id, f.address, f.fp]), [['pc1', '192.0.2.5', 'ab'.repeat(32)]]);
  for (const m of [{ ...beacon, id: 'ph', os: 'android' }, { ...beacon, id: 'v', v: 2 }, { ...beacon, id: 'g', role: 'guest' }]) n.heard(JSON.stringify(m), '192.0.2.6', 1);
  n.heard('not json', '192.0.2.6', 1);
  assert.strictEqual(n.list().length, 1);
  n.heard(JSON.stringify({ t: 'probe', v: 1, id: 'pc1' }), '192.0.2.5', 5555);
  assert.deepStrictEqual(sent.map(([m, a, p]) => [m.t, m.os, m.hm, m.role, a, p]), [['beacon', 'android', 1, 'guest', '192.0.2.5', 5555]]);
  n.heard(JSON.stringify({ ...beacon, t: 'invite' }), '192.0.2.5', 47801);
  assert.strictEqual(n.list()[0].invited, true);
  for (const [a, b] of [['..', 'file'], ['a/b', 'a_b'], ['', 'file'], ['x\u202egpj.exe', 'xgpj.exe'], ['ok.txt', 'ok.txt']]) assert.strictEqual(cleanName(a), b);
  console.log('  discovery ok');
}

(async () => {
  const [a, b] = [identity('a'), identity('b')];
  nearby();
  // Side by side: each has its own ports and its own phone.
  await Promise.all([...['windows', 'linux', 'mac'].map((app) => session(app, a, b)), files(a, true).then(() => files(a, false))]);
  console.log('harmony-core: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
