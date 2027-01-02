// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Cursor tab: share the pointer across the screen edge. Two direction cards, the
// crossing map (shared/ui/kvm-map-ui.js: drag the other computer where it is; either side can change it)
// and the live state below. Behaviour: kvm.js and windows-helper.
'use strict';

UI.tab({
  id: 'cursor',
  for: ['computer', 'android', 'tv'], // iOS takes no mouse or keyboard from an app (shared/ui/ui-kinds.js)
  order: 20,
  title: 'Mouse',
  color: 'linear-gradient(#ffb340, #ff9500)',
  desc: 'Move the pointer off the edge of the screen to go to the other computer.',
  // One switch: cursor sharing, the same one the hotkey's double-tap and the other
  // computer flip (kvm.link keeps both in step); on also turns the mouse on. Through Bluetooth
  // it is Over Bluetooth (kvm.setShared).
  master: { get: (s) => s.kvm.mouse && s.kvm.linked && !s.kvmState.paused, set: (v) => UI.api.setKvm(v ? { mouse: true, shared: true } : { shared: false }) },
  badge: (s) => (s.kvm.mouse && s.kvm.linked && !s.kvmState.paused ? 'on' : ''),
  build(body) {
    const { el, api } = UI;
    const portals = typeof CursorPortalsUI !== "undefined" ? CursorPortalsUI.create() : null; // Cursor portals (shared/ui/ui-cursor-portals.js)
    const t = (...args) => I18n.t(...args);
    const set = (partial) => api.setKvm(partial);
    // kvm.layout says where the PC is seen from the Mac; the Mac is on the opposite side of the PC.
    const MAC_SIDE = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

    const speed = UI.slider({ min: 0.25, max: 3, step: 0.05, format: (v) => v.toFixed(2) + '×' }, (v) => set({ speed: v }));
    const reverse = UI.switch((v) => set({ reverseScroll: v }), { label: t('Reverse scrolling') });
    const gestures = UI.switch((v) => set({ gestures: v }), { label: t('Trackpad gestures') });
    const gestureRow = UI.row(t('Trackpad gestures'), t('Pinch to zoom, swipe between desktops, Task View / Mission Control, back and forward — done the native way on {name}. The same on both'), [gestures]);
    const syncPads = UI.switch((v) => set({ syncPads: v }), { label: t('Sync touchpads') });
    const syncRow = UI.row(t('Sync touchpads'), t('On: every computer’s mouse and trackpad move the one pointer, wherever it is. Off: using a computer’s own trackpad takes its pointer back. The same on both'), [syncPads]);
    const shake = UI.switch((v) => set({ shakeHome: v }), { label: t('Shake to bring the pointer back') });
    const shakeRow = UI.row(t('Shake to bring the pointer back'), t('While you use another computer, shake this computer’s mouse or trackpad left and right: the pointer comes back here'), [shake]);
    const shakeLevel = UI.select([
      { value: 'gentle', label: t('Gentle') }, { value: 'normal', label: t('Normal') }, { value: 'firm', label: t('Firm') },
    ], (v) => set({ shakeLevel: v }));
    const shakeLevelRow = UI.row(t('Shake strength'), t('Gentle: a short, light shake is enough. Firm: only a long, hard one, so it never happens by chance'), [shakeLevel]);
    const crossAnim = UI.switch((v) => set({ crossAnim: v }), { label: t('Crossing animation') }); // #569
    const crossAnimRow = UI.row(t('Crossing animation'), t('A short glow where the pointer leaves or arrives. For this computer only'), [crossAnim]);
    const ble = UI.switch((v) => set({ ble: v }), { label: t('Over Bluetooth') });
    const bleRow = UI.row(t('Over Bluetooth'), t('When {name} isn’t on this network and you’re connected through Bluetooth (slower). Off: nothing crosses until you’re on Wi-Fi again. The same on both'), [ble]);
    // #158: the pointer and keys over Bluetooth while the rest stays on Wi-Fi (shared/bleinput.js), for
    // crowded Wi-Fi. Off by default; turning it on asks first (Bluetooth beside Wi-Fi can slow both).
    let bleInputOn = false;
    const bleInput = UI.switch((v) => {
      if (!v) return api.setNet({ bleInput: false });
      bleInput.set(bleInputOn);
      window.MeshIntro.ask({
        title: t('Mouse and keyboard over Bluetooth?'),
        lines: [t('The pointer and keys go over Bluetooth; screens, files and the clipboard stay on Wi-Fi. For crowded Wi-Fi, where the pointer stutters or lags in bursts.'),
          t('Bluetooth then stays on beside the Wi-Fi for the whole session. On many computers the two share one radio and can interfere, slowing the Wi-Fi (on 2.4 GHz especially), and the pointer moves at Bluetooth’s pace.')],
        hint: t('Turn it on on both computers, with Bluetooth with computers on (General). The session connects again through Bluetooth to start it.'),
        ok: t('Turn on'),
      }, () => api.setNet({ bleInput: true }));
    }, { label: t('Mouse and keyboard over Bluetooth') });
    const bleInputRow = UI.row(t('Mouse and keyboard over Bluetooth'), '', [bleInput]);
    bleInputRow.hidden = !(window.MeshIntro && window.MeshIntro.ask); // Multi-device: not there
    const crossing = UI.crossingOptions(false); // hold a key to cross, the emergency return
    const resistance = UI.slider({ min: 0, max: 400, step: 10, format: (v) => (v ? v + ' px' : t('None')) }, (v) => set({ resistancePx: v }));
    const flicks = UI.switch((v) => set({ stopFlicks: v }), { label: t('Stop quick flicks') }); // TwinDesk 4
    const flicksRow = UI.row(t('Stop quick flicks'), t('A quick flick to the edge stops there. Keep pushing for a moment to cross'), [flicks]);
    const crossCooldown = UI.slider({ min: 0, max: 500, step: 10, format: (v) => (v ? v + ' ms' : t('None')) }, (v) => set({ crossCooldownMs: v }));
    const arrivalGuard = UI.slider({ min: 0, max: 500, step: 10, format: (v) => (v ? v + ' ms' : t('None')) }, (v) => set({ arrivalGuardMs: v }));
    // A phone as the peer: how the pointer and keys reach it (settings.phone.input, the phone's own toggle too).
    const via = UI.pictures([{ value: 'auto', pic: 'via-auto', label: t('Auto') }, { value: 'adb', pic: 'via-adb', label: t('Full (ADB)') }, { value: 'phone', pic: 'via-app', label: t('Limited (Accessibility)') }],
      (v) => api.setPhone(v === 'auto' ? { input: 'adb', inputPicked: false } : { input: v, inputPicked: true }), t('Control the phone with'));
    // With a phone: its own card on top, with the way to its wireless debugging (Connection).
    const adbBtn = UI.button(t('Wireless Debugging'), () => (UI.goSection ? UI.goSection('connection', 'adb') : UI.go('connection')), 'small');
    const viaRow = UI.row(t('Control the phone with'), '', [via.el, adbBtn]);
    const viaCard = UI.card(t('Phone'), [viaRow]);
    const pair = UI.dirCards(
      { on: { get: (s) => s.kvm.beDriven, set: (v) => set({ beDriven: v }) }, label: t('Use {name}’s mouse and keyboard on {me}'), hint: t('Push the pointer past the edge there'), rows: [
        UI.row(t('Pointer speed here'), '', [speed]),
        UI.row(t('Reverse scrolling'), '', [reverse]),
      ] },
      { on: { get: (s) => s.kvm.driveOther, set: (v) => set({ driveOther: v }) }, label: t('Use {me}’s mouse and keyboard on {name}'), hint: t('Push the pointer past the edge'), rows: [
        UI.row(t('Edge resistance'), t('Push a little further to cross'), [resistance]),
        flicksRow,
        UI.row(t('Crossing cooldown'), t('After you arrive, wait this long before crossing back out the same edge (0 = off)'), [crossCooldown]),
        UI.row(t('Arrival guard'), t('Ignore accidental flicks off the edge you just came through (0 = off)'), [arrivalGuard]),
        crossing.modRow,
        crossing.stayRow,
      ] },
    );

    // The crossing map: both computers' monitors; drag the other one where it is on the desk.
    const map = KvmMapUI.create({ onMove: (side, along) => api.moveKvm({ side, along }), onIdentify: () => api.identifyDisplays() });
    const status = UI.inputStatus();
    const lock = UI.cursorLock();

    // Hotkey (double-tap: cursor sharing on or off), here from the Keyboard page, in every edition.
    const hotkey = UI.select(Object.entries(UI.HOTKEYS).map(([value, label]) => ({ value, label })), (v) => UI.api.setKeys({ hotkey: v }));
    const hotkeyCard = UI.card(t('Hotkey'), [UI.row(t('Hotkey'), t('Double-tap to turn cursor sharing on or off'), [hotkey])]);
    body.append(
      // Groups, as General's list; one shows only while it has something.
      UI.groupedSections([
        { id: 'sharing', title: t('Sharing'), cards: [
          viaCard,
          pair.el,
          UI.card(t('Right now'), [status], { cls: 'keep-on' }),
          hotkeyCard,
        ] },
        { id: 'screen', title: t('Screen'), cards: [
          el('div', { class: 'card-title', text: t('Where the other computer is') }),
          el('div', { class: 'card layout' }, [map.el]),
          portals && portals.el,
        ] },
        { id: 'feel', title: t('Look and feel'), cards: [
          lock.el,
          crossing.card,
          UI.card(t('Feel'), [gestureRow, syncRow, shakeRow, shakeLevelRow, crossAnimRow]),
        ] },
        { id: 'more', title: t('More'), cards: [
          UI.card(t('Not on the same network'), [bleRow]),
          UI.card(t('Crowded Wi-Fi'), [bleInputRow]),
        ] },
      ]),
    );

    return (s) => {
      hotkey.set((s.keys && s.keys.hotkey) || 'AltRight');
      if (s.net) {
        bleInputOn = s.net.bleInput === true;
        bleInput.set(bleInputOn);
        bleInputRow.setHint(bleInputOn ? t('On: the pointer and keys go over Bluetooth whenever the session has it, the rest over Wi-Fi. Needs it on both computers')
          : t('For crowded Wi-Fi where the pointer stutters. Off: everything goes over Wi-Fi'));
      }
      const k = s.kvm;
      pair.update(s);
      viaCard.hidden = !UI.peer(s).phone;
      const br = (s.phone || {}).bridge || {};
      const pset = (s.phone || {}).settings || {};
      via.set(br.inputMode || (pset.input === 'phone' ? 'phone' : 'adb'));
      adbBtn.hidden = br.state === 'ready';
      viaRow.setHint(br.inputMode === 'auto' ? (br.state === 'ready' ? t('Auto: Full (ADB), wireless debugging is ready') : t('Auto: Limited until wireless debugging is set up'))
        : br.input === 'phone' ? t('Limited: TwinDesk on the phone taps and types (its Accessibility service). Works over Wi-Fi, Wi-Fi Direct and Bluetooth, no developer options')
          : br.state === 'ready' ? t('Full (ADB): full control through wireless debugging') : t('ADB: full control through wireless debugging (not set up yet)'));
      status.update(s);
      lock.update(s);
      if (portals) portals.update(s);
      crossing.update(s);
      speed.set(k.speed);
      reverse.set(k.reverseScroll);
      gestures.set(k.gestures !== false);
      syncPads.set(k.syncPads === true);
      shake.set(k.shakeHome !== false);
      crossAnim.set(k.crossAnim !== false);
      shakeLevel.set(k.shakeLevel || 'normal');
      shakeLevelRow.hidden = k.shakeHome === false;
      ble.set(k.ble !== false);
      resistance.set(k.resistancePx);
      flicksRow.hidden = k.stopFlicks === undefined; // today's app doesn't have it
      flicks.set(k.stopFlicks === true);
      crossCooldown.set(k.crossCooldownMs);
      arrivalGuard.set(k.arrivalGuardMs);
      // kvm.layout says where this computer is seen from the other one; the other one is opposite.
      const p = UI.peer(s);
      const m = (s.kvmState && s.kvmState.map) || { mine: [], theirs: [], along: null };
      map.update({ mine: m.mine, theirs: m.theirs, side: k.pcSide ? MAC_SIDE[k.pcSide] : null, along: m.along, me: p.me, them: p.Name });
    };
  },
});
