// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apple's own Bluetooth services an iPhone exposes to a bonded computer, so the computer can show the
// phone's notifications, calls, now-playing and battery with no app on the phone (Notifs.swift:4):
//   ANCS (Apple Notification Center Service) — notifications and incoming calls
//   AMS  (Apple Media Service)               — now-playing (title, artist, album, state)
//   Battery Service (0x180F)                 — the phone's battery level
// This module is pure protocol: it parses the bytes a characteristic notifies and builds the bytes to
// write back. No Bluetooth here — the native helper owns the radio and forwards/sends the bytes
// (windows-helper Ancs.cs, mac-helper Ancs.swift, linux-helper ancs.c). The stateful side that turns
// these into TwinDesk's notif/call/media/battery messages is shared/ancsfeed.js. Spec: Apple ANCS and
// AMS specifications (developer.apple.com). Little-endian throughout, strings UTF-8.
'use strict';

// 128-bit service and characteristic UUIDs, lower-case, dash form (what the helpers match on).
const UUID = {
  ancs: '7905f431-b5ce-4e99-a40f-4b1e122d00d0',
  notificationSource: '9fbf120d-6301-42d9-8c58-25e699a21dbd', // notify: 8-byte notifications
  controlPoint: '69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9', // write: ask for attributes / do an action
  dataSource: '22eac6e9-24d6-4bb5-be44-b36ace7c7bfb', // notify: the attributes come back here
  ams: '89d3502b-0f36-433a-8ef4-c502ad55f8dc',
  amsRemoteCommand: '9b3c81d8-57b1-4a8a-b8df-0e56f7ca51c2', // write/notify
  amsEntityUpdate: '2f7cabce-808d-411f-9a0c-bb92ba96c102', // write to subscribe, notify with values
  amsEntityAttribute: 'c6b2f38c-23ab-46d8-a6ab-a3a870bbd5d7', // write/read: full (untruncated) value
  battery: '0000180f-0000-1000-8000-00805f9b34fb',
  batteryLevel: '00002a19-0000-1000-8000-00805f9b34fb', // notify/read: one byte, 0..100
};

// --- ANCS enums ---
const EVENT = { ADDED: 0, MODIFIED: 1, REMOVED: 2 };
const EVENT_NAME = { 0: 'added', 1: 'modified', 2: 'removed' };
// EventFlags bitmask.
const FLAG = { SILENT: 1, IMPORTANT: 2, PRE_EXISTING: 4, POSITIVE_ACTION: 8, NEGATIVE_ACTION: 16 };
const CATEGORY = {
  OTHER: 0, INCOMING_CALL: 1, MISSED_CALL: 2, VOICEMAIL: 3, SOCIAL: 4, SCHEDULE: 5,
  EMAIL: 6, NEWS: 7, HEALTH: 8, BUSINESS: 9, LOCATION: 10, ENTERTAINMENT: 11,
};
const CATEGORY_NAME = {
  0: 'other', 1: 'incomingCall', 2: 'missedCall', 3: 'voicemail', 4: 'social', 5: 'schedule',
  6: 'email', 7: 'news', 8: 'health', 9: 'business', 10: 'location', 11: 'entertainment',
};
// Notification attribute IDs (Get Notification Attributes). Title, Subtitle and Message take a 2-byte
// maximum length in the request; the others don't.
const ATTR = { APP_ID: 0, TITLE: 1, SUBTITLE: 2, MESSAGE: 3, MESSAGE_SIZE: 4, DATE: 5, POSITIVE_LABEL: 6, NEGATIVE_LABEL: 7 };
const ATTR_NAME = { 0: 'appId', 1: 'title', 2: 'subtitle', 3: 'message', 4: 'messageSize', 5: 'date', 6: 'positiveLabel', 7: 'negativeLabel' };
const SIZED_ATTR = new Set([ATTR.TITLE, ATTR.SUBTITLE, ATTR.MESSAGE]); // need a max length in the request
const APP_ATTR = { DISPLAY_NAME: 0 };
const APP_ATTR_NAME = { 0: 'displayName' };
const CP_CMD = { GET_NOTIF_ATTRS: 0, GET_APP_ATTRS: 1, PERFORM_ACTION: 2 };
const ACTION = { POSITIVE: 0, NEGATIVE: 1 };

