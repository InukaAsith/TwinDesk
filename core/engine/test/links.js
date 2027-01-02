// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ links of multi-device against today's, on Linux and Windows: the same computers and the same files, and what
// they said, kept and sent has to be the same.
// WS_MODULE=<folder of ws> node engine/test/links.js <program> [seed] [only this]
'use strict';

const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { inTime, Scene, say, sleep, differ, base, MINE, TOKEN, program, seed0, only } = require('./link.js');

let n = 0;
class Keeper extends Scene {
  begin({ files = {}, id = 'm', wait = 700 } = {}) {
    this.dir = path.join(base, `k${++n}`);
    fs.mkdirSync(this.dir);
    this.put(files);
    const a = [this.sys, this.dir, JSON.stringify({ id, wait })];
    this.p = this.kind === 'js' ? cp.spawn(process.execPath, [path.join(__dirname, 'keeper.js'), ...a]) : cp.spawn(program, a);
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('exit', (c, s) => { this.gone = s || c; ok(this.gone); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.note(['link', ...JSON.parse(l)]));
  }
  get mac() { return this.sys === 'mac'; }
  get list() { return this.mac ? 'hosts.json' : 'pairings.json'; }
  put(files) { for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(this.dir, f), typeof v === 'string' ? v : JSON.stringify(v)); }
  keep() { this.note(['files', ...fs.readdirSync(this.dir).sort().map((f) => { const t = fs.readFileSync(path.join(this.dir, f), 'utf8'); try { return [f, JSON.parse(t, (k, v) => (k === 'lastSeen' && v > 1e12 ? 'now' : v))]; } catch (_) { return [f, t]; } })]); }
  async ask(op, more) { const at = this.log.length; this.op(op, more); this.at = at; return this.until(op, (x) => x[1] === ({ pair: 'pairing' }[op] || op)); }
  said(t, id) { return this.until(`${t} ${id}`, (x) => x[1] === t && (id === undefined || x[2] === id || (x[2] && x[2].macId === id))); }
  of(h, more) { return this.stored(h, { macId: h.name, macName: `Host ${h.name}`, ...more }); }
  // The whole pairing with a host, up to its welcome.
  async pair(h, name = h.name) {
    await this.ask('pair', { address: '127.0.0.1', port: h.port, macName: 'Desk', id: 'met', route: '127.0.0.1' });
    const ws = await h.sock(); await h.got(ws, 'pair.start'); say(ws, { t: 'pair.nonce', nonce: 'ab'.repeat(16) });
    await h.got(ws, 'pair.reveal'); await this.until('code', (x) => x[1] === 'change' && x[5] && x[5][0] === 'code');
    this.op('confirm'); await h.got(ws, 'pair.confirm');
    say(ws, { t: 'pair.ok', token: TOKEN, macId: name, macName: `Host ${name}`, os: 'win' });
    await h.got(ws, 'hello'); say(ws, { t: 'welcome', macId: name, macName: `Host ${name}`, os: 'win' });
    await this.said('welcome', name);
    return ws;
  }
}

