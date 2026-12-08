// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugins' pointer, keyboard and windows (capabilities `input` and `windows`, docs/plugins.md; only
// plugins that come with TwinDesk), on the native helper's own commands, the ones mouse and keyboard
// sharing and Apps use: moveTo (absolute), inject k.md / k.mu / k.wh / k.kd / k.ku, type, releaseAll,
// windows, winRaise, winPlace, winSize, winClose. Main process only: shared/plugin-host.js gives them.
//
// Coordinates are desktop points (Electron's DIPs, as plugin-screen.js gives them); the helper works in
// the desktop's physical pixels, so on Windows each point goes through screen.dipToScreenPoint (mixed
// scales), elsewhere points are the helper's own units at scale 1 (Linux).
//
// Never while mouse and keyboard sharing drives this computer or this computer drives another (busy()):
// an agent and a person would fight over the same pointer. Nor while someone uses this computer's own
// mouse or keyboard: the system's idle time (idle(), whole seconds, our own input counts too) says
// there was input in the last second, and it wasn't ours (we sent nothing for HANDS_MS). Every action
// goes in the log.
//
//   input:   can() → {pointer, keys, type, why}; move(x, y); button('left'|'right'|'middle', down);
//            click(x, y, {button, count}); drag(x0, y0, x1, y1); wheel(dx, dy) (lines, + = down/right);
//            keys(['ControlLeft', 'KeyS']) (held in order, let go in reverse); type(text); releaseAll()
//   windows: can() → {list, place, why}; list() → [{id, title, app, pid, bounds (points), popup}];
//            focus(id); place(id, {x, y, width?, height?}) (points); close(id); launch(name)
//   ui (capability `accessibility`: Windows' UI Automation, windows-helper/src/Uia.cs; the Mac's accessibility,
//            mac-helper/.../Ax.swift; Linux's AT-SPI, linux/atspi-agent.py through shared/plugin-atspi.js):
//            can() → {tree, act, why}; tree(windowId?, {depth, max}) → {window_id, title, app, elements, truncated};
//            status() → {enabled} and enable(on) (Linux: the session's accessibility switch);
//            at(x, y) → {element, path}; act(rid, action, value?) → {element}. Elements: {rid, role, name,
//            automation_id, class, bounds (points), enabled, focused, focusable, offscreen, password, actions,
//            value?, toggled?, expanded?, selected?, parent, depth}. act is refused as input is.
'use strict';

const path = require('path');

const BUTTONS = { left: 0, right: 1, middle: 2 }; // the helpers' k.md numbers
const CODE = /^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|(?:Control|Shift|Alt|Meta)(?:Left|Right)|Enter|Escape|Tab|Backspace|Delete|Insert|Space|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|CapsLock|PrintScreen|ContextMenu|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash)$/;
// What people write ("Ctrl+S", "win", "enter") as key codes.
const NAMES = {
  ctrl: 'ControlLeft', control: 'ControlLeft', shift: 'ShiftLeft', alt: 'AltLeft', option: 'AltLeft',
  win: 'MetaLeft', windows: 'MetaLeft', meta: 'MetaLeft', cmd: 'MetaLeft', command: 'MetaLeft', super: 'MetaLeft',
  enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace',
  delete: 'Delete', del: 'Delete', insert: 'Insert', space: 'Space', home: 'Home', end: 'End',
  pageup: 'PageUp', pagedown: 'PageDown', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
};

// "Ctrl+Shift+S" or ['ControlLeft', 'KeyS'] → codes; null when one isn't a key.
function codesOf(v) {
  const parts = Array.isArray(v) ? v : String(v || '').split('+');
  const out = [];
  for (const raw of parts.slice(0, 6)) {
    const p = String(raw).trim();
    if (CODE.test(p)) { out.push(p); continue; }
    const low = p.toLowerCase();
    if (NAMES[low]) out.push(NAMES[low]);
    else if (/^[a-z]$/i.test(p)) out.push('Key' + p.toUpperCase());
    else if (/^[0-9]$/.test(p)) out.push('Digit' + p);
    else if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(p)) out.push(p.toUpperCase());
    else return null;
  }
  return out.length ? out : null;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPE_PIECE = 1; // Windows 11 Notepad mixes up characters that come several in one burst
