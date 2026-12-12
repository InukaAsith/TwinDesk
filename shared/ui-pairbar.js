// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Whether a page works with the device being managed (docs/plugins-proposal.md, devices and plugins, step 3): one line
// under the page's title, drawn by the app, not by each plugin, from the plugin host's pair statuses
// (state.plugins.pairs: shared/plugin-host.js pairsView, shared/plugin-pairs.js), and a mark in the sidebar on the
// features that don't work with it.
//   - A page about the selected device (its Receive screen, its Apps …): "Works with Ryzen9", or what's wrong there
//     ("Off on Ryzen9") with the fix: Turn on here, Ask Ryzen9 to turn it on (perm.ask plugin.on, Multi-device), or
//     what to do there (update it, wake it, open TwinDesk on the phone).
//   - A page for every device (Clipboard, Notifications …: shared/sidebar-model.js GLOBAL; a plugin's own page): "Works
//     with the Mac and the AMX", and each device it doesn't, with its fix.
//   - Pages of no plugin that needs another device: nothing.
// Each window calls PairBar.render(s) with every state; a page opened in between is drawn from the last state.
'use strict';

(function () {
  const t = (text, vars) => (window.I18n ? window.I18n.t(text, vars) : String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)));
  const GLOBAL = (window.SidebarModel && window.SidebarModel.GLOBAL) || ['connection', 'general', 'about', 'activity', 'clipboard', 'notifications', 'setup', 'debug'];
  const isPhone = (os) => os === 'android' || os === 'ios';
  let last = null;
  const asked = new Set(); // "device plugin": asked already (this window), the button says so
  const noWake = new Set(); // devices Wake couldn't wake (they never said how): the line says so
  const running = (s, id) => ((s.plugins && s.plugins.list) || []).some((p) => p.id === id && p.running);
  // Debug on that device (Multi-device: Debug's page, while its plugin runs).
  const debugOn = (s, id) => (running(s, 'debug') && window.UI && UI.go ? () => { UI.go('debug'); setTimeout(() => { if (UI.debugPick) UI.debugPick(id); }, 0); } : null);

  function openPage() {
    const a = document.querySelector('#nav .nav-item.active, #nav [aria-selected="true"]');
    const c = a && a.getAttribute('aria-controls');
    return c ? c.replace(/^page-/, '') : '';
  }

  // The plugins a page belongs to: its own page (plugin-<id>), its manifest's places, its window script's places.
  function pluginsOf(s, page) {
    const list = (s.plugins && s.plugins.list) || [];
    const wp = (window.TdPlugin && window.TdPlugin.places) || {};
    return list.filter((p) => 'plugin-' + p.id === page || (p.places || []).includes(page) || (wp[p.id] || []).includes(page));
  }

  function selectedId(s, devs) {
    const sel = (s.peers || []).find((p) => p.selected);
    if (sel) return sel.id;
    const phone = !!(window.UI && UI.isPhone && UI.isPhone(s));
    const on = devs.filter((d) => d.online);
    const d = on.find((x) => isPhone(x.os) === phone) || on[0];
    return d ? d.id : '';
  }

  // What's wrong with it there, in words, and the fix: {text, act?: {label, run}} (null when it works).
  function problem(s, st, d, p) {
    const name = d.name || t('the other device');
    // The plugin it needs there: itself, or another ('with': Share screen needs Receive screen).
    const otherId = p.pair && p.pair.mode === 'with' ? p.pair.with : p.id;
    const need = otherId !== p.id ? ((s.plugins.list || []).find((x) => x.id === otherId) || {}).name || otherId : '';
    if (st.here === 'off') return { text: t('{plugin} is off on this computer', { plugin: p.name }), act: { label: t('Turn on'), run: () => UI.api.plugin({ do: 'set', id: p.id, on: true }) } };
    if (st.here !== 'on') return { text: t('{plugin} doesn’t run on this computer', { plugin: p.name }) };
    const what = need || p.name;
    switch (st.there) {
      case 'off': {
        const key = d.id + ' ' + otherId;
        const ask = UI.api && UI.api.permAct
          ? { label: asked.has(key) ? t('Asked') : t('Ask {device} to turn it on', { device: name }), done: asked.has(key), run: () => { asked.add(key); render(last); return UI.api.permAct({ request: { to: d.id, what: 'plugin.on', args: { plugin: otherId }, why: t('To use {plugin} with {device}', { plugin: what, device: (s.macName || s.pcName || s.name || t('this computer')) }) } }); } }
          : null;
        return { text: t('{plugin} is off on {device}', { plugin: what, device: name }), act: ask };
      }
      case 'missing': {
        const go = debugOn(s, d.id);
        return { text: t('{device} doesn’t have {plugin}: update TwinDesk there', { device: name, plugin: what }), act: go ? { label: t('Update it from Debug'), run: go } : null };
      }
      case 'error': {
        const go = debugOn(s, d.id);
        return { text: t('{plugin} failed to start on {device}', { plugin: what, device: name }), act: go ? { label: t('Show its log'), run: go } : null };
      }
      case 'offline': {
        if (isPhone(d.os)) {
          // Nearby (its Bluetooth beacon is heard) but not connected: connect it here; else only its app can.
          const near = ((s.phone && s.phone.nearby) || []).some((x) => x.id === d.id);
          const act = near && UI.api && UI.api.connectPhone ? { label: t('Connect'), run: () => UI.api.connectPhone(d.id) } : null;
          return { text: t('{device} isn’t connected: open TwinDesk on it', { device: name }), act };
        }
        // A computer: Wake (the Power plugin's Wake-on-LAN), unless it never said how.
        if (noWake.has(d.id)) return { text: t('{device} isn’t connected, and never said how to wake it', { device: name }) };
        const act = running(s, 'power') && window.TdPlugin ? { label: t('Wake {device}', { device: name }), run: () => window.TdPlugin('power').call('wake', { id: d.id }).then((r) => { if (r && r.value === false) { noWake.add(d.id); render(last); } }) } : null; // its handler's {ok, value}
        return { text: t('{device} isn’t connected', { device: name }), act };
      }
      default: return null;
    }
  }

  function line(text, cls, act) {
    const row = document.createElement('div');
    row.className = 'pair-line ' + cls;
    const span = document.createElement('span');
    span.textContent = text;
    row.append(span);
    if (act) {
      const go = () => { b.disabled = true; Promise.resolve(act.run()).catch(() => {}).then(() => { if (!act.done) b.disabled = false; }); };
      const b = window.UI && UI.button ? UI.button(act.label, go, 'small') : Object.assign(document.createElement('button'), { textContent: act.label, onclick: go });
      b.disabled = !!act.done;
      row.append(b);
    }
    return row;
  }

  function headOf(page) {
    const sec = document.getElementById('page-' + page);
    if (!sec) return null;
    let h = sec.querySelector(':scope > .pair-head');
    if (!h) {
      h = document.createElement('div');
      h.className = 'pair-head';
      h.setAttribute('role', 'status');
      const top = sec.querySelector(':scope > .page-head');
      if (top) top.after(h); else sec.prepend(h);
    }
    return h;
  }

  function render(s) {
    if (!s) return;
    last = s;
    const pairs = (s.plugins && s.plugins.pairs && s.plugins.pairs.devices) || [];
    const page = openPage();
    const selId = selectedId(s, pairs);
    const sel = pairs.find((d) => d.id === selId) || null;
    const plugins = pluginsOf(s, page);
    const head = page ? headOf(page) : null;
    if (head) {
      const rows = [];
      const global = GLOBAL.includes(page) || /^plugin-/.test(page); // a plugin's own page is about it on every device
      for (const p of plugins) {
        if (global) {
          const devs = pairs.filter((d) => d.online && d.plugins[p.id]);
          if (!devs.length) continue;
          const good = devs.filter((d) => d.plugins[p.id].ok).map((d) => d.name);
          if (good.length) rows.push(line(good.length === devs.length && devs.length > 1 ? t('{plugin} works with every device', { plugin: p.name }) : t('{plugin} works with {devices}', { plugin: p.name, devices: good.join(', ') }), 'ok'));
          for (const d of devs) {
            const pr = !d.plugins[p.id].ok && problem(s, d.plugins[p.id], d, p);
            if (pr) rows.push(line(pr.text, 'warn', pr.act));
          }
        } else if (sel && sel.plugins[p.id]) {
          const st = sel.plugins[p.id];
          const pr = !st.ok && problem(s, st, sel, p);
          rows.push(pr ? line(pr.text, 'warn', pr.act) : line(t('{plugin} works with {device}', { plugin: p.name, device: sel.name }), 'ok'));
        }
      }
      head.replaceChildren(...rows);
      head.hidden = !rows.length;
    }
    // The sidebar: a mark on each feature that doesn't work with the selected device.
    for (const b of document.querySelectorAll('#nav .nav-item')) {
      const id = (b.getAttribute('aria-controls') || '').replace(/^page-/, '');
      const bad = sel ? pluginsOf(s, id).filter((p) => sel.plugins[p.id] && !sel.plugins[p.id].ok && sel.plugins[p.id].there !== 'offline') : [];
      b.classList.toggle('pair-warn', bad.length > 0);
      if (bad.length) b.dataset.pairWarn = bad.map((p) => p.name).join(', ');
      else delete b.dataset.pairWarn;
    }
  }

  // A page opened between two states: drawn from the last one.
  const watch = () => {
    const nav = document.getElementById('nav');
    if (nav) new MutationObserver(() => render(last)).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected'] });
  };
  if (document.getElementById('nav')) watch();
  else document.addEventListener('DOMContentLoaded', watch);
  window.PairBar = { render };
})();
