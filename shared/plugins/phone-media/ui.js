// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's media controls (Mac, PC and Linux), on the right of the Phone page's card:
// what plays there (its art, title, artist and app), Previous, Play/Pause, Next and where it is,
// only while something plays (and a few minutes after a pause). Audio › Media controls on the Phone page
// turns it off. UI.nowPlaying() → {el, update(state)}; phoneMedia from ./nowplaying.js.
// UI.phoneMediaRows() → {rows, update(state)}: the Audio tab's phone card's rows (shared/ui-phone-audio.js),
// that switch and Play phone sound here (Bluetooth) (btAudio from ./btaudio.js; null where it can't be: the Mac).
// The Phone media plugin's window part (manifest ui): its state and actions through TdPlugin('phone-media');
// the switches are the app's own settings (setAudio). Without the plugin these slots are empty (the pages
// check: UI.nowPlaying, UI.mediaControlsRow, UI.phoneMediaRows).
'use strict';

const TD_PHONE_MEDIA = window.TdPlugin ? window.TdPlugin('phone-media') : null;
const tdPhoneMediaOf = (s) => (TD_PHONE_MEDIA && TD_PHONE_MEDIA.state(s)) || {}; // {phoneMedia, btAudio}, as state.phoneMedia and state.btAudio were
const tdPhoneMediaControl = (m) => TD_PHONE_MEDIA && TD_PHONE_MEDIA.call('control', m);
const tdPhoneMediaOn = (s) => !!(TD_PHONE_MEDIA && TD_PHONE_MEDIA.running(s)); // off (Plugins): its parts are gone
if (TD_PHONE_MEDIA) TD_PHONE_MEDIA.places(['phone', 'audio', 'general']);

// General › Media controls on the Phone page: the same setting as the Audio tab's, there with or without a
// phone connected. UI.mediaControlsRow() → {el, update(state)}.
UI.mediaControlsRow = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const sw = UI.switch((v) => UI.api.setAudio({ phoneMedia: v }), { label: t('Media controls on the Phone page') });
  const row = UI.row(t('Media controls on the Phone page'), '', [sw]);
  // The card's tint from the artwork: this window's own (localStorage), on unless turned off.
  const tintSw = UI.switch((v) => {
    try { localStorage.setItem('td.np.tint', v ? 'on' : 'off'); } catch (_) { /* this time only */ }
    window.dispatchEvent(new Event('td-np-tint'));
  }, { label: t('Colour from the artwork') });
  const tintRow = UI.row(t('Colour from the artwork'), t('The media card takes a soft tint of what plays'), [tintSw]);
  const wrap = UI.el('div', { class: 'np-rows' }, [row, tintRow]);
  return {
    el: wrap,
    update(s) {
      wrap.hidden = !tdPhoneMediaOn(s);
      if (wrap.hidden) return;
      const on = (s.audio || {}).phoneMedia !== false;
      sw.set(on);
      tintSw.set(UI.npTint());
      tintRow.hidden = !on;
      const m = tdPhoneMediaOf(s).phoneMedia;
      row.setHint(on && m && m.why === 'listener'
        ? t('Needs the full TwinDesk app on the phone, with its notification access on')
        : t('What plays on a connected phone, with Play, Pause, Next and Previous, on the Phone page while it plays'));
    },
  };
};

