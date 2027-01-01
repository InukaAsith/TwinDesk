// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// unlockkeys.cpp, unlockhost.cpp, unlockclient.cpp, proximitylock.cpp and locksync.cpp against shared/{fullkvm/unlock,fullkvm/unlock-host,
// unlock-client,proximity-lock*,locksync,pubkey,local-net}.js and mac/proximity-lock.js: phones and computers that unlock this one with real keys,
// their mistakes and lies, this one unlocking others, and phones that come and go while it may lock.
// node unlocks.js <program> [seed] [scripts]
'use strict';
if (!process.getuid) process.getuid = () => 0; // Windows, for the others' scripts
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 900;
const T = require('./pretend.js')(seed), { r, int, pick, many, w, say, quiet } = T;
const ROOT = path.join(__dirname, '../../..'), J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v)), yes = (p = 0.5) => r() < p, may = (v, p = 0.5) => (r() < p ? v : undefined);
const lines = [], want = [], seen = {}, relayed = new Set();
let x, drawn;

// ---- today's, with its system made here ----
const monitor = new EventEmitter();
monitor.getSystemIdleState = () => (x.facts.locked ? 'locked' : 'idle');
const spawned = (what) => (cmd, args) => {
  const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill() { if (what !== 'watch') say('let go'); x.child = null; } });
  if (what === 'watch') say('watch', [cmd, ...args]); else say('monitor', ' ' + args.join(' '));
  return x.child = p;
};
const execFileSync = (cmd, args) => {
  if (cmd.includes('ioreg')) return x.facts.ioreg;
  say('gdbus', args.join(' '));
  const out = x.facts[args[7] === 'org.freedesktop.login1.Manager.GetSession' ? 'session' : 'state'];
  if (typeof out !== 'string') throw new Error('failed');
  return out;
};
const prompt = { countdownPrompt: ({ isUnlocked }) => ({ show: ({ seconds, cancel, ready, away }) => { say('show', seconds, away); Object.assign(x, { cancel, ready, isUnlocked }); }, update: (n) => say('update', n), hide: () => say('hide') }) };
const RelayHost = { addrs: relayed };
const back = T.stand({ electron: { powerMonitor: monitor }, child_process: { ...require('child_process'), execFileSync, spawn: spawned('monitor') }, readline: { createInterface: ({ input }) => Object.assign(input, { close() {} }) },
  '../relay.js': { RelayHost }, './relay.js': { RelayHost }, './proximity-lock-prompt.js': prompt, '../shared/proximity-lock-prompt.js': prompt, '../shared/devlocal.js': { DevLocal: class { constructor(o) { this.o = o; } do() { return this.o.macLock(); } } } });
const U = require(ROOT + '/shared/fullkvm/unlock.js'), { unlockHost } = require(ROOT + '/shared/fullkvm/unlock-host.js'), { unlockClient, macSigner, helloSigner } = require(ROOT + '/shared/unlock-client.js');
const { installProximityLock } = require(ROOT + '/shared/proximity-lock-desktop.js'), macLock = require(ROOT + '/mac/proximity-lock.js'), { LockSync, escapePath } = require(ROOT + '/shared/locksync.js');
back();
os.userInfo = () => ({ username: x.facts.user });
const stat = fs.statSync;
fs.statSync = (p, ...a) => (p === '/dev/console' ? { uid: process.getuid() } : stat(p, ...a));
Object.defineProperty(globalThis, 'performance', { value: { now: () => w.clock }, configurable: true });

