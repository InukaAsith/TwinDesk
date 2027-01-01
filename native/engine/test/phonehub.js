// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonehub.cpp against shared/{phonehub,phonehub-link,textbackup,smsmanage}.js: made-up phones, pages and people, with one device and with
// several, everything in any order. What the phone is sent, what's stored, what each piece beside it is told and what the page sees has to
// be the same.
// node phonehub.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '150', seed = '1'] = process.argv.slice(2);

const immediate = setImmediate;
let now = 1000000, timerIds = 0, timers = [];
Date.now = () => now;
const timer = (fn, ms, every) => { const t = { at: now + (ms || 0), id: ++timerIds, fn, every, unref() { return t; } }; timers.push(t); return t; };
global.setTimeout = (fn, ms) => timer(fn, ms);
global.setInterval = (fn, ms) => timer(fn, ms, ms);
global.setImmediate = (fn) => timer(fn, 0);
global.clearTimeout = global.clearInterval = (t) => { if (t) t.every = 0; timers = timers.filter((x) => x !== t); };
const settle = () => new Promise((r) => immediate(r));
const pass = async (ms) => {
  const to = now + ms;
  for (;;) {
    await settle();
    const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!t || t.at > to) break;
    timers.shift(); now = t.at;
    const before = t.at;
    t.fn();
    if (t.every) { t.at = before + t.every; t.id = ++timerIds; timers.push(t); }
  }
  now = to;
};

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;

let said = [], env = {}, hub = {}, batches = 0;
const say = (...l) => { said.push(l); };
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const view = (who) => env.views[who];

// ---- what stands beside it ----
const chats = [], shells = [], chosen = [], picks = [];
let audio = null;
class Part extends EventEmitter { constructor(n) { super(); this.n = n; } get view() { return view(this.n); } act(a, q) { say(this.n, 'act', a, plain(q)); } started() { say(this.n, 'started'); } stopped() { say(this.n, 'stopped'); } onOffer(m) { say(this.n, 'offer', plain(m)); } host() {} }
class Backup extends EventEmitter { constructor(n) { super(); this.n = n; say(n, 'made'); } get view() { return view(this.n); } get wanted() { return this.view.wanted === true; } act(q) { say(this.n, 'act', plain(q)); } stop() { say(this.n, 'stop'); } kick(x) { say(this.n, 'kick', !!x); } onAnswer(m) { say(this.n, 'answer', plain(m)); } }
class Sound extends EventEmitter { set pushed(x) { say('sound', 'forget'); } get view() { return view('sound'); } start(a) { say('sound', 'start', a); } stop() { say('sound', 'stop'); } mute(on) { say('sound', 'mute', on); } chats() { say('sound', 'chats'); return new Promise((ok, no) => chats.push([ok, no])); } }
const image = (data) => ({ isEmpty: () => bytes(data).includes('bad'), toPNG: () => bytes(data) });
const bytes = (data) => Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
const fake = {
  electron: { nativeImage: {}, clipboard: {}, shell: { openPath: async (f) => { say('open', f); return ''; } }, app: { getPath: () => '/docs' }, BrowserWindow: { getFocusedWindow: () => null },
    dialog: { showSaveDialog: () => { say('pick'); return new Promise((ok) => picks.push(ok)); } } },
  'foldershare.js': { FolderShare: class extends Part { constructor() { super('share'); } } }, 'tether.js': { Tether: class extends Part { constructor() { super('tether'); } } }, 'phonenet.js': { PhoneNet: class extends Part { constructor() { super('phoneNet'); } } },
  'photo-backup.js': { PhotoBackup: class extends Backup { constructor() { super('backup'); } } }, 'contacts-backup.js': { ContactsBackup: class extends Backup { constructor() { super('contacts'); } } },
  'callsound.js': { CallSound: Sound }, 'imgsize.js': { PIXELS: {}, fromDataURL: (n, d) => image(d) }, 'clipimage.js': { writeClipImage: async (c, i, b) => say('copy', b.toString('base64')) },
  'phoneout.js': { create: () => ({ act: (q) => say('out', 'act', plain(q)), reset: () => say('out', 'reset'), owns: (p) => p.includes('own') }) },
  'atomicfile.js': { write: (f, t) => say('write', f, t) },
  fs: { ...fs, readFileSync: (f, ...x) => { if (/photo-backup\.json$/.test(f)) return env.backupOn ? '{"on":true}' : '{}'; if (/contacts-backup\.json$/.test(f)) return env.contactsOn ? '{"auto":true}' : '{}'; return fs.readFileSync(f, ...x); } },
  crypto: { ...crypto, randomUUID: () => `batch${++batches}` },
};
const load = Module._load;
Module._load = function (id, parent, ...rest) {
  if (parent && /phonehub\.js$/.test(parent.filename || '') && !parent.filename.includes('test') && fake[path.basename(id)]) return fake[path.basename(id)];
  return load.call(this, id, parent, ...rest);
};
const mend = require('./mended.js');
// Unread is said of the newest one that came in, text or picture message (PR 994): a text's date is milliseconds, the other's seconds.
const newest = (s, v) => `${v}=$(content query --uri content://${s}/inbox --projection _id:date --where "\${where}" --sort "date DESC" | sed -n '1s/.*_id=\\\\([0-9]*\\\\), date=\\\\([0-9]*\\\\).*/\\\\1 \\\\2/p'); `;
const set = (s, v) => `content update --uri content://${s}/\\\${${v}%% *} --bind read:i:0; `;
const src = fs.readFileSync(path.join(ROOT, 'shared/smsmanage.js'), 'utf8'), from = src.indexOf('    does = `id='), to = src.indexOf("  } else if (a === 'delete')");
mend('shared/smsmanage.js', [src.slice(from, to), '    does = `' + newest('sms', 's') + newest('mms', 'm') + 'sd=\\${s##* }; sd=\\${sd%???}; if [ -n "$m" ] && { [ -z "$s" ] || [ "\\${m##* }" -gt "\\${sd:-0}" ]; }; then '
  + set('mms', 'm') + 'elif [ -n "$s" ]; then ' + set('sms', 's') + 'fi`;\n']);
