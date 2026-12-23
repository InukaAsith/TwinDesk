// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Arrange the sidebar (Mac, Windows, Linux): the pages in the order the person likes, in groups (they
// open and close, as a browser's tab groups; one page dropped on another asks for one), or on pages of the person's own (a grid or list that
// opens them, and under it cards as on Home: Customize, shared/ui-carddeck.js). Opened from General › Appearance › Sidebar order, or with a right
// click on it (a menu: Arrange sidebar, Plugins & Modules). General and About stay at the bottom.
// One arrangement per kind of device (Android, iPhone, Mac/PC, Android TV, Web: picked at the top of the
// window): the sidebar has the one for the device in session, and changes with it. Nothing connected
// (the short sidebar, no device at the top) has one too, Mac/PC's until it is made; a device that is away
// keeps its kind's. They are this window's
// own (localStorage); nothing changes on the devices. The data is shared/navlayout.js; a page that's new
// since keeps its place after the one it follows by default.
//
// The shells (mac/ui-start.js, windows/app.js, linux/app.js) build the default sidebar with the person's
// own pages last (UI.arrangeOwn), mark each button with data-base, and call UI.arrangeHold(nav).
// UI.arrangeFollow(state), on every pass over the sidebar (UI.webTiles, shared/ui-web.js), lays out the
// order for the kind in session. A group hides with its pages by CSS (ui-arrange.css).
'use strict';

