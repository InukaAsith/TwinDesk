// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The device the window is about (Mac, Windows, Linux; one-to-one and Multi-device). Three states:
//   connected  a device is in session: its tile at the top of the sidebar, its pages;
//   away       nothing is, but one was: the last one stays at the top (Away, last seen…), its pages stay,
//              those that need it there hidden (UI.AWAY_HIDE); its × lets it go until it connects again;
//   none       never paired, or let go: Home, Connection, Explore and what works alone (shared/ui-kinds.js).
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
    const all = tiles();
    for (const b of all) b.hidden = false;
    if (!f || f.state === 'connected') for (const x of document.querySelectorAll('#phones .focus-x, #pcs .focus-x')) x.remove();
    // No device to be about: one nearby keeps its tile (the one being connected, else the first), the rest fold as below.
    if (!f && !all.length) { top.replaceChildren(); more.replaceChildren(); more.hidden = true; topKey = moreKey = ''; return; }
    const state = f ? f.state : '';
    const mine = !f ? all.find((b) => b.querySelector('.spin')) || all[0]
      : all.find((b) => (state === 'connected' ? b.classList.contains('connected') : nameOf(b) === f.name));
    const others = all.filter((b) => b !== mine && !b.classList.contains('connected') && b.dataset.near === undefined);
    if (state === 'away' && mine) mine.hidden = true; // the tile above is the same device
    for (const b of others) b.hidden = true;
    // Away: a tile of its own, in the shell's style, with the time it was last seen and its ×.
    if (state === 'away') {
      const k = JSON.stringify([f.id, f.name, f.kind, ago(f.at)]);
      if (k !== topKey) {
        topKey = k;
        const x = letGoX(s);
        // A computer as the computer tiles are (its system's mark), a phone or TV as the phone tiles.
        const wall = f.kind === 'computer' ? el('span', { class: 'pc-wall' }, [UI.osIcon(f.os || 'mac')]) : el('span', { class: 'phone-wall' }, [UI.icon('phone')]);
        const b = el('button', { class: 'phone-tile away' + (f.kind === 'computer' ? ' pc-tile' : ''), title: f.name }, [
          wall,
          el('span', { class: 'phone-text' }, [el('span', { class: 'phone-name', text: f.name, attrs: { 'data-literal': '' } }), el('span', { class: 'phone-sub', text: t('Away, {when}', { when: ago(f.at) }) })]),
          x,
        ]);
        b.onclick = () => UI.go('home');
        top.replaceChildren(b);
      }
    } else { top.replaceChildren(); topKey = ''; }
    // Nearby again but not connected: its own tile (the shell's) gets the same ×.
    if (state === 'nearby' && mine && !mine.querySelector('.focus-x')) mine.append(letGoX(s));
    // The others nearby: one line.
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
      openList = el('div', { class: 'focus-list', attrs: { role: 'menu' } }, tiles().filter((b) => b.hidden).map((b) => {
        const row = el('button', { class: 'focus-row', attrs: { role: 'menuitem' } }, [el('span', { text: nameOf(b) }), el('span', { class: 'focus-row-go', text: t('Connect') })]);
        row.onclick = () => { closeList(); b.click(); };
        return row;
      }));
      more.after(openList);
    };
    more.replaceChildren(el('span', { class: 'focus-more-t', text: t('{n} nearby', { n: others.length }) }), open);
  };
})();
