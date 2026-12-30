// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's mark on nothing, on 16 x 16 units: the blue window over the violet one and the pointer. Three drawings:
//   mark        TwinDesk's own: flat windows with a darker title bar, no light on their edges; the violet one shows softened
//               through the blue one, and both through the pointer.
//   mark-glass  Liquid Glass (3.6.5's): a glow inside each edge, a rim bright at two corners.
//   mark-flat   the glass one without its light, with a white pointer in a dark outline.
// NAME.png is 16.8 units across, the 16 and a little room: without a box (the apps, the taskbar). NAME-tile.png is 21 units
// across, with a wide soft shadow: for a box (the Dock, phones). mark-windows.png and mark-pointer.svg, 21 units: the Mac's
// own Liquid Glass icon (mac/TwinDesk.icon), where macOS makes the pointer of glass and only that.
// make-icon.py makes every icon from them. Run after changing the drawing: node shared/icon/make-mark.js (needs Playwright's
// Chromium), then make-icon.py.
'use strict';
const path = require('path');
const { chromium } = require('playwright');

const POINTER = 'M5.72 3.37 5.65 3.32 5.58 3.29 5.49 3.28 5.41 3.29 5.34 3.32 5.27 3.38 5.22 3.44 5.19 3.52 5.18 3.60 5.18 11.37 5.19 11.45 5.22 11.53 5.27 11.59 5.34 11.64 5.41 11.68 5.49 11.69 5.57 11.68 5.65 11.65 5.72 11.60 7.31 10.13 8.39 12.61 8.43 12.68 8.49 12.74 8.56 12.78 8.65 12.80 8.73 12.80 8.81 12.77 10.14 12.18 10.21 12.14 10.27 12.08 10.31 12.01 10.33 11.93 10.33 11.84 10.30 11.76 9.28 9.40 11.27 9.40 11.35 9.39 11.43 9.36 11.50 9.30 11.55 9.24 11.58 9.16 11.59 9.07 11.58 8.99 11.54 8.91 11.49 8.85z';
// A window: id, place and size, its colours from top to bottom, how light its title bar is, what's seen through it.
const pane = (id, x, y, w, h, [c0, c1], bar, shadow, through, buttons, glow = 0.55) => `
  <defs>
    <linearGradient id="${id}f" x2="0" y2="1"><stop stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/></linearGradient>
    <linearGradient id="${id}r" x2="1" y2="1"><stop stop-color="#fff"/><stop offset=".45" stop-color="#fff" stop-opacity=".28"/><stop offset=".6" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity=".95"/></linearGradient>
    <clipPath id="${id}c"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.3"/></clipPath>
  </defs>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.3" fill="#0e0836" fill-opacity="${shadow.a}" transform="translate(0 ${shadow.y})" filter="url(#sh)"/>
  <g clip-path="url(#${id}c)">
    <path d="M${x} ${y}h${w}v${h}h-${w}z" fill="url(#${id}f)"/>
    ${through}
    <path d="M${x} ${y}h${w}v2.5h-${w}z" fill="#fff" opacity="${bar}"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.3" fill="none" stroke="url(#${id}r)" stroke-width="1.1" opacity="${glow}" filter="url(#glow)"/>
    ${buttons}
  </g>
  <rect x="${x + 0.09}" y="${y + 0.09}" width="${w - 0.18}" height="${h - 0.18}" rx="2.21" fill="none" stroke="url(#${id}r)" stroke-width=".18"/>`;

const svg = (units, px, shadow, flat) => `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="${8 - units / 2} ${8 - units / 2} ${units} ${units}">
  <defs>
    <filter id="sh" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${shadow.blur}"/></filter>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".28"/></filter>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".22"/></filter>
    <clipPath id="pc"><path d="${POINTER}"/></clipPath>
    <linearGradient id="pf" x2=".7" y2="1"><stop stop-color="#fff" stop-opacity=".92"/><stop offset="1" stop-color="#fff" stop-opacity=".5"/></linearGradient>
    <filter id="edge" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".085"/></filter>
    <filter id="cs" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".28"/></filter>
  </defs>
  <g id="windows">
  ${pane('b', 5, 5, 11, 10, flat ? ['#a878ff', '#a052f8'] : ['#ad7dff', '#9d4bfa'], 0.24, shadow, '', `<g stroke="#fff" stroke-width=".3" fill="none"><path d="M11.7 6.25h.8M14.3 5.85l.8.8M15.1 5.85l-.8.8"/><path d="M13 5.87h.76v.76H13z"/></g>`, flat ? 0 : 0.55)}
  ${pane('a', 0, 1, 11, 9, flat ? ['#62aefc', '#4288fe'] : ['#55bdff', '#2b7dff'], 0.29, shadow,
    flat ? '<rect x="5" y="5" width="11" height="10" rx="2.3" fill="#a878ff" opacity=".12"/>' : '<g filter="url(#soft)"><rect x="5" y="5" width="11" height="10" rx="2.3" fill="#8a6bff" opacity=".62"/><rect x="5.1" y="5.1" width="10.800" height="9.800" rx="2.2" fill="none" stroke="#fff" stroke-width=".25" opacity=".45"/></g>',
    '<circle cx="1.9" cy="2.25" r=".5" fill="#ff5f57"/><circle cx="3.4" cy="2.25" r=".5" fill="#febc2e"/><circle cx="4.9" cy="2.25" r=".5" fill="#28c840"/>', flat ? 0 : 0.55)}
  </g>
  <path d="${POINTER}" fill="#0c0430" opacity=".5" transform="translate(.08 .3)" filter="url(#cs)"/>
  <path d="${POINTER}" fill="#0c0430" stroke="#0c0430" stroke-width=".22" stroke-linejoin="round" opacity=".72" transform="translate(.02 .05)" filter="url(#edge)"/>
  <g clip-path="url(#pc)">
    <use href="#windows" filter="url(#soft)"/>
    <path d="${POINTER}" fill="url(#pf)"/>
    <path d="${POINTER}" fill="none" stroke="#fff" stroke-width="1" filter="url(#glow)"/>
    <path d="${POINTER}" fill="none" stroke="#fff" stroke-width=".36"/>
  </g>
</svg>`;

