// Temporary (try-win.yml): an installed TwinDesk started as a person does, every tab opened, over its debugging port.
//   node pkg.js <TwinDesk executable> <one|multi> <screenshot.jpg> [more arguments]
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const [exe, mode, shot, ...more] = process.argv.slice(2);
const say = (...a) => console.log('RESULT', mode, ...a), wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-try-')), port = 9300 + Math.floor(Math.random() * 90);
  const at = process.platform === 'darwin' ? path.join(os.homedir(), 'Library/Application Support/MacShare') : dir; fs.mkdirSync(at, { recursive: true });
  if (mode === 'multi') fs.writeFileSync(path.join(at, 'multi.json'), '{"on":true}');
  for (const run of [1, 2]) {
    const t0 = Date.now(); let out = '';
    const p = spawn(exe, [`--user-data-dir=${dir}`, `--remote-debugging-port=${port + run}`, ...more], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    let page = null, seen = [];
    while (!page && Date.now() - t0 < 60000 && p.exitCode === null) {
      try { seen = await (await fetch(`http://127.0.0.1:${port + run}/json`)).json(); page = seen.find((x) => /(app|control)\.html/.test(x.url)); } catch { /* not yet */ }
      if (!page) await wait(40);
    }
    if (!page) { say(run, 'NO WINDOW, exit', p.exitCode, JSON.stringify(seen.map((x) => x.url)), out.slice(-900)); p.kill(); process.exitCode = 1; continue; }
    const at = Date.now() - t0, ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
    let id = 0; const asks = new Map(), errs = [];
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) asks.get(m.id)?.(m.result || m.error); else if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 250)); else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errs.push(m.params.entry.text.slice(0, 200)); };
    const ask = (method, params = {}) => new Promise((r) => { asks.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    await ask('Runtime.enable'); await ask('Log.enable'); await wait(4000);
    const r = await ask('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => { const n = [], tabs = [...document.querySelectorAll('#nav [role=tab], #nav li, #nav button')], bad = [];
      for (const t of tabs) { try { t.click(); } catch (e) { bad.push(e.message); } await new Promise((r) => setTimeout(r, 90)); n.push((document.querySelector('#pages') || document.body).innerText.length); }
      tabs[0] && tabs[0].click(); return { page: location.pathname.split('/').slice(-3).join('/'), tabs: tabs.length, empty: n.filter((x) => !x).length, bad, loading: !!document.querySelector('#boot'), scripts: document.scripts.length }; })()` });
    await wait(500);
    const s = await ask('Page.captureScreenshot', { format: 'jpeg', quality: 40 }); if (s && s.data) fs.writeFileSync(shot, Buffer.from(s.data, 'base64'));
    say(run, `page there after ${at} ms`, JSON.stringify(r.result?.value || r), 'errors:', JSON.stringify(errs));
    const bad = out.split('\n').filter((l) => /Error|Unhandled|Cannot find module/.test(l) && !/dbus|gpu|vaapi|gl_|viz|ERROR:/i.test(l)).slice(0, 6); if (bad.length) say(run, 'said', bad.join(' | ').slice(0, 600));
    await Promise.race([ask('Browser.close'), wait(2500)]); await wait(1500); if (p.exitCode === null) p.kill('SIGKILL'); await wait(1000);
  }
  process.exit();
})();
