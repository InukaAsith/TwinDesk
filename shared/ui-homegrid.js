// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Overview's cards, arranged the way the person likes (Mac, Windows, Linux): a grid of 12 columns with the
// same gap everywhere. Customize (or Cmd/Ctrl+E) shows each card's handle: drag it to move the card, drag
// its right edge to make it wider or narrower and its bottom edge to make it shorter or taller; each card's
// … menu has the same, and Hide. In Customize the arrow keys move the card that has focus, and with Shift
// they resize it. Add card brings a hidden one back; Reset, the layout each kind of device starts with.
// A narrow window shows every card at full width, in the same order.
//   const g = UI.homeGrid({ cards: [{id, title, el, w, h}], layout, save(layout) });
//   A card with live: true comes and goes by itself (hg-gone); in Customize, while gone, a line says its title and
//   note (when it shows). New ones go before a saved layout, not after.
//   Optional: menuExtra(id) -> more … menu items ({label, run, checked, keep}); onAdd(hidden ids, show(ids)) in
//   place of the Add card list; quiet: the toolbar only while customizing; onEdit(on).
//   body.append(g.toolbar, g.el); g.edit(true|false)
// layout: [{id, w (3–12), h (1–6 rows of 72 px), hidden}] in order; cards not in it follow, as they come.
'use strict';

