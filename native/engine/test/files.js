// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files over HTTPS, as one stream and in ranges, C++ against today's: every scene is played by all four pairs of host
// and guest (mover.cpp, mover.js), and all have to say the same as today's two do. A relay between them holds a
// connection up or cuts it; raw requests and hosts that answer nonsense come at both.
// node engine/test/files.js <program> [only this; or waits, moves0, moves1, moves2: a part each] [seed]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const tls = require('tls');
const [program, only, seed = Date.now() % 1000000] = process.argv.slice(2);
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tdfiles-'));
const MB = 1 << 20;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=MacShare', '-keyout', `${base}/key.pem`, '-out', `${base}/cert.pem`], { stdio: 'ignore' });
const ID = { key: fs.readFileSync(`${base}/key.pem`), cert: fs.readFileSync(`${base}/cert.pem`) };
const FP = new crypto.X509Certificate(ID.cert).fingerprint256.replace(/:/g, '').toLowerCase();
const TOKEN = 'a1'.repeat(16);

const made = new Map();
function file(size) {
  if (!made.has(size)) {
    const p = `${base}/f${size}`;
    fs.writeFileSync(p, crypto.randomBytes(size));
    made.set(size, p);
  }
  return made.get(size);
}

const all = new Set();
process.on('exit', () => { for (const p of all) p.kill('SIGKILL'); fs.rmSync(base, { recursive: true, force: true }); });

// ---- one computer ----

class Peer {
  constructor(kind, args) {
    Object.assign(this, { kind, events: [], waits: [], err: '' });
    this.p = kind === 'js' ? cp.spawn(process.execPath, [path.join(__dirname, 'mover.js'), base, ...args]) : cp.spawn(program, [base, ...args], { env: { ...process.env, ASAN_OPTIONS: `${process.env.ASAN_OPTIONS || ''}:allocator_may_return_null=0` } });
    all.add(this.p);
    this.p.stderr.on('data', (b) => { this.err = (this.err + b).slice(-20000); });
    this.p.stdin.on('error', () => {});
    this.p.on('exit', (code, sig) => { this.code = sig || code; all.delete(this.p); this.look(); });
    let rest = '';
    this.p.stdout.setEncoding('utf8').on('data', (b) => {
      const l = (rest + b).split('\n');
      rest = l.pop();
      for (const x of l) this.heard(JSON.parse(x));
    });
  }

  heard(e) {
    this.events.push(e);
    if (this.onEvent) this.onEvent(e);
    this.look();
  }

  look() { for (const w of this.waits.slice()) w(); }

  do(op, more = {}) { this.p.stdin.write(`${JSON.stringify({ op, ...more })}\n`); }

  // The first thing said from `from` on that fits.
  until(fits, what, from = 0, ms = 90000) {
    return new Promise((ok, no) => {
      const over = (fn, v) => { clearTimeout(t); this.waits.splice(this.waits.indexOf(look), 1); fn(v); };
      const look = () => {
        const e = this.events.slice(from).find(fits);
        if (e) over(ok, e);
        else if (this.code !== undefined) over(no, new Error(`${this.kind} ended (${this.code}): ${this.err}`));
      };
      const t = setTimeout(() => over(no, new Error(`${this.kind}: waited for ${what}; it said ${JSON.stringify(this.events.slice(-8)).slice(0, 1500)}\n${this.err}`)), ms);
      this.waits.push(look);
      look();
    });
  }

  async ask(op, more = {}, word = op, ms) {
    const from = this.events.length;
    this.do(op, more);
    return (await this.until((e) => e[0] === word && (word !== 'accepted' || e[1] === more.id), word, from, ms)).slice(1);
  }

  async close() {
    if (this.code !== undefined) throw new Error(`${this.kind} ended (${this.code}): ${this.err}`);
    this.p.stdin.end();
    for (let k = 0; k < 1000 && this.code === undefined; k++) await sleep(10);
    if (this.code !== 0) throw new Error(`${this.kind} ended with ${this.code}: ${this.err}`);
  }
}

// What goes through it can be held up or cut after so many bytes. (The system itself takes up to 10 MB of a connection
// that's held up: what has to stop in the middle is 15 MB on each.)
class Relay {
  constructor(port) {
    this.socks = new Set();
    this.left = Infinity;
    this.server = net.createServer((a) => {
      const b = net.connect(port(), '127.0.0.1');
      for (const [x, y] of [[a, b], [b, a]]) {
        this.socks.add(x);
        x.on('data', (d) => {
          this.left -= d.length;
          if (this.left < 0 && this.cut) return this.drop();
          if (this.left < 0) { this.held = true; return x.pause(); }
          if (!y.write(d)) { x.pause(); y.once('drain', () => x.resume()); }
        });
        x.on('error', () => {});
        x.on('close', () => { this.socks.delete(x); y.destroy(); });
      }
    });
  }

