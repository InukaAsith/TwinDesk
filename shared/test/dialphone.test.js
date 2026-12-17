// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node --test shared/test/dialphone.test.js
'use strict';

const assert = require('assert');
const net = require('net');
const { EventEmitter } = require('events');
const { test } = require('node:test');

const { dialPhone, parseTarget } = require('../dialphone.js');

function phone(reply, onLine) {
  const srv = net.createServer((c) => {
    let b = '';
    c.on('data', (d) => {
      b += d;
      if (b.includes('\n')) { onLine && onLine(b.trim(), c); if (reply) c.write(reply); }
    });
    c.on('error', () => {});
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

test('parseTarget', () => {
  assert.deepStrictEqual(parseTarget('192.168.1.20'), { address: '192.168.1.20', port: 47807 });
  assert.deepStrictEqual(parseTarget('192.168.1.20:5000'), { address: '192.168.1.20', port: 5000 });
  assert.deepStrictEqual(parseTarget('[fe80::1]:6000'), { address: 'fe80::1', port: 6000 });
  assert.strictEqual(parseTarget('a b'), null);
  assert.strictEqual(parseTarget('1.2.3.4:99999'), null);
});

test('ok: the connection is handed to the session server, later bytes kept', async () => {
  const srv = await phone('ok\nHELLO', (line) => assert.strictEqual(line, 'TDD1 mac-1'));
  const server = { https: new EventEmitter() };
  let handed;
  const first = new Promise((r) => server.https.on('connection', (c) => { handed = c; c.once('data', r); }));
  const s = await dialPhone({ server, address: '127.0.0.1', port: srv.address().port, id: 'mac-1' });
  assert.strictEqual(handed, s);
  const got = await first;
  assert.strictEqual(got.toString(), 'HELLO');
  s.destroy(); srv.close();
});

test('no: busy, nothing handed over', async () => {
  const srv = await phone('no\n');
  const server = { https: new EventEmitter() };
  server.https.on('connection', () => assert.fail('handed over'));
  await assert.rejects(dialPhone({ server, address: '127.0.0.1', port: srv.address().port, id: 'mac-1' }), { code: 'busy' });
  srv.close();
});

test('not a TwinDesk phone, nothing listening, no id', async () => {
  const server = { https: new EventEmitter() };
  const srv = await phone('HTTP/1.1 400\n');
  await assert.rejects(dialPhone({ server, address: '127.0.0.1', port: srv.address().port, id: 'mac-1' }), { code: 'bad_reply' });
  const port = srv.address().port;
  srv.close();
  await new Promise((r) => setTimeout(r, 50));
  await assert.rejects(dialPhone({ server, address: '127.0.0.1', port, id: 'mac-1' }), { code: 'refused' });
  await assert.rejects(dialPhone({ server, address: '127.0.0.1', port, id: '' }), { code: 'bad_reply' });
});
