// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.computer, and the full-screen, ReZume and see-screen parts of the plugin API (3.4.2), with everything made up.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { PluginServices } = require('../plugin-services.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const settings = { audio: {}, hub: {}, rezume: { on: true } };

function made(system, extra = {}) {
  const did = [];
  const helper = Object.assign(new EventEmitter(), { asked: [], playing: null, send: (...a) => helper.asked.push(a), request: async (cmd, a) => { helper.asked.push([cmd, a]); return cmd === 'deckMedia' ? { playing: helper.playing } : {}; } });
  const net = { mesh: !!extra.mesh, ids: () => ['pc2', 'ph'], info: (id) => ({ name: id, os: id === 'ph' ? 'android' : 'windows' }), on() {}, onUp() {}, onDown() {}, send: () => true };
  const calls = {};
  for (const n of ['openMonitor', 'remoteScreen', 'setActivePeer', 'selectPeer', 'rezumeDo'].filter((x) => !(extra.without || []).includes(x))) calls[n] = (...a) => did.push([n, ...a]);
  let light = 0.4;
  const pad = []; // what the helper would watch
  const S = new PluginServices({
    system, net: () => net, log() {}, windows: () => ({}), electron: { powerMonitor: new EventEmitter(), nativeImage: {} },
    deckSys: {
      caps: () => ({ audio: true, mixer: system !== 'mac', bright: true, bt: false, windows: true }),
      audio: async () => ({ volume: 0.5, muted: false, micVolume: 1, outputs: [{ id: 'a', name: 'Speakers', on: true }], inputs: [] }),
      volume: async (v) => did.push(['volume', v]), setDefault: async (id, i) => did.push(['default', id, i]),
      mix: async () => [{ name: 'Player', level: 1, muted: false, id: 9 }], mixSet: async (o) => did.push(['mix', o]),
      keyLight: async () => (system === 'mac' ? { level: light } : { level: null }), setKeyLight: async (v) => { light = v; },
      wins: async () => ({ windows: [{ wid: 1, app: 'A', title: 't', x: 0, y: 0, w: 5, h: 6 }], minimized: [{ wid: 2, app: 'B' }], front: 1 }), winOp: async (...a) => did.push(['win', ...a]), frame: async (id, r) => did.push(['frame', id, r]), displays: () => [{ id: '1', x: 0, y: 0, w: 1000, h: 800 }, { id: '2', x: 1000, y: 0, w: 2000, h: 1000 }],
      apps: async () => [{ id: 'x', name: 'X', icon: 'data:,' }], state: async () => ({ dark: true }), perf: () => ({ cpu: 0.1, ram: 0.2 }),
    },
    deps: () => ({ settings, t: (s) => s, helper, padEdges: async (o) => { pad.push(o); return extra.pads || { pads: 1, denied: false }; }, actions: { ...calls }, state: () => extra.state || {}, files: extra.files }),
  });
  const h = { id: 'p', m: { name: 'P' }, safe: (fn, ...a) => fn(...a), onStop() {}, alive: () => true };
  return { S, helper, did, pad, trackpad: S.v2('trackpad', h), c: S.v2('computer', h), events: S.v2('events', h), control: S.v2('control', h) };
}