  listen() { return new Promise((ok) => this.server.listen(0, '127.0.0.1', () => { this.port = this.server.address().port; ok(); })); }
  drop() { this.cut = false; this.left = Infinity; for (const s of this.socks) s.destroy(); }
  after(bytes, cut) { this.left = bytes; this.cut = cut; this.held = false; }
  free() { this.left = Infinity; this.cut = false; for (const s of this.socks) s.resume(); }
  close() { this.server.close(); this.drop(); }
}

const net1 = /socket hang up|socket disconnected before secure|ECONNRESET|EPIPE|the transfer stopped|aborted|write after end|^stalled$/;
const same = (m) => (typeof m === 'string' ? (net1.test(m) ? '<cut>' : m.replace(/'\/.*'/, '<path>').replace(/127\.0\.0\.1:\d+/, '<there>').replace(/^(getaddrinfo ENOTFOUND ble:x|EINVAL)$/, '<nowhere>')) : m);

// ---- a host and a guest ----

class Pair {
  constructor(kinds, how) {
    Object.assign(this, { kinds, how, n: 0 });
    this.host = new Peer(kinds[0], how.fx2 === false ? ['no'] : []);
    this.guest = new Peer(kinds[1], how.fx2 === false ? ['no'] : []);
    for (const [a, b] of [[this.host, this.guest], [this.guest, this.host]]) {
      a.onEvent = (e) => {
        if (e[0] === 'send' && !(this.lose && this.lose(e[1]))) b.do('message', { m: e[1] });
        if (e[0] === 'sent') b.do('message', { m: this.tamper ? this.tamper(e[3]) : e[3] });
      };
    }
  }

  async open() {
    [this.hp] = (await this.host.until((e) => e[0] === 'port', 'port')).slice(1);
    await this.guest.until((e) => e[0] === 'port', 'port');
    const { how } = this;
    this.relay = new Relay(() => this.hp);
    this.relay2 = new Relay(() => this.p2);
    await Promise.all([this.relay.listen(), this.relay2.listen()]);
    if (how.plain) for (const p of [this.host, this.guest]) p.do('plain', { on: true });
    await this.session();
  }

  async session(more = {}) {
    const { how, host, guest } = this;
    const fx2 = how.fx2 !== false;
    const s = { host: true, token: TOKEN, transport: 'ip', address: '127.0.0.1', fx2, ...(more.host || {}) };
    await host.ask('session', { s });
    [this.p2, this.pp2] = await host.ask('ready');
    await guest.ask('ready');
    let plain = null;
    if (how.plain) {
      let token;
      for (let k = 0; k < 200 && !plain; k++) { [plain, token] = await host.ask('offer', { wanted: true }); if (!plain) await sleep(10); }
      assert.ok(plain, 'an offer');
      await host.ask('session', { s: { ...s, plainToken: token } });
      this.pt = token;
      this.pp = plain.port;
    }
    const g = { host: false, token: TOKEN, transport: 'ip', address: '127.0.0.1', port: how.relay ? this.relay.port : this.hp, fp: FP, fx2, fx2Port: how.relay ? this.relay2.port : this.p2, ...(plain ? { fxPlain: plain } : {}), ...(more.guest || {}) };
    await guest.ask('session', { s: g });
  }

  both(from) { return from === 'host' ? [this.host, this.guest] : [this.guest, this.host]; }
  mark() { return [this.host.events.length, this.guest.events.length]; }

  async start(from, id, size, o = {}) {
    const [a, b] = this.both(from);
    const got = `${base}/${this.kinds.join('-')}-${process.hrtime.bigint()}`;
    if (!o.accept) fs.writeFileSync(got, '');
    await b.ask('accept', { id, path: got, size, slow: o.slow, late: o.late, ...(o.accept || {}) }, 'accepted');
    a.do('send', { id, path: o.path || file(size), size, rs: o.rs });
    return (o.accept && o.accept.path) || got;
  }

  // One file, there to the end: what both said of it.
  async send(from, id, size, o = {}) {
    const [a, b] = this.both(from), at = [a.events.length, b.events.length];
    const got = await this.start(from, id, size, o);
    const end = await a.until((e) => (e[0] === 'sent' || e[0] === 'unsent') && e[1] === id, `${id} to go`, at[0], o.ms);
    if (end[0] === 'sent' || o.fails) await b.until((e) => ['end', 'adopt', 'fail'].includes(e[0]) && e[1] === id, `${id} to come`, at[1]);
    const out = this.said(a, b, id, at);
    if (end[0] === 'sent' && !o.odd) assert.ok(fs.readFileSync(got).equals(fs.readFileSync(o.path || file(size))), `${id}: the same bytes (${JSON.stringify(out)})`);
    if (!o.accept) fs.rmSync(got, { force: true });
    return out;
  }

