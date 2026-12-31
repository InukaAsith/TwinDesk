// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What files.js and filesmesh.js play with: a program that's told what to do a line at a time and says what happened, in
// C++ or JavaScript, a relay that holds a connection up or cuts it, files of any size, an identity.
'use strict';

const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
// In memory where there's room: a disk that others keep busy makes a transfer look stalled, today's as much as ours.
const roomy = (d) => { try { const s = fs.statfsSync(d); return s.bavail * s.bsize > 3 * 1024 ** 3; } catch (_) { return false; } };
const base = fs.mkdtempSync(path.join(process.platform === 'linux' && roomy('/dev/shm') ? '/dev/shm' : os.tmpdir(), 'tdfiles-'));
const MB = 1 << 20;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=MacShare', '-keyout', `${base}/key.pem`, '-out', `${base}/cert.pem`], { stdio: 'ignore' });
const ID = { key: fs.readFileSync(`${base}/key.pem`), cert: fs.readFileSync(`${base}/cert.pem`) };
const FP = new crypto.X509Certificate(ID.cert).fingerprint256.replace(/:/g, '').toLowerCase();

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
  constructor(kind, args, program, js) { // js: the one in JavaScript
    Object.assign(this, { kind, events: [], waits: [], err: '' });
    this.p = kind === 'js' ? cp.spawn(process.execPath, [path.join(__dirname, js), base, ...args]) : cp.spawn(program, [base, ...args], { env: { ...process.env, ASAN_OPTIONS: `${process.env.ASAN_OPTIONS || ''}:allocator_may_return_null=0` } });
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

module.exports = { Peer, Relay, base, file, sha, sleep, FP, ID, MB };
