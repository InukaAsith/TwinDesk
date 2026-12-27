// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General tab (same cards as the PC's): open at login, the switching popup, firewall self-check
// (+ Fix), wake from the network, the desktop session and input access (Wayland), the
// helper, Bluetooth for devices not on this network, this computer and Quit (some desktops have
// no tray to quit from).
'use strict';

// Managed by the Linux host, shared by one-to-one and Multi-device.
// The state isn't known until a page shows it: asked once then.
let kwinAsked = false;
UI.kwinCheck = (info) => {
  if (kwinAsked || !info || info.state !== 'checking' || info.busy) return;
  kwinAsked = true;
  UI.api.kwinComponent('check');
};

function kwinSetupRow() {
  const t = (key) => I18n.t(key);
  const labels = {
    checking: 'Checking…', installed: 'Installed', external: 'System managed', missing: 'Not installed',
    deps: 'Dependencies needed', update: 'Version mismatch', conflict: 'Version mismatch',
    unsupported: 'Unsupported', failed: 'Failed', logout: 'Sign out first',
  };
  const actions = { deps: 'Install dependencies', missing: 'Install', update: 'Rebuild', installed: 'Fix' };
  const pending = { check: 'Checking…', deps: 'Installing…', install: 'Installing…', remove: 'Removing…' };
  const hints = {
    conflict: 'Update the input plugin using your package manager.',
    logout: 'Sign out and back in to finish the KWin update.',
    unsupported: 'Requires KWin 6.6 or later in the 6.x series.',
    missing: 'Build the input plugin for this KWin version and install it with administrator approval.',
  };
  const pill = UI.el('span', { class: 'pill' });
  const check = UI.button(t('Check again'), () => UI.api.kwinComponent('check'), 'small');
  const install = UI.button('', () => UI.api.kwinComponent(install.dataset.action), 'small primary');
  const remove = UI.button(t('Remove'), () => UI.api.kwinComponent('remove'), 'small');
  const row = UI.row(t('KDE window sharing'), '', [pill, install, check, remove], { literal: true });
  row.hidden = true;
  row.update = (info) => {
    row.hidden = !info;
    if (!info) return;
    UI.kwinCheck(info);
    const { state, busy, detail, active, version, experimental, packages, managed } = info;
    const ready = state === 'installed' || state === 'external';
    pill.textContent = t(pending[busy] || labels[state] || 'Failed');
    pill.className = 'pill ' + (busy || state === 'checking' ? '' : ready && !detail ? 'good' : 'bad');
    const hint = packages ? packages.join(', ') : t(hints[state] || (ready ? 'Move windows without moving the local pointer.' : hints.missing));
    row.title = detail || '';
    row.setHint([version && 'KWin ' + version, experimental && t('Experimental'),
      detail ? detail.trim().split('\n').pop().slice(-160) : active ? t('Bring back shared windows before making changes.') : hint,
    ].filter(Boolean).join(' · '));
    install.hidden = !actions[state];
    install.dataset.action = state === 'deps' ? 'deps' : 'install';
    install.textContent = actions[state] ? t(actions[state]) : '';
    remove.hidden = !managed;
    for (const button of [install, check, remove]) button.disabled = !!(busy || active);
  };
  return row;
}

