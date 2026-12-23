// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Resuming inside a file (docs/protocol.md): the real senders and receivers over real HTTPS on loopback,
// with the connection cut at random points and the receiver started again, many times. The file at the
// end is always the one that was sent, nothing has its name before it's whole, and what was there
// already doesn't go again.
//   node shared/test/files-resume.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Device, join, certs, until, sha } = require('./lib/files-rig.js');
const { Partials } = require('../partials.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'files-resume-'));
const tls = certs(root);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;
let n = 0;

function device(name, o) {
  const data = path.join(root, name + '-data');
  fs.mkdirSync(data, { recursive: true });
  const partials = new Partials({ file: path.join(data, 'partials.json'), ...(o.partials || {}) });
  const d = new Device({ id: name, name, tls, dir: path.join(root, name), data, ...o, extra: { partials } });
  d.partials = partials;
  return d;
}

// The app ends (its engine with it) and starts again.
function restart(d) {
  d.close();
  d.partials.save();
  const { id, os: kind, host, noFx2 } = d;
  return device(id, { os: kind, host, noFx2 });
}

function source(mb, seed = 1) {
  const p = path.join(root, `src${++n}.bin`);
  const fd = fs.openSync(p, 'w');
  for (let i = 0; i < mb; i++) { const b = crypto.randomBytes(MB); b[0] = seed; fs.writeSync(fd, b); }
  fs.writeSync(fd, Buffer.from('the end')); // not a whole number of segments
  fs.closeSync(fd);
  return p;
}

const parts = (d) => fs.readdirSync(d.dir).filter((f) => f.endsWith('.macshare-part'));
const started = (d) => d.log.length;

async function pair(kindA, kindB, tag) {
  const h = device(`h${tag}`, { os: kindA, host: true });
  const g = device(`g${tag}`, { os: kindB });
  await join(h, g);
  return [h, g];
}

const moved = (d) => [...d.receiver.tx.live.keys()].map((k) => d.receiver.tx.progress(k).moved)[0] || 0;

async function randomCuts(kindA, kindB, hostSends, rounds, mb = 64) {
  let [h, g] = await pair(kindA, kindB, `cut${++n}`);
  const src = source(mb);
  const want = sha(src);
  const size = fs.statSync(src).size;
  const name = path.basename(src);
  const from = () => (hostSends ? h : g), to = () => (hostSends ? g : h);
  assert.ok(from().sender.send([src]));
  let cuts = 0, kept = 0;
  const final = () => path.join(to().dir, name);
  for (let i = 0; i < rounds && !fs.existsSync(final()); i++) {
    const at = Math.random() * size;
    const t = Date.now();
    while (moved(to()) < at && !fs.existsSync(final()) && Date.now() - t < 400) await wait(1);
    if (fs.existsSync(final())) break;
    cuts++;
    h.cut(); g.cut();
    assert.ok(!fs.existsSync(final()) || sha(final()) === want, 'nothing has the name before it is whole');
    if (i % 2) { if (hostSends) g = restart(g); else h = restart(h); }
    if (i % 3 === 2) { if (hostSends) h = restart(h); else g = restart(g); }
    await wait(20);
    await join(h, g);
    await until(() => to().log.some((m) => m.t === 'file.accept') || fs.existsSync(final()), 'offered again');
    const a = [...to().log].reverse().find((m) => m.t === 'file.accept');
    if (a && a.rs && a.rs.have && a.rs.have.length) kept++;
  }
  await until(() => fs.existsSync(final()), 'it arrives');
  await until(() => !from().sender.outbox.going.size && !from().sender.outbox.entries.length, 'the queue is empty');
  assert.strictEqual(sha(final()), want);
  assert.deepStrictEqual(fs.readdirSync(to().dir), [name], 'no part, no second copy');
  h.close(); g.close();
  // A fast disk can have it all before the first cut: again with a bigger one.
  return cuts || mb >= 1024 ? [cuts, kept] : randomCuts(kindA, kindB, hostSends, rounds, mb * 4);
}

const { TransferQueue } = require('../transfers.js');
const queue = (d) => new TransferQueue({ tx: d.sender.tx, drop: d.sender, recv: () => [d.receiver], partials: d.partials, show: () => {}, open: () => {} });
const inQueue = (d) => new TransferQueue({ tx: d.receiver.tx, drop: d.sender, recv: () => [d.receiver], partials: d.partials, show: () => {}, open: () => {} });
const accepts = (d) => d.log.filter((m) => m.t === 'file.accept' && m.rs && m.rs.have);
const midway = (d, src, part = 0.3) => until(() => moved(d) > fs.statSync(src).size * part, 'part of it is there');
const arrived = (d, src) => { const p = path.join(d.dir, path.basename(src)); return until(() => fs.existsSync(p), 'it arrives').then(() => p); };
const end = (...l) => l.forEach((d) => d.close());

const cases = {
  async 'pause in the middle of a file, go on with it'() {
    for (const [a, b] of [['windows', 'linux'], ['mac', 'windows']]) {
      const [h, g] = await pair(a, b, `p${++n}`);
      const src = source(200);
      h.sender.send([src]);
      await midway(g, src);
      const q = queue(h);
      const it = q.view.find((x) => x.dir === 'out');
      assert.deepStrictEqual([it.state, it.files], ['active', 1]);
      q.act('pause', it.id);
      await wait(150);
      assert.strictEqual(q.view[0].state, 'paused');
      assert.strictEqual(q.view[0].id, it.id, 'the same line');
      const inc = inQueue(g).view.find((x) => x.dir === 'in');
      assert.deepStrictEqual([inc.state, inc.can.includes('resume')], ['paused', true]);
      assert.strictEqual(parts(g).length, 2, 'the part and its log');
      q.act('resume', it.id);
      const to = await arrived(g, src);
      assert.strictEqual(sha(to), sha(src));
      assert.ok(accepts(g).pop().rs.have.length, 'not from zero');
      end(h, g);
    }
  },
  async 'stop, then delete what was partly received, from either side'() {
    for (const [a, b] of [['windows', 'mac'], ['mac', 'linux']]) {
      const kinds = b === 'mac' ? [b, a] : [a, b]; // the Mac is the host
      const [h, g] = await pair(...kinds, `d${++n}`);
      const src = source(200);
      h.sender.send([src]);
      await midway(g, src);
      const q = queue(h);
      q.act('stop', q.view[0].id);
      await wait(150);
      assert.strictEqual(q.view[0].state, 'stopped');
      assert.strictEqual(inQueue(g).view[0].state, 'stopped');
      assert.strictEqual(parts(g).length, 2, 'stopped: what is there stays');
      q.act('cancel', q.view[0].id);
      await until(() => !parts(g).length, 'the part goes over there');
      assert.deepStrictEqual([q.view.length, inQueue(g).view.length], [0, 0]);
      // Cancelled by the receiver while it comes: the sender stops, nothing is left.
      h.sender.send([src]);
      await midway(g, src);
      const iq = inQueue(g);
      iq.act('cancel', iq.view.find((x) => x.dir === 'in').id);
      await until(() => !parts(g).length && !h.sender.batches.size, 'it stops and its part goes');
      assert.deepStrictEqual(fs.readdirSync(g.dir), []);
      await wait(100);
      assert.strictEqual(h.sender.outbox.all.length, 0);
      // Deleted by the receiver while the sender is away.
      h.sender.send([src]);
      await midway(g, src);
      h.cut(); g.cut();
      await wait(50);
      assert.strictEqual(parts(g).length, 2);
      const away = inQueue(g);
      away.act('cancel', away.view.find((x) => x.dir === 'in').id);
      assert.deepStrictEqual(fs.readdirSync(g.dir), []);
      end(h, g);
    }
  },
  async 'paused and resumed by the receiver'() {
    const [h, g] = await pair('windows', 'windows', 'rx');
    const src = source(200);
    g.sender.send([src]);
    await midway(h, src);
    const q = inQueue(h);
    q.act('pause', q.view[0].id);
    await until(() => g.sender.outbox.all[0] && g.sender.outbox.all[0].state === 'paused', 'the sender paused');
    await wait(50);
    q.act('resume', q.view[0].id);
    assert.strictEqual(sha(await arrived(h, src)), sha(src));
    end(h, g);
  },
  async 'the source changed while it waited: from the start, the new one'() {
    const [h, g] = await pair('linux', 'windows', 'chg');
    const src = source(64);
    h.sender.send([src]);
    await midway(g, src);
    h.cut(); g.cut();
    const fd = fs.openSync(src, 'r+');
    fs.writeSync(fd, crypto.randomBytes(MB), 0, MB, 0);
    fs.closeSync(fd);
    fs.utimesSync(src, new Date(), new Date(Date.now() - 5000));
    await join(h, g);
    const to = await arrived(g, src);
    assert.strictEqual(sha(to), sha(src));
    assert.deepStrictEqual(accepts(g).pop().rs.have, []);
    await wait(50);
    assert.deepStrictEqual(fs.readdirSync(g.dir), [path.basename(src)]);
    end(h, g);
  },
  async 'a damaged part: only what does not match comes again'() {
    const [h, g0] = await pair('windows', 'windows', 'bad');
    const src = source(64);
    h.sender.send([src]);
    await midway(g0, src, 0.5);
    h.cut();
    const g = restart(g0);
    const part = parts(g).find((f) => !f.includes('.log.'));
    const log = parts(g).find((f) => f.includes('.log.'));
    const seg = Number(fs.readFileSync(path.join(g.dir, log), 'utf8').split('\n')[1].split(' ')[0]);
    const fd = fs.openSync(path.join(g.dir, part), 'r+');
    fs.writeSync(fd, Buffer.from('damaged'), 0, 7, seg * 4 * MB + 100);
    fs.closeSync(fd);
    await join(h, g);
    assert.strictEqual(sha(await arrived(g, src)), sha(src));
    assert.ok(g.log.some((m) => m.t === 'file.done' && m.again), 'it asked for it again');
    end(h, g);
  },
  async 'no room: refused, and a waiting part makes room first'() {
    let free = 10 * 1024 * MB;
    const h = device('hfull', { os: 'windows', host: true });
    const g = device('gfull', { os: 'windows', partials: { room: () => free } });
    await join(h, g);
    const src = source(64);
    h.sender.send([src]);
    await midway(g, src);
    queue(h).act('pause', queue(h).view[0].id);
    await wait(100);
    assert.strictEqual(parts(g).length, 2);
    free = 10 * MB;
    const other = source(40);
    h.sender.send([other]);
    await until(() => h.sender.outbox.all.some((e) => e.state === 'failed'), 'it failed');
    assert.match(h.sender.outbox.all.find((e) => e.state === 'failed').error, /space/);
    assert.strictEqual(parts(g).length, 0, 'the waiting part made room');
    assert.ok(!fs.existsSync(path.join(g.dir, path.basename(other))));
    free = 10 * 1024 * MB; // Retry
    const f = queue(h).view.find((x) => x.state === 'failed');
    queue(h).act('resume', f.id);
    assert.strictEqual(sha(await arrived(g, other)), sha(other));
    end(h, g);
  },
  async 'the disk fills up half way: it fails with the reason, what is there goes, Retry works'() {
    for (const kind of ['windows', 'linux', 'mac']) {
      const [h, g] = await pair(kind, 'windows', `en${++n}`);
      const src = source(200);
      g.sender.send([src]);
      await midway(h, src);
      const [f] = kind === 'mac' ? h.receiver.active.values() : h.receiver.bfiles.values();
      h.fx.cancel(f.id);
      h.receiver._rsFail(f, 'ENOSPC: no space left on device, write');
      await until(() => g.sender.outbox.all.some((e) => e.state === 'failed'), 'it failed');
      assert.match(g.sender.outbox.all[0].error, /space/);
      assert.deepStrictEqual(fs.readdirSync(h.dir), []);
      queue(g).act('resume', queue(g).view.find((x) => x.state === 'failed').id);
      assert.strictEqual(sha(await arrived(h, src)), sha(src));
      end(h, g);
    }
  },
  async 'it came whole, and the sender did not hear: no second copy'() {
    for (const kind of ['windows', 'linux', 'mac']) {
      for (const [what, again] of [['big', false], ['big', true], ['small', false], ['folder', false]]) { // again: the receiver starts again too
        let [h, g] = await pair(kind, 'windows', `once${++n}`);
        const src = what === 'folder' ? path.join(root, `folder${++n}`) : what === 'big' ? source(20) : path.join(root, `small${++n}.txt`);
        if (what === 'small') fs.writeFileSync(src, 'small');
        if (what === 'folder') { fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a'); fs.copyFileSync(source(20), path.join(src, 'b.bin')); }
        const send = h.send.bind(h);
        let lost = 0;
        h.send = (m) => (m.t === 'file.done' && m.ok ? (lost++, true) : m.t === 'files.done' ? (lost++, true) : send(m));
        const batches = [];
        if (kind !== 'mac') h.receiver.onBatch = (b) => batches.push(b); else h.receiver.on('batch', (b) => batches.push(b));
        g.sender.send([src]);
        await until(() => h.receiver.batches.size === 0 && batches.length, 'it came');
        h.cut(); g.cut();
        h.send = send;
        if (again) h = restart(h);
        await wait(20);
        await join(h, g);
        await until(() => !g.sender.batches.size && !g.sender.outbox.entries.length, 'the sender knows');
        assert.ok(lost);
        assert.deepStrictEqual(fs.readdirSync(h.dir), [path.basename(src)], `${kind} ${what}: one copy`);
        if (what === 'folder') assert.deepStrictEqual(fs.readdirSync(path.join(h.dir, path.basename(src))).sort(), ['a.txt', 'b.bin']);
        else assert.strictEqual(sha(path.join(h.dir, path.basename(src))), sha(src));
        assert.strictEqual(batches.length, 1, 'said once');
        // The same file sent anew is a new one.
        g.sender.send([src]);
        await until(() => fs.readdirSync(h.dir).length === 2, 'sent again on purpose: a second copy');
        end(h, g);
      }
    }
  },
  async 'the app is killed as the file takes its place: no second copy'() {
    for (const kind of ['windows', 'linux', 'mac']) {
      const [h0, g] = await pair(kind, 'windows', `die${++n}`);
      let h = h0;
      const src = source(20);
      let died = false;
      h.partials._done = (key, e) => { died = true; h.partials.save(); h.partials.save = () => {}; h.partials.parts.delete(key); h.cut(); g.cut(); return e; };
      g.sender.send([src]);
      await until(() => died, 'it took its place');
      await wait(50);
      assert.ok(JSON.parse(fs.readFileSync(h.partials.file, 'utf8')).parts.some((e) => e.part && !e.done), 'noted as not finished');
      h.close();
      h = device(h.id, { os: h.os, host: true });
      await join(h, g);
      await until(() => !g.sender.batches.size && !g.sender.outbox.entries.length, 'the sender knows');
      assert.deepStrictEqual(fs.readdirSync(h.dir), [path.basename(src)], `${kind}: one copy, nothing left over`);
      assert.strictEqual(sha(path.join(h.dir, path.basename(src))), sha(src));
      end(h, g);
    }
  },
  async 'an older app on either end: as before'() {
    for (const oldSends of [true, false]) {
      const [h, g] = await pair('windows', 'linux', `old${++n}`);
      const old = oldSends ? h : g;
      const strip = old.send.bind(old);
      const take = old.take.bind(old);
      const plain = (m) => { const { rs, q, ...rest } = m; return rest; };
      old.send = (m) => strip(m.t === 'file.pull' ? m : plain(m)); // knows neither, says neither
      old.take = (m) => take(plain(m));
      const src = source(40);
      h.sender.send([src]);
      assert.strictEqual(sha(await arrived(g, src)), sha(src));
      assert.ok(!accepts(g).length);
      await until(() => !h.sender.batches.size, 'files.done');
      assert.deepStrictEqual(fs.readdirSync(g.dir), [path.basename(src)]);
      end(h, g);
    }
  },
  async 'the receiving app is killed: its engine at once, nothing saved on the way out'(mb = 400) {
    const h = device('hkill', { os: 'windows', host: true });
    let g = device('gkill', { os: 'linux', fork: true });
    const src = source(mb);
    await join(h, g);
    h.sender.send([src]);
    let went = 0;
    for (let i = 0; i < 4; i++) {
      await until(() => moved(g) > fs.statSync(src).size * (0.15 + i * 0.15), 'part of it is there');
      if (!i) await wait(600); // the list of parts is written half a second after one is made
      if (fs.existsSync(path.join(g.dir, path.basename(src)))) break;
      const old = g;
      old.fx2.engine.child.kill('SIGKILL');
      old.up = false; // the dead app says nothing more
      h.cut();
      old.partials.save = () => {}; // … and writes nothing more
      g = device('gkill', { os: 'linux', fork: true });
      await join(h, g);
      await until(() => accepts(g).length, 'offered again');
      if (accepts(g).pop().rs.have.length) went++;
    }
    assert.strictEqual(sha(await arrived(g, src)), sha(src));
    if (!went && mb === 400) { end(h, g); fs.rmSync(path.join(g.dir, path.basename(src))); return cases['the receiving app is killed: its engine at once, nothing saved on the way out'](1600); } // a fast disk had it all before the first kill
    assert.ok(went, 'it went on after a kill');
    console.log(`    went on ${went} times after a kill`);
    await until(() => fs.readdirSync(g.dir).length === 1, 'nothing left over');
    end(h, g);
  },
  async 'the queue: order, a big file lets others go first, and a restart'() {
    let [h, g] = await pair('windows', 'windows', 'q');
    await wait(50);
    h.cut(); g.cut();
    const big1 = source(300), big2 = source(20), small = path.join(root, 'small.txt');
    fs.writeFileSync(small, 'small');
    for (const p of [big1, big2, small]) h.sender.send([p]);
    const names = () => queue(h).view.map((x) => x.name);
    assert.deepStrictEqual(names(), [big1, big2, small].map((p) => path.basename(p)));
    queue(h).act('top', queue(h).view[2].id);
    queue(h).act('down', queue(h).view[0].id);
    assert.deepStrictEqual(names(), [big1, small, big2].map((p) => path.basename(p)));
    queue(h).act('top', queue(h).view[1].id);
    h = restart(h);
    assert.deepStrictEqual(names(), [small, big1, big2].map((p) => path.basename(p)), 'kept over a restart');
    await join(h, g);
    await until(() => ['small.txt', path.basename(big1), path.basename(big2)].every((f) => fs.existsSync(path.join(g.dir, f))), 'all of them');
    for (const p of [big1, big2, small]) assert.strictEqual(sha(path.join(g.dir, path.basename(p))), sha(p));
    await until(() => queue(h).view.every((x) => x.state === 'done'), 'all done');
    assert.strictEqual(queue(h).view.length, 3);
    queue(h).act('clear');
    assert.strictEqual(queue(h).view.length, 0);
    assert.ok(!h.sender.outbox.arrivals.timer && !h.partials.timer, 'idle: no timers');
    await until(() => !h.sender.tx.timer, 'idle: no progress timer', 2000);
    end(h, g);
  },
};

(async () => {
  const only = process.argv[2];
  if (!only) for (const [a, b] of [['mac', 'windows'], ['linux', 'windows'], ['mac', 'linux']]) {
    for (const hostSends of [true, false]) {
      const [cuts, kept] = await randomCuts(a, b, hostSends, 4);
      console.log(`  ${a} host, ${b} guest, ${hostSends ? 'host' : 'guest'} sends: cut ${cuts} times, went on ${kept} times`);
      assert.ok(cuts > 0);
    }
  }
  for (const [name, fn] of Object.entries(cases)) {
    if (only && !name.includes(only)) continue;
    await fn();
    console.log(`  ${name}`);
  }
  console.log('files-resume: ok');
})().then(() => 0, (e) => { console.error(e); return 1; }).then((code) => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* busy */ }
  process.exit(code);
});
