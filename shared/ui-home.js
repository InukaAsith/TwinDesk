// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Home (Mac, Windows, Linux; one-to-one and Multi-device): the first page with nothing connected. A short,
// calm page of cards, a deck (shared/ui-carddeck.js) to arrange like the Deck's tiles: Customize Home (the
// link at the bottom, a right-click, or Cmd/Ctrl+E) moves and resizes cards, Add card brings in more:
//   Connect: This computer (its desktop picture, its name; where it can be found, which opens General ›
//     Network and Bluetooth), Nearby devices, Paired devices, New devices, Pair a phone, TwinDesk Web devices;
//   TwinDesk: Explore, Share without connecting, Get started, and the switches of TwinDesk Web,
//     Multi-device and AirPlay & SMB;
//   Settings: any card of General, TwinDesk Web, AirPlay & SMB or Multi-device, each with the settings
//     picked for it, in the order picked (its … menu, Edit settings).
// Forget, addresses and the rest stay on Connection. With a device connected, Home is that device's own
// page (its Overview, titled Home), a deck too, with any page's settings to add. General › Startup › Open
// TwinDesk to: Home or Connection; the Home module off (General › Modules): no Home, TwinDesk opens to
// Connection.
'use strict';

(function () {
  const { el } = UI;
  const tr = (s, v) => I18n.t(s, v);
  const get = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* this time only */ } };
  const icon = (name, size = 18) => { const s = el('span', { class: 'hm-ic' }); s.innerHTML = window.TwinFeatures ? TwinFeatures.ICON(name, size) : ''; return s; };
  const homeOn = !(window.TdModules && TdModules.pageOff(TdModules.off || [], 'home'));
  const me = (s) => (s && (s.macName || s.pcName || s.name)) || tr('This computer');

  // Each device's own page is Home while it's connected: one Home in the sidebar, at the top.
  const COLOR = { web: '#30d5c8,#0a9396', multi: '#bf5af2,#8944ab', about: '#8e8e93,#48484a' };
  const HOME = 'linear-gradient(#aeaeb2, #636366)'; // Home: grey, a device's own Home too
  for (const d of UI.tabs) {
    if (homeOn && UI.baseOf(d) === 'overview') { d.title = 'Home'; d.heading = 'Home'; d.color = HOME; }
    if (COLOR[d.id]) d.color = `linear-gradient(${COLOR[d.id].split(',').join(', ')})`;
  }

  // Connected once (here, ever): Get started is done.
  const USED = 'td.home.used';
  setInterval(() => { if (get(USED) !== '1' && UI.anyConnected(UI.state)) put(USED, '1'); }, 2000);

  // General › Startup: the page TwinDesk opens to with nothing connected.
  const START = 'td.home.start';
  UI.startRow = () => {
    if (!homeOn) return null;
    const seg = UI.segmented([{ value: 'home', label: tr('Home') }, { value: 'connection', label: tr('Connection') }], (v) => { put(START, v); seg.set(v); });
    seg.set(get(START) === 'connection' ? 'connection' : 'home');
    return UI.row(tr('Open TwinDesk to'), tr('While nothing is connected'), [seg.el]);
  };
  let opened = false; // the first time Home shows at start: Connection instead, if that's the choice

  // Pieces: a card (a title, an optional line, its rows), a row that opens something, a device row.
  const card = (title, sub, kids, cls = '') => el('section', { class: `card hm-card ${cls}`.trim() }, [
    el('header', { class: 'hm-head' }, [el('h3', { text: title }), sub ? el('p', { text: sub }) : null]), ...kids]);
  const text = (title, sub) => el('span', { class: 'hm-t' }, [el('b', { text: title }), sub ? el('small', { text: sub }) : null]);
  const link = (ic, title, go, sub) => {
    const b = el('button', { class: 'hm-link' }, [ic ? el('span', { class: 'hm-tile' }, [icon(ic)]) : null, text(title, sub), icon('next', 16)]);
    b.onclick = go;
    return b;
  };
  const device = (ic, title, sub, action) => el('div', { class: 'hm-dev' }, [el('span', { class: 'hm-tile' }, [icon(ic)]), text(title, sub), action]);
  const waiting = (title) => device('search', title, '', el('span', { class: 'hm-spin', attrs: { 'aria-hidden': 'true' } }));

  // General › Network and Bluetooth, scrolled to and lit up for a moment.
  const toBluetooth = () => {
    UI.go('general');
    setTimeout(() => {
      const g = UI.pageEl ? UI.pageEl('general') : document.getElementById('page-general');
      const t = g && [...g.querySelectorAll('.card-title')].find((x) => /Bluetooth/i.test(x.textContent));
      const box = t && t.closest('.card-wrap');
      if (!box) return;
      box.scrollIntoView({ block: 'start', behavior: 'smooth' });
      box.classList.add('search-hit');
      setTimeout(() => box.classList.remove('search-hit'), 1600);
    }, 80);
  };

  // The devices TwinDesk knows: the sidebar's own tiles (phones, paired computers, Multi-device's
  // nearby), the same click as there; and computers nearby not paired yet (s.found), with Pair.
  const OS = { mac: 'Mac', win: 'Windows PC', windows: 'Windows PC', linux: 'Linux PC' };
  function devices(s, which) {
    const out = [];
    if (which !== 'found') {
      for (const b of document.querySelectorAll('#sidebar .phone-tile')) {
        if (b.classList.contains('tour-demo') || b.classList.contains('web-tile') || !b.querySelector('.phone-name')) continue;
        const computer = b.classList.contains('pc-tile') || b.classList.contains('computer');
        out.push({ name: b.querySelector('.phone-name').textContent, sub: (b.querySelector('.phone-sub') || {}).textContent || '', ic: computer ? 'laptop' : 'android', label: 'Connect', go: () => b.click() });
      }
    }
    if (which !== 'paired') {
      const named = new Set(out.map((x) => x.name));
      for (const d of (s && Array.isArray(s.found) ? s.found : [])) {
        if (!d || !d.name || named.has(d.name)) continue;
        out.push({ name: d.name, sub: tr(OS[d.os] || 'Computer'), ic: 'laptop', label: 'Pair', go: () => (UI.api.pairWith ? UI.api.pairWith(d.id) : UI.api.pair && UI.api.pair(d.id, d.address)) });
      }
    }
    return out;
  }
  // A list of devices that follows the state; a click shows a spinner for a moment.
  // Paired devices is on Home (and has some): Nearby leaves them to it, so none shows twice.
  const pairedShown = (s) => !!document.querySelector('#page-home .hg-card[data-id="paired"]') && devices(s, 'paired').length > 0;
  function deviceList(which, empty) {
    const box = el('div', { class: 'hm-list' });
    const busy = {};
    let key = '';
    const paint = (s) => {
      const items = devices(s, which === 'all' && pairedShown(s) ? 'found' : which);
      const now = Date.now();
      const k = JSON.stringify(items.map((x) => [x.name, x.sub, x.label, (busy[x.name] || 0) > now]));
      if (k === key) return;
      key = k;
      if (!items.length) { box.replaceChildren(waiting(tr(empty))); return; }
      box.replaceChildren(...items.slice(0, 6).map((x) => {
        const b = UI.button(tr(x.label), () => {
          busy[x.name] = Date.now() + 8000;
          key = '';
          paint(UI.state);
          setTimeout(() => { key = ''; paint(UI.state); }, 8100);
          x.go();
        }, 'small' + (x.label === 'Pair' ? ' primary' : ''));
        return device(x.ic, x.name, x.sub, (busy[x.name] || 0) > now ? el('span', { class: 'hm-spin', attrs: { 'aria-label': tr('Connecting…') } }) : b);
      }));
    };
    return { el: box, paint };
  }

  // Home's own cards: id -> { name, group, make() -> { el, paint(s) } }.
  const OWN = {
    me: { name: 'This computer', group: 'Connect', wide: true, make() {
      const pic = el('div', { class: 'hm-wall' }, [icon('laptop', 28)]);
      const name = el('b', { class: 'hm-me-name' });
      const kind = el('small', { class: 'hm-me-kind', text: tr(/^Mac/.test(navigator.platform) ? 'Mac' : /Win/.test(navigator.platform) ? 'Windows PC' : 'Linux PC') });
      // On the right, as a figure: Discoverable, On this network; a click opens Network and Bluetooth.
      const disc = el('button', { class: 'hm-disc' }, [el('span', { class: 'hm-tile' }, [icon('link')]),
        el('span', { class: 'hm-t' }, [el('small', { text: tr('Discoverable') }), el('b', { class: 'hm-disc-v' }), el('small', { class: 'hm-disc-s' })]), icon('next', 14)]);
      // Computers on this network (any network nearby with Bluetooth with computers); phones on any network
      // nearby too while Bluetooth with phones is on (General › Network and Bluetooth).
      const discV = disc.querySelector('.hm-disc-v');
      const discS = disc.querySelector('.hm-disc-s');
      const mac = /^Mac/.test(navigator.platform);
      const where = (s) => {
        const n = (s && s.net) || {};
        const phones = mac ? n.ble === true : n.ble !== false;
        const pcs = n.blePc === true;
        discV.textContent = phones && pcs ? tr('On any network nearby') : tr('On this network');
        discS.textContent = phones && !pcs ? tr('Phones on any network nearby') : pcs && !phones ? tr('Computers on any network nearby') : '';
        discS.hidden = !discS.textContent;
      };
      disc.onclick = toBluetooth;
      let wallAt = 0;
      const wall = () => {
        if (!UI.api.wallpaper || Date.now() - wallAt < 300000) return;
        wallAt = Date.now();
        UI.api.wallpaper().then((url) => {
          if (!url) return;
          const img = el('img', { attrs: { src: url, alt: '' } });
          pic.replaceChildren(img);
        }, () => {});
      };
      return { el: el('section', { class: 'card hm-card hm-me' }, [pic, el('div', { class: 'hm-me-t' }, [name, kind]), disc]),
        paint: (s) => { name.textContent = me(s); where(s); wall(); } };
    } },
    nearby: { name: 'Nearby devices', group: 'Connect', make() {
      const list = deviceList('all', 'Looking for devices…');
      const all = link('', tr('All devices'), () => UI.go('connection'));
      all.classList.add('hm-anchor'); // at the foot of the card, however few devices
      return { el: card(tr('Nearby devices'), '', [list.el, all]), paint: list.paint };
    } },
    paired: { name: 'Paired devices', group: 'Connect', make() {
      const list = deviceList('paired', 'No paired devices yet');
      const c = card(tr('Paired devices'), '', [list.el]);
      // Nothing paired yet: no card (Pair a phone and Nearby are the start); it comes with the first.
      return { el: c, paint: (s) => { list.paint(s); c.hidden = !devices(s, 'paired').length; } };
    } },
    found: { name: 'New devices', group: 'Connect', make() {
      const list = deviceList('found', 'Looking for computers…');
      return { el: card(tr('New devices'), tr('Computers nearby, not paired yet'), [list.el]), paint: list.paint };
    } },
    pair: { name: 'Pair a phone', group: 'Connect', make() {
      const qr = el('div', { class: 'hm-qr' });
      let until = 0;
      let busy = false;
      const paint = () => {
        if (busy || Date.now() < until - 5000 || !UI.api.qrPair) return;
        busy = true;
        UI.api.qrPair().then((v) => {
          busy = false;
          if (!v || !v.url) { qr.replaceChildren(icon('qr', 36)); until = Date.now() + 15000; return; }
          qr.replaceChildren(Qr.canvas(v.url, 132));
          until = v.until || Date.now() + 120000;
        }, () => { busy = false; until = Date.now() + 15000; });
      };
      const c = card(tr('Pair a phone'), tr('Scan with the TwinDesk app or the iPhone camera'), [el('div', { class: 'hm-pair' }, [qr])]);
      c.dataset.room = '1';
      return { el: c, paint };
    } },
    webdevs: { name: 'TwinDesk Web devices', group: 'Connect', make() {
      const box = el('div', { class: 'hm-list' });
      let key = '';
      const paint = (s) => {
        const w = (s && s.web) || { devices: [] };
        const tiles = [...document.querySelectorAll('#webdevs .web-tile')];
        const k = JSON.stringify([!!w.running, tiles.map((b) => b.textContent)]);
        if (k === key) return;
        key = k;
        if (!w.running) { box.replaceChildren(device('globe', tr('TwinDesk Web is off'), '', UI.button(tr('Open'), () => UI.go('web'), 'small'))); return; }
        if (!tiles.length) { box.replaceChildren(waiting(tr('No browsers connected'))); return; }
        box.replaceChildren(...tiles.map((b) => device('globe', b.querySelector('.phone-name').textContent, (b.querySelector('.phone-sub') || {}).textContent || '', UI.button(tr('Open'), () => b.click(), 'small'))));
      };
      return { el: card(tr('TwinDesk Web devices'), '', [box, Object.assign(link('', tr('Manage TwinDesk Web'), () => UI.go('web')), { className: 'hm-link hm-anchor' })]), paint };
    } },
    explore: { name: 'Explore TwinDesk', group: 'TwinDesk', make() {
      const F = window.TwinFeatures;
      const kinds = F ? F.KINDS.map(([k, name, ic]) => {
        const b = el('button', { class: 'hm-kind' }, [el('span', { class: 'hm-kind-ic' }, [icon(ic, 26)]), el('span', { text: tr(name) })]);
        b.onclick = () => UI.explore(k);
        return b;
      }) : [];
      const c = card(tr('Explore TwinDesk'), tr('What each device can do'), [el('div', { class: 'hm-kinds' }, kinds)]);
      c.dataset.room = '1';
      return { el: c, paint() {} };
    } },
    share: { name: 'Share without connecting', group: 'TwinDesk', make() {
      return { el: card(tr('Share without connecting'), '', [
        link('qr', tr('Share by QR code'), () => UI.api.qrShare && UI.api.qrShare({ op: 'window' })),
        link('folder', tr('File Shelf'), () => UI.api.showFileShelf && UI.api.showFileShelf('shelf')),
        link('globe', tr('TwinDesk Web'), () => UI.go('web')),
      ]), paint() {} };
    } },
    start: { name: 'Get started', group: 'TwinDesk', make() {
      const c = card(tr('Get started'), '', [
        link('play', tr('Show me around'), () => window.Tour && Tour.start()),
        link('check', tr('Set up TwinDesk'), () => window.TwinWelcome && TwinWelcome.start()),
      ]);
      return { el: c, paint() { c.hidden = get(USED) === '1'; } };
    } },
  };

  // The switches of the pages that work without a device: TwinDesk Web, Multi-device, AirPlay & SMB.
  // Read when Home lays out (those pages' scripts load after this one).
  const SWITCHED = ['web', 'multi', 'airplay'];
  const addSwitches = () => { for (const id of SWITCHED) {
    const def = UI.tabs.find((d) => d.id === id);
    if (!def || !def.master || OWN['sw:' + id]) continue;
    OWN['sw:' + id] = { name: def.title, group: 'TwinDesk', make() {
      const sw = UI.switch((v) => def.master.set(v), { label: tr(def.title) });
      return { el: card(tr(def.title), '', [el('div', { class: 'hm-dev' }, [el('span', { class: 'hm-tile' }, [icon(id === 'multi' ? 'monitor' : id === 'web' ? 'globe' : 'screen')]), text(tr('Turned on')), sw.el]),
        link('', tr('Open {page}', { page: tr(def.title) }), () => UI.go(id))]),
      paint: (s) => { try { sw.set(!!def.master.get(s)); } catch (_) { /* its state isn't there yet */ } } };
    } };
  } };

  // The pages whose settings cards Home can have: those that work without a device.
  const SOURCES = [['general', 'General'], ['web', 'TwinDesk Web'], ['airplay', 'AirPlay & SMB'], ['multi', 'Multi-device']];

  // The layout Home starts with: 12 columns; the same gap everywhere, both sides ending level.
  // Rows of 29 px (two of them and the gap between, 72 px): heights in finer steps.
  // Explore turned off (General › Modules): no card for it either.
  if (window.TdModules && TdModules.pageOff(TdModules.off || [], 'explore')) delete OWN.explore;

  const SIZE = { me: [12, 3], nearby: [6, 6], pair: [6, 6], explore: [7, 6], share: [5, 6], start: [12, 4], paired: [12, 5], found: [6, 6], webdevs: [6, 6] };
  const SHOWN = ['me', 'nearby', 'paired', 'pair', 'explore', 'share', 'start'];
  if (!OWN.explore) SIZE.share = [12, 6]; // the row Explore shared, to itself

  UI.tab({
    id: 'home',
    order: -1,
    group: 0,
    icon: 'overview',
    title: 'Home',
    heading: 'Connect a device to get started',
    desc: 'Pick a device nearby, or pair a new one.',
    color: HOME,
    hidden: (s) => UI.anyConnected(s) || !!UI.preview, // a device's own Home then (and in Explore's preview, the kind's)
    build(body, page) {
      let deck = null;
      // Made the first time Home shows (the pages' switches and settings are read then).
      const make = () => {
        addSwitches();
        const own = Object.entries(OWN).map(([id, c]) => {
          const m = c.make();
          const [w, h] = SIZE[id] || [6, 4];
          return { id, title: tr(c.name), el: m.el, paint: m.paint, w, h, hidden: !SHOWN.includes(id), group: tr(c.group) };
        });
        deck = UI.cardDeck({ page, body, key: 'td.home.grid5', own, row: 29, maxH: 14, sources: () => SOURCES.filter(([p]) => UI.tabs.some((d) => d.id === p)), label: 'Customize Home' });
        deck.fill();
      };
      return (s) => {
        if (!opened) { opened = true; if (get(START) === 'connection') { UI.go('connection'); return; } }
        if (!deck) make();
        deck.render(s);
      };
    },
  });
})();
