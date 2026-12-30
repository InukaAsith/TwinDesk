// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for relay/twindesk-relay.js: a paired phone's session closing must not drop a later
// phone still waiting under the same computer id. Phone A joins and is taken, phone B joins
// under the same id, then A's session closes — taking B must still answer ok, not no.
// Run with: node --test windows/test/relay.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const ID = '0123456789abcdef0123456789abcdef';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A free scratch port for the relay child (it prints the port it was given, not the bound one).
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// One relay connection with a line reader: send a wire line, await the next line back.
function connect(port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    const lines = [];
    const waiters = [];
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (waiters.length) waiters.shift()(line);
        else lines.push(line);
      }
    });
    sock.once('error', reject);
    sock.once('connect', () => resolve({
      sock,
      send: (line) => sock.write(line + '\n'),
      next: () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((r) => waiters.push(r))),
    }));
  });
}

test('closing a taken phone session does not drop the next waiting phone', async (t) => {
  const port = await freePort();
  const relay = spawn(process.execPath, [path.join(__dirname, '..', '..', 'relay', 'twindesk-relay.js'),
    '--host', '127.0.0.1', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  const socks = [];
  t.after(() => { for (const s of socks) s.destroy(); relay.kill(); });
  await new Promise((resolve, reject) => {
    relay.stdout.once('data', resolve);
    relay.once('error', reject);
    relay.once('exit', (code) => reject(new Error('relay exited early: ' + code)));
  });
  const open = async () => { const c = await connect(port); socks.push(c.sock); return c; };

  const host = await open();
  host.send(`TDR1 host ${ID} -`);
  assert.equal(await host.next(), 'ok');

  // Phone A joins and the computer takes it.
  const phoneA = await open();
  phoneA.send(`TDR1 join ${ID} -`);
  const callA = await host.next();
  const takeA = await open();
  takeA.send(`TDR1 take ${ID} ${callA.split(' ')[1]} -`);
  assert.equal(await takeA.next(), 'ok');
  assert.equal(await phoneA.next(), 'ok');

  // Phone B joins under the same id while A is still paired.
  const phoneB = await open();
  phoneB.send(`TDR1 join ${ID} -`);
  const callB = await host.next();

  // A's session closes; give the relay a moment to run its close handling, which used to
  // delete B's waiting entry along with A's emptied list.
  takeA.sock.destroy();
  phoneA.sock.destroy();
  await sleep(250);

  const takeB = await open();
  takeB.send(`TDR1 take ${ID} ${callB.split(' ')[1]} -`);
  assert.equal(await takeB.next(), 'ok');
  assert.equal(await phoneB.next(), 'ok');
});
