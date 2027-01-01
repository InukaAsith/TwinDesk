// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ host for several devices against today's Linux, Windows and Mac ones: the same clients do the same things with
// both, and what each side heard has to be the same. As server.js, whose clients these are.
// WS_MODULE=<folder of ws> node engine/test/meshserver.js <program> [only this] [seed]
'use strict';

const assert = require('assert');
const net = require('net');
const S = require('./server.js');
const { plain, Host, Raw, CLIENT, pair, hello, again, until, sleep } = S;
Host.js = 'meshhost.js';
const seed0 = Number(process.argv[4]) || Math.floor(Date.now() / 1000) % 1000000;
const A = { id: 'a', name: 'Änn', os: 'linux' }, B = { id: 'b', name: 'Bob', os: 'win' }, P = { id: 'ph', name: 'Phone', os: 'android' }, I = { id: 'ip', name: 'iPhone', os: 'ios' };
const enter = async (host, who, more, opt) => { const c = await pair(host, who); const d = await again(host, c.token, { ...who, ...more }, opt); c.ws.terminate(); await host.on('closed'); return d; };
const status = async (host) => { host.op('status'); return host.on('status'); };
// Once no more than that many are there: a client may hear of its end before the host is done with it.
const down = async (host, n) => { for (let k = 0; ; k++) { const s = await status(host); if (s[1] <= n || k === 250) return s; await sleep(40); } };
const raw = async (host, m, opt) => { const c = new Raw(host, opt); await c.opened; if (m) c.send(m); return c; };
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

