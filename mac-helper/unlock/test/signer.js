// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A stand-in for the phone and the app between (docs/mac-unlock.md), for the tests: a P-256 key made on the spot
// signs what a phone signs, with shared/fullkvm/unlock.js's own message, and goes to the service's app.sock.
//   node signer.js make <file>                    makes a key; prints its line for <uid>.keys
//   node signer.js unlock <file> <app.sock>       a code, signed; prints the service's answer
//   node signer.js wrong <file> <app.sock>        the same, signed with another key
//   node signer.js again <file> <app.sock>        a right yes, then the very same one sent once more
//   node signer.js late <file> <app.sock> <secs>  signs, then sends it <secs> later
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const U = require(path.join(__dirname, '..', '..', '..', 'shared', 'fullkvm', 'unlock.js'));

const newKey = () => crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const line = (pair, id = 'standin-phone-1') => [id, 'fingerprint', Math.floor(Date.now() / 1000), pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), 'Stand-in phone'].join(' ');
const sign = (privateKey, user, nonce) => crypto.sign('sha256', U.message(user, nonce), { key: privateKey, dsaEncoding: 'der' }).toString('base64');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One connection: ask(obj) → the answer.
function connect(sock) {
  return new Promise((resolve, reject) => {
    const s = net.connect(sock);
    const waits = new Map();
    let buf = '', id = 0;
    s.setEncoding('utf8');
    s.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); const w = waits.get(m.id); waits.delete(m.id); if (w) w(m); }
    });
    s.on('error', reject);
    s.on('close', () => { for (const w of waits.values()) w({ ok: false, error: 'closed' }); waits.clear(); });
    s.on('connect', () => resolve({ sock: s, ask: (o) => new Promise((r) => { waits.set(++id, r); s.write(JSON.stringify({ ...o, id }) + '\n'); }), end: () => s.destroy() }));
  });
}

async function yes(c, privateKey, { key = 'standin-phone-1', wait = 0 } = {}) {
  const ch = await c.ask({ cmd: 'unlockChallenge', key });
  if (!ch.ok) return { ...ch, at: 'challenge' };
  const m = { cmd: 'unlockSign', key, nonce: ch.nonce, sig: sign(privateKey, ch.user, ch.nonce) };
  if (wait) await sleep(wait);
  return { ...(await c.ask(m)), sent: m };
}

module.exports = { newKey, line, sign, connect, yes, sleep };

if (require.main === module) (async () => {
  const [what, file, sock, secs] = process.argv.slice(2);
  if (what === 'make') {
    const pair = newKey();
    fs.writeFileSync(file, pair.privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
    return console.log(line(pair));
  }
  const key = what === 'wrong' ? newKey().privateKey : crypto.createPrivateKey(fs.readFileSync(file));
  const c = await connect(sock);
  let r = await yes(c, key, { wait: what === 'late' ? Number(secs) * 1000 : 0 });
  if (what === 'again' && r.ok) r = { first: r.ok, ...(await c.ask(r.sent)) };
  delete r.sent; delete r.id;
  console.log(JSON.stringify(r));
  c.end();
})().catch((e) => { console.log(JSON.stringify({ ok: false, error: e.code || e.message })); });
