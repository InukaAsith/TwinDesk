// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two pages of TwinDesk Professional (docs/full-kvm.md), Windows and Linux, every build:
//   - Login & UAC (Linux: Login & admin; id fullkvm): Off, Signed in (the service: lock screen, UAC or
//     polkit prompts, Ctrl+Alt+Del, admin windows) or Always (also the login screen, with a machine copy
//     of this computer's pairings). Each change asks for an administrator once.
//   - Biometric unlock (id biounlock): a phone's fingerprint or Face ID, Touch ID on a Mac or Windows
//     Hello unlocks the lock screen and signs in at the login screen (shared/fullkvm/unlock-host.js),
//     through Login & UAC's service. On Windows, TwinDesk's tile is the default sign-in option or one
//     picked from Sign-in options (unlockAsk).
// The Professional build's own preload (linux/fullkvm/preload.js, windows/fullkvm/preload.js) gives
// window.tdFullKvm: then the pages work. Without it (the standard build, which carries no service, agent
// or helper of these) the pages are the same, their choices shown but not usable, with a card saying
// they're in TwinDesk Professional (free) only, and the first time one opens in a run a popup offers it.
// The edition keeps a PRO pill beside the app's name. At the bottom, a picture (shared/feature-art.js).
'use strict';

(function () {
  const api = window.tdFullKvm || null;
  const COLOR = 'linear-gradient(#5e5ce6, #3634a3)';
  const BIO_COLOR = 'linear-gradient(#30d158, #248a3d)';
  const win = /Windows/.test(navigator.userAgent);
  const TITLE = win ? 'Login & UAC' : 'Login & admin';
  const t = (...a) => I18n.t(...a);
  let offered = false; // the Professional popup, once a run
  const getPro = () => UI.api && UI.api.openLink && UI.api.openLink('releases');

  // TwinDesk Professional (this build): a PRO pill beside the name, as Multi-device's MESH (.pro-pill in the stylesheets).
  if (api && !document.querySelector('.pro-pill')) {
    const name = document.querySelector('.app-name');
    if (name) {
      const pill = document.createElement('span');
      pill.className = 'pro-pill';
      pill.textContent = 'PRO';
      pill.title = t('TwinDesk Professional (free): Login & UAC, Biometric unlock and mesh managers');
      name.append(pill);
    }
  }

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

  // A centred dialog: title (with an optional pill), a line, a hint, and buttons; focus: which button
  // (default the last). Escape is the first button.
  function dialog(cls, title, line, hint, buttons, pill, focus) {
    const pop = el('div', 'pair-pop mesh-pop ' + cls);
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');
    const box = el('div', 'pop-body');
    const head = el('strong', '', title);
    if (pill) head.append(' ', el('span', 'pro-pill', pill));
    box.append(head, el('p', '', line), el('div', 'hint', hint));
    const actions = el('div', 'banner-actions');
    const close = () => { document.removeEventListener('keydown', onKey, true); pop.remove(); };
    const btns = buttons.map(([label, kind, fn]) => { const b = el('button', 'btn ' + kind, label); b.onclick = () => { close(); fn(); }; return b; });
    function onKey(e) { if (e.key === 'Escape') { close(); buttons[0][2](); } }
    actions.append(...btns);
    pop.append(box, actions);
    document.addEventListener('keydown', onKey, true);
    document.body.append(pop);
    btns[focus == null ? btns.length - 1 : focus].focus();
  }

  // The standard build: the first time either page opens in a run, a popup offering TwinDesk Professional
  // (free and open source, installed over this one). Not now leaves the page with its card.
  function offerPro(page) {
    if (api || offered || !page || page.hidden || document.querySelector('.pro-offer')) return;
    offered = true;
    dialog('pro-offer', t('Upgrade to TwinDesk Professional (free)'),
      t('TwinDesk Professional is free and open source, like every edition. It adds Login & UAC (the mouse and keyboard on the lock screen, admin prompts and the login screen), Biometric unlock and mesh managers.'),
      t('No account and nothing to pay. Install it over this TwinDesk: your pairings and settings stay.'),
      [[t('Not now'), '', () => {}], [t('Get TwinDesk Professional (free)'), 'primary', getPro]], 'PRO');
  }
  function watchOffer(page) {
    if (api || !page) return;
    UI.onShown(page, (shown) => { if (shown) offerPro(page); });
    setTimeout(() => offerPro(page), 0); // built while already shown
  }

  // The standard build's card at the top of each page.
  const onlyCard = (what) => UI.card(t('Only in TwinDesk Professional (free)'), [
    UI.row(t('This edition of TwinDesk doesn’t include {what}', { what }),
      t('It needs a system service that the standard edition leaves out. Download TwinDesk Professional (free) to use it; your pairings and settings stay as they are.'),
      [UI.button(t('Get TwinDesk Professional (free)'), getPro, 'small')]),
  ]);

  // ---- Login & UAC ----
  UI.tab({
    id: 'fullkvm',
    order: 96,
    bottom: true, // with Biometric unlock, Multi-device, General and About: not one of the pages Arrange moves (shared/ui-arrange.js)
    for: ['computer', 'android'],
    icon: 'fullkvm', // the icon sets (windows/ and linux/ui-kit.js, mac/control.js)
    title: TITLE,
    color: COLOR,
    desc: 'The mouse and keyboard on the lock screen, admin prompts and the login screen.',
    build(body, page) {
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
      const bioRow = UI.row(t('Biometric unlock'), t('Unlock this computer with a phone’s fingerprint or Face ID, Touch ID or Windows Hello'),
        [UI.button(t('Open'), () => UI.go('biounlock'), 'small')]);

      watchOffer(page);
      body.append(
        ...(api ? [] : [onlyCard(t(TITLE))]),
        UI.card(t(TITLE), [modeRow, statusRow, err]),
        UI.card(t('Biometric unlock'), [bioRow]),
        UI.card(t('What each one does'), [
          UI.row(t('Off'), t('As in TwinDesk: the pointer stops at the lock screen, admin prompts and windows run as administrator'), []),
          UI.row(t('Signed in'), t('A system service carries the mouse and keyboard to the lock screen, admin prompts (UAC, polkit), Ctrl+Alt+Del and windows run as administrator, while someone is signed in'), []),
          UI.row(t('Always'), t('Also the login screen, after a restart or sign-out: the service keeps this computer in the mesh with a copy of its pairings, so the others can sign in on it'), []),
        ]),
        warn,
        window.FeatureArt && FeatureArt.picture ? FeatureArt.picture('fullkvm', { color: COLOR }) : '',
      );
      warn.set(t('Anyone paired with this computer can then approve admin prompts and type on the lock screen. Turn it on only with devices you trust.'));

      const HINT = {
        off: 'Not installed',
        simple: 'Signed in: the lock screen, admin prompts and admin windows',
        system: 'Always: the login screen too',
      };

      function show() {
        if (!st) return;
        seg.set(st.mode);
        if (!api) {
          modeRow.setHint(t('Only in TwinDesk Professional (free)'));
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

  // ---- Biometric unlock ----
  UI.tab({
    id: 'biounlock',
    order: 97,
    bottom: true,
    for: ['computer', 'android'],
    icon: 'biounlock',
    title: 'Biometric unlock',
    color: BIO_COLOR,
    desc: 'Unlock and sign in to this computer with a phone’s fingerprint or Face ID, Touch ID or Windows Hello.',
    build(body, page) {
      let st = null; // Login & UAC's state: Biometric unlock needs its service
      let ust = null;
      let ubusy = false;
      let asked = 0;

      // The phones (fingerprint, Face ID) and computers (Touch ID on a Mac, Windows Hello) that unlock this
      // computer, who may (Allow phones, Allow computers), and Add a device.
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
      // Windows: TwinDesk's tile the default sign-in option (it asks the phone at once), or one picked from
      // Sign-in options (then it asks). Linux: the lock screen asks the phone at once, or waits for its Unlock.
      const how = win ? UI.segmented([
        { value: 'default', label: t('Default sign-in option') },
        { value: 'menu', label: t('In Sign-in options') },
      ], (v) => setAsk(v === 'default')) : null;
      const askSw = win ? null : UI.switch((on) => setAsk(on), { label: t('Ask the phone when the lock screen opens') });
      const askRow = win
        ? UI.row(t('On the lock screen'), '', [how])
        : UI.row(t('Ask the phone when the lock screen opens'), t('Waking the lock or login screen asks the phone by itself. Off: unlock from the phone'), [askSw]);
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
      const mainCard = UI.card(t('Biometric unlock'), [onRow, askRow, phonesRow, pcsRow]);
      const devCard = UI.card(t('Devices'), [keyList, addRow, uErr]);
      // Professional, but Login & UAC is off: its service carries the unlock.
      const needCard = UI.card(t('Needs {page}', { page: t(TITLE) }), [
        UI.row(t('Turn on {page} first', { page: t(TITLE) }), t('Biometric unlock works through its system service: choose Signed in or Always there.'),
          [UI.button(t('Open {page}', { page: t(TITLE) }), () => UI.go('fullkvm'), 'small primary')]),
      ]);
      if (!api) {
        onSw.disable(true);
        if (how) for (const b of how.el.querySelectorAll('button')) b.disabled = true;
        if (askSw) askSw.disable(true);
        phonesSw.disable(true);
        pcsSw.disable(true);
        for (const r of [askRow, phonesRow, pcsRow]) r.hidden = true;
      }
      needCard.hidden = true;
      devCard.hidden = true;
      uNote.hidden = true;

      watchOffer(page);
      body.append(
        ...(api ? [] : [onlyCard(t('Biometric unlock'))]),
        needCard,
        mainCard,
        devCard,
        uNote,
      );
      uNote.set(win
        ? t('The lock screen and the login screen wait for the phone, and your password still works. Windows signs in with your password, so the service keeps it where only the system can read it. If you change your password, add the phone again.')
        : t('The lock screen unlocks from the phone, and the login screen asks the phone first; your password still works. Signed in this way, the keyring stays locked until you type your password.'));

      function show() {
        if (!api) return;
        const svcOn = !!(st && st.mode !== 'off');
        needCard.hidden = !st || svcOn;
        mainCard.hidden = !svcOn;
        const on = svcOn && !!ust;
        devCard.hidden = !on || !ust.enabled;
        uNote.hidden = !on || !ust.enabled;
        if (!on) return;
        onSw.set(!!ust.enabled);
        onSw.disable(ubusy);
        const asks = ust.asks !== false;
        if (how) {
          how.set(asks ? 'default' : 'menu');
          for (const b of how.el.querySelectorAll('button')) b.disabled = ubusy;
          askRow.setHint(asks ? t('TwinDesk’s tile is chosen first and asks the phone at once') : t('Pick TwinDesk under Sign-in options, then it asks the phone. The phone’s Unlock button works either way'));
        } else {
          askSw.set(asks);
          askSw.disable(ubusy);
        }
        askRow.hidden = !ust.enabled;
        phonesSw.set(ust.allowPhones === true); // off by default
        pcsSw.set(!!ust.allowComputers);
        phonesSw.disable(ubusy);
        pcsSw.disable(ubusy);
        phonesRow.hidden = !ust.enabled;
        pcsRow.hidden = !ust.enabled || !!ust.mesh; // Multi-device: a computer comes in as a mesh manager accepted for Biometric unlock
        const rows = (ust.keys || []).map((k) => UI.row(k.name || t('Device'), [t(KIND[k.kind] || 'Fingerprint'), k.fp ? t('key {fp}', { fp: k.fp }) : '', k.here ? t('connected') : ''].filter(Boolean).join(', '),
          [UI.button(t('Remove'), () => dropKey(k.id), 'small')], { literal: false }));
        if (!rows.length) rows.push(UI.row(t('No device yet'), t('Add a connected device: it asks for its fingerprint, Face ID, Touch ID or Windows Hello once'), []));
        keyList.replaceChildren(...rows);
        const free = (ust.phones || []).filter((p) => !p.set);
        pick.options(free.length ? free.map((p) => ({ value: p.id, label: (p.name || p.id) + (p.via ? ' ' + t('(through another computer)') : '') })) : [{ value: '', label: t('No device connected') }]);
        const busyText = ust.busy === 'phone' ? t('Confirm on the device…') : ust.busy === 'admin' ? t('Waiting for the administrator’s approval…') : '';
        addRow.setHint(busyText || (ust.on ? t('The device must be connected on this network') : t('Waiting for the {page} service', { page: t(TITLE) })));
        addBtn.disabled = ubusy || !!ust.busy || !free.length || !ust.on;
        uErr.set(ust.error ? t(ust.error) : '');
      }

      async function refresh() {
        if (!api) return;
        try { st = await api.state(); } catch (_) { return; }
        if (st.mode !== 'off' && api.unlock) {
          try { ust = await api.unlock(); } catch (_) { /* shown as before */ }
        }
        show();
      }

      async function addPhone() {
        const phone = pick.el.value;
        if (!phone || ubusy) return;
        if (win && !pass.value) { uErr.set(t('Type your Windows password: Windows needs it to sign you in')); return; }
        ubusy = true;
        ust = { ...ust, busy: 'phone', error: '' };
        show();
        try { ust = await api.unlockAdd(phone, win ? pass.value : undefined); } catch (e) { ust = { ...ust, error: String(e && e.message || e) }; }
        pass.value = '';
        ubusy = false;
        ust = { ...ust, busy: '' };
        show();
      }

      // A centred warning before turning on what lets another device past the lock screen (Cancel first).
      function risk(title, lines, onOk, onCancel) {
        dialog('', title, lines[0], lines[1], [[t('Cancel'), '', onCancel], [t('Accept the risk'), 'danger', onOk]], '', 0);
      }

      async function call(fn) {
        if (ubusy || !fn) return;
        ubusy = true;
        try { ust = await fn(); } catch (e) { ust = { ...ust, error: String(e && e.message || e) }; }
        ubusy = false;
        show();
      }
      const setOn = (on) => call(api.unlockOn && (() => api.unlockOn(on)));
      const setAsk = (on) => call(api.unlockAsk && (() => api.unlockAsk(on)));
      const setWho = (op, on) => call(api[op] && (() => api[op](on)));
      const dropKey = (id) => call(() => api.unlockDrop(id));

      refresh();
      return () => {
        if (!api || (page && page.hidden)) return;
        const now = Date.now();
        if (now - asked > 2000 && !ubusy) { asked = now; refresh(); }
      };
    },
  });
})();
