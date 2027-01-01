// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Several computers and their connections to each other, C++ and today's JavaScript in every mix: what each one says
// happened and what its pages would show has to be the same.
// WS_MODULE=<folder of ws> node engine/test/hub.js <program> [only this, or -] [seed] [mac: between Macs]
'use strict';

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [program, only, given, here = 'linux'] = process.argv.slice(2);
const seed = Number(given) || Math.floor(Date.now() / 1000) % 1000000;
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tdhub-'));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let n = 0;

const cert = path.join(base, 'cert'); fs.mkdirSync(cert);
const ssl = (...a) => cp.execFileSync('openssl', a, { cwd: cert, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
ssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '30', '-subj', '/CN=TwinDesk');
ssl('pkcs12', '-export', '-inkey', 'key.pem', '-in', 'cert.pem', '-out', 'id.pfx', '-passout', 'pass:x');
fs.writeFileSync(path.join(cert, 'fp'), ssl('x509', '-in', 'cert.pem', '-noout', '-fingerprint', '-sha256').split('=')[1].replace(/[:\s]/g, '').toLowerCase());

class Computer {
  constructor(kind, id, sys) {
    Object.assign(this, { kind, id, sys, name: `Té ${id}`, log: [], err: '', dir: path.join(base, `${++n}`) });
    fs.cpSync(cert, this.dir, { recursive: true });
    this.start();
  }
  start() {
    this.log = []; this.gone = false;
    const a = [this.dir, this.id, this.name, this.sys];
    this.p = this.kind === 'js' ? cp.spawn(process.execPath, [path.join(__dirname, 'hubjs.js'), ...a]) : cp.spawn(program, a);
    this.p.stdin.on('error', () => {});
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('exit', (c, s) => { this.gone = true; this.code = s || c; ok(); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.log.push(JSON.parse(l)));
  }
  op(op, more) { this.p.stdin.write(`${JSON.stringify({ op, ...more })}\n`); }
  async until(what, fn, ms = 12000) {
    for (let k = 0; ; k += 10) { const x = fn(); if (x) return x; if (k > ms || this.gone) throw new Error(`${this.id} (${this.kind}): never ${what}${this.gone ? `, it ended (${this.code})` : ''}\n${this.log.map((l) => JSON.stringify(l)).join('\n')}\n${this.err}`); await sleep(10); }
  }
  async on(t, from = 0) { return this.until(t, () => this.log.slice(from).find((x) => x[0] === t)); }
  async ask(op, answer, more) { const at = this.log.length; this.op(op, more); return this.on(answer, at); }
  async view() { return this.ask('view', 'view'); }
  // Once what it shows is so.
  async shows(what, fn) { for (let k = 0; ; k++) { const v = await this.view(); if (fn(v[1], v)) return v; if (k > 300) throw new Error(`${this.id} (${this.kind}): never ${what}: ${JSON.stringify(v)}\n${this.err}`); await sleep(40); } }
  up(...ids) { return this.shows(`only ${ids}`, (v) => v.peers.filter((p) => p.connected).map((p) => p.id).sort().join() === ids.sort().join()); }
  async pair(to, held = false) {
    const port = (await to.on('listening'))[1], a = this.log.length, b = to.log.length;
    this.op('pair', { port, name: to.name });
    await to.until('the code', () => to.log.slice(b).some((x) => x[0] === 'request' && x[1]));
    await this.shows('its code', (v) => v.pairing && v.pairing.phase === 'code');
    this.op('confirm'); to.op('respond', { allow: true });
    if (held) return this.shows('paired', (v) => !v.pairing && v.paired); // it's here already
    await this.until(`up ${to.id}`, () => this.log.slice(a).some((x) => x[0] === 'up' && x[1] === to.id));
    await to.until(`up ${this.id}`, () => to.log.slice(b).some((x) => x[0] === 'up' && x[1] === this.id));
  }
}

const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'rtt' ? 'ms' : k === 'port' ? 'port' : k === 'code' && x ? 'code' : k === 'lastSeen' || k === 'pairedAt' || k === 'token' ? k : x)));

// Where two answers part.
function parts(a, b, at = '') {
  if (a && b && typeof a === 'object' && typeof b === 'object') for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = parts(a[k], b[k], `${at}.${k}`); if (d) return d; }
  else if (a !== b) return `${at}: ${JSON.stringify(a)}, today ${JSON.stringify(b)}`;
  return '';
}

