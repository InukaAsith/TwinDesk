// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// relay.h against today's shared/relay.js: the same relay, good and bad, played to both; what each says to it, tells the page and passes on is the same.
//   node test/relay.js out/relay-test [several times the addresses] [seed]
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), net = require('net'), path = require('path');
const [prog, many = 200, seed = Date.now() % 1e6] = [path.resolve(process.argv[2]), Number(process.argv[3]) || 200, Number(process.argv[4]) || undefined];
let x = seed >>> 0;
const rnd = (n) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; }, one = (l) => l[rnd(l.length)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Today's, with its waits as short as the program's.
const file = path.join(__dirname, '../../../shared/relay.js');
const src = [['PING_MS = 60000', 'PING_MS = 300'], ['DEAD_MS = 150000', 'DEAD_MS = 900'], ['TAKE_MS = 10000', 'TAKE_MS = 1000'], ['this.wait = 5000', 'this.wait = 400']]
  .reduce((s, [a, b]) => { assert.ok(s.includes(a), a); return s.split(a).join(b); }, fs.readFileSync(file, 'utf8'));
const theirs = () => { const m = { exports: {} }; new Function('require', 'module', 'exports', src)(require, m, m.exports); return m.exports; };

// What the relay does with one connection; `n`: which it is, from 0. Returns what to do with the first line.
const MS = 2200;
const plays = {
  good: (s, l, n) => { s.write('ok\n'); if (l.includes(' host ')) s.write('call 7\n'); else s.phone('hello'); },
  'the call with the answer': (s, l) => { if (l.includes(' host ')) s.write('ok\ncall 1\ncall 2\n'); else s.phone('two at once'); },
  'the phone with the answer': (s, l) => { if (l.includes(' host ')) s.write('ok\ncall 12\n'); else s.write('ok\nat once'), s.on('data', (d) => s.back(d)); },
  'a byte at a time': (s, l) => { let k = 0; const all = 'ok\r\n  call 5 \n'; const t = setInterval(() => (k < all.length ? s.write(all[k++]) : clearInterval(t)), 10); if (l.includes(' take ')) clearInterval(t), s.write('no\n'); },
  'its key is wrong': (s) => s.end('key\n'),
  'no relay': (s) => s.end('HTTP/1.1 400 Bad Request\r\n\r\n'),
  'never a line': (s) => s.write('x'.repeat(700)),
  'closed at once': (s) => s.destroy(),
  'closed later': (s, l, n) => { s.write('ok\n'); setTimeout(() => s.end(), 200); },
  'stops answering': (s) => { s.write('ok\n'); s.quiet = true; },
  'nonsense': (s) => { s.write('ok\ncall x\ncall 1234567890\ncall\ncall  3\nhello\n'); },
  'a very long line': (s, l, n) => { s.write('ok\n'); if (!n) setTimeout(() => s.write('y'.repeat(5000)), 100); },
  'a call nobody is at': (s, l) => { if (l.includes(' host ')) s.write('ok\ncall 9\n'); else s.destroy(); },
};
const relay = (play) => new Promise((ok) => {
  const log = [], back = []; // what came back: all of one line together, however it was cut on the way
  let n = 0;
  const server = net.createServer((s) => {
    const k = n++;
    let b = '', first = true;
    s.say = (x) => log.push(`${first ? '' : ''}${x}`), s.on('error', () => {});
    s.back = (d) => { const was = back.find((x) => x.s === s); was ? was.b += d : back.push({ s, b: String(d) }); };
    s.phone = (t) => { s.write('ok\n'); setTimeout(() => s.write(t), 30); s.on('data', (d) => s.back(d)); };
    const hear = (d) => {
      b += d;
      for (let e; (e = b.indexOf('\n')) >= 0;) {
        const l = b.slice(0, e);
        b = b.slice(e + 1);
        if (first) { first = false; s.say(l); if (l.includes(' take ')) s.removeListener('data', hear); play(s, l, k); if (l.includes(' take ')) return; } else if (l === 'ping') { if (!s.pinged) s.pinged = true, s.say(l); if (!s.quiet) s.write('pong\n'); } else s.say(l);
      }
    };
    s.on('data', hear);
  });
  server.listen(0, '127.0.0.1', () => ok({ port: server.address().port, get log() { return [...log, ...back.map((x) => 'back ' + x.b.replace(/echo:/g, ''))]; }, end: () => server.close() }));
});
const tidy = (lines, port) => lines.map((l) => l.split(String(port)).join('PORT'));

async function today(addr, key) {
  const R = theirs(), said = [], echo = net.createServer((s) => { s.on('data', (d) => s.write(`echo:${d}`)); s.on('error', () => {}); });
  const say = () => said.push(JSON.stringify(R.view())), how = { server: { https: echo }, fp: 'ab12', onState: say };
  R.apply({ ...how, relay: { addr, key } });
  said.push(JSON.stringify(R.welcome() || null));
  R.apply({ ...how, relay: { addr, key } });
  await sleep(MS);
  said.push(`brought ${Number(R.RelayHost.addrs.has('127.0.0.1'))}`);
  R.apply({ ...how, relay: { addr: '', key: '' } });
  say(), said.push(JSON.stringify(R.welcome() || null));
  return said;
}
const ours = (addr, key) => new Promise((ok, no) => {
  const p = cp.spawn(prog, [addr, key, 'ab12', String(MS)], { stdio: ['ignore', 'pipe', 'inherit'] });
  let o = '';
  p.stdout.on('data', (d) => { o += d; });
  p.on('close', (c) => (c ? no(new Error(`ended ${c}`)) : ok(o.trim().split('\n'))));
});

(async () => {
  const R = theirs(), list = ['relay.example.com', 'a:1', 'a:0', 'a:65535', 'a:65536', 'a:000080', '[::1]:5000', '[::1]', '[::1', '[::1]x', '::1', 'http://x', 'a b', ' a.b ', '', ':5', 'a:', '-', 'x'.repeat(255), 'x'.repeat(256), 'ké:5', 'a/b'];
  for (let k = 0; k < many; k++) list.push(Array.from({ length: rnd(12) }, () => one([...'ab1.:[]-f9 \t/é~'])).join(''));
  const got = cp.spawnSync(prog, ['parse'], { input: list.map((v) => JSON.stringify(v)).join('\n') + '\n', encoding: 'utf8' }).stdout.trim().split('\n').map((l) => JSON.parse(l));
  list.forEach((v, k) => assert.deepStrictEqual(got[k], [R.parseAddr(v), R.cleanKey(v), R.idOf(v)], JSON.stringify(v)));
  let bad = 0;
  const check = async (name, run, left = 2) => { // the two may be stopped on either side of something in a busy moment: once more then
    try { const [a, b] = await Promise.all([run(today), run(ours)]); assert.deepStrictEqual(b, a); console.log('same', name); if (process.env.LOUD) console.log(a); } catch (e) { if (left) return check(name, run, left - 1); bad++; console.log('FAIL', name, e.message); }
  };
  await Promise.all([
    ...Object.entries(plays).map(([name, play]) => check(name, async (who) => {
      const r = await relay(play), said = await who(`127.0.0.1:${r.port}`, name === 'good' ? ' a key é' : '');
      await sleep(100);
      r.end();
      return { said: tidy(said, r.port), heard: tidy(r.log, r.port).sort() };
    })),
    check('nobody there', async (who) => tidy(await who('127.0.0.1:1', 'k'), 0)),
    check('by name', async (who) => { const r = await relay(plays.good), said = await who(`localhost:${r.port}`, ''); r.end(); return { said: tidy(said, r.port), heard: tidy(r.log, r.port).sort() }; }),
    check('no such name', async (who) => (await who('no-such-computer.invalid', '')).map((l) => l.replace('EAI_AGAIN', 'ENOTFOUND'))),
  ]);
  console.log(bad ? `${bad} differ, seed ${seed}` : `your own relay: ${list.length} addresses and ${Object.keys(plays).length + 3} relays the same, seed ${seed}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
