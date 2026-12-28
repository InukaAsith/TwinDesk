// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin's scene for flicked files gets on a phone before its own scripts (docs/flick.md): the same two things it has
// on the computers (shared/plugin-page-preload.js), and nothing else. Android: FlickScene.kt; iPhone: FlickScene.swift.
'use strict';
(() => {
  const droid = window.TDFlick, heard = [], early = [];
  for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'WebSocket', 'EventSource']) try { Object.defineProperty(window, k, { value: undefined }); } catch (_) { /* the page's own */ }
  window.TwinDesk = {
    onMessage: (f) => { heard.push(f); for (const m of early.splice(0)) f(m); },
    close: () => { if (droid) droid.close(); else window.webkit.messageHandlers.TDFlick.postMessage('close'); },
  };
  Object.defineProperty(window, '__flick', { value: (m) => { if (heard.length) for (const f of heard) f(m); else early.push(m); } });
})();
