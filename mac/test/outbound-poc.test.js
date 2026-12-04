// The client-initiated transport PoC against a fake hosting endpoint (same messages as Android's PeerServer).
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { WebSocketServer } = require('ws');
const P = require('../../shared/protocol.js');
const { run } = require('../tools/outbound-poc.js');

const T = P.T;
const TOKEN = 'a'.repeat(64);
let tls;

test.before(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twd-poc-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`, '-subj', '/CN=poc', '-days', '1'], { stdio: 'ignore' });
  tls = { key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) };
  fs.rmSync(dir, { recursive: true });
});

// Hosting endpoint. Records what it sees; pings the guest too, so traffic runs both ways.
function host({ version = P.PROTOCOL_VERSION } = {}) {
  const seen = { types: [], pings: 0, pongs: 0, closed: 0 };
  const server = https.createServer(tls);
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    let nm = null;
    let beat = null;
    ws.on('close', () => { seen.closed++; clearInterval(beat); });
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      seen.types.push(m.t);
      const send = (o) => ws.send(JSON.stringify(o));
      switch (m.t) {
        case T.PAIR_START:
          if (m.v !== version) return send({ t: T.ERROR, code: P.E.VERSION_MISMATCH, message: 'Different TwinDesk version' });
          nm = P.randomHex(16);
          return send({ t: T.PAIR_NONCE, nonce: nm, os: 'android' });
        case T.PAIR_CONFIRM: return send({ t: T.PAIR_OK, token: TOKEN, macId: 'phone', macName: 'Phone', os: 'android' });
        case T.HELLO:
          if (m.token !== TOKEN) return send({ t: T.ERROR, code: P.E.BAD_TOKEN, message: 'Not paired' });
          send({ t: T.WELCOME, v: P.PROTOCOL_VERSION, macId: 'phone', macName: 'Phone', os: 'android' });
          beat = setInterval(() => ws.readyState === 1 && send({ t: T.PING, ts: Date.now() }), 400);
          return;
        case T.PING: seen.pings++; return send({ t: T.PONG, ts: m.ts });
        case T.PONG: seen.pongs++; return;
      }
    });
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({
    port: server.address().port,
    seen,
    close: () => new Promise((r) => { wss.clients.forEach((c) => c.terminate()); server.close(r); }),
  })));
}

const quiet = () => {};
const yes = async () => 'y';

test('pairs, then exchanges pings both ways and closes cleanly', async () => {
  const h = await host();
  const s = await run({ host: '127.0.0.1', port: h.port, seconds: 2 }, quiet, yes);
  assert.ok(s.token && s.fp, 'token and fingerprint are returned for a re-run');
  assert.ok(s.rttMs.length >= 1, 'the host answered our pings');
  assert.ok(h.seen.pings >= 1, 'host received our pings');
  assert.ok(h.seen.pongs >= 1, 'host got pongs for its own pings');
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(h.seen.closed, 1, 'socket released');
  await h.close();
});

test('re-run with the stored token skips pairing', async () => {
  const h = await host();
  const first = await run({ host: '127.0.0.1', port: h.port, seconds: 1 }, quiet, yes);
  h.seen.types.length = 0;
  await run({ host: '127.0.0.1', port: h.port, seconds: 1, id: first.id, token: first.token, fp: first.fp }, quiet, yes);
  assert.ok(!h.seen.types.includes(T.PAIR_START));
  await h.close();
});

test('bad token is an authentication failure', async () => {
  const h = await host();
  await assert.rejects(run({ host: '127.0.0.1', port: h.port, token: 'bad', seconds: 1 }, quiet, yes), { code: P.E.BAD_TOKEN });
  await h.close();
});

test('a different fingerprint is rejected before hello', async () => {
  const h = await host();
  await assert.rejects(run({ host: '127.0.0.1', port: h.port, token: TOKEN, fp: 'ab'.repeat(32), seconds: 1 }, quiet, yes), { code: 'identity_changed' });
  assert.ok(!h.seen.types.includes(T.HELLO));
  await h.close();
});

test('declining the code cancels the pairing', async () => {
  const h = await host();
  await assert.rejects(run({ host: '127.0.0.1', port: h.port, seconds: 1 }, quiet, async () => 'n'), { code: 'pair_cancelled' });
  await h.close();
});

test('protocol mismatch is reported as such', async () => {
  const h = await host({ version: P.PROTOCOL_VERSION + 1 });
  await assert.rejects(run({ host: '127.0.0.1', port: h.port, seconds: 1 }, quiet, yes), { code: P.E.VERSION_MISMATCH });
  await h.close();
});

test('refused connection is reported with the socket error', async () => {
  const h = await host();
  const port = h.port;
  await h.close();
  await assert.rejects(run({ host: '127.0.0.1', port, seconds: 1 }, quiet, yes), { code: 'ECONNREFUSED' });
});
