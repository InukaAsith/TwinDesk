// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test, mock } = require('node:test');
const childProcess = require('node:child_process');
const mprisPath = require.resolve('../mpris.js');
const { list } = require(mprisPath)._parse;

test('MPRIS string arrays retain ordinary, annotated and empty values', () => {
  assert.deepEqual(list("{'xesam:artist': <['Artist', 'Guest']>}", 'xesam:artist'), ['Artist', 'Guest']);
  assert.deepEqual(list("{'xesam:artist': <@as ['Artist']>}", 'xesam:artist'), ['Artist']);
  assert.deepEqual(list("{'xesam:artist': <@as []>}", 'xesam:artist'), []);
  assert.deepEqual(list("{'xesam:title': <'Song'>}", 'xesam:artist'), []);
});

test('MPRIS artist brackets remain inside their quoted string', () => {
  for (const [value, expected] of [
    ["['[Alexandros]']", ['[Alexandros]']],
    ["['First', 'Band [Live]', 'Third']", ['First', 'Band [Live]', 'Third']],
    ['["Band ] name", "Guest"]', ['Band ] name', 'Guest']],
    [String.raw`['Artist\'s [band]', '音楽 [ライブ]']`, ["Artist's [band]", '音楽 [ライブ]']],
  ]) {
    assert.deepEqual(list(`{'xesam:artist': <${value}>}`, 'xesam:artist'), expected);
  }
});

test('now-playing metadata keeps all artists from the actual MPRIS reader', async () => {
  const cached = require.cache[mprisPath];
  const exec = mock.method(childProcess, 'execFile', (command, args, _options, done) => {
    assert.equal(command, 'gdbus');
    if (args.includes('org.freedesktop.DBus.ListNames')) {
      done(null, "(['org.mpris.MediaPlayer2.fixture'],)");
    } else {
      assert.ok(args.includes('org.freedesktop.DBus.Properties.GetAll'));
      done(null, "({'PlaybackStatus': <'Playing'>, 'Metadata': <{'xesam:title': <'Song'>, 'xesam:artist': <['Band [Live]', 'Guest']>}>, 'Position': <int64 3000000>},)");
    }
  });
  delete require.cache[mprisPath];
  try {
    const value = await require(mprisPath).now();
    assert.equal(value.artist, 'Band [Live], Guest');
    assert.equal(value.title, 'Song');
    assert.equal(value.position, 3);
    assert.equal(value.playing, true);
  } finally {
    exec.mock.restore();
    require.cache[mprisPath] = cached;
  }
});
