// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mirroring (Mac, PC and Linux), once on the Phone page: the phone's screen in a window, what's open here,
// and how phone windows look and behave (sound, picture, controls, keys). Its Apps page is the Phone apps
// plugin's (shared/plugins/phone-apps/ui.js).
// Only while an Android phone is connected (an iPhone's or iPad's screen: shared/ui-ios-screen.js).
// Mirroring goes through ADB (wireless debugging) or Native (the phone shares its screen itself:
// shared/nativescreen.js).
'use strict';

(function () {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

  const mac = /Mac/.test(navigator.platform);
  const linux = /Linux/.test(navigator.platform);
  const here = mac ? tr('this Mac') : linux ? tr('this computer') : tr('this PC');
  const isPhone = (s) => !!(s && s.phone && s.phone.connected);

  // Wireless debugging isn't ready: one line, with the way to Connection. used(s): it's needed here.
  const needAdb = (hint, used = () => true) => {
    const row = UI.row(tr('Wireless debugging isn’t set up'), hint, [UI.button(tr('Set Up'), () => UI.go('connection'), 'small primary')]);
    const card = UI.card('', [row]);
    return { el: card, update(s) { const br = (s.phone || {}).bridge || {}; card.hidden = br.state === 'ready' || !used(s); row.setHint(br.state === 'connecting' ? tr('Connecting to the phone’s wireless debugging…') : hint); } };
  };

  UI.tab({
    id: 'mirror',
    order: 9,
    title: tr('Mirroring'),
    icon: 'phone',
    color: 'linear-gradient(#64d2ff, #0a84ff)',
    desc: tr('The phone’s screen in a window, with touch, mouse and keyboard.'),
    for: ['android'], // an iPhone's or iPad's: shared/ui-ios-screen.js
    hidden: (s) => !isPhone(s) || (!!window.TdPlugin && !window.TdPlugin('phone-screen').running(s)), // no phone, or the Phone screen plugin off
    build(body) {
      const { el, api } = UI;
      // Auto, Full (ADB) or Limited (Native: settings.phone.mirror 'auto' | 'adb' | 'native'): the bridge says which it is now.
      const adb = needAdb(tr('Mirroring in Full (ADB) needs it. Set it up once on the Connection page, or choose Limited.'), (s) => ((s.phone || {}).bridge || {}).mirror !== 'native');
      const mode = UI.segmented([{ value: 'auto', label: tr('Auto') }, { value: 'adb', label: tr('Full (ADB)') }, { value: 'native', label: tr('Limited') }], (v) => api.setPhone({ mirror: v }));
      mode.el.setAttribute('aria-label', tr('Show the screen through'));
      const modeRow = UI.row(tr('Show the screen through'), '', [mode.el]);
      const showBtn = UI.button(tr('Show Phone Screen'), () => api.phoneScreen(true), 'primary');
      const showRow = UI.row(tr('Phone screen'), tr('Opens in its own window. Close it any time; the phone keeps running.'), [showBtn]);
      // Two phones or more (Multi-device on the Mac): which one this page is for (#263).
      const pick = api.phonePick ? UI.select([], (v) => api.phonePick(v)) : null;
      if (pick) pick.el.setAttribute('aria-label', tr('Phone'));
      const pickRow = pick && typeof pick.options === 'function' ? UI.row(tr('Phone'), tr('Which phone Show Phone Screen opens, and this page shows'), [pick.el]) : null;
      if (pickRow) pickRow.hidden = true;
      const winList = el('div');
      const winCard = UI.card(tr('Open on {computer}', { computer: here }), [winList]);

      const sound = UI.switch((v) => api.setPhone({ sound: v }), { label: tr('Phone sound') });
      const quality = UI.select([
        { value: '4', label: tr('Data saver · 4 Mb/s') }, { value: '8', label: tr('Balanced · 8 Mb/s') },
        { value: '16', label: tr('Sharp · 16 Mb/s') }, { value: '24', label: tr('Sharpest · 24 Mb/s') },
      ], (v) => api.setPhone({ bitrateMbps: Number(v) }));
      quality.el.setAttribute('aria-label', tr('Picture quality'));
      // Full (ADB) over Wi-Fi: past adbd straight to this computer (scrcpy.js; settings.phone.direct, off
      // by default: adb's forward as before), and the encoder's low-latency profile (settings.phone.lowLatency).
      const direct = UI.switch((v) => api.setPhone({ direct: v }), { label: tr('Skip adbd') });
      const lowLatency = UI.switch((v) => api.setPhone({ lowLatency: v }), { label: tr('Low latency') });
      const rows = [
        UI.row(tr('Play phone sound here'), tr('Android 11 or later'), [sound]),
        UI.row(tr('Picture quality'), tr('For the phone screen and app windows'), [quality]),
        UI.row(tr('Skip adbd'), tr('Over Wi-Fi, the picture, sound and input go straight to this computer, encrypted, instead of through wireless debugging. Falls back on its own if the phone can’t be reached'), [direct]),
        UI.row(tr('Low latency'), tr('The phone’s encoder sends each frame as soon as it’s ready. Some phones ignore it'), [lowLatency]),
      ];
      // Windows: Back, Home, Recents and Notifications in the title bar, as on the Mac; Side panel
      // (off) puts all the buttons down the right of each phone window instead (settings.phone.controls).
      let controls = null;
      if (!mac && !linux) {
        controls = UI.switch((v) => api.setPhone({ controls: v ? 'side' : 'top' }), { label: tr('Side panel') });
        rows.push(UI.row(tr('Side panel'), tr('All the buttons down the right of each phone window: volume, rotate, screenshot and more. Off: Back, Home, Recents and Notifications in the title bar.'), [controls]));
      }
      let enterSends = null, enterAll = null, enterAllRow = null, arrowSwipe = null, hover = null;
      {
        enterSends = UI.switch((v) => api.setPhone({ enterSends: v }), { label: tr('{key} sends messages', { key: mac ? 'Return' : 'Enter' }) });
        rows.push(UI.row(tr('{key} sends messages', { key: mac ? 'Return' : 'Enter' }), tr('In WhatsApp, Instagram and Telegram. {shortcut} adds a new line.', { shortcut: mac ? '⇧Return' : 'Shift+Enter' }), [enterSends]));
        // Every other app too (#359): the phone's Accessibility finds the field's Send or its Enter action.
        enterAll = UI.switch((v) => api.setPhone({ enterAll: v }), { label: tr('In every app') });
        enterAllRow = UI.row(tr('In every app'), tr('{key} sends or searches in any app: comments, chats, search boxes. Needs TwinDesk’s Accessibility service on the phone.', { key: mac ? 'Return' : 'Enter' }), [enterAll]);
        rows.push(enterAllRow);
        arrowSwipe = UI.switch((v) => api.setPhone({ arrowSwipe: v }), { label: tr('Arrow keys swipe') });
        rows.push(UI.row(tr('Arrow keys swipe'), tr('Up and down through feeds and Shorts, left and right through pages. Off: arrows move the text cursor.'), [arrowSwipe]));
        hover = UI.switch((v) => api.setPhone({ hover: v }), { label: tr('Mouse hover') });
        rows.push(UI.row(tr('Mouse hover'), tr('Apps on the phone see the pointer pass over them, as with a mouse plugged in. Off: only clicks and drags reach the phone.'), [hover]));
      }
      // The phone's own screen stays dark while an app window is open (settings.phone.keepPanelOff, #247).
      let keepOff = null;
      if (mac) {
        keepOff = UI.switch((v) => api.setPhone({ keepPanelOff: v }), { label: tr('Keep phone screen off while using apps') });
        rows.push(UI.row(tr('Keep phone screen off while using apps'), tr('Opening from sleep can briefly light the phone, and the phone may require an unlock.'), [keepOff]));
      }
      // The phone screen window's Rotate and screen off, here rather than in its title bar (Windows'
      // side panel has them too).
      let rotateBtn = null, screenOff = null, rotateRow = null, offRow = null;
      if (api.phoneScreenAct) {
        rotateBtn = UI.button(tr('Rotate'), () => api.phoneScreenAct('rotate'), 'small');
        rotateRow = UI.row(tr('Rotate the phone screen'), '', [rotateBtn]);
        screenOff = UI.switch(() => api.phoneScreenAct('screenPower'), { label: tr('Phone screen off') });
        offRow = UI.row(tr('Phone screen off'), '', [screenOff]);
        rows.push(rotateRow, offRow);
      }
      const optsCard = UI.card(tr('Phone windows'), rows);
      const kbRow = UI.row(tr('Mouse and keyboard'), tr('Push the pointer past the screen edge to use the phone.'), [UI.button(tr('Mouse Settings'), () => UI.go('cursor'), 'small')]);

      body.append(UI.card('', [modeRow]), adb.el, UI.card('', pickRow ? [pickRow, showRow] : [showRow]), winCard, UI.card('', [kbRow]), optsCard); // the settings last

      let winKey = '';
      return (s) => {
        adb.update(s);
        const ph = s.phone || {};
        const br = ph.bridge || {};
        if (pickRow) {
          const list = Array.isArray(ph.phones) ? ph.phones : [];
          pickRow.hidden = list.length < 2;
          pick.options(list.map((p) => ({ value: p.id, label: p.name || p.id })));
          if (ph.activeId) pick.set(ph.activeId);
        }
        const native = br.mirror === 'native';
        mode.set(br.mirrorMode || (native ? 'native' : 'adb'));
        const ready = br.state === 'ready';
        const name = (ph.connected && ph.connected.name) || tr('the phone');
        // The phone it opens, by name (Multi-device: the one picked at the top, or above).
        const scrLabel = ph.connected && ph.connected.name ? tr('{name}’s screen', { name: ph.connected.name }) : tr('Phone screen');
        if (showRow.label.textContent !== scrLabel) showRow.label.textContent = scrLabel;
        modeRow.setHint(br.mirrorMode === 'native' && !br.nativeMirror ? tr('Update TwinDesk on {phone} to share its screen without wireless debugging', { phone: name })
          : br.mirrorMode === 'auto' ? (native ? tr('Auto: Limited until wireless debugging is set up') : tr('Auto: Full (ADB), wireless debugging is ready'))
            : native ? tr('Limited: {phone} shares its screen itself. Tap Start there each time. Touch and typing need the full app’s Accessibility; no dragging in steps, hover or pinch', { phone: name })
              : tr('Full (ADB): through wireless debugging, with full touch, keys and sound') + (ready ? '' : tr(' (not set up yet)')));
        showBtn.disabled = native ? !br.nativeMirror || UI.onBle(s) : !ready;
        showRow.setHint(native && UI.onBle(s) ? tr('Screens need Wi-Fi: {phone} is connected through Bluetooth', { phone: name })
          : tr('Opens in its own window. Close it any time; the phone keeps running.'));
        const st = ph.settings || {};
        sound.set(!!st.sound);
        quality.set(String(st.bitrateMbps || 8));
        direct.set(!!st.direct);
        lowLatency.set(!!st.lowLatency);
        if (controls) controls.set(st.controls === 'side');
        if (enterSends) enterSends.set(st.enterSends !== false);
        if (enterAll) { enterAll.set(st.enterAll === true); enterAllRow.hidden = st.enterSends === false; }
        if (arrowSwipe) arrowSwipe.set(st.arrowSwipe === true);
        if (hover) hover.set(st.hover !== false);
        if (keepOff) keepOff.set(st.keepPanelOff === true);
        const wins = br.windows || [];
        if (rotateBtn) {
          const scr = wins.find((w) => w.kind === 'screen');
          rotateBtn.disabled = !scr;
          rotateRow.setHint(scr ? tr('Turns the open phone screen window') : tr('Show the phone screen first'));
          screenOff.set(!!(scr && scr.screenOff));
          screenOff.disable(!scr || !!scr.native);
          offRow.setHint(!scr ? tr('Show the phone screen first')
            : scr.native ? tr('Needs Full (ADB)')
              : tr('The phone’s own screen goes dark; it keeps showing here, and saves the battery'));
        }
        winCard.hidden = !wins.length;
        const wk = JSON.stringify(wins);
        if (wk !== winKey) {
          winKey = wk;
          winList.replaceChildren(...wins.map((w, i) => {
            const close = UI.button(tr('Close'), () => api.phoneCloseView(w.id), 'small');
            const r = UI.row(w.kind === 'screen' ? tr('Phone screen') : w.title, w.kind === 'screen' ? tr('Mirror') : w.app, [close], { literal: true });
            r.label.id = 'mirror-win-' + i; // Close, read with the window it closes
            close.setAttribute('aria-describedby', r.label.id);
            return r;
          }));
        }
      };
    },
  });
})();
