// TwinDesk — Copyright (C) 2026. GPL-3.0, see LICENSE.
// Run with: node --test mac/test/stream-full-size.js
// A computer's viewer in full screen (screen.policy full): the Extend screen takes its monitor's size.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');

const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return {
    BrowserWindow: class {}, ipcMain: Object.assign(new EventEmitter(), { handle() {} }), app: new EventEmitter(), screen: new EventEmitter(),
    session: { defaultSession: { setDisplayMediaRequestHandler() {} } },
    desktopCapturer: { getSources: async () => [] }, systemPreferences: { getMediaAccessStatus: () => 'granted' },
  };
  if (request === './audiohub.js' || request === '../audiohub.js') return { loopback: () => true };
  return originalLoad.apply(this, arguments);
};
const { Stream } = require('../stream.js');
const { Stream: MeshStream } = require('../mesh/stream.js');
const { Displays } = require('../displays.js');
const P = require('../../shared/protocol.js');
Module._load = originalLoad;

const FULL = { width: 3440, height: 1440, scale: 1 };
const policy = (more) => ({ t: P.T.SCREEN_POLICY, accept: true, width: 3440, height: 1440, ...more });

for (const [name, Class] of [['one device', Stream], ['Multi-device', MeshStream]]) {
  const fixture = (os) => {
    const server = Object.assign(new EventEmitter(), { current: { os, transport: 'ip' }, sendToClient() {} });
    const asked = [];
    const displays = Object.assign(new EventEmitter(), { target: () => null, setOverride: (o) => asked.push(o) });
    const stream = new Class(server, displays, () => ({ sharing: { on: false }, virtual: {} }), { release() {}, loopback() {} });
    stream.restart = async () => {};
    stream._stopWindow = () => {};
    return { server, asked, tell: (m) => server.emit(`t:${P.T.SCREEN_POLICY}`, m, {}) };
  };

  test(`${name}: full screen and back`, () => {
    const { asked, tell } = fixture('win');
    tell(policy());
    assert.deepEqual(asked, [], 'in a window: the size set for Extend stays');
    tell(policy({ full: FULL }));
    tell(policy({ full: FULL }));
    assert.deepEqual(asked, [{ width: 3440, height: 1440, exact: true }], 'once, though it is told twice');
    tell(policy());
    assert.deepEqual(asked.slice(1), [null]);
  });

  test(`${name}: it ends with the session, and the next one is asked again`, () => {
    const { server, asked, tell } = fixture('win');
    tell(policy({ full: FULL }));
    const was = server.current;
    server.current = null;
    server.emit('closed');
    assert.equal(asked.at(-1), null);
    server.current = was;
    tell(policy({ full: FULL }));
    assert.deepEqual(asked.at(-1), { width: 3440, height: 1440, exact: true });
  });

  test(`${name}: a phone keeps its own way`, () => {
    const { asked, tell } = fixture('android');
    tell({ t: P.T.SCREEN_POLICY, accept: true, width: 2400, height: 1080, full: FULL });
    assert.deepEqual(asked, [{ width: 2400, height: 1080 }]);
  });
}

test('the Extend screen: exact is a pixel per point, the rest HiDPI as before', () => {
  const d = Object.create(Displays.prototype);
  d.getSettings = () => ({ virtual: { enabled: false }, sharing: { on: false } });
  d.setOverride({ width: 3440, height: 1440, exact: true });
  assert.deepEqual(d.override, { width: 3440, height: 1440, hiDPI: false });
  d.setOverride({ width: 3840, height: 2160, exact: false });
  assert.deepEqual(d.override, { width: 1920, height: 1080, hiDPI: true });
  d.setOverride({ width: 2400, height: 1080 }); // a phone
  assert.deepEqual(d.override, { width: 1200, height: 540, hiDPI: true });
  d.setOverride(null);
  assert.equal(d.override, null);
});