// The Audio tab's phone card's rows (shared/ui-phone-audio.js): Play phone sound here (Bluetooth), the phone
// to take it from, Media controls on the Phone page.
UI.phoneMediaRows = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const { api } = UI;
  const bt = UI.switch((v) => api.setAudio({ phoneBt: v }), { label: t('Play phone sound here (Bluetooth)') });
  const btRow = UI.row(t('Play phone sound here (Bluetooth)'), '', [bt]);
  const pick = UI.select([], (id) => TD_PHONE_MEDIA && TD_PHONE_MEDIA.call('btPick', { id }));
  if (pick.el) pick.el.setAttribute('aria-label', t('The phone'));
  const pickRow = UI.row(t('The phone'), t('Paired with this computer over Bluetooth'), [pick]);
  const media = UI.switch((v) => api.setAudio({ phoneMedia: v }), { label: t('Media controls on the Phone page') });
  const mediaRow = UI.row(t('Media controls on the Phone page'), '', [media]);
  // Windows and Linux (./mediatray.js): Play/Pause for it in the tray, beside TwinDesk's icon.
  const trayIcon = UI.switch((v) => api.setAudio({ mediaTray: v }), { label: t('Media icon in the tray') });
  const trayRow = UI.row(t('Media icon in the tray'), t('Play or pause what plays on the phone from the tray while it plays'), [trayIcon]);
  return {
    rows: [btRow, pickRow, mediaRow, trayRow],
    shown: (s) => tdPhoneMediaOn(s),
    update(s) {
      btRow.hidden = mediaRow.hidden = !tdPhoneMediaOn(s);
      if (btRow.hidden) { pickRow.hidden = trayRow.hidden = true; return; }
      const a = s.audio || {};
      const b = tdPhoneMediaOf(s).btAudio;
      bt.set(!!(b ? b.on : false));
      bt.disable(!b);
      btRow.setHint(!b ? t('This computer can’t take a phone’s sound over Bluetooth (macOS has no Bluetooth speaker mode)')
        : b.on && b.text ? t(b.text)
          : t('This computer as {name}’s Bluetooth speaker: its music, videos and every other sound play here. Pair them in Bluetooth settings first'));
      const choose = !!(b && b.on && b.devices && b.devices.length && (b.state === 'choose' || b.state === 'playing'));
      pickRow.hidden = !choose;
      if (choose) {
        pick.options([{ value: '', label: t('Choose…') }, ...b.devices.map((d) => ({ value: d.id, label: d.name }))]);
        pick.set(b.state === 'choose' ? '' : b.device);
      }
      media.set(a.phoneMedia !== false);
      trayRow.hidden = a.mediaTray === undefined || a.phoneMedia === false; // the Mac: its menu bar; needs Media controls
      trayIcon.set(!!a.mediaTray);
      const m = tdPhoneMediaOf(s).phoneMedia;
      mediaRow.setHint(m && m.why === 'listener' && a.phoneMedia !== false
        ? t('Needs the full TwinDesk app on {name}, with its notification access on')
        : t('What plays on {name}, with Play, Pause, Next and Previous, on the Phone page while it plays'));
    },
  };
};

