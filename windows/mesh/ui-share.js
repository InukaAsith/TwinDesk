// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Display › PC → Mac: this PC's screen in a window on the Mac, controlled from there.
// Mirror shows an existing monitor; Extend adds an extra (virtual) screen (vdd.js).
'use strict';

function sharingAny(s) {
  const p = s.pcScreen;
  const tg = Array.isArray(p.targets) ? p.targets : null;
  return tg && tg.length ? tg.some((x) => x.mode !== 'off' || (x.more || []).length > 0) : p.mode !== 'off';
}

UI.tab({
  id: 'pc-mac',
  group: 'Display',
  order: 11,
  title: 'Share screen',
  heading: 'Share screen',
  icon: 'display',
  color: 'linear-gradient(#5ac8fa, #0a84ff)',
  desc: 'Show {me}’s screens on your other devices.',
  // Multi-device: on while any screen goes to any device, off only once every share has stopped (off stops them all).
  master: { get: (s) => sharingAny(s), set: (v) => UI.api.setPcScreenMode(v ? 'last' : 'off') },
  badge: (s) => (sharingAny(s) ? 'on' : ''), // sharing on, as the Mac's (watched or not)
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
    const EXTEND_SIZES = [
      { value: 'mac', label: t('Same as the other screen') },
      { value: '1920x1080', label: '1920 × 1080' },
      { value: '2560x1440', label: '2560 × 1440' },
      { value: '3840x2160', label: '3840 × 2160' },
    ];
    const extendSize = UI.select(EXTEND_SIZES, (v) => set({ extendSize: v }));
    const customSize = UI.customSize((v) => set({ extendSize: v }));
    const customRow = UI.row(t('Custom size'), t('Width and height in pixels, from 320 to 7680 each.'), [customSize]);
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
      { value: 60, label: t('60 fps') },
      { value: 30, label: t('30 fps, lighter') },
    ], (v) => set({ fps: Number(v) }));
    const codecRow = UI.codecRow((v) => set({ codec: v })); // Encoder (shared/screencodec.js)
    const wayRow = UI.wayRow((v) => set({ webrtc: v })); // TdStream or WebRTC (TwinDesk 4)
    const captureRow = UI.captureRow((v) => set({ capture: v })); // Capture (native-screen.js)
    const sound = UI.switch((v) => set({ sound: v }), { label: t('Include sound') });
    const input = UI.switch((v) => set({ input: v }), { label: t('Receive input') });
    const inputRow = UI.row(t('Receive input'), '', [input], { literal: true }); // "Receive input from Mac" / "from PC2"
    const remote = UI.switch((v) => set({ remote: v }), { label: t('Remote start') });
    const remoteRow = UI.row(t('Let the other computer start and switch this screen'), '', [remote], { literal: true }); // screen.ctl
    const stopOnDrop = UI.switch((v) => set({ stopOnDrop: v }), { label: t('Stop sharing when a device disconnects') });
    const stopOnDropRow = UI.row(t('Stop sharing when a device disconnects'), t('Off, sharing continues when the device reconnects.'), [stopOnDrop]); // Multi-device (shared/pcscreen-set.js)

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

    // This PC's monitors as the OS arranges them (boxes), and what each connected device gets.
    const map = el('div', { class: 'screen-map', attrs: { 'data-literal': '' } });
    map.style.cssText = 'position:relative;height:120px;margin:8px 0';
    const targetsBox = el('div', { class: 'screen-targets' });
    let targetsKey = '';
    const drawMap = (displays, targets) => {
      map.textContent = '';
      if (!displays.length) return;
      const x0 = Math.min(...displays.map((d) => d.x)), y0 = Math.min(...displays.map((d) => d.y));
      const w = Math.max(...displays.map((d) => d.x + d.w)) - x0, h = Math.max(...displays.map((d) => d.y + d.h)) - y0;
      const k = Math.min(100 / h, 100 / w * (map.clientWidth || 480) / 100, 1);
      for (const d of displays) {
        const who = targets.filter((t) => t.mode === 'mirror' && t.monitor === d.id).map((t) => t.name);
        const box = el('div', { text: [UI.monitorLabel(d.name + (d.primary ? ' (main)' : '')), d.w + ' × ' + d.h].concat(who.length ? ['→ ' + who.join(', ')] : []).join(String.fromCharCode(10)) });
        box.style.cssText = `position:absolute;box-sizing:border-box;border:1px solid var(--accent,#0a84ff);border-radius:4px;font-size:11px;white-space:pre;overflow:hidden;padding:2px 4px;opacity:${who.length ? 1 : 0.6};`
          + `left:${(d.x - x0) * k}px;top:${(d.y - y0) * k}px;width:${d.w * k}px;height:${d.h * k}px`;
        map.append(box);
      }
      map.style.height = h * k + 'px';
    };
    const drawTargets = (p) => {
      const key = JSON.stringify([p.targets, p.monitors, p.vdd.installed]);
      if (key === targetsKey) return;
      targetsKey = key;
      targetsBox.textContent = '';
      for (const target of p.targets) {
        const seg = UI.segmented([{ value: 'off', label: t('Off') }, { value: 'extend', label: t('Extend') }, { value: 'mirror', label: t('Mirror') }],
          (v) => api.setPcScreenTarget(target.id, { mode: v, displayId: target.monitor || undefined }));
        seg.set(target.mode);
        seg.el.querySelectorAll('button').forEach((b, i) => { b.disabled = target.busy || (i === 1 && !p.vdd.installed); });
        const sel = UI.select(p.monitors.map((m) => ({ value: m.id, label: UI.monitorLabel(m.label) })), (v) => api.setPcScreenTarget(target.id, { mode: 'mirror', displayId: v }));
        sel.set(target.monitor || (p.monitors.find((m) => /\(main\)$/.test(m.label)) || p.monitors[0] || { id: '' }).id);
        sel.el.hidden = target.mode !== 'mirror';
        targetsBox.append(UI.row(target.name, t(target.error || ''), [seg, sel], { literal: true }));
      }
    };
    // Multi-device: the sharing map (shared/ui/ui-sharemap.js), drag a screen onto a device.
    const shareMap = window.ShareMap ? ShareMap.create({ assign: (id, c) => api.setPcScreenTarget(id, c), add: (size) => api.addVirtual(size), remove: (slot) => api.removeVirtual(slot), main: {
        // The main card: Mirror or Extend for a device that opens this screen itself (only while it's shared:
        // off, the card's pick waits), Mirror's monitor, Extend's size.
        mode: (v) => { if (UI.state && UI.state.pcScreen && UI.state.pcScreen.mode !== 'off') api.setPcScreenMode(v); },
        mirror: (v) => api.setPcScreen({ monitor: v }),
        size: (v) => api.setPcScreen({ extendSize: v }),
      } }) : null;
    const screens = UI.card(t('Displays'), [map, targetsBox]);

    // Virtual displays: TwinDesk Extend first (the driver's own monitor, there while a device is on Extend),
    // then the ones added on the map, each with its size and Remove.
    const ADD_SIZES = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]];
    const vdList = UI.el('div');
    const vdExtend = UI.select(EXTEND_SIZES, (v) => set({ extendSize: v }));
    let vdKey = '';
    const drawVds = (p) => {
      const added = Array.isArray(p.virtuals) ? p.virtuals : [];
      const k = JSON.stringify(added.map((v) => [v.slot, v.width, v.height]));
      if (k !== vdKey) {
        vdKey = k;
        vdList.textContent = '';
        vdList.append(UI.row(t('TwinDesk Extend'), t('The screen Extend gives. Made while a device is on it'), [vdExtend]));
        added.forEach((v, i) => {
          const sel = UI.select(ADD_SIZES.map(([w, h], j) => ({ value: j, label: `${w} × ${h}` })), (x) => { const [w, h] = ADD_SIZES[Number(x)]; api.resizeVirtual(v.slot, { width: w, height: h }); });
          const at = ADD_SIZES.findIndex(([w, h]) => w === v.width && h === v.height);
          sel.set(at < 0 ? 1 : at);
          vdList.append(UI.row(t('Virtual display {number}', { number: i + 1 }), '', [sel, UI.button(t('Remove'), () => api.removeVirtual(v.slot), 'small')], { literal: true }));
        });
      }
      vdExtend.set(p.extendSize);
    };
    const vdCard = UI.card(t('Virtual displays'), [vdList]);
    const screenCard = UI.card(t('Screen'), [UI.row(t('Mode'), '', [mode]), monitorRow, extendRow, customRow]); // the map's main card is the same, so hidden with the map
    const web = UI.webShare && UI.webShare.card(), tail = UI.webShare && UI.webShare.tailscale(); // in a browser, one QR code
    body.append(
      missing,
      UI.groupedSections([
        { id: 'screens', title: t('Screens'), cards: [web && web.el, ...(shareMap ? [shareMap.el] : []), screens, screenCard, vdCard] },
        { id: 'quality', title: t('Quality'), cards: [UI.card(t('Quality'), [UI.row(t('Resolution'), t('Limits video height, preserving aspect ratio. Full size sends the original pixels.'), [streamSize]), UI.row(t('Quality'), '', [quality]), UI.row(t('Frame rate'), '', [frameRate]), paceRow, wayRow, codecRow, captureRow], { cls: 'keep-on' })] },
        { id: 'sound', title: t('Sound and control'), cards: [UI.card(t('Sound and control'), [UI.row(t('Include sound'), '', [sound]), inputRow], { cls: 'keep-on' }), UI.card(t('Remote'), [remoteRow, stopOnDropRow], { cls: 'keep-on' }), UI.padShortcut && UI.padShortcut()] },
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
      screens.hidden = !(p.displays && p.displays.length);
      drawMap(p.displays || [], p.targets || []);
      targetsBox.hidden = !p.targets || p.targets.length < 2; // one device: the Screen card below does it all
      if (!targetsBox.hidden) drawTargets(p);
      if (shareMap) {
        const peers = s.peers || [];
        // No Extend tile in Multi-device: Add virtual display makes more of the driver's monitors, each shared
        // like a screen (vdd.js). A device that asks for Extend (an older one) still gets it.
        const added = Array.isArray(p.virtuals) ? p.virtuals : [];
        const addedIds = new Set(added.filter((x) => x.displayId).map((x) => x.displayId));
        const installed = !!(v && v.installed);
        // This computer's own monitors (Extend's virtual monitor isn't one: it's the card's Extend).
        const mine = new Set((p.monitors || []).map((m) => m.id));
        const own = (p.displays || []).filter((d) => !addedIds.has(d.id) && (!mine.size || mine.has(d.id)));
        shareMap.render(p.targets ? {
          displays: own,
          main: {
            mode: p.mode === 'off' ? undefined : p.mode === 'extend' ? 'extend' : 'mirror',
            mirror: p.monitor || (own.find((d) => d.primary) || own[0] || {}).id,
            mirrors: (p.monitors || []).filter((m) => !addedIds.has(m.id)).map((m) => ({ value: m.id, label: UI.monitorLabel(m.label) })),
            size: p.extendSize, sizes: EXTEND_SIZES.filter((o) => o.value !== 'custom' || p.extendSize === 'custom'),
            extend: { can: installed, why: t('Needs the display driver') },
          },

          extras: added.map((x, i) => ({ slot: x.slot, name: t('Virtual display {number}', { number: i + 1 }), w: x.width, h: x.height, displayId: x.displayId || '' })),
          extrasWhy: t('Starting…'),
          add: { can: installed && added.length < 10, why: !installed ? t('Needs the display driver') : t('Up to {count} added virtual displays', { count: 10 }) },
          targets: p.targets.map((x) => ({ id: x.id, name: x.name, os: x.os, mode: x.mode, displayId: x.monitor, place: x.place || '', multi: !!x.multi, more: x.more || [], monitors: ShareMap.monitorsOf(s, x.id), status: x.status, error: x.error })),
          selected: (peers.find((x) => x.selected) || {}).id || '',
        } : null);
        if (p.targets) screens.hidden = true; // the map has it all
        screenCard.hidden = !!p.targets;
        vdCard.hidden = !p.targets || !installed;
        if (!vdCard.hidden) drawVds(p);
      }
      mode.set(p.mode);
      mode.el.querySelectorAll('button').forEach((b, i) => { b.disabled = p.busy || (i === 1 && !v.installed); });
      monitor.options(p.monitors.map((m) => ({ value: m.id, label: UI.monitorLabel(m.label) })));
      monitor.set(p.monitor || (p.monitors.find((m) => /\(main\)$/.test(m.label)) || p.monitors[0] || { id: '' }).id);
      monitorRow.hidden = p.mode === 'extend';
      extendRow.hidden = p.mode !== 'extend';
      customRow.hidden = p.mode !== 'extend';
      extendSize.set(p.extendSize);
      extendRow.setHint(p.extendSize === 'mac' ? p.extendPx[0] + ' × ' + p.extendPx[1] : t('Desktop pixels on the extra screen.'));
      customSize.set(p.extendPx);
      streamSize.options([...streamSizes, { value: 'extend', label: t('Follow Size ({width} × {height})', { width: p.extendPx[0], height: p.extendPx[1] }) }]);
      streamSize.set(p.maxHeight);
      wayRow.render(p.webrtc, p.ways);
      codecRow.render(p.codec, p.ways);
      captureRow.render(p.capture, p.own, p.ways);
      quality.set(p.mbps);
      frameRate.set(p.fps || 0);
      paceRow.render(s);
      sound.set(p.sound);
      input.set(p.input);
      remote.set(p.remote);
      stopOnDrop.set(p.stopOnDrop === true);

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
