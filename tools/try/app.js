// Temporary (try-mac.yml): starts the app, opens every tab, says what went wrong.
const { app } = require('electron');
const t0 = Date.now() - process.uptime() * 1000, at = () => Math.round(Date.now() - t0);
const say = (...a) => console.log('RESULT', ...a);
process.on('unhandledRejection', (e) => say('main rejection:', e && e.message));
process.on('uncaughtException', (e) => say('main error:', e && e.stack && e.stack.slice(0, 400)));
setTimeout(() => { say('gave up'); app.exit(1); }, 50000);
let shown = 0;
app.on('browser-window-created', (_e, w) => {
  w.on('show', () => { shown ||= at(); });
  w.webContents.on('preload-error', (_x, _p, e) => say('preload error:', e.message));
  w.webContents.on('console-message', (e) => { if (e.level === 'error') say('page error:', e.message.slice(0, 200)); });
  w.webContents.once('dom-ready', () => { w.dom = at(); });
  w.webContents.once('did-finish-load', () => setTimeout(async () => {
    if (!/control\.html/.test(w.webContents.getURL())) return;
    const r = await w.webContents.executeJavaScript(`(async () => { const errs = [], n = [], tabs = [...document.querySelectorAll('#nav [role=tab], #nav li, #nav button')];
      for (const t of tabs) { try { t.click(); } catch (e) { errs.push(e.message); } await new Promise((r) => setTimeout(r, 90)); n.push(document.querySelector('#pages').innerText.length); }
      return JSON.stringify({ page: location.pathname.split('/').slice(-3).join('/'), parts: Object.keys(UI).length, tabs: tabs.length, empty: n.filter((x) => !x).length, errs, loading: !!document.querySelector('#boot'), scripts: document.scripts.length }); })()`);
    say('window', shown, 'ms, page', w.dom, 'ms', r); app.exit(0);
  }, 1500));
});
