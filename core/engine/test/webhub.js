// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's server in C++ (webhub.cpp) against today's (shared/web/webhub.js): each a real server on this computer, one after the
// other with the same port, files and devices, and the same pages, uploads and window at it. What pages, HTTP and the hooks get must be
// the same, and so must the files that are left. Then each goes on from the files of the other, and a script of random steps.
// node test/webhub.js out/webhub-test [random steps] [seed]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), https = require('https'), crypto = require('crypto'), assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const repo = path.join(__dirname, '..', '..', '..');

if (process.argv[2] === 'js') { // ---- today's, as test/webhub.cpp ----
  const Module = require('module'), was = Module._resolveFilename;
  Module._resolveFilename = function (r, ...a) { try { return was.call(this, r, ...a); } catch (e) { return was.call(this, path.join(__dirname, '..', 'out', 'node_modules', r), ...a); } };
  const { EventEmitter } = require('events');
  const { WebHub } = require(path.join(repo, 'shared/web/webhub.js'));
  const [dir, received, webRoot, tdRoot] = process.argv.slice(3);
  const say = (...j) => process.stdout.write(JSON.stringify(j) + '\n');
  let self = {}, cfg = {}, dev = { volume: 0.5 }, playing = { title: 'Song', playing: true }, smb = null, clip = '', extend = true, flick = true, readable = true;
  const capture = Object.assign(new EventEmitter(), { start: (o) => say('cap.start', o), stop: () => say('cap.stop'), remote: (m) => say('cap.remote', m) });
  const state = { cam: { dev: '' }, mic: { dev: '' }, scr: { dev: '' } };
  const camRecv = Object.assign(new EventEmitter(), { state,
    fromPhone(d, m, a) { if (m.t.slice(4) === 'offer') state[m.t.slice(0, 3)].dev = d.id; say('recv', d.name, m, a.camera); },
    stopAll() { for (const k of Object.values(state)) k.dev = ''; say('recv.all'); },
    stopDevice(d) { for (const k of Object.values(state)) if (k.dev === d) k.dev = ''; say('recv.dev', d); },
    _stop(k) { state[k].dev = ''; say('recv.stop', k); }, stop(k) { this._stop(k); }, scrOpts(a) { say('recv.opts', a.scrFull); }, view: () => ({ cam: state.cam.dev }) });
  const media = Object.assign(new EventEmitter(), { state: () => playing, do: (c) => say('media', c) });
  const notifs = Object.assign(new EventEmitter(), { want: (on) => say('want', on) });
  const hub = new WebHub({
    dir, webRoot, tdRoot, self: () => self, getCfg: () => cfg, receivedDir: () => received, touch: true, capture, camRecv, media, notifSource: notifs,
    clipboard: { readText: async () => { if (!readable) throw new Error('no'); return clip; }, writeText: (t) => { clip = t; say('write', t); } },
    onReceived: ([p], d) => say('received', p, d.name), say: (a, b) => say('say', a, b), onImage: (p, d) => say('image', p, d.name),
    devLocal: { can: () => ({ ring: true, lock: false }), state: async () => dev, do: async (m) => { say('do', m); if (m.do === 'lock') throw new Error('It can’t be locked'); } },
    smbInfo: () => smb, flick: () => (flick ? { web: (m, d) => say('flick', m, d) } : null), extendable: () => extend,
  });
  const bus = (name, b, kinds) => { const e = b.emit; b.emit = function (t, ...a) { if (t === 'closed') say(name + '.closed', b.current); else if (kinds.test(t)) say(name, a[0], b.current); return e.call(this, t, ...a); }; };
  bus('remote', hub.remoteBus, /^t:remote\./), bus('input', hub.inBus, /^t:in\./);
  let deckOn = false, heard = false;
  { const e = hub.deckBus.emit; hub.deckBus.emit = function (t, ...a) { if (deckOn && (t === 'closed' || t.startsWith('t:deck.'))) t === 'closed' ? say('deck.closed', this.current) : say('deck', a[0], this.current); return e.call(this, t, ...a); }; }
  const pn = hub.pluginNet;
  pn.message = (m, d) => say('plugin', m, d);
  pn.up = (d) => pn.send(d, { t: 'plugin.ph', k: 'pages', pages: [{ p: 'clock', title: 'Clock', html: 'a b/index.html', files: ['x'] }], scenes: 1 });
  pn.down = (d) => say('plugin.down', d);
  pn.file = (p, d, name) => (name.includes('..') || name === 'none' ? null : { path: received + '/../page/' + name, html: name.endsWith('.html') });
  const on = () => {};
  const ops = {
    self: (x) => { self = x; }, cfg: (x) => { cfg = x; }, start: () => hub.start(), stop: () => hub.stop(), view: () => say('view', hub.view()),
    peers: (x) => say('peers', hub.peers({ socket: { remoteAddress: x } })), allow: (x, y) => hub.setAllow(x, y), newCode: () => hub.newCode(), forget: (x) => hub.forget(x), disconnect: (x) => hub.disconnect(x), rename: (x, y) => hub.rename(x, y),
    stopScreen: (x) => hub.stopScreen(x || null), text: (x, y) => hub.sendText(x, y), files: (x, y, z) => hub.sendFiles(x, y, z ? 'drop' : 'files'), delete: (x, y) => hub.deleteItem(x, y), clear: (x) => hub.clearChat(x),
    copy: (x) => { clip = x; }, readable: (x) => { readable = x; }, notif: (x) => notifs.emit('notif', x), captured: (x) => capture.emit('out', x), status: (x) => capture.emit('status', x), recv: (x, y) => camRecv.emit('out', x, y),
    media: (x) => { playing = x; media.emit('change'); }, smb: (x) => { smb = x; }, flick: (x) => { flick = x; },
    deck: (x) => (deckOn = x, x ? hub.deckBus.on('t:deck.hello', on) : hub.deckBus.removeListener('t:deck.hello', on)),
    apps: () => {
      hub.appsBus.make = () => (say('apps.make'), { shutdown: () => say('apps.shutdown') });
      if (heard) return;
      heard = true;
      {
        const b = hub.appsBus;
        b.on('client', (c) => say('apps.client', c)), b.on('closed', () => say('apps.closed'));
        const e = b.emit;
        b.emit = function (t, ...a) { if (t.startsWith('t:')) say('apps', a[0]); return e.call(this, t, ...a); };
      }
    },
    appsSend: (x) => hub.appsBus.send(x), appsShutdown: () => hub.appsBus.shutdown(), pluginSend: (x, y) => say('sent', pn.send(x, y)), roots: () => {}, sync: () => say('sync'), turn: () => setTimeout(() => say('turn'), 5), // what was put off to the next turn is done
  };
  require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const [op, ...a] = JSON.parse(l); ops[op](...a); }).on('close', () => process.exit(0));
  return;
}