UI.tab({
  id: 'general',
  order: 100,
  title: I18n.t('General'),
  color: 'linear-gradient(#aeaeb2, #636366)',
  desc: '',
  bottom: true,
  badge: (s) => ((s.firewall && s.firewall.ok === false && !s.firewall.checking) || s.setup.missing.includes('input') ? 'warn' : ''),
  build(body) {
    const { el, api } = UI;
    const t = (...args) => I18n.t(...args);
    const language = UI.langPicker((v) => api.setLanguage(v));
    language.set(I18n.locale);
    const startup = UI.switch((v) => api.setStartup(v), { label: t('Open at login') });
    // Received files (shared/received.js): where files sent here and saved from a phone go.
    const recvChange = UI.button(t('Change…'), () => api.chooseReceivedFolder(), 'small');
    const recvReset = UI.button(t('Downloads'), () => api.resetReceivedFolder(), 'small');
    const recvOpen = UI.button(t('Open'), () => api.openReceivedFolder(), 'small');
    const recvRow = UI.row(t('Received files'), '', [recvOpen, recvReset, recvChange], { literal: true });
    const notices = UI.noticeRows ? UI.noticeRows() : null;
    const hudSw = UI.switch((v) => api.setApp({ hud: v }), { label: t('Show a popup when switching') });
    // Off, While connected, or Always: connected or not, for a computer on its own (settings.app.keepAwake, keepAwakeAlways)
    const awakeSeg = UI.pictures([
      { value: 'off', pic: 'awake-off', label: t('Off') }, { value: 'connected', pic: 'awake-connected', label: t('While connected') }, { value: 'always', pic: 'awake-always', label: t('Always') },
    ], (v) => api.setApp({ keepAwake: v !== 'off', keepAwakeAlways: v === 'always' }), t('Keep the display awake')); // #240, shared/keepawake.js
    const proximityLabel = t('Lock this computer when the phone disconnects');
    const proximitySw = UI.switch((v) => api.setProximityLock(v), { label: proximityLabel, disabled: true });
    const proximityHint = t('If the last paired phone disconnects unexpectedly, you have 15 seconds to cancel.');
    const proximityRow = UI.row(proximityLabel, proximityHint, [proximitySw]);
    const lockAway = UI.lockAwayRow ? UI.lockAwayRow() : null; // shared/ui-near.js
    const lockSw = UI.switch((v) => api.setApp({ lockTogether: v }), { label: t('Lock together') }); // #322, shared/locksync.js
    const fwPill = el('span', { class: 'pill' });
    const fwCheck = UI.button(t('Check again'), () => api.checkFirewall(), 'small');
    const fwFix = UI.button(t('Fix'), () => api.fixFirewall(), 'small primary');
    const fwRow = UI.row(t('Firewall'), '', [fwPill, fwCheck, fwFix], { literal: true });
    const wakeSw = UI.switch((v) => api.setWake(v), { label: t('Wake from the network') });
    const wakeRow = UI.row(t('Let the other computer wake {me}'), '', [wakeSw]);
    const sessPill = el('span', { class: 'pill' });
    const sessRow = UI.row(t('Desktop session'), '', [sessPill], { literal: true });
    const inPill = el('span', { class: 'pill' });
    const inFix = UI.button(t('Fix'), () => api.fixInput(), 'small primary');
    // #144: the input group lets every program read the keyboard; the helper has it on its own now.
    const inLeave = UI.button(t('Leave the group'), () => api.leaveInputGroup(), 'small');
    const inRemove = UI.button(t('Remove'), () => api.removeInput(), 'small');
    const inRow = UI.row(t('Input access'), '', [inPill, inFix, inLeave, inRemove], { literal: true });
    const helperPill = el('span', { class: 'pill' });
    const kwin = kwinSetupRow();
    const helperRow = UI.row(t('Mouse and keyboard helper'), '', [helperPill]);
    const deviceName = el('span', { class: 'value', attrs: { 'data-literal': '' } });
    const deviceRow = UI.row(t('Computer name'), t('How other computers see this one'), [deviceName]);
    // Bluetooth when not on the same network: with phones (on unless switched off), with computers (off unless switched on).
    const bleSw = UI.switch((v) => api.setNet({ ble: v }), { label: t('Bluetooth with phones') });
    const bleRow = UI.row(t('Bluetooth with phones'), '', [bleSw]);
    const blePcSw = UI.switch((v) => api.setNet({ blePc: v }), { label: t('Bluetooth with computers') });
    const blePcRow = UI.row(t('Bluetooth with computers'), '', [blePcSw]);
    // Bluetooth off altogether while the session is on the same Wi-Fi (blepolicy.js wifiQuiet).
    // Tailscale (#161, shared/tailnet.js): reaching a paired device away from its network.
    const relayCard = UI.relayCard ? UI.relayCard() : null; // General › Your own relay
    const tailSw = UI.switch((v) => api.setNet({ tailscale: v }), { label: t('Connect through Tailscale') });
    const tailRow = UI.row(t('Connect through Tailscale'), '', [tailSw]);
    const tailHere = UI.row(t('This computer on Tailscale'), '', []);
    const tailHow = UI.row(t('How to set it up'), t('To connect away from home, also from a phone on mobile data: install Tailscale on both devices and sign in to the same account. Pair them once on the same network, or with Connect by address and the other one’s Tailscale address (100.x.y.z). Afterwards, while Tailscale is on, TwinDesk reconnects through it when the other device isn’t on this network.'), []);
    // Network for TwinDesk (#350): which interface's address it gives out first (Overview, QR, Wake).
    const ifaceSel = UI.select([{ value: '', label: t('Automatic') }], (v) => api.setNet({ iface: v }));
    const ifaceRow = UI.row(t('Network for TwinDesk'), '', [ifaceSel.el]);
    // Network fallback (shared/netlink.js, off by default; one-to-one): a Wi-Fi link when the network drops.
    const fallbackSw = UI.switch((v) => api.setNet({ fallback: v }), { label: t('Network fallback') });
    const fallbackRow = UI.row(t('Network fallback'), '', [fallbackSw]);
    const bleWifiSw = UI.switch((v) => api.setNet({ bleWifiOff: v }), { label: t('Turn off Bluetooth on Wi-Fi connections') });
    const bleWifiRow = UI.row(t('Turn off Bluetooth on Wi-Fi connections'), '', [bleWifiSw]);
    // An iPhone's own notifications, incoming calls, now-playing and battery over Bluetooth with no app
    // on the phone (ANCS/AMS/Battery; ancsmanager.js, linux-helper ble.c). Each off by default.
    const ancsNotifSw = UI.switch((v) => api.setAncs({ notif: v }), { label: t('Notifications') });
    const ancsCallSw = UI.switch((v) => api.setAncs({ call: v }), { label: t('Incoming calls') });
    const ancsMediaSw = UI.switch((v) => api.setAncs({ media: v }), { label: t('Now playing') });
    const ancsBatterySw = UI.switch((v) => api.setAncs({ battery: v }), { label: t('Battery') });
    const ancsIntro = UI.row(t('iPhone over Bluetooth'), t('Show your iPhone’s notifications, incoming calls, now-playing and battery on this computer over Bluetooth — no app on the iPhone. Pair the iPhone with this computer first. Each is off by default because it opens a second Bluetooth link to the iPhone, which can disturb the main connection.'), []);
    const ancsStateRow = UI.row(t('Status'), '', []);
    const ancsCard = UI.card(t('iPhone over Bluetooth'), [
      ancsIntro,
      UI.row(t('Notifications'), '', [ancsNotifSw]),
      UI.row(t('Incoming calls'), '', [ancsCallSw]),
      UI.row(t('Now playing'), '', [ancsMediaSw]),
      UI.row(t('Battery'), '', [ancsBatterySw]),
      ancsStateRow,
    ]);
    // Hosting Wi-Fi Direct beside this computer's own Wi-Fi network (wifi.js: a second interface, set up as root once).
    const keepSw = UI.switch((v) => api.setNet({ keepWifi: v }), { label: t('Keep Wi-Fi while hosting Wi-Fi Direct') });
    const keepSetup = UI.button(t('Set up'), () => api.wifiSetup(), 'small');
    const keepRow = UI.row(t('Keep Wi-Fi while hosting Wi-Fi Direct'), '', [keepSetup, keepSw]);
    // The same setup also keeps Bluetooth links this computer opens up through a second of silence (wifi.js bleTimeout).
    const steadySetup = UI.button(t('Set up'), () => api.wifiSetup(), 'small');
    const steadyRow = UI.row(t('Steadier Bluetooth links'), '', [steadySetup], { literal: true });
    const btPill = el('span', { class: 'pill' });
    const btRow = UI.row(t('Bluetooth'), t('For a phone or computer that isn’t on this network'), [btPill, UI.button(t('Open'), () => api.openBluetoothSettings(), 'small')]);

    const media = UI.mediaControlsRow(); // a phone's media controls on the Phone page (shared/ui-nowplaying.js)
    // Appearance: the phone's wallpaper (settings.phone.wallpaper, was on the Phone page).
    const wallSw = UI.switch((v) => api.setPhone({ wallpaper: v }), { label: t('Show the phone’s wallpaper') });
    const wallRow = UI.row(t('Show the phone’s wallpaper'), t('On its tile and Overview. TwinDesk on the phone reads it once wireless debugging is set up'), [wallSw]);
    // Theme and accent colour (shared/look.js, shared/ui-look.js).
    const styleRow = UI.styleRow((v) => api.setLook({ style: v })); // Glass or Simple (shared/ui-glass.css)
    const themeRow = UI.themeRow((v) => api.setLook({ theme: v }));
    const accentRow = UI.accentRow((v) => api.setLook(v));
    // Its sections listed on the left, the one that is open beside them; Permissions first.
    // Advanced: how input travels (shared/inputlane.js). UDP (tdv2, the default): moves on their own
    // lane beside the session. TCP (tdv1): everything on the session. Read at startup, so Restart shows.
    let protoStart = null; // the protocol this run started with
    const protoRestart = UI.button(t('Restart'), () => api.relaunch(), 'small');
    protoRestart.hidden = true;
    const protoSel = UI.select([
      { value: 'udp', label: t('UDP (tdv2)') }, { value: 'tcp', label: t('TCP (tdv1)') },
    ], (v) => { api.setApp({ inputProtocol: v }); protoRestart.hidden = v === protoStart; });
    const protoRow = UI.row(t('Input protocol'), t('UDP moves the pointer faster. TCP works on networks that block UDP. Applies after a restart'), [protoSel, protoRestart]);
    // Prioritize performance over battery life (settings.app.keepPinging, shared/quiet.js, #143): off, a
    // session nothing uses stops pinging every second so a phone or laptop can sleep; on, as before.
    const pingSw = UI.switch((v) => api.setApp({ keepPinging: v }), { label: t('Prioritize performance over battery life') });
    const pingRow = UI.row(t('Prioritize performance over battery life'), t('Checks the connection every second, even when nothing is in use. Off: an idle connection is checked every few minutes, and at once when something starts, so phones and laptops can sleep'), [pingSw]);
    // Local API (shared/localapi.js): the person's own scripts on this computer.
    const apiSw = UI.switch((v) => api.setApp({ localApi: v }), { label: t('Local API') });
    const apiRow = UI.row(t('Local API'), '', [apiSw], { literalHint: true });
    // Task alerts: twindesk-notify (bin/ in TwinDesk's folder) runs a command and tells the phone when it ends (shared/task-alerts.js)
    let notifyCmd = '';
    const notifyRow = UI.row(t('Task alerts'), '', [UI.button(t('Copy'), () => notifyCmd && api.copyText(notifyCmd), 'small')], { literalHint: true });
    notifyRow.hidden = true;
    const engines = UI.enginesRows(); // Engines in use, while connected (shared/ui-engines.js)
    const modules = UI.modulesCard ? UI.modulesCard() : { card: null, update() {} }; // General › Plugins & Modules (shared/ui-modules.js)
    // Debug (shared/ui-debug.js, Multi-device): its page opens from here instead of the sidebar.
    const debugBtn = UI.button(t('Open'), () => UI.go('debug'), 'small');
    const debugPill = el('span', { class: 'pill good', text: t('On') });
    debugPill.hidden = true;
    const debugCard = UI.card(t('Debug'), [UI.row(t('Debug'), t('Status, logs, screenshots and diagnostics of any device'), [debugPill, debugBtn])]);
    debugCard.hidden = true;
    const autoRow = UI.autoPhoneRow ? UI.autoPhoneRow() : null; // Connect to a paired phone when it's nearby (shared/ui-home.js)
    const sections = UI.sections([ // and what plugins add (shared/ui-plugins.js)
      UI.card(t('Permissions'), [fwRow, btRow, steadyRow]),
      UI.card(t('Startup'), [
        UI.row(t('Open at login'), t('Starts in the tray'), [startup]),
        ...(autoRow ? [autoRow] : []),
        ...(UI.startRow ? [UI.startRow()] : []), // Open TwinDesk to: Home or Connection (shared/ui-home.js)
        recvRow,
        UI.row(t('Keep the display awake'), '', [awakeSeg.el]),
        UI.row(t('Lock together'), t('This computer locks when another connected computer locks, and the other way round. On each computer'), [lockSw]),
      ]),
      UI.card(t('Security'), [proximityRow, lockAway && lockAway.el].filter(Boolean)),
      UI.card(t('Privacy'), [
        UI.row(t('Hide TwinDesk from screen shares'), t('Not available on Linux: its desktops have no way to leave a window out of a screen share.')),
      ]),
      UI.card(t('Appearance'), [
        styleRow,
        themeRow,
        accentRow,
        UI.arrangeRow ? UI.arrangeRow() : null,
        UI.row(t('Show a popup when switching'), t('When the mouse and keyboard move between devices'), [hudSw]),
        ...(notices ? notices.rows : []), // New badges, Update reminders (shared/ui-new.js)
        wallRow,
        media.el,
      ]),
      UI.card(t('Language'), [
        UI.row(t('Language'), t('Some pages are still in English. Changing the language restarts TwinDesk.'), [language]),
      ]),
      UI.card(t('Tutorial'), [
        UI.row(t('Tour of TwinDesk'), t('How to install TwinDesk on your other device, connect it, and what each page does.'), [UI.button(t('Show the tour'), () => window.Tour && Tour.start(), 'small')]),
        UI.row(t('What’s new'), t('What came in this version.'), [UI.button(t('Show'), () => window.Tour && Tour.news(), 'small')]),
      ]),
      UI.card(t('Network and Bluetooth'), [ifaceRow, bleRow, blePcRow, bleWifiRow, fallbackRow, wakeRow, keepRow]),
      ...(api.setAncs ? [ancsCard] : []),
      UI.card(t('Tailscale'), [tailRow, tailHere, tailHow]),
      relayCard ? relayCard.el : null, // your own relay (shared/ui-relay.js)
      UI.card(t('This computer'), [deviceRow, sessRow, inRow, helperRow, kwin]),
      UI.card(t('Connections'), [pingRow, apiRow, notifyRow]),
      ...(modules.card ? [modules.card] : []),
      UI.card(t('Advanced'), [protoRow, ...engines.rows]),
      debugCard,
      UI.card(t('Quit'), [
        UI.row(t('Quit TwinDesk'), t('Stops sharing until you open it again'), [UI.button(t('Quit'), () => api.quit(), 'small')]),
      ], { cls: 'keep-on' }),
      ...(UI.pluginGeneral ? UI.pluginGeneral() : []),
    ], { tabs: true });
    body.append(sections);

    return (s) => {
      debugCard.hidden = !(UI.tabs || []).some((d) => d.id === 'debug'); // the Debug module, in Multi-device
      debugPill.hidden = !(s.debug && s.debug.debuggedBy && s.debug.debuggedBy.length); // someone debugging this computer now
      engines.update(s);
      modules.update(s);
      if (autoRow) autoRow.update(s);
      if (s.app) {
        const proto = s.app.inputProtocol === 'tcp' ? 'tcp' : 'udp';
        if (protoStart === null) protoStart = proto;
        protoSel.set(proto);
        protoRestart.hidden = proto === protoStart;
      }
      styleRow.render(s.look);
      themeRow.render(s.look && s.look.theme);
      accentRow.render(s.look);
      sections.spy();
      media.update(s);
      wallSw.set(!s.phone || !s.phone.settings || s.phone.settings.wallpaper !== false);
      startup.set(s.startup);
      hudSw.set(s.app.hud);
      if (notices) notices.set(s);
      awakeSeg.set(s.app.keepAwake === false ? 'off' : s.app.keepAwakeAlways === true ? 'always' : 'connected');
      const canLock = s.proximityLockSupported === true;
      proximitySw.disable(!canLock);
      if (lockAway) lockAway.update(s, canLock);
      proximitySw.set(canLock && s.app.proximityLock === true);
      proximityRow.setHint(canLock ? proximityHint : t('Automatic screen locking is unavailable on this desktop.'));
      lockSw.set(s.app.lockTogether === true);
      pingSw.set(s.app.keepPinging === true);
      apiRow.hidden = !s.localApi;
      notifyCmd = s.localApi && s.localApi.on && s.localApi.notify ? (/\s/.test(s.localApi.notify) ? `"${s.localApi.notify}"` : s.localApi.notify) : '';
      notifyRow.hidden = !notifyCmd;
      if (notifyCmd) notifyRow.setHint(t('Put {cmd} before a command in a terminal, and the phone tells you when it ends. Turn on Task alerts in the phone’s Notifications', { cmd: notifyCmd }));
      if (s.localApi) {
        apiSw.set(!!s.localApi.on);
        apiRow.setHint(s.localApi.on ? t('For your own scripts here: its address and key are in {file}, and the key changes each time it starts', { file: s.localApi.file }) : t('Lets your own scripts on this computer send files and set the clipboard. Nothing from a browser'));
      }
      const f = s.files || {};
      recvReset.hidden = !f.receivedFolder;
      const receivedDescription = t('Files sent to {me} from another computer or a phone, and what’s saved from a phone’s Files and Photos', { me: s.device.name });
      recvRow.setHint(f.receivedFolder && f.received !== f.receivedFolder
        ? t('{folder} isn’t there now: Downloads meanwhile. {description}', { folder: f.receivedFolder, description: receivedDescription })
        : t('{folder} · {description}', { folder: f.received || t('Downloads'), description: receivedDescription }));
      const fw = s.firewall || {};
      fwPill.textContent = fw.checking ? t('Checking…') : fw.ok ? t('OK') : fw.ok === false ? t('Needs a fix') : '';
      fwPill.className = 'pill ' + (fw.checking ? 'muted' : fw.ok ? 'good' : 'bad');
      fwRow.setHint(fw.checking ? '' : fw.message ? t(fw.message) : '');
      fwCheck.disabled = !!fw.checking;
      fwFix.hidden = fw.checking || fw.ok !== false;
      const w = s.wake || {};
      wakeSw.set(w.on === true);
      wakeSw.disable(!w.checked || w.on == null || !!w.busy);
      wakeRow.setHint(w.error ? t(w.error) : w.busy ? t('Changing…') : !w.checked ? t('Checking…')
        : w.on == null ? t('No wired network adapter here can wake {me}')
          : t('Its wired network adapter wakes {me} on a magic packet. Asks for your password to change it'));

      const ss = s.session || {};
      const x11 = ss.type === 'x11';
      const wl = ss.type === 'wayland';
      sessPill.textContent = x11 ? 'X11' : wl ? 'Wayland' : t('Unknown');
      sessPill.className = 'pill ' + (x11 || wl ? 'good' : 'muted');
      sessRow.setHint([ss.desktop, ss.wsl ? 'WSL' : '', ss.input ? t('input through {how}', { how: ss.input === 'uinput' ? t('uinput (Wayland)') : t('XInput2 and XTest') }) : ''].filter(Boolean).join(', '));
      inRow.hidden = !wl;
      const a = ss.access || {};
      const ok = a.uinput && a.read;
      inPill.textContent = a.group ? t('Too wide') : ok ? t('OK') : a.uinput ? t('Partly') : t('Needs a fix');
      inPill.className = 'pill ' + (ok && !a.group ? 'good' : 'bad');
      inFix.hidden = ok && (a.scoped || !a.group);
      inLeave.hidden = !(a.group && a.scoped);
      inRemove.hidden = !(a.scoped || a.group || a.stale) || (a.group && a.scoped); // one button at a time
      inRow.setHint(ss.inputNote ? t(ss.inputNote)
        : a.group && a.scoped ? t('Your account is in the input group: every program you run can read the keyboard. TwinDesk doesn’t need that')
          : a.group ? t('Works through the input group, which lets every program you run read the keyboard. Fix gives that to the TwinDesk helper alone; then leave the group')
            : ok ? t('Only the TwinDesk helper reads the mouse and keyboard (to cross over and for the hotkey) and injects through uinput. Remove undoes it')
              : a.stale ? t('TwinDesk was updated: Fix once more for its new helper (asks for your password)')
                : a.uinput ? t('Can be controlled, but can’t read the mouse and keyboard to cross over')
                  : t('Needed to share the mouse and keyboard on Wayland. Fix gives that to the TwinDesk helper alone, not to your account. Asks for your password once'));
      inRow.hint.classList.toggle('bad', !!a.group && !ss.inputNote);
      const h = s.kvmState.helper;
      helperPill.textContent = h ? (h === 'starting' ? t('Starting…') : t('Not running')) : t('Running');
      helperPill.className = 'pill ' + (h ? (h === 'starting' ? 'muted' : 'bad') : 'good');
      kwin.update(s.pcApps?.kwin);
      helperRow.setHint(h && h !== 'starting' ? t(h) : '');
      if (api.setAncs) {
        const an = s.ancs || {};
        ancsNotifSw.set(an.notif === true);
        ancsCallSw.set(an.call === true);
        ancsMediaSw.set(an.media === true);
        ancsBatterySw.set(an.battery === true);
        const anyAncs = an.notif || an.call || an.media || an.battery;
        const parts = [];
        if (an.nowPlaying && an.nowPlaying.title) parts.push(t('Now playing: {title}', { title: [an.nowPlaying.title, an.nowPlaying.artist].filter(Boolean).join(' — ') }));
        if (typeof an.battery === 'number') parts.push(t('Battery {n}%', { n: an.battery }));
        ancsStateRow.setHint(!anyAncs ? t('Off. Turn on what you’d like to see from your iPhone.')
          : an.running ? (parts.length ? parts.join(' · ') : t('Connected to your iPhone over Bluetooth'))
          : an.device ? t('Connecting to your iPhone over Bluetooth…')
          : t('Waiting for your iPhone. Pair it with this computer in Bluetooth settings and keep it connected over Bluetooth.'));
      }
      const n = s.net || {};
      const radio = h && h !== 'starting' ? t('Needs the helper running')
        : n.radio === 'off' ? t('Bluetooth is off in this computer’s settings')
          : n.radio === 'unsupported' ? t('This computer’s Bluetooth can’t do it (needs Bluetooth LE and BlueZ)') : '';
      bleSw.set(n.ble !== false);
      bleRow.setHint(n.ble === false ? t('Only phones on this network or a USB cable connect')
        : radio || t('A phone nearby connects through Bluetooth; files and screens switch to Wi-Fi for a moment'));
      blePcSw.set(n.blePc === true);
      bleWifiSw.set(n.bleWifiOff !== false);
      fallbackRow.hidden = typeof location !== 'undefined' && /\/mesh\//.test(location.pathname); // one-to-one for now
      fallbackSw.set(n.fallback === true);
      fallbackRow.setHint(n.fallback === true ? t('When the Wi-Fi drops, the phone makes a Wi-Fi Direct link and this computer joins it, so screens, sound and files go on. Back on the usual Wi-Fi when the phone sees it again')
        : t('Off: when the Wi-Fi drops, the session goes on through Bluetooth only'));
      {
        const kinds = { wifi: t('Wi-Fi'), ethernet: t('Ethernet'), virtual: t('Virtual'), other: t('Network') };
        const list = n.ifaces || [];
        const gone = n.iface && !list.some((i) => i.name === n.iface);
        ifaceSel.options([{ value: '', label: t('Automatic') }, ...list.map((i) => ({ value: i.name, label: `${i.name}, ${kinds[i.kind] || i.kind}, ${i.address}` })),
          ...(gone ? [{ value: n.iface, label: t('{name} (not connected)', { name: n.iface }) }] : [])]);
        ifaceSel.set(n.iface || '');
        ifaceRow.setHint(gone ? t('{name} isn’t connected now: TwinDesk uses the others until it’s back', { name: n.iface })
          : n.iface ? t('Its address is the one TwinDesk shows and gives out first. Discovery still uses every network')
            : t('The network the connected device is on, else the one of the default route'));
      }
      tailSw.set(n.tailscale !== false);
      tailRow.setHint(n.tailscale === false ? t('Off: only this network, Bluetooth and the cable') : t('When the other device isn’t on this network, TwinDesk tries its Tailscale address'));
      tailHere.setHint((n.tailnet || []).length ? n.tailnet.join(', ') : t('Not on Tailscale now'));
      if (relayCard) relayCard.update(n.relay);
      bleWifiRow.setHint(n.bleWifiOff === false ? t('Bluetooth stays on beside the Wi-Fi, the way back if it drops')
        : n.bleOff ? t('Off now: the session is on the same Wi-Fi. Bluetooth comes back when it ends')
          : t('On the same Wi-Fi network (not Wi-Fi Direct), Bluetooth goes off until the session ends. With a computer, phones can’t find this one meanwhile'));
      blePcRow.setHint(n.blePc !== true ? t('Only computers on this network connect')
        : radio || t('A computer nearby connects through Bluetooth; files and screens switch to Wi-Fi for a moment'));
      const sd = n.side || {};
      steadyRow.hidden = !!sd.current || (n.ble === false && n.blePc !== true) || n.radio === 'unsupported';
      steadySetup.disabled = sd.setup === 'asking';
      steadyRow.setHint(sd.setup === 'asking' ? t('Waiting for your password…')
        : sd.setup && sd.setup !== 'declined' ? t('Setup didn’t work: {error}', { error: sd.setup })
          : t('A phone or Mac busy with Wi-Fi for a moment stays connected (5 s before a Bluetooth link counts as lost, not 0.4 s). Asks for your password once'));
      keepRow.hidden = !sd.possible;
      keepSw.set(sd.keep !== false);
      keepSetup.hidden = !!sd.ready || sd.keep === false;
      keepSetup.disabled = sd.setup === 'asking';
      keepRow.setHint(sd.keep === false ? t('Hosting Wi-Fi Direct takes this computer off its Wi-Fi network until it ends')
        : sd.setup === 'asking' ? t('Waiting for your password…')
          : sd.ready ? t('Wi-Fi Direct runs on a second interface beside this computer’s Wi-Fi network, which stays connected')
            : sd.setup === 'declined' ? t('Not set up: the password prompt was cancelled. Until it is, hosting takes this computer off its Wi-Fi network')
              : sd.setup ? t('Setup didn’t work: {error}', { error: sd.setup })
                : t('This Wi-Fi adapter can host beside its network. Asks for your password once (the first time it’s needed, or Set up)'));
      btPill.textContent = n.radio === 'off' ? t('Off') : n.radio === 'unsupported' ? t('Not supported') : n.radio === 'idle' ? t('Idle') : n.radio ? t('On') : t('Unknown');
      btPill.className = 'pill ' + (n.radio === 'off' || n.radio === 'unsupported' ? 'bad' : n.radio === 'idle' ? 'muted' : n.radio ? 'good' : 'muted');
      deviceName.textContent = s.device.name;
    };
  },
});