const SCENES = {
  async pairing(s) {
    const a = await s.host('a'), b = await s.host('b');
    s.begin(); s.op('start');
    const w = await s.pair(a); await s.ask('list');
    await s.ask('pair', { address: '127.0.0.1', port: b.port }); await s.ask('pair', { address: '127.0.0.1', port: b.port }); // one at a time
    const wb = await b.sock(); await b.got(wb, 'pair.start'); s.op('cancel'); s.op('cancel'); await b.got(wb, 'pair.cancel'); await s.ask('list');
    await s.ask('pair', { address: '127.0.0.1', port: 1 }); await s.until('failed', (x) => x[1] === 'change' && x[5] && x[5][0] === 'failed');
    await s.pair(b); await s.ask('list'); s.keep();
    s.op('disconnect', { id: 'a' }); await a.got(w, 'bye'); await s.ask('list');
  },
  async again(s) { // paired anew: the old link goes
    const a = await s.host('a'), b = await s.host('b');
    s.begin({ files: { [s.list]: [s.of(a), s.of(b)] } }); s.op('start');
    await a.welcome({ macId: 'a', macName: 'Host a' }); await s.said('welcome', 'a'); await b.welcome({ macId: 'b', macName: 'New b' }); await s.said('welcome', 'b');
    await s.pair(a); await s.ask('list'); s.keep();
    s.op('forget', { id: 'a' }); await s.said('remove', 'a'); s.op('forget', { id: 'a' }); await s.ask('list');
    const wb = b.socks[0]; say(wb, { t: 'error', code: 'bad_token' }); await s.said('remove', 'b'); // forgotten there
    await s.ask('list'); s.keep(); await sleep(100);
  },
  // Both hold each other: the smaller id dials, the larger waits; one that came in is the link.
  async tie(s) {
    const a = await s.host('a'), z = await s.host('z');
    s.begin({ files: { [s.list]: [s.of(a), s.of(z)] }, wait: 5000 });
    for (const id of ['a', 'z']) s.op('guest', { id, on: true });
    s.op('start');
    await z.welcome(); await s.said('welcome', 'z');
    await sleep(700); s.note(['waiting', a.socks.length]);
    await a.welcome({}, 9000); await s.said('welcome', 'a');
    s.op('here', { id: 'a', on: true }); s.op('in', { id: 'a' }); await s.said('closed', 'a');
    s.op('poke', { id: 'a' }); await sleep(1600); s.note(['held', a.socks.length]);
    s.op('parted', { id: 'a' }); await s.ask('list'); s.op('here', { id: 'a' }); s.op('out', { id: 'a' }); await sleep(600);
    s.op('connect', { id: 'a' }); await a.welcome({}, 9000); await s.said('welcome', 'a');
    s.op('in', { id: 'nobody' }); s.op('out', { id: 'nobody' }); s.op('parted', { id: 'nobody' });
    s.op('guest', { id: 'z' }); z.socks[0].close(1001); await s.said('closed', 'z'); await z.welcome(); await s.said('welcome', 'z');
    s.op('close'); await s.said('closed', 'a'); await s.ask('pair', { address: '127.0.0.1', port: a.port }); await s.ask('grant', { g: { macId: 'q', addrs: ['127.0.0.1'], port: 5, fp: 'aa', token: 't' } });
    await sleep(200); // the other ends hear it
  },
  async grants(s) {
    if (s.mac) return SCENES.macGrants(s);
    const a = await s.host('a', MINE, '127.0.0.3'), b = await s.host('b', MINE, '127.0.0.2');
    s.begin(); await s.ask('grant', { g: { macId: 'early', addrs: ['127.0.0.1'], port: 1, fp: 'aa', token: 't' } });
    s.op('forget', { id: 'early' }); s.op('start');
    const g = { macId: 'a', macName: 'é'.repeat(70), os: 'linux', port: a.port, fp: MINE.fp.toUpperCase().replace(/(..)(?!$)/g, '$1:'), token: TOKEN, addrs: ['127.0.0.4', 5, '', '127.0.0.3', '127.0.0.5'] };
    await s.ask('grant', { g });
    await a.welcome({ macName: 'A' }); await s.said('welcome', 'a'); s.keep();
    await s.ask('grant', { g }); await s.ask('grant', { g: { ...g, token: 'b2'.repeat(32) } }); s.keep();
    await s.ask('grant', { g: { ...g, macId: 'b', port: 1, addrs: ['127.0.0.2'] } }); await s.until('refused', (x) => x[1] === 'change' && x[3] === 'reconnecting');
    await s.ask('grant', { g: { ...g, macId: 'b', port: b.port, addrs: ['127.0.0.9', '127.0.0.2'] } });
    await b.welcome(); await s.said('welcome', 'b');
    for (const x of [null, 5, {}, { macId: 'm' }, { ...g, macId: 'm' }, { ...g, macId: 'c', addrs: 'x' }, { ...g, macId: 'c', addrs: [] }, { ...g, macId: 'c', port: '5' }, { ...g, macId: 'c', port: 1.5 }, { ...g, macId: 'c', token: 5 }, { ...g, macId: 'c', fp: null }, { ...g, macId: '' }]) await s.ask('grant', { g: x });
    s.op('close');
  },
  async macGrants(s) { // one address, and what the pages show
    if (!s.mac) return s.begin();
    const a = await s.host('a', MINE, '127.0.0.3'), b = await s.host('b', MINE, '127.0.0.20');
    s.begin(); await s.ask('view'); s.op('start');
    const g = { macId: 'a', macName: 'é'.repeat(70), os: 'linux', port: a.port, fp: MINE.fp.toUpperCase().replace(/(..)(?!$)/g, '$1:'), token: TOKEN, address: '127.0.0.3' };
    await s.ask('grant', { g });
    const w = await a.welcome({ macName: 'A' }); await s.said('welcome', 'a'); s.keep(); await s.ask('view');
    await s.ask('grant', { g }); await s.ask('grant', { g: { ...g, token: 'b2'.repeat(32) } }); s.keep();
    await s.ask('grant', { g: { ...g, macId: 'b', port: 1, address: '127.0.0.2' } }); await s.until('refused', (x) => x[1] === 'change' && x[3] === 'reconnecting');
    s.op('seen', { id: 'b', v: { address: '127.0.0.20', port: b.port } }); s.op('poke all');
    await b.welcome(); await s.said('welcome', 'b'); await s.ask('view');
    const c = await s.host('better', MINE, '127.0.0.30', a.port); s.op('seen', { id: 'a', v: { address: '127.0.0.30', port: a.port } }); s.op('better');
    const n = await c.sock(); await c.got(n, 'hello'); say(n, { t: 'welcome', resumed: true }); await sleep(400); s.keep(); void w;
    for (const x of [null, 5, {}, { macId: 'm' }, { ...g, macId: 'm' }, { ...g, macId: 'c', address: '' }, { ...g, macId: 'c', port: '5' }, { ...g, macId: 'c', port: 1.5 }, { ...g, macId: 'c', token: 5 }, { ...g, macId: 'c', fp: null }, { ...g, macId: '' }]) await s.ask('grant', { g: x });
    s.op('close');
  },
  async ten(s) {
    const b = await s.host('b');
    s.begin();
    for (let k = 0; k < 11; k++) await s.ask('grant', { g: { macId: `n${k}`, macName: k % 2 ? '' : ['q', 1], os: 'odd', port: 1, fp: 12, token: 't', addrs: ['127.0.0.1'], address: '127.0.0.1' } });
    await s.ask('pair', { address: '127.0.0.1', port: b.port }); // ten is the most
    await s.ask('list'); s.keep(); s.op('close');
  },
  async busy(s) { // the only one is busy; of two, the ones told so
    const a = await s.host('a'), b = await s.host('b');
    s.begin({ files: { [s.list]: [s.of(a), s.of(b)] } }); s.op('start');
    const x = await a.welcome(); await s.said('welcome', 'a'); const y = await b.welcome(); await s.said('welcome', 'b'); // one after the other: they may come in either order
    const count = async (what) => { const was = [x, y].map((w) => w.pings.length); await sleep(3300); s.note([what, ...[x, y].map((w, k) => (w.pings.length - was[k] > 1 ? 'often' : 'seldom'))]); };
    await count('both idle'); s.op('busy', { id: 'a', on: true }); await count('one busy');
    s.op('busy', { id: 'a', on: null }); s.op('forget', { id: 'b' }); await s.said('remove', 'b'); await count('one left');
    s.op('busy', { id: 'a', on: false }); await count('told idle');
  },
  async bluetooth(s) {
    if (s.mac) return s.begin(); // it never dials over it
    const a = await s.host('a'), b = await s.host('b');
    s.begin({ files: { 'pairings.json': [s.of(a, { address: 'ble:a' }), s.of(b), s.of(b, { macId: 'c', ble: true, address: '127.0.0.9', port: 1 })] } });
    await s.ask('list'); s.op('ble', { id: 'a', port: a.port }); s.op('start');
    await b.welcome(); await s.said('welcome', 'b'); await a.welcome(); await s.said('welcome', 'a'); await s.ask('list'); s.keep();
    s.op('disconnect', { id: 'c' }); await s.ask('list'); s.op('connect', { id: 'c' }); s.op('in', { id: 'c' }); await s.ask('list');
    s.op('disconnect', { id: 'a' }); await s.ask('list');
    if (s.win) { s.op('ble', { id: 'b', port: b.port }); s.op('bleInput', { on: true }); await s.said('closed', 'b'); await b.welcome(); await s.said('welcome', 'b'); await s.ask('list'); s.op('bleInput', {}); }
  },
  // Files of every age and kind, whole and odd.
  async files(s, r) {
    const any = (l) => l[r(l.length)];
    const token = () => any(['t1', 't2', 't3', '', 5, undefined]);
    const host = () => any([() => ({ macId: any(['a', 'b', 'c', '', 5]), macName: 'N', address: any(['1.2.3.4', '1.2.3.4', '']), port: any([1, 1, 1.5, '1', null]), fp: any(['aa', 'aa', '']), token: token(), extra: 1, ...(s.mac && r(3) === 0 ? { macId: undefined, id: any(['a', 'b', 'e']), name: any(['Old', '']), macName: undefined, lastSeen: any([5, 0, undefined]), os: any(['win', undefined]) } : {}) }), () => ({ macId: any(['a', 'b', 'c', 'd']), macName: 'N', address: '1.2.3.4', port: 1, fp: 'aa', token: any(['t1', 't2', 't3', '']) }), () => any([null, 5, 'x', [], {}])])();
    const guest = () => any([() => ({ id: any(['g1', 'g2', 'g3']), name: 'G', tokenHash: any(['h1', 'h2', 'h3', 'h4']) }), () => any([null, 5, {}, { id: 'x' }])])();
    const list = (f) => Array.from({ length: r(4) }, f);
    s.begin();
    for (let k = 0; k < 60; k++) {
      for (const f of fs.readdirSync(s.dir)) fs.unlinkSync(path.join(s.dir, f));
      const files = {};
      if (r(3)) files['pairing.json'] = any([host(), host(), host(), '{broken']);
      if (r(3)) files[s.list] = any([list(host), list(host), Array.from({ length: 13 }, (_, i) => ({ macId: `h${i}`, address: 'x', port: 1, fp: 'a', token: 't' })), s.mac ? 'no' : {} /* today's Mac app falls over on one that's no list */, 'no']);
      if (r(3)) files['paired.json'] = list(guest);
      if (r(2)) files['paired-mesh.json'] = any([list(guest), {}, 5]);
      if (r(2)) files['multi.json'] = any([{ on: true, imported: { hosts: list(token), guests: ['h1'] }, more: 1 }, { on: true }, { imported: { hosts: 5, guests: Array.from({ length: 50 }, (_, i) => `h${i + 3}`) } }]);
      s.put(files); s.op('fresh'); await s.ask('list'); await s.ask('guests'); if (r(2)) await s.ask('guests');
      s.keep();
    }
  },
};