// A message without an id that comes again with the next page is known by what it holds; two that are the same stay two (PR 996).
mend('shared/textbackup.js', ['const seen = new Set();', 'const seen = new Map(), keyOf = (m) => (m.id ? `id:${m.id}` : JSON.stringify(m));'],
  ['const fresh = items.map(item).filter((m) => !m.id || !seen.has(m.id));', 'const again = new Map(seen), fresh = items.map(item).filter((m) => { const k = keyOf(m), n = again.get(k) || 0; if (!n) return true; if (!m.id) again.set(k, n - 1); return false; });'],
  ['for (const m of fresh) if (m.id) seen.add(m.id);', 'for (const m of fresh) seen.set(keyOf(m), (seen.get(keyOf(m)) || 0) + 1);']);
const { PhoneHub } = require(path.join(ROOT, 'shared/phonehub.js'));
const { hubLink } = require(path.join(ROOT, 'shared/phonehub-link.js'));
const sms = require(path.join(ROOT, 'shared/smsmanage.js'));

// What the phone's shell makes of it, with rows as Android's `content` gives them.
if (process.platform !== 'win32') for (const [s, m, want] of [[1700000000000, 1700000100, 'mms/9'], [1700000200000, 1700000100, 'sms/7'], [0, 1700000100, 'mms/9'], [1700000000000, 0, 'sms/7']]) {
  const row = (id, at) => (at ? `Row: 0 _id=${id}, date=${at}` : 'No result found.');
  const r = cp.spawnSync('sh', ['-c', `appops() { [ "$1" = get ] && echo 'WRITE_SMS: allow'; }; content() { case "$*" in *sms/inbox*) echo '${row(7, s)}';; *mms/inbox*) echo '${row(9, m)}';; query*) echo 'Row: 0 _id=1';; update*) echo "UPDATE $3";; esac; }; ` + sms.command('unread', '42')], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.includes(`UPDATE content://${want}`)) { console.log(`FAIL phonehub: unread of ${s} and ${m}: ${r.stdout}${r.stderr}`); process.exit(1); }
}

const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-hub-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
os.tmpdir = () => temp;

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [], past = [];
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (c || sig || !over) console.log(`FAIL phonehub: the program ended: ${c} ${sig} (seed ${seed}) at ${JSON.stringify(past[past.length - 1]).slice(0, 600)}`); process.exit(c || sig || !over ? 1 : 0); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

