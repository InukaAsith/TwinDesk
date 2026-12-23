// SPDX-License-Identifier: GPL-3.0-only
// Runs inside KWin. Only a local, completed title-bar move can nominate a window.
'use strict';
const bus = '@BUS@';
const iface = 'org.twindesk.Moves';
const tracked = new Map();
let candidate = null;

function emit(event, data = {}) {
  callDBus(bus, '/', iface, 'Event', JSON.stringify(Object.assign({ event }, data)));
}

function rect(w) {
  const g = w.frameGeometry;
  return { x: g.x, y: g.y, width: g.width, height: g.height };
}

function info(w) {
  return Object.assign(rect(w), { uuid: String(w.internalId), pid: w.pid, title: String(w.caption),
    active: !!w.active, minimized: !!w.minimized });
}

function edge() {
  const p = workspace.cursorPos, g = workspace.virtualScreenGeometry;
  const x = p.x - g.x, y = p.y - g.y;
  if (x < 2) return { side: 'left', offset: y / g.height };
  if (x >= g.width - 2) return { side: 'right', offset: y / g.height };
  if (y < 2) return { side: 'top', offset: x / g.width };
  if (y >= g.height - 2) return { side: 'bottom', offset: x / g.width };
  return null;
}

function observe(w) {
  if (!w.normalWindow || !w.moveable || !w.minimizable || w.specialWindow) return;
  const id = String(w.internalId);
  let origin;
  let moving = false;
  w.interactiveMoveResizeStarted.connect(() => { origin = rect(w); moving = w.move; });
  w.interactiveMoveResizeStepped.connect(() => { moving = moving || w.move; });
  w.interactiveMoveResizeFinished.connect(() => {
    const home = origin;
    origin = null;
    if (!home || !moving || tracked.has(id) || w.deleted || !w.active || w.fullScreen) return;
    const at = edge();
    if (!at) return;
    candidate = { w, home, time: Date.now() };
    emit('drag', Object.assign(info(w), at));
  });
  const changed = () => { if (tracked.has(id) && !w.deleted) emit('change', info(w)); };
  w.frameGeometryChanged.connect(changed);
  w.captionChanged.connect(changed);
  w.activeChanged.connect(changed);
  w.minimizedChanged.connect(changed);
}

function place(item) {
  const w = item.w;
  if (w.deleted) return;
  w.minimized = false;
  if (w.maximizeMode) w.setMaximize(false, false);
  w.frameGeometry = Object.assign({}, item.home);
}

function execute(m) {
  if (m.cmd === 'stop') {
    for (const item of tracked.values()) place(item);
    tracked.clear();
    emit('stopped');
    return;
  }
  if (m.cmd === 'claim' && candidate && String(candidate.w.internalId) === m.uuid &&
      Date.now() - candidate.time < 2000 && !candidate.w.deleted) {
    tracked.set(m.uuid, candidate);
    candidate = null;
  }
  const item = tracked.get(m.uuid);
  if (!item || item.w.deleted) return emit('gone', { uuid: m.uuid });
  const w = item.w;
  switch (m.cmd) {
    case 'claim': place(item); break;
    case 'park': w.minimized = true; break;
    case 'focus':
      w.minimized = false;
      workspace.activeWindow = w;
      break;
    case 'resize': {
      const g = rect(w);
      const area = w.output.geometry;
      g.width = Math.min(area.width, m.width);
      g.height = Math.min(area.height, m.height);
      g.x = Math.max(area.x, Math.min(g.x, area.x + area.width - g.width));
      g.y = Math.max(area.y, Math.min(g.y, area.y + area.height - g.height));
      w.frameGeometry = g;
      break;
    }
    case 'return':
      tracked.delete(m.uuid);
      place(item);
      return;
  }
  emit('status', Object.assign(info(w), { cmd: m.cmd }));
}

function next() {
  callDBus(bus, '/', iface, 'Next', (command) => {
    if (!command) return;
    const m = JSON.parse(command);
    if (m.cmd) execute(m);
    if (m.cmd !== 'stop') next();
  });
}

workspace.stackingOrder.forEach(observe);
workspace.windowAdded.connect(observe);
workspace.windowRemoved.connect((w) => {
  const uuid = String(w.internalId);
  if (candidate && candidate.w === w) candidate = null;
  if (tracked.delete(uuid)) emit('gone', { uuid });
});
emit('ready');
next();
