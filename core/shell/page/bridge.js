// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// In every page of the native shell, before anything of the page's: what a preload script gets from
// require('electron') (contextBridge, ipcRenderer, webUtils), over the system web view's message handler.
// node/electron.js puts the preload in, and a secret (T) without which the shell drops a message: a page
// that finds the handler by itself can send nothing. Nothing here hands T out.
(function (T, ENV, preloads) {
  'use strict';
  const box = window.webkit ? window.webkit.messageHandlers.td : window.chrome.webview;
  const raw = box.postMessage.bind(box);
  const stringify = JSON.stringify;
  const { isArray } = Array;
  const { keys, defineProperty, create } = Object;
  const btoa1 = window.btoa.bind(window);
  const atob1 = window.atob.bind(window);
  const log = console.error.bind(console);

  // Bytes go as base64 (node/values.js, the other end).
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa1(s); };
  const un64 = (s) => { const d = atob1(s); const u = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) u[i] = d.charCodeAt(i); return u; };
  function enc(v, depth) {
    if (v === undefined) return { $u: 1 };
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
    if (typeof v === 'bigint') return { $i: String(v) };
    if (typeof v !== 'object') throw new Error('An object could not be cloned.');
    if (depth > 60) throw new Error('An object could not be cloned.');
    if (v instanceof ArrayBuffer) return { $b: b64(new Uint8Array(v)), a: 1 };
    if (ArrayBuffer.isView(v)) return { $b: b64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
    if (v instanceof Date) return { $d: v.getTime() };
    if (isArray(v)) { const out = []; for (let i = 0; i < v.length; i++) out[i] = enc(v[i], depth + 1); return out; }
    const out = {};
    for (const k of keys(v)) if (v[k] !== undefined) out[k] = enc(v[k], depth + 1);
    return out;
  }
  function dec(v) {
    if (v === null || typeof v !== 'object') return v;
    if (isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = dec(v[i]); return v; }
    if (typeof v.$b === 'string') { const u = un64(v.$b); return v.a ? u.buffer : u; }
    if (v.$u === 1) return undefined;
    if (typeof v.$n === 'string') return Number(v.$n);
    if (typeof v.$d === 'number') return new Date(v.$d);
    if (typeof v.$i === 'string') return BigInt(v.$i);
    for (const k of keys(v)) v[k] = dec(v[k]);
    return v;
  }
  const post = (...m) => raw(T + stringify(m));

  let seq = 0;
  const waiting = create(null);
  const heard = create(null);
  const event = { sender: null };
  const add = (ch, fn, once) => { (heard[ch] = heard[ch] || []).push({ fn, once }); return ipcRenderer; };
  const ipcRenderer = {
    send: (ch, ...a) => post('send', ch, enc(a, 0)),
    invoke: (ch, ...a) => new Promise((ok, no) => {
      const id = ++seq;
      const m = enc(a, 0);
      waiting[id] = { ok, no, ch };
      post('invoke', ch, m, id);
    }),
    on: (ch, fn) => add(ch, fn, false),
    once: (ch, fn) => add(ch, fn, true),
    removeListener: (ch, fn) => { heard[ch] = (heard[ch] || []).filter((x) => x.fn !== fn); return ipcRenderer; },
    removeAllListeners: (ch) => { delete heard[ch]; return ipcRenderer; },
  };
  ipcRenderer.addListener = ipcRenderer.on;
  ipcRenderer.off = ipcRenderer.removeListener;
  const contextBridge = { exposeInMainWorld: (name, api) => defineProperty(window, name, { value: api, enumerable: true, configurable: false, writable: false }) };

  // A plugin's layer in a phone's window runs in a world of its own, which shares the page's document alone. What it says and hears goes as
  // events by a name the engine gave the two of them (pageRun in engine/appandroid.cpp, which makes its end): nobody else knows it.
  const layers = create(null);
  contextBridge.exposeInIsolatedWorld = (world, name, api) => {
    const at = layers[world];
    if (!at) return;
    document.addEventListener(at + '>', (e) => api.send(JSON.parse(e.data)));
    api.on((m) => document.dispatchEvent(new MessageEvent(at + '<', { data: stringify(m) })));
  };

  // A dropped or chosen file's path: the shell sends the paths just before the page gets the files.
  let dropped = [];
  const due = [];
  const known = new WeakMap();
  const webUtils = {
    getPathForFile: (f) => {
      if (!(f instanceof File)) throw new TypeError('not a File');
      if (!known.has(f)) {
        const i = dropped.findIndex((p) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1) === f.name);
        known.set(f, i < 0 ? '' : dropped.splice(i, 1)[0]);
      }
      return known.get(f);
    },
  };

  // Windows' web view gives a file's path to the shell alone, and only later: the page gets its event when the paths are here.
  if (box.postMessageWithAdditionalObjects) {
    const give = box.postMessageWithAdditionalObjects.bind(box);
    const files = (list, then) => { due.push(then); give(T + '["files"]', list); };
    const again = new WeakSet();
    addEventListener('drop', (e) => {
      const d = e.dataTransfer;
      if (again.has(e) || !d || !d.files.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const list = [...d.files], copy = new DataTransfer(), at = e.composedPath()[0];
      for (const t of d.types) if (t !== 'Files') copy.setData(t, d.getData(t));
      for (const f of list) copy.items.add(f);
      const { clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey } = e;
      const next = new DragEvent('drop', { bubbles: true, cancelable: true, composed: true, dataTransfer: copy, clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey });
      again.add(next);
      files(list, () => at.dispatchEvent(next));
    }, true);
    for (const type of ['input', 'change']) addEventListener(type, (e) => {
      const at = e.composedPath()[0];
      if (again.has(e) || !(at instanceof HTMLInputElement) || at.type !== 'file' || !at.files.length) return;
      e.stopImmediatePropagation();
      const next = new Event(type, { bubbles: true });
      again.add(next);
      files([...at.files], () => at.dispatchEvent(next));
    }, true);
  }

  defineProperty(window, '__td', { value: (t, m) => {
    if (t !== T) return;
    if (m.c !== undefined) {
      const l = heard[m.c];
      if (!l) return;
      const a = dec(m.a);
      for (const x of l.slice()) {
        if (x.once) ipcRenderer.removeListener(m.c, x.fn);
        try { x.fn(event, ...a); } catch (e) { log(e); }
      }
    } else if (m.r !== undefined) {
      const w = waiting[m.r];
      delete waiting[m.r];
      if (!w) return;
      if (m.e !== undefined) w.no(new Error(`Error invoking remote method '${w.ch}': ${m.e}`));
      else w.ok(dec(m.v));
    } else if (m.l) layers[m.l[0]] = m.l[1];
    else if (m.w) bar(m.w);
    else if (m.p) { dropped = m.p; const then = due.shift(); if (then) then(); }
  } });

  // ---- the window's edges and title bar, where the page draws them ----
  // The web view knows no -webkit-app-region: the style sheets say --app-region beside it.
  const region = (e) => e.target instanceof Element && getComputedStyle(e.target).getPropertyValue('--app-region').trim() === 'drag';
  const EDGE = 6;
  const edge = (e) => {
    if (!ENV.edges || ENV.max) return '';
    const v = e.clientY < EDGE ? 'n' : e.clientY >= innerHeight - EDGE ? 's' : '';
    return v + (e.clientX < EDGE ? 'w' : e.clientX >= innerWidth - EDGE ? 'e' : '');
  };
  if (ENV.edges) {
    const root = document.documentElement ? document.documentElement.style : null;
    let was = '';
    addEventListener('mousemove', (e) => {
      const at = e.buttons ? was : edge(e);
      if (at === was) return;
      was = at;
      const s = root || document.documentElement.style;
      if (at) s.setProperty('cursor', at + '-resize', 'important');
      else s.removeProperty('cursor');
    }, { capture: true, passive: true });
  }
  addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const at = edge(e);
    if (at) post('size', at);
    else if (!region(e)) return;
    else post(e.detail === 2 ? 'zoom' : 'move');
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  // Windows' minimize, maximize and close over a title bar the page draws (titleBarOverlay).
  let look = ENV.bar, paint = null;
  function bar(m) {
    if (!look) return;
    look = { ...look, ...m };
    if (paint) paint();
  }
  if (look) {
    const host = document.createElement('div'), root = host.attachShadow({ mode: 'closed' }), sheet = new CSSStyleSheet(), box = document.createElement('div');
    sheet.replaceSync(`:host { all: initial; position: fixed; top: 0; right: 0; z-index: 2147483647; --app-region: no-drag; }
      div { display: flex; height: var(--h); background: var(--b); color: var(--s); }
      div[hidden] { display: none; }
      button { all: unset; width: 46px; display: grid; place-items: center; cursor: default; }
      button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
      button:active { background: color-mix(in srgb, currentColor 7%, transparent); }
      button.close:hover { background: #c42b1c; color: #fff; }
      svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1; }`);
    root.adoptedStyleSheets = [sheet];
    const SVG = 'http://www.w3.org/2000/svg';
    const button = (kind, name, d) => {
      const b = document.createElement('button'), svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
      svg.setAttribute('viewBox', '0 0 10 10');
      path.setAttribute('d', d);
      svg.append(path);
      b.append(svg);
      b.className = kind;
      b.setAttribute('role', 'button');
      b.setAttribute('aria-label', name);
      b.addEventListener('mousedown', (e) => e.preventDefault()); // what has the keyboard keeps it
      b.addEventListener('click', (e) => { if (e.isTrusted) post(kind); });
      box.append(b);
      return path;
    };
    if (look.min) button('min', 'Minimize', 'M0 5.5h10');
    const zoom = look.max && button('zoom', 'Maximize', '');
    button('close', 'Close', 'M0 0l10 10M10 0L0 10');
    root.append(box);
    paint = () => {
      host.style.setProperty('--h', look.height + 'px');
      host.style.setProperty('--b', look.color);
      host.style.setProperty('--s', look.symbol);
      box.hidden = !!look.full;
      if (zoom) zoom.setAttribute('d', look.on ? 'M2.5 2.5v-2h7v7h-2M.5 2.5h7v7h-7z' : 'M.5.5h9v9h-9z');
    };
    paint();
    const put = () => document.documentElement.append(host);
    if (document.documentElement) put();
    addEventListener('DOMContentLoaded', put);
  }

  // Electron's way to capture a monitor, on Windows: the browser's own, which the shell lets start by itself (window.cpp).
  const media = navigator.mediaDevices;
  if (ENV.platform === 'win32' && media && media.getDisplayMedia) {
    const own = media.getUserMedia.bind(media), display = media.getDisplayMedia.bind(media);
    media.getUserMedia = (c) => {
      const v = c && c.video && c.video.mandatory;
      if (!v || v.chromeMediaSource !== 'desktop') return own(c);
      const most = (n) => (n ? { max: n } : undefined);
      return display({ video: { width: most(v.maxWidth), height: most(v.maxHeight), frameRate: most(v.maxFrameRate), displaySurface: 'monitor' }, audio: c.audio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } : false, systemAudio: c.audio ? 'include' : 'exclude' });
    };
  }

  // WebKitGTK never names the speakers, and Windows' web view has one without a name until the page was given the microphone: the engine lists those.
  if (media && media.enumerateDevices) {
    const own = media.enumerateDevices.bind(media);
    let ours = false;
    media.enumerateDevices = async () => {
      const all = await own();
      if (all.some((d) => d.kind === 'audiooutput' && d.label)) return ours = false, all;
      const outs = await Promise.race([ipcRenderer.invoke('speakers').catch(() => null), new Promise((ok) => setTimeout(ok, 3000))]);
      if (!isArray(outs) || !outs.some((d) => d.id)) return all;
      ours = true;
      const one = (deviceId, label) => ({ kind: 'audiooutput', deviceId, groupId: '', label, toJSON() { return { ...this }; } });
      const def = outs.find((d) => d.def);
      return [...all.filter((d) => d.kind !== 'audiooutput'), ...(def ? [one('default', 'Default - ' + def.name)] : []), ...outs.filter((d) => d.id).map((d) => one(d.id, d.name))];
    };
    addEventListener('focus', () => { if (ours) media.dispatchEvent(new Event('devicechange')); }); // a headset plugged in meanwhile
  }

  // ---- what goes wrong in the page ----
  const line = (a) => { let s = ''; for (const x of a) { try { s += (s ? ' ' : '') + (typeof x === 'string' ? x : x instanceof Error ? x.stack && x.stack.includes(x.message) ? x.stack : `${x.name}: ${x.message}\n${x.stack || ''}` : stringify(x)); } catch { s += ' [object]'; } } return s.slice(0, 4000); };
  const LEVELS = { debug: 0, log: 1, info: 1, warn: 2, error: 3 };
  for (const k of keys(LEVELS)) {
    const own = console[k].bind(console);
    console[k] = (...a) => { own(...a); if (ENV.log || LEVELS[k] > 1) post('log', LEVELS[k], line(a)); };
  }
  addEventListener('error', (e) => {
    if (e.message) post('log', 3, `Uncaught ${e.message} (${e.filename || ''}:${e.lineno || 0})`);
    else if (e.target && e.target !== window && !(e.target.getAttribute && e.target.getAttribute('src') === '')) post('log', 3, `Not loaded: ${e.target.src || e.target.href || e.target.tagName}`); // an empty src (Messages' picture to send, none picked) has nothing to load
  }, true);
  addEventListener('unhandledrejection', (e) => post('log', 3, 'Uncaught (in promise) ' + line([e.reason])));

  // What a plugin streams to its page (td-stream:, shared/plugin-stream.js): the system's view plays no song or film from such an address, so
  // those get the real one. Pictures go by their own.
  if (ENV.stream) {
    const [from, to] = ENV.stream;
    const real = (u) => { const s = String(u).trim(); return s.slice(0, from.length).toLowerCase() === from ? to + s.slice(from.length) : u; };
    const ours = (u) => (typeof u === 'string' && u.startsWith(to) ? from + u.slice(to.length) : u);
    const { getAttribute, setAttribute } = Element.prototype;
    const media = (e) => e instanceof HTMLMediaElement || e instanceof HTMLSourceElement;
    const mend = (e) => { // one the page's HTML made
      const was = getAttribute.call(e, 'src'), now = was && real(was);
      if (now === was) return;
      setAttribute.call(e, 'src', now);
      if (e.parentNode instanceof HTMLMediaElement) load.call(e.parentNode);
    };
    const all = (e) => { if (media(e)) mend(e); for (const x of e.querySelectorAll('audio, video, source')) mend(x); };
    const { load, play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.load = function () { all(this); return load.call(this); };
    HTMLMediaElement.prototype.play = function () { all(this); return play.call(this); };
    for (const c of [HTMLMediaElement, HTMLSourceElement]) {
      const d = Object.getOwnPropertyDescriptor(c.prototype, 'src');
      defineProperty(c.prototype, 'src', { ...d, get() { return ours(d.get.call(this)); }, set(v) { d.set.call(this, real(v)); } });
    }
    const at = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentSrc');
    defineProperty(HTMLMediaElement.prototype, 'currentSrc', { ...at, get() { return ours(at.get.call(this)); } });
    Element.prototype.setAttribute = function (k, v) { return setAttribute.call(this, k, media(this) && String(k).toLowerCase() === 'src' ? real(v) : v); };
    Element.prototype.getAttribute = function (k) { const v = getAttribute.call(this, k); return media(this) ? ours(v) : v; };
    const Own = window.Audio;
    window.Audio = new Proxy(Own, { construct: (_, a, n) => Reflect.construct(Own, a.length ? [real(a[0])] : [], n) });
    new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1) all(n); }).observe(document, { childList: true, subtree: true });
  }

  for (const preload of preloads) {
    const need = (m) => { if (m === 'electron') return { contextBridge, ipcRenderer, webUtils, webFrame: { setIsolatedWorldInfo() {} }, sharedTexture: { setSharedTextureReceiver() {} } }; throw new Error(`module not found: ${m}`); };
    try { preload(need, { platform: ENV.platform, arch: ENV.arch, versions: {}, env: {}, argv: [], type: 'renderer' }, {}, { exports: {} }); } catch (e) { post('log', 3, 'preload: ' + line([e])); }
  }
})
