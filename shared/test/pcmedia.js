// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls › Pause what plays here on a Mac (shared/callpause.js over shared/web/pcmedia.js): any app in Now
// Playing is paused and played again, whether the stream runs or is started just for that. No perl, no
// osascript: child_process is a fake.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const child = require('child_process');

let player; // what macOS's Now Playing says
let mute = false; // the stream gives no answer
let osa = {}; // what Music and Spotify say
let procs = [], wrote = [];
child.spawn = () => {
  const p = new EventEmitter();
  p.alive = true;
  p.stdout = new EventEmitter();
  p.say = () => p.alive && p.stdout.emit('data', `${JSON.stringify(player)}\n`);
  p.stdin = new EventEmitter();
  p.stdin.write = (s) => {
    const cmd = s.trim();
    wrote.push(cmd);
    const to = player;
    // It takes a moment to get there, and a process killed before that never passes it on.
    real(() => { if (p.alive && to.title && (cmd === 'play' || cmd === 'pause')) { to.playing = cmd === 'play'; p.say(); } }, 5);
  };
  p.kill = () => { p.alive = false; setImmediate(() => p.emit('exit')); };
  procs.push(p);
  if (!mute) setImmediate(p.say);
  return p;
};
child.execFile = (file, args, o, done) => { setImmediate(done, null, JSON.stringify(osa)); };

// The waits (the resume, the stream's first line) at a hundredth of their length.
const real = setTimeout;
global.setTimeout = (fn, ms, ...a) => real(fn, ms / 100, ...a);
const sleep = (ms) => new Promise((r) => real(r, ms / 100));

const { PcMedia } = require('../web/pcmedia.js');
const { CallPause } = require('../callpause.js');

function setup({ streamOk = true, wanted = false, playing = true } = {}) {
  player = { title: 'A video', app: 'Firefox', playing };
  mute = false; osa = {}; procs = []; wrote = [];
  const keys = [];
  const media = new PcMedia({ key: (k) => keys.push(k), platform: 'darwin' });
  media.streamOk = streamOk;
  if (wanted) media.active(true);
  return { media, keys, cp: new CallPause({ media: () => media, on: () => true }) };
}
const running = () => procs.filter((p) => p.alive).length;
const ring = { state: 'ringing' };

