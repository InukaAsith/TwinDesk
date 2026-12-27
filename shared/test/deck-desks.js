// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The virtual desktops through the Deck's system part, with a made-up helper: node shared/test/deck-desks.js
'use strict';

const assert = require('assert');
const { sys } = require('../deck-sys.js');

(async () => {
  const asked = [], pressed = [];
  let answer = {};
  const of = (p) => sys(p, { helper: { request: async (cmd, a) => { asked.push([cmd, a]); const r = answer[cmd]; if (r instanceof Error) throw r; return r || {}; } }, press: (k) => pressed.push(k.at(-1)) });

  // Windows: its own keys, as many as it is away; a window through the helper.
  answer = { deckDesks: { desks: ['a', 'b', 'c'].map((id) => ({ id, name: '', on: id === 'c' })), windows: [] } };
  const win = of('win');
  assert.deepStrictEqual((await win.desks()).can, { add: true, move: true });
  await win.deskGo('a');
  await win.deskGo('c');
  await win.deskGo('new');
  assert.deepStrictEqual(pressed.splice(0), ['ArrowLeft', 'ArrowLeft', 'KeyD']);
  await assert.rejects(win.deskGo('zz'), /gone/);
  asked.length = 0;
  await win.deskMove(5, 'b');
  assert.deepStrictEqual(asked, [['deckDeskMove', { wid: 5, desk: 'b' }]]);

  // Mac: each display's own, changed as the viewer's switch does it: armed, then done; given up when refused.
  answer = { spacesLook: { separate: true, displays: [{ cgId: 1, current: '10', spaces: ['10', '11'] }, { cgId: 2, current: '20', spaces: ['20'] }] } };
  const mac = of('mac');
  assert.deepStrictEqual((await mac.desks()).desks.map((d) => [d.id, d.on, d.display]), [['1:10', true, '1'], ['1:11', false, '1'], ['2:20', true, '2']]);
  asked.length = 0;
  await mac.deskGo('1:11');
  assert.deepStrictEqual(asked.map((x) => x[0]), ['spacesLook', 'spacesSwitch', 'spacesCommit']);
  const { token, ...to } = asked[1][1];
  assert.deepStrictEqual(to, { displayId: 1, spaceId: '11', index: 1, count: 2 });
  assert.strictEqual(asked[2][1].token, token);
  answer.spacesSwitch = new Error('composed');
  asked.length = 0;
  await assert.rejects(mac.deskGo('1:11'), /didn’t change/);
  assert.strictEqual(asked.at(-1)[0], 'spacesAbort');
  answer.spacesLook.separate = false;
  assert.deepStrictEqual((await mac.desks()).desks, [], 'two displays that change together: not offered');
  await assert.rejects(mac.deskMove(5, '1:11'));
  assert.deepStrictEqual((await of('linux').desks()).desks, []);
  assert.strictEqual(pressed.length, 0);
  // An app that goes by its app id (Chrome) has its program's icon.
  const { Deck } = require('../deck.js');
  const d = new Deck({ platform: 'win', load: () => null, save() {}, onChange() {}, readClipboard: () => '', server: new (require('events').EventEmitter)(),
    helper: { send() {}, request: async (cmd, a) => (cmd === 'icons' ? { icons: a.paths.map((p) => `icon of ${p}`) } : {}) },
    sys: { caps: () => ({ windows: true }), displays: () => [{ id: '1', main: true, x: 0, y: 0, w: 100, h: 100 }], wins: async () => ({ windows: [{ wid: 1, exe: 'C:\\chrome.exe', aumid: 'Chrome', title: 'A', x: 0, y: 0, w: 50, h: 50 }], front: 1 }) } });
  assert.deepStrictEqual((await d.board()).apps.map((a) => [a.key, a.name, a.icon]), [['Chrome', 'chrome', 'icon of C:\\chrome.exe']]);
  d.shutdown();
  console.log('deck-desks: ok');
})().catch((e) => { console.error(e); process.exit(1); });
