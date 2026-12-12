// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Local API layout actions for Multi-device (wired from */mesh/main.js).
'use strict';

const LAPI = require('./layout-api.js');

function createMeshLayoutApi({ layoutSync, consent, hub, syncAction, selfId, knownIds }) {
  const syncCursor = (id, on) => {
    if (hub && id === hub.selectedId) {
      if (syncAction) {
        syncAction('cursor', 'out', on);
        syncAction('cursor', 'in', on);
      }
    } else if (consent && consent()) { // a getter (main.js): consent.set threw for every other device (#482)
      consent().set(id, 'cursor', 'out', on);
      consent().set(id, 'cursor', 'in', on);
    }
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