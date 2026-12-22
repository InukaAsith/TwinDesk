// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files both ways, as TwinDesk TV's Files.kt: each file's bytes as one HTTPS request on the
// session's port when the computer gave a token (fast files, shared/fastfile.js), else as
// file.chunk on the session. The SHA-256 is checked either way.
import type { FileSink, FileSource, Hash, Platform } from './platform';
import type { Link } from './link';
import { FILE_CHUNK_BYTES, FILE_MAX_BYTES, randomHex, str } from './proto';
import type { Msg } from './proto';
import { Transfer } from './https';

interface Incoming {
  id: string; batch: string; name: string; size: number;
  sink: FileSink; hash: Hash; got: number; seq: number;
  pull: Transfer | null; heldEnd: Msg | null;
}
interface Outgoing { id: string; src: FileSource; state: string; xfer: Transfer | null }
interface Batch { id: string; count: number; done: number; ok: boolean; first: string; place: string }
export interface FileNote { text: string; args: Record<string, string>; ok: boolean; done: boolean }

const READ = 256 * 1024;

export class Files {
  // What the app shows. text is a key with {name}, {file}, {count}; allowed: the person's switch.
  onNote: (n: FileNote) => void = () => {};
  allowed: () => boolean = () => true;
  private p: Platform;
  private link: Link;
  private incoming = new Map<string, Incoming>();
  private batches = new Map<string, Batch>();
  private outgoing: Outgoing[] = [];
  private queue: Promise<void> = Promise.resolve();
  private pumping = false;
  private fxBroken = false;

  constructor(p: Platform, link: Link) {
    this.p = p;
    this.link = link;
  }

  get busy(): boolean { return this.incoming.size > 0 || this.outgoing.length > 0; }

  onWelcome(): void { this.fxBroken = false; }

  onClosed(): void {
    for (const f of [...this.incoming.values()]) this.abort(f.id, 'closed', false);
    this.batches.clear();
    const out = this.outgoing;
    this.outgoing = [];
    for (const f of out) this.gone(f);
  }

  onMessage(t: string, m: Msg): boolean {
    const id = str(m.id, 128);
    switch (t) {
      case 'file.offer': this.run(() => this.offer(id, m)); return true;
      case 'file.chunk': this.run(() => this.chunk(id, m)); return true;
      case 'file.end': this.run(() => this.end(id, m)); return true;
      case 'file.pull': this.run(() => this.pull(id, m)); return true;
      case 'file.cancel': this.run(async () => { this.abort(id, 'cancelled', false); this.unsend(id); }); return true;
      case 'file.refuse': this.unsend(id); this.onNote({ text: 'The computer didn’t take the file.', args: {}, ok: false, done: true }); return true;
      case 'file.accept': {
        const f = this.outgoing.find((x) => x.id === id);
        if (f && f.state === 'offered') { f.state = 'accepted'; this.pump(); }
        return true;
      }
      case 'file.done': case 'files.done': return true;
      default: return false;
    }
  }

  // One at a time, in the order they came.
  private run(fn: () => Promise<void>): void {
    this.queue = this.queue.then(fn).catch((e: Error) => this.p.log(`files: ${e.message}`));
  }

  // ---- in ----

  private async offer(id: string, m: Msg): Promise<void> {
    if (!id || this.incoming.has(id)) return;
    const drop = str(m.drop, 20);
    if ((drop !== 'send' && drop !== 'drag') || !this.allowed()) return this.refuse(id, 'not_allowed');
    const size = m.size;
    if (!Number.isInteger(size) || size < 0 || size > FILE_MAX_BYTES) return this.refuse(id, 'too_big');
    const rel = (str(m.rel, 4000) || str(m.name, 1000)).split('/').filter((x) => x).map(cleanName);
    if (rel.length === 0) return this.refuse(id, 'bad_name');
    const name = rel[rel.length - 1];
    const bid = str(drop === 'drag' ? m.drag : m.batch, 128) || id;
    let b = this.batches.get(bid);
    if (!b) {
      b = { id: bid, count: Number.isInteger(m.count) && m.count > 0 ? m.count : 1, done: 0, ok: true, first: name, place: '' };
      this.batches.set(bid, b);
    }
    try {
      const sink = await this.p.createFile(rel.slice(0, -1), name, size);
      if (!this.link.connected) return sink.drop();
      this.incoming.set(id, { id, batch: bid, name, size, sink, hash: this.p.sha256(), got: 0, seq: 0, pull: null, heldEnd: null });
      this.link.send({ t: 'file.accept', id });
      this.onNote(b.count === 1 ? { text: 'Receiving {name}…', args: { name }, ok: true, done: false }
        : { text: 'Receiving {count} files…', args: { count: String(b.count) }, ok: true, done: false });
    } catch (e) {
      this.p.log(`offer: ${(e as Error).message}`);
      this.refuse(id, 'not_allowed');
      this.finished(b, false);
    }
  }

