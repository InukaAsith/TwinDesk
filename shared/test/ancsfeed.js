// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ancsfeed.js: a notification, an incoming call, now-playing and battery driven end-to-end from
// the raw characteristic bytes, plus the opt-in gating (a signal that's off produces nothing and asks
// for nothing).
'use strict';
const assert = require('assert');
const A = require('../ancs.js');
const { AncsFeed } = require('../ancsfeed.js');

const uid4 = (u) => [u & 0xff, (u >>> 8) & 0xff, (u >>> 16) & 0xff, (u >>> 24) & 0xff];
const tuple = (id, str) => { const b = Buffer.from(str, 'utf8'); return [id, b.length & 0xff, (b.length >> 8) & 0xff, ...b]; };

function feed(want) {
  const writes = []; // { uuid, bytes:[...] }
  const events = []; // { kind, payload }
  const f = new AncsFeed({
    want,
    now: () => 1000,
    write: (uuid, bytes) => writes.push({ uuid, bytes: [...bytes] }),
    emit: (kind, payload) => events.push({ kind, payload }),
  });
  return { f, writes, events };
}

// --- a normal notification: NS added → control-point request → DS reply → notif emitted ---
{
  const { f, writes, events } = feed();
  f.onReady();
  f.onNotificationSource([A.EVENT.ADDED, 0, A.CATEGORY.SOCIAL, 1, ...uid4(7)]);
  // It asked for this notification's attributes on the control point.
  const req = writes.find((w) => w.uuid === A.UUID.controlPoint);
  assert.ok(req, 'a control-point request was written');
  assert.strictEqual(req.bytes[0], A.CP_CMD.GET_NOTIF_ATTRS);
  assert.deepStrictEqual(req.bytes.slice(1, 5), uid4(7));
  // Nothing emitted yet (we only have the uid, not the text).
  assert.strictEqual(events.length, 0);

  // The Data Source reply arrives with app id, title and message.
  const ds = [A.CP_CMD.GET_NOTIF_ATTRS, ...uid4(7),
    ...tuple(A.ATTR.APP_ID, 'com.burbn.instagram'),
    ...tuple(A.ATTR.TITLE, 'alice'),
    ...tuple(A.ATTR.MESSAGE, 'liked your photo')];
  f.onDataSource(ds);
  const n = events.find((e) => e.kind === 'notif');
  assert.ok(n, 'a notif was emitted');
  assert.strictEqual(n.payload.app, 'com.burbn.instagram');
  assert.strictEqual(n.payload.title, 'alice');
  assert.strictEqual(n.payload.body, 'liked your photo');
  assert.strictEqual(n.payload.id, 'ancs:7');
  // It also asked, once, for that app's display name.
  const appReqs = writes.filter((w) => w.uuid === A.UUID.controlPoint && w.bytes[0] === A.CP_CMD.GET_APP_ATTRS);
  assert.strictEqual(appReqs.length, 1, 'asked for the app name once');

  // The app-name reply is cached and labels the next notification (no second app request).
  f.onDataSource([A.CP_CMD.GET_APP_ATTRS, ...Buffer.from('com.burbn.instagram', 'utf8'), 0, ...tuple(A.APP_ATTR.DISPLAY_NAME, 'Instagram')]);
  f.onNotificationSource([A.EVENT.ADDED, 0, A.CATEGORY.SOCIAL, 1, ...uid4(8)]);
  f.onDataSource([A.CP_CMD.GET_NOTIF_ATTRS, ...uid4(8), ...tuple(A.ATTR.APP_ID, 'com.burbn.instagram'), ...tuple(A.ATTR.TITLE, 'bob')]);
  const n2 = events.filter((e) => e.kind === 'notif').pop();
  assert.strictEqual(n2.payload.appName, 'Instagram', 'app name cached and reused');
  assert.strictEqual(writes.filter((w) => w.bytes[0] === A.CP_CMD.GET_APP_ATTRS).length, 1, 'app name not re-requested');
}

// --- silent and pre-existing notifications make no toast ---
{
  const { f, writes, events } = feed();
  f.onReady();
  f.onNotificationSource([A.EVENT.ADDED, A.FLAG.SILENT, A.CATEGORY.OTHER, 1, ...uid4(1)]);
  f.onNotificationSource([A.EVENT.ADDED, A.FLAG.PRE_EXISTING, A.CATEGORY.OTHER, 1, ...uid4(2)]);
  assert.strictEqual(writes.filter((w) => w.uuid === A.UUID.controlPoint && w.bytes[0] === A.CP_CMD.GET_NOTIF_ATTRS).length, 0, 'no attribute requests for silent/pre-existing');
  assert.strictEqual(events.length, 0);
}

