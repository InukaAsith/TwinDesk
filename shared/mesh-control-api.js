// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Local API: the per-pair switches (GET/POST /v1/pair), this computer's sound and microphone
// (GET/POST /v1/audio) and where the keyboard and mouse are (GET /v1/kvm), for the person's own
// scripts (docs/local-api.md). Pure validation and shaping.
// Multi-device (createMeshControlApi, wired by */mesh/main.js): a switch changes the same way as the
// Multi-device tab's, the selected device's through its settings (syncAction), any other device's
// pair through consent. One-to-one (createPairControlApi, wired by */main.js): the one other device
// is "peer", and its switches are this computer's own settings (pairsync.js FEATURES).
// Most of these switches belong to a plugin (o.running(pluginId), shared/plugin-host.js): while it is off,
// GET shows its switches as they are kept with "plugin": false beside them, and POST refuses them (409).
'use strict';

// Audio › the switches a script may set: booleans, and the volume (0–1).
const AUDIO_BOOL = ['send', 'receive', 'muteLocal', 'micSend', 'micReceive'];
// The Multi-device tab's matrix (shared/mesh-edges.js): the switches GET/POST /v1/pair know.
const MATRIX = ['clipboard', 'notifs', 'audio', 'files', 'cursor', 'terminal', 'apps'];
// The plugin each switch belongs to (shared/plugins/<id>); cursor is the app's own.
const PLUGIN = { clipboard: 'clipboard', notifs: 'notifications', audio: 'audio', files: 'files', terminal: 'terminal', apps: 'apps' };

function setPair({ hub, consent, syncAction }, id, feature, dir, on) {
  if (hub && id === hub.selectedId) {
    if (syncAction) syncAction(feature, dir, on);
    return true;
  }
  const c = consent && consent();
  if (!c) return false;
  c.set(id, feature, dir, on);
  return true;
}

