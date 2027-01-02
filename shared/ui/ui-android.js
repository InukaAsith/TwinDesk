// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connecting an Android phone or tablet (Mac, PC and Linux windows, both modes): the iPhone's popup
// (shared/ui/ui-iphone.js, whose parts it uses) for Android.
//   UI.android.connect()       checks this computer, pairs the TwinDesk app with a QR code (or its download
//     code, or a phone that's near), asks how much to set up, walks through wireless debugging and says what works.
//   UI.android.connect('adb')  the wireless debugging part alone, for the phone in session.
// Nothing runs until it's opened, and everything it started stops when it closes.
'use strict';

(function () {
  const { el } = UI;
  const t = (s, v) => (window.I18n ? I18n.t(s, v) : s.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? v[k] : m)));
  const mac = /Mac/.test(navigator.platform || '');
  const linux = !mac && /Linux/.test(navigator.platform || '');
  const here = () => (mac ? t('this Mac') : linux ? t('this computer') : t('this PC'));
  const COLOR = 'linear-gradient(#4be08f, #1f9d55)';
  const DOWNLOAD = 'https://twindesk.org/#android';
  const art = (scene) => (window.FeatureArt ? FeatureArt.picture(scene, { color: COLOR }) : el('div'));
  const onAndroid = (s) => !!(s && s.phone && s.phone.connected && s.phone.connected.os === 'android' && !(UI.isTv && UI.isTv(s)));
  const bridge = (s) => (s && s.phone && s.phone.bridge) || { state: 'off' };
  const overBle = (s) => !!(UI.onBle && UI.onBle(s));

  // Where Build number is: it differs by maker.
  function buildNumber(s) {
    const who = String((s.phone && s.phone.info && s.phone.info.maker) || '').toLowerCase();
    if (who === 'samsung') return t('On the phone, open Settings › About phone › Software information and tap Build number seven times.');
    if (/xiaomi|redmi|poco/.test(who)) return t('On the phone, open Settings › About phone and tap OS version (or MIUI version) seven times.');
    return t('On the phone, open Settings › About phone and tap Build number seven times.');
  }

  let open = null;
  // tail: through Tailscale. back: where Back goes from the first step (shared/ui/ui-connect.js).
  function connect(at = '', _again = false, _alone = false, { tail = false, back: from = null } = {}) {
    if (open || !UI.iphone) return;
    const { line, qrBox, modes } = UI.iphone.parts;
    const ORDER = at === 'adb' ? ['adb', 'done'] : ['check', 'pair', 'choose', 'adb', 'done'];
    let step = ORDER[0];
    let mode = at === 'adb' ? 'full' : '';
    const wasOn = onAndroid(UI.state);
    const title = el('h2');
    const verdict = el('p', { class: 'dr-verdict' });
    const dots = el('div', { class: 'im-dots', attrs: { 'aria-hidden': 'true' } });
    const body = el('div', { class: 'im-body' });
    const back = UI.button(t('Back'), () => { if (!back.dataset.close) return go(-1); close(); return from && ORDER.indexOf(step) === 0 ? from() : undefined; });
    const next = UI.button(t('Continue'), () => (step === 'done' ? close() : go(1)), 'primary');
    const extra = el('span', { class: 'im-extra' });
    const dlg = el('dialog', { class: 'sf-dialog dr-dialog im-dialog' }, [el('div', { class: 'sf-sheet dr-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Connect an Android phone or tablet') } }, [
      el('div', { class: 'dr-head' }, [title, verdict]), body,
      el('div', { class: 'sf-foot' }, [back, extra, el('span', { class: 'sf-grow' }), dots, el('span', { class: 'sf-grow' }), next]),
    ])]);
    const link = (label, fn) => { const b = el('button', { class: 'im-link', text: label, attrs: { type: 'button' } }); b.onclick = fn; return b; };
    const list = (items) => items.map((x) => el('li', { text: x }));

    // Check.
    const net = line('wifi', t('Wi-Fi or network'));
    const ble = line('bluetooth', t('Bluetooth'));
    const dbg = line('terminal', t('Wireless debugging'));
    const checks = el('div', { class: 'dr-list' }, [net.el, ble.el, dbg.el]);

    // Pair: this computer's code, or the app's download; and the phones that are near.
    const qr = qrBox();
    let get = false;
    const getQr = el('div', { class: 'im-qr', attrs: { role: 'img', 'aria-label': t('Download code') } });
    const pairOl = el('ol', { class: 'im-ol' });
    const flip = link('', () => { get = !get; paint(); });
    const near = UI.connect.near((d) => d.os === 'android', null, [t('Looking for devices…'), t('On a TV, open TwinDesk there: it shows up here.')]);
    const pairView = el('div', {}, [el('div', { class: 'im-pair' }, [el('div', {}, [qr.el, getQr]), el('div', { class: 'im-pair-text' }, [pairOl, flip])]), near.el]);

    // The window's own pairing banner under this popup has the request and its buttons.
    const own = (...ids) => ids.map((id) => document.getElementById(id)).find(Boolean);
    const press = (...ids) => { const b = own(...ids); if (b) b.click(); };
    const askWho = el('div', { class: 'label' });
    const askCode = el('span', { class: 'code' });
    const askView = el('div', { class: 'im-ask' }, [art('ios-allow'), askWho, askCode, el('div', { class: 'im-ask-btns' }, [
      UI.button(t('Deny'), () => press('pair-cancel', 'pair-deny')), UI.button(t('Allow'), () => press('pair-match', 'pair-allow'), 'primary')])]);

    // Choose.
    const pick = modes((id) => { mode = id; paint(); }, [
      { id: 'basic', icon: 'phone', name: t('Basic (No ADB, Accessibility)'), sub: t('Basic: no wireless debugging, control through Accessibility') },
      { id: 'full', icon: 'system', name: t('Advanced (ADB)'), sub: t('Advanced: with wireless debugging, set up once') },
    ], t('How much to set up'));
    const what = el('div', { class: 'dr-list' });
    const works = el('div', { class: 'dr-list' });
    // What it gives: [icon, what, hint, level].
    function gives(s, adb) {
      const noFull = !!(s.phone && s.phone.adb && s.phone.adb.full === false);
      return [
        ['folder', t('Files, clipboard, photos and calls'), t('Through the TwinDesk app'), 'ok'],
        ['ring', t('Notifications and texts'), noFull ? t('Needs the full app, installed from here with wireless debugging') : t('Once you allow them on the phone'), noFull ? 'warn' : 'ok'],
        ['system', t('The phone’s screen, mouse and keyboard'), adb ? t('Works in full, with nothing to confirm each time') : t('Limited: the phone asks each time, and needs Accessibility for control'), adb ? 'ok' : 'warn'],
        ['apps', t('Phone apps in windows, and the camera'), adb ? t('Through wireless debugging') : t('Needs wireless debugging'), adb ? 'ok' : 'off'],
      ];
    }
    function giveRows(box, s, adb) {
      const g = gives(s, adb);
      const k = JSON.stringify(g);
      if (box.dataset.for === k) return;
      box.dataset.for = k;
      box.replaceChildren(...g.map(([icon, label, hint, level]) => { const r = line(icon, label); r.set(level, hint); return r.el; }));
    }

    // Wireless debugging: its QR code, or the phone's six digits.
    let asked = false; // set up on purpose: this computer looks for it (phoneRetry)
    let qrRun = false; // the code is being waited for
    let byCode = !UI.api.adbQr || !window.Qr;
    let drawn = '';
    let readyAt = 0;
    const adbImg = el('div', { class: 'im-qr', attrs: { role: 'img', 'aria-label': t('Wireless debugging QR code') } });
    const code = el('input', { type: 'text', class: 'im-code', placeholder: '123456', maxLength: 7, inputMode: 'numeric', autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': t('Pairing code') } });
    const pairBtn = UI.button(t('Pair'), () => { const c = code.value.replace(/\D/g, ''); if (c.length === 6) UI.api.phonePair({ code: c, where: where.value.trim() }); }, 'primary');
    const where = el('input', { type: 'text', class: 'im-where', placeholder: t('Address:port (optional)'), autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': t('Pairing address') } });
    code.onkeydown = where.onkeydown = (e) => { if (e.key === 'Enter') pairBtn.click(); };
    const codeBox = el('div', { class: 'im-codebox' }, [el('span', { class: 'label', text: t('Pairing code') }), code, where, pairBtn]);
    const adbOl = el('ol', { class: 'im-ol' });
    const swap = link('', () => { byCode = !byCode; if (byCode) stopQr(); paint(); if (byCode) code.focus(); });
    const adbView = el('div', { class: 'im-pair' }, [el('div', {}, [adbImg, codeBox]), el('div', { class: 'im-pair-text' }, [adbOl, swap])]);
    const wait = el('div', { class: 'im-ask' }, [art('ios-wifi')]);
    const yes = el('div', { class: 'im-ask' }, [art('mirror')]);
    const again = UI.button(t('Try again'), () => { stopQr(); UI.api.phoneRetry(); paint(); });
    const startQr = () => { qrRun = true; drawn = ''; UI.api.adbQr(true); };
    const stopQr = () => { if (qrRun) { qrRun = false; UI.api.adbQr(false); } };
    function paintAdb(s) {
      const br = bridge(s);
      const head = t('Wireless debugging');
      if (!onAndroid(s)) { stopQr(); put('wait', wait); return say(head, t('The phone isn’t connected. Open TwinDesk on it.'), 'warn'); }
      if (br.state === 'ready') {
        stopQr();
        put('yes', yes);
        if (!readyAt) readyAt = Date.now();
        else if (Date.now() - readyAt > 1500) return go(1);
        return say(head, t('Ready'), 'ok');
      }
      readyAt = 0;
      if (overBle(s)) { stopQr(); put('wait', wait); return say(head, t('Only available over Wi-Fi: you’re connected over Bluetooth. Connect with Wi-Fi Direct, or join the same Wi-Fi network.'), 'warn'); }
      if (br.state === 'missing') { stopQr(); put('wait', wait); return say(head, UI.adbMessage(br.message), 'bad'); }
      if (!asked) { asked = true; UI.api.phoneRetry(); }
      const q = s.adbQr;
      // Paired before, or just now: it's being reached. Its steps come only when that doesn't work.
      if ((br.state === 'connecting' && !br.canPair && !qrRun) || ['off', 'idle'].includes(br.state) || (qrRun && q && q.done === 'paired')) {
        put('wait', wait);
        return say(head, qrRun && q && q.done ? t('Paired. Connecting…') : t('Connecting…'));
      }
      put('adb', adbView);
      if (!byCode && !qrRun) startQr();
      const ended = qrRun && q && q.done;
      adbImg.hidden = byCode;
      codeBox.hidden = !byCode;
      if (q && q.text && q.text !== drawn) {
        drawn = q.text;
        const c = Qr.canvas(q.text, 6);
        c.className = 'im-qr-canvas';
        adbImg.replaceChildren(c);
      } else if (ended && drawn) { drawn = ''; adbImg.replaceChildren(el('span', { class: 'im-qr-why', text: t('The QR code timed out. Show it again to retry.') })); }
      const xiaomi = /xiaomi|redmi|poco/i.test((s.phone.info && s.phone.info.maker) || '');
      const items = [buildNumber(s),
        xiaomi ? t('In Settings › Additional settings › Developer options, turn on USB debugging, USB debugging (Security settings) and Wireless debugging.')
          : t('Search Settings for Developer options, open it and turn on USB debugging and Wireless debugging.'),
        byCode ? t('Tap Wireless debugging › Pair device with pairing code, and type the code here, or in TwinDesk’s notification on the phone.') : t('Tap Wireless debugging › Pair device with QR code, and scan this code.')];
      const k = items.join();
      if (adbOl.dataset.k !== k) { adbOl.dataset.k = k; adbOl.replaceChildren(...list(items)); }
      swap.hidden = !UI.api.adbQr || !window.Qr;
      swap.textContent = byCode ? t('Use the QR code instead') : t('Use the 6-digit code instead');
      const failed = ended && q.done.startsWith('failed: ') ? t('Didn’t pair: {error}', { error: t(q.done.slice(8)) }) : '';
      say(head, failed || UI.adbMessage(br.message) || t('Needed once. After that, it turns on by itself.'), failed ? 'bad' : '');
      return ended;
    }

    const full = UI.button(t('Install the full app'), () => UI.api.phoneInstallFull());

    const skip = (x, s) => (x === 'pair' && onAndroid(s)) || (x === 'adb' && at !== 'adb' && (mode !== 'full' || bridge(s).state === 'ready'));
    function go(d) {
      let i = ORDER.indexOf(step) + d;
      while (ORDER[i] && skip(ORDER[i], UI.state || {})) i += d;
      if (!ORDER[i]) return;
      if (step === 'adb') { stopQr(); asked = false; readyAt = 0; }
      step = ORDER[i];
      if (step === 'choose' && !mode) mode = 'full';
      shown = '';
      paint();
    }

    let shown = '';
    const put = (key, ...views) => { if (shown !== key) { shown = key; body.replaceChildren(...views); } };
    const say = (h, v, level = '') => { if (title.textContent !== h) title.textContent = h; if (verdict.textContent !== v) verdict.textContent = v; verdict.dataset.level = level; };
    let qrOn = false;
    const showQr = (on) => { if (on !== qrOn) { qrOn = on; qr.show(on); } };
    function paint() {
      const s = UI.state || {};
      if (step === 'pair' && onAndroid(s)) return go(1); // it's in: on with the rest
      if (step === 'pair' && UI.isTv && UI.isTv(s)) return close(); // a TV has nothing more to set up
      const br = bridge(s);
      const banner = document.getElementById('banner');
      const asking = own('pair-match', 'pair-allow');
      const ask = step === 'pair' && s.pairing && asking && !asking.hidden && banner && !banner.hidden;
      showQr(step === 'pair' && !ask && !get);
      let retry = false;
      if (step === 'check') {
        put('check', checks);
        const addr = (s.addresses || []).length > 0;
        net.set(addr ? 'ok' : 'bad', addr ? t('Ready. The phone has to be on the same one.') : t('Not connected. Connect {computer} to Wi-Fi first.', { computer: here() }));
        const on = !!(s.net && s.net.ble !== false);
        ble.set(on ? 'ok' : 'off', on ? t('Keeps the phone connected when there’s no shared Wi-Fi') : t('Off in TwinDesk. Turn on Bluetooth with phones in General to connect without Wi-Fi.'));
        dbg.set(br.state === 'missing' ? 'warn' : br.state === 'ready' ? 'ok' : 'off', br.state === 'missing' ? UI.adbMessage(br.message) : br.state === 'ready' ? t('Ready') : t('For its screen and apps here. You can do it in a later step.'));
        say(t('Connect an Android phone or tablet'), addr ? t('Step by step, and only once.') : t('Connect {computer} to Wi-Fi first.', { computer: here() }), addr ? '' : 'bad');
      } else if (step === 'pair') {
        if (ask) {
          put('ask', askView);
          const who = own('pair-title');
          askWho.textContent = who ? who.textContent : '';
          askCode.textContent = (own('pair-code') || {}).textContent || '';
          say(t('Is this your phone?'), t('Allow it to connect to {computer}.', { computer: here() }));
        } else {
          put('pair', pairView);
          qr.el.hidden = get;
          getQr.hidden = !get;
          if (get && !getQr.firstChild && window.Qr) { const c = Qr.canvas(DOWNLOAD, 6); c.className = 'im-qr-canvas'; getQr.append(c); }
          if (pairOl.dataset.k !== String(get)) {
            pairOl.dataset.k = String(get);
            pairOl.replaceChildren(...list(get ? [
              t('Point the phone’s camera at this code and download TwinDesk for Android.'),
              t('Open the download and allow your browser to install apps. If Play Protect warns: More details › Install anyway.'),
              t('Open TwinDesk on the phone, then go back to the pairing code here.'),
            ] : [
              tail ? t('Turn on Tailscale on the phone, signed in to the same account as {computer}.', { computer: here() }) : t('Connect the phone to the same Wi-Fi as {computer}.', { computer: here() }),
              t('Open TwinDesk on the phone and tap Scan QR code, or use its camera.'),
              t('Point it at this code, then click Allow here.'),
            ]));
          }
          flip.textContent = get ? t('Show the pairing code') : t('TwinDesk isn’t on the phone yet?');
          near.el.classList.toggle('gone', get);
          near.paint(s);
          say(get ? t('Get TwinDesk on the phone') : t('Scan with your phone'), get ? '' : s.pairing ? t('Pairing…') : t('It connects by itself once it’s allowed. A new code comes every 10 minutes.'));
        }
      } else if (step === 'choose') {
        put('choose', pick.el, what);
        pick.set(mode);
        giveRows(what, s, mode === 'full');
        say(t('How much do you want to set up?'), mode === 'full' ? t('Wireless debugging is set up once, in the next step.') : t('Nothing more to set up. You can add the rest later from Connection.'));
      } else if (step === 'adb') {
        retry = !!paintAdb(s);
        if (step !== 'adb') return undefined; // it went on
      } else {
        const up = onAndroid(s);
        const adb = br.state === 'ready';
        put('done', works);
        giveRows(works, s, adb);
        const inst = br.install;
        say(up ? t('Connected to {name}', { name: s.phone.connected.name }) : t('All set'),
          inst && inst.message ? UI.adbMessage(inst.message, up ? s.phone.connected.name : '') : up ? t('Turn on what you want on the phone’s own pages here. Everything starts off.') : t('It connects when the phone is near.'),
          inst && inst.state === 'failed' ? 'bad' : up ? 'ok' : '');
        full.disabled = !!(inst && inst.state === 'installing');
      }
      const wantFull = step === 'done' && br.state === 'ready' && br.fullApk && s.phone.adb && s.phone.adb.full === false;
      const ex = retry ? again : wantFull ? full : null;
      if (extra.firstChild !== ex) extra.replaceChildren(...(ex ? [ex] : []));
      const steps = ORDER.filter((x) => x === step || !skip(x, s));
      const mark = steps.map((x) => (x === step ? '1' : '0')).join('');
      if (dots.dataset.k !== mark) { dots.dataset.k = mark; dots.replaceChildren(...steps.map((x) => el('i', { class: x === step ? 'on' : '' }))); }
      const first = ORDER.indexOf(step) === 0 || (step === 'choose' && !wasOn);
      back.dataset.close = first ? '1' : '';
      back.textContent = first && !(from && ORDER.indexOf(step) === 0) ? t('Close') : t('Back');
      back.hidden = step === 'done';
      next.hidden = step === 'pair';
      next.textContent = step === 'done' ? t('Done') : step === 'adb' && br.state !== 'ready' ? t('Later') : t('Continue');
      next.disabled = step === 'check' && !(s.addresses || []).length;
      return undefined;
    }

    const timer = setInterval(paint, 400); // only while it's open
    function close() {
      stopQr();
      clearInterval(timer);
      qr.show(false);
      open = null;
      try { dlg.close(); } catch (_) { /* gone */ }
      dlg.remove();
    }
    open = { close };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) close(); });
    document.body.append(dlg);
    paint();
    dlg.showModal();
    next.focus();
  }

  // A phone that connects for the first time without wireless debugging: asked once, by itself. Later is fine: Set Up is on
  // Home, Mirroring, Apps and Connection.
  const ASKED = 'twindesk.adbAsked';
  const asked = () => { try { return JSON.parse(localStorage.getItem(ASKED) || '[]'); } catch (_) { return []; } };
  const known = (id) => { try { localStorage.setItem(ASKED, JSON.stringify([...asked().filter((x) => x !== id), id].slice(-50))); } catch (_) { /* this time only */ } };
  let since = 0, who = '';
  function offer() {
    const s = UI.state;
    if (!s || !onAndroid(s) || overBle(s)) { who = ''; return; }
    const id = s.phone.connected.id, br = bridge(s);
    if (who !== id) { who = id; since = Date.now(); }
    if (open) return known(id); // the popup that connects it asks too
    if (br.state === 'ready') return known(id);
    if (!['needsPair', 'waitingWifi'].includes(br.state) || Date.now() - since < 4000) return undefined;
    if (document.hidden || document.querySelector('dialog[open], .arrange-overlay') || asked().includes(id)) return undefined;
    known(id);
    return connect('adb');
  }
  setInterval(offer, 2000);

  UI.android = { connect };
})();
