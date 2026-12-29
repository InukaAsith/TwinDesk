// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The connected phone's wireless debugging (Mac, PC and Linux), on the Connection page: its state,
// the steps to turn it on, pairing with the phone's code (typed here or in TwinDesk's notification
// there) or its QR code, and the full app over the standard one. Was on the Phone page.
// UI.adbCard() → {el, update(state)}; the card hides itself without a connected Android phone.
'use strict';

// Translate only application-owned wrappers; native details and device names stay literal.
UI.adbMessage = (message, device) => {
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const text = message || '';
  if (device && text === `Installing on ${device}…`) return t('Installing on {device}…', { device });
  const pairing = /^Pairing didn’t work \(([\s\S]*)\)\. Try a new code\.$/.exec(text);
  if (pairing) return t('Pairing didn’t work ({error}). Try a new code.', { error: pairing[1] });
  const stopped = /^The phone connection stopped \(([\s\S]*)\)\.$/.exec(text);
  if (stopped) return t('The phone connection stopped ({error}).', { error: stopped[1] });
  const install = /^Couldn’t install \(([\s\S]*)\)$/.exec(text);
  return install ? t('Couldn’t install ({error})', { error: t(install[1]) }) : t(text);
};

// The connected Android phone's Home: wireless debugging while it isn't on, with Set Up, which opens
// its steps (shared/ui-android.js). Once it's on the card goes; while it's being looked for, it stays as it was.
UI.adbOffCard = () => {
  const t = (s) => (window.I18n ? window.I18n.t(s) : s);
  const set = UI.button(t('Set Up'), () => { if (UI.android) UI.android.connect('adb'); else { UI.api.phoneRetry(); UI.go('connection'); } }, 'small primary');
  const row = UI.row(t('Wireless debugging is off'), '', [set]);
  const card = UI.card(t('Wireless debugging'), [row]);
  card.hidden = true;
  return {
    el: card,
    update(s) {
      const ph = s.phone || {};
      const state = (ph.bridge && ph.bridge.state) || 'off';
      const ble = !!(s.net && s.net.transport === 'ble'); // over Bluetooth there is none to turn on
      if (!ph.connected || ph.connected.os === 'ios' || ble || state === 'ready') card.hidden = true;
      else if (state !== 'connecting') card.hidden = false;
      row.setHint(t('For phone apps in windows, the whole screen here and the camera. The phone asks once.'));
    },
  };
};

