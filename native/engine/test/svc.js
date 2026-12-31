// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// svclink.cpp and fullkvmhelper.cpp against shared/fullkvm/{svc-link,route}.js, and unlockservice.cpp against linux/fullkvm/service.js's Unlock: a
// service that comes, goes, lies and isn't the service; and phones that sign people in with real keys, or try to.
// node svc.js <program> [seed] [scripts]
'use strict';
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), { EventEmitter } = require('events');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 600;
const T = require('./pretend.js')(seed), { r, int, pick, w, say, quiet } = T;
const ROOT = path.join(__dirname, '../../..'), J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v)), yes = (p = 0.5) => r() < p, may = (v, p = 0.5) => (r() < p ? v : undefined);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-svc-')), KEY = path.join(dir, 'kvm.key'), SOCK = path.join(dir, 'kvm.sock'), KEYS = path.join(dir, 'unlock');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.on('unhandledRejection', (e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
fs.mkdirSync(KEYS);
Object.assign(process.env, { TWINDESK_KVM_KEY: KEY, TWINDESK_UNLOCK_DIR: KEYS, TWINDESK_FULLKVM_RUN: path.join(dir, 'run') });
const lines = [], want = [], seen = {};
let x, drawn = 0;

class Base extends EventEmitter { // {linux,windows}/helper.js's half
  get proc() { return x.facts.proc ? {} : null; }
  get running() { return !!this.proc; }
  send(cmd, args = {}) { if (!this.proc) return false; say('own', { ...args, cmd }); return true; }
  request(cmd, args = {}) { return T.ask('own ' + cmd, args); }
  _data([name, m]) { if (name === 'ready') this.emit('ready'); else this.emit('event', name, m); }
}
const platform = (p) => Object.defineProperty(process, 'platform', { value: p, configurable: true }), real = process.platform;
const wrap = (p, where) => { // the module looks at the system once, when it's loaded
  platform(p); process.env.TWINDESK_KVM_SOCK = where;
  for (const f of ['route', 'svc-link']) delete require.cache[require.resolve(ROOT + '/shared/fullkvm/' + f)];
  const C = require(ROOT + '/shared/fullkvm/route.js')(Base);
  return () => { platform(p); return new C(); };
};
const PIPE = '\\\\.\\pipe\\TwinDesk.kvm', make = { win32: wrap('win32', PIPE), linux: wrap('linux', SOCK) };
platform(real);
net.connect = () => {
  say('connect');
  const s = Object.assign(new EventEmitter(), { setEncoding() {}, write(d) { say('wire', JSON.parse(d)); }, destroy() { setImmediate(() => s.over()); }, over(why) { if (s.gone) return; s.gone = true; if (x.sock === s) x.sock = null; if (why) s.emit('error', Object.assign(new Error(why), { code: why })); s.emit('close'); } });
  return x.sock = s;
};
const edition = require(ROOT + '/shared/edition.js');
const readdir = fs.readdirSync;
fs.readdirSync = (...a) => { const l = readdir(...a); return a[0] === KEYS ? l.sort() : l; };
const write = [process.stdout.write, process.stderr.write];
const { Unlock } = require(ROOT + '/linux/fullkvm/service.js'); // it keeps what it says: not ours
[process.stdout.write, process.stderr.write] = write;
const print = console.log;
console.log = (...a) => { if (x) say('log', a.join(' ').replace(/^\[fullkvm\] (?=unlock: )/, '')); else print(...a); };

const settle = () => {
  if ('exists' in x.facts) { if (x.facts.exists) fs.writeFileSync(SOCK, ''); else fs.rmSync(SOCK, { force: true }); fs.writeFileSync(KEY, x.facts.key); }
  if (x.facts.files) { for (const f of readdir(KEYS)) fs.unlinkSync(path.join(KEYS, f)); for (const [k, v] of Object.entries(x.facts.files)) fs.writeFileSync(path.join(KEYS, k), v); }
};
const answered = (p) => { p.then((m) => say('answered', '', m), (e) => say('answered', e.message, null)); };
const DO = {
  helper(v) {
    T.fresh(); drawn = 0; x = { ...v, pams: {} }; settle();
    edition.moduleOff(!!v.off);
    const h = make[v.windows ? 'win32' : 'linux']();
    h.on('ready', () => say('ready')); h.on('exit', () => say('exit')); h.on('event', (n, m) => say('event', n, m));
    x.h = h;
  },
  unlock(v) {
    T.fresh(); drawn = 0; x = { ...v, pams: {} }; settle();
    const u = x.u = new Unlock({ get owner() { return x.facts.owner; }, toClient: (m) => { if (!x.facts.client) return false; say('client', m); return true; } });
    Object.assign(u, { passwd: (k) => T.ask('passwd', String(k)), _locked: (s) => T.ask('locked', s), unlockSession: (s) => T.ask('unlock', s) });
  },
  facts(v) { Object.assign(x.facts, v); settle(); },
  connected() { if (x.sock) x.sock.emit('connect'); }, data(d) { if (x.sock) x.sock.emit('data', d); }, closed(why) { if (x.sock) x.sock.over(why); },
  own(n, m) { x.h._data([n, m]); }, send(c, a) { say('sent', x.h.send(c, a) !== false); }, request(c, a) { answered(x.h.request(c, a)); }, log(f) { answered(x.h.serviceLog(f, 0, 5)); },
  took(m) { x.u.fromClient(null, m).then((v) => say('reply', v)); }, gone() { x.u.clientGone(); },
  pam(k, line) { const s = x.pams[k] = Object.assign(new EventEmitter(), { setEncoding() {}, write(d) { say('pam', k, JSON.parse(d)); return true; }, end() { say('pam end', k); }, destroy() {} }); x.u._pam(s); s.emit('data', line + '\n'); },
  left(k) { x.pams[k].emit('close'); },
  answer(k, why, v) { if (w.asked.has(k)) T.answer(k, why, v); else say('never asked', k); }, tick: (ms) => T.tick(ms),
};
async function ask(op, ...a) {
  w.log = [];
  lines.push(JSON.stringify([op, ...J(a)]));
  await DO[op](...J(a));
  await quiet();
  want.push(J([w.log, x.h ? [x.h.running, x.h.viaService] : null]));
  for (const l of w.log) { const k = l[0] === 'ask' ? l[2] : l[0]; seen[k] = (seen[k] || 0) + 1; }
}

