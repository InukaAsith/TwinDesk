// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The control window's look, in the renderer of each app (after its UI kit):
//   UI.look(state.look): the accent colour into --accent (and --accent-soft, from it in the CSS), and
//     Glass or Simple as html.glass (shared/ui/ui-glass.css; shared/ui/look-early.js set it before the first paint).
//   UI.pictures(options, onChange, label): a choice as pictures (PICS below); set and el as UI.segmented's.
//   UI.styleRow / UI.themeRow / UI.accentRow: General › Appearance's pickers.
//   UI.sections(cards): a long page in sections, a sticky list of the card titles beside it. A click
//     scrolls to that card, and the list follows where the page is as it scrolls (one page still).
'use strict';

(function () {
  const t = (s) => (window.I18n ? window.I18n.t(s) : s);
  let applied = '';

  // ---- choices as pictures: 96 x 60 drawings, coloured in ui-look.css (.px-*), still, made with their page ----
  const r = (cls, x, y, w, h, rx = 2) => `<rect class="px-${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
  const desk = r('desk', 0, 0, 96, 60, 0);
  const screen = (x, y, w, h, inside = '') => r('dev', x, y, w, h, 3) + r('scr', x + 2, y + 2, w - 4, h - 4, 1.5)
    + r('dev', x + w / 2 - 2, y + h, 4, 4, 0) + r('dev', x + w / 2 - 8, y + h + 3, 16, 2, 1) + inside;
  const win = (x, y, w, h) => r('win', x, y, w, h) + r('line', x + 3, y + 3, w * 0.4, 2, 1);
  const bar = (inside) => r('win', 12, 8, 72, 44, 4) + r('scr', 15, 11, 66, 38, 2) + inside;
  const dots = (x, y, dx, dy) => [0, 1, 2].map((i) => `<circle class="px-on" cx="${x + i * dx}" cy="${y + i * dy}" r="1.3"/>`).join('');
  const strip = (x, y, w, h) => r('acc', x, y, w, h, 3) + (w > h ? dots(x + w / 2 - 6, y + h / 2, 6, 0) : dots(x + w / 2, y + h / 2 - 6, 0, 6));
  const phone = (inside) => r('dev', 33, 3, 30, 54, 5) + r('scr', 35.5, 6, 25, 48, 3) + inside;
  // The Deck's own tiles, in the colours of its looks (shared/ui/ui-deck.js, drawLook): solid, glass or outline.
  const DECK = ['#0a84ff', '#30b94d', '#ff9f0a', '#bf5af2', '#64d2ff', '#ff3b30'];
  const tiles = (style, x, y, cols, rows, s, gap) => Array.from({ length: cols * rows }, (_, i) => {
    const c = DECK[i % DECK.length];
    const paint = style === 'outline' ? `fill="none" stroke="${c}" stroke-width="1.6"` : style === 'glass' ? `fill="${c}" fill-opacity="0.45" stroke="#fff" stroke-opacity="0.25" stroke-width="0.8"` : `fill="${c}"`;
    return `<rect x="${x + (i % cols) * (s + gap)}" y="${y + Math.floor(i / cols) * (s + gap)}" width="${s}" height="${s}" rx="${s / 4}" ${paint}/>`;
  }).join('');
  const deck = '<rect width="96" height="60" fill="#0c0c0e"/>';
  const mini = (cls, x) => `<g class="px-${cls}">` + r('desk', x, 0, 96, 60, 0) + r('side', x, 0, 28, 60, 0) + r('win', x + 36, 10, 50, 16, 3) + r('win', x + 36, 32, 50, 16, 3) + r('acc', x + 5, 10, 18, 6, 2) + r('line', x + 5, 21, 18, 3, 1.5) + r('line', x + 5, 29, 18, 3, 1.5) + '</g>';
  const bolt = (x, y) => `<path class="px-acc" d="M${x + 2} ${y - 11}l-9 13h6l-2 9 9-13h-6z"/>`;
  const sun = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k})"><circle class="px-acc" r="5.5"/><path class="px-line-on" d="M0-9v-3 M0 9v3 M9 0h3 M-9 0h-3 M6.4 6.4l2.1 2.1 M-6.4-6.4l-2.1-2.1 M6.4-6.4l2.1-2.1 M-6.4 6.4l-2.1 2.1"/></g>`;
  const clip = (x) => r('win', x, 14, 20, 32, 3) + r('dev', x + 6, 11, 8, 6, 2) + r('line', x + 4, 23, 12, 2.4, 1.2) + r('line', x + 4, 29, 12, 2.4, 1.2) + r('line', x + 4, 35, 7, 2.4, 1.2);
  const pointer = (x, y) => `<path class="px-cur" d="M${x} ${y}v13l3.5-3.2 2.3 5 2.3-1-2.3-5h4.7z"/>`;
  const lock = (x, y) => r('acc', x - 6, y - 1, 12, 10, 2) + `<path class="px-line-on" d="M${x - 3.5} ${y - 1}v-3.5a3.5 3.5 0 0 1 7 0v3.5"/>`;
  const speaker = '<path class="px-dev" d="M14 24h7l10-8v28l-10-8h-7z"/>';
  const waves = '<path class="px-line-on" d="M38 24q4 6 0 12 M44 20q7 10 0 20"/>';
  const pad = '<path class="px-dev" d="M32 13h32c7 0 9 6 11 16s2 18-3 18c-4 0-7-7-11-7H35c-4 0-7 7-11 7-5 0-5-8-3-18s4-16 11-16z"/>';
  const stick = (x, y) => `<circle class="px-scr" cx="${x}" cy="${y}" r="4"/>`;
  // One thing on two devices' screens: grey where it was, coloured where it goes on. draw(x, its class), 24 wide.
  const across = (draw) => screen(6, 14, 36, 26, draw(12, 'line')) + screen(54, 14, 36, 26, draw(60, 'acc')) + '<path class="px-dash" d="M44 27h8"/>';
  // TwinDesk's own icon on a dark taskbar: its two windows in the colours given, and the pointer.
  const tray = (windows) => '<rect x="6" y="8" width="84" height="44" rx="8" fill="#2a2a30"/>' + windows + '<path d="M43 20v17l4.6-4.2 3 6.6 3-1.3-3-6.6h6.2z" fill="#fff" stroke="#16161a" stroke-width="1.4" stroke-linejoin="round"/>';
  const PICS = {
    off: () => screen(28, 11, 40, 28) + '<path class="px-stroke" d="M48 18.5v6 M43.8 21.2a6 6 0 1 0 8.4 0"/>',
    mirror: () => screen(6, 14, 38, 26, win(13, 20, 22, 13)) + screen(52, 14, 38, 26, win(59, 20, 22, 13)),
    extend: () => screen(6, 14, 38, 26, r('acc', 32, 20, 10, 13, 1)) + screen(52, 14, 38, 26, r('acc', 54, 20, 14, 13, 1)) + '<path class="px-dash" d="M44 26.5h8"/>',
    'bar-top': () => bar(strip(28, 11, 40, 7)),
    'bar-bottom': () => bar(strip(28, 42, 40, 7)),
    'bar-left': () => bar(strip(15, 17, 7, 26)),
    'bar-right': () => bar(strip(74, 17, 7, 26)),
    'bar-none': () => bar(''),
    'pop-twindesk': () => r('win', 42, 28, 48, 27, 4) + r('acc', 46, 32, 8, 8, 2.5) + r('line', 58, 33, 26, 2.4, 1.2) + r('line', 58, 38, 18, 2.4, 1.2) + r('acc', 46, 45, 18, 6, 2) + r('line', 67, 45, 18, 6, 2),
    'pop-system': () => r('win', 46, 38, 44, 17, 2) + r('line', 50, 43, 7, 7, 1.5) + r('line', 61, 43, 24, 2.4, 1.2) + r('line', 61, 48, 16, 2.4, 1.2),
    'pop-none': () => '<path class="px-stroke" d="M41 35v-7a7 7 0 0 1 14 0v7l2 2.5H39z M45.5 41a2.5 2.5 0 0 0 5 0 M36 18l24 25"/>',
    'look-card': () => r('win', 50, 30, 40, 24, 4) + r('acc', 54, 34, 8, 8, 2.5) + r('line', 65, 35, 20, 2.4, 1.2) + r('line', 65, 40, 14, 2.4, 1.2) + r('line', 54, 47, 31, 3, 1.5),
    'look-capsule': () => r('win', 24, 6, 48, 13, 6.5) + r('acc', 27, 8.5, 8, 8, 4) + r('line', 39, 11.3, 26, 2.4, 1.2),
    home: () => '<path class="px-stroke" d="M16 26l12-10 12 10 M19.5 24v13h17V24"/>' + r('win', 50, 10, 36, 16, 3) + r('win', 50, 32, 36, 16, 3) + r('line', 54, 14, 18, 2.4, 1.2) + r('line', 54, 36, 18, 2.4, 1.2),
    connection: () => screen(8, 16, 36, 24) + r('dev', 68, 12, 18, 34, 4) + r('scr', 70, 15, 14, 28, 2) + '<path class="px-dash" d="M46 29h20"/><circle class="px-acc" cx="56" cy="29" r="4"/>',
    light: () => mini('light', 0),
    dark: () => mini('dark', 0),
    system: () => '<svg x="0" y="0" width="48" height="60" viewBox="0 0 48 60">' + mini('light', 0) + '</svg><svg x="48" y="0" width="48" height="60" viewBox="48 0 48 60">' + mini('dark', 0) + '</svg>',
    solid: () => deck + tiles('solid', 20, 12, 3, 2, 16, 4),
    glass: () => deck + tiles('glass', 20, 12, 3, 2, 16, 4),
    outline: () => deck + tiles('outline', 20, 12, 3, 2, 16, 4),
    landscape: () => r('dev', 13, 11, 70, 38, 5) + r('scr', 16, 13.5, 64, 33, 3) + tiles('solid', 20.5, 19.75, 5, 2, 9, 2.5),
    portrait: () => phone(tiles('solid', 38.75, 10.25, 2, 4, 8, 2.5)),
    // Playback: at once, evenly, or a few frames kept ready
    'pace-fast': () => screen(24, 6, 48, 36, bolt(48, 24)),
    'pace-smooth': () => screen(24, 6, 48, 36, '<path class="px-line-on" d="M31 24c4-9 8-9 12 0s8 9 12 0 6-8 10-2"/>'),
    'pace-steady': () => screen(24, 6, 48, 36, [0, 1, 2, 3].map((i) => r('acc', 32 + i * 8.5, 16, 5.5, 16, 1.5)).join('')),
    // Keep awake
    'awake-off': () => '<path class="px-stroke" d="M54 40a14 14 0 1 1-8-24 11 11 0 0 0 8 24z"/>',
    'awake-connected': () => screen(8, 16, 36, 24, sun(26, 28, 0.6)) + r('dev', 70, 14, 16, 32, 4) + r('scr', 72, 17, 12, 26, 2) + '<path class="px-dash" d="M47 29h20"/>',
    'awake-always': () => screen(24, 6, 48, 36, sun(48, 24, 0.95)),
    // Clipboard: as soon as it's copied, or with the pointer
    'clip-instant': () => clip(12) + clip(64) + bolt(48, 30),
    'clip-switch': () => clip(12) + clip(64) + '<path class="px-dash" d="M35 38h25"/>' + pointer(43, 17),
    // How a phone is reached: found by itself, through wireless debugging, or through the app on it
    'via-auto': () => phone('<path class="px-line-on" d="M41 28a7.5 7.5 0 0 1 13.6-2.4 M55 32a7.5 7.5 0 0 1-13.6 2.4 M55 20.5v5.4h-5.4 M41 39.5v-5.4h5.4"/>'),
    'via-adb': () => phone('<path class="px-line-on" d="M41 24l5.5 6-5.5 6 M49 36.5h6.5"/>'),
    'via-app': () => phone(r('acc', 41, 13, 14, 14, 4) + '<circle class="px-line-on" cx="48" cy="38" r="5.5"/><circle class="px-acc" cx="48" cy="38" r="2.2"/>'),
    // Sound held back: none, a little, more
    'buf-0': () => speaker + waves,
    'buf-100': () => speaker + r('acc', 45, 23, 5, 14, 1.5) + r('acc', 53, 23, 5, 14, 1.5) + `<g transform="translate(18 0)">${waves}</g>`,
    'buf-250': () => speaker + [0, 1, 2, 3].map((i) => r('acc', 43 + i * 7, 23, 4.5, 14, 1.5)).join('') + `<g transform="translate(26 0)">${waves}</g>`,
    // The controller games see: its sticks and buttons where they are on the real one
    'pad-xbox': () => pad + stick(37, 25) + stick(55, 34) + '<circle fill="#ff9f0a" cx="61" cy="20" r="2"/><circle fill="#ff3b30" cx="65.5" cy="24.5" r="2"/><circle fill="#30b94d" cx="61" cy="29" r="2"/><circle fill="#0a84ff" cx="56.5" cy="24.5" r="2"/><path class="px-stroke-d" d="M41 31v6 M38 34h6"/>',
    'pad-ds4': () => pad + stick(41, 34) + stick(55, 34) + r('acc', 42, 17.5, 12, 7, 1.5) + '<path class="px-stroke-d" d="M35.5 21v7 M32 24.5h7"/><circle class="px-stroke-d" cx="61.5" cy="21" r="1.3"/><circle class="px-stroke-d" cx="65" cy="24.5" r="1.3"/><circle class="px-stroke-d" cx="61.5" cy="28" r="1.3"/><circle class="px-stroke-d" cx="58" cy="24.5" r="1.3"/>',
    // Where the mouse and keyboard reach: the desktop, or the sign-in screen and Windows' prompts too
    'reach-simple': () => screen(24, 6, 48, 36, win(32, 14, 26, 17) + pointer(53, 22)),
    'reach-system': () => screen(24, 6, 48, 36, lock(48, 25) + pointer(58, 22)),
    // Phone unlock on the lock screen: asks at once, or from the list of ways to sign in
    'unlock-default': () => screen(8, 12, 42, 30, lock(29, 27)) + r('dev', 66, 11, 20, 38, 4.5) + r('scr', 68, 14, 16, 32, 2.5) + '<path class="px-dash" d="M52 28h12"/><path class="px-line-on" d="M72.5 31l3 3 5-7"/>',
    'unlock-menu': () => screen(24, 6, 48, 36, lock(37, 24) + r('acc', 49, 14, 17, 5, 1.5) + r('line', 49, 21.5, 17, 5, 1.5) + r('line', 49, 29, 17, 5, 1.5)),
    // ReZume: what's open on one device goes on, in colour, on the other
    'rz-web': () => across((x, c) => r(c, x, 19, 24, 3.5, 1.2) + r('line', x, 25, 24, 2, 1) + r('line', x, 29, 15, 2, 1)),
    'rz-video': () => across((x, c) => `<path class="px-${c}" d="M${x + 8} 19v9l8-4.5z"/>` + r('line', x, 31, 24, 2, 1) + r(c, x, 31, 14, 2, 1)),
    'rz-docs': () => across((x, c) => r('win', x + 5, 17, 14, 18, 1.5) + r(c, x + 7.5, 20, 9, 2, 1) + r('line', x + 7.5, 24.5, 9, 1.8, 0.9) + r('line', x + 7.5, 28.5, 6, 1.8, 0.9)),
    'rz-live': () => r('win', 28, 8, 34, 44, 3) + r('line', 34, 16, 22, 2.6, 1.3) + r('line', 34, 23, 22, 2.6, 1.3) + r('acc', 34, 30, 15, 2.6, 1.3) + '<path class="px-acc" d="M52 41l2-6 14-14 4 4-14 14z"/>',
    'rz-window': () => across((x, c) => r('win', x + 1, 18, 22, 15, 2) + r(c, x + 1, 18, 22, 4, 2)),
    'rz-apps': () => r('dev', 14, 9, 22, 42, 4.5) + r('scr', 16.5, 12, 17, 36, 2.5) + r('acc', 20, 25, 10, 10, 3) + '<path class="px-dash" d="M39 30h8"/>' + screen(50, 14, 38, 26, r('acc', 64, 21, 11, 11, 3)),
    'rz-mirror': () => screen(16, 5, 64, 41, r('dev', 38, 10, 18, 31, 3) + r('acc', 40, 13, 14, 25, 1.5)),
    'at-bar': () => screen(16, 5, 64, 41, r('line', 18, 37, 60, 7, 1) + r('win', 36, 38.5, 4, 4, 1) + r('acc', 43, 37.5, 6, 6, 1.5) + r('win', 52, 38.5, 4, 4, 1)),
    'at-tray': () => screen(16, 5, 64, 41, r('line', 18, 37, 60, 7, 1) + r('win', 58, 38.5, 4, 4, 2) + r('win', 64, 38.5, 4, 4, 2) + r('acc', 70, 37.5, 6, 6, 3)),
    // The tray icon itself, beside the clock: in colour, or plain
    'tray-colour': () => tray('<rect x="33" y="16" width="20" height="16" rx="4" fill="#3b8cff"/><rect x="42" y="24" width="20" height="17" rx="4" fill="#9a4bf5"/>'),
    'tray-plain': () => tray('<rect x="33" y="16" width="20" height="16" rx="4" fill="#fff"/><rect x="42" y="24" width="20" height="17" rx="4" fill="#a9a9ae"/>'),
    'at-menubar': () => screen(16, 5, 64, 41, r('line', 18, 7, 60, 6, 1) + r('win', 60, 8, 4, 4, 2) + r('acc', 67, 7, 6, 6, 3)),
    // The logo and name: heading the sidebar, or small in the title bar
    'brand-side': () => r('win', 12, 8, 72, 44, 4) + r('scr', 12, 14, 24, 38, 4) + r('acc', 16, 18, 7, 7, 2) + r('line', 25, 20, 8, 3, 1.5) + [30, 36, 42].map((y) => r('line', 16, y, 16, 3, 1.5)).join('') + r('line', 42, 21, 34, 3, 1.5) + r('line', 42, 28, 34, 3, 1.5) + r('line', 42, 35, 22, 3, 1.5),
    'brand-bar': () => r('win', 12, 8, 72, 44, 4) + r('scr', 12, 16, 24, 36, 4) + r('acc', 15, 10, 4.5, 4.5, 1.3) + r('line', 21.5, 11, 12, 2.5, 1.2) + [21, 27, 33, 39].map((y) => r('line', 16, y, 16, 3, 1.5)).join('') + r('line', 42, 21, 34, 3, 1.5) + r('line', 42, 28, 34, 3, 1.5) + r('line', 42, 35, 22, 3, 1.5),
    'at-page': () => r('win', 12, 8, 72, 44, 4) + r('scr', 12, 8, 20, 44, 4) + r('line', 16, 15, 12, 3, 1.5) + r('line', 16, 22, 12, 3, 1.5) + r('acc', 38, 14, 40, 12, 3) + r('line', 38, 31, 40, 3, 1.5) + r('line', 38, 38, 26, 3, 1.5),
    'ctl-top': () => phone(strip(35.5, 6, 25, 7)),
    'ctl-side': () => phone(r('acc', 66, 10, 9, 40, 3) + dots(70.5, 22, 0, 8)),
    'ctl-bottom': () => phone(strip(35.5, 47, 25, 7)),
  };

  // A choice in a few words beside a row: its icon before each (option.icon, one of these: 20 x 20 lines), in every app's kit.
  const ICON = {
    warn: 'M10 5.5v5.8 M10 14.4v.1', minus: 'M6 10h8', zoomIn: 'M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z M13 13l4 4 M9 6.7v4.6 M6.7 9h4.6', zoomOut: 'M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z M13 13l4 4 M6.7 9h4.6',
    flick: 'M8.5 4h8v12h-8z M2.5 7h3.5 M1.5 10h4.5 M2.5 13h3.5',
    apps: 'M4 4h5v5H4z M11 4h5v5h-5z M4 11h5v5H4z M11 11h5v5h-5z', off: 'M10 3v6.5 M6.2 5.8a6 6 0 1 0 7.6 0',
    system: 'M3 4h14v9H3z M7 17h6 M10 13v4', show: 'M2.5 10s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5z M10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    hide: 'M2.5 10s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5z M4 16 16 4', quiet: 'M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5h-12z M3.5 3.5l13 13',
    ring: 'M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5h-12z M8.5 16.5a1.5 1.5 0 0 0 3 0', vibrate: 'M7 4h6v12H7z M4.5 7v6 M2.5 8.5v3 M15.5 7v6 M17.5 8.5v3',
    back: 'M3 6.5h3l1.5-2h5l1.5 2h3V16H3z M10 8.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', front: 'M10 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M4 16.5c.5-3 3-4.5 6-4.5s5.5 1.5 6 4.5',
    small: 'M7 7h6v6H7z', wide: 'M3 7h14v6H3z', large: 'M4 4h12v12H4z', list: 'M7 5h10 M7 10h10 M7 15h10 M3.5 5h.1 M3.5 10h.1 M3.5 15h.1',
    speaker: 'M4 8h3l4-3v10l-4-3H4z M14 7.5c1 .8 1 4.2 0 5', pick: 'M3 5l1.5 1.5L7 4 M10 5.5h7 M3 11l1.5 1.5L7 10 M10 11.5h7 M10 16h7',
    auto: 'M4.5 8a6 6 0 0 1 10.5-1.5 M15.5 3.5v3.5H12 M15.5 12A6 6 0 0 1 5 13.5 M4.5 16.5V13H8', ask: 'M3 4.5h14v9H8.5L5 16.5v-3H3z M10 7v3 M10 11.7v.1',
  };
  // An action's icon before its words, as the buttons of a device's card (.btn.ico): UI.btnIcon(button, name, text) sets
  // both, and again when they change (Mute, Unmute). Only what changed is written.
  const ACT = {
    open: 'M11.5 4H16v4.5 M16 4l-7 7 M13.5 11.5V16H4V6.5h4.5', stop: 'M6 6h8v8H6z', close: 'M5.5 5.5l9 9 M14.5 5.5l-9 9', all: 'M4 10h12 M11.5 5.5 16 10l-4.5 4.5',
    mic: 'M10 3a2 2 0 0 1 2 2v4.5a2 2 0 0 1-4 0V5a2 2 0 0 1 2-2z M5.5 9.5a4.5 4.5 0 0 0 9 0 M10 14v3', micOff: 'M12 8V5a2 2 0 0 0-4 0v4.5a2 2 0 0 0 2.8 1.8 M5.5 9.5A4.5 4.5 0 0 0 12.7 13 M14.5 9.5v.5 M10 14v3 M3.5 3.5l13 13',
    call: 'M6 3h2.5l1.2 3.2-1.7 1.3a9 9 0 0 0 4.5 4.5l1.3-1.7 3.2 1.2V16a1 1 0 0 1-1 1A13 13 0 0 1 3 4a1 1 0 0 1 1-1z',
    hangup: 'M6 3h2.5l1.2 3.2-1.7 1.3a9 9 0 0 0 4.5 4.5l1.3-1.7 3.2 1.2V16a1 1 0 0 1-1 1A13 13 0 0 1 3 4a1 1 0 0 1 1-1z',
    hold: 'M7.5 5v10 M12.5 5v10', resume: 'M6.5 4.5v11l9-5.5z', silence: ICON.quiet, sound: ICON.speaker,
    more: 'M5 10h.1 M10 10h.1 M15 10h.1', archive: 'M3 4.5h14v3.5H3z M4.5 8v7.5h11V8 M8 11h4', chevron: 'M6 8l4 4 4-4', trash: 'M4 5.5h12 M8 5.5V4h4v1.5 M5.5 5.5l.8 11h7.4l.8-11 M8.5 8.5v5 M11.5 8.5v5', clear: 'M4 6h12 M4 10h7 M4 14h4 M12.5 12.5l4 4 M16.5 12.5l-4 4',
    link: 'M8.5 11.5a3.2 3.2 0 0 0 4.5 0l2.5-2.5a3.2 3.2 0 0 0-4.5-4.5l-.8.8 M11.5 8.5a3.2 3.2 0 0 0-4.5 0L4.5 11a3.2 3.2 0 0 0 4.5 4.5l.8-.8', unlink: 'M8.5 11.5l-1 1a3 3 0 0 1-4.2-4.2l2.2-2.2 M11.5 8.5l1-1a3 3 0 0 1 4.2 4.2l-2.2 2.2 M3 3l14 14',
    power: 'M10 3v6.5 M6.2 5.8a6 6 0 1 0 7.6 0', refresh: 'M15.8 8A6 6 0 1 0 16 11.5 M16 4v4h-4', undo: 'M4 8h8a4 4 0 0 1 0 8H8 M7 5 4 8l3 3', prev: 'M12 4.5 6.5 10l5.5 5.5',
    copy: 'M7 7h9v9H7z M4 13V4h9', folder: 'M2.5 5h5.5l1.5 2h8v9.5h-15z', save: 'M10 3v9 M6.5 8.5 10 12l3.5-3.5 M4 15.5h12', share: 'M10 13V3.5 M6.5 7 10 3.5 13.5 7 M4.5 10.5V16h11v-5.5', send: 'M17 3 3 8.5l5.5 2.5L11 16.5z M8.5 11 17 3',
    check: 'M4.5 10.5l3.5 3.5 7.5-8', edit: 'M4 16l.8-3.5L13 4.3l2.7 2.7-8.2 8.2z M11.5 5.8l2.7 2.7', gear: 'M3 6h6 M13 6h4 M11 4v4 M3 14h3 M10 14h7 M8 12v4', fix: 'M12.5 4.2a4 4 0 0 0-3.8 5.3L3.5 14.7l1.8 1.8 5.2-5.2a4 4 0 0 0 5.3-4.8L13.3 9 11 6.7z',
    wifi: 'M2.5 7.5a11 11 0 0 1 15 0 M5 10.3a7.3 7.3 0 0 1 10 0 M7.6 13a3.5 3.5 0 0 1 4.8 0 M10 15.8v.1', bluetooth: 'M6 6.5l8 7-4 3.5V3l4 3.5-8 7', data: 'M4 16v-3 M8 16v-6 M12 16V7 M16 16V4', torch: 'M6.5 3h7v3l-1.5 3v8h-4V9L6.5 6z M10 11v1.5',
    phone: 'M6.5 2.5h7a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M9 15h2', lock: 'M5 9h10v8H5z M7 9V6.5a3 3 0 0 1 6 0V9', sleep: 'M15 13.8A6.6 6.6 0 0 1 6.8 5.3a6.6 6.6 0 1 0 8.2 8.5z M10.3 6.2h2.9l-2.9 3.4h2.9 M14.6 2.6h2.6l-2.6 3h2.6', sun: 'M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M10 2.5v1.5 M10 16v1.5 M2.5 10H4 M16 10h1.5 M4.7 4.7l1 1 M14.3 14.3l1 1 M15.3 4.7l-1 1 M5.7 14.3l-1 1',
    battery: 'M2.5 6.5h13v7h-13z M17.5 9v2 M5 9v2', camera: ICON.back, doc: 'M5 2.5h6.5L15 6v11.5H5z M11.5 2.5V6H15 M7.5 10h5 M7.5 13h5', code: 'M3.5 3.5h5v5h-5z M11.5 3.5h5v5h-5z M3.5 11.5h5v5h-5z M11.5 11.5h2v2h-2z M16 16v.1', shelf: 'M3 11l2-6.5h10L17 11v5H3z M3 11h4l1 2h4l1-2h4',
    terminal: 'M3 4h14v12H3z M6 8l2.5 2L6 12 M10 12h4', add: 'M10 4v12 M4 10h12', search: 'M8.5 3.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10z M12.2 12.2 16.5 16.5', eject: 'M10 4l6 7H4z M4 15h12', swap: 'M4 7h11 M12 4l3 3-3 3 M16 13H5 M8 10l-3 3 3 3',
    drive: 'M3 12h14v4H3z M14 14h.1 M10 3v6 M7 6l3 3 3-3', pad: 'M6 6h8a4 4 0 0 1 3.5 4l.3 4a1.7 1.7 0 0 1-3 1L13 13H7l-1.8 2a1.7 1.7 0 0 1-3-1l.3-4A4 4 0 0 1 6 6z M6.5 8v2.5 M5.3 9.2h2.5 M13 8.5v.1 M14 10.2v.1',
    up: 'M10 16V4 M5 9l5-5 5 5', down: 'M10 4v12 M5 11l5 5 5-5', top: 'M4 3.5h12 M10 17V7 M5.5 11.5 10 7l4.5 4.5',
    globe: 'M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M2.5 10h15 M10 2.5c-2.2 2.3-2.2 12.7 0 15 M10 2.5c2.2 2.3 2.2 12.7 0 15',
    disk: 'M4 4.5h12V9H4z M4 11h12v4.5H4z M7 6.7v.1 M7 13.2v.1', bolt: 'M11.2 2.5 5 11.2h4.4l-.6 6.3L15 8.8h-4.4z', cursor: 'M5 3l10 6-4.5 1.2L8.5 15z', devices: 'M2 5h9v6.5H2z M5 14h3 M6.5 11.5V14 M13 4h5v12h-5z M15 13.5h1',
    callIn: 'M15 5 6 14 M6 7.5V14h6.5', callOut: 'M5 15l9-9 M7.5 6H14v6.5', callMissed: 'M3.5 6 10 12.5 16.5 6 M3.5 11V6h5', erase: 'M7.5 5H17v10H7.5L3 10z M10 8l4 4 M14 8l-4 4', person: ICON.front, sparkle: 'M10 3l1.7 5.3L17 10l-5.3 1.7L10 17l-1.7-5.3L3 10l5.3-1.7z',
    keypad: 'M5 5h.1 M10 5h.1 M15 5h.1 M5 10h.1 M10 10h.1 M15 10h.1 M5 15h.1 M10 15h.1 M15 15h.1',
  };
  const LINES = { ...ICON, ...ACT, back: ACT.prev }; // ICON's back is a camera's
  // One of them by itself; no name, or one that isn't here: its room, empty.
  UI.lineIcon = (name) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 20 20');
    s.setAttribute('class', 'line-ic');
    s.setAttribute('aria-hidden', 'true');
    if (LINES[name]) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', LINES[name]); s.append(p); }
    return s;
  };
  // The line under a device in the sidebar; ⚡ at its end is drawn (ui-look.css), not a character of whichever font has one.
  UI.phoneSub = (e, text) => {
    const chg = / ⚡$/.test(text), say = chg ? text.slice(0, -2) : text;
    if (e.textContent !== say) e.textContent = say;
    e.classList.toggle('chg', chg);
    return e;
  };
  // The languages: the app's own list, each in its own words, in English, and its flag (Traditional Chinese has none).
  UI.LANGS = [['en', 'English', 'English', '🇬🇧'], ['zh-CN', '简体中文', 'Chinese, Simplified', '🇨🇳'], ['zh-TW', '繁體中文', 'Chinese, Traditional', ''], ['ru', 'Русский', 'Russian', '🇷🇺'], ['tr', 'Türkçe', 'Turkish', '🇹🇷'], ['pt-BR', 'Português (Brasil)', 'Portuguese', '🇧🇷'], ['de', 'Deutsch', 'German', '🇩🇪'], ['es', 'Español', 'Spanish', '🇪🇸'], ['he', 'עברית', 'Hebrew', '🇮🇱'], ['pl', 'Polski', 'Polish', '🇵🇱'], ['pa', 'ਪੰਜਾਬੀ', 'Punjabi', '🇮🇳'], ['it', 'Italiano', 'Italian', '🇮🇹'], ['uk', 'Українська', 'Ukrainian', '🇺🇦'], ['si', 'සිංහල', 'Sinhala', '🇱🇰'], ['id', 'Bahasa Indonesia', 'Indonesian', '🇮🇩'], ['fr', 'Français', 'French', '🇫🇷'], ['ar', 'العربية', 'Arabic', '🇪🇬'], ['fa', 'فارسی', 'Persian', '🇮🇷'], ['ko', '한국어', 'Korean', '🇰🇷']];
  UI.btnIcon = (b, name, text) => {
    if (b.dataset.ic !== name) {
      b.dataset.ic = name;
      const old = b.querySelector(':scope > svg.bi');
      if (old) old.remove();
      b.insertAdjacentHTML('afterbegin', `<svg class="bi" viewBox="0 0 20 20" aria-hidden="true"><path d="${LINES[name]}"/></svg>`);
      b.classList.add('ico');
    }
    const words = [...b.childNodes].find((n) => n.nodeType === 3);
    if (text !== undefined && (!words || words.nodeValue !== text)) { if (words) words.nodeValue = text; else b.append(text); }
    return b;
  };
  const plainSeg = UI.segmented;
  if (plainSeg) UI.segmented = function (options, onChange) {
    const seg = plainSeg.call(UI, options, onChange);
    options.forEach((o, i) => {
      if (!o.icon) return;
      const ic = UI.el('span', { class: 'seg-ic', attrs: { 'aria-hidden': 'true' } });
      ic.innerHTML = `<svg viewBox="0 0 20 20"><path d="${ICON[o.icon] || LINES[o.icon]}"/></svg>`;
      seg.el.children[i].prepend(ic);
    });
    return seg;
  };

  // A drawing by itself: one of PICS, or svg of 96 x 60.
  UI.pic = (name, svg = '') => {
    const pic = UI.el('span', { class: 'px', attrs: { 'aria-hidden': 'true' } });
    pic.innerHTML = `<svg viewBox="0 0 96 60" preserveAspectRatio="xMidYMid slice">${desk}${svg || (PICS[name] ? PICS[name]() : '')}</svg>`;
    return pic;
  };
  // Rows as cards beside each other, a drawing of what each does on top (ReZume): [[row, pic]…]. They stay the rows
  // they were: their switch, their words, hidden or not.
  UI.picRows = (list) => UI.el('div', { class: 'pic-rows' }, list.filter((x) => x[0]).map(([row, pic]) => { row.prepend(UI.pic(pic)); return row; }));

  // options: [{ value, label, pic }], pic one of PICS (the value when it's left out).
  UI.pictures = (options, onChange, label = '') => {
    const box = UI.el('div', { class: 'picks', attrs: { role: 'radiogroup', 'aria-label': label } });
    const btns = options.map((o) => {
      const pic = o.image || UI.pic(o.pic || o.value);
      const b = UI.el('button', { class: 'pick', title: o.title || '', attrs: { role: 'radio', type: 'button' } }, [pic, UI.el('span', { text: o.label })]);
      b.onclick = () => onChange(o.value);
      box.append(b);
      return [o.value, b];
    });
    return {
      el: box,
      set(v) {
        for (const [val, b] of btns) {
          b.classList.toggle('on', val === v);
          b.setAttribute('aria-checked', String(val === v));
        }
      },
      disable(d) { for (const [, b] of btns) b.disabled = !!d; },
    };
  };

  UI.look = (look) => {
    if (look && look.style) {
      [document.documentElement.dataset.logo, document.documentElement.dataset.logoTone = ''] = (look.logo || '').split('-');
      document.documentElement.dataset.brand = look.brand || '';
      document.documentElement.classList.toggle('glass', look.skin ? look.skin.base === 'glass' : look.style !== 'simple');
      document.documentElement.classList.toggle('solid', !look.skin && look.style !== 'simple' && look.backdrop === 'solid');
      SkinLook.set(look.skin, look.themeAccent);
      if (look.skin && !look.skin.base) { applied = ''; return; } // its own accents: set there
    }
    const c = look && look.color;
    if (!c || c === applied) return;
    applied = c;
    document.documentElement.style.setProperty('--accent', c);
  };

  // Aether (the default; 'glass' in the settings), Simple (flat, as before), or a theme of a plugin: each as a small window in
  // its colours, light or dark as this one is.
  // The screen window's toolbar (Extend, Mirror, Frame generation…): the side it comes in from, or none.
  // Receive screen, on every computer.
  UI.barPick = (onChange) => UI.pictures([['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['none', 'None']].map(([value, l]) => ({ value, label: I18n.t(l), pic: 'bar-' + value })), onChange, I18n.t('Toolbar'));
  UI.barRow = (pick) => UI.row(I18n.t('Toolbar'), I18n.t('The side of the screen window it comes in from when the pointer gets there'), [pick]);

  UI.styleRow = (onChange) => {
    const box = UI.el('div', { class: 'picks', attrs: { role: 'radiogroup', 'aria-label': t('Style') } });
    const row = UI.row(t('Style'), '', [box]);
    const plain = (accent) => ({ light: { background: '#f5f5f7', sidebar: '#e6e6ea', card: '#ffffff', accent }, dark: { background: '#1e1e20', sidebar: '#161618', card: '#2e2e31', accent } });
    let built = '';
    row.render = (look) => {
      if (!look) return;
      const list = [{ value: 'glass', name: t('look.glass'), ...plain(look.color) }, { value: 'simple', name: t('look.simple'), ...plain(look.color) }, ...(look.skins || []).map((s) => ({ ...s, value: s.id }))];
      const key = JSON.stringify(list);
      if (key !== built) {
        built = key;
        box.replaceChildren(...list.map((s) => {
          const mini = UI.el('div', { class: s.value === 'glass' || s.base === 'glass' ? 'mini glassy' : 'mini' }, [1, 2, 3, 4, 5, 6].map(() => document.createElement('i')));
          const both = (k) => `light-dark(${s.light[k] || s.light.background}, ${s.dark[k] || s.dark.background})`;
          ['background', 'sidebar', 'card', 'accent'].forEach((k, i) => mini.style.setProperty(`--m${i}`, both(k)));
          [0, 1, 2].forEach((i) => mini.style.setProperty(`--t${i}`, s.colors ? s.colors[i] : both('accent')));
          const b = UI.el('button', { class: 'pick', attrs: { role: 'radio' } }, [mini, UI.el('span', { text: s.name })]);
          b.value = s.value;
          b.onclick = () => onChange(s.value);
          return b;
        }));
      }
      for (const b of box.children) {
        const on = b.value === (look.style || 'glass');
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    };
    return row;
  };

  UI.themeRow = (onChange) => {
    const seg = UI.pictures([
      { value: 'system', label: t('System') }, { value: 'light', label: t('look.light') }, { value: 'dark', label: t('look.dark') },
    ], onChange, t('Theme'));
    const row = UI.row(t('Theme'), t('System follows this computer’s light or dark setting'), [seg.el]);
    row.render = (v) => seg.set(v || 'system');
    return row;
  };

  // TwinDesk's own icon: five looks of it, each dark or light as this window is, or always one of them.
  UI.logoRow = (onChange) => {
    let look = 'own', tone = '';
    const pick = () => onChange(tone ? look + '-' + tone : look === 'own' ? '' : look);
    const shade = UI.segmented([{ value: '', label: t('Automatic') }, { value: 'dark', label: t('Dark') }, { value: 'light', label: t('Light') }], (v) => { tone = v; pick(); });
    const looks = UI.pictures([['own', t('Default')], ['glass', 'Liquid Glass'], ['flat', t('Flat')], ['first', '3.6.4'], ['classic', t('Classic')], ['classic-light', t('Classic Light')]]
      .map(([value, label]) => ({ value, label, image: UI.el('span', { class: 'logo-pic' }, [UI.el('i', { class: 'logo-' + value })]) })), (v) => { if ((look + '-' + tone) === 'classic-light') tone = ''; [look, tone = tone] = v.split('-'); pick(); }, t('Logo'));
    const row = UI.row(t('Logo'), '', [shade.el, looks.el]);
    row.classList.add('logo-row');
    row.render = (v) => {
      [look, tone = ''] = (v || 'own').split('-');
      looks.set(v === 'classic-light' ? v : look);
      shade.set(tone);
    };
    return row;
  };

  // Where the logo and the name are.
  UI.brandRow = (onChange) => {
    const pics = UI.pictures([{ value: '', label: t('Sidebar'), pic: 'brand-side' }, { value: 'bar', label: t('Title bar'), pic: 'brand-bar' }], onChange, t('Logo and name'));
    const row = UI.row(t('Logo and name'), t('In the sidebar, they go up into the title bar as you scroll'), [pics.el]);
    row.render = (v) => pics.set(v || '');
    return row;
  };

  // The tray icon: in colour or plain. The Mac's, in its menu bar, is plain at first.
  UI.trayRow = (onChange, mac) => {
    const colour = { value: mac ? 'colour' : '', label: t('Colour'), pic: 'tray-colour' }, plain = { value: mac ? '' : 'plain', label: t('Plain'), pic: 'tray-plain' };
    const title = mac ? t('Menu bar') : t('Tray icon');
    const seg = UI.pictures(mac ? [plain, colour] : [colour, plain], onChange, title);
    const row = UI.row(title, mac ? '' : t('Plain is white, or black on a light taskbar'), [seg.el]);
    row.render = (v) => seg.set(v || '');
    return row;
  };

  // Swatches: "System" (the system's accent colour) first, then the fixed colours. With a plugin's theme: its own accent,
  // then the others it has; without others, no row. With Aether, each colour twice: over its gradient, and with solid
  // surfaces (a dark or light plate with the colour in it).
  UI.accentRow = (onChange) => {
    const box = UI.el('div', { class: 'swatches', attrs: { role: 'radiogroup', 'aria-label': t('Accent colour') } });
    const row = UI.row(t('Accent colour'), t('System uses this computer’s accent colour'), [box]);
    const hint = row.querySelector('.hint');
    let built = '';
    const buttons = [];
    let line = box;
    const make = (value, color, label, own, solid) => {
      const b = UI.el('button', { class: 'swatch' + (value || own ? '' : ' sys') + (solid ? ' solid' : ''), attrs: { title: label, 'aria-label': label, role: 'radio' } });
      b.style.setProperty('--sw', color);
      b.onclick = () => onChange(own ? { themeAccent: value } : solid === undefined ? { accent: value } : { accent: value, backdrop: solid ? 'solid' : '' });
      b.value = value;
      b.solid = !!solid;
      buttons.push(b);
      line.append(b);
    };
    row.render = (look) => {
      if (!look) return;
      const own = look.skin && !look.skin.base ? look.skin.accents || [] : null;
      row.hidden = !!own && !own.length;
      const both = !look.skin && look.style !== 'simple';
      const key = JSON.stringify([look.os, look.skin, look.accents, both]);
      if (key !== built) {
        built = key;
        box.textContent = '';
        buttons.length = 0;
        line = box;
        box.classList.toggle('two', both);
        if (hint) hint.hidden = !!own;
        if (own) for (const a of [{ id: '', name: t('Default'), light: look.skin.light.accent, dark: look.skin.dark.accent }, ...own]) make(a.id, `light-dark(${a.light}, ${a.dark})`, a.name, true);
        else {
          for (const solid of both ? [false, true] : [undefined]) {
            if (both) {
              line = UI.el('div', { class: 'sw-line' });
              box.append(UI.el('span', { class: 'sw-name hint', text: t(solid ? 'look.solid' : 'look.gradient') }), line);
            }
            make('', look.os, t('System'), false, solid);
            for (const c of look.accents || []) make(c, c, c, false, solid);
          }
        }
      }
      const has = own ? (own.some((a) => a.id === look.themeAccent) ? look.themeAccent : '') : look.accent || '';
      for (const b of buttons) {
        const on = b.value === has && (!both || b.solid === (look.backdrop === 'solid'));
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    };
    return row;
  };

  // Paired computers nearby, under the phones at the top of the sidebar (as the phone app shows
  // them): its kind, its name and the link. Click: connect it; the connected one opens Overview.
  // list: [{id, name, os, connected, sub, go()}]; open(): show Overview; active: the connected one is lit (blue) on every page.
  let pcKey = '';
  UI.renderPcs = (box, list, { open, active }) => {
    const key = JSON.stringify([list.map((d) => [d.id, d.name, d.os, d.connected, d.sub]), active]);
    if (!box || key === pcKey) return;
    pcKey = key;
    box.replaceChildren(...list.map((d) => {
      const b = UI.el('button', { class: 'phone-tile pc-tile' + (d.connected ? ' connected' : ''), title: d.connected ? d.name : t('Connect to {name}', { name: d.name }) }, [
        UI.el('span', { class: 'pc-wall' }, [UI.osIcon(UI.osOf ? UI.osOf(d) : d.os)]),
        UI.el('span', { class: 'phone-text' }, [UI.el('span', { class: 'phone-name', text: d.name, attrs: { 'data-literal': '' } }),
          UI.el('span', { class: 'phone-sub', text: d.sub, attrs: { 'data-literal': '' } })]),
        d.connected ? UI.el('span', { class: 'dot good' }) : null,
      ]);
      b.classList.toggle('active', !!(d.connected && active));
      b.onclick = () => (d.connected ? open() : d.go());
      return b;
    }));
  };

  // A card without its heading, in a group that has one of its own.
  UI.untitled = (card) => { const h = [...card.children].find((x) => x.classList.contains('card-title')); if (h) h.remove(); return card; };

  // A block that isn't a card (File Sharing's two direction cards) as a titled section for UI.sections.
  UI.titled = (title, block) => UI.el('div', { class: 'card-wrap' }, [UI.el('div', { class: 'card-title' }, [UI.el('span', { text: title })]), block]);

  // A direction of a feature (UI.dir / UI.pair on the Mac, UI.dirCards on Windows and Linux): its rows,
  // then any options of its main switch folded under one full-width Options row. Names in it read
  // "this device" and "the other device"; in Multi-device "other devices" (UI.sidePeer).
  // Every row shows; only `options` (settings of the main switch itself, given by the page) fold under Options.
  UI.dirSection = (rows, { options = [] } = {}) => {
    const rest = options.filter(Boolean);
    const sec = UI.el('div', { class: 'dir-sec' }, rows.filter(Boolean));
    if (!rest.length) return sec;
    const more = UI.el('div', { class: 'dir-more', hidden: true }, rest);
    const chev = UI.el('span', { class: 'dir-chev', text: '›' });
    const btn = UI.el('button', { class: 'dir-opts', attrs: { 'aria-expanded': 'false' } }, [UI.el('span', { text: I18n.t('Options') }), chev]);
    btn.onclick = () => {
      more.hidden = !more.hidden;
      btn.setAttribute('aria-expanded', String(!more.hidden));
      btn.classList.toggle('open', !more.hidden);
    };
    // Nothing to show under it (every row hidden for now): no Options row either.
    const sync = () => { btn.hidden = rest.every((r) => r.hidden); };
    for (const r of rest) new MutationObserver(sync).observe(r, { attributes: true, attributeFilter: ['hidden'] });
    sync();
    sec.append(btn, more);
    return sec;
  };
  // Both directions in one card, one under the other.
  UI.dirOne = (a, b) => UI.el('div', { class: 'card dir-one' }, [a, b].filter(Boolean));
  // Names on every page but Connection: words, never a device's name.
  UI.namedHere = (e) => !!e.closest('#page-connection, [data-literal]');
  UI.sidePeer = (p) => {
    const mesh = !!document.querySelector('.app-name .mesh-pill:not(.portable-pill)');
    const cap = (x) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : x);
    const me = I18n.t('this device');
    const other = mesh ? I18n.t('other devices') : I18n.t('the other device'); // never a device's name (Connection keeps names)
    return { ...p, me, Me: cap(me), name: other, Name: cap(other), the: other, them: other, device: other, there: other, plural: mesh };
  };
  // A filled template with sidePeer's words: "other devices’s" reads "other devices’" (the plural takes no s).
  UI.sideText = (text, sp) => {
    if (!sp || !sp.plural) return text;
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return String(text).replace(new RegExp('(' + esc(sp.name) + '|' + esc(sp.Name) + ')([’\'])s\\b', 'g'), '$1$2');
  };

  // A page in tabs (File Sharing): a bar of tabs at the top, only the chosen tab's cards
  // below, room under them. The bar is the only way to switch. A tab can have its own switch in the bar
  // (Camera, Controller: each on or off by itself under the page's switch); its cards dim while it's off.
  // A tab whose cards are all hidden has no button. The chosen tab is remembered here (localStorage).
  // Nothing connected (shared/ui/ui-kinds.js, UI.anyConnected): only the tabs that work alone (alone: true),
  // and those only then (only: 'none': File Sharing's Share by QR code, which is in Send & receive after).
  //   const t = UI.tabbed(pageId, [{ id, title, cards: [card | null], toggle?: { get(s), set(v) }, alone?, only? }]); t.update(s)
  // icon: a name of UI.lineIcon's, before the title.
  UI.tabbed = (page, groups) => {
    const key = `td.tab.${page}`;
    let at = '';
    try { at = localStorage.getItem(key) || ''; } catch (_) { /* no storage: the first tab */ }
    const bar = UI.el('div', { class: 'tab-bar', attrs: { role: 'tablist' } });
    const panes = UI.el('div', { class: 'tab-panes' });
    // The tab shown's own switch at the right edge of the bar's row, labelled with its name.
    const side = UI.el('div', { class: 'tab-side' });
    const wrap = UI.el('div', { class: 'tabbed' }, [UI.el('div', { class: 'tab-row' }, [bar, side]), panes]);
    const tabs = groups.map((g) => {
      const cards = g.cards.filter(Boolean);
      const box = UI.el('div', { class: 'tab-pane', attrs: { role: 'tabpanel' } }, cards);
      const b = UI.el('button', { class: 'tab-btn', attrs: { role: 'tab' } }, [g.icon ? UI.lineIcon(g.icon) : null, UI.el('span', { text: g.title })]);
      b.onclick = () => show(g.id);
      let sw = null, tog = null;
      const item = UI.el('span', { class: 'tab-item' }, [b]);
      if (g.toggle) {
        sw = UI.switch((v) => g.toggle.set(v), { label: g.title });
        tog = UI.el('label', { class: 'tab-toggle' }, [UI.el('span', { text: g.title }), sw.el]);
        side.append(tog);
      }
      bar.append(item);
      panes.append(box);
      return { id: g.id, b, box, cards, sw, tog, toggle: g.toggle, alone: !!g.alone, only: g.only };
    });
    const bare = () => !!(UI.anyConnected && groups.some((g) => g.alone) && !UI.anyConnected(UI.state) && !UI.preview && !(UI.focus && UI.focus.away(UI.state))); // away: every tab (the outbox, Recent)
    let wasBare = bare();
    const visible = (tb) => (wasBare ? tb.alone : tb.only !== 'none') && (!tb.cards.length || tb.cards.some((c) => !c.hidden));
    function show(id) {
      const pick = tabs.find((tb) => tb.id === id && visible(tb)) || tabs.find(visible) || tabs[0];
      if (!wasBare || pick.id === id) { at = pick.id; try { localStorage.setItem(key, at); } catch (_) { /* not kept */ } } // the tab chosen with a device stays chosen for the next one
      for (const tb of tabs) {
        tb.b.parentElement.hidden = !visible(tb);
        tb.b.parentElement.classList.toggle('active', tb === pick);
        tb.b.classList.toggle('active', tb === pick);
        tb.b.setAttribute('aria-selected', String(tb === pick));
        tb.box.hidden = tb !== pick;
        if (tb.tog) tb.tog.hidden = tb !== pick;
      }
    }
    for (const tb of tabs) for (const c of tb.cards) new MutationObserver(() => show(at)).observe(c, { attributes: true, attributeFilter: ['hidden'] });
    show(at);
    wrap.show = show;
    wrap.add = (id, card) => { const tb = tabs.find((x) => x.id === id); if (tb) { tb.box.append(card); tb.cards.push(card); show(at); } return !!tb; }; // a plugin's (shared/ui/ui-plugins.js)
    const follow = () => { const now = bare(); if (now !== wasBare) { wasBare = now; show(at); } }; // a device came or went
    wrap.spy = follow;
    wrap.update = (s) => {
      follow();
      for (const tb of tabs) {
        if (!tb.toggle) continue;
        const on = !!tb.toggle.get(s);
        tb.sw.set(on);
        if (tb.toggle.disabled) tb.sw.disable(!!tb.toggle.disabled(s));
        tb.box.classList.toggle('tab-off', !on);
      }
    };
    return wrap;
  };

  // A long page by groups, as General's sections: the list of them beside the one that is open, a heading over its
  // cards. A group with nothing shown has no link.
  //   UI.groupedSections([{ id, title, cards }])
  UI.groupedSections = (groups) => {
    const adders = {};
    const wrap = UI.sections(groups.map((g) => {
    const cards = g.cards.filter(Boolean);
    // A card titled like its group ("Paired" under "Paired") shows the group's heading only; its
    // buttons, if any, stay where they were.
    for (const c of cards) {
      const head = [...c.children].find((x) => x.classList && x.classList.contains('card-title'));
      const text = head && head.firstElementChild;
      if (!text || text.classList.contains('actions') || text.textContent.trim() !== String(g.title).trim()) continue;
      if (head.querySelector('.actions')) text.remove();
      else head.remove();
    }
    const box = UI.el('div', { class: 'sec-group', attrs: { 'data-sec': g.id || '' } }, [UI.el('div', { class: 'card-title sec-group-title' }, [UI.el('span', { text: g.title })]), ...cards]);
    const sync = () => { box.hidden = !cards.some((c) => !c.hidden); };
    const heed = (c) => new MutationObserver(sync).observe(c, { attributes: true, attributeFilter: ['hidden'] });
    cards.forEach(heed);
    adders[g.id] = (c) => { box.append(c); cards.push(c); heed(c); sync(); };
    sync();
    return box;
    }), { tabs: true });
    wrap.add = (id, card) => { if (adders[id]) adders[id](card); return !!adders[id]; }; // a plugin's (shared/ui/ui-plugins.js)
    return wrap;
  };

  // A sidebar page built the first time it's needed (shown, searched, pointed at by the tour), not
  // with the window: only its sidebar button exists until then. Its parts (page, body, master,
  // render…) are read through getters that build it. UI.buildPages() builds every one (search).
  const lazy = [];
  UI.lazyView = (def, build, extra) => {
    let built = null;
    const make = () => {
      if (built) return built;
      built = build(def);
      if (UI.pageBuilt) UI.pageBuilt(v); // the names the window filled in before it was built
      return built;
    };
    const v = { def, ...extra, build: make, get built() { return !!built; } };
    for (const k of ['page', 'body', 'master', 'render', 'headText', 'limitNote', 'wifiNote', 'art']) {
      Object.defineProperty(v, k, { get: () => make()[k], enumerable: true });
    }
    lazy.push(v);
    return v;
  };
  UI.buildPages = () => { for (const v of lazy) v.build(); };
  // A page's element by its id, built if it wasn't yet (the tour points at pages).
  UI.pageEl = (id) => { const v = lazy.find((x) => x.def.id === id); return v ? v.page : document.getElementById('page-' + id); };

  // Open a page at one of its groups (UI.groupedSections' id): Connection › Wireless debugging; or General at one of
  // its sections, by the English title.
  UI.goSection = (page, sec) => {
    UI.go(page);
    setTimeout(() => {
      const host = UI.pageEl(page);
      const tabs = host && host.querySelector('.sections.tabs');
      if (tabs) return void tabs.reveal(sec);
      const box = host && host.querySelector(`[data-sec="${sec}"]`);
      if (box && !box.hidden) box.scrollIntoView({ block: 'start' });
    }, 60);
  };
  // Before scrolling to something in a page: the section it's in is the one shown.
  UI.reveal = (node) => { const w = node && node.closest && node.closest('.sections.tabs'); if (w) w.reveal(node); };

  // The icon of a page's section, by its name; a plugin's own gets a plugin's.
  const SECTIONS = {
    lock: ['Permissions', 'Security', 'Unlock'], power: ['Startup'], hide: ['Privacy'], sparkle: ['Appearance', 'Look and feel'], globe: ['Language', 'Tailscale'],
    doc: ['Tutorial', 'Your files'], wifi: ['Network and Bluetooth', 'Nearby'], terminal: ['Wireless debugging'], cursor: ['Right-click menu', 'Feel', 'Input'], camera: ['Video and audio'], swap: ['Your own relay'],
    system: ['This computer', 'Screen', 'Screens', 'Display'], link: ['Connections', 'Paired', 'Connection'], gear: ['Advanced', 'Settings', 'Controls'], share: ['Sharing'], devices: ['Devices', 'Right now'],
    data: ['Statistics'], speaker: ['Sound and control', 'Sound'], disk: ['Portable', 'Display driver'], sun: ['Quality'], keypad: ['More', 'Hotkey'], apps: ['Plugins & Modules'],
  };
  let sectionIcons = null;
  const secIcon = (name) => {
    if (!sectionIcons) sectionIcons = new Map(Object.entries(SECTIONS).flatMap(([icon, l]) => l.map((w) => [t(w), icon])));
    return UI.lineIcon(sectionIcons.get(name) || 'apps');
  };

  // General: the sections' list beside the one that is open, and only that one shown. The choice lasts as long as the
  // window. The others are put away by a class, never hidden: search still finds what's in them.
  function sectionTabs(cards) {
    cards = cards.filter(Boolean);
    const list = UI.el('div', { class: 'sec-nav', attrs: { role: 'tablist', 'aria-orientation': 'vertical' } });
    const wrap = UI.el('div', { class: 'sections tabs' }, [list, UI.el('div', { class: 'sec-body' }, cards)]);
    let want = null;
    const titles = cards.map((c) => { const x = c.querySelector('.card-title span'); return x ? x.textContent : ''; }); // a plugin's card has its title from the start
    const links = cards.map((c, i) => {
      const b = UI.el('button', { class: 'sec-link', attrs: { role: 'tab' } }, [secIcon(titles[i]), UI.el('span', { text: titles[i] })]);
      b.onclick = () => open(c);
      list.append(b);
      c.setAttribute('role', 'tabpanel');
      new MutationObserver(show).observe(c, { attributes: true, attributeFilter: ['hidden'] });
      return b;
    });
    // One that's hidden (General's Portable in an installed app) has no link, and gets it when shown.
    function show() {
      const at = want && !want.hidden ? want : cards.find((c) => !c.hidden);
      cards.forEach((c, i) => {
        c.classList.toggle('sec-off', c !== at);
        links[i].hidden = c.hidden;
        links[i].classList.toggle('active', c === at);
        links[i].setAttribute('aria-selected', String(c === at));
      });
    }
    function open(c) {
      if (!c || c.hidden) return;
      const other = c !== want;
      want = c;
      show();
      const s = document.getElementById('content');
      if (s && other && wrap.offsetParent) s.scrollTop = 0;
    }
    // A section by something in it, by its id (a group's), or by its title in English.
    wrap.reveal = (x) => open(typeof x === 'string' ? cards.find((c) => c.dataset.sec === x) || cards[titles.indexOf(I18n.t(x))] : cards.find((c) => c.contains(x)));
    wrap.spy = () => {};
    show();
    pullOn(wrap, (dir) => {
      const l = cards.filter((c) => !c.hidden);
      return l[l.findIndex((c) => !c.classList.contains('sec-off')) + dir];
    }, open);
    return wrap;
  }

  // Scrolling on at the end of a section opens the next one (up: the one before, at its end). near(dir) → that section,
  // if there is one. The listener is passive: it only looks on, so the page never waits for it. Listened to only while the
  // sections are on the screen.
  const ON = 90; // px of wheel at the end: the next notch
  const RUN = 300; // in the same scroll that came to the end, so a trackpad's run-out stops there
  const PAUSE = 120; // ms without a wheel event: that scroll is over
  function pullOn(wrap, near, open) {
    let pull = 0, last = 0, moved = false, opened = false;
    const inner = (e, box, dir) => { // a list or field under the pointer that scrolls by itself
      for (let x = e.target; x && x !== box; x = x.parentElement) {
        if (x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY) && (dir > 0 ? x.scrollTop + x.clientHeight < x.scrollHeight - 1 : x.scrollTop > 0)) return true;
      }
      return e.target === document.activeElement && e.target.matches('input[type="number"], input[type="range"], select');
    };
    function wheel(e) {
      const box = e.currentTarget;
      if (e.ctrlKey || e.shiftKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const now = e.timeStamp;
      if (now - last > PAUSE) { moved = opened = false; pull = 0; }
      last = now;
      if (opened) return; // one scroll opens one section; what is left of it scrolls that one
      const dir = e.deltaY > 0 ? 1 : -1;
      const end = dir > 0 ? box.scrollTop + box.clientHeight >= box.scrollHeight - 2 : box.scrollTop <= 0;
      if (!end || inner(e, box, dir)) { moved = true; pull = 0; return; }
      const c = near(dir);
      if (!c) return;
      if (pull * dir < 0) pull = 0;
      pull += e.deltaY * (e.deltaMode === 1 ? 33 : 1);
      if (Math.abs(pull) < (moved ? RUN : ON)) return;
      pull = 0;
      opened = true;
      open(c);
      if (dir < 0) box.scrollTop = box.scrollHeight;
    }
    let on = null;
    new IntersectionObserver((l) => {
      const box = l[l.length - 1].isIntersecting ? document.getElementById('content') : null;
      if (box === on) return;
      if (on) { on.removeEventListener('wheel', wheel); pull = 0; }
      on = box;
      if (on) on.addEventListener('wheel', wheel, { passive: true });
    }).observe(wrap);
  }

  UI.sections = (cards, { tabs = false } = {}) => {
    if (tabs) return sectionTabs(cards);
    // A card a page has only sometimes comes as null (General's relay card where ui-relay.js isn't
    // loaded: the Mac's Multi-device window, whose General then didn't build at all).
    cards = cards.filter(Boolean);
    const list = UI.el('div', { class: 'sec-nav', attrs: { role: 'navigation' } });
    const col = UI.el('div', { class: 'sec-body' }, cards);
    const wrap = UI.el('div', { class: 'sections' }, [list, col]);
    const box = () => document.getElementById('content');
    // Where the cards show from: under the page's title, which stays at the top while they scroll.
    const under = (s) => {
      const head = wrap.closest('.page') && wrap.closest('.page').querySelector('.page-head');
      const top = s.getBoundingClientRect().top;
      return head && getComputedStyle(head).position === 'sticky' ? Math.max(top, head.getBoundingClientRect().bottom) : top;
    };
    let picked = null, pickedTop = 0; // the one clicked stays the marked one until the page is scrolled (a short one near the end can't reach the top)
    const links = cards.map((c) => {
      const title = c.querySelector('.card-title span');
      const name = title ? title.textContent : '';
      const b = UI.el('button', { class: 'sec-link' }, [secIcon(name), UI.el('span', { text: name })]);
      b.onclick = () => {
        const s = box();
        if (!s) return;
        s.scrollTop += c.getBoundingClientRect().top - under(s) - 14; // there at once, no gliding
        picked = c;
        pickedTop = s.scrollTop;
        spy();
      };
      list.append(b);
      // A card that's hidden (General's Portable in an installed app) has no link either, and gets it when shown.
      b.hidden = c.hidden;
      new MutationObserver(() => { b.hidden = c.hidden; later(); }).observe(c, { attributes: true, attributeFilter: ['hidden'] });
      return b;
    });
    let queued = false;
    const spy = () => {
      queued = false;
      const s = box();
      if (!s || !wrap.offsetParent) return;
      const top = under(s) + 40;
      let at = 0;
      cards.forEach((c, i) => { if (!c.hidden && c.getBoundingClientRect().top <= top) at = i; });
      if (s.scrollTop + s.clientHeight >= s.scrollHeight - 2) at = cards.map((c) => !c.hidden).lastIndexOf(true); // the bottom: the last one shown, however short
      if (picked && !picked.hidden && Math.abs(s.scrollTop - pickedTop) < 2) at = cards.indexOf(picked); else picked = null;
      links.forEach((b, i) => b.classList.toggle('active', i === at));
    };
    const later = () => { if (!queued && wrap.offsetParent) { queued = true; requestAnimationFrame(spy); } };
    requestAnimationFrame(() => {
      const s = box();
      if (s) s.addEventListener('scroll', later, { passive: true });
      window.addEventListener('resize', later);
      spy();
    });
    wrap.spy = later;
    return wrap;
  };
})();
