// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What Linux's media players say (shared/mpris.js, a made-up gdbus), and a video's link with its time
// (shared/mediapos.js). Run with: node shared/test/media-parts.js
'use strict';

const assert = require('assert');
const cp = require('child_process');

let artist = '';
cp.execFile = (cmd, args, opts, done) => {
  const m = args.join(' ');
  if (m.includes('ListNames')) return done(null, "(['org.mpris.MediaPlayer2.vlc'],)");
  return done(null, `({'PlaybackStatus': <'Playing'>, 'Metadata': <{'xesam:title': <'Song'>, 'xesam:artist': <${artist}>, 'xesam:album': <'Al'>}>, 'Position': <int64 5000000>},)`);
};
const mpris = require('../mpris.js');
const { atTime } = require('../mediapos.js');

(async () => {
  // A bracket in an artist's name (#593).
  for (const [text, want] of [["['[Alexandros]']", '[Alexandros]'], ["['First', 'Band [Live]', 'Third']", 'First, Band [Live], Third'], ["['Plain']", 'Plain'], ['["It\'s [x]"]', "It's [x]"], ['@as []', '']]) {
    artist = text;
    const n = await mpris.now();
    assert.strictEqual(n.artist, want);
    assert.strictEqual(n.album, 'Al');
  }

  // A video in its first seconds opens from the start, not at the time its link had (#594).
  for (const s of [0, 1, 2]) {
    assert.strictEqual(atTime('https://www.youtube.com/watch?v=video&t=120s', s), 'https://www.youtube.com/watch?v=video');
    assert.strictEqual(atTime('https://vimeo.com/123#t=120s', s), 'https://vimeo.com/123');
    assert.strictEqual(atTime('https://example.com/a.mp4?t=key#t=120', s), 'https://example.com/a.mp4?t=key');
    assert.strictEqual(atTime('https://www.youtube.com/watch?v=video', s), 'https://www.youtube.com/watch?v=video');
    assert.strictEqual(atTime('https://example.com/page?t=5', s), 'https://example.com/page?t=5');
  }
  assert.strictEqual(atTime('https://youtu.be/video?t=120', 30), 'https://youtu.be/video?t=30s');
  assert.strictEqual(atTime('https://youtu.be/video?t=120', null), 'https://youtu.be/video?t=120'); // not known
  console.log('media-parts: ok');
})().catch((e) => { console.error(e); process.exit(1); });
