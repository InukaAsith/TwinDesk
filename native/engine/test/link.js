// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ link against today's four (Linux and Windows, one device and multi-device): the same made-up computer does the
// same things to both, and what the link said, saved and sent has to be the same.
// WS_MODULE=<folder of ws> node engine/test/link.js <program> [seed] [only this]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const WS = path.resolve(process.env.WS_MODULE || path.join(__dirname, '../out/node_modules/ws'));
process.env.WS_MODULE = WS;
const WebSocket = require(WS);
const [program, seed0 = String(Date.now() % 1e6), only] = process.argv.slice(2);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tdlink-'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const cert = (n) => {
  cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=MacShare', '-keyout', `${base}/${n}.key`, '-out', `${base}/${n}.pem`], { stdio: 'ignore' });
  const c = fs.readFileSync(`${base}/${n}.pem`);
  return { key: fs.readFileSync(`${base}/${n}.key`), cert: c, fp: new crypto.X509Certificate(c).fingerprint256.replace(/:/g, '').toLowerCase() };
};
const MINE = cert('mine'), OTHER = cert('other');
// This computer's own network, for the Mac's: made up as one we're on, with another address of ours.
const LAN = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal);
if (LAN) process.env.IFACES = JSON.stringify({ en0: [{ family: 'IPv4', address: LAN.address.replace(/\d+$/, (n) => (n === '250' ? '249' : '250')), netmask: LAN.netmask, internal: false }] });
const TOKEN = 'a1'.repeat(32);

// A computer to connect to. It says only what the scene tells it, and notes what it hears.
class Host {
  constructor(name, scene, id = MINE) { Object.assign(this, { name, scene, id, socks: [], live: new Set() }); }
  async listen(address = '0.0.0.0', port = 0) {
    this.https = https.createServer({ key: this.id.key, cert: this.id.cert });
    this.https.on('connection', (s) => { this.live.add(s); s.on('close', () => this.live.delete(s)); s.on('error', () => {}); });
    this.wss = new WebSocket.Server({ server: this.https });
    this.wss.on('error', () => {});
    this.wss.on('connection', (ws) => {
      const n = this.socks.push(ws);
      ws.log = []; ws.wakes = []; ws.pings = [];
      ws.on('error', () => {});
      ws.on('message', (d) => {
        const m = JSON.parse(String(d));
        if (m.t === 'ping') { ws.pings.push(Date.now()); if (!this.deaf) ws.send(JSON.stringify({ t: 'pong', ts: m.ts })); return; }
        ws.log.push(m); this.scene.note([`${this.name}${n}`, m]);
        for (const w of ws.wakes.splice(0)) w();
      });
      ws.on('close', (code) => this.scene.note([`${this.name}${n}`, 'closed', code]));
      for (const w of (this.wakes || []).splice(0)) w();
    });
    await new Promise((ok, no) => { this.https.once('error', no); this.https.listen(port, address, ok); });
    this.port = this.https.address().port;
    return this;
  }
  // The next connection, and its next message of a type.
  async sock(ms = 12000) {
    this.at = this.at || 0;
    for (const end = Date.now() + ms; this.socks.length <= this.at;) { if (Date.now() > end) throw new Error(`nobody came to ${this.name}; ${this.scene.told()}`); await Promise.race([sleep(100), new Promise((ok) => (this.wakes = this.wakes || []).push(ok))]); }
    return this.socks[this.at++];
  }
  async got(ws, t, ms = 9000) {
    ws.next = ws.next || {};
    for (const end = Date.now() + ms; Date.now() < end;) {
      const l = ws.log.filter((m) => m.t === t), k = ws.next[t] || 0;
      if (l.length > k) { ws.next[t] = k + 1; return l[k]; }
      await Promise.race([sleep(100), new Promise((ok) => ws.wakes.push(ok))]);
    }
    throw new Error(`no "${t}"; ${this.scene.told()}`);
  }
  async welcome(more = {}, ms) { const ws = await this.sock(ms); ws.hello = await this.got(ws, 'hello'); say(ws, { t: 'welcome', macId: 'HOST', macName: 'Höst', os: 'win', resume: 'r1', ...more }); return ws; }
  close() { this.wss.close(); this.https.close(); for (const s of this.live) s.destroy(); }
}
const say = (ws, m) => ws.send(typeof m === 'string' || Buffer.isBuffer(m) ? m : JSON.stringify(m));

