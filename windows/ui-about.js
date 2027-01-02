// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// About tab (same cards on all three apps): the app icon and version, update checks, the
// maker, this computer, the app's build and the licence. Facts come from shared/about.js.
'use strict';

UI.tab({
  id: 'about',
  order: 110,
  title: I18n.t('About'),
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  desc: '',
  bottom: true,
  badge: (s) => (s.updates && s.updates.available && s.updates.remind !== false ? '1' : ''),
  build(body) {
    const { el, api } = UI;
    const link = (label, key) => UI.button(label, () => api.openLink(key), 'small');
    // A card of label → value rows; set({label: text}) fills them and hides the empty ones.
    const facts = (title, labels) => {
      const vals = {};
      const rows = labels.map((label) => {
        vals[label] = el('span', { class: 'value selectable', attrs: { 'data-literal': '' } });
        return UI.row(I18n.t(label), '', [vals[label]]);
      });
      const card = UI.card(title, rows, { cls: 'keep-on' });
      card.set = (map) => labels.forEach((label, i) => {
        const t = map[label];
        vals[label].textContent = t == null ? '' : String(t);
        rows[i].hidden = t == null || t === '';
      });
      return card;
    };
    const nameText = el('span', { text: 'TwinDesk' });
    const nameEl = el('div', { class: 'about-name', attrs: { 'data-literal': '' } }, [nameText]);
    const badgesEl = el('div', { class: 'about-badges' });
    const ds = document.body && document.body.dataset;
    const qs = (s) => (typeof document !== 'undefined' && document.querySelector ? document.querySelector(s) : null);
    if ((ds && ds.mesh === '1') || qs('.app-name .mesh-pill')) {
      badgesEl.append(el('span', { class: 'mesh-pill', text: 'MESH', attrs: { title: I18n.t('Multi-device is on: Mesh mode') } }));
    }
    if ((ds && ds.pro === '1') || qs('.app-name .pro-pill')) {
      badgesEl.append(el('span', { class: 'pro-pill', text: 'PRO', attrs: { title: I18n.t('TwinDesk Professional (free): Login & UAC, Phone unlock and mesh managers') } }));
    }
    const verEl = el('div', { class: 'about-ver', attrs: { 'data-literal': '' } });
    const hero = el('div', { class: 'card about-hero keep-on' }, [
      el('div', { class: 'about-icon', attrs: { role: 'img', 'aria-label': I18n.t('TwinDesk icon') } }),
      nameEl,
      badgesEl,
      verEl,
      el('div', { class: 'about-tag', text: I18n.t('All your computers and phones as one desk') }),
      el('div', { class: 'about-tag', text: I18n.t('by inukaasith') }),
    ]);

    // Updates: new releases of TwinDesk on GitHub.
    const updStatus = el('span', { class: 'value' });
    const updCheck = UI.button(I18n.t('Check now'), () => api.checkUpdates(), 'small');
    const updNotes = UI.button(I18n.t('What’s New'), () => window.UpdaterModal && window.UpdaterModal.show(), 'small');
    const updUnskip = UI.button(I18n.t('Don’t skip'), () => api.unskipUpdate && api.unskipUpdate(), 'small');
    const updGet = UI.button(I18n.t('Download'), () => api.openUpdate(), 'small primary'); // Install now where this copy updates in place
    const updWeb = UI.button(I18n.t('Download'), () => api.openLink('releases'), 'small'); // the release on GitHub, beside Install now
    const updRow = UI.row('TwinDesk', '', [updStatus, updNotes, updUnskip, updGet, updWeb, updCheck], { literal: true });
    const updAuto = UI.switch((v) => api.setUpdates({ auto: v }), { label: I18n.t('Check for updates automatically') });
    // Install updates by themselves (shared/selfupdate.js), where this copy can update in place.
    const updInstall = UI.switch((v) => api.setUpdates({ install: v }), { label: I18n.t('Install updates automatically') });
    const instRow = UI.row(I18n.t('Install automatically'), I18n.t('Downloads a new version and installs it while this computer is idle. Settings and permissions stay'), [updInstall]);

    const autoRow = UI.row(I18n.t('Check automatically'), I18n.t('Looks for new releases on GitHub every few hours'), [updAuto]);

    const pc = facts(I18n.t('This computer'), ['Computer name', 'System', 'Kernel', 'Processor', 'Memory', 'Architecture']);
    const build = facts(I18n.t('This app'), ['Version', 'Built for', 'Electron', 'Chromium', 'Node.js']);
    const thanksRow = UI.row(I18n.t('Thanks'), '');

    const editions = UI.editions ? UI.editions('win') : null; // About › Editions (shared/ui/ui-editions.js)

    body.append(
      hero,
      UI.card(I18n.t('Updates'), [
        updRow,
        autoRow,
        instRow,
      ], { cls: 'keep-on' }),
      UI.card(I18n.t('Made by'), [
        UI.row('Inuka Asith', 'inukaasith.com', [link(I18n.t('Portfolio'), 'portfolio')]),
        UI.row(I18n.t('Source code'), 'github.com/InukaAsith/TwinDesk', [link('GitHub', 'github')]),
        UI.row(I18n.t('All releases'), I18n.t('Downloads for macOS, Windows and Linux'), [link(I18n.t('Releases'), 'releases')]),
        UI.row(I18n.t('Log files'), I18n.t('What TwinDesk did and any crash, to attach to a bug report'), [link(I18n.t('Open log folder'), 'logs')]),
      ], { cls: 'keep-on' }),
      ...(editions ? [editions.card] : []),
      pc,
      build,
      UI.card(I18n.t('Licence'), [
        UI.row(I18n.t('GNU General Public License v3'), I18n.t('Free and open source. Copyright © 2026 inukaasith'), [link(I18n.t('Read'), 'licence')]),
        thanksRow,
        UI.row('Crafted with ☕ and ❤️ in Sri Lanka 🇱🇰', '', [], { literal: true }),
      ], { cls: 'keep-on' }),
    );

    return (s) => {
      if (editions) editions.render(s);
      const a = s.about || { app: {}, pc: {} };
      nameText.textContent = a.app.name || 'TwinDesk';
      verEl.textContent = I18n.t('Version {version}', { version: a.app.version || s.version || '' });
      thanksRow.setHint(a.app.thanks || '');
      thanksRow.hidden = !a.app.thanks;
      pc.set({
        'Computer name': a.pc.host,
        System: a.pc.os,
        Kernel: a.pc.kernel,
        Processor: a.pc.cpu ? a.pc.cpu + (a.pc.cores ? I18n.t(' · {count} cores', { count: a.pc.cores }) : '') : '',
        Memory: a.pc.memory,
        Architecture: a.pc.arch,
      });
      build.set({ Version: a.app.version, 'Built for': a.app.arch, Electron: a.app.electron, Chromium: a.app.chrome, 'Node.js': a.app.node });
      const u = s.updates;
      // The Microsoft Store's copy: the Store updates it, nothing to check or install here.
      if (u && u.store) {
        for (const b of [updCheck, updNotes, updUnskip, updGet, updWeb]) b.hidden = true;
        autoRow.hidden = true;
        instRow.hidden = true;
        updStatus.textContent = '';
        updRow.setHint(I18n.t('Version {version}. Updates come from the Microsoft Store', { version: u.current }));
      } else if (u) {
        updAuto.set(u.auto);
        updCheck.disabled = u.checking;
        updGet.hidden = !u.available;
        updNotes.hidden = !u.available;
        updUnskip.hidden = !u.available || !u.skipped;
        updStatus.textContent = u.checking ? I18n.t('Checking…')
          : u.available
            ? I18n.t(u.skipped ? '{version} is available (skipped)' : '{version} is available', { version: u.latest })
            : u.checkedAt ? I18n.t('Up to date') : '';
        updRow.setHint(u.error ? I18n.t('Couldn’t check: {error}', { error: I18n.t(u.error) })
          : u.available ? I18n.t('You have {version}. {action}', { version: u.current, action: u.download ? I18n.t('Download {file}', { file: u.download.name }) : I18n.t('Opens the release page') })
            : u.noReleases ? I18n.t('Version {version}. No releases published yet', { version: u.current })
              : I18n.t('Version {version}{checked}', { version: u.current, checked: u.checkedAt ? I18n.t(' · checked {time}', { time: new Date(u.checkedAt).toLocaleTimeString(I18n.locale, { hour: 'numeric', minute: '2-digit' }) }) : '' }));
        // In place: Update downloads and installs; the row says how far it is.
        const busy = u.stage === 'downloading' || u.stage === 'installing';
        updGet.textContent = !u.canInstall ? I18n.t('Download')
          : u.stage === 'downloading' ? I18n.t('Downloading… {percent}%', { percent: Math.round((u.progress || 0) * 100) })
            : u.stage === 'installing' ? I18n.t('Installing…')
              : I18n.t('Install now');
        updGet.disabled = busy;
        updWeb.hidden = !u.available || !u.canInstall;
        instRow.hidden = !u.canInstall;
        updInstall.set(!!u.install);
        if (u.installError) updRow.setHint(I18n.t('Couldn’t update: {error}', { error: u.installError }));
        else if (u.canInstall && u.available && !u.error) updRow.setHint(I18n.t('You have {version}. Updates in place: no reinstall, your settings and permissions stay', { version: u.current }));
      }
    };
  },
});
