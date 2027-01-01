// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonenet.cpp against shared/phonenet.js: the switch, the phone and this computer's proxy setting (Windows' helper, gsettings, by hand),
// each answering when it likes; addresses taken apart; then the same requests through both for real, with a phone made up here.
// node phonenet.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const real = { connect: net.connect, createServer: net.createServer, setTimeout, clearTimeout, setInterval, clearInterval, now: Date.now, bytes: crypto.randomBytes };
const F = require('./fakenet.js');
const { N, clock } = F;
const [bin, count = '200', seed = '1'] = process.argv.slice(2);
const { int, pick, chance } = F.random(seed);
F.fakeClock();
F.fakeNet();
process.env.XDG_CURRENT_DESKTOP = 'ubuntu:GNOME';
let secrets = 0, said = [], env = {};
crypto.randomBytes = (n) => Buffer.from(String(++secrets).padStart(n * 2, '0'), 'hex');
const { PhoneNet, systemProxy, mac } = require(path.join(__dirname, '../../../shared/phonenet.js'));
N.say = (...l) => said.push(l);
const plain = (x) => JSON.parse(JSON.stringify(x));
const say = (...l) => said.push(plain(l));
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-net-'));
const files = [path.join(top, 'a/x/proxy.json'), path.join(top, 'b/x/proxy.json')];
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

let js = null, cpp = null, kind = '', asked = new Map(), asks = 0, trail = [];
function make() {
  const server = new EventEmitter();
  server.sendToClient = (m) => say('say', m);
  let phone = null;
  const hub = {
    server, save() {}, settings: { get phoneNet() { return env.on; }, set phoneNet(v) { env.on = v; say('set', v); } },
    get phone() { if (!env.peer) return null; if (!phone) phone = { address: '::ffff:192.168.1.9' }; return Object.assign(phone, { name: env.peer.name, transport: env.ble ? 'ble' : 'ip' }); },
  };
  const sysProxy = kind === 'win' ? systemProxy({ platform: 'win32', winHelper: ({ cmd, ...a }) => new Promise((ok, no) => { say('helper', cmd, Object.keys(a).length ? a : null); asked.set(++asks, [ok, no]); }) })
    : kind === 'gnome' ? systemProxy({ platform: 'linux', run: async (c, a) => { say('run', c, ...a); return { code: env.gsCode || 0, out: env.gs || '' }; } }) : null;
  const p = new PhoneNet(hub, { sysProxy, stateFile: files[0], log: (s) => say('log', s) });
  return { p, hub, server };
}
async function step(s, newEnv) {
  if (s[0] === 'message' && !env.peer) s = ['nothing'];
  trail.push(newEnv ? [s, newEnv] : s);
  said = [];
  if (newEnv) env = { ...newEnv };
  N.refuse = env.refuse || '';
  const [w, a, b, c] = s;
  let value = null;
  if (w === 'new') { F.reset(); N.refuse = env.refuse || ''; clock.timers = []; clock.now = b; secrets = asks = 0; asked.clear(); kind = a; js = make(); s = [w, a, b, files[1]]; }
  else if (w === 'pass') await F.pass(a);
  else if (w === 'end') js.p.close();
  else if (w === 'started' || w === 'stopped') js.p[w]();
  else if (w === 'message') js.server.emit('t:phonenet.state', a, js.hub.phone);
  else if (w === 'act') js.p.act(a, b);
  else if (w === 'url') { try { const u = new URL(a); if (u.protocol === 'http:') value = [u.hostname.replace(/^\[|\]$/g, ''), u.pathname, u.search, Number(u.port) || 80]; } catch {} }
  else if (w === 'helper') { const x = asked.get(a); asked.delete(a); if (x) b ? x[1](new Error(b)) : x[0](c); }
  for (let k = 0; k < 6; k++) await F.settle();
  const want = { said: plain(said), view: w === 'end' || w === 'url' ? null : plain(js.p.view), value };
  const got = await cpp.ask({ step: s, env: newEnv });
  if (w !== 'end') { want.file = read(files[0]); got.file = read(files[1]); }
  const A = JSON.stringify([want.said, want.view, want.value, want.file]), B = JSON.stringify([got.said, got.view, got.value, got.file]);
  if (A !== B) {
    let k = 0;
    while (A[k] === B[k]) k++;
    console.log(`FAIL phonenet, seed ${seed}, ${kind}, step ${trail.length}: ${JSON.stringify(trail.slice(-7)).slice(0, 1800)}\n js: …${A.slice(Math.max(0, k - 300), k + 500)}\nc++: …${B.slice(Math.max(0, k - 300), k + 500)}`);
    process.exit(1);
  }
}
const PREV = () => pick([{ enable: false, server: '', bypass: '', pac: '' }, { enable: true, server: 'proxy.corp:8080', bypass: '<local>', pac: '' }, { enable: 1, server: 5, pac: 'http://x/p.pac' }, null]);

