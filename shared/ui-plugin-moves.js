// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin turned on or off (the Plugins page, its page's switch, another device): the sidebar shows where it
// happened, the same way for every plugin (CLAUDE.md, Plugins: the sidebar animation):
//   on   its tab slides in and glows in the accent colour. A tab that was there already does the same; one
//        that isn't in the sidebar (Photos while a computer is picked, the Deck without tiles): a copy of it
//        slides in where it would be, glows, and fades away.
//   off  its tab turns red with a line through it. A tab that goes, or isn't in the sidebar: a copy where it
//        is (or would be) folds away. A tab that stays (the Deck for OBS Studio): the tab itself, no copy.
// A tab another plugin made, while that one is off, isn't there for it (Call sound and Calls' tab). In one go (both
// changing together), a tab lights up once and one note names them all. A tab has one copy at most: turned on and off
// quickly, the newer replaces the older. Turned on: shown at the state
// after (or 300 ms later), once the plugin has said its state, which some tabs need to show (Calls). The sidebar scrolls to
// the first. Its tabs: TdPlugin(id).places([...]) (shared/plugin-ui.js), its manifest's places (plugins without
// a window script: the Deck's), and its own page ('plugin-<id>', shared/ui-plugins.js). A tab not in the sidebar
// also gets a note naming it; none of its tabs in the window at all: Plugins glows, with the note. With less
// motion asked for: the glow and the red, no sliding or folding.
// Every window (Mac, PC and Linux, both modes): it reads the sidebar's buttons (.nav-item, aria-controls
// "page-<id>"), whoever drew them, on the frame after the state that changed it.
'use strict';

