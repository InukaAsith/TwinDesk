// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files dropped onto Monitor 2 → the Mac, and files and
// folders dragged across the edge (`drag.start` + `file.offer {drop:'drag', rel}`, the
// Mac shows a real drag and the drop target pulls the data): one file at a time over the control
// channel in base64 chunks, with a SHA-256 check. Waits while the socket is backed up so mouse and
// keyboard messages never sit behind a big file. Send files and pastes the other side
// asked for go the same way as batches (`drop:'send'|'paste'`, `batch`, `rel`), ended by `files.done`.
// With an app that can, on the network or a cable, the bytes go over HTTPS instead, up to four files
// at once (shared/fastfile.js, link.fx; in Multi-device the selected device's, shared/meshfx.js).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const P = require('../shared/protocol.js');
const awake = require('../shared/awake.js');
const { Outbox } = require('../shared/outbox.js');
const { Transfers, CTL } = require('../shared/transfers.js');
const { isFlick } = require('../shared/flick-land.js');
const { fileId, unpack, big, segBytes } = require('../shared/partials.js');

const T = P.T;
const SHOW_MS = 250; // progress is shown at most this often
const HIGH_WATER = 1024 * 1024;
const MAX_DRAG_FILES = 10000; // pause sending chunks above this many queued bytes
const ANSWER_MS = 15000; // offer → accept/refuse
// … through Bluetooth: the offer waits for Wi-Fi first (netlink.js holdOut, up to its 60 s
// ASK_TIMEOUT_MS, then it goes through Bluetooth), so the answer can't come before that.
const ANSWER_BLE_MS = 90000;
const TRIES = 4; // a file that can go on, cut off without the session ending: sent again this often without getting further
const DONE_MS = 120000; // end → done (the Mac hashes and moves the file)

class FileDrop {
  // opts: link, settings (shared), onProgress(view)
  constructor(opts) {
    Object.assign(this, opts);
    this.queue = [];
    this.sending = 0; // jobs being sent (one, or a few with fast files)
    this.active = new Map(); // id → {id, name, size, sent, index, count, …} being sent
    this.progressAt = -Infinity;
    this.current = null; // the newest of them, for the view
    this.last = null; // {name, ok, text}
    this.sent = []; // newest first; Activity lists finished sends. No path: reveal is received files only.
    this.waiters = new Map(); // id → {resolve, types}
    for (const t of [T.FILE_ACCEPT, T.FILE_REFUSE, T.FILE_DONE, T.FILE_CANCEL]) this.link.on(t, (m) => this._answer(m));
    this.drag = null; // {drag, name} while a drag's files are being sent
    this.link.on(T.DRAG_END, (m) => this._dragEnd(m));
    this.batches = new Map(); // Batch → {kind, name, files, bytes}
    this.link.on(T.FILES_DONE, (m) => this._batchDone(m));
    // Files › Send files waiting for the other device: sent while away, paused, cut off (shared/outbox.js).
    // opts.peer() → {id, name} of the device connected now; opts.outboxFile.
    const peerNow = () => (this.link.status && this.link.status.state === 'connected' && this.peer ? this.peer() : null);
    // opts.outbox: given in Multi-device, each device's FileDrop a view of one list (shared/filedrop-mesh.js).
    if (!this.outbox) this.outbox = new Outbox({
      file: this.outboxFile || null,
      hours: () => ((this.settings && this.settings.files) || {}).outboxHours,
      // Before any session since an update: the computer this one is paired with.
      paired: () => { const p = this.link && this.link.snapshot && this.link.snapshot().paired; return p ? { id: p.macId, name: p.macName } : null; },
      peer: peerNow,
      send: (e) => !!this.link.status && this.link.status.state === 'connected' && !!(e.list ? this.sendList(e.list, 'send', crypto.randomUUID(), { cont: e.cont, name: e.name }) : this.sendBatch(e.paths, 'send')),
    });
    this.outbox.on('change', () => this._progress());
    // How far each batch is, for the Files page (shared/transfers.js); one for every device in Multi-device.
    if (!this.tx) this.tx = new Transfers();
    this.link.on(CTL, (m) => this._ctl(m));
    this.link.on('welcome', () => setImmediate(() => this.outbox.connected()));
    this.link.on('closed', () => {
      // Send files cut off: what hadn't arrived goes again when the device is back.
      for (const [batch, b] of [...this.batches]) if (b.kind === 'send' && this._keepRest(batch, 'cut', this.lastPeer)) { this.batches.delete(batch); this.tx.stop(batch); }
      this._abortAll('{Name} disconnected');
      for (const batch of [...this.batches.keys()]) this._batchDone({ batch, ok: false });
    });
  }