const flat = (s) => s.slice(0, s.indexOf('<path d="' + POINTER + '" fill="#0c0430"')) + `
  <path d="M5.5 3.6V11.37L7.42 9.59 8.68 12.48 10.01 11.89 8.79 9.08H11.27z" fill="#fff" stroke="#1b1740" stroke-width=".9" stroke-linejoin="round" paint-order="stroke"/></svg>`;

// TwinDesk's own.
const sheet = (id, x, y, w, h, [c0, c1], bar, through, buttons, shadow) => `
  <defs>
    <linearGradient id="${id}f" x2="0" y2="1"><stop stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/></linearGradient>
    <clipPath id="${id}c"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.3"/></clipPath>
  </defs>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.3" fill="#05021c" fill-opacity="${shadow.a}" transform="translate(0 ${shadow.y})" filter="url(#sh)"/>
  <g clip-path="url(#${id}c)">
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id}f)"/>
    ${through}
    <path d="M${x} ${y}h${w}v2.5h-${w}z" fill="${bar}" opacity=".2"/>
    ${buttons}
  </g>`;
const own = (units, px, shadow, pointer = true) => `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="${8 - units / 2} ${8 - units / 2} ${units} ${units}">
  <defs>
    <filter id="sh" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${shadow.blur}"/></filter>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".3"/></filter>
    <filter id="cs" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".26"/></filter>
    <clipPath id="pc"><path d="${POINTER}"/></clipPath>
    <linearGradient id="pf" x2=".7" y2="1"><stop stop-color="#fff" stop-opacity=".97"/><stop offset="1" stop-color="#fff" stop-opacity=".74"/></linearGradient>
  </defs>
  <g id="windows">
  ${sheet('b', 5, 5, 11, 10, ['#a06bff', '#8f41f2'], '#2c0a78', '', `<g stroke="#fff" stroke-width=".3" fill="none"><path d="M11.7 6.25h.8M14.3 5.85l.8.8M15.1 5.85l-.8.8"/><path d="M13 5.87h.76v.76H13z"/></g>`, shadow)}
  ${sheet('a', 0, 1, 11, 9, ['#4aa6ff', '#2b78ff'], '#0a2a7a', '<g filter="url(#soft)"><rect x="5" y="5" width="13" height="12" rx="2.3" fill="#a06bff" opacity=".62"/></g>',
    '<circle cx="1.9" cy="2.25" r=".5" fill="#ff5f57"/><circle cx="3.4" cy="2.25" r=".5" fill="#febc2e"/><circle cx="4.9" cy="2.25" r=".5" fill="#28c840"/>', shadow)}
  </g>${pointer ? `
  <path d="${POINTER}" fill="#05021c" opacity=".6" transform="translate(.05 .25)" filter="url(#cs)"/>
  <g clip-path="url(#pc)"><use href="#windows" filter="url(#soft)"/><path d="${POINTER}" fill="url(#pf)"/></g>` : ''}
</svg>`;

(async () => {
  const browser = await chromium.launch();
  const shot = async (name, px, html) => {
    const page = await browser.newPage({ viewport: { width: px, height: px } });
    await page.setContent(`<style>body { margin: 0; } svg { display: block; }</style>${html}`);
    await page.screenshot({ path: path.join(__dirname, name), omitBackground: true });
  };
  await shot('mark-glass.png', 1024, svg(16.8, 1024, { a: 0.34, y: 0.1, blur: 0.12 }));
  await shot('mark-flat.png', 1024, flat(svg(16.8, 1024, { a: 0.34, y: 0.1, blur: 0.12 }, true)));
  await shot('mark-glass-tile.png', 1280, svg(21, 1280, { a: 0.42, y: 0.42, blur: 0.62 }));
  await shot('mark.png', 1024, own(16.8, 1024, { a: 0.4, y: 0.1, blur: 0.12 }));
  await shot('mark-tile.png', 1280, own(21, 1280, { a: 0.45, y: 0.28, blur: 0.38 }));
  const mac = path.join(__dirname, '..', '..', 'mac', 'TwinDesk.icon', 'Assets');
  require('fs').mkdirSync(mac, { recursive: true });
  const UNITS = 16 / 0.72; // the mark's part of the Dock's box
  await shot(path.relative(__dirname, path.join(mac, 'windows.png')), 1024, own(UNITS, 1024, { a: 0.45, y: 0.28, blur: 0.38 }, false));
  require('fs').writeFileSync(path.join(mac, 'pointer.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="${8 - UNITS / 2} ${8 - UNITS / 2} ${UNITS} ${UNITS}"><path d="${POINTER}" fill="#fff"/></svg>\n`);
  await browser.close();
})();
