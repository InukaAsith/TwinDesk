// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Slow link (#904) in each session server (Mac, Windows, Linux, and their multi-device ones): a big
// message that arrives in pieces for longer than the silence limit keeps the session, a silent client
// is closed as before, and trickled bytes don't keep an unauthenticated socket past its deadline.
// Real sockets and the servers' own handlers, on a fake clock.
// Run with: node shared/test/slow-link.js
'use strict';

const assert = require('assert');
const http = require('http');
const path = require('path');
const { EventEmitter, once } = require('events');

process.env.NODE_PATH = ['mac', 'windows', 'linux'].map((a) => path.join(__dirname, '..', '..', a, 'node_modules')).join(path.delimiter);
require('module').Module._initPaths();

const WebSocket = require('ws');
const P = require('../protocol.js');
const Q = require('../quiet.js');

let clock = 1_700_000_000_000;
Date.now = () => clock;
setTimeout(() => { console.error('slow-link: timed out'); process.exit(1); }, 30000).unref();

async function until(what) {
  while (!what()) await new Promise((r) => setTimeout(r, 2));
}

// A masked text frame with an all-zero mask (the payload goes as it is), to be written in pieces.
function frame(text) {
  const head = Buffer.alloc(8);
  head.writeUInt16BE(0x81fe); // FIN + text, masked, 16-bit length
  head.writeUInt16BE(Buffer.byteLength(text), 2);
  return Buffer.concat([head, Buffer.from(text)]);
}

async function run(file) {
  const mesh = file.includes('mesh');
  const { Server } = require(file);
  const s = Object.create(Server.prototype);
  EventEmitter.call(s);
  Object.assign(s, { sockets: new Set(), blePorts: new Map(), closed: false });
  if (mesh) Object.assign(s, { clients: new Map(), busyFlags: new Map(), primaryId: null, ilPool: { drop() {} }, _now: Date.now });
  else Object.assign(s, { current: null, _arm() {}, _phoneGrace() {} });
  const liveness = () => (mesh ? s.liveness() : s._liveness());

  const web = http.createServer();
  const wss = new WebSocket.WebSocketServer({ server: web, maxPayload: P.MAX_PAYLOAD });
  wss.on('connection', (ws, req) => s._onConnection(ws, req));
  web.listen(0, '127.0.0.1');
  await once(web, 'listening');

  async function connect(authed) {
    const accepted = once(wss, 'connection');
    const client = new WebSocket(`ws://127.0.0.1:${web.address().port}`);
    await once(client, 'open');
    const [ws] = await accepted;
    if (authed) {
      Object.assign(ws.ctx, { authed: true, deviceId: 'd1', name: 'Phone', os: 'android' });
      if (mesh) s.clients.set('d1', ws.ctx); else s.current = ws.ctx;
    }
    // Raw bytes, waited for on the server's side.
    const write = async (bytes) => {
      const target = ws._socket.bytesRead + bytes.length;
      client._socket.write(bytes);
      await until(() => ws._socket.bytesRead >= target);
    };
    const end = async () => {
      client.terminate();
      await until(() => !s.sockets.has(ws.ctx));
    };
    return { ws, write, end };
  }

  // A big message, a piece every 5 s: 30 s in all, well past both limits.
  {
    const { ws, write, end } = await connect(true);
    const got = [];
    s.on('message', (msg) => got.push(msg));
    const sent = { t: 'phone.apps', icons: 'x'.repeat(60000) };
    const bytes = frame(JSON.stringify(sent));
    for (let i = 0; i < 6; i++) {
      await write(bytes.subarray(i * 10000, i === 5 ? bytes.length : (i + 1) * 10000));
      if (i === 5) break;
      clock += 5000;
      liveness();
      assert.equal(ws.readyState, ws.OPEN, `${file}: bytes still arriving, closed after ${(i + 1) * 5} s`);
    }
    await until(() => got.length);
    assert.deepEqual(got, [sent], `${file}: the message arrives whole`);

    // … then silence: the same limit as ever, counted from the last byte.
    clock += P.TIMEOUT_MS;
    liveness();
    assert.equal(ws.readyState, ws.OPEN, `${file}: still there at the limit`);
    clock += 1;
    liveness();
    assert.notEqual(ws.readyState, ws.OPEN, `${file}: silent past the limit: closed`);
    await end();
  }

  // Not authenticated: its deadline counts from the connect, whatever trickles in.
  {
    const { ws, write, end } = await connect(false);
    const bytes = frame(JSON.stringify({ t: 'hello', pad: 'x'.repeat(200) }));
    for (let i = 0; i <= P.UNAUTH_TIMEOUT_MS / 5000; i++) {
      await write(bytes.subarray(i, i + 1));
      clock += 5000;
      liveness();
    }
    assert.notEqual(ws.readyState, ws.OPEN, `${file}: unauthenticated, past its deadline: closed`);
    await end();
  }

  wss.close();
  web.close();
  console.log(`  ${file.slice(6)}: ok`);
}

(async () => {
  for (const app of ['mac', 'windows', 'linux']) {
    for (const file of [`../../${app}/server.js`, `../../${app}/mesh/server.js`]) {
      Q._reset();
      await run(file);
    }
  }
  console.log('slow-link: ok');
})().catch((e) => { console.error(e); process.exit(1); });
