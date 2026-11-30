// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera and controllers › Controllers (Multi-device, shared/pad-share.js): this computer's controller played on
// another computer, and other computers' controllers here as a real Xbox 360 or DualShock 4 controller.
// The controller is read here, in this window (the Gamepad API), only while it is sent somewhere and the window
// is open; nothing polls otherwise.
//   const p = UI.padCard(); body.append(p.el); p.update(state)
'use strict';

(function () {
  const t = (k, v) => I18n.t(k, v);
  // Standard Gamepad buttons → remote.pad bits 0..13: A B X Y LB RB Back Start L3 R3 Up Down Left Right.
  const BTN = [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15];
  let sending = false;
  let raf = 0;
  let padName = '';
  const firstPad = () => [...(navigator.getGamepads ? navigator.getGamepads() : [])].find(Boolean) || null;

  function poll() {
    raf = 0;
    if (!sending) return;
    const g = firstPad();
    if (g) {
      let b = 0;
      BTN.forEach((k, i) => { if (g.buttons[k] && g.buttons[k].pressed) b |= 1 << i; });
      const val = (i) => (g.buttons[i] ? g.buttons[i].value : 0);
      UI.api.padState({ b, lx: g.axes[0] || 0, ly: g.axes[1] || 0, rx: g.axes[2] || 0, ry: g.axes[3] || 0, lt: val(6), rt: val(7) });
    }
    raf = requestAnimationFrame(poll);
  }
  function setSending(on) {
    sending = on;
    if (on && !raf) raf = requestAnimationFrame(poll);
  }

  UI.padCard = () => {
    let last = null;
    const toSel = UI.select([{ value: '', label: t('Nobody') }], (v) => UI.api.setPads({ to: v }));
    const toRow = UI.row(t('Play this computer’s controller on'), '', [toSel.el]);
    const recvSw = UI.switch((v) => UI.api.setPads({ receive: v }), { label: t('Let other computers’ controllers play here') });
    const recvRow = UI.row(t('Let other computers’ controllers play here'), t('Games here see an Xbox 360 or DualShock 4 controller. The driver is installed the first time.'), [recvSw]);
    const kindSel = UI.select([{ value: 'xbox', label: 'Xbox 360' }, { value: 'ds4', label: 'DualShock 4' }], (v) => UI.api.setPads({ kind: v }));
    const kindRow = UI.row(t('Shows up as'), '', [kindSel.el]);
    const card = UI.card(t('Controllers'), [toRow, recvRow, kindRow], { cls: 'keep-on' });
    const redraw = () => { padName = (firstPad() || {}).id || ''; if (last) paint(last); };
    window.addEventListener('gamepadconnected', redraw);
    window.addEventListener('gamepaddisconnected', redraw);

    function paint(s) {
      const p = s.pads;
      const peers = (s.peers || []).filter((d) => d && d.id && !/^(android|ios)$/.test(d.os || ''));
      toSel.options([{ value: '', label: t('Nobody') }, ...peers.map((d) => ({ value: d.id, label: d.name + (d.connected ? '' : ' (' + t('not connected') + ')') }))]);
      toSel.set(p.to || '');
      const pad = firstPad();
      padName = pad ? pad.id.replace(/\s*\(.*$/, '') : '';
      toRow.setHint(!p.to ? (padName ? t('Found: {name}', { name: padName }) : t('Plug in a controller and press a button'))
        : !padName ? t('Plug in a controller and press a button. It plays there while this window is open')
          : t('{name} plays there while this window is open', { name: padName }));
      setSending(!!p.to);
      recvRow.hidden = !p.canReceive;
      kindRow.hidden = !p.canReceive || !p.receive;
      recvSw.set(!!p.receive);
      kindSel.set(p.kind || 'xbox');
      const from = p.playing && (s.peers || []).find((d) => d.id === p.playing);
      recvRow.setHint(p.busy ? t(p.busy) : p.message ? p.message
        : from ? t('{name}’s controller is playing here', { name: from.name })
          : t('Games here see an Xbox 360 or DualShock 4 controller. The driver is installed the first time.'));
    }

    return {
      el: card,
      update(s) {
        last = s;
        card.hidden = !s.pads;
        if (s.pads) paint(s);
        else setSending(false);
      },
    };
  };
})();
