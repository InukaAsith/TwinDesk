// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plughost.cpp and plugrun.cpp against shared/plugin-host.js: three computers, the same plugin on them and the same random steps,
// one after another; what each says, sends, keeps and shows. Then what only a script of its own can do: hang, and fall over.
// node plughost.js <program> [seed] [how many]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { PluginHost } = require('../../../shared/plugin-host.js');

const seed = Number(process.argv[3]) || 1, many = Number(process.argv[4]) || 500;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (l) => l[Math.floor(r() * l.length)];
const IDS = ['a', 'b', 'c'];
const plain = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));

const MANIFEST = { id: 'demo', name: 'Demo', version: '1.0.0', needs: ['peer', 'notify', 'files', 'clipboard', 'devices', 'open'], wants: ['screen'], page: { title: 'P' },
  settings: [{ key: 'n', type: 'number', max: 9, default: 1 }, { key: 'on', type: 'bool' }, { key: 'who', type: 'text', max: 5, default: 'me' }, { key: 'c', type: 'choice', options: [{ value: 'x' }, { value: 'y' }] }, { key: 'k', type: 'color' }],
  contributes: { pages: [{ id: 'main', title: 'M' }], cards: [{ id: 'one', page: 'general' }], general: [{ id: 'g', title: 'G' }] } };
const CODE = `'use strict';
const lib = require('./lib/lib.js');
exports.activate = (ctx) => {
  const got = [], note = (...a) => got.push(a);
  let first = 0;
  ctx.peer.on('hi', (d, from) => { if (d && d.boom) throw new Error('boom'); note('hi', d, from); return { me: ctx.system.name(), from, d }; });
  ctx.peer.on('later', async (d) => { await new Promise((r) => ctx.after(5, r)); if (d === 'no') throw new Error('later no'); return d; });
  ctx.peer.on('big', () => 'x'.repeat(300000));
  ctx.peer.on('odd', () => undefined);
  ctx.peer.onChange(() => { first++; });
  ctx.peer.onRevoke((dev) => note('revoked', dev));
  ctx.onSettings((v) => note('settings', v));
  ctx.handle('ask', ({ to, op, d }) => ctx.peer.ask(to, op, d));
  ctx.handle('send', ({ to, op, d }) => ctx.peer.send(to, op, d));
  ctx.handle('devices', () => ctx.peer.devices().map(({ files, ...x }) => x).concat(ctx.devices.list()));
  ctx.handle('may', ({ dev }) => ctx.peer.allowed(dev));
  ctx.handle('settings', () => [ctx.settings(), ctx.system.os, ctx.system.version, ctx.system.api, ctx.system.mesh, ctx.system.language(), ctx.can('net'), ctx.can('peer'), ctx.id, ctx.version, ctx.deviceName('b')]);
  ctx.handle('save', (v) => [ctx.save(v), ctx.settings()]);
  ctx.handle('secret', ({ k, v }) => { if (v !== undefined) ctx.secret.set(k, v); return ctx.secret.get(k); });
  ctx.handle('fail', () => { throw new Error('it said no'); });
  ctx.handle('text', () => { throw 'only text'; });
  ctx.handle('nothing', () => {});
  ctx.handle('got', () => got.splice(0));
  ctx.handle('gave', () => Object.keys(ctx).filter((k) => k !== 'stream' && k !== 'look').sort()) /* stream: not in C++ yet; look: new in TwinDesk 4 */;
  ctx.handle('lib', (a) => [lib.twice(4), lib.name, require('./data.json').x, a]);
  ctx.handle('files', async () => [await ctx.pickFiles(), await ctx.pickFiles({ folders: true }), ctx.receivedFolder(), await ctx.clipboard.read()]);
  ctx.handle('notify', ({ click }) => { ctx.notify('T', 'body', click ? () => note('clicked') : undefined); ctx.clipboard.write('w'); return ctx.open('https://a.test'); });
  ctx.handle('timers', () => new Promise((r) => { let n = 0; const off = ctx.every(1, () => { if (++n === 2) { off(); r(n); } }); const t = setTimeout(() => note('never'), 30); clearTimeout(t); ctx.after(10, () => note('after'))(); }));
  ctx.handle('missing', () => { try { require('./not.js'); } catch (e) { return 'none'; } });
  ctx.handle('nop', () => 1);
  ctx.page(() => [{ title: 'P', rows: [{ label: 'v', value: ctx.settings().n }, { setting: 'on' }, { setting: 'n' }] }]);
  ctx.ui.page('main', () => [{ title: 'M', rows: [{ setting: 'who' }, { setting: 'c', label: 'Mine' }, { setting: 'k' }, { setting: 'none' }], list: [{ setting: 'on' }, { label: 'x', button: { op: 'nop' } }] }]);
  ctx.ui.card('one', () => { if (ctx.settings().on) throw new Error('card broke'); return [{ label: 'c' }]; });
  ctx.ui.general('g', () => ({ note: { text: 'hello' }, rows: [] }));
  ctx.ui.page('undeclared', () => []);
  ctx.state(() => ({ n: ctx.settings().n }));
  return { dispose() {} };
};`;