function createMeshControlApi(o) {
  const { hub, consent, settings, setAudio, reapplyAudio, kvm, knownIds, selfId } = o;
  // A pair's switch as it is now: o.getSwitch (one-to-one: the settings), else consent.
  const on = (id, f, dir) => {
    if (o.getSwitch) return !!o.getSwitch(id, f, dir);
    const c = consent && consent();
    return !!(c && c.get(id, f, dir));
  };
  const features = Object.fromEntries(MATRIX.filter((f) => o.features && o.features[f]).map((f) => [f, o.features[f]]));
  const peers = () => (knownIds() || []).filter((id) => id !== selfId);
  // The switch's plugin while it is off, else ''.
  const offPlugin = (f) => (PLUGIN[f] && o.running && !o.running(PLUGIN[f]) ? PLUGIN[f] : '');
  const pluginOff = (f) => ({ ok: false, status: 409, error: `plugin off: ${PLUGIN[f]}` });
  const pairOf = (id) => {
    const out = {};
    for (const f of Object.keys(features)) {
      out[f] = {};
      for (const dir of ['out', 'in']) if (features[f][dir]) out[f][dir] = on(id, f, dir);
      if (offPlugin(f)) out[f].plugin = false;
    }
    return out;
  };
  const getPairs = () => Object.fromEntries(peers().map((id) => [id, pairOf(id)]));
  const getAudio = () => {
    const a = settings().audio || {};
    const out = { volume: typeof a.volume === 'number' ? a.volume : 1, peers: {} };
    for (const k of AUDIO_BOOL) out[k] = !!a[k];
    for (const id of peers()) out.peers[id] = { out: on(id, 'audio', 'out'), in: on(id, 'audio', 'in') };
    if (offPlugin('audio')) out.plugin = false;
    return out;
  };
  // { id, feature, dir, on } or { id, feature, out?, in? }
  const postPair = (body) => {
    const id = typeof body.id === 'string' ? body.id : '';
    const f = Object.prototype.hasOwnProperty.call(features, body.feature) ? features[body.feature] : null;
    if (!id || !peers().includes(id)) return { ok: false, status: 400, error: 'unknown device' };
    if (!f) return { ok: false, status: 400, error: 'feature' };
    if (offPlugin(body.feature)) return pluginOff(body.feature);
    const sets = [];
    if (typeof body.dir === 'string') sets.push([body.dir, body.on]);
    for (const dir of ['out', 'in']) if (dir in body) sets.push([dir, body[dir]]);
    if (!sets.length || sets.some(([dir, on]) => !f[dir] || typeof on !== 'boolean')) return { ok: false, status: 400, error: 'dir and on' };
    for (const [dir, on] of sets) setPair(o, id, body.feature, dir, on);
    if (body.feature === 'audio' && reapplyAudio) reapplyAudio(); // a pair's sound switch takes effect now
    return { ok: true, body: { id, ...pairOf(id) } };
  };
  // { send?, receive?, muteLocal?, micSend?, micReceive?, volume?, peers?: { id: { out?, in? } } }
  const postAudio = (body) => {
    if (offPlugin('audio')) return pluginOff('audio');
    const partial = {};
    for (const k of AUDIO_BOOL) {
      if (!(k in body)) continue;
      if (typeof body[k] !== 'boolean') return { ok: false, status: 400, error: k };
      partial[k] = body[k];
    }
    if ('volume' in body) {
      if (typeof body.volume !== 'number' || !(body.volume >= 0 && body.volume <= 1)) return { ok: false, status: 400, error: 'volume' };
      partial.volume = body.volume;
    }
    const map = body.peers && typeof body.peers === 'object' && !Array.isArray(body.peers) ? body.peers : null;
    if (body.peers !== undefined && !map) return { ok: false, status: 400, error: 'peers' };
    const sets = [];
    for (const id of Object.keys(map || {}).slice(0, 64)) {
      const p = map[id];
      if (!peers().includes(id) || !p || typeof p !== 'object') return { ok: false, status: 400, error: 'unknown device' };
      for (const dir of ['out', 'in']) {
        if (!(dir in p)) continue;
        if (typeof p[dir] !== 'boolean') return { ok: false, status: 400, error: 'peers' };
        sets.push([id, dir, p[dir]]);
      }
    }
    for (const [id, dir, on] of sets) setPair(o, id, 'audio', dir, on);
    if (Object.keys(partial).length) setAudio(partial);
    else if (sets.length && reapplyAudio) reapplyAudio();
    return { ok: true, body: getAudio() };
  };
  const getKvm = () => {
    const k = kvm && kvm();
    return {
      mode: (k && k.mode) || 'home', // home, driving (this computer's keyboard and mouse are on another) or driven
      partner: (k && k.partner) || null,
      selected: (hub && hub.selectedId) || null,
    };
  };
  return { pair: { get: getPairs, post: postPair }, audio: { get: getAudio, post: postAudio }, kvm: { get: getKvm } };
}

// One-to-one: the same calls, for the one other device ("peer"). features: pairsync.js FEATURES
// (feature → dir → [section, key] of this computer's settings); setSwitch(feature, dir, on) changes
// one as the window does (and pair sync tells the other computer); kvm() → the Kvm (its mode).
const PEER = 'peer';
function createPairControlApi({ features, settings, setSwitch, setAudio, kvm, running }) {
  return createMeshControlApi({
    hub: { selectedId: PEER }, consent: null, features, settings, setAudio, running,
    getSwitch: (id, f, dir) => {
      const p = features[f] && features[f][dir];
      return !!(p && (settings()[p[0]] || {})[p[1]]);
    },
    syncAction: setSwitch,
    kvm: () => {
      const mode = (kvm() && kvm().mode) || 'home';
      return { mode, partner: mode === 'home' ? null : PEER };
    },
    selfId: 'self', knownIds: () => ['self', PEER],
  });
}

module.exports = { createMeshControlApi, createPairControlApi, setPair, AUDIO_BOOL, PEER, PLUGIN };
