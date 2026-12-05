'use strict';

process.env.TWINDESK_NO_FX2 = '1';
process.env.TWINDESK_NO_IL = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Peer } = require('../peer');
const { Phone } = require('../phone');
const P = require('../../shared/protocol');

function fakeServer() {
  const server = new EventEmitter();
  server.https = new EventEmitter();
  server.tls = null;
  server.current = null;
  server.send = () => {};
  server.sendToClient = () => {};
  server.socketFor = () => null;
  server.phoneHolds = () => false;
  return server;
}

function fakeLink() {
  const link = new EventEmitter();
  link.host = { os: P.OS.ANDROID, address: 'tablet.local', port: 47806 };
  link.ctx = null;
  link.authed = true;
  link.send = (message) => link.sent.push(message);
  link.sent = [];
  return link;
}

test('Android Link sessions pass messages unchanged and skip computer lanes', () => {
  const server = fakeServer();
  const link = fakeLink();
  const peer = new Peer(server, link);
  peer.unknown.add('peer.info');
  const ctx = { os: P.OS.ANDROID, role: 'host', deviceId: 'tablet', name: 'Tablet', authed: true };
  const received = [];
  peer.on('message', (message) => received.push(message));
  link.ctx = ctx;
  link.emit('welcome', ctx);

  const incoming = { t: 'peer.info', model: 'Pixel', caps: ['input'] };
  link.emit('message', incoming);
  peer.send(ctx, { t: 'peer.key', key: 'session-key' });

  assert.equal(peer.current, ctx);
  assert.equal(peer.swapIn, null);
  assert.deepEqual(received, [incoming]);
  assert.deepEqual(link.sent, [{ t: 'peer.key', key: 'session-key' }]);
  assert.equal(peer._fxSession(), null);
  assert.equal(peer.lane(), null);
});

test('Android Link close emits one Peer close and clears the session', () => {
  const server = fakeServer();
  const link = fakeLink();
  const peer = new Peer(server, link);
  const ctx = { os: P.OS.ANDROID, role: 'host', deviceId: 'tablet', authed: true };
  let closed = 0;
  peer.on('closed', () => { closed++; });
  link.ctx = ctx;
  link.emit('welcome', ctx);
  link.emit('closed', ctx);
  link.ctx = null;
  assert.equal(closed, 1);
  assert.equal(peer.current, null);
});

test('Phone consumes peer.info and peer.key from an Android Link session', () => {
  const server = fakeServer();
  const pairing = { list: () => [], returnPhone: '' };
  const phone = new Phone({ server, raw: server, discovery: { list: () => [] }, pairing });
  const ctx = { os: P.OS.ANDROID, deviceId: 'tablet', name: 'Tablet' };
  server.current = ctx;
  server.emit('client', ctx);
  server.emit('t:peer.key', { key: 'session-key' }, ctx);
  server.emit('t:peer.info', { model: 'Pixel Tablet', os: P.OS.ANDROID, caps: ['input'] }, ctx);
  assert.equal(phone.peerKey, 'session-key');
  assert.equal(phone.info.model, 'Pixel Tablet');
  assert.deepEqual(phone.info.caps, ['input']);
});
