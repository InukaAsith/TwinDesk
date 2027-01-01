// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ancs.cpp, ancspeople.cpp and ancscall.cpp against shared/{ancs,ancsfeed,ancslog,ancsmanager,ancsapp,ancsbook,ancstext,ancscall}.js, all of
// them joined as main.js joins them: a made-up iPhone, helper, hands-free and person, in any order and with broken bytes. What the
// helper is told, what's shown, listed and answered has to be the same after every step.
// node ancs.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [bin, count = '120', seed = '1'] = process.argv.slice(2);
if (process.platform !== 'win32') process.env.TZ = ['UTC', 'America/New_York', 'Asia/Colombo', 'Pacific/Auckland', 'America/St_Johns', 'Europe/London'][Number(seed) % 6];

const immediate = setImmediate;
let now = 0, timerIds = 0, timers = [];
Date.now = () => now;
const timer = (fn, ms, every) => { const t = { at: now + (ms || 0), id: ++timerIds, fn, every, unref() { return t; } }; timers.push(t); return t; };
global.setTimeout = (fn, ms) => timer(fn, ms);
global.setInterval = (fn, ms) => timer(fn, ms, ms);
global.clearTimeout = global.clearInterval = (t) => { if (t) t.every = 0; timers = timers.filter((x) => x !== t); };
const settle = () => new Promise((r) => immediate(r));
const pass = async (ms) => {
  const to = now + ms;
  for (;;) {
    await settle();
    const t = timers.sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!t || t.at > to) break;
    timers.shift(); now = t.at;
    if (t.every) { t.at += t.every; t.id = ++timerIds; timers.push(t); }
    t.fn();
  }
  now = to;
};

let s = Number(seed) >>> 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const chance = (p) => r() < p;
const yes = () => chance(0.5);

let said = [], env = {}, keys = 0;
const say = (...l) => { said.push(l); };
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const load = Module._load;
Module._load = function (id, parent, ...rest) {
  if (id === 'crypto' && parent && /ancsmanager\.js$/.test(parent.filename)) return { ...crypto, randomBytes: () => Buffer.from((++keys).toString(16).padStart(16, '0'), 'hex') };
  return load.call(this, id, parent, ...rest);
};
const S = (f) => require(path.join(ROOT, 'shared', f));
const { Ancs, clean, merge } = S('ancsmanager.js');
const A = S('ancs.js');
const { AncsBook } = S('ancsbook.js');
const { AncsText } = S('ancstext.js');
const { AncsCalls } = S('ancscall.js');
const { AncsApp } = S('ancsapp.js');
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [], past = [];
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { if (c || sig || !over) console.log(`FAIL ancs: the program ended: ${c} ${sig} (seed ${seed}) at ${JSON.stringify(past[past.length - 1]).slice(0, 600)}`); process.exit(c || sig || !over ? 1 : 0); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

let steps = 0, things = 0, scene = 0, told = '', ancs = null, calls = null, settings = {};
async function step(op, fn) {
  const m = { op }, e = JSON.stringify(env);
  if (e !== told || op[0] === 'new') m.env = env, told = e;
  child.stdin.write(`${JSON.stringify(m)}\n`);
  past.push(m);
  if (past.length > 14) past.shift();
  if (op[0] !== 'new') said = [];
  await fn();
  await pass(op[0] === 'pass' ? op[1] : 0);
  const want = sorted(plain({ said, view: ancs.view([]), calls: calls.view, wants: ancs.wantsCalls, runs: ancs.running })), got = sorted(JSON.parse(await line()));
  steps++; things += said.length;
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  const k = ['said', 'view', 'calls', 'wants', 'runs'].find((x) => JSON.stringify(got[x]) !== JSON.stringify(want[x]));
  const from = k === 'said' ? want.said.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(got.said[i])) : 0;
  const cut = (x) => JSON.stringify(k === 'said' ? x.said.slice(Math.max(0, from)) : typeof want[k] === 'object' ? Object.fromEntries(Object.entries(x[k]).filter(([n]) => JSON.stringify(want[k][n]) !== JSON.stringify(got[k][n]))) : x[k]).slice(0, 1800);
  console.log(`FAIL ancs: scene ${scene}, step ${steps}, seed ${seed}: ${JSON.stringify(op).slice(0, 900)}\n  ${k} from ${from}\n  js  ${cut(want)}\n  c++ ${cut(got)}\n  env ${JSON.stringify(env).slice(0, 700)}\n  settings ${JSON.stringify(settings.ancs)}\n  before:\n${past.slice(0, -1).map((x) => `    ${JSON.stringify(x.op).slice(0, 260)}`).join('\n')}`);
  process.exit(1);
}

