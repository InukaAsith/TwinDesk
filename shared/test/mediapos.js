// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { atTime, isVideo } = require('../mediapos.js');

// Run the actual module with only its OS position probe replaced; no browser or D-Bus session.
function probe(platform, value) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'mediapos.js'), 'utf8'), {
    module, exports: module.exports, process: { platform }, URL,
    require(name) {
      if (name === 'child_process') return { execFile(_cmd, _args, _opts, done) { done(null, value); } };
      if (name === './mpris.js') return { now: async () => value };
      if (name === './web/pcmedia.js') return { PcMedia: { ask: async () => value } };
      throw new Error(`Unexpected position dependency: ${name}`);
    },
  });
  return module.exports;
}

test('video handoff never keeps an old URL timestamp, near the beginning too', () => {
  const cases = [
    ['https://www.youtube.com/watch?v=video&t=120s', 't', 'search'],
    ['https://vimeo.com/123#t=120s', 't', 'hash'],
    ['https://music.youtube.com/watch?v=video&t=120s', 't', 'search'],
    ['https://player.vimeo.com/video/123#t=120s', 't', 'hash'],
    ['https://www.twitch.tv/videos/123?t=0h2m0s', 't', 'search'],
    ['https://www.dailymotion.com/video/video?start=120', 'start', 'search'],
    ['https://example.test/movie.mp4#t=120', 't', 'hash'],
  ];
  for (const seconds of [0, 1, 2, 30]) {
    for (const [url, key, where] of cases) {
      const result = new URL(atTime(url, seconds));
      const value = where === 'hash' ? new URLSearchParams(result.hash.slice(1)).get(key) : result.searchParams.get(key);
      // In its first seconds the old time goes; later it's replaced.
      const expected = seconds < 3 ? null : result.hostname.includes('twitch') ? `0h0m${seconds}s`
        : result.hostname.includes('youtube') || result.hostname.includes('vimeo') ? `${seconds}s` : String(seconds);
      assert.equal(value, expected, `${url} at ${seconds}`);
    }
  }
});

test('unavailable media probes stay unknown while a real zero position stays zero', async () => {
  for (const value of ['', '   ', 'not a position']) {
    assert.equal(await probe('darwin', value).position('com.apple.Safari'), null);
  }
  assert.equal(await probe('darwin', '0').position('com.apple.Safari'), 0);
  assert.equal(await probe('darwin', '12.9').position('com.apple.Safari'), 12);
  assert.equal(await probe('win32', {}).position(), null);
  assert.equal(await probe('win32', { playing: { position: 0, duration: 0 } }).position(), null); // no time reported
  assert.equal(await probe('win32', { playing: { position: 0, duration: 60 } }).position(), 0);
  assert.equal(await probe('win32', { playing: { position: 12.9, duration: 0 } }).position(), 12);
  assert.equal(await probe('linux', null).position(), null);
  assert.equal(await probe('linux', { position: 0 }).position(), 0);
});

test('unknown positions and non-video links keep their original URL', () => {
  const url = 'https://www.youtube.com/watch?v=video&t=120s';
  assert.equal(atTime(url, null), url);
  assert.equal(atTime(url, undefined), url);
  assert.equal(atTime('https://example.test/document#part', 0), 'https://example.test/document#part');
  assert.equal(atTime('not a URL', 30), 'not a URL');
  assert.equal(isVideo('https://music.youtube.com/watch?v=video'), true);
  assert.equal(isVideo('https://player.vimeo.com/video/123'), true);
});