(async () => {
  // ---- loaded only when asked for ----
  const has = (f) => Object.keys(require.cache).some((k) => k.endsWith(path.join('shared', f)));
  assert.ok(!has('plugin-computer.js') && !has(path.join('web', 'pcmedia.js')) && !has('deck-sys.js') && !has('rezume.js'), 'nothing of it before a plugin asks');

  const { S, helper, did, c, events, control } = made('win');
  assert.deepStrictEqual(helper.asked, [], 'making it asks nothing');
  assert.deepStrictEqual(c.can(), { sound: true, mixer: true, media: true, brightness: true, keyboard: false, bluetooth: false, windows: true, apps: true, share: true });

  // ---- sound ----
  assert.deepStrictEqual(await c.sound.get(), { level: 0.5, muted: false, mic: { level: 1, muted: false }, outputs: [{ id: 'a', name: 'Speakers', on: true }], inputs: [] });
  await c.sound.set({ level: 2 });
  await c.sound.mic({ muted: true });
  await c.sound.output('a');
  assert.deepStrictEqual(did.splice(0), [['volume', { input: false, level: 1 }], ['volume', { input: true, mute: true }], ['default', 'a', false]]);
  await assert.rejects(c.sound.output('nope'));
  await assert.rejects(c.sound.set({}));
  await assert.rejects(c.sound.set({ level: 'loud' }));
  await c.mixer.set('Player', { level: 0.3 });
  assert.deepStrictEqual(did.splice(0), [['mix', { name: 'Player', level: 0.3 }]]);
  assert.deepStrictEqual(await made('mac').c.mixer.list(), []);

  // ---- what plays ----
  assert.strictEqual(await c.media.now(), null);
  helper.playing = { app: 'Spotify', title: 'Song', artist: 'Who', album: 'Rec', state: 'playing', position: 12.5, duration: 200, art: 'data:image/jpeg;base64,AA' };
  assert.deepStrictEqual(await c.media.now(), { app: 'Spotify', title: 'Song', artist: 'Who', album: 'Rec', playing: true, position: 12.5, duration: 200 });
  helper.asked.length = 0;
  assert.strictEqual((await c.media.now({ art: true })).art, 'data:image/jpeg;base64,AA');
  assert.deepStrictEqual(helper.asked, [['deckMedia', { art: true }]]);
  helper.playing = { app: 'X', title: 'Radio', state: 'paused', position: 0, duration: 0 };
  assert.deepStrictEqual(Object.values(await c.media.now()).slice(4), [false, null, null], 'an app that tells no time');
  helper.asked.length = 0;
  await c.media.act('prev');
  await c.media.act('seek', { pos: 30 });
  assert.deepStrictEqual(helper.asked, [['deckMediaCtl', { a: 'prev' }], ['deckMediaCtl', { a: 'seek', pos: 30 }]]);
  await assert.rejects(c.media.act('stop'));
  await assert.rejects(c.media.act('seek'));

  // ---- windows and apps ----
  assert.deepStrictEqual((await c.windows.list()).map((w) => [w.id, w.front, w.minimized]), [[1, true, false], [2, false, true]]);
  await c.windows.act(1, 'minimize');
  assert.deepStrictEqual(did.splice(0), [['win', 1, 'min']]);
  await c.windows.act(1, 'front');
  did.length = 0;
  await c.windows.snap(1, { x: 0.5, y: 0, width: 0.5, height: 1 });
  await c.windows.snap(1, { x: 0, y: 0, width: 0.5, height: 1 }, { next: true });
  await c.windows.snap(1, null, { next: true });
  assert.deepStrictEqual(did.filter((x) => x[0] === 'frame').map((x) => Object.values(x[2])), [[500, 0, 500, 800], [1000, 0, 1000, 1000], [1000, 0, 5, 6]]);
  await assert.rejects(c.windows.snap(1, { x: 0, y: 0, width: 2, height: 1 }));
  const board = await c.windows.board();
  assert.deepStrictEqual(board.apps.map((a) => [a.name, a.windows.map((w) => [w.id, w.minimized, w.display])]), [['A', [[1, false, '1']]], ['B', [[2, true, '']]]]);
  await c.windows.snap(1, { x: 0, y: 0, width: 1, height: 1 }, { display: '2' });
  assert.deepStrictEqual(Object.values(did.at(-1)[2]), [1000, 0, 2000, 1000]);
  await assert.rejects(c.windows.snap(9, null, { next: true }));
  await assert.rejects(c.windows.act(1, 'explode'));
  did.length = 0;
  assert.deepStrictEqual(await c.apps.list(), [{ id: 'x', name: 'X' }]);
  assert.deepStrictEqual(await c.state(), { dark: true, cpu: 0.1, memory: 0.2, temp: null });

  // ---- the system's Share ----
  helper.send = (cmd, a) => did.push([cmd, a.paths, a.title]);
  await c.share([__filename, 'relative.txt', path.join(__dirname, 'gone.txt')]);
  assert.deepStrictEqual(did.splice(0), [['share', [__filename], 'plugin-computer.js']]);
  await assert.rejects(c.share(['relative.txt']), /No files/);
  const onMac = made('mac');
  onMac.S.el.ShareMenu = class { constructor(o) { onMac.did.push(o.filePaths); } popup() { onMac.did.push('menu'); } };
  await onMac.c.share(__filename);
  assert.deepStrictEqual(onMac.did, [[__filename], 'menu']);
  assert.strictEqual(made('linux').c.can().share, false);
  await assert.rejects(made('linux').c.share(__filename));

  // ---- transfers: told as one starts and ends, not while it moves ----
  {
    const { Transfers } = require('../transfers.js');
    const tx = new Transfers({ shown: () => true }), t = made('win', { files: { tx } }), told = [];
    const stop = t.events.on('transfers', (x) => told.push(x.moving));
    tx.start('a', { dir: 'out', name: 'x', files: 1, bytes: 10 });
    tx.emit('change');
    tx.finish('a', 'done');
    tx.emit('change');
    stop();
    assert.deepStrictEqual([told, tx.listenerCount('change')], [[1, 0, 0].slice(0, told.length), 0]);
    assert.ok(told.length >= 2);
  }

  // ---- full screen: the helper asked only while someone listens ----
  helper.asked.length = 0;
  const got = [];
  const off = events.on('computer.fullscreen', (x) => got.push(x.on));
  helper.emit('event', 'sys', { who: 'fullscreen', on: false });
  helper.emit('event', 'sys', { who: 'fullscreen', on: true });
  helper.emit('event', 'sys', { who: 'front', on: false });
  helper.emit('ready');
  off();
  helper.emit('event', 'sys', { who: 'fullscreen', on: true });
  assert.deepStrictEqual(got, [true, false], 'a helper that started again says it afresh');
  assert.deepStrictEqual(helper.asked.map((x) => `${x[0]} ${x[1].who} ${x[1].on}`), ['sysWatch fullscreen true', 'sysWatch fullscreen true', 'sysWatch fullscreen false']);
  assert.ok(helper.listenerCount('event') === 0 && helper.listenerCount('ready') === 0);
  assert.strictEqual(events.why('computer.fullscreen'), '');
  const linux = made('linux');
  assert.ok(linux.events.why('computer.fullscreen'));
  linux.events.on('computer.fullscreen', () => {})();
  assert.deepStrictEqual(linux.helper.asked, []);

  // ---- a window being dragged: Windows' helper and the Mac's say it alike, and only while someone listens ----
  for (const sys of ['win', 'mac']) {
    const t = made(sys), seen = [];
    assert.strictEqual(t.events.why('computer.windowDrag'), '');
    const stop = t.events.on('computer.windowDrag', (x) => seen.push([x.at, x.id, x.x, x.y]));
    for (const at of ['start', 'move', 'end']) t.helper.emit('event', 'winDrag', { at, wid: 7, x: 10.4, y: 20 });
    stop();
    t.helper.emit('event', 'winDrag', { at: 'start', wid: 8, x: 0, y: 0 });
    assert.deepStrictEqual(seen, [['start', 7, 10, 20], ['move', 7, 10, 20], ['end', 7, 10, 20]]);
    assert.deepStrictEqual(t.helper.asked.map((x) => `${x[0]} ${x[1].on}`), ['deckDragWatch true', 'deckDragWatch false']);
    assert.strictEqual(t.helper.listenerCount('event'), 0);
  }
  assert.ok(made('linux').events.why('computer.windowDrag'));

  // ---- ReZume ----
  const { heard } = require('../rezume.js');
  const offers = [];
  const stop = events.on('rezume', (x) => offers.push(x.offer && x.offer.title));
  heard.emit('offer', { id: '1', kind: 'web', title: 'A page', url: 'https://example.com/', secret: 1 });
  heard.emit('offer', null);
  stop();
  assert.deepStrictEqual([offers, heard.listenerCount('offer')], [['A page', null], 0]);
  assert.strictEqual(control.rezume.offer(), null);
  const rz = made('win', { state: { rezume: { on: true, incoming: { id: '1', kind: 'doc', title: 'T', name: 'a.txt', appName: 'Notes', ways: ['copy'] } } } });
  assert.deepStrictEqual([rz.control.rezume.offer().app, rz.control.rezume.offer().ways], ['Notes', undefined]);
  rz.control.rezume.take();
  rz.control.rezume.dismiss();
  assert.deepStrictEqual(rz.did, [['rezumeDo', { a: 'take' }], ['rezumeDo', { a: 'dismiss' }]]);

  // ---- see screen ----
  control.screen('pc2');
  assert.deepStrictEqual(did.splice(0), [['openMonitor']]);
  assert.throws(() => control.screen('ph'));
  assert.throws(() => control.screen('nobody'));
  const mac = made('mac', { without: ['openMonitor'] });
  mac.control.screen('pc2');
  assert.deepStrictEqual(mac.did, [['remoteScreen', { share: true }]]);
  const mesh = made('win', { mesh: true, state: { peers: [{ id: 'pc2', name: 'pc2', os: 'windows', connected: true, selected: false }] } });
  mesh.control.screen('pc2');
  assert.deepStrictEqual(mesh.did, [['setActivePeer', 'pc2'], ['openMonitor']]);

  // ---- the Mac's stream: position()'s answer isn't a new song; an older one that never answers is null ----
  const { PcMedia } = require('../web/pcmedia.js');
  const pc = new PcMedia({ key() {}, platform: 'darwin' });
  assert.strictEqual(await pc.position(), null, 'not running');
  const wrote = [];
  pc.proc = { stdin: { write: (s) => wrote.push(s) } };
  const p = pc.position();
  const said = pc.asked;
  pc.asked = null;
  said({ position: 3, duration: 9 }); // as the stream does
  assert.deepStrictEqual(await p, { position: 3, duration: 9 });
  assert.strictEqual(await pc.position(), null, 'no answer in time');
  pc.seek(4);
  assert.deepStrictEqual(wrote, ['position\n', 'position\n', 'seek 4\n']);

  // ---- Windows' helper: the Deck's sound and Bluetooth commands are its own, not sysWatch's (3.4.0 broke them) ----
  const cs = fs.readFileSync(path.join(__dirname, '../../windows-helper/src/Program.cs'), 'utf8');
  const cases = cs.slice(cs.indexOf('case "sysWatch"'));
  assert.ok(cases.length > 100 && /\b(break|return);/.test(cases.slice(0, cases.indexOf('case "deckAudio"'))), 'sysWatch ends before the next case');

  // ---- Linux: length, cover and track ----
  const { _parse } = require('../mpris.js');
  const out = "({'Metadata': <{'mpris:trackid': <objectpath '/org/mpris/1'>, 'mpris:length': <int64 200000000>, 'mpris:artUrl': <'file:///tmp/a.png'>, 'xesam:title': <'S'>}>},)";
  assert.deepStrictEqual([_parse.num(out, 'mpris:length'), _parse.field(out, 'mpris:artUrl'), _parse.field(out, 'mpris:trackid')], [200000000, 'file:///tmp/a.png', '/org/mpris/1']);

  // ---- the light under the keys ----
  const keys = made('mac').c;
  assert.ok(keys.can().keyboard && !made('win').c.can().keyboard);
  await keys.keyboard.set(0.8);
  assert.deepStrictEqual(await keys.keyboard.get(), { level: 0.8 });
  assert.strictEqual(await made('linux').c.keyboard.get(), null, 'no keyboard light here');

  // ---- the trackpad's edges: watched only while someone listens ----
  const t = made('mac'), moves = [], tops = [];
  assert.deepStrictEqual(t.pad, []);
  const halt = t.trackpad.edges({ edges: ['right', 'nope', 'left'], size: 0.05 }, (e) => moves.push(e)), offTop = t.trackpad.edges({ edges: ['top'], size: 9 }, (e) => tops.push(e.at));
  assert.deepStrictEqual(t.pad.at(-1), { edges: ['left', 'right', 'top'], size: 0.2 });
  t.helper.emit('event', 'padEdge', { at: 'move', edge: 'left', by: 0.25, pos: 0.5, more: 1 });
  t.helper.emit('event', 'padEdge', { at: 'move', edge: 'bottom', by: 0.25, pos: 0.5 });
  t.helper.emit('event', 'padEdge', { at: 'end', edge: 'top', by: 0.1, pos: 0.5 });
  assert.deepStrictEqual([moves, tops], [[{ at: 'move', edge: 'left', by: 0.25, pos: 0.5 }], ['end']]);
  t.helper.emit('ready');
  assert.strictEqual(t.pad.length, 3, 'a helper that started again is asked again');
  halt(); halt(); offTop();
  assert.deepStrictEqual(t.pad.at(-1), { edges: [], size: 0 });
  assert.strictEqual(t.helper.listenerCount('event'), 0);
  assert.deepStrictEqual(await t.trackpad.info(), { here: true, why: '' });
  assert.match((await made('linux', { pads: { pads: 0, denied: true } }).trackpad.info()).why, /read the touchpad/);
  assert.throws(() => t.trackpad.edges({ edges: [] }, () => {}));

  await wait(5);
  S.stop();
  console.log('plugin-computer: ok');
})().catch((e) => { console.error(e); process.exit(1); });