  // Send files to this link's device: its pair's switch (opts.sends, shared/consent.js), else the settings'.
  _sends() {
    return this.sends ? !!this.sends() : !!this.settings.files.dropToMac;
  }

  // paths from the Monitor 2 drop (x/y normalized over the video, or null), or from a drag across
  // the edge (release = true: the Mac places them where its pointer is when the button comes up).
  drop(paths, x, y, release) {
    if (!this._sends()) return this._report(null, false, 'Dropping files onto Monitor 2 is off (Files tab)', 'Dropping files onto Monitor 2 is off (Files tab)');
    const files = [];
    for (const p of paths) {
      try {
        const st = fs.statSync(p);
        if (st.isFile()) files.push({ path: p, size: st.size });
      } catch (_) { /* gone */ }
    }
    if (!files.length) return this._report(null, false, 'Only files can be sent (not folders)', 'Only files can be sent (not folders)');
    files.forEach((f, i) => this.queue.push({ ...f, x, y, release: !!release, index: i, count: files.length }));
    this._next();
  }

  // A drag across the edge: walk the folders. Returns what kvm.take and
  // beginDrag need, or null when nothing can go. Nothing is sent yet: kvm.take goes first.
  prepareDrag(paths) {
    if (!this._sends() || this.link.status.state !== 'connected') return null;
    const d = plan(paths);
    return d && { drag: crypto.randomBytes(8).toString('hex'), ...d, count: d.items.length };
  }

  // Send files (kind 'send') or a paste the other side asked for (kind 'paste', batch =
  // the fclip id): every file offered in order with its folder path. Returns the plan, or null.
  sendBatch(paths, kind, batch = crypto.randomUUID()) {
    if (this.link.status.state !== 'connected' || this.batches.has(batch)) return null;
    const d = plan(paths);
    if (!d || !d.jobs.length) return null;
    const name = d.items.length === 1 ? d.items[0].name : d.items.length + ' items';
    return { ...this._queueAll(d.jobs, kind, batch, { name, itemCount: d.items.length }), items: d.items };
  }

  // The rest of a batch (shared/outbox.js): jobs [{path, rel, size}] as planned, sizes read again.
  // cont: the first batch's id, so the receiver puts them into the same folders.
  sendList(list, kind, batch, { cont, name } = {}) {
    if (this.link.status.state !== 'connected' || this.batches.has(batch)) return null;
    const jobs = [];
    for (const f of list) {
      try { const st = fs.statSync(f.path); if (st.isFile() && st.size <= P.FILE_MAX_BYTES) jobs.push({ path: f.path, rel: f.rel, size: st.size }); } catch (_) { /* gone */ }
    }
    if (!jobs.length) return null;
    const tops = new Set(jobs.map((j) => j.rel.split('/')[0]));
    return this._queueAll(jobs, kind, batch, { name: name || (tops.size === 1 ? [...tops][0] : tops.size + ' items'), itemCount: tops.size, cont });
  }

  _queueAll(jobs, kind, batch, { name, itemCount, cont }) {
    const bytes = jobs.reduce((s, j) => s + j.size, 0);
    this.batches.set(batch, { flick: isFlick(batch), kind, name, itemCount, files: jobs.length, bytes, sent: 0, jobs, arrived: new Set(), cont });
    if (this.peer) this.lastPeer = this.peer();
    const to = (this.peer && this.peer()) || { id: '', name: '' };
    const e = kind === 'send' && this.outbox.began ? this.outbox.began(batch, { list: jobs, cont, name, peer: to.id ? to : null }) : null;
    if (kind !== 'backup') this.tx.start(batch, { dir: 'out', kind, peer: to.id, peerName: to.name, name, root: cont || batch, files: e ? e.files : jobs.length, bytes: e ? e.bytes : bytes, filesDone: e ? e.doneFiles : 0, bytesDone: e ? e.doneBytes : 0 });
    jobs.forEach((j, i) => this.queue.push({ ...j, batch, kind, index: i, count: jobs.length }));
    if (e) this._sortQueue();
    this._progress();
    this._next();
    return { batch, name, files: jobs.length, bytes };
  }

