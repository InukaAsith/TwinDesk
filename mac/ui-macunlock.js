// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone unlock on the Mac (docs/mac-unlock.md): on and off, the phones that may unlock, how it is doing, and
// Remove everything. Only in a build that carries the unlock service (state.macUnlock, unlock.js); in any other
// the page is never shown. Every step that changes the Mac says what will happen first.
'use strict';

UI.tab({
  id: 'macunlock',
  order: 97,
  bottom: true,
  keep: true, // Remove everything is there with no phone connected too
  icon: 'fullkvm', // the lock
  title: 'Phone unlock',
  color: 'linear-gradient(#30d158, #248a3d)',
  desc: 'Unlock this Mac’s lock screen with the phone’s fingerprint or Face ID.',
  hidden: (s) => !s.macUnlock,
  build(body, page) {
    const { el, api } = UI;
    if (page) page.classList.add('free'); // it works with nothing connected: the switch stays blue
    const t = (...a) => I18n.t(...a);
    const KIND = { fingerprint: 'Fingerprint', face: 'Face ID' };
    let u = null; // state.macUnlock
    let ax = true; // Accessibility, or on macOS 27.3 System & App Protection Override
    let working = false; // one of this page's own calls
    let problem = '';
    let asked = 0;

    // Before anything that changes the Mac: what will happen, then Cancel (focused) or go on.
    function confirm(title, line, hint, yes, kind, onOk, onCancel = () => {}) {
      const pop = el('div', { class: 'pair-pop mesh-pop', attrs: { role: 'dialog', 'aria-modal': 'true' } });
      const close = () => { document.removeEventListener('keydown', onKey, true); pop.remove(); };
      const no = UI.button(t('Cancel'), () => { close(); onCancel(); });
      const go = UI.button(yes, () => { close(); onOk(); }, kind);
      function onKey(e) { if (e.key === 'Escape') { close(); onCancel(); } }
      pop.append(el('div', { class: 'pop-body' }, [el('strong', { text: title }), el('p', { text: line }), el('div', { class: 'hint', text: hint })]),
        el('div', { class: 'banner-actions' }, [no, go]));
      document.addEventListener('keydown', onKey, true);
      document.body.append(pop);
      no.focus();
    }

    async function call(op, arg) {
      const r = await api.macUnlock(op, arg);
      if (r) u = r;
      return r;
    }
    async function run(fn) {
      if (working) return;
      working = true;
      problem = '';
      paint();
      try { await fn(); } catch (e) { problem = String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''); }
      working = false;
      paint();
    }
    // Set up on the first time, then on. A refused or failed step leaves it off.
    const turnOn = () => run(async () => {
      if (!u.installed && (await call('install')).error) return;
      await call('on', true);
      await call('phones', true);
    });
    const turnOff = () => run(async () => { await call('phones', false); await call('on', false); });

    const onSw = UI.switch((on) => {
      if (!on) return turnOff();
      confirm(t('Turn on Phone unlock?'),
        t('A phone you add here can open this Mac’s lock screen without the password. Whoever can unlock that phone with a fingerprint or Face ID can then open this Mac.'),
        u && u.installed ? t('Your password keeps working.') : t('TwinDesk adds a small system service that changes how this Mac’s lock screen works. macOS asks for an administrator password. Your password keeps working.'),
        t('Accept the risk'), 'danger', turnOn, () => onSw.set(false));
    }, { label: t('Phone unlock') });
    const onRow = UI.row(t('Phone unlock'), '', [onSw]);

    const pill = el('span', { class: 'pill muted' });
    const open = UI.button(t('Open'), () => api.openSettings('accessibility'), 'small');
    const statusRow = UI.row(t('Status'), '', [pill, open]);
    function status() {
      if (working && u.busy !== 'phone') return ['muted', t('Waiting for your approval'), t('Answer the macOS prompt')];
      if (u.busy) return ['muted', t('Waiting for your approval'), u.busy === 'phone' ? t('Confirm on the device…') : t('Answer the macOS prompt')];
      if (!u.enabled || !u.allowPhones) return ['muted', t('Off'), u.installed ? t('The service stays on this Mac until you choose Remove everything.') : ''];
      if (!u.installed || !u.on || u.failed) return ['bad', t('Not working, use your password'), u.failed ? t(u.failed) : t('TwinDesk’s unlock service isn’t answering. It may be switched off in System Settings › General › Login Items.')];
      if (!ax) return ['bad', t('Waiting for a permission'), t('Allow TwinDesk in System Settings › Privacy & Security: Accessibility, or System & App Protection Override on macOS 27.3 and later. Until then, after your fingerprint press any letter and Return on the Mac.')];
      if (!u.keys.length) return ['muted', t('No phone added'), t('Add one below')];
      return ['good', t('Ready'), t('Lock the Mac, then tap Unlock on the phone')];
    }

    const list = el('div');
    const pick = UI.select([], () => {});
    pick.el.setAttribute('aria-label', t('Device'));
    const add = UI.button(t('Add'), () => {
      const id = pick.el.value;
      if (!id) return;
      confirm(t('Add this phone?'),
        t('The phone asks for its fingerprint or Face ID, then macOS asks for an administrator password.'),
        t('After that, whoever can unlock that phone can open this Mac. Add only phones you own and keep locked.'),
        t('Add'), 'primary', () => run(() => call('add', id)));
    }, 'small');
    const addRow = UI.row(t('Add a phone'), '', [pick, add]);
    const phones = UI.card(t('Phones'), [list, addRow]);

    const remove = UI.button(t('Remove everything'), () => confirm(t('Remove everything?'),
      t('TwinDesk’s unlock service, its lock screen add-on and every added phone are taken off this Mac. macOS asks for an administrator password.'),
      t('Your password keeps working. One harmless entry that always says no stays behind.'),
      t('Remove everything'), 'danger', () => run(() => call('uninstall'))), 'small danger');
    const removeRow = UI.row(t('Remove everything'), t('Undoes what TwinDesk changed on this Mac for phone unlock'), [remove]);
    const removeCard = UI.card(t('Undo'), [removeRow]);

    const err = UI.note('warn', '');
    const what = UI.note('info', t('Your phone’s fingerprint or Face ID can unlock this Mac’s lock screen, while the phone is on the same network. Your password always works, and you still need it after a restart.'));

    body.append(what, UI.card(t('Phone unlock'), [onRow, statusRow]), phones, removeCard, err);

    function paint() {
      if (!u) return;
      const on = !!(u.enabled && u.allowPhones);
      const idle = !working && !u.busy;
      onSw.set(on);
      onSw.disable(!idle);
      const [tone, word, hint] = status();
      pill.className = `pill ${tone}`;
      pill.textContent = word;
      statusRow.setHint(hint);
      open.hidden = !(on && !ax);
      phones.hidden = !on;
      const keys = (u.keys || []).filter((k) => k.kind !== 'mac' && k.kind !== 'hello');
      list.replaceChildren(...(keys.length ? keys.map((k) => {
        const name = k.name || t('Device');
        const drop = UI.button(t('Remove'), () => confirm(t('Remove {name}?', { name }),
          t('It can’t unlock this Mac any more. macOS asks for an administrator password.'), '',
          t('Remove'), 'danger', () => run(() => call('drop', k.id))), 'small');
        drop.disabled = !idle;
        return UI.row(name, [t(KIND[k.kind] || 'Fingerprint'), k.fp ? t('key {fp}', { fp: k.fp }) : '', k.here ? t('connected') : ''].filter(Boolean).join(', '), [drop], { literal: false });
      }) : [UI.row(t('No phone yet'), t('Add a connected phone: it asks for its fingerprint or Face ID once'), [])]));
      const free = (u.phones || []).filter((p) => !p.set && (p.cls || 'phone') === 'phone');
      pick.options(free.length ? free.map((p) => ({ value: p.id, label: p.name || t('Device') })) : [{ value: '', label: t('No phone connected') }]);
      add.disabled = !idle || !free.length || !u.on;
      addRow.setHint(t('The device must be connected on this network'));
      removeCard.hidden = !(u.installed || u.left);
      remove.disabled = !idle;
      const why = problem || u.error || '';
      err.set(!why ? '' : why === 'cancelled' ? t('Cancelled. Nothing was changed.')
        : t(why).replace(/([^.!?…])$/, '$1.') + (u.left ? ' ' + t('If Remove everything keeps failing, run this in Terminal: {command}', { command: 'sudo sh "/Library/Application Support/TwinDesk Unlock/undo.sh"' }) : ''));
    }

    return (s) => {
      if (!s.macUnlock) return;
      u = s.macUnlock;
      ax = !s.permissions || s.permissions.accessibility !== false;
      paint();
      const now = Date.now();
      // The keys and whether the Mac is locked are asked for, not pushed.
      if (!(page && page.hidden) && !working && now - asked > 3000) { asked = now; call('state').then(paint, () => {}); }
    };
  },
});
