// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Disconnecting the device on Extend releases the virtual display for another device (#585).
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
  const pcScreen = new PcScreenSet({ hub, make: fakeScreen, model });

  const first = await pcScreen.setTarget('devA', { mode: 'extend' });
  assert.strictEqual(first.ok, true);
  assert.strictEqual(pcScreen.byId.get('devA').mode, 'extend');

  hub.sessions.get('devA').connected = false;
  hub.emit('peerRemoved', 'devA');
  assert.strictEqual(pcScreen.byId.get('devA').mode, 'off', 'disconnected Extend device turns off');

  const second = await pcScreen.setTarget('devB', { mode: 'extend' });
  assert.strictEqual(second.ok, true);
  assert.strictEqual(pcScreen.byId.get('devB').mode, 'extend', 'another device can use Extend');
  assert.strictEqual(pcScreen.byId.get('devB').status.error, '');

  console.log('pcscreen-set ok');
})().catch((err) => { console.error(err); process.exit(1); });
