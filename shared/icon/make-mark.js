// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's mark in coloured glass, on nothing: the start screen's drawing (shared/boot.css, #boot .boot-mark) with its exact
// proportions, on its 16 x 16 units, larger and with the glass' light: the violet window seen softened through the blue one,
// a glow inside each edge, a rim that's bright at two opposite corners.
//   mark.png       16.8 units across: the 16 and a little room, its shadow small enough to end in there (the apps, the taskbar)
//   mark-tile.png  21 units across, with a wide soft shadow: for a box of its own (the Dock, Start, phones)
// make-icon.py makes every icon from the two. Run after changing the drawing: node shared/icon/make-mark.js (needs Playwright's
// Chromium), then make-icon.py.
'use strict';
const path = require('path');
const { chromium } = require('playwright');

const CURSOR = 'M5.5 3.6V11.37L7.42 9.59 8.68 12.48 10.01 11.89 8.79 9.08H11.27z';
// A window: id, place and size, its colours from top to bottom, how light its title bar is, what's seen through it.
const pane = (id, x, y, w, h, [c0, c1], bar, shadow, through, buttons) => `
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
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.3" fill="none" stroke="url(#${id}r)" stroke-width="1.1" opacity=".55" filter="url(#glow)"/>
    ${buttons}
  </g>
  <rect x="${x + 0.09}" y="${y + 0.09}" width="${w - 0.18}" height="${h - 0.18}" rx="2.21" fill="none" stroke="url(#${id}r)" stroke-width=".18"/>`;

const svg = (units, px, shadow) => `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="${8 - units / 2} ${8 - units / 2} ${units} ${units}">
  <defs>
    <filter id="sh" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${shadow.blur}"/></filter>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".28"/></filter>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".22"/></filter>
    <filter id="cs" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".28"/></filter>
  </defs>
  ${pane('b', 5, 5, 11, 10, ['#ad7dff', '#9d4bfa'], 0.24, shadow, '', `<g stroke="#fff" stroke-width=".3" fill="none"><path d="M11.7 6.25h.8M14.3 5.85l.8.8M15.1 5.85l-.8.8"/><path d="M13 5.87h.76v.76H13z"/></g>`)}
  ${pane('a', 0, 1, 11, 9, ['#55bdff', '#2b7dff'], 0.29, shadow,
    '<g filter="url(#soft)"><rect x="5" y="5" width="11" height="10" rx="2.3" fill="#8a6bff" opacity=".62"/><rect x="5.1" y="5.1" width="10.800" height="9.800" rx="2.2" fill="none" stroke="#fff" stroke-width=".25" opacity=".45"/></g>',
    '<circle cx="1.9" cy="2.25" r=".5" fill="#ff5f57"/><circle cx="3.4" cy="2.25" r=".5" fill="#febc2e"/><circle cx="4.9" cy="2.25" r=".5" fill="#28c840"/>')}
  <path d="${CURSOR}" fill="#140a3c" opacity=".5" transform="translate(.06 .22)" filter="url(#cs)"/>
  <path d="${CURSOR}" fill="#fff" stroke="#1b1740" stroke-width=".9" stroke-linejoin="round" paint-order="stroke"/>
</svg>`;

(async () => {
  const browser = await chromium.launch();
  for (const [name, px, units, shadow] of [['mark', 1024, 16.8, { a: 0.3, y: 0.12, blur: 0.12 }], ['mark-tile', 1280, 21, { a: 0.42, y: 0.42, blur: 0.62 }]]) {
    const page = await browser.newPage({ viewport: { width: px, height: px } });
    await page.setContent(`<style>body { margin: 0; } svg { display: block; }</style>${svg(units, px, shadow)}`);
    await page.screenshot({ path: path.join(__dirname, name + '.png'), omitBackground: true });
  }
  await browser.close();
})();
