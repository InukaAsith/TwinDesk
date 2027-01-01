// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The store's own plugins in TwinDesk without Node.js: each is installed, runs, draws its pages, and says nothing of anything missing.
//   node native/engine/test/app-store.js <twindesk-plugins folder | store> [twindesk-engine] [only these ids, by commas]   Linux; needs Xvfb
// `store`: downloaded from the signed list, as people do.
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), from = process.argv[2] || 'store', exe = process.argv[3] || path.join(ROOT, 'native/engine/out/twindesk-engine'), only = (process.argv[4] || '').split(',').filter(Boolean);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdstore-')), data = path.join(home, 'data');
fs.mkdirSync(data);
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48390 + (process.pid % 200) * 2, udpPort: 48391 + (process.pid % 200) * 2 }, updates: { auto: false }, setup: { done: true, skipped: [] } }));
const MISSING = /is not a function|is not defined|not in this app|Cannot find module|No such built-in|cannot read propert|not allowed|TypeError|ReferenceError|SyntaxError/i;
const near = 90 + (process.pid % 300), D = `:${near}`;
let bad = 0;

(async () => {
  const x = cp.spawn('Xvfb', [D, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(900);
  // The system's own Python first: Neko's window on Linux is GTK's.
  const start = () => { const v = new Win(exe, path.join(ROOT, 'linux'), data, { HOME: home, PATH: '/usr/bin:/bin:' + process.env.PATH, TWINDESK_SHELL_QUIET: '1', DISPLAY: D, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' }); Object.assign(v.answers, { shots: [{ w: 1280, h: 800 }], windows: { list: [], blind: false }, cursor: { x: 5, y: 5 }, idle: 0 }); return v; };
  let w = start(), p;
  const clean = () => { if (w.code === null) w.p.kill("SIGKILL"); if (process.env.SHOW) console.log(w.log); x.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  process.on('unhandledRejection', (e) => { console.log('FAIL', e.message, w.log.slice(-1500)); clean(); process.exit(1); });
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 120000).unref();
  const up = async () => { await w.up(); await w.call('plugins', { do: 'open', known: [], accent: '#0a84ff', icons: {} }); p = await until('the Plugins window', () => [...w.small.values()].find((s) => s.url.includes('plugins-window.html'))); };
  await up();
  let l;
  if (from === 'store') {
    const r = await p.ask('plugins', { do: 'refresh' }), v = (r.view || (await p.ask('plugins', { do: 'get' })).view);
    if (v.storeError) throw new Error(v.storeError);
    l = (v.store || []).map((e) => ({ id: e.id, why: e.why }));
  } else {
    await p.ask('plugins', { do: 'allowManual', on: true });
    l = fs.readdirSync(path.join(from, 'plugins')).map((id) => ({ id }));
  }
  if (!l.length) throw new Error('the store is empty');
  const its = async (id) => (await p.ask('plugins', { do: 'get' })).view.plugins.find((v) => v.id === id);
  const fail = (id, e) => { bad++; console.log(`FAIL ${id}: ${e.message}\n${w.log.split('\n').filter((s) => s.includes(id)).slice(-8).map((s) => '       ' + s).join('\n')}`); };
  const runs = async (id) => { const v = await its(id); if (v.theme) return v; return until('it running', async () => { const v = await its(id); if (v.error) throw new Error(v.error); return v.running && v; }, 15000); };
  const here = [];
  for (const { id, why } of l.filter((e) => !only.length || only.includes(e.id))) {
    try {
      if (why) throw new Error(`the store: not for this computer (${why})`);
      if (from !== 'store') w.answers.dialog = [path.join(from, 'plugins', id, 'twindesk-plugin.json')];
      const r = await p.ask('plugins', { do: from === 'store' ? 'install' : 'manual', id }); if (!r.ok) throw new Error(r.why || JSON.stringify(r).slice(0, 200));
      if (!(await its(id)).on) await p.ask('plugins', { do: 'set', id, on: true });
      await runs(id);
      here.push(id);
    } catch (e) { fail(id, e); }
  }
  // What they add to the window is there after a restart.
  const first = w.log;
  const c0 = await w.quit(); if (c0 !== 0) { bad++; console.log(`FAIL it ended with ${c0}`); }
  w = start();
  await up();
  await Promise.all(here.map(async (id) => {
    try {
      const m = await runs(id), con = JSON.parse(fs.readFileSync(path.join(data, 'plugins', id, 'twindesk-plugin.json'), 'utf8')).contributes || {}, pages = [];
      for (const pg of con.pages || []) {
        const r = await w.call('plugins', pg.html ? { do: 'view', id, what: pg.id, rect: { x: 200, y: 50, width: 700, height: 500 } } : { do: 'surface', id, kind: 'page', what: pg.id });
        if (!r || r.error || r.ok === false) throw new Error(`page ${pg.id}: ${JSON.stringify(r)}`);
        pages.push(pg.id);
      }
      await sleep(4000);
      const v = await its(id); if (v.error || (!v.theme && !v.running)) throw new Error(v.error || 'it ended');
      const said = [first, w.log].join('\n').split('\n').filter((s) => s.includes(`[plugin ${id}]`) && MISSING.test(s));
      if (said.length) throw new Error('it said: ' + said.slice(0, 6).join('\n     '));
      console.log(`ok   ${id} ${m.version}${m.theme ? ', a theme' : ''}${pages.length ? ', pages: ' + pages.join(' ') : ''}`);
    } catch (e) { fail(id, e); }
  }));
  const c = await w.quit(); if (c !== 0) { bad++; console.log(`FAIL it ended with ${c}`); }
  clean(); process.exit(bad ? 1 : 0);
})();
