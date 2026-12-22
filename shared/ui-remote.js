// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Remote tab (Mac, PC and Linux; with a phone): the phone's Remote page — a touchpad and keyboard,
// or a gamepad whose buttons press keys — moves this computer's pointer, clicks, scrolls and types
// (shared/phone-remote.js). Its switch at the top lets it, on until turned off; it's taken only
// while this computer's own mouse is at home (not on the phone or another computer: Cursor).
// Real gamepad: the gamepad page as a real controller here (an Xbox 360 controller on Windows, a
// uinput gamepad on Linux), its driver installed the first time it's turned on; the Mac says why
// it can't and points to the phone's As a Bluetooth gamepad.
// Share apps: the phone's Apps page lists this computer's apps and opens each window there, as another
// computer does (mac/appsend.js, windows/pcapps.js, linux/pcapps.js). The same switch as the Apps tab's
// "Share my apps" (the Mac's apps.offer, the PC's and Linux's pcApps.allow).
'use strict';

(() => {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

UI.tab({
  id: 'remote',
  group: 'Input',
  order: 28,
  title: tr('Remote'),
  icon: 'remote',
  color: 'linear-gradient(#bf5af2, #8944ab)',
  desc: tr('Use the phone as this computer’s touchpad, keyboard or gamepad.'),
  for: ['android', 'ios', 'harmony'], // a phone's: Android, iPhone or iPad (shared/ui-kinds.js)
  badge: (s) => (s.remote && s.remote.using ? 'on' : ''),
  master: {
    get: (s) => !!(s.remote && s.remote.allow),
    set: (v) => UI.api.setRemote({ allow: v }),
    disabled: (s) => !s.remote,
  },
  build(body) {
    const status = UI.row(tr('Now'), '');
    const how = UI.row(tr('On {name}'), tr('Open TwinDesk › Remote there, then Touchpad and keyboard or Gamepad. Its speed, tap to click and the gamepad’s keys are set there'));
    const card = UI.card(tr('{name} as a remote'), [status, how]);
    const note = UI.note('warn', '');
    const padSwitch = UI.switch((v) => UI.api.setRemote({ pad: v }), { label: tr('Real gamepad') });
    const padRow = UI.row(tr('Real gamepad'), '', [padSwitch]);
    const padNote = UI.note('info', '');
    // Which controller games see (#266): some take only a PlayStation one.
    const kindSel = UI.select([{ value: 'xbox', label: tr('Xbox 360 controller') }, { value: 'ds4', label: tr('PlayStation (DualShock 4)') }], (v) => UI.api.setRemote({ padKind: v }));
    const kindRow = UI.row(tr('Controller'), tr('For games that take only a PlayStation controller. Nintendo controllers can’t be made here'), [kindSel]);
    const padCard = UI.card(tr('Gamepad'), [padRow, kindRow, padNote]);
    const mac = /Mac/.test(navigator.platform);
    const appsSwitch = UI.switch((v) => (mac ? UI.api.setApps({ offer: v }) : UI.api.setPcApps({ allow: v })), { label: tr('Share apps') });
    const appsRow = UI.row(tr('Open {me}’s apps on {name}', { me: UI.fill('{me}') }), '', [appsSwitch]);
    const appsCard = UI.card(tr('Share apps'), [appsRow]);
    body.append(note, card, appsCard, padCard);
    return (s) => {
      const shared = mac ? s.apps && s.apps.offer : s.pcApps && s.pcApps.allow;
      appsCard.hidden = (mac ? !s.apps : !s.pcApps) || (mac ? !UI.api.setApps : !UI.api.setPcApps);
      appsSwitch.set(!!shared);
      const r = s.remote || {};
      const p = r.pad || {};
      padSwitch.set(p.on);
      kindRow.hidden = !(p.kinds && p.kinds.length > 1);
      kindSel.set(p.kind || 'xbox');
      padSwitch.disable(!p.supported || !!p.busy);
      padRow.setHint(!p.supported ? tr('Not on this computer')
        : p.busy ? tr(p.busy)
          : !p.on ? tr('Off: the gamepad page’s sticks and buttons press keys (WASD, the mouse), as set on {name}')
            : p.live ? p.name ? tr('On: {name}’s gamepad page is a game controller here ({controller})', { controller: p.name }) : tr('On: {name}’s gamepad page is a game controller here')
              : tr('On: ready when {name} is connected'));
      padNote.set(tr(p.message || ''));
      status.setHint(!r.allow ? tr('Off: {name}’s Remote page can’t move or type here')
        : r.why ? tr(r.why)
          : r.using ? tr('In use: {name} is moving the pointer or typing here')
            : r.opened ? tr('{name}’s Remote page is open and ready')
              : tr('Ready: open the Remote page on {name}'));
      // On, but not taken now (the mouse is on another device).
      note.set(r.allow && r.why ? tr(r.why) : '');
    };
  },
});

})();
