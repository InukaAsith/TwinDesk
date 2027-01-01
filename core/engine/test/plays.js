// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plays.cpp against shared/{pcnow,nowplaying,ownmedia,callpause}.js, and wakes.cpp against linux|windows/wake.js and
// shared/{sleepwake,keepawake,autophone}.js, linux/mesh/sleepwake.js.
// node plays.js <program> [scripts] [seed]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events'), cp = require('child_process'), assert = require('assert');
const count = Number(process.argv[3]) || 600, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, pick, w, say, quiet } = T;
const ROOT = path.join(__dirname, '../../..'), yes = (p = 0.5) => r() < p, may = (v, p = 0.5) => (r() < p ? v : undefined), J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
process.on('unhandledRejection', (e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
const lines = [], want = [], seen = {};
let x = null;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plays-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const load = (file, stand = {}) => { const back = T.stand(stand); const f = path.join(ROOT, file); delete require.cache[require.resolve(f)]; try { return require(f); } finally { back(); } };
const { NowPlaying } = require(ROOT + '/shared/nowplaying.js'), { CallPause } = require(ROOT + '/shared/callpause.js'), { keepAwake } = require(ROOT + '/shared/keepawake.js'), Auto = require(ROOT + '/shared/autophone.js');
class Media extends EventEmitter {
  active(on) { say('active', on); } state() { return x.facts.state; } art() { return x.facts.art; } do(a) { say('do', a); }
  static ask(cmd, a = {}) { return T.ask(cmd, a); }
}
const { PcNow } = load('shared/pcnow.js', { './web/pcmedia.js': { PcMedia: Media } });
const { ownMedia } = require(ROOT + '/shared/ownmedia.js');
const Wakes = {
  linux: load('linux/wake.js', { dgram: { createSocket: () => { const l = []; return { on() {}, bind(fn) { fn(); say('cast', l.splice(0)); }, setBroadcast() {}, send(b, port, host) { l.push([b.toString('hex'), host, port]); }, close() {} }; } }, './discovery': { interfaces: () => x.facts.broadcasts.map((b) => ({ broadcast: b })) }, os: { ...os, networkInterfaces: () => ({ a: x.facts.macs.map((mac) => ({ family: 'IPv4', internal: false, mac })) }) } }),
  windows: load('windows/wake.js', { dgram: { createSocket: () => { const l = []; return { on() {}, bind(fn) { fn(); say('cast', l.splice(0)); }, setBroadcast() {}, send(b, port, host) { l.push([b.toString('hex'), host, port]); }, close() {} }; } }, './discovery': { interfaces: () => x.facts.broadcasts.map((b) => ({ broadcast: b })) }, os: { ...os, networkInterfaces: () => ({ a: x.facts.macs.map((mac) => ({ family: 'IPv4', internal: false, mac })) }) },
    './ps': { script: () => T.ask('look').then((v) => JSON.stringify(v)), scriptElevated: (_n, a) => T.ask('turn', a.On) } }),
};
const sleepOne = require(ROOT + '/shared/sleepwake.js').sleepWake, sleepMany = require(ROOT + '/linux/mesh/sleepwake.js').sleepWake;
const real = console.log;
const link = () => { const s = new EventEmitter(); Object.defineProperty(s, 'current', { get: () => (x.facts.phone || x.facts.android ? { os: 'android', transport: x.facts.ble ? 'ble' : 'ip' } : null) }); s.sendToClient = (m) => { say('send', m); return true; }; return s; };

const MAKE = {
  pc() { x.server = link(); x.pc = new PcNow({ server: x.server, key() {} }); },
  phone() { x.server = link(); x.phone = new NowPlaying({ server: x.server, cfg: () => ({ phoneMedia: x.facts.on }) }); x.phone.on('change', () => say('change')); },
  own() { x.own = ownMedia({ platform: x.facts.os === 'win' ? 'win32' : 'linux', media: Media, mpris: { now: () => T.ask('now'), seek: async (s) => say('seek', s), act: async (a) => say('act', a) } }); },
  pause() { x.cp = new CallPause({ on: () => x.facts.on, media: () => ({ poll: () => T.ask('poll'), state: () => ({ playing: x.facts.playing }), do: (a) => say('do', a) }) }); },
  wake() {
    x.settings = { wake: { peers: J(x.facts.peers) } };
    const l = x.link = new EventEmitter(); l.snapshot = () => ({ session: x.who }); l.send = (m) => say('send', m);
    x.wake = new Wakes.windows({ link: l, settings: x.settings, save: () => say('save', x.settings.wake.peers), onChange: () => say('change'), address: () => x.facts.address });
  },
  sleep() {
    const pm = x.pm = new EventEmitter(), several = x.facts.several, clients = { has: (id) => x.facts.here.includes(id) };
    const server = { sleep(on) { say('sleep', on); return on ? (several ? x.facts.guests : x.facts.guests[0] || '') : ''; }, get current() { return x.facts.here.length ? { ws: { readyState: 1, OPEN: 1 } } : null; }, ...(several ? { clients } : {}) };
    (several ? sleepMany : sleepOne)({ powerMonitor: pm, server: () => server, discovery: () => ({ get: (id) => (x.facts.seen[id] ? { address: x.facts.seen[id] } : null), invite: (a) => say('invite', a) }) });
  },
  keep() { let n = 0; x.keep = keepAwake(() => x.facts.want, { start: () => { say('hold', true); return n++; }, stop: () => say('hold', false) }); },
  near() { x.pm = new EventEmitter(); x.ch = new EventEmitter(); x.near = Auto.autoPhone({ on: () => x.facts.on, nearby: () => x.facts.nearby, idle: () => x.facts.idle, invite: (a) => say('invite', a), changes: [x.ch], powerMonitor: x.pm, now: Date.now, setTimer: setTimeout }); },
};
const DO = {
  new(v) { T.fresh(); x = { facts: J(v) }; MAKE[v.what](); },
  facts(v) { Object.assign(x.facts, J(v)); }, tick: (ms) => T.tick(ms), answer(k, why, v) { T.answer(k, why, J(v)); },
  message(m) { x.server.emit('t:' + m.t, m, x.server.current); }, changed() { x.pc.media.emit('change'); }, closed() { x.server.emit('closed', { os: 'android' }); },
  apply() { x.phone.apply(); }, control(a, p) { x.phone.control(a, p === null ? undefined : p); }, ask(o) { x.own(o).then((v) => say('own', v)); }, call(c) { x.cp.onCall(c); },
  learn(v) { x.who = { id: v.id, name: v.name, os: v.os }; x.link.emit('wol.info', v.m); }, info() { x.link.emit('welcome'); }, wake(id) { say('woke', x.wake.wake(id)); }, set(on) { x.wake.set(on); },
  check() { if (x.near) x.near.check(); else x.wake.check(); }, suspend() { x.pm.emit('suspend'); }, resume() { x.pm.emit('resume'); }, update() { x.keep.update(); }, end() { x.keep.stop(); }, kick() { x.kick(); },
};
async function ask(op, ...a) {
  w.log = [];
  await DO[op](...J(a));
  await quiet();
  lines.push(JSON.stringify([op, ...a.map((v) => (v === undefined ? null : v))]));
  want.push(J([w.log, x.phone ? x.phone.view : x.wake ? x.wake.view() : null]));
  for (const l of w.log) seen[l[0]] = (seen[l[0]] || 0) + 1;
}
// a phone's or a player's odd words
const word = () => pick(['Song', 'Größe 漢字', '', 'x'.repeat(250), '😀'.repeat(150), 5, null, undefined]), number = () => pick([0, 1, 12.5, -4, '7', null, undefined, 1e9, 'x']);
const answers = async (make) => { for (const [k, a] of [...w.asked]) if (yes(0.7)) await ask('answer', k, yes(0.15) ? pick(['no', 'it was Cancelled']) : '', make(a)); };
const PLAY = {
  async pc() {
    const state = () => pick([{}, { title: 'A', artist: 'B', album: '', playing: yes(), app: 'mpv' }, { title: 'C', artist: '', album: 'D', playing: true, app: 'VLC' }]);
    await ask('new', { what: 'pc', phone: true, ble: yes(0.2), state: state(), art: pick(['', 'data:image/a']) });
    for (let k = 0; k < 14; k++) {
      const d = int(0, 6);
      if (d < 2) await ask('facts', { state: state(), art: pick(['', 'data:image/a', 'data:image/b']), phone: yes(0.9) });
      else if (d === 2) await ask('message', { t: 'pc.media.want', on: pick([true, true, false, 1, null]) });
      else if (d === 3) await ask('message', { t: 'pc.media.ctl', a: pick(['prev', 'play', 'pause', 'next', 'toggle', 'previous', 'stop', 3, null]) });
      else if (d === 4 && yes(0.3)) await ask('closed');
      else await ask('changed');
    }
  },
  async phone() {
    await ask('new', { what: 'phone', on: true, android: true });
    for (let k = 0; k < 14; k++) {
      const d = int(0, 7);
      if (d === 0) await ask('facts', { on: pick([true, false, undefined]), android: yes(0.9) }), await ask('apply');
      else if (d < 4) await ask('message', { t: 'phone.media', app: pick(['com.spotify', 'com.twindesk.app', 4]), appName: word(), title: word(), artist: word(), album: word(), playing: pick([true, true, false, 1]), duration: number(), position: number(), at: number(), speed: number(), next: yes(), prev: pick([true, 1]), seek: yes(), art: pick([undefined, undefined, 'data:image/x', 'http://x', '']), none: may(true, 0.2), why: pick(['listener', '', 7]) });
      else if (d === 4) await ask('control', pick(['play', 'pause', 'toggle', 'next', 'prev', 'seek', 'x', '']), number());
      else if (d === 5) await ask('tick', pick([1000, 100000, 299999, 300001]));
      else if (yes(0.2)) await ask('closed');
      else await ask('apply');
    }
  },
  async own() {
    const win = yes(), player = () => pick([null, { title: word(), app: pick(['mpv', 'TwinDesk', 'twindesk-x', undefined, '']), artist: word(), state: pick(['playing', 'paused']), playing: win ? undefined : yes(), position: number(), duration: number(), seek: pick([undefined, false, true]), artUrl: '' }]);
    let last = '';
    await ask('new', { what: 'own', os: win ? 'win' : 'linux' });
    for (let k = 0; k < 8; k++) {
      await ask('ask', yes(0.6) ? pick([null, { have: '' }, { have: last }]) : { a: pick(['play', 'prev', 'next', 'toggle', 'pause', 'seek', 'seek', 'x']), pos: number() });
      for (let j = 0; j < 3; j++) await answers((a) => (win ? (a.args.art ? { playing: { art: pick(['data:image/z', undefined]) } } : { playing: player() }) : player()));
      for (const l of w.log) if (l[0] === 'own' && l[1]) last = l[1].key;
      if (yes(0.2)) await ask('tick', 500);
    }
  },
  async pause() {
    await ask('new', { what: 'pause', on: yes(0.9), playing: yes(0.8) });
    for (let k = 0; k < 12; k++) {
      const d = int(0, 5);
      if (d < 3) await ask('call', pick([null, { state: 'ringing' }, { state: 'offhook' }, { state: 'idle' }]));
      else if (d === 3) await ask('tick', pick([400, 1000, 2000]));
      else if (d === 4) await ask('facts', { on: yes(0.8), playing: yes(0.7) });
      for (const [n] of [...w.asked]) if (yes(0.7)) await ask('answer', n, '', null);
    }
  },
  async wake() {
    const mac = () => pick(['aa:bb:cc:dd:ee:01', 'AA:BB:CC:DD:EE:02', 'nope', '00:11:22:33:44:55', 'aa:bb:cc:dd:ee:0g', 5]), id = () => pick(['one', 'two', 'three', '']);
    await ask('new', { what: 'wake', peers: pick([{}, { one: { name: 'One', os: 'mac', macs: ['aa:bb:cc:dd:ee:ff'], address: '10.0.0.4', at: 5 } }]), macs: pick([[], ['aa:00:00:00:00:01', 'aa:00:00:00:00:02']]), address: pick(['', '10.0.0.2']), broadcasts: pick([[], ['10.0.0.255'], ['10.0.0.255', '192.168.1.255']]) });
    for (let k = 0; k < 14; k++) {
      const d = int(0, 6);
      if (d < 2) await ask('learn', { id: id(), name: pick(['One', 'x'.repeat(300), '']), os: pick(['mac', 'windows']), m: { macs: pick([undefined, 'x', T.many(int(0, 10), mac)]), address: pick(['10.0.0.9', '1.2.3', 'x', undefined, '1234.1.1.1', 4]) } });
      else if (d === 2) await ask('wake', id());
      else if (d === 3) await ask('tick', pick([1000, 19999, 21000]));
      else if (d === 4) await ask('set', yes());
      else if (d === 5) await ask('info');
      else await ask('check');
      await answers((a) => (a.what === 'look' ? pick([[], [{ name: 'Ethernet', armed: yes(), magic: pick(['', 'Enabled', 'Disabled', null]) }], T.many(3, (n) => ({ name: 'e' + n, armed: yes(), magic: 'Enabled' }))]) : null));
    }
  },
  async sleep() {
    const several = yes(), l = (p) => ['a', 'b', 'c'].filter(() => yes(p)), at = () => pick(['10.0.0.7', '10.0.0.8', 'ble:x', undefined]);
    await ask('new', { what: 'sleep', several, guests: l(0.6).slice(0, several ? 3 : 1), here: [], seen: { a: at(), b: at() } });
    for (let k = 0; k < 12; k++) {
      const d = int(0, 5);
      if (d === 0) await ask('suspend');
      else if (d === 1) await ask('resume');
      else if (d < 4) await ask('tick', pick([2000, 5000, 61000, 700]));
      else await ask('facts', { guests: l(0.5).slice(0, several ? 3 : 1), here: l(0.2), seen: { a: at(), b: at(), c: at() } });
    }
  },
  async keep() {
    await ask('new', { what: 'keep', want: yes() });
    for (let k = 0; k < 8; k++) { await ask('facts', { want: yes() }); await ask(...pick([['update'], ['tick', 4000], ['tick', 1000]])); }
    await ask('end');
  },
  async near() {
    const l = () => ['p', 'q', 'r'].filter(() => yes(0.6)).map((id) => ({ id, name: 'Phone ' + id, address: pick(['10.0.0.' + id.charCodeAt(0), '10.0.0.3', 'ble:1', 'blp:1', undefined]), connected: may(true, 0.15), usb: may(true, 0.1), free: pick([true, true, true, false, undefined]) }));
    await ask('new', { what: 'near', on: yes(0.9), idle: yes(0.9), nearby: l() });
    for (let k = 0; k < 14; k++) {
      const d = int(0, 6);
      if (d < 3) await ask('facts', { nearby: l(), on: yes(0.9), idle: yes(0.85) }), await ask('check');
      else if (d < 5) await ask('tick', pick([1000, 3000, 7000, 301000]));
      else if (d === 5 && yes(0.4)) await ask('resume');
      else await ask('check');
    }
  },
};
(async () => {

  T.clock();
  console.log = (...a) => { if (x) say('log', a.join(' ')); };
  const kinds = Object.keys(PLAY);
  for (let k = 0; k < count; k++) await PLAY[kinds[k % kinds.length]]();
  console.log = real; x = null;
  // the log says "[sleep] going to sleep" of each its own way
  T.compare(path.resolve(process.argv[2]), lines, want);
  if (process.platform === 'linux') { // the adapters, off a made-up /sys
    const put = (n, f) => { for (const [k, v] of Object.entries(f)) { fs.mkdirSync(path.dirname(path.join(dir, n, k)), { recursive: true }); fs.writeFileSync(path.join(dir, n, k), v); } };
    put('eth0', { 'device/power/wakeup': 'enabled\n', operstate: 'up\n' }); put('wlan0', { 'device/x': '', operstate: 'up', 'wireless/x': '' }); put('lo', { operstate: 'up' }); put('eno1', { 'device/x': '', operstate: 'down' });
    const [a, s] = JSON.parse(cp.spawnSync(path.resolve(process.argv[2]), { input: JSON.stringify(['adapters', dir, false]) + '\n', encoding: 'utf8' }).stdout);
    assert.deepStrictEqual(a, [{ name: 'eth0', armed: true, magic: '' }]);
    assert.strictEqual(s, '(command -v ethtool >/dev/null && ethtool -s eth0 wol d); echo disabled > /sys/class/net/eth0/device/power/wakeup');
  }
  console.log(`plays and wakes: ${count} scripts, ${lines.length} lines the same (seed ${seed}); ${Object.entries(seen).map(([k, v]) => `${v} ${k}`).join(', ')}`);
})();
