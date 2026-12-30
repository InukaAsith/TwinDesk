// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which pages belong to which kind of device (Mac, PC and Linux windows, both modes). Loaded right
// after the UI kit (ui-kit.js / control.js) and before the pages.
//   UI.deviceKind(s): the device in session: 'android', 'ios' (an iPhone or iPad), 'tv' (TwinDesk TV:
//     an Android TV that says caps 'tv' in phone.info, android-tv/) or 'computer' (also with nothing
//     connected: the computer pages are this computer's own settings then).
//   A TV takes only the screen, the sound, files and the cursor and keyboard: a page without `for`
//   is shown for it only when it is one of TV_PAGES (this computer's own settings and those features).
//   A page's `for: ['computer', 'android', 'ios']`: the kinds it is for (left out: every kind). Its
//     own hidden(s) still applies on top.
//   A page's `variantOf: 'overview'`: its kind's own version of that page. It takes the same place
//     in the sidebar (the shells' order and group, UI.baseOf) and the same introduction
//     (shared/feature-art.js). Asking for any page of a family (UI.pick) gives the one for the
//     device in session, so 'overview' from the tray, a popup, a saved tab or another page opens
//     an iPhone's own Overview while an iPhone is connected.
// TwinDesk Web devices have their own pages the same way (shared/ui-web.js, def.web).
'use strict';

