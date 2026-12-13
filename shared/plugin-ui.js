// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A bundled plugin's window scripts and styles (its manifest's ui, docs/plugins.md), loaded right after
// shared/ui-plugins.js, on or off (the window's query, host.pageQuery()): what they add shows only while
// the plugin runs, so turning it on or off on the Plugins page shows at once, without a restart:
//   <script src="../shared/plugin-ui.js"></script>
// document.write keeps the order, as shared/modload.js does: they run before the window starts, so
// they can register pages and fill the app's slots (UI.airplayPlaying …). Only from shared/plugins/:
// a plugin added by hand never has window code (its page is data, shared/ui-plugins.js).
// TdPlugin(id) → {state(s): its part of the window's state (ctx.state), call(op, args): its ctx.handle(op),
//   running(s): whether it runs now, places(ids): the sidebar's pages it adds to or takes from (its own page
//   too), which light up when it's turned on or off (shared/ui-plugin-moves.js), on(type, fn): fn(m) for each
//   message of that type its main sends the window (ctx.toWindow)}.
// TdPlugin.places: id → [page ids], filled by places() (a core page can say it for a plugin too).
// TdPlugin.owners: page id → the plugin whose window script made that tab (UI.tab, told by the script running then):
// gone while that plugin is off, so one that only adds to it (Call sound to Calls) doesn't light it up then.
'use strict';

(function () {
  const me = document.currentScript;
  const base = me && me.src ? me.src.replace(/plugin-ui\.js(\?.*)?$/, 'plugins/') : '';
  const places = {};
  const heard = new Map(); // "id type" → [fn]
  let listening = false;
  const listen = () => {
    const api = (window.UI && UI.api) || window.macshare;
    if (listening || !api || !api.onPlugin) return;
    listening = true;
    api.onPlugin((x) => {
      if (!x || !x.m) return;
      for (const fn of heard.get(x.id + ' ' + x.m.t) || []) {
        try { fn(x.m); } catch (e) { console.error(`plugin ${x.id} ${x.m.t}:`, e); }
      }
    });
  };
  window.TdPlugin = (id) => ({
    state: (s) => (s && s.plugins && s.plugins.state && s.plugins.state[id]) || null,
    call: (op, args) => (window.UI && UI.api && UI.api.plugin ? UI.api.plugin({ do: 'call', id, op, args }) : Promise.resolve(null)),
    running: (s) => !!((s && s.plugins && s.plugins.list) || []).some((p) => p.id === id && p.running),
    places: (ids) => { places[id] = [...new Set([...(places[id] || []), ...ids.filter((x) => typeof x === 'string')])]; },
    on: (type, fn) => {
      const k = id + ' ' + type;
      if (!heard.has(k)) heard.set(k, []);
      heard.get(k).push(fn);
      listen();
    },
  });
  window.TdPlugin.places = places;
  const owners = {};
  window.TdPlugin.owners = owners;
  if (window.UI && typeof UI.tab === 'function' && base) {
    const tab = UI.tab;
    UI.tab = function (d, ...rest) {
      const src = (document.currentScript && document.currentScript.src) || '';
      const m = src.startsWith(base) ? /^([a-z][a-z0-9-]*)\//.exec(src.slice(base.length)) : null;
      if (m && d && typeof d.id === 'string') owners[d.id] = m[1];
      return tab.call(this, d, ...rest);
    };
  }
  let pages = [];
  try { pages = JSON.parse(new URLSearchParams(location.search).get('plugins') || '[]'); } catch (_) { pages = []; }
  if (!base || !Array.isArray(pages)) return;
  for (const pg of pages.slice(0, 30)) {
    if (!pg || !/^[a-z][a-z0-9-]{1,39}$/.test(pg.id || '') || !Array.isArray(pg.ui)) continue;
    for (const f of pg.ui.slice(0, 10)) {
      if (typeof f !== 'string' || !/^[\w-]+(\/[\w-]+)*\.(js|css)$/.test(f)) continue;
      const url = base + pg.id + '/' + f;
      if (f.endsWith('.css')) document.write(`<link rel="stylesheet" href="${url}">`);
      else document.write(`<script src="${url}"></` + 'script>');
    }
  }
})();
