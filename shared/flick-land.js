// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where flicked files land (docs/flick.md). A flick's batch says so in its id ('flick-…'), so who doesn't know it takes
// it as any other. Files › Flick › "Drop into what's open" (files.flickOpen, off): the folder in front gets them; with an
// app in front (a chat, a mail, a document) they are saved as ever and go into it too, as files pasted there. Asked once a
// flick, when its first file is offered; nothing is watched before.
//   const land = new FlickLand({ on(), front() → {dir} | {app} | null, into(paths, app), show(dir, paths) })
//   const wait = land.wait(m, receiver.expected); if (wait) wait.then(again)     the first file of one, before its folder is chosen
//   land.landed(batch, placed)                                                  all of it came
'use strict';

const crypto = require('crypto');
const fs = require('fs');

const PRE = 'flick-';
const FRONT_MS = 1200; // what's in front, asked of the helper: not waited for longer
const KEEP_MS = 10 * 60 * 1000;

let off = false; // General › Modules › Flick is off, for this run
const turnOff = () => { off = true; };
const flickOff = () => off;
const isFlick = (batch) => typeof batch === 'string' && batch.startsWith(PRE);
// Files thrown here, on their way: sender is a FileDrop (Windows, Linux) or the Mac's FileSend.
const sendFlick = (sender, paths) => sender.sendBatch(paths, 'send', PRE + crypto.randomUUID()) || sender.send(paths);

// Flicked here with Flick off: not taken. One only passing through to another device is (m.to).
const refused = (m) => off && m.drop === 'send' && isFlick(m.batch) && !m.to;

class FlickLand {
  constructor(o) { Object.assign(this, o); this.known = new Map(); } // batch → {wait, app, dir}

  wait(m, expected) {
    if (m.drop !== 'send' || !isFlick(m.batch) || m.cont || m.to || !this.on()) return null;
    const had = this.known.get(m.batch);
    if (had) return had.wait;
    const e = { wait: null };
    this.known.set(m.batch, e);
    setTimeout(() => { if (this.known.get(m.batch) === e) this.known.delete(m.batch); }, KEEP_MS).unref();
    let late;
    e.wait = Promise.race([Promise.resolve().then(() => this.front()).catch(() => null), new Promise((r) => { late = setTimeout(r, FRONT_MS, null); })]).then((f) => {
      clearTimeout(late);
      e.wait = null;
      if (f && f.dir && isDir(f.dir)) e.dir = f.dir;
      else if (f && f.app) e.app = f.app;
      else return;
      expected.set(m.batch, { dir: e.dir || '', bytes: 0, app: true, reveal: false }); // app, reveal: no file manager comes up for it
    });
    return e.wait;
  }

  landed(batch, placed) {
    const e = this.known.get(batch);
    if (!e) return;
    this.known.delete(batch);
    if (!placed.length) return;
    if (e.app) Promise.resolve().then(() => this.into(placed, e.app)).catch((err) => console.warn('[flick] into the app: ' + err.message));
    else if (e.dir && this.show) this.show(e.dir, placed);
  }
}

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }

module.exports = { FlickLand, isFlick, sendFlick, refused, turnOff, flickOff };
