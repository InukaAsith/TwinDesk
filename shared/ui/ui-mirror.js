// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mirroring and Apps (Mac, PC and Linux), the phone's two pages that were on the Phone page:
//   Mirroring: the phone's screen in a window, what's open here, and how phone windows look and
//   behave (sound, picture, controls, keys).
//   Apps: the phone's apps, each opened in a window of its own, and Install Apps (.apk files over ADB).
// Only while an Android phone is connected (an iPhone's or iPad's screen: shared/ui/ui-ios-screen.js).
// Mirroring goes through ADB (wireless debugging) or Native (the phone shares its screen itself:
// shared/nativescreen.js); phone apps in windows need ADB.
'use strict';

(function () {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

  const mac = /Mac/.test(navigator.platform);
  const linux = /Linux/.test(navigator.platform);
  const here = mac ? tr('this Mac') : linux ? tr('this computer') : tr('this PC');
  const isPhone = (s) => !!(s && s.phone && s.phone.connected);

  // Wireless debugging isn't ready: one line, with its popup (shared/ui/ui-android.js). used(s): it's needed here.
  const needAdb = (hint, used = () => true) => {
    const row = UI.row(tr('Wireless debugging isn’t set up'), hint, [UI.button(tr('Set Up'), () => UI.adbSetup(), 'small primary')]);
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
    for: ['android', 'tv'], // an iPhone's or iPad's: shared/ui/ui-ios-screen.js
    hidden: (s) => !isPhone(s),
    build(body) {
      const { el, api } = UI;
      // Auto, Full (ADB) or Limited (Native: settings.phone.mirror 'auto' | 'adb' | 'native'): the bridge says which it is now.
      const adb = needAdb(tr('Mirroring in Full (ADB) needs it, once. Or choose Limited under Connection.'), (s) => ((s.phone || {}).bridge || {}).mirror !== 'native');
      const mode = UI.segmented([{ value: 'auto', icon: 'refresh', label: tr('Auto') }, { value: 'adb', icon: 'terminal', label: tr('Full (ADB)') }, { value: 'native', icon: 'phone', label: tr('Limited') }], (v) => api.setPhone({ mirror: v }));
      const modeRow = UI.row(tr('Show the screen through'), '', [mode.el]);
      const showBtn = UI.button(tr('Show Phone Screen'), () => api.phoneScreen(true), 'primary');
      const big = el('div', { class: 'mi-name', attrs: { 'data-literal': '' } });
      const state = el('div', { class: 'hint mi-state', attrs: { role: 'status' } });
      const dot = el('i', { class: 'mi-dot', attrs: { 'aria-hidden': 'true' } });
      const facts = el('div', { class: 'mi-facts', attrs: { 'data-literal': '' } });
      // First on the page: whose screen, whether it can be shown, how it comes here, and the button.
      const hero = UI.card('', [el('div', { class: 'mi-hero' }, [
        el('div', { class: 'device phone mi-phone', attrs: { 'aria-hidden': 'true' } }),
        el('div', { class: 'mi-text' }, [big, el('div', { class: 'mi-line' }, [dot, state]), facts]), showBtn])], { cls: 'keep-on' });
      // Two phones or more (Multi-device on the Mac): which one this page is for (#263).
      const pick = api.phonePick ? UI.select([], (v) => api.phonePick(v)) : null;
      const pickRow = pick && typeof pick.options === 'function' ? UI.row(tr('Phone'), tr('Which phone Show Phone Screen opens, and this page shows'), [pick.el]) : null;
      if (pickRow) pickRow.hidden = true;
      const winList = el('div');
      const winCard = UI.card(tr('Open on {computer}', { computer: here }), [winList]);

      const sound = UI.switch((v) => api.setPhone({ sound: v }), { label: tr('Phone sound') });
      const quality = UI.select([
        { value: '4', label: tr('Data saver · 4 Mb/s') }, { value: '8', label: tr('Balanced · 8 Mb/s') },
        { value: '16', label: tr('Sharp · 16 Mb/s') }, { value: '24', label: tr('Sharpest · 24 Mb/s') },
      ], (v) => api.setPhone({ bitrateMbps: Number(v) }));
      // Full (ADB) over Wi-Fi: past adbd straight to this computer (scrcpy.js; settings.phone.direct, off
      // by default: adb's forward as before), and the encoder's low-latency profile (settings.phone.lowLatency).
      const direct = UI.switch((v) => api.setPhone({ direct: v }), { label: tr('Skip adbd') });
      const lowLatency = UI.switch((v) => api.setPhone({ lowLatency: v }), { label: tr('Low latency') });
      // TwinDesk 4: who sends the phone's screen and apps here (settings.phone.engine).
      const engine = UI.select([{ value: '', label: 'scrcpy' }, { value: 'own', label: tr('TwinDesk, new') }], (v) => api.setPhone({ engine: v }));
      const engineRow = UI.row(tr('Sent by'), tr('TwinDesk sends the picture over UDP on Wi-Fi: less delay when the network is busy. Needs TwinDesk on the phone. Where it can’t, scrcpy takes over. For windows opened from now on.'), [engine]);
      const fps = UI.select([{ value: '120', label: tr('120 fps') }, { value: '60', label: tr('60 fps') }, { value: '30', label: tr('30 fps, lighter') }], (v) => api.setPhone({ fps: Number(v) }));
      const fpsRow = UI.row(tr('Frame rate'), tr('120 fps is smoother where the phone’s screen runs at 120 Hz. It takes more of its battery. For windows opened from now on.'), [fps]); // TwinDesk 4
      const soundRow = UI.row(tr('Play phone sound here'), tr('Android 11 or later'), [sound]);
      const directRow = UI.row(tr('Skip adbd'), tr('Over Wi-Fi, the picture, sound and input go straight to this computer, encrypted, instead of through wireless debugging. Falls back on its own if the phone can’t be reached'), [direct]);
      const video = [
        UI.row(tr('Picture quality'), tr('For the phone screen and app windows'), [quality]),
        fpsRow,
        UI.row(tr('Low latency'), tr('The phone’s encoder sends each frame as soon as it’s ready. Some phones ignore it'), [lowLatency]),
      ];
      const input = [], keys = [], display = [];
      // Windows: Back, Home, Recents and Notifications in the title bar, as on the Mac; Side panel
      // (off) puts all the buttons down the right of each phone window instead (settings.phone.controls).
      let controls = null;
      if (!mac && !linux) {
        controls = UI.switch((v) => api.setPhone({ controls: v ? 'side' : 'top' }), { label: tr('Side panel') });
        display.push(UI.row(tr('Side panel'), tr('All the buttons down the right of each phone window: volume, rotate, screenshot and more. Off: Back, Home, Recents and Notifications in the title bar.'), [controls]));
      }
      let enterSends = null, enterAll = null, enterAllRow = null, arrowSwipe = null, hover = null, hopWake = null, wakeRow = null;
      {
        enterSends = UI.switch((v) => api.setPhone({ enterSends: v }), { label: tr('{key} sends messages', { key: mac ? 'Return' : 'Enter' }) });
        keys.push(UI.row(tr('{key} sends messages', { key: mac ? 'Return' : 'Enter' }), tr('In WhatsApp, Instagram and Telegram. {shortcut} adds a new line.', { shortcut: mac ? '⇧Return' : 'Shift+Enter' }), [enterSends]));
        // Every other app too (#359): the phone's Accessibility finds the field's Send or its Enter action.
        enterAll = UI.switch((v) => api.setPhone({ enterAll: v }), { label: tr('In every app') });
        enterAllRow = UI.row(tr('In every app'), tr('{key} sends or searches in any app: comments, chats, search boxes. Needs TwinDesk’s Accessibility service on the phone.', { key: mac ? 'Return' : 'Enter' }), [enterAll]);
        keys.push(enterAllRow);
        arrowSwipe = UI.switch((v) => api.setPhone({ arrowSwipe: v }), { label: tr('Arrow keys swipe') });
        keys.push(UI.row(tr('Arrow keys swipe'), tr('Up and down through feeds and Shorts, left and right through pages. Off: arrows move the text cursor.'), [arrowSwipe]));
        hopWake = UI.switch((v) => api.setPhone({ hopWake: v }), { label: tr('Wake the phone when the cursor reaches it') });
        wakeRow = UI.row(tr('Wake the phone when the cursor reaches it'), tr('If it’s locked, its PIN pad opens too: type the PIN or password here and press {key}. It isn’t saved.', { key: mac ? 'Return' : 'Enter' }), [hopWake]);
        hover = UI.switch((v) => api.setPhone({ hover: v }), { label: tr('Mouse hover') });
        input.push(UI.row(tr('Mouse hover'), tr('Apps on the phone see the pointer pass over them, as with a mouse plugged in. Off: only clicks and drags reach the phone.'), [hover]));
      }
      // The phone's own screen stays dark while an app window is open (settings.phone.keepPanelOff, #247).
      let keepOff = null;
      if (mac) {
        keepOff = UI.switch((v) => api.setPhone({ keepPanelOff: v }), { label: tr('Keep phone screen off while using apps') });
        display.push(UI.row(tr('Keep phone screen off while using apps'), tr('Opening from sleep can briefly light the phone, and the phone may require an unlock.'), [keepOff]));
      }
      // The phone screen window's Rotate and screen off, here rather than in its title bar (Windows'
      // side panel has them too).
      let rotateBtn = null, screenOff = null, rotateRow = null, offRow = null;
      if (api.phoneScreenAct) {
        rotateBtn = UI.button(tr('Rotate'), () => api.phoneScreenAct('rotate'), 'small');
        rotateRow = UI.row(tr('Rotate the phone screen'), '', [rotateBtn]);
        screenOff = UI.switch(() => api.phoneScreenAct('screenPower'), { label: tr('Phone screen off') });
        offRow = UI.row(tr('Phone screen off'), '', [screenOff]);
        display.unshift(rotateRow, offRow);
      }
      const kbRow = UI.row(tr('Mouse and keyboard'), tr('Push the pointer past the screen edge to use the phone.'), [UI.button(tr('Mouse Settings'), () => UI.go('cursor'), 'small')]);

      // Unlock the phone with this computer's Touch ID or Windows Hello (shared/phonekey.js): off until turned on.
      const how = mac ? tr('Touch ID') : tr('Windows Hello');
      const finger = UI.switch((v) => api.setPhone({ fingerUnlock: v }), { label: tr('Unlock with a fingerprint') });
      const fingerRow = UI.row(tr('Unlock with a fingerprint'), '', [finger]);
      const fingerCard = UI.card('', [fingerRow]);
      if (pickRow) hero.prepend(pickRow);
      // Its settings by what they change, one group at a time.
      body.append(hero, adb.el, winCard, UI.groupedSections([
        { id: 'video', title: tr('Video and audio'), cards: [UI.card(tr('Video'), video), UI.card(tr('Audio'), [soundRow])] },
        { id: 'input', title: tr('Input'), cards: [UI.card(tr('Pointer'), [kbRow, ...input]), UI.card(tr('Keyboard'), keys)] },
        { id: 'display', title: tr('Display'), cards: display.length ? [UI.card('', display)] : [] },
        { id: 'connection', title: tr('Connection'), cards: [UI.card(tr('Method'), [modeRow]), UI.card(tr('Transport'), [engineRow, directRow])] },
        { id: 'security', title: tr('Security'), cards: [fingerCard, UI.card('', [wakeRow])] },
      ].filter((g) => g.cards.length)));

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
        const st = ph.settings || {};
        const tv = !!(UI.isTv && UI.isTv(s));
        const native = br.mirror === 'native';
        mode.set(br.mirrorMode || (native ? 'native' : 'adb'));
        const ready = br.state === 'ready';
        const name = (ph.connected && ph.connected.name) || tr(tv ? 'the TV' : 'the phone');
        showBtn.textContent = tr(tv ? 'Show TV Screen' : 'Show Phone Screen');
        soundRow.hidden = tv;
        modeRow.setHint(br.mirrorMode === 'native' && !br.nativeMirror ? tr('Update TwinDesk on {phone} to share its screen without wireless debugging', { phone: name })
          : br.mirrorMode === 'auto' ? (native ? tr('Auto: Limited until wireless debugging is set up') : tr('Auto: Full (ADB), wireless debugging is ready'))
            : native ? tr('Limited: {phone} shares its screen itself. Tap Start there each time. Touch and typing need the full app’s Accessibility; no dragging in steps, hover or pinch', { phone: name })
              : tr('Full (ADB): through wireless debugging, with full touch, keys and sound') + (ready ? '' : tr(' (not set up yet)')));
        showBtn.disabled = native ? !br.nativeMirror || UI.onBle(s) : !ready;
        const open = (br.windows || []).some((w) => w.kind === 'screen');
        const say = native && UI.onBle(s) ? tr('Screens need Wi-Fi: {phone} is connected through Bluetooth', { phone: name })
          : native ? (br.nativeMirror ? tr('Ready. Tap Start on the phone when it asks.') : tr('Update TwinDesk on {phone}', { phone: name }))
            : open ? tr('Showing now') : ready ? tr('Ready') : br.state === 'connecting' ? tr('Connecting…') : tr('Needs wireless debugging');
        if (state.textContent !== say) state.textContent = say;
        dot.className = 'mi-dot ' + (showBtn.disabled ? 'warn' : 'ok');
        big.textContent = name;
        const line = [native ? tr('Limited') : tr('Full (ADB)'), native ? '' : `${st.fps || 60} fps`, native ? '' : `${st.bitrateMbps || 8} Mb/s`, st.sound && !tv ? tr('Sound here') : ''].filter(Boolean).join(' · ');
        if (facts.textContent !== line) facts.textContent = line;
        const fg = br.finger;
        fingerCard.hidden = !fg;
        if (fg) {
          finger.set(fg.on);
          finger.disable(!fg.can && !fg.on);
          fingerRow.setHint(!fg.can ? (mac ? tr('Set up Touch ID on this Mac first') : tr('Set up Windows Hello on this PC first'))
            : !fg.on ? tr('{how} opens the phone’s screen lock: with Unlock, or when the cursor reaches it', { how })
              : !fg.phoneKnows ? tr('Update TwinDesk on {phone}', { phone: name })
                : fg.busy ? tr('Confirm with {how}…', { how })
                  : !fg.phoneOn ? tr('On {phone}, open TwinDesk › General › Unlock and turn it on there', { phone: name })
                    : !fg.set ? tr('On {phone}, open TwinDesk › General › Unlock and add this computer', { phone: name })
                      : !fg.access ? tr('Turn on TwinDesk in Accessibility on {phone}', { phone: name })
                        : !fg.local ? tr('Only on the same network, the USB cable or Bluetooth')
                          : tr('{how} unlocks {phone}. Both show the code {code}', { how, phone: name, code: fg.code }));
        }
        sound.set(!!st.sound);
        quality.set(String(st.bitrateMbps || 8));
        direct.set(!!st.direct);
        lowLatency.set(!!st.lowLatency);
        engine.set(st.engine || '');
        fps.set(String(st.fps || 60));
        engineRow.hidden = fpsRow.hidden = !((s.pcScreen && s.pcScreen.ways) || (s.sharing && s.sharing.ways));
        if (controls) controls.set(st.controls === 'side');
        if (enterSends) enterSends.set(st.enterSends !== false);
        if (enterAll) { enterAll.set(st.enterAll === true); enterAllRow.hidden = st.enterSends === false; }
        if (arrowSwipe) arrowSwipe.set(st.arrowSwipe === true);
        if (hopWake) hopWake.set(st.hopWake !== false);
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
          winList.replaceChildren(...wins.map((w) => UI.row(w.kind === 'screen' ? tr('Phone screen') : w.title, w.kind === 'screen' ? tr('Mirror') : w.app, [UI.button(tr('Close'), () => api.phoneCloseView(w.id), 'small')], { literal: true })));
        }
      };
    },
  });

  UI.tab({
    id: 'papps',
    order: 7.5,
    title: tr('Apps'),
    heading: tr('Phone apps'),
    icon: 'apps',
    color: 'linear-gradient(#5ac8fa, #007aff)',
    desc: tr('Open any phone app in its own window.'),
    for: ['android'], // an iPhone's apps can't open here (iOS gives no app them)
    hidden: (s) => !isPhone(s),
    build(body) {
      const { el, api } = UI;
      const adb = needAdb(tr('Phone apps in windows need it, once.'));
      const search = el('input', { type: 'search', placeholder: tr('Search apps'), autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': tr('Search apps') } });
      const count = el('span', { class: 'hint' });
      const grid = el('div', { class: 'app-grid' });
      const note = UI.note('info', '');
      search.oninput = () => { key = ''; UI.state && render(UI.state); };
      // Its other profiles' apps, an app's menu, Manage… and the lists of its states (shared/ui/ui-papps.js).
      // Made once the page is on the screen, so it opens as fast as it did without them.
      let more = null;
      const gridCard = el('div', { class: 'card' }, [grid]);
      if (UI.phoneAppsMore && UI.popMenu && api.phoneApps) {
        requestAnimationFrame(() => setTimeout(() => {
          more = UI.phoneAppsMore({ redraw: () => { key = ''; UI.state && render(UI.state); } });
          search.after(more.bar);
          note.after(more.note);
          gridCard.after(more.list, more.card);
          more.menus(grid, '.app-tile');
          if (UI.state) render(UI.state); // the tiles stay as they are
        }, 0));
      }
      // Install Apps (shared/apkinstall.js): .apk files from here, over ADB; only while it's ready.
      const installBtn = api.phoneInstallApps ? UI.button(tr('Install Apps'), () => api.phoneInstallApps(), 'small') : null;
      if (installBtn) installBtn.title = tr('Install Android apps (.apk) from {computer} on the phone', { computer: here });
      const share = UI.appsShare ? UI.appsShare({ compact: true }) : null; // this computer's apps on the phone (shared/ui/ui-apps-share.js)
      if (share) body.append(share.el);
      body.append(adb.el, el('div', { class: 'papps-bar' }, [search, count, installBtn].filter(Boolean)), note, gridCard);

      let key = '';
      function render(s) {
        if (share) share.update(s);
        adb.update(s);
        const ph = s.phone || {};
        const ready = (ph.bridge || {}).state === 'ready';
        const own = (UI.phoneAssets && UI.phoneAssets.apps) || [];
        const term = search.value.trim().toLowerCase();
        if (more) more.update(s, term);
        const apps = more ? more.apps(own) : own;
        gridCard.hidden = !!more && more.view !== 'apps';
        const shown = term ? apps.filter((a) => a.name.toLowerCase().includes(term)) : apps;
        count.textContent = apps.length && !gridCard.hidden ? tr(term ? '{shown} of {total}' : '{total} apps', { shown: shown.length, total: apps.length }) : '';
        const inst = (ph.bridge || {}).appInstall;
        const busy = !!(inst && inst.state === 'installing');
        if (installBtn) {
          installBtn.hidden = !ready;
          installBtn.disabled = busy;
          installBtn.textContent = busy ? (inst.total > 1 ? tr('Installing {done} of {total}…', { done: inst.done + 1, total: inst.total }) : tr('Installing…')) : tr('Install Apps');
        }
        note.set(ready && !apps.length ? tr('Loading the phone’s apps…') : '');
        const k = JSON.stringify([shown.length, term, ph.assets, ready, more ? more.stamp : 'apps:0']);
        if (k === key) return;
        key = k;
        grid.replaceChildren(...shown.slice(0, 400).map((a) => {
          const b = el('button', { class: 'app-tile', attrs: { 'data-literal': '' }, title: tr('Open {app}', { app: more ? more.title(a) : a.name }), disabled: !ready }, [UI.appIcon(a.icon), el('span', { text: a.name })]);
          b.onclick = () => api.phoneOpenApp({ id: a.id, name: more ? more.title(a) : a.name });
          b.app = a; // for its menu
          return more ? more.tile(b, a) : b;
        }));
      }
      return render;
    },
  });
})();
