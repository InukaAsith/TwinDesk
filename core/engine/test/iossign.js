// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk iPhone, signing and refreshing (engine/iossign.cpp), against today's (shared/iossign.js): the same iPhones, pages, helper answers
// and settings to both, what each sends, runs, keeps and shows compared after every step. Then the host for real, with a helper that runs.
// node iossign.js iossign-test [scenes] [seed]
'use strict';
const cp = require('child_process'), { EventEmitter } = require('events'), fs = require('fs'), os = require('os'), path = require('path'), readline = require('readline'), assert = require('assert');
const [exe, scenes = 100, seed = 1] = [path.resolve(process.argv[2]), +(process.argv[3] || 100), +(process.argv[4] || Date.now() % 1e6)];
let s = seed >>> 0 || 1;
const rnd = (n) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; };
const chance = (p) => rnd(1000) < p * 1000, pick = (l) => l[rnd(l.length)];
const fail = (what, a, b) => { console.log(`FAIL iossign, seed ${seed}: ${what}\n  js  ${JSON.stringify(a).slice(0, 2500)}\n  c++ ${JSON.stringify(b).slice(0, 2500)}`); process.exit(1); };

// ---- today's, with a hand on its clock, its programs and the internet ----
let phoneFirst = 0, now = 1.8e12, timers = new Map(), ids = 0, said = [], world, run = null, busy = 0;
const real = { now: Date.now, setTimeout: global.setTimeout, clearTimeout: global.clearTimeout, setInterval: global.setInterval, clearInterval: global.clearInterval, spawn: cp.spawn, log: console.log };
const say = (...l) => said.push(l);
const immediate = setImmediate;
function spawn() {
  const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stdin = new EventEmitter(); p.exitCode = null; p.stdin.writable = true;
  const close = () => { if (p.exitCode === null) { p.exitCode = 0; p.emit('close'); } };
  p.kill = () => { if (run === p) { run = null; say('killed'); } immediate(close); };
  p.over = () => { if (run === p) run = null; p.exitCode = 0; p.emit('close'); };
  let first = true;
  p.stdin.write = (t) => {
    const m = JSON.parse(t);
    if (!first) return say('wrote', m);
    first = false;
    if (m.op === 'install') { run = p; return say('run', m); }
    const l = m.op === 'info' ? world.info : m.op === 'devices' ? [{ ev: 'devices', devices: world.devices }] : m.op === 'apps' ? [{ ev: 'apps', apps: world.apps[m.udid] ?? null }] : (say('appids', m.state), world.ids);
    busy++; immediate(() => { busy--; for (const x of l) p.stdout.emit('data', JSON.stringify(x) + '\n'); close(); });
  };
  p.stdin.end = (t) => p.stdin.write(t);
  return p;
}
cp.spawn = spawn;
global.fetch = async () => ({ ok: !!world.tag, json: async () => ({ tag_name: world.tag }) });
const { IosSign } = require('../../../shared/iossign.js');
cp.spawn = real.spawn;
// Different on purpose: today's Refresh all, with a copy kept before its facts were, writes down that there is none, as it hasn't read the vault yet.
const facts = IosSign.prototype._saveFacts;
IosSign.prototype._saveFacts = function () { void this.kept; return facts.call(this); };
const mine = () => { Date.now = () => now; global.setTimeout = (fn, ms) => { timers.set(++ids, { at: now + (ms || 0), fn }); return ids; }; global.setInterval = (fn, ms) => { timers.set(++ids, { at: now + ms, fn, ms }); return ids; };
  global.clearTimeout = global.clearInterval = (id) => timers.delete(id); AbortSignal.timeout = () => undefined; console.log = (t) => say('log', t); };