// --- AMS enums ---
const AMS_ENTITY = { PLAYER: 0, QUEUE: 1, TRACK: 2 };
const AMS_ENTITY_NAME = { 0: 'player', 1: 'queue', 2: 'track' };
const AMS_PLAYER = { NAME: 0, PLAYBACK_INFO: 1, VOLUME: 2 };
const AMS_QUEUE = { INDEX: 0, COUNT: 1, SHUFFLE: 2, REPEAT: 3 };
const AMS_TRACK = { ARTIST: 0, ALBUM: 1, TITLE: 2, DURATION: 3 };
// Attribute names per entity, so a notify can be labelled.
const AMS_ATTR_NAME = {
  0: { 0: 'name', 1: 'playbackInfo', 2: 'volume' },
  1: { 0: 'index', 1: 'count', 2: 'shuffle', 3: 'repeat' },
  2: { 0: 'artist', 1: 'album', 2: 'title', 3: 'duration' },
};
const AMS_FLAG = { TRUNCATED: 1 };
// Remote-command IDs (what we may write to the Remote Command characteristic to control playback).
const AMS_CMD = {
  PLAY: 0, PAUSE: 1, TOGGLE_PLAY_PAUSE: 2, NEXT: 3, PREVIOUS: 4, VOLUME_UP: 5, VOLUME_DOWN: 6,
  ADVANCE_REPEAT: 7, ADVANCE_SHUFFLE: 8, SKIP_FORWARD: 9, SKIP_BACKWARD: 10, LIKE: 11, DISLIKE: 12, BOOKMARK: 13,
};

// --- byte helpers ---

// Accept a Buffer, Uint8Array, ArrayBuffer or a plain array of bytes; return a Uint8Array view.
function toBytes(x) {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (Array.isArray(x)) return Uint8Array.from(x);
  if (x && typeof x === 'object' && typeof x.length === 'number') return Uint8Array.from(x);
  return new Uint8Array(0);
}

const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u16le = (b, o) => b[o] | (b[o + 1] << 8);

let decoder = null;
function decodeUtf8(b, start, end) {
  const slice = b.subarray(start, end);
  try {
    decoder = decoder || new TextDecoder('utf-8', { fatal: false });
    return decoder.decode(slice);
  } catch (_) {
    // No TextDecoder (very old runtime): a plain Latin-1 fallback so nothing throws.
    let s = '';
    for (let i = 0; i < slice.length; i++) s += String.fromCharCode(slice[i]);
    return s;
  }
}

function encodeUtf8(s) {
  try { return new TextEncoder().encode(String(s)); } catch (_) {
    const out = [];
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
    return Uint8Array.from(out);
  }
}

// --- ANCS: Notification Source (8 bytes) ---

// null when it isn't 8 bytes (a malformed or partial notify is dropped, never guessed at).
function parseNotificationSource(input) {
  const b = toBytes(input);
  if (b.length < 8) return null;
  const eventId = b[0];
  const flags = b[1];
  const categoryId = b[2];
  return {
    eventId,
    event: EVENT_NAME[eventId] || 'unknown',
    flags: {
      silent: !!(flags & FLAG.SILENT),
      important: !!(flags & FLAG.IMPORTANT),
      preExisting: !!(flags & FLAG.PRE_EXISTING),
      positiveAction: !!(flags & FLAG.POSITIVE_ACTION),
      negativeAction: !!(flags & FLAG.NEGATIVE_ACTION),
    },
    flagBits: flags,
    categoryId,
    category: CATEGORY_NAME[categoryId] || 'other',
    categoryCount: b[3],
    uid: u32le(b, 4),
  };
}

// Build a Get Notification Attributes command for the Control Point. `want` is a list of attribute
// names; the default asks for everything useful. maxLen caps Title/Subtitle/Message (bytes).
function buildGetNotificationAttributes(uid, want, maxLen) {
  const names = Array.isArray(want) && want.length ? want : ['appId', 'title', 'subtitle', 'message', 'date'];
  const cap = Math.max(0, Math.min(0xffff, maxLen == null ? 1024 : maxLen | 0));
  const out = [CP_CMD.GET_NOTIF_ATTRS, uid & 0xff, (uid >>> 8) & 0xff, (uid >>> 16) & 0xff, (uid >>> 24) & 0xff];
  const idOf = {};
  for (const [id, name] of Object.entries(ATTR_NAME)) idOf[name] = +id;
  for (const name of names) {
    const id = idOf[name];
    if (id == null) continue;
    out.push(id);
    if (SIZED_ATTR.has(id)) out.push(cap & 0xff, (cap >>> 8) & 0xff);
  }
  return Uint8Array.from(out);
}

// Build a Get App Attributes command (so an app's human name can replace its bundle id).
function buildGetAppAttributes(appId) {
  const id = encodeUtf8(appId == null ? '' : appId);
  const out = [CP_CMD.GET_APP_ATTRS];
  for (let i = 0; i < id.length; i++) out.push(id[i]);
  out.push(0); // the app identifier is a null-terminated string
  out.push(APP_ATTR.DISPLAY_NAME);
  return Uint8Array.from(out);
}

// Build a Perform Notification Action command. action: 'positive' | 'negative' (or the numeric id).
function buildPerformNotificationAction(uid, action) {
  const a = action === 'negative' || action === ACTION.NEGATIVE ? ACTION.NEGATIVE : ACTION.POSITIVE;
  return Uint8Array.from([CP_CMD.PERFORM_ACTION, uid & 0xff, (uid >>> 8) & 0xff, (uid >>> 16) & 0xff, (uid >>> 24) & 0xff, a]);
}

