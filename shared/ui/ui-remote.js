// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Remote tab (Mac, PC and Linux; with a phone): the phone's Remote page, a touchpad and keyboard,
// moves this computer's pointer, clicks, scrolls and types (shared/phone-remote.js). Its switch at the top lets it, on until turned off; it's taken only
// while this computer's own mouse is at home (not on the phone or another computer: Cursor).
// Gamepad tab: the phone's gamepad, whose buttons press keys here. It's a page of the phone's Remote, so Remote's
// switch lets it too. Real gamepad: that page as a real controller here (an Xbox 360 controller on Windows, a
// uinput gamepad on Linux), its driver installed the first time it's turned on; the Mac says why
// it can't and points to the phone's As a Bluetooth gamepad.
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
  desc: tr('Use the phone as this computer’s touchpad and keyboard.'),
  for: ['android', 'ios'], // a phone's: Android, iPhone or iPad (shared/ui/ui-kinds.js)
  badge: (s) => (s.remote && s.remote.using ? 'on' : ''),
  master: {
    get: (s) => !!(s.remote && s.remote.allow),
    set: (v) => UI.api.setRemote({ allow: v }),
    disabled: (s) => !s.remote,
  },
  build(body) {
    const status = UI.row(tr('Now'), '');
    const how = UI.row(tr('On {name}'), tr('Open TwinDesk › Remote there, then Touchpad and keyboard. Its speed and tap to click are set there'));
    const card = UI.card(tr('Phone as a remote'), [status, how]);
    const note = UI.note('warn', '');
    // What the phone's Remote page has, as pictures (the setup's icons, shared/ui/ui-welcome.js).
    const F = window.TwinFeatures;
    const can = UI.card(tr('What the phone can be'), [UI.el('div', { class: 'rm-kinds' }, [['touchpad', 'Touchpad'], ['keyboard', 'Keyboard'], ['airmouse', 'Air mouse'], ['present', 'Presentation']].map(([ic, name]) => {
      const pic = UI.el('span', { class: 'rm-kind-ic', attrs: { 'aria-hidden': 'true' } });
      pic.innerHTML = F ? F.ICON(ic, 26) : '';
      return UI.el('div', { class: 'rm-kind' }, [pic, UI.el('span', { text: tr(name) })]);
    }))]);
    // The gamepad has a page of its own (below): the way there.
    const pad = UI.card(tr('Gamepad'), [UI.row(tr('Phone as a gamepad'), tr('Its sticks and buttons, the controller games see, and more'), [UI.button(tr('Open'), () => UI.go('gamepad'))])]);
    body.append(note, can, card, pad);
    return (s) => {
      const r = s.remote || {};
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

UI.tab({
  id: 'gamepad',
  group: 'Input',
  order: 29,
  title: tr('Gamepad'),
  icon: 'pad',
  color: 'linear-gradient(#ffc78a, #f0924a)',
  desc: tr('Use the phone as this computer’s gamepad.'),
  for: ['android', 'ios'],
  badge: (s) => (s.remote && s.remote.allow && s.remote.pad && s.remote.pad.live ? 'on' : ''),
  build(body) {
    const how = UI.row(tr('On {name}'), tr('Open TwinDesk › Remote there, then Gamepad. Its keys are set there'));
    const offRow = UI.row(tr('Remote is off'), tr('The gamepad is part of the phone’s Remote page'), [UI.button(tr('Turn on'), () => UI.api.setRemote({ allow: true }))]);
    const padSwitch = UI.switch((v) => UI.api.setRemote({ pad: v }), { label: tr('Real gamepad') });
    const padRow = UI.row(tr('Real gamepad'), '', [padSwitch]);
    const padNote = UI.note('info', '');
    // Which controller games see (#266): some take only a PlayStation one.
    const kindSel = UI.pictures([{ value: 'xbox', pic: 'pad-xbox', label: tr('Xbox 360 controller') }, { value: 'ds4', pic: 'pad-ds4', label: tr('PlayStation (DualShock 4)') }], (v) => UI.api.setRemote({ padKind: v }), tr('Controller'));
    const kindRow = UI.row(tr('Controller'), tr('For games that take only a PlayStation controller. Nintendo controllers can’t be made here'), [kindSel]);
    const padCard = UI.card(tr('Gamepad'), [padRow, kindRow, padNote]);
    body.append(UI.card(tr('Phone as a gamepad'), [offRow, how]), padCard);
    return (s) => {
      const r = s.remote || {};
      offRow.hidden = !s.remote || !!r.allow;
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
    };
  },
});

})();
