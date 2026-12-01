// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera & Controller › Controller (shared/pad-share.js), one-to-one and Multi-device.
//   Send: the controllers this computer sees (the Gamepad API shows one once a button is pressed), which one
//   to share, and the computers it plays on (several at once in Multi-device).
//   Receive: the controllers other computers share with this one; the one picked plays here as an Xbox 360
//   or DualShock 4 controller (Windows: the ViGEmBus driver, Install puts it in; Linux: uinput). A Mac can't
//   receive one: it says so.
// The chosen controller is read here, in this window, only while it's shared and the window is open.
//   const p = UI.padCard(); body.append(...p.cards); p.update(state)
'use strict';

(function () {
  const t = (k, v) => I18n.t(k, v);
  const plat = /^Mac/.test(navigator.platform) ? 'mac' : /^Win/.test(navigator.platform) ? 'win' : 'linux';
  // Standard Gamepad buttons → remote.pad bits 0..13: A B X Y LB RB Back Start L3 R3 Up Down Left Right.
  const BTN = [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15];
  let sending = false;
  let raf = 0;
  let want = ''; // the chosen controller's id ('' the first one)
  const pads = () => [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean);
  const chosen = () => { const all = pads(); return all.find((g) => g.id === want) || (want ? null : all[0]) || null; };
  const short = (id) => String(id || '').replace(/\s*\(.*$/, '').trim() || t('Controller');

  function poll() {
    raf = 0;
    if (!sending) return;
    const g = chosen();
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
    let namedAs = null;
    let devKey = '';

    // ---- send ----
    const padSel = UI.select([], (v) => { want = v; UI.api.setPads({ pad: v, padName: short(v) }); });
    padSel.el.setAttribute('aria-label', t('Controller'));
    const padRow = UI.row(t('Controller to share'), '', [padSel.el]);
    const devBox = UI.el('div', { class: 'pad-devs' });
    const devRow = UI.row(t('Plays on'), t('Each computer it’s shared with sees it as its own controller'), []);
    const sendCard = UI.card(t('Share a controller'), [padRow, devRow, devBox], { cls: 'keep-on' });

    // ---- receive ----
    const macNote = UI.note('info', t('A Mac can’t receive a controller: macOS has no virtual controller driver. It can share its own with Windows and Linux.'));
    const recvSw = UI.switch((v) => UI.api.setPads({ receive: v }), { label: t('Let a shared controller play here') });
    const recvRow = UI.row(t('Let a shared controller play here'), t('Games here see an Xbox 360 or DualShock 4 controller'), [recvSw.el || recvSw]);
    const fromSel = UI.select([], (v) => UI.api.setPads({ from: v }));
    fromSel.el.setAttribute('aria-label', t('Plays here'));
    const fromRow = UI.row(t('Plays here'), t('Only one controller plays here at a time'), [fromSel.el]);
    const kindSel = UI.select([{ value: 'xbox', label: 'Xbox 360' }, { value: 'ds4', label: 'DualShock 4' }], (v) => UI.api.setPads({ kind: v }));
    const kindRow = UI.row(t('Shows up as'), '', [kindSel.el]);
    const installBtn = UI.button(plat === 'win' ? t('Install driver') : t('Set up'), () => UI.api.setPads({ install: true }));
    const driverRow = UI.row(t('Virtual controller'), '', [installBtn]);
    const recvCard = UI.card(t('Receive a controller'), [macNote, recvRow, fromRow, kindRow, driverRow], { cls: 'keep-on' });

    const redraw = () => { if (last) paint(last); };
    window.addEventListener('gamepadconnected', redraw);
    window.addEventListener('gamepaddisconnected', redraw);

    function paint(s) {
      const p = s.pads;
      want = p.pad || '';
      // Controllers here.
      const all = pads();
      padSel.options(all.length ? all.map((g) => ({ value: g.id, label: short(g.id) })) : [{ value: '', label: t('None found') }]);
      padSel.set(chosen() ? chosen().id : '');
      padSel.el.disabled = !all.length;
      padRow.setHint(all.length ? t('{count} found. Press a button on another to list it too', { count: all.length }) : t('Plug in a controller and press a button on it'));
      const g = chosen();
      const name = g ? short(g.id) : '';
      if (name && name !== namedAs) { namedAs = name; UI.api.setPads({ padName: name }); } // what the others see it as
      // Where it plays: one switch per computer (one in one-to-one).
      const devs = p.devices || [];
      const dk = JSON.stringify([devs, p.to]);
      if (dk !== devKey) {
        devKey = dk;
        devBox.replaceChildren(...(devs.length ? devs.map((d) => {
          const sw = UI.switch((v) => UI.api.setPads({ to: v ? [...new Set([...(p.to || []), d.id])] : (p.to || []).filter((x) => x !== d.id) }), { label: d.name });
          sw.set((p.to || []).includes(d.id));
          return UI.row(d.name, d.connected ? '' : t('Not connected'), [sw.el], { literal: true });
        }) : [UI.el('div', { class: 'pad-empty', text: t('No computer to share it with yet') })]));
      }
      devRow.hidden = !devs.length;
      setSending(!!(p.on && (p.to || []).length));
      // Receive.
      const can = !!p.canReceive;
      macNote.hidden = can;
      recvRow.hidden = fromRow.hidden = kindRow.hidden = driverRow.hidden = !can;
      if (can) {
        recvSw.set(!!p.receive);
        const offers = p.offers || [];
        fromSel.options([{ value: '', label: t('The first one that plays') },
          ...offers.map((o) => ({ value: o.from, label: t('{controller} on {device}', { controller: o.name, device: o.device || t('another computer') }) })),
          ...(p.from && !offers.some((o) => o.from === p.from) ? [{ value: p.from, label: t('A computer not sharing now') }] : [])]);
        fromSel.set(p.from || '');
        fromRow.setHint(!offers.length ? t('No controller is shared with this computer now') : t('Only one controller plays here at a time'));
        fromRow.hidden = !p.receive;
        kindRow.hidden = !p.receive;
        kindSel.set(p.kind || 'xbox');
        const from = p.playing && (offers.find((o) => o.from === p.playing) || {});
        recvRow.setHint(p.busy ? t(p.busy) : p.message ? p.message
          : from ? t('{controller} on {device} is playing here', { controller: from.name || t('Controller'), device: from.device || t('another computer') })
            : t('Games here see an Xbox 360 or DualShock 4 controller'));
        driverRow.hidden = p.driver === 'ready';
        installBtn.disabled = !!p.busy;
        driverRow.setHint(p.driver === 'missing' || !p.driver
          ? (plat === 'win' ? t('Needs the ViGEmBus driver (free, signed). Install asks once for permission') : t('Needs access to /dev/uinput. Set up asks once for permission'))
          : t(p.driver));
      }
    }

    return {
      cards: [sendCard, recvCard],
      el: sendCard,
      update(s) {
        last = s;
        // Computers only: with an Android phone, an iPhone or iPad (or a TV) in session, the Controller tab is gone.
        const phone = !!(UI.deviceKind && UI.deviceKind(s) !== 'computer');
        sendCard.hidden = recvCard.hidden = !s.pads || phone;
        if (s.pads && !phone) paint(s);
        else if (!s.pads) setSending(false); // a controller already shared to computers keeps playing while a phone is shown
      },
    };
  };
})();
