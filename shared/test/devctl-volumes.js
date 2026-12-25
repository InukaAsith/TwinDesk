// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's ring, notification and alarm volumes (shared/devctl.js): shown when it tells them, set by
// name, and never asked of an older phone, which would change its media volume instead.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { DevCtl } = require('../devctl.js');

const link = Object.assign(new EventEmitter(), { sent: [], send: (m) => link.sent.push(m), current: { os: 'android' } });
const d = new DevCtl({ link, local: null, adb: null, perf: null });
link.emit('welcome');
const say = (qs) => link.emit('dev.state', { can: { volume: true, qs: true }, qs });
(async () => {
  say({ volume: 0.5, autobright: true });
  await d.do({ do: 'volume', stream: 'alarm', level: 0.7 });
  assert.strictEqual(link.sent.length, 0, 'an older phone: not sent');
  await d.do({ do: 'volume', stream: 'media', level: 0.7 });
  assert.strictEqual(link.sent.pop().stream, 'media');
  say({ volume: 0.5, autobright: true, vols: { ring: 0.2, notification: 2, alarm: 0.4, odd: 1 } });
  assert.deepStrictEqual(d.view.qs.vols, { ring: 0.2, notification: 1, alarm: 0.4 });
  assert.strictEqual(d.view.qs.autobright, true);
  await d.do({ do: 'volume', stream: 'notification', level: 0.7 });
  assert.deepStrictEqual(link.sent.pop(), { t: 'dev.do', do: 'volume', level: 0.7, stream: 'notification' });
  assert.deepStrictEqual([d.view.qs.vols.notification, d.view.qs.volume], [0.7, 0.5]);
  await d.do({ do: 'qs', id: 'autobright', on: false });
  assert.strictEqual(link.sent.pop().id, 'autobright');
  d.local = { stop() {} };
  d.stop();
  console.log('devctl-volumes: ok');
})().catch((e) => { console.error(e); process.exit(1); });