  said(a, b, id, at = [0, 0]) {
    return [a, b].map((p, k) => p.events.slice(at[k]).filter((e) => e[1] === id || (e[1] && e[1].id === id) || e[0] === 'fallback').map((e) => e.map(same)));
  }

  async state() { return [await this.host.ask('state'), await this.guest.ask('state')]; }

  async close() {
    this.relay.close(); this.relay2.close();
    await Promise.all([this.host.close(), this.guest.close()]);
  }
}

// ---- the scenes ----

const plan = (size) => { // a resumable file's segments
  const seg = Math.max(4 * MB, Math.ceil(size / 2048 / MB) * MB);
  return { seg, n: Math.ceil(size / seg) };
};
// What a receiver has of a file that stopped: segments `have`, of which it knows the hashes of `known`.
function part(size, have, known, spoil) {
  const { seg } = plan(size), whole = fs.readFileSync(file(size)), p = `${base}/part-${process.hrtime.bigint()}`;
  const b = Buffer.alloc(size), hash = (i) => sha(whole.subarray(i * seg, (i + 1) * seg));
  for (const i of have) whole.copy(b, i * seg, i * seg, Math.min(size, (i + 1) * seg));
  if (spoil !== undefined) b[spoil * seg + 5] ^= 1;
  fs.writeFileSync(p, b);
  fs.writeFileSync(`${p}.log`, 'head\n');
  return { path: p, log: `${p}.log`, hash, accept: { path: p, rs: { seg, have: have.map((i) => [i, known.includes(i) ? hash(i) : null]), log: `${p}.log` } } };
}
const lines = (p) => fs.readFileSync(p, 'utf8').split('\n').sort();

