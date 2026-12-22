// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A WebSocket client (RFC 6455) over the platform's TLS socket. HarmonyOS's own WebSocket never
// says which certificate the other end showed, and the pairing code and the pin are made of it.
import type { Platform, Sock } from './platform';
import { concat, MAX_PAYLOAD } from './proto';

const EMPTY = new Uint8Array(0);

export class Ws {
  onText: (s: string) => void = () => {};
  onClose: (why: string) => void = () => {};
  queued = 0; // bytes given to the socket and not yet taken
  private p: Platform;
  private sock: Sock;
  private chunks: Uint8Array[] = []; // received and not yet read
  private have = 0;
  private parts: Uint8Array[] = []; // a fragmented message so far
  private partBytes = 0;
  private open = false;
  private closed = false;
  private upgraded: (() => void) | null = null;
  private failed: ((e: Error) => void) | null = null;

  constructor(p: Platform) {
    this.p = p;
    this.sock = p.sock();
    this.sock.onData = (b: Uint8Array) => this.feed(b);
    this.sock.onClose = (why: string) => this.end(why);
  }

  // check(fingerprint) false: nothing at all is sent, 'identity'.
  async connect(address: string, port: number, timeoutMs: number, check: (fp: string) => boolean): Promise<void> {
    const fp = await this.sock.connect(address, port, timeoutMs);
    if (this.closed) throw new Error('closed');
    if (!check(fp)) { this.close(); throw new Error('identity'); }
    const host = address.indexOf(':') >= 0 ? `[${address}]` : address;
    const key = this.p.base64(this.p.random(16));
    const done = new Promise<void>((resolve, reject) => { this.upgraded = resolve; this.failed = reject; });
    const timer = setTimeout(() => this.end('No answer'), timeoutMs);
    try {
      await this.sock.write(this.p.utf8(`GET / HTTP/1.1\r\nHost: ${host}:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`));
      await done;
    } finally { clearTimeout(timer); }
  }

  send(s: string): boolean { return this.frame(1, this.p.utf8(s)); }

  close(): void {
    if (this.closed) return;
    if (this.open) this.frame(8, new Uint8Array([3, 232])); // 1000
    this.closed = true;
    this.open = false;
    if (this.failed) this.failed(new Error('closed'));
    // The goodbye goes out first.
    const s = this.sock;
    setTimeout(() => s.close(), 50);
  }

  private end(why: string): void {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    this.sock.close();
    if (this.failed) this.failed(new Error(why || 'closed'));
    this.onClose(why);
  }

  private frame(op: number, body: Uint8Array): boolean {
    if (!this.open || this.closed) return false;
    const n = body.length;
    const head = n < 126 ? 2 : n < 65536 ? 4 : 10;
    const f = new Uint8Array(head + 4 + n);
    f[0] = 0x80 | op;
    if (n < 126) f[1] = 0x80 | n;
    else if (n < 65536) { f[1] = 0x80 | 126; f[2] = n >> 8; f[3] = n & 255; }
    else { f[1] = 0x80 | 127; f[6] = (n >>> 24) & 255; f[7] = (n >>> 16) & 255; f[8] = (n >>> 8) & 255; f[9] = n & 255; }
    const mask = this.p.random(4);
    f.set(mask, head);
    const at = head + 4;
    for (let i = 0; i < n; i++) f[at + i] = body[i] ^ mask[i & 3];
    this.queued += f.length;
    this.sock.write(f).then(() => { this.queued -= f.length; }, (e: Error) => { this.queued -= f.length; this.end(e.message); });
    return true;
  }

  // ---- in ----

  private feed(b: Uint8Array): void {
    if (this.closed || b.length === 0) return;
    this.chunks.push(b);
    this.have += b.length;
    if (!this.open && !this.head()) return;
    while (!this.closed && this.next()) { /* every whole frame */ }
  }

  private peek(n: number): Uint8Array {
    while (this.chunks.length > 1 && this.chunks[0].length < n) {
      // Joined at once, not two by two: a big message comes in hundreds of pieces.
      let len = 0, k = 0;
      while (k < this.chunks.length && len < n) len += this.chunks[k++].length;
      const all = new Uint8Array(len);
      let at = 0;
      for (let i = 0; i < k; i++) { all.set(this.chunks[i], at); at += this.chunks[i].length; }
      this.chunks.splice(0, k, all);
    }
    return this.chunks.length ? this.chunks[0] : EMPTY;
  }

  private skip(n: number): void {
    this.have -= n;
    const c = this.chunks[0];
    if (c.length === n) this.chunks.shift();
    else this.chunks[0] = c.subarray(n);
  }

  // The answer to the upgrade.
  private head(): boolean {
    const b = this.peek(this.have);
    let e = -1;
    for (let i = 0; i + 3 < b.length; i++) if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) { e = i; break; }
    if (e < 0) {
      if (b.length > 16384) this.end('Not TwinDesk');
      return false;
    }
    const line = this.p.text(b.subarray(0, e)).split('\r\n')[0];
    if (!/^HTTP\/1\.1 101\b/.test(line)) { this.end('Not TwinDesk'); return false; }
    this.skip(e + 4);
    this.open = true;
    this.failed = null;
    if (this.upgraded) this.upgraded();
    return this.have > 0;
  }

  private next(): boolean {
    if (this.have < 2) return false;
    let b = this.peek(2);
    let n = b[1] & 127;
    const head = n === 126 ? 4 : n === 127 ? 10 : 2;
    if (this.have < head) return false;
    b = this.peek(head);
    if (n === 126) n = (b[2] << 8) | b[3];
    else if (n === 127) {
      n = 0;
      for (let i = 2; i < 10; i++) n = n * 256 + b[i];
    }
    // A server never masks, and nothing here has reserved bits.
    if ((b[0] & 0x70) !== 0 || (b[1] & 0x80) !== 0) { this.end('bad frame'); return false; }
    if (n + this.partBytes > MAX_PAYLOAD) { this.end('too big'); return false; }
    if (this.have < head + n) return false;
    b = this.peek(head + n);
    const fin = (b[0] & 0x80) !== 0, op = b[0] & 15;
    const body = b.subarray(head, head + n);
    this.skip(head + n);
    if (op === 8) { this.frame(8, body); this.end(''); return false; }
    if (op === 9) { this.frame(10, body); return true; }
    if (op === 10) return true;
    if (op > 2) { this.end('bad frame'); return false; }
    if (fin && this.parts.length === 0) { if (op === 1) this.onText(this.p.text(body)); return true; }
    this.parts.push(body);
    this.partBytes += n;
    if (fin) {
      let all = EMPTY;
      if (this.parts.length === 2) all = concat(this.parts[0], this.parts[1]);
      else {
        all = new Uint8Array(this.partBytes);
        let at = 0;
        for (const x of this.parts) { all.set(x, at); at += x.length; }
      }
      this.parts = [];
      this.partBytes = 0;
      this.onText(this.p.text(all));
    }
    return true;
  }
}
