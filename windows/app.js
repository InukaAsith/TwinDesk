// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Main window shell: sidebar + one page per registered tab (ui-*.js), pairing banner, accent
// rendering of the state pushed by main. Same structure and look as the Mac's.
'use strict';

(() => {
  const { el, api } = UI;
  const t = window.I18n.t;
  const $ = (id) => document.getElementById(id);
  const nav = $('nav');
  const pages = $('pages');
  const views = new Map(); // id -> { def, page, navBtn, stateEl, master, render }
  let current = null;

  // Sidebar groups: no headings, one icon column, a small gap between groups: the device and
  // Connection, the phone's own things, screens, input, sharing, media; Multi-device, General and
  // About below a line. ORDER places each tab (the tab files' own order is the fallback).
  const GROUP = { overview: 0, connection: 0, messages: 1, calls: 1, media: 1, papps: 1, mirror: 2, 'mac-pc': 2, 'pc-mac': 2, apps: 2, cursor: 3, keyboard: 3, remote: 3, gamepad: 3, deck: 3, activity: 4, clipboard: 4, notifications: 4, files: 4, pfiles: 4, mount: 4, audio: 5, camera: 5, controller: 5, rezume: 5, terminal: 5 };
  const ORDER = { overview: 0, connection: 1, messages: 5, calls: 6, media: 7, papps: 8, mirror: 10, 'mac-pc': 11, 'pc-mac': 12, apps: 13, cursor: 20, keyboard: 21, remote: 22, gamepad: 22.5, deck: 23, activity: 39, clipboard: 40, notifications: 41, files: 42, pfiles: 43, mount: 44, audio: 60, camera: 61, controller: 61.5, rezume: 62, terminal: 63, multi: 95, general: 100, about: 110 };
  // Older names for a page (saved in settings, sent by the tray or a popup).
  const ALIAS = { phone: 'overview' };
  const orderOf = (d) => ORDER[UI.baseOf(d)] ?? d.order ?? 50; // a kind's own version of a page (variantOf): the page's place
  let lastGroup;
  let gap = null; // the gap before the current group (hidden with the group: renderSidebar)
  for (const def of UI.arrangeOwn(UI.tabs.slice().sort((a, b) => orderOf(a) - orderOf(b)))) {
    if (def.navHidden) { // reached another way (the phone tile)
      views.set(def.id, UI.lazyView(def, buildPage, { navBtn: el('button'), stateEl: el('span') }));
      continue;
    }
    const group = GROUP[UI.baseOf(def)];
    const split = lastGroup !== undefined && group !== lastGroup;
    if (!def.bottom && split && nav.children.length) nav.append(gap = el('li', { class: 'gap', attrs: { role: 'presentation' } })); // a space
    lastGroup = group;
    if (def.bottom && !nav.querySelector('.sep')) nav.append(el('li', { class: 'sep', attrs: { role: 'presentation' } })); // one line above General and About
    const stateEl = el('span', { class: 'state' });
    const navLabel = el('span', { class: 'label', text: t(def.title) });
    const tile = el('span', { class: 'tile' }, [UI.icon(def.icon || def.id)]);
    UI.glassIcon(tile, def.color, def.icon || def.id);
    const navBtn = el('button', { class: 'nav-item', attrs: { role: 'tab', 'aria-controls': 'page-' + def.id } }, [
      tile,
      navLabel,
      stateEl,
    ]);
    navBtn.dataset.base = UI.baseOf(def);
    if (def.bottom) navBtn.dataset.bottom = '1';
    navBtn.onclick = () => show(def.id, true);
    nav.append(el('li', {}, [navBtn]));
    views.set(def.id, UI.lazyView(def, buildPage, { navBtn, stateEl, navLabel, gap }));
  }
  UI.arrangeHold(nav); // the person's own order, for the kind of device in session (shared/ui/ui-arrange.js)

  function buildPage(def) {
    const page = el('section', { class: 'page', id: 'page-' + def.id, hidden: true, attrs: { role: 'tabpanel' } });
    const headText = el('span', { text: t(def.heading || def.title) });
    const limitNote = def.macOnly ? UI.note('info', '') : null;
    const titles = el('div', { class: 'titles' }, [
      el('h1', {}, [headText, def.phase ? el('span', { class: 'pill muted', text: t('Phase {phase}', { phase: def.phase }) }) : null,
        def.tag ? el('span', { class: 'pill beta', text: t(def.tag) }) : null]),
      el('p', { text: t(def.desc || '') }),
    ]);
    let master = null;
    if (def.master) {
      master = UI.switch((v) => def.master.set(v), { label: t(def.title), disabled: !!def.master.disabled });
    }
    page.append(el('header', { class: 'page-head' }, [titles, master ? master.el : null]));
    // Over Bluetooth, a page that needs Wi-Fi (and doesn't move the session onto it) says so, with
    // the button that moves it there.
    const wifiNote = def.wifiOnly ? UI.wifiGate() : null;
    if (wifiNote) page.append(wifiNote.el);
    page.classList.toggle('free', FeatureArt.FREE.includes(def.id)); // works with nothing connected: its switches stay blue
    // Until it's turned on, an introduction in place of the settings (shared/ui/feature-art.js).
    const art = FeatureArt.has(def.id) ? FeatureArt.create(def.id, {
      color: def.color,
      keep: !def.master, // without a switch at the top, an introduction once
      inline: FeatureArt.OFF.includes(def.id), // empty while off: the picture under the page's own top
      onDismiss: () => UI.state && renderPage(views.get(def.id), UI.state),
    }) : null;
    if (art && !art.inline) page.append(art.el);
    const body = el('div', { class: 'page-body' }, limitNote ? [limitNote] : []);
    page.append(body);
    if (art && art.inline) page.append(art.el);
    pages.append(page);
    let render = () => {};
    try {
      render = def.build(body, page) || render;
    } catch (e) { // one tab that fails to build doesn't take the rest of the sidebar with it
      console.error('build ' + def.id + ':', e);
    }
    return { page, body, master, render, headText, limitNote, wifiNote, art };
  }

  // The session is through Bluetooth (pages that need Wi-Fi say so).
  const onBle = (s) => !!(s && s.net && s.net.transport === 'ble');

  // Something to work with: the other computer, or a phone.
  const linked = (s) => !!(s && ((s.link && s.link.state === 'connected') || (s.phone && s.phone.connected)));

  // Where to go when a page isn't there (hidden, or nothing connected): the device, else Connection.
  const home = (s) => (UI.ancsMode(s) ? 'ancs-home' : linked(s) ? 'overview' : views.has('home') ? 'home' : 'connection'); // nothing connected: Home (shared/ui/ui-home.js)

  // A web device's pages (shared/ui/ui-web.js) while its tile is picked (UI.webDev); any other page
  // goes back to the sidebar's own.
  function show(id, user) {
    id = UI.pick(ALIAS[id] || id); // the version for the device in session (shared/ui/ui-kinds.js)
    const want = views.get(id);
    if (want && want.def.web && !UI.webDev) id = 'web';
    else if (want && !want.def.web && !UI.WEB_KEEP.includes(want.def.id)) UI.webDev = null; // TwinDesk Web, AirPlay, General, About: both
    let v = views.get(id) || views.get(home(UI.state));
    if (UI.state && v.def.hidden && v.def.hidden(UI.state) && UI.tourPeek !== v.def.id) v = views.get(home(UI.state)) || v; // tourPeek: the tour shows it for now (shared/ui/ui-tour.js)
    if (current === v) {
      if (UI.state) { renderSidebar(UI.state); renderPage(v, UI.state); }
      return;
    }
    if (current) {
      current.page.hidden = true;
      current.navBtn.classList.remove('active');
      current.navBtn.setAttribute('aria-selected', 'false');
    }
    current = v;
    if (UI.state) renderSidebar(UI.state); // in or out of a web device's pages
    if (current !== v) return; // it sent us elsewhere (this page is hidden for the device now): that page is shown
    v.page.hidden = false;
    v.navBtn.classList.add('active');
    v.navBtn.setAttribute('aria-selected', 'true');
    $('content').scrollTop = 0;
    for (const t of $('phones').children) t.classList.toggle('active', t.dataset.connected === '1' && !UI.webDev);
    if (user) api.setTab(v.def.web ? 'web' : UI.baseOf(v.def)); // the family's id: a variant reopens as its own kind's page
    if (UI.state) renderPage(v, UI.state);
  }

  // Another page's settings shown elsewhere (Home's settings cards, shared/ui/ui-home.js) follow the state too.
  UI.rerender = () => { if (UI.state) render(UI.state); };
  UI.renderOf = (id) => { const v = views.get(id); if (v && UI.state) renderPage(v, UI.state); };
  function renderPage(v, s) {
    if (v.wifiNote) {
      const off = onBle(s);
      v.wifiNote.render(s, off);
      v.body.inert = off; // shown as it is; it works again on Wi-Fi
    }
    // macOnly: true = only with a Mac; 'linux' = everything but a Linux peer (Apps).
    const limited = !v.limitNote || !s.peer ? '' : v.def.macOnly === 'linux' ? (s.peer.os === 'linux' ? t('Not on Linux yet') : '') : UI.peer(s).limited;
    if (v.limitNote) v.limitNote.set(limited);
    if (v.master) {
      const d = v.def.master.disabled; // a boolean, or (s) => boolean
      v.master.disable(!!(typeof d === 'function' ? d(s) : d) || !!limited);
      const on = !limited && !!v.def.master.get(s);
      v.master.set(on);
      v.page.classList.toggle('off', !on);
    }
    if (v.art) { // while the page's switch is off; on a page without one, until dismissed
      let off = !v.def.master;
      try {
        if (v.def.master) off = !v.def.master.get(s);
      } catch (e) { /* its state isn't there yet */ }
      if (!off && v.art.seen) v.art.seen(); // turned on once: Share screen's introduction is done
      v.art.set(!limited && off);
      v.body.hidden = v.art.whole && !v.art.el.hidden;
    }
    try {
      v.render(s);
    } catch (e) {
      console.error('render ' + v.def.id + ':', e);
    }
    UI.fillTree(v.page); // device names in whatever the render wrote
  }

  function renderSidebar(s) {
    const l = s.link;
    const dot = l.state === 'connected' ? 'good' : l.state === 'identity_changed' ? 'bad'
      : (s.pairing || l.state === 'connecting' || l.state === 'reconnecting') ? 'warn' : '';
    const pDot = $('peer-dot'), pText = $('peer-text');
    if (pDot && pText) {
      pDot.className = 'dot ' + dot;
      let text = t('Not paired');
      if (l.state === 'connected') text = l.macName + (UI.via(s) !== 'Wi-Fi' ? ', ' + UI.via(s) : '') + (l.rtt != null ? ', ' + t('{value} ms', { value: l.rtt }) : '');
      else if (s.pairing) text = t('Pairing…');
      else if (l.state === 'connecting' || l.state === 'reconnecting') text = t('Reconnecting…');
      else if (l.state === 'identity_changed') text = t('Identity changed');
      pText.textContent = text;
      if (UI.steadyPeer) UI.steadyPeer(pDot, pText); // Connecting… holds a moment, no flicker (shared/ui/ui-focus.js)
    }
    if (UI.webDev && !UI.webDevOf(s)) UI.webDev = null; // forgotten meanwhile
    // A web device's pages: the line under TwinDesk is that device (shared/ui/ui-web.js).
    const wl = UI.webPeerLine && UI.webPeerLine(s);
    if (wl && pDot && pText) { pText.textContent = wl.text; pDot.className = `dot ${wl.dot}`; }
    renderPhones(s);
    renderPcs(s);
    if (UI.focusSidebar) UI.focusSidebar(s); // one device at the top, the others nearby in a line (shared/ui/ui-focus.js)
    UI.webTiles($('webdevs'), s, (devId) => {
      UI.webDev = devId;
      show('wd-overview', true); // its home
    });
    // Tabs that don't apply to the peer (a phone has no terminal or screen to share to it…). A web
    // device picked: its own pages, then TwinDesk Web, AirPlay & SMB, General and About.
    for (const v of views.values()) {
      const hide = UI.webDev ? !v.def.web && !UI.WEB_KEEP.includes(v.def.id)
        : !!v.def.web || (!!(v.def.hidden && v.def.hidden(s)) && UI.tourPeek !== v.def.id);
      if (v.navBtn.parentElement) v.navBtn.parentElement.hidden = hide;
      // Hidden for the device now in session: its version of this page (shared/ui/ui-kinds.js), else the start.
      if (hide && current === v) { const twin = UI.webDev ? v.def.id : UI.pick(v.def.id, s); show(twin !== v.def.id ? twin : home(s), false); }
    }
    // A group with every tab hidden takes its gap with it.
    for (const v of views.values()) if (v.gap) v.gap.hidden = [...views.values()].every((x) => x.gap !== v.gap || !x.navBtn.parentElement || x.navBtn.parentElement.hidden);
    const wdFirst = views.get('wd-overview'); // a web device's pages start the list: no gap above them
    if (wdFirst && wdFirst.gap) wdFirst.gap.hidden = wdFirst.gap.hidden || !!UI.webDev;
    for (const v of views.values()) {
      let b = v.def.badge ? v.def.badge(s) : v.def.phase ? 'P' + v.def.phase : '';
      if (b === 'on' && !linked(s) && !FeatureArt.FREE.includes(v.def.id)) b = 'warn'; // on, but nothing connected: it waits (yellow), it isn't working
      v.stateEl.className = 'state' + (b === 'on' ? ' on' : b === 'warn' ? ' warn' : '');
      v.stateEl.textContent = b === 'on' || b === 'warn' ? '' : b || '';
    }
  }

  // Paired phones nearby, above Overview: the phone's wallpaper, its name and the link. Clicking
  // one connects it (the computer steps aside); the connected one opens its page.
  let phonesKey = '';
  let assetsSeen = -1;
  // Paired computers nearby, under the phones (shared/ui/ui-look.js): click to connect.
  function renderPcs(s) {
    const near = new Set((s.found || []).map((d) => d.id));
    const live = s.link && s.link.state === 'connected' && s.peer && s.peer.os !== 'android' && s.peer.os !== 'ios' ? s.peer.id : '';
    const all = [
      ...(s.paired ? [{ id: s.paired.macId, name: s.paired.macName, os: s.paired.os, go: () => api.connectAgain() }] : []),
      ...(s.guests || []).map((g) => ({ id: g.id, name: g.name, os: g.os, go: () => api.connectGuest(g.id) })),
    ];
    const seen = new Set();
    const list = [];
    for (const x of all) {
      if (seen.has(x.id) || x.os === 'android' || x.os === 'ios') continue;
      seen.add(x.id);
      const connected = x.id === live;
      if (!connected && !near.has(x.id)) continue;
      const rtt = s.link && s.link.rtt;
      list.push({ ...x, connected, sub: connected ? (rtt != null ? t('{value} ms', { value: rtt }) : t('Connected')) : t('Nearby · Click to connect') });
    }
    UI.renderPcs($('pcs'), list, { open: () => show('overview', true), active: !UI.webDev });
  }

  function renderPhones(s) {
    const ph = s.phone || { nearby: [] };
    if (ph.assets !== assetsSeen) {
      assetsSeen = ph.assets;
      api.phoneAssets().then((a) => {
        UI.phoneAssets = a;
        UI.phoneWall = a.wallpaper ? 'url("' + a.wallpaper + '")' : '';
        phonesKey = '';
        if (UI.state) render(UI.state);
      }, () => {});
    }
    const info = ph.info || {};
    const colors = info.colors && info.colors.length ? info.colors : null;
    // The connected phone's line (ping, battery) changes often: written in place, the tiles (and
    // their wallpaper) built again only when something else changed, else they flicker.
    const subOf = (d) => (d.connected
      ? (ph.connected.rttMs != null ? t('{value} ms', { value: ph.connected.rttMs }) : t('Connected')) + (info.battery != null ? ', ' + info.battery + '%' + (info.charging ? ' ⚡' : '') : '')
      : ph.connecting && ph.connecting.id === d.id ? t('Connecting…') : t('Nearby · Click to connect'));
    const key = JSON.stringify([UI.webDev, ph.nearby, ph.connecting, ph.held, colors, UI.phoneWall ? UI.phoneWall.length : 0, current && current.def.id]);
    if (key === phonesKey) {
      ph.nearby.forEach((d, i) => {
        const sub = $('phones').children[i] && $('phones').children[i].querySelector('.phone-sub');
        if (sub) UI.phoneSub(sub, subOf(d));
      });
      return;
    }
    phonesKey = key;
    $('phones').replaceChildren(...ph.nearby.map((d) => {
      const wall = el('span', { class: 'phone-wall' }, [UI.icon('phone')]);
      if (d.connected && UI.phoneWall) wall.style.backgroundImage = UI.phoneWall;
      else if (d.connected && colors) wall.style.backgroundImage = 'linear-gradient(160deg, ' + colors.join(', ') + (colors.length === 1 ? ', ' + colors[0] : '') + ')';
      const sub = subOf(d);
      const b = el('button', { class: 'phone-tile' + (d.connected ? ' connected' : ''), title: d.connected ? d.name : t('Connect to {name}', { name: d.name }) }, [
        wall,
        el('span', { class: 'phone-text' }, [el('span', { class: 'phone-name', text: d.name }), UI.phoneSub(el('span', { class: 'phone-sub' }), sub)]),
        d.connected ? el('span', { class: 'dot good' }) : ph.connecting && ph.connecting.id === d.id ? el('span', { class: 'spin', attrs: { 'aria-hidden': 'true' } }) : null,
      ]);
      b.dataset.id = d.id; // shared/ui/ui-focus.js
      b.dataset.connected = d.connected ? '1' : '';
      b.classList.toggle('active', !!d.connected && !UI.webDev);
      b.onclick = () => (d.connected ? show('overview', true) : api.connectPhone(d.id));
      return b;
    }));
  }

  function renderBanner(s) {
    const inv = !s.pairing && s.inviting;
    $('banner').hidden = !s.pairing && !inv;
    if (inv) { // this PC asked a phone to pair: it goes on there
      $('banner').classList.remove('failed');
      $('pair-title').textContent = t('Press Pair on {name}', { name: inv.name });
      $('pair-code-wrap').hidden = true;
      $('pair-match').hidden = true;
      $('pair-cancel').textContent = t('Cancel');
      $('pair-hint').textContent = t('TwinDesk on {name} asks to pair with this PC. Press Pair there, then compare the codes.', { name: inv.name });
      return;
    }
    const p = s.pairing;
    if (!p) return;
    $('banner').classList.toggle('failed', p.phase === 'failed');
    const host = p.role === 'host'; // another computer asks to pair with this PC
    $('pair-title').textContent = host ? t('{name} wants to pair', { name: p.macName }) : t('Pairing with {name}', { name: p.macName });
    $('pair-code-wrap').hidden = !p.code || !!p.wired; // on the USB cable: nothing to compare
    $('pair-code').textContent = p.code ? p.code.slice(0, 3) + ' ' + p.code.slice(3) : '';
    $('pair-match').hidden = host ? !p.code || p.allowed : p.phase !== 'code';
    $('pair-match').textContent = host ? t('Allow') : t('Codes match');
    $('pair-cancel').textContent = host ? t('Deny') : p.phase === 'failed' ? t('Close') : t('Cancel');
    const hints = {
      connecting: t('Connecting to {address}…', { address: p.address }),
      starting: t('Waiting for {name}…', { name: p.macName }),
      code: t('Check that {name} shows the same code, then click Codes match.', { name: p.macName }),
      waiting: t('Waiting for Allow on {name}…', { name: p.macName }),
      failed: p.error,
      request: p.wired ? (p.allowed ? t('Pairing…') : p.qr ? t('{name} scanned the QR code. Click Allow to pair.', { name: p.macName }) : t('{name} is on the USB cable. Click Allow to pair.', { name: p.macName })) : !p.code ? t('Waiting for the code…') : p.allowed ? t('Waiting for {name}…', { name: p.macName }) : t('Check that {name} shows the same code, then click Allow.', { name: p.macName }),
    };
    $('pair-hint').textContent = hints[p.phase] || '';
  }

  $('content').append(UI.setup.page); // Setup screen in place of the tabs while something isn't ready

  // Titles name what is connected: the Display tabs and every
  // direction card title follow the peer.
  let peerKey = '';
  UI.pageBuilt = () => { peerKey = ''; if (UI.state) renderPeer(UI.state); }; // a page built later (UI.lazyView) gets the names too
  function renderPeer(s) {
    const p = UI.peer(s);
    const key = p.toMe + '|' + p.fromMe + '|' + p.os;
    if (key === peerKey) return;
    peerKey = key;
    // The Display tabs keep their names (Receive screen / Share screen); headings name the peer.
    const heads = { 'mac-pc': t('{device} on {host}', { device: p.Name, host: p.me }), 'pc-mac': t('{device} on {host}', { device: p.me, host: p.name }) }; // as the Mac: "Inuka on Inukas-MBA"
    for (const [id, text] of Object.entries(heads)) {
      const v = views.get(id);
      if (v && v.built) v.headText.textContent = text.charAt(0).toUpperCase() + text.slice(1); // "this device on…" as a title // one built later gets it then (UI.pageBuilt)
    }
    for (const e of document.querySelectorAll('[data-dir="m2p"]')) e.textContent = p.toMe;
    for (const e of document.querySelectorAll('[data-dir="p2m"]')) e.textContent = p.fromMe;
    // Sentences and route heads with the real name ({name}, {the}, {them}).
    const sp = UI.sidePeer ? UI.sidePeer(p) : p;
    for (const e of document.querySelectorAll('[data-peer]')) {
      if (!e.closest('[data-literal]')) { const named = UI.namedHere && UI.namedHere(e); const filled = t(e.dataset.peer, named ? p : sp); const txt = !named && UI.sideText ? UI.sideText(filled, sp) : filled; e.textContent = e.parentElement && e.parentElement.tagName === 'H1' ? txt.charAt(0).toUpperCase() + txt.slice(1) : txt; } // this device, the other device; Connection keeps names
    }
    for (const e of document.querySelectorAll('[data-os="peer"]')) e.className = 'os-ico ' + UI.osClass(p.ico || p.os);
    for (const e of document.querySelectorAll('.route')) e.setAttribute('aria-label', [...e.querySelectorAll('.nm')].map((n) => n.textContent).join(t(' to ')));
  }

  let wasLinked = null;
  function render(s) {
    UI.state = s;
    UI.look(s.look); // the accent colour (shared/ui/ui-look.js)
    // Something just connected while Connection is open: its Overview.
    const now = linked(s);
    if (wasLinked === false && now && current && current.def.id === 'connection' && !s.pairing) show('overview', false);
    wasLinked = now;
    document.body.classList.toggle('no-peer', !linked(s)); // switches of what needs a device can't be changed (shared/ui/feature-art.js)
    renderPeer(s);
    if (UI.portablePill) UI.portablePill(s); // TwinDesk Portable: PORTABLE · LIMITED / FULL beside the name (shared/ui/ui-portable.js)
    UI.setup.render(s);
    UI.fillTree(UI.setup.page);
    pages.hidden = !UI.setup.page.hidden;
    renderSidebar(s);
    renderBanner(s);
    if (current) renderPage(current, s);
  }

  $('pair-match').onclick = () => (UI.state && UI.state.pairing && UI.state.pairing.role === 'host' ? api.respondPair(true) : api.confirmCode());
  $('pair-cancel').onclick = () => api.cancelPair();
  PairPop.attach($('banner'), $('pair-match')); // the popup over the window, Allow there presses this one
  window.addEventListener('macshare-go', (e) => show(e.detail, true));
  api.onGo((to) => { const tab = UI.trayGo(to); return typeof tab === 'string' && views.has(ALIAS[tab] || tab) && show(tab, true); });

  // ↑/↓ move between tabs while the sidebar has focus.
  nav.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const ids = [...views.keys()].filter((id) => { const v = views.get(id); return !v.def.navHidden && !(v.def.hidden && UI.state && v.def.hidden(UI.state)); });
    const i = ids.indexOf(current.def.id) + (e.key === 'ArrowDown' ? 1 : -1);
    const next = ids[(i + ids.length) % ids.length];
    show(next, true);
    views.get(next).navBtn.focus();
  });

  // Relative times ("2 min ago") age without a state push.
  setInterval(() => UI.state && current && renderPage(current, UI.state), 15000);

  api.onState(render);
  api.getState().then((s) => {
    UI.state = s;
    show((s.ui && s.ui.tab) || home(s), false);
    if (window.Tour) Tour.maybe(s); // new here: the tour, once; after an update: What's new (shared/ui/ui-tour.js). Before render: a page that throws can't keep it away
    render(s);
  }).finally(Boot.done); // the loading picture (shared/ui/boot.css) goes
})();
