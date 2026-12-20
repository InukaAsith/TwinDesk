// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonehub.js: switching a feature on here asks the phone for its permission, once
// per feature per session. Before, the policy arrived and nothing asked, so a permission
// declined at first run left the feature silently off on the phone.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');

const T = P.T;
const sent = [];
const server = new EventEmitter();
server.current = { deviceId: 'p1', os: P.OS.ANDROID };
server.sendToClient = (m) => sent.push(m);
const all = { hub: { calls: false, messages: false, media: false, files: false } };
const hub = new PhoneHub({ server, getSettings: () => all, save: () => {} });
const asks = (what) => sent.filter((m) => m.t === T.HUB_ASK && (!what || m.what === what)).length;
const policies = () => sent.filter((m) => m.t === T.HUB_POLICY);

// Switching Calls on: the policy goes out, then the permission is asked for, once.
hub.act({ do: 'set', what: 'calls', on: true });
assert.strictEqual(policies().at(-1).calls, true, 'the policy says calls on');
assert.strictEqual(asks('calls'), 1, 'asked once for calls');
assert.ok(sent.indexOf(policies().at(-1)) < sent.findIndex((m) => m.t === T.HUB_ASK), 'the ask follows the policy');

// The same switch again (off/on across renders) does not ask again this session.
hub.act({ do: 'set', what: 'calls', on: true });
assert.strictEqual(asks('calls'), 1, 'not asked twice in one session');

// Another feature asks for itself; turning one off asks for nothing.
hub.act({ do: 'set', what: 'media', on: true });
assert.strictEqual(asks('media'), 1, 'asked once for media');
const before = sent.length;
hub.act({ do: 'set', what: 'media', on: false });
assert.strictEqual(asks(), 2, 'turning off asks for nothing');
assert.ok(sent.slice(before).every((m) => m.t !== T.HUB_ASK));

// Already on when the phone (re)connects: policy() asks for what's missing, once.
all.hub.messages = true;
hub.policy();
hub.policy();
assert.strictEqual(asks('messages'), 1, 'reconnect asks once for an already-on feature');

// A new session (stopped) may ask again.
hub.stopped();
hub.act({ do: 'set', what: 'calls', on: true });
assert.strictEqual(asks('calls'), 2, 'a new session asks again');

console.log('passed: phonehub ask');
