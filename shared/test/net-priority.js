// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// End-to-end & unit regression tests for direct-bridge priority, discovery ask(address),
// welcome.lan validation, non-destructive pinned-WSS hello {resume} upgrades, backoff/cooldown,
// and lifecycle/tie-break safety.
// Run with: NODE_PATH=/Applications/TwinDesk.app/Contents/Resources/app/node_modules node shared/test/net-priority.js
'use strict';

const assert = require('assert');
const https = require('https');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const WebSocket = require('ws');
const P = require('../protocol.js');
const { Discovery, pickBestAddress } = require('../../mac/discovery.js');
const { Link, wsUrl, isEligibleLanIp } = require('../../mac/mesh/link.js');
const { Server } = require('../../mac/mesh/server.js');
const { Hub } = require('../../mac/mesh/hub.js');
const { LinkManager } = require('../../mac/mesh/links.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, timeoutMs = 4000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fn()) return;
    await wait(15);
  }
  throw new Error('Timed out waiting for condition');
}

function makeSelfSignedCert(dir, cn) {
  const keyPath = path.join(dir, `${cn}.key`);
  const certPath = path.join(dir, `${cn}.crt`);
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', keyPath, '-out', certPath,
    '-days', '2', '-subj', `/CN=${cn}`,
  ], { stdio: 'ignore' });
  const key = fs.readFileSync(keyPath, 'utf8');
  const cert = fs.readFileSync(certPath, 'utf8');
  const der = execFileSync('openssl', ['x509', '-in', certPath, '-outform', 'DER']);
  const fp = P.normFingerprint(require('crypto').createHash('sha256').update(der).digest('hex'));
  return { key, cert, fp };
}

function startWssServer(tlsCreds, onConn) {
  return new Promise((resolve, reject) => {
    const srv = https.createServer({ key: tlsCreds.key, cert: tlsCreds.cert });
    const wss = new WebSocket.Server({ server: srv });
    wss.on('connection', onConn);
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      resolve({
        port: srv.address().port,
        close: () => new Promise((done) => {
          for (const c of wss.clients) c.terminate();
          wss.close(() => srv.close(() => done()));
        }),
      });
    });
  });
}