process.on('unhandledRejection', (e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
console.log = ((log) => (...a) => (x && x.kind ? say('log', a.join(' ')) : log(...a)))(console.log);
console.error = ((log) => (...a) => (x && x.kind ? say('log', a.join(' ')) : log(...a)))(console.error);

const at = (id) => x.facts.peers.find((p) => p.id === id);
const phoneOs = (p) => p.os === 'android' || p.os === 'ios';
function bus() { // several devices, or one
  const y = x;
  if (y.several) {
    y.on = {}; y.up = {};
    return { hub: { peers: () => y.facts.peers.map((p) => ({ ...p, connected: true })).concat([{ id: 'gone', name: 'Gone', os: 'ios', connected: false }]), sessions: { get: (id) => { const p = at(id); return p && { transport: p.transport }; } },
      bus: { send: (id, m) => { if (!at(id)) return false; say('send', id, m); return true; }, on: (t, f) => { y.on[t] = f; }, onPeer: (e, f) => { y.up[e] = f; } } } };
  }
  const link = y.link = new EventEmitter();
  Object.defineProperty(link, 'current', { get: () => { const p = y.facts.peers[0]; return p ? { deviceId: p.id, ...p } : null; } });
  link.send = (m) => { if (y.facts.peers[0] && !(y.kind === 'client' && phoneOs(y.facts.peers[0]))) /* today's says an empty hello to a phone when a computer just went */ say('send', y.facts.peers[0].id, m); };
  return { link };
}
const ctxOf = (p) => x.ctx[p.n] = x.ctx[p.n] || Object.defineProperty({ ...p }, 'released', { get: () => x.facts.released[p.n] === true });
const begin = (kind) => (v) => {
  monitor.removeAllListeners();
  T.fresh(), drawn = 0;
  x = { kind, ...v, ctx: {} };
  relayed.clear(); for (const a of Object.keys(x.facts.relay || {})) relayed.add(a);
  MAKE[kind]();
};
const MAKE = {
  host() {
    const y = x, f = () => y.facts, svc = y.svc = new EventEmitter();
    Object.defineProperty(svc, 'connected', { get: () => f().service });
    svc.send = (cmd, a) => say('tell', cmd, a); svc.request = (cmd, a, ms) => T.ask(cmd, { ...a, ms });
    y.u = unlockHost({ helper: { svc }, ...bus(), name: () => 'desk', on: () => f().on, asks: () => f().asks, phones: () => f().phones, computers: () => f().computers, ...(y.may ? { may: (id) => f().may[id] === true } : null), wrap: y.wrap,
      ...(y.enroll ? { enroll: (k) => T.ask('enroll', k) } : null), remove: (k) => T.ask('remove', k), push: () => say('push') });
  },
  client() {
    const y = x, helper = { request: (cmd, a, ms) => T.ask(cmd, { ...a, ms: ms || (y.mac ? 10000 : 3000) }) };
    const signer = y.real ? (y.mac ? macSigner : helloSigner)(helper) : { kind: y.mac ? 'mac' : 'hello', can: () => T.ask('can'), create: (k) => T.ask('create', k), wrap: (k, v) => T.ask('wrap', [k, v]), sign: (k, d, why, wr) => T.ask('sign', [k, d.toString('base64'), why, wr || '']), remove: (k) => T.ask('remove', k) };
    y.u = unlockClient({ ...bus(), signer, settings: () => y.settings, save: () => say('saved', y.settings.unlocker), push: () => say('push'), name: (id) => (id === null ? 'me' : y.facts.names[id] || '') });
  },
  guard() {
    const y = x, f = () => y.facts, on = new EventEmitter();
    y.server = Object.assign(on, { sockets: { [Symbol.iterator]: () => (f().replacing ? [{ authed: false, pendingId: f().replacing, ws: { readyState: 1, OPEN: 1 } }] : [])[Symbol.iterator]() } });
    const all = () => f().clients.map(ctxOf);
    if (y.several) Object.defineProperty(on, 'clients', { get: () => new Map(all().map((c) => [c.deviceId, c])) });
    else Object.defineProperty(on, 'current', { get: () => all()[0] || null });
    const o = { server: on, pairing: { list: () => Object.entries(f().paired).map(([id, o2]) => ({ id, os: o2 })) }, settings: y.settings, i18n: null, occupied: () => f().occupied, onChange: () => say('changed') };
    if (y.os === 'mac') y.u = macLock.installProximityLock ? macLock.installProximityLock({ ...o, getHelper: () => ({ running: f().can, request: () => T.ask('lock') }) }) : null;
    else y.u = installProximityLock({ ...o, local: { os: y.os === 'win' ? 'win32' : 'linux', can: () => ({ lock: f().can }), do: () => T.ask('lock') } });
  },
  together() {
    const y = x;
    y.u = new LockSync({ platform: y.linux ? 'linux' : 'mac', enabled: () => y.facts.on, send: (m) => say('send', m), log: (l) => say('log', l), powerMonitor: monitor, spawn: spawned('watch'), lockNow: () => T.ask('lock'), env: { XDG_SESSION_ID: y.session } });
    y.u.start();
  },
};
const hear = (t, m, id) => { if (x.several) { if (x.on[t]) x.on[t](m, id); } else x.link.emit(t, m); };
const DO = {
  normal: (k) => [U.normalKey(k), U.fingerprint(k)], verify: (...a) => U.verify(...a), local: (a, rel) => U.localAddress(a, new Set([rel])), account: (s) => [U.USER.test(s), U.KEY_ID.test(s)], path: escapePath, parse: (t) => U.parseKeyLines(t).keys,
  host: begin('host'), client: begin('client'), guard: begin('guard'), together: begin('together'),
  facts(v) { Object.assign(x.facts, v); }, settings(v) { x.settings.app = v; if (x.u.apply) x.u.apply(); },
  welcome(id) { if (x.several) x.up.welcome(id); else x.link.emit('welcome'); }, closed(id) { if (x.several) x.up.closed(id); else x.link.emit('closed'); },
  said: (id, m) => hear(m.t, m, id), service: (e, m) => { x.svc.emit('event', e, m); }, refresh: () => { x.u.refresh(); }, changed: () => { x.u.changed(); },
  add(id, secret) { x.u.add(id, secret).then((s) => say('added', '', s), (e) => say('added', e.message, null)); }, drop(k) { x.u.drop(k).then((s) => say('dropped', s)); },
  on: (v) => { x.u.setOn(v); }, want: (id) => { x.u.want(id); }, wantAll: (l) => { x.u.wantAll(l); }, look: () => { x.u.refreshCan(); },
  came(p) { x.server.emit('client', ctxOf(p)); }, went(p, un) { x.server.emit('closed', ctxOf(p), un); }, forget(id) { x.server.emit('forget', id); }, power(e) { monitor.emit(e); },
  away(p) { x.u.movedAway(ctxOf(p)); }, back(id) { x.u.cameBack(id); }, cancel() { x.u.cancel(); }, radio(bt) { if (bt) x.u.bluetoothOff(); else x.u.wifiDown(); },
  no() { if (x.cancel) x.cancel(); }, shown() { if (x.ready) x.ready(); }, line(l) { if (x.child) (x.kind === 'guard' ? x.child.stdout.emit('line', l) : x.child.stdout.emit('data', l + '\n')); }, gone() { if (x.child) x.child.emit('exit'); },
  locked: (how) => { x.u.onLocked(how); }, 'lock.now': (from) => { x.u.onMessage(from); },
  answer(k, why, v) { if (w.asked.has(k)) T.answer(k, why, v); else say('never asked', k); }, tick: (ms) => T.tick(ms),
};
const PURE = ['normal', 'verify', 'local', 'account', 'path', 'parse'];
async function ask(op, ...a) {
  if (op === 'said' && !x.several && !x.facts.peers.length) return; // one device: nobody to say it
  w.log = [];
  lines.push(JSON.stringify([op, ...J(a)]));
  const out = await DO[op](...J(a));
  if (PURE.includes(op)) return void want.push(J(out));
  await quiet();
  const state = x.kind === 'host' || x.kind === 'client' ? x.u.state() : x.kind === 'guard' ? (x.os === 'mac' ? x.facts.can : x.u.supported) : null;
  want.push(J([w.log, state, x.kind === 'client' ? x.settings.unlocker : {}]));
  for (const l of w.log) { const k = l[0] === 'ask' ? l[2] : l[0]; seen[k] = (seen[k] || 0) + 1; }
}

// ---- made up ----
const spki = (k) => k.publicKey.export({ format: 'der', type: 'spki' });
const ec = (c = 'prime256v1') => crypto.generateKeyPairSync('ec', { namedCurve: c });
const KEYS = [ec(), ec(), ec(), crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })];
const signed = (k, user, nonce) => crypto.sign('sha256', U.message(user, nonce), KEYS[k].privateKey).toString('base64');
const PUB = KEYS.map((k) => spki(k).toString('base64'));
const GARBAGE = [{}, { key: 7 }, { key: 'x' }, { nonce: [], key: {} }];
const ID = ['phone1', 'phone2', 'comp1', 'comp2'];
const ADDR = ['192.168.1.20', '::ffff:10.0.0.7', '100.88.1.2', '192.168.1.50', 'fe80::1%wlan0', '81.2.69.160', ''];
const peer = (id) => ({ id, name: pick(['Pixel', '', 'Büro 😀', 'N'.repeat(70)]), os: id.startsWith('phone') ? pick(['android', 'ios']) : pick(['win', 'mac', 'linux']), transport: pick(['ip', 'ip', 'ip', 'ble']), address: yes(0.7) ? ADDR[0] : pick(ADDR) });
const peersOf = (several) => (several ? ID.filter(() => yes(0.7)).map(peer) : yes(0.85) ? [peer(pick(ID))] : []);
const HELD = { phone1: 'key_phone1', phone2: 'key_phone2', comp1: 'key_comp_1', comp2: 'key_comp_2' };
const info = () => ({ keys: pick([0, 1, 1, 1, 1]) ? ID.filter(() => yes(0.85)).map((id) => ({ id: HELD[id], name: 'of ' + id, kind: id.startsWith('phone') ? pick(['fingerprint', 'face', 'touch']) : pick(['mac', 'hello']), added: 5 })) : yes() ? null : [], locked: yes(0.7), seat: pick(['user', 'user', 'greeter', undefined]) });
const answers = async (made, some = 0.8) => { for (const [k, a] of [...w.asked]) if (yes(some)) { const [why, v] = made(a); await ask('answer', k, why, v); } };
const onlyOne = () => x.facts.peers.length ? x.facts.peers[0].id : 'phone1';