UI.adbCard = () => {
  const { el, api } = UI;
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const STATES = {
    ready: ['good', t('Ready')], connecting: ['muted', t('Connecting…')], needsPair: ['bad', t('Not paired')],
    waitingWifi: ['bad', t('Off')], missing: ['bad', t('Missing')], error: ['bad', t('Problem')], off: ['muted', '—'],
    idle: ['muted', t('Not in use')], // everything is set to Limited (Native, shared/phonemodes.js): nothing switches it on or asks
  };
  const pill = el('span', { class: 'pill muted' });
  const retry = UI.button(t('Try Again'), () => api.phoneRetry(), 'small');
  const row = UI.row(t('Wireless debugging'), '', [pill, retry], { literal: true });
  let howOpen = false;
  const howBtn = UI.button(t('Show steps'), () => { howOpen = !howOpen; UI.state && update(UI.state); }, 'small');
  row.querySelector('.controls').prepend(howBtn);
  const how = el('ol', { class: 'how-steps' }, [
    t('On the phone, open Settings › About phone and tap Build number seven times.'),
    t('Open Settings › Developer options and turn on USB debugging.'),
    t('Turn on Wireless debugging on the same page. The phone needs a Wi-Fi network.'),
    t('Tap Pair device with pairing code and enter the code below, or tap Pair device with QR code and scan the QR code here.'),
    t('After the first pairing, TwinDesk turns wireless debugging on by itself.'),
  ].map((t) => el('li', { text: t })));

  const code = el('input', { type: 'text', placeholder: '123456', maxLength: 7, inputMode: 'numeric', autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': t('Pairing code') } });
  const where = el('input', { type: 'text', placeholder: t('Address:port (optional)'), autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': t('Pairing address') } });
  const pairBtn = UI.button(t('Pair'), () => api.phonePair({ code: code.value.replace(/\D/g, ''), where: where.value }), 'small primary'); // "123 456", "123-456" too
  code.onkeydown = where.onkeydown = (e) => { if (e.key === 'Enter') pairBtn.click(); };
  const pairRow = UI.row(t('Pairing code'), t('From the phone’s Pair device with pairing code, or type it in TwinDesk’s notification there'), [code, where, pairBtn]);

  // Android's own Pair device with QR code (shared/adbqr.js): only where this computer can do it.
  const qr = UI.adbQr ? UI.adbQr() : null;

  // Off: ADB only while something uses it (shared/adbrest.js, #760).
  const holdSw = UI.switch((v) => api.setPhone({ adbHold: v }), { label: t('Keep ADB connected') });
  const holdRow = UI.row(t('Keep ADB connected'), t('Off: over Wi-Fi, ADB disconnects after a minute without use and connects again when needed. Text copied on the phone then comes only from TwinDesk there.'), [holdSw]);

  const fullBtn = UI.button(t('Install'), () => api.phoneInstallFull(), 'small primary');
  const fullRow = UI.row(t('Notifications from the phone'), '', [fullBtn], { literal: true });
  const steps = UI.note('info', '');
  // The phone's preinstalled apps (shared/sysapps.js): listed by package name, Remove and Restore.
  let sysOpen = false;
  let sysApps = [];
  const sysBtn = UI.button(t('Show'), () => { sysOpen = !sysOpen; paintSys(); if (sysOpen) loadSys(); }, 'small');
  const sysRow = UI.row(t('Preinstalled apps'), t('Remove the apps the phone came with, or bring them back. Their data stays'), [sysBtn]);
  const sysFind = el('input', { type: 'search', class: 'hub-input', placeholder: t('Search apps'), spellcheck: false, autocomplete: 'off', attrs: { 'aria-label': t('Search apps') } });
  const sysNote = el('div', { class: 'hint', attrs: { 'data-literal': '' } });
  const sysList = el('div', { class: 'sysapps-list' });
  const sysBox = el('div', { class: 'sysapps', hidden: true }, [sysFind, sysNote, sysList]);
  sysFind.oninput = () => paintSys();
  async function loadSys() {
    sysNote.textContent = t('Asking the phone…');
    const r = api.sysApps ? await api.sysApps({ a: 'list' }).catch((e) => ({ ok: false, error: String(e && e.message) })) : { ok: false };
    sysApps = r && r.ok ? r.apps : [];
    sysNote.textContent = r && r.ok ? '' : String((r && r.error) || t('The phone didn’t answer'));
    paintSys();
  }
  async function actSys(app, a) {
    if (a === 'remove' && !window.confirm(t('Remove {app} from the phone? Restore brings it back.', { app: app.pkg }))) return;
    sysNote.textContent = '';
    const r = await api.sysApps({ a, pkg: app.pkg }).catch((e) => ({ ok: false, error: String(e && e.message) }));
    if (!r || !r.ok) sysNote.textContent = t('{app}: {error}', { app: app.pkg, error: String((r && r.error) || '') });
    await loadSys();
  }
  function paintSys() {
    sysBtn.textContent = sysOpen ? t('Hide') : t('Show');
    sysBox.hidden = !sysOpen;
    if (!sysOpen) return;
    const q = sysFind.value.trim().toLowerCase();
    const STATE = { on: t('On'), off: t('Off'), removed: t('Removed') };
    const rows = sysApps.filter((a) => !q || a.pkg.toLowerCase().includes(q)).slice(0, 300).map((a) => {
      const b = a.state === 'removed' ? UI.button(t('Restore'), () => actSys(a, 'restore'), 'small')
        : UI.button(t('Remove'), () => actSys(a, 'remove'), 'small danger');
      if (a.keep && a.state !== 'removed') b.disabled = true;
      return UI.row(a.pkg, STATE[a.state] || '', [b], { literal: true });
    });
    sysList.replaceChildren(...rows);
  }
  const card = UI.card(t('Wireless debugging'), [row, how, pairRow].concat(qr ? [qr.el] : [], [steps, holdRow, fullRow, sysRow, sysBox]));

  function update(s) {
    const ph = s.phone || {};
    const c = ph.connected;
    card.hidden = !c || c.os === 'ios'; // an iPhone or iPad has no wireless debugging
    if (card.hidden) return;
    const br = ph.bridge || { state: 'off' };
    const ready = br.state === 'ready';
    const off = br.state === 'waitingWifi';
    const [cls, label] = STATES[br.state] || STATES.off;
    pill.className = 'pill ' + (ready && br.inputBlocked ? 'bad' : cls);
    pill.textContent = ready && br.inputBlocked ? t('Touch blocked') : label;
    retry.hidden = ready;
    retry.textContent = br.state === 'idle' ? t('Set Up') : t('Try Again');
    row.setHint(off ? (/direct Wi-Fi/.test(br.message) ? t(br.message) : t('Off on the phone. Mirroring and ADB control need it; Accessibility control doesn’t.'))
      : ready && br.inputBlocked ? t('The screen works, but this Xiaomi blocks input. On the phone: Developer options › USB debugging (Security settings).')
        : ready ? t('Screen, apps, touch and keyboard, and the clipboard in the background')
          : br.state === 'idle' ? t('Not needed now: the mouse and keyboard, the screen and the sound are set to Limited. Set it up for Full (ADB), phone apps in windows and the camera.')
            : UI.adbMessage(br.message));
    // #387: the code field stays while wireless debugging is off or still being looked for, not only
    // in the moments canPair is set (it went back to Off each time, so the field showed for an instant).
    const pairable = ['needsPair', 'waitingWifi', 'connecting', 'error'].includes(br.state) || !!br.canPair;
    holdRow.hidden = !ph.settings;
    holdSw.set((ph.settings || {}).adbHold !== false);
    howBtn.hidden = ready;
    howBtn.textContent = howOpen ? t('Hide steps') : t('Show steps');
    how.hidden = ready || !howOpen;
    pairRow.hidden = !pairable;
    steps.set(br.state === 'needsPair' ? t('TwinDesk pairs with the phone’s wireless debugging once. After that, mirroring, phone apps and ADB control work without this step.') : '');
    if (qr) qr.update(s, pairable);
    if (UI.adbBle && UI.adbBle(s, card, row, pill)) {
      steps.set('');
      pairRow.hidden = how.hidden = howBtn.hidden = true;
      if (qr) qr.el.hidden = true;
    }

    // The standard build can't read notifications (Play Protect blocks downloaded apps that do).
    const full = !ph.adb || ph.adb.full !== false;
    const inst = br.install;
    fullRow.hidden = full && !(inst && inst.state === 'done');
    fullBtn.hidden = full;
    fullBtn.disabled = !ready || !br.fullApk || (inst && inst.state === 'installing');
    sysRow.hidden = !ready || !api.sysApps;
    if (sysRow.hidden && sysOpen) { sysOpen = false; paintSys(); }
    fullRow.setHint(inst && inst.state !== 'failed' && inst.message ? UI.adbMessage(inst.message, c.name)
      : !br.fullApk ? t('This build of TwinDesk doesn’t include the Android app.')
        : (() => {
          let message = t('The downloaded app can’t read notifications. Install the full app over it; settings and pairing stay.');
          if (!ready) message = t('{message} Needs wireless debugging.', { message });
          return inst && inst.state === 'failed' ? t('{error} {hint}', { error: UI.adbMessage(inst.message, c.name), hint: message }) : message;
        })());
  }
  return { el: card, update };
};

// Internet over USB (#277, shared/tether.js): the phone on the cable uses this computer's internet.
// Shown only for a phone that can (an older TwinDesk there never says so). On the Connection page.
// UI.tetherCard() → {el, update(state)}.
UI.tetherCard = () => {
  const { api } = UI;
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const STATES = {
    on: ['good', t('Connected')], starting: ['muted', t('Starting…')], ask: ['muted', t('Allow on the phone')],
    cable: ['muted', t('Waiting for the cable')], error: ['bad', t('Problem')], off: ['muted', t('Off')],
  };
  const pill = UI.el('span', { class: 'pill muted' });
  const sw = UI.switch((v) => api.hub({ do: 'tether', a: 'set', on: v }), { label: t('Internet over USB') });
  const row = UI.row(t('Internet over USB'), '', [pill, sw], { literal: true });
  const card = UI.card(t('Internet over USB'), [row]);
  const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);

  function update(s) {
    const v = s.hub && s.hub.tether;
    const c = s.phone && s.phone.connected;
    card.hidden = !c || !v || !v.can;
    if (card.hidden) return;
    sw.set(!!v.on);
    const [cls, label] = STATES[v.state] || STATES.off;
    pill.className = 'pill ' + cls;
    pill.textContent = label;
    pill.hidden = !v.on;
    row.setHint(!v.on ? t('The phone uses this computer’s internet through the USB cable, as a VPN there. Needs USB debugging. It comes back by itself when the phone is plugged in again.')
      : v.state === 'on' ? t('{down} down, {up} up through this computer', { down: mb(v.down), up: mb(v.up) })
        : v.state === 'cable' ? t('Plug the phone into this computer with USB debugging on.')
          : v.state === 'ask' ? t('Tap Allow in TwinDesk’s notification on the phone, then confirm Android’s VPN request.')
            : v.state === 'error' ? t(v.why || 'It stopped.')
              : t('Starting on the phone…'));
  }
  return { el: card, update };
};

// The phone's internet on this computer (#361, shared/phonenet.js): its mobile data, Wi-Fi or VPN,
// on the same Wi-Fi or its hotspot. Shown only for a phone that can. Next to Internet over USB.
// UI.phoneNetCard() → {el, update(state)}.
UI.phoneNetCard = () => {
  const { api } = UI;
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const STATES = { on: ['good', t('Connected')], starting: ['muted', t('Starting…')], error: ['bad', t('Problem')], off: ['muted', t('Off')] };
  const pill = UI.el('span', { class: 'pill muted' });
  const sw = UI.switch((v) => api.hub({ do: 'phonenet', a: 'set', on: v }), { label: t('Use the phone’s internet') });
  const row = UI.row(t('Use the phone’s internet'), '', [pill, sw], { literal: true });
  const card = UI.card(t('Phone’s internet'), [row]);
  const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);

  function update(s) {
    const v = s.hub && s.hub.phoneNet;
    const c = s.phone && s.phone.connected;
    card.hidden = !c || !v || !v.can;
    if (card.hidden) return;
    sw.set(!!v.on);
    const [cls, label] = STATES[v.state] || STATES.off;
    pill.className = 'pill ' + cls;
    pill.textContent = label;
    pill.hidden = !v.on;
    const vpn = v.vpn ? ' ' + t('The phone’s VPN is on: this computer reaches what it reaches.') : '';
    row.setHint(!v.on ? t('Web browsers and most apps here go through the phone’s mobile data, Wi-Fi or VPN, on the same Wi-Fi or its hotspot. Your proxy setting comes back when it stops.')
      : v.state === 'on' ? (v.manual ? t('Set this computer’s proxy to 127.0.0.1 port {port} (HTTP or SOCKS5) to use it.', { port: v.port }) + ' ' : '')
        + t('{down} down, {up} up through the phone', { down: mb(v.down), up: mb(v.up) }) + vpn
        : v.state === 'error' ? t(v.why || 'It stopped.')
          : t('Starting on the phone…'));
  }
  return { el: card, update };
};
