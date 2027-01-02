// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Display › PC → Mac: this PC's screen in a window on the Mac, controlled from there.
// Mirror shows an existing monitor; Extend adds an extra (virtual) screen (vdd.js).
'use strict';

UI.tab({
  id: 'pc-mac',
  group: 'Display',
  order: 11,
  title: 'Share screen',
  heading: '{me}’s screen on {name}',
  icon: 'display',
  color: 'linear-gradient(#5ac8fa, #0a84ff)',
  desc: 'See {me} in a window on the other computer.',
  master: { get: (s) => s.pcScreen.mode !== 'off', set: (v) => UI.api.setPcScreenMode(v ? 'last' : 'off') },
  badge: (s) => (s.pcScreen.mode !== 'off' ? 'on' : ''), // sharing on, as the Mac's (watched or not)
  build(body) {
    const { el, api } = UI;
    const t = (...args) => I18n.t(...args);
    const driverMessage = (message) => {
      const prefixes = ['Couldn’t check the display driver: ', 'Installing the display driver failed: ', 'Removing the display driver failed: ', 'Couldn’t switch the virtual monitor: '];
      const prefix = prefixes.find((value) => (message || '').startsWith(value));
      return prefix ? t(prefix + '{error}', { error: message.slice(prefix.length) }) : t(message || '');
    };
    const set = (partial) => api.setPcScreen(partial);
    const mode = UI.pictures([
      { value: 'off', label: t('Off') },
      { value: 'extend', label: t('Extend') },
      { value: 'mirror', label: t('Mirror') },
    ], (v) => api.setPcScreenMode(v), t('Mode'));
    const monitor = UI.select([], (v) => set({ monitor: v }));
    const extendSize = UI.select([
      { value: 'mac', label: t('Same as the other screen') },
      { value: '1920x1080', label: '1920 × 1080' },
      { value: '2560x1440', label: '2560 × 1440' },
      { value: '3840x2160', label: '3840 × 2160' },
    ], (v) => set({ extendSize: v }));
    const customSize = UI.customSize((v) => set({ extendSize: v }));
    const customRow = UI.row(t('Custom size'), t('Width and height in pixels, from 320 to 7680 each.'), [customSize]);
    const scaleNote = el('div', { class: 'note' }, [el('span', { text: t('Set text and app sizes for this screen in Windows Settings › System › Display.') })]);
    const streamSizes = [
      { value: 720, label: t('720p (1280 × 720), fastest') },
      { value: 1080, label: '1080p (1920 × 1080)' },
      { value: 1440, label: t('1440p (2560 × 1440), sharper') },
      { value: 2160, label: t('4K (3840 × 2160), sharpest') },
      { value: 0, label: t('Full size') },
    ];
    const streamSize = UI.select(streamSizes, (v) => set({ maxHeight: v === 'extend' ? v : Number(v) }));
    const quality = UI.select([
      { value: 10, label: t('Low, 10 Mbps') },
      { value: 20, label: t('Medium, 20 Mbps') },
      { value: 30, label: t('High, 30 Mbps') },
      { value: 50, label: t('Best, 50 Mbps (wired)') },
      { value: 80, label: t('Max, 80 Mbps (wired)') },
    ], (v) => set({ mbps: Number(v) }));
    const paceRow = UI.paceRow(); // One Playback setting, synced with the other computer
    // Frame rate: the monitor's refresh rate unless capped (pcscreen.js; a change starts a new session).
    const frameRate = UI.select([
      { value: 0, label: t('Match the display') },
      { value: 120, label: t('120 fps') },
      { value: 60, label: t('60 fps') },
      { value: 30, label: t('30 fps, lighter') },
    ], (v) => set({ fps: Number(v) }));
    const codecRow = UI.codecRow((v) => set({ codec: v })); // Encoder (shared/screencodec.js)
    const wayRow = UI.wayRow((v) => set({ webrtc: v })); // TdStream or WebRTC (TwinDesk 4)
    const soundQuality = UI.select([{ value: 0, label: t('Automatic') }, ...[64, 96, 128, 192].map((v) => ({ value: v, label: v + ' kbps' }))], (v) => set({ soundKbps: Number(v) }));
    const soundQualityRow = UI.row(t('Sound quality'), t('Automatic is 128 kbps, and less while the network is slow.'), [soundQuality]); // TwinDesk 4
    const captureRow = UI.captureRow((v) => set({ capture: v })); // Capture (native-screen.js)
    const sound = UI.switch((v) => set({ sound: v }), { label: t('Include sound') });
    const input = UI.switch((v) => set({ input: v }), { label: t('Receive input') });
    const inputRow = UI.row(t('Receive input'), '', [input], { literal: true }); // "Receive input from Mac" / "from PC2"
    const remote = UI.switch((v) => set({ remote: v }), { label: t('Remote start') });
    const remoteRow = UI.row(t('Let the other computer start and switch this screen'), '', [remote], { literal: true }); // screen.ctl

    const monitorRow = UI.row(t('Display'), '', [monitor], { literal: true });
    const extendRow = UI.row(t('Size'), t('Desktop pixels on the extra screen.'), [extendSize]);
    const details = UI.details(['Status', 'Display', 'Picture', 'Speed', 'Round trip', 'Codec', 'Encoder', 'Frames dropped']);

    const installBtn = UI.button(t('Install'), () => api.installVdd(), 'small primary');
    const removeBtn = UI.button(t('Remove'), () => api.removeVdd(), 'small');
    const driver = UI.row(t('TwinDesk virtual display driver'), '', [installBtn, removeBtn]); // Extend's screen, from the Virtual Display Driver (vdd.js)
    const note = UI.note('bad', '', { literal: true });
    // No driver: Extend is greyed out; say why, with Install right there.
    const missingBtn = UI.button(t('Install'), () => api.installVdd(), 'small primary');
    const missing = el('div', { class: 'note warn' }, [el('span', { text: t('Virtual display driver not installed. Install it to use Extend.') }), missingBtn]);
    missing.style.alignItems = 'center';
    missing.style.justifyContent = 'space-between';

    const web = UI.webShare && UI.webShare.card(), tail = UI.webShare && UI.webShare.tailscale(); // in a browser, one QR code
    body.append(
      missing,
      UI.groupedSections([
        { id: 'screens', title: t('Screens'), cards: [web && web.el, UI.card(t('Screen'), [UI.row(t('Mode'), '', [mode]), monitorRow, extendRow, customRow, scaleNote])] },
        { id: 'quality', title: t('Quality'), cards: [UI.card(t('Quality'), [UI.row(t('Resolution'), t('Limits video height, preserving aspect ratio. Full size sends the original pixels.'), [streamSize]), UI.row(t('Quality'), '', [quality]), UI.row(t('Frame rate'), '', [frameRate]), paceRow, wayRow, codecRow, captureRow, soundQualityRow], { cls: 'keep-on' })] },
        { id: 'sound', title: t('Sound and control'), cards: [UI.card(t('Sound and control'), [UI.row(t('Include sound'), '', [sound]), inputRow], { cls: 'keep-on' }), UI.card(t('Remote'), [remoteRow], { cls: 'keep-on' }), UI.padShortcut && UI.padShortcut()] },
        ...(tail ? [{ id: 'tailscale', title: t('Tailscale'), cards: tail.cards }] : []),
        { id: 'stats', title: t('Statistics'), cards: [UI.untitled(details)] },
        // The display driver last: installed once, rarely touched.
        { id: 'driver', title: t('Display driver'), cards: [UI.card('', [driver, note], { cls: 'keep-on' })] },
      ]),
    );

    return (s) => {
      if (web) web.update(s);
      if (tail) tail.update(s);
      const p = s.pcScreen;
      const v = p.vdd;
      const connected = s.link.state === 'connected';
      mode.set(p.mode);
      mode.el.querySelectorAll('button').forEach((b, i) => { b.disabled = p.busy || (i === 1 && !v.installed); });
      monitor.options(p.monitors.map((m) => ({ value: m.id, label: UI.monitorLabel(m.label) })));
      monitor.set(p.monitor || (p.monitors.find((m) => /\(main\)$/.test(m.label)) || p.monitors[0] || { id: '' }).id);
      monitorRow.hidden = p.mode === 'extend';
      extendRow.hidden = p.mode !== 'extend';
      customRow.hidden = p.mode !== 'extend';
      scaleNote.hidden = p.mode !== 'extend';
      extendSize.set(p.extendSize);
      extendRow.setHint(p.extendSize === 'mac' ? p.extendPx[0] + ' × ' + p.extendPx[1] : t('Desktop pixels on the extra screen.'));
      customSize.set(p.extendPx);
      streamSize.options([...streamSizes, { value: 'extend', label: t('Follow Size ({width} × {height})', { width: p.extendPx[0], height: p.extendPx[1] }) }]);
      streamSize.set(p.maxHeight);
      quality.set(p.mbps);
      frameRate.set(p.fps || 0);
      paceRow.render(s);
      wayRow.render(p.webrtc, p.ways);
      soundQuality.set(p.soundKbps || 0);
      soundQualityRow.hidden = !p.ways || p.webrtc;
      codecRow.render(p.codec, p.ways);
      captureRow.render(p.capture, p.own, p.ways);
      sound.set(p.sound);
      input.set(p.input);
      remote.set(p.remote);

      const on = p.mode !== 'off';
      const st = p.status === 'live' && p.stats;
      const who = UI.peer(s).the;
      const mon = p.monitors.find((m) => m.id === p.monitor) || p.monitors.find((m) => /\(main\)$/.test(m.label)) || p.monitors[0];
      details.set({
        Status: (!on ? t('Off') : p.busy ? t('Starting the extra screen…') : p.status === 'live' ? t('On {device}', { device: who })
          : !connected ? t('Waiting for {device}', { device: who }) : !p.mac.accept ? t('Ready, starts when {device} opens it', { device: who }) : t('Connecting…')) + (p.error ? ': ' + t(p.error) : ''),
        Display: !on ? '' : p.mode === 'extend' ? t('TwinDesk virtual display, {width} × {height}', { width: p.extendPx[0], height: p.extendPx[1] }) : mon ? UI.monitorLabel(mon.label) : '',
        Picture: st ? `${st.width} × ${st.height}, ${st.fps} fps` : '',
        Speed: st ? (st.targetMbps ? t('{mbps} Mbps sent, network allows {targetMbps}', { mbps: st.mbps, targetMbps: st.targetMbps }) : t('{mbps} Mbps sent', { mbps: st.mbps })) : '',
        'Round trip': st && st.rttMs != null ? st.rttMs + ' ms' : '',
        Codec: st && st.codec ? st.codec.toUpperCase() : '',
        Encoder: st && st.encoder ? UI.codecImpl(st.encoder, st.hw) : '',
        'Frames dropped': st ? st.dropped || 0 : '',
      });

      missing.hidden = !v.checked || v.installed;
      missingBtn.disabled = !!v.busy;
      missingBtn.textContent = v.busy === 'install' ? t('Installing…') : t('Install');
      installBtn.hidden = v.installed;
      installBtn.disabled = !!v.busy || !v.checked;
      installBtn.textContent = v.busy === 'install' ? t('Installing…') : t('Install');
      removeBtn.hidden = !v.installed;
      removeBtn.disabled = !!v.busy || p.mode === 'extend';
      driver.setHint(v.busy === 'remove' ? t('Removing…') : v.busy === 'install' ? t('Installing…') : v.installed ? t('Installed. Adds the extra screen for Extend.') : t('Adds an extra screen for Extend. Installs a display driver and asks for administrator rights once.'));
      inputRow.label.textContent = t('Receive input from {device}', { device: UI.peer(s).them });
      remoteRow.label.textContent = t('Let {device} start and switch this screen', { device: UI.peer(s).the });
      remoteRow.setHint(p.remote ? t('Opening the screen window there starts sharing; Extend and Mirror can be switched from there.') : '');
      note.set(driverMessage(v.message));
    };
  },
});
