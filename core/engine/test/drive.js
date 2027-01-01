// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive in C++ against today's. engine: the same random edits, looks, merges and downloads to both. mesh: three whole computers,
// C++ and today's in a mix, files made, changed and deleted on all while links come and go: all the same in the end, nothing lost.
//   node test/drive.js <drive-test> engine [steps] [seed] | mesh <kinds: c or j, three> [rounds] [seed]
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), https = require('https'), crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const S = path.join(__dirname, '../../../shared');
const P = require(S + '/protocol.js'), D = require(S + '/drive.js'), DF = require(S + '/drive-folders.js'), H = require(S + '/drive-host.js'), { foldersHost } = require(S + '/folders-host.js');
// Today's throws when the file it wants to keep beside theirs is gone (two devices sending the same version at once do that) and forgets the
// whole message with it; ours goes on. Here it goes on too, or the rest couldn't be compared.
const keep = D.Drive.prototype._keepAsConflict;
D.Drive.prototype._keepAsConflict = async function (rel) { if (fs.lstatSync(this.abs(rel), { throwIfNoEntry: false })) await keep.call(this, rel); };
// Two of today's are never without one of ours between them: with only today's a taken offer, or another folder, waits for the next session.
const [, , bin, part, a3, a4, a5] = process.argv;
let seed = Number((part === 'mesh' ? a5 : a4) || Date.now() % 1000000);
const seed0 = seed;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
const pick = (l) => l[rnd(l.length)];
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drive-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (await fn()) return; throw new Error('never: ' + what); };
const copy = (x) => JSON.parse(JSON.stringify(x));
const byP = (l) => [...l].sort((a, b) => (a.p < b.p ? -1 : 1));
function tree(dir) {
  const o = {};
  const walk = (d, r) => { for (const n of fs.readdirSync(d)) { if (n === '.twindesk') continue; const s = fs.lstatSync(path.join(d, n)); const p = r ? r + '/' + n : n; if (s.isDirectory()) { o[p + '/'] = 1; walk(path.join(d, n), p); } else if (s.isFile()) o[p] = fs.readFileSync(path.join(d, n), 'utf8'); } };
  if (fs.existsSync(dir)) walk(dir, '');
  return o;
}
function child(args, on) {
  const c = spawn(bin, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const waits = new Map();
  let q = 0;
  require('readline').createInterface({ input: c.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m.q) { waits.get(m.q)(m.v); waits.delete(m.q); } else on(m); });
  c.on('exit', (code, sig) => { if (code || sig || !c.stdin.writableEnded) { console.error('ours ended', code, sig); process.exit(1); } });
  return { c, say: (m) => c.stdin.write(JSON.stringify(m) + '\n'), ask: (m) => new Promise((r) => { waits.set(++q, r); c.stdin.write(JSON.stringify({ ...m, q }) + '\n'); }) };
}