const HANDS_MS = 1500; // our own input this recent may be what the idle time saw
const TYPE_GAP_MS = 12;

// o: {helper() → the helper or null, busy() → '' | why not now, idle() → seconds since the last input
// (any), el (electron), platform, log}
function helperInput(o) {
  let ownAt = 0; // when we last sent input
  const someone = () => {
    if (!o.idle) return false;
    let idle;
    try { idle = o.idle(); } catch (_) { return false; }
    return idle === 0 && Date.now() - ownAt > HANDS_MS;
  };
  const platform = o.platform || process.platform;
  const el = o.el;
  const log = o.log || console.log;
  const wayland = platform === 'linux' && !!(process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY);
  const pointer = platform === 'win32' || platform === 'linux'; // moveTo: SendInput, XTest, Wayland's uinput absolute pointer; the Mac has none yet
  const can = () => ({ pointer, keys: true, type: !wayland, why: !o.helper() ? 'the helper isn’t running' : o.busy() || (someone() ? 'someone is using this computer now' : '') });
  const helper = () => {
    const h = o.helper();
    if (!h) throw new Error('the helper isn’t running');
    const why = o.busy();
    if (why) throw new Error(why);
    if (someone()) throw new Error('Someone is using this computer (its mouse or keyboard moved in the last second): not now');
    ownAt = Date.now();
    return h;
  };
  const inject = (ev) => helper().send('inject', { ev });
  // Desktop points → the helper's pixels.
  const px = (x, y) => {
    if (platform === 'win32' && el && el.screen.dipToScreenPoint) {
      const p = el.screen.dipToScreenPoint({ x, y });
      return { x: Math.round(p.x), y: Math.round(p.y) };
    }
    return { x: Math.round(x), y: Math.round(y) };
  };
  const at = (x, y) => {
    if (!can().pointer) throw new Error('moving the pointer isn’t there on this computer yet');
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) throw new Error('x and y: desktop points');
    const p = px(Number(x), Number(y));
    helper().send('moveTo', p);
    return p;
  };
  const press = (codes, down) => { for (const code of down ? codes : codes.slice().reverse()) inject({ t: down ? 'k.kd' : 'k.ku', code }); };

  return {
    can,
    codesOf,
    guard: () => { helper(); }, // throws when input isn't possible now (sharing in use, someone at it)
    move(x, y) { const p = at(x, y); log(`[plugins] input: move to ${p.x},${p.y}`); },
    button(b, down) { inject({ t: down ? 'k.md' : 'k.mu', b: BUTTONS[b] !== undefined ? BUTTONS[b] : 0 }); },
    async click(x, y, { button = 'left', count = 1 } = {}) {
      const p = at(x, y);
      const b = BUTTONS[button] !== undefined ? BUTTONS[button] : 0;
      await wait(40);
      for (let i = 0; i < Math.max(1, Math.min(3, count | 0)); i++) {
        inject({ t: 'k.md', b });
        await wait(30);
        inject({ t: 'k.mu', b });
        await wait(60);
      }
      log(`[plugins] input: ${button} click${count > 1 ? ` ×${count}` : ''} at ${p.x},${p.y}`);
    },
    async drag(x0, y0, x1, y1, { button = 'left', steps = 12 } = {}) {
      const b = BUTTONS[button] !== undefined ? BUTTONS[button] : 0;
      at(x0, y0);
      await wait(50);
      inject({ t: 'k.md', b });
      try {
        for (let i = 1; i <= steps; i++) { at(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await wait(25); }
      } finally {
        await wait(50);
        inject({ t: 'k.mu', b });
      }
      log(`[plugins] input: drag ${Math.round(x0)},${Math.round(y0)} → ${Math.round(x1)},${Math.round(y1)}`);
    },
    wheel(dx, dy) { inject({ t: 'k.wh', dx: Number(dx) || 0, dy: Number(dy) || 0, mode: 'line' }); },
    async keys(v) {
      const codes = codesOf(v);
      if (!codes) throw new Error(`keys: ${JSON.stringify(v)} (key codes like ControlLeft, KeyS, or names like Ctrl+S)`);
      press(codes, true);
      await wait(40);
      press(codes, false);
      log(`[plugins] input: keys ${codes.join('+')}`);
    },
    // One character at a time, TYPE_GAP_MS apart: the helpers take a few characters at once (Windows'
    // at most 64), and an app's text box (Windows 11 Notepad) mixes up characters sent in one burst. Line breaks
    // and tabs are the Enter and Tab keys. Stops at once if sharing starts meanwhile.
    async type(text) {
      const t = String(text || '');
      if (!can().type) throw new Error('typing text isn’t there on this computer (Wayland): press keys instead');
      if (t.length > 20000) throw new Error('text: at most 20000 characters at once');
      for (const part of t.split(/(\r?\n|\t)/)) {
        if (!part) continue;
        if (part === '\t' || /^\r?\n$/.test(part)) {
          const code = part === '\t' ? 'Tab' : 'Enter';
          inject({ t: 'k.kd', code });
          inject({ t: 'k.ku', code });
          await wait(TYPE_GAP_MS);
          continue;
        }
        const chars = Array.from(part); // whole characters (an emoji is two UTF-16 units)
        for (let i = 0; i < chars.length; i += TYPE_PIECE) {
          helper().send('type', { text: chars.slice(i, i + TYPE_PIECE).join('') });
          await wait(TYPE_GAP_MS);
        }
      }
      log(`[plugins] input: typed ${t.length} characters`);
    },
    releaseAll() { const h = o.helper(); if (h) h.send('releaseAll', {}); },
  };
}