// ---- what comes ----
const NAMES = ['Ann', 'ANN', 'Bob Ünal', 'bob  ünal', 'İpek', 'x@y.lk', '+94 77 123 4567', '0771234567', 'Bank', 'Group', ' ', '', 'n'.repeat(130), '\ufeffAnn', '👍 Zoë'];
const TEXTS = ['hi', 'hi  there ', 'one\ntwo', 'BEGIN:x\r\n end:y\rok', 'long '.repeat(30), '', '👍', 'It is a much longer message, that the inbox there cuts off somewhere near its end'];
const APPS = ['com.apple.MobileSMS', 'com.apple.MobileSMS', 'com.apple.MobileSMS', 'net.whatsapp.WhatsApp', 'com.apple.mobilephone', 'com.bank', '', 'é.app'];
const NUMBERS = ['0771234567', '+94 77 123 4567', '94771234567', '9876543210', '8876543210', '12345', '', '(077) 123-4567', 'bob@Mail.LK', 'a@b', '+1', '7 7 1 2 3 4 5 6 7'];
const two = (n) => String(n).padStart(2, '0');
const date = (near = 0.8) => {
  if (chance(0.12)) return pick(['', 'x', '20261301T000000', '20260230T101010', '20240229T235959', '20230229T000000', '00990101T000000', '19690101T000000', '20260329T013000', '20261101T013000', '20260308T023000', '20260927T023000', '20270101T240000']);
  const d = new Date(now - (chance(near) ? int(-95, 400) * 1000 : int(0, 400 * 86400) * 1000));
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}T${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
};
const zoned = () => date() + pick(['', '', '', 'Z', '+0530', '-0330', '+1500', '+0060', 'x']);
const b64 = (l) => Buffer.from(l).toString('base64');
const u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const tuple = (id, v) => { const b = Buffer.from(v); return [id, b.length & 255, b.length >> 8, ...b]; };
const bad = (l) => { l = [...l]; if (chance(0.05)) l.length = int(0, l.length); if (chance(0.03) && l.length) l[int(0, l.length - 1)] = int(0, 255); return l; };
const DEV = ['aabbccddeeff', 'AABBCCDDEE00', '000000000000', '00000000-0000-0000-0000-000000000000'];
const uids = [1, 2, 3, 77, 4294967295, 0x80000001];