async function engine() {
  const steps = Number(a3 || 200);
  let clock = Date.now() + 60000;
  const heard = { js: [], c: [] };
  const o = child(['engine'], (m) => heard.c.push(m));
  // The rules by themselves.
  const e1 = 'e\u0301', rels = ['a', '../x', '/etc', 'a//b', 'a\\b', '', 'x/./y', 'x/' + e1 + '.txt', 'con.txt', 'COM1', 'com0.a.b', 'a:b', 'a.', 'b ', '.twindesk/x', 'x.PART', '~$a', '.~lock.a#', '._x', 'Thumbs.DB', '.Trash-1000', 'a'.repeat(1025), 'd/' + 'é'.repeat(70) + '.txt', '.hidden', 'd.x/none', 'lpt¹', ' . x. ', '😀'.repeat(40), 'a\u0000b', '가', '\u1112\u1161\u11ab', 'Å', '\u212b'];
  const entries = [{ p: 'a', s: 1, m: 5.7, h: 'a'.repeat(64), d: false, v: { x: 1, y: 0, z: 1.5, 7: 2 }, by: 'b'.repeat(99) }, { p: 'a', v: {}, d: true }, { p: 'a', v: { x: 1 }, d: true, h: 'zz', s: 5 }, { p: 'a', v: { x: 1 }, h: 'A'.repeat(64), s: 1 }, { p: 'a', v: { x: 1 }, h: 'a'.repeat(64), s: -1 }, { p: 'a', v: { x: 1 }, h: 'a'.repeat(64), s: 1, m: -4 }, null, 5, { p: 3, v: { x: 1 }, d: true }];
  const folders = [{ id: 'a'.repeat(16), name: 'Pics', path: '/x/y', devices: ['a', 'a', '', 4, 'b'] }, { id: 'b'.repeat(16), name: 'pics', path: 'rel', devices: 'all' }, { id: 'zz' }, { id: 'c'.repeat(16), name: 'CON', devices: ['b'] }, { id: 'a'.repeat(16), name: 'again' }, { id: 'd'.repeat(16) }, 7];
  const home = process.platform === 'win32' ? 'C:\\me' : '/home/me';
  process.env.HOME = process.env.USERPROFILE = home;
  const got = await o.ask({ op: 'pure', home, rels, entries, folders, who: 'My/PC:' + 'x'.repeat(50), t: 1793000000000 });
  rels.forEach((r, k) => {
    assert.deepStrictEqual(got.rels[k].slice(0, 2), [D.cleanRel(r) || '', D.holdable(r, 'win32')], JSON.stringify(r.slice(0, 40)));
    if (r && !r.startsWith('/') && !/\/\/|\.\//.test(r)) assert.strictEqual(got.rels[k][2], D.conflictName(r, 'My/PC:' + 'x'.repeat(50), 1793000000000));
    assert.strictEqual(got.rels[k][3], DF.safeName(r));
  });
  assert.deepStrictEqual(got.entries, entries.map((x) => D.cleanEntry(x)));
  assert.deepStrictEqual([got.folders, got.serve], [DF.cleanFolders(folders), DF.forDevice({ drive: { folders } }, 'a')]);

  for (const platform of ['linux', 'win32', 'darwin']) {
    heard.js.length = heard.c.length = 0;
    const dirs = ['js', 'c'].map((n) => path.join(base, platform, n));
    for (const d of dirs) for (const n of ['Drive', 'trash', 'out']) fs.mkdirSync(path.join(d, n), { recursive: true });
    let js, refuse = false, gone = 0;
    const both = (fn) => { const r = dirs.map((d) => fn(path.join(d, 'Drive'), d)); assert.deepStrictEqual(r[0], r[1]); return r[0]; };
    const start = async () => {
      js = new D.Drive({ me: 'mm', meName: 'Me', folder: () => path.join(dirs[0], 'Drive'), indexFile: path.join(dirs[0], 'index.json'), watch: false, platform, now: () => clock, trash: async (p) => { if (refuse) throw new Error('no Trash'); fs.renameSync(p, path.join(dirs[0], 'trash', path.basename(p) + '.' + gone++)); } });
      js.on('changed', (l, r, echo) => heard.js.push(copy({ changed: l, from: r.from, to: r.to, by: echo ? echo.from : 0, known: echo ? [...echo.paths].sort() : [] })));
      const w = o.ask({ op: 'start', me: 'mm', name: 'Me', dir: path.join(dirs[1], 'Drive'), index: path.join(dirs[1], 'index.json'), trash: path.join(dirs[1], 'trash'), platform: { win32: 'win', darwin: 'mac', linux: 'linux' }[platform], now: clock });
      await js.start(); assert.strictEqual(await w, '');
      js.scan = async () => {}; // looks only when told, as ours does without watching
    };
    await start();
    const names = ['a.txt', 'A.txt', 'b.txt', 'd/a.txt', 'd/b.txt', 'd/e/c.txt', 'é.txt', 'f/x', ...(process.platform === 'win32' ? [] : ['con.txt', 'q:r']), '.DS_Store', 'd/x.part'];
    const live = []; // downloads on their way: [today's, ours, text]
    const check = async (what) => {
      const c = await o.ask({ op: 'look' });
      const s = js.status(); delete s.error;
      assert.deepStrictEqual({ e: byP(c.entries), n: c.n, s: c.status }, { e: byP(js.entries()), n: js.cursor().n, s }, what);
      both((d) => tree(d));
      both((d, r) => fs.readdirSync(path.join(r, 'trash')).map((n) => n.replace(/\.\d+$/, '')).sort());
      const flat = (l) => l.map((x) => ({ ...x, changed: byP(x.changed) }));
      assert.deepStrictEqual(flat(heard.c), flat(heard.js), what); heard.c.length = heard.js.length = 0;
    };
    const theirs = {}; // another device's index, by path
    for (let k = 0; k < steps; k++) {
      clock += pick([10, 5000, 60000]);
      const n = pick(names), f = (d) => path.join(d, ...n.split('/'));
      const what = pick(['write', 'write', 'write', 'fresh', 'touch', 'remove', 'nfd', 'link', 'dir', 'scan', 'scan', 'merge', 'merge', 'merge', 'adopt', 'adopt', 'adopt', 'adopt', 'release', 'again', 'refuse', 'open', 'locked']);
      const say = `${platform} step ${k} ${what} ${n}`;
      if (what === 'write' || what === 'fresh') {
        const text = 'text ' + rnd(6), t = what === 'fresh' ? clock - 100 : clock - 10000 - rnd(5) * 1000 - 0.4;
        both((d) => { try { fs.mkdirSync(path.dirname(f(d)), { recursive: true }); fs.writeFileSync(f(d), text); fs.utimesSync(f(d), t / 1000, t / 1000); return 1; } catch (e) { return e.code; } });
      } else if (what === 'touch') both((d) => { try { fs.utimesSync(f(d), (clock - 20000) / 1000, (clock - 20000) / 1000); return 1; } catch (e) { return e.code; } });
      else if (what === 'remove') both((d) => fs.rmSync(f(d), { force: true, recursive: true }));
      else if (what === 'nfd') both((d) => { fs.writeFileSync(path.join(d, 'u' + e1), 'x'); fs.utimesSync(path.join(d, 'u' + e1), clock / 1000 - 9, clock / 1000 - 9); });
      else if (what === 'link') both((d, r) => { if (!fs.existsSync(path.join(d, 'f'))) try { fs.symlinkSync(path.join(r, 'out'), path.join(d, 'f')); } catch (e) { return e.code; } });
      else if (what === 'dir') both((d) => { if (!fs.existsSync(path.join(d, 'f')) || fs.lstatSync(path.join(d, 'f')).isSymbolicLink()) { fs.rmSync(path.join(d, 'f'), { force: true }); fs.mkdirSync(path.join(d, 'f')); } });
      else if (what === 'scan') { const w = o.ask({ op: 'scan', now: clock }); await D.Drive.prototype.scan.call(js); await w; }
      else if (what === 'refuse') { if (refuse) { refuse = false; await o.ask({ op: 'refuse', on: false }); } }
      else if (what === 'again') {
        live.length = 0;
        const w = o.ask({ op: 'stop' }); await js.stop(); await w;
        const idx = dirs.map((d) => { const j = JSON.parse(fs.readFileSync(path.join(d, 'index.json'))); return { ...j, folder: 0, entries: byP(j.entries) }; });
        assert.deepStrictEqual(idx[1], idx[0], say); // the same file: either app goes on with the other's
        if (rnd(2)) { const [x, y] = dirs.map((d) => fs.readFileSync(path.join(d, 'index.json'), 'utf8')); fs.writeFileSync(path.join(dirs[0], 'index.json'), y.replace(path.join(dirs[1], 'Drive'), path.join(dirs[0], 'Drive'))); fs.writeFileSync(path.join(dirs[1], 'index.json'), x.replace(path.join(dirs[0], 'Drive'), path.join(dirs[1], 'Drive'))); }
        await start();
      } else if (what === 'open') { const e = js.index.get(n), h = e ? e.h : 'a'.repeat(64); const x = await js.open(n, h); assert.strictEqual(await o.ask({ op: 'open', p: n, h }), x ? x.size : null, say); }
      else if (what === 'merge') {
        const l = [];
        for (let i = 1 + rnd(5); i; i--) {
          const p = pick(names), mine = js.index.get(p), was = theirs[p];
          const v = { ...pick([mine && mine.v, was && was.v, {}, mine && was && { ...mine.v, ...was.v }]) };
          if (rnd(4)) v[pick(['t1', 't2'])] = 1 + rnd(4);
          const text = 'text ' + rnd(6), d = !rnd(4);
          l.push(theirs[p] = { p, s: d ? 0 : text.length, m: Math.floor(clock / 1000 - 12 + rnd(9)) * 1000, h: d ? '' : crypto.createHash('sha256').update(text).digest('hex'), d, v, by: pick(['aa', 'zz']), text });
        }
        const w = o.ask({ op: 'merge', entries: l, peer: 'Them', now: clock });
        const pulls = await js.merge(l, 'Them', 7), c = await w;
        const plain = (p) => copy({ p: p.p, h: p.h, s: p.s, m: p.m, entry: p.entry, expect: p.expect, echo: p.echo });
        assert.deepStrictEqual({ pulls: c.pulls.map(plain), deferred: c.deferred }, { pulls: pulls.map((p) => plain({ ...p, entry: { ...p.entry, text: undefined } })), deferred: pulls.deferred }, say);
        pulls.forEach((p, i) => live.push([p, c.pulls[i].n, l.find((x) => x.h === p.h).text]));
      } else if ((what === 'adopt' || what === 'release') && live.length) {
        const [[p, num, text]] = live.splice(rnd(live.length), 1);
        if (what === 'release') { js.release(p); await o.ask({ op: 'release', n: num }); }
        else {
          const body = rnd(8) ? text : 'broken', tmp = js.tempPath();
          fs.writeFileSync(tmp, body);
          const w = o.ask({ op: 'adopt', n: num, text: body, now: clock });
          const ok = await js.adopt(p, tmp).catch(() => 'threw');
          const c = await w;
          if (ok === 'threw') assert.strictEqual(c.ok, false, say); else assert.deepStrictEqual(c, { ok, left: false }, say);
        }
      }
      if (what === 'again' || !/write|fresh|touch|remove|nfd|link|dir/.test(what)) await check(say);
    }
    const w = o.ask({ op: 'stop' }); await js.stop(); await w;
  }
  o.c.stdin.end();
  console.log(`Drive's engine, seed ${seed0}: ${steps} steps the same, three systems`);
  process.exit(0);
}

async function mesh() {
  process.env.HOME = process.env.USERPROFILE = base; // where a folder that's taken goes, today's
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=td', '-keyout', base + '/key.pem', '-out', base + '/cert.pem'], { stdio: 'ignore' });
  const cert = fs.readFileSync(base + '/cert.pem'), key = fs.readFileSync(base + '/key.pem');
  const fp = P.normFingerprint(new crypto.X509Certificate(cert).fingerprint256);
  const ids = ['A', 'B', 'C'], pcs = {}, rounds = Number(a4 || 4), linked = new Map();
  const said = [], note = (...l) => { said.push([Math.round(process.uptime() * 1000), ...l].join(' ')); if (said.length > 150) said.shift(); }; // the last of it, for when it goes wrong
  const route = (from, to, m) => note(from, to, m.t, m.p || m.id || '', (m.entries || []).length, (m.entries || []).slice(0, 6).map((e) => e.p + (e.d ? ' gone ' : ' ') + JSON.stringify(e.v))) || setImmediate(() => { if (linked.has([from, to].sort().join(''))) pcs[to].message(from, copy(m)); });
  for (const [k, id] of ids.entries()) {
    const home = path.join(base, id), data = path.join(home, 'data'), trash = path.join(home, 'trash');
    fs.mkdirSync(data, { recursive: true }); fs.mkdirSync(trash);
    const pc = pcs[id] = { id, home, trash, settings: { on: false, folder: path.join(home, 'Drive'), folders: [] } };
    if (a3[k] === 'c') {
      await new Promise((r) => { pc.o = child(['host', base], (m) => { if (m.port) { pc.port = m.port; r(); } else if (m.log) note(id, m.log); else route(id, m.to, m.m); }); });
      Object.assign(pc, {
        start: async () => pc.o.say({ op: 'start', id, home, data, trash, settings: pc.settings }),
        stop: async () => { pc.settings = await pc.o.ask({ op: 'stop' }); },
        up: (to, s) => pc.o.say({ op: 'up', id: to, s }), down: (to) => pc.o.say({ op: 'down', id: to }),
        message: (from, m) => pc.o.say({ op: 'msg', id: from, m }),
        action: (name, a) => pc.o.say({ op: 'action', name, a }), on: (on) => pc.o.say({ op: 'on', on }), folder: (p) => pc.o.say({ op: 'folder', path: p }),
        view: () => pc.o.ask({ op: 'view' }),
      });
    } else {
      let bus, peers, request, sessions = new Map(), gone = 0;
      const srv = https.createServer({ key, cert }, (q, r) => { if (!(request && request(q, r))) { r.writeHead(404); r.end(); } });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      pc.port = srv.address().port;
      Object.assign(pc, {
        start: async () => {
          bus = new Map(); peers = { welcome: [], closed: [], transport: [] }; request = null; sessions = new Map();
          const s = { drive: pc.settings }, on = (t, fn) => { if (!bus.has(t)) bus.set(t, []); bus.get(t).push(fn); };
          const mine = pc.h = H.createMesh({ settings: s, save: () => {}, me: id, meName: id, userData: data, trash: async (p) => fs.renameSync(p, path.join(trash, path.basename(p) + '.' + gone++)),
            mesh: { on, onPeer: (e, fn) => peers[e].push(fn), send: (to, m) => { route(id, to, m); return true; }, session: (x) => sessions.get(x) || null, peerName: (x) => x, isComputer: (x) => x !== 'phone', connectedIds: () => [...sessions.keys()], setRequest: (fn) => { request = fn; } } });
          pc.f = foldersHost({ settings: () => s, save: () => {}, push: () => {}, getDrive: () => mine, loadDrive: () => mine, devices: () => [...sessions.keys()].map((x) => ({ id: x, name: x, os: 'linux', connected: true })) });
        },
        stop: async () => { await pc.h.stop(); },
        up: (to, s) => { sessions.set(to, s); peers.welcome.forEach((f) => f(to)); }, down: (to) => { sessions.delete(to); peers.closed.forEach((f) => f(to)); },
        message: (from, m) => (bus.get(m.t) || []).forEach((f) => f(m, from)),
        action: (name, a) => pc.f.actions[name](a), on: (on) => pc.h.setOn(on), folder: (p) => pc.h.setFolder(p),
        view: async () => copy({ drive: pc.h.view(), folders: pc.f.view() }),
      });
    }
    await pc.start();
  }
  const link = (a, b) => { // a hosts
    const token = crypto.randomBytes(16).toString('hex'), n = [a, b].sort().join('');
    if (linked.has(n)) return;
    linked.set(n, [a, b]);
    pcs[a].up(b, { host: true, token, address: '127.0.0.1', transport: 'ip' });
    pcs[b].up(a, { host: false, token, address: '127.0.0.1', port: pcs[a].port, fp, transport: 'ip' });
  };
  const cut = (n) => { const l = linked.get(n); if (!l) return; linked.delete(n); pcs[l[0]].down(l[1]); pcs[l[1]].down(l[0]); };
  const drive = (id) => path.join(pcs[id].home, 'Drive'), shared = {};
  let made = 0;
  const edit = (dir) => {
    const n = pick(['a.txt', 'b.txt', 'd/a.txt', 'd/e/é.txt', 'x' + made % 9]), f = path.join(dir, n);
    if (rnd(4)) {
      const text = rnd(12) ? 'made ' + made++ : String(made++).repeat(300000);
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text);
      const t = Date.now() / 1000 - 5 - rnd(50) / 10; fs.utimesSync(f, t, t);
    } else fs.rmSync(f, { force: true });
  };
  const same = async (what, of, ms = 60000) => {
    let l = [];
    if (process.env.SHOW) console.error(Math.round(process.uptime()), what);
    await until(() => { try { l = of.map((d) => JSON.stringify(Object.entries(tree(d)).filter(([k]) => !k.endsWith('/')).sort())); return l.every((x) => x === l[0]); } catch (e) { if (e.code !== 'ENOENT') throw e; return false; } }, 'the same: ' + what, ms).catch(async (e) => { const all = l.map((x) => Object.fromEntries(JSON.parse(x))); for (const k of new Set(all.flatMap((o) => Object.keys(o)))) if (new Set(all.map((o) => o[k])).size > 1) e.message += `\nFAIL ${k}: ${all.map((o) => (o[k] || '-').slice(0, 20)).join(' | ')}`; for (const id of ids) console.error(id, JSON.stringify(await pcs[id].view()).slice(0, 300)); console.error(said.join('\n')); throw e; });
  };
  for (const id of ids) { fs.mkdirSync(drive(id), { recursive: true }); for (let i = 0; i < 6; i++) edit(drive(id)); pcs[id].on(true); }
  for (let i = 0; i < (a3.includes('j') ? 60 : 1500); i++) { fs.writeFileSync(path.join(drive('A'), 'many' + i), 'm' + i); fs.utimesSync(path.join(drive('A'), 'many' + i), 1.7e9, 1.7e9); } // an index in two parts; today's takes them slowly
  link('A', 'B'); link('B', 'C'); link('C', 'A');
  await same('at first', ids.map(drive));
  // A shared folder: offered, taken; one of them isn't given it.
  const pics = path.join(pcs.A.home, 'pics'); fs.mkdirSync(pics); edit(pics); edit(pics);
  pcs.A.action('folderShare', { path: pics, devices: ['B'] });
  let offer;
  await until(async () => (offer = (await pcs.B.view()).folders.offers[0]), 'offered');
  assert.deepStrictEqual([offer.name, offer.from], ['pics', ['A']]);
  assert.strictEqual((await pcs.C.view()).folders.offers.length, 0);
  pcs.B.action('folderAccept', offer.f);
  let there; await until(async () => (there = (await pcs.B.view()).folders.list[0]), 'taken');
  // Where it is by itself is in the person's home; the made-up computers have their own.
  await until(() => fs.existsSync(there.path), 'made');
  await same('shared', [pics, there.path]);
  for (let r = 0; r < rounds; r++) {
    const cutNow = pick(['AB', 'BC', 'AC', '']);
    if (cutNow) cut(cutNow);
    const off = !rnd(3) ? pick(ids) : ''; // one is closed and changed meanwhile
    if (off) { for (const n of [...linked.keys()]) if (n.includes(off)) cut(n); await pcs[off].stop(); }
    for (let i = 0; i < 8; i++) { edit(drive(pick(ids))); if (!rnd(3)) edit(pick([pics, there.path])); if (!rnd(3)) await wait(rnd(1500)); }
    if (off) await pcs[off].start();
    link('A', 'B'); link('B', 'C'); link('C', 'A');
    await wait(3500);
    await same('round ' + r, ids.map(drive));
    await same('shared, round ' + r, [pics, there.path]);
  }
  // Another folder chosen on one of ours (today's takes its files for deleted then): nothing is.
  const mover = ids[a3.lastIndexOf('c')], before = Object.keys(tree(drive('A'))).filter((k) => !k.endsWith('/')).length;
  pcs[mover].folder(path.join(pcs[mover].home, 'Other'));
  await same('another folder', ids.map((id) => (id === mover ? path.join(pcs[id].home, 'Other') : drive(id))));
  assert.strictEqual(Object.keys(tree(drive('A'))).filter((k) => !k.endsWith('/')).length, before);
  const v = (await pcs.A.view());
  assert.strictEqual(v.drive.connected, true); assert.strictEqual(v.drive.error, '');
  pcs.A.action('folderRemove', v.folders.list[0].id);
  await until(async () => !(await pcs.A.view()).folders.list.length, 'not shared any more');
  assert.ok(fs.existsSync(pics));
  for (const id of ids) { if (pcs[id].o) { await pcs[id].stop(); await new Promise((r) => { pcs[id].o.c.on('exit', r); pcs[id].o.c.stdin.end(); }); } }
  console.log(`Drive between three computers (${a3}), seed ${seed0}: the same in the end`);
}
(part === 'mesh' ? mesh() : engine()).then(() => { fs.rmSync(base, { recursive: true, force: true }); process.exit(0); }, (e) => { console.error(e, 'seed', seed0); process.exit(1); });
