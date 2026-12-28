// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search and commands (Mac, Windows, Linux): ⌘K (Ctrl+K) in TwinDesk's window, or the magnifier at its
// top right. Finds the settings, shortcuts and features by what they do (shared/search-index.js) and
// the pages by name; Enter or a click opens that page. It also does things: commands() below, for the
// connected device and for TwinDesk, and ⌘/Ctrl+Enter switches the setting that is picked (or type
// "turn off …"). > actions, @ devices, # settings, / pages: only those. ↑ ↓ move, Esc closes. Only TwinDesk's own: the computer's apps, files and media are
// the Command palette plugin's. All of it is read when it opens and dropped when it closes.
'use strict';

(function () {
  const S = window.TDSearch;
  const t = (s, v) => I18n.t(s, v);
  if (!S) return;
  const mac = /^Mac/.test(navigator.platform);

  // The pages in the sidebar now (their names as shown), and the entries for this app.
  function entries() {
    const ids = new Set(UI.tabs.map((d) => d.id).concat(UI.tabs.map((d) => UI.baseOf(d))));
    const app = mac ? 'mac' : /^Win/.test(navigator.platform) ? 'windows' : 'linux';
    const names = {};
    const web = new Set(UI.tabs.filter((d) => d.web).map((d) => UI.baseOf(d))); // a web device's own pages
    for (const b of document.querySelectorAll('#nav .nav-item[data-base]')) {
      const l = b.querySelector('.label');
      if (l && !names[b.dataset.base] && !web.has(b.dataset.base)) names[b.dataset.base] = l.textContent;
    }
    // Two pages of one name (Home, with a device and without): the one that's in the sidebar now.
    const shown = (id) => [...document.querySelectorAll(`#nav .nav-item[data-base="${id}"]`)].some((b) => b.offsetParent);
    const twin = (id, name) => Object.entries(names).some(([o, n]) => o !== id && n === name && shown(o));
    const pages = Object.entries(names).filter(([id, name]) => shown(id) || !twin(id, name)).map(([id, name]) => ({ t: name, k: id, id, isPage: true }));
    const feats = S.forApp(app).filter((e) => ids.has(e.id)).map((e) => ({ ...e, pageTitle: names[e.id] || '' }));
    return pages.concat(commands(UI.state || {}, ids), feats, settings(names));
  }

  // What can be done now, from the state the window already has, through the calls its buttons make.
  //   {t, k: English words to find it by, where, run, on: a switch's state (run(want)), ask: Enter twice}
  function commands(s, ids) {
    const { api } = UI;
    const own = ['TwinDesk', t('Open'), t('Updates')]; // not a device's
    const out = [];
    const add = (name, k, where, run, o) => out.push({ t: name, k: `${k} command`, where, pageTitle: where, run, isCommand: true, device: !own.includes(where), ...o });
    const ph = s.phone || {};
    const kind = UI.deviceKind(s);
    const linked = !!((s.link && s.link.state === 'connected') || s.client || ph.connected);
    if (linked) {
      const name = (ph.connected || s.peer || s.client || UI.peer(s)).name || UI.peer(s).name;
      const ctl = (kind === 'computer' ? s.peerCtl : ph.ctl) || {};
      const can = ctl.can || {};
      const tell = (c) => api.deviceDo(c);
      if (kind === 'android' ? ph.bridge && ph.bridge.state === 'ready' : kind === 'ios' && !(UI.onBle && UI.onBle(s))) add(t('Show screen'), 'show phone screen open mirror', name, () => api.phoneScreen(true));
      if (can.ring) add(ctl.ringing ? t('Stop ringing') : t('Ring'), ctl.ringing ? 'stop ringing phone device' : 'ring phone find my device', name, () => tell({ do: ctl.ringing ? 'ringStop' : 'ring' }));
      add(t('Send files'), 'send files share photo document', name, () => api.chooseSendFiles());
      if (can.lock) add(t('Lock'), 'lock device screen', name, () => tell({ do: 'lock' }));
      if (can.sleep) add(t('Sleep'), 'sleep suspend device', name, () => tell({ do: 'sleep' }), { ask: true });
      const quick = (label, k, on, c) => { if (typeof on === 'boolean') add(label, `${k} toggle switch`, name, (want) => tell({ ...c, on: want }), { on }); };
      if (kind === 'computer') {
        if (can.bluetooth) quick(t('Bluetooth'), 'bluetooth', ctl.bluetooth, { do: 'bluetooth' });
        if (can.dnd) quick(t('Do not disturb'), 'do not disturb dnd silence', ctl.dnd, { do: 'dnd' });
      } else if (ph.qs) {
        for (const [id, label, k] of [['wifi', 'Wi-Fi', 'wifi wireless'], ['bluetooth', 'Bluetooth', 'bluetooth'], ['data', 'Mobile data', 'mobile data cellular'], ['hotspot', 'Hotspot', 'hotspot tethering'],
          ['torch', 'Torch', 'torch flashlight'], ['dnd', 'Do not disturb', 'do not disturb dnd silence'], ['rotate', 'Auto-rotate', 'auto rotate'], ['saver', 'Battery saver', 'battery saver power']]) quick(t(label), k, ph.qs[id], { do: 'qs', id });
        for (const [mode, label] of [['ring', 'Sound'], ['vibrate', 'Vibrate'], ['silent', 'Silent']]) if (ph.qs.ringer && ph.qs.ringer !== mode) add(t(label), `ringer ${mode} sound`, name, () => tell({ do: 'ringer', mode }));
      }
      if (ids.has('camera') && ph.connected && (kind === 'android' || (kind === 'ios' && ((ph.info || {}).caps || []).includes('capture')))) {
        add(t('Take a photo'), 'take photo picture camera', name, () => api.takePhoto());
        add(t('Scan document'), 'scan document pdf', name, () => api.scanDocument());
      }
      if (ids.has(mac ? 'share' : 'pc-mac')) {
        const on = mac ? !!(s.sharing && s.sharing.on) : !!(s.pcScreen && s.pcScreen.mode && s.pcScreen.mode !== 'off');
        add(on ? t('Stop sharing') : t('Share screen'), 'share this screen present', name, () => (mac ? api.setSharing(!on) : api.setPcScreenMode(on ? 'off' : 'last')));
      }
      add(t('Disconnect'), 'disconnect device', name, () => (ph.connected && api.disconnectPhone ? api.disconnectPhone() : api.disconnect()));
    }

    // The other devices: only paired ones, never a new pairing. In Multi-device a connected one is picked.
    const pick = api.selectPeer || api.setActivePeer;
    const peers = (s.peers || []).filter((p) => p && p.state !== 'via');
    if (pick) for (const p of peers) if (p.connected && !p.selected) add(t('Use'), `use switch to device ${p.name}`, p.name, () => pick(p.id));
    const up = new Set(peers.filter((p) => p.connected).map((p) => p.id));
    for (const c of [ph.connected, s.client, s.peer]) if (c && linked) up.add(c.id || c.deviceId);
    const mine = !mac && s.paired && s.paired.macId;
    const known = new Set([mine, ...[].concat(mac && Array.isArray(s.paired) ? s.paired : [], s.guests || [], (s.guest && s.guest.hosts) || [], peers).map((d) => d.id)]);
    const near = (d, run) => { if (d && d.id && !up.has(d.id)) { up.add(d.id); add(t('Connect'), `connect to device ${d.name}`, d.name, run); } };
    for (const d of ph.nearby || []) if (!d.connected) near(d, () => api.connectPhone(d.id));
    for (const d of s.found || []) if (known.has(d.id)) near(d, () => (d.id === mine ? api.connectAgain() : api.pairWith ? api.pairWith(d.id) : api.connectGuest(d.id)));

    // TwinDesk itself.
    if (ids.has('files')) {
      if (!(window.TdModules && TdModules.off.includes('fileshelf'))) add(t('File Shelf'), 'open file shelf recent files', 'TwinDesk', () => api.showFileShelf());
      if (api.openReceivedFolder) add(t('Received files'), 'open received files folder downloads', t('Open'), () => api.openReceivedFolder());
    }
    const theme = (s.ui && s.ui.theme) || 'system';
    for (const [v, label] of [['light', t('look.light')], ['dark', t('look.dark')], ['system', t('System')]]) if (v !== theme) add(`${t('Theme')}: ${label}`, `${v} mode theme appearance`, 'TwinDesk', () => api.setLook({ theme: v }));
    if (UI.openPlugins && api.plugins) add(t('Plugins & Modules'), 'open plugins modules store', t('Open'), () => UI.openPlugins());
    add(t('Check now'), 'check for updates update version', t('Updates'), () => { api.checkUpdates(); UI.go('about'); });
    return out;
  }

  // Every setting on the pages in this window: each row's name (as shown, in this language), its
  // hint as the words to find it by. Read from the pages only when search opens, nothing kept.
  // Rows that are data (a file, a device: data-literal) or hidden under a switch that's off aren't.
  function settings(names) {
    const out = [];
    const seen = new Set();
    for (const [id, pageTitle] of Object.entries(names)) {
      const page = UI.pageEl ? UI.pageEl(id) : document.getElementById('page-' + id); // a page not built yet is built now (UI.lazyView)
      if (!page) continue;
      // Drawn first, as its closed settings view's rows are listed: drawing hides those that don't apply.
      if (UI.renderOf && page.querySelector('.feed-settings')) UI.renderOf(id);
      for (const row of page.querySelectorAll('.row')) {
        if (row.dataset.literal !== undefined) continue;
        let hidden = false;
        // A closed settings view (.feed-settings) doesn't count: picking the row opens it.
        for (let n = row; n && n !== page; n = n.parentElement) if (n.hidden && !n.classList.contains('feed-settings')) { hidden = true; break; }
        if (hidden) continue;
        const l = row.querySelector(':scope > .text > .label');
        const label = l && l.textContent.trim();
        if (!label || label.length > 80 || seen.has(id + '\n' + label)) continue;
        seen.add(id + '\n' + label);
        const h = row.querySelector(':scope > .text > .hint');
        const sw = row.querySelectorAll('input.switch');
        out.push({ t: label, k: h && !h.hidden ? h.textContent : '', id, row, pageTitle, isSetting: true, sw: sw.length === 1 && !sw[0].disabled ? sw[0] : null });
      }
    }
    return out;
  }

  // "turn off notifications": which way, and what of.
  function verb(q) {
    const low = q.toLowerCase();
    for (const [on, list] of [[true, ['turn on', 'switch on', 'enable', t('Turn on').toLowerCase()]], [false, ['turn off', 'switch off', 'disable', t('Turn off').toLowerCase()]]]) {
      for (const v of list) if (low.startsWith(v + ' ') && q.slice(v.length).trim()) return { on, q: q.slice(v.length).trim() };
    }
    return null;
  }
  // Its icon: the page's own, or what the command says it does.
  // Both in the pages' glass (ui-icons.js), with what has no drawing there as its sign on a glass square.
  const BLUE = ['#64d2ff', '#0a84ff'], GREY = ['#aeaeb2', '#6e6e76'], GREEN = ['#6be585', '#28a745'], AMBER = ['#ffc46b', '#f0803c'], RED = ['#ff8a80', '#ff3b30'], VIOLET = ['#c79bff', '#7a4dff'];
  const GLASS = { phone: ['phone', BLUE], system: ['display', BLUE], ring: ['bell', RED], lock: ['lock', GREY], sleep: ['moon', VIOLET], quiet: ['moon', VIOLET], send: ['files', BLUE], folder: ['folder', BLUE], shelf: ['folder', AMBER],
    link: ['link', BLUE], unlink: ['link', GREY], camera: ['camera', GREEN], doc: ['doc', AMBER], apps: ['apps', VIOLET], all: ['multi', BLUE], wifi: ['', BLUE], bluetooth: ['', BLUE], data: ['bars', GREEN], torch: ['', AMBER], sun: ['', AMBER], battery: ['battery6', GREEN] };
  const iconOf = (e) => {
    const box = UI.el('span', { class: 'search-ic', attrs: { 'aria-hidden': 'true' } });
    if (e.isCommand) {
      const line = UI.iconFor(e.t) || (e.where === t('Theme') || /mode theme/.test(e.k) ? 'sun' : 'all');
      const [name, [a, b]] = GLASS[line] || ['', GREY];
      box.append(UI.lineIcon(line));
      if (UI.glassIcon) UI.glassIcon(box, `linear-gradient(${a}, ${b})`, name);
      return box;
    }
    const d = UI.tabs.find((x) => x.id === e.id) || UI.tabs.find((x) => UI.baseOf(x) === e.id);
    box.append(d ? UI.icon(d.icon || d.id, 'line-ic') : UI.lineIcon(''));
    if (d && UI.glassIcon) UI.glassIcon(box, d.color || `linear-gradient(${GREY})`, d.icon || d.id);
    return box;
  };
  // A first character that keeps one kind only.
  const ONLY = {
    '>': ['Actions', (e) => e.isCommand], '@': ['Devices', (e) => e.isCommand && e.device],
    '#': ['Settings', (e) => !e.isCommand && !e.isPage], '/': ['Pages', (e) => e.isPage],
  };
  const isOn = (e) => (e.sw ? e.sw.checked : e.on); // undefined: not a switch
  // As a click on the setting's own switch, so its page does what it always does.
  const flip = (e) => { if (e.sw) { if (e.sw.isConnected && !e.sw.disabled) e.sw.click(); } else { e.on = !e.on; e.run(e.on); } };

  let open = null;
  function show() {
    if (open) { open.input.focus(); open.input.select(); return; }
    const { el } = UI;
    const all = entries();
    const input = el('input', { class: 'search-input', attrs: { type: 'search', placeholder: t('Search or run a command'), 'aria-label': t('Search'), spellcheck: 'false', autocomplete: 'off' } });
    const list = el('ul', { class: 'search-list', attrs: { role: 'listbox' } });
    const empty = el('p', { class: 'hint search-empty', text: t('Try “share pc audio to phone”, “dark mode” or “send a file”') });
    const foot = el('span', { class: 'search-foot', attrs: { 'data-literal': '' } });
    const kinds = el('span', { class: 'search-kinds' }, Object.entries(ONLY).map(([k, [name]]) => {
      const b = el('button', { attrs: { type: 'button', tabindex: '-1' } }, [el('kbd', { text: k }), el('span', { text: t(name) })]);
      b.onclick = () => { input.value = input.value[0] === k ? input.value.slice(1) : k + input.value.replace(/^[>@#/]/, ''); input.focus(); draw(); };
      b.dataset.k = k;
      return b;
    }));
    let found = [];
    let at = 0;
    let want = null; // "turn on …" / "turn off …"
    let sure = null; // the command Enter was pressed on once
    const pick = (e, other) => {
      if (isOn(e) !== undefined && (other || want || e.isCommand)) { flip(e); if (want) input.value = want.q; draw(e); return; }
      if (e.ask && sure !== e) { sure = e; mark(); return; }
      close();
      if (e.isCommand) { e.run(); return; }
      UI.peek(e.id); // a page hidden for now opens anyway (shared/ui-kinds.js), its switches greyed as before
      if (e.sec && UI.goSection) UI.goSection(e.id, e.sec); else UI.go(e.id);
      // A setting: scrolled to and lit up for a moment.
      if (e.row) setTimeout(() => {
        // In a page's settings (the gear, shared/ui-feed.js): opened first, else there's nothing to see.
        const settings = e.row.closest && e.row.closest('.feed-settings');
        if (settings && settings.hidden && settings.open) settings.open();
        if (UI.reveal) UI.reveal(e.row); // General shows one section at a time
        e.row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        e.row.classList.add('search-hit');
        setTimeout(() => e.row.classList.remove('search-hit'), 1600);
      }, 60);
    };
    const own = (e) => e.isPage || e.isSetting || e.isCommand; // already as shown, not a key to translate
    const mod = mac ? '⌘' : 'Ctrl ';
    const mark = () => {
      if (sure && sure !== found[at]) sure = null;
      [...list.children].forEach((li, i) => { li.classList.toggle('on', i === at); li.setAttribute('aria-selected', String(i === at)); if (i === at) li.scrollIntoView({ block: 'nearest' }); });
      const e = found[at];
      foot.hidden = !e;
      if (!e) return;
      const on = isOn(e);
      const turn = on ? t('Turn off') : t('Turn on');
      foot.textContent = sure ? t('Press Enter again') : on === undefined ? `↵ ${e.isCommand ? t('Run') : t('Open')}` : want || e.isCommand ? `↵ ${turn}` : `↵ ${t('Open')}   ${mod}↵ ${turn}`;
    };
    // keep: the entry to stay on, after its switch.
    const draw = (keep) => {
      const typed = input.value.trim();
      const only = ONLY[typed[0]];
      const q = only ? typed.slice(1).trim() : typed;
      for (const b of kinds.children) b.classList.toggle('on', !!only && b.dataset.k === typed[0]);
      const pool = only ? all.filter(only[1]) : all;
      const find = (x) => S.match(x, pool, (e) => (own(e) ? e.t : t(e.t)));
      want = verb(q);
      let hits = want ? find(want.q).filter((e) => isOn(e) === !want.on) : [];
      if (!hits.length) { want = null; hits = q ? find(q) : only ? pool : all.filter((e) => e.isCommand); } // nothing typed: what can be done now
      // Settings, features and pages first; the commands under them, always with room for four.
      const todo = hits.filter((e) => e.isCommand);
      const rest = hits.filter((e) => !e.isCommand).slice(0, only ? 60 : 12 - Math.min(4, todo.length));
      found = rest.concat(todo.slice(0, only ? 60 : q ? 12 - rest.length : 8));
      at = Math.max(0, found.indexOf(keep));
      sure = null;
      // A title over each group: a device's actions, TwinDesk's own, or all of the actions under what else was found.
      const group = (e) => (!e.isCommand ? '' : rest.length ? t('Actions') : e.device ? e.where : 'TwinDesk');
      list.replaceChildren(...found.map((e, i) => {
        const li = el('li', { class: `search-item${e.isCommand && i && i === rest.length ? ' search-cmds' : ''}`, attrs: { role: 'option' } }, [
          iconOf(e),
          el('span', { class: 'search-title', text: own(e) ? e.t : t(e.t), attrs: { 'data-literal': '' } }),
          el('span', { class: 'search-where', text: e.isPage ? t('Page') : e.isCommand ? e.where : e.pageTitle, attrs: { 'data-literal': '' } }),
          isOn(e) === undefined ? null : el('span', { class: 'search-where search-state', text: isOn(e) ? t('On') : t('Off'), attrs: { 'data-literal': '' } }),
        ]);
        const g = group(e);
        if (g && g === e.where) li.classList.add('said');
        if (g && (!i || g !== group(found[i - 1]))) { li.dataset.group = g; li.classList.add('search-first'); }
        li.onmousemove = () => { if (at !== i) { at = i; mark(); } };
        li.onclick = () => { at = i; pick(e); };
        return li;
      }));
      empty.hidden = !!found.length;
      empty.textContent = q ? t('Nothing found') : t('Try “share pc audio to phone”, “dark mode” or “send a file”');
      mark();
    };
    input.addEventListener('input', () => draw());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (found.length) { at = (at + 1) % found.length; mark(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (found.length) { at = (at - 1 + found.length) % found.length; mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); if (found[at] && !e.repeat && !e.isComposing) pick(found[at], mac ? e.metaKey : e.ctrlKey); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    const pop = el('div', { class: 'search-pop', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Search') } }, [
      el('div', { class: 'search-bar' }, [UI.icon('search'), input]),
      list, empty, el('div', { class: 'search-bottom' }, [kinds, foot]),
    ]);
    const overlay = el('div', { class: 'arrange-overlay search-overlay' }, [pop]);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    document.body.append(overlay);
    open = { overlay, input };
    input.focus();
    draw();
  }
  function close() {
    if (!open) return;
    open.overlay.remove();
    open = null;
  }
  UI.search = show;

  // ⌘K / Ctrl+K anywhere in the window.
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      if (e.target.closest?.('[data-recording]')) return;
      e.preventDefault();
      if (open) close(); else show();
    }
  }, true);

  // A glass pill in each page's header, level with its title: the magnifier and ⌘K (Ctrl K).
  function pill() {
    const b = UI.el('button', { class: 'search-pill', attrs: { 'aria-label': t('Search'), title: t('Search') } }, [
      UI.icon('search'),
      UI.el('span', { class: 'search-keys', attrs: { 'data-literal': '' } }, mac ? [UI.el('kbd', { text: '⌘' }), UI.el('kbd', { text: 'K' })] : [UI.el('kbd', { text: 'Ctrl' }), UI.el('kbd', { text: 'K' })]),
    ]);
    b.onclick = show;
    return b;
  }
  function place(head) {
    if (head.querySelector('.search-pill')) return;
    const titles = head.querySelector('.titles');
    if (titles) titles.after(pill()); else head.append(pill());
  }
  // A device's Overview hides its header (ui-device.css), its card first: the pill on a row of its
  // own at the top of the page.
  function above(hero) {
    const deck = hero.closest('.hg'); // a device's Home as cards (shared/ui-carddeck.js): above them
    const body = hero.closest('.device-page') && (deck ? deck.parentElement : hero.parentElement);
    if (!body || body.querySelector(':scope > .search-row')) return;
    body.prepend(UI.el('div', { class: 'search-row' }, [pill()]));
  }
  function all(root) {
    root.querySelectorAll('.page-head').forEach(place);
    root.querySelectorAll('.dv-hero').forEach(above);
  }
  function start() {
    all(document);
    const pages = document.getElementById('pages');
    if (pages) new MutationObserver(() => all(pages)).observe(pages, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
