// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files tab: drag and drop and network drives, both directions in equal places.
'use strict';

UI.tab({
  id: 'files',
  group: 'Share',
  order: 50,
  title: I18n.t('File Sharing'),
  icon: 'files',
  desc: I18n.t('Drag files between your computers, or share a folder.'),
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  badge: (s) => (s.files && s.files.acceptDrops ? 'on' : ''),
  build(body) {
    const { el, api } = UI;
    const tilde = (p) => String(p || '').replace(/^\/Users\/[^/]+/, '~');

    // Mac -> PC
        const shareSw = UI.switch((v) => api.setShareMac(v), { label: I18n.t('Share a folder') });
    const chooseBtn = UI.button(I18n.t('Choose…'), () => api.chooseShareFolder(), 'small');
    const shareRow = UI.row(I18n.t('Share a folder with {name}'), '', [chooseBtn, shareSw], { literalHint: true });
    // PC -> Mac
    const acceptSw = UI.switch((v) => api.setFiles({ acceptDrops: v }), { label: I18n.t('Accept files') });
    const acceptRow = UI.row(I18n.t('Accept files from {name}'), I18n.t('Saved where received files go'), [acceptSw]);
    const pcSw = UI.switch((v) => api.setSmb({ connectPc: v }), { label: I18n.t('Connect the shared folder') });
    const openBtn = UI.button(I18n.t('Open'), () => api.openPcShare(), 'small');
    const pcRow = UI.row(I18n.t('Open {name}’s shared folder'), '', [openBtn, pcSw], { literalHint: true });
    // Multi-device: every other device's folder connected here, each with its Open (smb view().drives).
    const drivesBox = el('div');
    let drivesKey = '';
    const drawDrives = (list) => {
      const key = JSON.stringify(list);
      if (key === drivesKey) return;
      drivesKey = key;
      drivesBox.replaceChildren(...list.map((d) => {
        const r = UI.row(I18n.t('Open {device}’s shared folder', { device: d.name }), d.drive || d.path || '', [UI.button(I18n.t('Open'), () => api.openDrive(d.id), 'small')], { literal: true });
        return r;
      }));
    };
    // shared
    const dragSw = UI.switch((v) => api.setFiles({ dragEdge: v }), { label: I18n.t('Drag files across the screen edge') });
    const dragRow = UI.row(I18n.t('Drag files between computers'), '', [dragSw], { literalHint: true });
    // Unencrypted file transfers (shared/fastfile.js fxPlain): the switch is on while they're encrypted.
    const encryptSw = UI.switch((v) => api.setFiles({ plain: !v }), { label: I18n.t('Encrypt file transfers') });
    const encryptRow = UI.row(I18n.t('Encrypt file transfers'), '', [encryptSw], { literalHint: true });
    const reveal = UI.switch((v) => api.setFiles({ reveal: v }), { label: I18n.t('Show in Finder') });
    const clipSw = UI.switch((v) => api.setFiles({ clipReceived: v }), { label: I18n.t('Copy to clipboard') });
    const folderRow = UI.row(I18n.t('Save to'), '', [UI.button(I18n.t('Choose…'), () => api.pickDropFolder(), 'small'), UI.button(I18n.t('Downloads'), () => api.resetDropFolder(), 'small')], { literalHint: true });
    const progress = el('div');
    const list = el('div', { class: 'history' });
    // TwinDesk Drive (shared/ui/ui-drive.js): one-to-one and Multi-device alike; hidden where the state has none.
    const drive = UI.driveCard ? UI.driveCard(api, { tilde, manager: 'Finder' }) : null;
    // Waiting to send (shared/ui/ui-outbox.js): sent while away, paused, cut off.
    const outbox = UI.outboxCard ? UI.outboxCard(api) : null;

    // Send files: drop zone + Choose…
    const zoneText = el('div', { class: 'big', text: I18n.t('Drop files or folders here') });
    const zone = el('div', { class: 'dropzone' }, [el('div', {}, [zoneText, el('div', { class: 'hint', text: I18n.t('Saved to Downloads on the other device') })])]);
    const sendBtn = UI.button(I18n.t('Choose…'), () => api.chooseSendFiles(sendIds()), 'small');
    const cancelSendBtn = UI.button(I18n.t('Cancel'), () => api.cancelSend(), 'small'); // what's on its way (not a drag)
    const sendRow = UI.row(I18n.t('Send files'), '', [cancelSendBtn, sendBtn], { literalHint: true });
    const sendBar = el('div', { class: 'bar' }, [el('span')]);
    sendBar.hidden = true;
    sendRow.querySelector('.text').append(sendBar);
    let canSend = false;
    zone.ondragover = (e) => { e.preventDefault(); if (canSend) zone.classList.add('over'); };
    zone.ondragleave = () => zone.classList.remove('over');
    zone.ondrop = (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      // As an array: a FileList reaches the preload as a plain object, which can't be iterated.
      if (canSend) api.sendFiles(api.pathsOf([...e.dataTransfer.files]), sendIds());
    };
    // Dropping anywhere else in the window must not open the file.
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    // Copy and paste files with shortcuts
    const keysSw = UI.switch((v) => api.setFiles({ shortcuts: v }), { label: I18n.t('Copy and paste files') });
    const copyRec = UI.keyRecorder((v) => api.setFiles({ copyKeys: v }));
    const pasteRec = UI.keyRecorder((v) => api.setFiles({ pasteKeys: v }));
    const keysRow = UI.row(I18n.t('Copy and paste files'), '', [keysSw], { literalHint: true });
    const copyRow = UI.row(I18n.t('Copy'), '', [copyRec]);
    const pasteRow = UI.row(I18n.t('Paste'), '', [pasteRec], { literalHint: true });

    // Four tabs listed beside the page: File Sharing, TwinDesk Drive, Shared folders, Settings.
    // Multi-device (shared/ui/ui-feed.js): who this computer takes files from, whose shared folders connect here,
    // and which devices Send files goes to (the selected one until picked). All devices by default.
    const kept = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v === 'all' || Array.isArray(v) ? v : d; } catch (_) { return d; } };
    const keepIt = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* this window only */ } };
    const meshDevs = (s) => (UI.meshDevices ? UI.meshDevices(s, 'files', { in: !!(s.files && s.files.acceptDrops) }) : []);
    const recvPick = UI.pickRow ? UI.pickRow({
      label: I18n.t('Receive files from'), title: I18n.t('Receive files from'), devices: meshDevs,
      get: (s) => UI.takesFrom(meshDevs(s), !!(s.files && s.files.acceptDrops), kept('td.pick.files.in', 'all')), // what's really taken (#728)
      save: (sel, s) => {
        keepIt('td.pick.files.in', sel);
        if (sel === 'all') api.setFiles({ acceptDrops: true });
        for (const d of meshDevs(s)) { const want = sel === 'all' || sel.includes(d.id); if (d.in !== want) api.setConsent(d.id, 'files', 'in', want); }
      },
    }) : null;
    const foldersPick = UI.pickRow ? UI.pickRow({
      label: I18n.t('Show shared folders from'), title: I18n.t('Show shared folders from'), devices: meshDevs,
      get: (s) => ((s.smb || {}).from) || 'all',
      save: (sel) => api.setSmb({ from: sel }),
    }) : null;
    let sendSel = kept('td.pick.files.send', null);
    const sendPick = UI.pickRow ? UI.pickRow({
      label: I18n.t('Send to'), title: I18n.t('Send files to'), devices: meshDevs,
      get: (s) => sendSel || [((s.peers || []).find((p) => p.selected) || {}).id].filter(Boolean),
      save: (sel) => { sendSel = sel; keepIt('td.pick.files.send', sel); },
    }) : null;
    // Multi-device: the devices Send files goes to (none: the selected one); one-to-one, nothing (the partner).
    function sendIds() {
      if (!UI.inMesh || !UI.inMesh() || !lastFiles) return undefined;
      if (sendSel === 'all') return meshDevs(lastFiles).filter((d) => d.connected).map((d) => d.id);
      return Array.isArray(sendSel) ? sendSel : undefined;
    }
    let lastFiles = null;
    // Shared folders › Open over the network: the network share (SMB), live and with no copy, beside the
    // synced shared folders above it. Multi-device: whose folders connect here, each with its Open.
    const netFolders = UI.card(I18n.t('Open over the network (no copy)'), [shareRow, pcRow, foldersPick && foldersPick.el, drivesBox].filter(Boolean), { cls: 'keep-on' });
    const shelf = UI.shelfTab ? UI.shelfTab(api) : null; // File Sharing › File Shelf
    const qrShare = UI.qrShareCard ? UI.qrShareCard(api) : null; // Share by QR code (shared/ui/ui-qrshare.js)
    const qrAlone = UI.qrShareCard ? UI.qrShareCard(api) : null; // its own copy, for the tab with nothing connected
    const flick = UI.flickCard ? UI.flickCard(api, dragRow) : null; // Flick (file drags) (shared/ui/ui-flick.js)
    const sections = UI.tabbed('files', [ // tabs: a bar at the top, one part at a time
      // Nothing connected: only this and File Shelf (UI.tabbed); after, Share by QR code is in Send & receive.
      { id: 'qr', icon: 'code', title: I18n.t('Share by QR code'), alone: true, only: 'none', cards: [qrAlone ? qrAlone.card : null] },
      { id: 'share', icon: 'swap', title: I18n.t('Send & receive'), cards: [
        UI.card(I18n.t('Send'), [...(sendPick ? [sendPick.el] : []), sendRow, zone, progress, ...(flick ? [] : [dragRow])], { cls: 'keep-on' }),
        UI.card(I18n.t('Receive'), [acceptRow, recvPick && recvPick.el].filter(Boolean), { cls: 'keep-on' }),
        qrShare ? qrShare.card : null,
        outbox ? outbox.card : null,
        UI.card(I18n.t('Recent'), [list], { actions: [
          ...(shelf ? [(UI.withNew || ((b) => b))(UI.button(I18n.t('File Shelf'), () => api.showFileShelf(), 'small'), 'file-shelf')] : []),
          UI.button(I18n.t('Clear'), () => api.clearFiles(), 'small'),
        ] }),
      ] },
      ...(flick ? [{ id: 'flick', icon: 'flick', title: I18n.t('Flick'), cards: [flick.card] }] : []), // shared/ui/ui-flick.js; the Flick plugin's own card comes under it
      ...(shelf ? [{ id: 'shelf', icon: 'shelf', title: I18n.t('File Shelf'), alone: true, cards: [shelf.card] }] : []), // shared/ui/ui-shelf.js
      { id: 'drive', icon: 'drive', title: I18n.t('TwinDesk Drive'), cards: [drive ? drive.card : null] },
      { id: 'folders', icon: 'folder', title: I18n.t('Shared folders'), cards: [...(drive ? [drive.folders, drive.invites] : []), netFolders] },
      { id: 'settings', icon: 'gear', title: I18n.t('Settings'), cards: [
        UI.card(I18n.t('Shortcuts'), [keysRow, copyRow, pasteRow], { cls: 'keep-on' }),
        UI.card(I18n.t('Transfers'), [encryptRow], { cls: 'keep-on' }),
        UI.card(I18n.t('Received files'), [
          folderRow,
          UI.row(I18n.t('Show in Finder'), '', [reveal]),
          UI.row(I18n.t('Copy to clipboard'), '', [clipSw]),
        ]),
      ] },
    ]);
    body.append(sections);
    if (UI.shelfTabNew) UI.shelfTabNew(body, I18n.t('File Shelf')); // New until the tab is opened

    let key = '';
    let progressKey = '';
    return (s) => {
      const f = s.files;
      const m = s.smb;
      if (!f || !m) return;
      sections.spy();
      lastFiles = s;
      const inMesh = !!(UI.inMesh && UI.inMesh());
      shareRow.hidden = pcRow.hidden = acceptRow.hidden = inMesh; // Multi-device: Receive files from and Show shared folders from, per device
      for (const r of [recvPick, foldersPick, sendPick]) if (r) r.render(s);
      if (drive) drive.update(s);
      if (shelf) shelf.update(s);
      if (outbox) outbox.update(f);
      const pc = UI.peer(s).name;
      // Send files
      canSend = !!s.client;
      // Not connected: they wait for the device last connected (shared/outbox.js), when that's on.
      const later = !s.client && f.outboxHours !== 0 && !!f.outboxPeer;
      zone.classList.toggle('off', !canSend && !later);
      zoneText.textContent = canSend ? I18n.t('Drop files or folders here') : later ? I18n.t('Drop files here: they go when {device} connects', { device: f.outboxPeer }) : I18n.t('Connect to send files');
      canSend = canSend || later;
      sendBtn.disabled = !canSend;
      // A batch is one entry (mac/filesend.js): its files left and its bytes.
      const outB = f.outBatches || [];
      const out = outB.reduce((a, b) => [a[0] + b.sent, a[1] + b.bytes], f.sending.reduce((a, r) => [a[0] + r.sent, a[1] + r.size], [0, 0]));
      const outCount = f.sending.length + (f.sendingMore || 0) + outB.reduce((n, b) => n + b.left, 0);
      sendBar.hidden = !outCount;
      cancelSendBtn.hidden = !(outB.length || f.sending.length || f.sendingMore);
      sendBar.firstChild.style.width = `${Math.floor((100 * out[0]) / Math.max(1, out[1]))}%`;
      sendRow.setHint(outCount ? I18n.t(outCount === 1 ? 'Sending {count} file to {device}' : 'Sending {count} files to {device}', { count: outCount, device: pc }) : canSend ? I18n.t('To {device}', { device: pc }) : '');
      // Shortcuts
      const ck = f.clip || {};
      keysSw.set(f.shortcuts !== false);
      copyRec.set(f.copyKeys);
      pasteRec.set(f.pasteKeys);
      keysRow.setHint(ck.error || I18n.t('Select files, press {copy}, then {paste} on {device}', { copy: UI.keysLabel(f.copyKeys), paste: UI.keysLabel(f.pasteKeys), device: pc }));
      keysRow.hint.classList.toggle('bad', !!ck.error);
      pasteRow.setHint(ck.pasting ? I18n.t('Pasting…')
        : ck.incoming ? I18n.t('{device} copied {items} · press {keys}', { device: pc, items: ck.incoming.name || I18n.t('{count} items', { count: ck.incoming.items }), keys: UI.keysLabel(f.pasteKeys) })
          : I18n.t('Into the app in front (a chat, a mail…), or the Finder folder in front, else the Desktop'));
      dragSw.set(f.dragEdge !== false);
      if (flick) flick.update(f, s);
      encryptSw.set(f.plain !== true);
      encryptRow.setHint(f.plain === true ? I18n.t('Off: files cross the network unencrypted, so others on it can read them (changes are still caught). Turn it off on both computers; a phone follows its computer.') : I18n.t('Files are encrypted on the way, like everything else'));
      encryptRow.hint.classList.toggle('bad', f.plain === true);
      dragRow.setHint(f.dragEdge !== false && !f.peerDrag ? I18n.t('Turned off on {device}', { device: pc }) : I18n.t('Drag through the screen edge and drop anywhere'));
      shareSw.set(m.sharing);
      shareSw.disable(m.shareBusy);
      chooseBtn.disabled = m.shareBusy;
      shareRow.setHint(m.shareBusy ? I18n.t('Waiting for your password…')
        : m.shareError ? I18n.t('Couldn’t share: {error}', { error: m.shareError })
          : tilde(m.folder || m.defaultFolder));
      acceptSw.set(f.acceptDrops);
      pcSw.set(m.connectPc);
      openBtn.hidden = !m.mounted && !m.wifi;
      drawDrives(api.openDrive && Array.isArray(m.drives) ? m.drives.filter((d) => (d.drive || d.path) && !d.selected) : []);
      pcRow.setHint(!m.connectPc ? ''
        : m.mounted ? I18n.t('In Finder’s sidebar')
          : m.mounting ? I18n.t('Connecting…')
            : m.wifi ? I18n.t('Over Bluetooth: Open connects it with Wi-Fi Direct')
            : m.mountError ? I18n.t('Couldn’t connect: {error}', { error: m.mountError })
              : I18n.t('Waiting for {device} to share a folder', { device: pc }));
      reveal.set(f.reveal);
      clipSw.set(!!f.clipReceived);
      folderRow.setHint(tilde(f.folder || f.defaultFolder));
      // Files on their way: a batch as one line, a few single files, the rest counted. Redrawn only
      // when a line changes (10,000 small files made it jump for each one).
      const pctOf = (n, of) => Math.min(99, Math.floor((100 * n) / Math.max(1, of)));
      const lines = [
        ...(f.inBatches || []).map((b) => I18n.t(b.kind === 'paste' ? (b.count === 1 ? 'Pasting {count} file from {name} · {percent} %' : 'Pasting {count} files from {name} · {percent} %')
          : b.count === 1 ? 'Receiving {count} file from {name} · {percent} %' : 'Receiving {count} files from {name} · {percent} %',
        { count: b.count, name: pc, percent: b.bytes ? pctOf(b.got, b.bytes) : pctOf(b.done, b.count) })),
        ...f.receiving.map((r) => I18n.t('Receiving {file}  {progress}%', { file: r.name, progress: pctOf(r.got, r.size) })),
        ...(f.receivingMore ? [I18n.t('{count} more files waiting', { count: f.receivingMore })] : []),
        ...outB.map((b) => ({ text: I18n.t('Sending {file} to {name} · {percent} %', { file: b.items > 1 ? I18n.t('{count} items', { count: b.items }) : b.name, name: pc, percent: pctOf(b.sent, b.bytes) }), pause: b.kind === 'send' ? b.id : '' })),
        ...f.sending.map((r) => I18n.t('Sending {file}  {progress}%', { file: r.name, progress: pctOf(r.sent, r.size) })),
        ...(f.sendingMore ? [I18n.t('{count} more files waiting', { count: f.sendingMore })] : []),
      ];
      const pk = lines.map((l) => (typeof l === 'string' ? l : l.text + l.pause)).join('\n');
      if (pk !== progressKey) {
        progressKey = pk;
        // A Send files batch has Pause: the rest waits under Waiting to send.
        progress.replaceChildren(...lines.map((l) => (typeof l === 'string' || !l.pause ? UI.note('info', typeof l === 'string' ? l : l.text, { literal: true })
          : UI.row(l.text, '', [UI.button(I18n.t('Pause'), () => api.pauseSend(l.pause), 'small')], { literal: true }))));
      }
      const items = [...f.recent.map((r) => ({ ...r, dir: 'in' })), ...f.sent.map((r) => ({ ...r, dir: 'out' }))].sort((a, b) => b.at - a.at).slice(0, 30);
      const k = JSON.stringify(items.map((r) => r.at)) + Math.floor(Date.now() / 15000);
      if (k === key) return;
      key = k;
      list.replaceChildren(...(items.length
        ? items.map((r) => UI.dragReceived(el('div', { class: 'hist-item' }, [
          el('span', { class: `hist-dir ${r.dir}`, title: UI.fill(r.dir === 'out' ? I18n.t('Sent to {name}') : I18n.t('From {name}')) }, [UI.icon(r.dir === 'out' ? 'up' : 'down')]),
          el('div', { class: 'hist-text' }, [
            el('div', { class: 'hist-preview', text: r.name }),
            el('div', { class: 'hint', text: `${r.ok ? (r.dir === 'in' ? tilde(r.path) : r.where || pc) : I18n.t('Failed: {error}', { error: r.error })}, ${UI.ago(r.at)}` }),
          ]),
          r.dir === 'in' && r.ok ? UI.button(I18n.t('Show'), () => api.revealDrop(f.recent.indexOf(f.recent.find((x) => x.at === r.at))), 'small') : null,
        ]), r.dir === 'in' ? r : null))
        : [UI.row(I18n.t('Nothing yet'), '')]));
    };
  },
});
