// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// core/platform.ts on HarmonyOS: TLS, hashes, settings and files.
import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { util } from '@kit.ArkTS';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo, fileUri } from '@kit.CoreFileKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { cert } from '@kit.DeviceCertificateKit';
import { socket } from '@kit.NetworkKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { FileSink, FileSource, Hash, Platform, Sock } from '../core/platform';

// An ArrayBuffer with only these bytes (a subarray's buffer holds its neighbours too).
function bufferOf(b: Uint8Array): ArrayBuffer {
  if (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength) return b.buffer as ArrayBuffer;
  return b.slice().buffer as ArrayBuffer;
}

export function why(e: Error): string {
  const b = e as BusinessError;
  return b.message ? b.message : `error ${b.code}`;
}

class Sha256 implements Hash {
  private md: cryptoFramework.Md = cryptoFramework.createMd('SHA256');

  update(b: Uint8Array): void {
    if (b.length === 0) return; // an empty update is an error here
    this.md.updateSync({ data: b });
  }

  hex(): string {
    const d = this.md.digestSync().data;
    let s = '';
    for (let i = 0; i < d.length; i++) s += d[i].toString(16).padStart(2, '0');
    return s;
  }
}

class TlsSock implements Sock {
  onData: (b: Uint8Array) => void = () => {};
  onClose: (why: string) => void = () => {};
  private s: socket.TLSSocket = socket.constructTLSSocketInstance();
  private closed: boolean = false;
  private queue: Promise<void> = Promise.resolve();
  private sys: SystemPlatform;

  constructor(sys: SystemPlatform) { this.sys = sys; }

  async connect(address: string, port: number, timeoutMs: number): Promise<string> {
    const s = this.s;
    s.on('message', (m: socket.SocketMessageInfo) => { if (!this.closed) this.onData(new Uint8Array(m.message)); });
    s.on('close', () => this.end(''));
    s.on('error', (e: Error) => this.end(why(e)));
    let timer = 0;
    const late = new Promise<void>((_: Function, reject: (e: Error) => void) => {
      timer = setTimeout(() => reject(new Error('No answer')), timeoutMs);
    });
    try {
      // The computers' certificates are their own: nothing signed them. Ours to check, against the one
      // pinned at pairing (Ws.connect), before anything is sent.
      await Promise.race([s.connect({
        address: { address: address, port: port, family: address.includes(':') ? 2 : 1 },
        secureOptions: { protocols: [socket.Protocol.TLSv12, socket.Protocol.TLSv13] },
        skipRemoteValidation: true
      }), late]);
      if (this.closed) throw new Error('closed');
      const c: socket.X509CertRawData = await s.getRemoteCertificate();
      s.setExtraOptions({ TCPNoDelay: true, keepAlive: true }).catch(() => {});
      const h = new Sha256();
      h.update(this.der(c));
      return h.hex();
    } catch (e) {
      this.close();
      throw new Error(why(e as Error));
    } finally { clearTimeout(timer); }
  }

  private der(c: socket.X509CertRawData): Uint8Array {
    if (c.encodingFormat === cert.EncodingFormat.FORMAT_DER) return c.data;
    const body = this.sys.text(c.data).split('-----BEGIN CERTIFICATE-----')[1]?.split('-----END CERTIFICATE-----')[0];
    if (!body) throw new Error('no certificate');
    return this.sys.unbase64(body.replace(/[^A-Za-z0-9+/=]/g, ''));
  }

  // In the order given: each waits for the one before.
  write(b: Uint8Array): Promise<void> {
    const buf = bufferOf(b);
    const next: Promise<void> = this.queue.then((): Promise<void> => {
      if (this.closed) throw new Error('closed');
      return this.s.send(buf);
    });
    this.queue = next.catch(() => {});
    return next;
  }

  private end(reason: string): void {
    if (this.closed) return;
    this.close();
    this.onClose(reason);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.s.close().catch(() => {});
    this.s.off('message');
    this.s.off('close');
    this.s.off('error');
  }
}

// A file being received, in the app's own folder; a temporary name until it's whole.
class Sink implements FileSink {
  private file: fileIo.File;
  private tmp: string;
  private dir: string;
  private name: string;
  private at: number = 0;
  private open: boolean = true;