// The card itself, in the window's own look (Glass or Simple), compact as before: the art, title and
// artist, a seek bar you can drag (where the app can seek) with the time gone and left, Previous,
// Play/Pause and Next. Its chevron slides open a drawer under it (open or not kept in this window):
// back and forward 10 seconds, the phone's media volume (phone.qs.volume, deviceDo volume) and where
// its sound plays (the phone, or here: Audio › Play sound here). Behind it a soft tint of the art's colour
// (General › Media controls on the Phone page › Colour from the artwork, kept in this window).
UI.npTint = () => { try { return localStorage.getItem('td.np.tint') !== 'off'; } catch (_) { return true; } };
UI.nowPlaying = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const { el, api } = UI;
  const svg = (d) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 20 20');
    s.innerHTML = d;
    return s;
  };
  const PLAY = '<path d="M6.5 4.5v11l9-5.5z"/>';
  const PAUSE = '<path d="M6 4.5h2.5v11H6z M11.5 4.5H14v11h-2.5z"/>';
  const BACK = '<path fill="none" d="M4.5 10a5.5 5.5 0 1 0 1.6-3.9 M4.5 3.5v3h3"/><text x="10.4" y="12.4" text-anchor="middle" font-size="5.6" stroke="none">10</text>';
  const FWD = '<path fill="none" d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9 M15.5 3.5v3h-3"/><text x="9.6" y="12.4" text-anchor="middle" font-size="5.6" stroke="none">10</text>';
  const VOL = '<path d="M3.5 8h3l4-3.5v11l-4-3.5h-3z"/><path fill="none" d="M13.5 7.5a3.5 3.5 0 0 1 0 5"/>';
  const ON_PHONE = '<path fill="none" d="M6.5 2.5h7a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M9 15h2"/>';
  const ON_HERE = '<path fill="none" d="M3 4h14v9H3z M7 17h6 M10 13v4"/>';
  const btn = (d, label, fn, cls = '') => {
    const b = el('button', { class: 'np-btn' + (cls ? ' ' + cls : ''), title: label, attrs: { 'aria-label': label } }, [svg(d)]);
    b.onclick = fn;
    return b;
  };
  let now = null;
  let lastArt = null;
  let dragging = false;
  const pos = () => (now.playing ? now.position + (Date.now() - now.at) * (now.speed || 1) : now.position);
  const jump = (ms) => {
    if (!now || !now.seek || !(now.duration > 0)) return;
    const p = Math.max(0, Math.min(now.duration, pos() + ms));
    tdPhoneMediaControl({ a: 'seek', pos: Math.round(p) });
    now = { ...now, position: p, at: Date.now() };
    tick();
  };
  const art = el('div', { class: 'np-art', attrs: { 'aria-hidden': 'true' } }); // the title says what it is
  const title = el('div', { class: 'np-title' });
  const sub = el('div', { class: 'np-sub' });
  const back = btn(BACK, t('Back 10 seconds'), () => jump(-10000), 'np-skip');
  const prev = btn('<path d="M5 4.5v11 M15.5 4.5v11L7 10z"/>', t('Previous'), () => tdPhoneMediaControl({ a: 'prev' }));
  const play = btn(PLAY, t('Play'), () => tdPhoneMediaControl({ a: 'toggle' }));
  const next = btn('<path d="M15 4.5v11 M4.5 4.5v11L13 10z"/>', t('Next'), () => tdPhoneMediaControl({ a: 'next' }));
  const fwd = btn(FWD, t('Forward 10 seconds'), () => jump(10000), 'np-skip');
  // The seek bar: a range input, so it drags, takes the arrow keys and reads out its place.
  const seek = el('input', { type: 'range', class: 'np-range', attrs: { min: '0', max: '1000', step: '1', value: '0', 'aria-label': t('Position') } });
  const gone = el('span', { class: 'np-time' });
  const left = el('span', { class: 'np-time' });
  const paint = (r, k) => r.style.setProperty('--np-k', (k * 100).toFixed(1) + '%');
  seek.addEventListener('input', () => {
    dragging = true;
    paint(seek, seek.value / 1000);
    if (now && now.duration > 0) { gone.textContent = clock(now.duration * seek.value / 1000); seek.setAttribute('aria-valuetext', `${gone.textContent} / ${clock(now.duration)}`); }
  });
  seek.addEventListener('change', () => {
    dragging = false;
    if (!now || !now.seek || !(now.duration > 0)) return tick();
    const p = Math.round(now.duration * seek.value / 1000);
    tdPhoneMediaControl({ a: 'seek', pos: p });
    now = { ...now, position: p, at: Date.now() };
    tick();
  });
  const posRow = el('div', { class: 'np-pos' }, [gone, seek, left]);
  // Under the buttons: the volume, and where the sound plays (one button: the phone or this computer).
  const vol = el('input', { type: 'range', class: 'np-range np-vol', attrs: { min: '0', max: '100', step: '1', value: '0', 'aria-label': t('Media volume') } });
  let volAt = 0;
  vol.addEventListener('input', () => {
    volAt = Date.now();
    paint(vol, vol.value / 100);
    vol.setAttribute('aria-valuetext', `${vol.value}%`);
    clearTimeout(vol.timer);
    vol.timer = setTimeout(() => api.deviceDo && api.deviceDo({ do: 'volume', stream: 'media', level: vol.value / 100 }), 80);
  });
  const volBox = el('div', { class: 'np-volbox', title: t('Media volume') }, [el('span', { class: 'np-ico', attrs: { 'aria-hidden': 'true' } }, [svg(VOL)]), vol]);
  let here = false;
  const out = btn(ON_PHONE, '', () => api.setAudio({ receive: !here }), 'np-out');
  const tools = el('div', { class: 'np-tools' }, [back, fwd, volBox, out]);
  const drawer = el('div', { class: 'np-drawer' }, [el('div', { class: 'np-drawer-in' }, [tools])]);
  const more = btn('<path fill="none" d="M6 8l4 4 4-4"/>', t('More controls'), () => setOpen(!open), 'np-more');
  const box = el('div', { class: 'np', hidden: true }, [
    el('div', { class: 'np-top' }, [
      art,
      el('div', { class: 'np-main' }, [title, sub, posRow]),
      el('div', { class: 'np-ctl' }, [prev, play, next, more]),
    ]),
    drawer,
  ]);
  let open = (() => { try { return localStorage.getItem('td.np.open') === '1'; } catch (_) { return false; } })();
  const setOpen = (v) => {
    open = !!v;
    try { localStorage.setItem('td.np.open', open ? '1' : '0'); } catch (_) { /* this time only */ }
    box.classList.toggle('open', open);
    more.setAttribute('aria-expanded', String(open));
    more.title = open ? t('Fewer controls') : t('More controls');
    more.setAttribute('aria-label', more.title);
    drawer.inert = !open;
  };
  setOpen(open);

  // The art's colour: its average (colourful pixels count more than grey ones), from a tiny copy.
  let tint = '';
  const applyTint = () => {
    const on = UI.npTint() && !!tint;
    box.classList.toggle('tinted', on);
    box.style.setProperty('--np-tint', on ? tint : 'transparent');
  };
  const readTint = (url) => {
    tint = '';
    applyTint();
    if (!url) return;
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 12;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 12, 12);
        const d = g.getImageData(0, 0, 12, 12).data;
        let r = 0, gg = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const w = 1 + (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 32;
          r += d[i] * w; gg += d[i + 1] * w; b += d[i + 2] * w; n += w;
        }
        if (url !== lastArt) return;
        tint = `rgb(${Math.round(r / n)}, ${Math.round(gg / n)}, ${Math.round(b / n)})`;
        applyTint();
      } catch (_) { /* no tint */ }
    };
    img.src = url;
  };
  window.addEventListener('td-np-tint', applyTint);

  const clock = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return s >= 3600 ? Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0') : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  // Where it is, moved on between messages while it plays.
  const tick = () => {
    if (!now || box.hidden || dragging) return;
    const d = now.duration;
    const p = Math.min(d || Infinity, Math.max(0, pos()));
    posRow.hidden = !(d > 0 && now.position >= 0);
    const k = d > 0 ? p / d : 0;
    seek.value = String(Math.round(k * 1000));
    paint(seek, k);
    gone.textContent = clock(p);
    left.textContent = '−' + clock(Math.max(0, d - p));
    seek.setAttribute('aria-valuetext', d > 0 ? `${gone.textContent} / ${clock(d)}` : gone.textContent); // read as a time, not 0 to 1000
  };
  setInterval(tick, 1000);

  return {
    el: box,
    update(s) {
      const m = tdPhoneMediaOf(s).phoneMedia;
      now = UI.isPhone(s) && m && m.now ? m.now : null;
      box.hidden = !now;
      if (!now) return;
      if (now.art !== lastArt) {
        lastArt = now.art;
        art.style.backgroundImage = now.art ? `url("${now.art}")` : '';
        art.classList.toggle('none', !now.art);
        readTint(now.art);
      }
      title.textContent = now.title;
      sub.textContent = [now.artist, now.appName].filter(Boolean).join(', ');
      play.replaceChildren(svg(now.playing ? PAUSE : PLAY));
      play.title = now.playing ? t('Pause') : t('Play');
      play.setAttribute('aria-label', play.title);
      prev.disabled = !now.prev;
      next.disabled = !now.next;
      seek.disabled = !now.seek;
      back.hidden = fwd.hidden = !now.seek;
      const qs = (s.phone && s.phone.qs) || null;
      volBox.hidden = !qs || qs.volume == null || !api.deviceDo;
      if (!volBox.hidden && Date.now() - volAt > 1500) {
        vol.value = String(Math.round(qs.volume * 100));
        vol.setAttribute('aria-valuetext', `${vol.value}%`);
        paint(vol, qs.volume);
      }
      out.hidden = !api.setAudio || !s.audio;
      if (!out.hidden) {
        here = !!s.audio.receive;
        out.replaceChildren(svg(here ? ON_HERE : ON_PHONE));
        out.title = here ? t('Playing on this computer: click to play on the phone') : t('Playing on the phone: click to play on this computer');
        out.setAttribute('aria-label', out.title);
        out.classList.toggle('on', here);
      }
      more.hidden = !now.seek && volBox.hidden && out.hidden; // nothing to open
      tick();
    },
  };
};
