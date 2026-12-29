// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ByteQueue and the stream readers on it: the same packets however the bytes are cut, each in memory
// of its own; the sound worklets' ring as sample by sample; the H.264 units of hevc-h264.js.
'use strict';

const assert = require('assert');
const { test } = require('node:test');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const { ByteQueue } = require('../bytequeue.js');
const { NativeScreen } = require('../nativescreen.js');
const { HevcToH264, nals } = require('../hevc-h264.js');

let seed = 7; // the same run every time
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const cut = (b, most) => { const r = []; for (let i = 0; i < b.length;) { const n = 1 + rnd(most); r.push(b.subarray(i, i + n)); i += n; } return r; };

test('take and own give the bytes in order, whatever the pieces', () => {
  const all = crypto.randomBytes(20000);
  for (const most of [1, 3, 50, 5000, 30000]) {
    const q = new ByteQueue();
    const got = [];
    for (const c of cut(all, most)) {
      q.push(c);
      while (q.length > 100) got.push(Buffer.from(rnd(2) ? q.take(rnd(100)) : q.own(rnd(100))));
    }
    got.push(q.take(q.length));
    assert.strictEqual(q.length, 0);
    assert.ok(Buffer.concat(got).equals(all));
  }
  const q = new ByteQueue();
  q.push(Buffer.alloc(0));
  assert.strictEqual(q.take(0).length, 0);
  assert.throws(() => q.take(1), RangeError);
  q.push(Buffer.from('abc'));
  const mine = q.own(2);
  assert.strictEqual(mine.buffer.byteLength, 2, 'nothing else goes to a window with it');
});

// scrcpy's packets: a size, then frames, some of them empty or big.
function packets(n) {
  const out = [], want = [];
  const size = Buffer.alloc(12);
  size[0] = 0x80; size.writeUInt32BE(1080, 4); size.writeUInt32BE(2400, 8);
  out.push(size);
  for (let i = 0; i < n; i++) {
    const data = crypto.randomBytes(i === 0 ? 0 : i % 7 === 0 ? 300000 : rnd(9000));
    const flags = (i === 1 ? 1n << 62n : 0n) | (i % 7 === 0 ? 1n << 61n : 0n) | BigInt(i * 1000);
    const h = Buffer.alloc(12);
    h.writeBigUInt64BE(flags, 0); h.writeUInt32BE(data.length, 8);
    out.push(h, data);
    want.push({ config: i === 1, key: i % 7 === 0, pts: i * 1000, data });
  }
  return { bytes: Buffer.concat(out), want };
}

test('the phone’s screen (nativescreen.js): the same frames in any pieces', () => {
  const { bytes, want } = packets(40);
  for (const most of [5, 1000, 65536, 1 << 20]) {
    const s = new NativeScreen({ current: null, sendToClient() {} }, {});
    const got = [];
    let size = null;
    s.on('video', (p) => got.push(p));
    s.on('size', (x) => { size = x; });
    const req = Object.assign(new EventEmitter(), { destroy() {} });
    s._stream(req, { end() {} });
    for (const c of cut(bytes, most)) req.emit('data', c);
    assert.deepStrictEqual(size, { width: 1080, height: 2400 });
    assert.strictEqual(got.length, want.length);
    got.forEach((p, i) => { assert.ok(p.data.equals(want[i].data)); assert.deepStrictEqual([p.config, p.key, p.pts], [want[i].config, want[i].key, want[i].pts]); });
  }
});