const COMMANDS = ['kvmConfig', 'capture', 'armReturn', 'place', 'inject', 'dragStart', 'dragLocal', 'crossAnim', 'caps', 'notify', 'releaseAll'];
const SIDES = () => pick([undefined, [], ['left'], ['left', 'right'], 'left']);
async function helperScript() {
  const windows = yes(), good = 'ab'.repeat(32);
  await ask('helper', { windows, off: yes(0.05), facts: { where: windows ? PIPE : SOCK, exists: windows || yes(0.8), key: pick([good, good, good, good + '\n', 'ab', '', good.slice(1) + 'z']), proc: yes(0.85) } });
  const line = (m) => ask('data', JSON.stringify(m) + '\n');
  const come = async () => {
    await ask('connected');
    if (windows) {
      const hello = w.log.find((l) => l[0] === 'wire' && l[1].cmd === 'hello');
      if (yes(0.4)) await line({ event: 'ready', backend: 'agent' });
      if (hello) await line({ event: 'hello', proof: yes(0.9) ? crypto.createHmac('sha256', Buffer.from(x.facts.key.trim(), 'hex')).update(hello[1].nonce).digest('hex') : pick(['', 'zz', 'ab'.repeat(32), 7]) });
    } else await line({ event: 'serviceVersion', version: pick(['4.0.0', 5]) });
    if (yes(0.9)) await line({ event: 'ready', backend: pick(['uinput', undefined]) });
  };
  if (yes(0.9)) await come();
  for (let n = int(8, 25); n--;) {
    const what = pick(['send', 'send', 'send', 'send', 'request', 'svc', 'svc', 'svc', 'own', 'own', 'own', 'answers', 'tick', 'closed', 'facts', 'log', 'junk']);
    if (what === 'send') await ask('send', pick(COMMANDS), { side: may('left', 0.3), sides: SIDES(), dragSides: SIDES(), driveOther: may(true), dragFiles: may(false, 0.3), on: may(yes()), home: may(true, 0.6), drag: may('d1'), n: int(1, 9) });
    else if (what === 'request') await ask('request', pick(['lane', 'info', 'unlockInfo', 'appList', 'dragCross']), { a: 1 });
    else if (what === 'svc') { const event = pick(['edge', 'return', 'captureEnded', 'dragStrip', 'ev', 'other']); await line({ event, side: may('left') }); }
    else if (what === 'own') await ask('own', pick(['ready', 'edge', 'ev', 'dragCross', 'dragHold', 'bluetooth', 'return']), { event: 'z', at: int(1, 9) });
    else if (what === 'answers') { const ids = w.log.concat(want.slice(-6).flatMap((l) => l[0])).filter((l) => l[0] === 'wire' && l[1].id).map((l) => l[1].id); if (ids.length) await line({ id: pick(ids), ok: yes(0.7), error: may('no way'), held: may(yes(0.3)) }); for (const [k] of [...w.asked]) { const why = pick(['', 'bad']); await ask('answer', k, why, why ? null : { ok: true }); } }
    else if (what === 'tick') await ask('tick', pick([10, 2000, 2001, 3000, 5001]));
    else if (what === 'closed') { if (yes(0.5)) { await ask('closed', pick(['', 'ECONNREFUSED'])); if (yes(0.8)) { await ask('tick', 2000); await come(); } } }
    else if (what === 'facts') await ask('facts', pick([{ proc: yes(0.8) }, { exists: windows || yes(0.8) }]));
    else if (what === 'log') await ask('log', 'fullkvm');
    else await ask('data', pick(['[helper] something é\n', '7\n', 'null\n', '[1]\n', '\n', '{"event":"edge"', ',"b":2}\n', '{"id":999,"ok":true}\n{"event":"return"}\n', 'x'.repeat(400) + '\n']));
  }
}

