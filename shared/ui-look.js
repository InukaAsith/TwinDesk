// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The control window's look, in the renderer of each app (after its UI kit):
//   UI.look(state.look): the accent colour into --accent (and --accent-soft, from it in the CSS), and
//     Glass or Simple as html.glass (shared/ui-glass.css; shared/look-early.js set it before the first paint).
//   UI.styleRow / UI.themeRow / UI.accentRow: General › Appearance's pickers.
//   UI.sections(cards): a long page in sections, a sticky list of the card titles beside it. A click
//     scrolls to that card, and the list follows where the page is as it scrolls (one page still).
'use strict';

(function () {
  const t = (s) => (window.I18n ? window.I18n.t(s) : s);
  let applied = '';

  UI.look = (look) => {
    if (look && look.style) {
      document.documentElement.classList.toggle('glass', !look.skin && look.style !== 'simple');
      SkinLook.set(look.skin, look.themeAccent);
      if (look.skin) { applied = ''; return; } // its own accents: set there
    }
    const c = look && look.color;
    if (!c || c === applied) return;
    applied = c;
    document.documentElement.style.setProperty('--accent', c);
  };

  // Glass (the default: the iPad app's look), Simple (flat, as before), or a theme of a plugin: each as a small window in
  // its colours, light or dark as this one is.
  // The screen window's toolbar (Extend, Mirror, Frame generation…): the side it comes in from, or none.
  // Receive screen, on every computer.
  UI.barSides = () => [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['none', 'None']].map(([value, l]) => ({ value, label: I18n.t(l) }));
  UI.barRow = (pick) => UI.row(I18n.t('Toolbar'), I18n.t('The side of the screen window it comes in from when the pointer gets there'), [pick]);

  UI.styleRow = (onChange) => {
    const box = UI.el('div', { class: 'picks', attrs: { role: 'radiogroup', 'aria-label': t('Style') } });
    const row = UI.row(t('Style'), '', [box]);
    const plain = (accent) => ({ light: { background: '#f5f5f7', sidebar: '#e6e6ea', card: '#ffffff', accent }, dark: { background: '#1e1e20', sidebar: '#161618', card: '#2e2e31', accent } });
    let built = '';
    row.render = (look) => {
      if (!look) return;
      const list = [{ value: 'glass', name: t('look.glass'), ...plain(look.color) }, { value: 'simple', name: t('look.simple'), ...plain(look.color) }, ...(look.skins || []).map((s) => ({ ...s, value: s.id }))];
      const key = JSON.stringify(list);
      if (key !== built) {
        built = key;
        box.replaceChildren(...list.map((s) => {
          const mini = UI.el('div', { class: s.value === 'glass' ? 'mini glassy' : 'mini' }, [1, 2, 3, 4, 5, 6].map(() => document.createElement('i')));
          const both = (k) => `light-dark(${s.light[k] || s.light.background}, ${s.dark[k] || s.dark.background})`;
          ['background', 'sidebar', 'card', 'accent'].forEach((k, i) => mini.style.setProperty(`--m${i}`, both(k)));
          [0, 1, 2].forEach((i) => mini.style.setProperty(`--t${i}`, s.colors ? s.colors[i] : both('accent')));
          const b = UI.el('button', { class: 'pick', attrs: { role: 'radio' } }, [mini, UI.el('span', { text: s.name })]);
          b.value = s.value;
          b.onclick = () => onChange(s.value);
          return b;
        }));
      }
      for (const b of box.children) {
        const on = b.value === (look.style || 'glass');
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    };
    return row;
  };

  UI.themeRow = (onChange) => {
    const seg = UI.segmented([
      { value: 'system', label: t('System') }, { value: 'light', label: t('look.light') }, { value: 'dark', label: t('look.dark') },
    ], onChange);
    const row = UI.row(t('Theme'), t('System follows this computer’s light or dark setting'), [seg.el]);
    row.render = (v) => seg.set(v || 'system');
    return row;
  };

  // Swatches: "System" (the system's accent colour) first, then the fixed colours. With a plugin's theme: its own accent,
  // then the others it has; without others, no row.
  UI.accentRow = (onChange) => {
    const box = UI.el('div', { class: 'swatches', attrs: { role: 'radiogroup', 'aria-label': t('Accent colour') } });
    const row = UI.row(t('Accent colour'), t('System uses this computer’s accent colour'), [box]);
    const hint = row.querySelector('.hint');
    let built = '';
    const buttons = [];
    const make = (value, color, label, own) => {
      const b = UI.el('button', { class: 'swatch' + (value || own ? '' : ' sys'), attrs: { title: label, 'aria-label': label, role: 'radio' } });
      b.style.setProperty('--sw', color);
      b.onclick = () => onChange(own ? { themeAccent: value } : { accent: value });
      b.value = value;
      buttons.push(b);
      box.append(b);
    };
    row.render = (look) => {
      if (!look) return;
      const own = look.skin ? look.skin.accents || [] : null;
      row.hidden = !!own && !own.length;
      const key = JSON.stringify([look.os, look.skin, look.accents]);
      if (key !== built) {
        built = key;
        box.textContent = '';
        buttons.length = 0;
        if (hint) hint.hidden = !!own;
        if (own) for (const a of [{ id: '', name: t('Default'), light: look.skin.light.accent, dark: look.skin.dark.accent }, ...own]) make(a.id, `light-dark(${a.light}, ${a.dark})`, a.name, true);
        else { make('', look.os, t('System')); for (const c of look.accents || []) make(c, c, c); }
      }
      const has = own ? (own.some((a) => a.id === look.themeAccent) ? look.themeAccent : '') : look.accent || '';
      for (const b of buttons) {
        const on = b.value === has;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    };
    return row;
  };

  // Paired computers nearby, under the phones at the top of the sidebar (as the phone app shows
  // them): its kind, its name and the link. Click: connect it; the connected one opens Overview.
  // list: [{id, name, os, connected, sub, go()}]; open(): show Overview; active: the connected one is lit (blue) on every page.
  let pcKey = '';
  UI.renderPcs = (box, list, { open, active }) => {
    const key = JSON.stringify([list.map((d) => [d.id, d.name, d.os, d.connected, d.sub]), active]);
    if (!box || key === pcKey) return;
    pcKey = key;
    box.replaceChildren(...list.map((d) => {
      const b = UI.el('button', { class: 'phone-tile pc-tile' + (d.connected ? ' connected' : ''), title: d.connected ? d.name : t('Connect to {name}', { name: d.name }) }, [
        UI.el('span', { class: 'pc-wall' }, [UI.osIcon(UI.osOf ? UI.osOf(d) : d.os)]),
        UI.el('span', { class: 'phone-text' }, [UI.el('span', { class: 'phone-name', text: d.name, attrs: { 'data-literal': '' } }),
          UI.el('span', { class: 'phone-sub', text: d.sub, attrs: { 'data-literal': '' } })]),
        d.connected ? UI.el('span', { class: 'dot good' }) : null,
      ]);
      b.classList.toggle('active', !!(d.connected && active));
      b.onclick = () => (d.connected ? open() : d.go());
      return b;
    }));
  };

  // A block that isn't a card (File Sharing's two direction cards) as a titled section for UI.sections.
  UI.titled = (title, block) => UI.el('div', { class: 'card-wrap' }, [UI.el('div', { class: 'card-title' }, [UI.el('span', { text: title })]), block]);

  // A direction of a feature (UI.dir / UI.pair on the Mac, UI.dirCards on Windows and Linux): its rows,
  // then any options of its main switch folded under one full-width Options row. Names in it read
  // "this device" and "the other device"; in Multi-device "other devices" (UI.sidePeer).
  // Every row shows; only `options` (settings of the main switch itself, given by the page) fold under Options.
  UI.dirSection = (rows, { options = [] } = {}) => {
    const rest = options.filter(Boolean);
    const sec = UI.el('div', { class: 'dir-sec' }, rows.filter(Boolean));
    if (!rest.length) return sec;
    const more = UI.el('div', { class: 'dir-more', hidden: true }, rest);
    const chev = UI.el('span', { class: 'dir-chev', text: '›' });
    const btn = UI.el('button', { class: 'dir-opts', attrs: { 'aria-expanded': 'false' } }, [UI.el('span', { text: I18n.t('Options') }), chev]);
    btn.onclick = () => {
      more.hidden = !more.hidden;
      btn.setAttribute('aria-expanded', String(!more.hidden));
      btn.classList.toggle('open', !more.hidden);
    };
    // Nothing to show under it (every row hidden for now): no Options row either.
    const sync = () => { btn.hidden = rest.every((r) => r.hidden); };
    for (const r of rest) new MutationObserver(sync).observe(r, { attributes: true, attributeFilter: ['hidden'] });
    sync();
    sec.append(btn, more);
    return sec;
  };
  // Both directions in one card, one under the other.
  UI.dirOne = (a, b) => UI.el('div', { class: 'card dir-one' }, [a, b].filter(Boolean));
  // Names on every page but Connection: words, never a device's name.
  UI.namedHere = (e) => !!e.closest('#page-connection, [data-literal]');
  UI.sidePeer = (p) => {
    const mesh = !!document.querySelector('.app-name .mesh-pill:not(.portable-pill)');
    const cap = (x) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : x);
    const me = I18n.t('this device');
    const other = mesh ? I18n.t('other devices') : I18n.t('the other device'); // never a device's name (Connection keeps names)
    return { ...p, me, Me: cap(me), name: other, Name: cap(other), the: other, them: other, device: other, there: other, plural: mesh };
  };
  // A filled template with sidePeer's words: "other devices’s" reads "other devices’" (the plural takes no s).
  UI.sideText = (text, sp) => {
    if (!sp || !sp.plural) return text;
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return String(text).replace(new RegExp('(' + esc(sp.name) + '|' + esc(sp.Name) + ')([’\'])s\\b', 'g'), '$1$2');
  };

  // A page in tabs (File Sharing; Camera & Controller): a bar of tabs at the top, only the chosen tab's cards
  // below, room under them. The bar is the only way to switch. A tab can have its own switch in the bar
  // (Camera, Controller: each on or off by itself under the page's switch); its cards dim while it's off.
  // A tab whose cards are all hidden has no button. The chosen tab is remembered here (localStorage).
  // Nothing connected (shared/ui-kinds.js, UI.anyConnected): only the tabs that work alone (alone: true),
  // and those only then (only: 'none': File Sharing's Share by QR code, which is in Send & receive after).
  //   const t = UI.tabbed(pageId, [{ id, title, cards: [card | null], toggle?: { get(s), set(v) }, alone?, only? }]); t.update(s)
  UI.tabbed = (page, groups) => {
    const key = `td.tab.${page}`;
    let at = '';
    try { at = localStorage.getItem(key) || ''; } catch (_) { /* no storage: the first tab */ }
    const bar = UI.el('div', { class: 'tab-bar', attrs: { role: 'tablist' } });
    const panes = UI.el('div', { class: 'tab-panes' });
    // The tab shown's own switch at the right edge of the bar's row, labelled with its name.
    const side = UI.el('div', { class: 'tab-side' });
    const wrap = UI.el('div', { class: 'tabbed' }, [UI.el('div', { class: 'tab-row' }, [bar, side]), panes]);
    const tabs = groups.map((g) => {
      const cards = g.cards.filter(Boolean);
      const box = UI.el('div', { class: 'tab-pane', attrs: { role: 'tabpanel' } }, cards);
      const b = UI.el('button', { class: 'tab-btn', text: g.title, attrs: { role: 'tab' } });
      b.onclick = () => show(g.id);
      let sw = null, tog = null;
      const item = UI.el('span', { class: 'tab-item' }, [b]);
      if (g.toggle) {
        sw = UI.switch((v) => g.toggle.set(v), { label: g.title });
        tog = UI.el('label', { class: 'tab-toggle' }, [UI.el('span', { text: g.title }), sw.el]);
        side.append(tog);
      }
      bar.append(item);
      panes.append(box);
      return { id: g.id, b, box, cards, sw, tog, toggle: g.toggle, alone: !!g.alone, only: g.only };
    });
    const bare = () => !!(UI.anyConnected && groups.some((g) => g.alone) && !UI.anyConnected(UI.state) && !UI.preview && !(UI.focus && UI.focus.away(UI.state))); // away: every tab (the outbox, Recent)
    let wasBare = bare();
    const visible = (tb) => (wasBare ? tb.alone : tb.only !== 'none') && (!tb.cards.length || tb.cards.some((c) => !c.hidden));
    function show(id) {
      const pick = tabs.find((tb) => tb.id === id && visible(tb)) || tabs.find(visible) || tabs[0];
      if (!wasBare || pick.id === id) { at = pick.id; try { localStorage.setItem(key, at); } catch (_) { /* not kept */ } } // the tab chosen with a device stays chosen for the next one
      for (const tb of tabs) {
        tb.b.parentElement.hidden = !visible(tb);
        tb.b.parentElement.classList.toggle('active', tb === pick);
        tb.b.classList.toggle('active', tb === pick);
        tb.b.setAttribute('aria-selected', String(tb === pick));
        tb.box.hidden = tb !== pick;
        if (tb.tog) tb.tog.hidden = tb !== pick;
      }
    }
    for (const tb of tabs) for (const c of tb.cards) new MutationObserver(() => show(at)).observe(c, { attributes: true, attributeFilter: ['hidden'] });
    show(at);
    wrap.show = show;
    wrap.add = (id, card) => { const tb = tabs.find((x) => x.id === id); if (tb) { tb.box.append(card); tb.cards.push(card); show(at); } return !!tb; }; // a plugin's (shared/ui-plugins.js)
    const follow = () => { const now = bare(); if (now !== wasBare) { wasBare = now; show(at); } }; // a device came or went
    wrap.spy = follow;
    wrap.update = (s) => {
      follow();
      for (const tb of tabs) {
        if (!tb.toggle) continue;
        const on = !!tb.toggle.get(s);
        tb.sw.set(on);
        if (tb.toggle.disabled) tb.sw.disable(!!tb.toggle.disabled(s));
        tb.box.classList.toggle('tab-off', !on);
      }
    };
    return wrap;
  };

  // A long page's scrolling list, by groups: each group a heading over its cards, the list beside them
  // following the scroll. A group with nothing shown has no heading and no link.
  //   UI.groupedSections([{ id, title, cards }])
  UI.groupedSections = (groups) => {
    const adders = {};
    const wrap = UI.sections(groups.map((g) => {
    const cards = g.cards.filter(Boolean);
    // A card titled like its group ("Paired" under "Paired") shows the group's heading only; its
    // buttons, if any, stay where they were.
    for (const c of cards) {
      const head = [...c.children].find((x) => x.classList && x.classList.contains('card-title'));
      const text = head && head.firstElementChild;
      if (!text || text.classList.contains('actions') || text.textContent.trim() !== String(g.title).trim()) continue;
      if (head.querySelector('.actions')) text.remove();
      else head.remove();
    }
    const box = UI.el('div', { class: 'sec-group', attrs: { 'data-sec': g.id || '' } }, [UI.el('div', { class: 'card-title sec-group-title' }, [UI.el('span', { text: g.title })]), ...cards]);
    const sync = () => { box.hidden = !cards.some((c) => !c.hidden); };
    const heed = (c) => new MutationObserver(sync).observe(c, { attributes: true, attributeFilter: ['hidden'] });
    cards.forEach(heed);
    adders[g.id] = (c) => { box.append(c); cards.push(c); heed(c); sync(); };
    sync();
    return box;
    }));
    wrap.add = (id, card) => { if (adders[id]) adders[id](card); return !!adders[id]; }; // a plugin's (shared/ui-plugins.js)
    return wrap;
  };

  // A sidebar page built the first time it's needed (shown, searched, pointed at by the tour), not
  // with the window: only its sidebar button exists until then. Its parts (page, body, master,
  // render…) are read through getters that build it. UI.buildPages() builds every one (search).
  const lazy = [];
  UI.lazyView = (def, build, extra) => {
    let built = null;
    const make = () => {
      if (built) return built;
      built = build(def);
      if (UI.pageBuilt) UI.pageBuilt(v); // the names the window filled in before it was built
      return built;
    };
    const v = { def, ...extra, build: make, get built() { return !!built; } };
    for (const k of ['page', 'body', 'master', 'render', 'headText', 'limitNote', 'wifiNote', 'art']) {
      Object.defineProperty(v, k, { get: () => make()[k], enumerable: true });
    }
    lazy.push(v);
    return v;
  };
  UI.buildPages = () => { for (const v of lazy) v.build(); };
  // A page's element by its id, built if it wasn't yet (the tour points at pages).
  UI.pageEl = (id) => { const v = lazy.find((x) => x.def.id === id); return v ? v.page : document.getElementById('page-' + id); };

  // Open a page at one of its groups (UI.groupedSections' id): Connection › Wireless debugging; or General at one of
  // its sections, by the English title.
  UI.goSection = (page, sec) => {
    UI.go(page);
    setTimeout(() => {
      const host = UI.pageEl(page);
      const tabs = host && host.querySelector('.sections.tabs');
      if (tabs) return void tabs.reveal(sec);
      const box = host && host.querySelector(`[data-sec="${sec}"]`);
      if (box && !box.hidden) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };
  // Before scrolling to something in a page: the section it's in is the one shown.
  UI.reveal = (node) => { const w = node && node.closest && node.closest('.sections.tabs'); if (w) w.reveal(node); };

  // General: the sections' list beside the one that is open, and only that one shown. The choice lasts as long as the
  // window. The others are put away by a class, never hidden: search still finds what's in them.
  function sectionTabs(cards) {
    cards = cards.filter(Boolean);
    const list = UI.el('div', { class: 'sec-nav', attrs: { role: 'tablist', 'aria-orientation': 'vertical' } });
    const wrap = UI.el('div', { class: 'sections tabs' }, [list, UI.el('div', { class: 'sec-body' }, cards)]);
    let want = null;
    const titles = cards.map((c) => { const x = c.querySelector('.card-title span'); return x ? x.textContent : ''; }); // a plugin's card has its title from the start
    const links = cards.map((c, i) => {
      const b = UI.el('button', { class: 'sec-link', text: titles[i], attrs: { role: 'tab' } });
      b.onclick = () => open(c);
      list.append(b);
      c.setAttribute('role', 'tabpanel');
      new MutationObserver(show).observe(c, { attributes: true, attributeFilter: ['hidden'] });
      return b;
    });
    // One that's hidden (General's Portable in an installed app) has no link, and gets it when shown.
    function show() {
      const at = want && !want.hidden ? want : cards.find((c) => !c.hidden);
      cards.forEach((c, i) => {
        c.classList.toggle('sec-off', c !== at);
        links[i].hidden = c.hidden;
        links[i].classList.toggle('active', c === at);
        links[i].setAttribute('aria-selected', String(c === at));
      });
    }
    function open(c) {
      if (!c || c.hidden) return;
      const other = c !== want;
      want = c;
      show();
      const s = document.getElementById('content');
      if (s && other && wrap.offsetParent) s.scrollTop = 0;
    }
    // A section by something in it, or by its title in English.
    wrap.reveal = (x) => open(typeof x === 'string' ? cards[titles.indexOf(I18n.t(x))] : cards.find((c) => c.contains(x)));
    wrap.spy = () => {};
    show();
    pullOn(wrap, wrap.querySelector('.sec-body'), (dir) => {
      const l = cards.filter((c) => !c.hidden);
      return l[l.findIndex((c) => !c.classList.contains('sec-off')) + dir];
    }, open);
    return wrap;
  }

  // Scrolling on at the end of a section: it holds back a little, then the next one opens (up: the one before, at its
  // end). near(dir) → that section, if there is one. Listened to only while the sections are on the screen.
  const PULL = 220; // px of wheel at the end: two or three notches
  const FLING = 700; // in the same scroll that came to the end, so a trackpad's run-out stops there
  const PAUSE = 180; // ms without a wheel event: that scroll is over
  function pullOn(wrap, body, near, open) {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    let pull = 0, last = 0, moved = false, hold = 0, timer = null;
    const lean = (y, ms) => { if (calm.matches) return; body.style.transition = ms ? `transform ${ms}ms ease-out` : 'none'; body.style.transform = y ? `translateY(${y}px)` : ''; };
    const rest = () => { clearTimeout(timer); timer = null; if (pull) { pull = 0; lean(0, 160); } };
    const inner = (e, box, dir) => { // a list or field under the pointer that scrolls by itself
      for (let x = e.target; x && x !== box; x = x.parentElement) {
        if (x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY) && (dir > 0 ? x.scrollTop + x.clientHeight < x.scrollHeight - 1 : x.scrollTop > 0)) return true;
      }
      return e.target === document.activeElement && e.target.matches('input[type="number"], input[type="range"], select');
    };
    function wheel(e) {
      const box = e.currentTarget;
      if (e.ctrlKey || e.shiftKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const now = e.timeStamp, fresh = now - last > PAUSE;
      last = now;
      if (hold) { // just opened: what is left of the scroll that opened it doesn't run on
        if (!fresh && now < hold) { e.preventDefault(); return; }
        hold = 0;
        moved = false;
      }
      if (fresh) { moved = false; rest(); }
      const dir = e.deltaY > 0 ? 1 : -1;
      const end = dir > 0 ? box.scrollTop + box.clientHeight >= box.scrollHeight - 2 : box.scrollTop <= 0;
      if (!end || inner(e, box, dir)) { moved = true; rest(); return; }
      const c = near(dir);
      if (!c) { rest(); return; }
      if (pull * dir < 0) pull = 0;
      pull += e.deltaY * (e.deltaMode === 1 ? 33 : 1);
      const most = moved ? FLING : PULL;
      if (Math.abs(pull) < most) {
        lean(Math.round(-dir * 26 * (1 - Math.exp((-2 * Math.abs(pull)) / most))), 90);
        clearTimeout(timer);
        timer = setTimeout(rest, 260);
        return;
      }
      e.preventDefault();
      clearTimeout(timer);
      pull = 0;
      hold = now + 600;
      open(c);
      if (dir < 0) box.scrollTop = box.scrollHeight;
      lean(dir * 26, 0);
      body.getBoundingClientRect();
      lean(0, 180);
    }
    let on = null;
    new IntersectionObserver((l) => {
      const box = l[l.length - 1].isIntersecting ? document.getElementById('content') : null;
      if (box === on) return;
      if (on) { on.removeEventListener('wheel', wheel); rest(); }
      on = box;
      if (on) on.addEventListener('wheel', wheel, { passive: false });
    }).observe(wrap);
  }

  UI.sections = (cards, { tabs = false } = {}) => {
    if (tabs) return sectionTabs(cards);
    // A card a page has only sometimes comes as null (General's relay card where ui-relay.js isn't
    // loaded: the Mac's Multi-device window, whose General then didn't build at all).
    cards = cards.filter(Boolean);
    const list = UI.el('div', { class: 'sec-nav', attrs: { role: 'navigation' } });
    const col = UI.el('div', { class: 'sec-body' }, cards);
    const wrap = UI.el('div', { class: 'sections' }, [list, col]);
    const box = () => document.getElementById('content');
    // Where the cards show from: under the page's title, which stays at the top while they scroll.
    const under = (s) => {
      const head = wrap.closest('.page') && wrap.closest('.page').querySelector('.page-head');
      const top = s.getBoundingClientRect().top;
      return head && getComputedStyle(head).position === 'sticky' ? Math.max(top, head.getBoundingClientRect().bottom) : top;
    };
    const links = cards.map((c) => {
      const title = c.querySelector('.card-title span');
      const b = UI.el('button', { class: 'sec-link', text: title ? title.textContent : '' });
      b.onclick = () => {
        const s = box();
        if (s) s.scrollTo({ top: s.scrollTop + c.getBoundingClientRect().top - under(s) - 14, behavior: 'smooth' });
      };
      list.append(b);
      // A card that's hidden (General's Portable in an installed app) has no link either, and gets it when shown.
      b.hidden = c.hidden;
      new MutationObserver(() => { b.hidden = c.hidden; later(); }).observe(c, { attributes: true, attributeFilter: ['hidden'] });
      return b;
    });
    let queued = false;
    const spy = () => {
      queued = false;
      const s = box();
      if (!s || !wrap.offsetParent) return;
      const top = under(s) + 40;
      let at = 0;
      cards.forEach((c, i) => { if (!c.hidden && c.getBoundingClientRect().top <= top) at = i; });
      if (s.scrollTop + s.clientHeight >= s.scrollHeight - 2) at = cards.map((c) => !c.hidden).lastIndexOf(true); // the bottom: the last one shown, however short
      links.forEach((b, i) => b.classList.toggle('active', i === at));
    };
    const later = () => { if (!queued) { queued = true; requestAnimationFrame(spy); } };
    requestAnimationFrame(() => {
      const s = box();
      if (s) s.addEventListener('scroll', later, { passive: true });
      window.addEventListener('resize', later);
      spy();
    });
    wrap.spy = later;
    return wrap;
  };
})();
