// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A screen window with no picture (nothing sent yet, stopped, the connection lost): a screen, what it waits for
// and Close, in the middle. The window's own line (#overlay, or the phone's #status) stays what it was and says
// when: this only stands around it, and goes with it once a picture plays. For every viewer: the computer's
// screen, one of its apps, a phone's. The styles come from here, since their pages allow only their own.
'use strict';

(function () {
  const line = document.getElementById('overlay') || document.getElementById('status');
  if (!line || !window.playerLanguage) return;
  const css = new CSSStyleSheet();
  css.replaceSync(`
    #wait { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; pointer-events: none; user-select: none; color: #9a9fa8; z-index: 1; }
    #wait:has(> .hidden), #wait:has(> [hidden]) { display: none; }
    #wait > #overlay, #wait > #status { position: static; display: block; max-width: min(80%, 460px); padding: 0; text-align: center; }
    #wait > svg { width: 46px; height: 46px; fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; opacity: 0.8; }
    #wait > button { all: unset; pointer-events: auto; cursor: default; margin-top: 4px; padding: 8px 20px; border-radius: 99px; background: rgba(127, 127, 127, 0.28); color: #f3f3f3; font: 13px/1.3 system-ui, "Segoe UI", sans-serif; transition: background-color 0.12s, transform 0.12s; }
    #wait > button:hover { background: rgba(127, 127, 127, 0.42); }
    #wait > button:active { transform: scale(0.96); }
    #wait > button:focus-visible { box-shadow: 0 0 0 2px #f3f3f3; }
    body:has(#wait > #overlay:not(.hidden)) #video { cursor: default; } /* no picture: no cursor in it either */
    @media (prefers-reduced-motion: reduce) { #wait > button { transition: none; } }`);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, css];

  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', line.id === 'status' ? 'M8.5 2.5h7a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM10.5 18.7h3' : 'M4.5 4h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8.5 20.5h7');
  svg.append(path);

  const close = document.createElement('button');
  close.type = 'button';
  close.id = 'wait-close';
  close.dataset.i18n = 'Close';
  close.textContent = 'Close';
  close.onclick = () => window.playerLanguage.close(); // as the title bar's own (shared/viewer-close.js)
  // Never a click over there.
  for (const ev of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'mousemove', 'wheel']) close.addEventListener(ev, (e) => e.stopPropagation());
  close.addEventListener('mousedown', (e) => e.preventDefault()); // no focus: keys go on where they went

  const box = document.createElement('div');
  box.id = 'wait';
  line.before(box);
  box.append(svg, line, close);
  if (window.PlayerI18n) window.PlayerI18n.translate(close);
})();