async function scene() {
  const peer = { id: 'p1', name: pick(['Pixel', 'Pixel', '']) }, sys = pick(['win', 'win', 'gnome', 'none']);
  for (const f of files) { fs.rmSync(path.dirname(f), { recursive: true, force: true }); }
  if (chance(0.25)) { // as a crash left it
    const x = pick([JSON.stringify({ win: PREV() }), '{"gs":{"org.gnome.system.proxy mode":"\'none\'","org.gnome.system.proxy ignore-hosts":7}}', 'not json', '{}']);
    for (const f of files) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, x); }
  }
  const e = () => ({ peer: env.peer, on: env.on, ble: env.ble, gs: env.gs, gsCode: env.gsCode, refuse: env.refuse });
  await step(['new', sys, int(1, 1e6)], { peer, on: chance(0.6), ble: false, gs: pick(["'none'\n", '[]', ' 8080 ']), gsCode: 0, refuse: '' });
  await step(['started']);
  for (let i = int(12, 60); i--;) {
    const k = int(0, 99), waits = [...asked.keys()][0];
    if (waits && k < 45) await step(['helper', waits, chance(0.1) ? 'the helper isn’t there' : '', { proxy: PREV() }]);
    else if (k < 60) await step(['message', { t: 'phonenet.state', can: chance(0.92) ? true : pick([false, 1]), state: pick(['off', 'on', 'on', 'on', 'on', 'error', 'x']), why: pick([undefined, 'no network', 'w'.repeat(300)]), port: pick([4000, 4000, 4000, 4000, 0, 70000, 1.5, '80']), addrs: pick([['10.0.0.2'], [], undefined, ['x', '1.2.3.4', 5, '300.1.1.1']]), vpn: chance(0.3) }]);
    else if (k < 75) await step(['act', pick(['set', 'set', 'set', 'what']), { on: pick([true, false, 1, '']) }]);
    else if (k < 79) await step(['stopped']);
    else if (k < 83) await step(['nothing'], { ...e(), peer: chance(0.6) ? peer : null });
    else if (k < 86) await step(['started']);
    else if (k < 88) await step(['nothing'], { ...e(), ble: chance(0.3) });
    else if (k < 90) await step(['nothing'], { ...e(), refuse: chance(0.4) ? 'EADDRINUSE' : '' });
    else if (k < 92) await step(['nothing'], { ...e(), gsCode: chance(0.3) ? 1 : 0 });
    else await step(['pass', int(0, 20000)]);
  }
  await step(['end']);
}
async function urls() {
  const parts = [['http://', 'HTTP://', 'http:/', 'http:\\\\', 'http:', 'https://', 'ftp://', '', ' http://', 'ht\ttp://'], ['', '', '', 'u@', 'u:p@', 'a@b@'], ['example.com', 'EXAMPLE.com', 'a-b_c.x', 'ex%41mple.com', 'a b', '', '[::1]', '[2001:db8::1]', '[zz]', '10.0.0.7', 'x%zz', 'a^b'],
    ['', '', '', ':80', ':8080', ':', ':0', ':65535', ':65536', ':8x'], ['', '/', '/a/b', '/a/../b', '/a/./', '/..', '/a/%2e%2E/c', '/a//b', '\\x\\y', '/é ü', '/"<>`{}|', "/'~%", '/a/..', '/.', '/...', '/%41%zz'], ['', '', '?', '?a=1&b=é', "?'\"<> {}`", '?x#', '?a/../b\\'], ['', '', '#f', '#']];
  for (let i = 0; i < 400; i++) await step(['url', parts.map(pick).join('')]);
}

