// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { LOCAL_PEER, normalize, mapOffset, desktopOffset, route, entryPoint, exposed, usableSource, usableTarget, usableLocal } = require('../cursor-portals.js');
const { KvmMap } = require('../kvm-map.js');

const laptop = { id: 'laptop', source: { display: '1', side: 'top', from: 0, to: 0.5 },
  target: { display: 'remote', side: 'bottom', from: 0.25, to: 0.75 }, modifiers: ['Command'], key: '' };
const msi = { id: 'msi', source: { display: '2', side: 'left', from: 0, to: 1 },
  target: { display: 'remote', side: 'right', from: 0, to: 1 }, modifiers: ['Alt', 'Shift'], key: 'KeyP' };
assert.deepEqual(normalize([laptop, msi]), [laptop, msi]);
assert.equal(mapOffset(laptop, 0.25), 0.5);
assert.equal(mapOffset(laptop, 0), 0.25);
assert.equal(mapOffset(laptop, 0.5), 0.75);
assert.equal(mapOffset(laptop, NaN), null);
assert.equal(normalize([{ ...laptop, modifiers: ['Command', 'Command'] }]), null);
assert.equal(normalize([{ ...laptop, modifiers: ['Unknown'] }]), null);
assert.equal(normalize([{ ...laptop, key: 'untrusted input' }]), null);
assert.equal(normalize([{ ...laptop, source: { ...laptop.source, from: 0.8, to: 0.2 } }]), null);
assert.equal(normalize([laptop, { ...laptop, id: 'overlap', source: { ...laptop.source, from: 0.25, to: 0.75 } }]), null);
assert.ok(normalize([laptop, { ...laptop, id: 'adjacent', source: { ...laptop.source, from: 0.5, to: 1 } }]));
const adjacent = normalize([laptop, { ...laptop, id: 'adjacent', source: { ...laptop.source, from: 0.5, to: 1 } }]);
assert.equal(route(adjacent, { display: '1', side: 'top', offset: 0.5 }, { modifiers: ['Command'], keys: [] }).id, 'adjacent');
const displays = [{ id: 'other', x: -1280, y: 360, w: 1280, h: 720 }, { id: 'remote', x: 0, y: 0, w: 1920, h: 1080 }];
assert.equal(desktopOffset(displays, laptop.target, 0.5), 2240 / 3200);
assert.equal(desktopOffset(displays, { ...laptop.target, display: 'missing' }, 0.5), null);
assert.deepEqual(entryPoint(displays, laptop.target, 0.5), { x: 960, y: 1078 });
assert.deepEqual(entryPoint(displays, { display: 'other', side: 'left' }, 0), { x: -1278, y: 362 });
assert.equal(entryPoint(displays, { display: 'missing', side: 'top' }, 0.5), null);
assert.equal(exposed(displays, laptop.target), true);
assert.equal(exposed(displays, { display: 'remote', side: 'left', from: 0, to: 1 }), false);
assert.equal(exposed(displays, { display: 'remote', side: 'left', from: 0, to: 0.25 }), true);
assert.equal(usableTarget(displays, { display: 'remote', side: 'left', from: 0, to: 1 }), true, 'return target may be a shared local edge');
assert.equal(usableTarget(displays, { display: 'missing', side: 'left', from: 0, to: 1 }), false);
const sharedSource = { id: 'shared', source: { display: 'remote', side: 'left', from: 0, to: 1 },
  target: laptop.target, modifiers: ['Command'], key: '' };
assert.equal(usableSource(displays, sharedSource), true, 'shortcut permits a portal at an occupied local edge');
assert.equal(usableSource(displays, { ...sharedSource, modifiers: [] }), false, 'an occupied local edge cannot steal normal movement');
assert.equal(usableSource(displays, { ...sharedSource, modifiers: [], key: 'KeyP' }), true);
assert.equal(usableSource(displays, { ...sharedSource, source: { ...sharedSource.source, display: 'missing' } }), false);
assert.equal(route(normalize([sharedSource]), { display: 'remote', side: 'left', offset: 0.5 }, { modifiers: [], keys: [] }), null);
assert.equal(route(normalize([sharedSource]), { display: 'remote', side: 'left', offset: 0.5 }, { modifiers: ['Command'], keys: [] }).id, 'shared');
const rules = normalize([laptop, msi]);
assert.equal(route(rules, { display: '1', side: 'top', offset: 0.25 }, { modifiers: [], keys: [] }), null,
  'without the configured key, normal local movement stays available');
assert.deepEqual(route(rules, { display: '1', side: 'top', offset: 0.25 }, { modifiers: ['Command'], keys: [] }),
  { id: 'laptop', display: 'remote', side: 'bottom', offset: 0.5 });
assert.deepEqual(route(rules, { display: '2', side: 'left', offset: 0.25 }, { modifiers: ['Alt', 'Shift'], keys: ['KeyP'] }),
  { id: 'msi', display: 'remote', side: 'right', offset: 0.25 }, 'a different source reaches the same target');
