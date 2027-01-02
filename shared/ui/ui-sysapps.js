// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Manage Apps (Mac, PC and Linux windows): the apps the connected Android phone came with, with their icons and names, in one
// popup: Back Up (a copy of the app in Documents › TwinDesk › App backups), Remove and Restore. One warning, before the first
// removal. The phone is asked through api.sysApps (native/engine/appsysapps.h; in Electron shared/sysapps.js, which has no
// names, icons or copies: those parts stay away there).
//   UI.sysApps.open()
'use strict';

(() => {
  const { el } = UI;
  const t = (text, vars) => (window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)));
  const call = (o) => UI.api.sysApps(o).then((r) => r || { ok: false }, (e) => ({ ok: false, error: String((e && e.message) || e) }));
  let on = null;
  // com.sec.android.app.sbrowser → Sbrowser, until the phone said its name.
  const guess = (pkg) => { const w = pkg.split('.').pop().replace(/[_-]+/g, ' '); return w ? w[0].toUpperCase() + w.slice(1) : pkg; };

  function open() {
    if (on || !UI.api.sysApps) return;
    const more = !!(UI.state && UI.state.appTools);
    const of = ((UI.state.phone || {}).connected || {}).name || t('the phone');
    let apps = null, names = {}, backups = {}, view = 'all', busy = '', ask = null, agreed = false, keep = more;
    const tell = el('div', { class: 'hint sa-say', attrs: { role: 'status', 'data-literal': '' } });
    const say = (x, bad = false) => { tell.textContent = x; tell.classList.toggle('bad', bad); };
    const find = el('input', { type: 'search', class: 'sa-find', placeholder: t('Search apps'), spellcheck: false, autocomplete: 'off', attrs: { 'aria-label': t('Search apps') } });
    find.oninput = () => paint();
    const seg = UI.segmented([{ value: 'all', label: t('All') }, { value: 'on', label: t('Installed') }, { value: 'gone', label: t('Removed') }], (v) => { view = v; seg.set(v); paint(); });
    seg.set('all');
    const list = el('div', { class: 'sa-list', attrs: { tabindex: '-1' } });
    const bar = el('div', { class: 'sa-bar' }, [find, seg.el]);
    const main = el('div', { class: 'sa-main' }, [bar, list]);
    const count = el('p', { class: 'dr-verdict', attrs: { 'data-literal': '' } });
    const close = UI.button(t('Close'), () => shut());
    const folder = UI.button(t('Open Backups'), async () => { const r = await call({ a: 'folder' }); if (!r.ok) say(t(r.error || ''), true); });
    folder.hidden = !more;

    // The one warning, before the first app goes.
    const keepBox = el('input', { type: 'checkbox', checked: keep });
    keepBox.onchange = () => { keep = keepBox.checked; };
    const go = UI.button(t('Remove'), () => { agreed = true; const a = ask; ask = null; paint(); remove(a); }, 'danger');
    const no = UI.button(t('Cancel'), () => { ask = null; paint(); });
    const warnTitle = el('b', { attrs: { 'data-literal': '' } });
    const warn = el('div', { class: 'sa-warn', hidden: true, attrs: { role: 'alertdialog' } }, [
      warnTitle,
      el('p', { text: t('Removing an app the phone relies on can break features such as calls, the camera or updates. Remove only what you know. Its data stays, and Restore brings it back.') }),
      ...(more ? [el('label', { class: 'sa-keep' }, [keepBox, el('span', { text: t('Back up each app before removing it') })])] : []),
      el('div', { class: 'sa-warn-acts' }, [no, go]),
    ]);

    const dlg = el('dialog', { class: 'sf-dialog dr-dialog im-dialog sa-dialog' }, [el('div', { class: 'sf-sheet dr-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Manage Apps') } }, [
      el('div', { class: 'dr-head' }, [el('h2', { text: t('Manage Apps') }), count]), warn, main, tell,
      el('div', { class: 'sf-foot' }, [close, el('span', { class: 'sf-grow' }), folder]),
    ])]);

    const nameOf = (a) => (names[a.pkg] && names[a.pkg].name) || guess(a.pkg);
    const row = (a) => {
      const gone = a.state === 'removed', kept = !!backups[a.pkg], mine = busy === a.pkg;
      const icon = names[a.pkg] && names[a.pkg].icon;
      const b = (label, fn, cls = '') => { const x = UI.button(label, fn, `small ${cls}`.trim()); x.disabled = !!busy; x.setAttribute('aria-label', `${label}, ${nameOf(a)}`); return x; };
      const r = UI.row(nameOf(a), a.pkg, [
        kept ? el('span', { class: 'pill good', text: t('Backed up') }) : null,
        gone ? el('span', { class: 'pill muted', text: t('Removed') }) : a.state === 'off' ? el('span', { class: 'pill muted', text: t('Turned off') }) : a.keep ? el('span', { class: 'pill muted', text: t('Needed by the phone') }) : null,
        mine ? el('span', { class: 'ws-wait sa-wait' }) : null,
        more && !gone && !kept && !mine ? b(t('Back Up'), () => backup(a)) : null,
        mine || (a.keep && !gone) ? null : gone ? b(t('Restore'), () => act(a, 'restore'), 'primary') : b(t('Remove'), () => { if (agreed) return remove(a); ask = a; paint(); return no.focus(); }, 'danger'),
      ].filter(Boolean), { literal: true });
      r.prepend(icon ? UI.appIcon(icon) : el('span', { class: 'sa-blank', text: nameOf(a)[0] || '?', attrs: { 'aria-hidden': 'true' } }));
      return r;
    };
    function paint() {
      warn.hidden = !ask;
      main.hidden = !!ask;
      if (ask) { warnTitle.textContent = t('Remove {app}?', { app: nameOf(ask) }); return; }
      if (!apps) return;
      const q = find.value.trim().toLowerCase();
      const gone = apps.filter((a) => a.state === 'removed').length;
      count.textContent = t('{phone}: {total} preinstalled apps, {removed} removed', { phone: of, total: apps.length, removed: gone });
      const shown = apps.filter((a) => (view === 'all' || (view === 'gone') === (a.state === 'removed')) && (!q || a.pkg.toLowerCase().includes(q) || nameOf(a).toLowerCase().includes(q)))
        .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      const at = list.scrollTop;
      list.replaceChildren(...(shown.length ? shown.map(row) : [el('p', { class: 'hint sa-none', text: t('Nothing found.') })]));
      list.scrollTop = at;
    }
    async function load() {
      const r = await call({ a: 'list' });
      if (!on) return;
      if (r.ok) apps = r.apps;
      else { apps = apps || []; say(t(r.error || 'The phone didn’t answer'), true); }
      paint();
    }
    async function copies() {
      const r = more ? await call({ a: 'backups' }) : { ok: false };
      if (r.ok) backups = r.backups || {};
    }
    async function backup(a, alone = true) {
      busy = a.pkg;
      say(t('Backing up {app}…', { app: nameOf(a) }));
      paint();
      const r = await call({ a: 'backup', pkg: a.pkg });
      if (r.ok) await copies();
      if (alone) busy = '';
      if (!on) return false;
      say(r.ok ? t('{app} is backed up', { app: nameOf(a) }) : t('{app}: {error}', { app: nameOf(a), error: t(r.error || 'The phone didn’t answer') }), !r.ok);
      paint();
      return r.ok;
    }
    async function act(a, what) {
      busy = a.pkg;
      say('');
      paint();
      const r = await call({ a: what, pkg: a.pkg });
      busy = '';
      if (!on) return;
      await load();
      say(r.ok ? (what === 'remove' ? t('{app} is removed', { app: nameOf(a) }) : t('{app} is back', { app: nameOf(a) })) : t('{app}: {error}', { app: nameOf(a), error: t(r.error || 'The phone didn’t answer') }), !r.ok);
    }
    // No copy, no removal: that was asked for.
    async function remove(a) {
      if (keep && more && !backups[a.pkg] && !(await backup(a, false))) { busy = ''; if (on) paint(); return; }
      if (on) await act(a, 'remove');
    }

    function shut() {
      on = null;
      try { dlg.close(); } catch (_) { /* gone */ }
      dlg.remove();
    }
    on = { close: shut };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (ask) { ask = null; paint(); } else shut(); });
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) shut(); });
    document.body.append(dlg);
    dlg.showModal();
    find.focus();
    count.textContent = t('Asking the phone…');
    (async () => {
      await copies();
      await load();
      if (!on || !more) return;
      const r = await call({ a: 'names' });
      if (on && r.ok) { names = r.names || {}; paint(); }
    })();
  }

  UI.sysApps = { open };
})();
