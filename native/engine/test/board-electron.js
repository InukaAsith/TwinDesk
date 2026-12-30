// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For board.js, run by Electron: the clipboard as today's app has it, a question a line in, its answer out.
'use strict';

const path = require('path');
const { app, clipboard: electrons, nativeImage } = require('electron');
const clipboard = process.platform === 'linux' ? require(path.join(__dirname, '../../../linux/wlclip.js')).clipboard() : electrons; // as the app chooses it
const { readClipImage, writeClipImage, pngOf, sigOf } = require(path.join(__dirname, '../../../shared/clipimage.js'));
const about = (img) => {
  if (img.isEmpty()) return null;
  const p = pngOf(img);
  return { w: p.w, h: p.h, look: sigOf(img), size: p.png.length, png: p.png.toString('base64') };
};
const made = ({ w, h, noise, alpha }) => { // the same each time
  const b = Buffer.alloc(w * h * 4);
  let r = 1;
  for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) {
    r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff;
    const a = alpha && x < w / 3 ? 0 : 255;
    b[k] = a && (noise ? r >> 16 : (x * 255) / w); b[k + 1] = a && (noise ? r >> 8 : (y * 255) / h); b[k + 2] = a && (noise ? r >> 20 : 255 - (x * 255) / w); b[k + 3] = a;
  }
  return nativeImage.createFromBitmap(b, { width: w, height: h });
};
const ops = {
  text: async () => ({ text: String((await clipboard.readText()) || '') }),
  'x text': async () => ({ text: String((await electrons.readText()) || '') }),
  put: async (m) => { await clipboard.writeText(m.text); return { ok: true }; },
  picture: async () => ({ picture: about(await readClipImage(clipboard, nativeImage)) }),
  made: async (m) => ({ png: made(m).toPNG().toString('base64') }),
  'put picture': async (m) => { const b = Buffer.from(m.png, 'base64'); await writeClipImage(clipboard, nativeImage.createFromBuffer(b), b); return { ok: true }; },
  // Items as other programs mark them; `types`: name → base64.
  copy: async (m) => {
    const { ClipboardItem } = require('electron');
    await clipboard.write([new ClipboardItem(Object.fromEntries(Object.entries(m.types).map(([k, v]) => [k, new Blob([Buffer.from(v, 'base64')], { type: k })])))]);
    return { ok: true };
  },
  concealed: async () => ({ concealed: await require(path.join(__dirname, '../../../shared/eclip.js')).isConcealed(clipboard) }),
  // How far two pictures are apart: the most one colour differs by.
  apart: async (m) => {
    const [a, b] = [m.a, m.b].map((x) => nativeImage.createFromBuffer(Buffer.from(x, 'base64'))), [p, q] = [a.toBitmap(), b.toBitmap()];
    if (p.length !== q.length) return { apart: 256 };
    let most = 0;
    for (let k = 0; k < p.length; k++) most = Math.max(most, Math.abs(p[k] - q[k]));
    return { apart: most };
  },
};
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(() => {
  if (app.dock) app.dock.hide();
  let turn = Promise.resolve();
  const say = process.send ? (m) => process.send(m) : (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const asked = (m) => { turn = turn.then(() => ops[m.op](m)).catch((e) => ({ error: e.message })).then(say); };
  if (process.send) process.on('message', asked).on('disconnect', () => app.exit(0));
  else require('readline').createInterface({ input: process.stdin }).on('line', (l) => asked(JSON.parse(l))).on('close', () => app.exit(0));
  say({ ready: true });
});
