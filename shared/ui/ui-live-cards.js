// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The cards of a device's Home that come and go by themselves (Mac, Windows, Linux; one-to-one and
// Multi-device): a call, the webcam, files on their way… Each shows only while it has something to show, at
// the top of Home; in Customize it's there as a line that says when it shows, to move, resize or hide
// (shared/ui/ui-carddeck.js, ui-homegrid.js). They read the state the window has already: nothing runs for them.
//   UI.liveCards(kind) -> [{ id, title, note, live, el, w, group, paint(s) }], kind: 'computer' | 'android' | 'ios' | 'tv'
// A card of a feature turned off (General › Modules) isn't made.
'use strict';

(function () {
  const { el } = UI;
  const tr = (s, v) => I18n.t(s, v);
  const HOUR = 3600000;
  const LOW = 20; // % of battery
  const has = (page) => UI.tabs.some((d) => d.id === page);
  // The first of these pages this app has (the Mac's and the PC's screen pages have their own ids).
  const pageOf = (...ids) => ids.find(has);
  const open = (page, label = 'Open') => [label, () => UI.go(page)];
  const many = (n) => (n > 0 ? n : 0);

  // The icon at the start of a line: a page's own, in its colour, or a battery filled as far as it is.
  function badge(page, level) {
    const ic = el('span', { class: 'lc-ic', attrs: { 'aria-hidden': 'true' } });
    if (typeof level === 'number') {
      ic.classList.add('lc-batt');
      ic.innerHTML = `<svg viewBox="0 0 28 16"><rect x="1" y="1.5" width="22.5" height="13" rx="4"/><path d="M26 6v4"/><rect class="lc-fill" x="3.6" y="4.1" width="${Math.max(1.8, 17.3 * Math.min(100, Math.max(0, level)) / 100).toFixed(1)}" height="7.8" rx="1.8"/></svg>`;
      UI.glassIcon(ic, 'linear-gradient(#ff8a5c, #ff2d4a)', 'battery' + Math.min(10, Math.max(1, Math.round(level / 10))));
      ic.style.background = ''; // with a plugin's theme: the plain one, on its own tint
      return ic;
    }
    const d = UI.tabs.find((x) => x.id === page);
    ic.append(UI.icon((d && (d.icon || d.id)) || page));
    if (d && d.color) UI.glassIcon(ic, d.color, d.icon || d.id);
    return ic;
  }

  // One line each, all of it in the card: its icon, what it is, and under it which device or how much.
  // items(s) -> [{ name, hint, level, acts: [[label, run]] }], none: no card. Drawn again only when its words
  // change, so a button being pressed stays the same one.
  function lines(title, page, items) {
    const box = el('div');
    const card = UI.card('', [box]);
    let key = '';
    return {
      el: card,
      paint(s) {
        const list = items(s).filter(Boolean);
        card.hidden = !list.length;
        const k = JSON.stringify(list.map((x) => [x.name, x.hint, x.id, x.level, x.acts.map((a) => a[0])]));
        if (k === key) return;
        key = k;
        box.replaceChildren(...list.map((x) => {
          const row = UI.row(tr(title), [x.name, x.hint].filter(Boolean).join(', '), x.acts.map(([l, run, cls]) => UI.btnIcon(UI.button(tr(l), run, cls || 'small'), l === 'Stop' ? 'stop' : l === 'Close' ? 'close' : 'open')), { literal: true });
          row.classList.add('lc-row');
          row.prepend(badge(page, x.level));
          return row;
        }));
      },
    };
  }

  const PHONES = ['android', 'ios'];
  const phoneWins = (s) => ((s.phone && s.phone.bridge && s.phone.bridge.windows) || []).filter((w) => w.kind !== 'camera');
  const them = (s) => UI.peer(s).name;
  // Said with the device's name only when it can only be that one (Multi-device: several may be connected).
  const only = (s) => ((s.peers || []).filter((p) => p && p.connected).length > 1 ? '' : them(s));
  const inUse = (s) => (only(s) ? tr('In use on {device}', { device: only(s) }) : tr('In use'));
  const on = (s) => (only(s) ? tr('On {device}', { device: only(s) }) : tr('Live'));

  // id, title, when it shows, the kinds of device it's for (none: every), needs() (its feature is there), make()
  const CARDS = [
    ['call', 'Call', 'Shows during a call', ['android'], () => !!UI.callNow && has('calls'), () => {
      const c = UI.callNow('');
      return { el: c.el, paint: (s) => c.update(s.hub || {}) };
    }],
    ['missed', 'Missed call', 'Shows for an hour after a missed call', ['android'], () => has('calls'), () => lines('Missed call', 'calls', (s) => {
      const c = s.hub && s.hub.ended;
      if (!c || !c.missed || s.hub.call || Date.now() - c.at > HOUR) return [];
      return [{ name: c.name || c.number || tr('Unknown number'), hint: UI.ago(c.at), acts: [open('calls')] }];
    })],
    ['battery', 'Low battery', 'Shows when its battery is low', PHONES, () => true, () => lines('Low battery', '', (s) => {
      const i = (s.phone && s.phone.info) || {};
      return typeof i.battery === 'number' && i.battery <= LOW && !i.charging ? [{ name: them(s), hint: tr('{percent}% and not charging', { percent: i.battery }), level: i.battery, acts: [] }] : [];
    })],
    ['webcam', 'Webcam', 'Shows while its camera is this computer’s webcam', ['computer', ...PHONES], () => !!UI.webcam, () => lines('Webcam', 'camera', (s) => (UI.webcam.on(s)
      ? [{ name: tr('Camera on {device}', { device: UI.webcam.name(s) || them(s) }), acts: [open('camera'), ['Stop', () => UI.webcam.stop(), 'small danger']] }] : []))],
    ['camera', 'Camera in use', 'Shows while another computer uses this camera', ['computer'], () => has('camera'), () => lines('Camera in use', 'camera', (s) => (s.camera && s.camera.sending
      ? [{ name: tr('{device} is viewing it now', { device: (s.camera.sendingTo || []).map((d) => d.name).filter(Boolean).join(', ') || only(s) || tr('another computer') }), acts: [open('camera')] }] : []))],
    ['mic', 'Microphone', 'Shows while a microphone is in use', ['computer', 'ios'], () => has('audio'), () => lines('Microphone', 'audio', (s) => {
      const m = (s.audio && s.audio.mic) || {};
      const ios = ((s.phone && s.phone.bridge) || {}).iosMic || {};
      return [m.sending && { id: 'out', name: inUse(s), acts: [open('audio')] },
        (m.receiving || (ios.on && !ios.error)) && { id: 'in', name: tr('In use'), hint: only(s) ? tr('From {name}', { name: only(s) }) : '', acts: [open('audio')] }];
    })],
    ['screen', 'Phone screen', 'Shows while its screen or apps are open here', PHONES, () => true, () => lines('Phone screen', 'mirror', (s) => phoneWins(s).map((w) => ({
      id: w.id, name: w.kind === 'screen' ? tr('Phone screen') : w.title || w.app || tr('Phone screen'), acts: UI.api.phoneCloseView ? [['Close', () => UI.api.phoneCloseView(w.id)]] : [],
    })))],
    ['receive', 'Receive screen', 'Shows while its screen is open here', ['computer'], () => !!pageOf('receive', 'mac-pc'), () => lines('Receive screen', pageOf('receive', 'mac-pc'), (s) => {
      const live = s.receive ? s.receive.status === 'live' : !!(s.stream && s.stream.state === 'on');
      return live ? [{ name: on(s), acts: [open(pageOf('receive', 'mac-pc')), ['Show', () => (UI.api.showPcView || UI.api.openMonitor)()]] }] : [];
    })],
    ['share', 'Share screen', 'Shows while another device sees this screen', null, () => !!pageOf('share', 'pc-mac'), () => lines('Share screen', pageOf('share', 'pc-mac'), (s) => {
      const live = s.pcScreen ? s.pcScreen.status === 'live' : !!(s.sharing && s.sharing.on && s.stream && s.stream.status === 'live');
      return live ? [{ name: on(s), acts: [open(pageOf('share', 'pc-mac')), ['Stop', () => (UI.api.setSharing ? UI.api.setSharing(false) : UI.api.setPcScreenMode('off')), 'small danger']] }] : [];
    })],
    ['apps', 'Apps', 'Shows while apps from one computer are open on the other', ['computer'], () => has('apps'), () => lines('Apps', 'apps', (s) => {
      const a = s.apps || {};
      const here = many(a.open) || (s.papps && Array.isArray(s.papps.windows) ? s.papps.windows.length : 0);
      const there = many(a.sent) || many(s.pcApps && s.pcApps.streaming);
      return [here && { name: tr('{count} open here', { count: here }), acts: [open('apps')] },
        there && { name: tr('{count} open there', { count: there }), acts: [open('apps')] }];
    })],
    ['pad', 'Controller', 'Shows while a controller plays here', ['computer', ...PHONES], () => has('controller') || has('gamepad'), () => lines('Controller', has('gamepad') ? 'gamepad' : 'controller', (s) => {
      const phone = !!(s.remote && s.remote.pad && s.remote.pad.used);
      const from = s.pads && s.pads.playing && ((s.pads.devices || []).find((d) => d.id === s.pads.playing) || {}).name;
      return phone || (s.pads && s.pads.playing && s.pads.used) ? [{ name: tr('In use'), hint: tr('From {name}', { name: (!phone && from) || them(s) }), acts: [open(phone && has('gamepad') ? 'gamepad' : 'controller')] }] : [];
    })],
    ['messages', 'Messages', 'Shows when new texts came in', ['android'], () => has('messages'), () => lines('Messages', 'messages', (s) => (s.hub && s.hub.messages && s.hub.unread
      ? [{ name: tr('{count} new', { count: s.hub.unread }), acts: [open('messages')] }] : []))],
    ['drop', 'Drop', 'Shows when something new is in Drop', null, () => has('drop'), () => lines('Drop', 'drop', (s) => (s.drop && s.drop.on && s.drop.unread
      ? [{ name: tr('{count} new', { count: s.drop.unread }), acts: [open('drop')] }] : []))],
    ['waiting', 'Waiting to send', 'Shows while something waits to send', null, () => !!UI.outboxCard && has('files'), () => transfers('Waiting to send', (x) => x.id.startsWith('o:') && x.state !== 'active')],
    ['transfers', 'Transfers', 'Shows while files are on their way', null, () => !!UI.outboxCard && has('files'), () => transfers('Transfers', (x) => x.state === 'active')],
    ['backup', 'Photo backup', 'Shows while photos are copied here', PHONES, () => has('media'), () => lines('Photo backup', 'media', (s) => {
      const b = (s.hub && s.hub.backup) || {};
      return b.state === 'copying' ? [{ name: tr('Copying, {count} to go', { count: b.left }), acts: [open('media')] }] : [];
    })],
    ['web', 'TwinDesk Web', 'Shows while a browser is connected', null, () => has('web'), () => lines('TwinDesk Web', 'web', (s) => (s.web && s.web.running ? (s.web.devices || []) : []).filter((d) => d.online)
      .map((d) => ({ id: d.id, name: d.name, hint: tr('Connected'), acts: [open('web')] })))],
  ];

  // Of File Sharing › Transfers, the ones `only` picks, with their own buttons (shared/ui/ui-outbox.js).
  function transfers(title, only) {
    const c = UI.outboxCard(UI.api, { title, only, icon: badge('files') });
    return { el: c.card, paint: (s) => c.update(s.files) };
  }

  // Each card's icon in Customize: its page's, or the battery (nearly empty).
  const iconOf = (id) => { const x = ICONS[id](); return typeof x === 'number' ? badge('', x) : badge(x); };
  const ICONS = {
    call: () => 'calls',
    missed: () => 'calls',
    battery: () => 15,
    webcam: () => 'camera',
    camera: () => 'camera',
    mic: () => 'audio',
    screen: () => 'mirror',
    receive: () => pageOf('receive', 'mac-pc'),
    share: () => pageOf('share', 'pc-mac'),
    apps: () => 'apps',
    pad: () => has('gamepad') ? 'gamepad' : 'controller',
    messages: () => 'messages',
    drop: () => 'drop',
    waiting: () => 'files',
    transfers: () => 'files',
    backup: () => 'media',
    web: () => 'web',
  };
  UI.liveCards = (kind) => CARDS.filter(([, , , kinds, needs]) => (!kinds || kinds.includes(kind)) && needs()).map(([id, title, note, , , make]) => {
    const c = make();
    c.el.hidden = true;
    return { id: 'live:' + id, title: tr(title), note: tr(note), icon: iconOf(id), live: true, el: c.el, paint: c.paint, w: 12, h: 2, group: tr('This device') };
  });
})();
