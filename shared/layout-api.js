// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Local API › GET/POST /v1/layout (Multi-device): read and change the shared screen grid live.
// Pure validation and response shaping; the mesh process wires layout-sync and consent.
'use strict';

const L = require('./layout.js');

// [{ id, x, y }, …] -> { [id]: { x, y } }
function cellsMapFromArray(cells) {
  if (!Array.isArray(cells)) return null;
  const out = {};
  for (const c of cells.slice(0, 64)) {
    if (!c || typeof c !== 'object') return null;
    const id = typeof c.id === 'string' ? c.id : '';
    if (!id || id.length > 64 || !Number.isInteger(c.x) || !Number.isInteger(c.y)) return null;
    if (out[id]) return null;
    out[id] = { x: c.x, y: c.y };
  }
  return out;
}

function layoutCellsArray(cells) {
  return Object.keys(cells || {}).sort().map((id) => ({ id, ...cells[id] }));
}

function getLayoutResponse(layoutSync, consent) {
  if (!layoutSync) return { error: 'not in Multi-device' };
  const v = layoutSync.view();
  const cursor = {};
  const ids = Object.keys(v.cells);
  for (const id of ids) {
    if (!consent) continue;
    cursor[id] = consent.get(id, 'cursor', 'out') && consent.get(id, 'cursor', 'in');
  }
  return {
    rev: layoutSync.layout.rev,
    by: layoutSync.layout.by,
    cells: layoutCellsArray(v.cells),
    grid: L.grid(v),
    cursor,
  };
}

// Returns { ok: true, body } or { ok: false, status, error }.
function postLayout(body, { layoutSync, consent, syncCursor, knownIds, selfId }) {
  if (!layoutSync) return { ok: false, status: 404, error: 'not in Multi-device' };
  const cellsMap = cellsMapFromArray(body.cells);
  if (!cellsMap || !Object.keys(cellsMap).length) return { ok: false, status: 400, error: 'cells' };
  const known = new Set(knownIds || []);
  for (const id of Object.keys(cellsMap)) {
    if (!known.has(id)) return { ok: false, status: 400, error: 'unknown device' };
  }
  const r = layoutSync.setCells(cellsMap);
  if (!r.ok) return { ok: false, status: 400, error: r.error || 'layout' };
  if (body.cursor && typeof body.cursor === 'object' && !Array.isArray(body.cursor) && syncCursor) {
    for (const id of Object.keys(body.cursor).slice(0, 64)) {
      const on = body.cursor[id];
      if (!known.has(id) || typeof on !== 'boolean') continue;
      syncCursor(id, on);
    }
  }
  const out = getLayoutResponse(layoutSync, consent);
  return { ok: true, body: out };
}

module.exports = { cellsMapFromArray, layoutCellsArray, getLayoutResponse, postLayout };