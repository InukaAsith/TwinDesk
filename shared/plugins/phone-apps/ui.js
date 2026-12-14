// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apps page (Mac, PC and Linux): the Phone apps plugin's (manifest ui, ./main.js), the app's page as it was (it was
// in shared/ui-mirror.js). An Android phone's apps, each opened in a window of its own (the app's phoneOpenApp and
// phoneAppMenu, which the Phone page uses too), Install Apps (.apk files over ADB) and Preinstalled apps (the ones the
// phone came with, by package name: Remove and Restore), the plugin's (TdPlugin('phone-apps'): its state {install},
// its 'install' and 'sysApps'). Phone apps in windows need ADB.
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
      // Preinstalled apps (./sysapps.js): listed by package name, Remove and Restore; only while ADB is ready.
      const sysCall = (o) => Promise.resolve(Apps.call('sysApps', o)).then((r) => (r && r.ok ? r.value : r), (e) => ({ ok: false, error: String(e && e.message) }));
      let sysOpen = false;
      let sysApps = [];
      const sysBtn = UI.button(tr('Show'), () => { sysOpen = !sysOpen; paintSys(); if (sysOpen) loadSys(); }, 'small');
      const sysRow = UI.row(tr('Preinstalled apps'), tr('Remove the apps the phone came with, or bring them back. Their data stays'), [sysBtn]);
      const sysFind = el('input', { type: 'search', class: 'hub-input', placeholder: tr('Search apps'), spellcheck: false, autocomplete: 'off', attrs: { 'aria-label': tr('Search apps') } });
      const sysNote = el('div', { class: 'hint', attrs: { 'data-literal': '' } });
      const sysList = el('div', { class: 'sysapps-list' });
      const sysBox = el('div', { class: 'sysapps', hidden: true }, [sysFind, sysNote, sysList]);
      const sysCard = UI.card('', [sysRow, sysBox]);
      sysFind.oninput = () => paintSys();
      async function loadSys() {
        sysNote.textContent = tr('Asking the phone…');
        const r = await sysCall({ a: 'list' });
        sysApps = r && r.ok ? r.apps : [];
        sysNote.textContent = r && r.ok ? '' : String((r && r.error) || tr('The phone didn’t answer'));
        paintSys();
      }
      async function actSys(app, a) {
        if (a === 'remove' && !window.confirm(tr('Remove {app} from the phone? Restore brings it back.', { app: app.pkg }))) return;
        sysNote.textContent = '';
        const r = await sysCall({ a, pkg: app.pkg });
        if (!r || !r.ok) sysNote.textContent = tr('{app}: {error}', { app: app.pkg, error: String((r && r.error) || '') });
        await loadSys();
      }
      function paintSys() {
        sysBtn.textContent = sysOpen ? tr('Hide') : tr('Show');
        sysBox.hidden = !sysOpen;
        if (!sysOpen) return;
        const q = sysFind.value.trim().toLowerCase();
        const STATE = { on: tr('On'), off: tr('Off'), removed: tr('Removed') };
        const rows = sysApps.filter((a) => !q || a.pkg.toLowerCase().includes(q)).slice(0, 300).map((a) => {
          const b = a.state === 'removed' ? UI.button(tr('Restore'), () => actSys(a, 'restore'), 'small')
            : UI.button(tr('Remove'), () => actSys(a, 'remove'), 'small danger');
          if (a.keep && a.state !== 'removed') b.disabled = true;
          return UI.row(a.pkg, STATE[a.state] || '', [b], { literal: true });
        });
        sysList.replaceChildren(...rows);
      }
      body.append(adb.el, el('div', { class: 'papps-bar' }, [search, count, installBtn]), note, el('div', { class: 'card' }, [grid]), sysCard);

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
        sysCard.hidden = !ready;
        if (!ready && sysOpen) { sysOpen = false; paintSys(); }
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
