// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The device the window is about (Mac, Windows, Linux; one-to-one and Multi-device). Three states:
//   connected  a device is in session: its tile at the top of the sidebar, its pages;
//   away       nothing is, but one was: the last one stays at the top (Away, last seen…), its pages stay,
//              those that need it there hidden (UI.AWAY_HIDE); its × lets it go until it connects again;
//   none       never paired, or let go: Home, Connection, Explore and what works alone (shared/ui/ui-kinds.js).
// The top of the sidebar holds one device; the others nearby fold into one line under it (one: its name
// and Connect; more: "2 nearby", a short list). With none to be about, the first one nearby has its tile and the rest fold. Multi-device lists them all itself (its tiles say near or not:
// data-near), so nothing folds here, and one that isn't near is never taken for one that is.
//   UI.focus.get(s) -> { id, name, kind, os, at, state: 'connected' | 'nearby' | 'away' } | null
//   UI.focus.away(s) -> that device while nothing is connected, else null
//   UI.focusSidebar(s): after the shell's own tiles are drawn (#phones, #pcs)
'use strict';

(function () {
  const { el } = UI;
  const t = (s, v) => I18n.t(s, v);
  const LAST = 'td.focus.last'; // { id, name, kind, os, at }
  const OFF = 'td.focus.off'; // the id let go with ×
  const get = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return null; } };
  const put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* this time only */ } };

  // The device in session now, as the record keeps it.
  function live(s) {
    if (!s || !UI.anyConnected || !UI.anyConnected(s)) return null;
    const ph = s.phone && s.phone.connected ? (s.phone.nearby || []).find((d) => d && d.connected) || s.phone.connected : null;
    const kind = UI.isIphone && UI.isIphone(s) ? 'ios' : UI.isTv && UI.isTv(s) ? 'tv' : ph ? 'android' : 'computer';
    if (ph && (ph.id || ph.name)) return { id: ph.id || ph.name, name: ph.name || (s.phone.info && s.phone.info.name) || t('Phone'), kind, os: kind === 'ios' ? 'ios' : 'android' };
    const sel = (s.peers || []).find((p) => p && p.connected && p.selected) || (s.peers || []).find((p) => p && p.connected);
    const pc = s.peer || sel || (s.client && { id: s.client.id, name: s.client.name, os: s.client.os });
    if (!pc) return null;
    return { id: pc.id || pc.name, name: pc.name || (s.link && s.link.macName) || t('Computer'), kind, os: pc.os || '' };
  }

  function record(s) {
    const d = live(s);
    if (!d) return;
    const was = get(LAST);
    const now = Date.now();
    // Written at most once a minute while it stays (the last-seen time), at once when it changes.
    if (!was || was.id !== d.id || was.kind !== d.kind || was.name !== d.name || now - (was.at || 0) > 60000) put(LAST, { ...d, at: now });
    if (get(OFF)) put(OFF, null); // something connected: whatever was let go may come back later
  }

  // Its tile among the shell's (#phones, #pcs): by name (the tiles carry no id).
  const tiles = () => [...document.querySelectorAll('#phones .phone-tile, #pcs .phone-tile')].filter((b) => !b.classList.contains('web-tile') && !b.classList.contains('tour-demo'));
  const isNear = (b) => b.dataset.near !== ''; // the one-to-one app's tiles don't say: only near ones are there
  const nameOf = (b) => ((b.querySelector('.phone-name') || {}).textContent || '').trim();

  const focus = {
    get(s) {
      const d = live(s);
      if (d) return { ...d, state: 'connected' };
      if (UI.preview) return null;
      const last = get(LAST);
      if (!last || get(OFF) === last.id) return null;
      const near = tiles().some((b) => isNear(b) && nameOf(b) === last.name);
      return { ...last, state: near ? 'nearby' : 'away' };
    },
    away(s) { const f = focus.get(s); return f && f.state !== 'connected' ? f : null; },
    letGo() { const f = focus.get(UI.state); if (f) put(OFF, f.id); if (UI.rerender) UI.rerender(); },
  };
  UI.focus = focus;

  // The line under TwinDesk: a device that keeps trying (Connecting…, then Not connected, again and again)
  // would flicker. Connecting… holds for HOLD after the last try, then the line settles; one timer at most.
  const HOLD = 6000;
  let lastTry = null; // { text, dot, at }
  let settle = 0;
  UI.steadyPeer = (dotEl, textEl) => {
    if (!dotEl || !textEl) return;
    // Only the iPhone's Bluetooth: that is connected, whatever the app's own link is trying.
    const st = UI.state;
    if (st && UI.ancsMode && UI.ancsMode(st) && !UI.anyConnected(st)) { lastTry = null; dotEl.className = 'dot good'; textEl.textContent = `${st.ancs.name || 'iPhone'}, ${t('ANCS mode')}`; return; }
    const text = textEl.textContent;
    const trying = dotEl.classList.contains('warn') || /…$/.test(text) && /^(Connecting|Reconnecting)/.test(text) || [t('Connecting…'), t('Reconnecting…')].includes(text);
    const settled = dotEl.classList.contains('good') || dotEl.classList.contains('bad');
    if (trying) { lastTry = { text, dot: dotEl.className, at: Date.now() }; return; }
    if (settled || !lastTry) { lastTry = settled ? null : lastTry; return; }
    const left = lastTry.at + HOLD - Date.now();
    if (left <= 0) { lastTry = null; return; }
    textEl.textContent = lastTry.text;
    dotEl.className = lastTry.dot;
    if (!settle) settle = setTimeout(() => { settle = 0; if (UI.rerender) UI.rerender(); }, left + 50);
  };

  // How long ago, in words.
  function ago(at) {
    const m = Math.max(0, Math.round((Date.now() - (at || 0)) / 60000));
    if (m < 1) return t('just now');
    if (m < 60) return t('{n} min ago', { n: m });
    const h = Math.round(m / 60);
    if (h < 24) return h === 1 ? t('1 hour ago') : t('{n} hours ago', { n: h });
    const d = Math.round(h / 24);
    return d === 1 ? t('yesterday') : t('{n} days ago', { n: d });
  }
  focus.ago = ago;
  const ICON = { android: 'phone', ios: 'phone', tv: 'tv', computer: 'laptop' };

  // The slot above the tiles (the away tile) and the line under them (the others nearby).
  function slots() {
    let top = document.getElementById('focus-slot');
    let more = document.getElementById('focus-more');
    const phones = document.getElementById('phones');
    if (!phones) return {};
    if (!top) { top = el('div', { attrs: { id: 'focus-slot' } }); phones.before(top); }
    if (!more) {
      more = el('div', { attrs: { id: 'focus-more' }, class: 'focus-more' });
      const after = document.getElementById('pcs') || phones;
      after.after(more);
    }
    return { top, more };
  }

  // The × that lets the device go (back to the start, until it connects again).
  function letGoX() {
    const x = el('span', { class: 'focus-x', attrs: { role: 'button', tabindex: '0', 'aria-label': t('Not now'), title: t('Not now') } });
    x.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
    x.onclick = (e) => { e.stopPropagation(); focus.letGo(); };
    x.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); x.click(); } };
    return x;
  }
  // On that tile while its TwinDesk app is near: connects the app too (Connect full).
  function fullIcon() {
    const x = el('span', { class: 'focus-x focus-full', attrs: { role: 'button', tabindex: '0', 'aria-label': t('Connect full'), title: t('Connect full') } }, [UI.lineIcon('link')]);
    x.onclick = (e) => { e.stopPropagation(); const d = UI.iphone.near(UI.state); if (d && !x.classList.contains('going')) UI.api.connectPhone(d.id); };
    x.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); x.click(); } };
    return x;
  }
  // The iPhone whose Bluetooth is used, beside whatever else is connected: a click moves to it (UI.ancsMode).
  let ancsBtn = null;
  function ancsTile(s, f) {
    const a = s.ancs || {};
    const want = !!(UI.api.ancsDo && a.running && !(UI.isIphone && UI.isIphone(s) && UI.anyConnected(s)) && !(f && f.kind === 'ios' && f.state === 'away'));
    if (!want) { if (ancsBtn) { ancsBtn.remove(); ancsBtn = null; } UI.ancsView = false; return; }
    if (!ancsBtn) {
      ancsBtn = el('button', { class: 'phone-tile connected ancs-tile' }, [el('span', { class: 'phone-wall' }, [UI.icon('phone')]),
        el('span', { class: 'phone-text' }, [el('span', { class: 'phone-name', attrs: { 'data-literal': '' } }), el('span', { class: 'phone-sub' })]), fullIcon(), el('span', { class: 'dot good' })]);
      ancsBtn.onclick = () => { UI.webDev = null; UI.ancsView = true; if (UI.rerender) UI.rerender(); UI.go('ancs-home'); };
      const more = document.getElementById('focus-more');
      more.before(ancsBtn);
    }
    ancsBtn.querySelector('.phone-name').textContent = a.name || 'iPhone';
    const app = UI.iphone && UI.api.connectPhone ? UI.iphone.near(s) : null, full = ancsBtn.querySelector('.focus-full');
    full.hidden = !app;
    ancsBtn.querySelector('.phone-sub').textContent = (app ? 'ANCS' : t('ANCS mode')) + (a.level != null ? `, ${a.level}%` : ''); // shorter beside the icon
    full.classList.toggle('going', !!(app && s.phone.connecting && s.phone.connecting.id === app.id));
    const on = UI.ancsMode(s);
    ancsBtn.classList.toggle('active', on);
    if (on) for (const b of tiles()) b.classList.remove('active');
  }
  // A page asked for from the tray or a popup: 'ancs:<page>' is the linked iPhone's, any other the connected device's.
  UI.trayGo = (tab) => {
    const mine = typeof tab === 'string' && tab.startsWith('ancs:');
    if (UI.ancsView !== mine && UI.ancsMode) { if (mine) UI.webDev = null; UI.ancsView = mine; if (UI.rerender) UI.rerender(); }
    return mine ? tab.slice(5) : tab;
  };
  // Another device's tile picked: back to it.
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.phone-tile');
    if (b && b !== ancsBtn && UI.ancsView) { UI.ancsView = false; if (UI.rerender) UI.rerender(); }
  }, true);

  let twinId = '';
  let topKey = '';
  let moreKey = '';
  let openList = null;
  const closeList = () => { if (openList) { openList.remove(); openList = null; } };
  document.addEventListener('pointerdown', (e) => { if (openList && !openList.contains(e.target) && !e.target.closest('.focus-more')) closeList(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeList(); });

  UI.focusSidebar = (s) => {
    record(s);
    const { top, more } = slots();
    if (!top) return;
    const f = UI.webDev ? null : focus.get(s);
    // The iPhone linked over Bluetooth with its app near too is one phone: one tile (Connect full is on Connection).
    const twin = UI.api.ancsDo && UI.iphone && UI.iphone.near(s);
    twinId = twin ? twin.id : '';
    const all = tiles().filter((b) => { b.hidden = !!twinId && b.dataset.id === twinId; return !b.hidden; });
    if (!f || f.state === 'connected') for (const x of document.querySelectorAll('#phones .focus-x, #pcs .focus-x')) x.remove();
    // No device to be about: one nearby keeps its tile (the one being connected, else the first), the rest fold as below.
    if (!f && !all.length) { ancsTile(s, f); top.replaceChildren(); more.replaceChildren(); more.hidden = true; topKey = moreKey = ''; return; }
    const state = f ? f.state : '';
    const mine = !f ? all.find((b) => b.querySelector('.spin')) || (UI.api.ancsDo && s.ancs && s.ancs.running ? undefined : all[0]) // the linked iPhone has the tile
      : all.find((b) => (state === 'connected' ? b.classList.contains('connected') : nameOf(b) === f.name));
    const others = all.filter((b) => b !== mine && !b.classList.contains('connected') && b.dataset.near === undefined);
    if (state === 'away' && mine) mine.hidden = true; // the tile above is the same device
    for (const b of others) b.hidden = true;
    // Away: a tile of its own, in the shell's style, with the time it was last seen and its ×.
    if (state === 'away') {
      const ancs = !!(s.ancs && s.ancs.running && f.kind === 'ios' && UI.api.ancsDo);
      const k = JSON.stringify([f.id, f.name, f.kind, ancs ? s.ancs.level : ago(f.at), ancs]);
      if (k !== topKey) {
        topKey = k;
        const x = ancs ? el('span', { class: 'dot good' }) : letGoX(s);
        // A computer as the computer tiles are (its system's mark), a phone or TV as the phone tiles.
        const wall = f.kind === 'computer' ? el('span', { class: 'pc-wall' }, [UI.osIcon(f.os || 'mac')]) : el('span', { class: 'phone-wall' }, [UI.icon('phone')]);
        const b = el('button', { class: 'phone-tile' + (ancs ? ' connected ancs-tile' : ' away') + (f.kind === 'computer' ? ' pc-tile' : ''), title: f.name }, [
          wall,
          el('span', { class: 'phone-text' }, [el('span', { class: 'phone-name', text: f.name, attrs: { 'data-literal': '' } }), el('span', { class: 'phone-sub', text: ancs ? t('ANCS mode') + (s.ancs.level != null ? `, ${s.ancs.level}%` : '') : t('Away, {when}', { when: ago(f.at) }) })]),
          x,
        ]);
        b.onclick = () => UI.go('home');
        top.replaceChildren(b);
      }
      if (top.firstChild) top.firstChild.classList.toggle('active', !!(UI.ancsMode && UI.ancsMode(s)));
    } else { top.replaceChildren(); topKey = ''; }
    // Nearby again but not connected: its own tile (the shell's) gets the same ×.
    if (state === 'nearby' && mine && !mine.querySelector('.focus-x')) mine.append(letGoX(s));
    // The others nearby: one line.
    ancsTile(s, f);
    if (s.ancs && s.ancs.running && UI.ancsMode) for (let i = others.length - 1; i >= 0; i--) if (nameOf(others[i]) === s.ancs.name) others.splice(i, 1); // it has its own tile
    const names = others.map(nameOf);
    const mk = JSON.stringify(names);
    more.hidden = !others.length;
    if (mk === moreKey) return;
    moreKey = mk;
    closeList();
    if (!others.length) { more.replaceChildren(); return; }
    if (others.length === 1) {
      const go = el('button', { class: 'focus-go main', text: t('Connect') });
      go.onclick = () => others[0].click();
      more.replaceChildren(el('span', { class: 'focus-more-t', text: t('{name} nearby', { name: names[0] }) }), go);
      return;
    }
    const open = el('button', { class: 'focus-go', text: t('Show') });
    open.onclick = () => {
      if (openList) { closeList(); return; }
      openList = el('div', { class: 'focus-list', attrs: { role: 'menu' } }, tiles().filter((b) => b.hidden && !(twinId && b.dataset.id === twinId)).map((b) => {
        const row = el('button', { class: 'focus-row', attrs: { role: 'menuitem' } }, [el('span', { text: nameOf(b) }), el('span', { class: 'focus-row-go', text: t('Connect') })]);
        row.onclick = () => { closeList(); b.click(); };
        return row;
      }));
      more.after(openList);
    };
    more.replaceChildren(el('span', { class: 'focus-more-t', text: t('{n} nearby', { n: others.length }) }), open);
  };
})();