const WS = require(path.join(__dirname, '..', 'out', 'node_modules', 'ws'));
const [program, steps = 250, seed = Date.now() % 1000000] = process.argv.slice(2);
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhub-'));
process.on('exit', () => fs.rmSync(top, { recursive: true, force: true }));
const PORT = 20000 + (process.pid % 9000) * 3, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let phase = '';

// ---- the push service, with a certificate of its own ----
const cert = path.join(top, 'push.pem'), certKey = path.join(top, 'push.key');
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', certKey, '-out', cert], { stdio: 'ignore' });
let pushes = [], pushStatus = 201, vapid = '';
const phone = crypto.createECDH('prime256v1'); phone.generateKeys();
const auth = crypto.randomBytes(16), b64 = (b) => Buffer.from(b).toString('base64url');
function opened(body) { // RFC 8188 and 8291, the browser's side
  const hk = (salt, key, info, n) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, n));
  const salt = body.subarray(0, 16), as = body.subarray(21, 21 + body[20]), box = body.subarray(21 + body[20]);
  const ikm = hk(auth, phone.computeSecret(as), Buffer.concat([Buffer.from('WebPush: info\0'), phone.getPublicKey(), as]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', hk(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), hk(salt, ikm, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(box.subarray(-16));
  const p = Buffer.concat([d.update(box.subarray(0, -16)), d.final()]);
  assert.strictEqual(p[p.length - 1], 2);
  return JSON.parse(p.subarray(0, -1).toString());
}
const pushServer = https.createServer({ key: fs.readFileSync(certKey), cert: fs.readFileSync(cert) }, (req, res) => {
  const l = [];
  req.on('data', (c) => l.push(c)).on('end', () => {
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(req.headers.authorization), pub = Buffer.from(m[4], 'base64url');
    const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
    const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
    assert.ok(crypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')), 'the push’s signature');
    assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
    assert.strictEqual(m[4], vapid);
    const h = req.headers;
    pushes.push([req.method, req.url, h.ttl, h.urgency, h.topic, h['content-type'], h['content-encoding'], claims.aud, claims.sub, opened(Buffer.concat(l))]);
    res.writeHead(pushStatus).end();
  });
});

// ---- one side ----
const files = { web: path.join(repo, 'web'), td: path.join(repo, 'android/app/src/main/assets/web'), shared: path.join(repo, 'shared') };
class Side {
  constructor(name, dir) {
    this.chain = Promise.resolve(), this.name = name, this.dir = dir, this.log = [], this.pages = {}, this.ids = new Map(), this.said = [], this.err = '';
    for (const d of ['web', 'received', 'page/a b', 'mine']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    fs.writeFileSync(path.join(dir, 'page/a b/index.html'), '<!doctype html><HTML><Head lang="x"><title>é</title></head>hi');
    fs.writeFileSync(path.join(dir, 'page/bare.html'), '<p>no head');
    fs.writeFileSync(path.join(dir, 'page/x.mjs'), 'export {}');
    fs.writeFileSync(path.join(dir, 'mine/a é.txt'), 'hello there');
    fs.writeFileSync(path.join(dir, 'mine/film.mp4'), crypto.createHash('sha256').update('x').digest().toString('hex').repeat(50000));
    fs.writeFileSync(path.join(dir, 'mine/empty.bin'), '');
    this.run();
  }
  run() {
    const a = [path.join(this.dir, 'web'), path.join(this.dir, 'received'), files.web, files.td, files.shared];
    this.child = this.name === 'js' ? spawn(process.execPath, [__filename, 'js', ...a], { env: { ...process.env, NODE_EXTRA_CA_CERTS: cert } }) : spawn(program, a);
    let rest = '';
    this.child.stdout.setEncoding('utf8').on('data', (d) => {
      const l = (rest + d).split('\n');
      rest = l.pop();
      for (const x of l) { this.at = Date.now(); const j = JSON.parse(x), w = this.wait && this.wait[0] === j[0] && this.wait; if (w) { this.wait = null; w[1](j[1]); } else this.said.push(j); }
    });
    this.child.stderr.on('data', (d) => { this.err += d; });
    this.child.on('exit', (c) => { if (!this.ending) { console.error(`FAIL ${this.name} ended (${c}) in ${phase}:\n${this.err.slice(-3000)}`); process.exit(1); } });
    this.op('roots', cert), this.op('self', { id: 'ab12cd34-ef', name: 'Désk', os: 'linux', version: '9.9' }), this.op('cfg', { on: true, port: PORT });
  }
  // Commands and each page's messages go in on ways of their own: one waits till the last on another has arrived.
  raw(...a) { this.child.stdin.write(JSON.stringify(a) + '\n'); }
  answer(...a) { return new Promise((ok) => { this.wait = [a[0], ok]; this.raw(...a); }); }
  arrived(p) { return p === 'op' ? this.answer('sync') : p.ws.readyState === 1 && new Promise((ok) => { const done = () => { p.ws.off('pong', done), p.ws.off('close', done), ok(); }; p.ws.on('pong', done), p.ws.on('close', done), p.ws.ping(); }); }
  turn(way, fn) { return (this.chain = this.chain.then(async () => { if (this.last && this.last !== way) await this.arrived(this.last); this.last = way; return fn(); })); }
  op(...a) { this.turn('op', () => this.raw(...a)); }
  ask(...a) { return this.turn('op', () => this.answer(...a)); }
  async end() { await this.chain; this.ending = true; const gone = new Promise((ok) => this.child.once('exit', ok)); this.child.stdin.end(); const c = await gone; if (c !== 0) { console.error(`FAIL ${this.name} ended with ${c}:\n${this.err.slice(-3000)}`); process.exit(1); } }
  // What's never the same, by when it first came: ids, keys; and times.
  same(v) {
    const dir = this.dir;
    const text = (s) => s.replace(/(app\.twindesk\.web\.(ca\.)?)[0-9a-f]{12}/g, '$1<x>').split(dir).join('<dir>').replace(/<dir>[^\s"']*/g, (p) => p.replace(/\\/g, '/')).replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|(?<=\/pp\/)[\w-]{24}|(?<=[?&]t=)[0-9a-f]{40}/g, (m) => { if (!this.ids.has(m)) this.ids.set(m, `<${this.ids.size}>`); return this.ids.get(m); }).replace(/\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d/g, '<date>').replace(/(files|plugin|drop|notifs)-\d{13}/g, '$1-<t>');
    const go = (x, k) => (k === 'saved' || k === 'got' ? `<${k}>` : typeof x === 'string' ? (k === 'fid' || k === 'key' || k === 'token' || k === 'code' || k === 'n' || k === 'vapid' || k === 'qr' || k === 'short' ? `<${k}>` : text(x)) : typeof x === 'number' ? (x > 1.6e12 ? '<t>' : x) : Array.isArray(x) ? x.map((y) => go(y)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([a, b]) => [text(a), go(b, a)])) : x);
    return go(v === undefined ? null : JSON.parse(JSON.stringify(v)));
  }
  async there() { // all it was told has reached it, and what it said to that the pages
    await this.ask('sync');
    await Promise.all(Object.values(this.pages).map((p) => this.arrived(p)));
  }
  async settle(ms = 35) { // nothing more comes
    await this.there(), await this.there();
    for (const end = Date.now() + 4000; Date.now() < end;) { await sleep(15); if (Date.now() - (this.at || 0) > ms) break; }
  }
  async note(what, extra) { // what all of it heard since the last time
    await this.settle();
    const pages = {};
    for (const [k, p] of Object.entries(this.pages)) if (p.got.length) { const l = p.got.splice(0), own = (m) => m.t === 'dev.state'; pages[k] = [...l.filter((m) => !own(m)), ...l.filter(own)]; } // it's asked for, and comes when it comes
    this.log.push(this.same({ what, said: this.said.splice(0), pages, extra, pushes: pushes.splice(0).sort((a, b) => a[9].badge - b[9].badge) }));
  }
  async open(name, o = {}) {
    await this.there();
    return new Promise((ok) => {
      const ws = new WS(`${o.secure ? 'wss' : 'ws'}://127.0.0.1:${PORT + (o.secure ? 0 : 1)}/ws`, { rejectUnauthorized: false, headers: o.headers || {}, perMessageDeflate: false }), p = this.pages[name] = { ws, got: [], nonce: '' };
      ws.on('message', (d) => { this.at = Date.now(); const m = JSON.parse(String(d)); p.got.push(m); if (m.t === 'nonce') { p.nonce = m.n; ok(p); } if (m.token) Object.assign(p, { id: m.id, token: m.token }), vapid = m.pc.vapid; if (m.key) p.key = m.key; });
      ws.on('close', (c) => { this.at = Date.now(); p.got.push(['closed', c]); ok(p); });
      ws.on('error', (e) => { p.got.push(['error', e.message.replace(/\d+$/, '')]); ok(p); });
    });
  }
  say(name, ...l) { const p = this.pages[name]; this.turn(p, () => { for (const m of l) if (p.ws.readyState === 1) p.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); this.at = Date.now(); }); }
  async pair(name, o = {}) {
    await this.open(name, o);
    const v = await this.ask('view');
    this.say(name, { t: 'pair', code: v.code.slice(0, 3) + ' ' + v.code.slice(3), name, os: 'ios', model: 'iPhone 15', ...o.say });
  }
  async hello(name, from, o = {}) {
    const f = this.pages[from], p = await this.open(name, o), hash = crypto.createHash('sha256').update(f.key).digest('hex');
    p.key = f.key, p.id = f.id, p.token = f.token;
    this.say(name, { t: 'hello', id: f.id, proof: crypto.createHmac('sha256', hash).update(p.nonce).digest('hex'), name: o.name });
  }
  async http(p, o = {}) {
    await this.ask('sync');
    return new Promise((ok) => {
      const r = (o.secure ? https : http).request({ host: '127.0.0.1', port: PORT + (o.secure ? 0 : 1), path: p, method: o.method || 'GET', headers: o.headers || {}, rejectUnauthorized: false, agent: false }, (res) => {
        const l = [];
        res.on('data', (c) => l.push(c)).on('close', () => {
          this.at = Date.now();
          const h = { ...res.headers }, b = Buffer.concat(l);
          for (const k of ['date', 'connection', 'keep-alive', 'transfer-encoding', 'content-length', 'last-modified']) delete h[k];
          ok({ status: res.statusCode, h, size: b.length, body: b.length < 3000 ? b.toString('utf8') : crypto.createHash('sha256').update(b).digest('hex'), raw: b });
        });
      });
      r.on('error', () => ok({ broken: true }));
      if (o.cut) { r.write(o.cut); setTimeout(() => r.destroy(), 60); } else r.end(o.body);
    });
  }
  async get(p, o) { const { raw, ...a } = await this.http(p, o); const f = this.same(a); if (typeof f.body === 'string' && /^[[{]/.test(f.body)) { try { f.body = this.same(JSON.parse(a.body)); } catch (_) {} } return f; }
  async view(what) { // the window's
    const v = await this.ask('view');
    assert.match(v.code, /^(\d{6})?$/);
    if (v.links) { assert.strictEqual(new URL(v.links.qr).hash.slice(6, 12), v.code); }
    v.peers = [];
    await this.note(what, v);
  }
  left() { // the files
    const o = {};
    const walk = (d) => { for (const f of fs.readdirSync(d).sort()) { const p = path.join(d, f), s = fs.statSync(p); if (s.isDirectory()) walk(p); else o[path.relative(this.dir, p)] = f.endsWith('.json') && !/vapid|push/.test(f) ? JSON.parse(fs.readFileSync(p, 'utf8')) : /^(web)[\\/]/.test(path.relative(this.dir, p)) && !/drop[\\/]/.test(p) ? (s.mode & 0o777).toString(8) : crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } };
    walk(this.dir);
    const hide = (x) => { if (Array.isArray(x)) x.forEach(hide); else if (x && typeof x === 'object') { if (x.keyHash) x.keyHash = '<hash>'; delete x.saved, delete x.got; Object.values(x).forEach(hide); } };
    hide(o);
    return Object.fromEntries(Object.entries(this.same(o)).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  }
}

// ---- the script ----
async function script(s) {
  s.op('start');
  await sleep(250);
  await s.view('started');
  // HTTP with nothing paired
  const code = (o) => ({ headers: { host: o } });
  const plain = ['/', '/index.html', '/app.js?x=1', '/sw.js', '/icon.png', '/nothing.js', '/../package.json', '/%2e%2e/package.json', '/..%2f..%2fpackage.json', '/%zz', '/a%00b', '/td/viewer.html', '/td/remote.html', '/td/../../x', '/td-bridge.js', '/lang/fr.js', '/shared/deck-model.js', '/shared/deck-catalog.js', '/shared/deck-icons.js',
    '/shared/web/webhub.js', '/deck-lang/fr.js', '/deck-lang/zh-Hans.js', '/deck-lang/xx.js', '/deck-lang/../fr.js', '/deck-lang/FR.js', '/manifest.webmanifest', '/manifest.webmanifest?h=id%3D1%26key%3Da+b', '/api/peers', '/api/clip', '/api/drop', '/api/f/abc', '/api/f/', '/share-target', '/pp/', '/pp/x/y.html', '/api/up', '/vendor', '/lang/', '//index.html', '/web/../index.html', '/api/ping#x'];
  for (const p of plain) await s.note(p, await s.get(p));
  for (const m of ['HEAD', 'POST', 'PUT', 'OPTIONS', 'DELETE']) for (const p of ['/', '/app.js', '/api/up', '/api/clip', '/api/ping', '/share-target', '/none']) await s.note(m + p, await s.get(p, { method: m }));
  for (const h of ['evil.example', 'twindesk.local', 'twindesk-ab12cd.local:1', 'TWINDESK-AB12CD.LOCAL', 'localhost', '10.1.2.3:80', '[::1]:9', '1.2.3.4.5', 'twindesk.local.evil.com', 'localhost:']) await s.note('host ' + h, [await s.get('/api/ping', code(h)), await s.get('/app.css', code(h))]);
  for (const o of ['http://evil.example', 'http://127.0.0.1:' + (PORT + 1), 'https://twindesk-ab12cd.local:47870', 'null', '', 'http://10.1.2.3', 'http://localhost', 'https://a:b@twindesk.local', 'http://twindesk.local.evil.com/x']) {
    await s.note('origin ' + o, await s.get('/api/ping', { headers: { origin: o } }));
    await s.open('o', { headers: { origin: o } });
    if (s.pages.o.ws.readyState === 1) s.pages.o.ws.close();
    await s.note('socket from ' + o);
  }
  const conf = await s.http('/twindesk.mobileconfig'), cer = await s.http('/twindesk.cer', { secure: true }), ca = new crypto.X509Certificate(cer.raw);
  const inside = /<data>([\s\S]*?)<\/data>/.exec(conf.body)[1];
  assert.ok(Buffer.from(inside, 'base64').equals(cer.raw), 'the profile has the certificate');
  const tls = await new Promise((ok) => { const t = require('tls').connect({ host: '127.0.0.1', port: PORT, ca: ca.toString(), servername: 'twindesk-ab12cd.local', rejectUnauthorized: false }, () => { const c = t.getPeerX509Certificate(); ok([t.authorized || String(t.authorizationError), c.subject, c.subjectAltName, c.keyUsage, c.issuer, c.ca, c.verify(ca.publicKey), (t.getPeerCertificate(true).issuerCertificate || {}).fingerprint256 === ca.fingerprint256]); t.destroy(); }); });
  await s.note('certificates', [conf.status, conf.h, conf.body.replace(inside, '').replace(/[0-9A-F]{8}-[0-9A-F-]{27}/gi, '<uuid>'), cer.status, cer.h, ca.subject, ca.ca, tls, Math.round((Date.parse(ca.validTo) - Date.parse(ca.validFrom)) / 864e5), await s.get('/api/ping', { secure: true })]);

  // pairing
  await s.open('a');
  s.say('a', 'nonsense', '[]', '{"t":5}', { t: 'chat', text: 'early' }, { t: 'hello', id: 'x', key: 'y' }, { t: 'pair', code: 'x' }, { t: 'pair', code: '' }, { t: 'pair', code: 5 });
  await s.note('wrong');
  await s.pair('b', { say: { name: '  A very ' + 'long '.repeat(20), os: 'amiga' } });
  await s.note('paired');
  await s.view('one');
  s.op('forget', s.pages.b.id);
  await sleep(330);
  await s.note('forgotten');
  await s.open('g');
  for (let k = 0; k < 7; k++) s.say('g', { t: 'pair', code: '1' });
  await s.note('guessed');
  s.say('g', { t: 'pair', qk: 'x', code: (await s.ask('view')).code });
  await s.note('locked out');
  for (const n of ['a', 'g']) s.pages[n].ws.terminate(); // before their 15 seconds are over
  await s.note('left');
  s.op('newCode');
  await s.pair('phone', { secure: true });
  await s.note('paired again');
  { const v = await s.ask('view'), q = new URLSearchParams(new URL(v.links.qr).hash.slice(1)); await s.open('pad'); s.say('pad', { t: 'pair', code: q.get('pair'), qk: q.get('qk'), name: 'Päd', os: 'ipados' }); }
  await s.note('by its QR code');
  s.op('cfg', { on: true, port: PORT, control: false, camera: false, mic: false, screen: false });
  await s.pair('third', { say: { name: '', os: 'android' } });
  await s.note('with less allowed');
  s.op('cfg', { on: true, port: PORT });
  const id = s.pages.phone.id, pad = s.pages.pad.id, tok = s.pages.phone.token, third = s.pages.third.id;
  for (const w of ['one', 'two']) await s.hello('again ' + w, 'phone', { name: 'Other ' + w }), await s.note('hello ' + w);
  await s.open('bad'); s.say('bad', { t: 'hello', id, proof: 'ab' }, { t: 'hello', id, proof: 'cd' }, { t: 'hello', id, key: s.pages.phone.key }); await s.note('a wrong proof, then as an older page');
  for (const n of ['again one', 'again two', 'bad']) s.pages[n].ws.close();
  await s.note('closed');

  // messages
  const phoneSays = async (what, ...l) => { s.say('phone', ...l); await s.note(what); };
  await phoneSays('ping', { t: 'ping', at: 5, rtt: 12.6 }, { t: 'ping' }, { t: 'ping', at: 'x', rtt: 1e9 }, { t: 'ping', rtt: -4 });
  await phoneSays('dev', { t: 'dev.get' }, { t: 'mount.get' });
  s.op('smb', { on: true, url: 'smb://x' });
  await phoneSays('mount', { t: 'mount.get' }, { t: 'media.do', cmd: 'next' }, { t: 'media.do', cmd: 'explode' });
  s.say('phone', { t: 'dev.do', do: 'volume', level: 0.4 }, { t: 'dev.do', do: 'lock', on: 1 }, { t: 'dev.do', do: 'format' }, { t: 'dev.do', do: 'mute', on: true, level: '3' });
  await sleep(480); await s.note('do');
  await phoneSays('chat', { t: 'chat', text: '  hello\u2003' }, { t: 'chat', text: '   ' }, { t: 'chat', text: 7 }, { t: 'chat', text: 'é'.repeat(20005) }, { t: 'rename', name: ' New ' }, { t: 'rename', name: '' });
  s.op('text', id, ' from here \n'), s.op('text', id, ' '), s.op('text', 'nobody', 'x');
  s.op('files', id, [s.dir + '/mine/a é.txt', s.dir + '/mine', s.dir + '/none'], false), s.op('files', id, [s.dir + '/mine/film.mp4', s.dir + '/mine/empty.bin'], true);
  await s.settle(80); await s.note('sent');
  const items = (await s.ask('view')).devices.find((d) => d.id === id).chat, fid = (n) => items.find((x) => x.file && x.file.name === n).file.fid;
  // How it goes is time's, and today's now and then doesn't hear that a small one has arrived: this one always must.
  let arrived = 0;
  const quiet = async () => { await s.settle(60); for (const p of Object.values(s.pages)) p.got = p.got.filter((m) => { if (m.saved && p === s.pages.phone) arrived++; return m.t !== 'chat.state'; }); };
  for (const n of ['a é.txt', 'film.mp4', 'empty.bin']) for (const o of [{}, { method: 'HEAD' }, { headers: { range: 'bytes=2-5' } }, { headers: { range: 'bytes=-4' } }, { headers: { range: 'bytes=3-' } }, { headers: { range: 'bytes=99999999-' } }, { headers: { range: 'bytes=5-2' } }, { headers: { range: 'bytes=0-1,3-4' } }, { headers: { range: 'bytes=-' } }, { headers: { range: 'bytes=0-999999999999' }, method: 'HEAD' }]) {
    const a = await s.get(`/api/f/${fid(n)}?t=${tok}${o.headers ? '&view=1' : ''}`, o);
    await quiet();

    await s.note(`download ${n} ${JSON.stringify(o)}`, a);
  }
  const three = [(await s.get(`/api/f/${fid('a é.txt')}?t=${s.pages.pad.token}`)).body, await s.get(`/api/f/${fid('a é.txt')}?t=${tok}x`), await s.get(`/api/f/${fid('a é.txt')}?view=1`, { headers: { 'x-twindesk-token': tok }, secure: true })];
  await quiet();
  await s.note('downloads', three);
  assert.ok(s.name === 'js' ? arrived <= 3 : arrived === 3, `${arrived} of 3 downloads arrived`);

  // uploads
  const up = async (what, q, o = {}) => { const a = await s.get(`/api/up?t=${tok}&${q}`, { method: 'POST', body: 'some text', ...o }); await s.settle(70); await s.note('up ' + what, a); };
  await up('a file', 'name=b.txt'), await up('the same name', 'name=b.txt'), await up('and again', 'name=b.txt&to=drop', { secure: true });
  for (const n of ['a%2Fb.txt', '..%2F..%2Fx', 'CON.txt', 'com1', 'photo+1.JPG', 'x%20y.png', '.hidden', '%E2%82%AC.pdf', 'a%5Cb%3A*%3F.txt', '..', '', 'é'.repeat(200) + '.tar.gz', '%F0%9F%98%80.heic', 'end.', 'name%zz%41', 'a%0Ab.txt']) await up(n.slice(0, 30), 'name=' + (n.startsWith('é') ? encodeURIComponent(n) : n));
  await up('no name, a photo', '', { headers: { 'content-type': 'image/HEIC; x=1' } }), await up('no ending', 'name=clip&to=drop', { headers: { 'content-type': 'video/mp4' } }), await up('empty', 'name=zero', { body: '' });
  const big = crypto.createHash('sha512').update('big').digest('hex').repeat(90000);
  await up('big', 'name=big.bin', { body: big });
  await Promise.all([0, 1, 2, 3].map((k) => s.get(`/api/up?t=${tok}&name=same.bin`, { method: 'POST', body: big.slice(k) }))), await s.settle(100);
  if (s.name !== 'js') assert.deepStrictEqual(fs.readdirSync(s.dir + '/received').filter((f) => /^same/.test(f)).map((f) => fs.statSync(s.dir + '/received/' + f).size).sort(), [0, 1, 2, 3].map((k) => big.length - k).sort());
  for (const f of fs.readdirSync(s.dir + '/received')) if (/^same/.test(f)) fs.rmSync(s.dir + '/received/' + f);
  { const v = (await s.ask('view')).devices.find((d) => d.id === id); for (const x of v.chat) if (x.file && /^same/.test(x.file.name)) s.op('delete', id, x.id); await s.settle(); for (const p of Object.values(s.pages)) p.got = []; s.said = []; }
  await s.http(`/api/up?t=${tok}&name=half.bin`, { method: 'POST', cut: big, headers: { 'content-length': big.length * 2 } }); await sleep(150);
  await s.note('cut off', fs.readdirSync(s.dir + '/received').filter((f) => /half/.test(f)));
  s.op('allow', id, { folder: s.dir + '/new folder/in' }), await up('its own folder', 'name=c.txt');
  s.op('allow', id, { folder: s.dir + '/mine/a é.txt' }); { const a = await s.http(`/api/up?t=${tok}&name=c.txt`, { method: 'POST', body: 'x' }); await s.note('no such folder', a.status); }
  s.op('allow', id, { files: false, folder: '' }), await up('off', 'name=c.txt'), s.op('allow', id, { files: true, clipIn: false }), await up('no pictures', 'name=c.png'), s.op('allow', id, { clipIn: true });
  await s.note('allowed again');

  // Shortcuts
  const short = async (p, o) => s.note(`short ${p} ${JSON.stringify(o).slice(0, 60)}`, await s.get(`/api/${p}?t=${tok}`, o));
  s.op('copy', 'on the clipboard é');
  await sleep(800); await s.note('copied here');
  for (const o of [{}, { method: 'HEAD' }, { method: 'POST', body: 'ünd' }, { method: 'POST', body: ' \n' }, { method: 'PUT' }]) await short('clip', o), await short('drop', o);
  { const a = await s.http(`/api/drop?t=${tok}`, { method: 'POST', body: 'x'.repeat((1 << 20) + 9) }); await s.note('too much', a.broken); }
  s.op('allow', id, { clipOut: false, clipIn: false }), await short('clip', {}), await short('clip', { method: 'POST', body: 'x' }), await phoneSays('clip off', { t: 'clip.set', text: 'no' });
  s.op('allow', id, { clipOut: true, clipIn: true }), await phoneSays('clip on', { t: 'clip.set', text: 'yes' }, { t: 'clip.set', text: '' }, { t: 'clip.set', text: 'zwei' });
  s.op('readable', false), await short('clip', {}), s.op('readable', true);

  // alerts and push
  await phoneSays('away', { t: 'vis', hidden: true }, { t: 'alerts', alerts: { notifs: true, preview: false, x: 1, badge: 5 } });
  s.op('text', id, 'you’re away'); await s.note('told');
  s.op('copy', 'one'); while (!s.pages.phone.got.some((m) => m.t === 'clip')) await sleep(10); s.op('copy', 'two  and\n more'); await sleep(2100); await s.note('copies');
  await phoneSays('back', { t: 'vis', hidden: false });
  const sub = { endpoint: `https://localhost:${pushServer.address().port}/p/1`, keys: { p256dh: b64(phone.getPublicKey()), auth: b64(auth) } };
  await phoneSays('push', { t: 'push.sub', sub: { ...sub, endpoint: 'http://x' } }, { t: 'push.sub', sub }, { t: 'push.sub', sub, alerts: { clip: true } }, { t: 'vis', hidden: true });
  const pushed = async (what, ms = 150) => { await sleep(ms); await s.note(what); };
  s.say('phone', { t: 'push.test' }); await pushed('a test');
  s.op('text', id, 'näws '.repeat(200)); await pushed('news');
  s.op('files', id, [s.dir + '/mine/a é.txt'], false); await pushed('a file');
  pushStatus = 500, s.op('text', id, 'broken'); await pushed('not taken'), s.say('phone', { t: 'push.test' }), await pushed('a test that fails');
  pushStatus = 410, s.op('text', id, 'gone'); await pushed('gone'), pushStatus = 201;
  await phoneSays('again', { t: 'push.sub', sub, alerts: { preview: false, notifs: true } }, { t: 'notifs', on: true });
  const notif = (n) => ({ id: 'n' + n, app: 'org.x', appName: 'Äpp', title: 'T', subtitle: 'S', body: 'B' + n, at: 1700000000000 + n, icon: 'data:image/png;base64,AA' });
  s.op('notif', notif(1)), s.op('notif', { ...notif(2), app: 'y', appName: '', icon: 'http://x' }), s.op('notif', { ...notif(1), body: 'other' }), s.op('notif', {}); await pushed('notifications');
  s.op('allow', id, { muted: ['org.x', 5] }), s.op('notif', notif(4)); await pushed('muted');
  await phoneSays('notifs off', { t: 'notifs', on: false }, { t: 'seen' }), s.op('notif', notif(5)); await pushed('none');
  s.pages.phone.ws.close(); await s.note('closed it');
  s.op('copy', 'while closed'); await sleep(2100); await s.note('copied while closed');
  s.op('text', id, 'while closed'); await pushed('text while closed');
  await s.hello('phone', 'phone', { secure: true }); s.pages.phone.id = id; await s.note('back again');
  await phoneSays('push off', { t: 'push.off' }, { t: 'vis', hidden: false });

  // the screen and the others
  await phoneSays('screen', { t: 'screen.start', w: 100, h: 200, audio: true, maxH: 5000, fps: 5, mbps: 99 }, { t: 'in.move', x: 1 }, { t: 'rtc.answer', sdp: 'x' }, { t: 'rtc.ice', candidate: 'candidate:1 1 udp 1 1.2.3.4 5' });
  s.op('status', 'live'), s.op('captured', { t: 'rtc.offer', sdp: 'a\r\na=candidate:1 1 udp 1 1.2.3.4 5\r\nb' }), s.op('captured', { t: 'rtc.ice', candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 5' } }); await s.note('streams');
  await s.view('watching');
  s.say('pad', { t: 'screen.start', mode: 'extend', video: true, maxH: 100 }, { t: 'in.key', k: 1 }); await s.note('another watches');
  s.say('third', { t: 'screen.start' }, { t: 'screen.start', video: false, audio: true }, { t: 'cam.offer' }, { t: 'mic.offer' }, { t: 'scr.offer', sdp: 'x' }, { t: 'scr.ice' }, { t: 'remote.hello' }, { t: 'remote.move' }, { t: 'deck.hello' }); await s.note('what the third may');
  s.op('allow', pad, { screen: false }), await s.note('no screen'), s.op('allow', pad, { screen: true, maxH: 720, fps: 30, mbps: '8', display: 12, scrFps: 60, scrMaxH: 7, bogus: 1, folder: 5 }), s.say('pad', { t: 'screen.start', video: true, maxH: 1080 }), await s.note('its limits');
  s.op('allow', third, { sound: false }), s.say('third', { t: 'screen.start', video: false }), await s.note('no sound'), s.op('stopScreen', id), await s.note('not theirs'), s.op('stopScreen', ''), await s.note('stopped');
  await phoneSays('camera', { t: 'cam.offer', sdp: 'x' }, { t: 'cam.ice', candidate: 'y' }, { t: 'cam.bogus' }, { t: 'mic.offer' }, { t: 'scr.offer' }, { t: 'xxx.offer' }), s.op('recv', id, { t: 'cam.answer', sdp: 'z' }), s.op('allow', id, { scrFull: true }), s.op('allow', id, { camera: false }), await s.note('camera off');
  await phoneSays('remote', { t: 'remote.hello' }, { t: 'remote.move', dx: 4 }), s.say('pad', { t: 'remote.move', dx: 1 }), await s.note('another’s remote'), s.op('allow', pad, { control: false }), await s.note('no control'), s.op('allow', pad, { control: true });
  await phoneSays('no deck', { t: 'deck.hello' }, { t: 'deck.press', i: 1 }), s.op('deck', true), await s.note('deck on'), await phoneSays('deck', { t: 'deck.press', i: 1 }, { t: 'deck.hello' }, { t: 'deck.press', i: 2 }), s.say('pad', { t: 'deck.press' }, { t: 'deck.hello' }), await s.note('deck there'), s.op('deck', false), await s.note('deck off');
  await phoneSays('no apps', { t: 'papps.list' }, { t: 'papp.launch', id: 1 }), s.op('apps'), await phoneSays('apps', { t: 'papp.focus', wid: 1 }, { t: 'papps.list' }, { t: 'papp.launch', id: 'x' }, { t: 'in.move', wid: 0 }, { t: 'papp.evil' }, { t: 'rtc2.ice', candidate: 'z' }, { t: 'papps.other' }), s.op('appsSend', { t: 'papps.result', apps: [1] });
  s.say('pad', { t: 'papp.size', wid: 1 }, { t: 'papps.list' }), await s.note('another’s apps'), s.op('allow', pad, { apps: false }), await s.note('apps off'), await phoneSays('apps left', { t: 'papps.list' }, { t: 'papp.leave' }), s.op('appsShutdown'), await s.note('apps down');
  await phoneSays('flick', { t: 'flick', do: 'x' }), s.op('flick', false), await phoneSays('no flick', { t: 'flick', do: 'x' }), s.op('flick', true), s.op('media', { title: 'Other', playing: false }), await s.note('media');

  // plugins
  await phoneSays('plugin', { t: 'plugin.ph', k: 'call', x: 1 }), s.op('pluginSend', id, { t: 'plugin.ph', k: 'ask', title: 'Q', text: 'sure?' }), s.op('pluginSend', 'none', { t: 'plugin.ph', k: 'x' }), await s.note('sent to a plugin');
  await s.hello('p2', 'phone'); await s.settle();
  const url = s.pages.p2.got.find((m) => m.k === 'pages').pages[0].url, base = url.slice(0, 29);
  await s.note('its page', [await s.get(url), await s.get(url, { method: 'HEAD', secure: true }), await s.get(base + 'bare.html'), await s.get(base + 'x.mjs'), await s.get(base + '@bridge.js'), await s.get(base + 'none'), await s.get(base + 'missing.css'), await s.get(base), await s.get(url, code('ev il')), await s.get(url, code('localhost:80'))]);

  // the window's
  s.op('rename', id, '  Mine '), s.op('rename', id, 5), s.op('allow', 'none', { x: 1 }), s.op('allow', id, null);
  await s.view('later');
  const chat = (await s.ask('view')).devices.find((d) => d.id === id).chat;
  s.op('delete', id, chat.find((x) => x.file && x.kind === 'drop' && x.from === 'phone').id), s.op('delete', id, 'none'), await phoneSays('deleted', { t: 'chat.del', id: chat[chat.length - 1].id }, { t: 'chat.del' });
  s.op('clear', id), await s.settle(80), await s.note('cleared');
  s.op('disconnect', pad), await sleep(260), await s.note('disconnected');
  s.say('third', { t: 'forget' }), await sleep(360), await s.note('forgot itself');
  await s.view('at the end');
  s.op('peers', '127.0.0.1');
}

// ---- random steps, the same on both ----
function rnd(n) { let x = Number(n) + 1; const f = () => { x = (x * 16807) % 2147483647; return x / 2147483647; }; for (let k = 0; k < 5; k++) f(); return f; }
async function random(s, r) {
  const pick = (l) => l[Math.floor(r() * l.length)], names = ['phone', 'pad'], text = () => pick(['hi', ' é ', 'x'.repeat(300), 'line\nline', '😀😀', '']), bool = () => r() < 0.5;
  const id = (n) => s.pages[n].id;
  const kinds = ['screen.start', 'screen.stop', 'in.move', 'rtc.ice', 'rtc.answer', 'cam.offer', 'cam.stop', 'mic.offer', 'scr.offer', 'scr.ice', 'remote.hello', 'remote.move', 'deck.hello', 'deck.press', 'papps.list', 'papp.launch', 'papp.focus', 'papp.leave', 'in.key', 'chat', 'clip.set', 'vis', 'seen', 'notifs', 'alerts', 'flick', 'plugin.ph', 'rename', 'mount.get', 'media.do', 'push.off', 'ping'];
  for (let k = 0; k < Number(steps); k++) {
    phase = `random step ${k}`;
    const n = pick(names), did = [n], q = r();
    for (let c = 1 + Math.floor(r() * 3); c--;) {
      if (q < 0.55) {
        const m = { t: pick(kinds), text: text(), hidden: r() < 0.3, on: bool(), video: pick([true, false, undefined]), audio: bool(), mode: pick(['extend', 'mirror']), maxH: pick([0, 500, 4000, 'x']), fps: pick([0, 24, 90]), name: pick(['Ann', '', 'Bö ']), wid: pick([undefined, 1, null]), candidate: pick([undefined, 'candidate:1 1 udp 1 9.9.9.9 5']), cmd: 'play', alerts: { clip: false, drop: bool(), preview: bool(), badge: bool(), notifs: bool(), files: bool() } };
        if (m.t !== 'ping') did.push(m), s.say(n, m);
      } else if (q < 0.75) { const a = {}; for (const w of ['screen', 'sound', 'control', 'apps', 'clipOut', 'clipIn', 'notifs', 'files', 'camera', 'mic', 'share', 'extend', 'scrFull']) if (r() < 0.25) a[w] = r() < 0.7; for (const w of ['maxH', 'fps', 'mbps']) if (r() < 0.2) a[w] = pick([0, 30, 720, 12, 13]); did.push(a), s.op('allow', id(n), a); }
      else if (q < 0.9) { const o = pick([['text', id(n), text()], ['stopScreen', pick(['', id(n)])], ['status', pick(['live', 'off'])], ['captured', { t: 'rtc.ice', candidate: 'x' }], ['deck', bool()], ['apps'], ['appsSend', { t: 'papp.windows' }], ['notif', { id: pick(['1', '2']), app: pick(['a', 'b']), title: text(), body: text(), at: 5 }], ['rename', id(n), text()], ['recv', id(n), { t: 'cam.answer' }], ['flick', bool()], ['clear', id(n)], ['newCode'], ['media', { title: text() }], ['appsShutdown']]);
        if (o[0] === 'deck') { if (s.deckOn === o[1]) continue; s.deckOn = o[1]; } did.push(o), s.op(...o); if (o[0] === 'deck') await s.ask('turn'), await s.there(); } // the pages hear of it a turn later: what's asked next may come with it or after it
      else if (q < 0.96) { did.push('page again'); s.pages[n].ws.close(); await s.settle(); await s.hello(n, n, { secure: bool() }); s.pages[n].id = id(n) || s.pages[n].id; await s.settle(); }
      else { const p = pick(['clip', 'drop']), m = pick(['GET', 'POST']); did.push([p, m]), did.push(await s.get(`/api/${p}?t=${s.tokens[n]}`, { method: m, body: m === 'POST' ? text() : undefined })); }
    }
    await s.note(`random step ${k}: ${JSON.stringify(s.same(did)).slice(0, 900)}`);
  }
}

function compare(a, b, what) {
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    try { assert.deepStrictEqual(b[k], a[k]); } catch (e) {
      console.error(`FAIL ${what}, seed ${seed}, at ${k}: ${(a[k] || b[k]).what}\n${e.message.slice(0, process.env.ALL ? 20000 : 2500)}`);
      if (!process.env.ALL) process.exit(1);
      process.exitCode = 1;
    }
  }
}

(async () => {
  await new Promise((ok) => pushServer.listen(0, '127.0.0.1', ok));
  const limit = setTimeout(() => { console.error('FAIL it hangs in ' + phase); process.exit(1); }, 280000);
  const dirs = {};
  const sides = [], t = {};
  for (const n of ['js', 'c++']) {
    const s = new Side(n, dirs[n] = path.join(top, n)), from = Date.now();
    sides.push(s);
    const note = s.note.bind(s);
    s.note = (w, x) => { phase = `${n}: ${w}`; if (process.env.TIMES) console.error(Date.now() - from, phase.slice(0, 90)); return note(w, x); };
    await script(s);
    s.tokens = {};
    if (s.pages.pad.ws.readyState !== 1) { await s.hello('pad', 'pad', {}); await s.settle(); }
    await s.hello('phone', 'phone'); await s.settle();
    for (const k of ['phone', 'pad']) { const w = s.pages[k].got.find((m) => m.token); s.tokens[k] = w.token, s.pages[k].id = w.id; }
    for (const [k, p] of Object.entries(s.pages)) if (k !== 'phone' && k !== 'pad') p.ws.terminate();
    s.op('copy', ''); await s.note('before the random ones');
    await random(s, rnd(seed));
    s.op('stop'); await sleep(200); await s.note('stopped', await s.http('/api/ping'));
    await s.end();
    { const l = s.log[s.log.length - 1]; l.said.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)); } // which device goes first is anyone's
    s.log.push({ what: 'the files', left: s.left() });
    t[n] = Date.now() - from;
  }
  compare(sides[0].log, sides[1].log, 'the script');
  // each goes on from the other's files
  const next = [];
  for (const [n, d] of [['js', 'c++'], ['c++', 'js'], ['js', 'js']]) {
    phase = `${n} with the files of ${d}`;
    const from = dirs[d], to = path.join(top, `${n} from ${d}`), old = sides[d === 'js' ? 0 : 1];
    fs.cpSync(from, to, { recursive: true });
    const before = new crypto.X509Certificate((await (async () => { const s = new Side(n, to); s.ids = new Map(old.ids); s.s = s; s.op('start'); await sleep(300); s.pages.phone = { ...old.pages.phone, got: [] }; await s.hello('phone', 'phone', { secure: true }); await s.note('hello'); s.cer = await s.http('/twindesk.cer'); await s.end(); next.push(s); return s.cer; })()).raw);
    next[next.length - 1].fp = before.fingerprint256, next[next.length - 1].from = d;
  }
  assert.strictEqual(next[0].log[0].pages.phone.find((m) => m.t === 'welcome').t, 'welcome');
  assert.strictEqual(next[1].fp, next[2].fp, 'the same authority goes on');
  compare(next[2].log, next[1].log, 'with today’s files');
  clearTimeout(limit);
  if (!process.exitCode) console.log(`webhub: ${sides[0].log.length} steps the same, ${steps} of them random (seed ${seed}); ${t.js} and ${t['c++']} ms`);
  process.exit();
})().catch((e) => { console.error(`FAIL in ${phase}:`, e); process.exit(1); });