(function () {
  const api = window.macshare;
  if (!api || !api.onState) return;
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
  let was = null; // plugin id → running, at the last state
  let info = new Map(); // plugin id → {name, places} (its manifest's)
  let seen = new Map(); // page id → in the sidebar, at the last frame
  const items = () => [...document.querySelectorAll('.nav-item[aria-controls^="page-"]')];
  const pageOf = (b) => b.getAttribute('aria-controls').slice(5);
  const button = (id) => items().find((b) => pageOf(b) === id) || null;
  const shown = (b) => !!b && !b.closest('[hidden]') && b.getClientRects().length > 0;
  const look = () => { seen = new Map(items().map((b) => [pageOf(b), shown(b)])); };
  const places = (id) => [...new Set([...((window.TdPlugin && window.TdPlugin.places && window.TdPlugin.places[id]) || []), ...((info.get(id) || {}).places || []), 'plugin-' + id])];
  const label = (b) => { const l = b && b.querySelector && b.querySelector('.label'); return String(((l || b) && (l || b).textContent) || '').replace(/\s+/g, ' ').trim(); }; // its name, not its New pill

  const LOOKS = ['td-move-in', 'td-move-strike'];
  const play = (el, cls) => {
    el.classList.remove(...LOOKS);
    void el.offsetWidth; // the same one again: from the start
    el.classList.add(cls);
    const mine = {};
    el.tdMove = mine; // a newer look on it isn't cut short when this one's time is up
    setTimeout(() => { if (el.tdMove === mine) el.classList.remove(cls); }, 2400);
  };
  // A copy of a tab, before `at` (the tab, or its outermost hidden group): one per page, the newer replacing
  // the older; gone when its animation ends.
  const copies = new Map(); // page id → its copy now
  const copy = (page, li, at, cls) => {
    const old = copies.get(page);
    if (old) old.remove();
    const g = li.cloneNode(true);
    g.hidden = false;
    g.classList.remove(...LOOKS);
    g.classList.add(...cls);
    g.setAttribute('aria-hidden', 'true');
    for (const x of [g, ...g.querySelectorAll('*')]) { x.removeAttribute('id'); x.removeAttribute('aria-controls'); x.removeAttribute('role'); x.tabIndex = -1; }
    at.before(g);
    copies.set(page, g);
    const done = () => { g.remove(); if (copies.get(page) === g) copies.delete(page); };
    g.addEventListener('animationend', (e) => { if (/^td-move-(fold|peek)$/.test(e.animationName)) done(); }); // not its glow's end
    setTimeout(done, 3200);
    if (g.getClientRects && !g.getClientRects().length) { done(); return null; } // hidden by a style too: none
    return g;
  };
  const dropCopy = (page) => { const g = copies.get(page); if (g) { g.remove(); copies.delete(page); } };
  // Where a tab not in the sidebar would be: before its outermost hidden group.
  const hiddenTop = (b) => {
    let top = b.closest('[hidden]');
    for (let up = top && top.parentElement; up && up.closest && up.closest('[hidden]'); up = top.parentElement) top = up.closest('[hidden]');
    return top && top.before ? top : null;
  };

  // Nothing of it in the sidebar now: a note by the sidebar, for a few seconds.
  let noteEl = null;
  const note = (text, on) => {
    if (!document.body) return;
    if (noteEl) noteEl.remove();
    const n = document.createElement('div');
    n.className = 'td-move-note ' + (on ? 'td-move-note-on' : 'td-move-note-off');
    n.setAttribute('role', 'status');
    n.textContent = text;
    document.body.append(n);
    noteEl = n;
    setTimeout(() => { if (noteEl === n) noteEl = null; n.remove(); }, 5000);
  };

  // Whose tab a page is: the plugin whose window script made it (TdPlugin.owners) or its own page ('plugin-<id>');
  // none: the app's (Camera, Audio).
  const ownerOf = (page) => (window.TdPlugin && window.TdPlugin.owners && window.TdPlugin.owners[page]) || (page.startsWith('plugin-') ? page.slice(7) : '');

  function moved(changes) {
    let first = null;
    const lit = new Set(); // pages lit in this go: one look each (Calls and Call sound changing together)
    const notes = []; // {name, pages, on}: one note for this go
    const bare = []; // turned on or off with nothing of theirs lit: Plugins lights up for them (once)
    for (const { id, on } of changes) {
      let here = false; // a tab of it in the sidebar lit up
      let any = false; // or a copy of one
      const elsewhere = []; // its tabs not in the sidebar now: their names
      for (const page of places(id)) {
        const b = button(page);
        if (!b || !b.parentElement) continue;
        const li = b.parentElement;
        const before = !!seen.get(page);
        const after = shown(b);
        const owner = ownerOf(page);
        // Another plugin's tab while that one is off (Calls' tab for Call sound): not there for this one at all.
        if (!after && owner && owner !== id && was && was.has(owner) && !was.get(owner)) continue;
        if (lit.has(page)) { any = true; if (before || after) here = true; else if (label(b)) elsewhere.push(label(b)); continue; }
        let el = null;
        if (on && after) { dropCopy(page); play(li, 'td-move-in'); el = li; } // brought, or added to
        else if (!on && after) { dropCopy(page); play(li, 'td-move-strike'); el = li; } // taken from: it stays
        else if (!on && before) el = copy(page, li, li, ['td-move-out']); // taken away
        else {
          // Not in the sidebar (a phone's tab while a computer is picked): a copy where it would be. Off, a tab that
          // stays (it's another's, or the app's) shows struck and fades; only its own tab folds away.
          const top = hiddenTop(b);
          const goes = owner === id;
          if (top) el = copy(page, li, top, on ? ['td-move-peek'] : goes ? ['td-move-out'] : ['td-move-peek', 'td-move-strike']);
          if (label(b)) elsewhere.push(label(b));
        }
        if (!el) continue;
        lit.add(page);
        any = true;
        if (before || after) here = true;
        if (!first) first = el;
      }
      if (here) continue;
      if (!any) bare.push(on);
      notes.push({ name: (info.get(id) || {}).name || id, pages: [...new Set(elsewhere)].join(', '), on });
    }
    // Nothing of theirs lit at all, and nothing else in this go: Plugins (where they're switched) lights up, once.
    const pb = button('plugins');
    if (bare.length && !lit.size && pb && pb.parentElement && shown(pb)) { play(pb.parentElement, bare[0] ? 'td-move-in' : 'td-move-strike'); if (!first) first = pb.parentElement; }
    // One note: on, then off; each group with where it is, those with nowhere apart ("Calls turned off: Calls ·
    // Call sound turned off", never as if Call sound were on Calls).
    const parts = [];
    for (const on of [true, false]) {
      const groups = new Map(); // pages → names
      for (const x of notes.filter((n) => n.on === on)) { if (!groups.has(x.pages)) groups.set(x.pages, []); groups.get(x.pages).push(x.name); }
      for (const [pages, names] of [...groups].sort((x, y) => (x[0] ? 0 : 1) - (y[0] ? 0 : 1))) { // those with a place first
        const name = names.join(', ');
        parts.push(pages ? tr(on ? '{name} turned on: {pages}' : '{name} turned off: {pages}', { name, pages }) : tr(on ? '{name} turned on' : '{name} turned off', { name }));
      }
    }
    if (parts.length) note(parts.join(' · '), notes.some((x) => x.on));
    if (first && first.scrollIntoView) first.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  // Turned on: a plugin's tabs may show only once it has said its state (Calls, Messages: after the app served
  // them), which comes in the next state. So one turned on is shown at that next state, or after WAIT_ON_MS.
  const WAIT_ON_MS = 300;
  let waiting = []; // {id, on: true}, turned on at the last state
  let waitTimer = null;
  const later = () => { waitTimer = null; requestAnimationFrame(() => { const r = waiting.splice(0); if (r.length) moved(r); look(); }); };

  api.onState((s) => {
    const list = (s && s.plugins && s.plugins.list) || [];
    const now = new Map(list.map((p) => [p.id, !!p.running]));
    info = new Map(list.map((p) => [p.id, { name: p.name, places: Array.isArray(p.places) ? p.places : [] }]));
    const changes = was ? [...now].filter(([id, on]) => was.has(id) && was.get(id) !== on).map(([id, on]) => ({ id, on })) : [];
    was = now;
    // Turned on at the last state: shown now. Off again meanwhile: only its off.
    const offs = new Set(changes.filter((c) => !c.on).map((c) => c.id));
    const ready = waiting.splice(0).filter((c) => !offs.has(c.id));
    if (waitTimer) { clearTimeout(waitTimer); waitTimer = null; }
    const ons = changes.filter((c) => c.on);
    if (ons.length) { waiting = ons; waitTimer = setTimeout(later, WAIT_ON_MS); }
    // After the window has drawn this state (its own listener, before or after this one).
    requestAnimationFrame(() => {
      const go = [...ready, ...changes.filter((c) => !c.on)];
      if (go.length) moved(go);
      look();
    });
  });
  window.addEventListener('load', () => requestAnimationFrame(look));
})();