const TESTS = {
  async 'two that a third knows are introduced to each other'(mk, say) {
    const a = mk('a'), b = mk('b'), c = mk('c', 'win');
    await b.pair(a); await c.pair(a);
    await Promise.all([a.up('b', 'c'), b.up('a', 'c'), c.up('a', 'b')]);
    const full = (x) => x.shows('who is linked to whom', (v) => v.peers.every((p) => p.direct && p.direct.length === 2));
    for (const x of [a, b, c]) say(await full(x));
    assert.strictEqual((await a.ask('select', 'chosen', { id: 'c' }))[1], true); assert.strictEqual((await a.ask('select', 'chosen', { id: 'nobody' }))[1], false);
    say(await a.view());
    // Each in its role: as the host what's said is turned round, from both sides. Today's Mac turns it round as the guest instead: the same
    // between the two, not inside.
    for (const [x, y] of [[a, b], [b, a], [b, c], [c, b]]) {
      for (const m of [{ t: 'x', n: 1 }, { t: 'stream.info', name: 'q', width: 8, height: 6, audio: true }, { t: 'rtc.offer', sdp: 'o' }, { t: 'rtc2.offer', kind: 'screen', width: 3, height: 2, sdp: 'p' }, { t: 'audio.policy', dir: 'm2w', accept: true }, { t: 'app.list' }, { t: 'mesh.intro.reply', req: 'made up' }, { t: 'mesh.intro.grant', macId: y.id }, { t: 'end' }].filter((m) => here !== 'mac' || !/^(stream|rtc2?|audio)\./.test(m.t))) say(await x.ask('send', 'sent', { id: y.id, m }));
      await y.until('the last', () => y.log.some((l) => l[0] === 'message' && l[1] === x.id && l[2].t === 'end'));
    }
    say(await a.ask('send', 'sent', { id: 'nobody', m: { t: 'x' } }));
    // One goes: another is selected; it comes back by itself.
    c.p.kill('SIGKILL'); await c.exit; await Promise.all([a.up('b'), b.up('a')]);
    const gone = (x) => x.shows('c gone', (v) => v.peers.some((p) => p.id === 'c' && p.state === 'waiting')); // for a moment it may still be there through the other
    say(await gone(a)); say(await gone(b));
  },
  async 'a chain, not joined: the far end is known through the middle'(mk, say) {
    const a = mk('a'), b = mk('b'), c = mk('c');
    for (const x of [a, b, c]) x.op('join', { on: false });
    await a.pair(b); await b.pair(c);
    const via = (x, id) => x.shows(`${id}, through b`, (v) => v.peers.some((p) => p.id === id && p.state === 'via'));
    say(await via(a, 'c')); say(await via(c, 'a')); say(await b.shows('both', (v) => v.peers.filter((p) => p.connected && p.direct).length === 2));
    b.op('disconnect'); await Promise.all([a.up(), b.up('c')]); say(await b.view()); say(await a.view()); // on purpose: it stays away
    await sleep(900); say(await a.up()); 
    b.op('forget', { id: 'c' }); await Promise.all([b.up(), c.up()]); say(await b.view()); say(await c.view()); // it may come back
  },
  async 'they hold each other: one link; the same again on a new connection'(mk, say) {
    const a = mk('a'), b = mk('b');
    await a.pair(b); await b.pair(a, true); await sleep(1500);
    say(await a.up('b')); say(await b.up('a')); a.op('busy', { id: 'b', on: true }); a.op('busy', { id: 'b', on: null });
    for (const x of [a, b]) { x.log.splice(0, 0); say(await x.ask('send', 'sent', { id: x === a ? 'b' : 'a', m: { t: 'x' } })); }
    b.op('forget', { id: 'a' }); await Promise.all([a.up(), b.up()]); say(await b.shows('nothing', (v) => !v.peers.length)); say(await a.shows('nothing', (v) => !v.peers.some((p) => p.role === 'guest')));
  },
  async 'asked, and refused; asking stopped'(mk, say) {
    const a = mk('a'), b = mk('b');
    const port = (await b.on('listening'))[1];
    a.op('pair', { port, name: 'B' }); await b.on('request'); await a.shows('its code', (v) => v.pairing && v.pairing.phase === 'code'); say(await b.view());
    b.op('cancel'); say(await a.shows('refused', (v) => v.pairing && v.pairing.phase === 'failed')); say(await b.view()); a.op('cancel');
    say(await a.shows('nothing', (v) => !v.pairing));
    a.op('pair', { port, name: 'B' }); await a.shows('its code', (v) => v.pairing && v.pairing.phase === 'code'); a.op('cancel'); say(await b.shows('gone', (v) => !v.pairing)); say(await a.view());
  },
};

async function run(name, kinds, here) {
  const all = [], said = [];
  const mk = (id, sys = here) => { const c = new Computer(kinds[all.length % kinds.length], id, sys); all.push(c); return c; };
  try {
    await TESTS[name](mk, (v) => said.push(plain(v)));
    // In the order it happened, for each device by itself: two devices' may cross.
    const by = {};
    for (const c of all) for (const l of c.log) if (['up', 'down', 'message'].includes(l[0])) (by[`${c.id} of ${l[1]}`] = by[`${c.id} of ${l[1]}`] || []).push(plain(l));
    for (const c of all) { if (!c.gone) { c.p.stdin.end(); await c.exit; assert.strictEqual(c.code, 0, `${c.kind} ended with ${c.code}: ${c.err}`); } if (/Sanitizer|runtime error/.test(c.err)) throw new Error(c.err); }
    return { said, by };
  } finally { for (const c of all) if (!c.gone) c.p.kill('SIGKILL'); }
}

(async () => {
  let bad = 0;
  await Promise.all(Object.keys(TESTS).filter((t) => !only || only === '-' || t.includes(only)).map(async (t) => {
    const today = run(t, ['js'], here);
    const mixes = [['c'], ...[['c', 'js', 'js'], ['js', 'c', 'js'], ['js', 'js', 'c']].filter((_, k) => k === seed % 3 || only), ];
    await today.catch(() => {});
    for (const m of mixes) {
      try { const mine = await run(t, m, here), was = await today, d = parts(mine, was); if (d) throw new Error(d); assert.deepStrictEqual(mine, was); console.log(`ok   ${t} [${m}]`); } catch (e) { bad++; console.log(`FAIL ${t} [${m}] (seed ${seed})\n${String(e.message).slice(0, 5000)}`); }
    }
  }));
  fs.rmSync(base, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
