// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Everything through one port (oneport.h) against shared/oneport.js: sessions and the relay on the same port, and which
// offers get the relay. As server.js, whose clients these are; `mesh`: the host for several devices.
// WS_MODULE=<folder of ws> node engine/test/oneport.js <program> [only this] [mesh]
'use strict';

process.env.ONE_PORT = '1';
const assert = require('assert');
const crypto = require('crypto');
const net = require('net');
const os = require('os');
const S = require('./server.js');
const { Host, pair, again, sleep, CLIENT } = S;
const mesh = process.argv[4] === 'mesh';
if (mesh) Host.js = 'meshhost.js';
const nic = (Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal) || {}).address;

const ask = (host, bytes, at = '127.0.0.1', wait = 1500) => new Promise((ok) => {
  const s = net.connect(host.port, at), t0 = Date.now(); let got = Buffer.alloc(0);
  const end = (how) => { clearTimeout(t); s.destroy(); ok([how, got, Date.now() - t0]); };
  const t = setTimeout(() => end('open'), wait);
  s.on('data', (d) => { got = Buffer.concat([got, d]); if (got.length >= 20 && got.length >= 20 + got.readUInt16BE(2)) end('answer'); });
  s.on('error', () => {}).on('close', () => end('closed'));
  if (bytes) { s.write(bytes.subarray(0, 1)); setTimeout(() => s.write(bytes.subarray(1)), 20); }
});
const attr = (t, v) => { const h = Buffer.alloc(4); h.writeUInt16BE(t, 0); h.writeUInt16BE(v.length, 2); return Buffer.concat([h, v, Buffer.alloc((4 - v.length % 4) % 4)]); };
function allocate(user, password) {
  const key = crypto.createHash('md5').update(`${user}:twindesk:${password}`).digest(), h = Buffer.alloc(20);
  let b = Buffer.concat([attr(0x19, Buffer.from([17, 0, 0, 0])), attr(6, Buffer.from(user))]);
  h.writeUInt16BE(3, 0); h.writeUInt32BE(0x2112a442, 4); crypto.randomBytes(12).copy(h, 8); h.writeUInt16BE(b.length + 24, 2);
  b = Buffer.concat([b, attr(8, crypto.createHmac('sha1', key).update(Buffer.concat([h, b])).digest())]);
  return Buffer.concat([h, b]);
}

const TESTS = {
  async 'sessions and the relay on one port'(host, say) {
    const c = await pair(host), d = await again(host, c.token), one = d.welcome.one;
    say(d.welcome); assert(/^[0-9a-f]{32}$/.test(one.p));
    const type = ([how, b]) => [how, b.length ? b.readUInt16BE(0) : 0];
    say(type(await ask(host, allocate(one.u, one.p)))); say(type(await ask(host, allocate(one.u, 'no')))); say(type(await ask(host, allocate('no', one.p))));
    say(type(await ask(host, Buffer.from([2, 1, 2, 3, 4, 5, 6, 7])))[0] !== 'answer'); say(type(await ask(host, Buffer.from('GET / HTTP/1.1\r\n\r\n')))[0] !== 'answer');
    const p = await pair(host, { id: 'two', name: 'Two', os: 'win' }); // sessions go on as ever beside it
    return [c, d, p];
  },
  async 'which offers get it'(host, say) {
    const c = await pair(host), who = async (opt) => { const d = await again(host, c.token, {}, opt); const l = []; for (const t of ['rtc.offer', 'rtc2.offer', 'audio.offer', 'mic.offer', 'cam.offer', 'phone.offer', 'rtc.answer']) { host.op('send', { m: { t, sdp: 'x' } }); const m = await d.got(t); if (m.ice) m.ice.iceServers[0].urls = m.ice.iceServers[0].urls.replace(`:${host.port}?`, ':<port>?'); l.push(m); } host.op('send', { m: { t: 'rtc.offer', ice: { own: 1 } } }); l.push(await d.got('rtc.offer')); say(l); return d; };
    const a = await who({}); say(a.log.some((m) => m.ice && m.ice.iceServers));
    if (!nic) return [c, a];
    const b = await who({ at: nic }); assert(b.log.some((m) => m.ice && m.ice.iceServers[0].urls === `turn:${nic}:<port>?transport=tcp`));
    return [c, a, b];
  },
  async 'one that says nothing goes after 15 seconds'(host, say) {
    const [how, , ms] = await ask(host, null, '127.0.0.1', 18000); say(how); assert(ms > 14000 && ms < 16500, `${ms} ms`);
    return [];
  },
};
module.exports = { TESTS, CLIENT, sleep };
if (require.main === module) S.all(Object.keys(TESTS).filter((n) => !S.only || n.includes(S.only)).flatMap((n) => ['linux', 'win', ...(mesh ? ['mac'] : [])].map((sys) => [n, sys])), TESTS);