let steps = 0, things = 0, scene = 0, told = '', js = null;
async function step(op, fn) {
  const m = { op }, e = JSON.stringify(env);
  if (e !== told || op[0] === 'new') m.env = env, told = e;
  if (op[0] === 'new') m.hub = hub;
  child.stdin.write(`${JSON.stringify(m)}\n`);
  past.push(m);
  if (past.length > 12) past.shift();
  if (op[0] !== 'new') said = [];
  await fn();
  await pass(op[0] === 'pass' ? op[1] : 0);
  const want = sorted(plain({ said, view: js.view, quiet: js.quietCall, texts: js.textBackupState || null })), got = sorted(JSON.parse(await line()));
  steps++; things += said.length;
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  const k = JSON.stringify(got.said) !== JSON.stringify(want.said) ? 'said' : 'view';
  const from = k === 'said' ? want.said.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(got.said[i])) : 0, cut = (x) => JSON.stringify(k === 'said' ? x.said.slice(Math.max(0, from)) : Object.fromEntries(Object.entries(x.view).filter(([n]) => JSON.stringify(want.view[n]) !== JSON.stringify(got.view[n])))).slice(0, 1500);
  console.log(`FAIL phonehub: scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(op).slice(0, 700)}\n  ${k} from ${from}\n  js  ${cut(want)}\n  c++ ${cut(got)}\n  env ${JSON.stringify(env).slice(0, 700)}\n  hub ${JSON.stringify(hub).slice(0, 300)}\n  before:\n${past.slice(0, -1).map((x) => `    ${JSON.stringify(x.op).slice(0, 200)}`).join('\n')}`);
  process.exit(1);
}

// ---- what comes ----
let session = 0;
const peer = (id) => ({ id: id || pick(['p1', 'p2', 'p3']), name: pick(['Pixel', 'Phone é', '']), os: pick(['android', 'android', 'android', 'ios', 'linux']), session: ++session });
const PIC = 'data:image/jpeg;base64,/9j/4AAQ', BAD = `data:image/png;base64,${Buffer.from('bad').toString('base64')}`;
const odd = () => pick([undefined, null, 5, '', 'x', [], {}, true, 1.5, -3]);
const some = (o) => { const q = {}; for (const [k, f] of Object.entries(o)) if (!chance(0.12)) { const v = chance(0.07) ? odd() : f(); if (v !== undefined) q[k] = v; } return q; };
const perm = () => pick(['ok', 'partial', 'ask', 'ask', 'none', 'x']);
const yes = () => chance(0.5);
const views = () => ({
  audio: { address: pick(['AA:BB', '']), ...some({ state: () => pick(['ready', 'ready', 'connecting', 'off', 'missing', 'x']), here: yes, canMove: () => chance(0.7), canMute: () => chance(0.7) }) },
  sound: { state: pick(['off', 'starting', 'on', 'failed']), app: pick(['', 'com.whatsapp']), error: '' },
  share: { on: yes() }, tether: { on: yes() }, phoneNet: {}, backup: { wanted: yes() }, contacts: { on: yes() },
});
const stateOf = () => ({ t: 'hub.state', ...some({
  calls: () => some({ perm, missing: () => pick([[], ['a', 5, 'b'], Array(12).fill('x')]), companion: yes, sims: () => [{ id: 's1', label: 'One' }, { id: 5 }, { id: 's2' }, { id: 'a', label: 'é'.repeat(60) }, { id: 'b' }, { id: 'c' }] }),
  messages: () => some({ perm, missing: () => ['q'], mms: yes, sims: () => [{ id: 1, label: 'One' }, { id: 1.5 }, { id: '2' }, { id: 2 }, null] }),
  media: () => some({ perm, remove: yes, backup: yes }), files: () => some({ perm, one: yes, folders: yes }),
  bt: () => some({ allowed: yes, radio: yes, name: () => pick(['Pixel BT', 'n'.repeat(150)]), bonded: () => pick([true, false, null, 1]), le: yes, bonding: yes, forget: () => chance(0.3) }),
  opens: yes, contacts: () => pick([null, { on: true, perm: 'ok' }, {}, []]),
}) });
const callOf = () => ({ t: 'call.state', state: pick(['ringing', 'offhook', 'offhook', 'idle', 'idle', 'x']), ...some({ number: () => pick(['+94 77', '', '1'.repeat(60)]), name: () => pick(['Ann', '']), photo: () => pick([PIC, 'x', '', `${PIC}${'A'.repeat(60000)}`]), dir: () => pick(['in', 'out']), held: yes, silenced: yes, quiet: yes, can: () => ['hold', 'x', 'dtmf'], app: () => pick(['', 'WhatsApp']), pkg: () => pick(['', 'com.whatsapp', 'com.game']) }) });
const PATHS = ['DCIM/a', '/', '', '.', '../x', 'a/../b', 'a//b/./c/', 'a\u0001', 'é/漢', 'x'.repeat(1001), 5, null];
const NAMES = ['New', ' a ', '..', '.', '', 'a/b', '\u00a0x\u3000', 'n'.repeat(256), 'n'.repeat(255), 'b\n', 5, 'q?.x*', '\ufeff'];
const ids = () => pick([['1', 'a2', 'ab3', 5, 'x', '1'.repeat(19), 'b'.concat('1'.repeat(18))], [], 'x', Array(310).fill('7'), ['9']]);
const askOf = () => { const t = pick(['call.do', 'call.log', 'contacts', 'sms.threads', 'sms.thread', 'sms.part', 'sms.send', 'media.list', 'media.thumb', 'media.view', 'media.save', 'media.delete', 'media.albums', 'fs.list', 'fs.do', 'fs.do', 'fs.save', 'hub.bt', 5]); return { t, ...some({
  n: () => pick([0, 1, 50, 1000, 1.5, -5, 'x']), q: () => pick(['ann', 'é'.repeat(90)]), id: () => pick(['12', 'x'.repeat(50), 5]), before: () => (t === 'media.list' ? pick(['12', 'x'.repeat(50), 5]) : pick([0, 5, '12', ' 7 ', 'x', '1e3', null, true])), to: () => pick(['+94', 't'.repeat(70)]), body: () => pick(['hi 👍', 'b'.repeat(5100)]), ref: () => 'r1', sim: () => pick([1, 0, -1, 1.5, 's1']),
  addrs: () => pick([['1', ' 2 ', '', 5], ['1'], Array(30).fill('q'), 'x', ['\u3000a', 'b\ufeff']]), image: () => pick([PIC, 'x', '']), kind: () => pick(['all', 'photos', 'x']), album: () => pick(['A/1_:.-', 'a b', '', -5, 12, 'x'.repeat(81), ['a']]), ids, path: () => pick(PATHS), hidden: yes, a: () => pick(['mkdir', 'rename', 'delete', 'x', 'dial', 'mute', 'dtmf']), name: () => pick(NAMES), paths: () => pick([PATHS, [], 'x', ['a', 'b/c'], Array(510).fill('z')]),
  number: () => pick(['+94 77-1', 'abc', '']), key: () => pick(['1', '#', 5, 'x', '12']), on: yes }) }; };
