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
    say('window', shown, 'ms, page', w.dom, 'ms', r);
    // The sidebar (#924): a short window, scrolled to its end; the logo stays under the window's buttons, the pages scroll.
    w.setMinimumSize(300, 300); w.setSize(w.getSize()[0], 430); await new Promise((r) => setTimeout(r, 500));
    say('sidebar', await w.webContents.executeJavaScript(`(async () => { const q = (s) => document.querySelector(s), sc = q('#side-scroll'), id = () => Math.round(q('.identity').getBoundingClientRect().top), a = id();
      sc.scrollTop = 9999; await new Promise((r) => setTimeout(r, 300)); const l = [...document.querySelectorAll('#nav [role=tab]')].pop().getBoundingClientRect(), b = sc.getBoundingClientRect();
      return JSON.stringify({ logoTop: a, after: id(), scrolled: Math.round(sc.scrollTop), scrollTop: Math.round(b.top), lastVisible: l.bottom <= b.bottom + 1, bodyScroll: document.documentElement.scrollTop + q('#sidebar').scrollTop }); })()`));
    require('fs').mkdirSync('shots', { recursive: true }); const shot = async (n) => require('fs').writeFileSync('shots/' + n + '.png', (await w.webContents.capturePage()).toPNG());
    const m = /mesh/.test(w.webContents.getURL()) ? 'multi' : 'one'; await shot(m + '-short-end'); await w.webContents.executeJavaScript("document.querySelector('#side-scroll').scrollTop = 0"); await shot(m + '-short-top');
    w.setSize(1000, 800); await new Promise((r) => setTimeout(r, 500)); await shot(m + '-tall');
    app.exit(0);
  }, 1500));
});
