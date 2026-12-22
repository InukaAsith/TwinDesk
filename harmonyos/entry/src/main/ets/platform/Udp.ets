// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Discovery's socket (core/nearby.ts): UDP 47801, sent to every network's broadcast address.
import { util } from '@kit.ArkTS';
import { connection, socket } from '@kit.NetworkKit';
import { DISCOVERY_PORT } from '../core/proto';
import { why } from './System';

const RETRY_MS = 5000;

export class Udp {
  onText: (text: string, address: string, port: number) => void = () => {};
  onUp: () => void = () => {};
  private s: socket.UDPSocket | null = null;
  private running: boolean = false;
  private timer: number = 0;
  private log: (s: string) => void;
  private enc: util.TextEncoder = new util.TextEncoder();
  private dec: util.TextDecoder = util.TextDecoder.create('utf-8');

  constructor(log: (s: string) => void) { this.log = log; }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.bind();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
    this.shut();
  }

  private shut(): void {
    const s: socket.UDPSocket | null = this.s;
    this.s = null;
    if (s) { s.off('message'); s.off('error'); s.close().catch(() => {}); }
  }

  private async bind(): Promise<void> {
    const s: socket.UDPSocket = socket.constructUDPSocketInstance();
    s.on('message', (m: socket.SocketMessageInfo) => {
      if (this.s === s && m.message.byteLength <= 8192) this.onText(this.dec.decodeToString(new Uint8Array(m.message)), m.remoteInfo.address, m.remoteInfo.port);
    });
    s.on('error', (e: Error) => { if (this.s === s) this.again(why(e)); });
    try {
      await s.bind({ address: '0.0.0.0', port: DISCOVERY_PORT, family: 1 });
      await s.setExtraOptions({ broadcast: true, reuseAddress: true });
      if (!this.running) { s.close().catch(() => {}); return; }
      this.s = s;
      this.onUp();
    } catch (e) {
      s.close().catch(() => {});
      this.again(why(e as Error));
    }
  }

  private again(reason: string): void {
    this.log(`discovery: ${reason}`);
    this.shut();
    if (!this.running) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.running && !this.s) this.bind(); }, RETRY_MS);
  }

  // address '': everyone on the network
  send(text: string, address: string, port: number): void {
    const s: socket.UDPSocket | null = this.s;
    if (!s) return;
    const data = this.enc.encodeInto(text).buffer as ArrayBuffer;
    const to = address ? [address] : this.broadcasts();
    for (const a of to) {
      // A network without a broadcast address refuses: the others still get it.
      s.send({ data: data, address: { address: a, port: address ? port : DISCOVERY_PORT, family: 1 } }).catch(() => {});
    }
  }

  private broadcasts(): string[] {
    const out: string[] = ['255.255.255.255'];
    try {
      for (const n of connection.getAllNetsSync()) {
        for (const l of connection.getConnectionPropertiesSync(n).linkAddresses) {
          const p = l.address.address.split('.').map((x: string) => Number(x));
          if (p.length !== 4 || p.some((x: number) => !(x >= 0 && x <= 255)) || l.prefixLength < 8 || l.prefixLength > 30) continue;
          const ip = p[0] * 16777216 + p[1] * 65536 + p[2] * 256 + p[3];
          const size = Math.pow(2, 32 - l.prefixLength);
          const b = Math.floor(ip / size) * size + size - 1;
          const a = `${Math.floor(b / 16777216)}.${Math.floor(b / 65536) % 256}.${Math.floor(b / 256) % 256}.${b % 256}`;
          if (!out.includes(a)) out.push(a);
        }
      }
    } catch (e) { this.log(`networks: ${why(e as Error)}`); }
    return out;
  }
}
