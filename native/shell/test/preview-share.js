// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The packed Windows preview, whole, and a stand-in tablet paired to it: it asks for the screen and gets it through TdStream
// when it has that, through WebRTC when it hasn't, with one device and with Multi-device. tdscreen's viewer shows the picture.
// And the same from TwinDesk without Node.js (native/engine/app.cpp).
// WS_MODULE=<folder of ws> node native/shell/test/preview-share.js <the preview's folder> <tdscreen.exe>
// NATIVE='["program","argument",…]': only that one, started so (Linux, under xvfb-run).
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const [folder, tdscreen] = process.argv.slice(2).map((p) => path.resolve(p));
let PORT = 47810;
const ID = 'a'.repeat(32), TOKEN = 'ab'.repeat(32);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const open = () => new Promise((ok) => { const s = net.connect(PORT, '127.0.0.1', () => { s.destroy(); ok(true); }).on('error', () => ok(false)); });
const until = async (what, fn, ms = 40000) => { for (const end = Date.now() + ms; ; await sleep(50)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const lines = (p, fn) => require('readline').createInterface({ input: p.stdout }).on('line', (l) => { try { fn(JSON.parse(l)); } catch { /* not ours */ } });

async function share(tds) {
  const began = Date.now(), heard = [], seen = [];
  const ws = await until('a connection', () => new Promise((ok) => {
    const w = new WebSocket(`wss://127.0.0.1:${PORT}`, { rejectUnauthorized: false });
    w.on('open', () => ok(w)).on('error', () => ok(null));
  }));
  const send = (m) => ws.send(JSON.stringify(m));
  const view = cp.spawn(tdscreen, ['view'], { stdio: ['pipe', 'pipe', 'inherit'] }), tell = (m) => view.stdin.write(JSON.stringify(m) + '\n');
  try {
    lines(view, (m) => {
      seen.push(m);
      if (m.say === 'ready') send({ t: 'tds.answer', session: m.session, port: m.port });
      if (m.t === 'rtc.answer' || m.t === 'rtc.ice') send(m);
    });
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      heard.push(m);
      if (m.t === 'ping') send({ t: 'pong', ts: m.ts });
      if (m.t === 'tds.offer') tell({ op: 'join', session: m.session, key: m.key, ip: '127.0.0.1', port: m.port });
      if (m.t === 'rtc.offer' || m.t === 'rtc.ice') tell(m);
    });
    send({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN, fx: 1, ...(tds ? { tds: 1 } : {}) });
    await until('a welcome', () => heard.find((m) => m.t === 'welcome'));
    await until('the viewer’s window', () => seen.find((m) => m.what === 'shown'));
    send({ t: 'screen.policy', accept: true, width: 1280, height: 800 });
    send({ t: 'screen.ctl', share: true, mode: 'mirror' });
    const offer = await until('an offer of the screen', () => heard.find((m) => m.t === 'tds.offer' || m.t === 'rtc.offer'));
    if (offer.t !== (tds ? 'tds.offer' : 'rtc.offer')) throw new Error(`the tablet ${tds ? 'has' : 'hasn’t'} TdStream and was given ${offer.t}`);
    const got = await until('a picture', () => seen.find((m) => m.say === 'showing' || (m.say === 'stats' && m.width && m.fps)));
    console.log(`ok   ${tds ? 'TdStream' : 'WebRTC'}: ${got.width}x${got.height}, ${Date.now() - began} ms after connecting`);
    send({ t: 'screen.ctl', share: false });
    await sleep(500);
  } catch (e) {
    console.log('heard:', heard.map((m) => m.t).join(' '), '\nviewer:', JSON.stringify(seen).slice(0, 1500));
    throw e;
  } finally {
    ws.terminate();
    view.kill();
  }
}

async function app(multi, native) {
  PORT = native ? 47820 : 47810;
  const name = native ? 'TwinDesk 4 Native' : 'TwinDesk 4 Preview', [exe, ...args] = process.env.NATIVE ? JSON.parse(process.env.NATIVE) : [path.join(folder, name + '.exe')];
  const appdata = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpreview-')), data = path.join(appdata, name);
  fs.mkdirSync(data);
  const now = Date.now(), tokenHash = crypto.createHash('sha256').update(TOKEN).digest('hex');
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash, pairedAt: now, lastSeen: now }]));
  if (multi) fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  await until('the port free', async () => !await open());
  const p = cp.spawn(exe, args, { env: { ...process.env, APPDATA: appdata, XDG_CONFIG_HOME: appdata, TWINDESK_SHELL_LOG: '1', TWINDESK_SHELL_QUIET: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  try {
    await until('its port', open, 90000);
    console.log(native ? '-- without Node.js' : multi ? '-- Multi-device' : '-- one device');
    await share(true);
    await share(false);
  } catch (e) {
    console.log(log.split('\n').slice(-60).join('\n'));
    throw e;
  } finally {
    if (process.platform === 'win32') cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]);
    else p.kill('SIGTERM');
  }
}

(async () => {
  if (!process.env.NATIVE) await app(false), await app(true);
  if (process.env.NATIVE || fs.existsSync(path.join(folder, 'TwinDesk 4 Native.exe'))) await app(false, true);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
