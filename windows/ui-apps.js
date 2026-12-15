// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apps tab. Mac → PC: the Mac's apps with their icons; click one and it opens on the Mac,
// its windows appearing here as their own windows with their own taskbar buttons. PC → Mac (phase
// 13): the Mac opens this PC's apps; each of their windows is streamed on its own to a Mac window.
// Between two PCs the same both ways (peerapps.js here, pcapps.js there); no Pin to Start.
'use strict';

// The Apps plugin (shared/plugins/apps) switches it: running or not. TdPlugin (shared/plugin-ui.js) loads after the
// page scripts.
const AppsPlugin = () => (window.TdPlugin ? window.TdPlugin('apps') : null);

UI.tab({
  id: 'apps',
  hidden: (s) => !!AppsPlugin() && !AppsPlugin().running(s), // the Apps plugin off: no page
  for: ['computer'], // another computer's (shared/ui-kinds.js)
  order: 80,
  title: 'Apps',
  color: 'linear-gradient(#bf5af2, #5e5ce6)',
  desc: 'Use apps from the other computer in their own windows.',
  master: { get: (s) => s.macApps.on || s.pcApps.allow, set: (v) => { UI.api.setMacApps({ on: v }); UI.api.setPcApps({ allow: v }); } },
  badge: (s) => (s.apps.open + s.pcApps.streaming ? String(s.apps.open + s.pcApps.streaming) : ''),
  build(body) {
    const { el, api } = UI;
    const t = (...args) => I18n.t(...args);
    const note = UI.note('warn', '', { literal: true });
    const appMessage = (message, apps = []) => {
      const suffix = ' is in Start › TwinDesk Apps. Right-click it there to pin it to Start or the taskbar.';
      if (message.endsWith(suffix)) return t('{app} is in Start › TwinDesk Apps. Right-click it there to pin it to Start or the taskbar.', { app: message.slice(0, -suffix.length) });
      const app = apps.slice().sort((a, b) => b.name.length - a.name.length).find((a) => message.startsWith('Couldn’t add ' + a.name + ' to Start: '));
      if (app) return t('Couldn’t add {app} to Start: {error}', { app: app.name, error: message.slice(('Couldn’t add ' + app.name + ' to Start: ').length) });
      if (message.startsWith('Couldn’t open ')) return t('Couldn’t open {detail}', { detail: message.slice('Couldn’t open '.length) });
      if (message.startsWith('Couldn’t list this PC’s apps: ')) return t('Couldn’t list this PC’s apps: {error}', { error: message.slice('Couldn’t list this PC’s apps: '.length) });
      return message;
    };
    const refresh = UI.button(t('Refresh'), () => api.listApps(), 'small');
    const filter = el('input', { type: 'text', placeholder: t('Search apps'), autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': t('Search apps') } });
    const grid = el('div', { class: 'app-grid', attrs: { 'data-literal': '' } });
    const status = UI.row('', '');
    status.setAttribute('aria-live', 'polite'); // Loading…, No app matches
    const openCount = UI.row('', '', [], { literal: true });
    const pcState = UI.row('', '', [], { literal: true });
    // The two switches at the top; what's open shows in Settings.
    const showSw = UI.switch((v) => api.setMacApps({ on: v }), { label: t('Show apps from {name}') });
    const shareSw = UI.switch((v) => api.setPcApps({ allow: v }), { label: t('Share my apps with {name}') });
    const showRow = UI.row(t('Show apps from {name}'), '', [showSw]);
    const shareRow = UI.row(t('Share my apps with {name}'), '', [shareSw]);
    const pair = { update(s) { showSw.set(!!s.macApps.on); shareSw.set(!!s.pcApps.allow); } };
    // Move windows (shared/movewin.js): the key held, a window clicked and dragged past the shared
    // edge moves to the other computer (and back the same way). Off: nothing of it is loaded.
    const MOVE_KEYS = [['ControlRight', t('Right Ctrl')], ['ControlLeft', t('Left Ctrl')], ['AltRight', t('Right Alt')], ['AltLeft', t('Left Alt')],
      ['ShiftRight', t('Right Shift')], ['ShiftLeft', t('Left Shift')], ['MetaRight', t('Right Windows key')], ['MetaLeft', t('Left Windows key')]];
    const moveSw = UI.switch((v) => api.setPcApps({ moveWindows: v }), { label: t('Move windows') });
    const moveKey = UI.select(MOVE_KEYS.map(([value, label]) => ({ value, label })), (v) => api.setPcApps({ moveKey: v }));
    moveKey.el.setAttribute('aria-label', t('Key to hold'));
    const moveKeyRow = UI.row(t('Key to hold'), t('Hold it, then click anywhere in a window and drag'), [moveKey]);
    // Multi-device: the window in front sent without a drag (shared/sendwin.js).
    const sendRow = UI.row(t('Send the window in front'), t('Press {key}, then pick a computer: Move to sends the window there, Show on puts a live copy there and leaves it here', { key: 'Ctrl+Alt+M' }), [], { literal: true });
    const sendKey = /\/mesh\//.test(location.pathname);
    // Multi-device with the Virtual Display Driver: moved windows wait on a hidden screen (windows/vpark.js).
    const parkSw = UI.switch((v) => api.setPcApps({ parkVirtual: v }), { label: t('Keep moved windows on a hidden screen') });
    const PARK_HINT = 'A moved window waits on a virtual screen nobody sees, so it doesn’t come forward here while it’s used from the other device. Not while Extend uses the virtual screen';
    // Without the driver it's shown, off, with what it needs and the same Install as General › This computer.
    const parkInstall = UI.button(t('Install'), () => api.installVdd(), 'small primary');
    const parkRow = UI.row(t('Keep moved windows on a hidden screen'), t(PARK_HINT), [parkInstall, parkSw]);
    const MOVE_HINT = 'Drag a window past the edge with the key held: it opens on {name} and leaves this screen. Drag it back or close it there to bring it home';
    const moveRow = UI.row(t('Move windows to {name}'), t(MOVE_HINT), [moveSw]);
    const moveCard = UI.card(t('Move windows'), [
      moveRow,
      moveKeyRow,
      sendRow,
      parkRow,
    ]);
    const listCard = UI.card(t('Mac apps'), [UI.row(t('Search'), '', [filter]), grid, status], { actions: [refresh] });
    const rezume = UI.rezumeCard ? UI.rezumeCard() : { el: UI.el('div', { hidden: true }), update() {} }; // the other computer's ReZume (shared/ui-rezume.js; not in Multi-device)
    UI.gearView(body, {
      top: [showRow, shareRow],
      main: [rezume.el, note, listCard],
      settings: [UI.card(t('Open now'), [openCount, pcState]), moveCard],
    });
    filter.oninput = () => { key = ''; if (UI.state) render(UI.state); };

    let key = '';
    let asked = false;
    let askedOf = ''; // the device asked (Multi-device: another one picked at the top is asked too)
    function render(s) {
      rezume.update(s);
      moveSw.set(!!s.pcApps.moveWindows);
      moveKey.set(s.pcApps.moveKey || 'ControlRight');
      // Wayland can't grab another app's window (#249); the other side takes windows only with its own
      // Move windows on too (#253): both said here instead of a drag that does nothing.
      const noMove = !!s.pcApps.wayland;
      moveSw.disable(noMove);
      moveKeyRow.hidden = !s.pcApps.moveWindows || noMove;
      sendRow.hidden = !sendKey || !s.pcApps.moveWindows || noMove;
      const vdd = (s.pcScreen && s.pcScreen.vdd) || {};
      const hasDriver = !!(s.pcScreen && (s.pcScreen.vddInstalled || vdd.installed));
      parkSw.set(hasDriver && !!s.pcApps.parkVirtual);
      parkSw.disable(!hasDriver);
      parkInstall.hidden = hasDriver;
      parkInstall.disabled = !!vdd.busy;
      parkRow.setHint(hasDriver ? t(PARK_HINT) : t('Needs the virtual display driver: Install sets it up (administrator rights, once)'));
      parkRow.hidden = !sendKey || !s.pcApps.moveWindows || noMove;
      moveRow.setHint(noMove ? t('Needs an Xorg session: Wayland doesn’t let apps move other apps’ windows')
        : s.pcApps.moveWindows && s.link.state === 'connected' && !s.pcApps.macAccepts ? t('Switch on Move windows on {name} too')
          : t(MOVE_HINT));
      const a = s.apps;
      const connected = s.link.state === 'connected';
      pair.update(s); // the two direction switches follow the settings
      listCard.hidden = !s.macApps.on;
      const device = UI.peer(s).name;
      const peerId = (s.peer && s.peer.id) || '';
      if (peerId !== askedOf) { askedOf = peerId; asked = false; }
      const listTitle = listCard.querySelector('.card-title > span');
      listTitle.dataset.literal = '';
      listTitle.textContent = t('{device}’s apps', { device });
      if (connected && s.macApps.on && !asked && !a.list.length) { asked = true; api.listApps(); }
      openCount.hidden = !a.open;
      openCount.label.textContent = t('{count} open here', { count: a.open });
      const pa = s.pcApps;
      pcState.hidden = !pa.allow;
      pcState.label.textContent = pa.streaming ? t('{count} open on {name}', { count: pa.streaming, name: device })
        : !connected ? t('Waiting for {name}', { name: device }) : !pa.macAccepts ? t('Turned off on {name}', { name: device }) : pa.open ? t('Connecting…') : t('None open');
      pcState.setHint(appMessage(pa.message || ''));
      if (!connected) asked = false;
      note.set(appMessage(a.message || '', a.list));
      note.className = 'note ' + (/ is in Start/.test(a.message) ? 'info' : 'warn');
      refresh.disabled = !connected || a.loading;
      const q = filter.value.trim().toLowerCase();
      const k = JSON.stringify([a.list.length, a.loading, connected, q, !!a.peerPc, device]);
      if (k === key) return;
      key = k;
      const items = a.list.filter((x) => !q || x.name.toLowerCase().includes(q));
      grid.replaceChildren(...items.map((x) => {
        const b = el('button', { class: 'app-tile', title: t('Open {app} on {device}', { app: x.name, device }) }, [
          UI.appIcon(x.icon),
          el('span', { class: 'app-name', text: x.name }),
        ]);
        b.onclick = () => api.launchApp(x.id);
        if (a.peerPc) return b; // apps of another PC: no Start shortcut yet
        // Pin to Start (a shortcut in Start › TwinDesk Apps), on hover or right-click.
        // Its own button next to the tile's (a button can't hold another one: a screen reader wouldn't find it).
        const pin = el('button', { type: 'button', class: 'app-pin', title: t('Pin to Start'), attrs: { 'aria-label': t('Pin {app} to Start', { app: x.name }) } }, [UI.icon('pin')]);
        pin.onclick = () => api.pinApp(x.id);
        b.oncontextmenu = (e) => { e.preventDefault(); api.pinApp(x.id); };
        return el('div', { class: 'app-cell' }, [b, pin]);
      }));
      status.hidden = items.length > 0;
      status.label.textContent = !connected ? t('Waiting for {name}') : a.loading ? t('Loading…') : q ? t('No app matches') : t('No apps yet');
      status.setHint(!connected || a.loading || q ? '' : t('Click Refresh to ask {name} for its apps.'));
    }
    return render;
  },
});
