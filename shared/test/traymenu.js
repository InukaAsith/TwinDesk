// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/traymenu.js: the tray menu by kind; only connecting, the window and Quit while not connected.
'use strict';

const assert = require('assert');
const { template } = require('../traymenu.js');

const sw = (label) => ({ label, checked: false, set: () => {} });
const model = (connected) => ({
  connected, status: connected ? 'Connected to PC' : 'Not connected', home: null,
  shared: sw(), keyboard: sw(), lock: connected ? sw('Lock') : null, drive: sw('Drive'), driven: sw('Driven'), popup: sw(),
  screen: [sw('Share Screen'), sw('Receive Screen')], clipboard: sw(), sound: sw(), drag: sw(), shortcuts: sw('Copy and Paste Files (⌃⌥C, ⌃⌥V)'),
  found: [], byAddress() {}, lookAgain() {}, again: null, disconnect: connected ? { label: 'Disconnect PC', click() {} } : null,
  update: { label: 'Update', click() {} }, open() {}, log() {}, quit() {},
});
const labels = (t) => t.filter((i) => i.label).map((i) => i.label);

assert.deepStrictEqual(labels(template(model(false))), ['Not connected', 'Connect To', 'Open TwinDesk…', 'Quit TwinDesk']);
const on = template(model(true));
assert.deepStrictEqual(labels(on), ['Connected to PC', 'Cursor Sharing', 'Mouse and Keyboard', 'Screen', 'Clipboard and Sound', 'Files', 'Connection', 'Update', 'Open TwinDesk…', 'Quit TwinDesk']);
assert.deepStrictEqual(labels(on.find((i) => i.label === 'Screen').submenu), ['Share Screen', 'Receive Screen']);
assert.strictEqual(on.find((i) => i.label === 'Connection').submenu[0].label, 'Disconnect PC');
assert.strictEqual(on.find((i) => i.label === 'Mouse and Keyboard').submenu[0].label, 'Share Keyboard');

// Each kind of device its own (shared/traydevice.js).
const { trayDevice } = require('../traydevice.js');
const calls = [];
const say = (what) => (x) => calls.push([what, x]);
const t = (x, v) => x.replace(/\{(\w+)\}/g, (m, k) => (v ? v[k] : m));
const menu = (s, more = {}) => {
  const dev = trayDevice({ s: { link: { state: s.peer ? 'connected' : 'idle' }, ...s }, t, go: say('go'), ring: say('ring'), setAncs: say('ancs'), ancsMedia: say('media'), connectPhone: say('connect'), select: say('select') });
  const base = model(!!s.peer);
  base.screen = [sw('Share Screen'), { sep: true }, sw('Receive Screen')];
  return template({ ...base, update: null, t, device: dev.device, ancs: dev.ancs, extra: dev.extra, ...more });
};
const sub = (m, label) => labels(m.find((i) => i.label === label).submenu);
const ends = ['Open TwinDesk…', 'Quit TwinDesk'];
const pc = menu({ peer: { os: 'win', name: 'PC' } });
assert.deepStrictEqual(labels(pc), ['Connected to PC', 'Cursor Sharing', 'Mouse and Keyboard', 'Screen', 'Clipboard and Sound', 'Files', 'Connection', ...ends]);
assert.ok(sub(pc, 'Screen').includes('Receive Screen') && sub(pc, 'Mouse and Keyboard').includes('Driven'));
const ios = menu({ peer: { os: 'ios', name: 'iPhone' }, ancs: { running: true, mode: 'hybrid' } });
assert.deepStrictEqual(labels(ios).slice(1), ['Show screen', 'Calls', 'Messages', 'Notifications', 'Photos', 'Send files', 'Ring', 'Connection mode', 'Screen', 'Clipboard and Sound', 'Connection', ...ends]);
assert.deepStrictEqual(sub(ios, 'Screen'), ['Share Screen']);
const android = menu({ peer: { os: 'android', name: 'Pixel' }, phone: { connected: { os: 'android' }, info: { caps: [] } } }, { off: ['calls'] });
assert.ok(labels(android).includes('Cursor Sharing') && labels(android).includes('Show Phone Screen') && !labels(android).includes('Calls'));
assert.ok(!sub(android, 'Mouse and Keyboard').includes('Driven') && !sub(android, 'Screen').includes('Receive Screen'));
const tv = menu({ peer: { os: 'android', name: 'TV' }, phone: { connected: { os: 'android' }, info: { caps: ['tv'] } } });
assert.ok(!labels(tv).includes('Calls') && !labels(tv).includes('Files'));
assert.deepStrictEqual(sub(tv, 'Clipboard and Sound'), ['Send Sound']);
const A = { running: true, mode: 'ancs', name: 'iPhone', level: 22, nowPlaying: { title: 'Song', artist: 'Ana', playing: true } };
const ancs = menu({ ancs: A, phone: { nearby: [{ id: 'i1', os: 'ios', name: 'iPhone' }] } });
assert.deepStrictEqual(labels(ancs), ['iPhone, ANCS mode · 22%', 'Calls', 'Messages', 'Notifications', 'Song, Ana', 'Pause', 'Next', 'Previous', 'Connection', ...ends]);
assert.deepStrictEqual(sub(ancs, 'Connection'), ['Connect full', 'Connection mode', 'Disconnect iPhone', 'Connect To']);
ancs[1].click();
ancs.find((i) => i.label === 'Pause').click();
ancs.find((i) => i.label === 'Connection').submenu[0].click();
assert.deepStrictEqual(calls, [['go', 'ancs:ios-calls'], ['media', 'toggle'], ['connect', 'i1']]);
const both = menu({ peer: { os: 'win', name: 'PC' }, ancs: A, peers: [{ id: 'a', name: 'PC', connected: true, selected: true }, { id: 'b', name: 'Pixel', connected: true }], web: { devices: [{ name: 'Safari', online: true }] } });
assert.ok(sub(both, 'iPhone, ANCS mode · 22%').includes('Calls'));
assert.deepStrictEqual(sub(both, 'Devices'), ['PC', 'Pixel']);
assert.ok(labels(both).includes('TwinDesk Web: Safari'));
console.log('traymenu: ok');
