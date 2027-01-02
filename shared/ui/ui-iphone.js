// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connecting an iPhone or iPad (Mac, PC and Linux windows, both modes). One set of parts, used by the
// TwinDesk iPhone page (shared/ui/ui-ios-sign.js), Connection, and the iPhone's own Overview:
//   UI.iphone.connect()  the popup, the same from every page: checks what this computer can do, pairs the
//     TwinDesk app with a QR code, asks what to connect over, then says what works and what doesn't.
//   UI.iphone.slider()   Hybrid | TwinDesk | ANCS -> { el, update(s) }; state.ancs.mode, so every one
//     in the window moves together. Shown while an iPhone is connected, or its Bluetooth is on.
//   UI.iphone.tab()      the page's Connect tab -> { cards, update(s), open(id) }
//   UI.iphone.settings() the page's ANCS settings tab -> { cards, update(s) }
// ANCS is Apple's own notification service for a paired Bluetooth accessory: notifications, calls, what's
// playing and the battery, with nothing installed on the phone (shared/ancsmanager.js).
'use strict';

(function () {
  const { el } = UI;
  const t = (s, v) => (window.I18n ? I18n.t(s, v) : s.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? v[k] : m)));
  const mac = /Mac/.test(navigator.platform || '');
  const linux = !mac && /Linux/.test(navigator.platform || '');
  const win = !mac && !linux;
  const here = () => (mac ? t('this Mac') : linux ? t('this computer') : t('this PC'));
  // The pages' own icons and colours (their UI.tab).
  const LOOK = {
    ancs: ['bell', 'linear-gradient(#ff6961, #ff3b30)'],
    full: ['phone', 'linear-gradient(#5e5ce6, #3634a3)'],
    web: ['globe', 'linear-gradient(#5ac8fa, #007aff)'],
  };
  const glass = (id) => {
    const e = el('span', { class: 'im-ic', attrs: { 'aria-hidden': 'true' } });
    if (UI.glassIcon) UI.glassIcon(e, LOOK[id][1], LOOK[id][0]);
    return e;
  };
  // The pictures in the icon's own colours (the phone's icon has its own, shared/ui/ui-icons.js).
  const art = (scene, id) => (window.FeatureArt ? FeatureArt.picture(scene, { color: id === 'full' ? '#38c6e8 #1590ff' : LOOK[id][1] }) : el('div'));
  const onIphone = (s) => !!(s && UI.isIphone && UI.isIphone(s) && UI.anyConnected(s));
  const nameOf = (s) => (s && s.phone && s.phone.connected && s.phone.connected.name) || (s && s.peer && s.peer.name) || (s && s.client && s.client.name) || t('iPhone');
  const setAncs = (p) => UI.api.setAncs && UI.api.setAncs(p);
  const scan = () => UI.api.ancsScan && UI.api.ancsScan();
  // The iPhones paired over Bluetooth here; one that's there twice (its sound, its data) is one phone.
  const known = (s) => {
    const all = (s && s.ancs && s.ancs.found) || [];
    return all.filter((d) => d.bond || !all.some((x) => x.bond && x.name === d.name));
  };
  const bonded = (s) => known(s).find((d) => d.bond) || (s && s.ancs && s.ancs.running ? { name: s.ancs.name, bond: true, on: true } : null);
  // The TwinDesk app of the iPhone whose Bluetooth is linked, near but not in a session: { id, name } or null.
  // The only iPhone near is that one (the app and Bluetooth may name it differently); of several, the one of its name.
  const near = (s) => {
    const all = ((s && s.phone && s.phone.nearby) || []).filter((d) => d && d.os === 'ios' && !d.connected);
    return s && s.ancs && s.ancs.running ? (all.length === 1 ? all[0] : all.find((d) => d.name === s.ancs.name) || null) : null;
  };
  // Disconnect (until Connect) and Unlink (this iPhone forgotten here) of its Bluetooth, and the app's Connect full.
  function links() {
    const full = UI.button(t('Connect full'), () => { const d = near(UI.state); if (d) UI.api.connectPhone(d.id); }, 'small primary');
    const off = UI.button(t('Disconnect'), () => setAncs({ off: !UI.state.ancs.off }), 'small');
    let arm = 0;
    const calm = () => { clearTimeout(arm); arm = 0; unlink.textContent = t('Unlink'); };
    const unlink = UI.button(t('Unlink'), () => {
      if (!arm) { unlink.textContent = t('Unlink this iPhone?'); arm = setTimeout(calm, 4000); return; }
      calm();
      setAncs({ mode: 'app', dev: null, book: false, off: false });
    }, 'small');
    return {
      full, off, unlink,
      update(s) {
        const a = s.ancs || {}, d = near(s), ph = s.phone || {}, going = !!(d && ph.connecting && ph.connecting.id === d.id);
        full.hidden = !d || !UI.api.connectPhone;
        full.disabled = going;
        full.textContent = going ? t('Connecting…') : t('Connect full');
        off.textContent = a.off ? t('Connect') : t('Disconnect');
        off.hidden = unlink.hidden = a.mode === 'app' || !(a.dev || a.running);
      },
    };
  }
  // The Connection page's card about it.
  function ancsCard() {
    if (!UI.api.setAncs) return null;
    const b = links();
    const row = UI.row('', '', [b.full, b.off, b.unlink], { literal: true });
    const card = UI.card(t('iPhone over Bluetooth'), [row]);
    return {
      el: card,
      update(s) {
        const a = s.ancs || {};
        card.hidden = !a.mode || a.mode === 'app' || !(a.dev || a.running);
        if (card.hidden) return;
        b.update(s);
        row.label.textContent = a.name || t('iPhone');
        row.setHint(a.off ? t('Disconnected. Connect to get its calls, messages and notifications again.')
          : !a.running ? t('Not in reach. It connects by itself when it’s near.')
          : near(s) ? t('Connected over Bluetooth. TwinDesk is near too: Connect full adds files, clipboard, photos and its screen.')
          : t('Connected over Bluetooth, for calls, messages and notifications.'));
      },
    };
  }
  const canBle = (s) => { const c = s && s.ancs && s.ancs.caps; return c ? c.radio && c.le && c.central : null; };

  const MODES = [
    { id: 'hybrid', icon: 'link', name: t('Hybrid'), sub: t('Hybrid: the TwinDesk app and Bluetooth') },
    { id: 'app', icon: 'phone', name: t('TwinDesk'), sub: t('TwinDesk only: everything through the app') },
    { id: 'ancs', icon: 'bluetooth', name: t('ANCS'), sub: t('ANCS only: notifications over Bluetooth') },
  ];

  // The three ways as one pill; pick(id). LIST, label: another choice (shared/ui/ui-android.js).
  function modes(pick, LIST = MODES, label = t('How the iPhone connects')) {
    const box = el('div', { class: 'im-modes', attrs: { role: 'radiogroup', 'aria-label': label } });
    const btns = LIST.map((m, i) => {
      const b = el('button', { class: 'im-mode', title: m.sub, attrs: { type: 'button', role: 'radio', 'aria-label': m.sub } }, [UI.lineIcon(m.icon), el('span', { text: m.name })]);
      b.onclick = () => { set(m.id); pick(m.id); };
      b.onkeydown = (e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault();
        const next = btns[(i + d + btns.length) % btns.length];
        next.focus();
        next.click();
      };
      box.append(b);
      return b;
    });
    function set(id) {
      LIST.forEach((m, i) => {
        const on = m.id === id;
        btns[i].classList.toggle('on', on);
        btns[i].setAttribute('aria-checked', String(on));
        btns[i].tabIndex = on ? 0 : -1;
      });
    }
    set(LIST === MODES ? 'app' : '');
    return { el: box, set };
  }

  // How the Bluetooth side is doing, in a line.
  function stateText(a) {
    if (!a || a.mode === 'app') return '';
    if (a.running) return t('Bluetooth is connected to {name}.', { name: a.name || t('iPhone') });
    return t('Waiting for the iPhone over Bluetooth…');
  }

  function slider() {
    const m = modes((id) => {
      const app = id === 'app' && !onIphone(UI.state) ? near(UI.state) : null; // looked up first: it's known by the Bluetooth link
      setAncs({ mode: id });
      if (app && UI.api.connectPhone) UI.api.connectPhone(app.id); // TwinDesk only: Bluetooth lets go, the app takes over
      if (id === 'app') return;
      const s = UI.state;
      if (canBle(s) === false || (s.ancs && s.ancs.found && !bonded(s))) connect('bluetooth'); // it can't work yet: what's missing
    });
    const note = el('div', { class: 'im-note', attrs: { role: 'status' } });
    const box = el('div', { class: 'im-slider' }, [m.el, note]);
    let asked = false;
    return {
      el: box,
      update(s) {
        const a = s && s.ancs;
        box.hidden = !UI.api.setAncs || !a || !(onIphone(s) || a.running || (a.mode === 'app' && a.dev)); // TwinDesk picked with the app not open there: still the way back
        if (box.hidden) return;
        if (!asked) { asked = true; scan(); } // once: which iPhone is paired, for the pick above
        m.set(a.mode || 'app');
        const text = a.running ? '' : stateText(a); // only while something is missing
        if (note.textContent !== text) note.textContent = text;
        note.hidden = !text;
      },
    };
  }

  // One line of a list: an icon, what it is, a hint, and a sign (ok, warn, bad, off, wait).
  const SIGN = { ok: 'check', warn: 'warn', bad: 'close', off: 'minus' };
  function line(icon, label) {
    const hint = el('span', { class: 'hint' });
    const sign = el('span', { class: 'dr-sign', attrs: { 'aria-hidden': 'true' } });
    const e = el('div', { class: 'dr-row' }, [el('span', { class: 'dr-ic' }, [UI.lineIcon(icon)]), el('div', { class: 'dr-text' }, [el('span', { class: 'label', text: label }), hint]), sign]);
    return { el: e, set(level, text) {
      if (e.dataset.level !== level) {
        e.dataset.level = level;
        sign.classList.toggle('spin', level === 'wait');
        sign.replaceChildren(...(SIGN[level] ? [UI.lineIcon(SIGN[level])] : []));
      }
      if (hint.textContent !== text) hint.textContent = text;
    } };
  }

  // The pairing code, drawn again when it runs out. show(true) while it's on screen.
  function qrBox() {
    const img = el('div', { class: 'im-qr', attrs: { role: 'img', 'aria-label': t('Pairing QR code') } });
    let url = '';
    let timer = null;
    async function draw() {
      const v = UI.api.qrPair && window.Qr ? await UI.api.qrPair() : null;
      if (!v || !v.url) {
        url = '';
        img.replaceChildren(el('span', { class: 'im-qr-why', text: t((v && v.why) || 'Not ready yet') }));
      } else if (v.url !== url) {
        url = v.url;
        const c = Qr.canvas(url, 6);
        c.className = 'im-qr-canvas';
        img.replaceChildren(c);
      }
    }
    return { el: img, show(on) {
      clearInterval(timer);
      timer = null;
      if (on) { draw(); timer = setInterval(draw, 5000); }
    } };
  }

  // The steps to pair the iPhone over Bluetooth, a picture each.
  function bluetoothSteps() {
    return win ? [
      { scene: 'ios-scan', title: t('Scan the code in Phone Link'), text: t('Open Phone Link on this PC and choose iPhone. It shows a QR code: scan it with the iPhone’s camera and open what it offers.') },
      { scene: 'ios-code', title: t('Pair with the same code'), text: t('The iPhone and this PC show the same number. Tap Pair on the iPhone, and confirm it here.') },
      { scene: 'ios-share', title: t('Share notifications'), text: t('On the iPhone open Settings › Bluetooth, tap ⓘ beside this PC, and turn on Share System Notifications.') },
      { scene: 'notifications', title: t('They come to TwinDesk'), text: t('TwinDesk uses the pairing from now on. You can close Phone Link; with both open, everything shows twice.') },
    ] : [
      { scene: 'connect', title: t('Open Bluetooth on both'), text: t('Open Bluetooth settings on {computer} and Settings › Bluetooth on the iPhone, and keep both open.', { computer: here() }) },
      { scene: 'ios-code', title: t('Pair with the same code'), text: t('Choose the iPhone on {computer}. Both show the same number: tap Pair on the iPhone, and confirm it here.', { computer: here() }) },
      { scene: 'ios-share', title: t('Share notifications'), text: t('On the iPhone open Settings › Bluetooth, tap ⓘ beside {computer}, and turn on Share System Notifications.', { computer: here() }) },
    ];
  }
  const openBluetooth = () => (win ? UI.api.openLink('phoneLink') : UI.api.openBluetoothSettings && UI.api.openBluetoothSettings());
  const openBluetoothBtn = (cls) => (win || UI.api.openBluetoothSettings ? UI.button(win ? t('Open Phone Link') : t('Open Bluetooth settings'), openBluetooth, cls) : null);
  const stepCards = (steps, look) => el('div', { class: 'im-steps' }, steps.map((x, i) => el('div', { class: 'card im-step' }, [
    art(x.scene, look),
    el('div', { class: 'im-step-text' }, [el('span', { class: 'im-num', text: String(i + 1) }), el('div', {}, [el('h3', { text: x.title }), el('p', { text: x.text })])]),
    x.action || null,
  ])));

  // ---- the popup ----
  let open = null;
  // at: '' from the start, 'bluetooth' the Bluetooth part alone.
  // again: pair it over Bluetooth even with one paired here already. alone: without the TwinDesk app there.
  // tail: through Tailscale. back: where Back goes from the first step (shared/ui/ui-connect.js).
  function connect(at = '', again = false, alone = false, { tail = false, back: from = null } = {}) {
    if (open) return;
    const ORDER = at === 'bluetooth' ? ['bluetooth', 'done'] : ['check', 'pair', 'choose', 'bluetooth', 'done'];
    let step = ORDER[0];
    let mode = '';
    const began = Date.now();
    const wasOn = onIphone(UI.state);
    const title = el('h2');
    const verdict = el('p', { class: 'dr-verdict' });
    const dots = el('div', { class: 'im-dots', attrs: { 'aria-hidden': 'true' } });
    const body = el('div', { class: 'im-body' });
    const back = UI.button(t('Back'), () => go(-1));
    const next = UI.button(t('Continue'), () => act[step] ? act[step]() : go(1), 'primary');
    const extra = el('span', { class: 'im-extra' });
    const dlg = el('dialog', { class: 'sf-dialog dr-dialog im-dialog' }, [el('div', { class: 'sf-sheet dr-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Connect an iPhone or iPad') } }, [
      el('div', { class: 'dr-head' }, [title, verdict]), body,
      el('div', { class: 'sf-foot' }, [back, extra, el('span', { class: 'sf-grow' }), dots, el('span', { class: 'sf-grow' }), next]),
    ])]);

    // Check: what this computer has for it.
    const net = line('wifi', t('Wi-Fi or network'));
    const ble = line('bluetooth', t('Bluetooth'));
    const mate = line('phone', t('iPhone paired over Bluetooth'));
    const checks = el('div', { class: 'dr-list' }, [net.el, ble.el, mate.el]);

    // Pair: the code, and the question when the phone has scanned it.
    const qr = qrBox();
    const pairSteps = el('ol', { class: 'im-ol' }, [
      tail ? t('Turn on Tailscale on the phone, signed in to the same account as {computer}.', { computer: here() }) : t('Connect the iPhone to the same Wi-Fi as {computer}.', { computer: here() }),
      t('Open the iPhone’s camera, or TwinDesk › Scan QR code, and point it at this code.'),
      t('Open the link it finds, then click Allow here.'),
    ].map((x) => el('li', { text: x })));
    const install = el('button', { class: 'im-link', text: t('TwinDesk isn’t on the iPhone yet?'), attrs: { type: 'button' } });
    install.onclick = () => { close(); try { localStorage.setItem('td.tab.iossign', 'install'); } catch (_) { /* the page's first tab */ } UI.go('iossign'); if (page) page.show('install'); };
    const nearBy = UI.connect ? UI.connect.near((d) => d.os === 'ios') : null;
    const pairView = el('div', {}, [el('div', { class: 'im-pair' }, [qr.el, el('div', { class: 'im-pair-text' }, [pairSteps, install])]), nearBy && nearBy.el]);
    const askWho = el('div', { class: 'label' });
    const askCode = el('span', { class: 'code' });
    const yes = UI.button(t('Allow'), () => press('pair-match', 'pair-allow'), 'primary');
    const no = UI.button(t('Deny'), () => press('pair-cancel', 'pair-deny'));
    const askView = el('div', { class: 'im-ask' }, [art('ios-allow', 'full'), askWho, askCode, el('div', { class: 'im-ask-btns' }, [no, yes])]);
    // The window's own pairing banner under this popup has the request and its buttons.
    const own = (...ids) => ids.map((id) => document.getElementById(id)).find(Boolean);
    const press = (...ids) => { const b = own(...ids); if (b) b.click(); };

    const pick = modes((id) => { mode = id; paint(); });
    const what = el('div', { class: 'dr-list' });

    const mate2 = line('bluetooth', t('iPhone paired over Bluetooth'));
    const btView = el('div', {}, [el('div', { class: 'dr-list' }, [mate2.el]), el('div', { class: 'im-mini' }, bluetoothSteps().slice(0, 3).map((x, i) => el('figure', {}, [art(x.scene, 'ancs'),
      el('figcaption', {}, [el('b', { text: `${i + 1}. ${x.title}` }), el('span', { text: x.text })])])))]);
    const openBt = openBluetoothBtn('');
    const btExtra = [openBt, UI.button(t('Check again'), scan)].filter(Boolean);
    // This computer pairs it itself (Windows and Linux, shared/ancsmanager.js bond): a code for the TwinDesk app on
    // the iPhone, which advertises so this computer finds it; no Phone Link. Or, with an adapter that can, no app at all.
    const own1 = !!UI.api.ancsBond;
    const linkBtn = (label, fn) => { const b = el('button', { class: 'im-link', text: label, attrs: { type: 'button' } }); b.onclick = fn; return b; };
    let watch = alone;
    let asked = false; // the pairing was started for this step
    let bondUrl = '';
    let code = false; // the QR code, though the iPhone in session was asked by itself
    let doneAt = 0;
    const look = el('div', { class: 'im-ask' }, [art('ios-allow', 'ancs'), linkBtn(t('Nothing on the iPhone? Show the QR code'), () => { code = true; paint(); })]);
    const bondQr = el('div', { class: 'im-qr', attrs: { role: 'img', 'aria-label': t('Pairing QR code') } });
    const olBond = el('ol', { class: 'im-ol' });
    const bondLinks = el('div', { class: 'im-links' });
    const bondView = el('div', { class: 'im-pair' }, [bondQr, el('div', { class: 'im-pair-text' }, [olBond, bondLinks])]);
    const bondPin = el('span', { class: 'code' });
    const bondAsk = el('div', { class: 'im-ask' }, [art('ios-code', 'ancs'), bondPin]);
    const bondOk = el('div', { class: 'im-ask' }, [art('ios-allow', 'ancs')]); // paired: the code gone at once
    const bondDone = el('div', { class: 'im-ask' }, [art('ios-share', 'ancs'), el('div', { class: 'label', text: t('One switch is left on the iPhone: Settings › Bluetooth › ⓘ beside {computer} › Share System Notifications.', { computer: here() }) })]);
    const WHY = {
      timeout: t('The iPhone wasn’t found in time. Keep TwinDesk open on it, with Bluetooth on.'),
      declined: t('The iPhone didn’t accept. Tap Pair when it asks.'),
      stale: t('The iPhone forgot an earlier pairing. Remove it in the Bluetooth settings of {computer} too, then try again.', { computer: here() }),
      helper: t('TwinDesk’s helper restarted. Try again.'),
      radio: t('Bluetooth is off here, or its adapter can’t do this'),
      adapter: t('Bluetooth is off here, or its adapter can’t do this'),
    };
    const startBond = () => { asked = true; doneAt = 0; UI.api.ancsBond({ watch }); };
    const stopBond = () => { if (asked) { asked = false; UI.api.ancsBond(null); } };
    function paintBond(s, able) {
      if (!asked) { if (able !== false) startBond(); }
      const p = asked && s.ancs && s.ancs.bond;
      const st = p ? p.state : 'starting';
      if (able === false) { put('bluetooth', btView); mate2.set('bad', WHY.radio); return say(t('Pair over Bluetooth'), WHY.radio, 'bad'); }
      if (st === 'done') {
        // Its notifications come already: nothing left to do there, on by itself. Else the one switch iOS leaves.
        if (!doneAt) doneAt = Date.now();
        if (s.ancs.running) { if (Date.now() - doneAt > 1200) return go(1); } else if (Date.now() - doneAt > 6000) put('bond-done', bondDone);
        if (s.ancs.running || Date.now() - doneAt <= 6000) put('bond-ok', bondOk);
        return say(t('Paired with {name}', { name: p.name || t('iPhone') }), s.ancs.running ? t('Connected.') : Date.now() - doneAt > 6000 ? t('Its notifications come once this is on.') : t('Connecting…'), 'ok');
      }
      if (st === 'pairing') {
        put('bond-ask', bondAsk);
        if (bondPin.textContent !== p.pin) bondPin.textContent = p.pin;
        return say(t('Tap Pair on the iPhone'), p.pin ? t('Check that it shows this number.') : t('Connecting to {name}…', { name: p.name || t('iPhone') }));
      }
      if (onIphone(s) && !code && !watch && st !== 'failed') { // it's in session: the app there was asked by itself
        put('bond-look', look);
        return say(t('Look at your iPhone'), t('TwinDesk is asking there. Keep it open, and tap Pair when iOS asks.'));
      }
      put('bond', bondView);
      if (p && p.url !== bondUrl) {
        bondUrl = p.url;
        const c = bondUrl && window.Qr ? Qr.canvas(bondUrl, 6) : null;
        if (c) c.className = 'im-qr-canvas';
        bondQr.replaceChildren(...(c ? [c] : []));
      }
      bondQr.hidden = watch;
      const k = `${watch}`;
      if (olBond.dataset.k !== k) {
        olBond.dataset.k = k;
        olBond.replaceChildren(...(watch ? [
          t('On the iPhone, open Settings › Bluetooth and keep it open.'),
          t('Tap {computer} under Other Devices.', { computer: here() }),
          t('Tap Pair.'),
        ] : [
          t('Point the iPhone’s camera at this code and open the link. It needs the TwinDesk app, but no Wi-Fi.'),
          t('Keep TwinDesk open, and allow Bluetooth if it asks.'),
          t('Tap Pair when iOS asks.'),
        ]).map((x) => el('li', { text: x })));
        bondLinks.replaceChildren(
          ...(s.ancs && s.ancs.caps && s.ancs.caps.self ? [linkBtn(watch ? t('Use the TwinDesk app instead') : t('Without the app (experimental)'), () => { stopBond(); watch = !watch; startBond(); paint(); })] : []),
          linkBtn(win ? t('Use Phone Link instead') : t('Use Bluetooth settings instead'), () => { close(); UI.go('iossign'); if (page) page.show('connect'); if (page && page.guide) page.guide(); }));
      }
      if (st === 'failed') say(t('That didn’t work'), (watch && p.why === 'timeout' && t('The iPhone didn’t pair in time. Keep Settings › Bluetooth open on it.')) || WHY[p.why] || (win ? t('Windows couldn’t pair it. Try again.') : t('It couldn’t be paired. Try again.')), 'bad');
      else say(t('Pair over Bluetooth'), t('Needed once, for notifications and calls.'));
    }
    const bondFailed = () => own1 && asked && UI.state.ancs && UI.state.ancs.bond && UI.state.ancs.bond.state === 'failed';
    const bondIsDone = () => own1 && asked && UI.state.ancs && UI.state.ancs.bond && UI.state.ancs.bond.state === 'done';

    const works = el('div', { class: 'dr-list' });

    // What a way of connecting gives: [icon, what, hint, level].
    function gives(id) {
      const app = id !== 'ancs';
      const bt = id !== 'app';
      return [
        ['ring', t('Notifications'), bt ? t('Over Bluetooth, from every app on the iPhone') : t('Those the TwinDesk app can pass on'), bt ? 'ok' : 'warn'],
        ['call', t('Incoming calls'), bt ? t('Shown here, to answer or decline') : t('Needs Bluetooth (Hybrid or ANCS only)'), bt ? 'ok' : 'off'],
        ['speaker', t('Now playing and battery'), app && bt ? t('From either one, whichever is connected') : app ? t('Through the TwinDesk app') : t('Over Bluetooth'), 'ok'],
        ['folder', t('Files, clipboard, photos and screen'), app ? id === 'hybrid' ? t('Through the TwinDesk app') : t('While the TwinDesk app is connected') : t('Wait until TwinDesk is opened on the iPhone'), app ? 'ok' : 'warn'],
        ['ask', t('Replying to texts'), bt ? t('Text messages, over Bluetooth. Not groups or chat apps.') : t('Needs Bluetooth (Hybrid or ANCS only)'), bt ? 'ok' : 'off'],
      ];
    }
    const giveRows = (box, id) => {
      if (box.dataset.for === id) return;
      box.dataset.for = id;
      box.replaceChildren(...gives(id).map(([icon, label, hint, level]) => { const r = line(icon, label); r.set(level, hint); return r.el; }));
    };

    const act = {
      choose() { setAncs({ mode }); go(1); },
      done() { close(); },
    };
    const skip = (x, s) => (x === 'pair' && onIphone(s)) || (x === 'choose' && !UI.api.setAncs)
      || (x === 'bluetooth' && at !== 'bluetooth' && (mode === 'app' || !!bonded(s) || canBle(s) === false || !(s.ancs && s.ancs.found)));
    function go(d) {
      let i = ORDER.indexOf(step) + d;
      while (ORDER[i] && skip(ORDER[i], UI.state)) i += d;
      if (!ORDER[i]) return;
      if (step === 'bluetooth') {
        if (bondIsDone() && UI.state.ancs.mode === 'app') setAncs({ mode: onIphone(UI.state) ? 'hybrid' : 'ancs' });
        stopBond();
      }
      step = ORDER[i];
      if (step === 'choose' && !mode) mode = canBle(UI.state) === false ? 'app' : 'hybrid';
      shown = '';
      paint();
    }

    const retry = UI.button(t('Try again'), () => { stopBond(); startBond(); paint(); });
    let shown = '';
    const put = (key, ...views) => { if (shown !== key) { shown = key; body.replaceChildren(...views); } };
    const say = (h, v, level = '') => { if (title.textContent !== h) title.textContent = h; if (verdict.textContent !== v) verdict.textContent = v; verdict.dataset.level = level; };
    function paint() {
      const s = UI.state || {};
      if (step === 'pair' && onIphone(s)) return go(1); // it's in: on with the rest
      const able = canBle(s);
      const b = bonded(s);
      const waited = Date.now() - began > 4000; // a computer whose helper can't tell
      const asking = own('pair-match', 'pair-allow');
      const banner = document.getElementById('banner');
      const ask = step === 'pair' && s.pairing && asking && !asking.hidden && banner && !banner.hidden;
      qr.show2(step === 'pair' && !ask);
      if (step === 'check') {
        put('check', checks);
        const addr = (s.addresses || []).length > 0;
        net.set(addr ? 'ok' : 'bad', addr ? t('Ready. The iPhone has to be on the same one.') : t('Not connected. Connect {computer} to Wi-Fi first.', { computer: here() }));
        if (able == null) ble.set(waited ? 'warn' : 'wait', waited ? t('Couldn’t be checked') : t('Checking…'));
        else ble.set(able ? 'ok' : 'bad', able ? t('Can read an iPhone’s notifications and calls') : t('Off, or its adapter can’t do this'));
        if (b) mate.set('ok', b.name || t('iPhone'));
        else if (s.ancs && s.ancs.found) mate.set('off', t('Not yet. You can do it in a later step.'));
        else mate.set(waited ? 'off' : 'wait', waited ? t('Couldn’t be checked') : t('Checking…'));
        if (able == null && !waited) say(t('Connect an iPhone or iPad'), t('Checking what {computer} can do…', { computer: here() }));
        else if (able) say(t('Connect an iPhone or iPad'), t('{Computer} can do Hybrid: the TwinDesk app and Bluetooth together.', { Computer: here().replace(/^./, (c) => c.toUpperCase()) }), 'ok');
        else say(t('Connect an iPhone or iPad'), t('The TwinDesk app works here. Notifications over Bluetooth need a working adapter.'));
      } else if (step === 'pair') {
        if (ask) {
          put('ask', askView);
          const who = own('pair-title');
          askWho.textContent = who ? who.textContent : t('An iPhone wants to pair');
          askCode.textContent = (own('pair-code') || {}).textContent || '';
          say(t('Is this your iPhone?'), t('Allow it to connect to {computer}.', { computer: here() }));
        } else {
          put('pair', pairView);
          if (nearBy) nearBy.paint(s);
          say(t('Scan with the iPhone'), s.pairing ? t('Pairing…') : t('It connects by itself once it’s allowed. A new code comes every 10 minutes.'));
        }
      } else if (step === 'choose') {
        put('choose', pick.el, what);
        pick.set(mode);
        giveRows(what, mode);
        say(t('How should it connect?'), t('Hybrid gives the most. You can change it any time on Home or Connection.'));
      } else if (step === 'bluetooth' && own1 && (again || !b || asked)) {
        paintBond(s, able);
      } else if (step === 'bluetooth') {
        put('bluetooth', btView);
        if (able === false) mate2.set('bad', t('Bluetooth is off here, or its adapter can’t do this'));
        else if (b) mate2.set('ok', b.name || t('iPhone'));
        else mate2.set('wait', t('Not found yet'));
        say(t('Pair over Bluetooth'), b ? t('It’s paired. TwinDesk reads its notifications from here on.') : t('Needed once, for notifications and calls.'), b ? 'ok' : '');
      } else {
        const a = s.ancs || {};
        const id = a.mode || mode || 'app';
        const up = onIphone(s);
        put('done', works);
        giveRows(works, id);
        say(up ? t('Connected to {name}', { name: nameOf(s) }) : a.running ? t('Connected to {name}', { name: a.name }) : t('All set'),
          up || a.running ? stateText(a) || t('Everything goes through the TwinDesk app.') : t('It connects when the iPhone is near.'), up || a.running ? 'ok' : '');
      }
      const mine = own1 && step === 'bluetooth';
      extra.replaceChildren(...(step !== 'bluetooth' ? [] : !mine ? btExtra : bondFailed() ? [retry] : []));
      const steps = ORDER.filter((x) => x === step || !skip(x, s));
      const mark = steps.map((x) => (x === step ? '1' : '0')).join('');
      if (dots.dataset.k !== mark) { dots.dataset.k = mark; dots.replaceChildren(...steps.map((x) => el('i', { class: x === step ? 'on' : '' }))); }
      const first = ORDER.indexOf(step) === 0;
      back.textContent = (first && !from) || step === 'done' || (step === 'choose' && !wasOn) ? t('Close') : t('Back');
      back.hidden = step === 'done';
      back.onclick = () => { if (first && from) { close(); from(); } else if (back.textContent === t('Close')) close(); else go(-1); };
      next.hidden = step === 'pair';
      next.textContent = step === 'done' ? t('Done') : step === 'bluetooth' && (mine ? asked && !bondIsDone() : !b) ? t('Later') : t('Continue');
      next.disabled = step === 'check' && !(s.addresses || []).length;
    }
    let qrOn = false;
    qr.show2 = (on) => { if (on !== qrOn) { qrOn = on; qr.show(on); } };

    let rescan = 0;
    const timer = setInterval(() => { // only while it's open
      paint();
      if (step === 'bluetooth' && !bonded(UI.state) && document.hasFocus() && ++rescan % 8 === 0) scan();
    }, 400);
    function close() {
      stopBond();
      clearInterval(timer);
      qr.show(false);
      open = null;
      try { dlg.close(); } catch (_) { /* gone */ }
      dlg.remove();
    }
    open = { close };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) close(); });
    scan();
    document.body.append(dlg);
    paint();
    dlg.showModal();
    next.focus();
  }

  // ---- the page's tabs ----
  let page = null; // the page's tab bar, once built (tab().bar)
  function tab() {
    const lead = el('p', { class: 'im-lead', text: t('Choose a mode to connect') });
    const tile = (id, name, run) => {
      const b = el('button', { class: 'card im-tile', attrs: { type: 'button' } }, [glass(id), el('span', { text: name })]);
      b.onclick = run;
      return b;
    };
    const chooser = el('div', { class: 'im-choose' }, [lead, el('div', { class: 'im-tiles' }, [
      ...(UI.api.setAncs ? [tile('ancs', t('Notifications & Calls only (ANCS)'), () => show('ancs'))] : []),
      tile('full', t('Full Mode'), () => show('full')),
      tile('web', t('TwinDesk Web'), () => UI.go('web')),
    ])]);

    const head = (title, text, back, act) => el('div', { class: 'im-head' }, [
      UI.button(t('Back'), back, 'small'), el('h2', { text: title }), el('p', { text }), act || null,
    ]);
    const big = (label, fn) => UI.button(label, fn, 'primary im-big');

    // Notifications & Calls only: the iPhones paired here; none, or on request, the guide in its place.
    const list = el('div');
    const su = setup();
    const pick = el('div', { class: 'im-page' }, [
      head(t('Notifications & Calls only (ANCS)'), t('Notifications, calls, what’s playing and the battery, over Bluetooth. Nothing to install on the iPhone.'), () => show('')),
      UI.card(t('iPhones near {computer}', { computer: here() }), [list,
        UI.api.ancsBond ? UI.row(t('Pair an iPhone'), t('With a QR code and the TwinDesk app on it. Nothing else is needed.'), [UI.button(t('Pair'), () => connect('bluetooth', true), 'primary')]) : null,
        UI.row(UI.api.ancsBond ? t('Without the TwinDesk app') : t('Don’t see it?'), !UI.api.ancsBond ? t('It has to be paired over Bluetooth once.') : win ? t('Phone Link can make the pairing instead, once.') : t('Pair it from the iPhone’s own Bluetooth settings (experimental).'), [
          UI.api.ancsBond && !win ? UI.button(t('Pair'), () => connect('bluetooth', true, true), 'small') : null, UI.button(t('Show the guide'), () => show('guide'), 'small')].filter(Boolean))].filter(Boolean),
      { actions: [UI.button(t('Refresh'), scan, 'small')] }),
      su ? su.el : null,
    ].filter(Boolean));
    const guideBtns = el('div', { class: 'im-btns' }, [openBluetoothBtn('primary im-big'), UI.button(t('I’ve paired it'), () => { scan(); show('ancs'); }, 'im-big')].filter(Boolean));
    const guide = el('div', { class: 'im-page' }, [
      head(win ? t('Pair it with Phone Link') : t('Pair it over Bluetooth'),
        win ? t('Phone Link makes the Bluetooth pairing an iPhone needs. It’s only for this once: TwinDesk does the rest.') : t('An iPhone gives its notifications to a computer it’s paired with. It’s only for this once.'), () => show('ancs'), guideBtns),
      stepCards(bluetoothSteps(), 'ancs'),
    ]);

    const full = el('div', { class: 'im-page' }, [
      head(t('Full Mode'), t('The TwinDesk app on the iPhone: files, clipboard, photos, its screen, media and notifications.'), () => show(''), big(t('Connect'), () => connect())),
      stepCards([
        { scene: 'apps', title: t('Install TwinDesk'), text: t('Put the TwinDesk app on the iPhone and open it once. Already there? Go on with the next step.'),
          action: el('div', { class: 'im-step-act' }, [UI.button(t('Install on iPhone'), () => page && page.show('install'), 'small')]) },
        { scene: 'ios-wifi', title: t('Join the same Wi-Fi'), text: t('The iPhone and {computer} have to be on the same network to find each other.', { computer: here() }) },
        { scene: 'ios-scan', title: t('Scan the QR code'), text: t('Click Connect above, then point the iPhone’s camera at the code and open the link.') },
        { scene: 'ios-allow', title: t('Allow it here'), text: t('{Computer} asks whether it’s your iPhone. Click Allow, and it’s connected.', { Computer: here().replace(/^./, (c) => c.toUpperCase()) }) },
      ], 'full'),
    ]);

    const views = { '': chooser, ancs: pick, guide, full };
    function show(id) {
      for (const [k, v] of Object.entries(views)) v.hidden = k !== id;
      if (id === 'ancs') { scan(); if (su) su.check(); }
      const scroller = chooser.closest && chooser.closest('.page');
      for (let e = scroller; e; e = e.parentElement) if (e.scrollTop) e.scrollTop = 0;
    }
    show('');

    let key = '';
    return {
      cards: Object.values(views),
      set bar(b) { page = b; if (b) b.guide = () => show('guide'); },
      open: show,
      update(s) {
        const a = s.ancs || {};
        const have = known(s);
        const near = (a.near || []).filter((n) => !have.some((d) => d.name === n.name));
        const k = JSON.stringify([have, near, a.mode, a.running, a.dev, a.found == null, onIphone(s)]);
        if (k === key) return;
        key = k;
        const use = (d) => { setAncs({ mode: onIphone(s) ? 'hybrid' : 'ancs', dev: { addr: d.addr, name: d.name } }); if (page) page.show('ancs'); };
        const rows = [
          ...have.map((d) => {
            const mine = a.mode !== 'app' && a.dev && a.dev.addr === d.addr;
            return UI.row(d.name, !d.bond ? t('Paired for sound only. The guide shows the rest.') : mine && a.running ? t('Connected') : d.on ? t('Paired, and near') : t('Paired, not near now'),
              [d.bond ? UI.button(mine ? t('Settings') : t('Connect'), () => (mine ? page && page.show('ancs') : use(d)), mine ? '' : 'primary') : UI.button(t('Show the guide'), () => show('guide'), 'small')], { literal: true });
          }),
          ...near.map((n) => UI.row(n.name, t('Has the TwinDesk app. Not paired over Bluetooth yet.'), [UI.button(t('Show the guide'), () => show('guide'), 'small')], { literal: true })),
        ];
        list.replaceChildren(...(rows.length ? rows : [UI.row(t('No iPhone found'), a.found == null && !win ? t('Pair it over Bluetooth first, then turn on what you want in ANCS settings.') : t('None is paired with {computer} over Bluetooth yet.', { computer: here() }), [], { literal: true })]));
      },
    };
  }

  // Linux: what iOS wants to see before it offers its messages and contacts (linux/iphonebt.js). setup() -> a card.
  let setupNow = null; // the last answer, for every card
  const setups = new Set();
  function setup() {
    if (!UI.api.iphoneBt) return null;
    const go = UI.button(t('Set up'), () => run('install'), 'primary');
    const off = UI.button(t('Remove'), () => run('remove'), 'small');
    const show = UI.button(t('Show the switches'), () => { UI.api.iphoneBt('ask'); asked = true; paint(); setTimeout(() => { asked = false; paint(); }, 180000); }, 'small');
    const row = UI.row(t('Messages and contacts'), '', [off, show, go]);
    let busy = false;
    let asked = false;
    const paint = () => {
      const c = setupNow || { need: [] };
      const need = c.need.length > 0;
      go.hidden = !need; go.disabled = off.disabled = busy;
      off.hidden = !c.installed;
      show.hidden = need || !c.adapter;
      row.setHint(busy ? t('Waiting for your password…')
        : c.error ? t('It didn’t work: {why}', { why: c.error })
        : !setupNow ? t('Checking…')
        : !c.adapter ? t('Turn on Bluetooth first')
        : need ? t('An iPhone gives these only to a hands-free. Set up makes this computer’s Bluetooth look like one to every device, and may restart Bluetooth. It asks for your password once. Do it before pairing; paired already, forget it on both and pair again.')
        : asked ? t('On the iPhone, open Settings › Bluetooth › ⓘ beside this computer and turn on Show Message Notifications and Sync Contacts. They can take a few minutes to appear.')
        : t('Ready. If Show Message Notifications isn’t in the iPhone’s Settings › Bluetooth › ⓘ, click Show the switches and look again.'));
    };
    async function run(op) {
      if (busy) return;
      busy = op !== 'check';
      paint();
      const r = await Promise.resolve(UI.api.iphoneBt(op)).catch(() => null);
      busy = false;
      setupNow = r || { need: [], adapter: '' };
      for (const f of setups) f();
    }
    setups.add(paint);
    paint();
    return { el: UI.card(t('Linux setup'), [row]), check: () => run('check') };
  }

  function settings() {
    const su = setup();
    const s1 = slider();
    const SIG = [['notif', t('Notifications'), t('From every app on the iPhone')], ['call', t('Incoming calls'), t('With Answer and Decline')], ['media', t('Now playing'), t('What the iPhone plays, with its controls')], ['battery', t('Battery'), t('Its charge, in Status below')]];
    const sw = SIG.map(([k, label]) => UI.switch((v) => setAncs({ [k]: v }), { label }));
    const talk = UI.switch((v) => setAncs({ talk: v }), { label: t('Talk on this computer') });
    const talkRow = UI.row(t('Talk on this computer'), '', [talk.el || talk]);
    const status = UI.row(t('Status'), '', []);
    const forget = UI.button(t('Change'), () => { if (page) page.show('connect'); }, 'small');
    const ln = links();
    const phone = UI.row(t('iPhone'), t('Disconnect stops it until you connect again. Unlink forgets this iPhone here.'), [forget, ln.off, ln.unlink]);
    const way = UI.card(t('Connection mode'), [s1.el]);
    const card = UI.card(t('iPhone ANCS options'), [...SIG.map(([, label, hint], i) => UI.row(label, hint, [sw[i].el || sw[i]])), talkRow, phone, status]);
    if (su) su.check();
    return {
      cards: su ? [way, card, su.el] : [way, card],
      update(s) {
        const a = s.ancs || {};
        s1.update(s);
        s1.el.hidden = false;
        way.hidden = card.hidden = !UI.api.setAncs;
        SIG.forEach(([k], i) => sw[i].set(a[k] === true && a.mode !== 'app'));
        const tk = a.talk; // null: this computer can't be the iPhone's hands-free
        talkRow.hidden = !tk || typeof tk !== 'object' || a.call !== true || a.mode === 'app';
        if (!talkRow.hidden) {
          talk.set(tk.on);
          talkRow.setHint(!tk.on ? t('A call answered here stays on the iPhone')
            : tk.state === 'waiting' || (tk.state === 'ready' && !tk.local) ? t('Needs a microphone and speakers here that aren’t Bluetooth, and no Bluetooth headset connected. Until then calls stay on the iPhone')
            : tk.state === 'ready' ? t('Ready. A call you answer here plays on this computer')
            : ['starting', 'connecting'].includes(tk.state) ? t('Connecting…')
            : tk.state === 'off' ? t('Starts when the iPhone connects')
            : tk.error || t('Couldn’t connect to the iPhone for calls'));
        }
        ln.update(s);
        phone.setHint(a.name || t('The one paired with {computer}', { computer: here() }));
        const text = a.off && a.mode !== 'app' ? t('Disconnected. Connect to get its calls, messages and notifications again.') : a.mode === 'app' ? t('Off. Turn on what you’d like to see from your iPhone.')
          : a.running ? t('Connected to {name}', { name: a.name }) + (a.level != null ? `, ${a.level}%` : '')
          : t('Waiting for the iPhone. Keep it near, unlocked once since it started, with Share System Notifications on.');
        status.setHint(text);
      },
    };
  }

  // On the Calls and Messages pages: what's missing for them, with the one button that gets it. what: the signal.
  const openSettings = () => { UI.go('iossign'); setTimeout(() => { if (page) page.show('ancs'); }, 60); };

  function linkCard(what) {
    const title = el('b');
    const text = el('span', { class: 'hint' });
    const go = UI.button('', () => act(), 'primary');
    let act = () => {};
    const more = UI.button(t('ANCS settings'), () => openSettings());
    const box = el('div', { class: 'card call-ask keep-on', hidden: true }, [glass('ancs'), el('div', { class: 'text' }, [title, text]), el('div', { class: 'call-ask-do' }, [more, go])]);
    return {
      el: box,
      update(s) {
        const a = (s && s.ancs) || {};
        const on = a[what] === true && a.mode !== 'app';
        box.hidden = !!(on && a.running);
        if (box.hidden) return;
        const paired = !!(a.dev || bonded(s));
        title.textContent = !paired ? t('Connect your iPhone over Bluetooth') : !on ? (what === 'call' ? t('Get the iPhone’s calls here') : t('Get the iPhone’s messages here')) : t('Waiting for the iPhone');
        text.textContent = !paired ? t('Pair it once with a QR code. Calls and messages then come by themselves, also with the TwinDesk app closed.')
          : !on ? t('They come over Bluetooth, also with the TwinDesk app closed.')
          : t('Keep it near with Bluetooth on, and Share System Notifications on for this computer in its Settings › Bluetooth › ⓘ.');
        const only = paired && a.mode === 'app'; // TwinDesk only: both links, or the settings
        if (only) {
          title.textContent = what === 'call' ? t('Calls need the iPhone’s Bluetooth link (ANCS)') : t('Messages need the iPhone’s Bluetooth link (ANCS)');
          text.textContent = t('It’s on TwinDesk only now. Hybrid keeps TwinDesk and adds calls, messages and notifications over Bluetooth.');
        }
        more.hidden = !paired;
        go.textContent = !paired ? t('Connect') : only ? t('Turn on Hybrid') : t('Turn on');
        go.hidden = paired && on;
        act = !paired ? () => { setAncs({ [what]: true }); connect('bluetooth', win); } : () => setAncs(only ? { [what]: true, mode: 'hybrid' } : { [what]: true });
      },
    };
  }

  UI.iphone = { links, near, ancsCard, connect, slider, tab, settings, stateText, bonded, linkCard, parts: { line, qrBox, modes } };
})();
