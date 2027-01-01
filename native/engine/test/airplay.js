// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The AirPlay receiver (engine/airplay*.cpp, playfair.cpp) against today's (shared/airplay): the same senders, over real connections, to both;
// and what each makes of property lists, network questions, names and keys, good and broken.
// node airplay.js airplay-test [scenes] [seed]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path'), dgram = require('dgram'), readline = require('readline');
const S = path.join(__dirname, '../../../shared');
const bplist = require(S + '/airplay/bplist.js'), { FairPlay } = require(S + '/airplay/fairplay.js'), { srvPort } = require(S + '/airplay/dacp.js');
const mdnshost = require(S + '/web/mdnshost.js');
let ifs = [];
const ipv4s = mdnshost.ipv4s;
mdnshost.ipv4s = () => (ifs || ipv4s());
const { Advertiser } = require(S + '/airplay/advertise.js');
const { AirPlayReceiver, dmapMeta } = require(S + '/airplay/receiver.js');
const [exe, scenes = 40, seed = 1] = [path.resolve(process.argv[2]), +(process.argv[3] || 40), +(process.argv[4] || Date.now() % 1e6)];
let s = seed >>> 0 || 1;
const rnd = (n) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; };
const chance = (p) => rnd(1000) < p * 1000, pick = (l) => l[rnd(l.length)], bytes = (n) => Buffer.from(Array.from({ length: n }, () => rnd(256)));
const fail = (what, js, cpp) => { console.log(`FAIL airplay, seed ${seed}: ${String(what).slice(0, 1500)}\n  js  ${JSON.stringify(js).slice(0, 1200)}\n  c++ ${JSON.stringify(cpp).slice(0, 1200)}`); process.exit(1); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (b) => Buffer.from(b).toString('hex');
console.log = ((log) => (...a) => { if (!/^\[airplay/.test(a[0])) log(...a); })(console.log); console.warn = () => {};

// ---- what needs no connection ----

function plain(v, room) {
  if (--room.n < 0) return '…';
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return { big: String(v) };
  if (typeof v === 'number') return Number.isInteger(v) && !v.isReal ? v : { n: String(v) };
  if (typeof v === 'string') return Buffer.from(v).toString(); // half a letter: ours writes what any text of bytes has for one
  if (typeof v !== 'object') return v;
  if (Buffer.isBuffer(v)) return { data: hex(v) };
  if (v instanceof Date) return { date: String(v.getTime()) };
  if (Array.isArray(v)) return v.map((x) => plain(x, room));
  return { dict: Object.keys(v).map((k) => [plain(k, { n: 1 }), plain(v[k], room)]) };
}
// A name that's a whole number (a spoilt byte may make one) comes first in JavaScript, by its size. The order means nothing in a plist.
function ordered(v) {
  if (Array.isArray(v)) return v.map(ordered);
  if (!v || typeof v !== 'object' || !Array.isArray(v.dict)) return v;
  const whole = (k) => /^(0|[1-9]\d{0,9})$/.test(k) && Number(k) < 2 ** 32 - 1, l = v.dict.map(([k, x]) => [k, ordered(x)]);
  return { dict: [...l.filter(([k]) => whole(k)).sort((p, q) => p[0] - q[0]), ...l.filter(([k]) => !whole(k))] };
}
const text = () => pick(['', 'a', 'name', 'Zoë', '日本', '😀 x', 'x'.repeat(rnd(40)), 'streams', 'é'.repeat(20)]);
function value(d) {
  switch (rnd(d > 3 ? 7 : 9)) {
    case 0: return pick([true, false, null]);
    case 1: return pick([0, 1, 14, 15, 255, 256, 65535, 65536, 4294967295, 4294967296, -1, -70000, 2 ** 53 - 1]);
    case 2: return BigInt.asIntN(64, bytes(8).readBigUInt64BE());
    case 3: return pick([0.5, 1 / 60, -2.25, 1e-300]);
    case 4: return bytes(pick([0, 3, 14, 15, 16, 300]));
    case 5: case 6: return text();
    case 7: return Array.from({ length: pick([0, 1, 3, 16]) }, () => value(d + 1));
    default: return Object.fromEntries(Array.from({ length: rnd(5) }, () => [pick(['a', 'streams', 'ekey', 'Zoë', '日']) + rnd(4), value(d + 1)]));
  }
}
const label = (t) => Buffer.concat([Buffer.from([Buffer.byteLength(t)]), Buffer.from(t)]);
const nameOf = (l) => Buffer.concat([...l.filter(Boolean).map(label), Buffer.from([0])]);
async function pure() {
  const p = cp.spawn(exe, ['pure'], { stdio: ['pipe', 'pipe', 'inherit'] }), lines = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  p.on('exit', (code, sig) => { if (code || sig) fail('it stopped', 0, code || sig); });
  const ask = async (q, js) => { p.stdin.write(JSON.stringify(q) + '\n'); const r = await lines.next(); const a = JSON.parse(r.value); if (JSON.stringify(a) !== JSON.stringify(js)) fail(JSON.stringify(q), js, a); };
  for (let k = 0; k < scenes * 12; k++) {
    let b = bplist.build(value(0));
    if (chance(0.5)) { b = Buffer.from(b); for (let n = 1 + rnd(3); n--;) b[chance(0.3) ? b.length - 1 - rnd(32) : 8 + rnd(b.length - 8)] = chance(0.5) ? rnd(256) : rnd(24); }
    if (chance(0.05)) b = b.subarray(0, rnd(b.length));
    if (chance(0.02)) b = bytes(rnd(90));
    let js = 'bad', odd = false;
    try {
      const v = bplist.parse(b), room = { n: 3000 };
      // Different on purpose: a name that isn't a text or a whole number makes the list a bad one. Today's writes it out as a text.
      const top = plain(v, room);
      let again = '';
      try { again = room.n > 0 ? hex(bplist.build(v)) : ''; } catch (_) { odd = true; }
      js = [top, again];
    } catch (_) {}
    if (odd) continue;
    p.stdin.write(JSON.stringify(['plist', hex(b)]) + '\n');
    const a = JSON.parse((await lines.next()).value);
    // Whole numbers that came as reals or in 16 bytes are written back as what they came as here; today's forgets.
    const same = (x, y) => { x = JSON.stringify(x).replace(/\{"n":"(-?\d+)"\}/g, '$1').replace(/\{"big":"(-?\d+)"\}/g, (m, n) => (BigInt(Number(n)) === BigInt(n) ? String(Number(n)) : m)).replace(/\{"n":"(-?[\d.]+e\+\d+)"\}/g, (m, n) => JSON.stringify(Number(n))); y = JSON.stringify(y).replace(/\{"n":"(-?\d+)"\}/g, '$1').replace(/\{"big":"(-?\d+)"\}/g, (m, n) => (BigInt(Number(n)) === BigInt(n) ? String(Number(n)) : m)).replace(/\{"n":"(-?[\d.]+e\+\d+)"\}/g, (m, n) => JSON.stringify(Number(n))); return x === y; };
    if (js === 'bad' || a === 'bad') { if (js !== a && !(a === 'bad' && /"dict"/.test(JSON.stringify(js)))) fail('plist ' + hex(b), js, a); continue; }
    if (!same(js[0], ordered(a[0]))) fail('plist ' + hex(b), js[0], a[0]);
    if (a[1] && js[1] && !same(plain(bplist.parse(Buffer.from(a[1], 'hex')), { n: 3000 }), plain(bplist.parse(Buffer.from(js[1], 'hex')), { n: 3000 }))) fail('written plist ' + hex(b), js[1], a[1]);
  }
  for (let k = 0; k < scenes * 5; k++) { // written the same, byte for byte
    const v = value(0), b = bplist.build(v);
    if (/"n":"-?\d+"/.test(JSON.stringify(plain(v, { n: 1e5 })))) continue;
    if (JSON.stringify(v, (_, x) => (typeof x === 'bigint' && x < 2n ** 53n && x > -(2n ** 53n) ? 'SMALL' : typeof x === 'bigint' ? 0 : x)).includes('SMALL')) continue;
    p.stdin.write(JSON.stringify(['plist', hex(b)]) + '\n');
    const a = JSON.parse((await lines.next()).value);
    if (a[1] && a[1] !== hex(b)) fail('built', hex(b), a[1]);
  }
  for (let k = 0; k < scenes * 5; k++) {
    const item = (d) => { const t = pick(['minm', 'asar', 'asal', 'mlit', 'abcd']), v = t === 'mlit' && d < 6 ? Buffer.concat(Array.from({ length: rnd(4) }, () => item(d + 1))) : pick([Buffer.from(text()), Buffer.from('é'.repeat(150) + '😀'.repeat(60)), bytes(rnd(9))]); const h = Buffer.alloc(8); h.write(t, 0, 'latin1'); h.writeUInt32BE(chance(0.05) ? rnd(2 ** 31) : v.length, 4); return Buffer.concat([h, v]); };
    const b = Buffer.concat(Array.from({ length: rnd(4) }, () => item(0))), m = dmapMeta(b);
    // Different on purpose: a title cut in the middle of an emoji loses it whole.
    await ask(['dmap', hex(b)], [m.title, m.artist, m.album].map((x) => x.replace(/[\ud800-\udbff]$/, '')));
  }
  for (let k = 0; k < scenes * 5; k++) { // FairPlay
    const f = new FairPlay(), msgs = Array.from({ length: rnd(4) }, () => { const b = bytes(pick([16, 164, 164, 12, 40, 0])); if (b.length > 14 && chance(0.9)) b[4] = 3, b[14] = rnd(5), b[12] = rnd(5); return b; }), e = bytes(pick([72, 72, 72, 71]));
    const js = msgs.map((b) => { const r = f.setup(b); return r ? hex(r) : null; });
    try { js.push(hex(f.decrypt(e))); } catch (_) { js.push('bad'); }
    await ask(['fp', msgs.map(hex), hex(e)], js);
  }
  const quest = (n, type, qu) => Buffer.concat([n, Buffer.from([0, type, qu ? 0x80 : 0, 1])]);
  for (let k = 0; k < scenes * 8; k++) {
    const o = { name: pick(['Test PC', 'Zoë’s PC', 'a.b PC', 'x'.repeat(70)]), host: 'twindesk-ap-aabbcc', port: 7000 + rnd(9), airplayTxt: { model: 'AppleTV3,2', pk: 'ab'.repeat(rnd(140)) }, raopTxt: { am: 'AppleTV3,2' } };
    o.raopName = `AABBCCDDEEFF@${o.name}`;
    const adv = new Advertiser(o), sent = [];
    let by = '';
    adv.sock = { send: (b, port, to) => { sent.push([hex(b), to === '224.0.0.251' ? by : '', to === '224.0.0.251' ? '' : to, port]); by = ''; }, setMulticastInterface: (i) => { by = i; } };
    const r = adv._records('192.168.8.20', 4500), g = adv._records('192.168.8.20', 0);
    await ask(['hello', o, '192.168.8.20'], [hex(adv._packet([...r.svcs.flatMap((x) => [x.ptr, x.srv, x.txt]), r.a])), hex(adv._packet(g.svcs.flatMap((x) => [x.ptr, x.srv, x.txt])))]);
    ifs = pick([[], [{ address: '192.168.8.20', netmask: '255.255.255.0' }], [{ address: '10.0.0.5', netmask: '255.0.0.0' }, { address: '192.168.8.20', netmask: '255.255.255.0' }]]);
    const names = [['_airplay', '_tcp', 'local'], ['_AirPlay', '_TCP', 'local'], ['_raop', '_tcp', 'local'], [o.name.slice(0, 63), '_airplay', '_tcp', 'local'], [o.raopName.slice(0, 63), '_raop', '_tcp', 'local'], ['_services', '_dns-sd', '_udp', 'local'], [o.host, 'local'], ['_http', '_tcp', 'local']].filter((l) => l.every((x) => Buffer.byteLength(x) < 64));
    const qs = Array.from({ length: rnd(5) }, () => quest(nameOf(pick(names)), pick([12, 12, 33, 16, 1, 255, 28]), chance(0.3)));
    let q = Buffer.concat([Buffer.from([rnd(256), rnd(256), chance(0.05) ? 0x84 : 0, 0, 0, qs.length + (chance(0.1) ? 1 : 0), 0, 0, 0, 0, 0, 0]), ...qs, ...(qs.length && chance(0.3) ? [quest(Buffer.from([0xc0, 12]), 12, false)] : [])]);
    if (qs.length && chance(0.3)) q[5]++;
    if (chance(0.1)) q = q.subarray(0, rnd(q.length));
    const from = pick(['192.168.8.33', '10.2.3.4', '172.16.0.1']), port = pick([5353, 5353, 40000]);
    adv._query(q, { address: from, port });
    await ask(['ask', o, hex(q), from, port, ifs], sent);
  }
  for (let k = 0; k < scenes * 8; k++) {
    const id = pick(['A1B2', 'ff00']), srv = (i, port) => { const d = Buffer.concat([Buffer.from([0, 0, 0, 0, port >> 8, port & 255]), nameOf(['x', 'local'])]); return Buffer.concat([nameOf([`iTunes_Ctrl_${i}`, '_dacp', '_tcp', 'local']), Buffer.from([0, 33, 0x80, 1, 0, 0, 0, 120, 0, d.length]), d]); };
    const rr = Array.from({ length: rnd(4) }, () => (chance(0.7) ? srv(pick(['A1B2', 'FF00', 'zz']), 1 + rnd(65535)) : Buffer.concat([nameOf(['a']), Buffer.from([0, 1, 0, 1, 0, 0, 0, 9, 0, 4, 1, 2, 3, 4])]))), qd = rnd(2);
    let b = Buffer.concat([Buffer.from([0, 0x2a, 0x84, 0, 0, qd, 0, rr.length, 0, 0, 0, 0]), ...(qd ? [quest(nameOf(['q', 'local']), 33)] : []), ...rr]);
    if (chance(0.3) && b.length > 13) { b = Buffer.from(b); b[12 + rnd(b.length - 12)] = rnd(256); }
    if (chance(0.2)) b = b.subarray(0, rnd(b.length + 1));
    await ask(['srv', hex(b), id], srvPort(b, id));
  }
  p.stdin.end();
  ifs = null;
}

// ---- senders ----

const rawPub = (k) => Buffer.from(crypto.createPublicKey(k).export({ format: 'jwk' }).x, 'base64url');
const okp = (crv, x) => crypto.createPublicKey({ key: { kty: 'OKP', crv, x: Buffer.from(x).toString('base64url') }, format: 'jwk' });
const sha512 = (...p) => { const h = crypto.createHash('sha512'); for (const x of p) h.update(x); return h.digest(); };
const pk = bplist.build;

// One receiver: its events in order, and how it's told.
async function today(dir) {
  const rx = new AirPlayReceiver({ name: 'Test PC', dir, port: 0 }), ev = [];
  rx.wantPort = 0;
  const on = (e, fn) => rx.on(e, (v) => ev.push([e, ...fn(v)]));
  on('session', (i) => [i.name, i.model, i.ip, i.mirroring]);
  on('config', (c) => [hex(c.avcC), c.codec, c.width || 0, c.height || 0]);
  on('frame', (f) => [crypto.createHash('sha256').update(f.data).digest('hex'), f.key]);
  on('audio', (a) => [a.ct, a.spf, hex(a.data), a.seq]);
  on('volume', (v) => [String(v)]);
  on('meta', (m) => [m.title, m.artist, m.album]);
  on('art', (a) => (a ? [hex(a.data), a.type] : []));
  on('progress', (p) => [p.position, p.duration]);
  on('flush', () => []); on('end', () => []);
  on('change', () => { const v = rx.view(); return [v.on, v.error, v.name, v.session ? v.session.name : null, v.port > 0]; });
  ifs = [];
  await rx.start();
  rx.adv.stop(false); rx.adv.start = () => {};
  const tell = async (c) => { if (c === 'end') rx.end(); else if (c === 'stop') rx.stop(); else rx.allowMusic = c === 'music'; ev.push(['did', c]); };
  return { port: rx.port, ev, tell, over: async () => rx.stop() };
}
async function ours(dir) {
  const p = cp.spawn(exe, [dir], { stdio: ['pipe', 'pipe', 'inherit'] }), ev = [];
  let port = 0, over = false, gone;
  const exit = new Promise((r) => { gone = r; });
  p.on('exit', (code, sig) => { if (!over || code || sig) fail('the receiver stopped', 0, code || sig); gone(); });
  readline.createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m[0] === 'port') { port = m[1]; ev.push(['change', true, '', 'Test PC', null, true]); } else ev.push(m); });
  while (!port) await wait(2);
  const tell = async (c) => { const n = ev.length; p.stdin.write(c + '\n'); while (!ev.slice(n).some((x) => x[0] === 'did')) await wait(1); };
  return { exe: true, port, ev, tell, over: async () => { over = true; p.stdin.end(); await exit; } };
}

