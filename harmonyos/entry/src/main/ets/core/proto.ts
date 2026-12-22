// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The wire protocol from the HarmonyOS side: the same constants and pairing math as
// shared/protocol.js, Proto.kt and Proto.swift (keep them in step).
import type { Platform } from './platform';

export type Msg = Record<string, any>;

export const VERSION = 1;
export const PORT = 47800;
export const DISCOVERY_PORT = 47801;
export const BEACON_MS = 2000;
export const DEVICE_STALE_MS = 10000;
export const PING_MS = 1000;
export const TIMEOUT_MS = 8000;
export const PHONE_GRACE_MS = 30000;
export const CLIP_MAX_BYTES = 256 * 1024;
export const FILE_CHUNK_BYTES = 64 * 1024;
export const FILE_MAX_BYTES = 16 * 1024 ** 4;
export const MAX_PAYLOAD = 16 * 1024 * 1024;
export const FX_PATH = '/twindesk/fx/';
export const FX_HEADER = 'x-twindesk-fx';
// To the computers this is a phone, as TwinDesk TV is: os android, told apart by hm in beacons and
// 'harmony' in phone.info's caps (shared/ui-kinds.js). So a computer that never heard of HarmonyOS
// still pairs with it.
export const OS = 'android';
export const CAP = 'harmony';
const SAS_LABEL = 'macshare-sas-v1';

export function hex(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}

export function unhex(s: string): Uint8Array {
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

export function isHex(s: any, min: number, max: number): boolean {
  return typeof s === 'string' && s.length >= min && s.length <= max && s.length % 2 === 0 && /^[0-9a-f]+$/.test(s);
}

export function normFingerprint(fp: any): string {
  return typeof fp === 'string' ? fp.replace(/:/g, '').toLowerCase() : '';
}

export function randomHex(p: Platform, bytes: number): string { return hex(p.random(bytes)); }

export function sha256Hex(p: Platform, b: Uint8Array): string {
  const h = p.sha256();
  h.update(b);
  return h.hex();
}

// Pairing commit for our nonce: sha256(nonce bytes), hex.
export function commitOf(p: Platform, nonceHex: string): string { return sha256Hex(p, unhex(nonceHex)); }

// The 6 digits both sides show: sha256(label, certificate's fingerprint, our nonce, theirs), its
// first 4 bytes as a big-endian number, mod 1e6.
export function sasCode(p: Platform, fp: string, nw: string, nm: string): string {
  const h = p.sha256();
  h.update(p.utf8(SAS_LABEL));
  h.update(unhex(normFingerprint(fp)));
  h.update(unhex(nw));
  h.update(unhex(nm));
  const n = parseInt(h.hex().slice(0, 8), 16) % 1000000;
  return ('000000' + n).slice(-6);
}

export function str(v: any, max: number = 500): string { return typeof v === 'string' ? v.slice(0, max) : ''; }

export function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

// A computer this phone paired with.
export interface Host {
  id: string;
  name: string;
  os: string;
  address: string;
  port: number;
  fp: string;
  token: string;
}