const scenes = {
  // Files of every size, both ways, many at once, a receiver that's behind.
  async sizes(p) {
    const out = [await p.state()];
    for (const from of ['guest', 'host']) for (const size of [0, 1, 512 * 1024, 3 * MB + 1, 8 * MB, 8 * MB + 1, 24 * MB + 7]) out.push(await p.send(from, `${from} ${size}/é%`, size));
    for (const from of ['guest', 'host']) out.push(await p.send(from, `slow${from}`, 9 * MB, { slow: 20, late: true }));
    out.push(await p.state());
    return out;
  },
  async many(p) {
    const out = [];
    for (const from of ['guest', 'host']) {
      let k = 0;
      const l = [];
      await Promise.all(Array.from({ length: 16 }, async () => { while (k < 120) { const n = k++; l[n] = await p.send(from, `${from}${n}`, 100 + (n % 7) * 3000); } }));
      out.push(l);
    }
    out.push(await Promise.all(['guest', 'host', 'guest', 'host'].map((from, k) => p.send(from, `mix${k}`, 12 * MB + 5))));
    return out;
  },
  // Not there, a folder, not the size it was, taken twice.
  async missing(p) {
    const out = [], [a] = p.both('guest');
    for (const from of ['guest', 'host']) {
      out.push([(await p.send(from, `none${from}`, 5000, { path: `${base}/none` }))[0]]);
      out.push([(await p.send(from, `dir${from}`, 5000, { path: base }))[0]]);
      out.push(await p.send(from, `after${from}`, 5000));
    }
    void a;
    return out;
  },
  // Hashes that aren't its: the ranges fail, one stream is the receiver's to check.
  async tampered(p) {
    const out = [];
    p.tamper = (m) => ({ ...m, sha256: 'f'.repeat(64), ...(m.fx2 ? { fx2: m.fx2.map((h, i) => (i === 1 || m.fx2.length === 1 ? 'f'.repeat(64) : h.toUpperCase())) } : {}) });
    for (const from of ['guest', 'host']) out.push((await p.send(from, `t${from}`, 20 * MB, { odd: true })).map((l) => l.filter((e) => e[0] !== 'sent')));
    for (const [k, bad] of [[], 5, ['x'], [null], undefined, 'text'].entries()) {
      p.tamper = (m) => ({ ...m, ...(m.fx2 ? { fx2: bad } : {}) });
      out.push((await p.send('guest', `b${k}`, 3000, { odd: true })).map((l) => l.filter((e) => e[0] !== 'sent')));
    }
    p.tamper = null;
    out.push(await p.send('guest', 'good', 3000));
    return out;
  },
  // Not the paired computer, not the token, nobody there: before a byte, so the old way; and a new session is good again.
  async refused(p) {
    const out = [];
    for (const guest of [{ fp: '0'.repeat(64) }, { token: 'b2'.repeat(16) }, { port: 1, fx2Port: 1 }, { fx2Port: 1 }, { transport: 'ble' }, { address: 'ble:x' }, { token: '' }]) {
      for (const from of ['guest', 'host']) {
        await p.session({ guest, host: 'transport' in guest || 'token' in guest && !guest.token ? guest : {} });
        out.push(await p.send(from, `r${from}`, 3000), await p.state());
        out.push(await p.send(from, `again${from}`, 3000));
      }
    }
    await p.session();
    out.push(await p.send('guest', 'good', 3000), await p.send('host', 'good2', 3000));
    p.host.do('mute', { on: true });
    out.push((await p.send('host', 'mute', 3000))[0]);
    p.host.do('mute', { on: false });
    return out;
  },
  // Stopped in the middle, by either side; the next file goes.
  async cancel(p) {
    const out = [];
    for (const from of ['guest', 'host']) for (const by of [0, 1]) {
      const [a, b] = p.both(from), id = `${from}${by}`, at = [a.events.length, b.events.length];
      for (const r of [p.relay, p.relay2]) r.after(6 * MB);
      await p.start(from, id, 60 * MB);
      for (let k = 0; k < 2000 && !p.relay.held && !p.relay2.held; k++) await sleep(5);
      await sleep(100);
      // Whoever stops it, the other hears of that and sees the connection go, in any order: only the sender's own
      // word for its own cancel is certain.
      [a, b][by].do('cancel', { id });
      if (by) a.do('message', { m: { t: 'file.cancel', id } });
      const e = await a.until((m) => m[0] === 'unsent' && m[1] === id, 'unsent', at[0]);
      if (!by) { assert.strictEqual(e[2], 'Cancelled'); b.do('message', { m: { t: 'file.cancel', id } }); }
      await [a, b][1 - by].until((m) => m[0] === 'deliver' && m[1].id === id, 'its cancel');
      for (const r of [p.relay, p.relay2]) r.free();
      out.push(p.said(a, b, id, at).map((l) => l.filter((m) => m[0] !== 'fail').map((m) => (m[0] === 'unsent' ? [m[0], m[1], m[3]] : m)).sort()));
      out.push(await p.send(from, `next${id}`, 9 * MB));
    }
    return out;
  },
  // The line goes in the middle, or the session does.
  async cut(p) {
    const out = [];
    for (const from of ['guest', 'host']) for (const how of ['cut', 'reset']) {
      const [a, b] = p.both(from), id = `${from}${how}`, at = [a.events.length, b.events.length];
      for (const r of [p.relay, p.relay2]) r.after(6 * MB, how === 'cut');
      await p.start(from, id, 60 * MB);
      if (how === 'reset') {
        for (let k = 0; k < 2000 && !p.relay.held && !p.relay2.held; k++) await sleep(5);
        await sleep(100);
        p.host.do('reset'); p.guest.do('reset');
      }
      await a.until((e) => e[0] === 'unsent' && e[1] === id, 'unsent', at[0]);
      if (p.how.fx2 !== false) await b.until((e) => e[0] === 'fail' && e[1] === id, 'fail', at[1]);
      for (const r of [p.relay, p.relay2]) r.free();
      out.push(p.said(a, b, id, at).map((l) => l.map((m) => m.map((w) => (how === 'reset' && /disconnected$/.test(w) ? '<cut>' : w))))); // the one that's told second may see the line go first
      out.push(await p.send(from, `next${id}`, 9 * MB));
    }
    return out;
  },
  // Going on where it stopped: some segments there, known or to be read again, one of them spoiled.
  async resume(p) {
    const out = [], size = 41 * MB + 11, { n } = plan(size);
    for (const from of ['guest', 'host']) for (const [k, [have, known, spoil]] of [[[], []], [[0], [0]], [[0, 2, 3, 7], [2]], [[1, 5, 9], []], [Array.from({ length: n - 1 }, (_, i) => i), []], [[4, 6], [], 6]].entries()) {
      const x = part(size, have, known, spoil);
      const said = await p.send(from, `${from}${k}`, size, { accept: x.accept, rs: { key: `${k % 2}`, have }, odd: spoil !== undefined });
      out.push(said);
      assert.deepStrictEqual(lines(x.log), ['', 'head', ...Array.from({ length: n }, (_, i) => i).filter((i) => !have.includes(i)).map((i) => `${i} ${x.hash(i)}`)].sort(), 'its log');
      for (const f of [x.path, x.log]) fs.rmSync(f);
    }
    return out;
  },
  // The part's log after a cut says no more than what's in it.
  async stopped(p) {
    const out = [], size = 100 * MB, { seg } = plan(size), whole = fs.readFileSync(file(size));
    for (const from of ['guest', 'host']) {
      const x = part(size, [], []), [a, b] = p.both(from), id = `s${from}`, at = [a.events.length, b.events.length];
      p.relay2.after(40 * MB, true);
      await p.start(from, id, size, { accept: x.accept, rs: { key: 'k', have: [] } });
      await a.until((e) => e[0] === 'unsent' && e[1] === id, 'unsent', at[0]);
      await b.until((e) => e[0] === 'fail' && e[1] === id, 'fail', at[1]);
      p.relay2.free();
      out.push(p.said(a, b, id, at));
      await sleep(200);
      const now = fs.readFileSync(x.path), have = lines(x.log).filter((l) => /^\d/.test(l)).map((l) => Number(l.split(' ')[0])).sort((c, d) => c - d);
      assert.ok(have.length > 0 && have.length < 25, `${have.length} segments`);
      for (const i of have) assert.ok(now.subarray(i * seg, (i + 1) * seg).equals(whole.subarray(i * seg, (i + 1) * seg)), `segment ${i}`);
      out.push(await p.send(from, `on${id}`, size, { accept: { path: x.path, rs: { seg, have: have.map((i) => [i, null]), log: x.log } }, rs: { key: 'k', have } }));
      for (const l of out[out.length - 1]) for (const e of l) if (e[0] === 'sent' || e[0] === 'adopt') e[2] = 0; // how much was left differs
      for (const f of [x.path, x.log]) fs.rmSync(f);
    }
    return out;
  },
};

