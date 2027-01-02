// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Overview of an Android phone (Mac, PC and Linux), in Overview's place while one is connected; its
// tile at the top of the sidebar opens it too.
//   Its picture, battery and link; Show screen, Ring, Lock, Wi-Fi Direct, hotspot, Disconnect; its
//   storage, network, control (wireless debugging or Accessibility) and signal; Shortcuts (its
//   screen, Ring, Lock, Send files, every page in the sidebar) as tiles; what plays there;
//   its quick settings as tiles too (both customized in place: D.tiles) (Wi-Fi, Bluetooth, data, hotspot, torch, Do not disturb, rotation, battery
//   saver), its volume and ringer; ReZume's offer; the latest notifications (a one-time code gets
//   Copy), the clipboard, its most used apps and Send files (shared/ui/ui-device-parts.js).
'use strict';

(function () {
  const D = UI.deviceParts;
  const { t, glyph } = D;
  const PHONE_QS = [
    // id, label, icon (20×20 strokes)
    ['wifi', t('Wi-Fi'), 'M2.5 7.5a11 11 0 0 1 15 0 M5 10.3a7.3 7.3 0 0 1 10 0 M7.6 13a3.5 3.5 0 0 1 4.8 0 M10 15.8v.1'],
    ['bluetooth', t('Bluetooth'), 'M6 6.5l8 7-4 3.5V3l4 3.5-8 7'],
    ['data', t('Mobile data'), 'M6.5 16V5 M4 7.5l2.5-2.5L9 7.5 M13.5 4v11 M11 12.5l2.5 2.5 2.5-2.5'],
    ['hotspot', t('Hotspot'), 'M10 10.5v.1 M7.3 13a3.8 3.8 0 0 1 0-5.2 M12.7 7.8a3.8 3.8 0 0 1 0 5.2 M4.8 15.4a7.3 7.3 0 0 1 0-10.2 M15.2 5.2a7.3 7.3 0 0 1 0 10.2'],
    ['torch', t('Torch'), 'M7 2.5h6v4l-1.5 2.5V17.5h-3V9L7 6.5z'],
    ['dnd', t('Do not disturb'), 'M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M6 10h8'],
    ['rotate', t('Auto-rotate'), 'M3.5 10a6.5 6.5 0 0 1 11.3-4.4L16.5 7 M16.5 3v4h-4 M16.5 10a6.5 6.5 0 0 1-11.3 4.4L3.5 13 M3.5 17v-4h4'],
    ['autobright', t('Auto-brightness'), 'M10 6.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M10 2v2 M10 16v2 M2 10h2 M16 10h2 M4.4 4.4l1.4 1.4 M14.2 14.2l1.4 1.4 M4.4 15.6l1.4-1.4 M14.2 5.8l1.4-1.4'],
    ['saver', t('Battery saver'), 'M3.5 6.5h11v7h-11z M14.5 8.5h2v3h-2 M9 8v4 M7 10h4'],
  ];
  const QS_COLOR = {
    wifi: 'linear-gradient(#5ac8fa, #007aff)', bluetooth: 'linear-gradient(#5ac8fa, #007aff)', data: 'linear-gradient(#5ee07a, #30b94d)',
    hotspot: 'linear-gradient(#5ee07a, #30b94d)', torch: 'linear-gradient(#ffd60a, #ff9f0a)', dnd: 'linear-gradient(#7d7aff, #5856d6)',
    rotate: 'linear-gradient(#64d2ff, #30b0c7)', saver: 'linear-gradient(#ffd60a, #ff9f0a)', autobright: 'linear-gradient(#ffd60a, #ff9f0a)',
  };
  const QS_STANDARD = { rows: 1, items: ['wifi', 'bluetooth', 'dnd', 'torch'].map((id) => ({ id, s: 's' })) }; // the rest under Customize › Add
  // Shortcuts: what's done with the phone from here in a click; pages as their own sidebar tiles.
  const GLYPH = D.GLYPH;
  const SC_STANDARD = { rows: 1, items: [{ id: 'show', s: 's' }, { id: 'files', s: 's' }, { id: 'p.notifications', s: 's' }, { id: 'p.papps', s: 's' }] };
  const RINGER = [{ value: 'ring', icon: 'ring', label: t('Ring') }, { value: 'vibrate', icon: 'vibrate', label: t('Vibrate') }, { value: 'silent', icon: 'quiet', label: t('Silent') }];

  UI.tab({
    id: 'android-overview',
    variantOf: 'overview',
    for: ['android'],
    order: 0,
    title: 'Overview',
    heading: 'Overview',
    icon: 'overview',
    color: 'linear-gradient(#8e8e93, #636366)',
    desc: '',
    hidden: (s) => !D.linked(s),
    build(body, page) {
      const { el, api } = UI;
      const { h1, desc, row, doIt } = D.setup(body, page);

      const showBtn = D.button(t('Show screen'), 'show', () => api.phoneScreen(true));
      showBtn.classList.add('primary');
      const ring = D.ring(doIt);
      const lockBtn = D.button(t('Lock'), 'lock', () => doIt({ do: 'lock' }));
      let usbFor = '';
      let usbUntil = 0;
      let usbTimer = null;
      const setLabel = (b, text) => { const n = [...b.childNodes].find((x) => x.nodeType === 3); if (n) n.nodeValue = text; else b.append(text); };
      const paintUsb = () => {
        const busy = usbUntil > Date.now();
        usbBtn.disabled = busy;
        setLabel(usbBtn, busy ? t('Connecting…') : t('Use USB'));
      };
      const usbBtn = D.button(t('Use USB'), 'usb', () => {
        const cur = UI.state && UI.state.phone && UI.state.phone.connected;
        if (!cur || !cur.id || !api.connectUsb || usbUntil > Date.now()) return;
        usbFor = cur.id;
        usbUntil = Date.now() + 8000;
        paintUsb();
        clearTimeout(usbTimer);
        usbTimer = setTimeout(() => { usbUntil = 0; usbTimer = null; if (!usbBtn.hidden) paintUsb(); }, 8000);
        api.connectUsb(cur.id);
      });
      const wifi = D.wifi();
      const hotspotBtn = D.button(t('Use hotspot'), 'hotspot', () => { api.netWifi('hotspot'); UI.go('connection'); });
      const discBtn = D.button(t('Disconnect'), 'disconnect', () => (api.disconnectPhone ? api.disconnectPhone() : api.disconnect()));
      const hero = D.hero([showBtn, ring.btn, lockBtn, usbBtn, wifi.btn, hotspotBtn, discBtn], ring.note);
      const notConnected = UI.note('info', '');
      const media = D.media();

      // ---- shortcuts, then the phone's quick settings: tiles, customized in place ----
      const shortcuts = D.tilesCard(t('Shortcuts'), { key: 'android.shortcuts', standard: SC_STANDARD });
      const vol = UI.slider({ min: 0, max: 100, step: 1, format: (v) => v + '%' }, (v) => doIt({ do: 'volume', stream: 'media', level: v / 100 }));
      const ringer = UI.segmented(RINGER, (v) => doIt({ do: 'ringer', mode: v }));
      const soundRow = row(t('Media volume'), '', [vol, ringer]);
      soundRow.classList.add('dv-sound');
      for (const b of ringer.el.children) b.title = b.textContent;
      // The phone's other volumes, when it tells them (3.5.0 and later).
      const vols = [['ring', t('Ring volume')], ['notification', t('Notification volume')], ['alarm', t('Alarm volume')]].map(([k, label]) => {
        const sl = UI.slider({ min: 0, max: 100, step: 1, format: (v) => v + '%' }, (v) => doIt({ do: 'volume', stream: k, level: v / 100 }));
        const r = row(label, '', [sl]);
        r.classList.add('dv-sound');
        return [k, sl, r];
      });
      // Folded under Media volume: a small arrow beside it shows them.
      const volBox = el('div', { class: 'dv-vols', hidden: true }, vols.map((x) => x[2]));
      const volMore = el('button', { class: 'dv-vol-more', title: t('Other volumes'), attrs: { type: 'button', 'aria-label': t('Other volumes'), 'aria-expanded': 'false' } }, [UI.lineIcon('chevron')]);
      volMore.onclick = () => { volBox.hidden = !volBox.hidden; volMore.setAttribute('aria-expanded', String(!volBox.hidden)); };
      soundRow.querySelector('.controls').append(volMore);
      const qsTiles = D.tilesCard(t('Quick actions'), { key: 'android.qs', standard: QS_STANDARD, more: [soundRow, volBox] });
      const qsCard = qsTiles.el;
      const pair = D.tilePair(shortcuts, qsTiles); // side by side when there's room

      const adbOff = UI.adbOffCard ? UI.adbOffCard() : null; // wireless debugging, only while it's off
      const rezume = D.rezume();
      const lower = D.lower(row, { withApps: true });
      const airplay = D.airplay();
      body.append(notConnected, hero.el, ...(airplay ? [airplay.el] : []), pair.el, media.el, ...(rezume ? [rezume.el] : []), lower.el, ...(adbOff ? [adbOff.el] : []));

      return (s) => {
        if (airplay) airplay.update(s);
        if (adbOff) adbOff.update(s);
        const ph = s.phone || {};
        const c = ph.connected;
        const on = D.linked(s);
        notConnected.set(on ? '' : t('Nothing is connected. Connect a phone or computer on the Connection page.'));
        for (const x of [hero.el, shortcuts.el, media.el, qsCard, lower.el]) x.hidden = !on;
        if (!on) return;
        const p = UI.peer(s);
        const info = ph.info || {};
        const ctl = ph.ctl || null; // what the phone can do (deviceDo), null: an older TwinDesk
        const can = (k) => !!(ctl && ctl.can && ctl.can[k]);

        // hero
        const devName = c ? c.name : (s.peer && s.peer.name) || (s.client && s.client.name) || p.name;
        h1.textContent = devName;
        hero.name.textContent = devName;
        D.phonePic(hero.pic, info);
        const rtt = c && c.rttMs;
        const via = c && c.usb ? 'USB' : D.viaOf(s);
        desc.textContent = [info.maker && info.model ? `${info.maker} ${info.model}` : info.model, info.release && `Android ${info.release}`].filter(Boolean).join(', ');
        hero.sub.textContent = [t('Connected'), via, rtt != null ? t('{value} ms', { value: rtt }) : ''].filter(Boolean).join(', ');
        hero.battery(info.battery, info.charging);
        const br = ph.bridge || {};
        const ready = br.state === 'ready';
        showBtn.disabled = !ready;
        showBtn.title = ready ? '' : t('Needs wireless debugging (Connection)');
        ring.update(ctl);
        lockBtn.hidden = !can('lock');
        const canUsb = !!c && c.os === 'android' && !c.usb && !!c.cable && !!api.connectUsb;
        if (!canUsb || c.id !== usbFor) { usbFor = c ? c.id : ''; usbUntil = 0; clearTimeout(usbTimer); usbTimer = null; }
        usbBtn.hidden = !canUsb;
        if (canUsb) paintUsb();
        const { on: wifiOn, ble, n } = wifi.update(s);
        hotspotBtn.hidden = wifiOn || n.state === 'hotspot' || !ble;

        const pi = (ctl && ctl.info) || {};
        const control = br.input === 'phone' ? t('Accessibility')
          : br.state === 'ready' ? t('ADB · ready') : br.state === 'connecting' ? t('ADB · connecting') : br.state === 'needsPair' ? t('ADB · not paired') : br.state === 'waitingWifi' ? t('ADB · off') : t('Not set up');
        hero.setFacts([
          [t('Storage'), pi.storageTotal ? t('{used} of {total} GB', { used: pi.storageUsed, total: pi.storageTotal }) : info.storage ? t('{used} of {total} GB', { used: info.storage.used, total: info.storage.total }) : '',
            pi.storageTotal ? pi.storageUsed / pi.storageTotal : info.storage ? info.storage.used / info.storage.total : 0],
          [t('Network'), [pi.wifi, pi.cell].filter(Boolean).join(', ')],
          [t('Control'), control],
          [t('Signal'), pi.signal],
          [t('Link'), via],
          ['TwinDesk', D.version(ctl)],
        ]);

        media.update(s);

        // shortcuts
        const ringing = !!(ctl && ctl.ringing);
        shortcuts.render([
          { id: 'show', label: t('Show screen'), icon: GLYPH.show, color: 'linear-gradient(#5ac8fa, #007aff)', state: ready ? devName : t('Needs wireless debugging (Connection)'), run: () => ready && api.phoneScreen(true) },
          { id: 'ring', label: ringing ? t('Stop ringing') : t('Ring'), icon: GLYPH.ring, color: 'linear-gradient(#ff6961, #ff3b30)', has: can('ring'), on: ringing, state: t('Find {phone}', { phone: devName }), run: () => doIt({ do: ringing ? 'ringStop' : 'ring' }) },
          { id: 'lock', label: t('Lock'), icon: GLYPH.lock, color: 'linear-gradient(#8e8e93, #48484a)', has: can('lock'), state: devName, run: () => doIt({ do: 'lock' }) },
          { id: 'files', label: t('Send files'), icon: GLYPH.send, color: 'linear-gradient(#64d2ff, #0a84ff)', state: t('To {phone}', { phone: devName }), run: () => api.chooseSendFiles() },
          ...D.pageTiles(s),
        ]);

        // quick settings: only what the phone reports
        const qs = ph.qs;
        qsCard.hidden = !qs;
        if (qs) {
          qsTiles.render(PHONE_QS.map(([id, label, icon]) => {
            const detail = qs.detail && qs.detail[id];
            return {
              id, label, icon, color: QS_COLOR[id], has: id in qs, on: !!qs[id],
              state: qs[id] ? detail || t('On') : t('Off'), title: qs.panel && qs.panel[id] ? t('Opens the setting on the phone') : '',
              run: () => doIt({ do: 'qs', id, on: !qs[id] }),
            };
          }));
          soundRow.hidden = qs.volume == null;
          if (qs.volume != null) vol.set(Math.round(qs.volume * 100));
          for (const [k, sl, r] of vols) {
            r.hidden = !qs.vols || qs.vols[k] == null;
            if (!r.hidden) sl.set(Math.round(qs.vols[k] * 100));
          }
          volMore.hidden = vols.every((x) => x[2].hidden);
          if (volMore.hidden) volBox.hidden = true;
          ringer.el.hidden = !qs.ringer;
          if (qs.ringer) ringer.set(qs.ringer);
        }
        pair.update(); // the quick settings shown or not: one column or two

        lower.update(s, { phone: true, devName, top: ph.top || [], ready });
        if (rezume) rezume.update(s, devName);
      };
    },
  });
})();
