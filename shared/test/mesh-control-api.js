// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-control-api.js (GET/POST /v1/pair, /v1/audio, GET /v1/kvm) and the cursor map of
// shared/mesh-layout-api.js for a device that isn't selected (consent is a getter there).
// Run with: node shared/test/mesh-control-api.js
'use strict';

const assert = require('assert');
const { createMeshControlApi } = require('../mesh-control-api.js');
const { createMeshLayoutApi } = require('../mesh-layout-api.js');

const me = 'me';
const a = 'aaa'; // selected: its switches are the settings
const b = 'bbb'; // not selected: its pair goes through consent
const features = {
  audio: { out: ['audio', 'send'], in: ['audio', 'receive'] },
  cursor: { out: ['kvm', 'driveOther'], in: ['kvm', 'beDriven'] },
  clipboard: { out: ['clipboard', 'send'], in: ['clipboard', 'receive'] },
  rezume: { out: ['rezume', 'send'] }, // not in the matrix: not offered
};
const settings = { audio: { send: false, receive: true, muteLocal: false, micSend: false, micReceive: false, volume: 0.8 }, kvm: {}, clipboard: {} };
const pairs = {}; // consent's pairs for devices that aren't selected
const consent = {
  get(id, f, dir) {
    if (id === a) { const [sec, key] = features[f][dir]; return !!settings[sec][key]; }
    return !!(pairs[id] && pairs[id][f] && pairs[id][f][dir]);
  },
  set(id, f, dir, on) { ((pairs[id] = pairs[id] || {})[f] = pairs[id][f] || {})[dir] = on; return true; },
};
const hub = { selectedId: a };
const log = [];
const syncAction = (f, dir, on) => { const [sec, key] = features[f][dir]; settings[sec][key] = on; log.push(['sync', f, dir, on]); };
const setAudio = (partial) => { Object.assign(settings.audio, partial); log.push(['setAudio', partial]); };
const reapplyAudio = () => log.push(['reapply']);
const kvmState = { mode: 'driving', partner: b };
const api = createMeshControlApi({
  hub, consent: () => consent, features, settings: () => settings, syncAction, setAudio, reapplyAudio,
  kvm: () => kvmState, selfId: me, knownIds: () => [me, a, b],
});

// GET /v1/pair: every other device, the matrix's features only
const p0 = api.pair.get();
assert.deepStrictEqual(Object.keys(p0).sort(), [a, b]);
assert.deepStrictEqual(Object.keys(p0[a]).sort(), ['audio', 'clipboard', 'cursor']);
assert.deepStrictEqual(p0[a].audio, { out: false, in: true });

// POST /v1/pair: the selected device through its settings, another through consent
let r = api.pair.post({ id: a, feature: 'cursor', dir: 'out', on: true });
assert.strictEqual(r.ok, true);
assert.strictEqual(settings.kvm.driveOther, true);
r = api.pair.post({ id: b, feature: 'audio', out: true, in: false });
assert.strictEqual(r.ok, true);
assert.deepStrictEqual(r.body.audio, { out: true, in: false });
assert.deepStrictEqual(log.slice(-1), [['reapply']]); // a sound switch takes effect now
assert.strictEqual(api.pair.post({ id: 'nope', feature: 'audio', dir: 'out', on: true }).error, 'unknown device');
assert.strictEqual(api.pair.post({ id: b, feature: 'rezume', dir: 'out', on: true }).error, 'feature');
assert.strictEqual(api.pair.post({ id: b, feature: 'toString', dir: 'out', on: true }).error, 'feature');
assert.strictEqual(api.pair.post({ id: b, feature: 'audio', dir: 'out', on: 'yes' }).error, 'dir and on');
assert.strictEqual(api.pair.post({ id: b, feature: 'audio' }).error, 'dir and on');

// GET/POST /v1/audio
let g = api.audio.get();
assert.strictEqual(g.volume, 0.8);
assert.deepStrictEqual(g.peers[b], { out: true, in: false });
log.length = 0;
r = api.audio.post({ micSend: true, muteLocal: true, peers: { [b]: { in: true }, [a]: { out: true } } });
assert.strictEqual(r.ok, true);
assert.strictEqual(r.body.micSend, true);
assert.deepStrictEqual(r.body.peers[b], { out: true, in: true });
assert.deepStrictEqual(r.body.peers[a], { out: true, in: true });
assert.deepStrictEqual(log, [['sync', 'audio', 'out', true], ['setAudio', { muteLocal: true, micSend: true }]]);
log.length = 0;
assert.strictEqual(api.audio.post({ peers: { [b]: { out: false } } }).ok, true);
assert.deepStrictEqual(log, [['reapply']]);
assert.strictEqual(api.audio.post({ micSend: 1 }).error, 'micSend');
assert.strictEqual(api.audio.post({ volume: 2 }).error, 'volume');
assert.strictEqual(api.audio.post({ peers: [] }).error, 'peers');
assert.strictEqual(api.audio.post({ peers: { nope: { in: true } } }).error, 'unknown device');
assert.strictEqual(api.audio.post({ peers: { [b]: { in: 'x' } } }).error, 'peers');
assert.strictEqual(api.audio.post({ unknownKey: true }).ok, true); // nothing to change

// GET /v1/kvm
assert.deepStrictEqual(api.kvm.get(), { mode: 'driving', partner: b, selected: a });

// POST /v1/layout's cursor map for a device that isn't selected: consent() is a getter
const layout = createMeshLayoutApi({
  layoutSync: () => ({ layout: { rev: 1 }, view: () => ({ cells: {} }), setCells: () => ({ ok: true }) }),
  consent: () => consent, hub, syncAction, selfId: me, knownIds: () => [me, a, b],
});
const lr = layout.post({ cells: [{ id: me, x: 0, y: 0 }], cursor: { [b]: true } });
assert.strictEqual(lr.ok, true, JSON.stringify(lr));
assert.deepStrictEqual(pairs[b].cursor, { out: true, in: true });

console.log('mesh-control-api: ok');
