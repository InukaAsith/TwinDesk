// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's media controls (Mac, PC and Linux), on the right of the Phone page's card:
// what plays there (its art, title, artist and app), Previous, Play/Pause, Next and where it is,
// only while something plays (and a few minutes after a pause). Audio › Media controls on the Phone page
// turns it off. UI.nowPlaying() → {el, update(state)}; state.phoneMedia from shared/nowplaying.js.
// UI.phoneAudioCard() → {el, update(state)}: the Audio tab's phone rows, that switch and Play phone
// sound here (Bluetooth) (state.btAudio from shared/btaudio.js; null where it can't be: the Mac).
'use strict';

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
      const on = (s.audio || {}).phoneMedia !== false;
      sw.set(on);
      tintSw.set(UI.npTint());
      tintRow.hidden = !on;
      const m = s.phoneMedia;
      row.setHint(on && m && m.why === 'listener'
        ? t('Needs the full TwinDesk app on the phone, with its notification access on')
        : t('What plays on a connected phone, with Play, Pause, Next and Previous, on the Phone page while it plays'));
    },
  };
};

UI.phoneAudioCard = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const { el, api } = UI;
  const bt = UI.switch((v) => api.setAudio({ phoneBt: v }), { label: t('Play phone sound here (Bluetooth)') });
  const btRow = UI.row(t('Play phone sound here (Bluetooth)'), '', [bt]);
  const pick = UI.select([], (id) => api.phoneBtPick(id));
  const pickRow = UI.row(t('The phone'), t('Paired with this computer over Bluetooth'), [pick]);
  const media = UI.switch((v) => api.setAudio({ phoneMedia: v }), { label: t('Media controls on the Phone page') });
  const mediaRow = UI.row(t('Media controls on the Phone page'), '', [media]);
  // Windows and Linux (shared/mediatray.js): Play/Pause for it in the tray, beside TwinDesk's icon.
  const trayIcon = UI.switch((v) => api.setAudio({ mediaTray: v }), { label: t('Media icon in the tray') });
  const trayRow = UI.row(t('Media icon in the tray'), t('Play or pause what plays on the phone from the tray while it plays'), [trayIcon]);
  // Play phone sound here (Audio's switch): Auto, Full (ADB) or Limited (Native, shared/phonemodes.js).
  const soundVia = UI.segmented([{ value: 'auto', icon: 'refresh', label: t('Auto') }, { value: 'adb', icon: 'terminal', label: t('Full (ADB)') }, { value: 'native', icon: 'phone', label: t('Limited') }], (v) => api.setPhone({ soundVia: v }));
  const viaRow = UI.row(t('Phone sound goes through'), '', [soundVia.el]);
  const card = UI.card('{name}', [viaRow, btRow, pickRow, mediaRow, trayRow]);
  return {
    el: card,
    update(s) {
      const a = s.audio || {};
      // Multi-device: no Bluetooth speaker or sound route here yet; only the Media icon in the tray.
      const mesh = s.btAudio === undefined;
      card.hidden = !UI.isPhone(s) || (mesh && (a.mediaTray === undefined || a.phoneMedia === false));
      if (card.hidden) return;
      for (const r of [btRow, mediaRow]) r.hidden = mesh;
      if (mesh) {
        viaRow.hidden = pickRow.hidden = true;
        trayRow.hidden = false;
        trayIcon.set(!!a.mediaTray);
        return;
      }
      const b = s.btAudio;
      const br = (s.phone && s.phone.bridge) || {};
      const phone = (s.phone && s.phone.connected && s.phone.connected.name) || t('the phone');
      viaRow.hidden = !br.soundMode; // a computer from before the choice
      if (!viaRow.hidden) {
        soundVia.set(br.soundMode || br.soundVia || 'native');
        const ready = br.state === 'ready';
        viaRow.setHint(br.soundMode === 'auto' ? (ready ? t('Auto: Full (ADB), wireless debugging is ready') : t('Auto: Limited until wireless debugging is set up'))
          : br.soundVia === 'native' ? t('Limited: {phone} captures its own sound (Android 10 or later). It keeps playing there too, and some apps don’t allow it', { phone })
            : t('Full (ADB): through wireless debugging, which moves the sound off {phone}', { phone }) + (ready ? '' : t(' (not set up yet)')));
      }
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
      const m = s.phoneMedia;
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
// The place in the song is a small picture (UI.npWave): hills of its own for each song, as Notchie's, up to where it is,
// drawn again with the time, once a second, and only while it plays and is seen. Nothing runs otherwise.
UI.npWave = (canvas, song, k) => {
  const w = canvas.parentNode.clientWidth, H = 30;
  if (!w) { if (canvas.width > 1) canvas.width = canvas.height = 1; return; } // not seen: its memory goes back
  const q = window.devicePixelRatio || 1, css = getComputedStyle(canvas), color = css.color, base = H - 8;
  if (canvas.width !== Math.round(w * q)) { canvas.width = Math.round(w * q); canvas.height = Math.round(H * q); }
  let n = 7;
  for (const x of song) n = (n * 31 + x.charCodeAt(0)) >>> 0;
  const rand = () => { n = (Math.imul(n, 1103515245) + 12345) >>> 0; return (n >>> 16) / 65536; };
  const x1 = 7 + (w - 14) * Math.max(0, Math.min(1, k)), g = canvas.getContext('2d');
  g.setTransform(q, 0, 0, q, 0, 0);
  g.clearRect(0, 0, w, H);
  g.lineCap = 'round';
  g.lineWidth = 4;
  const line = (a, b, how) => { g.strokeStyle = how; g.beginPath(); g.moveTo(a, base); g.lineTo(b, base); g.stroke(); };
  line(3, w - 3, css.borderTopColor);
  g.fillStyle = color;
  for (const [high, seen] of [[1, 0.28], [0.8, 0.42], [0.55, 0.9]]) { // pale behind, its own colour in front; low at both ends
    const hills = [74, 41, 23].map((long, i) => ({ long: long * (0.8 + rand() * 0.5), at: rand() * 6.3, high: [0.42, 0.34, 0.24][i] }));
    g.beginPath();
    g.moveTo(3, base);
    for (let x = 3; x <= x1; x += 3) {
      const e = Math.min(1, (x - 3) / 26) * Math.min(1, (x1 - x) / 34);
      g.lineTo(x, base - hills.reduce((a, h) => a + h.high * (0.5 + 0.5 * Math.sin(x / h.long * 3.927 + h.at)), 0) * e * e * (3 - 2 * e) * (base - 1) * high);
    }
    g.lineTo(x1, base);
    g.closePath();
    g.globalAlpha = seen;
    g.fill();
  }
  g.globalAlpha = 1;
  line(3, x1, color);
  g.beginPath(); g.arc(x1, base, 6, 0, 7); g.fillStyle = '#fff'; g.fill();
  g.beginPath(); g.arc(x1, base, 4, 0, 7); g.fillStyle = color; g.fill();
};
// The cover's liveliest colour, read once for each cover, whatever shows it.
UI.npColour = (() => {
  let of = '', got = null;
  return (url) => {
    if (!url) return Promise.resolve('');
    if (url === of) return got;
    of = url;
    got = new Promise((done) => {
      const img = new Image();
      img.onerror = () => done('');
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 16;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(img, 0, 0, 16, 16);
          const d = g.getImageData(0, 0, 16, 16).data, bins = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
          for (let i = 0; i < d.length; i += 4) {
            const [r, v, b] = [d[i], d[i + 1], d[i + 2]], hi = Math.max(r, v, b), by = hi - Math.min(r, v, b);
            if (by < 28 || hi < 50) continue;
            const hue = (hi === r ? ((v - b) / by + 6) % 6 : hi === v ? (b - r) / by + 2 : (r - v) / by + 4) * 60 + 15, weight = (by / 255) ** 1.5 * (hi / 255), x = bins[Math.floor((hue % 360) / 30)];
            x[0] += weight; x[1] += r * weight; x[2] += v * weight; x[3] += b * weight;
          }
          const top = bins.sort((a, b) => b[0] - a[0])[0];
          done(top[0] > 0.4 ? `rgb(${top.slice(1).map((x) => Math.round(x / top[0])).join(', ')})` : '');
        } catch (_) { done(''); }
      };
      img.src = url;
    });
    return got;
  };
})();
UI.npTint = () => { try { return localStorage.getItem('td.np.tint') !== 'off'; } catch (_) { return true; } };
// A small switch by the buttons: what plays on the phone, or on this computer (shared/ownmedia.js; the choice is kept in
// this window). The controls, the volume and where the sound plays are then that one's. This computer is asked once as the
// page is opened, then every few seconds only while the card is on screen and shows it.
// UI.nowPlaying(onShow): called when the card comes or goes between updates.
UI.nowPlaying = (onShow) => {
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
  const LOOK = 4000;
  let now = null;
  let state = null;
  let own = null; // what plays on this computer
  let ownVol = null;
  let looks = 0;
  let asking = false;
  let picked = false; // clicked since the page was opened: shown even with nothing playing there
  let want = (() => { try { return localStorage.getItem('td.np.src') === 'pc' ? 'pc' : 'phone'; } catch (_) { return 'phone'; } })();
  let side = 'phone';
  // The iPhone's Home with only its Bluetooth used (shared/ui/ui-ancs-home.js): what plays there, whichever phone is connected.
  const viaAncs = () => !!(state && UI.ancsMode && UI.ancsMode(state));
  const ctl = (m) => {
    if (side !== 'pc') return viaAncs() ? api.ancsDo({ do: 'media', a: m.a }) : api.phoneMedia(m);
    if (m.a === 'toggle' && own) { own = { ...own, position: pos(), at: Date.now(), playing: !own.playing }; show(); }
    clearTimeout(looks);
    return api.pcMedia(m).then(() => { looks = setTimeout(look, 500); }).catch(() => {});
  };
  let lastArt = null;
  let dragging = false;
  const pos = () => (now.playing ? now.position + (Date.now() - now.at) * (now.speed || 1) : now.position);
  const jump = (ms) => {
    if (!now || !now.seek || !(now.duration > 0)) return;
    const p = Math.max(0, Math.min(now.duration, pos() + ms));
    ctl({ a: 'seek', pos: Math.round(p) });
    now = { ...now, position: p, at: Date.now() };
    tick();
  };
  const art = el('div', { class: 'np-art' });
  const title = el('div', { class: 'np-title' });
  const sub = el('div', { class: 'np-sub' });
  const back = btn(BACK, t('Back 10 seconds'), () => jump(-10000), 'np-skip');
  const prev = btn('<path d="M5 4.5v11 M15.5 4.5v11L7 10z"/>', t('Previous'), () => ctl({ a: 'prev' }));
  const play = btn(PLAY, t('Play'), () => ctl({ a: 'toggle' }), 'np-play');
  const next = btn('<path d="M15 4.5v11 M4.5 4.5v11L13 10z"/>', t('Next'), () => ctl({ a: 'next' }));
  const fwd = btn(FWD, t('Forward 10 seconds'), () => jump(10000), 'np-skip');
  // The seek bar: a range input, so it drags, takes the arrow keys and reads out its place.
  const seek = el('input', { type: 'range', class: 'np-range', attrs: { min: '0', max: '1000', step: '1', value: '0', 'aria-label': t('Position') } });
  const gone = el('span', { class: 'np-time' });
  const left = el('span', { class: 'np-time' });
  const paint = (r, k) => r.style.setProperty('--np-k', (k * 100).toFixed(1) + '%');
  seek.addEventListener('input', () => {
    dragging = true;
    paint(seek, seek.value / 1000);
    draw();
    if (now && now.duration > 0) gone.textContent = clock(now.duration * seek.value / 1000);
  });
  seek.addEventListener('change', () => {
    dragging = false;
    if (!now || !now.seek || !(now.duration > 0)) return tick();
    const p = Math.round(now.duration * seek.value / 1000);
    ctl({ a: 'seek', pos: p });
    now = { ...now, position: p, at: Date.now() };
    tick();
  });
  const wave = el('canvas', { class: 'np-hills', attrs: { 'aria-hidden': 'true', width: '1', height: '1' } });
  const posRow = el('div', { class: 'np-pos' }, [gone, el('span', { class: 'np-wave' }, [wave, seek]), left]);
  const plain = () => document.documentElement.classList.contains('skin'); // a theme from the store: the bar, no hills
  const draw = () => { if (now && !posRow.hidden && !plain()) UI.npWave(wave, `${now.title}${now.artist || ''}`, seek.value / 1000); };
  // Under the buttons: the volume, and where the sound plays (one button: the phone or this computer).
  const vol = el('input', { type: 'range', class: 'np-range np-vol', attrs: { min: '0', max: '100', step: '1', value: '0', 'aria-label': t('Media volume') } });
  let volAt = 0;
  vol.addEventListener('input', () => {
    volAt = Date.now();
    paint(vol, vol.value / 100);
    clearTimeout(vol.timer);
    const pc = side === 'pc', level = vol.value / 100;
    if (pc) ownVol = level;
    vol.timer = setTimeout(() => (pc ? api.soundVolume(level).catch(() => {}) : api.deviceDo && api.deviceDo({ do: 'volume', stream: 'media', level })), 80);
  });
  const volBox = el('div', { class: 'np-volbox', title: t('Media volume') }, [el('span', { class: 'np-ico', attrs: { 'aria-hidden': 'true' } }, [svg(VOL)]), vol]);
  let here = false;
  const out = btn(ON_PHONE, '', () => api.setAudio(side === 'pc' ? { send: here } : { receive: !here }), 'np-out');
  const tools = el('div', { class: 'np-tools' }, [back, fwd, volBox, out]);
  const drawer = el('div', { class: 'np-drawer' }, [el('div', { class: 'np-drawer-in' }, [tools])]);
  const more = btn('<path fill="none" d="M6 8l4 4 4-4"/>', t('More controls'), () => setOpen(!open), 'np-more');
  const from = (id, d, label) => { const b = btn(d, label, () => choose(id), 'np-from'); b.dataset.from = id; return b; };
  const src = el('div', { class: 'np-src', attrs: { role: 'group', 'aria-label': t('Media') } }, [from('pc', ON_HERE, t('This computer')), from('phone', ON_PHONE, t('Phone'))]);
  const box = el('div', { class: 'np', hidden: true }, [
    el('div', { class: 'np-top' }, [
      art,
      el('div', { class: 'np-main' }, [title, sub, posRow]),
      el('div', { class: 'np-ctl' }, [src, prev, play, next, more]),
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

  // The cover's colour, for the glass and the hills.
  let tint = '';
  const applyTint = () => {
    const on = UI.npTint() && !!tint;
    box.classList.toggle('tinted', on);
    box.style.setProperty('--np-tint', on ? tint : 'transparent');
    if (box.parentNode && box.parentNode.classList.contains('dv-media')) box.parentNode.style.setProperty('--np-tint', on ? tint : 'transparent');
    draw();
  };
  const readTint = (url) => UI.npColour(url).then((c) => { if (url === lastArt) { tint = c; applyTint(); } });
  window.addEventListener('td-np-tint', applyTint);

  const clock = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return s >= 3600 ? Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0') : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  // Where it is, moved on between messages while it plays.
  let timer = 0;
  const tick = () => {
    // On only while it plays and is seen; an update, or its page or window being looked at again, starts it.
    clearTimeout(timer);
    timer = 0;
    if (!now || box.hidden) return;
    if (!box.offsetParent || document.hidden) { if (wave.width > 1) wave.width = wave.height = 1; return; }
    if (now.playing && now.duration > 0) timer = setTimeout(tick, 1000);
    if (dragging) return;
    const d = now.duration;
    const p = Math.min(d || Infinity, Math.max(0, pos()));
    posRow.hidden = !(d > 0 && now.position >= 0);
    const k = d > 0 ? p / d : 0;
    seek.value = String(Math.round(k * 1000));
    paint(seek, k);
    gone.textContent = clock(p);
    left.textContent = '−' + clock(Math.max(0, d - p));
    draw();
  };
  new ResizeObserver(() => { if (!timer || wave.width > 1) tick(); }).observe(box); // shown, hidden or another width
  document.addEventListener('visibilitychange', tick);

  // ---- this computer's ----
  let page = null;
  const seen = () => !document.hidden && !!page && page.offsetParent !== null;
  const allowed = () => !!api.pcMedia && !!state && (UI.isPhone(state) || viaAncs()) && (state.audio || {}).phoneMedia !== false;
  async function look() {
    clearTimeout(looks);
    if (asking || !allowed() || !seen()) return;
    asking = true;
    const got = await api.pcMedia({ have: own ? own.key : '' }).catch(() => null);
    asking = false;
    if (got && got.art === undefined) got.art = own && own.key === got.key ? own.art : '';
    own = got;
    show();
    if (side === 'pc' && !box.hidden && seen()) { clearTimeout(looks); looks = setTimeout(look, LOOK); }
  }
  const readVol = () => { if (api.soundVolume) api.soundVolume().then((r) => { ownVol = r && r.volume != null ? r.volume : null; if (side === 'pc') show(); }).catch(() => {}); };
  function choose(id) {
    want = id;
    picked = true;
    try { localStorage.setItem('td.np.src', id); } catch (_) { /* this time only */ }
    show();
    if (id === 'pc') look(); else clearTimeout(looks);
  }
  let was = false;
  const opened = () => {
    const is = seen();
    if (is === was) return;
    was = is;
    if (is) return void look();
    picked = false;
    clearTimeout(looks);
  };
  document.addEventListener('visibilitychange', opened);
  const watch = new ResizeObserver(opened);

  function show() {
    const s = state;
    if (!s) return;
    const ancs = viaAncs();
    const m = s.phoneMedia, theirs = ancs ? s.ancs.nowPlaying || null : UI.isPhone(s) && m && m.now && !(m.ancs && (s.audio || {}).phoneMedia === false && !(UI.isIphone && UI.isIphone(s))) ? m.now : null, // the switch off: the iPhone's own page only
      mine = allowed() ? own : null;
    const before = side;
    // This computer's when picked here, else the one asked for while it has something.
    side = want === 'pc' ? (picked || mine || !theirs ? 'pc' : 'phone') : theirs || !mine ? 'phone' : 'pc';
    const hid = box.hidden;
    box.hidden = !theirs && !mine;
    now = box.hidden ? null : side === 'pc' ? mine : theirs;
    if (side === 'pc' && !box.hidden && (before !== 'pc' || hid)) readVol();
    if (hid !== box.hidden && onShow) onShow();
    if (box.hidden) return;
    // Always there beside a phone; the phone's grayed while it has nothing to show (an iPhone tells over ANCS only).
    src.hidden = !api.pcMedia;
    for (const b of src.children) {
      const pc = b.dataset.from === 'pc';
      b.disabled = pc ? !allowed() : !theirs;
      b.title = pc ? t('This computer') : theirs ? t('Phone') : t('Nothing is playing on the phone');
      b.classList.toggle('on', b.dataset.from === side);
      b.setAttribute('aria-pressed', String(b.dataset.from === side));
    }
    const none = !now;
    const url = now ? now.art : '';
    if (url !== lastArt) {
      lastArt = url;
      art.style.backgroundImage = url ? `url("${url}")` : '';
      art.classList.toggle('none', !url);
      readTint(url);
    }
    title.textContent = none ? t('Nothing is playing') : now.title;
    sub.textContent = none ? '' : [now.artist, now.appName].filter(Boolean).join(', ');
    play.replaceChildren(svg(now && now.playing ? PAUSE : PLAY));
    play.title = now && now.playing ? t('Pause') : t('Play');
    play.setAttribute('aria-label', play.title);
    play.disabled = none;
    prev.disabled = none || !now.prev;
    next.disabled = none || !now.next;
    seek.disabled = none || !now.seek;
    back.hidden = fwd.hidden = seek.disabled;
    if (none) posRow.hidden = true;
    const qs = (s.phone && s.phone.qs) || null;
    const level = side === 'pc' ? ownVol : qs && api.deviceDo ? qs.volume : null;
    volBox.hidden = (ancs && side !== 'pc') || level == null;
    if (!volBox.hidden && Date.now() - volAt > 1500) {
      vol.value = String(Math.round(level * 100));
      paint(vol, level);
    }
    out.hidden = ancs || !api.setAudio || !s.audio;
    if (!out.hidden) {
      here = side === 'pc' ? !s.audio.send : !!s.audio.receive;
      out.replaceChildren(svg(here ? ON_HERE : ON_PHONE));
      out.title = here ? t('Playing on this computer: click to play on the phone') : t('Playing on the phone: click to play on this computer');
      out.setAttribute('aria-label', out.title);
      out.classList.toggle('on', side === 'pc' ? !here : here);
    }
    more.hidden = back.hidden && volBox.hidden && out.hidden; // nothing to open
    tick();
  }

  return {
    el: box,
    update(s) {
      state = s;
      if (!page && api.pcMedia && (page = box.closest('.page'))) watch.observe(page);
      show();
    },
  };
};

// Music an iPhone, iPad or Mac plays here over AirPlay (shared/airplay/viewer.js: state.web.airplay
// .session.now): its art, title, artist and album, where it is, Previous, Play/Pause and Next (sent
// back to the device) and Stop. On the Audio and Overview pages, only while it plays.
// UI.airplayPlaying() → {el, update(state)}.
UI.airplayPlaying = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const { el } = UI;
  const call = (a) => UI.api && UI.api.webAirplayCtl && UI.api.webAirplayCtl(a);
  const svg = (d) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 20 20');
    s.innerHTML = d;
    return s;
  };
  const PLAY = '<path d="M6.5 4.5v11l9-5.5z"/>';
  const PAUSE = '<path d="M6 4.5h2.5v11H6z M11.5 4.5H14v11h-2.5z"/>';
  const ctl = (a, d, label) => {
    const b = el('button', { class: 'np-btn', title: label, attrs: { 'aria-label': label } }, [svg(d)]);
    b.onclick = () => call(a);
    return b;
  };
  const art = el('div', { class: 'np-art' });
  const title = el('div', { class: 'np-title' });
  const sub = el('div', { class: 'np-sub' });
  const from = el('div', { class: 'np-sub' });
  const prev = ctl('prev', '<path d="M5 4.5v11 M15.5 4.5v11L7 10z"/>', t('Previous'));
  const play = ctl('toggle', PLAY, t('Play'));
  play.classList.add('np-play');
  const next = ctl('next', '<path d="M15 4.5v11 M4.5 4.5v11L13 10z"/>', t('Next'));
  const stop = ctl('stop', '<rect x="5" y="5" width="10" height="10" rx="1.5"/>', t('Stop'));
  const bar = el('div', { class: 'np-bar' }, [el('div', { class: 'np-fill' })]);
  const time = el('div', { class: 'np-time' });
  const box = el('div', { class: 'np' }, [
    art,
    el('div', { class: 'np-main' }, [title, sub, from, el('div', { class: 'np-pos' }, [bar, time])]),
    el('div', { class: 'np-ctl' }, [prev, play, next, stop]),
  ]);
  const card = el('div', { class: 'card dv-media', hidden: true }, [box]);

  let now = null;
  let lastArt = null;
  const clock = (sec) => { const s = Math.max(0, Math.round(sec)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  let timer = 0;
  const tick = () => {
    clearTimeout(timer);
    timer = 0;
    if (!now || card.hidden || !card.offsetParent || document.hidden) return;
    if (now.playing && now.duration > 0) timer = setTimeout(tick, 1000);
    const d = now.duration;
    const p = Math.min(d || Infinity, Math.max(0, now.playing ? now.position + (Date.now() - now.at) / 1000 : now.position));
    bar.hidden = time.hidden = !(d > 0);
    bar.firstChild.style.width = d > 0 ? (100 * p / d).toFixed(1) + '%' : '0';
    time.textContent = clock(p) + ' / ' + clock(d);
  };
  new ResizeObserver(() => { if (!timer) tick(); }).observe(card);
  document.addEventListener('visibilitychange', tick);

  return {
    el: card,
    update(s) {
      const a = (s && s.web && s.web.airplay) || null;
      const ses = a && a.session;
      now = ses && ses.now ? ses.now : null;
      card.hidden = !now;
      if (!now) return;
      if (now.art !== lastArt) {
        lastArt = now.art;
        art.style.backgroundImage = now.art ? `url("${now.art}")` : '';
        art.classList.toggle('none', !now.art);
      }
      title.textContent = now.title || t('AirPlay');
      sub.textContent = [now.artist, now.album].filter(Boolean).join(', ');
      sub.hidden = !sub.textContent;
      from.textContent = t('AirPlay from {device}', { device: ses.name });
      play.replaceChildren(svg(now.playing ? PAUSE : PLAY));
      play.title = now.playing ? t('Pause') : t('Play');
      play.setAttribute('aria-label', play.title);
      for (const b of [prev, play, next]) b.disabled = !now.control;
      tick();
    },
  };
};
