// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Makes the plugin guide's PDF from docs/plugin-guide.html with Electron's printer, into docs/ and the skills
// folder the Plugins page hands out (shared/plugin-skills). Run after changing the guide:
//   linux/node_modules/electron/dist/electron tools/plugin-guide-pdf.js
'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = [path.join(ROOT, 'docs', 'plugin-guide.pdf'), path.join(ROOT, 'shared', 'plugin-skills', 'TwinDesk-plugin-guide.pdf')];

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true } });
  await win.loadFile(path.join(ROOT, 'docs', 'plugin-guide.html'));
  const pdf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true,
    displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: '<div style="font:8px Arial;color:#888;width:100%;text-align:center">Creating a TwinDesk plugin · <span class="pageNumber"></span> / <span class="totalPages"></span></div>' });
  for (const f of OUT) fs.writeFileSync(f, pdf);
  console.log('plugin guide: ' + pdf.length + ' bytes → ' + OUT.map((f) => path.relative(ROOT, f)).join(', '));
  app.quit();
});