  private refuse(id: string, why: string): void { this.link.send({ t: 'file.refuse', id, why }); }

  private async chunk(id: string, m: Msg): Promise<void> {
    const f = this.incoming.get(id);
    if (!f) return;
    const b = this.p.unbase64(str(m.data, FILE_CHUNK_BYTES * 2));
    if (f.pull || m.seq !== f.seq || f.got + b.length > f.size) return this.abort(id, 'out of order', true);
    f.seq++;
    try { await this.take(f, b); } catch (e) { this.abort(id, (e as Error).message, true); }
  }

  private async take(f: Incoming, b: Uint8Array): Promise<void> {
    f.hash.update(b);
    f.got += b.length;
    await f.sink.write(b);
  }

  private async end(id: string, m: Msg): Promise<void> {
    const f = this.incoming.get(id);
    if (!f) return;
    if (f.pull) { f.heldEnd = m; return; }
    this.incoming.delete(id);
    const b = this.batches.get(f.batch);
    const whole = f.got === f.size && f.hash.hex() === m.sha256;
    let place = '';
    if (whole) {
      try { place = await f.sink.keep(); } catch (e) { this.p.log(`keep: ${(e as Error).message}`); }
    } else await f.sink.drop();
    const ok = whole && place !== '';
    this.link.send(ok ? { t: 'file.done', id, ok: true, path: place } : { t: 'file.done', id, ok: false, error: whole ? 'write' : 'checksum' });
    if (b) { if (place) b.place = place; this.finished(b, ok); }
  }

  private abort(id: string, why: string, tell: boolean): void {
    const f = this.incoming.get(id);
    if (!f) return;
    this.incoming.delete(id);
    if (f.pull) f.pull.cancel();
    f.sink.drop().catch(() => {});
    if (tell) this.link.send({ t: 'file.cancel', id });
    this.p.log(`file: ${why}`);
    const b = this.batches.get(f.batch);
    if (b) this.finished(b, false);
  }

  private finished(b: Batch, ok: boolean): void {
    b.done++;
    if (!ok) b.ok = false;
    if (b.done < b.count) return;
    this.batches.delete(b.id);
    this.link.send({ t: 'files.done', batch: b.id, ok: b.ok, where: 'TwinDesk', files: b.done });
    this.onNote(!b.ok ? { text: 'Some files didn’t arrive', args: {}, ok: false, done: true }
      : b.count === 1 ? { text: 'Received {name}', args: { name: b.first }, ok: true, done: true }
      : { text: 'Received {count} files', args: { count: String(b.count) }, ok: true, done: true });
  }

  // file.pull {id}: GET its bytes. {failed} when we can't: the computer sends file.chunk.
  private async pull(id: string, m: Msg): Promise<void> {
    const f = this.incoming.get(id), to = this.link.endpoint;
    if (m.fx2 || !f || this.fxBroken || !to || f.pull || f.got > 0 || f.seq > 0) {
      this.link.send(m.fx2 ? { t: 'file.pull', id, failed: true, fx2: 1 } : { t: 'file.pull', id, failed: true });
      return;
    }
    const x = new Transfer(this.p, to);
    f.pull = x;
    // Not waited for here: other files' messages go on meanwhile.
    x.get(id, f.size, (b: Uint8Array) => this.take(f, b)).then(() => '', (e: Error) => e.message || 'failed').then((err: string) => this.run(async () => {
      f.pull = null;
      if (this.incoming.get(id) !== f) return;
      if (err) {
        if (f.got > 0) return this.abort(id, err, true);
        this.fxBroken = true;
        this.link.send({ t: 'file.pull', id, failed: true });
      } else if (f.heldEnd) await this.end(id, f.heldEnd);
    }));
  }