let asked = [], maps = [];
const data = (uuid, l) => ['ancs.data', { uuid: chance(0.3) ? uuid.toUpperCase() : uuid, data: b64(bad(l)) }];
const data0 = (uuid, l) => ['ancs.data', { uuid, data: b64(l) }];
const how = {}; // how answers to texts went
const source = (kind) => data(A.UUID.notificationSource, [pick([0, 0, 0, 1, 2, 2, 7]), pick([0, 0, 8, 24, 24, 1, 4, 5, 31]), kind === undefined ? pick([1, 1, 2, 4, 4, 4, 6, 0, 99]) : kind, 1, ...u32(pick(uids))]);
const reply = (uid) => data(A.UUID.dataSource, [0, ...u32(uid), ...tuple(0, pick(APPS)), ...tuple(1, pick(NAMES)), ...tuple(2, pick(['', '', '', 'Group', ' Sub '])), ...tuple(3, pick(TEXTS)), ...(chance(0.9) ? tuple(5, date()) : []), ...(chance(0.2) ? tuple(9, 'x') : [])]);
const said4 = () => pick([
  () => source(), () => source(1), () => source(4),
  ...Array(5).fill(() => reply(asked.length ? asked.splice(int(0, asked.length - 1), 1)[0] : pick(uids))),
  () => data(A.UUID.dataSource, [1, ...Buffer.from(pick(APPS)), 0, ...tuple(0, pick([' Messages ', 'WhatsApp', '']))]),
  () => data(A.UUID.dataSource, pick([[], [2, 1], [0, 1, 2], [1, 65, 66], [0, 0xff, 0xff, 0xff, 0xff, 1, 5, 0, 0xc3, 0x28, 0xff, 0x41, 0xf0]])),
  ...Array(3).fill(() => data(A.UUID.amsEntityUpdate, [pick([0, 0, 2, 2, 1, 5]), pick([0, 1, 1, 2, 3, 9]), 0, ...Buffer.from(pick(['1,1.0,12.5', '0,0,3', '1', ' 1x,2', 'x,1,2', '', '3,,', '1,1,1e3', '-1,1,-.5', '241.5', 'Infinity', ' .5e1z', 'Song', '\ufeffArtist', '1,1,Infinity']))])),
  () => data(A.UUID.batteryLevel, [pick([0, 50, 100, 101, 255])]), () => data(pick(['', 'x', A.UUID.battery]), [1]),
])();
const linked = () => pick([
  () => ['ancs.caps', pick([{ selfBond: 1, radio: true }, { le: false, central: false }, null, {}])],
  () => ['ancs.found', pick([{ devices: [{ addr: 'AA', name: 'n'.repeat(120), bond: 1 }, {}, ...Array(12).fill({ addr: 5, on: true })] }, {}, { devices: 'x' }])],
  ...Array(3).fill(() => ['ancs.bond', { state: pick(['looking', 'pairing', 'pairing', 'done', 'failed', 'x']), ...(yes() ? { name: pick(NAMES) } : {}), pin: pick(['12', '123456', '1234567', 'x', '']), addr: pick(['AABBCCDDEE11', 'x', '']), why: 'w'.repeat(int(0, 70)) }]),
  ...Array(5).fill(() => ['ancs.ready', pick([{}, { name: 'Ann’s iPhone', addr: 'aabbccddeeff' }, { name: 'Other', addr: 'aabbccddee22' }, { addr: 'AABBCCDDEEFF' }, null])]),
  ...Array(2).fill(() => ['ancs.closed', pick([{ why: 'away' }, {}, null])]),
])();
const card = () => ['BEGIN:VCARD', 'VERSION:3.0', ...(chance(0.8) ? [`${pick(['', 'item1.'])}${pick(['FN', 'fn'])}${pick(['', ';CHARSET=UTF-8'])}:${pick([...NAMES, 'A\\, B\\;C\\\\n\\N x', 'Fol\r\n ded', 'bad\rline'])}`] : []), ...(chance(0.7) ? [`N:${pick(['Perera;Ann;K', 'x\\;y;z', ';;', 'One', 'a;b;c;d;e'])}`] : []),
  ...Array.from({ length: pick([0, 1, 1, 1, 2, 3, 23]) }, () => `${pick(['', 'item2.'])}TEL${pick(['', ';type=CELL', ';TYPE=iPhone;TYPE=CELL', ';home', ';X=work,main'])}:${pick(NUMBERS)}`), ...(chance(0.6) ? [`X-IRMC-CALL-DATETIME;${pick(['MISSED', 'TYPE=RECEIVED', 'dialed', 'x'])}:${zoned()}`] : []), pick(['junk', ':x', 'a.b.c:d', 'x y:z']), pick(['END:VCARD', 'end:vcard'])].join(pick(['\r\n', '\r\n', '\n'])) + '\r\n';