(function () {
  const COLS = 12;
  const ROW = 72; // px a row of height
  const MIN_W = 3;
  const MAX_H = 6;
  const t = (s, v) => (window.I18n ? I18n.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)));
  const el = (tag, props = {}, kids = []) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'attrs') for (const [a, b] of Object.entries(v)) e.setAttribute(a, b); else e[k] = v;
    }
    for (const c of [].concat(kids)) if (c != null && c !== false) e.append(c);
    return e;
  };


  UI.homeGrid = ({ cards, layout = [], defaults = null, save = () => {}, menuExtra = null, onAdd = null, quiet = false, onEdit = null, auto = false, row = ROW, maxH = MAX_H }) => {
    const byId = new Map(cards.map((c) => [c.id, c]));
    let start = (defaults || cards.map((c) => ({ id: c.id, w: c.w || 6, h: c.h || 3, hidden: !!c.hidden }))).map((x) => ({ ...x }));
    const clampW = (w) => Math.max(MIN_W, Math.min(COLS, Math.round(Number(w) || 6)));
    const clampH = (h) => Math.max(1, Math.min(maxH, Math.round(Number(h) || 3)));
    // The saved layout, cleaned: unknown ids out, new cards after, as they come.
    function normal(list) {
      const seen = new Set();
      const out = [];
      for (const x of Array.isArray(list) ? list : []) {
        if (!x || !byId.has(x.id) || seen.has(x.id)) continue;
        seen.add(x.id);
        out.push({ id: x.id, w: clampW(x.w), h: clampH(x.h), hidden: !!x.hidden });
      }
      const rest = start.filter((d) => !seen.has(d.id)).map((d) => ({ ...d }));
      const first = (d) => !!byId.get(d.id).live;
      return [...rest.filter(first), ...out, ...rest.filter((d) => !first(d))];
    }
    let lay = normal(layout && layout.length ? layout : start);
    let editing = false;

    const grid = el('div', { class: 'hg', attrs: { role: 'list' } });
    if (row !== ROW) grid.style.gridAutoRows = row + 'px'; // finer rows (Home's): heights in smaller steps
    const hint = el('span', { class: 'hg-hint', text: '' });
    const addBtn = el('button', { class: 'btn small', text: t('Add card') });
    const resetBtn = el('button', { class: 'btn small', text: t('Reset') });
    const editBtn = el('button', { class: 'btn small', text: t('Customize') });
    const toolbar = el('div', { class: 'hg-bar' }, [hint, addBtn, resetBtn, editBtn]);

    // Each card's frame, made once: grip, tools, resize edges, the size it's being given.
    const frames = new Map();
    function frame(c) {
      if (frames.has(c.id)) return frames.get(c.id);
      const body = el('div', { class: 'hg-body' }, [c.el]);
      const grip = el('button', { class: 'hg-grip', text: '⠿', title: t('Drag to move'), attrs: { 'aria-label': t('Move {card}', { card: c.title }) } });
      const more = el('button', { text: '…', title: t('More'), attrs: { 'aria-label': t('{card} options', { card: c.title }) } });
      const rx = el('div', { class: 'hg-rx', title: t('Drag to make it wider or narrower') });
      const ry = el('div', { class: 'hg-ry', title: t('Drag to make it taller or shorter') });
      const size = el('div', { class: 'hg-size' });
      const when = c.live ? el('div', { class: 'hg-when' }, [c.icon || null, el('div', {}, [el('b', { text: c.title }), el('span', { text: c.note || '' })])]) : null;
      const f = el('div', { class: 'hg-card' + (c.live ? ' hg-live' : ''), attrs: { role: 'listitem', 'aria-label': c.title } }, [grip, el('div', { class: 'hg-tools' }, [more]), when, body, rx, ry, size]);
      f.dataset.id = c.id;
      more.onclick = (e) => { e.stopPropagation(); menu(c.id, more); };
      grip.addEventListener('pointerdown', (e) => drag(e, c.id, f));
      rx.addEventListener('pointerdown', (e) => resize(e, c.id, f, 'w'));
      ry.addEventListener('pointerdown', (e) => resize(e, c.id, f, 'h'));
      f.addEventListener('keydown', (e) => key(e, c.id));
      const out = { f, size };
      frames.set(c.id, out);
      return out;
    }

    function paint() {
      grid.classList.toggle('hg-edit', editing);
      grid.classList.toggle('hg-auto', auto); // each card as tall as its contents (a row as tall as its tallest)
      const shown = lay.filter((x) => !x.hidden);
      grid.replaceChildren(...shown.map((x) => {
        const { f } = frame(byId.get(x.id));
        f.style.gridColumn = `span ${x.w}`;
        f.style.gridRow = auto ? '' : `span ${x.h}`;
        f.tabIndex = editing ? 0 : -1;
        return f;
      }));
      const hidden = lay.filter((x) => x.hidden).length;
      addBtn.hidden = !editing || (!hidden && !onAdd);
      toolbar.hidden = quiet && !editing;
      addBtn.textContent = hidden ? t('Add card ({n})', { n: hidden }) : t('Add card');
      resetBtn.hidden = !editing;
      editBtn.textContent = editing ? t('Done') : t('Customize');
      editBtn.classList.toggle('primary', editing);
      hint.textContent = editing ? t('Drag the blue tab on a card to move it, its blue edges to resize it. Arrow keys move the selected card; Shift+arrows resize it.') : '';
    }
    const commit = () => { paint(); save(lay.map((x) => ({ ...x }))); };
    const at = (id) => lay.findIndex((x) => x.id === id);
    const visible = () => lay.filter((x) => !x.hidden);

    // Move a card among the visible ones by `by` places (hidden ones keep their places).
    function move(id, by) {
      const vis = visible();
      const i = vis.findIndex((x) => x.id === id);
      const j = Math.max(0, Math.min(vis.length - 1, i + by));
      if (i < 0 || i === j) return;
      const [x] = lay.splice(at(id), 1);
      const target = vis[j];
      const k = at(target.id);
      lay.splice(by > 0 ? k + 1 : k, 0, x);
      commit();
      focus(id);
    }
    function setSize(id, w, h) {
      const x = lay[at(id)];
      if (!x) return;
      const nw = w == null ? x.w : clampW(w);
      const nh = h == null ? x.h : clampH(h);
      if (nw === x.w && nh === x.h) return;
      x.w = nw; x.h = nh;
      commit();
    }
    const focus = (id) => { const fr = frames.get(id); if (fr && editing) fr.f.focus(); };

    function key(e, id) {
      if (!editing) return;
      const x = lay[at(id)];
      const k = e.key;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) return;
      e.preventDefault();
      if (e.shiftKey && auto && (k === 'ArrowUp' || k === 'ArrowDown')) return;
      if (e.shiftKey) {
        if (k === 'ArrowLeft') setSize(id, x.w - 1, null);
        else if (k === 'ArrowRight') setSize(id, x.w + 1, null);
        else if (k === 'ArrowUp') setSize(id, null, x.h - 1);
        else setSize(id, null, x.h + 1);
        focus(id);
      } else move(id, k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 1);
    }

    // Drag by the grip: the card goes where the pointer is over another card (before it on its left
    // or top half, after it on the other), live, so the rest make room as it moves.
    function drag(e, id, f) {
      if (!editing) return;
      e.preventDefault();
      f.classList.add('hg-dragging');
      // On the window: each step lays the grid again, which moves the card and would end a capture.
      const over = (ev) => {
        const under = document.elementsFromPoint(ev.clientX, ev.clientY).map((n) => n.closest && n.closest('.hg-card')).find((n) => n && n !== f && n.parentNode === grid);
        if (!under) return;
        const r = under.getBoundingClientRect();
        const after = r.width > r.height * 1.6 ? ev.clientX > r.left + r.width / 2 : ev.clientY > r.top + r.height / 2;
        const from = at(id);
        const [x] = lay.splice(from, 1);
        const to = at(under.dataset.id);
        lay.splice(after ? to + 1 : to, 0, x);
        paint();
      };
      const up = () => {
        f.classList.remove('hg-dragging');
        window.removeEventListener('pointermove', over);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        commit();
      };
      window.addEventListener('pointermove', over);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    }

    // Drag an edge: the width in columns (or the height in rows), shown on the card as it changes.
    function resize(e, id, f, dir) {
      if (!editing) return;
      e.preventDefault();
      const gap = parseFloat(getComputedStyle(grid).columnGap) || 14;
      const col = (grid.clientWidth + gap) / COLS;
      const r0 = f.getBoundingClientRect();
      const { size } = frames.get(id);
      f.classList.add('hg-sizing');
      const show = () => { const x = lay[at(id)]; size.textContent = dir === 'w' ? t('{n} of 12 columns', { n: x.w }) : t('Height {n}', { n: x.h }); };
      show();
      // Follows the pointer in whole columns (or rows): the grid's steps, never in between. Saved on release.
      const mv = (ev) => {
        const x = lay[at(id)];
        if (!x) return;
        const want = dir === 'w' ? clampW((ev.clientX - r0.left + gap) / col) : clampH((ev.clientY - r0.top + gap) / (row + gap));
        if (want === (dir === 'w' ? x.w : x.h)) return;
        if (dir === 'w') x.w = want; else x.h = want;
        paint();
        show();
      };
      const up = () => {
        sizing = null;
        f.classList.remove('hg-sizing');
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        commit();
      };
      sizing = up;
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    }

    let open = null;
    let sizing = null; // the edge drag going on: ends it
    const closeMenu = () => { if (open) { open.remove(); open = null; } };
    document.addEventListener('pointerdown', (e) => { if (open && !open.contains(e.target)) closeMenu(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { if (open) closeMenu(); else if (editing) edit(false); }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e' && grid.isConnected && grid.offsetParent) { e.preventDefault(); edit(!editing); }
    });
    function popup(items, anchor) {
      closeMenu();
      const m = el('div', { class: 'hg-menu', attrs: { role: 'menu' } }, items.map((i) => {
        if (i === '-') return el('hr');
        if (i.head) return el('div', { class: 'hg-head', text: i.head });
        const b = el('button', { text: i.label, disabled: !!i.off, attrs: { role: i.checked == null ? 'menuitem' : 'menuitemcheckbox' } });
        if (i.checked != null) { b.classList.add('hg-check'); b.classList.toggle('on', !!i.checked); b.setAttribute('aria-checked', String(!!i.checked)); }
        b.onclick = () => { if (i.keep) { i.checked = !i.checked; b.classList.toggle('on', i.checked); b.setAttribute('aria-checked', String(i.checked)); i.run(i.checked); return; } closeMenu(); i.run(); };
        return b;
      }));
      document.body.append(m);
      const r = anchor.getBoundingClientRect();
      m.style.top = `${Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 8)}px`;
      m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8))}px`;
      open = m;
    }
    function menu(id, anchor) {
      const x = lay[at(id)];
      const vis = visible();
      const i = vis.findIndex((v) => v.id === id);
      popup([
        { label: t('Move earlier'), off: i === 0, run: () => move(id, -1) },
        { label: t('Move later'), off: i === vis.length - 1, run: () => move(id, 1) },
        '-',
        { label: t('Wider'), off: x.w >= COLS, run: () => setSize(id, x.w + 1, null) },
        { label: t('Narrower'), off: x.w <= MIN_W, run: () => setSize(id, x.w - 1, null) },
        { label: t('Full width'), off: x.w === COLS, run: () => setSize(id, COLS, null) },
        { label: t('Half width'), off: x.w === COLS / 2, run: () => setSize(id, COLS / 2, null) },
        ...(auto ? [] : [{ label: t('Taller'), off: x.h >= maxH, run: () => setSize(id, null, x.h + 1) },
          { label: t('Shorter'), off: x.h <= 1, run: () => setSize(id, null, x.h - 1) }]),
        '-',
        ...(menuExtra ? [].concat(menuExtra(id) || [], (menuExtra(id) || []).length ? ['-'] : []) : []),
        { label: t('Hide'), run: () => { x.hidden = true; commit(); } },
      ], anchor);
    }
    const show = (ids) => { for (const id of ids) { const x = lay[at(id)]; if (x) x.hidden = false; } commit(); };
    addBtn.onclick = () => onAdd ? onAdd(lay.filter((x) => x.hidden).map((x) => x.id), show) : popup(lay.filter((x) => x.hidden).map((x) => ({ label: byId.get(x.id).title, run: () => { x.hidden = false; commit(); focus(x.id); } })), addBtn);
    resetBtn.onclick = () => { lay = normal(start); commit(); };
    function edit(on) {
      editing = !!on;
      closeMenu();
      if (!editing) {
        // Done (or Escape) mid-drag: nothing stays selected or sizing.
        if (sizing) sizing();
        for (const fr of grid.querySelectorAll('.hg-sizing, .hg-dragging')) fr.classList.remove('hg-sizing', 'hg-dragging');
        if (grid.contains(document.activeElement)) document.activeElement.blur();
      }
      paint();
      if (onEdit) onEdit(editing);
    }
    editBtn.onclick = () => edit(!editing);

    paint();
    // More cards after it was made (settings read later): hidden until added.
    function addCards(list) {
      for (const c of list) {
        if (byId.has(c.id)) continue;
        byId.set(c.id, c);
        const d = { id: c.id, w: c.w || 6, h: c.h || 3, hidden: c.hidden !== false };
        start.push(d);
        if (at(c.id) < 0) lay.push({ ...d });
      }
      paint();
    }
    return { el: grid, toolbar, edit, show, addCards, frame: (id) => (frames.get(id) || {}).f, editing: () => editing, hide(id) { const x = lay[at(id)]; if (x) { x.hidden = true; commit(); } }, layout: () => lay.map((x) => ({ ...x })), set(list) { lay = normal(list); paint(); },
      // Another default layout (what Reset gives); kept is the caller's: a saved layout stays.
      setDefaults(list) { start = normal(list).map((x) => ({ ...x })); } };
  };
})();
