// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photo backup's window part (manifest ui): its cards in Photos › settings, there only while the plugin runs (its
// state through TdPlugin('photo-backup')); the Photos plugin's page (shared/plugins/photos/ui.js) checks UI.photoBackup and gives it the phone's albums.
// UI.photoBackup() → {els, opened(), render(state, albums)}.
'use strict';

(function () {
const P = window.TdPlugin('photo-backup');
P.places(['media']); // turned on or off: Photos lights up

UI.photoBackup = () => {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const { el } = UI;
  const winPc = /Win/.test(navigator.platform || navigator.userAgent);
  const act = (r) => P.call('act', r);
  const onSw = UI.switch((v) => act({ a: 'set', on: v }), { label: tr('Photo backup') });
  const vidSw = UI.switch((v) => act({ a: 'set', videos: v }), { label: tr('Videos too') });
  const delSw = UI.switch((v) => act({ a: 'set', deletes: v }), { label: tr('Remove here what’s removed on the phone') });
  const note = el('div', { class: 'note warn', hidden: true, attrs: { 'data-literal': '' } });
  const onRow = UI.row(tr('Back up to {me}'), tr('Copies the albums you pick into a folder on {me}, a folder for each album. New photos follow whenever the phone is connected over USB or Wi-Fi.'), [onSw]);
  const vidRow = UI.row(tr('Videos too'), tr('Off: photos only.'), [vidSw]);
  const delRow = UI.row(tr('Remove here what’s removed on the phone'), winPc ? tr('Moves {me}’s copy to the Recycle Bin. Only copies this backup made and that weren’t changed here.')
    : tr('Moves {me}’s copy to the Trash. Only copies this backup made and that weren’t changed here.'), [delSw]);
  const showBtn = UI.button(tr('Show'), () => act({ a: 'show' }), 'small');
  const changeBtn = UI.button(tr('Change…'), () => act({ a: 'folder' }), 'small');
  const defBtn = UI.button(tr('Default'), () => act({ a: 'default' }), 'small');
  const folderRow = UI.row(tr('Folder'), '', [showBtn, changeBtn, defBtn], { literalHint: true });
  const nowBtn = UI.button(tr('Back up now'), () => act({ a: 'now' }), 'small');
  const stateRow = UI.row(tr('Status'), '', [nowBtn], { literalHint: true });
  if (stateRow.hint && stateRow.hint.setAttribute) stateRow.hint.setAttribute('role', 'status'); // copying, done, a folder it can't write: read out as it changes
  const settingsCard = UI.card(tr('Photo backup'), [onRow, vidRow, delRow, folderRow, stateRow]);
  const albumBox = el('div');
  const albumsCard = UI.card(tr('Albums'), [albumBox]);
  let picked = {};
  let albumKey = '';

  function paintAlbums(albums, b) {
    const on = !!(b && b.on);
    const key = JSON.stringify([albums.map((a) => [a.id, a.n]), picked, on]);
    if (key === albumKey) return;
    albumKey = key;
    if (!albums.length) {
      albumBox.replaceChildren(UI.row(tr('No albums yet'), tr('They show here once the phone is connected over USB or Wi-Fi.')));
      return;
    }
    albumBox.replaceChildren(...albums.map((a) => {
      const sw = UI.switch((v) => {
        const next = { ...picked };
        if (v) next[a.id] = a.name; else delete next[a.id];
        picked = next;
        act({ a: 'set', albums: next });
      }, { label: a.name });
      sw.set(!!picked[a.id]);
      return UI.row(a.name, tr(a.n === 1 ? '1 item' : '{count} items', { count: a.n.toLocaleString() }), [sw], { literal: true, literalHint: true });
    }));
  }

  function render(s, albums) {
    const p = P.state(s); // the plugin off: none of its cards
    for (const x of [note, settingsCard, albumsCard]) if (!p) x.hidden = true;
    if (!p) return;
    settingsCard.hidden = false;
    albumsCard.hidden = false;
    const h = s.hub || {};
    const b = p.loaded ? p.view : null;
    const phone = UI.phoneName(s);
    let why = '';
    if (!h.media) why = tr('Switch on Photos at the top of this page first.');
    else if (!h.connected) why = ''; // the page's pair line says so, with Connect (shared/ui-pairbar.js)
    else if (UI.onBle(s)) why = tr('Photo backup works over USB or Wi-Fi, not Bluetooth.');
    else if (h.perm && h.perm.media && !h.perm.media.backup) why = tr('Update TwinDesk on {phone} to use Photo backup.', { phone });
    note.textContent = why;
    note.hidden = !why;
    if (!b) return;
    picked = b.albums || {};
    onSw.set(b.on); vidSw.set(b.videos); delSw.set(b.deletes);
    for (const x of [onSw, vidSw, delSw]) x.disable(!b.can && !b.on);
    folderRow.setHint(b.folder);
    defBtn.hidden = !b.custom;
    const n = Object.keys(picked).length;
    stateRow.setHint(!b.on ? tr('Off')
      : !n ? tr('Pick the albums to back up below.')
        : b.state === 'copying' ? tr('Copying, {count} to go', { count: b.left })
          : b.state === 'looking' ? tr('Looking for new photos…')
            : b.state === 'error' ? tr('The folder can’t be written. Choose another one.')
              : !b.can ? tr('Waiting for the phone')
                : tr(b.done === 1 ? '1 item backed up' : '{count} items backed up', { count: b.done.toLocaleString() }));
    nowBtn.disabled = !b.on || !n || !b.can || b.state === 'copying' || b.state === 'looking';
    paintAlbums(albums, b);
  }

  // Its code loads now (nothing runs until it's on).
  const opened = () => act({ a: 'load' });
  return { els: [note, settingsCard, albumsCard], opened, render };
};
})();
