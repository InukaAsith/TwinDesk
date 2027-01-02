// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Local API layout actions for Multi-device (wired from */mesh/main.js).
'use strict';

const LAPI = require('./layout-api.js');
const { setPair } = require('./mesh-control-api.js');

function createMeshLayoutApi({ layoutSync, consent, hub, syncAction, selfId, knownIds }) {
  // One switch the way the Multi-device tab sets it (shared/mesh-control-api.js); consent is a getter.
  const syncCursor = (id, on) => {
    setPair({ hub, consent, syncAction }, id, 'cursor', 'out', on);
    setPair({ hub, consent, syncAction }, id, 'cursor', 'in', on);
  };
  return {
    get: () => LAPI.getLayoutResponse(layoutSync(), consent && consent()),
    post: (body) => LAPI.postLayout(body, {
      layoutSync: layoutSync(),
      consent: consent && consent(),
      syncCursor,
      knownIds: knownIds(),
      selfId,
    }),
  };
}

module.exports = { createMeshLayoutApi };