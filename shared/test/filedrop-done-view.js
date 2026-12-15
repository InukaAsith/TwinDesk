// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// windows/ and linux/filedrop.js: one file dropped onto Monitor 2 and saved over there. The view that
// says "Saved on" has no file still going (it stayed at 100% and never hid, #507), and the last view
// sent shows nothing going either.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const P = require('../protocol.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filedrop-view-'));
const file = path.join(dir, 'shot.png');
fs.writeFileSync(file, Buffer.alloc(100 * 1024, 7));

(async () => {
  for (const which of ['windows', 'linux']) {
    const FileDrop = require(`../../${which}/filedrop.js`);
    const link = new EventEmitter();
    link.status = { state: 'connected' };
    link.bufferedAmount = 0;
    // The Mac: accepts the offer, and says it's saved once the end comes.
    link.send = (m) => {
      if (m.t === P.T.FILE_OFFER) setImmediate(() => link.emit(P.T.FILE_ACCEPT, { t: P.T.FILE_ACCEPT, id: m.id }));
      if (m.t === P.T.FILE_END) setImmediate(() => link.emit(P.T.FILE_DONE, { t: P.T.FILE_DONE, id: m.id, ok: true, path: '/Users/x/Downloads/shot.png' }));
      return true;
    };
    const views = [];
    const fd = new FileDrop({ link, settings: { files: { dropToMac: true } }, onProgress: (v) => views.push(v) });
    fd.drop([file], 0.5, 0.5, false);
    for (let i = 0; i < 200 && !(fd.last && fd.last.ok); i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 20));
    const saved = views.find((v) => v.last && v.last.ok);
    assert.ok(saved, `${which}: saved`);
    assert.strictEqual(saved.current, null, `${which}: the "Saved" view shows nothing still going`);
    assert.strictEqual(views[views.length - 1].current, null, `${which}: nor the last one`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('filedrop-done-view: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