const TESTS = {
  async 'four at once: the primary one, one by one goodbye'(host, say) {
    const a = await enter(host, A, { mesh: 1 }), b = await enter(host, B); say(await status(host));
    const p = await enter(host, P), i = await enter(host, I); say(await status(host));
    host.op('send', { m: { t: 'x', to: 'the primary' } }); await b.got('x');
    for (const id of ['ph', 'nobody', '']) { host.op('primary', { id }); say(await status(host)); }
    for (const [c, n] of [[a, 1], [p, 2], [i, 3]]) { c.send({ t: 'hi', n }); say(await host.on('message')); }
    host.op('send', { id: 'ip', m: { t: 'y' } }); await i.got('y'); host.op('send', { id: 'gone', m: { t: 'y' } });
    b.send({ t: 'bye' }); await b.closed; say(await host.on('closed')); say(await status(host));
    const a2 = await again(host, a.token, A); await a.closed; say(await host.on('closed')); say(await status(host)); // the same device again
    a2.ws.terminate(); say(await host.on('closed'));
    host.op('releasePhone', { id: 'ph' }); await p.closed; host.op('release'); await i.closed; await host.on('closed'); await host.on('closed'); say(await status(host));
    host.op('release'); host.op('releasePhone'); say(await status(host));
    return [a, b, p, i, a2];
  },
  async 'every phone, or the primary one'(host, say) {
    const p = await enter(host, P), i = await enter(host, I);
    host.op('releasePhone'); await i.closed; await host.on('closed'); await sleep(60); say(await status(host)); say(!!p.shut);
    return [p, i];
  },
  async 'forgotten; vouched for; the last two tokens'(host, say) {
    const a = await enter(host, A), b = await enter(host, B);
    host.op('forget', { id: 'a' }); await a.closed; say(await host.on('forget')); say(await down(host, 1));
    const no = await raw(host, { t: 'hello', ...CLIENT, ...A, token: a.token }); await no.closed;
    const tokens = [];
    for (let k = 0; k < 4; k++) { host.op('grant', { who: A }); const g = (await host.on('grant'))[1]; say(g); tokens.push(g.token); }
    const l = [];
    for (const token of tokens) { const c = await raw(host, { t: 'hello', ...CLIENT, ...A, token }); await Promise.race([c.closed, c.got('welcome').catch(() => {})]); l.push(c); await sleep(60); }
    for (const c of l) c.ws.terminate(); say(await down(host, 1));
    host.op('grant', { who: { id: 'HOST' } }); say(await host.on('grant'));
    return [a, b, no, ...l];
  },
  async 'each session moves by itself'(host, say) {
    const a = await enter(host, A), b = await enter(host, B);
    const n = await raw(host, { t: 'hello', ...CLIENT, ...A, resume: a.welcome.resume }); say(await n.got('welcome')); say(await host.on('transport'));
    host.op('send', { id: 'a', m: { t: 'after' } }); say(await n.got('after')); host.op('send', { id: 'b', m: { t: 'after' } }); say(await b.got('after'));
    a.send({ t: 'from old' }); say(await host.on('message'));
    const no = await raw(host, { t: 'hello', ...CLIENT, ...B, resume: a.welcome.resume }); await no.closed; await host.on('closed');
    n.ws.terminate(); say(await host.on('transport')); host.op('send', { id: 'a', m: { t: 'back' } }); say(await a.got('back'));
    const o = await raw(host, { t: 'hello', ...CLIENT, ...A, resume: a.welcome.resume }); await o.got('welcome'); await host.on('transport');
    const q = await raw(host, { t: 'hello', ...CLIENT, ...A, resume: a.welcome.resume }); await q.got('welcome'); await o.closed; say(await host.on('transport'));
    q.send({ t: 'bye' }); await Promise.all([a.closed, q.closed]); await host.on('closed'); say(await status(host));
    return [a, b, n, no, o, q];
  },
  async 'Bluetooth’s socket'(host, say) {
    const c = await pair(host, A), port = await freePort();
    host.op('ble', { port }); await status(host); // its answer: it has taken the port in, however slow this computer is
    const b = await again(host, c.token, { ...A, il: { v: 1 } }, { localPort: port });
    const n = await raw(host, { t: 'hello', ...CLIENT, ...A, resume: b.welcome.resume }); await n.got('welcome'); say(await host.on('transport'));
    n.ws.terminate(); say(await host.on('transport')); say(await status(host));
    return [c, b, n];
  },
  async 'a phone tells of itself'(host, say, sys) {
    const p = await enter(host, P), m = { t: 'phone.info', model: 'X', battery: 5 };
    p.send(m); say(await host.on('message')); if (sys !== 'mac') say(await host.on('phoneInfo'));
    return [p];
  },
  async 'the welcome waits for the files engine'(host, say) {
    const a = await pair(host, A), b = await pair(host, B);
    host.op('fx', { on: true });
    say(await hello(host, a, { ...A, fx: 1, fx2: 1 }));
    const c = await raw(host, { t: 'hello', ...CLIENT, ...B, token: b.token, fx: 1, fx2: 1 }); c.ws.terminate(); await host.on('closed'); await sleep(120); say(await status(host));
    const d = await raw(host, { t: 'hello', ...CLIENT, ...B, token: b.token, fx: 1, fx2: 1 }); await sleep(20); d.send({ t: 'x' }); await d.closed; // too early
    const e = await again(host, b.token, { ...B, fx: 1 }); say(e.welcome); say(await status(host));
    return [a, b, c, d, e];
  },
  async 'asleep'(host, say, sys) {
    const a = await enter(host, A), p = await pair(host, P), q = await pair(host, I);
    await hello(host, p, P);
    host.op('fx', { on: true });
    const w = sys === 'mac' ? await raw(host, { t: 'hello', ...CLIENT, ...I, token: q.token, fx: 1, fx2: 1 }) : null; await sleep(200); /* its welcome is there */
    host.op('sleep', { on: true }); say(await host.on('slept')); await Promise.all([a.closed, p.closed, w && w.closed]); await sleep(100); say(await status(host));
    const d = await raw(host, { t: 'hello', ...CLIENT, ...A, token: a.token }); await d.closed;
    host.op('sleep', { on: false }); say(await host.on('slept')); const e = await again(host, a.token, A);
    return [a, p, q, ...(w ? [w] : []), d, e];
  },
  async 'silence: 8 s for the one in use, 15 for the others'(host, say) {
    const t0 = {}, gone = {}, watch = (n, c) => { t0[n] = Date.now(); c.closed.then(() => { gone[n] = (Date.now() - t0[n]) / 1000; }); return c; };
    const a = watch('a', await enter(host, A, {}, { pong: false })), b = watch('b', await enter(host, B, {}, { pong: false })), live = await enter(host, P); // b is the primary one
    host.op('busy', { id: 'a', on: false }); // also once b has gone
    host.op('hold', { key: 'x', on: true }); // no quiet links in this one
    await b.closed; assert(gone.b > 7.4 && gone.b < 10.5, `the primary one: ${gone.b} s`); const pings = live.pings || 0; assert(pings <= 3, `${pings} pings to an idle one`);
    host.op('busy', { id: 'ph', on: true }); await until('more pings', () => live.pings >= pings + 3, 4600);
    await a.closed; assert(gone.a > 14 && gone.a < 18.5, `the other: ${gone.a} s`); // no longer the primary's 8 s from when b went: silent since it came
    assert(!live.shut); await sleep(200); /* it hears of that later than we do */ say(await status(host));
    return [];
  },
  async 'both ends idle: quiet, but not the one in use'(host) {
    const a = await enter(host, A), b = await enter(host, B); host.op('busy', { id: 'a', on: true });
    for (const c of [a, b]) c.send({ t: 'idle', on: true });
    await until('idle', () => b.idle === true, 18000); await sleep(1500); assert(a.idle !== true, 'the one in use'); const n = b.pings; const m = a.pings; await sleep(3000); assert.strictEqual(b.pings, n, 'pings while quiet'); assert(a.pings >= m + 2);
    return [a, b];
  },
  async 'seventeen strangers from one address'(host, say) {
    const l = []; for (let k = 0; k < 18; k++) { const c = new Raw(host, { localAddress: '127.0.0.2' }); await c.opened; await sleep(15); l.push(c); }
    await until('two gone', () => l.filter((c) => c.shut).length === 2); say(l.map((c) => !!c.shut)); say(await status(host));
    for (const c of l) c.ws.terminate();
    return l.slice(0, 2);
  },
  async 'what isn’t allowed'(host) {
    const l = [];
    for (const m of ['{', '[]', '1', '{"t":1}', '{"t":"x"}', '{"t":"bye"}', '{"t":"ping"}', '{"t":"pair.confirm"}', '{"t":"pair.cancel"}', '{"t":"hello"}', '{"t":"hello","v":1,"id":"me","token":"no"}', '{"t":"hello","resume":""}', '{"t":"hello","rc":1}', '{"t":"pair.start"}', '{"t":"pair.start","v":1}', Buffer.from([1, 2])]) {
      const c = await raw(host); if (Buffer.isBuffer(m)) c.ws.send(m, { binary: true }); else c.send(m);
      await c.closed; l.push(c); await host.on('closed');
    }
    return l;
  },
};
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Anyone does anything, a step at a time: a step is over when both ends have fallen silent.
for (let k = 0; k < 6; k++) TESTS[`random ${seed0 + k}`] = async (host, say, sys) => {
  const r = rng(seed0 + k), one = (l) => l[Math.floor(r() * l.length)], who = [A, B, P, I], tokens = {}, now = {}, resume = {}, every = [];
  for (const w of who) { host.op('grant', { who: w }); tokens[w.id] = (await host.on('grant'))[1].token; }
  // Still for a while, and the host has answered since: a slow computer only takes longer.
  const settle = async () => { for (let was = '', same = 0; same < 3;) { await sleep(25); await status(host); const is = [host.log.filter((y) => y[0] !== 'status').length, ...every.map((c) => c.log.length)].join(); same = is === was ? same + 1 : 0; was = is; } };
  // What was heard in a step, here and there. What several do at once comes in any order.
  const at = new Map(), more = (k, l) => { const n = at.get(k) || 0; at.set(k, l.length); return l.slice(n); };
  const news = () => [more(host, host.log).filter((y) => y[0] !== 'status' && y[0] !== 'listening').map((y) => JSON.stringify(plain(y))).sort(), ...every.map((c, k) => [k, more(c, c.log)]).filter((y) => y[1].length)];
  for (let step = 0; step < 45; step++) {
    const w = one(who), c = now[w.id], x = r(), did = [w.id, x.toFixed(2)], open = c && !c.shut && c.ws.readyState === 1;
    if (!open || x < 0.12) { const d = await raw(host, { t: 'hello', ...CLIENT, ...w, token: r() < 0.93 ? tokens[w.id] : 'no', fx: one([0, 1]), fx2: one([0, 1]), mesh: 1 }); every.push(d); await settle(); const m = d.log.find((y) => y.t === 'welcome'); if (m) { now[w.id] = d; resume[w.id] = m.resume; } }
    else if (x < 0.3) { const d = await raw(host, { t: 'hello', ...CLIENT, ...w, resume: r() < 0.9 ? resume[w.id] : 'no' }); every.push(d); await settle(); if (d.log.some((y) => y.t === 'welcome')) now[w.id] = d; }
    else if (x < 0.42) c.ws.terminate();
    else if (x < 0.47) c.send({ t: 'bye' });
    else if (x < 0.6) { for (const d of every) if (!d.shut && d.ws.readyState === 1) { d.send(one([{ t: 'm', step }, { t: 'ping', ts: 1 }, { t: 'phone.info', step }])); await settle(); } }
    else if (x < 0.72) host.op('send', { id: one(['', w.id]), m: { t: 'n', step } });
    else if (x < 0.8) host.op('primary', { id: one([w.id, w.id, '']) });
    else if (x < 0.84) host.op('release', { id: one(['', w.id]) });
    else if (x < 0.88) host.op('releasePhone', { id: one(['', 'ph', 'ip']) });
    else if (x < 0.92) { host.op('grant', { who: w }); const g = (await host.on('grant'))[1]; if (r() < 0.6) tokens[w.id] = g.token; }
    else if (x < 0.95) { host.op('forget', { id: w.id }); host.op('grant', { who: w }); tokens[w.id] = (await host.on('grant'))[1].token; }
    else if (sys !== 'win') { host.op('sleep', { on: true }); await host.on('slept'); await settle(); const d = await raw(host, { t: 'hello', ...CLIENT, ...w, token: tokens[w.id] }); every.push(d); await settle(); host.op('sleep', { on: false }); await host.on('slept'); }
    await settle(); say([step, did, await status(host), news()]);
  }
  return [];
};
for (const [n, fn] of Object.entries(S.TESTS)) if (n.startsWith('link.js')) TESTS[n] = fn;

if (require.main === module) S.all(Object.keys(TESTS).filter((n) => !S.only || n.includes(S.only)).flatMap((n) => (n.startsWith('link.js') ? ['linux'] : ['linux', 'win', 'mac']).filter((sys) => sys !== 'win' || n !== 'asleep').map((sys) => [n, sys])), TESTS);
