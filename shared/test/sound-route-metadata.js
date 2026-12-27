// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { Routes } = require('../sound-route.js');
const P = require('../protocol.js');
const SPEAKERS = [{ id: 'speakers', name: 'Speakers', def: true }];
const wire = (m) => JSON.parse(JSON.stringify(m));

function edge() {
  const cfg = { volume: 0.35, routes: {} }, sent = [], windows = [];
  const r = new Routes({ cfg: () => cfg, peerId: () => 'sender', send: (m) => sent.push(wire(m)), toWin: (m) => windows.push(wire(m)) });
  return { r, cfg, sent, windows };
}

// The actual mixer's callbacks, with only its DOM widgets and host IPC boundary replaced.
function mixer(api, remote) {
  const segments = [];
  const node = (tag, opts = {}, children = []) => ({
    tag, children, value: '', textContent: opts.text || '', style: { setProperty() {} }, classList: { toggle() {}, contains: () => false },
    append(...items) { this.children.push(...items); }, after() {}, contains(x) { return this.children.some((c) => c === x || (c && c.contains && c.contains(x))); }, querySelector: () => node('part'), set() {}, setHint() {},
  });
  const UI = {
    api, el: node, anyConnected: () => true, preview: null, fill: (s) => s,
    row: () => node('row'), switch: () => ({ ...node('switch'), el: { ...node('input'), classList: { add() {}, toggle() {} } } }),
    segmented(options, choose) {
      const segment = { options, choose, set() {}, el: node('seg', {}, options.map(() => node('button'))) };
      segments.push(segment); return segment;
    },
  };
  UI.pictures = () => ({ set() {}, el: node('picks') });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-sound-mix.js'), 'utf8'), {
    UI, I18n: { t: (s) => s }, navigator: {}, Date, setTimeout, clearTimeout,
  });
  const view = UI.soundMixer(node('page'));
  view.update({ audio: { edges: [{ id: 'receiver', name: 'Receiver', os: 'linux', sendOn: true, remote }] } });
  return segments.filter((s) => s.options.some((o) => o.value === 'custom')).at(-1);
}

test('switching the real sender mixer to Choose devices preserves pre-playback volume', () => {
  const receiver = edge();
  receiver.r.setOwn(SPEAKERS);
  const sender = new Routes({ cfg: () => ({ routes: {} }), peerId: () => 'receiver', toWin() {}, send(m) { receiver.r.onRoute(wire(m)); } });
  sender.onOuts(receiver.sent.at(-1));
  const choose = mixer({ soundRoute(o) { assert.equal(o.dir, 'out'); sender.setRemote(wire(o.outs)); } }, sender.view().remote);
  choose.choose('custom');
  assert.deepEqual(receiver.cfg.routes.sender, [{ id: 'speakers', vol: 0.35 }]);
  assert.deepEqual(receiver.windows.at(-1).outs, [{ id: 'speakers', vol: 0.35 }]);
});

test('default route metadata is consistent before and after the sound window lists speakers', () => {
  for (const volume of [0, 0.35, 1]) {
    const e = edge(); e.cfg.volume = volume;
    e.r.setOwn(SPEAKERS);
    const before = e.sent.at(-1).route;
    e.r.onWin({ outs: SPEAKERS, lat: 0 });
    assert.deepEqual(before, [{ id: 'speakers', vol: volume }]);
    assert.deepEqual(e.sent.at(-1).route, before);
  }
});

test('an explicit silent API route is reported as silent, not a fabricated default', () => {
  const e = edge();
  e.r.setOwn(SPEAKERS);
  e.r.setLocal([]); // normOuts([]) is an existing supported silent route, not a UI checkbox action.
  assert.deepEqual(e.windows.at(-1).outs, []);
  assert.equal(e.sent.at(-1).t, P.T.AUDIO_OUTS);
  assert.equal(e.sent.at(-1).custom, true);
  assert.deepEqual(e.sent.at(-1).route, []);
});

test('custom route values and sound-window speaker precedence remain unchanged', () => {
  const e = edge(); e.r.setOwn(SPEAKERS);
  e.r.onWin({ outs: [{ id: 'usb', name: 'USB', def: true }], lat: 20 });
  assert.deepEqual(e.r.playing(), [{ id: 'usb', vol: 0.35 }]);
  const route = [{ id: 'usb', vol: 0.6, delay: 25 }];
  e.r.setLocal(route);
  assert.deepEqual(e.sent.at(-1).route, route);
  assert.deepEqual(e.windows.at(-1).outs, route);
});