const pbap = () => { const what = pick(['pb', 'pb', 'cch', 'x']); return pick([...Array(4).fill(() => ['pbap.data', { what, text: Array.from({ length: int(1, 4) }, card).join('') }]), ...Array(3).fill(() => ['pbap.done', { what }]), () => ['pbap.failed', { what, why: pick(['refused', 'away', undefined]) }]])(); };
const inbox = () => Array.from({ length: int(0, 5) }, () => {
  const t = pick([...TEXTS, last()]), long = 'It is a much longer message, that the inbox there cuts off somewhere near';
  return { who: pick(NAMES), from: pick(NUMBERS), text: pick([t, t, `${long}...`, `${long}…`, long, `${long} x`]), at: zoned(), ...(chance(0.3) ? { who: '' } : {}) };
});
const last = () => { const t = [...ancs.log.threads.values()].pop(), x = t && AncsText.last(t); return x ? x.text : ''; };
const map = () => { const n = maps.length ? maps[maps.length - 1][0] : 1, send = maps.length && maps[maps.length - 1][1] === 'mapSend'; return pick([...Array(3).fill(() => (send ? ['map.sent', { n }] : ['map.list', { n, items: chance(0.9) ? inbox() : 'x' }])), () => ['map.failed', { n, why: pick(['refused', 'none', 'away', 'odd', undefined, 'w'.repeat(300)]), maybe: pick([true, false, 1]) }], () => ['map.sent', { n: n + 1 }]])(); };
const audioOf = () => ({ view: { state: pick(['ready', 'ready', 'ready', 'ready', 'connecting', 'needs-pair', 'choose', 'failed', 'off', 'waiting']), here: yes(), canMove: pick([true, false, undefined]), devices: pick([[], [{ id: 'x VID&0001004c_y' }], [{ id: 'VID&0001004C' }, { id: 'vid&0001004C2' }], undefined]), ...(chance(0.8) ? { ui: { targetName: pick(['', 'Car']), local: pick([true, false, undefined]), error: pick(['', 'e']), why: 'mic' } } : {}) },
  status: pick(['', '', 'incoming', 'incoming', 'dialing', 'talking', 'talking', 'held', 'ended', 'lost']), who: pick([null, { name: '', number: '0771234567', out: false }, { name: 'Zed', number: '+94 77 123 4567', out: true }, { name: '', number: '9876543210' }]) });
const partial = () => pick([() => ({ mode: pick(['app', 'hybrid', 'ancs', 'x']) }), () => ({ [pick(['notif', 'call', 'media', 'battery'])]: yes() }), () => ({ call: true, notif: true }), () => ({ off: yes() }), () => ({ dev: pick([null, { addr: pick(DEV), name: pick(NAMES) }, { addr: 'x' }]) }), () => ({ talk: yes() }), () => ({ ring: yes() }), () => ({ mic: pick(['', 'Desk mic', 5]), out: pick(['', 'Speaker', 'o'.repeat(210)]) }), () => ({ book: yes() }), () => ({}), () => ({ mode: 'app', notif: true }), () => null])();
const keyOf = () => pick([...ancs.log.threads.keys(), ...ancs.log.threads.keys(), 'x', '']);
const actOf = () => pick([
  ...Array(3).fill(() => ({ do: 'log' })), () => ({ do: 'contacts' }), () => ({ do: 'pull', force: yes() }), () => ({ do: 'pull' }), () => ({ do: 'media', a: pick(['play', 'toggle', 'next', 'prev', 'VOLUME_UP', 'x', '']) }),
  ...Array(5).fill(() => ({ do: 'reply', key: keyOf(), text: pick([...TEXTS, 't'.repeat(2100), ' ']) })), ...Array(2).fill(() => ({ do: 'seen', key: keyOf() })), () => ({ do: 'clear', what: pick(['calls', 'texts']) }),
  ...Array(6).fill(() => ({ do: 'call', a: pick(['answer', 'answer', 'end', 'mute', 'x']), on: yes() })), ...Array(3).fill(() => ({ do: 'audio', a: pick(['here', 'phone', 'x']) })), ...Array(2).fill(() => ({ do: 'dial', number: pick([...NUMBERS, ' +94 77 ', '1'.repeat(31), 'abc', '12*3']) })), () => ({ do: 'connect' }), () => ({ do: 'sound' }), () => ({ do: 'x' }), () => null,
])();

