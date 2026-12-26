// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Dev check for the Linux helper's "type" (keys.c): what's typed into a text box is what was sent, in one
// go and a letter at a time, with letters the layout has and hasn't, and after several starts of the helper
// (its spare keys are empty again when it ends). Needs an X display nobody types on, with a window manager:
// `DISPLAY=:3 linux/node_modules/.bin/electron --ozone-platform=x11 linux-helper/dev/type-test.js`.
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const BIN = process.env.HELPER || path.join(__dirname, '..', 'bin', 'macshare-linuxhelper');
const env = { ...process.env, MACSHARE_HELPER_BACKEND: 'x11' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LINES = ['The quick brown fox jumps over the lazy dog 0123456789.', 'Zażółć gęślą jaźń, señor! Привет мир €5', 'wwwaaabbbccc HELLO {[(<>)]} "q" 😀'];
let fails = 0;

const start = async () => { const h = spawn(BIN, [], { env, stdio: ['pipe', 'ignore', 'inherit'] }); await sleep(300); return h; };
const type = (h, text) => h.stdin.write(JSON.stringify({ cmd: 'type', text }) + '\n');
const stop = (h) => new Promise((r) => { h.on('exit', r); h.stdin.end(); });

app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 600, height: 400 });
  await w.loadURL('data:text/html,<textarea id=a autofocus></textarea>');
  w.focus();
  await sleep(1000);
  const js = (code) => w.webContents.executeJavaScript(code);
  const check = async (what, want) => {
    let got = '';
    for (let i = 0; i < 40 && got !== want; i++) { await sleep(50); got = await js('a.value'); }
    if (got !== want) fails++;
    console.log(`${got === want ? 'ok  ' : 'FAIL'} ${what}${got === want ? '' : `: got ${JSON.stringify(got.slice(0, 160))}`}`);
    await js('a.value = ""; a.focus()');
  };
  for (let n = 1; n <= 4; n++) { // each start with other letters: more than the keyboard has spare keys
    const h = await start();
    const t = ['Zażółć gęślą', 'Привет, мир', 'ñöüß éàâ', '日本語'][n - 1];
    type(h, t);
    await check(`start ${n}`, t);
    await stop(h);
  }
  const h = await start();
  for (const l of LINES) type(h, l);
  await check('whole lines at once', LINES.join(''));
  for (const c of LINES.join('')) { type(h, c); await sleep(12); }
  await check('a letter at a time', LINES.join(''));
  await stop(h);
  console.log(fails ? `${fails} failed` : 'all ok');
  app.exit(fails ? 1 : 0);
});