// o: {helper(), busy(), el, platform, log, launch(name) → Promise}
function helperWindows(o) {
  const platform = o.platform || process.platform;
  const el = o.el;
  const log = o.log || console.log;
  const wayland = platform === 'linux' && !!(process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY);
  const supported = platform === 'win32' || (platform === 'linux' && !wayland);
  const can = () => ({ list: supported, place: supported, why: supported ? (!o.helper() ? 'the helper isn’t running' : '') : platform === 'darwin' ? 'not on the Mac yet' : 'not on Wayland' });
  const h = () => {
    if (!supported) throw new Error(`windows: ${can().why}`);
    const x = o.helper();
    if (!x) throw new Error('the helper isn’t running');
    return x;
  };
  // The helper's physical pixels ↔ desktop points.
  const toPoints = (r) => (platform === 'win32' && el && el.screen.screenToDipRect ? el.screen.screenToDipRect(null, r) : r);
  const toPixels = (r) => (platform === 'win32' && el && el.screen.dipToScreenRect ? el.screen.dipToScreenRect(null, r) : r);
  return {
    can,
    async list() {
      const r = await h().request('windows', {}, 5000);
      return (r && Array.isArray(r.windows) ? r.windows : []).map((w) => ({
        id: String(w.wid), title: w.title || '', app: w.exe ? path.basename(String(w.exe)) : '', pid: w.pid || 0, popup: !!w.popup,
        bounds: toPoints({ x: w.x, y: w.y, width: w.w, height: w.h }),
      }));
    },
    focus(id) { h().send('winRaise', { wid: Number(id) }); log(`[plugins] windows: raise ${id}`); },
    // The window in front: the first app window of the list (it's in stacking order, front first).
    async front() {
      const r = await h().request('windows', {}, 5000);
      const w = (r && Array.isArray(r.windows) ? r.windows : []).find((x) => !x.popup);
      return w ? { id: String(w.wid), title: w.title || '', app: w.exe ? path.basename(String(w.exe)) : '' } : null;
    },
    place(id, { x, y, width, height } = {}) {
      const r = toPixels({ x: Math.round(x), y: Math.round(y), width: Math.round(width || 1), height: Math.round(height || 1) });
      h().send('winPlace', { wid: Number(id), x: r.x, y: r.y });
      if (width && height) h().send('winSize', { wid: Number(id), w: r.width, h: r.height });
      log(`[plugins] windows: ${id} to ${r.x},${r.y}${width && height ? ` ${r.width}×${r.height}` : ''}`);
    },
    close(id) { h().send('winClose', { wid: Number(id) }); log(`[plugins] windows: close ${id}`); },
    launch(name) {
      if (!o.launch) throw new Error('launching apps isn’t there on this computer');
      return o.launch(name);
    },
  };
}