if (require.main === module) (async () => {
  const T0 = Date.now(), jobs = [];
  for (const sys of ['linux', 'windows', 'mac']) for (const name of Object.keys(SCENES)) for (let k = 0; k < (name === 'files' ? 3 : 1); k++) if (!only || name === only) jobs.push([name, sys, Number(seed0) + k]);
  let bad = 0, said = 0;
  await Promise.all(jobs.map(async ([name, sys, seed]) => {
    try {
      const both = await Promise.all(['js', 'cpp'].map(async (kind) => {
        const s = new Keeper(kind, sys, true);
        let x = seed * 2654435761 >>> 0 || 1, plain;
        const r = (m) => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % m; };
        try { await inTime(SCENES[name](s, r)); await s.still(); plain = s.plain(); } catch (e) { throw new Error(`${kind}: ${e.message}`); } finally { if (s.p) await s.end().catch((e) => { s.late = e; }); }
        if (s.late) throw new Error(`${kind}: ${s.late.message}`);
        return plain;
      }));
      const d = differ(...both);
      if (d) throw new Error(d);
      said += Object.values(both[0]).reduce((a, l) => a + l.length, 0);
      if (process.env.TIMES) console.log(`${((Date.now() - T0) / 1000).toFixed(1)} s ${name} ${sys}`);
    } catch (e) { if (++bad < 8) console.log(`FAIL ${name} ${sys}: ${String(e.message).slice(0, 1500)}`); }
  }));
  fs.rmSync(base, { recursive: true, force: true });
  console.log(bad ? `FAIL: ${bad} of ${jobs.length} (seed ${seed0})` : `links: ${jobs.length} runs the same with both, ${said} things said (seed ${seed0})`);
  process.exit(bad ? 1 : 0);
})();