class Scene {
  constructor(kind, sys, mesh, pairing) {
    this.kind = kind; this.sys = sys; this.mesh = mesh; this.win = sys === 'windows'; this.log = []; this.wakes = []; this.err = ''; this.gone = null; this.hosts = [];
    this.pairing = pairing;
  }
  begin(pairing) {
    const a = [this.sys, this.mesh ? 'mesh' : 'one', JSON.stringify(pairing || null)];
    this.p = this.kind === 'js' ? cp.spawn(process.execPath, [path.join(__dirname, 'guest.js'), ...a]) : cp.spawn(program, a);
    this.p.stdin.on('error', () => {});
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('exit', (c, s) => { this.gone = s || c; ok(this.gone); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.note(['link', ...JSON.parse(l)]));
  }
  note(x) { this.log.push(x); for (const w of this.wakes.splice(0)) w(); }
  told() { return `${JSON.stringify(this.log.slice(-6))} ${this.err.slice(-2500)}`; }
  op(op, more) { if (op === 'pair') this.at = this.log.length; this.p.stdin.write(`${JSON.stringify({ op, ...more })}\n`); }
  async until(what, fn, ms = 12000) { // something new in what the link said
    this.at = this.at || 0;
    for (const end = Date.now() + ms; ;) {
      for (let k = this.at; k < this.log.length; k++) if (this.log[k][0] === 'link' && fn(this.log[k])) { this.at = k + 1; return this.log[k]; }
      if (Date.now() > end || this.gone !== null) throw new Error(`never ${what}: ${this.told()}`);
      await Promise.race([sleep(100), new Promise((ok) => this.wakes.push(ok))]);
    }
  }
  state(s, ms) { return this.until(s, (x) => x[1] === 'state' && x[2].state === s, ms); }
  phase(s, ms) { return this.until(s, (x) => x[1] === 'state' && x[3] && x[3].phase === s, ms); }
  event(s, ms) { return this.until(s, (x) => x[1] === 'event' && x[2] === s, ms); }
  async host(name = 'host', id, address, port) { const h = await new Host(name, this, id).listen(address, port); this.hosts.push(h); return h; }
  stored(h, more) { return { macId: 'HOST', macName: 'Höst', address: '127.0.0.1', port: h.port, fp: MINE.fp, token: TOKEN, os: 'win', ...more }; }
  async end() {
    this.p.stdin.end();
    const c = await Promise.race([this.exit, sleep(6000)]);
    if (this.gone === null) this.p.kill('SIGKILL');
    for (const h of this.hosts) h.close();
    assert.strictEqual(c, 0, `it ended with ${c}: ${this.err.slice(-3000)}`);
  }
  // The other ends hear the last of it: until nothing more is said for a moment (a slow computer takes longer to close a socket).
  async still() {
    const quiet = process.platform === 'win32' ? 1200 : 300;
    for (let n = -1, end = Date.now() + 6000; n !== this.log.length && Date.now() < end;) { n = this.log.length; await sleep(quiet); }
  }
  // What was said: by the link in order, by each socket in order; ports by name, random things out.
  plain() {
    const names = new Map(this.hosts.map((h) => [h.port, h.name]));
    const by = {};
    for (const [who, ...x] of this.log) {
      (by[who] = by[who] || []).push(JSON.parse(JSON.stringify(x, (k, v) => (typeof v === 'string' ? (/^[0-9a-f]{32,}$/.test(v) && v !== TOKEN && v !== MINE.fp ? '<hex>' : k === 'code' && /^\d{6}$/.test(v) ? '<code>' : v.replace(/:(\d{4,5})\b/g, (a, p) => (names.has(+p) ? `:${names.get(+p)}` : a))) : k === 'port' && names.has(v) ? names.get(v) : k === 'ts' ? 0 : k === 'lastSeen' && v > 1e12 ? 'now' : v))));
    }
    return by;
  }
}

const SCENES = {
  async pairing(s) {
    const h = await s.host();
    s.begin(); s.op('start');
    s.op('pair', { address: '127.0.0.1', port: h.port, macName: 'Desk', route: '127.0.0.1' });
    const ws = await h.sock(), st = await h.got(ws, 'pair.start');
    const nm = crypto.randomBytes(16).toString('hex');
    say(ws, { t: 'pair.nonce', nonce: nm });
    const { nonce } = await h.got(ws, 'pair.reveal');
    assert.strictEqual(sha(Buffer.from(nonce, 'hex')), st.commit);
    const code = (await s.phase('code'))[3].code;
    assert.strictEqual(code, String(crypto.createHash('sha256').update('macshare-sas-v1').update(Buffer.from(MINE.fp + nonce + nm, 'hex')).digest().readUInt32BE(0) % 1000000).padStart(6, '0'));
    say(ws, { t: 'pair.ok', token: 'too soon', macId: 'x' });
    await sleep(80);
    s.op('confirm'); await h.got(ws, 'pair.confirm');
    say(ws, { t: 'pair.ok', token: TOKEN, macId: 'HOST', macName: s.mesh ? '' : 'Höst', os: 'linux' });
    await h.got(ws, 'hello');
    say(ws, { t: 'clip', before: 'welcome' });
    say(ws, { t: 'welcome', macId: 'HOST', macName: 'Höst 2', os: 'win', resume: 'r', tail: ['100.64.1.1', '100.200.1.1', '100.64.1.1', 5, 'fd7a:115c:a1e0::1', '100.99.1.1'], one: { u: 'u'.repeat(80), p: 'pé'.repeat(70) } });
    await s.event('welcome');
    for (const m of [{ t: 'clip', text: 'héllo 🙂', n: [1, 2.5, { a: null }] }, { t: 'rtc.offer', sdp: 'x' }, { t: 'nothing.known' }, { t: 5 }, 'not json', '[1]', 'null', Buffer.from([1, 2]), { t: 'welcome', macName: 'twice' }, { t: 'clip', last: 1 }]) say(ws, m);
    await s.until('the last clip', (x) => x[1] === 'message' && x[2].last);
    s.op('send', { m: { t: 'clip', text: 'back', ts: 1 } }); await h.got(ws, 'clip');
    ws.close(1001);
    const w2 = await h.welcome();
    await s.event('welcome');
    s.op('disconnect'); await h.got(w2, 'bye'); await s.state('stopped');
    s.op('send', { m: { t: 'clip' } }); s.op('poke');
    await sleep(500);
    s.op('connect', { takeover: true });
    const w3 = await h.sock(); await h.got(w3, 'hello'); say(w3, { t: 'welcome' });
    await s.event('welcome');
    s.op('forget'); await s.state('not_paired');
    await sleep(150);
  },
  async pairingFails(s) {
    const h = await s.host();
    s.begin(s.stored(h, { address: '127.0.0.9', port: 1 }));
    const go = (more) => { s.op('pair', { address: '127.0.0.1', port: h.port, macName: 'Desk', ...more }); return h.sock(); };
    const code = async (more) => { const ws = await go(more); await h.got(ws, 'pair.start'); say(ws, { t: 'pair.nonce', nonce: 'ab'.repeat(16) }); await s.phase('code'); return ws; };
    let ws = await go(); await h.got(ws, 'pair.start'); say(ws, { t: 'pair.nonce', nonce: 'AB'.repeat(16) }); await s.phase('failed');
    ws = await go(); await h.got(ws, 'pair.start'); say(ws, { t: 'pair.nonce', nonce: 'abc'.repeat(11) }); await s.phase('failed');
    ws = await code(); say(ws, { t: 'pair.cancel' }); await s.phase('failed');
    ws = await code(); s.op('cancel'); await h.got(ws, 'pair.cancel'); await sleep(50);
    ws = await code(); s.op('confirm'); await h.got(ws, 'pair.confirm'); say(ws, { t: 'pair.ok', token: '', macId: 'x' }); await s.phase('failed');
    ws = await code(); s.op('confirm'); await h.got(ws, 'pair.confirm'); ws.terminate(); await s.phase('failed');
    for (const e of [{ code: 'pair_refused' }, { code: 'busy' }, { code: 'pair_timeout' }, { code: 'version_mismatch' }, { code: 'version_mismatch', message: 'It speaks protocol v0' }, { code: 'version_mismatch', message: 'speaks v12, not xv3' }, { code: 'version_mismatch', message: 'v1' }, { code: 'strange' }, { code: 7 }, {}]) {
      ws = await go(); await h.got(ws, 'pair.start'); say(ws, { t: 'error', ...e }); await s.phase('failed');
    }
    ws = await go({ macName: '' }); await h.got(ws, 'pair.start'); say(ws, { t: 'error', code: 'pair_refused' }); await s.phase('failed');
    s.op('pair', { address: '127.0.0.1', port: 1 }); await s.phase('failed');
    if (s.sys !== 'mac') { s.op('pair', { address: 'ble:x', id: 'x', macName: 'Phone' }); await s.phase('failed'); }
    s.op('cancel'); await s.until('the end', (x) => x[1] === 'state' && !x[3]);
  },
  async refusals(s) {
    const h = await s.host();
    s.begin(s.stored(h)); s.op('start');
    const long = `In use by ${'🙂é'.repeat(70)}`;
    for (const e of [{ code: 'busy', message: long }, { code: 'version_mismatch' }, { code: 'bad_message' }, {}, { code: 'busy' }]) {
      const ws = await h.sock(); await h.got(ws, 'hello'); say(ws, { t: 'error', ...e }); ws.close(1008); await s.state('reconnecting');
      if (e.code === 'busy') { await sleep(100); s.op('poke'); }
    }
    for (const e of [{ code: 'replaced' }, { code: 'released' }, { code: 'released', message: 'It let go' }, { code: 'asleep', message: 'x' }]) {
      const ws = await h.welcome(); await s.event('welcome'); say(ws, { t: 'error', ...e }); ws.close(1008); await s.event('closed');
      if (e.code === 'asleep' && (s.win || s.sys === 'mac')) continue; // unknown there: it comes again by itself
      await s.state('stopped'); await sleep(60); s.op('connect');
    }
    const ws = await h.sock(); await h.got(ws, 'hello'); say(ws, { t: 'error', code: 'bad_token' }); await s.state('not_paired');
    await sleep(150);
  },
  async someoneElse(s) { // another certificate where the host was, and where a beacon said it is
    const h = await s.host(), x = await s.host('other', OTHER);
    s.begin(s.stored(h)); s.op('seen', { v: { address: '127.0.0.1', port: x.port } }); s.op('start');
    for (let k = 0; k < 2; k++) { const ws = await h.welcome(); await s.event('welcome'); ws.close(1001); await s.event('closed'); }
    s.op('seen', { v: null });
    await h.welcome(); await s.event('welcome');
    s.op('disconnect'); await s.state('stopped'); await sleep(200);
    const y = await s.host('third', OTHER, '127.0.0.8', h.port).catch(() => null);
    if (y) y.close();
    h.close(); await sleep(100);
    const z = new Host('host', s, OTHER); await z.listen('0.0.0.0', h.port); s.hosts.push(z);
    s.op('connect'); await s.state('identity_changed');
    s.op('poke'); await sleep(500);
  },
  async addresses(s) { // it moved; several networks; the chosen one
    const h = await s.host('host', MINE, '127.0.0.2');
    s.begin(s.stored(h, { address: '127.0.0.4' }));
    s.op('seen', { v: { address: '127.0.0.2', port: h.port, routes: [{ address: '127.0.0.5', via: '' }, { address: '127.0.0.6', via: 'VirtualBox' }, { address: '127.0.0.2', via: 'Wi-Fi' }, { address: '127.0.0.7', via: 'Ethernet 2' }] } });
    s.op('start');
    let ws = await h.welcome(); await s.event('welcome');
    s.op('route', { address: '127.0.0.5' }); await sleep(200);
    ws.close(1001); await s.event('closed');
    ws = await h.welcome(); await s.event('welcome');
    s.op('route', { address: 'nonsense' }); s.op('route', { address: '' }); await sleep(100);
    const g = await s.host('second', MINE, '127.0.0.3', h.port).catch(() => null); // the same port on another of its networks
    s.op('seen', { v: { address: '127.0.0.2', port: h.port, routes: [{ address: '127.0.0.2', via: 'Wi-Fi' }, { address: '127.0.0.3', via: '' }] } });
    s.op('route', { address: '127.0.0.3' });
    if (s.win && !s.mesh) { const w = await g.sock(); await g.got(w, 'hello'); say(w, { t: 'welcome', resumed: true }); await s.event('transport'); await sleep(100); w.close(1001); } else { await sleep(300); ws.close(1001); }
    await s.event('closed');
    s.op('seen', { v: null });
    await Promise.race([h.welcome(), g.welcome()]); await s.event('welcome');
    await sleep(100);
  },
  async bluetooth(s) {
    if (s.sys === 'mac') return s.begin(); // the Mac is never the one that dials over it
    const h = await s.host();
    s.begin(s.stored(h, { address: '127.0.0.4', port: 1 })); s.op('ble', { near: true, port: h.port }); s.op('start');
    const b = await h.welcome(); await s.event('welcome');
    s.op('seen', { v: { address: '127.0.0.3', port: h.port } });
    let n = await h.sock(); await h.got(n, 'hello'); say(n, { t: 'error', code: 'bad' }); // it won't: again in 5 s
    n = await h.sock(); await h.got(n, 'hello'); say(n, { t: 'clip', early: 1 }); say(n, 'x'); say(n, { t: 'welcome', resumed: true });
    await s.event('transport'); await s.until('told ip', (x) => x[1] === 'state' && x[2].transport === 'ip'); // with the next ping's answer
    for (const ws of [n, b]) { say(ws, { t: 'clip', from: ws === n ? 'the network' : 'Bluetooth' }); await s.until('it', (x) => x[1] === 'message'); }
    s.op('send', { m: { t: 'clip', a: 1 } }); s.op('send', { m: { t: 'k.mm', a: 2 } }); await h.got(n, 'k.mm');
    if (!(s.mesh && !s.win)) { s.op('bleInput'); s.op('send', { m: { t: 'clip', a: 3 } }); s.op('send', { m: { t: 'k.mm', a: 4 } }); await h.got(b, 'k.mm'); await h.got(n, 'clip'); await h.got(n, 'clip'); }
    s.op('seen', { v: null }); await sleep(100);
    n.terminate(); await s.event('transport'); await s.until('told ble', (x) => x[1] === 'state' && x[2].transport === 'ble'); // with the next ping's answer
    s.op('send', { m: { t: 'clip', a: 5 } }); await h.got(b, 'clip');
    b.terminate(); await s.event('closed');
    s.op('ble', { near: true, port: 0 }); await sleep(1300);
    s.op('ble', { near: false }); await sleep(2200);
  },
  // The Mac moves a session to a better network by itself: the last number of the address says how good.
  async better(s) {
    if (s.sys !== 'mac') return s.begin();
    const h = await s.host('host', MINE, '127.0.0.9'), g = await s.host('second', MINE, '127.0.0.30', h.port), x = await s.host('other', OTHER, '127.0.0.40', h.port), y = await s.host('third', MINE, '127.0.0.50', h.port);
    const at = (...l) => ({ address: `127.0.0.${l[0]}`, port: h.port, addrs: l.map((n) => ({ address: `127.0.0.${n}`, port: h.port })) });
    s.begin(s.stored(h, { address: '127.0.0.9' })); s.op('start');
    const a = await h.welcome({ lan: ['127.0.0.2', '10.0.0.1', '0.0.0.0', 5, '203.0.113.9', 'x'], lanPort: h.port }); await s.event('welcome');
    s.op('seen', { v: at(9, 30), better: true }); // the cable went in
    let b = await g.sock(); assert.strictEqual((await g.got(b, 'hello')).resume, 'r1'); say(b, { t: 'clip', early: 1 }); say(b, 'x'); say(b, { t: 'welcome' }); say(b, { t: 'welcome', resumed: true });
    await s.event('transport'); say(b, { t: 'clip', n: 1 }); await s.until('it', (l) => l[1] === 'message');
    s.op('send', { m: { t: 'clip', a: 1 } }); await g.got(b, 'clip');
    s.op('seen', { v: at(30, 40), better: true }); await x.sock(); await sleep(300); // someone else's
    s.op('seen', { v: at(30, 40, 50), better: true });
    const c = await y.sock(); await y.got(c, 'hello'); say(c, { t: 'error', code: 'bad_message' }); // it won't; again a little later
    const d = await y.sock(); await y.got(d, 'hello'); // says nothing: again later
    const e = await y.sock(); await y.got(e, 'hello'); s.op('busy', { on: true, partner: true }); await sleep(100); say(e, { t: 'welcome', resumed: true }); await sleep(300); // the mouse is on it: not now
    s.op('busy', { on: true });
    b.close(1001); await s.event('closed'); // the best of them
    const f = await y.welcome({ lan: [] }); await s.event('welcome');
    y.close(); await s.event('closed');
    b = await g.welcome(); await s.event('welcome');
    void a; void f;
  },
  // Its own list of addresses, when discovery sees nothing: what the host said (this computer's own network).
  async told(s) {
    if (s.sys !== 'mac' || !LAN) return s.begin();
    const h = await s.host('host', MINE, '0.0.0.0');
    s.begin(s.stored(h)); s.op('start');
    const a = await h.sock(); await h.got(a, 'hello'); say(a, { t: 'welcome', resume: 'r', lan: [LAN.address, LAN.address], lanPort: h.port });
    await s.event('welcome');
    const b = await h.sock(); await h.got(b, 'hello'); say(b, { t: 'welcome', resumed: true }); await s.event('transport');
    b.close(1001); await s.event('closed'); await h.welcome({ lan: 5 }); await s.event('welcome');
  },
  async silence(s) {
    const h = await s.host();
    s.begin(s.stored(h)); s.op('start');
    const ws = await h.sock(); await h.got(ws, 'hello'); await s.state('reconnecting', 6000); // no welcome
    const w = await h.welcome(); await s.event('welcome'); await sleep(1500);
    say(w, { t: 'ping', ts: 5 }); await h.got(w, 'pong');
    h.deaf = true; await s.event('closed', 11000); h.deaf = false;
    s.op('destroy'); await sleep(50);
  },
  async noAnswer(s) { // pairing with something that never goes on
    const h = await s.host();
    s.begin(); s.op('pair', { address: '127.0.0.1', port: h.port, macName: 'Desk' });
    await h.sock(); await s.phase('failed', 17000);
  },
  async quiet(s) {
    const h = await s.host();
    s.begin(s.stored(h)); s.op('busy', { on: false }); s.op('start');
    const ws = await h.welcome(); await s.event('welcome'); say(ws, { t: 'idle', on: true });
    await sleep(6000);
    const few = ws.pings.length; s.note(['pings', s.mesh ? few <= 2 : few >= 4 && few <= 7 || few]);
    assert.strictEqual((await h.got(ws, 'idle', 13000)).on, true);
    await sleep(2300); const n = ws.pings.length; await sleep(2300); assert.strictEqual(ws.pings.length, n, 'quiet');
    s.op('send', { m: { t: 'clip', probe: 1 } }); await sleep(1300); assert.strictEqual(ws.pings.length, n + 1, 'a probe');
    s.op('hold', { key: 'kvm', on: true }); assert.strictEqual((await h.got(ws, 'idle', 1500)).on, false);
    s.op('busy', { on: true }); await sleep(2500); assert(ws.pings.length > n + 2, 'pings again');
  },
  async waiting(s) { // hosting meanwhile, giving way, Tailscale
    const h = await s.host();
    s.begin(s.stored(h)); s.op('blocked', { on: true }); s.op('start'); await sleep(1300); s.op('blocked', { on: false }); s.op('poke');
    const ws = await h.welcome({ tail: ['100.64.9.9'] }); await s.event('welcome');
    s.op('blocked', { on: true }); s.op('yield'); await s.event('closed'); await sleep(200); s.op('yield');
    s.op('blocked', { on: false }); s.op('poke'); const w2 = await h.sock(); await h.got(w2, 'hello'); s.op('yield'); await sleep(200);
    if (!s.mesh) say(w2, { t: 'welcome' }); else await h.welcome();
    await s.event('welcome');
    s.op('disconnect'); await s.state('stopped'); s.op('yield'); s.op('destroy'); s.op('connect'); await sleep(400);
    void ws;
  },
};

// Any order of odd things, with both at once: the next one comes when both have said as much. The seed repeats it.
async function random(both, seed) {
  let x = seed * 2654435761 >>> 0;
  const r = (n) => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; }, any = (l) => l[r(l.length)];
  const hosts = await Promise.all(both.map((s) => s.host())), old = r(4);
  both.forEach((s, k) => { s.begin(old ? s.stored(hosts[k]) : null); s.op('start'); });
  const odd = [undefined, null, 0, 1, -1, 5.5, '', 'x', 'ab'.repeat(16), TOKEN, true, false, [], ['100.64.1.1'], {}, { a: 1 }, 'v9', '🙂'.repeat(100), 'busy', 'mac', 'ios'];
  const types = ['welcome', 'welcome', 'error', 'error', 'pair.nonce', 'pair.ok', 'pair.cancel', 'ping', 'pong', 'idle', 'clip', 'rtc.offer', 'k.mm', 'other'];
  const fields = { welcome: ['macName', 'os', 'resume', 'tail', 'one', 'resumed'], error: ['message'], 'pair.ok': ['token', 'macId', 'macName', 'os'], ping: ['ts'], pong: ['ts'], idle: ['on'], clip: ['text'] };
  const codes = ['busy', 'busy', 'replaced', 'released', 'bad_token', 'version_mismatch', 'pair_refused', 'asleep', 'strange'];
  // Both have said as much, and neither is in the middle of dialling: that ends with a hello, a pair.start or a refusal.
  const dialling = (s, h) => {
    const x = s.log.filter((l) => l[0] === 'link' && l[1] === 'state').pop();
    if (x && x[3] && x[3].phase === 'connecting') return true;
    const w = h.socks[h.socks.length - 1];
    return (x ? x[2].state === 'connecting' : old > 0) && !(w && w.readyState === 1 && w.log.length);
  };
  const settle = async () => {
    const began = Date.now(), same = () => both[0].log.length === both[1].log.length;
    for (;;) {
      const n = both.map((s) => s.log.length);
      await sleep(60);
      const past = Date.now() - began, still = both.every((s, k) => s.log.length === n[k]);
      if (same() && still && (past > 2500 || !both.some((s, k) => dialling(s, hosts[k]))) && (past > 250 || hosts.every((h) => [...h.live].length === h.socks.filter((w) => w.readyState < 3).length))) return true;
      if (past > 6000) return false;
    }
  };
  await sleep(150);
  for (let k = 0; k < 40; k++) {
    if (!await settle()) break; // one said more than the other: shown below
    const ws = hosts.map((h) => h.socks[h.socks.length - 1]), live = ws.every((w) => w && w.readyState === 1);
    const tell = (m) => ws.forEach((w) => say(w, m));
    switch (live ? r(12) : 11) {
      case 0: { const c = any([1000, 1001, 1008]); await Promise.race([sleep(3000), Promise.all(ws.map((w) => new Promise((ok) => { w.on('close', ok); w.close(c); })))]); break; }
      case 1: tell({ t: 'pair.nonce', nonce: any(['ab'.repeat(16), 'cd'.repeat(64), any(odd)]) }); break;
      case 2: tell({ t: 'pair.ok', token: TOKEN, macId: 'HOST', macName: any(['Höst', 'B']) }); break;
      case 3: tell({ t: 'welcome', macName: 'Höst' }); break;
      case 4: case 5: case 6: case 7: { const m = { t: any(types) }; for (const f of fields[m.t] || []) if (r(2)) m[f] = any(odd); if (m.t === 'error') m.code = any(codes); tell(m); break; }
      default: { const [op, more] = any([['pair', { address: '127.0.0.1', macName: any(['', 'Desk']) }], ['pair', { address: '127.0.0.1' }], ['confirm'], ['confirm'], ['confirm'], ['cancel'], ['disconnect'], ['connect'], ['connect', { takeover: true }], ['forget'], ['yield'], ['send', { m: { t: 'clip', n: k } }], ['send', { m: { t: 'k.mm', n: k } }]]); both.forEach((s, i) => s.op(op, op === 'pair' ? { ...more, port: hosts[i].port } : more)); }
    }
  }
  await settle();
  // One that's still dialling is cut off somewhere on its way: how far that connection came is chance.
  const cut = both.some((s, k) => dialling(s, hosts[k])) ? Math.min(...hosts.map((h) => h.socks.length)) : Infinity;
  for (const s of both) { s.op('destroy'); s.op('disconnect'); }
  await sleep(380);
  for (const s of both) s.log = s.log.filter(([who]) => !(/^host\d+$/.test(who) && Number(who.slice(4)) >= cut));
}

