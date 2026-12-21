// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonehub.js: switching a feature on here asks the phone for its permission, once
// per feature per session, and only after hub.state reports perm === 'ask'.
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
const sendState = (overrides = {}) => server.emit(`t:${T.HUB_STATE}`, {
  calls: { perm: 'ask' },
  messages: { perm: 'none' },
  media: { perm: 'ok' },
  files: { perm: 'partial' },
  ...overrides,
}, server.current);

// Before hub.state arrives (or on older phones that never send it): nothing is asked.
hub.act({ do: 'set', what: 'calls', on: true });
assert.strictEqual(policies().at(-1).calls, true, 'the policy says calls on');
assert.strictEqual(asks(), 0, 'no ask before hub.state');

// Once hub.state arrives, only enabled features whose perm is 'ask' are asked.
all.hub.messages = true;
all.hub.media = true;
all.hub.files = true;
sendState();
assert.strictEqual(asks('calls'), 1, 'asked once for calls (perm: ask)');
assert.strictEqual(asks('messages'), 0, 'skipped messages (perm: none)');
assert.strictEqual(asks('media'), 0, 'skipped media (perm: ok)');
assert.strictEqual(asks('files'), 0, 'skipped files (perm: partial)');

// Toggling off and back on does not ask again in the same session.
hub.act({ do: 'set', what: 'calls', on: false });
hub.act({ do: 'set', what: 'calls', on: true });
assert.strictEqual(asks('calls'), 1, 'not asked twice in one session');

// Another hub.state reporting perm 'ask' does not repeat the prompt.
sendState({ calls: { perm: 'ask' } });
assert.strictEqual(asks('calls'), 1, 'repeated hub.state does not re-ask');

// A new session (started without an intervening stopped) resets the asked set.
server.current = { deviceId: 'p2', os: P.OS.IOS };
hub.started();
assert.strictEqual(asks(), 1, 'started() before hub.state asks nothing');
sendState({ calls: { perm: 'none' }, messages: { perm: 'none' }, media: { perm: 'ok' }, files: { perm: 'ok' } });
assert.strictEqual(asks(), 1, 'iOS with Photos already ok is never asked');

// iOS with Photos still at 'ask' is asked once for media.
hub.stopped();
hub.started();
sendState({ calls: { perm: 'none' }, messages: { perm: 'none' }, media: { perm: 'ask' }, files: { perm: 'ok' } });
assert.strictEqual(asks('media'), 1, 'iOS with Photos at ask is asked once');

console.log('passed: phonehub ask');