const tests = {
  async 'the stream runs, a browser plays'() {
    const { media, keys, cp } = setup({ wanted: true });
    await sleep(50);
    await cp.onCall(ring);
    assert.deepStrictEqual(wrote, ['pause']);
    assert.strictEqual(media.state().title, 'A video', 'the stream’s state stays');
    await sleep(200);
    await cp.onCall(null);
    await sleep(5000);
    assert.deepStrictEqual([wrote, keys, running()], [['pause', 'play'], [], 1]);
  },
  async 'the stream is off: started for the pause and for the play'() {
    const { keys, cp } = setup();
    await cp.onCall(ring);
    await sleep(5000);
    assert.deepStrictEqual([wrote, running()], [['pause'], 0]);
    await sleep(60000);
    await cp.onCall(null);
    await sleep(5000);
    assert.deepStrictEqual([wrote, keys, running(), player.playing], [['pause', 'play'], [], 0, true]);
  },
  async 'a short call, the stream off'() {
    const { cp } = setup();
    await cp.onCall(ring);
    await sleep(100);
    await cp.onCall(null);
    await sleep(8000);
    assert.deepStrictEqual([wrote, running()], [['pause', 'play'], 0]);
  },
  async 'paused by you, or nothing in Now Playing: nothing sent'() {
    for (const now of [{ title: 'A video', playing: false }, {}]) {
      const { keys, cp } = setup();
      player = now;
      await cp.onCall(ring);
      await cp.onCall(null);
      await sleep(5000);
      assert.deepStrictEqual([wrote, keys, running()], [[], [], 0]);
    }
  },
  async 'gone from Now Playing during the call: nothing is started'() {
    const { keys, cp } = setup();
    await cp.onCall(ring);
    await sleep(5000);
    player = {};
    await cp.onCall(null);
    await sleep(5000);
    assert.deepStrictEqual([wrote, keys, running()], [['pause'], [], 0]);
  },
  async 'no answer in time'() {
    const { keys, cp } = setup();
    mute = true;
    await cp.onCall(ring);
    await cp.onCall(null);
    await sleep(5000);
    assert.deepStrictEqual([wrote, keys, running()], [[], [], 0]);
  },
  async 'no answer in time, Music plays: the media key both ways'() {
    const { keys, cp } = setup();
    mute = true;
    osa = { title: 'A song', app: 'Music', playing: true };
    await cp.onCall(ring);
    await sleep(100);
    assert.deepStrictEqual(keys, ['MediaPlayPause']);
    osa.playing = false;
    await sleep(8000);
    await cp.onCall(null);
    await sleep(8000);
    assert.deepStrictEqual([wrote, keys, running()], [[], ['MediaPlayPause', 'MediaPlayPause'], 0]);
  },
  async 'no answer in time, a short call: one press to pause, one to play'() {
    const { keys, cp } = setup();
    mute = true;
    osa = { title: 'A song', app: 'Music', playing: true };
    await cp.onCall(ring);
    osa.playing = false;
    await cp.onCall(null);
    await sleep(8000);
    assert.deepStrictEqual([wrote, keys, running()], [[], ['MediaPlayPause', 'MediaPlayPause'], 0]);
  },
  async 'the stream ends without a word: AppleScript'() {
    const { media, keys, cp } = setup();
    mute = true;
    osa = { title: 'A song', app: 'Music', playing: true };
    const asked = cp.onCall(ring);
    procs[0].kill();
    await asked;
    assert.deepStrictEqual([media.streamOk, keys, running()], [false, ['MediaPlayPause'], 0]);
  },
  async 'the call ends during the read'() {
    const { cp } = setup();
    const asked = cp.onCall(ring);
    await cp.onCall(null);
    await asked;
    await sleep(5000);
    assert.deepStrictEqual([wrote, running()], [[], 0]);
  },
  async 'asked and no longer asked while it reads'() {
    let t = setup();
    let asked = t.cp.onCall(ring);
    t.media.active(true);
    await asked;
    await sleep(5000);
    assert.deepStrictEqual([wrote, procs.length, running()], [['pause'], 1, 1], 'one process, kept');
    t = setup({ wanted: true });
    mute = true;
    player.playing = true;
    asked = t.cp.onCall(ring);
    t.media.active(false);
    procs[0].say();
    await asked;
    await sleep(5000);
    assert.deepStrictEqual([wrote, running()], [['pause'], 0], 'the read is not cut off, then it stops');
  },
  async 'without the dylib: Music and Spotify, the media key'() {
    const { keys, cp } = setup({ streamOk: false });
    osa = { title: 'A song', app: 'Spotify', playing: true };
    await cp.onCall(ring);
    osa.playing = false;
    await sleep(1000);
    await cp.onCall(null);
    await sleep(5000);
    assert.deepStrictEqual([procs.length, keys], [0, ['MediaPlayPause', 'MediaPlayPause']]);
  },
  async 'windows: helper error keeps the current track'() {
    const media = new PcMedia({ key() {}, platform: 'win32' });
    let changes = 0;
    media.on('change', () => { changes += 1; });
    try {
      PcMedia.useHelper(() => Promise.resolve({ playing: { app: 'Spotify', title: 'Track', artist: 'Artist', album: 'Album', state: 'playing' } }));
      await media.poll();
      assert.deepStrictEqual([media.state().title, media.state().playing, changes], ['Track', true, 1]);

      PcMedia.useHelper(() => Promise.reject(new Error('timeout')));
      await media.poll();
      assert.deepStrictEqual([media.state().title, media.state().playing, changes], ['Track', true, 1], 'rejected poll must not clear state');

      PcMedia.useHelper(() => Promise.resolve({ playing: null }));
      await media.poll();
      assert.deepStrictEqual([media.state(), changes], [{}, 2], 'empty response clears state');
    } finally {
      PcMedia.useHelper(null);
    }
  },
};

(async () => {
  let failed = 0;
  for (const [name, test] of Object.entries(tests)) {
    try { await test(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}: ${e.message.replace(/\s+/g, ' ').slice(0, 200)}`); }
  }
  if (failed) process.exit(1);
  console.log('pcmedia ok');
})();
