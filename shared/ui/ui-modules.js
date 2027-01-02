// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Settings › General › Plugins & Modules (Mac, PC and Linux): one card that opens the Plugins window
// (shared/plugins-app.js), where every module (shared/modules.js) has its switch. Switched off there:
// the page's own switch goes off first, here (so whatever it ran stops, through the page's usual path),
// then after a restart its scripts aren't loaded and its page is gone. On again: after the restart
// its page's switch comes back on if it was on when the module went off.
// UI.modulesCard() → {card, update(state)}.
'use strict';

// A module on or off (from the Plugins window and Arrange, shared/ui/ui-arrange.js): applies after a restart. gone: uninstalled too.
UI.setModule = (id, on, s, gone) => {
  const d = UI.tabs.find((x) => window.TdModules.ofPage(x.id) === id && (x.master || x.moduleSwitch));
  const ctl = d && (d.master || d.moduleSwitch);
  const wasOn = !!(ctl && s && ctl.get(s));
  if (!on && wasOn) ctl.set(false); // stop it the way its page does
  return UI.api.setModules({ id, on, wasOn, ...(gone ? { gone } : {}) });
};

// The Plugins window, from General, the sidebar's menu and Arrange. It's told which modules this app has: a page
// registered, a page skipped, or a script skipped (off at start). show: a plugin's own page in it, from its id.
UI.openPlugins = (show = '') => {
  const M = window.TdModules;
  const known = new Set([...UI.tabs.map((d) => M.ofPage(d.id)).filter(Boolean), ...(M.skipped || [])]);
  for (const m of M.LIST) if (m.part && known.has(m.part)) known.add(m.id); // no page of their own: Flick, File Shelf
  for (const id of M.keep || []) known.delete(id);
  // The icons of their pages, as the sidebar has them; of one that isn't loaded, its glyph on grey (shared/ui/ui-arrange.js).
  const icons = {};
  for (const m of M.LIST) {
    const d = UI.tabs.find((x) => M.ofPage(x.id) === m.id && x.color);
    const of = !d && m.part && UI.tabs.find((x) => M.ofPage(x.id) === m.part && x.color); // a part: its own glyph, its page's colour
    const path = UI.icon(d ? d.icon || d.id : (UI.MOD_ICON || {})[m.id] || m.id).querySelector('path');
    icons[m.id] = [(path && path.getAttribute('d')) || '', d || of ? (d || of).color : 'linear-gradient(#8e8e93, #636366)', d ? d.icon || d.id : (UI.MOD_ICON || {})[m.id] || m.id];
  }
  return UI.api.plugins({ do: 'open', show, known: [...known], icons, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() });
};

UI.modulesCard = () => {
  const t = (...args) => (typeof I18n === 'undefined' ? args[0] : I18n.t(...args));
  const note = UI.el('span', { class: 'mod-restart', text: t('Restart needed') });
  const btn = UI.button(t('Restart'), () => UI.api.relaunch(), 'small primary');
  note.hidden = btn.hidden = true;
  const card = UI.card(t('Plugins & Modules'), [
    UI.row(t('Plugins & Modules'), t('Turn features off or uninstall the ones you don’t use, and add more from the plugin store. A feature that’s off isn’t loaded at all.'), [
      note, btn, UI.button(t('Open'), () => UI.openPlugins(), 'small'),
    ]),
  ]);
  let mods = false, plug = false; // a module switched; a plugin that adds to this window installed, updated, switched or gone
  const show = () => { note.hidden = btn.hidden = !mods && !plug; };
  if (UI.api && UI.api.onPluginsUi) UI.api.onPluginsUi((o) => { plug = !!(o && o.restart); show(); });
  if (UI.api && UI.api.plugins) Promise.resolve(UI.api.plugins({ do: 'restart' })).then((o) => { plug = !!(o && o.restart); show(); }, () => {}); // General is built when it's first opened
  return { card, update(s) { mods = !!(s && s.modules && s.modules.restart); show(); } };
};

// The Plugins window switched a feature that comes with TwinDesk: done here, where its page's own switch is.
if (UI.api && UI.api.onPluginsFeature) {
  UI.api.onPluginsFeature(async ({ id, on, gone }) => UI.setModule(id, on, await UI.api.getState(), gone));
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
