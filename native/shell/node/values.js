// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What goes between a page and the engine, as JSON (page/bridge.js, the other end): bytes as base64, and
// what JSON has no word for. Copies, as a message does: neither side sees the other's later changes.
'use strict';

function enc(v, depth = 0) {
  if (v === undefined) return { $u: 1 };
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
  if (typeof v === 'bigint') return { $i: String(v) };
  if (typeof v !== 'object' || depth > 60) throw new Error('An object could not be cloned.');
  if (v instanceof ArrayBuffer) return { $b: Buffer.from(v).toString('base64'), a: 1 };
  if (ArrayBuffer.isView(v)) return { $b: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') };
  if (v instanceof Date) return { $d: v.getTime() };
  if (v instanceof Error) return { message: v.message, name: v.name };
  if (Array.isArray(v)) return Array.from(v, (x) => enc(x, depth + 1));
  if (v instanceof Set || v instanceof Map) return enc([...v], depth + 1);
  const out = {};
  for (const k of Object.keys(v)) if (v[k] !== undefined) out[k] = enc(v[k], depth + 1);
  return out;
}

function dec(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(dec);
  if (typeof v.$b === 'string') {
    const b = Buffer.from(v.$b, 'base64');
    const u = new Uint8Array(b.length); // its own memory, not Node's shared pool
    u.set(b);
    return v.a ? u.buffer : u;
  }
  if (v.$u === 1) return undefined;
  if (typeof v.$n === 'string') return Number(v.$n);
  if (typeof v.$d === 'number') return new Date(v.$d);
  if (typeof v.$i === 'string') return BigInt(v.$i);
  const out = {};
  for (const k of Object.keys(v)) Object.defineProperty(out, k, { value: dec(v[k]), enumerable: true, configurable: true, writable: true }); // a "__proto__" stays a plain key
  return out;
}

module.exports = { enc, dec };
