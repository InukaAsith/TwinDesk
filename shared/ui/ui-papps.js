// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Phone apps page (shared/ui/ui-mirror.js) has next to its grid: the work profile's and cloned apps,
// an app's menu (right-click, a long press, the Menu key), Manage…, and the lists of apps that are turned
// off and that came with the phone. The phone is asked by shared/phoneapps.js, only while the page is
// open and wireless debugging is ready. docs/phone-apps.md
//   const more = UI.phoneAppsMore({ redraw })
//   more.apps(base) → the grid's apps, user 0's and the others';  more.tile(button, app);  more.update(state)
//   more.bar, more.note, more.list, more.card: its parts of the page;  more.view: 'apps' | 'off' | 'system'
'use strict';

UI.phoneAppsMore = ({ redraw }) => {
  const { el, api } = UI;
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const mac = /Mac/.test(navigator.platform);
  const ask = (o) => api.phoneApps({ dev, ...o }).then((r) => r || { ok: false, error: '' }, (e) => ({ ok: false, error: String((e && e.message) || e) }));
  const BADGE = { work: t('Work'), clone: t('Clone'), secure: t('Secure Folder'), private: t('Private space') };
  const PROFILE = { work: t('Work profile'), clone: t('Cloned apps'), secure: t('Secure Folder'), private: t('Private space') };
  const STATE = { on: t('On'), off: t('Turned off'), removed: t('Removed') };

  let dev; // the phone shown
  let ready = false;
  let users = [];
  let extra = []; // the other users' apps
  let asked = false; // once for each connection, and on Check again: never by a timer
  let stamp = 0; // what the grid is drawn from changed
  let all = null; // the turned-off and preinstalled ones
  let term = '';

  // ---- the parts of the page ----
  const seg = UI.segmented([{ value: 'apps', icon: 'apps', label: t('Apps') }, { value: 'off', icon: 'off', label: t('Turned off') }, { value: 'system', icon: 'system', label: t('System') }], (v) => {
    const was = me.view;
    me.view = v;
    seg.set(v);
    if (v !== 'apps' && (!all || was === v)) loadAll(); // pressed again: asked again
    else if (v === 'apps' && was === v && ready) loadUsers(true);
    else paintAll();
    redraw();
  });
  seg.set('apps');
  const noteText = el('span');
  const again = UI.button(t('Check again'), async () => { again.disabled = true; await loadUsers(true); again.disabled = false; }, 'small');
  const note = UI.note('info', '', { literal: true });
  note.append(noteText, ' ', again);
  const rows = el('div', { class: 'papps-list' });
  const listNote = el('div', { class: 'hint papps-listnote', attrs: { 'data-literal': '' } });
  const list = el('div', { class: 'card papps-states', hidden: true }, [listNote, rows]);
  const manageSw = UI.switch((v) => setManage(v), { label: t('Manage this phone’s apps') });
  const card = UI.card('', [UI.row(t('Manage this phone’s apps'), t('Force stop, clear, turn off or uninstall the phone’s apps from here. Off until you turn it on, for each phone.'), [manageSw])]);

  async function setManage(on) {
    const r = await ask({ a: 'manage', on });
    if (!r.ok) manageSw.set(!on);
    return r.ok;
  }

  // ---- the work profile's and cloned apps ----
  async function loadUsers(fresh = false) {
    asked = true;
    const of = dev;
    const r = await ask({ a: 'users', fresh });
    if (of !== dev) return;
    if (r.ok && !r.users.length && !users.length) return; // one user, as most phones: nothing to draw again
    users = r.ok ? r.users : [];
    extra = r.ok ? r.apps : [];
    noteText.textContent = users.filter((u) => u.state).map((u) => (u.state === 'refused'
      ? t('{profile}: the phone doesn’t let a computer open its apps.', { profile: PROFILE[u.kind] })
      : t('{profile}: paused or locked. Turn it on and unlock it on the phone to see its apps.', { profile: PROFILE[u.kind] }))).join('\n');
    again.hidden = !users.some((u) => u.state && u.state !== 'refused');
    stamp++;
    redraw();
  }

  // ---- turned off, and what came with the phone ----
  async function loadAll() {
    if (!ready) return;
    listNote.textContent = all ? '' : t('Asking the phone…');
    const of = dev;
    const r = await ask({ a: 'list' });
    if (of !== dev) return;
    all = r.ok ? r.apps : [];
    listNote.textContent = r.ok ? '' : t(r.error || 'The phone didn’t answer');
    paintAll();
  }
  const known = (pkg) => ((UI.phoneAssets && UI.phoneAssets.apps) || []).find((a) => a.id === pkg);
  function paintAll() {
    if (!all || me.view === 'apps') return;
    const shown = all.map((a) => { const k = known(a.pkg); return { ...a, id: a.pkg, name: k ? k.name : a.pkg, icon: k ? k.icon : '' }; })
      .filter((a) => (me.view === 'off' ? a.state !== 'on' : a.system) && (!term || a.name.toLowerCase().includes(term) || a.pkg.toLowerCase().includes(term)))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (ready && !listNote.textContent) listNote.textContent = shown.length ? '' : t(me.view === 'off' ? 'No app is turned off.' : 'Nothing found.');
    else if (shown.length) listNote.textContent = '';
    rows.replaceChildren(...shown.slice(0, 400).map((a) => {
      const r = UI.row(a.name, a.name === a.pkg ? '' : a.pkg, [
        el('span', { class: 'pill ' + (a.state === 'on' ? 'good' : 'muted'), text: STATE[a.state] }),
        UI.button(t('Manage…'), () => manage(a), 'small'),
      ], { literal: true });
      if (a.icon) r.prepend(UI.appIcon(a.icon));
      r.app = a;
      return r;
    }));
  }

  // ---- an app's menu ----
  // A path drawn as the app's other icons are.
  const glyph = (d) => { const s = UI.icon('about'); s.querySelector('path').setAttribute('d', d); return s; };
  const STOP = 'M6.5 3h7L17 6.5v7L13.5 17h-7L3 13.5v-7z M7.5 7.5l5 5 M12.5 7.5l-5 5';
  const canOpen = (a) => !a.state || a.state === 'on';
  function menu(at, a) {
    const title = titled(a);
    const pin = !!api.phoneAppMenu && !!known(String(a.id).split('@')[0]) && canOpen(a); // Linux has no pins
    UI.popMenu(at, [
      ...(canOpen(a) ? [{ label: t('Open'), icon: 'apps', run: () => api.phoneOpenApp({ id: a.id, name: title }) }] : []),
      { label: t('App info on the phone'), icon: 'about', run: async () => { const r = await ask({ a: 'appInfo', id: a.id }); if (!r.ok) manage(a, r.error); } },
      ...(pin ? [{ label: t(mac ? 'Add to Dock' : 'Pin to Start'), icon: 'pin', run: () => ask({ a: 'pin', id: a.id, name: title }) }] : []),
      '-',
      { label: t('Manage…'), icon: 'general', run: () => manage(a) },
      { label: t('Force stop'), icon: glyph(STOP), run: async () => { const r = await ask({ a: 'stop', id: a.id }); if (!r.ok) manage(a, r.needsSwitch ? '' : r.error); } },
    ]);
  }

  // Right-click, a long press and the Menu key (or Shift+F10) on any of host's items (each with its
  // app as .app): one set of listeners for them all.
  function menus(host, items) {
    const b = host;
    const of = (e) => { const x = e.target.closest && e.target.closest(items); return x && ready ? x : null; };
    const open = (at, x) => menu(at, x.app);
    let timer = null, held = false, byKey = 0, from = null;
    const stop = () => { clearTimeout(timer); timer = null; };
    b.addEventListener('contextmenu', (e) => {
      const x = of(e);
      if (!x) return;
      e.preventDefault();
      stop();
      if (Date.now() - byKey < 600 || held) return; // the key opened it already, or the press did
      open({ x: e.clientX, y: e.clientY }, x);
    });
    b.addEventListener('pointerdown', (e) => {
      held = false;
      stop();
      const x = of(e);
      if (e.button !== 0 || !x) return;
      from = e;
      timer = setTimeout(() => { held = true; open({ x: from.clientX, y: from.clientY }, x); }, 600);
    });
    b.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) > 8) stop(); });
    for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, stop);
    b.addEventListener('click', (e) => { if (held) { held = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    b.addEventListener('keydown', (e) => {
      const x = of(e);
      if (!x || (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey))) return;
      e.preventDefault();
      e.stopPropagation();
      byKey = Date.now();
      const r = x.getBoundingClientRect();
      open({ x: r.left + Math.min(24, r.width / 2), y: r.top + Math.min(40, r.height / 2) }, x);
    });
  }

  const titled = (a) => (a.kind ? `${a.name} (${BADGE[a.kind]})` : a.name);

  // ---- Manage… ----
  let shut = null;
  function manage(a, error = '') {
    if (shut) shut();
    const back = document.activeElement;
    const badge = a.kind ? el('span', { class: 'app-badge inline', text: BADGE[a.kind] }) : null;
    const facts = el('div', { class: 'papps-facts' });
    const say = el('div', { class: 'hint papps-say', attrs: { role: 'status', 'data-literal': '' } });
    const body = el('div', { class: 'papps-body' });
    const close = () => { document.removeEventListener('keydown', onKey, true); over.remove(); shut = null; if (back && back.isConnected) back.focus(); };
    const closeBtn = UI.button(t('Close'), close, 'small');
    const pop = el('div', { class: 'arrange-pop papps-pop', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': titled(a) } }, [
      el('div', { class: 'papps-head' }, [UI.appIcon(a.icon), el('div', {}, [
        el('h2', { attrs: { 'data-literal': '' } }, [el('span', { text: a.name }), badge]),
        el('div', { class: 'hint', text: String(a.id).split('@')[0], attrs: { 'data-literal': '' } }),
      ])]),
      facts, say, body, el('div', { class: 'arrange-actions' }, [el('span', { class: 'arrange-space' }), closeBtn]),
    ]);
    const over = el('div', { class: 'arrange-overlay' }, [pop]);
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return close(); }
      if (e.key !== 'Tab') return; // stays in the popup
      const f = [...pop.querySelectorAll('button, input')].filter((x) => !x.disabled && x.offsetParent);
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      if (f.length) f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
    over.addEventListener('mousedown', (e) => { if (e.target === over) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.append(over);
    shut = close;
    closeBtn.focus();
    const here = () => over.isConnected;
    const tell = (text, bad = false) => { say.textContent = text; say.classList.toggle('bad', bad); };

    // What an app loses is said here, and asked again.
    const WORDS = {
      clear: [t('Clear storage'), t('Everything {app} keeps on the phone is deleted: its accounts, settings, messages and files. It can’t be undone.', { app: a.name })],
      off: [t('Turn off'), t('{app} stops, and can’t be opened or send notifications until it’s turned on again. Its data stays.', { app: a.name })],
      uninstall: [t('Uninstall'), t('{app} goes from the phone. Without its data it starts from nothing when it’s installed again, and what’s only on the phone is lost.', { app: a.name })],
      remove: [t('Remove'), t('{app} came with the phone. It goes from it until you press Restore. Its data stays, and a factory reset brings it back.', { app: a.name })],
    };
    const DONE = { stop: t('Stopped'), clear: t('Its storage is cleared'), off: t('Turned off'), on: t('Turned on'), uninstall: t('Uninstalled'), remove: t('Removed'), restore: t('Restored') };

    async function run(act, more = {}) {
      for (const b of body.querySelectorAll('button, input')) b.disabled = true;
      tell(t('Asking the phone…'));
      const r = await ask({ a: act, id: a.id, ...more });
      if (!here()) return;
      if (r.ok) { tell(DONE[act]); if (all) loadAll(); if (a.kind) loadUsers(true); } else tell(t(r.error || 'The phone didn’t answer'), true);
      await load(true);
    }
    function sure(act) {
      const [label, lost] = WORDS[act];
      const keep = act === 'uninstall' ? el('input', { type: 'checkbox' }) : null;
      const no = UI.button(t('Cancel'), () => load(true), 'small');
      tell('');
      body.replaceChildren(
        el('p', { text: lost, attrs: { 'data-literal': '' } }),
        ...(keep ? [el('label', { class: 'papps-keep' }, [keep, el('span', { text: t('Keep its data') })])] : []),
        el('div', { class: 'papps-acts' }, [no, UI.button(label, () => run(act, { sure: true, ...(keep ? { keepData: keep.checked } : {}) }), 'small danger')]),
      );
      no.focus();
    }

    async function load(keepSaid = false) {
      const i = await ask({ a: 'info', id: a.id });
      if (!here()) return;
      if (!i.ok) {
        facts.replaceChildren();
        body.replaceChildren();
        if (!keepSaid) tell(t(i.error || 'The phone didn’t answer'), true);
        return;
      }
      const mb = (n) => UI.bytes(n);
      const line = (k, v) => (v ? [el('span', { class: 'hint', text: k }), el('span', { text: v, attrs: { 'data-literal': '' } })] : []);
      facts.replaceChildren(
        ...line(t('Version'), i.version),
        ...line(t('Size'), i.size ? t('{app} and {data} of data', { app: mb(i.size.app), data: mb(i.size.data) }) : ''),
        ...line(t('State'), STATE[i.state] + (i.state === 'on' && i.stopped ? `, ${t('stopped')}` : '')),
      );
      if (i.keep) {
        body.replaceChildren(el('p', { class: 'hint', text: t(i.keep === 'needed' ? 'The phone needs this app, so it can’t be changed from here.' : 'The phone didn’t say which apps it needs, so none can be changed from here.') }));
        return;
      }
      if (!i.manage) {
        const on = UI.button(t('Turn on'), async () => { on.disabled = true; if (await setManage(true)) { tell(''); load(true); } else on.disabled = false; }, 'small primary');
        body.replaceChildren(
          el('p', { text: t('Manage this phone’s apps') + '. ' + t('Force stop, clear, turn off or uninstall the phone’s apps from here. Off until you turn it on, for each phone.') }),
          el('div', { class: 'papps-acts' }, [on]),
        );
        on.focus();
        return;
      }
      const b = (label, fn, cls = '') => UI.button(label, fn, ('small ' + cls).trim());
      const gone = i.state === 'removed';
      body.replaceChildren(el('div', { class: 'papps-acts' }, [
        !gone && i.state === 'on' ? b(t('Force stop'), () => run('stop')) : null,
        !gone ? b(t('Clear storage'), () => sure('clear')) : null,
        gone ? null : i.state === 'off' ? b(t('Turn on'), () => run('on')) : b(t('Turn off'), () => sure('off')),
        i.system ? (gone ? b(t('Restore'), () => run('restore')) : b(t('Remove'), () => sure('remove'), 'danger')) : gone ? null : b(t('Uninstall'), () => sure('uninstall'), 'danger'),
      ]));
    }
    tell(error ? t(error) : '', !!error);
    load(!!error);
  }

  menus(rows, '.row');
  const me = {
    bar: seg.el, note, list, card, view: 'apps',
    get stamp() { return `${me.view}:${stamp}`; },
    apps: (base) => (extra.length ? [...base, ...extra].sort((a, b) => a.name.localeCompare(b.name)) : base),
    title: titled,
    menus,
    tile(b, a) {
      if (a.kind) b.append(el('span', { class: 'app-badge', text: BADGE[a.kind] }));
      return b;
    },
    update(s, search) {
      const ph = s.phone || {};
      const now = ph.connected ? ph.connected.id : undefined;
      if (now !== dev) {
        dev = now;
        if (users.length) stamp++;
        users = []; extra = []; all = null; asked = false;
        rows.replaceChildren();
        noteText.textContent = '';
        if (shut) shut();
        if (me.view !== 'apps') seg.el.firstElementChild.click();
      }
      ready = !!dev && (ph.bridge || {}).state === 'ready';
      seg.el.hidden = card.hidden = !ready;
      list.hidden = me.view === 'apps';
      note.hidden = !noteText.textContent || me.view !== 'apps' || !ready;
      manageSw.set(((ph.settings || {}).manageApps || []).includes(dev));
      if (term !== search) { term = search; listNote.textContent = ''; paintAll(); }
      if (!ready) { asked = false; return; } // asked when wireless debugging is back; the main process keeps the answer
      // After the phone's own apps are on the page, which is drawn as soon as it ever was.
      if (!asked && UI.phoneAssets && (UI.phoneAssets.apps || []).length) { asked = true; setTimeout(() => (dev ? loadUsers() : (asked = false)), 300); }
    },
  };
  return me;
};
