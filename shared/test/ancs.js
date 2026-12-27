// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ancs.js: the Apple ANCS/AMS/Battery wire format parsed and built exactly to spec, with the
// awkward real-device cases (truncated values from a small MTU, UTF-8, missing terminators).
'use strict';
const assert = require('assert');
const A = require('../ancs.js');

// Little-endian 4-byte UID helper for building test input.
const uid4 = (u) => [u & 0xff, (u >>> 8) & 0xff, (u >>> 16) & 0xff, (u >>> 24) & 0xff];

// --- Notification Source ---
{
  // Added, Important, Social, count 1, uid 0x01020304.
  const ns = A.parseNotificationSource([0, A.FLAG.IMPORTANT, A.CATEGORY.SOCIAL, 1, 4, 3, 2, 1]);
  assert.strictEqual(ns.event, 'added');
  assert.strictEqual(ns.category, 'social');
  assert.strictEqual(ns.flags.important, true);
  assert.strictEqual(ns.flags.silent, false);
  assert.strictEqual(ns.categoryCount, 1);
  assert.strictEqual(ns.uid, 0x01020304);

  // Incoming call, Removed, with positive+negative actions.
  const call = A.parseNotificationSource([2, A.FLAG.POSITIVE_ACTION | A.FLAG.NEGATIVE_ACTION, A.CATEGORY.INCOMING_CALL, 0, ...uid4(9)]);
  assert.strictEqual(call.event, 'removed');
  assert.strictEqual(call.category, 'incomingCall');
  assert.strictEqual(call.flags.positiveAction, true);
  assert.strictEqual(call.flags.negativeAction, true);
  assert.strictEqual(call.uid, 9);

  // A high uid stays unsigned.
  assert.strictEqual(A.parseNotificationSource([0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff]).uid, 0xffffffff);

  // Too short → null.
  assert.strictEqual(A.parseNotificationSource([0, 0, 0]), null);
}

// --- Control Point builders ---
{
  // Default Get Notification Attributes: cmd 0, uid, appId(0), title(1)+len, subtitle(2)+len, message(3)+len, date(5).
  const cmd = A.buildGetNotificationAttributes(0x01020304, null, 512);
  assert.strictEqual(cmd[0], 0);
  assert.deepStrictEqual([...cmd.slice(1, 5)], uid4(0x01020304));
  // appId has no length; title/subtitle/message each carry a 2-byte length (512 = 0x0200).
  assert.deepStrictEqual([...cmd.slice(5)], [0, 1, 0x00, 0x02, 2, 0x00, 0x02, 3, 0x00, 0x02, 5]);

  // Only a title requested, with a custom cap.
  const t = A.buildGetNotificationAttributes(7, ['title'], 64);
  assert.deepStrictEqual([...t], [0, ...uid4(7), 1, 64, 0]);

  // maxLen is clamped to a u16.
  const big = A.buildGetNotificationAttributes(1, ['title'], 999999);
  assert.deepStrictEqual([...big.slice(-2)], [0xff, 0xff]);

  // Get App Attributes: cmd 1, "com.a" + null, displayName(0).
  const app = A.buildGetAppAttributes('com.a');
  assert.strictEqual(app[0], 1);
  assert.deepStrictEqual([...app], [1, 0x63, 0x6f, 0x6d, 0x2e, 0x61, 0, 0]);

  // Perform action: positive and negative.
  assert.deepStrictEqual([...A.buildPerformNotificationAction(5, 'positive')], [2, ...uid4(5), 0]);
  assert.deepStrictEqual([...A.buildPerformNotificationAction(5, 'negative')], [2, ...uid4(5), 1]);
}

