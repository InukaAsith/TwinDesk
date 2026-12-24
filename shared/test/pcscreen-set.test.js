// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A device on Extend that disconnected gives the virtual display up when another device asks for it (#585);
// one that only dropped for a moment goes on where it was.
// Run: node shared/test/pcscreen-set.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { PcScreenSet } = require('../pcscreen-set.js');

function rawLink() {
  return {
    id: null,
    status: { state: 'connected' },
    on() { return this; },
    off() { return this; },
    send() { return true; },
    bind(id) { this.id = id; return this; }
  };
}

function fakeScreen(link, extendFree) {
  return {
    link,
    mode: 'off',
    busy: false,
    mac: {},
    status: { status: 'off', error: '' },
    welcome() {},
    sendState() {},
    _extendSize: () => [1920, 1080],
    async setMode(mode) {
      if (mode === 'extend' && !extendFree()) {
        this.status.error = 'The virtual display is already used by another device';
        return;
      }
      this.mode = mode;
      this.status.error = '';
    },
    view() { return { mode: this.mode, status: this.status.status, error: this.status.error }; }
  };
}

(async () => {
  const hub = new EventEmitter();
  hub.selectedId = null;
  hub.sessions = new Map([
    ['devA', { connected: true, displayName: () => 'Device A', peerOs: 'linux' }],
    ['devB', { connected: true, displayName: () => 'Device B', peerOs: 'linux' }]
  ]);
  hub._connectedIds = () => [...hub.sessions].filter(([, s]) => s.connected).map(([id]) => id);
  hub.scoped = () => rawLink();

  const model = () => [{ id: 'primary', x: 0, y: 0, w: 1920, h: 1080, primary: true }];
  let stop = false;
  const pcScreen = new PcScreenSet({ hub, make: fakeScreen, model, stopOnDrop: () => stop });

  const first = await pcScreen.setTarget('devA', { mode: 'extend' });
  assert.strictEqual(first.ok, true);
  assert.strictEqual(pcScreen.byId.get('devA').mode, 'extend');

  await pcScreen.setTarget('devB', { mode: 'mirror' });
  await pcScreen.byId.get('devB').setMode('extend');
  assert.strictEqual(pcScreen.byId.get('devB').mode, 'mirror', 'taken while devA is connected');

  // A short drop, or a new socket: Extend and Mirror both go on.
  for (const id of ['devA', 'devB']) {
    hub.sessions.get(id).connected = false;
    hub.emit('peerRemoved', id);
    hub.sessions.get(id).connected = true;
    hub.emit('peerAdded', id);
  }
  assert.strictEqual(pcScreen.byId.get('devA').mode, 'extend', 'Extend survives a short drop');
  assert.strictEqual(pcScreen.byId.get('devB').mode, 'mirror', 'Mirror survives a short drop');

  hub.sessions.get('devA').connected = false;
  hub.emit('peerRemoved', 'devA');

  const second = await pcScreen.setTarget('devB', { mode: 'extend' });
  assert.strictEqual(second.ok, true);
  assert.strictEqual(pcScreen.byId.get('devB').mode, 'extend', 'another device can use Extend');
  assert.strictEqual(pcScreen.byId.get('devB').status.error, '');
  assert.strictEqual(pcScreen.byId.get('devA').mode, 'off', 'the device that left gave it up');

  // Stop sharing when a device disconnects: off once it's gone, not on a new socket (down and up at once).
  stop = true;
  const devB = pcScreen.byId.get('devB');
  const tick = () => new Promise((r) => setTimeout(r, 5));
  hub.sessions.get('devB').connected = false;
  hub.emit('peerRemoved', 'devB');
  hub.sessions.get('devB').connected = true;
  hub.emit('peerAdded', 'devB');
  await tick();
  assert.strictEqual(devB.mode, 'extend', 'a new socket is no disconnect');
  hub.sessions.get('devB').connected = false;
  hub.emit('peerRemoved', 'devB');
  await tick();
  assert.strictEqual(devB.mode, 'off', 'stopped with the setting on');

  for (const os of ['windows', 'linux']) {
    const { normalize } = require('../../' + os + '/settings.js');
    assert.strictEqual(normalize({}).pcScreen.stopOnDrop, false, 'off by default on ' + os);
    assert.strictEqual(normalize({ pcScreen: { stopOnDrop: true } }).pcScreen.stopOnDrop, true);
  }

  console.log('pcscreen-set ok');
})().catch((err) => { console.error(err); process.exit(1); });