  // ---- out ----

  send(list: FileSource[]): boolean {
    if (!this.link.connected || list.length === 0) {
      for (const s of list) s.close().catch(() => {});
      return false;
    }
    const batch = randomHex(this.p, 16);
    let bytes = 0;
    for (const s of list) bytes += s.size;
    list.forEach((src, index) => {
      const id = randomHex(this.p, 16);
      this.outgoing.push({ id, src, state: 'offered', xfer: null });
      this.link.send({ t: 'file.offer', id, name: src.name, size: src.size, drop: 'send', batch, rel: src.name, index, count: list.length, bytes });
    });
    this.onNote(list.length === 1 ? { text: 'Sending {file}', args: { file: list[0].name }, ok: true, done: false }
      : { text: 'Sending {count} files…', args: { count: String(list.length) }, ok: true, done: false });
    return true;
  }

  private gone(f: Outgoing): void {
    f.state = 'gone';
    if (f.xfer) f.xfer.cancel();
    f.src.close().catch(() => {});
  }

  private unsend(id: string): void {
    const f = this.outgoing.find((x) => x.id === id);
    if (!f) return;
    this.outgoing = this.outgoing.filter((x) => x !== f);
    this.gone(f);
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      for (;;) {
        const f = this.outgoing.find((x) => x.state === 'accepted');
        if (!f) return;
        f.state = 'sending';
        let sent = true;
        try {
          const sha = await this.upload(f) || await this.chunks(f);
          this.link.send({ t: 'file.end', id: f.id, sha256: sha });
        } catch (e) {
          sent = false;
          this.p.log(`send: ${(e as Error).message}`);
          if (this.outgoing.indexOf(f) >= 0) this.link.send({ t: 'file.cancel', id: f.id });
        }
        this.unsend(f.id);
        if (!sent) this.onNote({ text: 'Couldn’t send {name}', args: { name: f.src.name }, ok: false, done: true });
        else if (this.outgoing.length === 0) this.onNote({ text: 'Sent {file}', args: { file: f.src.name }, ok: true, done: true });
      }
    } finally { this.pumping = false; }
  }

  // The bytes as one PUT; '' when it can't be done and nothing was read yet (then file.chunk).
  private async upload(f: Outgoing): Promise<string> {
    const to = this.link.endpoint;
    if (this.fxBroken || !to) return '';
    const h = this.p.sha256();
    let sent = 0;
    const x = new Transfer(this.p, to);
    f.xfer = x;
    try {
      await x.put(f.id, f.src.size, async () => {
        const b = await f.src.read(READ);
        sent += b.length;
        if (sent > f.src.size) throw new Error('the file grew');
        if (b.length === 0 && sent < f.src.size) throw new Error('the file shrank');
        h.update(b);
        return b;
      });
    } catch (e) {
      if (sent > 0 || f.state === 'gone') throw e;
      this.fxBroken = true;
      return '';
    } finally { f.xfer = null; }
    return h.hex();
  }

  private async chunks(f: Outgoing): Promise<string> {
    const h = this.p.sha256();
    let seq = 0, sent = 0;
    for (;;) {
      if (f.state === 'gone' || !this.link.connected) throw new Error('cancelled');
      if (this.link.queued > 1024 * 1024) { await new Promise<void>((r) => { setTimeout(r, 5); }); continue; }
      const b = await f.src.read(FILE_CHUNK_BYTES);
      if (b.length === 0) break;
      sent += b.length;
      h.update(b);
      this.link.send({ t: 'file.chunk', id: f.id, seq: seq++, data: this.p.base64(b) });
    }
    if (sent !== f.src.size) throw new Error('the file changed');
    return h.hex();
  }
}

// One path part that is only a name: no separators, no "..", no control or direction characters.
export function cleanName(s: string): string {
  const n = s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[\\/:*?"<>|]/g, '_').trim();
  return n === '' || n === '.' || n === '..' ? 'file' : n.slice(0, 120);
}
