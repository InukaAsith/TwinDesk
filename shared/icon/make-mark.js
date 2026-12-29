// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's mark on nothing, larger, from the start screen's drawing (shared/boot.css, #boot .boot-mark: 16 x 16 units).
//   mark.png       that drawing as it is, 16.8 units across: the 16 and a little room for its shadow (the apps, the taskbar)
//   mark-tile.png  the same proportions in glass, 21 units across, for a box (the Dock, Start, phones): the violet window seen
//                  softened through the blue one, both through the pointer (its shadow, close to it, is its edge), a glow inside each edge, a rim bright at two corners
// make-icon.py makes every icon from the two. Run after changing the drawing: node shared/icon/make-mark.js (needs Playwright's
// Chromium), then make-icon.py.
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const CURSOR = 'M5.5 3.6V11.37L7.42 9.59 8.68 12.48 10.01 11.89 8.79 9.08H11.27z';
const POINTER = 'M5.90 3.52 5.80 3.46 5.68 3.42 5.56 3.42 5.45 3.45 5.35 3.51 5.26 3.59 5.20 3.70 5.17 3.77 5.16 3.83 5.16 11.09 5.17 11.17 5.19 11.26 5.23 11.33 5.28 11.41 5.34 11.46 5.45 11.52 5.54 11.55 5.62 11.55 5.71 11.54 5.79 11.52 5.88 11.48 5.94 11.43 7.04 10.41 7.12 10.37 7.16 10.35 7.25 10.34 7.34 10.36 7.38 10.37 7.46 10.42 7.49 10.44 7.54 10.51 8.27 12.16 8.31 12.24 8.36 12.33 8.42 12.40 8.49 12.48 8.57 12.56 8.64 12.60 8.73 12.65 8.84 12.70 8.93 12.73 9.01 12.75 9.13 12.77 9.21 12.77 9.31 12.76 9.43 12.74 9.51 12.72 9.60 12.69 9.70 12.64 9.79 12.58 9.87 12.52 9.94 12.45 9.99 12.39 10.06 12.29 10.11 12.21 10.15 12.13 10.18 12.02 10.21 11.92 10.22 11.84 10.22 11.72 10.21 11.62 10.19 11.52 10.17 11.43 10.14 11.35 9.49 9.87 9.48 9.82 9.48 9.73 9.51 9.64 9.55 9.56 9.62 9.49 9.70 9.45 9.78 9.42 10.96 9.42 11.08 9.41 11.16 9.38 11.24 9.33 11.31 9.27 11.36 9.20 11.39 9.14 11.42 9.06 11.43 8.96 11.42 8.88 11.39 8.79 11.36 8.71 11.28 8.62z'; // it for the glass one: a third of a unit larger, its corners and the tail's end round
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
    <clipPath id="pc"><path d="${POINTER}"/></clipPath>
    <linearGradient id="pf" x2=".7" y2="1"><stop stop-color="#fff" stop-opacity=".92"/><stop offset="1" stop-color="#fff" stop-opacity=".5"/></linearGradient>
    <filter id="edge" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".085"/></filter>
    <filter id="cs" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".28"/></filter>
  </defs>
  <g id="windows">
  ${pane('b', 5, 5, 11, 10, ['#ad7dff', '#9d4bfa'], 0.24, shadow, '', `<g stroke="#fff" stroke-width=".3" fill="none"><path d="M11.7 6.25h.8M14.3 5.85l.8.8M15.1 5.85l-.8.8"/><path d="M13 5.87h.76v.76H13z"/></g>`)}
  ${pane('a', 0, 1, 11, 9, ['#55bdff', '#2b7dff'], 0.29, shadow,
    '<g filter="url(#soft)"><rect x="5" y="5" width="11" height="10" rx="2.3" fill="#8a6bff" opacity=".62"/><rect x="5.1" y="5.1" width="10.800" height="9.800" rx="2.2" fill="none" stroke="#fff" stroke-width=".25" opacity=".45"/></g>',
    '<circle cx="1.9" cy="2.25" r=".5" fill="#ff5f57"/><circle cx="3.4" cy="2.25" r=".5" fill="#febc2e"/><circle cx="4.9" cy="2.25" r=".5" fill="#28c840"/>')}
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

(async () => {
  const browser = await chromium.launch();
  const shot = async (name, px, html) => {
    const page = await browser.newPage({ viewport: { width: px, height: px } });
    await page.setContent(html);
    await page.screenshot({ path: path.join(__dirname, name), omitBackground: true });
  };
  const u = 1024 / 16.8;
  const css = fs.readFileSync(path.join(__dirname, '..', 'boot.css'), 'utf8').replace(/drop-shadow\([^)]*\)\)/, `drop-shadow(0 ${0.1 * u}px ${0.12 * u}px rgba(16, 12, 48, 0.3))`); // one that ends within the picture
  await shot('mark.png', 1024, `<style>${css} #boot#boot { display: block; background: none; } #boot .boot-mark.boot-mark { --u: ${u}px; position: absolute; left: ${0.4 * u}px; top: ${0.4 * u}px; }</style>
    <div id="boot"><span class="boot-mark"><i class="boot-back"></i><i class="boot-front"></i><i class="boot-cursor"></i></span></div>`);
  await shot('mark-tile.png', 1280, `<style>body { margin: 0; } svg { display: block; }</style>${svg(21, 1280, { a: 0.42, y: 0.42, blur: 0.62 })}`);
  await browser.close();
})();