  // Files › Send files: now, or kept for the device last connected (shared/outbox.js).
  send(paths) {
    return this.outbox.add(paths);
  }

  // Pause or Stop on a batch on its way: the files on their way stop, where they are when the other
  // side can go on with them, and the rest waits for Resume. why: 'paused' | 'stopped'.
  pause(batch, why = 'paused') {
    const b = this.batches.get(batch);
    if (!b || b.kind !== 'send') return false;
    this._keepRest(batch, why, this.peer ? this.peer() : null);
    this._endBatch(batch, { pause: true, ...(why === 'stopped' ? { stop: true } : {}) });
    this.tx.stop(batch);
    this._progress();
    return true;
  }

  // Cancel on a batch: nothing more of it goes, and what's there of a file goes too.
  cancelBatch(batch) {
    const b = this.batches.get(batch);
    if (!b) return false;
    this._endBatch(batch, { end: true });
    this._over(batch, 'cancelled');
    this._report(b.name, false, 'Cancelled', 'Cancelled', {}, b.itemCount);
    return true;
  }

  // Its files stop here; the other side is told (how: file.cancel's fields) once for each on its way, or
  // once for the batch when none is.
  _endBatch(batch, how) {
    const b = this.batches.get(batch);
    this.batches.delete(batch);
    this.queue = this.queue.filter((j) => j.batch !== batch);
    const ids = [...this.active.values()].filter((c) => c.batch === batch).map((c) => c.id);
    for (const id of ids.length ? ids : [crypto.randomBytes(8).toString('hex')]) this.link.send({ t: T.FILE_CANCEL, id, batch, root: b.cont || batch, ...how });
    for (const id of ids) this._stopFile(id);
    this.current = [...this.active.values()].pop() || null;
    setImmediate(() => this._next());
  }

  _stopFile(id) {
    const w = this.waiters.get(id);
    this.active.delete(id);
    if (this.link.fx) this.link.fx.cancel(id);
    if (w) w.reject(localError('Cancelled'));
  }

  // A batch waiting here was removed: what's there of it goes over there too.
  abandon(peer, root) {
    if (this.link.status.state === 'connected') this.link.send({ t: T.FILE_CANCEL, id: crypto.randomBytes(8).toString('hex'), batch: root, root, end: true });
  }

  // A batch is over: out of the queue, listed as finished (cancelled ones aren't).
  _over(batch, state, o) {
    if (this.outbox.ended) this.outbox.ended(batch);
    if (state === 'cancelled') this.tx.stop(batch); else this.tx.finish(batch, state, o);
  }

  // The other side's buttons on what we send it (files.ctl).
  _ctl(m) {
    if (!m || typeof m.root !== 'string') return;
    const going = [...this.batches].find(([id, b]) => b.kind === 'send' && (b.cont || id) === m.root);
    if (going) {
      if (m.op === 'pause') this.pause(going[0]);
      if (m.op === 'stop') this.pause(going[0], 'stopped');
      if (m.op === 'cancel') this.cancelBatch(going[0]);
      return;
    }
    const me = this.peer ? this.peer() : null;
    const e = this.outbox.all && this.outbox.all.find((x) => x.cont === m.root && (!me || x.peer === me.id));
    if (!e) return;
    if (m.op === 'resume') this.outbox.resume(e.id);
    if (m.op === 'cancel') this.outbox.remove(e.id);
  }

  // The queue's order changed (shared/outbox.js move): so does ours, and when every place is taken by files
  // that come later now, the last of them that can go on later lets the first one through.
  reorder() {
    this._sortQueue();
    this._next();
    const first = this.queue[0];
    if (!first || !this.outbox.rank) return;
    const rank = this.outbox.rank(first.batch);
    const last = [...this.active.values()].filter((c) => c.rs && c.sending && !c.yielded && this.outbox.rank(c.batch) > rank).sort((a, b) => this.outbox.rank(b.batch) - this.outbox.rank(a.batch))[0];
    if (!last) return;
    last.yielded = true;
    this.link.send({ t: T.FILE_CANCEL, id: last.id, hold: true });
    this._stopFile(last.id);
    this.current = [...this.active.values()].pop() || null;
  }

