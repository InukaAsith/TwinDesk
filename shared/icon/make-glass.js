// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Draws the pages' glass icons (shared/ui-icons.js) into shared/gi/*.png, once, so that TwinDesk draws none itself: each
// SVG with its blur costs memory and time in every window. One for each line of glass-keys.json (sign|colour|colour; light|… for light mode's).
// Run after changing a drawing or a colour: <electron> shared/icon/make-glass.js
'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SHARED = path.join(__dirname, '..');
const OUT = path.join(SHARED, 'gi');
const SIZE = 96; // the largest is 48 points, on a 2x display

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<canvas></canvas>');
  await win.webContents.executeJavaScript(fs.readFileSync(path.join(SHARED, 'ui-icons.js'), 'utf8') + ';1');
  const keys = JSON.parse(fs.readFileSync(path.join(__dirname, 'glass-keys.json'), 'utf8'));
  // Four times as large, then halved twice: smooth edges. The outermost line has to be empty (or it shows as a frame).
  const made = await win.webContents.executeJavaScript(`(async () => {
    const out = [];
    for (const key of ${JSON.stringify(keys)}) {
      const [name, svg] = UI.giDraw(key);
      const img = new Image();
      await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = svg.slice(5, -2).replace('width%3D%2796%27%20height%3D%2796%27', 'width%3D%27${SIZE * 4}%27%20height%3D%27${SIZE * 4}%27'); });
      let from = img, c;
      for (const n of [${SIZE * 4}, ${SIZE * 2}, ${SIZE}]) {
        c = document.createElement('canvas');
        c.width = c.height = n;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.imageSmoothingQuality = 'high';
        g.drawImage(from, 0, 0, n, n);
        if (n === ${SIZE * 4}) for (const r of [[0, 0, n, 4], [0, n - 4, n, 4], [0, 0, 4, n], [n - 4, 0, 4, n]]) g.clearRect(...r);
        from = c;
      }
      out.push([name, c.toDataURL('image/png').split(',')[1]]);
    }
    return out;
  })()`);
  fs.mkdirSync(OUT, { recursive: true });
  const names = made.map(([n]) => n + '.png');
  for (const f of fs.readdirSync(OUT)) if (/^[a-z0-9]+\.png$/.test(f) && !names.includes(f)) fs.unlinkSync(path.join(OUT, f));
  for (const [n, data] of made) fs.writeFileSync(path.join(OUT, n + '.png'), Buffer.from(data, 'base64'));
  const js = path.join(SHARED, 'ui-icons.js');
  fs.writeFileSync(js, fs.readFileSync(js, 'utf8').replace(/const READY = new Set\('[^']*'/, `const READY = new Set('${made.map(([n]) => n).sort().join(' ')}'`));
  console.log(`make-glass: ${made.length} icons`);
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
