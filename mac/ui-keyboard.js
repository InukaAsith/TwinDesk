// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keyboard tab: keyboard sharing switch, the hotkey (double-tap = mouse and keyboard back here),
// keyboard-only switching with the hotkey, Ctrl <-> Cmd mapping (only between a Mac and a PC).
'use strict';

UI.tab({
  id: 'keyboard',
  group: 'Input',
  order: 30,
  for: ['computer', 'android', 'tv'], // iOS takes no mouse or keyboard from an app (shared/ui/ui-kinds.js)
  title: I18n.t('Keyboard'),
  desc: I18n.t('Type on whichever computer the pointer is on.'),
  color: 'linear-gradient(#d1d1d6, #8e8e93)',
  master: { get: (s) => s.kvm && s.kvm.keyboard, set: (v) => UI.api.setKvm({ keyboard: v }) },
  badge: (s) => (s.kvm && s.kvm.keyboard ? 'on' : ''),
  build(body) {
    const { el, api } = UI;
    const status = UI.note('info', '', { literal: true });
    // The hotkey itself (double-tap: cursor sharing on or off) is on the Mouse page. Here only its use for
    // the keyboard alone, one-to-one: in Multi-device the keyboard follows the selected device.
    // Cursor sharing off by its switch or the hotkey (kvm.linked) leaves kvm.mouse on: keyboard-only
    // switching needs the keyboard shared and only the cursor off, so turning it on swaps one for the other.
    let cursorOff = false;
    const switchSw = UI.switch((v) => api.setKvm(v && cursorOff ? { hotkeySwitch: true, mouse: false, shared: true } : { hotkeySwitch: v }), { label: I18n.t('Switch the keyboard with the mouse sharing shortcut') });
    const switchRow = UI.row(I18n.t('Switch the keyboard with the mouse sharing shortcut'), '', [switchSw], { literalHint: true });
    const swap = UI.switch((v) => api.setKeys({ swapCtrlCmd: v }), { label: I18n.t('Swap Ctrl and Command') });
    const shortcutsRow = UI.row(I18n.t('Shortcuts on {name}'), I18n.t('⌘ works as Ctrl, so ⌘C copies there'));
    const swapRow = UI.row(I18n.t('Ctrl works as ⌘'), I18n.t('So Ctrl+C copies here'), [swap]);
    const otherHotkey = UI.row(I18n.t('Hotkey on {name}'), '', [], { literalHint: true });

    const switchCard = UI.card(I18n.t('Keyboard switching'), [switchRow], { cls: 'keep-on' });
    const jump = UI.jumpCard ? UI.jumpCard() : null; // Multi-device: Jump to a device (shared/ui/ui-jump.js)
    body.append(
      status,
      switchCard,
      UI.pair(UI.dir('m2w', [shortcutsRow]), UI.dir('w2m', [otherHotkey, swapRow])),
      ...(jump ? [jump.el] : []),
    );
    const modMap = UI.modMapCard ? UI.modMapCard() : null; // Key presets (shared/ui/ui-key-presets.js)
    if (modMap) body.append(modMap.el);

    // Multi-device: which device's mouse and keyboard goes to which (shared/ui/ui-matrix.js), as on Clipboard.
    const grid = window.MeshMatrix ? MeshMatrix.create({ feature: 'cursor', toggle: (id, f, dir, on) => UI.api.setConsent(id, f, dir, on) }) : null;
    const gridCard = grid ? UI.card(I18n.t('Devices'), [grid.el]) : null;
    if (gridCard) body.append(gridCard);
    return (s) => {
      if (gridCard) { gridCard.hidden = !s.mesh; if (s.mesh) grid.render(s.matrix); }
      if (jump) jump.update(s);
      if (!s.kvm) return;
      if (modMap) modMap.update(s);
      const p = UI.peer(s);
      const [kind, text] = UI.kvmStatus(s);
      status.className = `note ${kind}`;
      status.set(text);
      switchCard.hidden = !!s.mesh; // Multi-device: not offered
      // Keyboard-only switching exists only while the pointer isn't shared (Cursor off, either way).
      cursorOff = !s.kvm.mouse || s.kvm.linked === false;
      switchSw.set(s.kvm.hotkeySwitch && !s.kvm.mouse);
      switchSw.disable(!cursorOff);
      switchRow.setHint(!cursorOff ? I18n.t('Only while mouse sharing is off') : I18n.t('Double-tap the shortcut to type on {device} and back', { device: p.name }));
      // Ctrl/Cmd swapping only between a Mac and a PC or Linux.
      shortcutsRow.hidden = p.same;
      swapRow.hidden = p.same;
      swap.set(s.keys && s.keys.swapCtrlCmd);
      otherHotkey.setHint(I18n.t('Set in TwinDesk on {device}', { device: p.name }));
    };
  },
});