const actOf = () => pick([
  () => ({ do: 'set', what: pick(['calls', 'messages', 'media', 'files', 'x']), on: chance(0.7) }), () => ({ do: 'set', what: 'calls', on: true }),
  () => ({ do: 'opt', ...some({ callAudio: () => chance(0.8), callVia: () => pick(['auto', 'bt', 'link', 'x']), callRing: yes, callPause: yes, btDevice: () => pick(['dev1', 'd'.repeat(500)]) }) }),
  () => ({ do: 'ask', what: pick(['calls', 'bt', 'x']) }), () => ({ do: 'seen' }), () => ({ do: 'upload', path: pick(PATHS), ...(chance(0.7) ? { paths: pick([['/a', '', 5, '/own/b'], [], ['/c'], Array(1010).fill('/q')]) } : {}) }),
  ...Array(5).fill(() => ({ do: 'send', msg: askOf() })), ...Array(3).fill(() => ({ do: 'audio', a: pick(['here', 'phone', 'connect', 'check', 'settings', 'forget', 5]) })),
  ...Array(2).fill(() => ({ do: 'chat', a: pick(['find', 'find', 'here', 'phone', 'x']), pkg: pick(['com.whatsapp', 'com.game', 5]) })), () => ({ do: 'text', a: pick(['read', 'unread', 'delete', 'x']), id: pick(['12', 'x', '1'.repeat(19), 5]) }),
  ...Array(4).fill(() => ({ do: 'call', a: pick(['answer', 'end', 'silence', 'mute', 'dial', 'hold', 'dtmf', 'x']), ...some({ number: () => pick(['+94 (77) 1#', 'x', '1'.repeat(80)]), on: yes, sim: () => pick(['s1', '']), key: () => pick(['1', '*', 7, 'ab', 'x']) }) })),
  () => ({ do: pick(['share', 'tether', 'phonenet']), a: pick(['set', 5, undefined, ['a', 2]]), on: true }), () => ({ do: 'out', a: pick(['drag', 'play', 'open', 'stop']) }), () => ({ do: pick(['backup', 'contacts']), a: pick(['load', 'set']) }), () => pick([null, 'x', [], { do: 5 }, {}]),
  () => ({ do: pick(['copyImage', 'shareImage', 'openImage']), data: pick([PIC, BAD, 'x']), name: pick(NAMES) }),
])();
const thread = (id, before) => ({ t: 'sms.thread', id, before, more: chance(0.6), items: Array.from({ length: int(0, 5) }, () => ({ id: pick([String(int(1, 30)), int(1, 30), '']), at: pick([int(1, 40) * 1000, 5000, 'x', '7000']), out: yes(), ...(yes() ? { from: pick(['a', 5]) } : {}), body: pick(['hi', 5, '👍 "q"\n']), ...(yes() ? { status: 'sent' } : {}), ...(yes() ? { parts: pick([[], [{ type: 'image/png' }, {}]]) } : {}) })) });
const answerOf = () => pick([
  () => ({ t: 'sms.new', msg: pick([{ out: false }, { out: true }, null, {}]) }), () => ({ t: 'media.view', id: '1', data: pick([PIC, 'http://x', 5]) }), () => ({ t: pick(['call.done', 'contacts', 'media.albums', 'fs.list', 'fs.done', 'sms.sent', 'media.delete', 'sms.part']), ok: true }),
  () => ({ t: pick(['media.index', 'media.has', 'media.backup', 'media.changed']) }), () => ({ t: 'share.offer', on: true, port: 5 }), () => ({ t: 'share.set', serve: pick([true, false, 1]) }), () => ({ t: 'hub.set', what: pick(['calls', 'media', 'x']), on: chance(0.7) }), () => ({ t: 'hub.bt', unpair: chance(0.7) }),
  () => ({ t: 'sms.threads', items: pick([[{ id: 1, name: 'Ann', addrs: ['1', 5] }, { id: '' }, { id: '2' }], [], 'x']) }), () => ({ t: 'call.log', items: pick([[{ number: '1', name: 'A', type: 'in', at: 5, dur: 7 }, { number: 5 }], 5]) }), () => ({ t: 'nothing' }),
])();

