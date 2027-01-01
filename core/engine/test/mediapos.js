// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const { spawnSync } = require('child_process');
const assert = require('assert');
const Module = require('module');
const [, , exe, count = 200, seed = 1] = process.argv;
let n = +seed, events, x;
const pick = (...a) => a[((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) >>> 6) % a.length];
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'child_process') return { execFile(cmd, argv, opt, done) { events.push([[cmd, ...argv], opt.timeout]); done(null, x.out); } };
  if (name === './web/pcmedia.js') return { PcMedia: { async ask(cmd) { events.push(cmd); return x; } } };
  if (name === './mpris.js') return { async now(re) { assert(re.test('chromium')); events.push('browser'); return x.asked ? x.playing : undefined; } };
  return load.call(this, name, ...args);
};
const f = require('../../../shared/mediapos.js');
async function run() {
  const cases = [], expected = [];
  const platform = process.platform;
  for (let i = 0; i < +count; i++) {
    const os = pick('linux', 'win', 'mac');
    const url = pick('https://', 'http://', 'https://m.', 'https://www.', '') +
      pick('youtube.com/watch', 'youtube.com/live/id', 'music.youtube.com/watch', 'youtube.com/shorts/id', 'youtu.be/id', 'vimeo.com/42', 'player.vimeo.com/video/42', 'dailymotion.com/video/8', 'twitch.tv/videos/99', 'example.org/한 글.MKV', 'example.org/2.mov', 'example.org/movie') +
      pick('', '?t=31s&t=10', '?v=~&time_continue=2&x=a%20b', '?start=8', '?t=9&z=%23') + pick('', '#t=9s', '#abc');
    x = { os, url, sec: pick(-1, 0, 2, 3, 6.25, 3700, null, '7'), app: pick('org.firefox', 'com.apple.Safari', 'com.google.Chrome', 'bad id', 'zen'),
      asked: pick(true, false), playing: { position: pick(null, 0, -1, 1.2, 90), duration: pick(0, 60) }, out: pick('0', '', '12.33', ' 7\r\n 81\n', '14s', '-3') };
    events = [];
    Object.defineProperty(process, 'platform', { value: { linux: 'linux', win: 'win32', mac: 'darwin' }[os] });
    expected.push([events, await f.position(x.app), f.isVideo(url), f.atTime(url, x.sec)]);
    cases.push(x);
  }
  Object.defineProperty(process, 'platform', { value: platform });
  Module._load = load;
  const r = spawnSync(exe, [], { input: cases.map(c => JSON.stringify(c)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 64 << 20 });
  assert.strictEqual(r.status, 0, r.stderr || String(r.error));
  const lines = r.stdout.trim().split('\n');
  assert.strictEqual(lines.length, cases.length);
  expected.forEach((v, i) => assert.deepStrictEqual(JSON.parse(lines[i]), v, JSON.stringify(cases[i])));
  console.log('Video handoff: ' + count + ' scenes the same, seed ' + seed);
}
run().catch(e => { console.error(e); process.exitCode = 1; });
