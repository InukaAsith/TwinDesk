// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One file's bytes as one HTTPS request to the computer, pinned to its certificate (fast files,
// shared/fastfile.js): GET what it sends, PUT what we send.
import type { Platform, Sock } from './platform';
import { concat, FX_HEADER, FX_PATH } from './proto';

export interface Endpoint { address: string; port: number; fp: string; token: string }

export class Transfer {
  private sock: Sock;
  private p: Platform;
  private to: Endpoint;
  private stop: ((e: Error) => void) | null = null;
  private gone = '';

  constructor(p: Platform, to: Endpoint) {
    this.p = p;
    this.to = to;
    this.sock = p.sock();
  }

  cancel(): void { this.fail('cancelled'); }

  private fail(why: string): void {
    if (!this.gone) this.gone = why || 'closed';
    this.sock.close();
    if (this.stop) this.stop(new Error(this.gone));
  }

  private async start(method: string, id: string, extra: string): Promise<void> {
    const fp = await this.sock.connect(this.to.address, this.to.port, 5000);
    if (fp !== this.to.fp) { this.sock.close(); throw new Error('identity'); }
    if (this.gone) { this.sock.close(); throw new Error(this.gone); }
    const host = this.to.address.indexOf(':') >= 0 ? `[${this.to.address}]` : this.to.address;
    await this.sock.write(this.p.utf8(`${method} ${FX_PATH}${encodeURIComponent(id)} HTTP/1.1\r\nHost: ${host}:${this.to.port}\r\n${FX_HEADER}: ${this.to.token}\r\nConnection: close\r\n${extra}\r\n`));
  }

  // onBytes is waited for in turn, so a slow disk never loses the order.
  async get(id: string, size: number, onBytes: (b: Uint8Array) => Promise<void>): Promise<void> {
    let head: Uint8Array = new Uint8Array(0), inBody = false, got = 0;
    let work: Promise<void> = Promise.resolve();
    let idle = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        this.stop = reject;
        const beat = () => { clearTimeout(idle as any); idle = setTimeout(() => this.fail('no answer'), 30000) as any; };
        beat();
        const body = (b: Uint8Array) => {
          got += b.length;
          if (got > size) return this.fail('more than offered');
          if (b.length) work = work.then(() => (this.gone ? undefined : onBytes(b)));
          work.catch((e: Error) => this.fail(e.message));
          if (got === size) work.then(resolve, reject);
        };
        this.sock.onData = (b: Uint8Array) => {
          if (this.gone) return;
          beat();
          if (inBody) return body(b);
          head = concat(head, b);
          const e = headEnd(head);
          if (e < 0) { if (head.length > 16384) this.fail('bad answer'); return; }
          const code = status(this.p.text(head.subarray(0, e)));
          if (code !== 200) return this.fail(`HTTP ${code}`);
          inBody = true;
          body(head.subarray(e + 4));
        };
        this.sock.onClose = (why: string) => { if (!inBody || got < size) this.fail(why || 'closed'); };
        this.start('GET', id, '').catch(reject);
      });
    } finally {
      clearTimeout(idle as any);
      this.stop = null;
      this.sock.close();
    }
  }

  // next() gives the bytes in order, an empty array at the end.
  async put(id: string, size: number, next: () => Promise<Uint8Array>): Promise<void> {
    let timer = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        this.stop = reject;
        let head: Uint8Array = new Uint8Array(0);
        this.sock.onData = (b: Uint8Array) => {
          head = concat(head, b);
          const e = headEnd(head);
          if (e < 0) return;
          const code = status(this.p.text(head.subarray(0, e)));
          if (code === 200) resolve(); else this.fail(`HTTP ${code}`);
        };
        this.sock.onClose = (why: string) => this.fail(why);
        const run = async () => {
          await this.start('PUT', id, `Content-Type: application/octet-stream\r\nContent-Length: ${size}\r\n`);
          for (;;) {
            if (this.gone) throw new Error(this.gone);
            const b = await next();
            if (b.length === 0) break;
            await this.sock.write(b);
          }
          timer = setTimeout(() => this.fail('no answer'), 30000) as any;
        };
        run().catch(reject);
      });
    } finally {
      clearTimeout(timer as any);
      this.stop = null;
      this.sock.close();
    }
  }
}

function headEnd(b: Uint8Array): number {
  for (let i = 0; i + 3 < b.length; i++) if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) return i;
  return -1;
}

function status(head: string): number {
  const m = /^HTTP\/1\.[01] (\d{3})/.exec(head);
  return m ? Number(m[1]) : 0;
}