async function play() {
  timers = []; keys = 0; asked = []; maps = [];
  now = pick([Date.UTC(2026, 11, 30, 12), Date.UTC(2026, 2, 8, 12), Date.UTC(2026, 10, 1, 10), Date.UTC(2026, 8, 27, 3)]) + int(0, 86400000);
  const has = { at: now, self: chance(0.2), windows: yes(), book: chance(0.85), audio: chance(0.85), bridge: false, canPick: yes(), sound: yes(), settings: { notif: chance(0.8), call: chance(0.85), media: chance(0.7), battery: yes(), mode: pick(['hybrid', 'ancs', 'hybrid', 'app', undefined]), dev: chance(0.8) ? { addr: pick(DEV), name: pick(NAMES) } : null, book: yes(), mic: pick(['', '', 'Desk mic']) } };
  has.settings = plain(has.settings);
  Object.defineProperty(process, 'platform', { value: has.windows ? 'win32' : 'linux' });
  env = { line: chance(0.75), noAudio: false, audio: plain(audioOf()), paired: [{ id: 'i1', os: 'ios', name: 'Ann’s iPhone' }] };
  has.bridge = env.line && yes();
  settings = { ancs: clean(has.settings) };
  const helper = new EventEmitter();
  helper.send = (c, a) => {
    say('helper', c, Object.keys(a).length ? plain(a) : '{}');
    if (c === 'ancsWrite' && a.uuid === A.UUID.controlPoint) { const b = Buffer.from(a.data, 'base64'); if (b[0] === 0) asked.push(b.readUInt32LE(1)); }
    if (/^map/.test(c)) maps.push([a.n, c]);
  };
  const server = new EventEmitter();
  server.send = (ctx, m) => say('send', ctx.deviceId, ctx.session, plain(m));
  let audio = null, bridge = null;
  said = [];
  calls = null;
  ancs = new Ancs({ helper, getSettings: () => settings, selfRetry: has.self, save: (d) => { say('save', plain(d)); settings.ancs.dev = d; },
    sinks: { notif: (n) => say('notif', plain(n)), call: () => calls && calls.ring() },
    onChange: () => { say('change'); if (calls) calls.apply(); if (ancs.app) ancs.app.tell(); } });
  if (has.book) {
    ancs.book = new AncsBook({ helper, name: () => ancs.name || (settings.ancs.dev && settings.ancs.dev.name) || 'iPhone', addr: () => (settings.ancs.dev && settings.ancs.dev.addr) || ancs.addr, allowed: () => settings.ancs.book === true, allow: (v) => { say('allow'); settings.ancs.book = v; }, onChange: () => ancs.onChange() });
    ancs.text = new AncsText({ helper, name: ancs.book.name, addr: ancs.book.addr, log: ancs.log, book: () => ancs.book.contacts });
  }
  const makeAudio = ({ device }) => {
    if (env.noAudio) return null;
    say('audio', 'made');
    const a = audio = new EventEmitter();
    for (const [k, get] of Object.entries({ view: () => env.audio.view, status: () => (env.audio.status), who: () => env.audio.who })) Object.defineProperty(a, k, { get });
    a.start = (n) => say('audio', 'start', n); a.stop = () => { say('audio', 'stop'); a.emit('change'); }; a.check = () => say('audio', 'check', device());
    for (const k of ['transfer', 'mute', ...(env.line ? ['answer', 'end', 'dial', 'release'] : [])]) a[k] = (...v) => say('audio', k, ...v);
    return a;
  };
  const makeBridge = (change) => (bridge = { state: 'off', why: '', change, start(o) { say('bridge', 'start', plain(o)); this.state = 'starting'; change(); }, mute(on) { say('bridge', 'mute', on); }, stop() { say('bridge', 'stop'); this.state = 'off'; } });
  calls = new AncsCalls({ ancs, on: () => settings.ancs.talk !== false, rings: () => settings.ancs.ring !== false, onChange: () => say('push'), picks: () => ({ mic: settings.ancs.mic || '', out: settings.ancs.out || '' }), canPick: has.canPick, makeAudio: has.audio ? makeAudio : null,
    bridge: has.bridge ? makeBridge : null, show: () => say('show', plain(calls.view)), close: () => say('close'), soundSettings: has.sound ? () => say('soundSettings') : null });
  ancs.app = new AncsApp({ ancs, server, paired: () => env.paired, mode: () => settings.ancs.mode });
  await step(['new', has], () => {});
  const ctxs = [];
  let session = 0;
  const event = (e) => { // the helper's word
    const l = plain(e); return step(['event', ...l], () => { helper.emit('event', ...plain(l)); }); };
  await step(['device', DEV[0]], () => ancs.setDevice(DEV[0]));
  if (chance(0.8)) await event(['ancs.ready', { name: 'Ann’s iPhone', addr: 'aabbccddeeff' }]);
  for (let k = 0; k < 130; k++) {
    const x = r();
    if (chance(0.06)) { // a text and its answer: what the iPhone's inbox and contacts say of who it was, in every way
      const who = pick([...NAMES, 'Ann', 'Ann', 'Bob Ünal']), text = pick(TEXTS.filter(Boolean)), from = pick(NUMBERS), at = date(1), key = `com.apple.MobileSMS\n${who.trim()}`;
      const notif = (t, d, group = chance(0.05)) => [data0(A.UUID.notificationSource, [0, 0, 4, 1, ...u32(9)]), data0(A.UUID.dataSource, [0, ...u32(9), ...tuple(0, 'com.apple.MobileSMS'), ...tuple(1, who), ...tuple(2, group ? 'Group' : ''), ...tuple(3, t), ...tuple(5, d)])];
      for (const e of notif(text, at)) await event(e);
      if (chance(0.1)) for (let n = pick([15, 16, 101]); n; n--) for (const e of notif(`${n}`, at)) await event(e);
      if (ctxs.length) { const c = pick(ctxs); await step(['ask', { do: 'log' }, { id: c.deviceId, session: c.session }], () => { server.emit('t:ancs.ask', { do: 'log' }, c); }); }
      if (chance(0.3)) for (const e of [...Array.from({ length: int(1, 2) }, card), `BEGIN:VCARD\r\nFN:${who}\r\nTEL:${from}\r\nEND:VCARD\r\n`].map((c) => ['pbap.data', { what: 'pb', text: c }]).concat([['pbap.done', { what: 'pb' }], ['pbap.failed', { what: 'cch' }]])) await event(e);
      const m = { do: 'reply', key, text: pick(TEXTS) };
      for (let go = 0; go < 2; go++) {
        const was = maps.length;
        await step(['act', m], async () => { const v = ancs.act(m); if (v.then) v.then((q) => { say('replied', plain(q)); const w = q.ok ? 'ok' : q.why.slice(0, 7); how[w] = (how[w] || 0) + 1; }); else say('replied', plain(v)); });
        if (maps.length === was || maps[maps.length - 1][1] !== 'mapList') { if (maps.length > was && chance(0.8)) await event(['map.sent', { n: maps[maps.length - 1][0] }]); continue; }
        if (chance(0.2)) { // someone writes while the iPhone looks
          for (const e of notif('one more', date(1), yes())) await event(e);
        }
        const long = text.replace(/ (its|near) .*/, '');
        const items = Array.from({ length: int(1, 3) }, () => ({ who: pick([who, who, who.toUpperCase(), ` ${who} `, '', '', 'Ann']), from: pick([from, from, from, pick(NUMBERS), ...(/^.876543210$/.test(from) ? ['9876543210', '8876543210'] : [])]), text: pick([text, text, text, ` ${text.replace(/ /g, '  ')}`, `${long}...`, `${long}…`, pick(TEXTS)]), at: pick([at, at, at, date(), zoned()]) }));
        await event(['map.list', { n: maps[maps.length - 1][0], items }]);
        if (chance(0.2)) for (const e of notif('one more', date(1), yes())) await event(e);
        if (maps[maps.length - 1][1] === 'mapSend' && chance(0.8)) await event(pick([['map.sent', { n: maps[maps.length - 1][0] }], ['map.sent', { n: maps[maps.length - 1][0] }], ['map.failed', { n: maps[maps.length - 1][0], why: 'away', maybe: true }]]));
        if (chance(0.4)) break;
      }
    } else if (chance(0.03)) { // out of range again and again, then paired anew
      const away = async (n) => { for (; n; n--) { await event(['ancs.closed', { why: 'away' }]); await step(['pass', pick([5000, 15000, 60000])], () => {}); } };
      await away(int(1, 4));
      await step(['bond', 'PC', true, false], () => { say(plain(ancs.bond('PC', { watch: true }))); });
      await event(['ancs.bond', { state: 'done', addr: pick(DEV.slice(0, 2)), name: 'Ann’s iPhone' }]);
      await away(int(1, 2));
      await event(['ancs.ready', { name: 'Ann’s iPhone', addr: 'aabbccddeeff' }]);
    } else if (chance(0.05)) { // a call from ringing to its end, then iOS's word of a missed one, and the iPhone's own list
      const who = pick(NAMES), at = date(1), number = pick(NUMBERS);
      const ring = (kind) => [data0(A.UUID.notificationSource, [0, 24, kind, 1, ...u32(5)]), data0(A.UUID.dataSource, [0, ...u32(5), ...tuple(0, pick(['com.apple.mobilephone', 'net.whatsapp.WhatsApp'])), ...tuple(1, who), ...tuple(5, at)])];
      const hands = async (status) => { env = { ...env, audio: { ...env.audio, view: { ...env.audio.view, state: 'ready' }, status, who: { name: pick(['', who]), number, out: chance(0.2) } } }; if (audio && calls.audio === audio) await step(['audio'], () => { audio.emit('change'); }); };
      if (chance(0.7)) for (const e of ring(1)) await event(e);
      if (yes()) await hands('incoming');
      if (yes()) { const m = { do: 'call', a: pick(['answer', 'end']) }; await step(['act', m], () => { ancs.act(m); }); }
      if (yes()) await event(data0(A.UUID.notificationSource, [2, 0, 1, 0, ...u32(5)]));
      if (yes()) await hands(pick(['talking', 'held']));
      if (chance(0.3) && (calls.audio || !calls.picked)) { const m = { do: 'audio', a: pick(['here', 'phone']) }; await step(['act', m], () => { ancs.act(m); }); }
      await step(['pass', pick([1000, 2000, 65500])], () => {});
      await hands(pick(['ended', '', 'lost']));
      await event(data0(A.UUID.notificationSource, [2, 0, 1, 0, ...u32(5)]));
      if (yes()) for (const e of ring(2)) await event(e);
      if (yes()) {
        await step(['act', { do: 'pull', force: true }], () => { ancs.act({ do: 'pull', force: true }); });
        const same = (n) => `BEGIN:VCARD\r\nN:${pick(['', who, 'Else'])}\r\nTEL:${pick([number, pick(NUMBERS)])}\r\nX-IRMC-CALL-DATETIME;RECEIVED:${n ? zoned() : at}\r\nEND:VCARD\r\n`;
        for (const e of [['pbap.data', { what: 'cch', text: same(0) + same(1) }], ['pbap.done', { what: 'cch' }], ['pbap.data', { what: 'pb', text: card() }], ['pbap.done', { what: 'pb' }]]) await event(e);
      }
      await step(['act', { do: 'log' }], () => { say(plain(ancs.act({ do: 'log' }))); });
    }
    if (x < 0.34) await event(said4());
    else if (x < 0.4) await event(linked());
    else if (x < 0.46) await event(pbap());
    else if (x < 0.5) await event(map());
    else if (x < 0.65) { const m = plain(actOf()); if (m && m.do === 'audio' && calls.call && calls.picked && !calls.audio) continue; /* today's throws there */ await step(['act', m], async () => { const v = ancs.act(m); if (v && v.then) v.then((q) => say('replied', plain(q))); else if (m && m.do === 'reply') say('replied', plain(v)); else if (v) say(plain(v)); }); }
    else if (x < 0.8) { env = { ...env, audio: plain(audioOf()) }; if (audio && calls.audio === audio) await step(['audio'], () => { audio.emit('change'); }); }
    else if (x < 0.83) { if (bridge) { const st = pick(['on', 'on', 'failed', 'starting']); await step(['bridge', st], () => { bridge.state = st; bridge.change(); }); } }
    else if (x < 0.89) await step(['pass', pick([10, 2000, 2500, 4000, 5000, 15000, 75000, 130000, 3700000])], () => {});
    else if (x < 0.92) { const p = plain(partial()); await step(['settings', p], () => { settings.ancs = merge(settings.ancs, p); ancs.applySettings(); calls.apply(); }); }
    else if (x < 0.925) { const a = plain(partial()), b = plain(partial()); await step(['merge', a, b], () => say(merge(a, b))); }
    else if (x < 0.935) { const d = pick([...DEV, '', 'x', '--']); await step(['device', d], () => ancs.setDevice(d)); }
    else if (x < 0.94) await step(['ready'], () => { helper.emit('ready'); });
    else if (x < 0.945) await step(['exit'], () => { helper.emit('exit'); });
    else if (x < 0.95) await step(['scan'], () => ancs.scan());
    else if (x < 0.96) { const n = pick(['My PC', 'é&ü=~*', "a'b(c)"]), w = yes(), t = yes(); await step(['bond', n, w, t], () => { say(plain(ancs.bond(n, { watch: w, tell: t ? (m) => say('tell', plain(m)) : undefined }))); }); }
    else if (x < 0.965) { const t = yes(); await step(['bondStop', t], () => ancs.bondStop(t ? (m) => say('tell', plain(m)) : undefined)); }
    else if (x < 0.97) { const v = pick([null, { now: null, on: false }, { now: { title: 'x' } }]), a = pick(['play', 'next']); await step(['media', v, a], () => { say(ancs.mediaButton(v, a), plain(ancs.phoneMedia(v))); }); }
    else if (x < 0.975) { const n = pick(NUMBERS); await step(['nameOf', n], () => { say(ancs.nameOf(n)); }); }
    else if (x < 0.98) env = { ...env, paired: pick([[], [{ id: 'i1', os: 'ios', name: 'Ann’s iPhone' }], [{ id: 'i1', os: 'ios', name: 'Ann’s iPhone' }, { id: 'i2', os: 'ios', name: 'Other' }, { id: 'a', os: 'android', name: 'Other' }], [{ id: 'i1', os: 'ios', name: 'Same' }, { id: 'i2', os: 'ios', name: 'Same' }]]), noAudio: chance(0.2) };
    else if (ctxs.length && x < 0.983) { const [c] = ctxs.splice(int(0, ctxs.length - 1), 1); await step(['closed', null, { id: c.deviceId, session: c.session }], () => { server.emit('closed', c); }); }
    else if (!ctxs.length || x < 0.988) { const c = { deviceId: pick(['i1', 'i1', 'i2']), session: ++session, os: pick(['ios', 'ios', 'ios', 'android']) }; if (c.os === 'ios') ctxs.push(c); await step(['client', null, { id: c.deviceId, session: c.session, os: c.os }], () => { server.emit('client', c); }); }
    else { const c = pick(ctxs), m = pick([{ do: 'log' }, { do: 'log' }, { do: 'seen', key: keyOf() }, { do: 'x' }]); await step(['ask', m, { id: c.deviceId, session: c.session }], () => { server.emit('t:ancs.ask', m, c); }); }
  }
  if (yes()) await step(['stop'], () => calls.stop());
}

(async () => {
  const log = console.log;
  console.log = (...a) => { if (/^FAIL/.test(String(a[0]))) log(...a); else if (/^\[ancs\] call:/.test(String(a[0]))) say('log', a[0]); };
  for (scene = 0; scene < Number(count); scene++) await play();
  log(`ancs: ${count} scenes the same, ${steps} steps, ${things} things done (seed ${seed}), answers: ${JSON.stringify(how)}`);
  over = true;
  child.stdin.end();
})().catch((e) => { process.stdout.write(`FAIL ancs: ${e.stack}\n`); process.exit(1); });