const EC = [0, 1, 2].map(() => crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })), PUB = EC.map((k) => k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'));
const IDS = ['key_phone1', 'key_phone2', 'key_laptop'], MAN = { alice: '1000', bob: '1001', root: '0' };
const file = (l) => l.map((k) => `${IDS[k]} ${['fingerprint', 'face', 'mac'][k]} 1700000000 ${PUB[k]} The ${IDS[k]}\n`).join('');
const passwd = (key) => { const n = Object.keys(MAN).find((k) => k === key || MAN[k] === key); return n ? [n, 'x', MAN[n], '100', '', '/home/' + n, '/bin/sh'] : null; };
async function unlockScript() {
  const owner = () => pick([{ kind: 'user', uid: 1000, sid: '2' }, { kind: 'user', uid: 1000, sid: '2' }, { kind: 'greeter', sid: 'c1' }, { kind: 'greeter', sid: 'c1' }, { kind: 'none' }]);
  await ask('unlock', { facts: { owner: owner(), client: yes(0.95), files: { '1000.keys': file(yes(0.8) ? [0, 2] : [0]), ...(yes(0.7) ? { '1001.keys': file([1]) } : null), ...(yes(0.2) ? { 'x.keys': file([1]), '12.keys.new': 'z' } : null) } } });
  await ask('took', { cmd: 'unlockReach', keys: pick([IDS, IDS, [IDS[0]], [], ['bad', 7, IDS[1]], undefined]), ask: may(yes(0.8)) });
  let open = [], pams = 0;
  const answer = async () => { for (let k = 0; k < 4 && w.asked.size; k++) for (const [id, a] of [...w.asked]) if (yes(0.95)) {
    await ask('answer', id, '', a.what === 'passwd' ? (yes(0.97) ? passwd(a.args) : null) : a.what === 'locked' ? yes(0.8) : null);
    for (const l of w.log) if ((l[0] === 'client' && l[1].event === 'unlockAsk') || (l[0] === 'reply' && l[1] && l[1].nonce)) { const m = l[1]; open.push([m.nonce, m.user]); }
  } };
  for (let n = int(8, 30); n--;) {
    const what = pick(['pam', 'pam', 'pam', 'info', 'challenge', 'challenge', 'sign', 'sign', 'sign', 'sign', 'sign', 'no', 'left', 'gone', 'tick', 'tick', 'facts', 'reach']);
    if (what === 'pam') await ask('pam', ++pams, pick([{ user: 'alice', service: 'gdm' }, { user: 'alice' }, { user: 'alice', service: 'x' }, { user: 'bob', service: 'x' }, { user: 'root' }, { user: 'nobody2' }, { user: 'a b' }, { user: 7 }, null].map((v) => JSON.stringify(v)).concat(['junk'])));
    else if (what === 'info') await ask('took', { cmd: 'unlockInfo' });
    else if (what === 'challenge') await ask('took', { cmd: 'unlockChallenge', key: pick([...IDS, IDS[0], 'nokey_here']) });
    else if (what === 'sign') {
      const [nonce, user] = open.length && yes(0.9) ? pick(open.slice(-3)) : ['N'.repeat(43), 'alice'], k = yes(0.85) ? (user === 'bob' ? 1 : pick([0, 0, 2])) : int(0, 2), by = yes(0.85) ? k : int(0, 2);
      await ask('took', { cmd: 'unlockSign', nonce, key: IDS[k], sig: crypto.sign('sha256', Buffer.from(`twindesk-unlock-v1\n${yes(0.95) ? user : 'eve'}\n${nonce}`), EC[by].privateKey).toString('base64') });
    } else if (what === 'no') await ask('took', { cmd: 'unlockNo', nonce: open.length ? pick(open)[0] : 'x' });
    else if (what === 'left') { if (pams) await ask('left', int(1, pams)); }
    else if (what === 'gone') { if (yes(0.4)) { await ask('gone'); await ask('took', { cmd: 'unlockReach', keys: IDS }); } }
    else if (what === 'tick') await ask('tick', pick([500, 5000, 25000, 31000, 61000, 900000]));
    else if (what === 'facts') await ask('facts', pick([{ owner: owner() }, { client: yes(0.8) }]));
    else await ask('took', { cmd: 'unlockReach', keys: IDS, ask: yes(0.8) });
    await answer();
  }
}
(async () => {
  crypto.randomBytes = (n) => Buffer.alloc(n, ++drawn);
  T.clock();
  for (let k = 0; k < count; k++) await [helperScript, unlockScript][k % 2]();
  x = null;
  T.compare(path.resolve(process.argv[2]), lines, want);
  console.log(`the Full KVM service's end and its unlocking: ${count} scripts, ${lines.length} lines the same (seed ${seed}); ${Object.entries(seen).map(([k, n]) => n + ' ' + k).join(', ')}`);
})();