class Sender {
  constructor(rx, r) { this.rx = rx; this.r = r; this.buf = Buffer.alloc(0); this.got = []; this.cseq = 0; this.waiting = null; this.shut = false; }
  open() {
    this.sock = net.connect(this.rx.port, '127.0.0.1');
    this.sock.setNoDelay(true);
    this.sock.on('error', () => {});
    this.sock.on('close', () => { this.shut = true; if (this.waiting) this.waiting(null); });
    this.sock.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.look(); });
    return new Promise((r) => { this.sock.once('connect', r); this.sock.once('error', r); });
  }
  look() {
    const end = this.buf.indexOf('\r\n\r\n');
    if (end < 0) return;
    const head = this.buf.toString('latin1', 0, end), len = Number((/content-length:\s*(\d+)/i.exec(head) || [0, 0])[1]);
    if (this.buf.length < end + 4 + len) return;
    const m = { status: Number(head.split(' ')[1]), head, body: Buffer.from(this.buf.subarray(end + 4, end + 4 + len)) };
    this.buf = this.buf.subarray(end + 4 + len);
    const w = this.waiting; this.waiting = null;
    if (w) w(m); else this.got.push(m);
  }
  async req(method, uri, body = Buffer.alloc(0), extra = {}, cut = []) {
    (this.trail ||= []).push([method, uri, body.length, cut]);
    if (this.shut) return null;
    const h = { CSeq: ++this.cseq, ...extra, 'Content-Length': body.length };
    const all = Buffer.concat([Buffer.from(`${method} ${uri} RTSP/1.0\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`, 'latin1'), body]);
    const answer = this.got.length ? Promise.resolve(this.got.shift()) : new Promise((r) => { this.waiting = r; });
    let at = 0;
    for (const c of cut) { if (at + c < all.length) { this.sock.write(all.subarray(at, at += c)); await wait(1); } }
    this.sock.write(all.subarray(at));
    let late; const m = await Promise.race([answer, new Promise((r) => { late = setTimeout(r, 20000); }).then(() => fail(`no answer to ${method} ${uri}, which: ${this.rx.exe ? 'c++' : 'js'}, after ${JSON.stringify(this.trail).slice(-1500)}`, 0, 0))]);
    clearTimeout(late);
    if (method === 'TEARDOWN') for (let j = 0; j < 100 && !this.shut; j++) await wait(1); // most end the connection right after the answer: not raced with
    return m;
  }
}
// An answer as it's compared: ports and what each side makes at random are taken out.
const said = (m, keep) => { if (!m) return 'shut'; let b = hex(m.body); if (/binary-plist/.test(m.head)) b = JSON.stringify(plain(bplist.parse(m.body), { n: 5000 })).replace(/"((?:data|control|timing)Port)",(\d+)/g, (x, k, n) => `"${k}",${n > 0 ? 'some' : 0}`); return [m.head, keep ? `${m.body.length}` : b]; };