function put(root, id, code, extra = {}) {
  const dir = path.join(root, id, 'plugins', extra.id || 'demo');
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ ...MANIFEST, ...extra }));
  fs.writeFileSync(path.join(dir, 'main.js'), code);
  fs.writeFileSync(path.join(dir, 'lib/lib.js'), "exports.twice = (x) => x * 2;\nmodule.exports.name = require('./more').name;");
  fs.writeFileSync(path.join(dir, 'lib/more.js'), "module.exports = { name: 'é 💻' };");
  fs.writeFileSync(path.join(dir, 'data.json'), '{"x":5}');
}

class Today {
  constructor(root) {
    this.sent = [], this.away = new Set(), this.all = {};
    const met = (a, b) => a !== b && IDS.includes(b) && !this.away.has(a) && !this.away.has(b);
    for (const id of IDS) {
      const c = this.all[id] = { settings: {}, access: {}, grants: {}, secrets: {}, asked: [], types: new Map(), peerFns: { welcome: [], closed: [] }, answer: null };
      const ids = () => IDS.filter((x) => met(id, x));
      const hub = { peers: () => ids().map((x) => ({ id: x, name: x.toUpperCase(), os: 'win' })), bus: { connectedIds: ids, on: (t, fn) => c.types.set(t, fn), onPeer: (e, fn) => c.peerFns[e].push(fn),
        send: (to, m) => { if (!met(id, to)) return false; const t = JSON.stringify(m); this.sent.push([id, to, JSON.parse(t)]); setImmediate(() => { if (met(id, to)) this.all[to].types.get(m.t)(JSON.parse(t), id); }); return true; } } };
      c.host = new PluginHost({ system: 'win', version: '3.5.0', dir: path.join(root, id, 'plugins'), dataDir: path.join(root, id, 'data'), log: () => {},
        services: { v2: (cap) => (cap === 'screen' ? {} : null), name: () => id, id: () => id, language: () => 'en', notify: (title, body, click) => { c.asked.push(['notify', title, body]); if (click) setImmediate(click); }, open: async (t) => { c.asked.push(['open', t]); return ''; }, openPage() {}, pick: async (o) => (o.folders ? ['/folder'] : ['/file']), received: () => '/in',
          clipboard: { read: async () => 'copied', write: (t) => c.asked.push(['clip', t]) },
          ask: (p, name, cap, { why, all, signal }) => new Promise((res) => { c.asked.push(['ask', p, name, cap, why, all]); c.answer = res; signal.addEventListener('abort', () => { c.asked.push(['withdrawn']); res('deny'); }); }) },
        store: { settings: (p) => c.settings[p], saveSettings: (p, v) => { c.settings[p] = plain(v); }, access: (p) => c.access[p], saveAccess: (p, v) => { c.access[p] = plain(v); }, grants: (p) => c.grants[p], saveGrants: (p, v) => { c.grants[p] = plain(v); }, secret: (p, k) => (c.secrets[p] || {})[k] || '', saveSecret: (p, k, v) => { (c.secrets[p] ||= {})[k] = v; } } });
      c.host.attach({ hub });
    }
  }

