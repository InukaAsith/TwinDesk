// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files with several devices at once, C++ against today's: one computer (the hub) hosts A and B and is C's guest. Every
// scene is played with each of the two as the hub and as the devices, and all have to say the same as today's do.
// node engine/test/filesmesh.js <program> [only this; or fx2, fx: a half each]
'use strict';

const assert = require('assert');
const fs = require('fs');
const net = require('net');
const tls = require('tls');
const { Peer, Relay, base, file, sha, sleep, FP, MB } = require('./filepeer.js');
const [program, only] = process.argv.slice(2);
const TOKENS = { A: 'a1'.repeat(16), B: 'b2'.repeat(16), C: 'c3'.repeat(16) };
const same = (m) => (typeof m === 'string' && /socket hang up|socket disconnected before secure|ECONNRESET|EPIPE|the transfer stopped|aborted|write after end|^stalled$/.test(m) ? '<cut>' : m);

const slower = []; // which went by a slower way, and why: said when something's not the same
class Star {
  constructor([hub, others], fx2) {
    const make = (kind) => new Peer(kind, fx2 ? [] : ['no'], program, 'meshmover.js');
    Object.assign(this, { fx2, name: `${hub}-${others}-${fx2}`, hub: make(hub), A: make(others), B: make(others), C: make(others), relays: [] });
    // The hub's session with a device has its name; theirs with the hub is H.
    this.hub.onEvent = (e) => { if (e[0] === 'fallback') slower.push(`${this.name} hub: ${e.slice(1).join(' ')}`); if (this[e[1]] && (e[0] === 'send' || e[0] === 'sent')) this[e[1]].do('message', { s: 'H', m: e[e.length - 1] }); };
    for (const d of 'ABC') this[d].onEvent = (e) => { if (e[0] === 'fallback') slower.push(`${this.name} ${d}: ${e.slice(1).join(' ')}`); if (e[1] === 'H' && (e[0] === 'send' || e[0] === 'sent')) this.hub.do('message', { s: d, m: e[e.length - 1] }); };
  }

  async open() {
    for (const p of [this.hub, this.A, this.B, this.C]) {
      p.port = (await p.until((e) => e[0] === 'port', 'port'))[1];
      p.do('receivers');
      assert.deepStrictEqual(await p.ask('hello'), [this.fx2]);
    }
    for (const d of 'ABC') await this.up(d);
  }

  // host: the device is our guest (A, B), or we're its (C). Each through relays of its own.
  async up(d) {
    const [host, h, guest, g] = d === 'C' ? [this.C, 'H', this.hub, 'C'] : [this.hub, d, this[d], 'H'];
    // As the welcome does: the engine's port now, and it stays while the session does.
    [host.port2] = await host.ask('wait');
    assert.ok(this.fx2 ? host.port2 > 0 : host.port2 === 0);
    const r = [new Relay(() => host.port), new Relay(() => host.port2)];
    await Promise.all(r.map((x) => x.listen()));
    this.relays.push(...r);
    this[`${d}r`] = r;
    await host.ask('ctx', { s: h, w: { fx: TOKENS[d], fx2: host.port2, address: '127.0.0.1' } });
    await guest.ask('link', { s: g, w: { fx: TOKENS[d], ...(host.port2 ? { fx2: { port: r[1].port } } : {}) }, pairing: { address: '127.0.0.1', port: r[0].port, fp: FP } });
  }

  async down(d) {
    const [host, h, guest, g] = d === 'C' ? [this.C, 'H', this.hub, 'C'] : [this.hub, d, this[d], 'H'];
    await Promise.all([host.ask('ctx', { s: h, w: null }), guest.ask('link', { s: g, w: null })]);
  }

  // to: a device, from the hub; from: a device, to the hub. Done: what both said of it.
  async send(d, back, id, size, o = {}) {
    const [a, as, b] = back ? [this[d], 'H', this.hub] : [this.hub, d, this[d]];
    const at = [a.events.length, b.events.length], got = `${base}/${this.name}-${d}-${process.hrtime.bigint()}`;
    fs.writeFileSync(got, '');
    await b.ask('accept', { id, path: got, size, slow: o.slow }, 'accepted');
    a.do('send', { ...(o.selected ? {} : { s: as }), id, path: file(size), size });
    if (o.going) o.going();
    const end = await a.until((e) => (e[0] === 'sent' || e[0] === 'unsent') && e[1] === as && e[2] === id, `${id} to go to ${as}`, at[0]);
    if (end[0] === 'sent') {
      const e = await b.until((x) => ['end', 'adopt', 'fail'].includes(x[0]) && x[2] === id, `${id} to come`, at[1]);
      assert.ok(e[0] === 'adopt' || e[4] === true, `${id} came: ${JSON.stringify(e)}`);
      assert.ok(fs.readFileSync(got).equals(fs.readFileSync(file(size))), `${id} for ${d}: the same bytes`);
      fs.rmSync(got);
    }
    return [d, back, id, a.events.slice(at[0]).filter((e) => e[1] === as && (e[2] === id || (e[2] && e[2].id === id))), b.events.slice(at[1]).filter((e) => e[2] === id || (e[2] && e[2].id === id))]
      .map((l) => (Array.isArray(l) ? l.map((e) => e.map(same)) : l));
  }

