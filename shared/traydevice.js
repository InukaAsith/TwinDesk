// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the tray menu (shared/traymenu.js) shows for the kind of device connected, from the state the window gets
// (Windows and Linux): a computer keeps the whole menu; an Android phone, a TV, an iPhone or iPad only what works
// with it, and its pages; an iPhone linked over Bluetooth only (ANCS) its calls, messages and what plays, as the
// menu itself with nothing else connected, else as a menu of its own beside the device's; browsers of TwinDesk
// Web; and with several devices, which one is selected.
//   trayDevice({ s, t, go(tab), ring(), setAncs(partial), ancsMedia(a), connectPhone(id), select(id), disconnect() })
//     -> { device: {kind, items}, ancs: {status, items, connection} | null, extra: [items], key }
'use strict';

const sep = { type: 'separator' };
const MODES = [['hybrid', 'Hybrid'], ['app', 'TwinDesk'], ['ancs', 'ANCS']];

function kindOf(s) {
  const c = s.phone && s.phone.connected;
  const os = (s.peer && s.peer.os) || (c && c.os) || '';
  if (os === 'ios') return 'ios';
  if (os !== 'android') return 'computer';
  const caps = s.phone && s.phone.info && s.phone.info.caps;
  return (c && c.tv) || (Array.isArray(caps) && caps.includes('tv')) ? 'tv' : 'android';
}

function trayDevice({ s, t, go, ring, setAncs, ancsMedia, connectPhone, select }) {
  const connected = s.link.state === 'connected';
  const kind = connected ? kindOf(s) : '';
  const a = s.ancs || {};
  const page = (label, tab, module) => ({ label: t(label), module, click: () => go(tab) });
  const linked = !!a.running;
  const mode = { label: t('Connection mode'), submenu: MODES.map(([id, name]) => ({ label: t(name), type: 'radio', checked: (a.mode || 'app') === id, click: () => setAncs({ mode: id }) })) };

  const ITEMS = {
    android: () => [page('Show Phone Screen', 'mirror', 'mirror'), page('Calls', 'calls', 'calls'), page('Messages', 'messages', 'messages'), page('Notifications', 'notifications', 'notifications'),
      page('Photos', 'media', 'media'), page('Phone Files', 'pfiles', 'pfiles'), page('Send files', 'files', 'files'), { label: t('Ring'), click: ring }],
    tv: () => [page('Send files', 'files', 'files')],
    ios: () => [page('Show screen', 'ios-mirror', 'mirror'), page('Calls', 'ios-calls', 'calls'), page('Messages', 'ios-messages', 'messages'), page('Notifications', 'notifications', 'notifications'),
      page('Photos', 'media', 'media'), page('Send files', 'files', 'files'), { label: t('Ring'), click: ring }, mode],
  };

  // The iPhone's Bluetooth, when its app isn't what's connected.
  let ancs = null;
  if (linked && kind !== 'ios') {
    const n = a.nowPlaying;
    const near = ((s.phone && s.phone.nearby) || []).filter((d) => d && d.os === 'ios' && !d.connected);
    const app = near.length === 1 ? near[0] : near.find((d) => d.name === a.name);
    ancs = {
      name: a.name || 'iPhone',
      status: `${a.name || 'iPhone'}, ${t('ANCS mode')}${a.level != null ? ` · ${a.level}%` : ''}`,
      items: [page('Calls', 'ancs:ios-calls', 'calls'), page('Messages', 'ancs:ios-messages', 'messages'), page('Notifications', 'ancs:notifications', 'notifications'),
        ...(n ? [sep, { label: [n.title, n.artist].filter(Boolean).join(', ').slice(0, 60) || t('Now playing'), enabled: false }, { label: t(n.playing ? 'Pause' : 'Play'), click: () => ancsMedia('toggle') }, { label: t('Next'), click: () => ancsMedia('next') }, { label: t('Previous'), click: () => ancsMedia('prev') }] : [])],
      connection: [...(app ? [{ label: t('Connect full'), click: () => connectPhone(app.id) }] : []), mode, { label: t('Disconnect {name}', { name: a.name || 'iPhone' }), click: () => setAncs({ off: true }) }],
      app: app ? app.id : '',
    };
  }
  const off = !linked && a.off === true && a.mode !== 'app' && a.dev;

  const web = ((s.web && s.web.devices) || []).filter((d) => d && d.online);
  const peers = (s.peers || []).filter((p) => p && p.connected && p.state !== 'via');
  const extra = [
    ...(off && kind !== 'ios' ? [{ label: t('Connect to {name}', { name: a.dev.name || 'iPhone' }), click: () => setAncs({ off: false }) }] : []),
    ...(peers.length > 1 && select ? [{ label: t('Devices'), submenu: peers.map((p) => ({ label: p.name, type: 'radio', checked: !!p.selected, click: () => select(p.id) })) }] : []),
    ...(web.length ? [{ label: t('TwinDesk Web: {names}', { names: web.map((d) => d.name).join(', ').slice(0, 60) }), click: () => go('web') }] : []),
  ];
  const now = a.nowPlaying;
  return {
    device: { kind, items: ITEMS[kind] ? ITEMS[kind]() : [] }, ancs, extra,
    key: [kind, linked, a.off, a.mode, a.name, linked ? a.level : null, now && linked && kind !== 'ios' ? [now.title, now.artist, now.playing] : null, ancs && ancs.app, peers.map((p) => [p.id, p.name, p.selected]), web.map((d) => d.name)],
  };
}

module.exports = { trayDevice, kindOf };
