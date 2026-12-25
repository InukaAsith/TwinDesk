// SPDX-License-Identifier: GPL-3.0-only
// Runs inside KWin. Only a local, completed title-bar move can nominate a window.
'use strict';
const bus = '@BUS@';
const iface = 'org.twindesk.Moves';
const tracked = new Map();
const popups = new Map();
let candidate = null;

function emit(event, data = {}) {
  callDBus(bus, '/', iface, 'Event', JSON.stringify(Object.assign({ event }, data)));
}

function rect(w) {
  const g = w.frameGeometry;
  return { x: g.x, y: g.y, width: g.width, height: g.height };
}

function screenInfo(output) {
  const g = output.geometry;
  return { name: output.name, x: g.x, y: g.y, width: g.width, height: g.height,
    scale: Number(output.devicePixelRatio) || 1 };
}

// KWin captures the union of a window and its transient popup chain.
// Keep those bounds separate from the application's resize target.
function captureSize(w, g, menus) {
  let left = g.x, top = g.y, right = left + g.width, bottom = top + g.height;
  for (const { owner, popup } of popups.values()) {
    if (owner !== w || !popup || popup.deleted) continue;
    const r = popup.frameGeometry;
    if (!(r.width > 0 && r.height > 0)) continue;
    // Every popup contributes to the crop. Offer only same-process menus
    // whose visibility matches the current side of the window.
    menus.push({ uuid: String(popup.internalId), x: r.x - g.x, y: r.y - g.y,
      width: r.width, height: r.height, local: !w.minimized,
      excluded: popup.pid !== w.pid || !!popup.hidden !== !!w.minimized });
    left = Math.min(left, r.x);
    top = Math.min(top, r.y);
    right = Math.max(right, r.x + r.width);
    bottom = Math.max(bottom, r.y + r.height);
  }
  return { width: right - left, height: bottom - top };
}

function popupChanged(owner) {
  if (owner && !owner.deleted && tracked.has(String(owner.internalId))) emit('change', info(owner));
}

function observePopup(popup) {
  let owner = popup.transientFor;
  while (owner && owner.popupWindow) owner = owner.transientFor;
  if (!owner || !tracked.has(String(owner.internalId))) return;
  popups.set(String(popup.internalId), { owner, popup });
  popup.frameGeometryChanged.connect(() => popupChanged(owner));
  popup.hiddenChanged.connect(() => popupChanged(owner));
  popupChanged(owner);
}

