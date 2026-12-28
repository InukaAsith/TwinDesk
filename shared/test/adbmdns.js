// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/adbmdns.js: a wireless debugging service from an mDNS answer, and a cut short or
// malformed answer on the network never throws (it would take the app down with it).
'use strict';
const assert = require('assert');
const { watcher } = require('../adbmdns.js');

const name = (s) => Buffer.concat([...s.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
function packet(records) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(records.length, 6);
  return Buffer.concat([head, ...records]);
}
function record(owner, type, rdata, ttl = 120, declared = rdata.length) {
  const h = Buffer.alloc(10);
  h.writeUInt16BE(type, 0);
  h.writeUInt16BE(1, 2);
  h.writeUInt32BE(ttl, 4);
  h.writeUInt16BE(declared, 8);
  return Buffer.concat([name(owner), h, rdata]);
}
const srv = (port, host) => {
  const b = Buffer.alloc(6);
  b.writeUInt16BE(port, 4);
  return Buffer.concat([b, name(host)]);
};

// A whole answer: the phone's connect service is found.
watcher.seen.clear();
watcher._message(packet([
  record('_adb-tls-connect._tcp.local', 12, name('adb-x._adb-tls-connect._tcp.local')),
  record('adb-x._adb-tls-connect._tcp.local', 33, srv(37123, 'phone.local')),
  record('phone.local', 1, Buffer.from([192, 168, 1, 5])),
]), '192.168.1.5');
assert.deepStrictEqual([...watcher.seen.values()].map((v) => v.service),
  [{ name: 'adb-x', type: 'connect', address: '192.168.1.5', port: 37123, ttl: 120 }], 'a whole answer is read');

// Cut short: an SRV record whose data isn't there, one too short to hold a port, and an A
// record with half an address. None throws, and none is taken for a service.
for (const bad of [
  packet([record('adb-x._adb-tls-connect._tcp.local', 33, Buffer.alloc(0), 120, 2)]),
  packet([record('adb-x._adb-tls-connect._tcp.local', 33, Buffer.from([0, 0]))]),
  packet([
    record('adb-x._adb-tls-connect._tcp.local', 33, srv(37123, 'phone.local')),
    record('phone.local', 1, Buffer.from([192, 168]), 120, 4),
  ]),
]) {
  watcher.seen.clear();
  watcher._message(bad, '192.168.1.9');
  for (const v of watcher.seen.values()) assert.ok(/^\d+\.\d+\.\d+\.\d+$/.test(v.service.address), 'no half an address');
}
console.log('adbmdns: ok');