async function play() {
  timers = []; chats.length = shells.length = chosen.length = picks.length = 0; audio = null; batches = 0;
  const many = chance(0.45), has = { many, temp, audio: chance(0.8), sound: chance(0.8), bt: chance(0.8), files: chance(0.8), choose: chance(0.7), share: chance(0.7), backup: chance(0.7), parts: chance(0.7) };
  let peers = many ? ['p1', 'p2', 'p3'].filter(() => chance(0.6)).map(peer) : [];
  env = { peer: many ? pick([null, ...peers]) : null, peers, views: views(), adb: chance(0.7), noAudio: false, dnd: yes(), sends: chance(0.8), backupOn: chance(0.3), contactsOn: chance(0.3), taps: yes() };
  hub = some({ calls: () => chance(0.8), messages: yes, media: yes, files: yes, callAudio: () => chance(0.8), callRing: yes, callVia: () => pick(['auto', 'auto', 'link', 'bt']) });
  for (const k of ['callVia', 'btDevices']) if (hub[k] !== undefined && typeof hub[k] !== 'string') delete hub[k];
  if (chance(0.3)) hub.btDevices = { p1: 'dev', p2: '' };
  const settings = { hub, get notifs() { return { followDnd: env.dnd }; } }, start = plain(hub);
  const ctxs = new Map(), ctx = (p) => { if (!p) return null; const k = `${p.id}/${p.session}`; if (!ctxs.has(k)) ctxs.set(k, { deviceId: p.id, name: p.name, os: p.os, session: p.session }); return ctxs.get(k); };
  const phones = new EventEmitter(); // the one phone's link, or every phone's
  phones.setMaxListeners(0);
  phones.sendToClient = (m) => say('send', plain(m));
  Object.defineProperty(phones, 'current', { get: () => ctx(env.peer) });
  js = null;
  const link = many ? hubLink({ phones, ctxOf: (id) => ctx(env.peers.find((p) => p.id === id)), sendTo: (id, m) => { say('to', id, plain(m)); return true; }, held: () => !!(js && js.call), log: (l) => say('log', l) }) : phones;
  const soundOpts = { adb: { get available() { return env.adb; }, shell: (serial, l, o) => { say('shell', l, o.timeout); return new Promise((ok) => shells.push(ok)); } }, serial: () => (env.adb ? 'S1' : null) };
  said = [];
  js = new PhoneHub({ server: link, getSettings: () => settings, save: () => say('save', plain(settings.hub)), audioLimit: has.audio ? 'limit' : '',
    audio: has.audio ? ({ device, save }) => { if (env.noAudio) return null; audio = Object.assign(new EventEmitter(), { save }); Object.defineProperty(audio, 'view', { get: () => view('audio') }); say('audio', 'made', device()); for (const k of ['start', 'stop', 'phone', 'unpair', 'check', 'idle', 'transfer', 'mute']) audio[k] = (...a) => say('audio', k, ...a); return audio; } : null,
    btSettings: has.bt ? () => say('btSettings') : null, send: has.files ? (l, b) => { say('files', l, b); return env.sends; } : null, choose: has.choose ? () => { say('choose'); return new Promise((ok) => chosen.push(ok)); } : null,
    share: has.parts ? {} : null, tether: has.parts ? { adb: {} } : null, phoneNet: has.parts ? {} : null, shareSheet: has.share ? ([f], t) => say('share', f, t) : null, backup: has.backup ? { file: '/x/photo-backup.json' } : null, callSound: has.sound ? soundOpts : null });
  for (const e of ['change', 'unasked']) js.on(e, () => say(e));
  js.on('data', (m) => say('data', plain(m)));
  js.on('call', (c, was) => { say('call', plain(c), plain(was)); if (many) link.refresh(); });
  js.on('asked', (c) => say('asked', { id: c.deviceId, session: c.session }));
  const keep = hub; hub = start;
  await step(['new', has], () => { if (many && link.current) js.started(); });
  hub = keep;

  const taps = [];
  const from = () => (many ? pick(env.peers.length ? env.peers : [peer()]) : env.peer);
  const hear = async (m, p = from()) => { if (p) await step(['message', plain(m), p], () => { phones.emit(`t:${m.t}`, plain(m), ctx(p)); }); };
  const act = (m) => step(['act', m === undefined ? null : plain(m)], () => { js.act(m === undefined ? undefined : plain(m)); });
  for (let k = 0; k < 110; k++) {
    const x = r();
    if (x < 0.07) {
      if (!many) {
        if (env.peer) { const p = env.peer; env = { ...env, peer: null }; await step(['closed', p], () => { phones.emit('closed', ctx(p)); }); } else { env = { ...env, peer: peer() }; await step(['client', env.peer], () => { phones.emit('client', ctx(env.peer)); }); }
      } else if (env.peers.length && chance(0.45)) {
        const p = pick(env.peers), left = env.peers.filter((q) => q !== p);
        env = { ...env, peers: chance(0.3) ? env.peers : left, peer: env.peer === p && chance(0.6) ? pick([null, ...left]) : env.peer };
        await step(['closed', p], () => { phones.emit('closed', ctx(p)); });
        env = { ...env, peers: left, peer: env.peer === p ? null : env.peer };
      } else { const p = peer(); env = { ...env, peers: [...env.peers.filter((q) => q.id !== p.id), p], peer: chance(0.6) || (env.peer && env.peer.id === p.id) ? p : env.peer }; await step(['client', p], () => { phones.emit('client', ctx(p)); }); }
    } else if (x < 0.1 && many) { env = { ...env, peer: pick([null, ...env.peers]) }; await step(['refresh'], () => link.refresh()); }
    else if (x < 0.17) env = { ...env, ...pick([() => ({ views: views() }), () => ({ views: views() }), () => ({ adb: !env.adb }), () => ({ sends: !env.sends }), () => ({ backupOn: !env.backupOn }), () => ({ taps: !env.taps }), () => ({ noAudio: chance(0.3) }), () => ({ dnd: !env.dnd })])() };
    else if (x < 0.23) await hear(stateOf());
    else if (x < 0.34) await hear(callOf());
    else if (x < 0.46) await hear(answerOf());
    else if (x < 0.78) await act(actOf());
    else if (x < 0.84) await step(['pass', pick([10, 1200, 3000, 3000, 29990, 30000, 88000, 95000, 310000])], () => {});
    else if (x < 0.86) { const name = pick(['copyImage', 'shareImage', 'openImage']), d = pick([PIC, BAD, 5]), n = plain(pick(NAMES)); await step([name, d, n], () => { say(js[name](d, n)); }); }
    else if (x < 0.875) { if (taps.length && chance(0.5)) await step(['untap'], () => { js.taps.delete(taps.pop()); }); else await step(['tap'], () => { const n = taps.length, fn = (m) => { say('tap', n, m.t); return n % 2 === 0 && env.taps; }; taps.push(fn); js.taps.add(fn); }); }
    else if (x < 0.89) await step(['textBackup'], () => { js.textBackup().then((q) => say('backed', q)); });
    else if (x < 0.9) { const c = [pick(['read', 'unread', 'delete', 'x']), pick(['12', '', 'a', '1'.repeat(18), '1'.repeat(19)])]; await step(['command', ...c], () => { say(sms.command(...c) || ''); }); }
    else if (x < 0.93 && audio && js.audio === audio) { const q = pick([['change'], ['address', 'AA'], ['save', 'dev9']]); await step(['audio', ...q], () => { if (q[0] === 'save') audio.save(q[1]); else audio.emit(...q); }); }
    else if (chats.length && chance(0.5)) { const e = pick(['', '', 'No way']); const l = [{ pkg: 'com.game', name: 'Game' }]; await step(['chats', l, e], () => { const [ok, no] = chats.shift(); if (e) no(new Error(e)); else ok(l); }); }
    else if (shells.length) { const a = { code: pick([0, 0, 1]), out: pick(['', 'Row:', 'Error while accessing provider:x', 'java.lang.Exception', '[ERROR] y']), err: '' }; await step(['shell', a], () => { shells.shift()(a); }); }
    else if (chosen.length) { const l = pick([[], ['/a', '/own/x'], ['/b']]); await step(['chosen', l], () => { chosen.shift()(l); }); }
    // A backup of the texts, to its end: the phone answers what it's asked.
    if (chance(0.03)) { // a call answered here or there, its sound, its end; and one after it
      for (const m of [callOf(), callOf()]) {
        await hear({ ...m, state: 'ringing' });
        if (yes()) await act({ do: 'call', a: 'answer' });
        await step(['pass', pick([10, 1000, 89990, 91000])], () => {});
        await hear({ ...m, state: 'offhook' });
        if (chance(0.3)) await act({ do: 'audio', a: 'phone' });
        await step(['pass', 1300], () => {});
        await hear({ ...m, state: 'idle' });
      }
    }
    if (picks.length && chance(0.5)) {
      const f = pick(['/docs/x.json', '/docs/x.json', '']);
      await step(['picked', f], () => { picks.shift()(f ? { filePath: f } : { canceled: true }); });
      for (let n = 0; n < 60 && js.textBackupState; n++) {
        const q = said.map((y) => (y[0] === 'send' ? y[1] : y[0] === 'to' ? y[2] : null)).filter(Boolean).pop(), p = many ? env.peers.find((z) => link.current && z.id === link.current.deviceId) : env.peer;
        if (chance(0.05)) { // slow, but in time
          const had = said;
          await step(['pass', 29900], () => {});
          if (js.textBackupState) said = had;
        }
        if (!q || !p || chance(0.02)) { await step(['pass', 30000], () => {}); continue; }
        if (q.t === 'sms.threads') await hear({ t: q.t, items: [{ id: 1, name: 'Ann', addrs: ['1', 5] }, { id: '' }, { id: '2' }, { id: 'z', addrs: 'x' }] }, p);
        else if (q.t === 'sms.thread') await hear({ ...thread(q.id, q.before), more: n < 30 && chance(0.6) }, p);
        else if (q.t === 'call.log') await hear({ t: q.t, items: pick([[{ number: '1', name: 'A', type: 'in', at: 5, dur: 7 }, { number: 5 }], 5]) }, p);
        else await step(['pass', 30000], () => {});
      }
    }
  }
}

(async () => {
  const log = console.log;
  console.log = (...a) => { if (/^FAIL/.test(String(a[0]))) log(...a); };
  console.warn = () => {};
  for (scene = 0; scene < Number(count); scene++) await play();
  log(`phonehub: ${count} scenes the same, ${steps} steps, ${things} things done (seed ${seed})`);
  over = true;
  child.stdin.end();
})().catch((e) => { process.stdout.write(`FAIL phonehub: ${e.stack}\n`); process.exit(1); });