// The scene: a list of steps drawn once, done by a sender to each of the two.
function draw() {
  const steps = [];
  const add = (...a) => steps.push(a);
  const who = () => rnd(3), cut = () => (chance(0.3) ? Array.from({ length: rnd(4) }, () => 1 + rnd(200)) : []);
  for (let n = 25 + rnd(30); n--;) {
    const w = who();
    switch (rnd(22)) {
      case 0: add('req', w, 'GET', '/info', '', {}, cut()); break;
      case 1: add('req', w, 'GET', '/info', hex(pk({ qualifier: [pick(['txtAirPlay', 'txtRAOP', 'x', 5])] })), { 'Content-Type': 'application/x-apple-binary-plist' }, cut()); break;
      case 2: add('pair', w, chance(0.2)); break;
      case 3: { const b = bytes(16); b[4] = chance(0.9) ? 3 : 2; b[14] = rnd(5); add('req', w, 'POST', '/fp-setup', hex(b), {}, cut()); break; }
      case 4: case 5: case 6: case 7: add('start', w, chance(0.7), { name: pick(['Ann’s iPhone', undefined, '', 'é'.repeat(100), 7]), model: pick(['iPhone15,2', undefined]) }, chance(0.1) ? 8 : 16, cut()); break;
      case 8: case 9: case 10: add('mirror', w, pick([5, -3, { big: String(BigInt.asIntN(64, bytes(8).readBigUInt64BE())) }, 0])); break;
      case 11: case 12: add('sound', w, pick([2, 4, 8]), pick([352, 480]), Array.from({ length: 1 + rnd(4) }, () => hex(bytes(pick([1, 16, 37, 64, 200]))))); break;
      case 13: case 14: case 15: {
        const nal = (t, len) => { const b = Buffer.alloc(4 + len, rnd(256)); b.writeUInt32BE(chance(0.03) ? 0 : len, 0); b[4] = t; return b; };
        const packs = Array.from({ length: 1 + rnd(6) }, () => (chance(0.2) ? [1, hex(Buffer.concat([Buffer.from([chance(0.9) ? 1 : 2, 0x64, 0, 0x1f, 0xff, 0xe1]), bytes(rnd(30))])), pick([1170, 0, 0.4]), pick([2532, 0]), 390, 844] : chance(0.1) ? [pick([2, 5]), hex(bytes(rnd(9))), 0, 0, 0, 0] : [0, hex(Buffer.concat(Array.from({ length: 1 + rnd(3) }, () => nal(pick([0x65, 0x41, 0x06, 0x25]), 1 + rnd(3000))))), 0, 0, 0, 0]));
        add('frames', w, packs, 1 + rnd(5000)); break;
      }
      case 16: add('req', w, 'SET_PARAMETER', 'rtsp://x/1', hex(Buffer.from(pick(['volume: -12.5\r\n', 'volume: -144.000000\r\n', 'volume:-1.2.3', 'volume: x volume: 0', 'progress: 100/44200/4410100\r\n', 'progress: 4294967000/1000/90000', 'progress: 1/2', 'volume:-20\r\nprogress: 1/2/3', '']))), { 'Content-Type': pick(['text/parameters', 'text/parameters', undefined]) }, cut()); break;
      case 17: add('req', w, 'SET_PARAMETER', '/x', pick(['', hex(bytes(40))]), { 'Content-Type': pick(['image/jpeg', 'image/none', 'application/x-dmap-tagged', 'Image/PNG']), 'DACP-ID': 'A1B2', 'Active-Remote': '123' }, cut()); break;
      case 18: { const [m, u] = pick([['OPTIONS', '*'], ['RECORD', '/1'], ['FLUSH', '/1'], ['ANNOUNCE', '/1'], ['POST', '/feedback'], ['POST', '/command?x=1'], ['POST', '/audioMode'], ['GET', '/x'], ['PAUSE', '/1'], ['POST', 'rtsp://h/pair-setup'], ['GET', 'rtsp://1.2.3.4']]); add('req', w, m, u, '', {}, cut()); break; }
      case 19: add('req', w, 'GET_PARAMETER', '/1', hex(Buffer.from(pick(['volume\r\n', 'x']))), {}, cut()); break;
      case 20: { const t = pick([[110], [96], [110, 96], [], null, [5]]); add('teardown', w, t); break; }
      default: pick([() => add('tell', 'end'), () => add('tell', pick(['music', 'nomusic'])), () => add('cut', w), () => add('raw', w, pick(['X\r\n\r\n', 'GET /info RTSP/1.0\r\nContent-Length: abc\r\n\r\n', 'GET /info RTSP/1.0\r\nContent-Length: 9999999\r\n\r\n', 'y'.repeat(20000), 'GET /info HTTP/1.1\r\n\r\n', 'SETUP / RTSP/1.0\r\nContent-Length: 3\r\n\r\nabc', '\r\n\r\n'])), () => add('req', w, 'SETUP', '/1', hex(pk(pick([null, [], 5, { streams: [{ type: 110 }] }, { ekey: Buffer.alloc(72), eiv: Buffer.alloc(16) }, { ekey: 5, eiv: 6 }]))), {}, [])])();
    }
  }
  return steps;
}
const m2 = (mode) => { const b = crypto.createHash('sha512').update('key' + mode).digest(), a = Buffer.concat([b, b, b]).subarray(0, 164); a[4] = 3; a[12] = mode; return a; };
async function play(rx, steps) {
  const peers = [], log = [];
  const at = async (k) => { let p = peers[k]; if (!p || p.shut) { p = peers[k] = new Sender(rx); await p.open(); } return p; };
  const marks = async (n) => { for (let k = 0; k < 1500 && rx.ev.length < n; k++) await wait(1); };
  let k = 0;
  for (const [what, a, ...v] of steps) {
    k++;
    const p = what === 'tell' ? null : await at(a), from = rx.ev.length;
    let out = null;
    if (what === 'tell') await rx.tell(a);
    else if (what === 'req') out = said(await p.req(v[0], v[1], Buffer.from(v[2], 'hex'), Object.fromEntries(Object.entries(v[3]).filter((x) => x[1] != null)), v[4]), false);
    else if (what === 'raw') {
      const n = p.got.length; p.sock.write(v[0]); (p.trail ||= []).push(['raw', v[0].slice(0, 80)]);
      for (let j = 0; j < 1000 && !p.shut && p.got.length === n; j++) await wait(1);
      if (p.got.length > n) for (let j = 0; j < 100 && !p.shut; j++) await wait(1); // some end it right after the answer: not raced with
      out = p.got.length > n ? said(p.got.pop()) : p.shut ? 'shut' : 'nothing';
    } else if (what === 'cut') { p.sock.destroy(); p.shut = true; await wait(25); }
    else if (what === 'pair') {
      const ed = crypto.generateKeyPairSync('ed25519'), x = crypto.generateKeyPairSync('x25519'), pub = (await p.req('POST', '/pair-setup', rawPub(ed.privateKey))).body;
      const r = await p.req('POST', '/pair-verify', Buffer.concat([Buffer.from([1, 0, 0, 0]), rawPub(x.privateKey), rawPub(ed.privateKey)]));
      const theirs = r.body.subarray(0, 32), secret = crypto.diffieHellman({ privateKey: x.privateKey, publicKey: okp('X25519', theirs) });
      const ctr = crypto.createCipheriv('aes-128-ctr', sha512('Pair-Verify-AES-Key', secret).subarray(0, 16), sha512('Pair-Verify-AES-IV', secret).subarray(0, 16));
      const good = crypto.verify(null, Buffer.concat([theirs, rawPub(x.privateKey)]), okp('Ed25519', pub), ctr.update(r.body.subarray(32)));
      let sig = crypto.sign(null, Buffer.concat([rawPub(x.privateKey), theirs]), ed.privateKey);
      if (v[0]) sig = Buffer.alloc(64, 7);
      const r2 = await p.req('POST', '/pair-verify', Buffer.concat([Buffer.alloc(4), ctr.update(sig)]));
      if (r2.status === 200) p.secret = secret;
      out = [hex(pub), r.body.length, good, said(r2)];
    } else if (what === 'start') {
      const [mirroring, names, ivLen, cut] = v, msg = m2(k % 4), ekey = Buffer.concat([msg, msg]).subarray(9, 81), eiv = msg.subarray(20, 20 + ivLen);
      await p.req('POST', '/fp-setup', msg);
      const f = new FairPlay(); f.setup(msg);
      const m = await p.req('SETUP', 'rtsp://x/1', pk({ ekey, eiv, timingPort: 0, ...names, ...(mirroring ? { isScreenMirroringSession: true } : {}) }), {}, cut);
      if (m && m.status === 200) { p.key = f.decrypt(ekey); if (p.secret) p.key = sha512(p.key, p.secret).subarray(0, 16); p.iv = eiv; }
      out = said(m);
    } else if (what === 'mirror') {
      const id = v[0] && v[0].big ? BigInt(v[0].big) : v[0], m = await p.req('SETUP', '/1', pk({ streams: [{ type: 110, streamConnectionID: id }] }));
      out = said(m);
      if (m && m.status === 200) {
        if (p.ms) p.ms.destroy();
        const name = BigInt.asUintN(64, BigInt(id)).toString(), port = bplist.parse(m.body).streams[0].dataPort;
        p.enc = crypto.createCipheriv('aes-128-ctr', sha512('AirPlayStreamKey' + name, p.key).subarray(0, 16), sha512('AirPlayStreamIV' + name, p.key).subarray(0, 16));
        const ms = p.ms = net.connect(port, '127.0.0.1'); ms.on('error', () => {}); ms.on('close', () => { ms.shut = true; });
        await new Promise((r) => { ms.once('connect', r); ms.once('error', r); });
      }
    } else if (what === 'sound') {
      const m = await p.req('SETUP', '/1', pk({ streams: [{ type: 96, ct: v[0], spf: v[1], controlPort: 0 }] }));
      out = said(m);
      // A short iv stops today's whole app at the first packet; here there's no sound.
      if (m && m.status === 200 && p.iv.length === 16) {
        const port = bplist.parse(m.body).streams[0].dataPort, us = dgram.createSocket('udp4');
        let n = rx.ev.length;
        for (const [q, b] of v[2].map((x) => Buffer.from(x, 'hex')).entries()) {
          const c = crypto.createCipheriv('aes-128-cbc', p.key, p.iv), whole = b.length & ~15; c.setAutoPadding(false);
          const h = Buffer.alloc(12); h[0] = 0x80; h[1] = 0x60; h.writeUInt16BE(q + 65530 & 0xffff, 2);
          us.send(Buffer.concat([h, c.update(b.subarray(0, whole)), b.subarray(whole)]), port, '127.0.0.1');
          await marks(++n);
        }
        us.close();
      }
    } else if (what === 'frames' && p.ms && !p.ms.shut) {
      const packs = v[0].map(([t, h, w1, h1, w2, h2]) => { const body = Buffer.from(h, 'hex'), x = Buffer.alloc(128); x.writeUInt32LE(body.length, 0); x[4] = t; x.writeFloatLE(w1, 56); x.writeFloatLE(h1, 60); x.writeFloatLE(w2, 40); x.writeFloatLE(h2, 44); return Buffer.concat([x, t === 0 ? p.enc.update(body) : body]); });
      const all = Buffer.concat(packs);
      for (let j = 0; j < all.length; j += v[1]) p.ms.write(all.subarray(j, j + v[1]));
      await marks(from + v[0].filter(([t, h]) => t === 0 || (t === 1 && h.length >= 16 && h.startsWith('01'))).length);
    } else if (what === 'teardown') {
      out = said(await p.req('TEARDOWN', '/1', v[0] ? pk({ streams: v[0].map((type) => ({ type })) }) : Buffer.alloc(0)));
      if (!v[0] || !v[0].length) for (let j = 0; j < 400 && !p.shut; j++) await wait(1);
      if (v[0] && v[0].includes(110) && p.ms) { p.ms.destroy(); p.ms = null; }
    }
    if (what !== 'frames' && what !== 'sound') await wait(2);
    log.push([out, null]); log[log.length - 1].from = from;
  }
  await rx.tell('end'); await wait(15);
  for (const p of peers) if (p) { if (p.ms) p.ms.destroy(); p.sock.destroy(); }
  await wait(15);
  return log;
}