  async do(q) {
    const c = this.all[q.on], h = c && c.host;
    switch (q.op) {
      case 'sent': return this.sent.splice(0);
      case 'away': case 'here': {
        const met = IDS.filter((x) => x !== q.on && !this.away.has(x));
        if (q.op === 'away') this.away.add(q.on); else this.away.delete(q.on);
        for (const x of met) for (const [one, other] of [[q.on, x], [x, q.on]]) for (const fn of this.all[one].peerFns[q.op === 'away' ? 'closed' : 'welcome']) fn(other);
        return true;
      }
      case 'run': { const x = h.run(q.p); return x.ok ? '' : x.error; }
      case 'stop': h.stop(q.p); return true;
      case 'stopAll': h.stopAll(); return true;
      case 'call': { const x = await h.callFrom(q.p, q.f, q.args); return x.ok ? { ok: true, value: x.value ?? null } : x; }
      case 'view': return h.view(q.p);
      case 'surface': return h.surface(q.p, q.kind, q.what);
      case 'state': return h.stateOf(q.p);
      case 'set': return h.setSettings(q.p, q.v);
      case 'allow': return h.allow(q.p, q.dev, q.how);
      case 'grant': return h.grant(q.p, q.cap, q.how);
      case 'guard': { const l = h.live.get(q.p); if (!l) return [false, false]; try { const x = await h._guard(l, 'screen', { why: 'why' }); return [true, x.asked && h._granted(q.p, 'screen') === 'ask']; } catch (_) { return [false, false]; } }
      case 'say': if (c.answer) c.answer(q.v); return true;
      case 'message': { const fn = c.types.get(q.m.t); if (fn && !this.away.has(q.on) && !this.away.has(q.from) && q.from !== q.on && IDS.includes(q.from)) fn(plain(q.m), q.from); return true; }
      case 'keptAccess': c.access[q.p] = q.v; return true;
      case 'kept': return { settings: c.settings, access: c.access, grants: c.grants, secrets: c.secrets, asked: c.asked.splice(0) };
      default: throw new Error(q.op);
    }
  }
}

class Ours {
  constructor(program) {
    this.c = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.n = 0, this.waits = new Map();
    this.ended = new Promise((d) => this.c.on('exit', (code) => { d(code); for (const w of this.waits.values()) w({ ended: code }); }));
    readline.createInterface({ input: this.c.stdout }).on('line', (l) => { const { n, v } = JSON.parse(l), w = this.waits.get(n); this.waits.delete(n); if (w) w(v); else console.error('answered twice', l); });
  }

  do(q) { return new Promise((d) => { const n = ++this.n; this.waits.set(n, d); this.c.stdin.write(JSON.stringify({ n, ...q }) + '\n'); }); }
}

// Times and numbers of questions differ.
const even = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v), (k, x) => (k === 'until' || k === 'used' ? !!x : k === 'q' || k === 'r' ? 0 : k === 'error' && /^(ENOENT|its twindesk-plugin)/.test(x) ? 'no manifest' : x));
const TO = ['a', 'b', 'c', 'nobody'];
const step = () => {
  const on = pick(IDS), p = r() < 0.98 ? 'demo' : pick(['other', '../x']), call = (f, args) => ({ op: 'call', on, p, f, args });
  const v = () => pick([{ n: 5 }, { n: 50, other: 1 }, { on: true }, { on: false, who: 'some text' }, { c: 'y', k: '#FF0000' }, { c: 'z' }, { n: 'x' }, {}]);
  const d = () => pick([null, 1, 'é 💻', { x: [1, null] }, { boom: 1 }, 'no']);
  return pick([
    () => ({ op: 'run', on, p }), () => ({ op: 'run', on, p: 'demo' }), () => (r() < 0.4 ? { op: 'stop', on, p } : call('nop')),
    () => call('ask', { to: pick(TO), op: pick(['hi', 'hi', 'later', 'big', 'odd', 'none', '1bad']), d: d() }), () => call('ask', { to: pick(TO), op: 'hi', d: d() }), () => call('ask', { to: 'b', op: 'hi', d: 'x'.repeat(270000) }),
    () => call('send', { to: pick([...TO, '*']), op: pick(['hi', 'later', '', 'none']), d: d() }), () => call('devices'), () => call('may', { dev: pick([...TO, 5]) }), () => call('settings'), () => call('save', v()),
    () => call('secret', { k: pick(['one', 'two']), v: pick([undefined, 'text', '', 'é']) }), () => call(pick(['fail', 'text', 'nothing', 'gave', 'nope', 'files', 'timers', 'missing'])), () => call('lib', pick([undefined, null, { a: 1 }, 'x'])),
    () => call('notify', { click: r() < 0.5 }), () => call('@set', { key: pick(['n', 'on', 'none']), value: pick([3, true, 'x', null]) }), () => ({ op: 'set', on, p, v: v() }),
    () => ({ op: 'view', on, p }), () => ({ op: 'surface', on, p, ...pick([{ kind: 'page', what: 'main' }, { kind: 'card', what: 'one' }, { kind: 'general', what: 'g' }, { kind: 'page', what: 'undeclared' }]) }), () => ({ op: 'state', on, p }),
    () => ({ op: 'allow', on, p, dev: pick(TO), how: pick(['no', 'no', 'hour', 'always', 'forever']) }), () => ({ op: 'grant', on, p, cap: pick(['screen', 'screen', 'screen', 'peer']), how: pick(['ask', 'hour', 'always', 'no', 'x']) }),
    () => ({ op: 'keptAccess', on, p: 'demo', v: { b: { how: 'hour', until: pick([5, 9e15]), name: 'B' }, x: { how: 'no', until: 0, name: 'Gone' } } }),
    () => ({ op: pick(['away', 'here']), on }),
    () => ({ op: 'message', on, from: pick(TO), m: pick([{ t: 'plugin.hi' }, { t: 'plugin.hi', pl: { demo: '1.0.0', 'Bad Id': '1', x1: 5 } }, { t: 'plugin' }, { t: 'plugin', p: 'demo', r: 999, d: 1 }, { t: 'plugin', p: 'demo', op: 'hi', d: 'sent' }, { t: 'plugin', p: 'nope', op: 'hi', q: 'text' }, { t: 'plugin', p: 'demo', op: 'none', q: 7 }]) }),
  ])();
};

