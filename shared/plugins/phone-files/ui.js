// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone Files page (Mac, PC and Linux): the Phone Files plugin's (manifest ui, ./main.js), the app's page as it was; it
// asks the phone through the plugin (TdPlugin('phone-files')) and hears its answers; its switch and the phone's
// permissions stay the Phone hub's (s.hub). The phone's storage, folder by folder, through TwinDesk on
// the phone with All files access (Hub.kt, FsBrowse.kt there), so no ADB: Mount is the drive in the
// file manager, through ADB. Open a folder, Save files and folders here (into Downloads, as Send
// does), Upload into the folder that's open (or drop files on it), New folder, Rename, Delete.
// On USB, Wi-Fi or Wi-Fi Direct; over Bluetooth it says so, with Connect with Wi-Fi Direct.
// Shared folders, both ways (the Phone folders plugin's card, UI.phoneFoldersCard): the folder the phone shares opens
// here in the file manager, and a folder here shows in the phone's Files app.
'use strict';

(() => {
  if (!window.TdPlugin) return;
  const Files = window.TdPlugin('phone-files');
  Files.places(['pfiles']);
  const F = (s) => Files.state(s); // while the plugin runs
  const hubAsk = (m) => Files.call('ask', m);
  const hubOn = (t, fn) => Files.on(t, fn);
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

UI.tab({
  id: 'pfiles',
  group: 'Phone',
  order: 8,
  title: tr('Phone Files'),
  icon: 'folder',
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  desc: tr('Browse the phone’s storage and copy files both ways. No wireless debugging needed.'),
  for: ['android', 'ios'], // a phone's: Android, iPhone or iPad (shared/ui-kinds.js)
  wifiOnly: true, // files are too big for Bluetooth: Connect with Wi-Fi Direct on top, nothing loads
  hidden: (s) => !F(s), // the plugin off (Plugins): gone
  master: { get: (s) => !!(s.hub && s.hub.files), set: (v) => UI.api.hub({ do: 'set', what: 'files', on: v }) },
  badge: (s) => (s.hub && s.hub.files ? 'on' : ''),
  build(body, page) {
    const { el, api } = UI;
    const top = UI.hubTop('files');

    let cwd = '';
    let items = []; // {name, dir, size, at, n}
    let hidden = false;
    let asking = '';
    const chosen = new Set(); // names in cwd
    let anchor = ''; // the name last chosen or let go: Shift-click does the same to every row from it (#319)
    let confirmDelete = false;
    let renaming = ''; // the name being renamed
    let refs = 0;

    const crumbs = el('nav', { class: 'hub-crumbs', attrs: { 'data-literal': '', 'aria-label': tr('Location') } });
    const upBtn = UI.button('‹', () => cwd && open(cwd.split('/').slice(0, -1).join('/')), 'small');
    upBtn.title = tr('Up');
    upBtn.setAttribute('aria-label', tr('Up'));
    const refreshBtn = UI.button(tr('Refresh'), () => open(cwd), 'small');
    const hiddenBtn = UI.button(tr('Hidden'), () => { hidden = !hidden; hiddenBtn.classList.toggle('on', hidden); hiddenBtn.setAttribute('aria-pressed', String(hidden)); open(cwd); }, 'small');
    hiddenBtn.setAttribute('aria-pressed', 'false');
    hiddenBtn.title = tr('Show files whose names start with a dot');
    const mkdirBtn = UI.button(tr('New Folder'), () => { newRow.hidden = false; newName.value = tr('New Folder'); newName.select(); newName.focus(); }, 'small');
    const uploadBtn = UI.button(tr('Upload…'), () => Files.call('upload', { path: cwd }), 'small primary');
    const bar = el('div', { class: 'hub-media-bar' }, [upBtn, crumbs, el('span', { class: 'hub-grow' }), hiddenBtn, refreshBtn, mkdirBtn, uploadBtn]);

    // What's chosen: Save, Rename (one), Delete (asks once more).
    const selText = el('span', { class: 'hint' });
    const saveBtn = UI.button(tr('Save'), () => save([...chosen]), 'small primary');
    const renameBtn = UI.button(tr('Rename'), () => { renaming = [...chosen][0]; paint(); }, 'small');
    const deleteBtn = UI.button(tr('Delete'), () => {
      if (!confirmDelete) { confirmDelete = true; return paint(); }
      act({ a: 'delete', path: cwd, paths: [...chosen].map(join) });
      chosen.clear();
      confirmDelete = false;
      paint();
    }, 'small');
    const allBtn = UI.button(tr('All'), () => chooseAll(), 'small');
    const clearBtn = UI.button(tr('Done'), () => { chosen.clear(); confirmDelete = false; paint(); }, 'small');
    const folderRow = UI.saveFolderRow(); // Download location, with the page's settings below the files
    const selBar = el('div', { class: 'hub-media-bar hub-fs-sel' }, [selText, el('span', { class: 'hub-grow' }), saveBtn, renameBtn, deleteBtn, allBtn, clearBtn]);

    // A new folder, named here.
    const newName = el('input', { class: 'hub-input hub-grow', type: 'text', attrs: { 'aria-label': tr('Folder name'), maxlength: '255' } });
    const newRow = el('div', { class: 'hub-media-bar hub-fs-new', hidden: true }, [UI.icon('folder', 'hub-fs-ico'), newName,
      UI.button(tr('Create'), () => mkdir(), 'small primary'), UI.button(tr('Cancel'), () => { newRow.hidden = true; }, 'small')]);
    newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') mkdir(); else if (e.key === 'Escape') newRow.hidden = true; });

    const list = el('div', { class: 'hub-list hub-fs-list' });
    const status = el('div', { class: 'hint hub-fs-status', attrs: { 'data-literal': '', role: 'status', 'aria-live': 'polite' } });
    const listCard = UI.card('', [list]);
    const wrap = el('div', { class: 'hub-fs' }, [bar, selBar, newRow, listCard, status]);
    // Shared folders, both ways: the Phone folders plugin's card (shared/plugins/phone-folders), there while it runs.
    const share = UI.phoneFoldersCard ? UI.phoneFoldersCard() : null;
    const saveCard = UI.card(tr('Saving'), [folderRow]);
    // Explorer's Import from phone (Windows: right-click a folder › TwinDesk): Save goes there.
    const importRow = UI.row('', tr('Choose files on the phone, then Import. They go into this folder.'), [UI.button(tr('Cancel'), () => api.importCancel && api.importCancel(), 'small')]);
    importRow.label.setAttribute('data-literal', '');
    const importCard = UI.card('', [importRow], { cls: 'import-card' });
    importCard.hidden = true;
    let importTo = null;
    // The page's settings (Saving, Shared folders) behind a gear at the end of the file bar, with Back.
    const gear = UI.gearButton(() => showSettings(true));
    bar.append(gear);
    const main = el('div', { class: 'gear-main' }, [top.el, importCard, wrap]);
    const settings = el('div', { class: 'gear-settings', hidden: true }, [el('div', { class: 'feed-back' }, [UI.button(tr('Back'), () => showSettings(false), 'small')]), saveCard, ...(share ? [share.el] : [])]);
    function showSettings(on) { settings.hidden = !on; main.hidden = on; }
    body.append(main, settings);

    const join = (name) => (cwd ? `${cwd}/${name}` : name);
    const ref = () => `fs${++refs}`;
    const act = (m) => hubAsk({ t: 'fs.do', ref: ref(), ...m });

    function open(path) {
      cwd = path;
      asking = path;
      chosen.clear();
      anchor = '';
      confirmDelete = false;
      renaming = '';
      newRow.hidden = true;
      hubAsk({ t: 'fs.list', path, hidden });
      paint();
    }

    function mkdir() {
      const name = newName.value.trim();
      if (!name || /[/\\]/.test(name)) return newName.focus();
      act({ a: 'mkdir', path: cwd, name });
      newRow.hidden = true;
    }

    function save(names) {
      if (!names.length) return;
      hubAsk({ t: 'fs.save', paths: names.map(join) });
      status.textContent = tr(names.length === 1 ? 'Saving {file} to {me}’s {folder}…' : 'Saving {count} items to {me}’s {folder}…', { file: names[0], count: names.length, me: UI.fill('{me}'), folder: UI.receivedName(UI.state) });
      chosen.clear();
      paint();
    }

    // Chooses (on) or lets go of a row; with Shift, every row between it and the last one clicked too.
    function choose(name, on, shift) {
      const a = shift && anchor ? items.findIndex((x) => x.name === anchor) : -1;
      const b = items.findIndex((x) => x.name === name);
      const names = a >= 0 && b >= 0 ? items.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.name) : [name];
      for (const n of names) if (on) chosen.add(n); else chosen.delete(n);
      anchor = name;
      confirmDelete = false;
      paint();
    }

    function chooseAll() {
      for (const x of items) chosen.add(x.name);
      confirmDelete = false;
      paint();
    }

    // Ctrl+A (⌘A) on this page chooses every row, unless typing in a field.
    document.addEventListener('keydown', (e) => {
      if (page.hidden || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a' || e.target.closest('input,textarea,[contenteditable]')) return;
      if (!items.length) return;
      e.preventDefault();
      chooseAll();
    });

    function row(it) {
      const check = el('input', { type: 'checkbox', class: 'hub-fs-check', attrs: { 'data-literal': '', 'aria-label': tr('Choose {file}', { file: it.name }) } });
      check.checked = chosen.has(it.name);
      check.onclick = (e) => choose(it.name, check.checked, e.shiftKey);
      const when = it.at ? UI.clock(it.at) : '';
      const hint = it.dir ? [it.n != null ? tr(it.n === 1 ? '{count} item' : '{count} items', { count: it.n }) : tr('Folder'), when] : [UI.bytes(it.size || 0), when];
      let r;
      if (renaming === it.name) {
        const input = el('input', { class: 'hub-input hub-grow', type: 'text', value: it.name, attrs: { 'aria-label': tr('New name'), maxlength: '255' } });
        const done = (ok) => {
          const name = input.value.trim();
          renaming = '';
          if (ok && name && name !== it.name && !/[/\\]/.test(name)) { act({ a: 'rename', path: join(it.name), name }); chosen.clear(); }
          paint();
        };
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
        r = UI.row('', '', [UI.button(tr('Rename'), () => done(true), 'small primary'), UI.button(tr('Cancel'), () => done(false), 'small')]);
        r.querySelector('.text').replaceChildren(input);
        setTimeout(() => {
 input.focus(); input.setSelectionRange(0, it.dir ? it.name.length : it.name.replace(/\.[^.]*$/, '').length || it.name.length); });
      } else {
        r = UI.row(it.name, hint.filter(Boolean).join(', '), it.dir ? [el('span', { class: 'chev', text: '›' })] : [UI.button(tr('Save'), () => save([it.name]), 'small')], {
          literal: true,
          onClick: (e) => (it.dir ? open(join(it.name)) : choose(it.name, !chosen.has(it.name), !!(e && e.shiftKey))),
        });
      }
      if (renaming !== it.name) { r.label.textContent = it.name; delete r.label.dataset.peer; } // a name as it is, braces too
      r.classList.add('hub-fs-row');
      r.classList.toggle('chosen', chosen.has(it.name));
      r.dataset.name = it.name;
      if (it.dir && renaming !== it.name) {
        // A folder opens from the keyboard too (a file: its box and its Save).
        r.tabIndex = 0;
        r.setAttribute('role', 'button');
        r.setAttribute('aria-label', [it.name, ...hint].filter(Boolean).join(', '));
        r.addEventListener('keydown', (e) => { if (e.target === r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(join(it.name)); } });
      }
      r.prepend(check, UI.icon(it.dir ? 'folder' : 'doc', `hub-fs-ico${it.dir ? ' dir' : ''}`));
      return r;
    }

    function paint() {
      const parts = cwd ? cwd.split('/') : [];
      // The top is the phone, by its name: the one being managed.
      const phone = (UI.state && UI.state.hub && UI.state.hub.name) || tr('Storage');
      crumbs.replaceChildren(...[{ label: phone, path: '' }].concat(parts.map((p, i) => ({ label: p, path: parts.slice(0, i + 1).join('/') })))
        .flatMap((c, i, all) => {
          const b = el('button', { class: 'hub-crumb', text: c.label });
          b.disabled = i === all.length - 1;
          if (b.disabled) b.setAttribute('aria-current', 'location');
          b.onclick = () => open(c.path);
          return i ? [el('span', { class: 'hub-crumb-sep', text: '›' }), b] : [b];
        }));
      upBtn.disabled = !cwd;
      // Focus stays on the row (or its box) it was on: a keyboard isn't thrown back to the top each time.
      const f = list.contains(document.activeElement) ? document.activeElement : null;
      const fr = f && f.closest('.hub-fs-row');
      const was = fr ? { name: fr.dataset.name, check: f.classList.contains('hub-fs-check') } : null;
      list.replaceChildren(...items.map(row));
      if (was) {
        const nr = [...list.querySelectorAll('.hub-fs-row')].find((x) => x.dataset.name === was.name);
        const to = nr && (was.check ? nr.querySelector('.hub-fs-check') : nr.tabIndex >= 0 ? nr : nr.querySelector('.hub-fs-check'));
        if (to) to.focus();
      }
      if (!items.length) list.append(el('div', { class: 'hub-empty', text: asking === cwd ? tr('Loading…') : tr('This folder is empty') }));
      selBar.hidden = !chosen.size;
      selText.textContent = tr('{count} chosen', { count: chosen.size });
      saveBtn.setAttribute('data-literal', '');
      deleteBtn.setAttribute('data-literal', '');
      folderRow.hidden = !!importTo;
      folderRow.update(UI.state);
      saveBtn.textContent = importTo ? tr('Import to {folder}', { folder: importTo.name }) : tr('Save to {me}', { me: UI.fill('{me}') });
      renameBtn.hidden = chosen.size !== 1;
      deleteBtn.textContent = confirmDelete ? tr(chosen.size === 1 ? 'Delete {file}?' : 'Delete {count} items?', { file: [...chosen][0], count: chosen.size }) : tr('Delete');
      deleteBtn.classList.toggle('danger', confirmDelete);
    }

    hubOn('fs.list', (m) => {
      if ((m.path || '') !== cwd) return; // an answer for a folder left since
      asking = '';
      if (m.error) {
        items = [];
        status.textContent = tr(m.error);
      } else {
        items = (m.items || []).filter((x) => x && typeof x.name === 'string' && x.name)
          .sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        for (const n of [...chosen]) if (!items.some((x) => x.name === n)) chosen.delete(n);
        const gb = (n) => `${(n / 1e9).toFixed(n >= 1e11 ? 0 : 1)} GB`;
        status.textContent = m.total ? tr('{free} free of {total}', { free: gb(m.free || 0), total: gb(m.total) }) : '';
      }
      paint();
    });
    hubOn('fs.done', (m) => {
      if (!m.ok) status.textContent = tr(m.error || 'That didn’t work');
      if ((m.path || '') === cwd) hubAsk({ t: 'fs.list', path: cwd, hidden });
    });

    // Files dropped on the page go into the folder that's open.
    wrap.addEventListener('dragover', (e) => {
      if (!UI.hubReady(UI.state, 'files') || !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      wrap.classList.add('over');
    });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('over'); });
    wrap.addEventListener('drop', (e) => {
      wrap.classList.remove('over');
      if (!UI.hubReady(UI.state, 'files')) return;
      e.preventDefault();
      // As an array: a FileList reaches the preload as a plain object, which can't be iterated.
      const paths = api.pathsOf ? api.pathsOf([...e.dataTransfer.files]) : [];
      if (paths.length) {
        Files.call('upload', { path: cwd, paths });
        status.textContent = tr(paths.length === 1 ? 'Sending a file to {folder}…' : 'Sending {count} items to {folder}…', { count: paths.length, folder: cwd || tr('Storage') });
      }
    });

    let loaded = false;
    UI.onShown(page, (shown) => {
      if (shown && UI.hubReady(UI.state, 'files') && !UI.onBle(UI.state) && !loaded) { loaded = true; open(cwd); }
    });
    paint();
    UI.onDeviceChange(() => { // another device: its folders, from the top
      cwd = '';
      items = [];
      chosen.clear();
      loaded = false;
      paint();
      if (!page.hidden && UI.hubReady(UI.state, 'files') && !UI.onBle(UI.state)) { loaded = true; open(cwd); }
    });

    return (s) => {
      top.render(s);
      if (share) share.update(s);
      const imp = (s.files && s.files.importTo) || null;
      importCard.hidden = !imp;
      if (imp && !importTo) showSettings(false); // Import from phone: back to the files
      if (imp) {
        importRow.label.textContent = tr(imp.why === 'capture' ? 'Capturing into {folder}' : 'Importing into {folder}', { folder: imp.name });
        importRow.setHint(imp.why === 'capture' ? tr('Take photos with the phone’s camera. Each one comes into this folder.') : tr('Choose files on the phone, then Import. They go into this folder.'));
      }
      if (JSON.stringify(imp) !== JSON.stringify(importTo)) { importTo = imp; if (loaded) paint(); }
      const ready = UI.hubReady(s, 'files') && !UI.onBle(s); // over Bluetooth: the Wi-Fi Direct note only
      wrap.hidden = !ready;
      if (!ready) { loaded = false; return; }
      uploadBtn.setAttribute('data-literal', '');
      uploadBtn.textContent = tr('Upload from {me}…', { me: UI.fill('{me}') });
      if (!loaded && !page.hidden) { loaded = true; open(cwd); }
    };
  },
});

})();