(async () => {
  await pure();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-airplay-'));
  let steps = 0, events = 0;
  const all = Array.from({ length: scenes }, draw), lanes = 4;
  await Promise.all(Array.from({ length: Math.min(lanes, all.length) }, async (_, lane) => {
    const d = path.join(dir, String(lane)); fs.mkdirSync(d);
    const js = await today(d), cc = await ours(d); // the same identity: today's made the file
    for (let k = lane; k < all.length; k += lanes) {
      const a = js.ev.length, b = cc.ev.length;
      await js.tell('music'); await cc.tell('music');
      const [x, y] = await Promise.all([play(js, all[k]), play(cc, all[k])]);
      const ea = js.ev.slice(a), eb = cc.ev.slice(b);
      for (let n = 0; n < x.length; n++) if (JSON.stringify(x[n]) !== JSON.stringify(y[n])) fail(`scene ${k}, step ${n}: ${JSON.stringify(all[k][n])}`, x[n], y[n]);
      for (let n = 0; n < Math.max(ea.length, eb.length); n++) if (JSON.stringify(ea[n]) !== JSON.stringify(eb[n])) fail(`scene ${k}, event ${n} of ${ea.length} and ${eb.length}, after ${JSON.stringify(all[k].filter((_, j) => x[j].from <= n + a).slice(-3))}`, ea.slice(n, n + 3), eb.slice(n, n + 3));
      steps += x.length; events += ea.length;
    }
    await js.tell('stop'); await cc.tell('stop'); await cc.over();
  }));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`airplay: ${scenes} scenes the same, ${steps} steps, ${events} things heard (seed ${seed})`);
  process.exit(0);
})().catch((e) => { console.log('FAIL airplay', seed, e); process.exit(1); });
