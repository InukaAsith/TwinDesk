// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/hideshare.js: every window, there already or made later, is protected while the switch is on;
// off again it has what it had; a window that's always protected stays protected; nothing is loaded or
// listened to while it's off. In Electron the same runs on real (hidden) windows.
// Run: node shared/test/hideshare.js   or   <electron> shared/test/hideshare.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const file = require.resolve('../hideshare.js');

function check(electron, make) {
  const { HideShare, apply } = require(file);
  const { app } = electron;
  const at = app.listenerCount('browser-window-created');
  apply(electron, false);
  assert.strictEqual(app.listenerCount('browser-window-created'), at, 'off: no listener');

  const plain = make();
  const always = make();
  always.setContentProtection(true);
  const h = new HideShare(electron);
  h.set(true);
  h.set(true); // twice is once
  assert.strictEqual(app.listenerCount('browser-window-created'), at + 1);
  assert.ok(plain.isContentProtected() && always.isContentProtected());
  const later = make();
  const hud = make();
  hud.setContentProtection(true); // as shared/proximity-lock-prompt.js and hud.js do right after making theirs
  assert.ok(later.isContentProtected(), 'made while it’s on');
  later.setContentProtection(false);
  assert.ok(later.isContentProtected(), 'nothing undoes it meanwhile');
  const gone = make();
  gone.destroy();

  h.set(false);
  assert.strictEqual(app.listenerCount('browser-window-created'), at);
  assert.ok(!plain.isContentProtected() && !later.isContentProtected(), 'live, both ways');
  assert.ok(always.isContentProtected() && hud.isContentProtected(), 'always protected: still is');
  plain.setContentProtection(true);
  assert.ok(plain.isContentProtected(), 'its own again');
  plain.setContentProtection(false);
  h.set(true);
  assert.ok(plain.isContentProtected());
  h.set(false);
  for (const w of [plain, always, later, hud]) w.destroy();
}

// The switch is kept, off by default, and reaches the mains; Linux says why there's none.
function wiring() {
  const root = path.join(__dirname, '..', '..');
  for (const o of ['windows', 'linux']) {
    const { normalize, apply } = require(path.join(root, o, 'settings.js'));
    const s = normalize({});
    assert.strictEqual(s.app.hideFromShares, false, o);
    apply(s, 'app', { hideFromShares: true });
    assert.strictEqual(s.app.hideFromShares, true, o);
    apply(s, 'phone', { manageApps: ['D1', 5] });
    assert.deepStrictEqual(s.phone.manageApps, ['D1'], o);
  }
  for (const f of ['windows/main.js', 'windows/mesh/main.js', 'mac/main.js', 'mac/mesh/main.js']) {
    for (const line of fs.readFileSync(path.join(root, f), 'utf8').split('\n')) if (/^(const|let|var)\b.*hideshare/.test(line)) assert.fail(`${f} loads it at start`);
    assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /hideshare\.js/, f);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'linux/ui-general.js'), 'utf8'), /hideFromShares/);
}

if (process.versions.electron) {
  const electron = require('electron');
  electron.app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'twindesk-hideshare-')));
  electron.app.on('window-all-closed', () => {});
  electron.app.whenReady().then(() => {
    check(electron, () => new electron.BrowserWindow({ show: false, width: 200, height: 100 }));
    console.log('hideshare (Electron): ok');
    electron.app.exit(0);
  }).catch((e) => { console.error(e); electron.app.exit(1); });
} else {
  const app = new EventEmitter();
  const open = new Set();
  class Win extends EventEmitter {
    constructor() { super(); this.p = false; this.dead = false; open.add(this); app.emit('browser-window-created', {}, this); }
    setContentProtection(v) { this.p = v; }
    isContentProtected() { return this.p; }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; open.delete(this); this.emit('closed'); }
    static getAllWindows() { return [...open]; }
  }
  check({ app, BrowserWindow: Win }, () => new Win());
  wiring();
  console.log('hideshare: ok');
}
