// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Card decks (Mac, Windows, Linux; one-to-one and Multi-device): Home with nothing connected (shared/ui-home.js)
// and each device's Home once one is (its Overview), as a deck of cards to arrange like the Deck's tiles; and
// the cards under a page of the person's own (shared/ui-arrange.js).
// Customize (the link under the cards, a right-click, or Cmd/Ctrl+E): drag a card by its blue tab, resize
// it by its edges, … for its menu; Add card brings in the page's own cards and any settings card of the
// other pages (General's, Screen sharing's…). A settings card is the card itself, not a copy: on Home while
// Home shows, back on its page after, working as there. Its … menu, Edit settings, picks which of its
// settings show on Home and in what order (on its own page they all stay, in theirs).
//   const d = UI.cardDeck({ page, body, key, own: [{ id, title, el, w, h, hidden, group, note, live, paint(s) }], sources(), auto });
//   d.render(s) on each state.
// sources(): [[pageId, its name], …], the pages whose cards can be added.
// An Overview's own sections become its cards (ids ov0, ov1… in the order it makes them), hidden with it.
'use strict';

(function () {
  const { el } = UI;
  const tr = (s, v) => I18n.t(s, v);
  const get = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* this time only */ } };
  const label = (row) => { const l = row.querySelector(':scope > .text > .label'); return l ? l.textContent.trim() : ''; };
  const pageOf = (id) => (UI.pageEl ? UI.pageEl(id) : document.getElementById('page-' + id)); // built now if it wasn't (UI.lazyView)

  // A page's cards (its top-level card-wraps with a title): { id: set:page:title, name, page, from, wrap }.
  function cardsOf(page, from) {
    const root = pageOf(page);
    if (!root) return [];
    const out = [];
    for (const wrap of root.querySelectorAll('.card-wrap')) {
      if (wrap.parentElement.closest('.card-wrap')) continue; // a card inside a card
      const t = wrap.querySelector(':scope > .card-title > span');
      const title = t && t.textContent.trim();
      if (title && !out.some((c) => c.name === title)) out.push({ id: `set:${page}:${title}`, name: title, page, from, wrap });
    }
    return out;
  }
  // The rows of a settings card that can be chosen: its own, not those of a card inside it.
  const rowsOf = (wrap) => [...wrap.querySelectorAll('.row')].filter((r) => r.closest('.card-wrap') === wrap && label(r));

  // A card is in one deck at a time: the page now shown takes it from the one left.
  const decks = new Set(); // each deck's giveAll

  UI.cardDeck = ({ page, body, key, own, sources, auto = false, row, maxH, label: editText = 'Customize' }) => {
    const setH = row ? 8 : 4; // a settings card's height to start: about 330 px
    const ROWS = key + '.rows'; // { cardId: { off: [labels], order: [labels] } }
    const rowsCfg = () => { try { return JSON.parse(get(ROWS)) || {}; } catch (_) { return {}; } };
    const sets = new Map(); // id -> settings card
    let g = null; // the grid, made once the saved settings cards are known
    const borrowed = new Map(); // wrap -> { mark, kids }

    // Borrow: a marker where it was, its children's order kept to put back; then its settings as chosen.
    function borrow(c) {
      const w = c.wrap;
      if (!borrowed.has(w)) {
        const mark = document.createComment('on Home');
        const kids = rowsOf(w).map((r) => [r.parentElement, [...r.parentElement.children]]);
        w.replaceWith(mark);
        borrowed.set(w, { mark, kids });
      }
      const cfg = rowsCfg()[c.id] || {};
      const off = cfg.off || [];
      const rows = rowsOf(w);
      for (const r of rows) r.classList.toggle('hm-row-off', off.includes(label(r)));
      const order = cfg.order || [];
      if (order.length) {
        const parent = rows[0] && rows[0].parentElement;
        const mine = rows.filter((r) => r.parentElement === parent);
        const rank = (r) => { const i = order.indexOf(label(r)); return i < 0 ? 1e6 + mine.indexOf(r) : i; };
        // Into the same places, the rest of the card (a note under them…) where it was.
        const slots = mine.map((r) => { const m = document.createComment(''); r.replaceWith(m); return m; });
        mine.slice().sort((a, b) => rank(a) - rank(b)).forEach((r, i) => slots[i].replaceWith(r));
      }
      return w;
    }
    function giveBack(w) {
      const b = borrowed.get(w);
      if (!b) return;
      for (const r of w.querySelectorAll('.hm-row-off')) r.classList.remove('hm-row-off');
      for (const [parent, kids] of b.kids) parent.append(...kids.filter((k) => k.parentElement === parent || !k.parentElement));
      if (b.mark.parentNode) b.mark.replaceWith(w);
      borrowed.delete(w);
    }
    const giveAll = () => { for (const w of [...borrowed.keys()]) giveBack(w); };
    const takeOver = () => { for (const f of decks) if (f !== giveAll) f(); };
    decks.add(giveAll);
    takeOver();

    // The settings cards known so far (those on Home read at start, all of them when Add card opens).
    function learn(list) {
      const fresh = list.filter((c) => !sets.has(c.id));
      for (const c of fresh) sets.set(c.id, { ...c, holder: el('div', { class: 'hm-set' }) });
      if (g && fresh.length) g.addCards(fresh.map((c) => ({ id: c.id, title: c.name, el: sets.get(c.id).holder, w: 6, h: setH })));
    }
    let saved = [];
    try { saved = JSON.parse(get(key)) || []; } catch (_) { saved = []; }
    const pagesUsed = [...new Set(saved.filter((x) => x && typeof x.id === 'string' && x.id.startsWith('set:')).map((x) => x.id.split(':')[1]))];
    const names = Object.fromEntries(sources());
    for (const p of pagesUsed) if (names[p]) learn(cardsOf(p, names[p]));

    const foot = el('div', { class: 'hm-foot' });
    const gear = el('span', { class: 'hm-ic' });
    gear.innerHTML = window.TwinFeatures ? TwinFeatures.ICON('settings', 14) : '';
    const editLink = el('button', { class: 'hm-edit' }, [gear, el('span', { text: tr(editText) })]);
    foot.append(editLink);
    g = UI.homeGrid({
      cards: [...own.map((c) => ({ id: c.id, title: c.title, el: c.el, w: c.w, h: c.h, hidden: c.hidden, live: c.live, note: c.note, icon: c.icon })),
        ...[...sets.values()].map((c) => ({ id: c.id, title: c.name, el: c.holder, w: 6, h: setH, hidden: true }))],
      layout: saved, quiet: true, auto, ...(row ? { row, maxH } : {}),
      save: (lay) => { put(key, JSON.stringify(lay)); fill(); },
      onEdit: (on) => { foot.hidden = on; },
      onAdd: (hidden, show) => picker(show),
      menuExtra: (id) => {
        const c = sets.get(id);
        if (!c) return [];
        return [{ label: tr('Edit settings…'), run: () => editRows(c) }, { label: tr('Open {page}', { page: tr(c.from) }), run: () => UI.go(c.page) }];
      },
    });
    body.append(g.toolbar, g.el, foot);
    editLink.onclick = () => g.edit(true);
    page.addEventListener('contextmenu', (e) => { if (!e.target.closest || e.target.closest('input, textarea, a, .hg-menu, .hm-sheet')) return; e.preventDefault(); g.edit(true); });

    // The settings cards shown come into their places; the rest go back.
    function fill() {
      if (page.hidden) return;
      takeOver();
      const shown = new Set(g.layout().filter((x) => !x.hidden).map((x) => x.id));
      for (const c of sets.values()) {
        if (shown.has(c.id)) { const w = borrow(c); if (c.holder.firstChild !== w) c.holder.replaceChildren(w); }
        else giveBack(c.wrap);
      }
      if (UI.state) render(UI.state);
    }
    new MutationObserver(() => { if (page.hidden) { giveAll(); if (g.editing()) g.edit(false); } else fill(); }).observe(page, { attributes: true, attributeFilter: ['hidden'] });

    function render(s) {
      const lay = g.layout();
      for (const c of own) {
        const x = lay.find((y) => y.id === c.id);
        if (x && !x.hidden && c.paint) { try { c.paint(s); } catch (e) { console.error('card ' + c.id, e); } }
        // A section its page hides (or leaves empty) takes its place in the grid with it.
        const f = g.frame(c.id);
        if (f) f.classList.toggle('hg-gone', !!c.el.hidden || (c.el.childElementCount ? [...c.el.children].every((k) => k.hidden) : !c.el.textContent.trim()));
      }
      for (const p of new Set([...sets.values()].filter((c) => borrowed.has(c.wrap)).map((c) => c.page))) if (UI.renderOf) UI.renderOf(p);
      // A settings card its page hides now (not for this device, or this state) leaves no gap.
      for (const c of sets.values()) { const f = g.frame(c.id); if (f) f.classList.toggle('hg-gone', borrowed.has(c.wrap) && !!c.wrap.hidden && !g.editing()); }
    }

    // A sheet: a title, a line, its body, Done.
    function sheet(title, line, content, onClose) {
      if (document.querySelector('.hm-sheet-back')) return null;
      const close = () => { back.remove(); document.removeEventListener('keydown', esc, true); if (onClose) onClose(); };
      const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
      document.addEventListener('keydown', esc, true);
      const box = el('div', { class: 'card hm-sheet', attrs: { role: 'dialog', 'aria-label': title } }, [
        el('header', { class: 'hm-sheet-head' }, [el('h3', { text: title }), line ? el('p', { text: line }) : null]),
        el('div', { class: 'hm-sheet-body' }, [content]),
        el('footer', { class: 'hm-sheet-foot' }, [el('span', { class: 'hm-grow' }), UI.button(tr('Done'), () => close(), 'small primary')]),
      ]);
      const back = el('div', { class: 'hm-sheet-back' }, [box]);
      back.onclick = (e) => { if (e.target === back) close(); };
      document.body.append(back);
      return close;
    }

    // Add card: this page's own hidden cards, then each page's settings cards, by page.
    function picker(show) {
      const all = sources();
      for (const [p, from] of all) {
        const d = UI.tabs.find((x) => x.id === p);
        if (d && d.hidden && UI.state && d.hidden(UI.state) && !UI.preview) continue; // not for this device
        learn(cardsOf(p, from));
        try { if (UI.renderOf) UI.renderOf(p); } catch (e) { console.error('render ' + p, e); } // so what its page hides for this device now isn't offered
      }
      const box = el('div', { class: 'hm-sheet-add' });
      const hiddenNow = () => new Set(g.layout().filter((x) => x.hidden).map((x) => x.id));
      const paint = () => {
        const off = hiddenNow();
        const groups = [];
        const ownGroups = [...new Set(own.map((c) => c.group || tr('This page')))];
        for (const gname of ownGroups) groups.push([gname, own.filter((c) => (c.group || tr('This page')) === gname).map((c) => [c.id, c.title])]);
        for (const [p, from] of all) groups.push([tr('{page} settings', { page: tr(from) }), [...sets.values()].filter((c) => c.page === p && !c.wrap.hidden).map((c) => [c.id, c.name])]);
        const list = groups.map(([gname, ids]) => [gname, ids.filter(([id]) => off.has(id))]).filter(([, ids]) => ids.length);
        box.replaceChildren(...(list.length ? list.map(([gname, ids]) => el('div', { class: 'hm-sheet-group' }, [el('h4', { text: gname }),
          el('div', { class: 'hm-chips' }, ids.map(([id, name]) => { const b = el('button', { class: 'hm-chip' }, [el('span', { text: '+' }), el('span', { text: name })]); b.onclick = () => { show([id]); paint(); }; return b; }))]))
          : [el('p', { class: 'hm-sheet-none', text: tr('Every card is here.') })]));
      };
      paint();
      sheet(tr('Add card'), tr('Any card of this page, and the settings of the other pages. A settings card’s … menu picks which of its settings show.'), box);
    }

    // Edit settings: which settings of the card show here, and in what order.
    function editRows(c) {
      const list = el('div', { class: 'hm-sheet-list' });
      const rows = rowsOf(c.wrap);
      const all = rowsCfg();
      const cfg = all[c.id] || {};
      const off = new Set(cfg.off || []);
      let order = (cfg.order || []).filter((l) => rows.some((r) => label(r) === l));
      for (const r of rows) if (!order.includes(label(r))) order.push(label(r));
      const save = () => { const a = rowsCfg(); a[c.id] = { off: [...off], order }; put(ROWS, JSON.stringify(a)); if (borrowed.has(c.wrap)) borrow(c); };
      const mini = (ic, name, fn, dis) => { const b = el('button', { class: 'hm-mini', attrs: { 'aria-label': name, title: name } }); b.innerHTML = window.TwinFeatures ? TwinFeatures.ICON(ic, 14) : ''; b.disabled = !!dis; b.onclick = fn; return b; };
      const paint = () => {
        list.replaceChildren(...order.map((l, i) => {
          const sw = UI.switch((v) => { if (v) off.delete(l); else off.add(l); save(); }, { label: l });
          sw.set(!off.has(l));
          return el('div', { class: 'hm-sheet-row' }, [el('span', { class: 'hm-t' }, [el('b', { text: l })]),
            mini('prev', tr('Move up'), () => { order.splice(i - 1, 0, order.splice(i, 1)[0]); save(); paint(); }, i === 0),
            mini('next', tr('Move down'), () => { order.splice(i + 1, 0, order.splice(i, 1)[0]); save(); paint(); }, i === order.length - 1),
            sw.el]);
        }));
      };
      paint();
      sheet(tr('Edit {card}', { card: c.name }), tr('The settings this card shows here, and their order. On {page} they all stay.', { page: tr(c.from) }), list);
    }

    // The default layout for now (Home: with or without paired devices). Until the person arranges the
    // deck it's what shows; after, theirs stays and this is only what Reset gives.
    const customized = () => get(key) != null;
    function useDefault(list) {
      g.setDefaults(list);
      if (!customized() && !g.editing()) { g.set(list); fill(); }
    }
    return { grid: g, render, fill, giveAll, useDefault, customized };
  };

  // Each device's Home (its Overview): its sections become its cards, with any page's settings to add.
  const SKIP = ['home', 'explore', 'overview'];
  const allPages = UI.deckPages = () => {
    const out = [];
    const seen = new Set();
    for (const d of UI.tabs) {
      const b = UI.baseOf(d);
      if (d.web || SKIP.includes(b) || d.variantOf === 'overview' || seen.has(d.id)) continue;
      seen.add(d.id);
      out.push([d.id, d.title]);
    }
    return out;
  };
  for (const def of UI.tabs) {
    if (UI.baseOf(def) !== 'overview' || def.web || def._deck) continue;
    def._deck = true;
    const make = def.build;
    def.build = (body, page) => {
      const stage = el('div');
      const render = make(stage, page) || (() => {});
      const pinned = [...stage.children].filter((k) => k.classList.contains('search-row')); // stays on top, not a card
      const kids = [...stage.children].filter((k) => !pinned.includes(k));
      if (stage.hasAttribute('data-literal')) body.setAttribute('data-literal', ''); // device names aren't translated
      const title = (k, i) => {
        const t = k.querySelector(':scope > .card-title > span, .card-title > span, h2, h3');
        return (t && t.textContent.trim()) || (k.matches('.dv-hero, :has(.dv-hero)') ? tr('This device') : tr('Card {n}', { n: i + 1 }));
      };
      const kind = (def.for || ['computer'])[0];
      const own = kids.map((k, i) => ({ id: 'ov' + i, title: title(k, i), el: k, w: 12, h: 3, group: tr('This device') }));
      own.unshift(...(UI.liveCards ? UI.liveCards(kind) : [])); // a call, the webcam, transfers…: first, while they have something
      const deck = UI.cardDeck({ page, body, key: 'td.deck.' + def.id, own, sources: allPages, auto: true });
      body.prepend(...pinned);
      return (s) => { render(s); deck.render(s); };
    };
  }
})();
