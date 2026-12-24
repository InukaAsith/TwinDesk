// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { LOCAL_PEER, normalize, mapOffset, desktopOffset, route, entryPoint, exposed, usableSource, usableTarget, usableLocal, exportRules, importRules } = require('../cursor-portals.js');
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

// Export/import bundles name displays instead of machine ids, and resolve them on the other machine.
const named = (arr) => arr.map((d, i) => ({ ...d, id: String(i + 1), name: d.id === 'left' ? 'LeftMon' : d.id === 'right' ? 'RightMon' : 'MacBook' }));
const deskA = named(desk);
const wrapA = localRules.map((r) => ({ ...r, source: { ...r.source, display: r.source.display === 'left' ? '1' : '2' }, target: { ...r.target, display: r.target.display === 'left' ? '1' : '3' } }));
const bundle = exportRules(wrapA, { mine: deskA, local: true });
assert.ok(bundle && bundle.kind === 'twindesk-cursor-portals' && bundle.version === 1 && bundle.local === true, 'bundle header');
assert.equal(bundle.rules[0].source.displayName, 'LeftMon');
assert.equal(bundle.rules[0].target.displayName, 'RightMon');
assert.ok(!JSON.stringify(bundle).includes('"display":'), 'bundle carries no display ids');
const deskB = deskA.map((d) => ({ ...d, id: 'x' + d.id }));
const back = importRules(JSON.stringify(bundle), { mine: deskB, local: true });
assert.deepEqual(back, wrapA.map((r) => ({ ...r, source: { ...r.source, display: 'x' + r.source.display }, target: { ...r.target, display: 'x' + r.target.display } })),
  'round trip lands on the same named edges with this machine ids');
assert.equal(importRules(bundle, { mine: deskB.slice(0, 2), local: true }), null, 'a named display missing here refuses the whole import');
assert.equal(importRules(bundle, { mine: deskB, local: false, theirs: deskB }), null, 'local bundle will not import as remote');
assert.equal(importRules('not json', { mine: deskB, local: true }), null, 'garbage refuses');
assert.equal(exportRules(wrapA, { mine: deskA.map((d) => ({ ...d, name: 'Same' })), local: true }), null, 'two displays sharing a name cannot be exported');
const dupDesk = deskB.map((d) => ({ ...d, name: d.name === 'RightMon' ? 'LeftMon' : d.name }));
assert.equal(importRules(bundle, { mine: dupDesk, local: true }), null, 'ambiguous name refuses the import');
// Remote bundles are tied to the peer they were made for.
const mineR = [{ id: 'a', name: 'Laptop', x: 0, y: 0, w: 100, h: 100 }];
const theirsR = [{ id: 'b', name: 'ARZOPA', x: 0, y: 0, w: 100, h: 100 }];
const remoteRule = [{ id: 'r1', source: { display: 'a', side: 'right', from: 0, to: 0.5 }, target: { display: 'b', side: 'bottom', from: 0, to: 1 }, modifiers: ['Command'], key: '' }];
const remoteBundle = exportRules(remoteRule, { mine: mineR, theirs: theirsR, peerName: 'Office PC' });
assert.equal(remoteBundle.peerName, 'Office PC');
assert.ok(importRules(remoteBundle, { mine: mineR, theirs: theirsR, peerName: 'Office PC' }), 'same peer imports');
assert.equal(importRules(remoteBundle, { mine: mineR, theirs: theirsR, peerName: 'Other PC' }), null, 'a bundle for another peer refuses');
assert.equal(importRules(remoteBundle, { mine: mineR, theirs: [], peerName: 'Office PC' }), null, 'peer displays not connected refuses');
console.log('cursor portal geometry and validation passed');

// Displays renumbered by the OS (two monitors swapped ids): saved names find them again.
{
  const { resolve, resolveEnd, named } = require('../cursor-portals.js');
  const before = [{ id: '2', name: 'Modern', x: -3440, y: 0, w: 3440, h: 1440 }, { id: '3', name: 'Optix', x: 1512, y: 0, w: 2560, h: 1440 }];
  const after = [{ id: '3', name: 'Modern', x: -3440, y: 0, w: 3440, h: 1440 }, { id: '2', name: 'Optix', x: 1512, y: 0, w: 2560, h: 1440 }];
  const wrap = { id: 'wrap', source: { display: '3', side: 'right', from: 0, to: 1 }, target: { display: '2', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
  const saved = named(before, before, [wrap]);
  assert.deepEqual(saved[0].source, { ...wrap.source, name: 'Optix' });
  assert.deepEqual(saved[0].target, { ...wrap.target, name: 'Modern' });
  assert.deepEqual(normalize(saved), saved, 'names survive normalize');
  assert.equal(normalize([{ ...wrap, source: { ...wrap.source, name: 5 } }]), null);
  assert.deepEqual(resolve(before, before, saved), saved, 'unchanged ids stay');
  const moved = resolve(after, after, saved)[0];
  assert.equal(moved.source.display, '2');
  assert.equal(moved.target.display, '3');
  assert.equal(usableLocal(after, moved), true);
  assert.equal(route([moved], { display: '2', side: 'right', offset: 0.5 }, { modifiers: ['Command'], keys: [] }).display, '3');
  assert.equal(route([moved], { display: '3', side: 'right', offset: 0.5 }, { modifiers: ['Command'], keys: [] }), null, 'nothing left on the old id');
  // Name gone or on two displays: unmatched, unusable, never another monitor.
  const twins = [{ id: '2', name: 'Optix', x: 0, y: 0, w: 100, h: 100 }, { id: '3', name: 'Optix', x: 100, y: 0, w: 100, h: 100 }];
  assert.equal(resolveEnd(twins, { display: '4', side: 'left', from: 0, to: 1, name: 'Optix' }).unmatched, true);
  const gone = resolve([{ id: '3', name: 'Other', x: 0, y: 0, w: 100, h: 100 }, { id: '2', name: 'Modern', x: 100, y: 0, w: 100, h: 100 }], after, saved)[0];
  assert.equal(gone.source.unmatched, true);
  assert.equal(usableSource(after, gone), false);
  assert.equal(entryPoint(after, gone.source, 0.5), null);
  assert.deepEqual(normalize([gone])[0].source, saved[0].source, 'the unmatched mark is not saved');
  // Rules saved without names keep going by id; a saved name is never overwritten.
  assert.deepEqual(resolve(after, after, [wrap]), [wrap]);
  assert.equal(named(after, after, saved)[0].source.name, 'Optix');
  // Saved before names existed: named once from where they point now, then nothing more to save.
  const { withNames } = require('../cursor-portals.js');
  assert.deepEqual(withNames(before, before, [wrap]), saved);
  assert.equal(withNames(before, before, saved), null, 'already named');
  assert.equal(withNames([], [], [wrap]), null, 'displays not known yet: nothing saved');
}
