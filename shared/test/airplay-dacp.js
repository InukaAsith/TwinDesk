// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The DACP remote-control lookup (shared/airplay/dacp.js): the SRV answer for the sender's
// iTunes_Ctrl_<id> service, and nothing else — a cut-short answer or another service's SRV
// record in the same packet must not throw or be taken for it.
// Run: node shared/test/airplay-dacp.js
'use strict';

const assert = require('assert');
const { srvPort } = require('../airplay/dacp.js');

const name = (s) => Buffer.concat([...s.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
const head = (qd, an) => { const b = Buffer.alloc(12); b.writeUInt16BE(qd, 4); b.writeUInt16BE(an, 6); return b; };
const srv = (owner, port) => {
  const rdata = Buffer.concat([Buffer.from([0, 0, 0, 0]), (() => { const p = Buffer.alloc(2); p.writeUInt16BE(port); return p; })(), name('phone.local')]);
  const fixed = Buffer.alloc(10);
  fixed.writeUInt16BE(33, 0); fixed.writeUInt16BE(1, 2); fixed.writeUInt32BE(120, 4); fixed.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([owner, fixed, rdata]);
};
const WANT = 'iTunes_Ctrl_ABC123._dacp._tcp.local';
const question = Buffer.concat([name(WANT), Buffer.from([0, 33, 0, 1])]);

// The wanted SRV, its owner compressed back to the question, after another service's SRV.
{
  const other = srv(name('Some Speaker._airplay._tcp.local'), 7000);
  const mine = srv(Buffer.from([0xc0, 12]), 3689);
  const pkt = Buffer.concat([head(1, 2), question, other, mine]);
  assert.strictEqual(srvPort(pkt, 'ABC123'), 3689, 'only the sender’s DACP service counts');
  assert.strictEqual(srvPort(Buffer.concat([head(1, 1), question, other]), 'ABC123'), 0, 'another service alone is not it');
}

// A cut-short SRV: the header promises 6 bytes of rdata that never arrive.
{
  const fixed = Buffer.alloc(10);
  fixed.writeUInt16BE(33, 0); fixed.writeUInt16BE(1, 2); fixed.writeUInt16BE(6, 8);
  const pkt = Buffer.concat([head(1, 1), question, Buffer.from([0xc0, 12]), fixed]);
  assert.strictEqual(srvPort(pkt, 'ABC123'), 0, 'a truncated SRV is no answer, not a throw');
}

// Cut-short names: a compression pointer with its second byte missing, a reserved label kind.
{
  const pkt = Buffer.concat([head(0, 1), Buffer.from([0xc0])]);
  assert.strictEqual(srvPort(pkt, 'ABC123'), 0);
  const bad = Buffer.concat([head(0, 1), Buffer.from([0x40, 1, 0x61, 0]), Buffer.alloc(10)]);
  assert.strictEqual(srvPort(bad, 'ABC123'), 0, 'a reserved label kind is not a name');
}

console.log('airplay-dacp: ok');