  _sortQueue() {
    if (this.outbox.rank) {
      const rank = new Map();
      const of = (j) => { if (!rank.has(j.batch)) rank.set(j.batch, j.batch ? this.outbox.rank(j.batch) : 0); return rank.get(j.batch); };
      this.queue.sort((a, b) => of(a) - of(b) || (a.batch === b.batch ? a.index - b.index : 0));
    }
  }

  resume(id) { return this.outbox.resume(id); }
  forget(id) { this.outbox.remove(id); }

  _keepRest(batch, why, peer, error) {
    const b = this.batches.get(batch);
    if (!b || !b.jobs) return null;
    const rest = b.jobs.filter((j) => !b.arrived.has(j.rel)).map((j) => ({ path: j.path, rel: j.rel, size: j.size }));
    return this.outbox.keep(rest, { why, cont: b.cont || batch, name: b.name, peer, batch, error });
  }

  // What a set of paths would send (fclip.js announces it before anything is sent).
  plan(paths) {
    return plan(paths);
  }

  _batchDone(m) {
    const b = this.batches.get(m.batch);
    if (!b) return;
    this.batches.delete(m.batch);
    this.queue = this.queue.filter((j) => j.batch !== m.batch);
    if (this.onBatchProgress) this.onBatchProgress({ ...b, done: true, ok: !!m.ok });
    this._settleBatch(m.batch, b, !!m.ok, b.error || 'Not everything arrived');
    // Its last file may not have left this.current yet (files.done can come first): not shown going any more (#507)
    if (this.current && this.current.batch === m.batch) this.current = [...this.active.values()].filter((c) => c.batch !== m.batch).pop() || null;
    const folder = typeof m.where === 'string' ? m.where.slice(0, 300) : '';
    this._report(b.name, !!m.ok, m.ok ? 'Sent' + (folder ? ' to ' + folder : '') : 'Not everything arrived',
      m.ok ? (folder ? 'Sent to {folder}' : 'Sent') : 'Not everything arrived', folder ? { folder } : {}, b.itemCount);
  }

  // A batch ended over there: gone from the queue, or (Send files) what didn't arrive waits for Retry.
  _settleBatch(batch, b, ok, error) {
    if (!ok && b.kind === 'send' && b.jobs) {
      const rest = b.jobs.filter((j) => !b.arrived.has(j.rel));
      if (rest.length && this.outbox.keep(rest, { why: 'failed', cont: b.cont || batch, name: b.name, peer: this.lastPeer, batch, error })) return this.tx.stop(batch);
    }
    this._over(batch, ok ? 'done' : 'failed', { error: ok ? '' : error });
  }

  // Right after kvm.take: describe everything in `drag.start`, then send the files.
  beginDrag(d) {
    this.cancelRelease(); // one drag at a time
    const { drag, items, dirs, list, jobs, bytes } = d;
    this.drag = { drag, name: items.length > 1 ? items.length + ' items' : items[0].name, itemCount: items.length };
    this.link.send({ t: T.DRAG_START, drag, items, dirs, list, files: list.length, bytes });
    jobs.forEach((j, i) => this.queue.push({ ...j, drag, index: i, count: jobs.length }));
    this._next();
  }

  // The Mac says how the drag ended: dropped (show where), or cancelled — stop sending.
  _dragEnd(m) {
    if (!this.drag || m.drag !== this.drag.drag) return;
    const d = this.drag;
    this.drag = null;
    console.log('[drag] out, ' + m.result + (typeof m.where === 'string' && m.where ? ' in ' + m.where.slice(0, 200) : '') + ' (' + d.name + ')');
    if (m.result === 'dropped') {
      const folder = typeof m.where === 'string' ? m.where : '';
      this._report(d.name, true, 'Dropped on {name}' + (folder ? ' in ' + folder : ''),
        folder ? 'Dropped on {name} in {folder}' : 'Dropped on {name}', folder ? { folder } : {}, d.itemCount);
    }
    else {
      this._stopDrag(d.drag, false);
      const message = m.result === 'failed' ? '{Name} couldn’t take the drag' : 'Drag cancelled';
      this._report(d.name, false, message, message, {}, d.itemCount);
    }
  }

  _stopDrag(drag, tellMac) {
    if (tellMac) this.link.send({ t: T.DRAG_CANCEL, drag });
    this.queue = this.queue.filter((j) => j.drag !== drag);
    this._cancelWhere((c) => c.drag === drag);
  }

