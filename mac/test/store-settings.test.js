'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const store = require('../store');

test('a partial net section gets its missing defaults filled in', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  store.init(dir);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ rev: 9, net: { ble: false } }));
  const s = store.loadSettings();
  assert.equal(s.net.ble, false, 'the saved value wins');
  assert.deepEqual(s.net.hotspots, {}, 'hotspots exists, as consumers assume');
  assert.equal(s.net.tailscale, true, 'the other defaults are filled in');
});
