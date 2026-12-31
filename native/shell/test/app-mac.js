// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's Mac app under the native window, whole, with a stand-in tablet paired to it: it starts, its window draws,
// a device connects, a switch in the page is saved, it quits. SHOTS=<folder>: pictures of the screen.
//   WS_MODULE=<folder of ws> node native/shell/test/app-mac.js
'use strict';
const assert = require('assert'), cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '../../..'), WebSocket = require(process.env.WS_MODULE || 'ws');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appmac-')), TOKEN = 'ab'.repeat(32), ID = 'a'.repeat(32);
fs.writeFileSync(path.join(dir, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }]));
fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ app: { tcpPort: 47910, udpPort: 47911 } }));
const app = cp.spawn(path.join(ROOT, 'native/shell/out/twindesk-shell'), ['--app=' + path.join(ROOT, 'mac')], { env: { ...process.env, MACSHARE_PROFILE: dir, TWINDESK_NODE: process.execPath, NODE_OPTIONS: '--require ' + path.join(__dirname, 'app-drive.js') } });
let log = '', code = null;
for (const o of [app.stdout, app.stderr]) o.on('data', (d) => { log += d; });
app.on('exit', (c, s) => { code = s || c; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const end = (c, why = '') => { app.kill('SIGKILL'); if (c) console.log('FAIL', why, '\n---- log\n' + log.split('\n').slice(-80).join('\n')); process.exit(c); };
setTimeout(() => end(2, 'took too long'), 90000);
const until = async (fn, what, ms = 20000) => { for (const stop = Date.now() + ms; Date.now() < stop; await sleep(100)) { if (code !== null) throw new Error(`it ended (${code}) before: ${what}`); const v = await fn(); if (v) return v; } throw new Error('never: ' + what); };
const js = (code2) => new Promise((ok) => {
  const s = net.connect(47999, '127.0.0.1');
  let b = '';
  s.on('error', () => ok(null));
  s.on('data', (d) => { b += d; if (b.includes('\n')) { s.end(); const m = JSON.parse(b); if (m.e) console.log('    page:', m.e.slice(0, 200)); ok(m.e ? null : m.r); } });
  s.on('connect', () => s.write(JSON.stringify({ js: code2 }) + '\n'));
});
const shot = (n) => { if (process.env.SHOTS) cp.spawnSync('screencapture', ['-x', path.join(process.env.SHOTS, n + '.png')]); };
(async () => {
  await until(() => js('document.readyState === "complete" && !!window.macshare && document.querySelectorAll("button").length > 3'), 'its window');
  await sleep(2500);
  shot('app');
  console.log('ok   its window draws');
  const ws = await until(() => new Promise((ok) => { const w = new WebSocket('wss://127.0.0.1:47910', { rejectUnauthorized: false }); w.on('open', () => ok(w)); w.on('error', () => ok(null)); }), 'it listens');
  const got = [];
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', ts: m.ts })); else got.push(m); });
  ws.send(JSON.stringify({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN }));
  await until(() => got.find((m) => m.t === 'welcome'), 'welcome');
  console.log('ok   a device connects');
  const name = await until(async () => { const s = await js('macshare.getState().then((s) => JSON.stringify([s.macName, s.version]))'); return s && JSON.parse(s)[1] && s; }, 'its state');
  console.log('ok   the page has its state', name);
  await until(() => js('document.body.innerText.includes("Tab")'), 'the device in the page');
  await sleep(500);
  shot('connected');
  const bad = log.split('\n').filter((l) => /not in the native shell yet|is not a function|\[main\] .*Error|TypeError|ReferenceError/.test(l));
  assert.deepStrictEqual(bad, [], 'errors in its log');
  app.kill('SIGTERM');
  for (let i = 0; i < 100 && code === null; i++) await sleep(100);
  assert.strictEqual(code, 0, 'it quits');
  console.log('ok   it quits');
  if (process.env.SHOW) console.log(log);
  process.exit(0);
})().catch((e) => { shot('failed'); end(1, e.stack); });