(function () {
  UI.DEVICE_KINDS = ['computer', 'android', 'ios', 'tv'];
  // TVs seen here (their ids), so a TV keeps its icon in the lists after it disconnects.
  let tvIds;
  try { tvIds = new Set(JSON.parse(localStorage.getItem('td.tvIds') || '[]').filter((x) => typeof x === 'string').slice(0, 50)); } catch { tvIds = new Set(); }
  const rememberTv = (id) => {
    if (!id || tvIds.has(id)) return;
    tvIds.add(id);
    try { localStorage.setItem('td.tvIds', JSON.stringify([...tvIds].slice(-50))); } catch {}
  };
  UI.isTv = (s) => {
    const tv = !!(UI.isPhone && UI.isPhone(s) && s.phone && s.phone.info && Array.isArray(s.phone.info.caps) && s.phone.info.caps.includes('tv'));
    if (tv) rememberTv((s.phone.connected && s.phone.connected.id) || (s.client && s.client.id) || (s.session && s.session.id) || (s.peerSession && s.peerSession.id));
    return tv;
  };
  // A device's os for its icon and label: 'tv' for a TwinDesk TV (its beacon's tv, or one seen here), else its own.
  UI.osOf = (d) => (d && (d.tv || (d.id && tvIds.has(d.id)) || (d.deviceId && tvIds.has(d.deviceId))) ? 'tv' : d ? d.os : '');
  // Anything connected: the other computer or a phone (one-to-one), a device of Multi-device.
  UI.anyConnected = (s) => !!(s && (s.client || (s.phone && s.phone.connected) || (s.link && s.link.state === 'connected')
    || (Array.isArray(s.peers) && s.peers.some((p) => p && p.connected && p.state !== 'via'))));
  // Explore's preview (shared/ui-explore.js): with nothing connected, a kind's pages as they are when one is.
  UI.preview = null;
  const previewing = (s) => !!UI.preview && !UI.anyConnected(s);
  // Away (shared/ui-focus.js): nothing connected, the last device kept at the top: its kind's pages.
  const awayOf = (s) => (!UI.anyConnected(s) && UI.focus ? UI.focus.away(s) : null);
  UI.deviceKind = (s) => {
    if (previewing(s) && UI.preview !== 'web') return UI.preview;
    const a = awayOf(s);
    if (a) return a.kind;
    return UI.isIphone && UI.isIphone(s) ? 'ios' : UI.isTv(s) ? 'tv' : UI.isPhone && UI.isPhone(s) ? 'android' : 'computer';
  };
  // Away: the pages that are only the device itself (its screen, its apps, its photos, its terminal…) go;
  // the rest stay, with what's kept here (history, queues, settings).
  const AWAY_HIDE = ['papps', 'apps', 'remote', 'gamepad', 'camera', 'controller', 'terminal', 'mount', 'mirror', 'ios-mirror', 'pfiles', 'phone', 'biounlock'];
  UI.AWAY_HIDE = AWAY_HIDE;
  // With nothing connected the sidebar has only these: Home, Connection, Explore, what works on its own
  // (File Sharing's shelf and Send, Audio's own speakers, Multi-device, TwinDesk Web, TwinDesk iPhone), General and About.
  // The rest come with a device, or with Explore's preview.
  const ALWAYS = ['home', 'connection', 'explore', 'files', 'audio', 'multi', 'web', 'iossign', 'airplay', 'general', 'about', 'debug', 'meshmgr', 'fullkvm']; // fullkvm: Login & admin (Professional), this computer's own
  UI.ALWAYS_PAGES = ALWAYS;
  const bare = (def, s) => !def.web && !ALWAYS.includes(UI.baseOf(def)) && !previewing(s) && !UI.anyConnected(s)
    && (!awayOf(s) || AWAY_HIDE.includes(UI.baseOf(def)))
    || (UI.baseOf(def) === 'explore' && !!awayOf(s)); // a device kept at the top: Explore is for before any
  // Only the iPhone's Bluetooth is used (ANCS): nothing connected, or another device is and the iPhone's tile was
  // picked (UI.ancsView). Its Home, Calls, Messages and Notifications then, and this computer's own pages.
  UI.ancsView = false;
  UI.ancsMode = (s) => !!(UI.api && UI.api.ancsDo && s && s.ancs && s.ancs.running) && !UI.webDev && !UI.preview
    && (UI.anyConnected(s) ? UI.ancsView && !(UI.isIphone && UI.isIphone(s)) : true);
  // Notifications' switches are the iPhone's: in ANCS mode, and while its Bluetooth is only out of reach.
  UI.ancsNotifs = (s) => UI.ancsMode(s) || !!(UI.api && UI.api.ancsDo && s && s.ancs && s.ancs.mode !== 'app' && s.ancs.dev) && !UI.webDev && !UI.preview && !UI.anyConnected(s);
  const ANCS_KEEP = ['notifications', 'connection', 'multi', 'web', 'iossign', 'general', 'about', 'debug', 'meshmgr', 'fullkvm'];
  const ancsRule = (def, rule) => (s) => {
    const on = UI.ancsMode(s);
    if (def.ancsHome) return !on;
    if (!on) return !!(rule && rule(s));
    if (def.ancs) return false;
    const base = UI.baseOf(def);
    if (['home', 'overview'].includes(base)) return true;
    if (ANCS_KEEP.includes(base)) return base === 'notifications' ? !!(def.for && !def.for.includes('ios')) : !!(rule && rule(s));
    const a = !UI.anyConnected(s) && UI.focus && UI.focus.away(s);
    return a && a.kind === 'ios' ? !!(rule && rule(s)) : true; // paired with the app too: its pages stay
  };
  const TV_PAGES = ['home', 'explore', 'connection', 'phone', 'mirror', 'share', 'pc-mac', 'audio', 'files', 'cursor', 'keyboard', 'camera', 'general', 'about', 'multi', 'debug', 'fullkvm'];
  UI.TV_PAGES = TV_PAGES;
  UI.baseOf = (def) => (def ? def.variantOf || def.id : '');

  // Opens a page hidden for now anyway, until another is shown (UI.tourPeek lets a hidden page show).
  UI.peek = (id) => {
    const want = UI.pick(id); // the version of the page shown for the device kind
    const def = UI.tabs.find((d) => d.id === want) || UI.tabs.find((d) => UI.baseOf(d) === id);
    if (!def || !def.hidden || !UI.state || !def.hidden(UI.state)) return;
    UI.tourPeek = def.id;
    const page = UI.pageEl ? UI.pageEl(def.id) : document.getElementById('page-' + def.id);
    if (!page) return;
    const mo = new MutationObserver(() => { if (page.hidden) { mo.disconnect(); if (UI.tourPeek === def.id) UI.tourPeek = null; } });
    setTimeout(() => mo.observe(page, { attributes: true, attributeFilter: ['hidden'] }), 0);
  };

  const register = UI.tab;
  UI.tab = function (def) {
    // keep: a page about this computer, shown or not by its own rule alone, whatever is connected (mac/ui-macunlock.js).
    if (def.keep) return register.call(UI, def);
    const mine = def.hidden;
    // In Explore's preview a device page shows as it would with the device (its own rule waits for one).
    const own = mine && ((s) => (previewing(s) && !ALWAYS.includes(UI.baseOf(def)) ? false : mine(s)));
    if (def.ancs) { // an iPhone's calls and messages: they come over Bluetooth, with no session too (shared/ancsmanager.js)
      const mode = (s) => !UI.anyConnected(s) && !!(s.ancs && s.ancs.running);
      def.hidden = (s) => !mode(s) && (!def.for.includes(UI.deviceKind(s)) || bare(def, s));
    } else if (Array.isArray(def.for)) {
      def.hidden = (s) => !def.for.includes(UI.deviceKind(s)) || bare(def, s) || !!(own && own(s));
    } else if (!def.web && !def.plugin) { // a plugin's page (shared/ui-plugins.js) is there whatever is connected
      def.hidden = (s) => (UI.deviceKind(s) === 'tv' && !TV_PAGES.includes(def.id)) || bare(def, s) || !!(own && own(s));
    }
    if (!def.web && !def.plugin) def.hidden = ancsRule(def, def.hidden);
    return register.call(UI, def);
  };

  // The page of id's family that is shown for s: id itself when it is, else a sibling that is.
  UI.pick = (id, s = UI.state) => {
    const def = UI.tabs.find((d) => d.id === id);
    if (!def || !s) return id;
    const base = UI.baseOf(def);
    const shown = (d) => !(d.hidden && d.hidden(s));
    if (shown(def)) return id;
    if (UI.ancsMode(s) && ['home', 'overview'].includes(base)) return 'ancs-home';
    const sibling = UI.tabs.find((d) => d !== def && UI.baseOf(d) === base && shown(d));
    return sibling ? sibling.id : id;
  };
})();