(async () => {
  const t00 = Date.now();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plughost-'));
  const [mine, theirs] = ['c', 'j'].map((x) => path.join(root, x));
  for (const d of [mine, theirs]) for (const id of IDS) { put(d, id, CODE); fs.mkdirSync(path.join(d, id, 'plugins', 'other')); }
  const ours = new Ours(process.argv[2]), today = new Today(theirs);
  await ours.do({ op: 'open', dir: mine });
  const running = new Set();
  // Whatever is on its way arrives: each of our scripts is asked, and answers after all it was sent before.
  const settle = async () => {
    for (let k = 0; k < 4; k++) await Promise.all([...running].map((on) => ours.do({ op: 'call', on, p: 'demo', f: 'nop' })));
    await new Promise((d) => setTimeout(d, 3));
  };
  let done = 0;
  const same = async (q) => {
    const wait = (p) => Promise.race([p, new Promise((d) => { setTimeout(() => d('no answer in 20 s'), 20000).unref(); })]);
    const told = `seed ${seed}, ${done}: ${JSON.stringify(q).slice(0, 300)}`;
    const [x, y] = await Promise.all([wait(ours.do(q)), wait(today.do(q))]);
    if (q.op === 'run' && q.p === 'demo') running.add(q.on);
    if (q.op === 'stop' && q.p === 'demo') running.delete(q.on);
    if (q.op === 'run' && y) return assert.ok(x, told), x; // why, in each one's words
    assert.deepStrictEqual(even(x), even(y), told);
    await settle();
    const order = (l) => even(l).map((m) => JSON.stringify(m)).sort();
    assert.deepStrictEqual(order(await ours.do({ op: 'sent' })), order(await today.do({ op: 'sent' })), `sent, ${told}`);
    for (const on of IDS) {
      const k = { op: 'kept', on };
      assert.deepStrictEqual(even(await ours.do(k)), even(await today.do(k)), `kept, ${told}`);
      if (!running.has(on)) continue;
      const g = { op: 'call', on, p: 'demo', f: 'got' };
      const [a, b] = await Promise.all([ours.do(g), today.do(g)]);
      assert.deepStrictEqual(order(a.value), order(b.value), `got, ${told}`);
    }
    done++;
    return x;
  };
  for (const on of IDS) await same({ op: 'run', on, p: 'demo' });
  while (done < many) {
    const q = step();
    await same(q);
    if (q.op === 'keptAccess') await same({ op: 'run', on: q.on, p: 'demo' }); // what's kept is read before it starts
  }

  const t1 = Date.now();
  // What the person allows first: the question, its answers, a second one meanwhile, and taking it back.
  await same({ op: 'run', on: 'a', p: 'demo' });
  await same({ op: 'grant', on: 'a', p: 'demo', cap: 'screen', how: 'ask' });
  for (const say of [{ op: 'say', v: 'once' }, { op: 'say', v: 'hour' }, { op: 'grant', cap: 'screen', how: 'ask' }, { op: 'say', v: 'once' }, { op: 'grant', cap: 'screen', how: 'no' }, { op: 'grant', cap: 'screen', how: 'ask' }, { op: 'say', v: 'always' }, { op: 'grant', cap: 'screen', how: 'ask' }, { op: 'say', v: 'deny' }, { op: 'say', v: 'once' }]) {
    const g = { op: 'guard', on: 'a', p: 'demo' };
    const w = [ours, today].map((x) => [x.do(g), x.do(g)]);
    await new Promise((d) => setTimeout(d, 5));
    for (const x of [ours, today]) await x.do({ on: 'a', p: 'demo', ...say });
    if (say.op === 'grant' && say.how === 'ask') for (const x of [ours, today]) await x.do({ op: 'say', on: 'a', v: 'deny' });
    const [x, y] = await Promise.all(w.map((l) => Promise.all(l)));
    assert.deepStrictEqual(x, y, `allowed first: ${JSON.stringify(say)}`);
    assert.deepStrictEqual(even(await ours.do({ op: 'kept', on: 'a' })), even(await today.do({ op: 'kept', on: 'a' })), JSON.stringify(say));
  }

  // One that hangs, falls over, or can't start: it alone.
  const bad = async (code, extra) => { put(mine, 'b', code, extra); return ours.do({ op: 'run', on: 'b', p: 'demo' }); };
  assert.match(await bad('syntax error here'), /expect|syntax/i);
  assert.match(await bad('exports.x = 1'), /doesn’t export activate/);
  assert.strictEqual(await bad("exports.activate = () => { throw new Error('no'); }"), 'no');
  assert.match(await bad("require('nothing')"), /Cannot find module 'nothing'/);
  assert.match(await bad("require('electron')"), /Cannot find module 'electron'/);
  assert.strictEqual(await bad("exports.activate = () => { throw new Error(typeof require('fs').readFileSync + require('path').basename(__filename)); }"), 'functionmain.js');
  assert.match(await bad(CODE, { needs: ['computer'] }), /doesn’t have for plugins yet/);
  assert.match(await bad(CODE, { engines: { twindesk: '>=9' } }), /Requires TwinDesk 9/);
  assert.strictEqual(await bad("exports.activate = async () => { throw new Error('later'); }"), '');
  const until = async (what, fn) => { for (let k = 0; k < 400; k++) { if (await fn()) return; await new Promise((d) => setTimeout(d, 20)); } assert.fail(what); };
  await until('it failed later', async () => (await ours.do({ op: 'view', on: 'b', p: 'demo' })).error === 'later');
  const wild = "exports.activate = (ctx) => { ctx.handle('hang', () => { for (;;); }); ctx.handle('deep', () => { const f = () => f(); f(); }); ctx.handle('much', () => { const l = []; for (;;) l.push(new Array(1e6).fill(1)); }); }";
  assert.strictEqual(await bad(wild), '');
  assert.strictEqual((await ours.do({ op: 'call', on: 'b', p: 'demo', f: 'deep' })).ok, false);
  assert.strictEqual((await ours.do({ op: 'call', on: 'b', p: 'demo', f: 'much' })).ok, false, 'only so much memory');
  assert.strictEqual(await bad(wild), '');
  const hung = ours.do({ op: 'call', on: 'b', p: 'demo', f: 'hang' });
  assert.strictEqual((await ours.do({ op: 'call', on: 'a', p: 'demo', f: 'nop' })).value, 1, 'the others go on');
  const t0 = Date.now();
  await ours.do({ op: 'stop', on: 'b', p: 'demo' });
  assert.ok(Date.now() - t0 < 9000, 'one that hangs is ended');
  assert.deepStrictEqual(await hung, { ok: false, error: 'plugin stopped' });
  // TwinDesk itself gone while one hangs: that one goes too.
  if (process.platform !== 'win32') {
    const alone = cp.spawn(process.argv[2], ['script'], { stdio: ['pipe', 'ignore', 'inherit'] }), gone = new Promise((d) => alone.on('exit', d));
    put(mine, 'c', 'exports.activate = () => { for (;;); }');
    alone.stdin.write(JSON.stringify({ t: 'start', id: 'demo', m: { ...MANIFEST, main: 'main.js' }, dir: path.join(mine, 'c/plugins/demo'), data: root, system: {}, settings: {}, secrets: {}, devices: [], no: [], gives: [] }) + '\n');
    setTimeout(() => alone.stdin.destroy(), 300);
    assert.strictEqual(await Promise.race([gone, new Promise((d) => { setTimeout(() => d('it goes on'), 9000).unref(); })]), 0);
  }
  // Its folder's own data, and what it does as it stops.
  assert.strictEqual(await bad("exports.activate = async (ctx) => { ctx.dataDir(); await new Promise((r) => setTimeout(r, 30)); ctx.every(250, () => {}); ctx.onStop(() => ctx.secret.set('stopped', 'yes')); }"), '');
  assert.ok(fs.statSync(path.join(mine, 'b/data/demo')).isDirectory());
  await ours.do({ op: 'stopAll', on: 'b' });
  await ours.do({ op: 'stopAll', on: 'a' }), await ours.do({ op: 'stopAll', on: 'c' });
  ours.c.stdin.end();
  assert.strictEqual(await ours.ended, 0);
  for (const id of IDS) today.all[id].host.stopAll();
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`plugins running, seed ${seed}: ${done} steps the same (${((t1 - t00) / 1000).toFixed(1)} s, then ${((Date.now() - t1) / 1000).toFixed(1)} s)`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