// ---- for real ----
function fakePhone() {
  const st = { token: '', opened: [] };
  const srv = real.createServer.call(net, (c) => {
    let buf = '';
    c.on('error', () => {});
    const onData = (d) => {
      buf += d.toString('latin1');
      const n = buf.indexOf('\n');
      if (n < 0) return;
      c.removeListener('data', onData);
      const [tag, nonce, host, port, got] = buf.slice(0, n).split(' '), rest = Buffer.from(buf.slice(n + 1), 'latin1');
      if (tag !== 'TDN1' || got !== mac(st.token, `c${nonce} ${host} ${port}`)) return void c.destroy();
      st.opened.push(`${host}:${port}`);
      if (host === 'refuse') return void c.end('ERR no route\n');
      if (host === 'odd') return void c.end('what?\n');
      if (host === 'gone') return void c.destroy();
      if (host === 'long') return void c.write('x'.repeat(300));
      const up = real.connect.call(net, Number(port), '127.0.0.1', () => { c.write('OK\nHI'.slice(0, host === 'hi' ? 5 : 3)); if (rest.length) up.write(rest); c.pipe(up); up.pipe(c); });
      up.on('error', () => c.destroy());
    };
    c.on('data', onData);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => { st.port = srv.address().port; ok(st); }));
}
async function forReal() {
  Object.assign(global, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout, setInterval: real.setInterval, clearInterval: real.clearInterval });
  Date.now = real.now; crypto.randomBytes = real.bytes; net.connect = real.connect; net.createServer = real.createServer;
  const big = Buffer.alloc(3e6, 'abcdefghij');
  const site = net.createServer((c) => { // says what it got back, then a lot
    let b = Buffer.alloc(0);
    c.on('error', () => {});
    c.on('data', (d) => { b = Buffer.concat([b, d]); const t = b.toString('latin1'); if (t.includes('ENDS')) c.end(t.includes('BIG') ? big : t); });
  });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  const to = site.address().port;
  // gsettings, made up: one file a key, and a log.
  const dir = path.join(top, 'gs');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'gsettings'), `#!/bin/sh\necho "$*" >> ${dir}/log\n[ "$1" = get ] && echo "'was'"\nexit 0\n`, { mode: 0o755 });
  const phones = [await fakePhone(), await fakePhone()];
  const server = new EventEmitter();
  server.sendToClient = (m) => { if (m.on) phones[0].token = m.token; };
  const hub = { settings: { phoneNet: true }, save() {}, server, phone: { name: 'P', address: '127.0.0.1', transport: 'ip' } };
  const p = new PhoneNet(hub, { log: () => {} });
  p.started();
  server.emit('t:phonenet.state', { can: true, state: 'on', port: phones[0].port, addrs: process.platform === 'darwin' ? ['127.0.0.1'] : ['127.0.0.2', '127.0.0.1'] }, hub.phone);
  while (!p.server) await new Promise((ok) => setTimeout(ok, 5));
  const unix = process.platform !== 'win32' && process.platform !== 'darwin';
  const child = cp.spawn(bin, [String(phones[1].port), ...(unix ? [dir] : [])], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` } });
  let out = '';
  const over = new Promise((ok) => child.on('close', ok));
  const port = await new Promise((ok) => child.stdout.on('data', (d) => { out += d; const l = out.split('\n')[0]; if (out.includes('\n') && !phones[1].token) { const m = JSON.parse(l); phones[1].token = m.token; ok(m.port); } }));
  const ask = (at, chunks) => new Promise((ok) => {
    const c = net.connect(at, '127.0.0.1'), got = [];
    const t = setTimeout(() => { got.push(Buffer.from('<still open>')); c.destroy(); }, 4000);
    c.on('connect', async () => { for (const x of chunks) { c.write(typeof x === 'string' ? Buffer.from(x, 'latin1') : x); await new Promise((r) => setTimeout(r, 25)); } });
    c.on('data', (d) => got.push(d)); c.on('error', () => {});
    c.on('close', () => { clearTimeout(t); ok(Buffer.concat(got)); });
  });
  const socks = (h) => Buffer.from([5, 1, 0, 3, h.length, ...Buffer.from(h), to >> 8, to & 255]);
  const H = `Host: x\r\nProxy-Connection: keep-alive\r\nKEEP-alive: 5\r\nProxy-Authorization: b\r\nX-A: é\r\n`;
  const all = [
    [`GET http://site:${to}/a/../b?q=1#z HTTP/1.1\r\n${H}\r\nENDS`], [`GET http://hi:${to}/ HTTP/1.0\r\nConnection: x\r\n\r\n`, 'more', 'ENDS'], [`GET http://si`, `te:${to}/`, ` HTTP/1.1\r\n\r`, `\nENDS`], [`GET http://site:${to}/ENDSBIG HTTP/1.1\r\n\r\n`],
    [`CONNECT site:${to} HTTP/1.1\r\nHost: x\r\n\r\n`, 'hello', 'ENDS'], [`CONNECT hi:${to} HTTP/1.1\r\n\r\nearly ENDS`], [`CONNECT [::1]:${to} HTTP/1.1\r\n\r\nENDS`], [`CONNECT site:${to} HTTP/1.1\r\n\r\n`, 'BIGENDS'], [`CONNECT site:${to} HTTP/1.1\r\n\r\n`, big.subarray(0, 1e6), 'ENDS'],
    ['CONNECT site HTTP/1.1\r\n\r\n'], ['CONNECT :5 HTTP/1.1\r\n\r\n'], ['CONNECT a:123456 HTTP/1.1\r\n\r\n'], ['CONNECT a!b:80 HTTP/1.1\r\n\r\n'], ['CONNECT site:0 HTTP/1.1\r\n\r\n'], ['CONNECT refuse:80 HTTP/1.1\r\n\r\n'], ['CONNECT odd:80 HTTP/1.1\r\n\r\n'], ['CONNECT gone:80 HTTP/1.1\r\n\r\n'], ['CONNECT long:80 HTTP/1.1\r\n\r\n'],
    ['GET / HTTP/1.1\r\n\r\n'], ['GET https://x/ HTTP/1.1\r\n\r\n'], ['GET\r\n\r\n'], ['x'.repeat(40000), 'y'.repeat(40000)], [`GET http://refuse/ HTTP/1.1\r\n\r\n`],
    [Buffer.from([5, 1, 0]), socks('site'), 'hello', 'ENDS'], [Buffer.concat([Buffer.from([5, 1, 0]), socks('hi'), Buffer.from('ENDS')])], [Buffer.from([5]), Buffer.from([2, 0]), Buffer.from([2, 5, 1, 0]), Buffer.from([1, 127, 0, 0, 1, to >> 8]), Buffer.from([to & 255]), 'ENDS'],
    [Buffer.from([5, 0]), Buffer.from([5, 1, 0, 4, ...Buffer.alloc(15), 1, to >> 8, to & 255]), 'ENDS'], [Buffer.from([5, 0]), Buffer.from([5, 2, 0, 1, 1, 1])], [Buffer.from([5, 0]), Buffer.from([5, 1, 0, 9, 1, 1])], [Buffer.from([5, 0]), socks('refuse')], [Buffer.from([5, 0]), socks('')],
  ];
  const res = await Promise.all(all.map(async (x) => {
    let a = await ask(p.port, x);
    for (let k = 0; k < 3 && a.includes('<still open>') && !/long:/.test(x[0]); k++) a = await ask(p.port, x); // today's loses what comes while it asks the phone, now and then
    const b = await ask(port, x);
    for (let k = 0; k < 5 && a.length && a.length < b.length && a.equals(b.subarray(0, a.length)); k++) a = await ask(p.port, x); // and the last of a big answer, when the phone's side closes first
    return [a, b];
  }));
  res.forEach(([a, b], k) => {
    if (/\/\/hi:|CONNECT hi:|\x02hi/.test(all[k].map((x) => x.toString('latin1')).join(''))) { // what came right with the phone's OK: today's loses it, ours doesn't
      const at = b.indexOf('HI');
      if (at < 0) { console.log(`FAIL phonenet: the first words are lost: ${b.toString('latin1').slice(0, 200)}`); process.exit(1); }
      if (!a.includes('HI')) b = Buffer.concat([b.subarray(0, at), b.subarray(at + 2)]);
    }
    if (!a.equals(b)) { console.log(`FAIL phonenet, for real, ${JSON.stringify(all[k].map((x) => x.toString('latin1').slice(0, 80)))}\n js ${a.length}: ${JSON.stringify(a.toString('latin1').slice(0, 400))}\nc++ ${b.length}: ${JSON.stringify(b.toString('latin1').slice(0, 400))}`); process.exit(1); } });
  const o = phones.map((x) => JSON.stringify([...new Set(x.opened)].sort()));
  if (unix && !fs.existsSync(path.join(dir, 'proxy.json'))) { console.log('FAIL phonenet: the proxy as it was isn’t kept'); process.exit(1); }
  child.stdin.end();
  await over;
  const v = JSON.parse(out.trim().split('\n').pop()), log = unix ? fs.readFileSync(path.join(dir, 'log'), 'utf8').trim().split('\n') : [];
  const put = log.slice(-8).every((l) => /^set \S+ \S+ 'was'$/.test(l)) && log.length === 23;
  if (o[0] !== o[1] || !(v.down > 6e6) || !(v.up > 1e6) || (unix && (!put || fs.existsSync(path.join(dir, 'proxy.json'))))) { console.log(`FAIL phonenet, for real, at the end: ${o}\n${JSON.stringify(v)}\n${log.join('\n')}`); process.exit(1); }
}

(async () => {
  process.on('exit', () => fs.rmSync(top, { recursive: true, force: true }));
  cpp = F.program(bin, 'phonenet', seed);
  const n = Number(count);
  for (let i = 0; i < n; i++) { trail = []; await scene(); }
  await urls();
  cpp.end();
  await forReal();
  console.log(`phonenet: ${n} scenes the same, and the same through both for real`);
  process.exit(0);
})();
