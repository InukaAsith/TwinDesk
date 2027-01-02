// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Home (Mac, Windows, Linux; one-to-one and Multi-device): the first page with nothing connected. A short,
// calm page of cards, a deck (shared/ui/ui-carddeck.js) to arrange like the Deck's tiles: Customize Home (the
// link at the bottom, or Cmd/Ctrl+E) moves and resizes cards, Add card brings in more:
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
  // The same in colour, as the pages' own icons are (shared/ui/ui-icons.js), on a card's tile. One without a picture stays a line.
  const BLUE = '#64d2ff,#0a84ff';
  const LOOK = { android: ['android', '#8df07a,#1fae5b'], iphone: ['iphone', BLUE], phone: ['phone', BLUE], laptop: ['display', BLUE], monitor: ['multi', '#5e5ce6,#3634a3'], tv: ['tv', '#bf5af2,#8944ab'],
    globe: ['globe', '#6ff0c0,#1f8bff'], link: ['link', BLUE], send: ['files', BLUE], folder: ['folder', BLUE], clipboard: ['clipboard', '#64d2ff,#30b0c7'],
    activity: ['activity', '#bf5af2,#5e5ce6'], screen: ['receive', '#5ac8fa,#007aff'], qr: ['qr', '#7fb2ff,#6a4dff'], play: ['explore', '#ff6482,#ff2d55'], check: ['general', '#aeaeb2,#636366'] };
  const paintTile = (box, name, size) => {
    box.replaceChildren(icon(name === 'phone' ? 'android' : name, size)); // phone: which kind isn't known
    const look = LOOK[name];
    if (look && UI.glassIcon) UI.glassIcon(box, `linear-gradient(${look[1]})`, look[0]);
    return box;
  };
  const tile = (name, cls = 'hm-tile', size = 18) => paintTile(el('span', { class: cls }), name, size);
  const homeOn = !(window.TdModules && TdModules.pageOff(TdModules.off || [], 'home'));
  const me = (s) => (s && (s.macName || s.pcName || s.name)) || tr('This computer');

  // Each device's own page is Home while it's connected: one Home in the sidebar, at the top.
  const COLOR = { web: '#30d5c8,#0a9396', multi: '#5e5ce6,#3634a3', about: '#64d2ff,#0a84ff', cursor: '#c79bff,#7a4dff', camera: '#6be585,#28a745',
    apps: '#5ac8fa,#007aff', files: '#5ac8fa,#007aff' };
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
    const seg = UI.pictures([{ value: 'home', label: tr('Home') }, { value: 'connection', label: tr('Connection') }], (v) => { put(START, v); seg.set(v); }, tr('Open TwinDesk to'));
    seg.set(get(START) === 'connection' ? 'connection' : 'home');
    return UI.row(tr('Open TwinDesk to'), tr('While nothing is connected'), [seg.el]);
  };
  // Connect to a paired phone when it's nearby (shared/autophone.js), off at first.
  UI.autoPhoneRow = () => {
    const sw = UI.switch((v) => UI.api.setNet({ autoPhone: v }), { label: tr('Connect to a paired phone when it’s nearby') });
    const row = UI.row(tr('Connect to a paired phone when it’s nearby'), tr('On the same network, with a current TwinDesk on the phone. A phone you disconnect stays disconnected.'), [sw]);
    row.update = (s) => sw.set(!!(s.net && s.net.autoPhone));
    return row;
  };
  // How to connect over Bluetooth, under the Bluetooth switches (General, #768). Their rows say when Bluetooth is off or not allowed.
  UI.bluetoothGuideRow = () => {
    const steps = () => [
      tr('Turn on Bluetooth on both devices and keep them close to each other.'),
      tr('Turn on “{phones}” or “{computers}” above. On another computer, turn it on there too.', { phones: tr('Bluetooth with phones'), computers: tr('Bluetooth with computers') }),
      tr('Open TwinDesk on both and allow Bluetooth if it asks. On Android, that is Nearby devices.'),
      tr('Choose the other device under “{nearby}” on Home. Don’t pair it in the system’s Bluetooth settings.', { nearby: tr('Nearby devices') }),
      tr('Check that both show the same 6-digit code, and confirm. From then on they connect by themselves.'),
    ].map((x, i) => `${i + 1}. ${x}`).concat(tr('It isn’t there? Update TwinDesk on both devices, then open it again.')).join('\n');
    let open = false;
    const btn = UI.button(tr('Show'), () => { open = !open; paint(); }, 'small');
    const row = UI.row(tr('Bluetooth setup guide'), '', [btn]);
    const paint = () => {
      btn.textContent = open ? tr('Hide') : tr('Show');
      btn.setAttribute('aria-expanded', String(open));
      row.setHint(open ? steps() : tr('Connect without a network, step by step'));
      if (row.hint) row.hint.style.whiteSpace = 'pre-line';
    };
    paint();
    return row;
  };
  let opened = false; // the first time Home shows at start: Connection instead, if that's the choice

  // Pieces: a card (a title, an optional line, its rows), a row that opens something, a device row.
  const card = (title, sub, kids, cls = '') => el('section', { class: `card hm-card ${cls}`.trim() }, [
    el('header', { class: 'hm-head' }, [el('h3', { text: title }), sub ? el('p', { text: sub }) : null]), ...kids]);
  const text = (title, sub) => el('span', { class: 'hm-t' }, [el('b', { text: title }), sub ? el('small', { text: sub }) : null]);
  const link = (ic, title, go, sub) => {
    const b = el('button', { class: 'hm-link' }, [ic ? tile(ic) : null, text(title, sub), icon('next', 16)]);
    b.onclick = go;
    return b;
  };
  const device = (ic, title, sub, action) => el('div', { class: 'hm-dev' }, [tile(ic), text(title, sub), action]);
  const waiting = (title) => device('search', title, '', el('span', { class: 'hm-spin', attrs: { 'aria-hidden': 'true' } }));

  // General › Network and Bluetooth, scrolled to and lit up for a moment.
  const toBluetooth = () => {
    UI.go('general');
    setTimeout(() => {
      const g = UI.pageEl ? UI.pageEl('general') : document.getElementById('page-general');
      const t = g && [...g.querySelectorAll('.card-title')].find((x) => /Bluetooth/i.test(x.textContent));
      const box = t && t.closest('.card-wrap');
      if (!box) return;
      if (UI.reveal) UI.reveal(box);
      box.scrollIntoView({ block: 'start' });
      box.classList.add('search-hit');
      setTimeout(() => box.classList.remove('search-hit'), 1600);
    }, 80);
  };

  // Found nearby, each phone once. Two TwinDesk apps on one phone are two devices with one name and address, and what's
  // sent to that address reaches only one of them: a second row would do nothing. The paired ones stay.
  // TwinDesk 4: whether the screen's picture goes through TdStream or WebRTC. set(true) is WebRTC. On Share screen it's for
  // what this computer sends, on Receive screen for what it shows; either one's WebRTC counts. Render(webrtc, there).
  // TdStream's sign: a play button, and its glass behind it. In the colour of the text around it.
  UI.tdMark = (size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round" aria-hidden="true"><path d="M3.500 4.500v15L15 12z" opacity=".35"/><path d="M9.500 5.500v13L20.500 12z"/></svg>`;
  // Under the list of a page's sections, at the bottom of the window: what carries its picture. Only while it's TdStream.
  const powered = (row, on) => {
    const list = row.closest('.sections.tabs')?.querySelector('.sec-nav');
    if (!list) return;
    let p = list.querySelector('.td-by');
    if (!p && on) {
      p = UI.el('div', { class: 'td-by' });
      p.innerHTML = `<small></small><b data-literal>${UI.tdMark(21)}TdStream</b>`;
      p.firstChild.textContent = tr('Powered by');
      list.append(p);
    }
    if (p) p.hidden = !on;
  };
  UI.wayRow = (set) => {
    const pick = UI.segmented([{ value: false, label: 'TdStream' }, { value: true, label: 'WebRTC' }], (v) => { pick.set(v); set(v); });
    const row = UI.row(tr('Stream'), '', [pick]);
    row.render = (v, there) => {
      row.hidden = !there;
      pick.set(!!v);
      powered(row, there && !v);
      row.setHint(v ? tr('The way web browsers do it') : tr('TwinDesk’s own, the fastest. Where it can’t get through, WebRTC takes over'));
    };
    return row;
  };

  UI.foundOnce = (found, paired = new Set()) => {
    const at = (d) => (d && (d.os === 'android' || d.os === 'ios') && /^[\d.]+$/.test(d.address || '') ? JSON.stringify([d.os, d.name, d.address]) : '');
    const seen = new Set((found || []).filter((d) => at(d) && paired.has(d.id)).map(at));
    return (found || []).filter((d) => {
      const k = at(d);
      if (!k || paired.has(d.id)) return true;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  // Multi-device's map holds 10 devices (shared/layout.js MAX_CELLS): one more pairs and connects, and isn't on it.
  const MAP_MOST = 10;
  UI.mapFull = (s, id) => {
    const cells = (s && s.layout && s.layout.cells) || {};
    return Object.keys(cells).length >= MAP_MOST && !(id && cells[id]);
  };
  UI.mapFullRow = () => {
    const r = UI.row(tr('The Multi-device map is full ({count} devices)', { count: MAP_MOST }), tr('A new device can pair, but it won’t be on the map. Forget one you don’t use first.'), [], { literal: true });
    r.hint.classList.add('bad');
    return r;
  };
  // A Pair button: with the map full the first press asks, the second pairs.
  let sure = '';
  UI.pairButton = (label, s, dev, run, cls) => {
    const full = UI.mapFull(s, dev.id);
    const b = UI.button(full && sure === dev.id ? tr('Pair anyway') : label, () => {
      if (full && sure !== dev.id) { sure = dev.id; b.textContent = tr('Pair anyway'); return; }
      sure = '';
      run();
    }, cls);
    return b;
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
        out.push({ name: b.querySelector('.phone-name').textContent, sub: (b.querySelector('.phone-sub') || {}).textContent || '', ic: computer ? 'laptop' : 'phone', label: 'Connect', go: () => b.click() });
      }
    }
    if (which !== 'paired') {
      // Not twice: a device already among the paired (the sidebar's tiles, the one kept at the top) isn't new.
      const named = new Set([...out.map((x) => x.name), ...[...document.querySelectorAll('#sidebar .phone-tile .phone-name')].map((n) => n.textContent.trim()),
        ...(UI.focus && UI.focus.away(s) ? [UI.focus.away(s).name] : [])]);
      for (const d of UI.foundOnce(s && Array.isArray(s.found) ? s.found : [])) {
        if (!d || !d.name || named.has(d.name)) continue;
        out.push({ name: d.name, sub: tr(OS[d.os] || 'Computer'), ic: 'laptop', label: 'Pair', go: () => (UI.mapFull(s, d.id) ? UI.go('connection') : UI.api.pairWith ? UI.api.pairWith(d.id) : UI.api.pair && UI.api.pair(d.id, d.address)) });
      }
    }
    return out;
  }
  // A list of devices that follows the state; a click shows a spinner for a moment.
  function deviceList(which, empty) {
    const box = el('div', { class: 'hm-list' });
    const busy = {};
    let key = '';
    const paint = (s) => {
      const items = devices(s, which);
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
    // The device last connected, while it's away (shared/ui/ui-focus.js): when it was last seen, Connect (or
    // Wake), and what waits for it here. Nothing away: no card.
    away: { name: 'Last connected', group: 'Connect', make() {
      const pic = el('span', { class: 'hm-tile hm-away-ic' });
      const name = el('b', { class: 'hm-me-name' });
      const when = el('span', { class: 'hm-me-kind' });
      const acts = el('div', { class: 'hm-away-acts' });
      const rows = el('div', { class: 'hm-list' });
      const c = el('section', { class: 'card hm-card hm-away' }, [
        el('div', { class: 'hm-away-top' }, [pic, el('div', { class: 'hm-me-t' }, [name, when]), acts]), rows]);
      let key = '';
      const paint = (s) => {
        const f = UI.focus && UI.focus.away(s);
        c.hidden = !f;
        if (!f) { key = ''; return; }
        const box = (s.files && Array.isArray(s.files.outbox) ? s.files.outbox : []);
        const k = JSON.stringify([f.id, f.name, f.kind, f.state, UI.focus.ago(f.at), box.length]);
        if (k === key) return;
        key = k;
        paintTile(pic, f.kind === 'computer' ? 'laptop' : f.kind === 'tv' ? 'tv' : f.kind === 'ios' ? 'iphone' : 'android', 22);
        name.textContent = f.name;
        when.textContent = f.state === 'nearby' ? tr('Nearby, not connected') : tr('Away, last seen {when}', { when: UI.focus.ago(f.at) });
        const side = [...document.querySelectorAll('#phones .phone-tile, #pcs .phone-tile')].find((b) => ((b.querySelector('.phone-name') || {}).textContent || '').trim() === f.name);
        const btns = [];
        if (side) btns.push(UI.button(tr('Connect'), () => side.click(), 'small primary'));
        else if (f.kind === 'computer' && UI.api.wakePeer) btns.push(UI.button(tr('Wake'), () => UI.api.wakePeer(), 'small'));
        btns.push(UI.button(tr('Not now'), () => UI.focus.letGo(), 'small'));
        acts.replaceChildren(...btns);
        const list = [];
        if (box.length) list.push(link('send', box.length === 1 ? tr('1 send waiting') : tr('{n} sends waiting', { n: box.length }), () => UI.go('files')));
        list.push(link('clipboard', tr('Clipboard history'), () => UI.go('clipboard')));
        if (UI.tabs.some((d) => d.id === 'activity')) list.push(link('activity', tr('Activity'), () => UI.go('activity')));
        rows.replaceChildren(...list);
      };
      return { el: c, paint };
    } },
    me: { name: 'This computer', group: 'Connect', wide: true, make() {
      const pic = el('div', { class: 'hm-wall' }, [icon('laptop', 28)]);
      const name = el('b', { class: 'hm-me-name' });
      const kind = el('small', { class: 'hm-me-kind', text: tr(/^Mac/.test(navigator.platform) ? 'Mac' : /Win/.test(navigator.platform) ? 'Windows PC' : 'Linux PC') });
      const ip = el('small', { class: 'hm-me-kind hm-me-ip', attrs: { 'data-literal': '' } }); // the address others reach it at, as on Connection
      // On the right, as a figure: Discoverable, On this network; a click opens Network and Bluetooth.
      const disc = el('button', { class: 'hm-disc' }, [tile('link'),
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
      return { el: el('section', { class: 'card hm-card hm-me' }, [pic, el('div', { class: 'hm-me-t' }, [name, kind, ip]), disc]),
        paint: (s) => { name.textContent = me(s); ip.textContent = (s && s.addresses && s.addresses[0]) || tr('No network'); where(s); wall(); } };
    } },
    nearby: { name: 'Nearby devices', group: 'Connect', make() {
      const list = deviceList('all', 'Looking for devices…');
      const all = link('', tr('All devices'), () => UI.go('connection'));
      all.classList.add('hm-anchor'); // at the foot of the card, however few devices
      return { el: card(tr('Nearby devices'), '', [list.el, all]), paint: list.paint };
    } },
    paired: { name: 'Paired devices', group: 'Connect', make() {
      const list = deviceList('paired', 'No paired devices yet');
      return { el: card(tr('Paired devices'), '', [list.el]), paint: list.paint };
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
          qr.replaceChildren(Qr.canvas(v.url, 4));
          until = v.until || Date.now() + 120000;
        }, () => { busy = false; until = Date.now() + 15000; });
      };
      // The words on the left (a click goes to Connection, where phones are paired), the code on the right.
      const go = el('button', { class: 'hm-pair-go' }, [el('span', { class: 'hm-head' }, [el('h3', { text: tr('Pair a phone') }), el('p', { text: tr('Scan with the TwinDesk app or the iPhone camera') })]), icon('next', 16)]);
      go.onclick = () => UI.go('connection');
      const c = el('section', { class: 'card hm-card hm-pair' }, [go, qr]);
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
        const b = el('button', { class: 'hm-kind' }, [tile(ic, 'hm-kind-ic', 26), el('span', { text: tr(name) })]);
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
        window.TdModules && TdModules.off.includes('fileshelf') ? null : link('folder', tr('File Shelf'), () => UI.api.showFileShelf && UI.api.showFileShelf('shelf')),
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
      return { el: card(tr(def.title), '', [el('div', { class: 'hm-dev' }, [tile(id === 'multi' ? 'monitor' : id === 'web' ? 'globe' : 'screen'), text(tr('Turned on')), sw.el]),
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

  const SIZE = { away: [12, 5], me: [12, 3], nearby: [6, 5], pair: [6, 5], explore: [7, 5], share: [5, 5], start: [12, 4], paired: [12, 5], found: [6, 6], webdevs: [6, 6] };
  const FRESH = { explore: [12, 4], share: [12, 5] }; // nothing paired yet: Explore and Share each across the row
  const SHOWN = ['away', 'me', 'nearby', 'paired', 'pair', 'explore', 'share', 'start'];
  if (!OWN.explore) SIZE.share = [12, 5]; // the row Explore shared, to itself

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
      let wasFresh = null;
      let ownIds = [];
      const defaults = (fresh) => ownIds.map((id) => {
        const [w, h] = (fresh ? FRESH : {})[id] || SIZE[id] || [6, 4];
        return { id, w, h, hidden: !SHOWN.includes(id) || (fresh && id === 'paired') };
      });
      // Made the first time Home shows (the pages' switches and settings are read then).
      const make = () => {
        addSwitches();
        const own = Object.entries(OWN).map(([id, c]) => {
          const m = c.make();
          const [w, h] = SIZE[id] || [6, 4];
          return { id, title: tr(c.name), el: m.el, paint: m.paint, w, h, hidden: !SHOWN.includes(id), group: tr(c.group) };
        });
        ownIds = own.map((c) => c.id);
        deck = UI.cardDeck({ page, body, key: 'td.home.grid6', own, row: 29, maxH: 14, sources: () => SOURCES.filter(([p]) => UI.tabs.some((d) => d.id === p)), label: 'Customize Home' });
        deck.fill();
      };
      return (s) => {
        if (!opened) { opened = true; if (get(START) === 'connection') { UI.go('connection'); return; } }
        if (!deck) make();
        // Away (shared/ui/ui-focus.js): the title is that device's; else the welcome.
        const away = UI.focus && UI.focus.away(s);
        const h = page.querySelector('.page-head h1 span');
        const p = page.querySelector('.page-head p');
        if (h && p) {
          if (away) { h.setAttribute('data-literal', ''); h.textContent = away.name; p.textContent = away.state === 'nearby' ? tr('Nearby. Connect it, or pick another device.') : tr('Away. It reconnects when it’s back, or pick another device.'); }
          else if (h.hasAttribute('data-literal')) { h.removeAttribute('data-literal'); h.textContent = tr('Connect a device to get started'); p.textContent = tr('Pick a device nearby, or pair a new one.'); }
        }
        deck.render(s);
        // The default layout follows what's paired: nothing yet (a new start), no Paired devices and Explore
        // across the row; with some, Paired devices. Only the default: an arranged Home stays as arranged.
        const fresh = !devices(s, 'paired').length;
        if (fresh !== wasFresh) { wasFresh = fresh; deck.useDefault(defaults(fresh)); }
      };
    },
  });
})();
