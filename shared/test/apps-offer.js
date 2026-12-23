// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apps › Apps it can open (shared/apps-offer.js): hidden apps aren't listed or opened, and a device that
// asked for the list gets it again when the switch or the hidden apps change, once for several changes.
// Run: node shared/test/apps-offer.js
'use strict';
const assert = require('assert');
const { normHidden, offer, MAX } = require('../apps-offer.js');

assert.deepStrictEqual(normHidden(undefined), []);
assert.deepStrictEqual(normHidden('x'), []);
assert.deepStrictEqual(normHidden(['a', 'a', '', 3, null, 'x'.repeat(1025), 'b']), ['a', 'b']);
assert.strictEqual(normHidden(Array.from({ length: MAX + 9 }, (_, i) => 'a' + i)).length, MAX);

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let hidden = [], allowed = true, connected = true, lists = 0;
  const o = offer({ hidden: () => hidden, allowed: () => allowed, connected: () => connected, list: () => { lists++; o.asked(); }, wait: 15 });
  const apps = [{ id: 'a' }, { id: 'b' }];
  assert.strictEqual(o.shown(apps), apps, 'nothing hidden: the list as it is');
  hidden = ['a'];
  assert.deepStrictEqual(o.shown(apps), [{ id: 'b' }]);
  assert.ok(!o.has('a') && o.has('b'));
  o.changed(); await delay(40);
  assert.strictEqual(lists, 0, 'a device that never asked gets nothing');
  o.asked();
  o.changed(); await delay(40);
  assert.strictEqual(lists, 0, 'nothing changed');
  hidden = ['a', 'b']; o.changed(); hidden = ['b']; o.changed(); await delay(40);
  assert.strictEqual(lists, 1, 'several switches, one list');
  allowed = false; o.changed(); await delay(40);
  assert.strictEqual(lists, 2, 'the switch too');
  allowed = true; connected = false; o.changed(); await delay(40);
  assert.strictEqual(lists, 2, 'not while it is away');
  connected = true; o.changed(); o.reset(); await delay(40);
  assert.strictEqual(lists, 2, 'its session over');
  for (const p of ['windows', 'linux']) {
    const S = require(`../../${p}/settings.js`);
    const s = S.normalize({ pcApps: { allow: true } });
    assert.deepStrictEqual(s.pcApps.hidden, [], p);
    assert.ok(S.apply(s, 'pcApps', { hidden: ['x', 'x', 1] }));
    assert.deepStrictEqual([s.pcApps.allow, s.pcApps.hidden], [true, ['x']], p);
  }
  console.log('apps-offer: ok');
})().catch((e) => { console.error(e); process.exit(1); });
