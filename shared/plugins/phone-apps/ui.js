// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apps page (Mac, PC and Linux): the Phone apps plugin's (manifest ui, ./main.js), the app's page as it was (it was
// in shared/ui-mirror.js). An Android phone's apps, each opened in a window of its own (the app's phoneOpenApp and
// phoneAppMenu, which the Phone page uses too), and Install Apps (.apk files over ADB), the plugin's
// (TdPlugin('phone-apps'): its state {install}, its 'install'). Phone apps in windows need ADB.
'use strict';

(function () {
  if (!window.TdPlugin) return;
  const Apps = window.TdPlugin('phone-apps');
  Apps.places(['papps']);
  const A = (s) => Apps.state(s); // {install}, while the plugin runs
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

  const mac = /Mac/.test(navigator.platform);
  const linux = /Linux/.test(navigator.platform);
  const here = mac ? tr('this Mac') : linux ? tr('this computer') : tr('this PC');
  const isPhone = (s) => !!(s && s.phone && s.phone.connected);

  // Wireless debugging isn't ready: one line, with the way to Connection (as Mirroring's, shared/ui-mirror.js).
  const needAdb = (hint) => {
    const row = UI.row(tr('Wireless debugging isn’t set up'), hint, [UI.button(tr('Set Up'), () => UI.go('connection'), 'small primary')]);
    const card = UI.card('', [row]);
    return { el: card, update(s) { const br = (s.phone || {}).bridge || {}; card.hidden = br.state === 'ready'; row.setHint(br.state === 'connecting' ? tr('Connecting to the phone’s wireless debugging…') : hint); } };
  };

  UI.tab({
    id: 'papps',
    order: 7.5,
    title: tr('Apps'),
    heading: tr('Phone apps'),
    icon: 'apps',
    color: 'linear-gradient(#5ac8fa, #007aff)',
    desc: tr('Open any phone app in its own window.'),
    for: ['android'], // an iPhone's apps can't open here (iOS gives no app them)
    hidden: (s) => !A(s) || !isPhone(s), // the plugin off (Plugins): gone
    build(body) {
      const { el, api } = UI;
      const adb = needAdb(tr('Phone apps in windows need it. Set it up once on the Connection page.'));
      const search = el('input', { type: 'search', placeholder: tr('Search apps'), autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': tr('Search apps') } });
      const count = el('span', { class: 'hint', attrs: { 'aria-live': 'polite' } }); // how many the search found
      const grid = el('div', { class: 'app-grid' });
      const note = UI.note('info', '');
      search.oninput = () => { key = ''; UI.state && render(UI.state); };
      const menuWord = mac ? 'add it to the Dock' : linux ? '' : 'pin it to Start';
      // Install Apps (./install.js): .apk files from here, over ADB; only while it's ready.
      const installBtn = UI.button(tr('+ Install Apps'), () => Apps.call('install'), 'small');
      installBtn.title = tr('Install Android apps (.apk) from {computer} on the phone', { computer: here });
      body.append(adb.el, el('div', { class: 'papps-bar' }, [search, count, installBtn]), note, el('div', { class: 'card' }, [grid]));

      let key = '';
      function render(s) {
        adb.update(s);
        const ph = s.phone || {};
        const ready = (ph.bridge || {}).state === 'ready';
        const apps = (UI.phoneAssets && UI.phoneAssets.apps) || [];
        const term = search.value.trim().toLowerCase();
        const shown = term ? apps.filter((a) => a.name.toLowerCase().includes(term)) : apps;
        count.textContent = apps.length ? tr(term ? '{shown} of {total}' : '{total} apps', { shown: shown.length, total: apps.length }) : '';
        const inst = (A(s) || {}).install;
        const busy = !!(inst && inst.state === 'installing');
        installBtn.hidden = !ready;
        installBtn.disabled = busy;
        installBtn.textContent = busy ? (inst.total > 1 ? tr('Installing {done} of {total}…', { done: inst.done + 1, total: inst.total }) : tr('Installing…')) : tr('+ Install Apps');
        note.set(ready && !apps.length ? tr('Loading the phone’s apps…') : '');
        const k = JSON.stringify([shown.length, term, ph.assets, ready]);
        if (k === key) return;
        key = k;
        const had = grid.contains(document.activeElement) ? document.activeElement.dataset.app : ''; // focus stays on its app
        grid.replaceChildren(...shown.slice(0, 400).map((a) => {
          const b = el('button', { class: 'app-tile', attrs: { 'data-literal': '' }, title: tr(mac ? 'Open {app} · Right-click to add it to the Dock' : menuWord ? 'Open {app} · Right-click to pin it to Start' : 'Open {app}', { app: a.name }), disabled: !ready }, [UI.appIcon(a.icon), el('span', { text: a.name })]);
          b.dataset.app = a.id;
          b.onclick = () => api.phoneOpenApp({ id: a.id, name: a.name });
          if (api.phoneAppMenu && menuWord) b.oncontextmenu = (e) => { e.preventDefault(); api.phoneAppMenu({ id: a.id, name: a.name }); };
          return b;
        }));
        if (had) { const b = [...grid.children].find((x) => x.dataset.app === had); if (b) b.focus(); }
      }
      return render;
    },
  });
})();