async function stall(p, from) {
  const [a, b] = p.both(from);
  for (const r of [p.relay, p.relay2]) r.after(6 * MB);
  await p.start(from, 'a', 60 * MB);
  await a.until((e) => e[0] === 'unsent', 'unsent', 0, 45000);
  if (p.how.fx2 !== false) await b.until((e) => e[0] === 'fail', 'fail', 0, 15000); // its half minute began later
  return p.said(a, b, 'a');
}

// Nobody comes for it (10 s), and nothing moves any more (30 s). Beside the others.
const slow = {
  async nopull(p) {
    p.lose = (m) => m.t === 'file.pull';
    const o = await p.send('host', 'a', 3000, { ms: 30000 });
    return [o[0], await p.state()];
  },
  stalledUp: (p) => stall(p, 'guest'),
  stalledDown: (p) => stall(p, 'host'),
};

// ---- raw requests at a host ----

function raw(port, plain, text, ms = 800) {
  return new Promise((ok) => {
    let b = Buffer.alloc(0), done = false;
    const s = plain ? net.connect(port, '127.0.0.1') : tls.connect({ port, host: '127.0.0.1', rejectUnauthorized: false });
    const over = (how) => { if (!done) { done = true; s.destroy(); ok([b.toString('latin1').match(/HTTP\/1\.1 \d+/g) || [], how]); } };
    s.on(plain ? 'connect' : 'secureConnect', () => { s.write(Buffer.from(text, 'latin1')); setTimeout(() => over('open'), ms); });
    s.on('data', (d) => { b = Buffer.concat([b, d]); });
    s.on('end', () => over('ended'));
    s.on('close', () => over('ended'));
    s.on('error', () => over('ended'));
  });
}
async function rawAt(kind) {
  const p = new Pair([kind, 'js'], {});
  await p.open();
  p.guest.do('accept', { id: 'x', path: `${base}/x`, size: 5 });
  const T1 = `x-twindesk-fx: ${TOKEN}\r\n`, H = 'Host: x\r\n';
  const one = (line, more = '', body = '') => `${line} HTTP/1.1\r\n${H}${more}\r\n${body}`;
  const list = [
    one('GET /'), one('GET /twindesk/fx/x'), one('GET /twindesk/fx/x', 'x-twindesk-fx: no\r\n'), one('GET /twindesk/fx/x', T1), one('GET /twindesk/fx/', T1), one('GET /twindesk/fx/%zz', T1), one('GET /twindesk/fx/%ff', T1),
    one(`GET /twindesk/fx/${'a'.repeat(101)}`, T1), one(`GET /twindesk/fx/${'a'.repeat(100)}`, T1), one('DELETE /twindesk/fx/x', T1), one('POST /twindesk/fx/x', T1),
    one('GET /twindesk/fx/x', T1) + one('GET /'), one('GET /twindesk/fx/x', `${T1}Connection: close\r\n`) + one('GET /'),
    one('PUT /twindesk/fx/p1', `${T1}Content-Length: 5\r\n`, 'hello') + one('GET /twindesk/fx/x', T1),
    one('PUT /twindesk/fx/p2', `${T1}Transfer-Encoding: chunked\r\n`, '5\r\nhello\r\n3;a=b\r\nabc\r\n0\r\nX: y\r\n\r\n') + one('GET /'),
    one('PUT /twindesk/fx/p3', `${T1}Transfer-Encoding: chunked\r\n`, 'zz\r\nhello\r\n0\r\n\r\n'),
    one('PUT /twindesk/fx/p4', `${T1}Content-Length: 5\r\nExpect: 100-continue\r\n`, 'hello'),
    one('PUT /twindesk/fx/p5', T1), one('PUT /twindesk/fx/p6', `${T1}Content-Length: -5\r\n`, 'hello'), one('PUT /twindesk/fx/p7', `${T1}Content-Length: 5x\r\n`, 'hello'),
    one('PUT /twindesk/fx/p8', `${T1}Content-Length: 5\r\nContent-Length: 6\r\n`, 'hello!'), 'nonsense\r\n\r\n', '\x00\x01\x02\x03\r\n\r\n', 'GET / HTTP/1.1\r\nbad header\r\n\r\n',
  ];
  const q2 = (id, s) => `/twindesk/fx2/${id}?${s}`, ok2 = 'i=0&off=0&len=5&total=5';
  const list2 = [
    one(`GET ${q2('x', ok2)}`), one(`GET ${q2('x', ok2)}`, T1), one('GET /twindesk/fx2/x', T1), one(`GET ${q2('', ok2)}`, T1), one(`GET ${q2('%zz', ok2)}`, T1), one(`GET ${q2('a'.repeat(101), ok2)}`, T1), one('GET /twindesk/fx/x', T1),
    ...['i=1&off=0&len=5&total=5', 'i=-1&off=0&len=5&total=5', 'i=0&off=1&len=5&total=5', 'i=0&off=0&len=4&total=5', 'i=0&off=0&len=5&total=-5', 'i=a&off=0&len=5&total=5', 'i=0.5&off=0&len=5&total=5', 'i=&off=&len=5&total=5', 'off=0&len=5&total=5',
      'i=0&off=0&len=9007199254740993&total=9007199254740993', 'i=0&off=0&len=1e30&total=1e30', 'i=0&i=1&off=0&len=5&total=5', '%69=0&off=0&len=5&total=5',
      'i=1&off=5242880&len=5242880&total=20971520', 'i=1&off=5242880&len=5242880&total=20971520#x', 'i=9&off=0&len=5242880&total=20971520',
      'i=0&off=0&len=4194304&total=20971520&seg=4194304', 'i=1&off=4194304&len=16777216&total=20971520&seg=4194304', 'i=1&off=4194304&len=16777217&total=20971520&seg=4194304', 'i=0&off=0&len=5&total=20971520&seg=4194304',
      'i=0&off=0&len=0&total=20971520&seg=4194304', 'i=0&off=0&len=4194304&total=20971520&seg=5', 'i=0&off=0&len=4194304&total=20971520&seg=', 'i=-1&off=-4194304&len=4194304&total=20971520&seg=4194304', 'i=0&off=0&len=0&total=0&seg=4194304',
    ].map((s) => one(`GET ${q2('x', s)}`, T1)),
    one(`POST ${q2('x', ok2)}`, T1), one(`GET ${q2('x', ok2)}`, T1) + one('GET /'),
    one(`PUT ${q2('nobody', ok2)}`, `${T1}Content-Length: 5\r\n`, 'hello'),
  ];
  const run = async (l, port, plain) => {
    const out = [];
    for (let k = 0; k < l.length; k += 12) out.push(...await Promise.all(l.slice(k, k + 12).map((t) => raw(port, plain, t))));
    return out.map((r, k) => [l[k].slice(0, 120), ...r]);
  };
  const out = [await run(list, p.hp), await run(list2, p.p2)];
  // A file it does take: a range that's too long or too short, the same one twice, and one after the other.
  const take = async (id, texts, late) => {
    await p.host.ask('accept', { id, path: `${base}/${kind}-${id}`, size: 5, late }, 'accepted');
    const at = p.host.events.length;
    const l = await Promise.all(texts.map(async (t, k) => { await sleep(k * 25); return raw(p.p2, false, t); }));
    p.host.do('message', { m: { t: 'file.end', id, fx2: [sha('hello')] } });
    await sleep(200);
    return [id, l, p.host.events.slice(at).filter((e) => e[1] === id).map((e) => e.map(same))];
  };
  const put = (id, len, body, s = ok2) => one(`PUT ${q2(id, s)}`, `${T1}Content-Length: ${len}\r\n`, body);
  out.push(await take('good', [put('good', 5, 'hello')]), await take('late', [put('late', 5, 'hello')], true), await take('long', [put('long', 6, 'hello!')]), await take('short', [put('short', 4, 'hell')]),
    await take('twice', [put('twice', 5, 'hello'), put('twice', 5, 'hello')], true), await take('other', [put('other', 5, 'hello'), put('other', 6, 'hello!', 'i=0&off=0&len=6&total=6')], true), await take('cut', [put('cut', 5, 'he')]));
  out[5][1][0][1] = ''; // today's leaves the one that sent too little waiting, ours hangs up
  await p.close();
  return out;
}