  async close() {
    for (const r of this.relays) r.close();
    await Promise.all([this.hub, this.A, this.B, this.C].map((p) => p.close()));
  }
}

function raw(port, text) {
  return new Promise((ok) => {
    let got = '';
    const s = tls.connect({ port, host: '127.0.0.1', rejectUnauthorized: false }, () => s.write(text));
    const t = setTimeout(() => s.destroy(), 1500);
    s.on('data', (b) => { got += b.toString('latin1'); if (/\r\n\r\n/.test(got)) s.destroy(); });
    s.on('error', () => {});
    s.on('close', () => { clearTimeout(t); ok(got.split('\r\n')[0]); });
  });
}

const scenes = {
  // The same file id to every device at once, and one from each, small to big.
  async together(p) {
    const out = [];
    for (const size of [0, 5000, 9 * MB, 24 * MB + 7]) {
      out.push(await Promise.all(['A', 'B', 'C'].flatMap((d) => [p.send(d, false, `same ${size}~é%`, size), p.send(d, true, `from ${d} ${size}`, size, { slow: d === 'B' ? 10 : 0 })])));
    }
    out.push(await p.hub.ask('bytes'), await p.hub.ask('bytes'));
    return out;
  },
  // One goes in the middle of it: only its files stop, and it can come back.
  async leaves(p) {
    const out = [];
    for (const d of ['A', 'C']) {
      const size = 60 * MB;
      for (const r of p[`${d}r`]) r.after(5 * MB);
      const mine = [p.send(d, false, 'same', size), p.send(d, true, `away ${d}`, size)];
      const kept = d === 'A' ? [p.send('B', false, 'same', size), p.send('C', true, 'stays', size)] : [p.send('A', false, 'same', size), p.send('B', true, 'stays', size)];
      for (let k = 0; k < 500 && !p[`${d}r`].some((r) => r.held); k++) await sleep(10);
      assert.ok(p[`${d}r`].some((r) => r.held), 'in the middle of it');
      await p.down(d);
      for (const r of p[`${d}r`]) r.drop();
      const gone = await Promise.all(mine);
      for (const [, , id, said] of gone) assert.ok(said.some((e) => e[0] === 'unsent'), `${id} stopped`);
      out.push(gone.map(([, , id, said]) => [id, said.filter((e) => e[0] !== 'send').map((e) => e.filter((x) => x !== '<cut>' && !/ disconnected$/.test(x)))]) /* whichever of the two went first */, await Promise.all(kept));
      await p.up(d);
      out.push(await Promise.all([p.send(d, false, 'again', 9 * MB), p.send(d, true, 'back', 9 * MB)]));
    }
    return out;
  },
  // A cancel is for whoever has the file; the others' go on.
  async cancels(p) {
    for (const r of p.Ar) r.after(5 * MB);
    const a = p.send('A', false, 'mine', 60 * MB), b = p.send('B', false, 'other', 60 * MB);
    for (let k = 0; k < 500 && !p.Ar.some((r) => r.held); k++) await sleep(10);
    p.hub.do('cancel', { s: 'B', id: 'mine' });
    const [, , , said] = await a;
    p.A.do('cancel', { s: 'H', id: 'mine' });
    for (const r of p.Ar) r.free();
    await sleep(500); // what was still under way of it: the JavaScript counts that for the next one of this id
    return [said.filter((e) => e[0] === 'unsent').map((e) => e.map((x) => (typeof x === 'number' ? x > 0 && x < 60 * MB : x))) /* how much was on its way is the line's */, await b, await p.send('A', false, 'mine', 9 * MB)];
  },
  // What's selected, what isn't there.
  async selected(p) {
    const out = [await p.hub.ask('state')];
    const none = async (o) => { const at = p.hub.events.length; p.hub.do('send', { ...o, id: 'x', path: file(5000), size: 5000 }); return p.hub.until((e) => e[0] === 'unsent', 'no', at); };
    out.push(await none({}), await none({ s: 'nobody' }));
    for (const d of ['A', 'C']) {
      p.hub.do('select', { s: d });
      out.push(await p.hub.ask('state'), await p.send(d, false, 'one', 9 * MB, { selected: true }), await p.hub.ask('state'));
    }
    await p.down('C');
    out.push(await p.hub.ask('state'), await none({}), await p.hub.ask('state', { s: 'B' }));
    return out;
  },
  // A device only reaches its own files, by whatever name.
  async strangers(p) {
    for (const d of 'AB') p.hub.do('send', { s: d, id: `for ${d}`, path: file(5000), size: 5000 });
    await sleep(300); // the devices were told to fetch them, and refused: nobody accepted; one stream then waits for its pull
    const out = [], ask = (port, m, url, t) => raw(port, `${m} ${url} HTTP/1.1\r\nHost: x\r\n${t ? `x-twindesk-fx: ${t}\r\n` : ''}${m === 'PUT' ? 'Content-Length: 5\r\n' : ''}\r\n${m === 'PUT' ? 'hello' : ''}`);
    const q = '?i=0&off=0&len=5000&total=5000', q5 = '?i=0&off=0&len=5&total=5';
    for (const id of ['for%20A', 'for%20B', '1~for%20A', '2~for%20B', '', '%zz', '%ff', 'a'.repeat(97), 'a'.repeat(120)]) {
      for (const t of ['', 'no', TOKENS.A, TOKENS.B, TOKENS.C, `1=${TOKENS.A}`]) {
        if (p.fx2) out.push([id, t, await ask(p.hub.port2, 'GET', `/twindesk/fx2/${id}${q}`, t), await ask(p.hub.port2, 'PUT', `/twindesk/fx2/${id}${q5}`, t)]);
        else if (id !== 'for%20A' && id !== 'for%20B') out.push([id, t, await ask(p.hub.port, 'GET', `/twindesk/fx/${id}`, t)]);
      }
    }
    for (const url of ['/', '/twindesk/fx', '/twindesk/fx/x', '/twindesk/fx2/x']) for (const t of ['', TOKENS.A, 'no']) { out.push([url, t, await ask(p.hub.port, 'GET', url, t)]); if (p.fx2) out.push([url, t, await ask(p.hub.port2, 'GET', url, t)]); }
    // It's connected to us while we have a link to it as well: the link is what's used.
    await p.hub.ask('link', { s: 'A', w: { fx: TOKENS.C }, pairing: { address: '127.0.0.1', port: 1, fp: FP } });
    out.push(await ask(p.hub.port, 'GET', '/twindesk/fx/x', TOKENS.A), await p.hub.ask('state', { s: 'A' }));
    await p.hub.ask('link', { s: 'A', w: null });
    return out;
  },
  // The engine runs while any session is up.
  async runs(p) {
    const out = [];
    for (const d of ['A', 'B', 'C']) { out.push(await p.hub.ask('running')); await p.down(d); await sleep(500); }
    for (let k = 0; k < 200 && (await p.hub.ask("running"))[0]; k++) await sleep(50);
    out.push(await p.hub.ask('running'));
    for (const w of [{}, { fx: 5 }, { fx: 'A1'.repeat(16) }, { fx: TOKENS.A, fx2: 1 }, { fx: TOKENS.A, fx2: { port: '5' } }, { fx: TOKENS.A, fx2: { port: 65536 } }, { fx: TOKENS.A, fx2: { port: 1.5 } }, { fx: TOKENS.A, fx2: { port: 65535 } }, { fx: TOKENS.A.slice(1) }, { fx: `${TOKENS.A}\n` }]) out.push(await p.hub.ask('read', { w }));
    return out;
  },
};

