// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Display › Mac → PC: this Mac's screen on the PC (Monitor 2). Extend/Mirror, which display, the TwinDesk virtual display, stream quality,
// input from Monitor 2, live stats.
'use strict';

UI.tab({
  id: 'share',
  group: 'Display',
  order: 10,
  title: I18n.t('Share screen'),
  heading: I18n.t('Share screen'),
  icon: 'display',
  desc: I18n.t('Show {me}’s screens on your other devices.'),
  color: 'linear-gradient(#5ac8fa, #0a84ff)',
  master: { get: (s) => s.sharing && s.sharing.on, set: (v) => UI.api.setSharing(v) },
  badge: (s) => (s.sharing && s.sharing.on ? 'on' : ''),
  build(body) {
    const { el, api } = UI;
    const PRESETS = [
      { label: '1280 × 720', width: 1280, height: 720, hiDPI: false },
      { label: '1920 × 1080', width: 1920, height: 1080, hiDPI: false },
      { label: '2560 × 1440', width: 2560, height: 1440, hiDPI: false },
      { label: '1920 × 1080 HiDPI (3840 × 2160 px)', width: 1920, height: 1080, hiDPI: true },
      { label: '2560 × 1440 HiDPI (5120 × 2880 px)', width: 2560, height: 1440, hiDPI: true },
    ];
    const STATUS = {
      off: I18n.t('Off'), starting: I18n.t('Starting…'), 'waiting for answer': I18n.t('Waiting for {name}…'), new: I18n.t('Connecting…'),
      connecting: I18n.t('Connecting…'), live: I18n.t('Live'), 'no viewer': I18n.t('Ready — starts when {name} opens it'), 'waiting for Wi-Fi': I18n.t('Waiting for Wi-Fi'), 'nothing connected': I18n.t('Waiting for {name}'), 'no display to share': I18n.t('No display to share'), disconnected: I18n.t('Reconnecting…'), failed: I18n.t('Retrying…'), closed: I18n.t('Closed'),
    };

    const helperNote = UI.note('bad', I18n.t('Something went wrong in the background. Restart TwinDesk.'));

    const mode = UI.pictures([
      { value: 'extend', label: I18n.t('Extend') },
      { value: 'mirror', label: I18n.t('Mirror') },
    ], (v) => api.setDisplayMode(v), I18n.t('Mode'));
    const modeRow = UI.row(I18n.t('Mode'), '', [mode]);
    const display = UI.select([], (v) => api.selectDisplay(v === 'virtual' ? null : Number(v)));
    const displayRow = UI.row(I18n.t('Display'), '', [display]);

    const virtOn = UI.switch((v) => api.setVirtual({ enabled: v }), { label: I18n.t('Virtual display') });
    const preset = UI.select(PRESETS.map((p, i) => ({ value: i, label: p.label })), () => { presetDirty = true; applyBtn.disabled = false; });
    let presetDirty = false;
    const applyBtn = UI.button(I18n.t('Apply'), () => {
      const p = PRESETS[Number(preset.el.value)];
      presetDirty = false;
      api.setVirtual({ enabled: true, width: p.width, height: p.height, hiDPI: p.hiDPI });
    }, 'small');
    const virtRow = UI.row(I18n.t('TwinDesk virtual display'), '', [virtOn], { literalHint: true });
    const sizeRow = UI.row(I18n.t('Size'), '', [preset, applyBtn]);
    // Multi-device: Virtual displays, TwinDesk Extend first (always there to share, made while a device is
    // on it), then the ones added on the map, each with its size and Remove.
    const ADD_SIZES = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]];
    const vdList = el('div');
    let vdKey = '';
    const extendSize = UI.select(PRESETS.map((p, i) => ({ value: i, label: p.label })), (v) => { const p = PRESETS[Number(v)]; if (p) api.setVirtual({ width: p.width, height: p.height, hiDPI: p.hiDPI }); });
    const drawVds = (sh) => {
      const added = Array.isArray(sh.virtuals) ? sh.virtuals : [];
      const k = JSON.stringify(added.map((v) => [v.slot, v.name, v.width, v.height]));
      if (k !== vdKey) {
        vdKey = k;
        vdList.textContent = '';
        vdList.append(UI.row(I18n.t('TwinDesk Extend'), I18n.t('The screen Extend gives. Made while a device is on it'), [extendSize]));
        added.forEach((v, i) => {
          const sel = UI.select(ADD_SIZES.map(([w, h], j) => ({ value: j, label: `${w} × ${h}` })), (x) => { const [w, h] = ADD_SIZES[Number(x)]; api.resizeVirtual(v.slot, { width: w, height: h }); });
          const at = ADD_SIZES.findIndex(([w, h]) => w === v.width && h === v.height);
          sel.set(at < 0 ? 1 : at);
          vdList.append(UI.row(v.name || I18n.t('Virtual display {number}', { number: i + 1 }), '', [sel, UI.button(I18n.t('Remove'), () => api.removeVirtual(v.slot), 'small')], { literal: true }));
        });
      }
      const ext = sh.virtual || {};
      const at = PRESETS.findIndex((p) => p.width === ext.width && p.height === ext.height && p.hiDPI === !!ext.hiDPI);
      extendSize.set(at < 0 ? 1 : at);
    };
    const vdCard = UI.card(I18n.t('Virtual displays'), [vdList]);

    const streamSize = UI.select([
      { value: 720, label: I18n.t('720p, fastest') },
      { value: 1080, label: '1080p' },
      { value: 1440, label: I18n.t('1440p, sharper') },
      { value: 2160, label: I18n.t('4K (2160p), sharpest') },
      { value: 0, label: I18n.t('Full size') },
    ], (v) => api.setStreamMaxHeight(Number(v)));
    const quality = UI.select([
      { value: 10, label: I18n.t('Low, 10 Mbps') },
      { value: 20, label: I18n.t('Medium, 20 Mbps') },
      { value: 30, label: I18n.t('High, 30 Mbps') },
      { value: 50, label: I18n.t('Best, 50 Mbps (wired)') },
      { value: 80, label: I18n.t('Max, 80 Mbps (wired)') },
    ], (v) => api.setBitrate(Number(v)));

    const paceRow = UI.paceRow();
    const codecRow = UI.codecRow((v) => api.setSharingOpts({ codec: v }));
    const wayRow = UI.wayRow((v) => api.setSharingOpts({ webrtc: v })); // TdStream or WebRTC (TwinDesk 4)
    // Frame rate: the display's refresh rate unless capped (stream.js; a change starts a new session).
    const frameRate = UI.select([
      { value: 0, label: I18n.t('Match the display') },
      { value: 60, label: I18n.t('60 fps') },
      { value: 30, label: I18n.t('30 fps, lighter') },
    ], (v) => api.setSharingOpts({ fps: Number(v) }));
    const remoteSw = UI.switch((v) => api.setSharingOpts({ remote: v }), { label: I18n.t('Remote start') });
    const remoteRow = UI.row(I18n.t('Let {name} start and switch this screen'), I18n.t('Open it on {name} — no need to touch {me}'), [remoteSw]);

    const soundSw = UI.switch((v) => api.setScreenSound(v), { label: I18n.t('Share sound with the screen') });
    const soundRow = UI.row(I18n.t('Include sound'), '', [soundSw]);
    const inputSw = UI.switch((v) => api.setStreamInput(v), { label: I18n.t('Receive input') });
    const inputRow = UI.row(I18n.t('Let {name} use {me} in its window'), '', [inputSw]);

    const stats = {
      status: UI.row(I18n.t('Status'), ''),
      display: UI.row(I18n.t('Display'), ''),
      picture: UI.row(I18n.t('screen.picture'), ''),
      rate: UI.row(I18n.t('Speed'), ''),
      rtt: UI.row(I18n.t('Round trip'), ''),
      codec: UI.row(I18n.t('Codec'), ''),
      encoder: UI.row(I18n.t('Encoder'), ''),
      encode: UI.row(I18n.t('Encode time'), ''),
    };
    const statVals = Object.fromEntries(Object.entries(stats).map(([k, r]) => {
      const v = el('span', { class: 'value' });
      r.querySelector('.controls').append(v);
      return [k, v];
    }));

    // This Mac's displays as the OS arranges them, and what each connected device gets.
    const map = el('div', { class: 'screen-map' });
    map.style.cssText = 'position:relative;height:120px;margin:8px 0';
    const targetsBox = el('div', { class: 'screen-targets' });
    let targetsKey = '';
    const drawMap = (displays, targets) => {
      map.textContent = '';
      if (!displays.length) return;
      const x0 = Math.min(...displays.map((d) => d.x)), y0 = Math.min(...displays.map((d) => d.y));
      const w = Math.max(...displays.map((d) => d.x + d.w)) - x0, h = Math.max(...displays.map((d) => d.y + d.h)) - y0;
      const k = Math.min(100 / h, (map.clientWidth || 480) / w, 1);
      for (const d of displays) {
        const who = targets.filter((t) => t.mode === 'mirror' && t.displayId === d.id).map((t) => t.name);
        const box = el('div', { text: [UI.monitorLabel(d.name) + (d.primary ? I18n.t(' (main)') : ''), d.w + ' × ' + d.h].concat(who.length ? ['→ ' + who.join(', ')] : []).join(String.fromCharCode(10)) });
        box.style.cssText = `position:absolute;box-sizing:border-box;border:1px solid var(--accent,#0a84ff);border-radius:4px;font-size:11px;white-space:pre;overflow:hidden;padding:2px 4px;opacity:${who.length ? 1 : 0.6};`
          + `left:${(d.x - x0) * k}px;top:${(d.y - y0) * k}px;width:${d.w * k}px;height:${d.h * k}px`;
        map.append(box);
      }
      map.style.height = h * k + 'px';
    };
    const drawTargets = (st) => {
      const key = JSON.stringify([st.targets, st.displays]);
      if (key === targetsKey) return;
      targetsKey = key;
      targetsBox.textContent = '';
      for (const t of st.targets) {
        const choices = [{ value: 'default', label: I18n.t('As set above') }, { value: 'none', label: I18n.t('Off') }, { value: 'virtual', label: I18n.t('Virtual display') },
          ...st.displays.map((d) => ({ value: 'mirror:' + d.id, label: I18n.t('Mirror {display}', { display: UI.monitorLabel(d.name) }) }))];
        const sel = UI.select(choices, (v) => api.setStreamTarget(t.id, v.startsWith('mirror:') ? { mode: 'mirror', displayId: v.slice(7) } : { mode: v }));
        sel.set(t.mode === 'mirror' ? 'mirror:' + t.displayId : t.mode);
        targetsBox.append(UI.row(t.name, '', [sel], { literal: true }));
      }
    };
    // Multi-device: the sharing map (shared/ui/ui-sharemap.js), drag a screen onto a device.
    const sizeIndex = (v) => { const i = PRESETS.findIndex((p) => p.width === v.width && p.height === v.height && p.hiDPI === !!v.hiDPI); return i < 0 ? 1 : i; };
    const shareMap = window.ShareMap ? ShareMap.create({
      assign: (id, c) => api.setStreamTarget(id, { ...(c.mode === 'off' ? { mode: 'none' } : { ...(c.mode === 'extend' ? { mode: 'virtual' } : { mode: 'mirror', displayId: c.displayId }), place: c.place || '' }), ...(c.add ? { add: true } : {}), ...(c.ch ? { ch: c.ch } : {}) }),
      wake: (id) => api.wakePeer(id),
      add: (size) => api.addVirtual(size),
      remove: (slot) => api.removeVirtual(slot),
      // The main card: Mirror or Extend for a device that opens this screen itself, Mirror's screen, Extend's size.
      main: {
        mode: (v) => api.setDisplayMode(v),
        mirror: (id) => api.selectDisplay(Number(id)),
        size: (i) => { const p = PRESETS[Number(i)]; if (p) api.setVirtual({ width: p.width, height: p.height, hiDPI: p.hiDPI }); },
      },
    }) : null;
    const screenCard = UI.card(I18n.t('Screen'), [modeRow, displayRow]);
    const virtCard = UI.card(I18n.t('Virtual display'), [virtRow, sizeRow]);
    const screens = UI.card(I18n.t('Displays'), [map, targetsBox]);

    const web = UI.webShare && UI.webShare.card(), tail = UI.webShare && UI.webShare.tailscale(); // in a browser, one QR code
    body.append(
      helperNote,
      UI.groupedSections([
        { id: 'screens', title: I18n.t('Screens'), cards: [web && web.el, ...(shareMap ? [shareMap.el] : []), screens, screenCard, virtCard, vdCard] },
        { id: 'quality', title: I18n.t('Quality'), cards: [UI.card(I18n.t('Quality'), [UI.row(I18n.t('Resolution'), '', [streamSize]), UI.row(I18n.t('Quality'), '', [quality]), UI.row(I18n.t('Frame rate'), '', [frameRate]), paceRow, wayRow, codecRow], { cls: 'keep-on' })] },
        { id: 'sound', title: I18n.t('Sound and control'), cards: [UI.card(I18n.t('Sound and control'), [remoteRow, soundRow, inputRow], { cls: 'keep-on' }), UI.padShortcut && UI.padShortcut()] },
        ...(tail ? [{ id: 'tailscale', title: I18n.t('Tailscale'), cards: tail.cards }] : []),
        { id: 'stats', title: I18n.t('Statistics'), cards: [UI.card('', Object.values(stats), { cls: 'keep-on' })] },
      ]),
    );

    return (s) => {
      if (web) web.update(s);
      if (tail) tail.update(s);
      helperNote.hidden = !!(s.helper && s.helper.running);
      const sh = s.sharing;
      if (!sh) return;
      const sd = s.stream && s.stream.displays;
      screens.hidden = !(sd && sd.length);
      if (sd && sd.length) {
        drawMap(sd, s.stream.targets || []);
        targetsBox.hidden = !s.stream.targets || s.stream.targets.length < 2; // one device: the cards below do it all
        if (!targetsBox.hidden) drawTargets(s.stream);
      }
      if (shareMap) {
        const st = s.stream || {};
        // A target on 'default' follows Screen › Extend or Mirror: Extend is the virtual display, Mirror the
        // main screen, a screen picked under Display that one.
        // Extend is the TwinDesk virtual display: while it's there it's one of the screens listed, so a
        // device on Extend shows as sharing it. The map has no Extend tile of its own: Add virtual display
        // makes more screens, each shared like any other (sh.virtuals, displays.js).
        // Extend is TwinDesk Extend (TwinDesk's virtual display, the map's main card); a device on it shows as
        // Extend. Added virtual displays are screens of their own (sh.virtuals, displays.js).
        const real = (sd || []).filter((d) => !d.virtual);
        const main = real.find((d) => d.primary) || real[0];
        const vd = (sh.displays || []).find((d) => d.virtual);
        const added = Array.isArray(sh.virtuals) ? sh.virtuals : [];
        const addedIds = new Set(added.filter((v) => v.displayId != null).map((v) => String(v.displayId)));
        const isExtend = (id) => vd && String(id) === String(vd.id);
        const picked = sh.displayId == null ? '' : String(sh.displayId);
        const mirrorOf = s.displayMode !== 'extend' && picked && !isExtend(picked) ? picked : main ? String(main.id) : '';
        const dflt = !sh.on ? { mode: 'off' } : s.displayMode === 'extend' ? { mode: 'extend' } : { mode: 'mirror', displayId: mirrorOf };
        const as = (x) => x.mode === 'default' ? dflt : x.mode === 'none' ? { mode: 'off' } : x.mode === 'virtual' || isExtend(x.displayId) ? { mode: 'extend' } : { mode: 'mirror', displayId: x.displayId };
        const targets = (st.targets || []).map((x) => ({ id: x.id, name: x.name, os: ((s.peers || []).find((y) => y.id === x.id) || {}).os || '', ...as(x), status: x.status, place: x.place || '', multi: !!x.multi, more: x.more || [], monitors: ShareMap.monitorsOf(s, x.id) }));
        const max = sh.virtualsMax || 10;
        shareMap.render(sd && sd.length && st.targets ? {
          selected: ((s.peers || []).find((x) => x.selected) || {}).id || '',
          displays: real.filter((d) => !addedIds.has(String(d.id))), targets,
          main: {
            mode: s.displayMode === 'extend' ? 'extend' : 'mirror', mirror: mirrorOf,
            mirrors: real.filter((d) => !addedIds.has(String(d.id))).map((d) => ({ value: String(d.id), label: UI.monitorLabel(d.name) + (d.primary ? I18n.t(' (main)') : '') })),
            size: sizeIndex(sh.virtual || {}), sizes: PRESETS.map((p, i) => ({ value: i, label: p.label })), extend: { can: true },
          },
          extras: added.map((v, i) => ({ slot: v.slot, name: v.name || I18n.t('Virtual display {number}', { number: i + 1 }), w: v.width, h: v.height, displayId: v.displayId != null ? String(v.displayId) : '' })),
          add: { can: added.length < max, why: I18n.t('Up to {count} added virtual displays', { count: max }) },
        } : null);
        if (st.targets) screens.hidden = true; // the map has it all
        // The map's main card is Screen's Mode and Display; Virtual displays lists TwinDesk Extend and the added ones.
        screenCard.hidden = virtCard.hidden = !!st.targets;
        vdCard.hidden = !st.targets;
        if (st.targets) drawVds(sh);
      }
      mode.set(s.displayMode);
      modeRow.setHint({ extend: I18n.t('Shows the TwinDesk virtual display'), mirror: I18n.t('Shows {me}’s main screen'), custom: '' }[s.displayMode]);

      display.options([
        { value: 'virtual', label: I18n.t('TwinDesk virtual display') },
        ...sh.displays.filter((d) => !d.virtual).map((d) => ({ value: d.id, label: UI.monitorLabel(d.label) + (d.primary ? I18n.t(' (main)') : '') })),
      ]);
      const picked = sh.displays.find((d) => d.id === sh.displayId && !d.virtual);
      display.set(picked ? picked.id : 'virtual');

      const v = sh.virtual;
      virtOn.set(v.enabled);
      if (!presetDirty) {
        const i = PRESETS.findIndex((p) => p.width === v.width && p.height === v.height && p.hiDPI === !!v.hiDPI);
        preset.set(i < 0 ? 1 : i);
        applyBtn.disabled = true;
      }
      const vd = sh.displays.find((d) => d.virtual);
      virtRow.setHint(v.error ? I18n.t('Couldn’t create it: {error}', { error: v.error }) : vd ? I18n.t('On, {width} × {height}{pixels}', { width: vd.width, height: vd.height, pixels: vd.pixelWidth !== vd.width ? ` (${vd.pixelWidth} × ${vd.pixelHeight} px)` : '' }) : v.enabled ? I18n.t('On while sharing') : '');

      streamSize.set(sh.streamMaxHeight || 0);
      quality.set(sh.bitrateMbps);
      frameRate.set(sh.fps || 0);

      soundSw.set(sh.audio);
      remoteSw.set(sh.remote !== false);
      paceRow.render(s);
      wayRow.render(sh.webrtc, sh.ways);
      codecRow.render(sh.codec, sh.ways);
      inputSw.set(s.streamInput);
      const c = s.client;

      const st = s.stream || { status: 'off' };
      const live = st.status === 'live';
      const p = UI.peer(s);
      statVals.status.textContent = !sh.on ? I18n.t('Off') : !c ? I18n.t('Waiting for {device}', { device: p.name }) : UI.fill(STATUS[st.status] || st.status);
      const shown = sh.displays.find((d) => d.id === sh.targetId);
      statVals.display.textContent = shown ? `${shown.virtual ? I18n.t('TwinDesk virtual display') : UI.monitorLabel(shown.label)}, ${shown.pixelWidth} × ${shown.pixelHeight}` : '';
      statVals.picture.textContent = live ? `${st.width} × ${st.height}, ${st.fps} fps` : '';
      statVals.rate.textContent = live ? (st.targetMbps ? I18n.t('{mbps} Mbps of {targetMbps}', { mbps: st.mbps, targetMbps: st.targetMbps }) : `${st.mbps} Mbps`) : '';
      statVals.rtt.textContent = c && c.rttMs != null ? `${c.rttMs} ms` : '';
      statVals.codec.textContent = live && st.codec ? st.codec : '';
      statVals.encoder.textContent = live && st.encoder ? st.encoder : '';
      statVals.encode.textContent = live && st.encodeMs != null ? `${st.encodeMs} ms` + (st.limit && st.limit !== 'none' ? I18n.t(' · limited by {limit}', { limit: I18n.t(st.limit) }) : '') : '';
      for (const k of ['codec', 'encoder', 'encode', 'rtt', 'display']) stats[k].hidden = !statVals[k].textContent;
    };
  },
});