(async () => {
  // 1. wsUrl IPv6 bracketing
  assert.strictEqual(wsUrl('10.77.44.2', 47800), 'wss://10.77.44.2:47800');
  assert.strictEqual(wsUrl('::1', 47800), 'wss://[::1]:47800');
  assert.strictEqual(wsUrl('fe80::1', 47800), 'wss://[fe80::1]:47800');
  assert.strictEqual(wsUrl('[::1]', 47800), 'wss://[::1]:47800');

  // 1b. Away from home: the peer's addresses from the last session never keep Tailscale from being tried
  {
    const Tailnet = require('../tailnet.js');
    const pick = Tailnet.pick;
    Tailnet.pick = (o) => pick({ ...o, on: true, here: () => ['100.64.0.1'] });
    const link = Object.create(Link.prototype);
    Object.assign(link, { pairing: { macId: 'm', address: '192.168.1.5', port: 47800, tail: ['100.64.0.2'] }, peerLan: ['192.168.1.6'], peerLanPort: 47800,
      badAt: new Set(), upgradeCooldown: new Map(), getIfaces: () => [], rankAddress: () => 2, resolveAddress: () => null, attempt: 1 });
    assert.strictEqual(link._pickDialTarget(null).address, '100.64.0.2');
    assert.notStrictEqual(link._pickDialTarget({ address: '192.168.1.6', port: 47800 }).address, '100.64.0.2', 'seen on this network: no detour');
    link.attempt = 2;
    assert.notStrictEqual(link._pickDialTarget(null).address, '100.64.0.2', 'every other attempt');
    Tailnet.pick = pick;
  }

  // 2. Discovery ranking, stickiness, stale eviction, and ask(address) actual respondent
  {
    const ranks = { '10.77.44.2': 4, '192.168.0.79': 3, '192.168.0.89': 2, '192.168.0.90': 2 };
    const rankFn = (a) => ranks[a] || 1;
    const d = new Discovery({ macId: 'self', macName: 'Self', fp: 'AA' }, 47800, { rankAddress: rankFn });
    const beacon = (id, name, fp, port = 47800) => Buffer.from(JSON.stringify({
      t: P.T.BEACON, v: P.PROTOCOL_VERSION, id, name, port, fp, os: P.OS.MAC,
    }));

    d._onMessage(beacon('peer-a', 'MacBook', 'AA:BB'), { address: '192.168.0.89', port: 47801 });
    assert.strictEqual(d.get('peer-a').address, '192.168.0.89');

    // Thunderbolt beacon upgrades winner
    d._onMessage(beacon('peer-a', 'MacBook', 'AA:BB'), { address: '10.77.44.2', port: 47801 });
    assert.strictEqual(d.get('peer-a').address, '10.77.44.2');

    // Subsequent Wi-Fi beacon does NOT demote Thunderbolt
    d._onMessage(beacon('peer-a', 'MacBook', 'AA:BB'), { address: '192.168.0.89', port: 47801 });
    assert.strictEqual(d.get('peer-a').address, '10.77.44.2');

    // Explicit ask(wifiIp) MUST return the actual respondent at wifiIp (with its own port/fp/name), not cached TB IP!
    let resolved = null;
    d.waiters.set('192.168.0.89', new Set([(dev) => { resolved = dev; d.waiters.delete('192.168.0.89'); }]));
    d._onMessage(beacon('peer-a', 'MacBook-WiFi', 'CC:DD', 47899), { address: '192.168.0.89', port: 47801 });
    assert.ok(resolved);
    assert.strictEqual(resolved.address, '192.168.0.89');
    assert.strictEqual(resolved.port, 47899);
    assert.strictEqual(resolved.fp, P.normFingerprint('CC:DD'));
    assert.strictEqual(resolved.name, 'MacBook-WiFi');
    // Global winner remains Thunderbolt with Thunderbolt's own metadata
    assert.strictEqual(d.get('peer-a').address, '10.77.44.2');
    assert.strictEqual(d.get('peer-a').port, 47800);

    // Equal-rank stickiness
    d._onMessage(beacon('peer-b', 'PeerB', '11:22'), { address: '192.168.0.89', port: 47801 });
    d._onMessage(beacon('peer-b', 'PeerB', '11:22'), { address: '192.168.0.90', port: 47801 });
    assert.strictEqual(d.get('peer-b').address, '192.168.0.89');

    // Stale Thunderbolt address falls back to still-fresh Wi-Fi on prune
    d.get('peer-a').addrs.get('10.77.44.2').lastSeen = Date.now() - P.DEVICE_STALE_MS - 1000;
    d._prune();
    assert.strictEqual(d.get('peer-a').address, '192.168.0.89');

    // _rerankAll promotes when hardware-port classification arrives asynchronously
    d._onMessage(beacon('peer-c', 'PeerC', '33:44'), { address: '192.168.0.89', port: 47801 });
    d._onMessage(beacon('peer-c', 'PeerC', '33:44'), { address: '10.88.0.2', port: 47801 });
    assert.strictEqual(d.get('peer-c').address, '192.168.0.89'); // 10.88.0.2 ranked 1 initially
    ranks['10.88.0.2'] = 4; // simulate networksetup completing
    let rerankChanged = false;
    d.once('change', () => { rerankChanged = true; });
    d._rerankAll();
    assert.strictEqual(d.get('peer-c').address, '10.88.0.2');
    assert.strictEqual(rerankChanged, true);

    // Candidate storage per peer is bounded (<= 16)
    for (let i = 1; i <= 25; i++) {
      d._onMessage(beacon('peer-many', 'Many', '55:66'), { address: `192.168.1.${i}`, port: 47801 });
    }
    assert.ok(d.get('peer-many').addrs.size <= 16);
    d.stop();
  }

  // 3. Strict welcome.lan validation (malformed, loopback, self, routed, multicast, cap at 8, clear when absent)
  {
    const ifaces = {
      lo0: [{ family: 'IPv4', address: '127.0.0.1', netmask: '255.0.0.0', internal: true }],
      bridge0: [{ family: 'IPv4', address: '10.77.44.1', netmask: '255.255.255.252', internal: false }],
      en0: [{ family: 'IPv4', address: '192.168.0.199', netmask: '255.255.255.0', internal: false }],
    };
    const selfSet = new Set(['127.0.0.1', '10.77.44.1', '192.168.0.199']);
    assert.strictEqual(isEligibleLanIp('10.77.44.2', selfSet, ifaces), true);
    assert.strictEqual(isEligibleLanIp('192.168.0.89', selfSet, ifaces), true);
    assert.strictEqual(isEligibleLanIp('10.77.44.1', selfSet, ifaces), false, 'reject self');
    assert.strictEqual(isEligibleLanIp('127.0.0.1', selfSet, ifaces), false, 'reject loopback');
    assert.strictEqual(isEligibleLanIp('127.0.0.2', selfSet, ifaces), false, 'reject loopback range');
    assert.strictEqual(isEligibleLanIp('256.77.44.2', selfSet, ifaces), false, 'reject invalid octet');
    assert.strictEqual(isEligibleLanIp('999.1.1.1', selfSet, ifaces), false, 'reject wrapped octet');
    assert.strictEqual(isEligibleLanIp('8.8.8.8', selfSet, ifaces), false, 'reject routed/off-link');
    assert.strictEqual(isEligibleLanIp('224.0.0.1', selfSet, ifaces), false, 'reject multicast');
    assert.strictEqual(isEligibleLanIp('0.0.0.0', selfSet, ifaces), false, 'reject unspecified');

    const link = new Link({
      device: { id: 'a', name: 'A' },
      getIfaces: () => ifaces,
      store: { load: () => ({ macId: 'b', macName: 'B', address: '192.168.0.89', port: 47800, fp: 'AA', token: 't', os: P.OS.MAC }), save() {}, clear() {} },
    });
    const list = ['127.0.0.1', '10.77.44.1', '256.0.0.1', '8.8.8.8', '10.77.44.2', '10.77.44.2'];
    for (let i = 10; i <= 25; i++) list.push(`192.168.0.${i}`);
    link._cleanPeerLan(list, 47800);
    assert.strictEqual(link.peerLan.length, 8, 'capped at 8');
    assert.strictEqual(link.peerLan[0], '10.77.44.2');
    assert.ok(!link.peerLan.includes('127.0.0.1'));
    assert.ok(!link.peerLan.includes('10.77.44.1'));
    assert.ok(!link.peerLan.includes('8.8.8.8'));
    // Absent welcome.lan clears stale peerLan
    link._cleanPeerLan(undefined, undefined);
    assert.deepStrictEqual(link.peerLan, []);
    link.destroy();
  }

  // Real in-memory TLS/WSS integration tests (in a temporary directory under scratch or os.tmpdir — use scratch!)
  const certDir = fs.mkdtempSync(path.join(__dirname, '.tmp-netprio-'));
  try {
    const goodCert = makeSelfSignedCert(certDir, 'twindesk-good');
    const badCert = makeSelfSignedCert(certDir, 'twindesk-rogue');

    // 4. Non-destructive pinned-WSS hello {resume} upgrade:
    //    - Active session on low-rank address (127.0.0.1) upgrades to high-rank (localhost) with ZERO 'closed' event
    //    - Old socket closes cleanly after promotion
    //    - Pairing persists the new address/port only after authenticated welcome {resumed: true}
    //    - Messages continue flowing seamlessly over the upgraded socket
    {
      const resumeKey = 'deadbeefcafebabe0123456789abcdef';
      let primaryClosed = false;
      let resumeHelloSeen = null;
      let upgradedWs = null;

      const lowSrv = await startWssServer(goodCert, (ws) => {
        ws.on('close', () => { primaryClosed = true; });
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.t === P.T.HELLO) {
            ws.send(JSON.stringify({
              t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: 'peer-b', macName: 'PeerB',
              os: P.OS.MAC, mesh: 1, resume: resumeKey,
            }));
          }
        });
      });

      const highSrv = await startWssServer(goodCert, (ws) => {
        upgradedWs = ws;
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.t === P.T.HELLO) {
            resumeHelloSeen = msg;
            ws.send(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, resumed: true }));
          }
        });
      });

      const saved = [];
      let seenAddr = null;
      let closedCount = 0;
      let transportCount = 0;
      const gotMessages = [];

      const link = new Link({
        device: { id: 'self-a', name: 'SelfA' },
        resolveAddress: () => seenAddr,
        rankAddress: (addr) => (addr === '127.0.0.1' ? 2 : addr === 'localhost' ? 4 : 1),
        store: {
          load: () => ({ macId: 'peer-b', macName: 'PeerB', address: '127.0.0.1', port: lowSrv.port, fp: goodCert.fp, token: 'tok', os: P.OS.MAC }),
          save: (p) => saved.push({ address: p.address, port: p.port }),
          clear() {},
        },
      });
      link.on('closed', () => closedCount++);
      link.on('transport', () => transportCount++);
      link.on('message', (m) => gotMessages.push(m));
      link.start();

      await waitUntil(() => link.authed);
      assert.strictEqual(link.ws.address, '127.0.0.1');
      assert.strictEqual(closedCount, 0);

      // Now higher-rank candidate appears
      seenAddr = { address: 'localhost', port: highSrv.port };
      assert.strictEqual(link.upgradeIfBetter(seenAddr), true);
      await waitUntil(() => link.ws && link.ws.address === 'localhost' && primaryClosed);

      assert.strictEqual(closedCount, 0, 'non-destructive resume must NOT emit closed (preserves selection & file transfers)');
      assert.strictEqual(transportCount, 1, 'transport event emitted on promotion');
      assert.ok(resumeHelloSeen && resumeHelloSeen.resume === resumeKey);
      assert.strictEqual(link.pairing.address, 'localhost');
      assert.strictEqual(link.pairing.port, highSrv.port);
      assert.ok(saved.some((s) => s.address === 'localhost' && s.port === highSrv.port));

      // Live messages immediately flow over the promoted socket
      upgradedWs.send(JSON.stringify({ t: 'test.ping', ok: 1 }));
      await waitUntil(() => gotMessages.length === 1);
      assert.strictEqual(gotMessages[0].t, 'test.ping');

      link.destroy();
      await lowSrv.close();
      await highSrv.close();
    }

    // 5. Wrong certificate on higher-rank candidate:
    //    - Original session stays alive (0 disconnects, 0 token/resume sent to rogue)
    //    - Rogue endpoint added to badAt and NOT retried on repeated upgradeIfBetter calls
    {
      const resumeKey = '11223344556677889900aabbccddeeff';
      let rogueGotMessage = false;
      let rogueConns = 0;

      const lowSrv = await startWssServer(goodCert, (ws) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.t === P.T.HELLO) {
            ws.send(JSON.stringify({
              t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: 'peer-b', macName: 'PeerB',
              os: P.OS.MAC, mesh: 1, resume: resumeKey,
            }));
          }
        });
      });

      const rogueSrv = await startWssServer(badCert, (ws) => {
        rogueConns++;
        ws.on('message', () => { rogueGotMessage = true; });
      });

      let closedCount = 0;
      const seenAddr = { address: 'localhost', port: rogueSrv.port };
      const link = new Link({
        device: { id: 'self-a', name: 'SelfA' },
        resolveAddress: () => seenAddr,
        rankAddress: (addr) => (addr === '127.0.0.1' ? 2 : addr === 'localhost' ? 4 : 1),
        store: {
          load: () => ({ macId: 'peer-b', macName: 'PeerB', address: '127.0.0.1', port: lowSrv.port, fp: goodCert.fp, token: 'tok', os: P.OS.MAC }),
          save() {},
          clear() {},
        },
      });
      link.on('closed', () => closedCount++);
      // Connect initially to 127.0.0.1 (force stored first, then probe rogue)
      link._connect('session', { address: '127.0.0.1', port: lowSrv.port, fromSeen: false });
      await waitUntil(() => link.authed);
      // _onWelcome automatically tries upgradeIfBetter() against seenAddr (rogue)
      await waitUntil(() => link.badAt.has(`localhost:${rogueSrv.port}`));
      await wait(50);

      assert.strictEqual(closedCount, 0, 'wrong cert must NOT drop the healthy session');
      assert.strictEqual(link.authed, true);
      assert.strictEqual(link.ws.address, '127.0.0.1');
      assert.strictEqual(rogueGotMessage, false, 'must NOT send hello/resume/token before pinning check');
      assert.strictEqual(rogueConns, 1);
      // Repeated upgradeIfBetter does NOT retry badAt endpoint (no retry loop!)
      assert.strictEqual(link.upgradeIfBetter(seenAddr), false);

      link.destroy();
      await lowSrv.close();
      await rogueSrv.close();
    }

    // 6. Legacy peer without resumeKey: skips live upgrade cleanly without dropping session
    {
      const lowSrv = await startWssServer(goodCert, (ws) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.t === P.T.HELLO) {
            ws.send(JSON.stringify({
              t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: 'peer-old', macName: 'OldPeer', os: P.OS.MAC,
            }));
          }
        });
      });
      const seenAddr = { address: 'localhost', port: lowSrv.port + 1 };
      const link = new Link({
        device: { id: 'self-a', name: 'SelfA' },
        resolveAddress: () => seenAddr,
        rankAddress: (addr) => (addr === '127.0.0.1' ? 2 : addr === 'localhost' ? 4 : 1),
        store: {
          load: () => ({ macId: 'peer-old', macName: 'OldPeer', address: '127.0.0.1', port: lowSrv.port, fp: goodCert.fp, token: 'tok', os: P.OS.MAC }),
          save() {},
          clear() {},
        },
      });
      link._connect('session', { address: '127.0.0.1', port: lowSrv.port, fromSeen: false });
      await waitUntil(() => link.authed);
      assert.strictEqual(link.upgradeIfBetter(seenAddr), false, 'legacy peer without resumeKey must not drop session');
      assert.strictEqual(link.pending, null);
      link.destroy();
      await lowSrv.close();
    }

    // 7. Cooldown retention across fallback sessions + failed TLS/WSS upgrade preserves session + retries after cooldown
    {
      const resumeKey = 'fedcba98765432100123456789abcdef';
      let highAttempts = 0;
      let allowResume = false;
      const lowSrv = await startWssServer(goodCert, (ws) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.t === P.T.HELLO) {
            ws.send(JSON.stringify({
              t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: 'peer-b', macName: 'PeerB',
              os: P.OS.MAC, mesh: 1, resume: resumeKey,
            }));
          }
        });
      });
      const highSrv = await startWssServer(goodCert, (ws) => {
        highAttempts++;
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.t === P.T.HELLO) {
            if (!allowResume) return ws.close(); // simulate WSS/hello failure
            ws.send(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, resumed: true }));
          }
        });
      });
      let closedCount = 0;
      const seenAddr = { address: 'localhost', port: highSrv.port };
      const link = new Link({
        device: { id: 'self-a', name: 'SelfA' },
        resolveAddress: () => seenAddr,
        rankAddress: (addr) => (addr === '127.0.0.1' ? 2 : addr === 'localhost' ? 4 : 1),
        upgradeCooldownMs: 120,
        upgradeTimeoutMs: 500,
        store: {
          load: () => ({ macId: 'peer-b', macName: 'PeerB', address: '127.0.0.1', port: lowSrv.port, fp: goodCert.fp, token: 'tok', os: P.OS.MAC }),
          save() {},
          clear() {},
        },
      });
      link.on('closed', () => closedCount++);
      link._connect('session', { address: '127.0.0.1', port: lowSrv.port, fromSeen: false });
      await waitUntil(() => link.authed);
      await waitUntil(() => highAttempts === 1 && !link.pending);
      assert.strictEqual(closedCount, 0, 'failed upgrade must NOT drop session');
      assert.strictEqual(link.upgradeIfBetter(seenAddr), false, 'cooled down immediately after failure');
      // _pickDialTarget respects cooldown and returns stored 127.0.0.1
      assert.strictEqual(link._pickDialTarget(seenAddr).address, '127.0.0.1');

      // Now allow resume; bounded retry timer should automatically retry after cooldown and succeed!
      allowResume = true;
      await waitUntil(() => link.ws && link.ws.address === 'localhost', 2000);
      assert.strictEqual(closedCount, 0);
      assert.ok(highAttempts >= 2);

      link.destroy();
      await lowSrv.close();
      await highSrv.close();
    }

    // 8. Late probe cancellation & blocked() ordering (no destroying healthy socket when blocked)
    {
      const resumeKey = '00112233445566778899aabbccddeeff';
      let sendHighWelcome = null;
      const lowSrv = await startWssServer(goodCert, (ws) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.t === P.T.HELLO) {
            ws.send(JSON.stringify({
              t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: 'peer-b', macName: 'PeerB',
              os: P.OS.MAC, mesh: 1, resume: resumeKey,
            }));
          }
        });
      });
      const highSrv = await startWssServer(goodCert, (ws) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data));
          if (msg.t === P.T.HELLO) {
            sendHighWelcome = () => ws.send(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, resumed: true }));
          }
        });
      });
      let isBlocked = false;
      let seenAddr = { address: 'localhost', port: highSrv.port };
      const link = new Link({
        device: { id: 'self-a', name: 'SelfA' },
        blocked: () => isBlocked,
        resolveAddress: () => seenAddr,
        rankAddress: (addr) => (addr === '127.0.0.1' ? 2 : addr === 'localhost' ? 4 : 1),
        store: {
          load: () => ({ macId: 'peer-b', macName: 'PeerB', address: '127.0.0.1', port: lowSrv.port, fp: goodCert.fp, token: 'tok', os: P.OS.MAC }),
          save() {},
          clear() {},
        },
      });
      link._connect('session', { address: '127.0.0.1', port: lowSrv.port, fromSeen: false });
      await waitUntil(() => link.authed && sendHighWelcome);

      // Candidate disappears before welcome.resumed arrives -> promotion aborted, original session stays!
      seenAddr = null;
      sendHighWelcome();
      await waitUntil(() => link.pending === null);
      assert.strictEqual(link.ws.address, '127.0.0.1', 'disappeared candidate must not be promoted');
      assert.strictEqual(link.authed, true);

      // blocked() during _connect must NOT close an active working socket
      isBlocked = true;
      const beforeWs = link.ws;
      link._connect('session', { address: '127.0.0.1', port: lowSrv.port, fromSeen: false });
      assert.strictEqual(link.ws, beforeWs, 'blocked _connect must not close existing socket');
      assert.strictEqual(link.authed, true);

      link.destroy();
      await lowSrv.close();
      await highSrv.close();
    }

    // 9. Three-device Hub selection preservation across non-destructive upgrade
    {
      const resumeKey = 'aa11bb22cc33dd44ee55ff6677889900';
      const srvB1 = await startWssServer(goodCert, (ws) => {
        ws.on('message', (d) => {
          const m = JSON.parse(String(d));
          if (m.t === P.T.HELLO) ws.send(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: 'peer-b', macName: 'PeerB', os: P.OS.MAC, mesh: 1, resume: resumeKey }));
        });
      });
      const srvB2 = await startWssServer(goodCert, (ws) => {
        ws.on('message', (d) => {
          const m = JSON.parse(String(d));
          if (m.t === P.T.HELLO) ws.send(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, resumed: true }));
        });
      });
      const srvC = await startWssServer(goodCert, (ws) => {
        ws.on('message', (d) => {
          const m = JSON.parse(String(d));
          if (m.t === P.T.HELLO) ws.send(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: 'peer-c', macName: 'PeerC', os: P.OS.MAC, mesh: 1, resume: 'cc'.repeat(16) }));
        });
      });
      const entries = [
        { macId: 'peer-b', macName: 'PeerB', os: P.OS.MAC, address: '127.0.0.1', port: srvB1.port, fp: goodCert.fp, token: 'tb' },
        { macId: 'peer-c', macName: 'PeerC', os: P.OS.MAC, address: '127.0.0.1', port: srvC.port, fp: goodCert.fp, token: 'tc' },
      ];
      let seenB = null;
      const lm = new LinkManager({
        device: { id: 'self-a', name: 'SelfA' },
        storage: { read: () => entries, write() {} },
        resolveAddress: (id) => (id === 'peer-b' ? seenB : null),
      });
      // Override rankAddress on peer-b's link for local test
      lm.get('peer-b').rankAddress = (a) => (a === '127.0.0.1' ? 2 : a === 'localhost' ? 4 : 1);
      const hub = new Hub({ device: { id: 'self-a', name: 'SelfA' }, links: lm });
      lm.start();
      await waitUntil(() => lm.get('peer-b').authed && lm.get('peer-c').authed);
      hub.select('peer-b');
      assert.strictEqual(hub.selectedId, 'peer-b');

      // Upgrade peer-b while peer-c is also connected: selection MUST remain peer-b!
      seenB = { address: 'localhost', port: srvB2.port };
      lm.checkBetterAddresses();
      await waitUntil(() => lm.get('peer-b').ws && lm.get('peer-b').ws.address === 'localhost');
      assert.strictEqual(hub.selectedId, 'peer-b', 'upgrading B must keep B selected when C is connected');

      lm.close();
      await srvB1.close();
      await srvB2.close();
      await srvC.close();
    }
  } finally {
    fs.rmSync(certDir, { recursive: true, force: true });
  }

  console.log('net-priority: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