function info(w) {
  const out = screenInfo(w.output);
  const g = rect(w), menus = [];
  const area = workspace.clientArea(KWin.MaximizeArea, w);
  return Object.assign(g, { uuid: String(w.internalId), pid: w.pid, title: String(w.caption),
    capture: captureSize(w, g, menus), menus, scale: out.scale, screenWidth: area.width, screenHeight: area.height,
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

// Qt also uses regular xdg_toplevel windows for properties and other
// dialogs. Follow only a new direct transient of the remote input owner.
function followChild(w, id) {
  const parent = w.transientFor;
  const owner = parent && tracked.get(String(parent.internalId));
  if (!owner?.remote || !parent.minimized || !(w.pid > 0) || parent.pid !== w.pid ||
      w.minimized || w.hidden || !w.minimizable || !(w.normalWindow || w.dialog)) return false;
  const home = rect(w);
  if (!(home.width > 0 && home.height > 0)) return false;
  w.minimized = true;
  if (!w.minimized) return false;
  tracked.set(id, { w, child: true });
  emit('child', Object.assign(info(w), { owner: String(parent.internalId) }));
  return true;
}

function observe(w) {
  if (w.popupWindow) return observePopup(w);
  if (w.specialWindow) return;
  const id = String(w.internalId);
  const child = followChild(w, id);
  if (!child && (!w.normalWindow || !w.moveable || !w.minimizable)) return;
  let origin;
  let moving = false, originalScreen;
  w.interactiveMoveResizeStarted.connect(() => {
    origin = rect(w);
    originalScreen = screenInfo(w.output);
    moving = w.move;
  });
  w.interactiveMoveResizeStepped.connect(() => { moving = moving || w.move; });
  w.interactiveMoveResizeFinished.connect(() => {
    const home = origin;
    origin = null;
    if (!home || !moving || tracked.has(id) || w.deleted || !w.active || w.fullScreen) return;
    const at = edge();
    if (!at) return;
    candidate = { w, home, originalScreen, time: Date.now() };
    emit('drag', Object.assign(info(w), at, { home }));
  });
  const changed = () => {
    const item = tracked.get(id);
    if (!item || w.deleted) return;
    if (!w.minimized) item.remote = false;
    emit('change', info(w));
  };
  w.frameGeometryChanged.connect(changed);
  w.outputChanged.connect(changed);
  w.captionChanged.connect(changed);
  w.activeChanged.connect(changed);
  w.minimizedChanged.connect(changed);
}

function place(item) {
  const w = item.w;
  if (w.deleted) return;
  if (item.child) {
    w.minimized = false;
    return;
  }
  const dest = workspace.screens.find(s => s.name === item.originalScreen.name) || workspace.screens[0];
  const g = dest.geometry;
  const home = item.home;
  if (w.tile) w.tile = null;
  if (w.maximizeMode) w.setMaximize(false, false);
  w.frameGeometry = { x: g.x + home.x - item.originalScreen.x, y: g.y + home.y - item.originalScreen.y,
    width: home.width, height: home.height };
  w.minimized = false;
}

function position(w, size) {
  if (!(size.width > 0 && size.height > 0)) return;
  const area = workspace.clientArea(KWin.MaximizeArea, w);
  const width = Math.min(area.width, size.width), height = Math.min(area.height, size.height);
  const x = Math.max(area.x, Math.min(w.frameGeometry.x, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(w.frameGeometry.y, area.y + area.height - height));
  w.frameGeometry = { x, y, width, height };
}

function routeInput(uuid, input) {
  const args = ['org.kde.KWin', '/TwinDeskInput', 'org.twindesk.Input', 'Send', uuid, JSON.stringify(input)];
  if (input.t === 'prepare' || (input.t === 'in.md' && !input.popup)) {
    args.push(ok => {
      if (!ok && tracked.has(uuid)) emit(input.t === 'prepare' ? 'unsupported' : 'blocked', { uuid });
    });
  }
  callDBus(...args);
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
    if (!candidate.originalScreen) candidate.originalScreen = screenInfo(candidate.w.output);
    tracked.set(m.uuid, candidate);
    candidate = null;
  }
  const item = tracked.get(m.uuid);
  if (!item || item.w.deleted) return emit('gone', { uuid: m.uuid });
  const w = item.w;
  switch (m.cmd) {
    case 'claim':
      place(item);
      position(w, m);
      break;
    case 'park':
      w.minimized = true;
      position(w, m);
      routeInput(m.uuid, { t: 'prepare' });
      break;
    case 'input':
      // An explicit click hands control back to the viewer. Never park a
      // restored window for a hover, a key, a resize or a stale button-up.
      if (m.input.local && m.input.popup) {
        if (!w.minimized && m.input.click && popups.get(m.input.popup)?.owner === w) routeInput(m.uuid, m.input);
        return;
      }
      if (m.input.t === 'release') item.remote = false;
      if (m.input.t === 'in.md' && !m.input.popup) {
        if (!w.minimized) w.minimized = true;
        item.remote = w.minimized;
      }
      if (w.minimized || m.input.t === 'release') routeInput(m.uuid, m.input);
      return;
    case 'resize': position(w, m); break;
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
  const popup = popups.get(uuid);
  if (popup) {
    popups.delete(uuid);
    popupChanged(popup.owner);
    return;
  }
  if (candidate && candidate.w === w) candidate = null;
  if (tracked.delete(uuid)) emit('gone', { uuid });
});
emit('ready');
next();
