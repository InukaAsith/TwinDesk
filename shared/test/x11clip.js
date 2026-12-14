// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/x11clip.js (pictures onto KDE's clipboard through Xwayland) against a fake X server on a Unix socket:
// the setup with the session's cookie, its window and atoms, taking CLIPBOARD, answering TARGETS, TIMESTAMP and
// image/png (whole in one big request with BIG-REQUESTS, in INCR pieces without), refusing anything else,
// letting go on SelectionClear; and the Xauthority lookup. Run with: node shared/test/x11clip.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { x11Clipboard, cookieFor, displayNumber } = require('../../linux/x11clip.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-x11-'));
const COOKIE = Buffer.from('00112233445566778899aabbccddeeff', 'hex');

// An Xauthority file: records of family (2), address, number, name, data (each u16 length + bytes).
const rec = (family, addr, num, name, data) => {
  const s = (b) => { const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
  const f = Buffer.alloc(2); f.writeUInt16BE(family);
  return Buffer.concat([f, s(Buffer.from(addr)), s(Buffer.from(num)), s(Buffer.from(name)), s(data)]);
};
const xauth = path.join(tmp, 'xauth');
fs.writeFileSync(xauth, Buffer.concat([
  rec(256, 'otherhost', '7', 'MIT-MAGIC-COOKIE-1', Buffer.alloc(16, 1)),
  rec(256, os.hostname(), '9', 'MIT-MAGIC-COOKIE-1', Buffer.alloc(16, 2)),
  rec(256, os.hostname(), '7', 'XDM-AUTHORIZATION-1', Buffer.alloc(8, 3)),
  rec(256, os.hostname(), '7', 'MIT-MAGIC-COOKIE-1', COOKIE),
]));
assert.deepStrictEqual(cookieFor(xauth, 7), COOKIE, 'this computer’s cookie for display 7');
assert.deepStrictEqual(cookieFor(xauth, 9), Buffer.alloc(16, 2));
assert.strictEqual(cookieFor(xauth, 3), null, 'none for another display');
assert.strictEqual(cookieFor(path.join(tmp, 'none'), 7), null);
assert.deepStrictEqual([':0', ':1.0', 'unix:7', 'host:0', '', undefined].map(displayNumber), [0, 1, 7, null, null, null]);

// The fake X server: what the client sent, by request; events sent to it on demand.
function fakeX(file, { big = false } = {}) {
  const got = { setup: null, requests: [], atoms: new Map(), owner: 0, client: null };
  let next = 100;
  let seq = 0;
  const server = net.createServer((c) => {
    got.client = c;
    let buf = Buffer.alloc(0);
    let setup = true;
    c.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (setup) {
        if (buf.length < 12) return;
        const nl = buf.readUInt16LE(6), dl = buf.readUInt16LE(8);
        const pad = (n) => (4 - (n % 4)) % 4;
        const total = 12 + nl + pad(nl) + dl + pad(dl);
        if (buf.length < total) return;
        got.setup = { order: String.fromCharCode(buf[0]), name: buf.subarray(12, 12 + nl).toString(), data: buf.subarray(12 + nl + pad(nl), 12 + nl + pad(nl) + dl) };
        buf = buf.subarray(total);
        setup = false;
        if (!got.setup.data.equals(COOKIE)) {
          const why = Buffer.from('No protocol specified');
          const r = Buffer.alloc(8 + why.length + ((4 - (why.length % 4)) % 4));
          r[0] = 0; r[1] = why.length; r.writeUInt16LE((r.length - 8) / 4, 6); why.copy(r, 8);
          c.write(r);
          return;
        }
        // Success: vendor "X" (4 with padding), one format, one screen whose root is 0x2a.
        const r = Buffer.alloc(40 + 4 + 8 + 40);
        r[0] = 1; r.writeUInt16LE(11, 2); r.writeUInt16LE((r.length - 8) / 4, 6);
        r.writeUInt32LE(0x400000, 12); r.writeUInt32LE(0x1fffff, 16);
        r.writeUInt16LE(1, 24); r.writeUInt16LE(65535, 26); r[28] = 1; r[29] = 1;
        r.write('X', 40); r.writeUInt32LE(0x2a, 52);
        c.write(r);
      }
      while (buf.length >= 4) {
        // A big request (BIG-REQUESTS): length 0, then the length in words, and its fields 4 bytes later.
        const isBig = buf.readUInt16LE(2) === 0;
        if (isBig && buf.length < 8) return;
        const len = (isBig ? buf.readUInt32LE(4) : buf.readUInt16LE(2)) * 4;
        if (buf.length < len) return;
        const q = isBig ? Buffer.concat([buf.subarray(0, 4), buf.subarray(8, len)]) : buf.subarray(0, len);
        buf = buf.subarray(len);
        if (isBig) got.bigs = (got.bigs || 0) + 1;
        seq = (seq + 1) & 0xffff;
        const op = q[0];
        const reply = (fill) => { const r = Buffer.alloc(32); r[0] = 1; r.writeUInt16LE(seq, 2); fill(r); c.write(r); };
        if (op === 16) {
          const name = q.subarray(8, 8 + q.readUInt16LE(4)).toString('latin1');
          if (!got.atoms.has(name)) got.atoms.set(name, next++);
          reply((r) => r.writeUInt32LE(got.atoms.get(name), 8));
        } else if (op === 98) {
          const name = q.subarray(8, 8 + q.readUInt16LE(4)).toString('latin1');
          reply((r) => { r[8] = big && name === 'BIG-REQUESTS' ? 1 : 0; r[9] = 133; });
        } else if (op === 133) reply((r) => r.writeUInt32LE(4194303, 8)); // BigReqEnable: 16 MB
        else if (op === 22) got.owner = q.readUInt32LE(4);
        else if (op === 23) reply((r) => r.writeUInt32LE(got.owner, 8));
        got.requests.push({ op, q: Buffer.from(q) });
      }
    });
  });
  return new Promise((resolve) => server.listen(file, () => resolve({ got, server })));
}