const theirs = () => { Date.now = real.now; for (const k of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']) global[k] = real[k]; console.log = real.log; };
const settle = async () => { for (let k = 0; k < 6 || busy; k++) await new Promise((r) => immediate(r)); };
const pass = async (ms) => { for (const until = now + ms; ;) { let n = null, id; for (const [k, t] of timers) if (t.at <= until && (!n || t.at < n.at)) { n = t; id = k; } if (!n) { now = until; return; } now = n.at; if (n.ms) n.at += n.ms; else timers.delete(id); n.fn(); await settle(); } };

const U = ['00008110-0002285C02BA801E', '00008110-0002285C02BA802F', '0000811000022850000A803A'], TD = 'com.twindesk.ios.ABCDEF1234', HOUR = 3600;
const root = fs.mkdtempSync(path.join(os.homedir(), '.td-iossign-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const dirs = [path.join(root, 'js'), path.join(root, 'cc')], mineIpa = path.join(root, 'My app.ipa');
const state = (n) => ({ email: `p${n}@example.com`, adsid: 'a' + n, ...(n === 3 ? {} : { xcode_token: 'tok' + n }), xcode_token_expiry: pick([String(now + 3e10), String(now + 3e10), String(now - 5), 'x', '1.9e12', ' 01900000000000 ']) });
const sec = () => Math.floor(now / 1000);
function draw() {
  const app = (b, n) => ({ bundleId: b, name: n, version: pick(['3.0.0', '2.9', '3.1.0', '']), team: 'T', teamName: 'Team', expires: sec() + pick([-HOUR, 2 * HOUR, 48 * HOUR, 80 * HOUR, 150 * HOUR, 300 * HOUR, 0, -HOUR]) });
  const apps = {};
  for (const u of U) if (chance(0.85)) apps[u] = [...(chance(0.8) ? [app(TD, 'TwinDesk')] : []), ...(chance(0.5) ? [app('com.example.other', 'Other')] : []), ...(chance(0.3) ? [app('com.example.third', '')] : []), ...(chance(0.05) ? [null, 5, { bundleId: 7 }] : [])];
  return {
    info: chance(0.93) ? [{ ev: 'info', anyIpa: chance(0.75), anisette: 'https://a.example', version: '1' }] : pick([[], [{ ev: 'error' }]]),
    devices: U.filter(() => chance(0.5)).map((udid, k) => ({ udid, name: 'Phone ' + k, usb: chance(0.5), ip: pick(['', '1.2.3.4', null]) })).concat(chance(0.05) ? [{ udid: '../x' }, null] : []),
    apps, usb: chance(0.3) ? [pick(U)] : [], near: pick([[], [], [{ id: 'phone-1', name: 'Ann’s', os: 'ios' }], [{ id: 'b', name: 'B', os: 'android' }, { id: 'phone-2', name: 'Two', os: 'ios' }]]),
    tag: pick(['v3.0.0', 'v3.1.0', '', 'nightly', '3.2']), ids: pick([[], [{ ev: 'state', state: state(1) }, { ev: 'appids', team: 'T', teamName: 'TT', max: 10, available: null, ids: [{ id: 'x', name: 'y', expires: 5 }] }], [{ ev: 'error', message: 'No' }]]),
  };
}
const NOTPLAIN = { type: 1 };
function helperSays(r) {
  const items = r && r.refresh_all ? r.refresh_all.map((a) => a.bundle) : [TD];
  return pick([
    () => ({ ev: 'key', pub: pick(['aGVscGVy', 'a b']) }), () => ({ ev: 'step', step: pick(['sign', 'profile', 'find', 'install', 5]) }), () => ({ ev: 'progress', step: pick(['sign', 'install', undefined]), percent: pick([5, 50.5, 200, -1, '7', 'x']) }),
    () => ({ ev: 'need2fa', sms: chance(0.5), error: pick([undefined, 'bad']), numbers: pick([undefined, [{ id: 1, number: '+1 ••13' }, { id: 'z' }]]) }),
    () => ({ ev: 'needcert', certs: [{ serial: 'S1', name: 'Mine', machine: 'TwinDesk', expires: 5 }, { serial: 'S2', name: 'Theirs', machine: 'AltStore', ours: false }] }),
    () => ({ ev: 'state', state: pick([state(1), state(2), state(3), { a: 5 }, null, {}]), box: pick(['c2VhbGVk', '']) }), () => ({ ev: 'state', state: state(1), box: 'c2VhbGVk' }), () => ({ ev: 'note', message: 'A note' }),
    () => ({ ev: 'item', bundleId: pick([...items, 'x']), status: pick(['profile', 'sign', 'done', 'skip', 'failed', 'odd']), expires: 55, message: pick(['m', undefined]), until: pick([66, '7']), profileOnly: chance(0.5) }),
    () => ({ ev: 'done', expires: sec() + 7 * 24 * HOUR, bundleId: pick([TD, 'com.example.other', 'a/b']), device: 'An iPhone', profileOnly: chance(0.5), ...(r && r.refresh_all ? { all: true, done: 1, skipped: 1, failed: 0 } : {}) }),
    () => ({ ev: 'error', kind: pick(['auth', '', undefined]), code: pick([-1, null, 0, 503]), message: 'Bad  for a.b@example.com', detail: 'token AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA end' }), () => ({ ev: 'odd' }), () => ({ x: 1 }),
  ])();
}
const START = () => ({ t: 'sign.start', ...pick([{}, {}, { all: true }, { update: true }, { fresh: true }, { app: TD }, { app: 'com.example.other' }, { app: 'no.such' }, { ipa: { path: mineIpa, size: pick([0, 6, 7, '6']) } }, { ipa: { path: '/etc/passwd' } }, { ipa: 5 }, { ipa: { path: pick(['~/x.ipa', '']) } }]) });
function step() {
  const act = (o) => ['act', o];
  return pick([
    () => ['session', pick([null, { os: 'ios', id: 'phone-1', name: 'Ann’s iPhone' }, { os: 'ios', id: 'phone-1', name: 'Ann’s iPhone' }, { os: 'ios', id: 'phone-2', name: 'Two' }, { os: 'mac', id: 'm', name: 'M' }])],
    ...Array(2).fill(() => ['msg', { t: 'sign.state', signedIn: chance(0.8), email: 'x', until: pick([5, '9']), auto: pick([true, false, undefined]), expires: pick([0, ...U.map((u) => ((world.apps[u] || [])[0] || {}).expires || 0), sec() + HOUR]) }]),
    () => ['msg', START()], () => ['msg', START()], () => ['msg', { t: 'sign.set', on: pick([true, true, false, 5]) }], () => ['msg', { t: 'sign.box', box: pick(['Ym94', 'a b', '']), pub: pick([undefined, 'cHVi']) }],
    () => ['msg', { t: 'sign.keep', state: pick([state(1), state(2), { a: [] }, null]) }], () => ['msg', { t: 'sign.stop' }],
    () => ['world', draw()], () => act({ a: 'look' }), () => act({ a: 'signin', email: pick(['a@b', 5]), password: 'pw' }), () => act({ a: 'installSaved' }), () => act({ a: 'refresh' }), () => act({ a: 'all' }),
    () => act({ a: 'revive', udid: pick([...U, undefined]), ...(chance(0.4) ? { email: ' a@b ', password: pick(['pw', '']) } : {}) }), () => act({ a: 'update' }), () => act({ a: 'release' }),
    () => act({ a: 'answer', ...pick([{ code: '12a3456789' }, { sms: 1 }, { sms: 1.5 }, { devices: true }, { resend: true }, { revoke: ['S1', 'x', 5] }, { revoke: ['S2'] }, {}]) }), () => act({ a: 'stop' }), () => act({ a: 'ipa' }), () => act({ a: 'app', bundleId: pick([TD, 'com.example.other', 'q']) }), () => act({ a: 'appids' }),
    ...Array(3).fill(() => act({ a: 'set', ...pick([{ on: true }, { on: true }, { on: false }, { auto: chance(0.8) }, { update: chance(0.5) }, { days: pick([1, 3, 6, 7, 2.5, '3']) }, { how: pick(['ask', 'self', 'x']) }, { which: pick(['all', 'twindesk']) }, { retry: pick([1, 24, 5]) }, { cache: chance(0.7) }, { keep: chance(0.8) }, { udid: pick(U) }, { server: pick(['', ' https://My.Example/x/ ', 'http://x', 'https://a:b@c']) }]) })),
    () => ['ipa', pick([mineIpa, path.join(root, 'none.ipa'), root])], () => ['pass', pick([1000, 5000, 61000, 31 * 60000])], () => ['pass', pick([1000, 5000])],
    ...(run ? [...Array(14).fill(() => ['ev', helperSays(run.req)]), () => ['over']] : []),
  ])();
}
const { swap: swapped } = require('./paths.js');
const norm = (x, dir) => JSON.parse(swapped(JSON.stringify(x), dir, '<cache>'));
// A page or an iPhone told twice in a row learns nothing: the last sign.info counts, wherever it stands. The hand's killed or not: a program that has said its last word.
function tidy(l, late) {
  const info = l.filter((x) => x[0] === 'send' && x[1].t === 'sign.info'), sw = info.some((x) => x[1].switched), last = info.length ? { ...info[info.length - 1][1], switched: sw } : null;
  let o = l.filter((x) => x[0] !== 'change' && x[0] !== 'killed' && !(x[0] === 'send' && x[1].t === 'sign.info'));
  if (late) o = o.map((x) => JSON.stringify(x)).sort();
  return [o, last, l.some((x) => x[0] === 'change')];
}

async function same(k, lines, put, kindLate) {
  world = draw(); timers = new Map(); said = []; run = null; now = 1.8e12 + k * 1e7;
  if (chance(0.1)) world.noVault = true;
  for (const d of dirs) { fs.rmSync(d, { recursive: true, force: true }); if (chance(1)) continue; }
  const files = ['TwinDesk.ipa', 'com.example.other.ipa', TD + '.ipa'].filter(() => chance(0.3));
  for (const d of dirs) if (files.length) { fs.mkdirSync(d); for (const f of files) fs.writeFileSync(path.join(d, f), f); }
  let cfg = { on: chance(0.85), ...(chance(0.3) ? { auto: false } : {}), ...(chance(0.2) ? { which: 'twindesk' } : {}), ...(chance(0.2) ? { how: 'ask' } : {}), ...(chance(0.3) ? { update: true } : {}), ...(chance(0.2) ? { keep: false } : {}), ...(chance(0.3) ? { apps: draw().apps } : {}), ...(chance(0.1) ? { apps: { bad: 1, [U[0]]: 'x' } } : {}) };
  // Late, and kept before its facts were: once it's read, a copy that has run out isn't called a saved session here; today's tries it.
  const old = (n) => ({ ...state(n), ...(kindLate ? { xcode_token_expiry: '1900000000000' } : {}) });
  let vault = chance(0.4) ? JSON.stringify({ [pick(U)]: old(1), [pick(U)]: old(2), ...(chance(0.2) ? { z: 5 } : {}) }) : chance(0.05) ? 'broken' : '';
  let session = pick([null, { os: 'ios', id: 'phone-1', name: 'Ann’s iPhone' }]);
  const seedState = chance(0.15) ? state(2) : null, link = new EventEmitter(), first = { cfg, world, session, vault, late: kindLate, seed: seedState, at: now, dir: dirs[1] };
  link.current = session; link.send = (m) => say('send', JSON.parse(JSON.stringify(m)));
  put(['new', first]);
  mine();
  const a = new IosSign({ link, near: { list: () => world.near, invite: (id) => say('invite', id) }, bins: [process.execPath], usbSerials: () => world.usb, cfg: () => cfg, setCfg: (p) => { cfg = JSON.parse(JSON.stringify({ ...cfg, ...p })); },
    vault: world.noVault ? null : { load: () => vault, save: (t) => { vault = t; say('vault', t); }, exists: () => !!vault }, seed: seedState, cacheDir: dirs[0] });
  a.on('change', () => say('change')); a.on('expired', (x) => say('expired', x)); a.on('handed', () => say('handed'));
  const noVault = world.noVault, trail = [];
  for (let n = 0; n <= 45; n++) {
    let m = null;
    if (n) {
      said = [];
      m = step(); trail.push(m);
      if (m[0] === 'world' && noVault) m[1].noVault = true;
      put(m);
      const [op, x] = m;
      if (op === 'world') world = x;
      else if (op === 'session') { session = link.current = x; link.emit(x ? 'welcome' : 'closed'); }
      else if (op === 'msg') link.emit(x.t, JSON.parse(JSON.stringify(x)));
      else if (op === 'act') a.act(x);
      else if (op === 'ipa') a.setIpa(x);
      else if (op === 'ev') run.stdout.emit('data', JSON.stringify(x) + '\n');
      else if (op === 'over') run.over();
      else if (op === 'pass') await pass(x);
    }
    await settle();
    for (const x of said) if (x[0] === 'run' && run) run.req = x[1];
    const c = JSON.parse((await lines.next()).value);
    // The iPhone asks for its run while ours still waits for the vault: it goes first, and ours isn't begun. Today's, which reads it
    // at once, has begun its own and says it's busy. One run either way; from there on they're two stories, so the scene ends.
    const ran = (l, sealed) => l.some((x) => x[0] === 'run' && !!x[1].sealed === sealed);
    if (kindLate && m && m[1] && m[1].t === 'sign.start' && ran(said, false) && !ran(said, true) && said.some((x) => x[0] === 'send' && x[1].kind === 'busy') && ran(c.said, true) && !ran(c.said, false)) { phoneFirst++; break; }
    // Or today's first told that TwinDesk has run out there. Ours was waiting to, and by then the iPhone's run is renewing it.
    if (kindLate && ran(said, true) && ran(c.said, true) && said.some((x) => x[0] === 'expired') && !c.said.some((x) => x[0] === 'expired')) { phoneFirst++; break; }
    const js = norm([tidy(said, kindLate), a.view, cfg], dirs[0]), cc = norm([tidy(c.said, kindLate), c.view, c.cfg], dirs[1]);
    if (kindLate) { if (!js[0][1]) cc[0][1] = null; if (js[0][2] !== cc[0][2]) cc[0][2] = js[0][2]; for (const v of [js, cc]) if (v[0][1]) delete v[0][1].apps; } // told once more when the vault has answered
    try { assert.deepStrictEqual(cc, js); } catch (e) { theirs(); console.log(String(e.message).split('\n').filter((l) => /^[+-]/.test(l)).slice(0, 24).join('\n')); fail(`scene ${k}${kindLate ? ' (late)' : ''}, step ${n}: ${JSON.stringify(m)}\n  before ${trail.slice(-7, -1).map((q) => JSON.stringify(q).slice(0, 300)).join('\n         ')}`, js[0], cc[0]); }
  }
  a.close(); theirs();
}

async function host() {
  const set = path.join(root, 'settings'), signer = path.join(root, 'signer'), bin = path.join(signer, 'target', 'debug'), helper = path.join(bin, 'twindesk-ios-signer');
  fs.mkdirSync(set); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(set, 'ios-signing.json'), JSON.stringify({ on: true, auto: false }));
  fs.writeFileSync(helper, `#!${process.execPath}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n'); let first = true, exp = Math.floor(Date.now() / 1000) + 9e5;
require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l);
  if (!first) { if (m.code === '123456') { out({ ev: 'state', state: { email: 'a@b', xcode_token: 't', xcode_token_expiry: '9900000000000' } }); out({ ev: 'done', expires: 5, bundleId: '${TD}' }); } return; }
  first = false;
  if (m.op === 'info') out({ ev: 'info', anyIpa: true, anisette: 'https://a.example', version: '1' }); else if (m.op === 'devices') out({ ev: 'devices', devices: [{ udid: '${U[0]}', name: 'P' }] });
  else if (m.op === 'apps') out({ ev: 'apps', apps: [{ bundleId: '${TD}', name: 'TwinDesk', version: '3', expires: exp }] }); else return out(m.state ? { ev: 'done', expires: 7, bundleId: '${TD}' } : { ev: 'need2fa', numbers: [] });
  process.exit(0); });\n`, { mode: 0o755 });
  const p = real.spawn(exe, ['real', set, signer], { stdio: ['pipe', 'pipe', 'inherit'] }), lines = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator](), exit = new Promise((r) => p.on('exit', (c, g) => r(c || g || 0)));
  const all = [], put = async (m) => { p.stdin.write(JSON.stringify(m) + '\n'); const r = JSON.parse((await lines.next()).value); all.push(...r.said); return r.view; };
  const until = async (what, fn) => { let v; for (let k = 0; k < 800; k++) { v = await put(['x']); if (fn(v)) return v; await new Promise((r) => setTimeout(r, 10)); } return fail('for real: ' + what, 0, v); };
  await until('the device', (v) => v.udid === U[0] && v.apps.length && v.canKeep);
  await put(['act', { a: 'signin', email: 'a@b', password: 'pw' }]);
  await until('the code asked for', (v) => v.run && v.run.need);
  await put(['act', { a: 'answer', code: '123456' }]);
  await until('its end', (v) => v.last && v.last.done && v.kept && v.kept.signedIn);
  const sealed = path.join(set, 'ios-signing.bin');
  for (let k = 0; k < 200 && !fs.existsSync(sealed); k++) await new Promise((r) => setTimeout(r, 10));
  const b = fs.readFileSync(sealed);
  if (b.toString('latin1', 0, 3) !== 'v11' || b.includes('a@b') || (fs.statSync(sealed).mode & 0o777) !== 0o600) fail('for real: sealed', 0, b.toString('latin1'));
  if (fs.readFileSync(path.join(set, 'ios-signing.json'), 'utf8').includes('"t"')) fail('for real: the token is in the settings', 0, 0);
  p.stdin.end();
  if (await exit) fail('for real: it stopped', 0, 0);
  // Started again: the copy opens, and refreshes without a password.
  const q = real.spawn(exe, ['real', set, signer], { stdio: ['pipe', 'pipe', 'inherit'] }), l2 = readline.createInterface({ input: q.stdout })[Symbol.asyncIterator](), e2 = new Promise((r) => q.on('exit', (c, g) => r(c || g || 0)));
  const put2 = async (m) => { q.stdin.write(JSON.stringify(m) + '\n'); return JSON.parse((await l2.next()).value); };
  const wait = async (what, fn) => { let v; for (let k = 0; k < 800; k++) { v = await put2(['x']); if (fn(v.view)) return v; await new Promise((r) => setTimeout(r, 10)); } return fail('for real, again: ' + what, 0, v); };
  await wait('ready', (v) => v.udid && v.kept);
  await put2(['act', { a: 'refresh' }]);
  await wait('refreshed', (v) => v.last && v.last.done && v.last.from === 'kept');
  await put2(['act', { a: 'set', on: false }]);
  for (let k = 0; k < 200 && fs.existsSync(sealed); k++) await new Promise((r) => setTimeout(r, 10));
  if (fs.existsSync(sealed)) fail('for real: off, and the copy is still there', 0, 0);
  await put2(['act', { a: 'enable' }]); await wait('on again', (v) => v.on);
  q.stdin.end(); if (await e2) fail('for real: it stopped, again', 0, 0);
}

(async () => {
  fs.writeFileSync(mineIpa, 'an ipa');
  const p = real.spawn(exe, [], { stdio: ['pipe', 'pipe', 'inherit'] }), lines = readline.createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  p.on('exit', (c, g) => { if (c || g) { theirs(); fail('it stopped', 0, c || g); } });
  const put = (m) => p.stdin.write(JSON.stringify(m) + '\n');
  const src = fs.readFileSync(path.join(__dirname, '../../../shared/iossign.js'), 'utf8'), plain = eval(/const plain = (.*);/.exec(src)[1]), serverUrl = eval('(' + /function serverUrl[\s\S]*?\n}/.exec(src)[0] + ')');
  for (const u of ['', '  ', 'https://a.example', 'https://A.example/', 'https://a.example:443/x/', 'https://a.example:8443', 'http://a', 'ftp://a', 'https://a@b', 'https://', 'https://a b', 'https://a.example/v3/?x=1', 'https://a.example?x', 'nonsense', 'https://a.example:99999', 'https://a.example//', ' https://x-y.z/%41 ']) { put(['url', u]); const r = JSON.parse((await lines.next()).value); if (r !== serverUrl(u)) fail('address ' + u, serverUrl(u), r); }
  for (let k = 0; k < 60; k++) { const t = Array.from({ length: rnd(12) }, () => pick(['a.b@c.d', 'word', '  ', '\n', 'A'.repeat(20 + rnd(12)), '<x@y>', '"', 'é', '@', "it's", '/=-_', 'x'.repeat(290)])).join(pick(['', ' '])); put(['plain', t]); const r = JSON.parse((await lines.next()).value); if (r !== plain(t)) fail('plain ' + JSON.stringify(t), plain(t), r); }
  for (let k = 0; k < scenes; k++) await same(k, lines, put, k % 4 === 3);
  p.stdin.end();
  if (process.platform === 'linux') await host();
  console.log(`iossign: ${scenes} scenes the same${phoneFirst ? ` (${phoneFirst} where the iPhone went first)` : ''}${process.platform === 'linux' ? ', and for real' : ''} (seed ${seed})`);
  process.exit(0);
})().catch((e) => { theirs(); console.log('FAIL iossign', seed, e); process.exit(1); });