async function hostScript() {
  const several = yes();
  await ask('host', { several, may: several && yes(0.7), wrap: yes(0.3), enroll: yes(0.95), facts: { on: yes(0.9), asks: yes(), phones: yes(0.9), computers: yes(0.6), service: yes(0.9), user: pick(['alice', 'DOM\\bob']), peers: peersOf(several), may: Object.fromEntries(ID.map((id) => [id, yes(0.8)])), relay: { '192.168.1.50': true } } });
  for (const p of J(x.facts.peers)) { await ask('welcome', p.id); if (yes(0.85)) await ask('said', p.id, { t: 'unlock.hi', key: pick([HELD[p.id], HELD[p.id], HELD[p.id], '', 'no', HELD.phone1]) }); }
  let nonce = 'N'.repeat(43);
  const answer = () => answers((a) => {
    if (a.what === 'unlockInfo') return [pick(['', '', '', '', '', 'gone']), info()];
    if (a.what === 'unlockChallenge') return [pick(['', '', '', 'not locked']), { nonce: nonce = pick('NMK').repeat(43), user: 'alice', ...(yes(0.3) ? { wrapped: 'W'.repeat(50) } : null) }];
    return [pick(['', '', '', 'not verified']), { how: pick(['pam', 'session', 'next']) }];
  });
  await answer();
  for (let n = int(8, 25); n--;) {
    const id = several ? pick(ID) : onlyOne(), what = pick(['m', 'm', 'm', 'm', 'ask', 'ask', 'end', 'facts', 'peers', 'changed', 'add', 'add', 'add', 'drop', 'tick', 'tick', 'refresh']);
    if (what === 'm') await ask('said', id, pick([{ t: 'unlock.want', key: HELD[id] }, { t: 'unlock.want', key: HELD[id] }, { t: 'unlock.want', key: pick(['x', HELD.phone1, 7]) }, { t: 'unlock.sign', nonce, key: HELD[id], sig: pick(['good', 's'.repeat(900), 7]), k: may('K'.repeat(80), 0.3) }, { t: 'unlock.sign', nonce, key: 'other' },
      { t: 'unlock.no', nonce }, { t: 'unlock.no', rid: 'zz' }, { t: 'unlock.no', nonce: 7 }, { t: 'unlock.hi', key: HELD[id] }, { t: 'unlock.key', rid: 'no', key: 'x' }, { t: pick(['unlock.want', 'unlock.no', 'unlock.sign']), ...pick(GARBAGE) }]));
    else if (what === 'ask') await ask('service', 'unlockAsk', { nonce: 'S'.repeat(43), user: 'alice', why: may('login'), keys: pick([Object.values(HELD), [HELD.phone1], undefined, []]), wrapped: may({ [HELD.phone1]: 'WRAP', [HELD.comp1]: '' }) });
    else if (what === 'end') await ask('service', pick(['unlockEnd', 'unlockEnd', 'edge']), { nonce: 'S'.repeat(43) });
    else if (what === 'facts') await ask('facts', { [pick(['on', 'service', 'phones', 'computers', 'asks'])]: yes(0.75) });
    else if (what === 'peers') { const was = J(x.facts.peers), peers = peersOf(several); await ask('facts', { peers }); for (const p of was) if (!peers.some((y) => y.id === p.id)) await ask('closed', p.id); for (const p of peers) if (!was.some((y) => y.id === p.id)) { await ask('welcome', p.id); await ask('said', p.id, { t: 'unlock.hi', key: HELD[p.id] }); } }
    else if (what === 'add') {
      await ask('add', id, 'hunter2');
      const sent = w.log.find((l) => l[0] === 'send' && l[2].t === 'unlock.enroll');
      if (sent) {
        const m = sent[2], k = id.startsWith('phone') ? int(0, 1) : 3, nonces = pick([m.nonce, m.nonce, m.nonce, m.nonce, 'Z'.repeat(43)]);
        if (yes(0.15)) await ask('said', several ? pick(ID) : id, { t: 'unlock.no', rid: m.rid, why: may('declined') });
        if (yes(0.1)) await ask('tick', 61000);
        const good = { t: 'unlock.key', rid: m.rid, key: pick(['key_new_' + int(1, 9), 'key_new_1', 'bad']), pub: pick([PUB[k], PUB[k], PUB[k], PUB[k], PUB[2], 'AAAA']), sig: signed(k, m.user, nonces), kind: pick(id.startsWith('phone') ? ['fingerprint', 'face', 'nothing', 'mac'] : ['mac', 'hello', 'hello', 'face']), name: may('New 📱 ' + 'x'.repeat(70)), wrapped: may('W'.repeat(pick([39, 40, 60, 1001])), 0.8) };
        if (yes(0.9)) await ask('said', several && yes(0.1) ? pick(ID) : id, good);
        if (yes(0.2)) await ask('add', id, '');
        await answers((a) => [pick(['', '', '', 'The administrator’s approval was not given']), a.what === 'unlockInfo' ? info() : { how: 'pam', nonce: 'N'.repeat(43), user: 'alice' }]);
      }
    } else if (what === 'drop') await ask('drop', pick([...Object.values(HELD), 'x']));
    else if (what === 'tick') await ask('tick', pick([100, 900, 2100, 61000]));
    else await ask(what);
    await answer();
  }
}
async function clientScript() {
  const several = yes(), real = yes(0.3);
  await ask('client', { several, mac: yes(), real, facts: { peers: peersOf(several), names: { comp1: 'Office', comp2: may('L'.repeat(80)) } }, settings: { unlocker: pick([undefined, { on: true, keys: { comp1: HELD.comp1, comp2: HELD.comp2 } }, { on: true, keys: { comp1: HELD.comp1, comp2: HELD.comp2 } }, { on: true, keys: { comp1: HELD.comp1, comp2: HELD.comp2 } }, { on: 'yes', keys: null }, { on: true, keys: { comp1: 'x' } }]) } });
  const answer = () => answers((a) => {
    const why = pick(['', '', '', '', 'cancelled', 'gone', 'oops']);
    if (!real) return [why, { can: yes(), create: 'PUB', wrap: 'WRAPPED', sign: { sig: 'SIG', ...(yes(0.3) ? { k: 'K' } : null) }, remove: null }[a.what]];
    return [why, { can: pick([true, 1, false]), pub: 'PUB', wrapped: 'WRAPPED', data: 'DATA', sig: 'SIG', ...(yes(0.3) ? { k: 'K' } : null) }];
  });
  for (let n = int(10, 35); n--;) {
    const id = several ? pick(ID) : onlyOne(), what = pick(['m', 'm', 'm', 'm', 'm', 'm', 'state', 'state', 'peers', 'on', 'want', 'wantAll', 'tick', 'tick', 'look']);
    if (what === 'state') await ask('said', id, { t: 'unlock.state', on: yes(0.9), set: yes(0.9), locked: yes(0.8), name: pick(['There', 'Q'.repeat(70), 7]), off: may('Off'), key: pick([HELD[id], 'another_1', undefined]) });
    else if (what === 'm') {
      const ask1 = { t: 'unlock.ask', nonce: 'N'.repeat(pick([43, 90])), user: pick(['alice', '', undefined, 'u'.repeat(70)]), wrapped: may('WR', 0.3) };
      const m = pick([ask1, ask1, ask1, { t: 'unlock.done', ok: yes(), why: 'not locked' }, { t: 'unlock.end', nonce: 'x' }, { t: 'unlock.enroll', rid: 'r1', nonce: 'E'.repeat(43), user: 'alice', wrap: may('Sw==') }, { t: 'unlock.enroll', rid: 'r2', user: 5 }, { t: 'unlock.forget', key: pick([HELD[id], 'x']) }, { t: 'unlock.saved', key: 'x', ok: true }]);
      await ask('said', id, m);
      if (m.t === 'unlock.enroll') { for (let k = 0; k < 3; k++) await answer(); const s = w.log.concat().reverse().find((l) => l[0] === 'send' && l[2].t === 'unlock.key'); if (s) await ask('said', id, { t: 'unlock.saved', key: s[2].key, ok: yes(0.8), fp: 'ABCD EF01 2345 6789 and more than that' }); }
    } else if (what === 'peers') { const was = J(x.facts.peers), peers = peersOf(several); await ask('facts', { peers }); for (const p of was) if (!peers.some((y) => y.id === p.id)) await ask('closed', p.id); for (const p of peers) if (!was.some((y) => y.id === p.id)) await ask('welcome', p.id); }
    else if (what === 'on') await ask('on', yes(0.85));
    else if (what === 'want') await ask('want', id);
    else if (what === 'wantAll') await ask('wantAll', pick([['comp1', 'comp2', 'comp1'], ['comp2'], [], ['x', 'comp1']]));
    else if (what === 'tick') await ask('tick', pick([100, 301, 41000, 200000, 700000]));
    else await ask('look');
    await answer();
  }
}
const OBJECT = '/org/freedesktop/login1/session/_32';
const SESSION = (o = {}) => `({'Id': <'${o.id || '2'}'>, 'Type': <'${o.type || 'wayland'}'>, 'Active': <${o.active !== false}>, 'CanLock': <${o.can !== false}>, 'LockedHint': <${!!o.locked}>},)`;
const IOREG = (l) => `+-o Root\n    {\n      "IOConsoleLocked" = ${l ? 'Yes' : 'No'}\n      "X" = ({"CGSSessionScreenIsLocked"=${pick(['No', 'No', 'No', 'Yes'])},"y"=1})\n    }\n`;
async function guardScript() {
  const several = yes(), sys = pick(['linux', 'linux', 'win', 'mac']);
  let n = 0;
  const make = (id) => ({ n: ++n, deviceId: id, os: id.startsWith('phone') ? 'android' : 'win', transport: pick(['ip', 'ble']), address: pick(['192.168.49.3', '192.168.1.4']), authed: yes(0.95) });
  const on = () => ({ proximityLock: yes(0.85), proximityLockAway: yes(0.8) });
  await ask('guard', { several, os: sys, settings: { app: on() }, facts: { clients: [], paired: { phone1: 'android', phone2: 'android', comp1: 'win' }, occupied: false, replacing: '', can: yes(0.95), locked: false, released: {}, ioreg: IOREG(yes(0.1)), session: yes(0.95) ? `(objectpath '${OBJECT}',)` : pick([null, '()']), state: yes(0.9) ? SESSION() : pick([null, SESSION({ type: 'tty' }), SESSION({ can: false }), '({},)']) } });
  if (sys === 'linux') await ask('line', 'The name org.freedesktop.login1 is owned by :1.5');
  const come = async (id) => { const p = make(id); await ask('facts', { clients: several ? [...x.facts.clients.filter((c) => c.deviceId !== id), p] : [p] }); await ask('came', p); };
  if (yes(0.85)) await come('phone1');
  for (let k = int(8, 30); k--;) {
    const c = x.facts.clients.length ? J(pick(x.facts.clients)) : null, what = pick(['came', 'went', 'went', 'went', 'away', 'away', 'back', 'forget', 'power', 'facts', 'settings', 'shown', 'shown', 'shown', 'tick', 'tick', 'tick', 'line', 'no', 'cancel', 'radio', 'gone']);
    if (what === 'came') await come(pick(['phone1', 'phone1', 'phone2', 'comp1']));
    else if (what === 'went' && c) { if (yes(0.9)) await ask('facts', { clients: x.facts.clients.filter((o) => o.n !== c.n) }); await ask('went', c, yes(0.85)); if (yes(0.8)) await ask('shown'); }
    else if (what === 'away' && c) { await ask('away', c); if (yes(0.8)) await ask('shown'); }
    else if (what === 'back') await ask('back', pick(['phone1', 'phone2']));
    else if (what === 'forget') await ask('forget', pick(['phone1', 'phone2']));
    else if (what === 'power') { if (yes(0.4)) { await ask('power', pick(['suspend', 'lock-screen', 'shutdown', 'user-did-resign-active'])); if (yes(0.9)) for (const e of ['resume', 'unlock-screen', 'user-did-become-active']) await ask('power', e); } }
    else if (what === 'facts') await ask('facts', pick([{ occupied: yes(0.2) }, { replacing: pick(['', '', 'phone1']) }, { locked: yes(0.15) }, { can: sys === 'mac' ? yes(0.95) : x.facts.can }, { state: pick([SESSION(), SESSION(), SESSION({ locked: true }), SESSION({ active: false }), SESSION({ id: '3' }), null]) }, { ioreg: IOREG(yes(0.2)) }, { released: c ? { [c.n]: yes(0.3) } : {} }]));
    else if (what === 'settings') await ask('settings', on());
    else if (what === 'tick') { await ask('tick', pick([1, 400, 1000, 3300, 16000])); await answers(() => [pick(['', '', 'couldn’t']), null]); }
    else if (what === 'line') await ask('line', pick([`${OBJECT}: org.freedesktop.login1.Session.Lock ()`, `${OBJECT}: org.freedesktop.login1.Session.Unlock ()`, `${OBJECT}: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <false>}, @as [])`,
      `${OBJECT}: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'Active': <true>}, @as [])`, `${OBJECT}: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'IdleHint': <true>}, @as [])`, `/other: org.freedesktop.login1.Session.Lock ()`, 'The name org.freedesktop.login1 does not have an owner', 'The name org.freedesktop.login1 is owned by :1.9']));
    else if (what === 'radio') { if (sys !== 'mac') await ask('radio', yes()); }
    else if (what === 'gone') { if (yes(0.2)) await ask('gone'); } else if (!['went', 'away'].includes(what)) await ask(what);
  }
}
async function togetherScript() {
  await ask('together', { linux: yes(0.7), session: pick(['2', 'c1', '', '_x-é😀']), facts: { on: yes(0.85) } });
  for (let n = int(4, 14); n--;) {
    const what = pick(['locked', 'line', 'line', 'lock.now', 'tick', 'facts']);
    if (what === 'locked') await ask('locked', pick(['system', '']));
    else if (what === 'line') await ask('line', pick(["x {'LockedHint': <true>}", "x {'LockedHint':<true>, 'a': 1}", "x {'LockedHint': <false>}", "'LockedHint':  <true>", '']));
    else if (what === 'lock.now') { await ask('lock.now', pick(['Laptop', ''])); await answers(() => [pick(['', 'no way']), null]); }
    else if (what === 'tick') await ask('tick', pick([100, 3000, 15000, 14999]));
    else await ask('facts', { on: yes(0.8) });
  }
}
(async () => {
  const p256 = spki(KEYS[0]), odd = [PUB[0], p256.subarray(26).toString('base64'), PUB[3], PUB[0].replace(/\+/g, '-').replace(/\//g, '_'), Buffer.concat([p256, Buffer.from('more')]).toString('base64'), p256.subarray(0, 80).toString('base64'), '', 'AAAA', 'é' + PUB[1], PUB[1].slice(0, 20) + '\n' + PUB[1].slice(20), 'A'.repeat(1001),
    ...['secp384r1', 'secp256k1', 'secp521r1'].map((c) => spki(ec(c)).toString('base64')), spki(crypto.generateKeyPairSync('ed25519')).toString('base64'), ...[1024, 2040, 3072].map((n) => spki(crypto.generateKeyPairSync('rsa', { modulusLength: n })).toString('base64')), spki(crypto.generateKeyPairSync('rsa-pss', { modulusLength: 2048 })).toString('base64')];
  { const c = Buffer.from(p256); const bad = Buffer.from(p256); bad[60] ^= 1; odd.push(bad.toString('base64'), c.subarray(26).fill(4).toString('base64')); }
  for (const k of odd) await ask('normal', k);
  for (let k = 0; k < 300; k++) {
    const who = int(0, 3), user = pick(['alice', 'DOM\\bob', 'é', '']), nonce = many(43, () => pick('abcXYZ019_-')).join(''), good = signed(who, user, nonce), bent = Buffer.from(good, 'base64');
    bent[int(0, bent.length - 1)] ^= 1 << int(0, 7);
    await ask('verify', yes(0.8) ? PUB[who] : pick(odd), yes(0.9) ? user : 'eve', yes(0.9) ? nonce : nonce + 'x', pick([good, good, good, bent.toString('base64'), bent.subarray(0, 9).toString('base64'), '', 'A'.repeat(801), good + '====', Buffer.concat([Buffer.from(good, 'base64'), Buffer.from([0])]).toString('base64')]));
  }
  for (const a of [...ADDR, '10.1.2.3', '172.16.0.1', '172.32.0.1', '169.254.1.1', '192.169.1.1', '127.0.0.1', '1.2.3', '10.1.2.3.4', '10.1.2.', '010.1.2.3', '::1', '::', 'fd7a:115c:a1e0::9', 'fd7a:115c:a1e1::9', 'FD12:3456::1', 'fc0:1::', 'fe80:', 'febf::1', 'fec0::1', '::FFFF:192.168.1.1', '100.64.0.1', '100.63.1.1', '100.128.0.1', '99999999999.1.1.1', 'relay', '%x', '10.0.0.1%eth0', 'fdzz::1']) await ask('local', a, '192.168.1.50');
  for (const s of ['alice', 'DOM\\bob', 'a b', '', 'x'.repeat(64), 'x'.repeat(65), 'a/b', 'é', 'a-b_c.d@e', '12345678', 'abc\n']) await ask('account', s);
  for (const s of ['2', 'c1', '12a', '', 'a-b', 'é', '日1', '😀', '_']) await ask('path', s);
  for (let k = 0; k < 200; k++) await ask('parse', many(int(0, 14), (n) => pick([`${pick(['key_' + n + '_xyz', 'key_same_1', 'bad'])}${pick([' ', '  ', '\t'])}${pick(['face', 'mac', 'odd'])} ${pick(['1700000000', '1e3', 'x', '-5', '1.5', '0'])} ${pick([PUB[0], PUB[3], PUB[1], 'nokey'])}${pick(['', ' Pixel  9\t Pro', ' ' + 'é'.repeat(80), ' 😀'])}`, '', 'a b c', '# x'])).join(pick(['\n', '\n', '\r\n'])));
  crypto.randomBytes = (n) => Buffer.alloc(n, ++drawn);
  T.clock();
  for (let k = 0; k < count; k++) await [hostScript, clientScript, guardScript, togetherScript, guardScript, hostScript][k % 6]();
  x = null;
  T.compare(path.resolve(process.argv[2]), lines, want);
  console.log(`unlocking: ${count} scripts, ${lines.length} lines the same (seed ${seed}); ${Object.entries(seen).map(([k, n]) => n + ' ' + k).join(', ')}`);
})();