const props = (got) => got.requests.filter((r) => r.op === 18).map(({ q }) => ({
  win: q.readUInt32LE(4), prop: q.readUInt32LE(8), type: q.readUInt32LE(12), format: q[16], data: q.subarray(24, 24 + q.readUInt32LE(20) * (q[16] / 8)),
}));
const notes = (got) => got.requests.filter((r) => r.op === 25).map(({ q }) => ({ to: q.readUInt32LE(4), code: q[12], target: q.readUInt32LE(28), property: q.readUInt32LE(32) }));
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); } };

(async () => {
  try {
    const { got, server } = await fakeX(path.join(tmp, 'X7'));
    const env = { DISPLAY: ':7', XAUTHORITY: xauth };
    assert.strictEqual(x11Clipboard({ DISPLAY: ':8' }, tmp).available(), false, 'no socket for that display');
    assert.strictEqual(x11Clipboard({}, tmp).available(), false, 'no DISPLAY');
    const x = x11Clipboard(env, tmp);
    assert.strictEqual(x.available(), true);

    // Taking the clipboard: little-endian, the cookie, an InputOnly window under the root, then owner.
    const small = Buffer.from('\x89PNG small picture');
    assert.strictEqual(await x.writePng(small), true);
    assert.deepStrictEqual([got.setup.order, got.setup.name], ['l', 'MIT-MAGIC-COOKIE-1']);
    const cw = got.requests.find((r) => r.op === 1).q;
    assert.deepStrictEqual([cw.readUInt32LE(4), cw.readUInt32LE(8), cw.readUInt16LE(22)], [0x400001, 0x2a, 2], 'its window: from the id base, under the root, InputOnly');
    const A = Object.fromEntries(got.atoms);
    assert.deepStrictEqual(Object.keys(A).sort(), ['CLIPBOARD', 'INCR', 'TARGETS', 'TIMESTAMP', 'image/png']);
    const so = got.requests.find((r) => r.op === 22).q;
    assert.deepStrictEqual([so.readUInt32LE(4), so.readUInt32LE(8)], [0x400001, A.CLIPBOARD]);

    // A requestor asks: SelectionRequest(time, owner, requestor, selection, target, property).
    const ask = (requestor, selection, target, property) => {
      const e = Buffer.alloc(32);
      e[0] = 30; e.writeUInt32LE(5, 4); e.writeUInt32LE(0x400001, 8); e.writeUInt32LE(requestor, 12);
      e.writeUInt32LE(selection, 16); e.writeUInt32LE(target, 20); e.writeUInt32LE(property, 24);
      got.client.write(e);
    };
    ask(0x900, A.CLIPBOARD, A.TARGETS, 77);
    await until(() => notes(got).length === 1);
    let p = props(got).pop();
    assert.deepStrictEqual([p.win, p.prop, p.type, p.format], [0x900, 77, 4, 32]);
    assert.deepStrictEqual([0, 1, 2].map((i) => p.data.readUInt32LE(i * 4)), [A.TARGETS, A.TIMESTAMP, A['image/png']]);
    assert.deepStrictEqual(notes(got)[0], { to: 0x900, code: 31, target: A.TARGETS, property: 77 }, 'SelectionNotify to the requestor');

    ask(0x900, A.CLIPBOARD, A['image/png'], 78);
    await until(() => notes(got).length === 2);
    p = props(got).pop();
    assert.deepStrictEqual([p.prop, p.type, p.format], [78, A['image/png'], 8]);
    assert.ok(p.data.equals(small), 'the picture whole');

    ask(0x900, A.CLIPBOARD, 4242, 79); // a target it doesn't have
    ask(0x900, 1, A['image/png'], 80); // PRIMARY, not CLIPBOARD
    await until(() => notes(got).length === 4);
    assert.deepStrictEqual(notes(got).slice(2).map((n) => n.property), [0, 0], 'refused: property None');

    // Without BIG-REQUESTS, a picture over one request: INCR with its size, PropertyChange asked on the requestor's window, then a piece per delete.
    const big = Buffer.alloc(400 * 1024); // over one plain request (256 KB): INCR
    for (let i = 0; i < big.length; i++) big[i] = i % 251;
    assert.strictEqual(await x.writePng(big), true);
    ask(0x901, A.CLIPBOARD, A['image/png'], 81);
    await until(() => notes(got).length === 5);
    p = props(got).pop();
    assert.deepStrictEqual([p.win, p.type, p.data.readUInt32LE(0)], [0x901, A.INCR, big.length]);
    const cwa = got.requests.filter((r) => r.op === 2).pop().q;
    assert.deepStrictEqual([cwa.readUInt32LE(4), cwa.readUInt32LE(8), cwa.readUInt32LE(12)], [0x901, 0x800, 0x400000]);
    const pieces = [];
    for (;;) {
      const before = props(got).length;
      const e = Buffer.alloc(32);
      e[0] = 28; e.writeUInt32LE(0x901, 4); e.writeUInt32LE(81, 8); e[16] = 1; // PropertyNotify, Deleted
      got.client.write(e);
      await until(() => props(got).length > before);
      const piece = props(got).pop();
      assert.strictEqual(piece.type, A['image/png']);
      if (!piece.data.length) break;
      pieces.push(piece.data);
    }
    assert.deepStrictEqual(pieces.map((b) => b.length), [65536, 65536, 65536, 65536, 65536, 65536, big.length - 6 * 65536], 'in 64 KB pieces, then an empty one');
    assert.ok(Buffer.concat(pieces).equals(big));

    // Something else copied: SelectionClear. It lets go of the picture and the connection.
    const clear = Buffer.alloc(32);
    clear[0] = 29; clear.writeUInt32LE(0x400001, 8); clear.writeUInt32LE(A.CLIPBOARD, 12);
    got.client.write(clear);
    await until(() => !x.sock);
    assert.strictEqual(x.png, null);
    // And takes it again for the next picture, on a new connection.
    assert.strictEqual(await x.writePng(small), true);
    x.close();

    // Without the right cookie: refused, with the server's reason.
    const bad = path.join(tmp, 'bad');
    fs.writeFileSync(bad, rec(256, os.hostname(), '7', 'MIT-MAGIC-COOKIE-1', Buffer.alloc(16, 9)));
    await assert.rejects(x11Clipboard({ DISPLAY: ':7', XAUTHORITY: bad }, tmp).writePng(small), /X refused: No protocol specified/);
    assert.strictEqual(await x11Clipboard(env, tmp).writePng(Buffer.alloc(0)), false, 'nothing to put');

    server.close();

    // With BIG-REQUESTS (Xwayland): a big picture whole, in one big request, never INCR (KWin's bridge drops
    // INCR pieces while a Wayland app reads).
    fs.rmSync(path.join(tmp, 'X7'), { force: true });
    const b = await fakeX(path.join(tmp, 'X7'), { big: true });
    const xb = x11Clipboard(env, tmp);
    const huge = Buffer.alloc(1600 * 1024, 7);
    assert.strictEqual(await xb.writePng(huge), true);
    assert.strictEqual(xb.big, true);
    assert.strictEqual(xb.maxBytes, 4194303 * 4);
    const Ab = Object.fromEntries(b.got.atoms);
    const e = Buffer.alloc(32);
    e[0] = 30; e.writeUInt32LE(0x400001, 8); e.writeUInt32LE(0x902, 12); e.writeUInt32LE(Ab.CLIPBOARD, 16); e.writeUInt32LE(Ab['image/png'], 20); e.writeUInt32LE(82, 24);
    b.got.client.write(e);
    await until(() => notes(b.got).length === 1);
    const whole = props(b.got).pop();
    assert.deepStrictEqual([whole.win, whole.prop, whole.type, whole.data.length, b.got.bigs], [0x902, 82, Ab['image/png'], huge.length, 1], 'whole, in one big request');
    assert.ok(whole.data.equals(huge));
    assert.ok(!b.got.requests.some((r) => r.op === 2), 'no INCR: no PropertyChange asked for');
    xb.close();
    b.server.close();
    console.log('x11clip: ok');
    process.exit(0);
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
})();