  _next() {
    const fx = this.link.fx;
    while (this.queue.length && this.sending < (fx ? fx.parallelFor(this.queue[0].size) : 1)) {
      const job = this.queue.shift();
      this.sending++;
      this._run(job).finally(() => {
        this.sending--;
        this._next();
      });
    }
  }

  async _run(job) {
    try {
      await this._send(job);
    } catch (e) {
      if (this._again(job, e)) return;
      if (!job.batch) this._report(path.basename(job.path), false, e.message, e.messageKey, e.messageVars);
      else if (e.refused === 'not_allowed' && this.batches.has(job.batch)) { // turned off over there: the rest won't go either
        const b = this.batches.get(job.batch);
        this.batches.delete(job.batch);
        this.queue = this.queue.filter((j) => j.batch !== job.batch);
        this._settleBatch(job.batch, b, false, e.message);
        this._report(b.name, false, e.message, e.messageKey, e.messageVars, b.itemCount);
      } else if (this.batches.has(job.batch)) this.batches.get(job.batch).error = e.message; // other failures: files.done says how the batch went
    }
  }

  // A file that can go on didn't get there, the session is still up: it goes again, from where it was.
  // False: it failed (told to the other side when it waits for it).
  _again(job, e) {
    const cur = job.cur;
    const b = job.batch && this.batches.get(job.batch);
    if (!b || !cur || !cur.rs || this.link.status.state !== 'connected') return false;
    b.sent -= cur.sent;
    this.tx.fileEnd(job.batch, cur.id, false);
    const back = (ms) => {
      const go = () => {
        if (this.batches.get(job.batch) !== b) return;
        this.queue.push(job);
        this._sortQueue();
        this._next();
      };
      if (ms) setTimeout(go, ms); else go();
      return true;
    };
    if (cur.yielded) return back(0);
    if (cur.cancelled || e.final) { b.sent += cur.sent; return false; }
    if (job.best === undefined || cur.sent > job.best) job.tries = 0; // it got further: not the same failure again
    job.best = Math.max(job.best || 0, cur.sent);
    job.tries = (job.tries || 0) + 1;
    console.log(`[files] ${path.basename(job.path)}: ${e.message}: ${job.tries < TRIES ? 'going on with it' : 'given up'}`);
    if (job.tries < TRIES) return back(250 * 2 ** job.tries);
    this.link.send({ t: T.FILE_CANCEL, id: cur.id, batch: job.batch, skip: true }); // it isn't coming: the batch can end
    return false;
  }

  async _send(job) {
    const name = path.basename(job.path);
    if (this.link.status.state !== 'connected') throw localError('Not connected to {name}');
    if (job.size > P.FILE_MAX_BYTES) throw localError('Too big');
    const id = crypto.randomBytes(8).toString('hex');
    const cur = { id, name, size: job.size, sent: 0, index: job.index, count: job.count, release: job.release, drag: job.drag, batch: job.batch };
    this.current = cur;
    job.cur = cur;
    this.active.set(id, cur);
    try {
      await this._sendFile(job, cur);
    } catch (e) {
      if (this.active.get(id) === cur && !cur.cancelled && this.link.status.state === 'connected') this.link.send({ t: T.FILE_CANCEL, id, ...(cur.rs && !e.final ? { hold: true } : {}) });
      throw e;
    } finally {
      if (job.batch) this.tx.fileEnd(job.batch, id, false); // when it didn't arrive
      this.active.delete(id);
      if (this.current === cur) this.current = [...this.active.values()].pop() || null;
    }
  }

