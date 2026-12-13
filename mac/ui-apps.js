// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apps tab: Mac apps on the PC and PC apps on this Mac, in equal places.
'use strict';

// The Apps plugin (shared/plugins/apps) switches it: running or not. TdPlugin (shared/plugin-ui.js) loads after the
// page scripts.
const AppsPlugin = () => (window.TdPlugin ? window.TdPlugin('apps') : null);

UI.tab({
  id: 'apps',
  hidden: (s) => !!AppsPlugin() && !AppsPlugin().running(s), // the Apps plugin off: no page
  for: ['computer'], // another computer's (shared/ui-kinds.js)
  group: 'More',
  order: 80,
  title: I18n.t('Apps'),
  desc: I18n.t('Open apps from the other computer in their own windows.'),
  color: 'linear-gradient(#bf5af2, #5e5ce6)',
  master: { get: (s) => !!((s.apps && s.apps.offer) || (s.papps && s.papps.on)), set: (v) => { UI.api.setApps({ offer: v }); UI.api.setPcApps({ on: v }); } },
  badge: (s) => ((s.apps && s.apps.offer) || (s.papps && s.papps.on) ? 'on' : ''),
  build(body) {
    const { api, el } = UI;
    const offerSw = UI.switch((v) => api.setApps({ offer: v }), { label: I18n.t('Share apps') });
    const offerRow = UI.row(I18n.t('Share my apps with {name}'), '', [offerSw]);
    const usage = UI.row(I18n.t('Open there now'), '');
    // apps.onVirtual (apps.js _holdVirtual): off by default, apps open on the shared screen as before.
    const vdSw = UI.switch((v) => api.setApps({ onVirtual: v }), { label: I18n.t('Open on a virtual display') });
    const vdRow = UI.row(I18n.t('Open on a virtual display'), I18n.t('Apps open on their own virtual display, in Mirror mode too. Off: they open on the shared screen, as before'), [vdSw]);
    const pcSw = UI.switch((v) => api.setPcApps({ on: v }), { label: I18n.t('Show apps here') });
    const pcRow = UI.row(I18n.t('Show apps from {name}'), '', [pcSw], { literalHint: true });
    const pcUsage = UI.row(I18n.t('Open here now'), '');
    const grid = el('div', { class: 'app-grid' });
    const refresh = UI.button(I18n.t('Refresh'), () => api.listPcApps(), 'small');
    const filter = el('input', { class: 'app-filter', type: 'search', placeholder: I18n.t('Search apps') });
    const gridCard = UI.card(I18n.t('{Name}’s apps'), [el('div', { class: 'app-tools' }, [filter, refresh]), grid], { cls: 'keep-on' });
    let lastKey = '';
    let last = null;
    filter.oninput = () => { lastKey = ''; if (last) draw(last); };
    function draw(p) {
      last = p;
      const q = filter.value.trim().toLowerCase();
      const apps = p.apps.filter((a) => !q || a.name.toLowerCase().includes(q));
      const key = JSON.stringify([q, apps.map((a) => a.id), p.launch, p.windows.map((w) => w.id)]);
      if (key === lastKey) return;
      lastKey = key;
      const open = new Set(p.windows.map((w) => w.id));
      grid.replaceChildren(...apps.map((a) => {
        const st = p.launch[a.id];
        const b = el('button', { class: `app-tile${open.has(a.id) ? ' running' : ''}`, title: st && st !== 'ok' ? I18n.t('Couldn’t open: {error}', { error: st }) : I18n.t('Open {app} on {device}', { app: a.name, device: UI.peer(UI.state).name }) }, [
          UI.appIcon(a.icon),
          el('span', { class: 'app-name', text: a.name }),
          el('span', { class: 'app-state', text: open.has(a.id) ? I18n.t('Open') : st === '' ? I18n.t('Opening…') : st && st !== 'ok' ? I18n.t('Failed') : '' }),
        ]);
        b.onclick = () => api.openPcApp(a.id);
        // Pin: keep it in the Dock (and Launchpad), like a Mac app.
        // Its own button next to the tile's (a button can't hold another one: a screen reader wouldn't find it).
        const pin = el('button', { type: 'button', class: 'app-pin', title: I18n.t('Add {app} to the Dock', { app: a.name }), attrs: { 'aria-label': I18n.t('Add {app} to the Dock', { app: a.name }) } }, [UI.icon('pin')]);
        pin.onclick = () => api.keepPcAppInDock(a.id);
        b.oncontextmenu = (e) => { e.preventDefault(); api.keepPcAppInDock(a.id); };
        return el('div', { class: 'app-cell' }, [b, pin]);
      }));
      if (!apps.length) grid.append(el('div', { class: 'app-empty', text: p.listing ? I18n.t('Loading {device}’s apps…', { device: UI.peer(UI.state).name }) : q ? I18n.t('No app matches') : I18n.t('No apps yet. Press Refresh.') }));
    }
    // Move windows (movewin.js): the key held, a window clicked and dragged past the shared edge moves
    // to the other computer (and back the same way). Off: nothing of it is loaded.
    // Right Command first: most Mac keyboards have no Right Control.
    const MOVE_KEYS = [['MetaRight', I18n.t('Right Command')], ['AltRight', I18n.t('Right Option')], ['ControlRight', I18n.t('Right Control')], ['ControlLeft', I18n.t('Left Control')],
      ['AltLeft', I18n.t('Left Option')], ['MetaLeft', I18n.t('Left Command')], ['ShiftRight', I18n.t('Right Shift')], ['ShiftLeft', I18n.t('Left Shift')]];
    const moveSw = UI.switch((v) => api.setApps({ moveWindows: v }), { label: I18n.t('Move windows') });
    const moveKey = UI.select(MOVE_KEYS.map(([value, label]) => ({ value, label })), (v) => api.setApps({ moveKey: v }));
    const moveRow = UI.row(I18n.t('Move windows to {name}'), I18n.t('Drag a window past the edge with the key held: it opens on {name} and leaves this screen. Drag it back or close it there to bring it home'), [moveSw]);
    const moveKeyRow = UI.row(I18n.t('Key to hold'), I18n.t('Hold it, then click anywhere in a window and drag'), [moveKey]);
    // Multi-device: the window in front sent without a drag (shared/sendwin.js).
    const sendRow = UI.row(I18n.t('Send the window in front'), I18n.t('Press {key}, then pick a computer: Move to sends the window there, Show on puts a live copy there and leaves it here', { key: '⌃⌥M' }), [], { literal: true });
    const sendKey = /\/mesh\//.test(location.pathname);
    const moveCard = UI.card(I18n.t('Move windows'), [moveRow, moveKeyRow, sendRow]);
    const rezume = UI.rezumeCard ? UI.rezumeCard() : { el: UI.el('div', { hidden: true }), update() {} }; // the other computer's ReZume (shared/ui-rezume.js; not in Multi-device)
    // The page: the two switches (the gear at their end) and the apps; the rest in its settings.
    UI.gearView(body, {
      top: [pcRow, offerRow],
      main: [rezume.el, gridCard],
      settings: [UI.card(I18n.t('Sharing my apps'), [vdRow, usage]), UI.card(I18n.t('Apps from the other device'), [pcUsage]), moveCard],
    });
    return (s) => {
      rezume.update(s);
      const a = s.apps;
      if (!a) return;
      offerSw.set(a.offer);
      vdSw.set(!!a.onVirtual);
      moveSw.set(!!a.moveWindows);
      moveKey.set(a.moveKey || 'MetaRight');
      moveKeyRow.hidden = !a.moveWindows;
      sendRow.hidden = !sendKey || !a.moveWindows;
      moveRow.setHint(a.moveWindows && !s.permissions.accessibility ? I18n.t('Needs Accessibility (General)') : I18n.t('Drag a window past the edge with the key held: it opens on {name} and leaves this screen. Drag it back or close it there to bring it home'));
      offerRow.setHint(!a.offer ? ''
        : !s.permissions.accessibility ? I18n.t('Needs Accessibility (General)')
          : a.launched.length ? I18n.t(a.launched.length === 1 ? '{count} app open there' : '{count} apps open there', { count: a.launched.length })
            : !s.sharing || !s.sharing.on ? I18n.t('Screen sharing turns on while an app is open') : '');
      const p = s.papps;
      if (p) {
        pcSw.set(p.on);
        pcRow.setHint(p.on && !s.client ? I18n.t('Waiting for {device}', { device: UI.peer(s).name }) : p.on && p.windows.length ? I18n.t(p.windows.length === 1 ? '{count} window open here' : '{count} windows open here', { count: p.windows.length }) : '');
        pcUsage.setHint(p.windows.length ? I18n.t(p.windows.length === 1 ? '{count} window' : '{count} windows', { count: p.windows.length }) : I18n.t('Nothing open'));
        gridCard.hidden = !p.on || !s.client;
        draw(p);
      }
      usage.setHint(a.launched.length ? I18n.t(a.launched.length === 1 ? '{count} app' : '{count} apps', { count: a.launched.length }) : I18n.t('Nothing open'));
    };
  },
});
