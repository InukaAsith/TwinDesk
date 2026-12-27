// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General tab, in sections: Startup (start with Windows, received files), Appearance (the switching
// popup, the phone's wallpaper, media controls), Overview (what it shows), Network and Bluetooth,
// Permissions (firewall self-check + Fix, Bluetooth, Location) and This computer (its name, the
// helper, the virtual display driver for Extend).
'use strict';

UI.tab({
  id: 'general',
  order: 100,
  title: I18n.t('General'),
  color: 'linear-gradient(#aeaeb2, #636366)',
  desc: '',
  bottom: true,
  badge: (s) => (s.firewall && s.firewall.ok === false && !s.firewall.checking ? 'warn' : ''),
  build(body) {
    const { el, api } = UI;
    const t = (...args) => I18n.t(...args);
    const language = UI.langPicker((v) => api.setLanguage(v));
    language.set(I18n.locale);
    const startup = UI.switch((v) => api.setStartup(v), { label: t('Start with Windows') });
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
    const hideSw = UI.switch((v) => api.setApp({ hideFromShares: v }), { label: t('Hide TwinDesk from screen shares') }); // shared/hideshare.js
    const lockAway = UI.lockAwayRow ? UI.lockAwayRow() : null; // shared/ui-near.js
    const lockSw = UI.switch((v) => api.setApp({ lockTogether: v }), { label: t('Lock together') }); // #322, shared/locksync.js
    const fwPill = el('span', { class: 'pill' });
    const fwCheck = UI.button(t('Check again'), () => api.checkFirewall(), 'small');
    const fwFix = UI.button(t('Fix'), () => api.fixFirewall(), 'small primary');
    const fwRow = UI.row(t('Firewall'), '', [fwPill, fwCheck, fwFix], { literal: true });
    // (as the Mac): wake is a switch; Send to sends files from Explorer.
    const wakeSw = UI.switch((v) => api.setWake(v), { label: t('Wake from the network') });
    const wakeRow = UI.row(t('Let the other computer wake {me}'), '', [wakeSw]);
    // Right-click menu (shared/menuitems.js): TwinDesk's entries in File Explorer, all or one by one.
    const menuSw = {};
    const menuRow = (k, label, hint) => { menuSw[k] = UI.switch((v) => api.setMenu({ [k]: v }), { label }); return UI.row(label, hint, [menuSw[k]]); };
    const menuAll = menuRow('on', t('TwinDesk in the right-click menu'), t('On files and folders in File Explorer. Choose what it has:'));
    const menuRows = [
      menuRow('send', t('Send files to a device'), ''),
      menuRow('qr', t('Share by QR code'), t('In Windows 11’s menu')),
      menuRow('import', t('Import from phone'), t('On folders')),
      menuRow('capture', t('Capture from phone'), t('On folders')),
      menuRow('share', t('Share folder'), t('On folders')),
      menuRow('sendto', t('TwinDesk in Send to'), ''),
    ];
    const helperPill = el('span', { class: 'pill' });
    const helperRow = UI.row(t('Mouse and keyboard helper'), '', [helperPill]);
    const vddPill = el('span', { class: 'pill' });
    const vddInstall = UI.button(t('Install'), () => api.installVdd(), 'small primary');
    const vddRow = UI.row(t('Virtual display driver'), '', [vddPill, vddInstall]); // Share screen › Extend (vdd.js)
    // Bluetooth when not on the same network: with phones (on unless switched off), with computers (off unless switched on).
    const bleSw = UI.switch((v) => api.setNet({ ble: v }), { label: t('Bluetooth with phones') });
    const bleRow = UI.row(t('Bluetooth with phones'), '', [bleSw]);
    const blePcSw = UI.switch((v) => api.setNet({ blePc: v }), { label: t('Bluetooth with computers') });
    const blePcRow = UI.row(t('Bluetooth with computers'), '', [blePcSw]);
    // How an iPhone or iPad links over Bluetooth (windows/main.js, ble.host): Automatic hosts here and
    // falls back to the phone advertising; This computer hosts never gives up; The phone hosts forces it.
    const bleRoleSel = UI.select([
      { value: 'auto', label: t('Automatic') },
      { value: 'pc', label: t('This computer hosts') },
      { value: 'phone', label: t('The phone hosts') },
    ], (v) => api.setNet({ bleRole: v }));
    const bleRoleRow = UI.row(t('iPhone Bluetooth link'), t('How an iPhone or iPad stays connected over Bluetooth. Automatic lets this computer host when it can and the phone otherwise; choose This computer hosts if your iPhone keeps disconnecting.'), [bleRoleSel.el]);
    // Per-device override for the iPhone connected now: Default follows the setting above, or force one
    // way for this iPhone only (windows/main.js bleRoleFor, net.bleRoleBy[deviceId]). Shown only for an iPhone.
    let bleRoleByMap = {}; // last map from state, so a change merges instead of replacing it
    let bleRoleCurId = '';
    const bleRoleDevSel = UI.select([
      { value: 'auto', label: t('Default (use the setting above)') },
      { value: 'pc', label: t('This computer hosts') },
      { value: 'phone', label: t('The phone hosts') },
    ], (v) => {
      if (!bleRoleCurId) return;
      const by = { ...bleRoleByMap };
      if (v === 'pc' || v === 'phone') by[bleRoleCurId] = v; else delete by[bleRoleCurId];
      bleRoleByMap = by;
      api.setNet({ bleRoleBy: by });
    });
    const bleRoleDevRow = UI.row(t('This iPhone’s Bluetooth link'), '', [bleRoleDevSel.el]);
    bleRoleDevRow.hidden = true;
    // An iPhone's own notifications, incoming calls, now-playing and battery over Bluetooth, with no app
    // on the iPhone (ANCS/AMS/Battery; shared/ancsfeed.js, windows/ancs.js). Each off by default: it
    // opens a second Bluetooth link to the iPhone (this computer as its central), which can disturb the
    // main connection, so it's strictly opt-in. Needs the iPhone paired with Windows first.
    const ancsNotifSw = UI.switch((v) => api.setAncs({ notif: v }), { label: t('Notifications') });
    const ancsCallSw = UI.switch((v) => api.setAncs({ call: v }), { label: t('Incoming calls') });
    const ancsMediaSw = UI.switch((v) => api.setAncs({ media: v }), { label: t('Now playing') });
    const ancsBatterySw = UI.switch((v) => api.setAncs({ battery: v }), { label: t('Battery') });
    const ancsIntro = UI.row(t('iPhone over Bluetooth'), t('Show your iPhone’s notifications, incoming calls, now-playing and battery on this computer over Bluetooth — no app on the iPhone. Pair the iPhone with Windows first. Each is off by default because it opens a second Bluetooth link to the iPhone, which can disturb the main connection.'), []);
    const ancsStateRow = UI.row(t('Status'), '', []);
    const ancsCard = UI.card(t('iPhone over Bluetooth'), [
      ancsIntro,
      UI.row(t('Notifications'), '', [ancsNotifSw]),
      UI.row(t('Incoming calls'), '', [ancsCallSw]),
      UI.row(t('Now playing'), '', [ancsMediaSw]),
      UI.row(t('Battery'), '', [ancsBatterySw]),
      ancsStateRow,
    ]);
    // Bluetooth off altogether while the session is on the same Wi-Fi (blepolicy.js wifiQuiet).
    // Tailscale (#161, shared/tailnet.js): reaching a paired device away from its network.
    const relayCard = UI.relayCard ? UI.relayCard() : null; // General › Your own relay
    const tailSw = UI.switch((v) => api.setNet({ tailscale: v }), { label: t('Connect through Tailscale') });
    const tailRow = UI.row(t('Connect through Tailscale'), '', [tailSw]);
    const tailHere = UI.row(t('This computer on Tailscale'), '', []);
    const tailHow = UI.row(t('How to set it up'), t('To connect away from home, also from a phone on mobile data: install Tailscale on both devices and sign in to the same account. Pair them once on the same network, or with Connect by address and the other one’s Tailscale address (100.x.y.z). Afterwards, while Tailscale is on, TwinDesk reconnects through it when the other device isn’t on this network.'), []);
    // Network fallback (shared/netlink.js, off by default; one-to-one): a Wi-Fi link when the network drops.
    const fallbackSw = UI.switch((v) => api.setNet({ fallback: v }), { label: t('Network fallback') });
    const fallbackRow = UI.row(t('Network fallback'), '', [fallbackSw]);
    const bleWifiSw = UI.switch((v) => api.setNet({ bleWifiOff: v }), { label: t('Turn off Bluetooth on Wi-Fi connections') });
    const bleWifiRow = UI.row(t('Turn off Bluetooth on Wi-Fi connections'), '', [bleWifiSw]);
    // What Windows has to allow, in one place (each is also asked for where a feature needs it).
    const btPill = el('span', { class: 'pill' });
    const btRow = UI.row(t('Bluetooth'), t('For a phone or computer that isn’t on this network'), [btPill, UI.button(t('Open'), () => api.openBluetoothSettings(), 'small')]);
    const locRow = UI.row(t('Location'), t('To join a phone’s or computer’s Wi-Fi Direct (Windows shows Wi-Fi networks only with it)'), [UI.button(t('Open'), () => api.netLocation(), 'small')]);
    const media = UI.mediaControlsRow(); // a phone's media controls on the Phone page (shared/ui-nowplaying.js)
    const deviceName = el('span', { class: 'value', attrs: { 'data-literal': '' } });
    const deviceRow = UI.row(t('Computer name'), t('How other computers see this one'), [deviceName]);

    // Appearance: the phone's wallpaper behind it here (settings.phone.wallpaper, was on the Phone page).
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
    // Hardware encoder (windows/encoder.js, #133): the GPU's, or OpenH264 in software. Read at startup too.
    const encRestart = UI.button(t('Restart'), () => api.relaunch(), 'small');
    encRestart.hidden = true;
    const encSw = UI.switch((v) => api.setEncoder(v), { label: t('Hardware encoder') });
    const encRow = UI.row(t('Hardware encoder'), t('Shares the screen and app windows with the graphics card. Off: in software (OpenH264), for a picture that stalls or goes black. Applies after a restart'), [encSw, encRestart]);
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
    const portable = UI.portableCard ? UI.portableCard() : { card: null, update() {} }; // TwinDesk Portable (shared/ui-portable.js)
    // Debug (shared/ui-debug.js, Multi-device): its page opens from here instead of the sidebar.
    const debugBtn = UI.button(t('Open'), () => UI.go('debug'), 'small');
    const debugPill = el('span', { class: 'pill good', text: t('On') });
    debugPill.hidden = true;
    const debugCard = UI.card(t('Debug'), [UI.row(t('Debug'), t('Status, logs, screenshots and diagnostics of any device'), [debugPill, debugBtn])]);
    debugCard.hidden = true;
    const autoRow = UI.autoPhoneRow ? UI.autoPhoneRow() : null; // Connect to a paired phone when it's nearby (shared/ui-home.js)
    const sections = UI.sections([ // and what plugins add (shared/ui-plugins.js)
      ...(portable.card ? [portable.card] : []),
      UI.card(t('Permissions'), [fwRow, btRow, locRow]),
      UI.card(t('Startup'), [
        UI.row(t('Start with Windows'), t('TwinDesk waits in the tray'), [startup]),
        ...(autoRow ? [autoRow] : []),
        ...(UI.startRow ? [UI.startRow()] : []), // Open TwinDesk to: Home or Connection (shared/ui-home.js)
        recvRow,
        UI.row(t('Keep the display awake'), '', [awakeSeg.el]),
        UI.row(t('Lock together'), t('This computer locks when another connected computer locks, and the other way round. On each computer'), [lockSw]),
      ]),
      UI.card(t('Security'), [proximityRow, lockAway && lockAway.el].filter(Boolean)),
      UI.card(t('Privacy'), [
        UI.row(t('Hide TwinDesk from screen shares'), t('Screenshots, recordings and screen shares from this computer leave out every TwinDesk window, phone windows too. TwinDesk’s own Share screen leaves them out as well.'), [hideSw]),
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
      UI.card(t('Network and Bluetooth'), [bleRow, blePcRow, bleWifiRow, fallbackRow, wakeRow]),
      ...(api.setAncs ? [ancsCard] : []),
      UI.card(t('Right-click menu'), [menuAll, ...menuRows]),
      UI.card(t('Tailscale'), [tailRow, tailHere, tailHow]),
      relayCard ? relayCard.el : null, // your own relay (shared/ui-relay.js)
      UI.card(t('This computer'), [deviceRow, helperRow, vddRow]),
      UI.card(t('Connections'), [pingRow, apiRow, notifyRow]),
      ...(modules.card ? [modules.card] : []),
      UI.card(t('Advanced'), [bleRoleRow, bleRoleDevRow, protoRow, ...(api.setEncoder ? [encRow] : []), ...engines.rows]),
      debugCard,
      ...(UI.pluginGeneral ? UI.pluginGeneral() : []),
    ], { tabs: true });
    body.append(sections);

    return (s) => {
      debugCard.hidden = !(UI.tabs || []).some((d) => d.id === 'debug'); // the Debug module, in Multi-device
      debugPill.hidden = !(s.debug && s.debug.debuggedBy && s.debug.debuggedBy.length); // someone debugging this computer now
      engines.update(s);
      modules.update(s);
      if (autoRow) autoRow.update(s);
      portable.update(s);
      if (s.app) {
        const proto = s.app.inputProtocol === 'tcp' ? 'tcp' : 'udp';
        if (protoStart === null) protoStart = proto;
        protoSel.set(proto);
        protoRestart.hidden = proto === protoStart;
      }
      if (s.encoder) {
        encSw.set(s.encoder.hw !== false);
        encRestart.hidden = !s.encoder.restart;
        if (s.encoder.auto && !s.encoder.restart) encRow.setHint(t('Turned off by itself: the hardware encoder stopped sending. Software encoding (OpenH264) is in use'));
        else if (s.encoder.auto) encRow.setHint(t('Turned off by itself: the hardware encoder stopped sending. Restart to use the software encoder (OpenH264)'));
        else encRow.setHint(t('Shares the screen and app windows with the graphics card. Off: in software (OpenH264), for a picture that stalls or goes black. Applies after a restart'));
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
      hideSw.set(s.app.hideFromShares === true);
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
      fwRow.setHint(fw.ok === false ? UI.firewallHint(fw) : '');
      fwCheck.disabled = !!fw.checking;
      fwFix.hidden = fw.checking || fw.ok !== false || !!fw.error;
      const w = s.wake || {};
      wakeSw.set(w.on === true);
      wakeSw.disable(!w.checked || w.on == null || !!w.busy);
      wakeRow.setHint(w.error ? t(w.error) : w.busy ? t('Changing…') : !w.checked ? t('Checking…')
        : w.on == null ? t('No network adapter here can wake {me}')
          : t('Its network adapter wakes {me} on a magic packet. Asks for administrator rights to change it'));
      const menu = (s.app && s.app.menu) || {};
      for (const k of Object.keys(menuSw)) menuSw[k].set(menu[k] !== false);
      for (const r of menuRows) r.hidden = menu.on === false;
      menuRows[menuRows.length - 1].setHint(s.peer ? t('Right-click files › Send to › {device} (TwinDesk)', { device: s.peer.name }) : t('Shows up once a computer is paired'));
      const h = s.kvmState.helper;
      helperPill.textContent = h ? (h === 'starting' ? t('Starting…') : t('Not running')) : t('Running');
      helperPill.className = 'pill ' + (h ? (h === 'starting' ? 'muted' : 'bad') : 'good');
      helperRow.setHint(h && h !== 'starting' ? t(h) : '');
      const v = s.pcScreen.vdd;
      vddPill.textContent = !v.checked ? t('Checking…') : v.busy === 'install' ? t('Installing…') : v.busy === 'remove' ? t('Removing…') : v.installed ? t('Installed') : t('Not installed');
      vddPill.className = 'pill ' + (!v.checked || v.busy ? 'muted' : v.installed ? 'good' : 'bad');
      vddInstall.hidden = !v.checked || v.installed;
      vddInstall.disabled = !!v.busy;
      vddRow.setHint(v.message ? t(v.message) : v.installed ? t('Adds the extra screen for Share screen › Extend')
        : t('Needed for Share screen › Extend. Asks for administrator rights once'));
      const n = s.net || {};
      const radio = n.radio === 'off' ? t('Bluetooth is off in Windows settings')
        : n.radio === 'unsupported' ? t('This PC’s Bluetooth can’t do it (needs Bluetooth LE)') : '';
      bleSw.set(n.ble !== false);
      bleRow.setHint(n.ble === false ? t('Only phones on this network or a USB cable connect')
        : radio || t('A phone nearby connects through Bluetooth; files and screens switch to Wi-Fi Direct for a moment'));
      blePcSw.set(n.blePc === true);
      bleRoleSel.set(n.bleRole || 'auto');
      bleRoleRow.setHint(n.bleRole === 'pc' ? t('This computer keeps hosting over Bluetooth; it won’t fall back to the phone, so the iPhone stays on one steady link')
        : n.bleRole === 'phone' ? t('The phone advertises and this computer connects to it; use this only if this computer’s Bluetooth can’t host')
        : t('Automatic: this computer hosts when its Bluetooth can, and the phone hosts otherwise'));
      // The override for the iPhone connected now (only then): its own choice, or Default.
      bleRoleByMap = (n.bleRoleBy && typeof n.bleRoleBy === 'object') ? n.bleRoleBy : {};
      const iph = s.peer && s.peer.os === 'ios' && s.peer.id ? s.peer : null;
      bleRoleCurId = iph ? iph.id : '';
      bleRoleDevRow.hidden = !iph;
      if (iph) {
        bleRoleDevSel.set(bleRoleByMap[iph.id] === 'pc' || bleRoleByMap[iph.id] === 'phone' ? bleRoleByMap[iph.id] : 'auto');
        bleRoleDevRow.setHint(t('For {name} only. Default follows the setting above', { name: iph.name || t('this iPhone') }));
      }
      // iPhone over Bluetooth (ANCS): the four switches and a live status line.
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
          : t('Waiting for your iPhone. Pair it with Windows in Bluetooth settings and keep it connected over Bluetooth.'));
      }
      bleWifiSw.set(n.bleWifiOff !== false);
      fallbackRow.hidden = typeof location !== 'undefined' && /\/mesh\//.test(location.pathname); // one-to-one for now
      fallbackSw.set(n.fallback === true);
      fallbackRow.setHint(n.fallback === true ? t('When the Wi-Fi drops, the phone makes a Wi-Fi Direct link and this computer joins it, so screens, sound and files go on. Back on the usual Wi-Fi when the phone sees it again')
        : t('Off: when the Wi-Fi drops, the session goes on through Bluetooth only'));
      tailSw.set(n.tailscale !== false);
      tailRow.setHint(n.tailscale === false ? t('Off: only this network, Bluetooth and the cable') : t('When the other device isn’t on this network, TwinDesk tries its Tailscale address'));
      tailHere.setHint((n.tailnet || []).length ? n.tailnet.join(', ') : t('Not on Tailscale now'));
      if (relayCard) relayCard.update(n.relay);
      bleWifiRow.setHint(n.bleWifiOff === false ? t('Bluetooth stays on beside the Wi-Fi, the way back if it drops')
        : n.bleOff ? t('Off now: the session is on the same Wi-Fi. Bluetooth comes back when it ends')
          : t('On the same Wi-Fi network (not Wi-Fi Direct), Bluetooth goes off until the session ends. With a computer, phones can’t find this one meanwhile'));
      blePcRow.setHint(n.blePc !== true ? t('Only computers on this network connect')
        : radio || t('A computer nearby connects through Bluetooth; files and screens switch to Wi-Fi Direct for a moment'));
      btPill.textContent = n.radio === 'off' ? t('Off') : n.radio === 'unsupported' ? t('Not supported') : n.radio ? t('On') : t('Unknown');
      btPill.className = 'pill ' + (n.radio === 'off' || n.radio === 'unsupported' ? 'bad' : n.radio ? 'good' : 'muted');
      deviceName.textContent = s.device.name;
    };
  },
});