  async _sendFile(job, cur) {
    const { id, name } = cur;
    this._progress();
    if (job.batch) this.tx.file(job.batch, id, name, job.size);
    const mtime = job.kind === 'send' ? this._stat(job, cur) : null;
    const offer = { t: T.FILE_OFFER, id, name, size: job.size, index: job.index, count: job.count };
    if (job.drag) Object.assign(offer, { drop: 'drag', drag: job.drag, rel: job.rel });
    else if (job.batch) {
      const b = this.batches.get(job.batch) || {};
      Object.assign(offer, { drop: job.kind, batch: job.batch, rel: job.rel, bytes: b.bytes, ...(b.cont ? { cont: b.cont } : {}) }); // bytes: the batch, for the receiver's progress
      if (job.kind === 'send') offer.q = 1; // we take files.ctl
      if (mtime !== null && (!big(job.size) || (this.link.fx && this.link.fx.resumable && this.link.fx.resumable()))) offer.rs = { id: fileId(b.cont || job.batch, job.rel), m: mtime };
    }
    else if (job.release) offer.drop = 'release';
    else { offer.drop = 'point'; if (typeof job.x === 'number') { offer.x = job.x; offer.y = job.y; } }
    const c = this.link.current;
    const a = await this._request(offer, [T.FILE_ACCEPT, T.FILE_REFUSE, T.FILE_CANCEL], c && c.transport === 'ble' ? ANSWER_BLE_MS : ANSWER_MS);
    if (a.t !== T.FILE_ACCEPT) {
      const e = localError(a.t === T.FILE_REFUSE ? refuseText(a.why) : 'Cancelled');
      e.refused = a.t === T.FILE_REFUSE ? a.why : '';
      throw e;
    }
    if (offer.rs && a.rs) { // it can go on with this one
      if (a.rs.done) { // it came whole before we were cut off
        this._sent(job, cur, job.size, true, true);
        this._arrived(job, cur);
        return;
      }
      const have = unpack(a.rs.have, job.size);
      cur.rs = { key: `${offer.rs.id}:${mtime}`, have };
      const held = have.reduce((n, i) => n + segBytes(job.size, i), 0);
      if (held) this._sent(job, cur, held, true, true);
    }
    cur.sending = true;

    const sha256 = (await this._fast(job, cur)) || (await this._chunks(job, cur));
    this._unchanged(job, mtime, cur);
    const fx2 = this.link.fx ? this.link.fx.endFields(id) : {}; // fx2: the ranges' hashes
    this._check(cur);
    if (job.drag) {
      this.link.send({ t: T.FILE_END, id, sha256, ...fx2 });
      return; // the Mac answers file.done when the drop target has it; drag.end says how it went
    }
    const d = await this._request({ t: T.FILE_END, id, sha256, ...fx2 }, [T.FILE_DONE, T.FILE_CANCEL], doneMs(cur));
    if (d.t === T.FILE_DONE && !d.ok && !d.again) throw Object.assign(d.error ? new Error(d.error) : localError('{Name} couldn’t save it'), { final: true });
    if (d.t !== T.FILE_DONE || !d.ok) throw d.error ? new Error(d.error) : localError('{Name} couldn’t save it');
    if (job.batch) { // listed once, on files.done
      this._arrived(job, cur);
      return;
    }
    // Done before it's said: the view sent with "Saved" must not still show it going at 100% (#507).
    this.active.delete(id);
    if (this.current === cur) this.current = [...this.active.values()].pop() || null;
    this._report(name, true, d.path ? 'Saved on {name}: ' + d.path : 'Saved on {name}',
      d.path ? 'Saved on {name}: {path}' : 'Saved on {name}', d.path ? { path: d.path } : {});
  }

  _arrived(job, cur) {
    const b = this.batches.get(job.batch);
    if (b && b.arrived) b.arrived.add(job.rel);
    if (this.outbox.arrived) this.outbox.arrived(job.batch, job.rel);
    this.tx.fileEnd(job.batch, cur.id, true);
  }

  // A big file as it is now: its size may not be what it was when it was put in the queue. → when it was
  // changed (ms), null when it can't be read (the sending says why).
  _stat(job, cur) {
    try {
      const st = fs.statSync(job.path);
      if (st.size !== job.size) {
        const b = this.batches.get(job.batch);
        if (b) b.bytes += st.size - job.size;
        job.size = cur.size = st.size;
        this.tx.file(job.batch, cur.id, cur.name, st.size);
      }
      return Math.round(st.mtimeMs);
    } catch (_) { return null; }
  }

  // Changed while it was sent: what's over there is a mix of both, so it goes again, from its start.
  _unchanged(job, mtime, cur) {
    if (!cur.rs) return;
    let now = null;
    try { now = Math.round(fs.statSync(job.path).mtimeMs); } catch (_) { /* gone */ }
    if (now !== mtime) throw localError('The file changed while it was sent');
  }

