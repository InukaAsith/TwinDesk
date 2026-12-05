// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Transport-only proof of concept for client-initiated mode (SPEC2 section 4).
// This computer dials an endpoint that is hosting (Android "Connect with Android", port 47806 by
// default), pairs with the same code check as Link, then exchanges pings both ways for N seconds.
// No listener is opened here; no input, clipboard or file messages are sent.
//
//   node mac/tools/outbound-poc.js <host> [port] [--seconds 60]
//   node mac/tools/outbound-poc.js <host> [port] --id <id> --token <token> --fp <fingerprint>
//
// Prints the id/token/fingerprint after pairing so a re-run can skip the pairing step.
'use strict';

const readline = require('readline');
const WebSocket = require('ws');
const P = require('../../shared/protocol.js');

const T = P.T;
const DEFAULT_PORT = 47806;

function parseArgs(argv) {
  const o = { seconds: 60, port: DEFAULT_PORT };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) o[a.slice(2)] = argv[++i];
    else pos.push(a);
  }
  o.host = pos[0];
  if (pos[1]) o.port = Number(pos[1]);
  o.seconds = Number(o.seconds);
  return o;
}

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(q, (a) => { rl.close(); res(a.trim().toLowerCase()); }));
}

// Resolves {rx, tx, rttMs[], ms, id, token, fp} when the run ends; rejects with {code, message}.
function run(opts, log = console.log, confirm = () => ask('Do both screens show the same code? (y/n) ')) {
  return new Promise((resolve, reject) => {
    const id = opts.id || P.randomHex(16);
    const name = opts.name || 'TwinDesk PoC';
    const stats = { rx: 0, tx: 0, rttMs: [], ms: 0, id, token: opts.token || '', fp: opts.fp || '' };
    const started = Date.now();
    let mode = opts.token ? 'session' : 'pair';
    let nw = null;
    let seenFp = '';
    let lastRx = Date.now();
    const timers = [];
    let done = false;

    const ws = new WebSocket(`wss://${opts.host.includes(':') ? `[${opts.host}]` : opts.host}:${opts.port}`, {
      rejectUnauthorized: false, // self-signed; pinned by fingerprint below
      maxPayload: P.MAX_PAYLOAD,
      handshakeTimeout: 5000,
    });
    const send = (m) => { stats.tx++; ws.send(JSON.stringify(m)); };
    const finish = (err) => {
      if (done) return;
      done = true;
      timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
      stats.ms = Date.now() - started;
      try {
        if (ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify({ t: T.BYE })); ws.close(); } else ws.terminate();
      } catch { /* already closed */ }
      if (err) reject(err); else resolve(stats);
    };
    const fail = (code, message) => finish({ code, message });

    function hello() {
      send({ t: T.HELLO, v: P.PROTOCOL_VERSION, id, name, os: P.OS.MAC, token: stats.token });
      timers.push(setTimeout(() => fail('hello_timeout', 'No welcome after hello'), P.HELLO_TIMEOUT_MS));
    }

    function startHeartbeat() {
      log(`welcome received; exchanging pings for ${opts.seconds}s`);
      const end = Date.now() + opts.seconds * 1000;
      const tap = typeof opts.tap === 'string' && /^\d+,\d+$/.test(opts.tap) ? opts.tap.split(',').map(Number) : null;
      if (tap) { // one tap in screen pixels, through Accessibility on the device
        send({ t: T.PHONE_IN, a: 'd', x: tap[0], y: tap[1] });
        send({ t: T.PHONE_IN, a: 'u', x: tap[0], y: tap[1] });
        log(`sent tap at ${tap[0]},${tap[1]}`);
      }
      timers.push(setInterval(() => {
        if (Date.now() - lastRx > P.TIMEOUT_MS) return fail('timeout', 'Stopped answering');
        if (Date.now() >= end) return finish();
        send({ t: T.PING, ts: Date.now() });
      }, P.PING_MS));
    }

    ws.on('upgrade', (res) => { seenFp = P.normFingerprint(res.socket.getPeerCertificate().fingerprint256); });
    ws.on('error', (e) => fail(e.code || 'error', e.message));
    ws.on('close', () => fail('closed', 'The endpoint closed the connection'));
    ws.on('open', () => {
      log(`connected to ${opts.host}:${opts.port} (fingerprint ${seenFp.slice(0, 16)}…)`);
      if (mode === 'pair') {
        nw = P.randomHex(16);
        return send({ t: T.PAIR_START, v: P.PROTOCOL_VERSION, id, name, os: P.OS.MAC, commit: P.commitOf(nw) });
      }
      if (opts.fp && P.normFingerprint(opts.fp) !== seenFp) return fail('identity_changed', 'Fingerprint differs from the pinned one');
      hello();
    });
    ws.on('message', async (data, isBinary) => {
      if (isBinary) return;
      stats.rx++;
      lastRx = Date.now();
      let m;
      try { m = JSON.parse(String(data)); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      switch (m.t) {
        case T.PAIR_NONCE: {
          if (mode !== 'pair' || !nw || typeof m.nonce !== 'string' || !/^[0-9a-f]{32,128}$/.test(m.nonce)) return fail('bad_message', 'Bad pairing nonce');
          send({ t: T.PAIR_REVEAL, nonce: nw });
          log(`pairing code: ${P.sasCode(seenFp, nw, m.nonce)}   (peer is ${m.os || 'unknown'})`);
          if ((await confirm()).startsWith('y')) send({ t: T.PAIR_CONFIRM });
          else { send({ t: T.PAIR_CANCEL }); fail('pair_cancelled', 'Pairing cancelled'); }
          return;
        }
        case T.PAIR_OK:
          if (mode !== 'pair' || typeof m.token !== 'string' || !m.token) return fail('bad_message', 'Bad pair.ok');
          stats.token = m.token;
          stats.fp = seenFp;
          mode = 'session';
          log(`paired with ${m.macName || 'peer'}. Re-run with: --id ${id} --token ${m.token} --fp ${seenFp}`);
          return hello();
        case T.WELCOME:
          timers.forEach((t) => clearTimeout(t));
          return startHeartbeat();
        case T.ERROR: return fail(m.code || 'error', String(m.message || 'Peer reported an error'));
        case T.PING: return send({ t: T.PONG, ts: m.ts });
        case T.PONG:
          if (typeof m.ts === 'number') stats.rttMs.push(Date.now() - m.ts);
          return;
        default: // peer.key / peer.info and the like: counted, not acted on
      }
    });
  });
}

module.exports = { run, parseArgs, DEFAULT_PORT };

if (require.main === module) {
  const o = parseArgs(process.argv.slice(2));
  if (!o.host) {
    console.error('usage: node mac/tools/outbound-poc.js <host> [port=47806] [--seconds 60] [--id ID --token T --fp FP] [--tap X,Y]');
    process.exit(2);
  }
  run(o).then((s) => {
    const avg = s.rttMs.length ? Math.round(s.rttMs.reduce((a, b) => a + b, 0) / s.rttMs.length) : null;
    console.log(`PoC OK: ${(s.ms / 1000).toFixed(1)}s, sent ${s.tx}, received ${s.rx}, pongs ${s.rttMs.length}, avg rtt ${avg}ms`);
    process.exit(0);
  }, (e) => {
    console.error(`PoC FAILED: ${e.code}: ${e.message}`);
    process.exit(1);
  });
}
