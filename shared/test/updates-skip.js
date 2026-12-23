// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test, mock } = require('node:test');
const Module = require('node:module');
const { Updates } = require('../updates.js');
const settle = () => new Promise(setImmediate);

function fixture(t, { deferred = false, busy = false } = {}) {
  const settings = { updates: { install: false, skipped: '' } };
  const installs = [];
  let resolveDownload;
  const originalLoad = Module._load;
  const electron = mock.method(Module, '_load', function (name, ...args) {
    return name === 'electron' ? { powerMonitor: { getSystemIdleTime: () => 600 } }
      : originalLoad.call(this, name, ...args);
  });
  mock.timers.enable({ apis: ['setInterval'] });
  const updates = new Updates({
    current: '3.3.0', platform: 'linux', full: false, getSettings: () => settings,
    isBusy: () => busy,
    selfUpdate: {
      kind: 'fixture', fits: () => true,
      download: () => deferred ? new Promise((resolve) => { resolveDownload = resolve; }) : Promise.resolve('/fixture/update'),
      install: async (file, version) => { installs.push([file, version]); },
    },
  });
  Object.assign(updates.status, { available: true, latest: '3.4.0', download: { url: 'https://example.invalid/update' } });
  t.after(() => { clearInterval(updates.idleTimer); mock.timers.reset(); electron.mock.restore(); });
  return { updates, installs, finish: () => resolveDownload('/fixture/update'), idle: () => { busy = false; } };
}

test('skipping during an automatic download defers installation until unskipped', async (t) => {
  const f = fixture(t, { deferred: true });
  f.updates.setInstall(true);
  assert.equal(f.updates.status.stage, 'downloading');
  f.updates.skip('3.4.0');
  f.finish();
  await settle();
  assert.equal(f.installs.length, 0, 'the skipped release must not install after its download completes');
  assert.equal(f.updates.status.stage, 'ready');
  f.updates.unskip();
  mock.timers.tick(60000);
  await settle();
  assert.deepEqual(f.installs, [['/fixture/update', '3.4.0']]);
});

test('skipping while an update waits for idle prevents its later automatic install', async (t) => {
  const f = fixture(t, { busy: true });
  f.updates.setInstall(true);
  await settle();
  assert.equal(f.updates.status.stage, 'ready');
  assert.equal(f.installs.length, 0);
  f.updates.skip('3.4.0');
  f.idle();
  mock.timers.tick(60000);
  await settle();
  assert.equal(f.installs.length, 0);
});

test('an unskipped update still installs automatically once idle', async (t) => {
  const f = fixture(t);
  f.updates.setInstall(true);
  await settle();
  assert.deepEqual(f.installs, [['/fixture/update', '3.4.0']]);
});

test('turning automatic installation off during download still prevents installation', async (t) => {
  const f = fixture(t, { deferred: true });
  f.updates.setInstall(true);
  f.updates.setInstall(false);
  f.finish();
  await settle();
  mock.timers.tick(60000);
  await settle();
  assert.equal(f.installs.length, 0);
});
