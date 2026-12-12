// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications tab: this Mac's notifications on the other computer, and theirs here
// as native notifications. Sending needs Full Disk Access (there is no API for it on macOS).
'use strict';

// The Notifications plugin (shared/plugins/notifications) switches it: its state, null while it's off. TdPlugin
// (shared/plugin-ui.js) loads after the page scripts.
const NotifsPlugin = () => (window.TdPlugin ? window.TdPlugin('notifications') : null);
window.addEventListener('DOMContentLoaded', () => { if (NotifsPlugin()) NotifsPlugin().places(['notifications']); });

UI.tab({
  id: 'notifications',
  hidden: (s) => !!NotifsPlugin() && !NotifsPlugin().state(s), // the Notifications plugin off: no page (shared/plugins/notifications)
  group: 'Share',
  order: 45,
  title: I18n.t('Notifications'),
  icon: 'bell',
  desc: I18n.t('See one computer’s notifications on the other.'),
  color: 'linear-gradient(#ff6961, #ff3b30)',
  // One switch for the whole tab (both directions); each direction is shared with the
  // other computer per pair (pairsync.js), so flipping it there flips it here.
  master: { get: (s) => !!(s.notifs && (s.notifs.send || s.notifs.receive)), set: (v) => UI.api.setNotifs({ send: v, receive: v }) },
  badge: (s) => (s.notifs && (s.notifs.send || s.notifs.receive) ? 'on' : ''),
  build(body, page) {
    const { el, api } = UI;
    const sendSw = UI.switch((v) => api.setNotifs({ send: v }), { label: I18n.t('Send notifications') });
    const sendRow = UI.row(I18n.t('Show {me}’s notifications on {name}'), '', [sendSw]);
    const hideSw = UI.switch((v) => api.setNotifs({ hideText: v }), { label: I18n.t('Hide message text') });
    const hideRow = UI.row(I18n.t('Hide message text'), I18n.t('Only the app and the title'), [hideSw]);
    const fdaBtn = UI.button(I18n.t('Allow'), () => api.allowFullDisk(), 'small primary');
    const fdaRow = UI.row(I18n.t('Allow Full Disk Access'), I18n.t('Click +, or drag TwinDesk into the list'), [fdaBtn]);
    const recvSw = UI.switch((v) => api.setNotifs({ receive: v }), { label: I18n.t('Show notifications here') });
    const recvRow = UI.row(I18n.t('Show {name}’s notifications on {me}'), '', [recvSw]);
    const apps = el('div');

    const hist = UI.historyCard('notifs');

    const showing = UI.notifShowCard ? UI.notifShowCard() : null; // how they show here (shared/ui-notifrules.js)

    // Multi-device: who shows whose notifications, per app (shared/ui-matrix.js; hidden one-to-one).
    const across = window.MeshMatrix && MeshMatrix.notifs ? MeshMatrix.notifs({
      toggle: (id, dir, on) => api.setConsent(id, 'notifs', dir, on),
      setCell: (from, to, on) => api.setCell && api.setCell(from, to, 'notifs', on),
      setApp: (from, app, name, show) => api.setNotifs({ fromApp: { from, app, name, hide: !show } }),
      showAll: (from) => api.setNotifs({ fromApp: { from, all: true } }),
      takeAll: (on) => api.setNotifs({ takeAll: on }),
    }) : null;
    if (across) across.el.hidden = true;
    // The phone's own battery, not the other device's notifications (the Notifications plugin's,
    // shared/plugins/notifications/ui.js). Stays on the page when notification sync is off (that hides the body below).
    const battery = UI.batteryAlertsCard ? UI.batteryAlertsCard(I18n.t('Phone battery alerts')) : null;
    if (battery && page && body.parentNode && typeof body.parentNode.insertBefore === 'function') page.insertBefore(battery.el, body);
    else if (battery) body.append(battery.el);

    // Laid out as Drop (shared/ui-feed.js): Share and Receive at the top (Edit: which devices, Multi-device),
    // the notifications below, More settings for the devices, the grid of the mesh (per app) and the options.
    const feed = UI.feedPage(body, {
      kind: 'notifs', feature: 'notifs',
      flat: (s) => ({ out: !!(s.notifs && s.notifs.send), in: !!(s.notifs && s.notifs.receive) }),
      setFlat: (dir, on) => api.setNotifs(dir === 'out' ? { send: on } : { receive: on }),
      shareLabel: I18n.t('Share this device’s notifications'), receiveLabel: I18n.t('Show the other devices’ notifications'),
      shareWith: I18n.t('Share notifications with'), receiveFrom: I18n.t('Show notifications from'),
      grid: across ? { el: across.el, render: (s) => across.render(s.matrix, s.notifs) } : null,
      settings: [UI.card(I18n.t('Options'), [hideRow, fdaRow]), ...(showing ? [showing.el] : []), UI.card(I18n.t('Apps this device sends'), [UI.row(I18n.t('Which apps’ notifications go to other devices'), I18n.t('Only apps on this device. What other devices send is set on them'), []), apps]), hist.el],
    });


    let key = '';
    return (s) => {
      const n = s.notifs;
      if (battery) battery.update(s);
      if (showing && n) showing.update(s);
      hist.update(s);
      feed.render(s);
      if (!n) return;
      const p = UI.peer(s);
      sendSw.set(n.send);
      hideSw.set(n.hideText);
      recvSw.set(n.receive);
      fdaRow.hidden = n.access !== 'noAccess';
      sendRow.setHint(!n.send ? '' : n.access === 'noAccess' ? I18n.t('Needs Full Disk Access')
        : !s.client ? I18n.t('Also switches it on the other computer') : n.sent ? I18n.t('{count} sent', { count: n.sent }) : I18n.t('As native notifications there'));
      recvRow.setHint(n.receive && n.shown ? I18n.t('{count} shown', { count: n.shown }) : (n.style === 'none' ? I18n.t('In Recent only, no pop-ups') : n.style === 'twindesk' ? I18n.t('In TwinDesk’s own pop-ups') : I18n.t('As native notifications, from TwinDesk')));
      void p;

      const k = JSON.stringify([n.apps.map((a) => a.app), n.muted]);
      if (k === key) return;
      key = k;
      apps.replaceChildren(...(n.apps.length
        ? n.apps.map((a) => {
          const sw = UI.switch((v) => api.muteNotifApp({ app: a.app, muted: !v }), { label: I18n.t('Send {app}', { app: a.appName }) });
          sw.set(!(n.muted || []).includes(a.app));
          return UI.row(a.appName, '', [sw], { literal: true });
        })
        : [UI.row(I18n.t('No notifications yet'), I18n.t('Apps show up here after their first notification'))]));
    };
  },
});