// ---- hosts that answer nonsense ----

async function fakes(kind) {
  return (await Promise.all([0, 1, 2].map((k) => fake(kind, k)))).flat();
}
async function fake(kind, part) {
  const out = [];
  const answers = {
    good: 'HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello', chunked: 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n', rest: 'HTTP/1.1 200 OK\r\n\r\nhello|end',
    short: 'HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nhello|end', none: '|end', half: 'HTTP/1.1 20|end', garbage: '\x00\x01\x02garbage\r\n\r\n', no: 'HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n', big: `HTTP/1.1 200 OK\r\nX: ${'a'.repeat(100000)}\r\n\r\n`,
    first: 'HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello', bad: 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n|end', long: 'HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\nhello!!', close: 'HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello|end',
  };
  let text = '';
  const server = tls.createServer({ ...ID }, (s) => {
    s.on('error', () => {});
    s.once('data', () => { const [t, end] = text.split('|'); s.write(Buffer.from(t, 'latin1')); if (end) s.end(); });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  const g = new Peer(kind, []);
  await g.until((e) => e[0] === 'port', 'port');
  for (const [name, t] of Object.entries(answers).filter((_, k) => k % 3 === part)) for (const fx2 of [false, true]) {
    text = t;
    await g.ask('session', { s: { host: false, token: TOKEN, transport: 'ip', address: '127.0.0.1', port, fp: FP, fx2: true, fx2Port: port } });
    const id = `${name}${fx2 ? 2 : ''}`, at = g.events.length + 1;
    await g.ask('accept', { id, path: `${base}/${kind}-f${part}`, size: 5 }, 'accepted');
    g.do('message', { m: { t: 'file.pull', id, ...(fx2 ? { fx2: 1, size: 5 } : {}) } });
    await sleep(700); // what comes has come: nothing says so
    g.do('message', { m: { t: 'file.end', id, sha256: sha('hello'), fx2: [sha('hello')] } });
    await g.until((e) => ['adopt', 'fail', 'end', 'untarget', 'deliver', 'send'].includes(e[0]), 'its end', at);
    await sleep(150);
    out.push([id, g.events.slice(at).map((e) => e.map(same))]);
  }
  server.close();
  await g.close();
  return out;
}

// ---- all of it ----

const KINDS = [['js', 'js'], ['js', 'cpp'], ['cpp', 'js'], ['cpp', 'cpp']];
let bad = 0, good = 0;
const strip = (x) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'token' || k === 'detail' ? undefined : v)));
const lane = /^moves(\d)$/.exec(only || '');
const skip = (name) => only && only !== 'waits' && !lane && !name.includes(only);
function compare(name, l, who) {
  const ref = strip(l[0]);
  for (let k = 1; k < l.length; k++) {
    const now = strip(l[k]);
    try { assert.deepStrictEqual(now, ref); good++; } catch (_) {
      bad++;
      const at = Array.isArray(ref) ? ref.map((x, i) => i).filter((i) => JSON.stringify(ref[i]) !== JSON.stringify(now[i])) : [];
      const show = (a, b) => { if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.length > 2) { const d = a.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(b[i])); return [a[d], b[d]]; } return [a, b]; };
      console.log(`FAIL ${name}, ${who[k]}:`);
      for (const i of at.slice(0, 4)) { const [a, b] = show(ref[i], now[i]); console.log(`  ${i}: js  ${JSON.stringify(a).slice(0, 700)}\n     now ${(JSON.stringify(b) || '').slice(0, 700)}`); }
    }
  }
}
async function scene(name, fn, how) {
  if (skip(name)) return;
  const l = await Promise.all(KINDS.map(async (kinds) => {
    const p = new Pair(kinds, how);
    try {
      await p.open();
      const out = await fn(p);
      await p.close();
      return out;
    } catch (e) { bad++; console.log(`FAIL ${name}, ${kinds}: ${e.stack}`); return [`failed ${kinds}`]; }
  }));
  compare(name, l, KINDS);
}
// Anything at once, whatever becomes of it: a file is there whole when its receiver says so, and the next session is good.
async function storm(kinds, how) {
  let x = Number(seed) * 7919 + kinds.join().length * 31 + (how.fx2 === false ? 1 : 0);
  const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
  const p = new Pair(kinds, { ...how, relay: true });
  await p.open();
  // As the apps do: the receiver says it failed, the sender stops. (By itself a host may wait 10 minutes for ranges nobody asks for.)
  for (const [a, b] of [[p.host, p.guest], [p.guest, p.host]]) { const was = a.onEvent; a.onEvent = (e) => { was(e); if (e[0] === 'fail') b.do('cancel', { id: e[1] }); }; }
  let came = 0;
  for (let round = 0; round < 3; round++) {
    const l = [];
    await Promise.all(Array.from({ length: 24 }, async (_, k) => {
      await sleep(rnd(500));
      const from = rnd(2) ? 'host' : 'guest', id = `${round}.${k}`, size = [0, 1, 5000, 300000, 3 * MB, 12 * MB + 5][rnd(6)], [a, b] = p.both(from);
      l.push([a, b, id, size, await p.start(from, id, size, { late: !rnd(3), slow: rnd(3) ? 0 : 5 })]);
      if (!rnd(4)) { await sleep(rnd(60)); const by = rnd(2); [a, b][by].do('cancel', { id }); await sleep(rnd(30)); [a, b][1 - by].do('message', { m: { t: 'file.cancel', id } }); }
      if (!rnd(6)) (rnd(2) ? p.relay : p.relay2).drop();
    }));
    if (round) { p.host.do('reset'); p.guest.do('reset'); }
    for (const [a, b, id, size, got] of l) {
      const e = await a.until((m) => (m[0] === 'sent' || m[0] === 'unsent') && m[1] === id, id);
      if (e[0] === 'unsent') continue;
      await sleep(5);
      const f = b.events.find((m) => (m[0] === 'adopt' || (m[0] === 'end' && m[3])) && m[1] === id);
      if (!f) continue;
      came++;
      assert.ok(fs.readFileSync(got).equals(fs.readFileSync(file(size))), `${id}: the same bytes`);
    }
    for (const r of [p.relay, p.relay2]) r.free();
    await p.session();
    await p.send('guest', `good${round}`, 9 * MB);
    await p.send('host', `good2${round}`, 9 * MB);
  }
  assert.ok(came > 5, `${came} came`);
  await p.close();
}
async function storms(name, how) {
  if (skip(name)) return;
  await Promise.all(KINDS.slice(1).map((kinds) => storm(kinds, how).then(() => good++, (e) => { bad++; console.log(`FAIL ${name} ${seed}, ${kinds}: ${e.stack}`); })));
}
async function twice(name, fn) {
  if (skip(name)) return;
  compare(name, await Promise.all([fn('js'), fn('cpp')]), ['js', 'cpp']);
}