// The first place where they differ, in each voice.
function differ(a, b) {
  const out = [];
  for (const w of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = (a[w] || []).map((m) => JSON.stringify(sorted(m))), y = (b[w] || []).map((m) => JSON.stringify(sorted(m)));
    const k = x.findIndex((m, n) => m !== y[n]), at = k < 0 ? (y.length > x.length ? x.length : -1) : k;
    if (at >= 0) out.push(`${w} ${at}: ${at ? `after ${x[at - 1]}` : ''}\n    js  ${x[at]}\n    cpp ${y[at]}\n    js  then ${x[at + 1]}\n    cpp then ${y[at + 1]}`);
  }
  return out.join('\n  ');
}
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

const inTime = (p, ms = 70000) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('it never ended')), ms); })]).finally(() => clearTimeout(t)); };
const T0 = Date.now();
const LONG = ['better', 'pairingFails', 'bluetooth', 'silence', 'refusals', 'quiet'];
module.exports = { inTime, Scene, Host, say, sleep, sorted, differ, base, MINE, OTHER, TOKEN, program, seed0, only };
if (require.main === module) (async () => {
  const jobs = [];
  for (const [sys, mesh] of [['linux', false], ['linux', true], ['windows', false], ['windows', true], ['mac', true]]) {
    for (const n of Object.keys(SCENES)) jobs.push([n, sys, mesh, 0]);
    for (let k = 0; k < 6; k++) jobs.push(['random', sys, mesh, Number(seed0) + k]);
  }
  const todo = jobs.filter((j) => !only || j[0] === only).sort((a, b) => LONG.indexOf(b[0]) - LONG.indexOf(a[0]));
  let bad = 0, done = 0, said = 0;
  const run = async (job, turn = 1) => {
    const [n, sys, mesh, seed] = job;
    const began = Date.now();
    const name = `${n}${seed ? ` ${seed}` : ''} ${sys}${mesh ? ' multi-device' : ''}`;
    try {
      const two = ['js', 'cpp'].map((kind) => new Scene(kind, sys, mesh));
      const all = n === 'random' ? random(two, seed) : null;
      const both = await Promise.all(two.map(async (s) => {
        const { kind } = s;
        let said;
        try { await inTime(all || SCENES[n](s)); await s.still(); said = s.plain(); } catch (e) { throw new Error(`${kind}: ${e.message}`); } finally { if (s.p) await s.end().catch((e) => { s.late = e; }); }
        if (s.late) throw new Error(`${kind}: ${s.late.message}`);
        return said;
      }));
      const d = differ(...both);
      if (d) throw new Error(d);
      if (process.env.TIMES) console.log(`${((Date.now() - began) / 1000).toFixed(1)} s ${name}, began at ${((began - T0) / 1000).toFixed(1)}`);
      done++; said += Object.values(both[0]).reduce((a, l) => a + l.length, 0);
    } catch (e) {
      // Two connections' messages may cross in either program: what's really different is so each time.
      if (turn < 3) { console.log(`     ${name}: again, ${String(e.message).slice(0, 200)}`); return run(job, turn + 1); }
      bad++; if (bad < 6) console.log(`FAIL ${name}: ${String(e.message).slice(0, 3000)}`);
    }
  };
  const wide = Math.max(16, os.cpus().length * 12); // they mostly wait
  await Promise.all(Array.from({ length: wide }, async () => { while (todo.length) await run(todo.shift()); }));
  fs.rmSync(base, { recursive: true, force: true });
  console.log(bad ? `FAIL: ${bad} of ${bad + done} (seed ${seed0})` : `link: ${done} runs the same with both, ${said} things said (seed ${seed0})`);
  process.exit(bad ? 1 : 0);
})();