assert.equal(route(rules, { display: '2', side: 'left', offset: 0.25 }, { modifiers: ['Alt', 'Shift'], keys: [] }), null);
assert.equal(route(rules, { display: '1', side: 'top', offset: 0.75 }, { modifiers: ['Command'], keys: [] }), null);
// Two different targets on the same peer remain independent even when a local screen lies
// between the originating displays. Neither route may fire without its held shortcut.
const toSecondScreen = { id: 'second-target', source: { display: '2', side: 'left', from: 0, to: 1 },
  target: { display: 'other', side: 'top', from: 0, to: 1 }, modifiers: [], key: 'KeyP' };
const multipleTargets = normalize([laptop, toSecondScreen]);
assert.ok(multipleTargets);
assert.deepEqual(route(multipleTargets, { display: '1', side: 'top', offset: 0.25 }, { modifiers: ['Command'], keys: [] }),
  { id: 'laptop', display: 'remote', side: 'bottom', offset: 0.5 });
assert.equal(route(multipleTargets, { display: '2', side: 'left', offset: 0.5 }, { modifiers: [], keys: [] }), null);
assert.deepEqual(route(multipleTargets, { display: '2', side: 'left', offset: 0.5 }, { modifiers: [], keys: ['KeyP'] }),
  { id: 'second-target', display: 'other', side: 'top', offset: 0.5 });
assert.deepEqual(entryPoint(displays, toSecondScreen.target, 0.5), { x: -640, y: 362 });
const screen = new EventEmitter();
screen.getPrimaryDisplay = () => ({ id: 1 });
screen.getAllDisplays = () => [{ id: 1, bounds: { x: 0, y: 0, width: 100, height: 100 }, scaleFactor: 1 }];
const sent = [];
const map = new KvmMap({ electron: { screen }, send: (m) => sent.push(m), side: () => 'top', getAlong: () => null,
  setAlong: () => {}, portalVersion: 1 });
map.sendDisplays();
assert.equal(sent[0].portalVersion, 1);
map.onDisplays({ displays: [], portalVersion: 1 });
assert.equal(map.peerPortalVersion, 1);
map.reset();
assert.equal(map.peerPortalVersion, 0, 'a reconnect does not inherit the prior peer capability');
map.onDisplays({ displays: [], portalVersion: '1' });
assert.equal(map.peerPortalVersion, 0, 'malformed capability is not trusted');

// Local portals: two external monitors flanking a MacBook, wrapping outer left <-> outer right with Command.
assert.equal(LOCAL_PEER, 'self');
const desk = [
  { id: 'left', x: -1920, y: 0, w: 1920, h: 1080 },
  { id: 'mbp', x: 0, y: 98, w: 1512, h: 982 },
  { id: 'right', x: 1512, y: 0, w: 1920, h: 1080 },
];
const wrapLR = { id: 'wrap-lr', source: { display: 'left', side: 'left', from: 0, to: 1 },
  target: { display: 'right', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
const wrapRL = { id: 'wrap-rl', source: { display: 'right', side: 'right', from: 0, to: 1 },
  target: { display: 'left', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
const sameDisp = { id: 'self-loop', source: { display: 'left', side: 'left', from: 0, to: 1 },
  target: { display: 'left', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
assert.deepEqual(normalize([wrapLR, wrapRL], { local: true }), [wrapLR, wrapRL]);
assert.equal(normalize([sameDisp], { local: true }), null, 'local portal must link two different displays');
assert.ok(normalize([sameDisp]), 'remote portal may reuse the same display id across computers');
assert.equal(usableLocal(desk, wrapLR), true);
assert.equal(usableLocal(desk, sameDisp), false);
assert.equal(usableLocal(desk.slice(0, 2), wrapLR), false, 'missing target display makes local portal unusable');
assert.equal(usableLocal(desk.slice(1), wrapLR), false, 'missing source display makes local portal unusable');
const sharedLocal = { id: 'shared-local', source: { display: 'left', side: 'right', from: 0, to: 1 },
  target: { display: 'right', side: 'right', from: 0, to: 1 }, modifiers: [], key: '' };
assert.equal(usableLocal(desk, sharedLocal), false, 'occupied local source edge still requires a held key');
assert.equal(usableLocal(desk, { ...sharedLocal, modifiers: ['Command'] }), true);
const localRules = normalize([wrapLR, wrapRL], { local: true });
assert.equal(route(localRules, { display: 'left', side: 'left', offset: 0.4 }, { modifiers: [], keys: [] }), null,
  'without Command held, normal pointer behaviour stays unchanged');
const routedLocal = route(localRules, { display: 'left', side: 'left', offset: 0.4 }, { modifiers: ['Command'], keys: [] });
assert.deepEqual(routedLocal, { id: 'wrap-lr', display: 'right', side: 'right', offset: 0.4 });
assert.deepEqual(entryPoint(desk, routedLocal, routedLocal.offset), { x: 3430, y: 432 });
console.log('cursor portal geometry and validation passed');