// --- an incoming call: ringing with the caller name, then idle when it's removed ---
{
  const { f, events } = feed();
  f.onReady();
  const flags = A.FLAG.POSITIVE_ACTION | A.FLAG.NEGATIVE_ACTION;
  f.onNotificationSource([A.EVENT.ADDED, flags, A.CATEGORY.INCOMING_CALL, 1, ...uid4(55)]);
  f.onDataSource([A.CP_CMD.GET_NOTIF_ATTRS, ...uid4(55), ...tuple(A.ATTR.TITLE, 'Mom')]);
  let call = events.filter((e) => e.kind === 'call').pop();
  assert.strictEqual(call.payload.state, 'ringing');
  assert.strictEqual(call.payload.name, 'Mom');
  assert.strictEqual(call.payload.dir, 'in');
  assert.deepStrictEqual(call.payload.can, ['answer', 'end']);

  // Pre-existing incoming call still rings (unlike normal notifications).
  const r2 = feed(); r2.f.onReady();
  r2.f.onNotificationSource([A.EVENT.ADDED, A.FLAG.PRE_EXISTING, A.CATEGORY.INCOMING_CALL, 1, ...uid4(5)]);
  assert.ok(r2.writes.some((w) => w.bytes[0] === A.CP_CMD.GET_NOTIF_ATTRS), 'pre-existing call still asks for the caller');

  // Removal → idle.
  f.onNotificationSource([A.EVENT.REMOVED, flags, A.CATEGORY.INCOMING_CALL, 1, ...uid4(55)]);
  call = events.filter((e) => e.kind === 'call').pop();
  assert.strictEqual(call.payload.state, 'idle');
}

// --- answering writes a positive action to the control point ---
{
  const { f, writes } = feed();
  f.onReady();
  f.callAction(55, 'answer');
  const act = writes.filter((w) => w.uuid === A.UUID.controlPoint).pop();
  assert.strictEqual(act.bytes[0], A.CP_CMD.PERFORM_ACTION);
  assert.strictEqual(act.bytes[5], A.ACTION.POSITIVE);
  f.callAction(55, 'end');
  assert.strictEqual(writes.pop().bytes[5], A.ACTION.NEGATIVE);
}

// --- now-playing: onReady subscribes; track + player updates coalesce into one media object ---
{
  const { f, writes, events } = feed();
  f.onReady();
  const subs = writes.filter((w) => w.uuid === A.UUID.amsEntityUpdate);
  assert.strictEqual(subs.length, 2, 'subscribed to Player and Track');
  assert.strictEqual(subs[0].bytes[0], A.AMS_ENTITY.PLAYER);
  assert.strictEqual(subs[1].bytes[0], A.AMS_ENTITY.TRACK);

  f.onAmsEntityUpdate([A.AMS_ENTITY.TRACK, A.AMS_TRACK.TITLE, 0, ...Buffer.from('Yesterday', 'utf8')]);
  f.onAmsEntityUpdate([A.AMS_ENTITY.TRACK, A.AMS_TRACK.ARTIST, 0, ...Buffer.from('The Beatles', 'utf8')]);
  f.onAmsEntityUpdate([A.AMS_ENTITY.TRACK, A.AMS_TRACK.DURATION, 0, ...Buffer.from('125.0', 'utf8')]);
  f.onAmsEntityUpdate([A.AMS_ENTITY.PLAYER, A.AMS_PLAYER.PLAYBACK_INFO, 0, ...Buffer.from('1,1.0,30.0', 'utf8')]);
  const m = events.filter((e) => e.kind === 'media').pop();
  assert.strictEqual(m.payload.title, 'Yesterday');
  assert.strictEqual(m.payload.artist, 'The Beatles');
  assert.strictEqual(m.payload.duration, 125);
  assert.strictEqual(m.payload.position, 30);
  assert.strictEqual(m.payload.playing, true);

  // A transport control writes a remote command.
  f.mediaControl('next');
  const rc = writes.filter((w) => w.uuid === A.UUID.amsRemoteCommand).pop();
  assert.deepStrictEqual(rc.bytes, [A.AMS_CMD.NEXT]);
  f.mediaControl('toggle');
  assert.deepStrictEqual(writes.pop().bytes, [A.AMS_CMD.TOGGLE_PLAY_PAUSE]);
}

// --- battery ---
{
  const { f, events } = feed();
  f.onReady();
  f.onBattery([64]);
  assert.deepStrictEqual(events.filter((e) => e.kind === 'battery').pop().payload, { level: 64 });
  f.onBattery([200]); // out of range: ignored
  assert.strictEqual(events.filter((e) => e.kind === 'battery').length, 1);
}

// --- gating: everything off produces nothing and asks for nothing ---
{
  const { f, writes, events } = feed({ notif: false, call: false, media: false, battery: false });
  f.onReady();
  f.onNotificationSource([A.EVENT.ADDED, 0, A.CATEGORY.SOCIAL, 1, ...uid4(1)]);
  f.onNotificationSource([A.EVENT.ADDED, 0, A.CATEGORY.INCOMING_CALL, 1, ...uid4(2)]);
  f.onAmsEntityUpdate([A.AMS_ENTITY.TRACK, A.AMS_TRACK.TITLE, 0, ...Buffer.from('x', 'utf8')]);
  f.onBattery([50]);
  assert.strictEqual(writes.length, 0, 'nothing written when everything is off');
  assert.strictEqual(events.length, 0, 'nothing emitted when everything is off');

  // Turning media on later subscribes.
  f.setWant({ media: true });
  assert.strictEqual(writes.filter((w) => w.uuid === A.UUID.amsEntityUpdate).length, 2, 'media subscribe on enable');
}

// --- closing clears a stale call card ---
{
  const { f, events } = feed();
  f.onReady();
  f.onClosed();
  assert.strictEqual(events.filter((e) => e.kind === 'call').pop().payload.state, 'idle');
}

console.log('ancs feed: ok');
