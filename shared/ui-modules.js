// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Settings › General › Modules (Mac, PC and Linux): a switch per module (shared/modules.js). Off:
// the page's own switch goes off first (so whatever it ran stops, through the page's usual path),
// then after a restart its scripts aren't loaded and its page is gone. On again: after the restart
// its page's switch comes back on if it was on when the module went off.
// UI.modulesCard() → {card, plugins, update(state)}: plugins is General › Plugins, which opens the Plugins window
// (shared/plugins-app.js). A feature uninstalled there is switched off here, the same way, and leaves this list.
'use strict';

// A module on or off (here and in Arrange, shared/ui-arrange.js): applies after a restart. gone: uninstalled too.
UI.setModule = (id, on, s, gone) => {
  const d = UI.tabs.find((x) => window.TdModules.ofPage(x.id) === id && (x.master || x.moduleSwitch));
  const ctl = d && (d.master || d.moduleSwitch);
  const wasOn = !!(ctl && s && ctl.get(s));
  if (!on && wasOn) ctl.set(false); // stop it the way its page does
  return UI.api.setModules({ id, on, wasOn, ...(gone ? { gone } : {}) });
};

UI.modulesCard = () => {
  const t = (...args) => (typeof I18n === 'undefined' ? args[0] : I18n.t(...args));
  const M = window.TdModules;
  // The modules this app has: a page registered, a page skipped, or a script skipped (off at start).
  const known = new Set([
    ...UI.tabs.map((d) => M.ofPage(d.id)).filter(Boolean),
    ...(M.skipped || []),
  ]);
  const defsOf = (id) => UI.tabs.filter((d) => M.ofPage(d.id) === id);
  const switchOf = UI.moduleSwitchOf = (id) => { const d = defsOf(id).find((x) => x.master || x.moduleSwitch); return d ? d.master || d.moduleSwitch : null; };

  let cur = null;
  const rows = [];
  const rowOf = {};
  const sws = {};
  const needs = {}; // per module: the red note and its Restart button, beside the switch toggled
  for (const m of M.LIST) {
    if (!known.has(m.id) || (M.keep || []).includes(m.id)) continue;
    const sw = UI.switch((on) => UI.setModule(m.id, on, cur), { label: t(m.label) });
    sws[m.id] = sw;
    const note = UI.el('span', { class: 'mod-restart', text: t('Restart needed') });
    const btn = UI.button(t('Restart'), () => UI.api.relaunch(), 'small primary');
    note.hidden = btn.hidden = true;
    needs[m.id] = [note, btn];
    rows.push(rowOf[m.id] = UI.row(t(m.label), '', [note, btn, sw]));
  }
  const head = UI.row(t('Modules'), t('A module that’s off isn’t loaded at all: no page, no menu items, nothing running. General, About, Connection and Overview are always on.'), []);
  const card = UI.card(t('Modules'), [head, ...rows]);
  card.dataset.sec = 'modules'; // UI.goSection('general', 'modules'): the sidebar's Manage modules

  const plugins = UI.api.plugins ? UI.card(t('Plugins'), [
    UI.row(t('Plugins'), t('Add features from the plugin store, and uninstall the ones you don’t use.'), [
      UI.button(t('Open'), () => UI.api.plugins({ do: 'open', known: [...known], accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() }), 'small'),
    ]),
  ]) : null;

  return {
    card,
    plugins,
    update(s) {
      cur = s;
      const v = s && s.modules;
      if (!v) return;
      const atStart = v.atStart || [];
      for (const [id, sw] of Object.entries(sws)) {
        sw.set(!v.off.includes(id));
        rowOf[id].hidden = (v.gone || []).includes(id);
        const changed = v.off.includes(id) !== atStart.includes(id); // differs from what this run loaded
        for (const e of needs[id]) e.hidden = !changed;
      }
    },
  };
};

// The Plugins window switched a feature that comes with TwinDesk: done here, as its switch above does.
if (UI.api && UI.api.onPluginsFeature) {
  UI.api.onPluginsFeature(async ({ id, on, gone }) => {
    const s = await UI.api.getState();
    const ctl = !on && UI.moduleSwitchOf ? UI.moduleSwitchOf(id) : null;
    const wasOn = !!(ctl && s && ctl.get(s));
    if (wasOn) ctl.set(false);
    UI.api.setModules({ id, on, wasOn, gone });
  });
}

// On again after a restart: its page's switch back as it was when the module went off. Once per
// window, whichever page is open.
window.addEventListener('load', () => {
  if (!UI.api || !UI.api.getState || !window.TdModules) return;
  Promise.resolve(UI.api.getState()).then((s) => {
    for (const id of (s && s.modules && s.modules.restore) || []) {
      const d = UI.tabs.find((x) => TdModules.ofPage(x.id) === id && (x.master || x.moduleSwitch));
      const ctl = d && (d.master || d.moduleSwitch);
      if (ctl && !ctl.get(s)) ctl.set(true);
      UI.api.setModules({ restored: id });
    }
  }).catch(() => {});
});
