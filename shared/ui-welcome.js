// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The setup, in the main window, on a first start (shared/ui-tour.js starts it; Home's Get started too):
//   all your devices (the intro, shared/ui-intro.js), the language, what TwinDesk 4 is (native, TdStream, Flick, the plugin
//   store), the features of each kind of device (the pages' own scenes, shared/feature-art.js), one device or several
//   (Multi-device), connect one: the real pairing (the phone pairing QR code, Allow / Deny here, the Connection page),
//   and set up: Finish, or Show me around (shared/ui-tour.js).
// Someone who updated to TwinDesk 4 gets its four pages alone (TwinWelcome.news(), from shared/ui-tour.js).
// A new language or Multi-device restarts TwinDesk: where it was is kept (localStorage) and it goes on
// there. A page opened from it (the Connection page…) shows with a small Continue setup button.
//   TwinWelcome.start()   TwinWelcome.news()   TwinWelcome.resume() → true when it went on from a restart
'use strict';

(function () {
  const t = (s, v) => I18n.t(s, v);
  const KEY = 'td.welcome';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } };
  const keep = (o) => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (_) { /* this time only */ } };
  const api = {
    state: () => Promise.resolve(UI.state),
    qrPair: () => (UI.api.qrPair ? UI.api.qrPair() : Promise.resolve({ url: '' })),
    allow: (yes) => (UI.api.pairRespond ? UI.api.pairRespond(yes === true) : UI.api.respondPair(yes === true)),
    act: (name, arg) => (typeof UI.api[name] === 'function' ? UI.api[name](arg) : undefined),
  };
  const MAC = /Mac/.test(navigator.platform);

  // ---- line icons (24 × 24, stroke = currentColor) ----
  const P = {
    qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z"/><path d="M14 14h2v2h-2zM18 14h2M14 18v2M17 17h3v3h-3"/>',
    prev: '<path d="M15 5l-7 7 7 7"/>',
    next: '<path d="M9 5l7 7-7 7"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
    settings: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
    play: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l5 3.5-5 3.5z"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    android: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    iphone: '<rect x="6.5" y="2.5" width="11" height="19" rx="3"/><path d="M10.5 5h3"/>',
    laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M2.5 18.5h19l-1.5-3.5h-16z"/>',
    tv: '<rect x="2.5" y="4.5" width="19" height="12" rx="1.5"/><path d="M8 20h8M12 16.5V20"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/>',
    tablet: '<rect x="4.5" y="2.5" width="15" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    call: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z"/>',
    message: '<path d="M4 5h16v11H9l-5 4z"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    screen: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><rect x="8.5" y="5.5" width="7" height="11" rx="1"/>',
    apps: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
    photo: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 8"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    drive: '<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M5 13l2.5-8h9L19 13"/><path d="M16 16.5h1"/>',
    send: '<path d="M21 3L3 10.5l7 2.5 2.5 7z"/><path d="M10 13l11-10"/>',
    clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9z"/>',
    speaker: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
    camera: '<path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    gamepad: '<path d="M7 7h10a4 4 0 0 1 4 4l.6 4.5a2.5 2.5 0 0 1-4.4 1.9L15 15H9l-2.2 2.4a2.5 2.5 0 0 1-4.4-1.9L3 11a4 4 0 0 1 4-4z"/><path d="M7.5 10v3M6 11.5h3"/>',
    finger: '<path d="M8 20c1-2 1.5-4 1.5-7a2.5 2.5 0 0 1 5 0c0 3-.4 5.5-1.5 8"/><path d="M5.5 17c.7-1.5 1-3 1-5a5.5 5.5 0 0 1 11 0c0 1.5-.1 3-.4 4.5"/>',
    resume: '<path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v4h4"/><path d="M10.5 9l4 3-4 3z"/>',
    touchpad: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M4 16h16M12 16v5"/>',
    mouse: '<rect x="6.5" y="3" width="11" height="18" rx="5.5"/><path d="M12 3v6"/>',
    airmouse: '<rect x="3" y="8.500" width="7.500" height="13" rx="2" transform="rotate(-18 6.750 15)"/><path d="M12 7.500a5.500 5.500 0 0 1 3 5M13.200 3.800a9.500 9.500 0 0 1 5.600 8.700"/>',
    present: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M12 16v4M8.500 20h7M10.300 7.700l4 2.300-4 2.300z"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h1M9.5 10h1M13 10h1M16.5 10h1M7 14h10"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  };
  const ICON = (name, size = 20, sw = 1.8) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

  // ---- what each kind of device does: [scene (shared/feature-art.js), name, line, colours, icon] ----
  const B = '#0a84ff,#0040dd', V = '#5e5ce6,#3634a3', G = '#30d158,#248a3d', O = '#ff9f0a,#c93400', R = '#ff453a,#c4161c', K = '#ff2d55,#c4163c', C = '#64d2ff,#0a84ff', N = '#8e8e93,#48484a';
  const FEATS = {
    android: [
      ['calls', 'Calls', 'Make and answer phone calls from the computer.', G, 'call'],
      ['messages', 'Messages', 'Read and reply to SMS and RCS with a keyboard.', G, 'message'],
      ['notifications', 'Notification Sync', 'Phone notifications on the desktop, with quick reply.', R, 'bell'],
      ['view', 'Screen Sharing', 'Phone screen mirroring at up to 120 fps, with mouse and keyboard control.', V, 'screen'],
      ['apps', 'App Sharing', 'Phone apps open as separate desktop windows.', O, 'apps'],
      ['media', 'Photo Sync', 'Browse and copy photos and videos.', K, 'photo'],
      ['pfiles', 'File Browser', 'Full access to the phone’s storage.', C, 'folder'],
      ['mount', 'Network Drive', 'Phone storage mounted as a drive on the computer.', C, 'drive'],
      ['share', 'File Transfer', 'Send files with Send to, or drag and drop.', B, 'send'],
      ['clipboard', 'Clipboard Sync', 'Copied text and images on both devices.', G, 'clipboard'],
      ['audio', 'Audio Sharing', 'Audio streaming in either direction.', K, 'speaker'],
      ['camera', 'Camera Sharing', 'The phone camera as a webcam in any app.', N, 'camera'],
      ['remote', 'Remote Input', 'Touchpad, keyboard and gamepad on the phone.', V, 'gamepad'],
      ['keyboard', 'Biometric Unlock', 'Unlock the computer with the phone’s fingerprint.', G, 'finger'],
      ['rezume', 'Handoff', 'Continue a page or document on the other device.', O, 'resume'],
    ],
    ios: [
      ['view', 'Screen Sharing', 'Screen mirroring over USB or AirPlay.', V, 'screen'],
      ['notifications', 'Notification Sync', 'iPhone and iPad notifications on the desktop.', R, 'bell'],
      ['files', 'Files Integration', 'The computer as a network location in the Files app.', C, 'folder'],
      ['share', 'File Transfer', 'Files and photos in both directions, from the Share sheet.', B, 'send'],
      ['clipboard', 'Clipboard Sync', 'Copied text and images on both devices.', G, 'clipboard'],
      ['audio', 'Audio Sharing', 'AirPlay audio to the computer.', K, 'speaker'],
      ['remote', 'Remote Input', 'Touchpad and keyboard for the computer.', V, 'touchpad'],
      ['rezume', 'Handoff', 'Continue a page or document on the other device.', O, 'resume'],
    ],
    computer: [
      ['cursor', 'Shared Mouse', 'One mouse across both screens, past the screen edge.', B, 'mouse'],
      ['keyboard', 'Shared Keyboard', 'Input follows the pointer.', B, 'keyboard'],
      ['clipboard', 'Clipboard Sync', 'Copied text, images and files on both computers.', G, 'clipboard'],
      ['files', 'Drag and Drop', 'Files dragged across the screen edge.', C, 'folder'],
      ['view', 'Screen Sharing', 'Remote desktop with full control.', V, 'screen'],
      ['share', 'Display Extension', 'Use this display as a second monitor.', C, 'monitor'],
      ['apps', 'App Sharing', 'Remote apps as separate local windows.', O, 'apps'],
      ['mount', 'Network Drive', 'Remote folders mounted as a local drive.', C, 'drive'],
      ['audio', 'Audio Sharing', 'Audio streaming in either direction.', K, 'speaker'],
      ['notifications', 'Notification Sync', 'Remote notifications on this desktop.', R, 'bell'],
      ['terminal', 'Remote Terminal', 'A shell session on the other computer.', N, 'terminal'],
      ['rezume', 'Handoff', 'Continue a page or document on the other device.', O, 'resume'],
    ],
    tv: [
      ['mirror', 'Screen Casting', 'Mirror or extend this display, up to 4K.', C, 'tv'],
      ['audio', 'Audio Sharing', 'Audio streaming in either direction.', K, 'speaker'],
      ['cursor', 'Shared Mouse and Keyboard', 'Control the TV with this computer’s input.', B, 'mouse'],
      ['files', 'Media Playback', 'Play videos and photos from this computer.', C, 'folder'],
      ['clipboard', 'Clipboard Sync', 'Paste links and search text on the TV.', G, 'clipboard'],
    ],
    web: [
      ['mirror', 'Screen Sharing', 'This display in any browser, with no install.', C, 'globe'],
      ['remote', 'Remote Input', 'Touchpad and keyboard from the browser.', V, 'touchpad'],
      ['files', 'File Transfer', 'Files in both directions by drag and drop.', C, 'folder'],
      ['clipboard', 'Clipboard Sync', 'Copied text on both devices.', G, 'clipboard'],
      ['audio', 'Audio Sharing', 'This computer’s audio in the browser.', K, 'speaker'],
      ['camera', 'Camera Sharing', 'The browser’s camera as a webcam.', N, 'camera'],
    ],
  };
  const KINDS = [['android', 'Android phone', 'android'], ['ios', 'iPhone or iPad', 'iphone'], ['computer', 'PC or Mac', 'laptop'], ['tv', 'Android TV', 'tv'], ['web', 'Any browser', 'globe']];
  // The app's own list and flags (General › Language); Traditional Chinese has none.
  const { LANGS } = UI;
  const DOWNLOAD = 'https://github.com/InukaAsith/TwinDesk/releases/latest'; // every app's download, the same page for all
  const FOUR = ['native', 'stream', 'flick', 'plugins']; // what TwinDesk 4 is
  const SETUP = ['intro', 'language', ...FOUR, 'features', 'howMany', 'connect', 'done'];

  // ---- small DOM kit ----
  const el = (tag, props = {}, kids = []) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'html') e.innerHTML = v; else if (k === 'on') e.onclick = v; else if (k === 'style') e.style.cssText = v; /* the CSSOM: the window's CSP allows no style attribute */ else e.setAttribute(k, v);
    }
    for (const c of [].concat(kids)) if (c != null) e.append(c);
    return e;
  };
  const btn = (label, on, cls = '') => el('button', { class: 'btn ' + cls, text: label, on });

  const node = (x, y, icon, r) => `<g transform="translate(${x} ${y})"><circle r="${r}" fill="#1b2340" stroke="#3d8bff" stroke-opacity=".5" class="pulse"/><g transform="translate(-13 -13)" color="#cfe3ff">${ICON(icon, 26)}</g></g>`;
  const oneArt = () => `<svg viewBox="0 0 300 140" width="260" aria-hidden="true"><line class="lk" x1="80" y1="70" x2="220" y2="70"/>${node(70, 70, 'laptop', 36)}${node(230, 70, 'android', 30)}</svg>`;
  const manyArt = () => {
    const p = [[150, 70, 'laptop', 34], [50, 36, 'monitor', 26], [250, 36, 'tv', 26], [62, 114, 'android', 24], [238, 114, 'tablet', 24]];
    let l = '';
    for (let i = 1; i < p.length; i++) l += `<line class="lk" x1="150" y1="70" x2="${p[i][0]}" y2="${p[i][1]}"/>`;
    l += '<line class="lk" x1="50" y1="36" x2="250" y2="36" opacity=".45"/><line class="lk" x1="62" y1="114" x2="238" y2="114" opacity=".45"/>';
    return `<svg viewBox="0 0 300 140" width="260" aria-hidden="true">${l}${p.map((x) => node(...x)).join('')}</svg>`;
  };


  // ---- the app's state: who is connected, who asks to pair ----
  // One-to-one: the other computer or the phone (s.client, a Windows or Linux link); Multi-device: its devices.
  function connected(s) {
    if (!s) return null;
    const peer = (s.peers || []).find((p) => p && p.connected && p.state !== 'via');
    if (peer) return peer.name || t('Your device');
    const ph = s.phone || {};
    const near = (ph.nearby || []).find((d) => d && d.connected);
    if (near) return near.name || t('Your phone');
    if (s.client) return s.client.name || t('Your device');
    if (s.link && s.link.state === 'connected') return (s.paired && (s.paired.name || s.paired.macName)) || t('Your device');
    if (ph.connected) return ph.name || t('Your phone');
    return null;
  }
  // A device asks to pair with this one (a phone that scanned the code, a computer's Connect): Allow here.
  function asking(s, mac) {
    const p = s && s.pairing;
    if (!p || p.allowed) return null;
    if (!mac && p.role && p.role !== 'host') return null; // Windows, Linux: this one asked the other
    return { name: p.name || t('A device'), code: p.code || '', qr: !!p.qr, wired: !!p.wired };
  }


  // ---- the steps ----
  const st = { step: 'intro', news: false, kind: 'android', feat: 0, many: null, later: false, multi: false, mac: MAC, lang: I18n.locale };
  const save = () => !st.news && keep({ open: true, step: st.step, kind: st.kind, many: st.many, later: st.later, wantsTour: !!st.wantsTour });
  let timers = [];
  const every = (fn, ms) => { timers.push(setInterval(fn, ms)); };
  let wrap = null;
  let pill = null;
  let refresh = null; // (state) => a shown switch as it is now
  const go = (name) => { st.step = name; save(); draw(); };
  // The steps there are: no Flick where it's switched off (General › Plugins & Modules).
  const steps = () => {
    const off = (window.TdModules && TdModules.off) || [];
    return (st.news ? FOUR : SETUP).filter((n) => n !== 'flick' || !(off.includes('edgeflick') || off.includes('files')));
  };
  const near = (by) => { const l = steps(); return l[l.indexOf(st.step) + by]; };
  const close = (tour) => {
    for (const x of timers) clearInterval(x);
    timers = [];
    refresh = null;
    if (!st.news) keep({ open: false });
    if (wrap) wrap.remove();
    if (pill) pill.remove();
    wrap = pill = null;
    if (tour && window.Tour) Tour.start();
  };
  // A page in the window (Connection, TwinDesk iPhone, TwinDesk Web): the setup steps aside, a small
  // Continue setup button stays, and it says when the device is connected.
  const goPage = (tab) => {
    UI.go(tab);
    wrap.hidden = true;
    pill = pill || el('div', { class: 'tw-pill', role: 'status' });
    const label = el('span', { text: t('Setting up TwinDesk') });
    const back = btn(t('Continue setup'), () => { wrap.hidden = true; wrap.hidden = false; pill.remove(); pill = null; });
    pill.replaceChildren(label, back);
    document.body.append(pill);
    const watch = setInterval(() => {
      if (!pill) { clearInterval(watch); return; }
      const name = connected(UI.state);
      if (name) { pill.classList.add('good'); label.textContent = t('{name} is connected', { name }); }
    }, 1000);
    timers.push(watch);
  };
  const api2 = { call: (op, o) => (op === 'done' ? close(false) : op === 'tour' ? close(true) : op === 'go' ? goPage(o.tab) : null) };

  function draw() {
    for (const x of timers) clearInterval(x);
    timers = [];
    if (!wrap) {
      wrap = el('div', { class: 'tw', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Set up TwinDesk') });
      document.body.append(wrap);
      document.body.classList.toggle('mac-shell', MAC);
    }
    refresh = null;
    const l = steps();
    const at = l.indexOf(st.step);
    const from = st.news ? 0 : 1; // the intro has no dot
    const dots = el('div', { class: 'dots' }, at >= from ? l.slice(from).map((_, i) => el('i', { class: i + from <= at ? 'on' : '' })) : []);
    wrap.replaceChildren(el('div', { class: 'top' }, [dots]));
    const last = at === l.length - 1;
    if (at > from && (st.news || !last)) wrap.append(btn(t('Back'), () => go(near(-1)), 'back'));
    if (at >= from && !last) wrap.append(btn(t(st.news ? 'Skip' : 'Set up later'), () => close(false), 'later'));
    const step = el('div', { class: 'step' });
    wrap.append(step);
    const next = () => btn(t(st.news && last ? 'Done' : 'Continue'), () => (near(1) ? go(near(1)) : close(false)), 'pri');
    PAGES[st.step](step, next);
  }
  // All your devices.
  function intro() {
    wrap.hidden = true;
    TwinIntro.play(document.body, {
      icon: 'assets/sidebar-icon@4x.png', // each app's own icon (the sidebar's), already in every installer
      onDone: (c) => {
        if (c === 'skip') { close(false); return; }
        st.wantsTour = c === 'tour';
        wrap.hidden = false;
        go('language');
      },
    });
  }

  // The language. A new one restarts TwinDesk; the setup comes back here.
  function language(step, next) {
    step.append(el('h1', { text: t('Choose your language') }), el('p', { class: 'lead', text: t('You can change it later in General.') }));
    const g = el('div', { class: 'langs', role: 'radiogroup', 'aria-label': t('Language') });
    for (const [id, name, en, flag] of LANGS) {
      const b = el('button', { class: 'lang' + (st.lang === id ? ' on' : ''), role: 'radio', 'aria-checked': String(st.lang === id), lang: id }, [
        el('span', { class: 'flag', text: flag, 'aria-hidden': 'true' }), el('span', {}, [el('b', { text: name }), el('small', { text: en })])]);
      b.onclick = () => { st.lang = id; draw(); };
      g.append(b);
    }
    const goOn = btn(t('Continue'), async () => {
      if (st.lang === I18n.locale) { go(near(1)); return; }
      st.step = near(1);
      await save();
      goOn.disabled = true;
      goOn.textContent = t('Restarting…');
      api.act('setLanguage', st.lang); // TwinDesk restarts in it; the setup opens again at the next step
      
    }, 'pri');
    step.append(g, el('div', { class: 'go' }, [goOn]));
  }

  // The features of each kind of device, with the pages' own scenes.
  function features(step) {
    step.append(el('h1', { text: t('Features by device') }), el('p', { class: 'lead', text: t('Select a device type to see its features.') }));
    const tabs = el('div', { class: 'kinds', role: 'tablist' });
    for (const [id, name, icon] of KINDS) {
      const b = el('button', { class: st.kind === id ? 'on' : '', role: 'tab', 'aria-selected': String(st.kind === id), html: ICON(icon, 16) });
      b.append(t(name));
      b.onclick = () => { st.kind = id; st.feat = 0; save(); draw(); };
      tabs.append(b);
    }
    const F = FEATS[st.kind];
    const stage = el('div', { class: 'stage', 'aria-live': 'polite' });
    const list = el('div', { class: 'flist' });
    let shown = -1;
    const show = (i) => {
      st.feat = i;
      const [scene, name, line, col] = F[i];
      if (shown !== i) stage.replaceChildren(FeatureArt.picture(scene, { color: `linear-gradient(${col})` }), el('div', { class: 'cap' }, [el('b', { text: t(name) }), el('small', { text: t(line) })]));
      shown = i;
      list.querySelectorAll('button').forEach((b, j) => {
        b.classList.remove('on');
        if (j === i) { void b.offsetWidth; b.classList.add('on'); b.scrollIntoView({ block: 'nearest' }); }
      });
    };
    let auto = 0;
    const restart = () => { clearInterval(auto); timers = timers.filter((x) => x !== auto); auto = setInterval(() => show((st.feat + 1) % F.length), 4000); timers.push(auto); };
    F.forEach(([, name, , col, icon], i) => {
      const b = el('button', {}, [el('i', { style: `background:linear-gradient(${col})`, html: ICON(icon, 15) }), t(name)]);
      b.onclick = () => { show(i); restart(); };
      list.append(b);
    });
    const later = btn(t('I’ll add devices later'), () => { st.later = true; go('howMany'); }, 'big');
    const conn = btn(t('Connect device'), () => { st.later = false; go('howMany'); }, 'pri');
    step.append(tabs, el('div', { class: 'show' }, [stage, list]), el('div', { class: 'go' }, [later, conn]));
    show(Math.min(st.feat, F.length - 1));
    restart();
  }

  // ---- what TwinDesk 4 is: on a first start, and alone after an update ----
  const HERE = document.currentScript.src.replace(/[^/]*$/, '');
  // One layout for all four: the words and buttons, and next to them what it looks like.
  const page = (step, words, sight, foot) => step.append(el('div', { class: 'two' }, [el('div', { class: 'say' }, words), el('div', { class: 'see' }, [sight]), foot]));
  const h = (title) => el('h1', { text: t(title) });
  const say = (s, v, cls) => el('p', cls ? { class: cls, text: t(s, v) } : { text: t(s, v) });
  const sum = (n, label) => el('div', {}, [el('b', { text: n, 'data-literal': '' }), say(label)]);
  const go4 = (...b) => el('div', { class: 'go' }, b);
  // The logo with a 4 of glass on its corner: the logo is seen through it, blurred, under a light tint, a lit rim and a shine.
  const FOUR_D = 'M140 104 117 143H165M151 126V166';
  const LOGO4 = `<svg viewBox="0 0 176 176" aria-hidden="true"><defs>
    <linearGradient id="tw-4t" gradientUnits="userSpaceOnUse" x1="115" y1="97" x2="160" y2="174"><stop offset="0" stop-color="#fff" stop-opacity=".62"/><stop offset=".45" stop-color="#cfe2ff" stop-opacity=".2"/><stop offset="1" stop-color="#7fd0ff" stop-opacity=".38"/></linearGradient>
    <linearGradient id="tw-4r" gradientUnits="userSpaceOnUse" x1="115" y1="97" x2="165" y2="174"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity=".85"/></linearGradient>
    <filter id="tw-4b" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3.2"/></filter>
    <filter id="tw-4s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4"/></filter>
    <filter id="tw-4h" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation=".7"/></filter>
    <mask id="tw-4m" maskUnits="userSpaceOnUse" x="0" y="0" width="176" height="176"><path class="d" d="${FOUR_D}" stroke="#fff" stroke-width="16"/></mask>
    <mask id="tw-4e" maskUnits="userSpaceOnUse" x="0" y="0" width="176" height="176"><path class="d" d="${FOUR_D}" stroke="#fff" stroke-width="16"/><path class="d" d="${FOUR_D}" stroke="#000" stroke-width="14.2"/></mask></defs>
    <image href="${HERE}logo-own.webp" width="154" height="154"/>
    <path class="d" d="${FOUR_D}" stroke="#0a0820" stroke-opacity=".5" stroke-width="15" transform="translate(0 4)" filter="url(#tw-4s)"/>
    <g mask="url(#tw-4m)"><rect width="176" height="176" fill="#2563f0"/><image href="${HERE}logo-own.webp" width="162" height="162" x="-3" y="-3" filter="url(#tw-4b)"/><rect width="176" height="176" fill="url(#tw-4t)"/></g>
    <path class="d" d="${FOUR_D}" stroke="url(#tw-4r)" stroke-width="17" mask="url(#tw-4e)"/>
    <path class="d" d="M137 103 115.500 139M147.500 125V134M147.500 152V164" stroke="#fff" stroke-opacity=".6" stroke-width="2" filter="url(#tw-4h)"/></svg>`;
  // TdStream's sign, large: glass behind, and the play button in front of it.
  const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="tw-p1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7cc4ff"/><stop offset="1" stop-color="#0a5bd8"/></linearGradient>'
    + '<linearGradient id="tw-p2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#c3dcff"/></linearGradient></defs>'
    + '<g stroke-width="3" stroke-linejoin="round"><path d="M3.500 4.500v15L15 12z" fill="url(#tw-p1)" stroke="url(#tw-p1)"/><path d="M9.500 5.500v13L20.500 12z" fill="url(#tw-p2)" stroke="url(#tw-p2)" opacity=".94"/></g></svg>';

  // Native, with what was measured against 3.4.2:
  //   latency   the pointer's way over an edge: KVM_EDGE_DWELL_MS, 150 ms, and now 1.73 (native/engine/test/kvmlatency.sh, half of them), where
  //             the edge has no resistance, a new install's. Someone who keeps the old 120 px has about 30.
  //   memory    hidden in the tray on Linux, every program's resident memory (RSS) added up: 654 MB, and now 75
  function native(step, next) {
    page(step, [el('h1', { class: 'meet', text: t('Meet TwinDesk 4') }), say('Fully native C++. New engine, new protocols. No Electron, no Node.js.', null, 'on'),
      el('div', { class: 'sums' }, [sum('85×', 'lower latency'), sum('8.7×', 'less memory')]),
      say('Compared with TwinDesk 3.4. Latency: pointer to the next screen, edge resistance off. Memory: in the tray, Linux (RSS).', null, 'fine'),
      go4(next())], el('div', { class: 'logo4', html: LOGO4 }));
  }

  // TdStream. docs/tdstream.md has the measurement: 16 ms from painted to seen, Moonlight with Sunshine 34 at its best there.
  // One computer and a simulated network: until it's measured on real ones, the page says test network.
  function stream(step, next) {
    const part = (sign, name, line) => {
      const i = el('i');
      if (UI.glassIcon) UI.glassIcon(i, 'linear-gradient(#3a4358, #232a3a)', sign);
      return el('div', {}, [i, el('b', { text: name, 'data-literal': '' }), el('span', { text: t(line) })]);
    };
    page(step, [el('h1', { class: 'td-name', html: UI.tdMark(44) + '<span data-literal>TdStream</span>' }), say('The fastest screen sharing and remote desktop.', null, 'on'),
      say('Encrypted UDP transport with forward error correction and no frame queue.'),
      el('div', { class: 'sums' }, [sum('16 ms', 'screen to screen'), sum('2.1×', 'lower latency than the leading alternative')]),
      say('1080p at 60 fps, measured on a stable test network.', null, 'fine'), go4(next())], el('div', { class: 'play', html: PLAY }),
    el('div', { class: 'parts' }, [part('cursor', 'TdV3', 'The fastest KVM'), part('doc', 'tdfast2', 'Faster file transfers')]));
  }

  // Flick as it looks (flick-demo.webp, from its video: off the phone, then back), and its switch for this computer (files.flickThrow).
  function flick(step, next) {
    const sw = UI.switch((v) => UI.api.setFiles({ flickThrow: v }), { label: t('Flick from this computer') });
    refresh = (s) => sw.set(!!(s && s.files && s.files.flickThrow === true));
    refresh(UI.state);
    page(step, [h('Flick'), say('Push a photo or file off the phone’s screen and it lands on this computer. Drag one over the screen edge here and it goes back.'),
      el('div', { class: 'sw' }, [el('b', { text: t('Flick from this computer') }), sw.el]),
      say('Dragging a file, pull it away from the edge, then throw it at the edge and let go. It goes to Downloads there', null, 'fine'), go4(next())],
    el('img', { class: 'fl', src: HERE + 'flick-demo.webp', alt: '' }));
    // Switched elsewhere meanwhile (the Files page in another window): as it is.
    every(() => api.state().then((s) => refresh && refresh(s), () => {}), 1000);
  }

  // The plugin store: Notchie with its own picture, then others with their icons (plugin-icon-….webp).
  const PLUGINS = [['notchie', 'Notchie', 'Music, files and devices at the top of the screen'], ['ai-agents', 'AI agents', 'Agents that use this computer and your phone'],
    ['command-palette', 'Command palette', 'Every device and action from the keyboard'], ['key-mapping', 'Key mapping', 'Phone games with the keyboard and mouse'],
    ['crossing-animations', 'Crossing animations', 'Styles for the pointer’s way across']];
  const item = ([id, name, line]) => el('div', {}, [el('img', { src: `${HERE}plugin-icon-${id}.webp`, alt: '' }),
    el('span', {}, [el('b', { text: name, 'data-literal': '' }), el('small', { text: t(line) })])]);
  function plugins(step, next) {
    const open = UI.openPlugins && UI.api.plugins ? btn(t('Open in plugin store'), () => UI.openPlugins('notchie'), 'big') : null;
    page(step, [h('Plugin store'), say('Add tools, pages, animations and themes at any time from Plugins & Modules.'), el('div', { class: 'pl' }, PLUGINS.slice(1).map(item)), go4(next(), open)],
      el('div', { class: 'star' }, [el('img', { class: 'cover', src: HERE + 'plugin-notchie.webp', alt: '' }), item(PLUGINS[0])]));
  }

  // One device or several. Multi-device on or off restarts TwinDesk; the setup comes back at Connect.
  function howMany(step) {
    step.append(el('h1', { text: t('How many devices will you use with this computer?') }),
      el('p', { class: 'lead', text: t('Two or more turns on Multi-device mode: every device connects to every other, and this computer lists them all. You can change it later.') }));
    const c = el('div', { class: 'choices' });
    const pick = async (many, b) => {
      st.many = many;
      const after = st.later ? 'done' : 'connect';
      if (many === st.multi) { go(after); return; }
      st.step = after;
      await save();
      c.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      b.querySelector('small').textContent = t('Restarting TwinDesk in this mode…');
      api.act('setMulti', many);
    };
    const one = el('button', { class: 'choice' + (st.many === false ? ' on' : '') }, [el('div', { html: oneArt() }), el('b', { text: t('Just one') }), el('small', { text: t('This computer and one phone, computer or TV') })]);
    const many = el('button', { class: 'choice' + (st.many ? ' on' : '') }, [el('div', { html: manyArt() }), el('b', { text: t('Two or more') }), el('small', { text: t('A phone, a PC, a tablet and a TV at the same time') })]);
    one.onclick = () => pick(false, one);
    many.onclick = () => pick(true, many);
    c.append(one, many);
    step.append(c);
    if (st.many !== null && st.many !== st.multi) step.append(el('p', { class: 'note', text: t('Changing the mode restarts TwinDesk. Setup continues after it.') }));
  }

  // Connect one, with the app's real pairing.
  function connect(step) {
    const k = KINDS.find((x) => x[0] === st.kind);
    const TITLE = { android: 'Connect your Android phone', ios: 'Connect your iPhone or iPad', computer: 'Connect your other computer', tv: 'Connect your Android TV', web: 'Connect a browser' };
    step.append(el('h1', { text: t(TITLE[st.kind]) }));
    const goPage = (tab) => api2.call('go', { tab });
    const status = el('div', { class: 'status', role: 'status' }, [el('span', { class: 'spin' }), t('Waiting for the device…')]);
    const ask = el('div');
    let left;
    let steps;
    if (st.kind === 'android') {
      // The phone pairing QR code (main's qrPair: a single-use twindesk://pair link) and, until the app is
      // there, its download.
      const qr = el('div', { class: 'qr' });
      const cap = el('small', { text: t('Pairing code') });
      let dl = false;
      const flip = btn(t('Show download code'), () => { dl = !dl; draw2(); });
      const draw2 = async () => {
        flip.textContent = dl ? t('Show pairing code') : t('Show download code');
        cap.textContent = dl ? t('Download the TwinDesk Android app') : t('Pairing code');
        if (dl) { qr.replaceChildren(window.Qr.canvas(DOWNLOAD, 4)); return; }
        const v = await api.qrPair().catch(() => null);
        if (dl) return;
        qr.replaceChildren(v && v.url ? window.Qr.canvas(v.url, 4) : el('div', { class: 'why', text: t((v && v.why) || 'Not ready yet') }));
      };
      draw2();
      every(() => { if (!dl) draw2(); }, 9 * 60 * 1000); // a new code every 10 minutes
      left = el('div', { class: 'qrbox' }, [qr, cap, flip]);
      steps = [
        [t('Install the TwinDesk Android app on the phone. Show download code opens its download page.')],
        [t('Open TwinDesk on the phone, on the same Wi-Fi network as this computer.')],
        [t('Tap Scan QR code in TwinDesk, or use the phone’s camera, and scan the pairing code.')],
        [t('Click Allow here when the phone asks.')],
        [t('Or connect it from Nearby on the Connection page.'), btn(t('Open the Connection page'), () => goPage('connection'))],
      ];
    } else {
      const qr = el('div', { class: 'qr' }, [window.Qr.canvas(DOWNLOAD, 4)]);
      left = st.kind === 'computer' || st.kind === 'tv'
        ? el('div', { class: 'qrbox' }, [qr, el('small', { text: t(st.kind === 'tv' ? 'Download the TwinDesk TV app' : 'Download TwinDesk') })])
        : el('div', { class: 'art', html: ICON(k[2], 120, 1.1) });
      steps = {
        computer: [
          [t('Install TwinDesk on the other computer. The code opens the download page.')],
          [t('Open it on the same network as this computer.')],
          [t('Find it under Nearby on the Connection page and click Connect.'), btn(t('Open the Connection page'), () => goPage('connection'))],
          [t('Check that both computers show the same code, then click Allow.')],
        ],
        tv: [
          [t('Install the TwinDesk TV app on the Android TV. The code opens the download page.')],
          [t('Open it on the same network as this computer.')],
          [t('Find it under Nearby on the Connection page and click Connect.'), btn(t('Open the Connection page'), () => goPage('connection'))],
        ],
        ios: [
          [t('Install TwinDesk on the iPhone or iPad from this computer, on the TwinDesk iPhone page.'), btn(t('Open TwinDesk iPhone'), () => goPage('iossign'))],
          [t('Open it on the same network as this computer.')],
          [t('Or share its screen and audio with AirPlay or a USB cable, from the same page.')],
        ],
        web: [
          [t('Turn on TwinDesk Web on its page here.'), btn(t('Open TwinDesk Web'), () => goPage('web'))],
          [t('Open the address it shows in any browser on the other device.')],
          [t('Enter the code, or click Allow here.')],
        ],
      }[st.kind];
    }
    const how = el('ol', { class: 'how' }, steps.map(([text, b]) => el('li', {}, [el('div', {}, [el('div', { text }), b || null])])));
    step.append(el('div', { class: 'conn' }, [left, el('div', {}, [how, ask, status])]));
    const goOn = btn(t('Continue'), () => go('done'), 'pri');
    goOn.disabled = true;
    const later = btn(t('I’ll add it later'), () => { st.later = true; go('done'); }, 'big');
    const other = btn(t('Connect something else'), () => go('features'), 'big');
    step.append(el('div', { class: 'go' }, [later, other, goOn]));

    let askKey = '';
    const poll = async () => {
      const s = await api.state().catch(() => null);
      const name = connected(s);
      if (name) {
        st.connectedName = name;
        status.className = 'status good';
        status.innerHTML = ICON('check', 18, 2.6);
        status.append(t('{name} is connected', { name }));
        goOn.disabled = false;
      }
      const a = asking(s, st.mac);
      const key = a ? JSON.stringify(a) : '';
      if (key === askKey) return;
      askKey = key;
      if (!a) { ask.replaceChildren(); return; }
      const hint = a.qr ? t('{name} scanned the pairing code.', { name: a.name }) : a.code ? t('Check that {name} shows the same code.', { name: a.name }) : t('Waiting for the code…');
      ask.replaceChildren(el('div', { class: 'ask', role: 'alert' }, [
        a.code && !a.wired ? el('div', { class: 'code', text: `${a.code.slice(0, 3)} ${a.code.slice(3)}` }) : null,
        el('div', { class: 't' }, [el('b', { text: t('{name} wants to pair', { name: a.name }) }), el('small', { text: hint })]),
        btn(t('Deny'), () => api.allow(false)), btn(t('Allow'), () => api.allow(true), 'pri')]));
    };
    poll();
    every(poll, 1000);
  }

  // Set up.
  function done(step) {
    step.append(el('div', { class: 'ok', style: 'color:#fff', html: ICON('check', 44, 2.6) }), el('h1', { text: t('You’re set up') }));
    const line = st.later ? t('Add a device at any time from the Connection page.')
      : st.multi || st.many ? t('Multi-device mode is on. Add more devices from Nearby in the sidebar.')
        : st.connectedName ? t('{name} is connected. Its features are in the sidebar.', { name: st.connectedName }) : t('Your device’s features are in the sidebar once it is connected.');
    step.append(el('p', { class: 'lead', text: line }));
    const tour = btn(t('Show me around'), () => api2.call('tour'), st.wantsTour ? 'pri' : 'big');
    const fin = btn(t('Finish'), () => api2.call('done'), st.wantsTour ? 'big' : 'pri');
    step.append(el('div', { class: 'go' }, [fin, tour]));
    (st.wantsTour ? tour : fin).focus();
  }


  const PAGES = { intro, language, native, stream, flick, plugins, features, howMany, connect, done };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && wrap && !wrap.hidden && st.step !== 'intro' && st.step !== 'done') close(false);
  });

  function begin(from) {
    if (wrap) return;
    Object.assign(st, { news: false, kind: 'android', feat: 0, many: null, later: false, wantsTour: false }, from || {});
    st.multi = !!(UI.state && Array.isArray(UI.state.peers)); // Multi-device runs (its state lists the devices)
    st.lang = I18n.locale;
    draw();
  }
  window.TwinFeatures = { FEATS, KINDS, ICON, DOWNLOAD }; // Explore shows the same (shared/ui-explore.js)
  window.TwinWelcome = {
    start: () => begin({ step: 'intro' }),
    news: () => begin({ step: 'native', news: true }),
    // After a restart for a new language or Multi-device: on at the step it was at.
    resume() {
      const s = load();
      if (!s || s.open !== true) return false;
      const k = ['android', 'ios', 'computer', 'tv', 'web'];
      begin({ step: SETUP.includes(s.step) ? s.step : 'language', kind: k.includes(s.kind) ? s.kind : 'android', many: typeof s.many === 'boolean' ? s.many : null, later: s.later === true, wantsTour: s.wantsTour === true });
      return true;
    },
  };
})();
