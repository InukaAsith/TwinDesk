// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Full KVM tab (docs/full-kvm.md), Windows and Linux, every build. The Full KVM build's own preload
// (linux/fullkvm/preload.js, windows/fullkvm/preload.js) gives window.tdFullKvm: then the choice works.
// Without it (the normal build, which carries no service, agent or helper of Full KVM) the page is the
// same, its choice shown but not usable, with a card saying it's in TwinDesk Pro only (the Full KVM build,
// named TwinDesk Pro in the app: free, Pro as in professional).
// Off, Signed in (the service: lock screen, UAC or polkit prompts, Ctrl+Alt+Del, admin windows) or
// Always (also the login screen, with a machine copy of this computer's pairings). Each change asks
// for an administrator once. Biometric unlock: a phone's fingerprint or Face ID unlocks the lock screen
// and signs in at the login screen (shared/fullkvm/unlock-host.js). At the bottom, a picture of it at
// work (shared/feature-art.js).
'use strict';

(function () {
  const api = window.tdFullKvm || null;
  const COLOR = 'linear-gradient(#5e5ce6, #3634a3)';

  // TwinDesk Pro (this build): a PRO pill beside the name, as Multi-device's MESH (.pro-pill in the stylesheets).
  if (api && !document.querySelector('.pro-pill')) {
    const name = document.querySelector('.app-name');
    if (name) {
      const pill = document.createElement('span');
      pill.className = 'pro-pill';
      pill.textContent = 'PRO';
      pill.title = I18n.t('TwinDesk Pro: the Professional edition, free, with Full KVM and mesh managers');
      name.append(pill);
    }
  }

  UI.tab({
    id: 'fullkvm',
    order: 96,
    bottom: true, // with Multi-device, General and About: not one of the pages Arrange moves (shared/ui-arrange.js)
    for: ['computer', 'android'],
    icon: 'fullkvm', // the icon sets (windows/ and linux/ui-kit.js, mac/control.js)
    title: 'Full KVM',
    color: COLOR,
    desc: 'The mouse and keyboard on the lock screen, admin prompts and the login screen.',
    build(body) {
      const t = (...a) => I18n.t(...a);
      let st = api ? null : { mode: 'off' };
      let busy = false;
      let asked = 0;

      const seg = UI.segmented([
        { value: 'off', label: t('Off') },
        { value: 'simple', label: t('Signed in') },
        { value: 'system', label: t('Always') },
      ], (mode) => choose(mode));
      if (!api) for (const b of seg.el.querySelectorAll('button')) b.disabled = true;
      const modeRow = UI.row(t('Where the mouse and keyboard reach'), '', [seg]);
      const statusRow = UI.row(t('Service'), '', []);
      const err = UI.note('warn', '');
      const warn = UI.note('info', '');

      // The normal build: what it would do, and where to get it.
      const only = api ? null : UI.card(t('Only in TwinDesk Pro'), [
        UI.row(t('This edition of TwinDesk doesn’t include Full KVM'),
          t('Full KVM needs a system service that the standard edition leaves out. Download the Professional edition (free) to use it; your pairings and settings stay as they are.'),
          [UI.button(t('Get TwinDesk Pro'), () => UI.api && UI.api.openLink && UI.api.openLink('releases'), 'small')]),
      ]);

      // Biometric unlock: the phones (fingerprint, Face ID) and computers (Touch ID on a Mac, Windows Hello) that
      // unlock this computer, who may (Allow phones, Allow computers), and Add device.
      const win = /Windows/.test(navigator.userAgent);
      const KIND = { fingerprint: 'Fingerprint', face: 'Face ID', touch: 'Touch ID', mac: 'Touch ID on a Mac', hello: 'Windows Hello' };
      const keyList = UI.el('div');
      const pick = UI.select([], () => {});
      pick.el.setAttribute('aria-label', t('Device'));
      const pass = UI.el('input', { type: 'password', attrs: { autocomplete: 'off', placeholder: t('Your Windows password'), 'aria-label': t('Your Windows password') } });
      const addBtn = UI.button(t('Add'), () => addPhone(), 'small');
      const addRow = UI.row(t('Add a device'), '', [pick, ...(win ? [pass] : []), addBtn]);
      const uErr = UI.note('warn', '');
      const uNote = UI.note('info', '');
      const onSw = UI.switch((on) => (on ? risk(t('Turn on Biometric unlock?'), [
        t('A device you add here can open this computer’s lock screen and sign in without the password.'),
        t('Add only devices you own and keep locked.'),
      ], () => setOn(true), () => onSw.set(false)) : setOn(false)), { label: t('Biometric unlock') });
      const onRow = UI.row(t('Biometric unlock'), t('Unlock this computer with a phone’s fingerprint or Face ID'), [onSw]);
      const askSw = UI.switch((on) => setAsk(on), { label: t('Ask the phone when the lock screen opens') });
      const askRow = UI.row(t('Ask the phone when the lock screen opens'), win
        ? t('TwinDesk is the default sign-in option and asks the phone by itself. Off: unlock from the phone')
        : t('Waking the lock or login screen asks the phone by itself. Off: unlock from the phone'), [askSw]);
      const phonesSw = UI.switch((on) => (on ? risk(t('Allow phones to unlock this computer?'), [
        t('Whoever can unlock an added phone with a fingerprint or Face ID can then open this computer. A phone unlocks only the computer it’s connected to.'),
        t('Off by default. Turn it off any time.'),
      ], () => setWho('unlockPhones', true), () => phonesSw.set(false)) : setWho('unlockPhones', false)), { label: t('Allow phones') });
      const phonesRow = UI.row(t('Allow phones'), t('A phone’s fingerprint, Face ID or Touch ID'), [phonesSw]);
      const pcsSw = UI.switch((on) => (on ? risk(t('Allow computers to unlock this computer?'), [
        t('Whoever can sign in on an added computer with Touch ID or Windows Hello can then open this computer.'),
        t('Off by default. Turn it off any time.'),
      ], () => setWho('unlockComputers', true), () => pcsSw.set(false)) : setWho('unlockComputers', false)), { label: t('Allow computers') });
      const pcsRow = UI.row(t('Allow computers'), t('Touch ID on a Mac or Windows Hello on a PC, connected one-to-one'), [pcsSw]);
      const unlockCard = UI.card(t('Biometric unlock'), [onRow, askRow, phonesRow, pcsRow, keyList, addRow, uErr]);
      unlockCard.hidden = true;
      uNote.hidden = true;
      let ust = null;
      let ubusy = false;

      function showUnlock() {
        const on = !!(api && api.unlock && st && st.mode !== 'off');
        unlockCard.hidden = !on;
        uNote.hidden = !on;
        if (!on || !ust) return;
        onSw.set(!!ust.enabled);
        onSw.disable(ubusy);
        askSw.set(ust.asks !== false);
        askSw.disable(ubusy);
        askRow.hidden = !ust.enabled;
        phonesSw.set(ust.allowPhones === true); // off by default
        pcsSw.set(!!ust.allowComputers);
        phonesSw.disable(ubusy);
        pcsSw.disable(ubusy);
        phonesRow.hidden = !ust.enabled;
        pcsRow.hidden = !ust.enabled || !!ust.mesh; // Multi-device: a computer comes in as a mesh manager accepted for Biometric unlock
        keyList.hidden = !ust.enabled;
        addRow.hidden = !ust.enabled;
        uNote.hidden = !ust.enabled;
        const rows = (ust.keys || []).map((k) => UI.row(k.name || t('Device'), [t(KIND[k.kind] || 'Fingerprint'), k.fp ? t('key {fp}', { fp: k.fp }) : '', k.here ? t('connected') : ''].filter(Boolean).join(', '),
          [UI.button(t('Remove'), () => dropKey(k.id), 'small')], { literal: false }));
        if (!rows.length) rows.push(UI.row(t('No device yet'), t('Add a connected device: it asks for its fingerprint, Face ID, Touch ID or Windows Hello once'), []));
        keyList.replaceChildren(...rows);
        const free = (ust.phones || []).filter((p) => !p.set);
        pick.options(free.length ? free.map((p) => ({ value: p.id, label: (p.name || p.id) + (p.via ? ' ' + t('(through another computer)') : '') })) : [{ value: '', label: t('No device connected') }]);
        const busyText = ust.busy === 'phone' ? t('Confirm on the device…') : ust.busy === 'admin' ? t('Waiting for the administrator’s approval…') : '';
        addRow.setHint(busyText || (ust.on ? t('The device must be connected on this network') : t('Waiting for the Full KVM service')));
        addBtn.disabled = ubusy || !!ust.busy || !free.length || !ust.on;
        uErr.set(ust.error ? t(ust.error) : '');
      }

      async function refreshUnlock() {
        if (!api || !api.unlock || !st || st.mode === 'off') return showUnlock();
        try { ust = await api.unlock(); } catch (_) { return; }
        showUnlock();
      }

      async function addPhone() {
        const phone = pick.el.value;
        if (!phone || ubusy) return;
        if (win && !pass.value) { uErr.set(t('Type your Windows password: Windows needs it to sign you in')); return; }
        ubusy = true;
        ust = { ...ust, busy: 'phone', error: '' };
        showUnlock();
        try { ust = await api.unlockAdd(phone, win ? pass.value : undefined); } catch (e) { ust = { ...ust, error: String(e && e.message || e) }; }
        pass.value = '';
        ubusy = false;
        ust = { ...ust, busy: '' };
        showUnlock();
      }

      // A centred warning before turning on what lets another device past the lock screen (Cancel first).
      function risk(title, lines, onOk, onCancel) {
        const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
        const pop = el('div', 'pair-pop mesh-pop');
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-modal', 'true');
        const box = el('div', 'pop-body');
        box.append(el('strong', '', title), el('p', '', lines[0]), el('div', 'hint', lines[1]));
        const no = el('button', 'btn', t('Cancel'));
        const yes = el('button', 'btn danger', t('Accept the risk'));
        const actions = el('div', 'banner-actions');
        actions.append(no, yes);
        pop.append(box, actions);
        const close = () => { document.removeEventListener('keydown', onKey, true); pop.remove(); };
        function onKey(e) { if (e.key === 'Escape') { close(); onCancel(); } }
        no.onclick = () => { close(); onCancel(); };
        yes.onclick = () => { close(); onOk(); };
        document.addEventListener('keydown', onKey, true);
        document.body.append(pop);
        no.focus();
      }

      async function setOn(on) {
        if (ubusy || !api.unlockOn) return;
        ubusy = true;
        try { ust = await api.unlockOn(on); } catch (e) { ust = { ...ust, error: String(e && e.message || e) }; }
        ubusy = false;
        showUnlock();
      }

      async function setAsk(on) {
        if (ubusy || !api.unlockAsk) return;
        ubusy = true;
        try { ust = await api.unlockAsk(on); } catch (e) { ust = { ...ust, error: String(e && e.message || e) }; }
        ubusy = false;
        showUnlock();
      }

      async function setWho(op, on) {
        if (ubusy || !api[op]) return;
        ubusy = true;
        try { ust = await api[op](on); } catch (e) { ust = { ...ust, error: String(e && e.message || e) }; }
        ubusy = false;
        showUnlock();
      }

      async function dropKey(id) {
        if (ubusy) return;
        ubusy = true;
        try { ust = await api.unlockDrop(id); } catch (e) { ust = { ...ust, error: String(e && e.message || e) }; }
        ubusy = false;
        showUnlock();
      }

      body.append(
        ...(only ? [only] : []),
        UI.card(t('Full KVM'), [modeRow, statusRow, err]),
        unlockCard,
        uNote,
        UI.card(t('What each one does'), [
          UI.row(t('Off'), t('As in TwinDesk: the pointer stops at the lock screen, admin prompts and windows run as administrator'), []),
          UI.row(t('Signed in'), t('A system service carries the mouse and keyboard to the lock screen, admin prompts (UAC, polkit), Ctrl+Alt+Del and windows run as administrator, while someone is signed in'), []),
          UI.row(t('Always'), t('Also the login screen, after a restart or sign-out: the service keeps this computer in the mesh with a copy of its pairings, so the others can sign in on it'), []),
        ]),
        warn,
        window.FeatureArt && FeatureArt.picture ? FeatureArt.picture('fullkvm', { color: COLOR }) : '',
      );
      warn.set(t('Anyone paired with this computer can then approve admin prompts and type on the lock screen. Turn it on only with devices you trust.'));
      uNote.set(win
        ? t('The lock screen and the login screen wait for the phone, and your password still works. Windows signs in with your password, so the service keeps it where only the system can read it. If you change your password, add the phone again.')
        : t('The lock screen unlocks from the phone, and the login screen asks the phone first; your password still works. Signed in this way, the keyring stays locked until you type your password.'));

      const HINT = {
        off: 'Not installed',
        simple: 'Signed in: the lock screen, admin prompts and admin windows',
        system: 'Always: the login screen too',
      };

      function show() {
        if (!st) return;
        seg.set(st.mode);
        if (!api) {
          modeRow.setHint(t('Only in TwinDesk Pro'));
          statusRow.setHint(t('Not in this edition'));
          return;
        }
        modeRow.setHint(t(HINT[st.mode] || ''));
        const parts = [];
        if (busy) parts.push(t('Waiting for the administrator’s approval…'));
        else if (st.mode === 'off') parts.push(t('Not installed'));
        else {
          parts.push(st.active ? t('Running') : t('Installed, not running'));
          parts.push(st.connected ? t('this app’s mouse and keyboard go through it') : t('not connected to this app yet'));
        }
        statusRow.setHint(parts.join(', '));
        err.set(st.error ? t(st.error) : '');
      }

      async function refresh() {
        if (!api) return show();
        try { st = await api.state(); } catch (_) { return; }
        show();
        refreshUnlock();
      }

      async function choose(mode) {
        if (!api || busy || !st || mode === st.mode) return;
        busy = true;
        show();
        try { st = await api.set(mode); } catch (e) { st = { ...st, error: String(e && e.message || e) }; }
        busy = false;
        show();
      }

      refresh();
      return () => {
        if (!api) return;
        const now = Date.now();
        if (now - asked > 2000 && !busy) { asked = now; refresh(); } // the service's state isn't pushed: asked now and then
      };
    },
  });
})();