// The mouse never waits: a big file as one stream costs the main thread next to nothing, on either side. Its share of
// the work, not its time: that depends on the computer.
async function load(way, how) {
  if (skip(`load ${way}`)) return;
  const p = new Pair(['cpp', 'cpp'], { ...how, fx2: false }), wrong = [];
  try {
    await p.open();
    for (const from of ['guest', 'host']) {
      const l = p.both(from);
      for (const x of l) await x.ask('load');
      await p.send(from, `load${from}`, 100 * MB, { accept: { sink: true }, odd: true });
      for (const [k, x] of l.entries()) {
        const [mine, all, longest] = await x.ask('load');
        if (process.env.LOAD) console.log(`${way}, ${from} sends, ${k ? 'receiver' : 'sender'}: main ${mine.toFixed(0)} of ${all.toFixed(0)} ms, held ${longest.toFixed(1)} ms`);
        if (mine > all * (k ? 0.6 : 0.3)) wrong.push(`${from} sends, ${k ? 'the receiver' : 'the sender'}: ${mine.toFixed(0)} of ${all.toFixed(0)} ms`);
      }
    }
    await p.close();
  } catch (e) { wrong.push(e.stack); }
  if (wrong.length) { bad++; console.log(`FAIL load ${way}, on the main thread:\n  ${wrong.join('\n  ')}`); } else good++;
}