  // Fast files: the SHA-256 once it went, or null to send it the old way (an older app, Bluetooth, a
  // Wi-Fi link netlink made, or it didn't work before any byte went).
  async _fast(job, cur) {
    const fx = this.link.fx;
    if (!fx || !fx.usable()) return null;
    let shown = 0;
    try {
      return await fx.send(cur.id, job.path, job.size, (n) => {
        const now = Date.now();
        this._sent(job, cur, n, now - shown >= SHOW_MS);
        if (now - shown >= SHOW_MS) shown = now;
      }, cur.rs);
    } catch (e) {
      if (this.active.get(cur.id) !== cur) throw localError('Cancelled');
      if (!e.early) {
        if (!cur.rs) this.link.send({ t: T.FILE_CANCEL, id: cur.id }); // else _send says hold
        throw e;
      }
      cur.rs = null; // from its start then
      console.log('[files] fast files didn’t work (' + e.message + '): sending the usual way');
      return null;
    }
  }

  // The usual way: base64 file.chunk messages on the session's socket. Returns the SHA-256.
  async _chunks(job, cur) {
    this._check(cur);
    const id = cur.id;
    const hash = crypto.createHash('sha256');
    let seq = 0;
    const stream = fs.createReadStream(job.path, { highWaterMark: P.FILE_CHUNK_BYTES });
    try {
      for await (const chunk of stream) {
        this._check(cur);
        while (this.link.bufferedAmount > HIGH_WATER) {
          await sleep(15);
          this._check(cur);
        }
        this._check(cur);
        hash.update(chunk);
        if (!this.link.send({ t: T.FILE_CHUNK, id, seq: seq++, data: chunk.toString('base64') })) throw new Error('{Name} disconnected');
        awake.touch(); // stay awake while the bytes go (shared/awake.js)
        this._sent(job, cur, chunk.length, true);
      }
    } finally {
      stream.destroy();
    }
    return hash.digest('hex');
  }

  _check(cur) {
    if (this.active.get(cur.id) !== cur || cur.cancelled) throw localError('Cancelled');
    if (cur.error) throw new Error(cur.error);
    if (this.link.status.state !== 'connected') throw localError('{Name} disconnected');
  }

  _request(message, types, ms) {
    const answer = this._wait(message.id, types, ms);
    try {
      if (!this.link.send(message)) this.waiters.get(message.id)?.reject(localError('{Name} disconnected'));
    } catch (e) {
      this.waiters.get(message.id)?.reject(e);
    }
    return answer;
  }

  // held: bytes that were there from before (no speed).
  _sent(job, cur, n, show, held = false) {
    cur.sent += n;
    const b = job.batch && this.batches.get(job.batch);
    if (b) b.sent += n;
    if (job.batch && held) this.tx.file(job.batch, cur.id, cur.name, job.size, n);
    else if (job.batch) this.tx.add(job.batch, cur.id, n);
    const now = Date.now();
    if (!show || now - this.progressAt < SHOW_MS) return;
    this.progressAt = now;
    if (b && this.onBatchProgress) this.onBatchProgress(b); // The popup for big batches
    this._progress();
  }

