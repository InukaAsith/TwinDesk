// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The line to the native shell, which starts this process with three pipes (../shell.h):
//   3  to the shell, in order: {op, …}, or {op, …, s: 1}, which it answers on
//   5  at once, while we wait (Electron's calls that return something), and
//   4  what happens there: {e: 'name', …}, and {r: id, v | err} for a call that takes a while
// Each a u32 (LE) length and JSON.
'use strict';

const fs = require('fs');
const net = require('net');

const OUT = 3, IN = 4, ANSWERS = 5;
const MAX = 256 * 1024 * 1024;

function write(o) {
  const n = Buffer.byteLength(o);
  const b = Buffer.allocUnsafe(4 + n);
  b.writeUInt32LE(n, 0);
  b.write(o, 4);
  for (let at = 0; at < b.length;) at += fs.writeSync(OUT, b, at);
}

function readExactly(n) {
  const b = Buffer.allocUnsafe(n);
  for (let at = 0; at < n;) {
    const got = fs.readSync(ANSWERS, b, at, n - at, null);
    if (!got) throw new Error('the shell is gone');
    at += got;
  }
  return b;
}

let gone = false;
const send = (op, a) => { if (!gone) try { write(JSON.stringify({ op, ...a })); } catch (_) { gone = true; } };

function ask(op, a) {
  if (gone) return null;
  write(JSON.stringify({ op, ...a, s: 1 }));
  const m = JSON.parse(readExactly(readExactly(4).readUInt32LE(0)).toString('utf8'));
  if (m.err) throw new Error(m.err);
  return m.v;
}

let seq = 0;
const waiting = new Map();
const call = (op, a) => new Promise((resolve, reject) => {
  if (gone) return void reject(new Error('the shell is gone'));
  waiting.set(++seq, { resolve, reject });
  send(op, { ...a, i: seq });
});

// onEvent(m) for each thing that happens; onGone() when the shell has.
function listen(onEvent, onGone) {
  const s = new net.Socket({ fd: IN, readable: true, writable: false });
  let parts = [], have = 0, want = 0;
  s.on('data', (d) => {
    parts.push(d);
    have += d.length;
    while (have >= (want || 4)) {
      const all = parts.length === 1 ? parts[0] : Buffer.concat(parts, have);
      const n = want || 4;
      const head = all.subarray(0, n);
      parts = all.length > n ? [all.subarray(n)] : [];
      have -= n;
      if (!want) {
        want = head.readUInt32LE(0);
        if (!want || want > MAX) return void s.destroy(new Error('a bad length'));
        continue;
      }
      want = 0;
      const m = JSON.parse(head.toString('utf8'));
      if (m.r !== undefined) {
        const w = waiting.get(m.r);
        waiting.delete(m.r);
        if (w) m.err ? w.reject(new Error(m.err)) : w.resolve(m.v);
      } else onEvent(m);
    }
  });
  s.on('error', () => {});
  s.on('close', () => { gone = true; onGone(); });
  return s;
}

module.exports = { send, ask, call, listen };