  constructor(dir: string, name: string) {
    fileIo.mkdirSync(dir, true);
    this.dir = dir;
    this.name = name;
    this.tmp = `${dir}/.${util.generateRandomUUID(true)}.part`;
    this.file = fileIo.openSync(this.tmp, fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
  }

  async write(b: Uint8Array): Promise<void> {
    if (!this.open) throw new Error('closed');
    const buf = bufferOf(b);
    let done = 0;
    while (done < buf.byteLength) {
      const n = await fileIo.write(this.file.fd, done === 0 ? buf : buf.slice(done), { offset: this.at });
      if (n <= 0) throw new Error('nothing written');
      done += n;
      this.at += n;
    }
  }

  private shut(): void {
    if (this.open) { this.open = false; fileIo.closeSync(this.file); }
  }

  async keep(): Promise<string> {
    this.shut();
    const dot = this.name.lastIndexOf('.');
    let to = `${this.dir}/${this.name}`;
    for (let i = 2; fileIo.accessSync(to); i++) {
      to = `${this.dir}/${dot > 0 ? `${this.name.slice(0, dot)} ${i}${this.name.slice(dot)}` : `${this.name} ${i}`}`;
    }
    fileIo.renameSync(this.tmp, to);
    return `TwinDesk/${to.slice(to.lastIndexOf('/') + 1)}`; // for the computer: not where the app keeps it
  }

  async drop(): Promise<void> {
    this.shut();
    if (fileIo.accessSync(this.tmp)) fileIo.unlinkSync(this.tmp);
  }
}

// A file the person picked.
export class Picked implements FileSource {
  name: string;
  size: number;
  private file: fileIo.File;
  private at: number = 0;

  constructor(uri: string) {
    this.file = fileIo.openSync(uri, fileIo.OpenMode.READ_ONLY);
    this.name = new fileUri.FileUri(uri).name;
    this.size = fileIo.statSync(this.file.fd).size;
  }

  async read(max: number): Promise<Uint8Array> {
    const buf = new ArrayBuffer(max);
    const n = await fileIo.read(this.file.fd, buf, { offset: this.at });
    this.at += n;
    return new Uint8Array(buf, 0, n);
  }

  async close(): Promise<void> { await fileIo.close(this.file); }
}

export class SystemPlatform implements Platform {
  readonly received: string;
  private prefs: preferences.Preferences;
  private rand: cryptoFramework.Random = cryptoFramework.createRandom();
  private b64: util.Base64Helper = new util.Base64Helper();
  private enc: util.TextEncoder = new util.TextEncoder();
  private dec: util.TextDecoder = util.TextDecoder.create('utf-8');

  constructor(ctx: common.UIAbilityContext) {
    this.received = `${ctx.filesDir}/received`;
    this.prefs = preferences.getPreferencesSync(ctx, { name: 'twindesk' });
  }

  sock(): Sock { return new TlsSock(this); }
  sha256(): Hash { return new Sha256(); }
  random(n: number): Uint8Array { return this.rand.generateRandomSync(n).data; }
  utf8(s: string): Uint8Array { return s === '' ? new Uint8Array(0) : this.enc.encodeInto(s); }
  text(b: Uint8Array): string { return b.length === 0 ? '' : this.dec.decodeToString(b); }
  base64(b: Uint8Array): string { return b.length === 0 ? '' : this.b64.encodeToStringSync(b); }
  unbase64(s: string): Uint8Array { return s === '' ? new Uint8Array(0) : this.b64.decodeSync(s); }

  async createFile(folders: string[], name: string, size: number): Promise<FileSink> {
    return new Sink([this.received].concat(folders).join('/'), name);
  }

  getString(key: string, def: string): string { return this.prefs.getSync(key, def) as string; }

  setString(key: string, v: string): void {
    this.prefs.putSync(key, v);
    this.prefs.flush().catch((e: Error) => this.log(`settings: ${why(e)}`));
  }

  log(s: string): void { hilog.info(0x7D47, 'TwinDesk', '%{public}s', s); }
}