// --- ANCS: Data Source (attribute replies) ---

// A Get Notification Attributes reply: { command:'notif', uid, attrs:{appId,title,...} }.
// A Get App Attributes reply:          { command:'app', appId, attrs:{displayName} }.
// null when the bytes can't be a valid reply. A tuple that runs past the end is dropped (truncated MTU).
function parseDataSource(input) {
  const b = toBytes(input);
  if (b.length < 1) return null;
  const command = b[0];
  if (command === CP_CMD.GET_NOTIF_ATTRS) {
    if (b.length < 5) return null;
    const uid = u32le(b, 1);
    const attrs = readAttrTuples(b, 5, ATTR_NAME);
    return { command: 'notif', uid, attrs };
  }
  if (command === CP_CMD.GET_APP_ATTRS) {
    let o = 1;
    while (o < b.length && b[o] !== 0) o++;
    if (o >= b.length) return null; // no null terminator: incomplete
    const appId = decodeUtf8(b, 1, o);
    const attrs = readAttrTuples(b, o + 1, APP_ATTR_NAME);
    return { command: 'app', appId, attrs };
  }
  return null;
}

// (attributeId:1, length:2 LE, value:length) tuples, keyed by name. Stops cleanly at a short tail.
function readAttrTuples(b, start, nameMap) {
  const attrs = {};
  let o = start;
  while (o + 3 <= b.length) {
    const id = b[o];
    const len = u16le(b, o + 1);
    o += 3;
    if (o + len > b.length) break; // the value is cut off (MTU): keep what parsed, drop this one
    const name = nameMap[id];
    const val = decodeUtf8(b, o, o + len);
    if (name) attrs[name] = val;
    o += len;
  }
  return attrs;
}

// --- AMS ---

// Subscribe to some of an entity's attributes: write [entityId, ...attributeIds] to Entity Update.
function buildAmsSubscribe(entityId, attrIds) {
  const out = [entityId & 0xff];
  for (const a of attrIds || []) out.push(a & 0xff);
  return Uint8Array.from(out);
}

// An Entity Update notify: EntityID(1), AttributeID(1), EntityUpdateFlags(1), Value(UTF-8, maybe cut).
function parseAmsEntityUpdate(input) {
  const b = toBytes(input);
  if (b.length < 3) return null;
  const entityId = b[0];
  const attrId = b[1];
  const flags = b[2];
  const entity = AMS_ENTITY_NAME[entityId] || 'unknown';
  const attr = (AMS_ATTR_NAME[entityId] || {})[attrId] || null;
  return { entityId, entity, attrId, attr, flags, truncated: !!(flags & AMS_FLAG.TRUNCATED), value: decodeUtf8(b, 3, b.length) };
}

// The Player PlaybackInfo value is "state,rate,elapsed" (state 0 Paused, 1 Playing, 2 Rewinding,
// 3 FastForwarding; rate and elapsed are floats). Returns null when it can't be read.
function parsePlaybackInfo(value) {
  if (typeof value !== 'string' || !value) return null;
  const p = value.split(',');
  const state = parseInt(p[0], 10);
  if (!Number.isFinite(state)) return null; // no usable state: nothing to report
  const rate = p.length > 1 ? parseFloat(p[1]) : NaN;
  const elapsed = p.length > 2 ? parseFloat(p[2]) : NaN;
  return {
    state,
    playing: state === 1,
    rate: Number.isFinite(rate) ? rate : null,
    elapsed: Number.isFinite(elapsed) ? elapsed : null, // seconds into the track at the time of the update
  };
}

// Build a Remote Command write (control playback). cmd is a name or numeric id.
function buildAmsRemoteCommand(cmd) {
  const id = typeof cmd === 'number' ? cmd : AMS_CMD[String(cmd || '').toUpperCase()];
  if (id == null) return null;
  return Uint8Array.from([id & 0xff]);
}

// --- Battery ---

// One byte, 0..100; null when absent or out of range.
function parseBatteryLevel(input) {
  const b = toBytes(input);
  if (b.length < 1) return null;
  const n = b[0];
  return n >= 0 && n <= 100 ? n : null;
}

module.exports = {
  UUID, EVENT, EVENT_NAME, FLAG, CATEGORY, CATEGORY_NAME, ATTR, ATTR_NAME, APP_ATTR, APP_ATTR_NAME,
  CP_CMD, ACTION, AMS_ENTITY, AMS_ENTITY_NAME, AMS_PLAYER, AMS_QUEUE, AMS_TRACK, AMS_ATTR_NAME, AMS_FLAG, AMS_CMD,
  toBytes, parseNotificationSource, buildGetNotificationAttributes, buildGetAppAttributes,
  buildPerformNotificationAction, parseDataSource, buildAmsSubscribe, parseAmsEntityUpdate,
  parsePlaybackInfo, buildAmsRemoteCommand, parseBatteryLevel,
};