for (const app of ['linux', 'windows', 'mac']) {
  const scrcpy = require(`../../${app}/scrcpy.js`);
  test(`${app}/scrcpy.js: exact reads, asked for before and after the bytes come`, async () => {
    const sock = Object.assign(new EventEmitter(), { resume() {} });
    const read = scrcpy.Session.prototype._reader.call(null, sock);
    const all = crypto.randomBytes(200000);
    const pieces = cut(all, 20000);
    const got = [];
    const reads = (async () => { for (let left = all.length; left > 0;) { const n = Math.min(left, 1 + rnd(30000)); got.push(Buffer.from(await read(n, rnd(2) === 1))); left -= n; } })();
    for (const p of pieces) { sock.emit('data', p); if (rnd(2)) await new Promise((r) => setImmediate(r)); }
    await reads;
    assert.ok(Buffer.concat(got).equals(all));
    const end = read(1);
    sock.emit('close');
    await assert.rejects(end);
  });

  test(`${app}/scrcpy.js: the sealed relay stream opens, and a changed byte ends it`, async () => {
    const key = crypto.randomBytes(32), salt = crypto.randomBytes(16);
    const k = crypto.createHmac('sha256', key).update(salt).digest().subarray(0, 16);
    const plain = [crypto.randomBytes(3), crypto.randomBytes(150000), crypto.randomBytes(1), crypto.randomBytes(70000)];
    const seal = (p, i) => {
      const nonce = Buffer.alloc(12); nonce[0] = 1; nonce.writeBigUInt64BE(BigInt(i), 4);
      const c = crypto.createCipheriv('aes-128-gcm', k, nonce);
      const ct = Buffer.concat([c.update(p), c.final(), c.getAuthTag()]);
      const h = Buffer.alloc(4); h.writeUInt32BE(ct.length, 0);
      return Buffer.concat([h, ct]);
    };
    for (const broken of [false, true]) {
      const wire = Buffer.concat([salt, ...plain.map(seal)]);
      if (broken) wire[wire.length - 30] ^= 1; // in the last frame
      const server = net.createServer((c) => { c.on('error', () => {}); c.setNoDelay(true); (async () => { for (const p of cut(wire, 40000)) { c.write(p); await new Promise((r) => setImmediate(r)); } if (!broken) c.end(); })(); });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const s = await scrcpy.connectSealed({ host: '127.0.0.1', port: server.address().port, key });
      const got = [];
      s.on('data', (d) => got.push(d));
      s.on('error', () => {});
      await new Promise((r) => s.once('close', r));
      server.close();
      assert.ok(Buffer.concat(got).equals(Buffer.concat(broken ? plain.slice(0, 3) : plain)));
    }
  });

  test(`${app}/pcm-worklet.js: plays what the ring played sample by sample`, () => {
    let Player = null;
    const src = fs.readFileSync(path.join(__dirname, '..', '..', app, 'pcm-worklet.js'), 'utf8');
    vm.runInNewContext(src, { AudioWorkletProcessor: class { constructor() { this.port = {}; } }, registerProcessor: (_n, c) => { Player = c; }, Float32Array, Math });
    const max = Number(/const max = (\d+)/.exec(src)[1]), keep = Number(/this\.n - (\d+)/.exec(src)[1]), prime = Number(/this\.n >= (\d+)/.exec(src)[1]);
    const cap = 48000;
    const a = new Player();
    const b = { buf: new Float32Array(cap * 2), r: 0, w: 0, n: 0, primed: false };
    let x = 0;
    for (let step = 0; step < 6000; step++) {
      if (rnd(100) < (step % 1500 < 700 ? 34 : 22)) {
        const f = new Float32Array((rnd(50) === 0 ? rnd(60000) : rnd(1200)) * 2 + rnd(2)).map(() => ++x % 100003);
        a.push(f);
        for (let i = 0; i < f.length >> 1; i++) { b.buf[b.w * 2] = f[i * 2]; b.buf[b.w * 2 + 1] = f[i * 2 + 1]; b.w = (b.w + 1) % cap; }
        b.n = Math.min(cap, b.n + (f.length >> 1));
        if (b.n > max) { const drop = b.n - keep; b.r = (b.r + drop) % cap; b.n -= drop; }
      }
      const mono = rnd(9) === 0;
      const out = [new Float32Array(128).fill(9), new Float32Array(128).fill(9)], want = [new Float32Array(128), new Float32Array(128)];
      a.process([], [mono ? [out[0]] : out]);
      if (!b.primed && b.n >= prime) b.primed = true;
      for (let i = 0; i < 128; i++) {
        if (b.primed && b.n > 0) { want[0][i] = b.buf[b.r * 2]; want[1][i] = b.buf[b.r * 2 + 1]; b.r = (b.r + 1) % cap; b.n--; } else if (b.n === 0) b.primed = false;
      }
      assert.deepStrictEqual(out[0], want[0]);
      if (!mono) assert.deepStrictEqual(out[1], want[1]);
      assert.deepStrictEqual([a.r, a.w, a.n, a.primed], [b.r, b.w, b.n, b.primed]);
    }
  });
}

test('hevc-h264.js: the same access units in any pieces', () => {
  const nal = (type, n, long) => Buffer.concat([Buffer.from(long ? [0, 0, 0, 1, type] : [0, 0, 1, type]), Buffer.alloc(n).map(() => rnd(6))]); // many zeros: near start codes
  const units = [];
  for (let i = 0; i < 40; i++) {
    const long = rnd(2) === 1;
    units.push(Buffer.concat([nal(9, 1, long), ...(i % 9 === 0 ? [nal(0x67, 20, long), nal(0x68, 5, long), nal(0x65, 3000, long)] : [nal(0x41, rnd(900), false)])]));
  }
  const bytes = Buffer.concat(units);
  const run = (pieces) => {
    const got = [];
    const t = Object.assign(Object.create(HevcToH264.prototype), { buf: Buffer.alloc(0), scanned: 0, auds: [], _unit: (u) => got.push(Buffer.from(u).toString('hex')) });
    for (const p of pieces) t._out(p);
    return got;
  };
  // As it was: the whole buffer looked through on every piece.
  const starts = nals(bytes).filter((s) => (bytes[s + (bytes[s + 2] === 1 ? 3 : 4)] & 0x1f) === 9);
  const want = starts.slice(0, -1).map((s, i) => bytes.subarray(s, starts[i + 1]).toString('hex'));
  assert.ok(want.length >= 39);
  for (const most of [1, 2, 7, 900, 65536]) assert.deepStrictEqual(run(cut(bytes, most)), want);
});