// Launching an app by name: only plain names (notepad, calc, firefox), started the way the system
// starts them (Windows: start, via its App Paths; Linux: on the PATH). No arguments, no paths.
function launcher(platform = process.platform) {
  const { spawn } = require('child_process');
  return (name) => new Promise((resolve, reject) => {
    const n = String(name || '').trim();
    if (!/^[\w][\w .-]{0,60}$/.test(n) || /\.\./.test(n)) return reject(new Error('name: a plain app name, like notepad'));
    const [cmd, args] = platform === 'win32' ? ['cmd.exe', ['/d', '/c', 'start', '""', n]] : platform === 'darwin' ? ['open', ['-a', n]] : [n, []];
    try {
      const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
      p.on('error', (e) => reject(new Error(`${n}: ${e.code === 'ENOENT' ? 'not found' : e.message}`)));
      p.unref();
      setTimeout(() => resolve({ started: n }), 300);
    } catch (e) { reject(e); }
  });
}

// The controls of apps. o: as helperInput's (helper(): the native helper, or on Linux the AT-SPI companion,
// whose available() says why not), guard(): throws when input isn't possible now.
function helperUi(o) {
  const platform = o.platform || process.platform;
  const el = o.el;
  const log = o.log || console.log;
  const can = () => {
    const x = o.helper();
    const why = !x ? 'the helper isn’t running' : x.available ? x.available() : '';
    return { tree: !why, act: !why && !o.busy(), why: why || o.busy() || '' };
  };
  const h = () => {
    const x = o.helper();
    if (!x) throw new Error('the helper isn’t running');
    const why = x.available ? x.available() : '';
    if (why) throw new Error(`reading controls: ${why}`);
    return x;
  };
  const toPoints = (r) => (platform === 'win32' && el && el.screen.screenToDipRect ? el.screen.screenToDipRect(null, r) : r);
  const toPixel = (x, y) => (platform === 'win32' && el && el.screen.dipToScreenPoint ? el.screen.dipToScreenPoint({ x, y }) : { x, y });
  const shape = (e) => {
    if (!e) return null;
    const out = {
      rid: e.rid, role: e.role || '', name: e.name || '', automation_id: e.aid || '', class: e.cls || '',
      bounds: e.w !== undefined ? toPoints({ x: e.x, y: e.y, width: e.w, height: e.h }) : null,
      enabled: !!e.enabled, focused: !!e.focused, focusable: !!e.focusable, offscreen: !!e.offscreen, password: !!e.password,
      actions: Array.isArray(e.actions) ? e.actions : [],
    };
    for (const k of ['value', 'toggled', 'expanded', 'selected', 'parent', 'depth']) if (e[k] !== undefined) out[k] = e[k];
    return out;
  };
  return {
    can,
    async tree(windowId, { depth = 12, max = 800 } = {}) {
      const wid = platform === 'win32' ? Number(windowId) || 0 : windowId ? String(windowId) : undefined; // Linux: "app.frame"; the Mac: an app's pid
      const r = await h().request('uiaTree', { ...(wid !== undefined ? (platform === 'darwin' ? { pid: Number(wid) || undefined } : { wid }) : {}), depth, max }, 12000);
      return { window_id: String(r.wid), title: r.title || '', app: r.app || '', elements: (r.elements || []).map(shape), truncated: !!r.truncated };
    },
    async status() { return platform === 'linux' ? { enabled: !!(await h().request('uiaStatus', {}, 4000)).enabled } : { enabled: true }; },
    async enable(on) { if (platform !== 'linux') return { enabled: true }; return { enabled: !!(await h().request('uiaEnable', { on: !!on }, 4000)).enabled }; },
    async at(x, y) {
      const p = toPixel(Number(x), Number(y));
      const r = await h().request('uiaAt', { x: Math.round(p.x), y: Math.round(p.y) }, 6000);
      return { element: shape(r.element), path: (r.path || []).map((a) => ({ role: a.role, name: a.name, window_id: a.handle ? String(a.handle) : '' })) };
    },
    async act(rid, action, value) {
      if (o.guard) o.guard();
      const r = await h().request('uiaAct', { rid: String(rid), action: String(action), ...(value !== undefined ? { value: String(value) } : {}) }, 8000);
      log(`[plugins] accessibility: ${action} ${rid}`);
      return { element: shape(r.element) };
    },
  };
}

module.exports = { helperInput, helperWindows, helperUi, launcher, codesOf };