(async () => {
  const t0 = Date.now(), ways = { fx2: {}, fx: { fx2: false }, plain2: { plain: true }, plain: { plain: true, fx2: false } };
  file(60 * MB); file(100 * MB); file(41 * MB + 11);
  const late = lane ? null : Promise.all(['fx2', 'fx'].flatMap((w) => Object.entries(slow).map(([n, fn]) => scene(`${n} ${w}`, fn, { ...ways[w], relay: true }))));
  const jobs = [];
  for (const [w, how] of Object.entries(ways)) for (const [n, fn] of Object.entries(scenes)) {
    if (['resume', 'stopped'].includes(n) && how.fx2 === false) continue;
    if (['cancel', 'cut', 'stopped'].includes(n) && how.plain) continue;
    if (['tampered', 'refused', 'missing'].includes(n) && how.plain) continue;
    jobs.push(() => scene(`${n} ${w}`, fn, { ...how, relay: ['cancel', 'cut', 'stopped'].includes(n) }));
  }
  jobs.push(() => twice('raw requests', rawAt), () => twice('fake hosts', fakes));
  jobs.push(() => load('fx', {}));
  jobs.push(() => storms('storm fx2', {}), () => storms('storm fx', { fx2: false }));
  if (only !== 'waits') for (const [k, j] of jobs.entries()) if (!lane || k % 3 === Number(lane[1])) await j();
  await late;
  console.log(`files: ${good} the same, ${bad} not (${Math.round((Date.now() - t0) / 1000)} s)`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
