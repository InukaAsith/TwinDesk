// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The receivers' batches (windows|linux/filerecv.js, mac/drop.js) as the queue and a later session see
// them: the folders of a Send that isn't finished (shared/partials.js), how far it is (shared/transfers.js),
// and Pause, Stop and Cancel from this side (files.ctl to a sender that takes it; else Cancel answers
// each file as cancelled).
//   recv: the receiver: batches (Map), partials, tx, send(m) or link.send, peer() → {id, name}, and
//         filesOf(batch) → its files on their way, _batchFail(f, error, drop).
'use strict';

const P = require('./protocol.js');
const { CTL } = require('./transfers.js');

const T = P.T;
const key = (batch) => `in|${batch}`;

class RecvBatches {
  constructor(recv) {
    this.recv = recv;
    this.refused = new Set(); // batches cancelled here: what's still offered of them is refused
  }

  peer() {
    const p = this.recv.peer ? this.recv.peer() : null;
    const link = this.recv.link;
    return p && p.id ? p : { id: (link && link.id) || 'peer', name: (p && p.name) || '' };
  }

  // The device whose files these are. Remembered: the link has none once it's closed.
  from() {
    const id = this.peer().id;
    if (id !== 'peer') this.last = id;
    return this.last || id;
  }

  send(m) {
    return this.recv.send ? this.recv.send(m) : this.recv.link.send(m);
  }

  kept(root) {
    return this.recv.partials.batch(this.from(), root);
  }

  // A new batch: m its first offer, rel that file's path.
  started(batch, b, m, rel) {
    if (b.kind === 'backup') return;
    const was = this.kept(b.root);
    const top = rel.split('/')[0];
    b.total = b.total || Number(m.bytes) || 0;
    b.label = (was && was.name) || (b.count === 1 ? rel.split('/').pop() : rel.includes('/') ? top : '');
    b.wasFiles = (was && was.filesDone) || 0;
    b.wasBytes = (was && was.moved) || 0;
    const files = b.wasFiles + b.count, bytes = b.wasBytes + b.total;
    if (b.kind === 'send' && !b.to) this.recv.partials.keepBatch(this.from(), b.root, { dir: b.dir, tops: b.tops, placed: b.placed, name: b.label || `${files} files`, peerName: this.peer().name, files, bytes, filesDone: b.wasFiles, moved: b.wasBytes, ctl: b.ctl, state: 'waiting', error: '', live: true });
    this.recv.tx.start(key(batch), { dir: 'in', kind: b.kind, peer: this.from(), peerName: this.peer().name, name: b.label || `${files} files`, root: b.root, ctl: b.ctl && b.kind === 'send', files, bytes, filesDone: b.wasFiles, bytesDone: b.wasBytes });
  }

  file(b, f) {
    this.recv.tx.file(key(f.batch), f.id, f.name, f.size, f.got);
  }

  add(f, n) {
    this.recv.tx.add(key(f.batch), f.id, n);
  }

  fileEnd(f, ok) {
    const b = this.recv.batches.get(f.batch);
    if (ok && b) b.gotBytes = (b.gotBytes || 0) + f.size;
    this.recv.tx.fileEnd(key(f.batch), f.id, ok, f.size);
  }

  // Not finished: its folders and how far it was, for the rest.
  keep(b, state = 'waiting', error = '') {
    if (b.to) return;
    this.recv.partials.keepBatch(this.from(), b.root, { dir: b.dir, tops: b.tops, placed: b.placed, filesDone: (b.wasFiles || 0) + b.ok, moved: (b.wasBytes || 0) + (b.gotBytes || 0), state, error, live: false });
  }

  stopped(batch) {
    this.recv.tx.stop(key(batch));
  }

  // Every file of it came or failed.
  ended(batch, b) {
    const all = b.ok >= b.count;
    this.refused.delete(batch);
    if (b.kind === 'send' && !b.to) {
      if (b.cancelled) this.recv.partials.forget(this.from(), b.root);
      else if (all) this.recv.partials.dropBatch(this.from(), b.root);
      else this.keep(b, 'failed', b.error || 'Not everything arrived');
    }
    if (this.quiet(b)) this.stopped(batch);
    else if (all) this.recv.tx.finish(key(batch), 'done', { path: b.placed[0] });
    else if (b.cancelled || (b.kind === 'send' && !b.to)) this.stopped(batch); // a failed Send is listed from what's kept of it
    else this.recv.tx.finish(key(batch), 'failed', { error: b.error || 'Not everything arrived' });
  }

  // The sender cancelled it all: its parts go.
  over(batch, root) {
    const b = this.recv.batches.get(batch);
    if (b) {
      this.recv.batches.delete(batch);
      this.stopped(batch);
      root = b.root;
    }
    if (typeof root !== 'string') return;
    const from = this.from();
    setImmediate(() => this.recv.partials.forget(from, root)); // after the files on their way let go of theirs
  }

  // file.cancel about no file on its way: the batch paused, is over, or a file of it isn't coming.
  about(m) {
    if (typeof m.batch !== 'string') return false;
    const b = this.recv.batches.get(m.batch);
    if (m.skip) { if (b) this.recv._batchStep(m.batch, false); return true; }
    if (m.end) { this.over(m.batch, m.root); this.recv.onBatchOver && this.recv.onBatchOver(); return true; }
    if (m.pause) { if (b) this.recv._paused(m.batch, !!m.stop); return true; }
    return false;
  }

  // A file offered again that came whole just before the connection dropped: said so, nothing goes. Also when
  // it was the last one, so that its batch was over here.
  whole(m, b, size) {
    if (b.kind !== 'send' || b.to || !m.rs) return false;
    const at = this.recv.partials.whole(this.from(), m.rs, size);
    if (!at) return false;
    this.send({ t: T.FILE_ACCEPT, id: m.id, rs: { done: 1 } });
    b.had = (b.had || 0) + 1;
    if ('doneBytes' in b) b.doneBytes += size; else b.got += size;
    b.gotBytes = (b.gotBytes || 0) + size;
    this.recv.tx.fileEnd(key(m.batch), m.id, true, size);
    this.recv._batchStep(m.batch, true);
    return true;
  }

  // Nothing of this batch is new: it was over here, and shown, before the sender heard.
  quiet(b) {
    return !b.cont && b.had === b.count;
  }

  // ---- from the Files page ----

  _live(root) {
    return [...this.recv.batches].find(([, b]) => b.root === root) || null;
  }

  ctl(root, op) {
    return this.send({ t: CTL, root, op });
  }

  cancel(root) {
    const live = this._live(root);
    if (!live || live[1].ctl) this.ctl(root, 'cancel'); // it stops there, and says so (file.cancel end)
    if (!live) return;
    const [batch, b] = live;
    b.cancelled = true;
    if (b.ctl) return;
    this.refused.add(batch);
    for (const f of this.recv.filesOf(batch)) this.recv._batchFail(f, 'cancelled', true);
  }
}

module.exports = { RecvBatches };
