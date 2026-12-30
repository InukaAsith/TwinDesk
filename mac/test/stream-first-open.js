// TwinDesk — Copyright (C) 2026. GPL-3.0, see LICENSE.
// Run with: node --test mac/test/stream-first-open.js
// Two starts at once on a new capture window (screen.ctl with a mode and share: "mode extend", then
// "sharing on"): the one that lasts must reach the page after it has loaded, or no picture comes.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');

let windows = [];
let failLoad = false;
class BrowserWindow {
  constructor() {
    this.loaded = false;
    this.got = [];
    this.webContents = Object.assign(new EventEmitter(), {
      send: (channel, msg) => this.got.push({ channel, session: msg && msg.session, loaded: this.loaded }),
    });
    windows.push(this);
  }
  isDestroyed() { return !!this.dead; }
  destroy() { this.dead = true; }
  loadFile() {
    return new Promise((resolve, reject) => setTimeout(() => {
      if (failLoad) return reject(new Error('load failed'));
      this.loaded = true;
      resolve();
    }, 40));
  }
}
const originalLoad = Module._load;
const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
Module._load = function (request) {
  if (request === 'electron') return {
    BrowserWindow, ipcMain,
    session: { defaultSession: { setDisplayMediaRequestHandler() {} } },
    desktopCapturer: { getSources: async () => [{ id: 'screen:2:0', display_id: '2' }] },
    systemPreferences: { getMediaAccessStatus: () => 'granted' },
  };
  if (request === './audiohub.js' || request === '../audiohub.js') return { loopback: () => true };
  return originalLoad.apply(this, arguments);
};
const { Stream } = require('../stream.js');
const { Stream: MeshStream } = require('../mesh/stream.js');
Module._load = originalLoad;

function fixture(Class) {
  windows = [];
  failLoad = false;
  const server = Object.assign(new EventEmitter(), { current: { os: 'win', transport: 'ip' }, sendToClient() {} });
  const displays = Object.assign(new EventEmitter(), {
    target: () => ({ id: 2, label: 'Display', pixelWidth: 1920, pixelHeight: 1080, hz: 60 }),
  });
  const settings = { bitrateMbps: 12, streamMaxHeight: 1080, sharing: { on: true, audio: false } };
  const stream = new Class(server, displays, () => settings, { release() {}, loopback() {} });
  stream.viewer = true;
  return stream;
}
const starts = () => windows[0].got.filter((m) => m.channel === 'start');

for (const [name, Class] of [['one device', Stream], ['Multi-device', MeshStream]]) {
  test(`${name}: two starts on a new window, the page gets the one that lasts`, async () => {
    const stream = fixture(Class);
    await Promise.all([stream.restart('mode extend'), stream.restart('sharing on')]);
    assert.equal(windows.length, 1);
    assert.deepEqual(starts(), [{ channel: 'start', session: stream.session, loaded: true }]);
  });

  test(`${name}: an open window starts at once`, async () => {
    const stream = fixture(Class);
    await stream.restart('first');
    await stream.restart('again');
    assert.equal(windows.length, 1);
    assert.deepEqual(starts().map((m) => m.loaded), [true, true]);
  });

  test(`${name}: a page that doesn't load isn't waited for again`, async () => {
    const stream = fixture(Class);
    failLoad = true;
    await stream.restart('first').catch(() => {});
    clearTimeout(stream.retryTimer);
    assert.ok(!stream.winLoad);
  });
}
