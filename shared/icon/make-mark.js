// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's mark, mark.png: the start screen's own drawing (shared/boot.css, #boot .boot-mark), larger, on nothing.
// 1024 px, 16.8 of its units across: the 16 of the icon and room for the shadow. make-icon.py makes every icon from it.
// Run after changing the drawing: node shared/icon/make-mark.js (needs Playwright's Chromium), then make-icon.py.
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

(async () => {
  const u = 1024 / 16.8;
  const css = fs.readFileSync(path.join(__dirname, '..', 'boot.css'), 'utf8')
    .replace(/drop-shadow\(0 3px 7px/, `drop-shadow(0 ${(3 / 7) * u}px ${u}px`); // its shadow, as large as the rest (a unit is 7 px there)
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await page.setContent(`<style>${css} #boot#boot { display: block; background: none; } #boot .boot-mark.boot-mark { --u: ${u}px; position: absolute; left: ${0.4 * u}px; top: ${0.4 * u}px; }</style>
    <div id="boot"><span class="boot-mark"><i class="boot-back"></i><i class="boot-front"></i><i class="boot-cursor"></i></span></div>`);
  await page.screenshot({ path: path.join(__dirname, 'mark.png'), omitBackground: true });
  await browser.close();
})();