(async () => {
  const t0 = Date.now(), KINDS = [['js', 'js'], ['js', 'cpp'], ['cpp', 'js'], ['cpp', 'cpp']];
  let good = 0, bad = 0;
  for (const size of [0, 5000, 9 * MB, 24 * MB + 7, 60 * MB]) file(size);
  const strip = (x) => JSON.parse(JSON.stringify(x));
  for (const fx2 of [true, false]) for (const [n, fn] of Object.entries(scenes)) {
    if (only && (only === 'fx2' || only === 'fx' ? fx2 !== (only === 'fx2') : !n.includes(only))) continue;
    const t1 = Date.now();
    const play = async (kinds) => {
      const p = new Star(kinds, fx2);
      try {
        await p.open();
        const out = strip(await fn(p));
        await p.close();
        return out;
      } catch (e) { return `failed: ${e.stack}`; } finally { for (const x of [p.hub, p.A, p.B, p.C]) x.p.kill('SIGKILL'); }
    };
    const l = [];
    for (let k = 0; k < 4; k += 2) l.push(...await Promise.all(KINDS.slice(k, k + 2).map(play))); // two at a time: each is four programs
    for (const [k, x] of l.entries()) {
      try { assert.ok(typeof x !== 'string', x); assert.deepStrictEqual(x, l[0]); good++; } catch (e) { bad++; console.log(`FAIL ${n}${fx2 ? '' : ', one stream'}, hub and devices ${KINDS[k]}: ${String(e.message).slice(0, 2500)}\n${slower.join('\n')}`); }
    }
    if (process.env.TIMES) console.log(`${n} ${fx2}: ${Date.now() - t1} ms`);
  }
  console.log(`files with several devices: ${good} the same, ${bad} not (${Math.round((Date.now() - t0) / 1000)} s)`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