// --- Data Source parsing ---
{
  // Build a notif-attributes reply: cmd 0, uid, then (id, len LE, bytes) tuples.
  const title = Buffer.from('Café ☕', 'utf8'); // multibyte, so length is in bytes not chars
  const appId = Buffer.from('com.apple.MobileSMS', 'utf8');
  const bytes = [0, ...uid4(42),
    A.ATTR.APP_ID, appId.length & 0xff, (appId.length >> 8) & 0xff, ...appId,
    A.ATTR.TITLE, title.length & 0xff, (title.length >> 8) & 0xff, ...title,
    A.ATTR.MESSAGE, 2, 0, 0x68, 0x69]; // "hi"
  const ds = A.parseDataSource(bytes);
  assert.strictEqual(ds.command, 'notif');
  assert.strictEqual(ds.uid, 42);
  assert.strictEqual(ds.attrs.appId, 'com.apple.MobileSMS');
  assert.strictEqual(ds.attrs.title, 'Café ☕');
  assert.strictEqual(ds.attrs.message, 'hi');

  // A tuple whose value is cut off by a small MTU: earlier attributes are kept, the cut one dropped.
  const cut = [0, ...uid4(1), A.ATTR.TITLE, 2, 0, 0x4f, 0x4b, A.ATTR.MESSAGE, 10, 0, 0x61, 0x62]; // message claims 10, only 2 present
  const dsCut = A.parseDataSource(cut);
  assert.strictEqual(dsCut.attrs.title, 'OK');
  assert.strictEqual(dsCut.attrs.message, undefined, 'the cut-off attribute is dropped, not guessed');

  // App attributes reply: cmd 1, appId + null, displayName tuple.
  const name = Buffer.from('Messages', 'utf8');
  const appReply = [1, ...Buffer.from('com.apple.MobileSMS', 'utf8'), 0, A.APP_ATTR.DISPLAY_NAME, name.length, 0, ...name];
  const dsApp = A.parseDataSource(appReply);
  assert.strictEqual(dsApp.command, 'app');
  assert.strictEqual(dsApp.appId, 'com.apple.MobileSMS');
  assert.strictEqual(dsApp.attrs.displayName, 'Messages');

  // Empty / unknown command → null.
  assert.strictEqual(A.parseDataSource([]), null);
  assert.strictEqual(A.parseDataSource([99, 0]), null);
}

// --- AMS ---
{
  // Subscribe to the track's title, artist, album, duration.
  const sub = A.buildAmsSubscribe(A.AMS_ENTITY.TRACK, [A.AMS_TRACK.ARTIST, A.AMS_TRACK.ALBUM, A.AMS_TRACK.TITLE, A.AMS_TRACK.DURATION]);
  assert.deepStrictEqual([...sub], [2, 0, 1, 2, 3]);

  // Track title update (entity 2, attr 2, flags 0).
  const up = A.parseAmsEntityUpdate([2, 2, 0, ...Buffer.from('Bohemian Rhapsody', 'utf8')]);
  assert.strictEqual(up.entity, 'track');
  assert.strictEqual(up.attr, 'title');
  assert.strictEqual(up.truncated, false);
  assert.strictEqual(up.value, 'Bohemian Rhapsody');

  // A truncated player name (flags bit0 set).
  const tr = A.parseAmsEntityUpdate([0, 0, A.AMS_FLAG.TRUNCATED, ...Buffer.from('Spotif', 'utf8')]);
  assert.strictEqual(tr.entity, 'player');
  assert.strictEqual(tr.attr, 'name');
  assert.strictEqual(tr.truncated, true);

  // PlaybackInfo "1,1.0,42.5" → playing, elapsed 42.5s.
  const info = A.parsePlaybackInfo('1,1.000000,42.500000');
  assert.strictEqual(info.playing, true);
  assert.strictEqual(info.state, 1);
  assert.strictEqual(info.elapsed, 42.5);
  const paused = A.parsePlaybackInfo('0,0.0,10.0');
  assert.strictEqual(paused.playing, false);
  assert.strictEqual(A.parsePlaybackInfo(''), null);

  // Remote command bytes.
  assert.deepStrictEqual([...A.buildAmsRemoteCommand('toggle_play_pause')], [A.AMS_CMD.TOGGLE_PLAY_PAUSE]);
  assert.deepStrictEqual([...A.buildAmsRemoteCommand(A.AMS_CMD.NEXT)], [3]);
  assert.strictEqual(A.buildAmsRemoteCommand('nope'), null);

  // Too short → null.
  assert.strictEqual(A.parseAmsEntityUpdate([0, 0]), null);
}

// --- Battery ---
{
  assert.strictEqual(A.parseBatteryLevel([87]), 87);
  assert.strictEqual(A.parseBatteryLevel([0]), 0);
  assert.strictEqual(A.parseBatteryLevel([100]), 100);
  assert.strictEqual(A.parseBatteryLevel([200]), null, 'out of range');
  assert.strictEqual(A.parseBatteryLevel([]), null);
}

// --- input shapes all accepted ---
{
  const arr = [0, 0, A.CATEGORY.EMAIL, 0, ...uid4(1)];
  assert.strictEqual(A.parseNotificationSource(Buffer.from(arr)).category, 'email');
  assert.strictEqual(A.parseNotificationSource(Uint8Array.from(arr)).category, 'email');
  assert.strictEqual(A.parseNotificationSource(Uint8Array.from(arr).buffer).category, 'email');
}

console.log('ancs protocol: ok');
