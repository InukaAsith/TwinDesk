// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The setup, in the main window, on a first start (shared/ui-tour.js starts it; Home's Get started too):
//   0 all your devices (the intro, shared/ui-intro.js)   1 the language   2 the features of each kind of
//   device (the pages' own scenes, shared/feature-art.js)   3 Flick and the plugin store   4 one device or several (Multi-device)
//   5 connect one: the real pairing (the phone pairing QR code, Allow / Deny here, the Connection page)
//   6 set up: Finish, or Show me around (shared/ui-tour.js).
// A new language or Multi-device restarts TwinDesk: where it was is kept (localStorage) and it goes on
// there. A page opened from it (the Connection page…) shows with a small Continue setup button.
//   TwinWelcome.start()   TwinWelcome.resume() → true when it went on from a restart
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
  const STEPS = 6; // language, devices, Flick and plugins, how many, connect, done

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
  const st = { step: 0, kind: 'android', feat: 0, many: null, later: false, multi: false, mac: MAC, lang: I18n.locale };
  const save = () => keep({ open: true, step: st.step, kind: st.kind, many: st.many, later: st.later, wantsTour: !!st.wantsTour });
  let timers = [];
  const every = (fn, ms) => { timers.push(setInterval(fn, ms)); };
  let wrap = null;
  let pill = null;
  const go = (n) => { st.step = n; save(); draw(); };
  const close = (tour) => {
    for (const x of timers) clearInterval(x);
    timers = [];
    keep({ open: false });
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
    const dots = el('div', { class: 'dots' }, st.step ? Array.from({ length: STEPS }, (_, i) => el('i', { class: i < st.step ? 'on' : '' })) : []);
    wrap.replaceChildren(el('div', { class: 'top' }, [dots]));
    if (st.step > 1 && st.step < STEPS) wrap.append(btn(t('Back'), () => go(st.step - 1), 'back'));
    if (st.step && st.step < STEPS) wrap.append(btn(t('Set up later'), () => close(false), 'later'));
    const step = el('div', { class: 'step' });
    wrap.append(step);
    const next = (label = t('Continue'), to = st.step + 1) => btn(label, () => go(to), 'pri');
    [intro, language, features, extras, howMany, connect, done][st.step](step, next);
  }
  // 0: all your devices.
  function intro() {
    wrap.hidden = true;
    TwinIntro.play(document.body, {
      icon: 'assets/sidebar-icon@4x.png', // each app's own icon (the sidebar's), already in every installer
      onDone: (c) => {
        if (c === 'skip') { close(false); return; }
        st.wantsTour = c === 'tour';
        wrap.hidden = false;
        go(1);
      },
    });
  }

  // 1: the language. A new one restarts TwinDesk; the setup comes back here.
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
      if (st.lang === I18n.locale) { go(2); return; }
      st.step = 2;
      await save();
      goOn.disabled = true;
      goOn.textContent = t('Restarting…');
      api.act('setLanguage', st.lang); // TwinDesk restarts in it; the setup opens again at the next step
      
    }, 'pri');
    step.append(g, el('div', { class: 'go' }, [goOn]));
  }

  // 2: the features of each kind of device, with the pages' own scenes.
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
    const later = btn(t('I’ll add devices later'), () => { st.later = true; go(3); }, 'big');
    const conn = btn(t('Connect device'), () => { st.later = false; go(3); }, 'pri');
    step.append(tabs, el('div', { class: 'show' }, [stage, list]), el('div', { class: 'go' }, [later, conn]));
    show(Math.min(st.feat, F.length - 1));
    restart();
  }

  // 3: Flick as it looks (flick-demo.webp, from its video: off the phone, then back), and what the plugin store adds, with the
  // store's own icons (plugin-icon-….webp).
  const HERE = document.currentScript.src.replace(/[^/]*$/, '');
  // The store's own plugins by name (names stay as they are).
  const PLUGINS = [['notchie', 'Notchie', 'Music, files and devices at the top of the screen'], ['ai-agents', 'AI agents', 'Agents that use this computer and your phone'],
    ['command-palette', 'Command palette', 'Every device and action from the keyboard'], ['key-mapping', 'Key mapping', 'Phone games with the keyboard and mouse'], ['crossing-animations', 'Crossing animations', 'Styles for the pointer’s way across']];
  function extras(step, next) {
    step.append(el('h1', { text: t('Flick and plugins') }), el('p', { class: 'lead', text: t('Send files with a flick, and add what you like.') }));
    const flick = el('div', { class: 'extra' }, [el('img', { class: 'fl', src: HERE + 'flick-demo.webp', alt: '' }), el('b', { text: t('Flick') }),
      el('small', { text: t('Push a photo or file off the phone’s screen and it lands on this computer. Drag one over the screen edge here and it goes back.') })]);
    const list = el('div', { class: 'pl' }, PLUGINS.map(([id, name, line]) => el('div', {}, [el('img', { src: `${HERE}plugin-icon-${id}.webp`, alt: '' }),
      el('span', {}, [el('b', { text: name, 'data-literal': '' }), el('small', { text: t(line) })])])));
    const store = el('div', { class: 'extra' }, [list, el('b', { text: t('Plugin store') }), el('small', { text: t('Add tools, pages, animations and themes at any time from Plugins & Modules.') })]);
    step.append(el('div', { class: 'extras' }, [flick, store]), el('div', { class: 'go' }, [next()]));
  }

  // 4: one device or several. Multi-device on or off restarts TwinDesk; the setup comes back at Connect.
  function howMany(step) {
    step.append(el('h1', { text: t('How many devices will you use with this computer?') }),
      el('p', { class: 'lead', text: t('Two or more turns on Multi-device mode: every device connects to every other, and this computer lists them all. You can change it later.') }));
    const c = el('div', { class: 'choices' });
    const pick = async (many, b) => {
      st.many = many;
      const after = st.later ? 6 : 5;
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

  // 5: connect one, with the app's real pairing.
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
    const goOn = btn(t('Continue'), () => go(6), 'pri');
    goOn.disabled = true;
    const later = btn(t('I’ll add it later'), () => { st.later = true; go(6); }, 'big');
    const other = btn(t('Connect something else'), () => go(2), 'big');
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

  // 6: set up.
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


  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && wrap && !wrap.hidden && st.step > 0 && st.step < STEPS) close(false);
  });

  function begin(from) {
    if (wrap) return;
    Object.assign(st, { kind: 'android', feat: 0, many: null, later: false, wantsTour: false }, from || {});
    st.multi = !!(UI.state && Array.isArray(UI.state.peers)); // Multi-device runs (its state lists the devices)
    st.lang = I18n.locale;
    draw();
  }
  window.TwinFeatures = { FEATS, KINDS, ICON, DOWNLOAD }; // Explore shows the same (shared/ui-explore.js)
  window.TwinWelcome = {
    start: () => begin({ step: 0 }),
    // After a restart for a new language or Multi-device: on at the step it was at.
    resume() {
      const s = load();
      if (!s || s.open !== true) return false;
      const k = ['android', 'ios', 'computer', 'tv', 'web'];
      begin({ step: Math.max(1, Math.min(STEPS, s.step | 0)), kind: k.includes(s.kind) ? s.kind : 'android', many: typeof s.many === 'boolean' ? s.many : null, later: s.later === true, wantsTour: s.wantsTour === true });
      return true;
    },
  };
})();
