'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { EventEmitter } = require('events');
const { BleAndroid } = require('../ble-android');

// A helper that plays the tablet: linking and opening answer at once, bytes sent come back doubled.
function fakeHelper() {
  const h = new EventEmitter();
  h.sent = [];
  h.send = (cmd, m) => {
    h.sent.push([cmd, m]);
    setImmediate(() => {
      if (cmd === 'blpLink') h.emit('event', 'blp.linked', { dev: m.dev });
      else if (cmd === 'blpOpen') h.emit('event', 'blp.opened', { dev: m.dev });
      else if (cmd === 'blpSend') h.emit('event', 'blp.data', { dev: m.dev, data: m.data });
    });
  };
  return h;
}

const found = (h, dev = 'D1') => h.emit('event', 'blp.found', { dev, info: JSON.stringify({ id: 'tab1', name: 'Tab', os: 'android' }) });

test('a tablet that advertises is listed, an iPhone is not', () => {
  const h = fakeHelper();
  const b = new BleAndroid({ helper: h, self: () => ({ id: 'mac', name: 'Mac', os: 'mac' }) });
  found(h);
  h.emit('event', 'blp.found', { dev: 'D2', info: JSON.stringify({ id: 'ph', name: 'iPhone', os: 'ios' }) });
  assert.deepEqual(b.list(), [{ id: 'tab1', name: 'Tab' }]);
});

test('open links with {as: client}, opens a pipe and bridges a local socket to it', async () => {
  const h = fakeHelper();
  const b = new BleAndroid({ helper: h, self: () => ({ id: 'mac', name: 'Mac', os: 'mac' }) });
  found(h);
  const port = await b.open('tab1');
  const link = h.sent.find(([c]) => c === 'blpLink')[1];
  assert.equal(JSON.parse(link.hello).as, 'client');
  assert.equal(h.sent.find(([c]) => c === 'blpOpen')[1].as, 'client');
  const sock = net.connect(port, '127.0.0.1');
  const echoed = await new Promise((resolve) => { sock.once('data', resolve); sock.write('hello'); });
  assert.equal(echoed.toString(), 'hello');
  sock.destroy();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(h.sent.some(([c]) => c === 'blpEnd'));
  b.stop();
});

test('open fails when the tablet closes the link', async () => {
  const h = fakeHelper();
  h.send = (cmd, m) => { if (cmd === 'blpLink') setImmediate(() => h.emit('event', 'blp.close', { dev: m.dev, error: 'no TwinDesk service' })); };
  const b = new BleAndroid({ helper: h, self: () => ({}) });
  found(h);
  await assert.rejects(b.open('tab1'), /no TwinDesk service/);
});
