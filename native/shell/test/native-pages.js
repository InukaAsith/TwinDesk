// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js on Windows: every page of its window with a tablet connected, driven through the web view's own
// debugging port: each opens, none says an error. Then General › Start with Windows, as the registry has it.
// WS_MODULE=<folder of ws> node native/shell/test/native-pages.js <program> [folder for pictures]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const ID = 'a'.repeat(32), TOKEN = 'ab'.repeat(32), PORT = 9347, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 30000) => { for (const end = Date.now() + ms; ; await sleep(100)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const run = () => { const r = cp.spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'], { encoding: 'utf8' }); return r.stdout.split('\n').filter((l) => /TwinDesk 4 Native\.exe/i.test(l)).join(); };

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpages-')), data = path.join(home, 'TwinDesk 4 Native'), now = Date.now();
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47820, udpPort: 47821 }, setup: { done: true, skipped: [] } }));
  const [exe, seen] = process.argv.slice(2);
  const p = cp.spawn(exe, [], { env: { ...process.env, APPDATA: home, TWINDESK_SHELL_QUIET: '1', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT} --remote-allow-origins=*` }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', bad = 0, n = 0;
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  const step = async (what, fn) => { try { const x = await fn(); console.log(`ok   ${what}${x ? ', ' + x : ''}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
  try {
    const ws = await until('a connection', () => new Promise((ok) => { const w = new WebSocket('wss://127.0.0.1:47820', { rejectUnauthorized: false }); w.on('open', () => ok(w)).on('error', () => ok(null)); }), 60000);
    const send = (m) => ws.send(JSON.stringify(m));
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); });
    send({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN, fx: 1 });
    send({ t: 'phone.info', model: 'Tab', maker: 'Stand-in', release: '14', battery: 77, display: { w: 1200, h: 1920, rot: 0, dpi: 240 }, caps: [] });
    send({ t: 'phone.input', on: true, via: 'auto' });
    const at = await until('its page', async () => { try { return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === 'page' && x.url.startsWith('file:')); } catch { return null; } });
    const dev = new WebSocket(at.webSocketDebuggerUrl), waits = new Map(), errors = [];
    await new Promise((ok, no) => dev.on('open', ok).on('error', no));
    dev.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.id) return waits.get(m.id)(m);
      if (m.method === 'Runtime.exceptionThrown') { const x = m.params.exceptionDetails; errors.push((x.exception && x.exception.description || x.text).split('\n').slice(0, 3).join(' ')); }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' ').slice(0, 300));
    });
    const ask = (method, params = {}) => new Promise((ok) => { waits.set(++n, ok); dev.send(JSON.stringify({ id: n, method, params })); });
    const js = async (expression) => { const r = (await ask('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception.description); return r.result.value; };
    await ask('Runtime.enable');
    await until('the tablet on it', () => js("window.macshare?macshare.getState().then((s)=>!!(s.phone&&s.phone.connected)):false"));
    await sleep(1500);
    const pages = await js("[...document.querySelectorAll('.nav-item[aria-controls]')].filter((b)=>b.offsetParent).map((b)=>b.getAttribute('aria-controls').slice(5))");
    if (!pages.length) throw new Error('no pages: ' + await js("document.body.outerHTML.slice(0,600)"));
    if (seen) fs.mkdirSync(seen, { recursive: true });
    for (const id of pages) await step(`the page ${id}`, async () => {
      const had = errors.length;
      await js(`UI.go(${JSON.stringify(id)})`);
      await sleep(700);
      if (seen) fs.writeFileSync(path.join(seen, `${id}.png`), Buffer.from((await ask('Page.captureScreenshot')).result.data, 'base64'));
      if (errors.length > had) throw new Error(errors.slice(had).join(' | '));
    });
    await step('Start with Windows', async () => {
      const state = () => js('macshare.getState().then((s)=>s.startup)');
      if (run() || await state()) throw new Error('it’s on already');
      await js('macshare.setStartup(true)');
      await until('on', async () => (await state()) && run(), 5000);
      const line = run().trim();
      if (!/"--hidden"|--hidden/.test(line)) throw new Error(line);
      await js('macshare.setStartup(false)');
      await until('off', async () => !(await state()) && !run(), 5000);
    });
    if (errors.length) bad++, console.log('FAIL errors:\n' + errors.join('\n'));
  } catch (e) { bad++; console.log('FAIL', e.message); }
  const missing = log.split('\n').filter((l) => /not without Node\.js yet/.test(l)).map((l) => l.split(': ').pop().trim());
  if (missing.length) console.log('not here yet, asked for by a page: ' + missing.join(', '));
  if (bad) console.log(log.split('\n').slice(-30).join('\n'));
  cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]);
  await sleep(500);
  process.exit(bad ? 1 : 0);
})();
