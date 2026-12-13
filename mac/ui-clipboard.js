// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard tab: directions, when to sync, privacy and limits, Recent list.
'use strict';

// The Clipboard plugin (shared/plugins/clipboard) switches it: its state, null while it's off. TdPlugin
// (shared/plugin-ui.js) loads after the page scripts.
const ClipPlugin = () => (window.TdPlugin ? window.TdPlugin('clipboard') : null);

UI.tab({
  id: 'clipboard',
  hidden: (s) => !!ClipPlugin() && !ClipPlugin().state(s), // the Clipboard plugin off: no page
  group: 'Share',
  order: 40,
  title: I18n.t('Clipboard'),
  desc: I18n.t('Copy on one computer, paste on the other.'),
  color: 'linear-gradient(#64d2ff, #30b0c7)',
  master: { get: (s) => s.clipboard && s.clipboard.enabled, set: (v) => UI.api.setClipboard({ enabled: v }) },
  badge: (s) => (s.clipboard && s.clipboard.enabled ? 'on' : ''),
  build(body) {
    const { el, api } = UI;
    const set = (partial) => api.setClipboard(partial);

    const peerNote = UI.note('warn', '', { literal: true });
    const skipNote = UI.note('info', '', { literal: true });
    // Universal Clipboard (Handoff) reads the same clipboard and can hold up a read here (#364).
    const handoffNote = UI.note('info', '', { literal: true });
    const send = UI.switch((v) => set({ send: v }), { label: I18n.t('Send') });
    const receive = UI.switch((v) => set({ receive: v }), { label: I18n.t('Receive') });
    const mode = UI.segmented([
      { value: 'switch', label: I18n.t('When you switch') },
      { value: 'instant', label: I18n.t('Instantly') },
    ], (v) => set({ mode: v }));
    const modeRow = UI.row(I18n.t('Sync'), '', [mode]);
    const concealed = UI.switch((v) => set({ skipConcealed: v }), { label: I18n.t('Skip passwords') });
    const maxKB = UI.select([
      { value: 16, label: '16 KB' }, { value: 64, label: '64 KB' }, { value: 256, label: '256 KB' },
    ], (v) => set({ maxKB: Number(v) }));
    // Pictures (clipimage.js): screenshots put on the clipboard among them. Not in Multi-device yet.
    const pictures = UI.switch((v) => set({ images: v }), { label: I18n.t('Pictures') });
    const picturesRow = UI.row(I18n.t('Pictures'), '', [pictures], { literalHint: true });
    // Text only: pictures have their own limit (10 MB).
    const maxKBRow = UI.row(I18n.t('Largest text'), '', [maxKB]);
    const historySize = UI.select([
      { value: 0, label: I18n.t('Off') }, { value: 10, label: I18n.t('10 items') }, { value: 20, label: I18n.t('20 items') },
      { value: 50, label: I18n.t('50 items') }, { value: 100, label: I18n.t('100 items') },
    ], (v) => set({ historySize: Number(v) }));

    const peerRow = (label, hint, controls) => {
      const r = UI.row(label, hint, controls);
      r.label.dataset.peer = label;
      return r;
    };
    // While away (shared/clipqueue.js): copies made with the other device gone go to its Recent
    // when it's back; only live copies change what it pastes, unless Put the latest is on there.
    const queue = UI.switch((v) => set({ queue: v }), { label: I18n.t('Queue copies while away') });
    const queueRow = UI.row(I18n.t('Queue copies while away'), '', [queue]);
    const latest = UI.switch((v) => set({ queueLatest: v }), { label: I18n.t('Put the latest on the clipboard') });
    const latestRow = UI.row(I18n.t('Put the latest on the clipboard'), I18n.t('When queued copies arrive here, the newest one is pasted next'), [latest]);
    const awayCard = UI.card(I18n.t('While away'), [queueRow, latestRow]);

    // Recent's rules (shared/cliprecent.js): paused, nothing listed; the same copy again moves up or stays.
    const paused = UI.switch((v) => set({ historyPaused: v }), { label: I18n.t('Pause Recent') });
    const pausedRow = UI.row(I18n.t('Pause Recent'), I18n.t('Copies still go across, they aren’t listed meanwhile'), [paused]);
    const toTop = UI.switch((v) => set({ historyToTop: v }), { label: I18n.t('Move a copied item to the top') });
    const toTopRow = UI.row(I18n.t('Move a copied item to the top'), I18n.t('Off: the same copy again stays where it was. Pinned items always stay'), [toTop]);
    const recentRow = UI.row(I18n.t('Recent items'), I18n.t('Never saved to disk'), [historySize]);
    const hist = UI.historyCard('clip');

    // Laid out as Drop (shared/ui-feed.js): Share and Receive at the top (Edit: which devices, Multi-device),
    // what was copied below, More settings for the devices, the grid and the options.
    const grid = window.MeshMatrix ? MeshMatrix.create({ feature: 'clipboard', toggle: (id, f, dir, on) => api.setConsent(id, f, dir, on) }) : null;
    const feed = UI.feedPage(body, {
      kind: 'clip', feature: 'clipboard',
      flat: (s) => ({ out: !!(s.clipboard && s.clipboard.send), in: !!(s.clipboard && s.clipboard.receive) }),
      setFlat: (dir, on) => set(dir === 'out' ? { send: on } : { receive: on }),
      shareLabel: I18n.t('Share this device’s clipboard'), receiveLabel: I18n.t('Receive the other devices’ clipboard'),
      shareWith: I18n.t('Share the clipboard with'), receiveFrom: I18n.t('Receive the clipboard from'),
      grid: grid ? { el: grid.el, render: (s) => grid.render(s.matrix) } : null,
      settings: [peerNote, 
        UI.card(I18n.t('Options'), [
          modeRow,
          picturesRow,
          UI.row(I18n.t('Skip passwords'), I18n.t('From password managers'), [concealed]),
          maxKBRow,
          recentRow,
          pausedRow,
          toTopRow,
        ]),
        awayCard,
        skipNote, handoffNote, hist.el],
    });


    return (s) => {
      const c = s.clipboard;
      hist.update(s);
      feed.render(s);
      recentRow.setHint(s.history && s.history.save ? I18n.t('Kept encrypted, as History says') : I18n.t('Never saved to disk'));
      if (!c) return;
      send.set(c.send);
      receive.set(c.receive);
      mode.set(c.mode);
      modeRow.setHint(c.mode === 'instant' ? I18n.t('As soon as you copy') : I18n.t('When you move to the other computer'));
      picturesRow.hidden = !c.imageSupport;
      pictures.set(!!c.images);
      // ⇧⌘4 saves a screenshot to a file; with ⌃ it goes on the clipboard, and over.
      picturesRow.setHint(!c.images ? I18n.t('Pictures you copy and screenshots taken with ⌃⇧⌘4, up to 10 MB, both ways')
        // Multi-device: every connected device without Pictures, not only the selected one
        : c.noPictures && c.noPictures.length ? I18n.t('Turn on Pictures on {device} too (TwinDesk 2.3 or later there)', { device: c.noPictures.join(', ') })
        : !c.noPictures && s.client && !c.peerImages ? I18n.t('Turn on Pictures on {device} too (TwinDesk 2.3 or later there)', { device: s.client.name })
          : I18n.t('Pictures you copy and screenshots taken with ⌃⇧⌘4, up to 10 MB, both ways. Not over Bluetooth'));
      concealed.set(c.skipConcealed);
      maxKB.set(c.maxKB);
      maxKBRow.setHint(c.imageSupport ? I18n.t('Longer text isn’t sent. Pictures: up to 10 MB') : I18n.t('Longer text isn’t sent'));
      historySize.set(c.historySize);
      paused.set(!!c.historyPaused);
      toTop.set(c.historyToTop !== false);
      awayCard.hidden = c.queued === undefined; // Multi-device: not yet
      queue.set(c.queue !== false);
      latest.set(!!c.queueLatest);
      queueRow.setHint(c.queue === false ? I18n.t('Copies made while {name} is away aren’t kept')
        : c.queued ? I18n.t('{count} waiting for {name}: they go in its Recent, not on its clipboard', { count: c.queued })
          : I18n.t('Copies made while {name} is away go in its Recent when it’s back, not on its clipboard'));
      peerNote.set(s.client && !c.peerAccepts ? I18n.t('Turned off on {device}.', { device: s.client.name }) : '');
      const sizeSkip = /^skipped (\d+) KB \(over (\d+) KB\)$/.exec(c.lastSkip || '');
      const fileSkip = /^files aren’t sent by ⌘C: copy them with (.+), paste with (.+)$/.exec(c.lastSkip || '');
      const reason = sizeSkip ? I18n.t('skipped {size} KB (over {limit} KB)', { size: sizeSkip[1], limit: sizeSkip[2] })
        : fileSkip ? I18n.t('files aren’t sent by ⌘C: copy them with {copy}, paste with {paste}', { copy: fileSkip[1], paste: fileSkip[2] })
          : s.client && c.lastSkip === `${s.client.name} doesn’t take the clipboard` ? I18n.t('{device} doesn’t take the clipboard', { device: s.client.name }) : I18n.t(c.lastSkip || '');
      skipNote.set(c.enabled && c.lastSkip ? I18n.t('Last copy not sent: {reason}.', { reason }) : '');
      handoffNote.set(c.enabled ? I18n.t('Handoff also shares the clipboard between Apple devices. If switching or pasting stalls right after a copy, turn off Handoff on this Mac in System Settings › General › AirDrop & Handoff.') : '');

    };
  },
});