(function () {
  const KEY = 'twindesk.navKinds'; // { android: items, … }; [] the default order
  const OLD = 'twindesk.navOrder'; // before there was one per kind: for each kind (not a web device's pages) until it's arranged
  const SHUT = 'twindesk.navShut'; // the groups closed in the sidebar
  const NO_PLUGINS = 'twindesk.navPlugins'; // 'off': no Plugins above General (Arrange's switch)
  const GREY = 'linear-gradient(180deg, #8e8e93, #636366)'; // a group's and an own page's tile
  const KINDS = [['android', 'Android'], ['ios', 'iPhone'], ['computer', 'Mac/PC'], ['tv', 'Android TV'], ['web', 'Web'], ['none', 'Nothing connected']];
  const L = window.NavLayout;
  const t = (s, v) => I18n.t(s, v);
  const load = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { return null; } };
  const store = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch (_) { /* this time only */ } };
  const saved = () => { const v = load(KEY); return v && typeof v === 'object' ? v : {}; };
  const hasOwn = (k) => Array.isArray(saved()[k]);
  // A kind's arrangement, or null (the default order).
  const read = (k) => { const v = L.cleanItems(hasOwn(k) ? saved()[k] : k === 'web' ? null : load(OLD)); return v.length ? v : null; };
  const CARDS = 'td.deck.'; // + an own page's id: its cards (shared/ui-carddeck.js)
  const write = (k, v) => {
    const all = { ...saved(), [k]: v || [] };
    const ids = (o) => Object.values(o).flatMap((x) => L.cleanItems(x)).filter(isBox).map((x) => x.id);
    const kept = ids(all);
    for (const id of ids(saved())) if (!kept.includes(id)) for (const end of ['', '.rows']) { try { localStorage.removeItem(CARDS + id + end); } catch (_) { /* stays */ } } // the page was removed
    store(KEY, all);
  };
  const isBox = (x) => typeof x === 'object';
  const modOf = (base) => (window.TdModules ? TdModules.ofPage(base) : null);
  const modsOff = () => (UI.state && UI.state.modules && UI.state.modules.off) || [];
  // The kind whose pages show: a web device picked, else the device in session (with nothing: the last one's, or computer).
  const pagesKind = (s) => (UI.webDev ? 'web' : s ? UI.deviceKind(s) : 'computer');
  // Nothing connected and no device kept at the top (shared/ui-focus.js): an away one keeps its own.
  const alone = (s) => !!s && !UI.webDev && !UI.preview && !UI.anyConnected(s) && !(UI.focus && UI.focus.away(s));
  // The kind whose arrangement the sidebar has: with nothing connected its own, once there is one.
  const kindOf = (s) => (alone(s) && hasOwn('none') ? 'none' : pagesKind(s));
  // A page (one version of it) that the kind has.
  const isFor = (d, k) => {
    if (k === 'web') return !!d.web || UI.WEB_KEEP.includes(d.id);
    if (k === 'none') return !d.web && UI.ALWAYS_PAGES.includes(UI.baseOf(d));
    if (d.web || (k !== 'computer' && (d.id === 'home' || d.id === 'explore'))) return false; // those two: nothing connected
    return Array.isArray(d.for) ? d.for.includes(k) : k !== 'tv' || UI.TV_PAGES.includes(d.id);
  };

  // defs in their default order, the person's own pages after them (bottom pages stay last).
  UI.arrangeOwn = (defs) => {
    const own = new Map();
    for (const [k] of KINDS) for (const x of read(k) || []) if (x.k === 'page' && !own.has(x.id)) own.set(x.id, ownPage(x, k));
    return [...defs.filter((d) => !d.bottom), ...own.values(), ...defs.filter((d) => d.bottom)];
  };

  // ---------------------------------------------------------------- a page of the person's own
  // The sidebar button of a page's version shown now, or null.
  const shownBtn = (base) => [...document.querySelectorAll(`:is(#nav, #nav-pins) .nav-item[data-base="${base}"]`)].find((b) => b.parentElement && !b.parentElement.hidden && !b.parentElement.classList.contains('mod-off'));

  function ownPage(x0, k0) {
    const cur = (s) => (read(kindOf(s)) || []).find((x) => x.id === x0.id); // as it is for the kind in session
    return {
      id: x0.id, own: true, web: k0 === 'web', title: x0.name, desc: '', icon: x0.icon, color: GREY,
      // Another kind's, or with none of its pages: it goes as they do.
      hidden: (s) => { const x = cur(s); return !x || !UI.tabs.some((d) => x.items.includes(UI.baseOf(d)) && !d.navHidden && isFor(d, kindOf(s)) && (UI.webDev || !(d.hidden && d.hidden(s)))); },
      build(body, page) {
        const { el } = UI;
        const list = el('div', { class: 'own-page' });
        const paint = (v) => { seg.set(v); list.classList.toggle('as-list', v === 'list'); };
        const seg = UI.segmented([{ value: 'grid', label: t('Grid') }, { value: 'list', label: t('List') }], (v) => {
          const k = kindOf(UI.state);
          write(k, (read(k) || []).map((y) => (y.id === x0.id ? { ...y, view: v } : y)));
          paint(v);
        });
        seg.el.classList.add('own-view');
        paint(x0.view);
        (page.querySelector('.page-head') || body).append(seg.el);
        const cards = el('div', { class: 'own-cards' });
        body.append(list, cards);
        let deck = null; // made the first time the page shows
        let key = '';
        return (s) => {
          const x = cur(s);
          if (!x) return;
          if (!deck && !page.hidden) { deck = UI.cardDeck({ page, body: cards, key: CARDS + x0.id, own: [], sources: UI.deckPages, auto: true }); deck.fill(); } else if (deck) deck.render(s);
          const btns = x.items.map(shownBtn).filter(Boolean);
          const label = (b) => (b.querySelector('.label') || b).textContent;
          const on = (b) => !!b.querySelector('.state.on');
          const now = JSON.stringify([x.view, btns.map((b) => [b.getAttribute('aria-controls'), label(b), on(b)])]);
          if (now === key) return;
          key = now;
          paint(x.view);
          list.replaceChildren(...btns.map((b) => {
            const tile = b.querySelector('.tile').cloneNode(true);
            const open = el('button', { class: 'own-item' }, [tile, el('span', { class: 'own-name', text: label(b), attrs: { 'data-literal': '' } }), on(b) ? el('span', { class: 'own-dot' }) : null]);
            open.onclick = () => b.click();
            return open;
          }));
        };
      },
    };
  }

  // ---------------------------------------------------------------- the sidebar, for the kind in session
  let nav = null;
  let pins = null; // Multi-device's: the line and what is under it, in a list of its own that stays at the window's bottom
  let base = []; // the sidebar as the shell built it: the default order
  const ownLis = new Map(); // the person's own pages' items, in the sidebar only for their kind
  let mine = []; // the gaps and groups laid out here
  let within = []; // [an own page's button, its pages' buttons]
  let nowKind = null;
  let custom = false;
  const baseId = (li) => { const b = li.querySelector('.nav-item[data-base]'); return b && !b.dataset.bottom ? b.dataset.base : ''; };
  const isGap = (li) => li.classList.contains('gap');
  const defaultLis = (k) => (k === 'web' && UI.webOrder ? UI.webOrder(base) : base);
  UI.arranged = () => custom;

  let follow = null; // the open window's: modules switched meanwhile in the Plugins window
  let lastMods = null;
  UI.arrangeFollow = (s) => {
    if (!nav) return;
    const m = s && s.modules;
    const mods = m && JSON.stringify([m.off, m.gone]);
    if (m && mods !== lastMods) {
      if (lastMods !== null) { hideOff(m.off); if (follow) follow(m); }
      lastMods = mods;
    }
    const k = kindOf(s);
    if (k !== nowKind) { nowKind = k; lay(k); }
    if (custom) queueMicrotask(tidy); // after the shell showed and hid the pages
  };

  function lay(k) {
    const known = new Set([...base, ...mine, ...ownLis.values()]);
    const extra = [...nav.children].filter((li) => !known.has(li)); // Multi-device's "With …" (shared/ui-mesh-rest.js)
    for (const li of base) li.classList.remove('in-page');
    const items = read(k);
    custom = !!items;
    within = [];
    mine = [];
    const order = items ? build(items, k) : defaultLis(k);
    if (!items) mine = order.filter((li) => !base.includes(li));
    const at = order.findIndex((li) => li.classList.contains('sep'));
    const bottom = at < 0 ? [] : order.slice(at);
    nav.replaceChildren(...order.slice(0, at < 0 ? order.length : at), ...extra, ...(pins ? [] : bottom));
    if (pins) pins.replaceChildren(...bottom);
    lit();
  }

  function build(items, k) {
    const { el } = UI;
    const out = [];
    const of = new Map(); // page id → its items (a page's versions together)
    for (const li of defaultLis(k)) { const id = baseId(li); if (id) of.set(id, [...(of.get(id) || []), li]); }
    for (const x of L.place(items, [...of.keys()])) {
      if (L.isMark(x)) { const g = el('li', { class: x === L.RULE ? 'gap rule' : 'gap', attrs: { role: 'presentation' } }); mine.push(g); out.push(g); continue; }
      if (!isBox(x)) { out.push(...of.get(x)); continue; }
      const lis = x.items.flatMap((id) => of.get(id));
      if (x.k === 'group') { if (lis.length) { const g = groupLi(x, lis); mine.push(g); out.push(g); } continue; }
      const own = ownLis.get(x.id);
      if (own) { out.push(own); within.push([own.firstElementChild, lis.map((li) => li.firstElementChild)]); }
      for (const li of lis) { li.classList.add('in-page'); out.push(li); }
    }
    return [...out, ...base.filter((li) => !isGap(li) && !baseId(li))]; // the line, General and About
  }

  function groupLi(x, lis) {
    const { el } = UI;
    const kids = el('ul', { class: 'nav-kids', id: 'nav-' + x.id }, lis);
    const tile = el('span', { class: 'tile' }, [UI.icon(x.icon)]);
    tile.style.background = GREY;
    const head = el('button', { class: 'nav-item nav-group-head', attrs: { 'aria-controls': 'nav-' + x.id } }, [
      tile, el('span', { class: 'label', text: x.name, attrs: { 'data-literal': '' } }), UI.icon('down', 'nav-chev')]);
    const li = el('li', { class: 'nav-group' }, [head, kids]);
    const shut = () => load(SHUT) || [];
    const paint = () => { const on = shut().includes(x.id); li.classList.toggle('shut', on); head.setAttribute('aria-expanded', String(!on)); };
    head.onclick = () => { const v = shut(); store(SHUT, v.includes(x.id) ? v.filter((i) => i !== x.id) : [...v, x.id]); paint(); };
    head.querySelector('.nav-chev path').setAttribute('d', 'M5.5 8l4.5 4.5L14.5 8');
    paint();
    return li;
  }

  // The gaps: none first, last or twice when the pages between them are hidden (a separator wins).
  const seenLi = (li) => !li.hidden && !li.classList.contains('in-page') && !li.classList.contains('mod-off')
    && (!li.classList.contains('nav-group') || [...li.lastElementChild.children].some(seenLi));
  function tidy() {
    let any = false;
    let gap = null;
    const show = new Set();
    for (const li of nav.children) {
      if (li.classList.contains('sep') || li.classList.contains('mesh-rest-head')) break;
      if (isGap(li)) { if (any && (!gap || li.classList.contains('rule'))) gap = li; } else if (seenLi(li)) { any = true; if (gap) show.add(gap); gap = null; }
    }
    for (const li of mine) if (isGap(li) && li.hidden === show.has(li)) li.hidden = !show.has(li);
  }

  // A page opened from one of the person's own: that one is lit in the sidebar.
  function lit() { for (const [btn, of] of within) btn.classList.toggle('within', of.some((b) => b.classList.contains('active'))); }

  // A module turned off goes from the sidebar at once (what it runs stops with the restart).
  function hideOff(off) {
    for (const li of base) { const id = baseId(li); if (id) li.classList.toggle('mod-off', off.includes(modOf(id))); }
    if (custom) tidy();
  }

  // ---------------------------------------------------------------- a small menu
  let menu = null;
  const closeMenu = () => { if (menu) { menu.remove(); menu = null; } };
  // items: [{ label, icon?, run, on? } | '-'] at a point, or under a button.
  function popMenu(at, items, cls = '') {
    closeMenu();
    const { el } = UI;
    menu = el('div', { class: 'arrange-menu ' + cls, attrs: { role: 'menu' } }, items.map((i) => {
      if (i === '-') return el('hr');
      const b = el('button', { class: i.on ? 'on' : '', attrs: { role: 'menuitem', ...(cls ? { title: i.label, 'aria-label': i.label } : {}) } }, [i.icon ? (i.icon.nodeType ? i.icon : UI.icon(i.icon)) : null, cls ? null : el('span', { text: i.label, attrs: { 'data-literal': '' } })]);
      b.onclick = () => { closeMenu(); i.run(); };
      return b;
    }));
    document.body.append(menu);
    const r = at.getBoundingClientRect ? at.getBoundingClientRect() : null;
    const x = r ? r.right - menu.offsetWidth : at.x;
    const y = r ? r.bottom + 4 : at.y;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
    const first = menu.querySelector('button');
    if (first) first.focus();
  }
  UI.popMenu = popMenu; // the Phone apps page's too (shared/ui-papps.js)
  document.addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
  window.addEventListener('blur', closeMenu);
  document.addEventListener('keydown', (e) => {
    if (!menu) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return closeMenu(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const all = [...menu.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
  }, true);

  // ---------------------------------------------------------------- the window
  // A kind's pages from the sidebar: id → { label, tile, shown } (that kind's version of each).
  function pagesOf(k) {
    const out = new Map();
    const defs = new Map(UI.tabs.map((d) => ['page-' + d.id, d]));
    const now = k === (alone(UI.state) ? 'none' : pagesKind(UI.state));
    const home = UI.tabs.some((d) => UI.baseOf(d) === 'overview' && isFor(d, k)); // the device's Home; the one with nothing connected stays before it
    for (const li of defaultLis(k)) {
      const id = baseId(li);
      const d = id && defs.get(li.firstElementChild.getAttribute('aria-controls'));
      if (!d || !isFor(d, k) || out.has(id) || (id === 'home' && home)) continue;
      out.set(id, { label: li.querySelector('.label').textContent, tile: li.querySelector('.tile'), shown: !now || !li.hidden });
    }
    return out;
  }
  // The default order of a kind, with its spaces.
  const defaultItems = (k, pages) => L.cleanItems(defaultLis(k).filter((li) => isGap(li) || pages.has(baseId(li))).map((li) => (isGap(li) ? L.SPACE : baseId(li))));

  let open = null;
  UI.arrangeOpen = () => {
    if (open || !L) return;
    const { el } = UI;
    let offAtOpen = modsOff();
    const mods = new Map(); // modules turned off or on here, for every kind
    // Uninstalled (the Plugins window, shared/plugins-app.js, installs it again): off, and in no list here.
    let wasGone = (UI.state && UI.state.modules && UI.state.modules.gone) || [];
    const gone = new Set();
    const isGone = (m) => gone.has(m) || (wasGone.includes(m) && !mods.get(m));
    const isOff = (id) => { const m = modOf(id); return !!m && (mods.has(m) ? !mods.get(m) : offAtOpen.includes(m)); };
    // One draft per kind: { pages, items, dirty, reset }; saved together by Done.
    const drafts = {};
    let kind = alone(UI.state) ? 'none' : pagesKind(UI.state);
    const draft = (k) => {
      const pages = pagesOf(k);
      const fresh = !hasOwn(k); // from the one there was for all, or for nothing connected Mac/PC's: groups and pages of its own from here on
      const was = read(k === 'none' && fresh ? 'computer' : k);
      const items = was ? L.place(was, [...pages.keys()]).filter((x) => k !== 'none' || !fresh || !isBox(x) || x.items.length).map((x) => (fresh && isBox(x) ? { ...x, id: L.newId() } : x)) : defaultItems(k, pages);
      return { pages, items, dirty: false, reset: false };
    };
    const d = () => drafts[kind] || (drafts[kind] = draft(kind));

    // A page's row: its name, tile and whether it can be turned off (a web device's pages are one module).
    const infoOf = (id) => { const p = d().pages.get(id); return p && { label: p.label, tile: p.tile.cloneNode(true), shown: p.shown, fixed: !modOf(id) || id.startsWith('wd-') }; };
    const boxesOf = () => d().items.filter((x) => typeof x === 'object');
    // Out of wherever it is.
    const without = (items, id) => items.filter((x) => x !== id && x.id !== id).map((x) => (typeof x === 'object' ? { ...x, items: x.items.filter((i) => i !== id) } : x));
    const change = (items) => { d().items = items; d().dirty = true; d().reset = false; render(); };
    const edit = (id, v) => change(d().items.map((x) => (x.id === id ? { ...x, ...v } : x)));

    // ---- turning a page off and on: its module, on this computer. It keeps its place meanwhile.
    const turn = (id, on) => { mods.set(modOf(id), on); render(); };
    const uninstall = (m) => (canGo(m) ? [{ label: t('Uninstall'), run: () => { mods.set(m, false); gone.add(m); render(); } }] : []);

    // ---- the rows
    const list = el('ul', { class: 'arrange-list', attrs: { 'aria-label': t('Sidebar order') } });
    let dragging = null;
    let into = null; // the page the dragged one is held over: dropped there, they become a group or a page
    let dropped = null;
    const aim = (li) => { if (into === li) return; if (into) into.classList.remove('arrange-into'); into = li; if (li) li.classList.add('arrange-into'); };
    const drags = (li, id) => {
      li.draggable = true;
      li.tabIndex = 0;
      li.addEventListener('dragstart', (e) => { e.stopPropagation(); dragging = li; setTimeout(() => li.classList.add('dragging'), 0); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); } catch (_) { /* fine */ } });
      li.addEventListener('dragend', (e) => { e.stopPropagation(); li.classList.remove('dragging'); dragging = null; aim(null); fromDom(); if (dropped) askJoin(dropped, id); dropped = null; });
      // Without a mouse: Alt and an arrow moves the row (in and out of groups from its menu).
      li.addEventListener('keydown', (e) => {
        if (e.target !== li || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        e.stopPropagation();
        const step = (x) => (e.key === 'ArrowUp' ? x.previousElementSibling : x.nextElementSibling);
        let to = step(li);
        while (to && to.hidden) to = step(to);
        if (!to || !to.dataset.id) return;
        if (e.key === 'ArrowUp') to.before(li); else to.after(li);
        fromDom();
        const again = [...list.querySelectorAll('.arrange-item')].find((x) => x.dataset.id === id);
        if (again) again.focus();
      });
      return li;
    };
    const grip = () => el('span', { class: 'arrange-grip', text: '\u22ee\u22ee', attrs: { 'aria-hidden': 'true' } });
    const more = (label, items) => {
      const b = el('button', { class: 'arrange-btn', text: '\u22ef', attrs: { 'aria-label': t('More options for {name}', { name: label }), 'aria-haspopup': 'menu' } });
      b.onclick = () => popMenu(b, items());
      return b;
    };
    const pageRow = (id, inside) => {
      const p = infoOf(id);
      if (!p) return null;
      const items = () => {
        const to = boxesOf().filter((x) => x.id !== inside).map((x) => ({ label: t('Move to {name}', { name: x.name }), icon: x.icon, run: () => change(without(d().items, id).map((y) => (y.id === x.id ? { ...y, items: [...y.items, id] } : y))) }));
        if (inside) to.push({ label: t('Move out'), icon: 'up', run: () => { const i = d().items.findIndex((x) => x.id === inside); const next = without(d().items, id); next.splice(i + 1, 0, id); change(next); } });
        if (p.fixed) return to;
        return [...to, ...(to.length ? ['-'] : []), { label: t('Turn off'), run: () => turn(id, false) }, ...uninstall(modOf(id))];
      };
      const li = drags(el('li', { class: 'arrange-item' + (p.shown ? '' : ' muted'), attrs: { 'data-id': id } }, [
        grip(), p.tile, el('span', { class: 'arrange-label', text: p.label, attrs: { 'data-literal': '' } }),
        items().length ? more(p.label, items) : null,
      ]), id);
      li.hidden = !p.fixed && isOff(id); // under Turned off instead
      return li;
    };
    const markRow = (id) => {
      const rule = id === L.RULE;
      const gone = rule ? t('Remove separator') : t('Remove space');
      const x = el('button', { class: 'arrange-btn', text: '\u00d7', attrs: { 'aria-label': gone, title: gone } });
      const li = drags(el('li', { class: 'arrange-item arrange-sep' + (rule ? '' : ' arrange-blank'), attrs: { 'data-id': id } }, [
        grip(), el('span', { class: 'arrange-rule', attrs: { 'aria-hidden': 'true' } }), el('span', { class: 'arrange-label', text: rule ? t('Separator') : t('Space') }), x,
      ]), id);
      x.onclick = () => { li.remove(); fromDom(); };
      return li;
    };
    const boxRow = (x) => {
      const tile = el('button', { class: 'tile arrange-icon', attrs: { 'aria-label': t('Icon'), title: t('Icon') } }, [UI.icon(x.icon)]);
      tile.style.background = GREY;
      tile.onclick = () => popMenu(tile, L.ICONS.map((name) => ({ label: name, icon: name, on: name === x.icon, run: () => edit(x.id, { icon: name }) })), 'icons');
      const name = el('input', { class: 'arrange-name', value: x.name, attrs: { 'aria-label': t('Name'), maxlength: '40', spellcheck: 'false' } });
      name.oninput = () => { const y = d().items.find((i) => i.id === x.id); if (y) y.name = name.value; d().dirty = true; };
      name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); };
      const kids = el('ul', { class: 'arrange-kids', attrs: { 'data-empty': t('Drag pages here') } }, x.items.map((id) => pageRow(id, x.id)));
      const li = drags(el('li', { class: 'arrange-item arrange-box', attrs: { 'data-id': x.id } }, [
        el('div', { class: 'arrange-head' }, [grip(), tile, name, el('span', { class: 'arrange-kind', text: x.k === 'page' ? t('Page') : t('Group') }),
          more(x.name, () => [
            ...(x.k === 'page' ? [{ label: t('Grid'), icon: 'apps', on: x.view === 'grid', run: () => edit(x.id, { view: 'grid' }) }, { label: t('List'), icon: 'activity', on: x.view === 'list', run: () => edit(x.id, { view: 'list' }) }, '-'] : []),
            { label: x.k === 'page' ? t('Make it a group') : t('Make it a page'), run: () => edit(x.id, { k: x.k === 'page' ? 'group' : 'page' }) },
            { label: t('Remove, keep its pages'), run: () => change(d().items.flatMap((y) => (y.id === x.id ? y.items : [y]))) },
          ])]),
        kids,
      ]), x.id);
      // A drag that starts in the name selects its text.
      name.onfocus = () => { li.draggable = false; };
      name.onblur = () => { li.draggable = true; };
      return li;
    };
    const offRow = (label, tile, on, note) => el('li', { class: 'arrange-item arrange-off' }, [tile, el('span', { class: 'arrange-label', text: label, attrs: { 'data-literal': '' } }),
      note ? el('span', { class: 'arrange-kind', text: note }) : null, more(label, () => on)]);
    const offRows = () => {
      const { pages } = d();
      const rows = [...pages.keys()].map((id) => { const p = infoOf(id); return !p.fixed && isOff(id) && !isGone(modOf(id)) && offRow(p.label, p.tile, [{ label: t('Turn on'), run: () => turn(id, true) }, ...uninstall(modOf(id))]); });
      if (!window.TdModules) return rows;
      // Modules off since the start: their pages aren't in this window.
      const loaded = new Set(UI.tabs.map((x) => modOf(x.id)));
      for (const m of TdModules.LIST) {
        if (!(TdModules.skipped || []).includes(m.id) || loaded.has(m.id) || isGone(m.id) || (kind === 'tv' && !m.pages.some((p) => UI.TV_PAGES.includes(p))) || (kind === 'web' && !m.pages.some((p) => UI.WEB_KEEP.includes(p))) || (kind === 'none' && !m.pages.some((p) => UI.ALWAYS_PAGES.includes(p)))) continue;
        const on = mods.has(m.id) ? mods.get(m.id) : !offAtOpen.includes(m.id);
        const tile = el('span', { class: 'tile' }, [UI.icon(MOD_ICON[m.id] || m.id)]);
        tile.style.background = GREY;
        rows.push(offRow(t(m.label), tile, [{ label: on ? t('Turn off') : t('Turn on'), run: () => { mods.set(m.id, !on); render(); } }, ...uninstall(m.id)], on ? t('After a restart') : ''));
      }
      return rows;
    };

    // What the drag left in the list → the draft.
    function fromDom() {
      const by = new Map(boxesOf().map((x) => [x.id, x]));
      const items = [...list.children].filter((li) => li.dataset.id).map((li) => {
        const x = by.get(li.dataset.id);
        return x ? { ...x, items: [...li.querySelectorAll('.arrange-kids > .arrange-item')].map((k) => k.dataset.id) } : li.dataset.id;
      });
      change(items);
    }
    list.addEventListener('dragover', (e) => {
      if (!dragging) return;
      e.preventDefault();
      aim(null);
      const page = !L.isMark(dragging.dataset.id) && !dragging.classList.contains('arrange-box');
      let over = e.target.closest && e.target.closest('.arrange-item');
      if (over && (over === dragging || dragging.contains(over))) return;
      if (!over || !over.dataset.id) { // under the last one
        const last = [...list.children].filter((x) => x.dataset.id && !x.hidden).pop();
        if (last && last !== dragging && e.clientY > last.getBoundingClientRect().bottom) last.after(dragging);
        return;
      }
      const box = over.closest('.arrange-box');
      if (box && page) {
        const kids = box.querySelector('.arrange-kids');
        const r = box.querySelector('.arrange-head').getBoundingClientRect();
        if (over === box) { // its name: the top edge goes before the group, the rest into it
          if (e.clientY < r.top + r.height * 0.3) box.before(dragging);
          else if (dragging.parentElement !== kids) kids.prepend(dragging);
          return;
        }
      } else if (box) over = box; // a group or a space never goes into a group
      const r = over.getBoundingClientRect();
      const part = (e.clientY - r.top) / r.height;
      if (page && !box && !L.isMark(over.dataset.id) && part > 0.3 && part < 0.7) return aim(over); // on it: the two together
      if (e.clientY > r.top + r.height / 2) over.after(dragging); else over.before(dragging);
    });
    list.addEventListener('dragleave', (e) => { if (!list.contains(e.relatedTarget)) aim(null); });
    list.addEventListener('drop', (e) => { e.preventDefault(); if (into) dropped = { id: into.dataset.id, x: e.clientX, y: e.clientY }; });

    // ---- the window
    const tabs = el('div', { class: 'arrange-kinds', attrs: { role: 'tablist' } });
    const hint = el('p', { class: 'hint', text: t('Drag to reorder. Drop one page on another to combine them. Each type of device keeps its own order.') });
    const restart = el('p', { class: 'hint arrange-restart', text: t('Turning a page off or on finishes when TwinDesk restarts.') });
    const restartBtn = UI.button(t('Done and restart'), () => done(true), 'small primary');
    const doneBtn = UI.button(t('Done'), () => done(false), 'small primary');
    const changedMods = () => [...mods].filter(([m, on]) => offAtOpen.includes(m) === on);

    function render() {
      const top = list.scrollTop;
      for (const b of tabs.children) { const on = b.dataset.kind === kind; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
      const rows = d().items.map((x) => (L.isMark(x) ? markRow(x) : typeof x === 'string' ? pageRow(x) : boxRow(x))).filter(Boolean);
      const off = offRows().filter(Boolean);
      list.replaceChildren(...rows, ...(off.length ? [el('li', { class: 'arrange-title', text: t('Turned off') }), ...off] : []));
      list.scrollTop = top;
      const need = changedMods().length > 0;
      restart.hidden = !need;
      restartBtn.hidden = !need;
      doneBtn.classList.toggle('primary', !need);
    }
    for (const [k, label] of KINDS) {
      const b = el('button', { text: t(label), attrs: { role: 'tab', 'data-kind': k } });
      b.onclick = () => { kind = k; list.scrollTop = 0; render(); };
      tabs.append(b);
    }

    const newBox = (k, items) => ({ k, id: L.newId(), name: k === 'page' ? t('More') : t('Group'), icon: k === 'page' ? 'apps' : 'folder', view: 'grid', items });
    const nameIt = (li) => {
      li.scrollIntoView({ block: 'nearest' });
      const name = li.querySelector('.arrange-name');
      if (name) { name.focus(); name.select(); }
    };
    const add = (k) => {
      change([...d().items, L.isMark(k) ? k : newBox(k, [])]);
      nameIt([...list.children].filter((i) => i.dataset.id).pop());
    };
    // One page dropped on another: a group or a page of the two, where that one is. Closed: as they were.
    function askJoin(at, id) {
      const join = (k) => {
        const x = newBox(k, [at.id, id]);
        change(without(d().items, id).map((y) => (y === at.id ? x : y)));
        nameIt([...list.children].find((li) => li.dataset.id === x.id));
      };
      popMenu(at, [{ label: t('Make a group'), icon: 'folder', run: () => join('group') }, { label: t('Make a page'), icon: 'apps', run: () => join('page') }]);
    }
    // Plugins above General: the same for every kind; kept by Done.
    let plugOn = pluginsShown();
    const plugSw = UI.switch((v) => { plugOn = v; }, { label: t('Show Plugins in the sidebar') });
    plugSw.set(plugOn);
    const plugRow = UI.api && UI.api.plugins ? el('div', { class: 'arrange-plugins' }, [UI.row(t('Show Plugins in the sidebar'), '', [plugSw])]) : null;
    const addBtn = UI.button(t('Add'), () => popMenu(addBtn, [
      { label: t('Group'), icon: 'folder', run: () => add('group') },
      { label: t('Page'), icon: 'apps', run: () => add('page') },
      '-', { label: t('Space'), run: () => add(L.SPACE) }, { label: t('Separator'), run: () => add(L.RULE) },
    ]), 'small');
    const reset = () => { d().items = defaultItems(kind, d().pages); d().dirty = d().reset = true; render(); };

    const close = () => { if (!open) return; closeMenu(); open.remove(); open = follow = null; document.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape' && !menu) { e.preventDefault(); close(); } };
    let busy = false;
    async function done(andRestart) {
      if (busy) return;
      busy = true;
      try {
        const turned = changedMods();
        for (const [m, on] of turned) await UI.setModule(m, on, UI.state, gone.has(m));
        for (const m of gone) if (!turned.some((x) => x[0] === m)) await UI.setModule(m, false, UI.state, true); // off already
        const changed = Object.entries(drafts).filter(([, v]) => v.dirty);
        for (const [k, v] of changed) write(k, v.reset ? [] : L.cleanItems(v.items));
        if (plugOn !== pluginsShown()) showPlugins(plugOn);
        close();
        if (andRestart) UI.api.relaunch();
        else if (changed.length) location.reload();
        else if (turned.length) hideOff([...offAtOpen.filter((m) => mods.get(m) !== true), ...turned.filter((x) => !x[1]).map((x) => x[0])]);
      } catch (e) { busy = false; restart.hidden = false; restart.textContent = t('Couldn’t save: {error}', { error: e.message }); }
    }
    const pop = el('div', { class: 'arrange-pop', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Arrange the sidebar') } }, [
      el('div', { class: 'arrange-top' }, [el('h2', { text: t('Arrange the sidebar') }), UI.button(t('Plugins & Modules'), () => UI.openPlugins(), 'small')]), tabs, hint, list, plugRow, restart,
      el('div', { class: 'arrange-actions' }, [UI.button(t('Reset'), reset, 'small'), addBtn, el('span', { class: 'arrange-space' }), UI.button(t('Cancel'), close, 'small'), doneBtn, restartBtn]),
    ]);
    open = el('div', { class: 'arrange-overlay' }, [pop]);
    open.addEventListener('mousedown', (e) => { if (e.target === open) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.append(open);
    follow = (m) => { offAtOpen = m.off; wasGone = m.gone || []; if (!dragging && !busy) render(); };
    render();
    const first = tabs.querySelector('.on');
    if (first) first.focus();
  };
  // Uninstall is offered where there are plugins (General › Plugins & Modules), for what plugins-app.js lets go: not the
  // basic ones, nor what Professional has built in.
  const BASIC = ['cursor', 'keyboard', 'multi', 'home', 'explore', ...(window.tdFullKvm ? ['fullkvm', 'phoneunlock'] : [])];
  const canGo = (m) => !!(UI.api && UI.api.plugins) && !BASIC.includes(m);
  // Icons of modules whose pages aren't loaded (their page's icon, where it isn't the module's id).
  const MOD_ICON = { home: 'overview', share: 'display', notifications: 'bell', mount: 'folder', calls: 'call', messages: 'message', media: 'photo', pfiles: 'folder', papps: 'apps', mirror: 'phone', drop: 'message', web: 'globe', airplay: 'display', iossign: 'phone', phoneunlock: 'phone' };
  UI.MOD_ICON = MOD_ICON; // the Plugins window's too (shared/ui-modules.js)

  // Plugins, above General: opens the Plugins window. One of the bottom items, so every arrangement keeps it there.
  let plugLi = null;
  const pluginsShown = () => { try { return localStorage.getItem(NO_PLUGINS) !== 'off'; } catch (_) { return true; } };
  function showPlugins(on) {
    try { if (on) localStorage.removeItem(NO_PLUGINS); else localStorage.setItem(NO_PLUGINS, 'off'); } catch (_) { /* this time only */ }
    if (plugLi) plugLi.hidden = !on;
  }
  function addPlugins() {
    const general = nav.querySelector('.nav-item[data-base="general"]');
    if (!general || !UI.api || !UI.api.plugins) return;
    const icon = UI.icon('apps');
    icon.querySelector('path').setAttribute('d', 'M4 7h3.2a2 2 0 1 1 3.6 0H14v3.2a2 2 0 1 1 0 3.6V17H4z'); // a puzzle piece
    const tile = UI.el('span', { class: 'tile' }, [icon]);
    tile.style.background = 'linear-gradient(180deg, #2fd6a3, #0c9a73)';
    const b = UI.el('button', { class: 'nav-item nav-plugins' }, [tile, UI.el('span', { class: 'label', text: t('Plugins') }), UI.el('span', { class: 'state' })]);
    b.onclick = () => UI.openPlugins();
    plugLi = UI.el('li', {}, [b]);
    plugLi.hidden = !pluginsShown();
    general.parentElement.before(plugLi);
  }

  // The groups, and the sidebar right-clicked (the menu). Not held: a slow click, or one while a page loads, counted as that.
  UI.arrangeHold = (el) => {
    if (!el) return;
    nav = el;
    pins = document.getElementById('nav-pins');
    addPlugins();
    for (const li of nav.children) {
      const id = baseId(li);
      if (!id.startsWith('x-')) { base.push(li); continue; }
      ownLis.set(id, li);
      if (base.length && isGap(base[base.length - 1])) base.pop(); // the space before the first of them
    }
    nav.replaceChildren(...base);
    if (pins) { const at = base.findIndex((li) => li.classList.contains('sep')); if (at >= 0) pins.replaceChildren(...base.slice(at)); }
    new MutationObserver(lit).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
    if (UI.api && UI.api.getState) Promise.resolve(UI.api.getState()).then((s) => hideOff((s && s.modules && s.modules.off) || []), () => {});
    for (const list of [nav, pins]) if (list) list.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      popMenu({ x: e.clientX, y: e.clientY }, [
        { label: t('Arrange sidebar'), icon: 'activity', run: () => UI.arrangeOpen() },
        { label: t('Plugins & Modules'), icon: 'apps', run: () => UI.openPlugins() },
      ]);
    });
  };

  // General › Appearance.
  UI.arrangeRow = () => UI.row(t('Sidebar order'), t('Put the pages in the order you like, in groups or on pages of your own, for each kind of device. Or right-click the sidebar'), [UI.button(t('Arrange…'), () => UI.arrangeOpen(), 'small')]);
})();