  _wait(id, types, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters.delete(id); reject(localError('{Name} didn’t answer')); }, ms);
      this.waiters.set(id, { types, resolve: (m) => { clearTimeout(timer); this.waiters.delete(id); resolve(m); }, reject: (e) => { clearTimeout(timer); this.waiters.delete(id); reject(e); } });
    });
  }

  _answer(m) {
    const c = this.active.get(m.id);
    if (m.t === T.FILE_CANCEL && c) c.cancelled = true;
    if (m.t === T.FILE_DONE && c && !m.ok) c.error = m.error || '{Name} couldn’t save it';
    // Why, for the batch's line: files.done follows at once.
    if (m.t === T.FILE_DONE && !m.ok && !m.again && m.error && c && this.batches.has(c.batch)) this.batches.get(c.batch).error = String(m.error).slice(0, 300);
    if (m.t === T.FILE_DONE && m.again && c && c.rs && this.link.fx) this.link.fx.cancel(m.id); // what's still going of it stops; it goes again
    const w = this.waiters.get(m.id);
    if (w && w.types.includes(m.t)) w.resolve(m);
  }

  // Input went home before the button came up: the dragged files don't go, and a
  // Drag is cancelled on the Mac.
  cancelRelease() {
    this.queue = this.queue.filter((j) => !j.release);
    this._cancelWhere((c) => c.release);
    if (this.drag) {
      const d = this.drag;
      this.drag = null;
      this._stopDrag(d.drag, true);
    }
  }

  // Stop what's being sent (with fast files, every file in flight).
  cancel() {
    this.queue = [];
    this._cancelWhere(() => true);
  }

  _cancelWhere(matches) {
    for (const c of [...this.active.values()]) {
      if (!matches(c)) continue;
      const w = this.waiters.get(c.id);
      const b = c.batch && this.batches.get(c.batch);
      this.link.send({ t: T.FILE_CANCEL, id: c.id, ...(b ? { batch: c.batch, root: b.cont || c.batch, end: true } : {}) }); // end: what's there of it goes too
      if (b) {
        this.batches.delete(c.batch);
        this._over(c.batch, 'cancelled');
        this.queue = this.queue.filter((j) => j.batch !== c.batch);
        this._report(b.name, false, 'Cancelled', 'Cancelled', {}, b.itemCount);
      }
      this.active.delete(c.id); // the chunk loop stops at its next check
      if (this.link.fx) this.link.fx.cancel(c.id);
      if (w) w.reject(localError('Cancelled'));
    }
    this.current = [...this.active.values()].pop() || null;
    this._progress();
  }

  _abortAll(why) {
    this.queue = [];
    for (const c of this.active.values()) if (this.link.fx) this.link.fx.cancel(c.id);
    this.active.clear();
    this.current = null;
    for (const w of [...this.waiters.values()]) w.reject(localError(why));
  }

  _progress() {
    this.onProgress(this.view());
  }

  _report(name, ok, text, messageKey, messageVars = {}, itemCount) {
    this.last = { name, ok, text, at: Date.now(), ...(messageKey ? { messageKey, messageVars } : {}), ...(itemCount > 1 ? { itemCount } : {}) };
    if (typeof name === 'string' && name) {
      const files = itemCount > 1 ? itemCount : 0;
      this.sent.unshift({ name, ok: !!ok, at: this.last.at, ...(files > 1 ? { files } : {}) });
      if (this.sent.length > 20) this.sent.length = 20;
    }
    this.onProgress(this.view());
  }

  view() {
    const c = this.current;
    const b = c && c.batch && this.batches.get(c.batch);
    return {
      current: c ? { name: c.name, size: c.size, sent: c.sent, index: c.index, count: c.count } : null,
      // The Send files / paste batch being sent, for the Files tab's progress bar
      batch: b ? { id: c.batch, name: b.name, files: b.files, index: c.index, bytes: b.bytes, sent: b.sent, kind: b.kind } : null,
      queued: this.queue.length,
      outbox: this.outbox.view,
      outboxPeer: this.outbox.last ? this.outbox.last.name : '',
      sent: this.sent,
      last: this.last,
    };
  }
}

// Walk the paths (folders too): what drag.start and the batches need. Symbolic links are skipped.
function plan(paths) {
  const items = [], dirs = [], list = [], jobs = [];
  let bytes = 0;
  const walk = (abs, rel) => {
    let st;
    try { st = fs.lstatSync(abs); } catch (_) { return; }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      dirs.push(rel);
      let names = [];
      try { names = fs.readdirSync(abs); } catch (_) { /* unreadable: sent empty */ }
      for (const n of names.sort()) { if (list.length >= MAX_DRAG_FILES) return; walk(path.join(abs, n), rel + '/' + n); }
    } else if (st.isFile() && st.size <= P.FILE_MAX_BYTES && list.length < MAX_DRAG_FILES) {
      list.push({ rel, size: st.size });
      jobs.push({ path: abs, size: st.size, rel });
      bytes += st.size;
    }
  };
  for (const p of paths) {
    const name = path.basename(p);
    const before = bytes;
    let dir = false;
    try { dir = fs.lstatSync(p).isDirectory(); } catch (_) { continue; }
    walk(p, name);
    items.push({ name, dir, size: bytes - before });
  }
  if (!items.length) return null;
  return { items, dirs, list, jobs, bytes };
}

function refuseText(why) {
  return { not_allowed: '{Name} doesn’t accept dropped files (its Files tab)', too_big: 'Too big for {name}', busy: '{Name} is busy with another file', no_space: 'Not enough space on {name}' }[why] || '{Name} refused it';
}

// Local presentation metadata; the legacy message and file protocol stay unchanged.
function localError(message) {
  return Object.assign(new Error(message), { messageKey: message });
}

// end → done: a file that went on is read there again first when that app was started since.
const doneMs = (cur) => DONE_MS + (cur.rs ? cur.size / 50000 : 0);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = FileDrop;
