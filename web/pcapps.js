// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's Apps: the computer's apps, each in a window of its own here (shared/web/appsbus.js), as the
// Android app has them (PcApps.kt, AppWindowActivity.kt). Loaded by web/app.js when the page is first opened.
//   A window is the phone app's screen viewer in a frame (/td/viewer.html?wid=…), its pop-ups smaller ones over it.
//   The computer sends pictures only while a window is open here, or one is opening.
'use strict';

(window.TDParts = window.TDParts || {}).apps = (kit) => {
  const { el, btn, row, card, toast, haptic, send, pcName, online, tr, icon } = kit;
  const OPENING_MS = 30000;
  let apps = null, why = '', asked = false, q = '';
  let windows = []; // papp.windows
  let accepting = false;
  let view = null; // the window shown: {wid, el, title, frames: wid → iframe, wins: wid → the viewer's window, seen}
  const opening = new Map(); // app id → when it was asked for
  const sessions = new Map(); // rtc2 session → wid
  const pending = new Map(); // wid → what came before its viewer was ready
  let list = null, grid = null, find = null;

  const appOf = (w) => (apps || []).find((a) => a.id === w.id);
  const nameOf = (w) => (appOf(w) || {}).name || w.title || '';
  const pic = (a, size) => (a && a.icon ? el('img', { src: a.icon.startsWith('data:') ? a.icon : `data:image/png;base64,${a.icon}`, alt: '', style: `width:${size}px;height:${size}px` }) : kit.tile('apps', kit.color('apps'), size));

  function build(host) {
    host.querySelector('.desc').textContent = tr('Open {name}’s apps here, each in a window of its own.', { name: pcName() });
    host.querySelector('.desc').hidden = false;
    list = el('div');
    grid = el('div', { class: 'pa-grid' });
    find = el('input', { type: 'search', class: 'field', placeholder: tr('Search'), 'aria-label': tr('Search') });
    find.value = q;
    find.oninput = () => { q = find.value; paint(); };
    host.append(list, el('div', { class: 'pa-bar' }, [find, btn(tr('Refresh'), () => ask(), 'small')]), grid);
    paint();
    return () => { if (online() && !asked) ask(); paint(); };
  }
  function ask() { if (!kit.needOnline()) return; asked = true; apps = null; why = ''; send({ t: 'papps.list' }); paint(); }

  function paint() {
    if (!grid || !grid.isConnected) return;
    const mine = windows.filter((w) => !w.popup);
    list.replaceChildren(...(mine.length ? [card(tr('Open windows'), mine.map((w) => {
      const r = row(nameOf(w), w.title && w.title !== nameOf(w) ? w.title : '', [btn(tr('Close'), (e) => { e.stopPropagation(); send({ t: 'papp.close', wid: w.wid }); }, 'small')], () => open(w));
      r.classList.add('more-row');
      r.prepend(el('span', { class: 'pa-i' }, [pic(appOf(w), 30)]));
      return r;
    }))] : []));
    const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const hits = (apps || []).filter((a) => plain(a.name).includes(plain(q.trim())));
    find.parentNode.hidden = !(apps && apps.length);
    grid.replaceChildren(...(!online() ? [el('div', { class: 'card empty', text: tr('Not connected to {name}', { name: pcName() }) })]
      : why ? [el('div', { class: 'card empty' }, [el('div', { text: why }), btn(tr('Refresh'), () => ask(), 'small')])]
        : !apps ? [el('div', { class: 'card empty', text: tr('Loading…') })]
          : hits.length ? hits.map((a) => el('button', { type: 'button', class: `pa-app${opening.has(a.id) ? ' wait' : ''}`, title: a.name, onclick: () => launch(a.id) }, [pic(a, 48), el('span', { text: a.name })]))
            : [el('div', { class: 'card empty', text: tr('No app matches.') })]));
  }

  function launch(id) {
    if (!kit.needOnline()) return;
    haptic();
    opening.set(id, Date.now());
    setTimeout(() => { policy(); paint(); }, OPENING_MS + 100);
    policy();
    const w = windows.find((x) => x.id === id && !x.popup);
    if (w) open(w); // it's here already: to the front there too
    send({ t: 'papp.launch', id });
    paint();
  }

  // Pictures only while there's a window to show them in.
  function policy(again) {
    for (const [id, at] of opening) if (Date.now() - at > OPENING_MS) opening.delete(id);
    const want = !!view || opening.size > 0;
    if (again && accepting) { send({ t: 'papp.policy', accept: false }); accepting = false; }
    if (want === accepting || !online()) return;
    accepting = want;
    send({ t: 'papp.policy', accept: want });
  }

  // ---- a window ----
  function open(w) {
    if (view && view.wid === w.wid) return;
    shut();
    kit.freeScreen(); // the screen viewer, if it's open
    const title = el('span', { class: 'pa-t' });
    const b = (ico, label, fn, cls = '') => el('button', { type: 'button', class: cls, title: label, 'aria-label': label, onclick: fn }, [icon(ico)]);
    const bar = el('div', { class: 'vbar pa-vbar' }, [
      b('back', tr('Back'), () => shut()), title,
      b('keyboard', tr('Keyboard'), () => { const v = view && view.wins.get(view.wid); if (v) { v.focus(); v.tdRecv({ t: 'keyboard', on: true }); } }),
      b('fit', tr('Fit'), () => fit()),
      document.fullscreenEnabled ? b('full', tr('Full screen'), () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})) : null,
      b('close', tr('Close'), () => { const id = view && view.wid; shut(); if (id != null) send({ t: 'papp.close', wid: id }); }, 'stop'),
    ].filter(Boolean));
    const body = el('div', { class: 'pa-body' });
    view = { wid: w.wid, title, body, frames: new Map(), wins: new Map(), el: el('div', { class: 'overlay pa-view' }, [bar, body]), seen: false };
    frame(w.wid);
    document.body.append(view.el);
    view.size = new ResizeObserver(place);
    view.size.observe(body);
    keepAwake();
    send({ t: 'papp.focus', wid: w.wid });
    policy(true); // from the start: what was offered before this window was open here may be gone
    shown();
  }
  async function keepAwake() { const v = view; try { const l = navigator.wakeLock ? await navigator.wakeLock.request('screen') : null; if (view === v && v) v.lock = l; else if (l) l.release(); } catch (_) { /* not here */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && view) keepAwake(); });

  // Out of sight here; it stays open on the computer.
  function shut() {
    if (!view) return;
    const v = view;
    view = null;
    v.size.disconnect();
    if (v.lock) v.lock.release().catch(() => {});
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    v.el.remove();
    pending.clear();
    policy();
    paint();
  }
  function frame(wid) {
    if (view.frames.has(wid)) return;
    const f = el('iframe', { src: `/td/viewer.html?wid=${encodeURIComponent(wid)}`, allow: 'fullscreen' });
    if (wid !== view.wid) { f.className = 'pop'; f.style.visibility = 'hidden'; }
    view.frames.set(wid, f);
    view.body.append(f);
  }
  const to = (wid, m) => { const w = view && view.wins.get(wid); if (w) w.tdRecv(m); else { const l = m.t === 'rtc.offer' ? [] : pending.get(wid) || []; if (l.length < 64) l.push(m); pending.set(wid, l); } };

  // A viewer (web/td-bridge.js, by its window's wid).
  const host = {
    ready(wid, win) {
      if (!view || !view.frames.has(wid)) return;
      view.wins.set(wid, win);
      win.tdRecv({ t: 'opts', inputOn: true, name: pcName(), touch: 'direct', tap: true, sound: false, pen: kit.prefs.pen, touchpadZoom: false });
      for (const m of (pending.get(wid) || [])) win.tdRecv(m);
      pending.delete(wid);
      if (wid === view.wid) view.frames.get(wid).focus();
    },
    send(wid, m) {
      if (m.t === 'rtc.answer' || m.t === 'rtc.ice') send({ ...m, t: m.t.replace('rtc', 'rtc2'), win: 'view' });
      else if (m.t.startsWith('in.') && m.t !== 'in.tc') send({ ...m, wid });
    },
  };

  // The computer's window sized to this one: its text about as big as it is there.
  function fit() {
    const w = view && windows.find((x) => x.wid === view.wid);
    if (!w) return;
    const k = 1.3 * (w.scale || 1);
    let pw = view.body.clientWidth * k, ph = view.body.clientHeight * k;
    if (w.maxW > 0 && pw > w.maxW) { ph *= w.maxW / pw; pw = w.maxW; }
    if (w.maxH > 0 && ph > w.maxH) { pw *= w.maxH / ph; ph = w.maxH; }
    if (pw >= 50 && ph >= 50) send({ t: 'papp.size', wid: view.wid, w: Math.round(pw), h: Math.round(ph) });
  }

  function shown() {
    if (!view) return;
    const me = windows.find((w) => w.wid === view.wid);
    if (!me) { if (view.seen) shut(); return; }
    view.seen = true;
    view.title.textContent = nameOf(me);
    const pops = windows.filter((w) => w.popup && w.owner === view.wid).map((w) => w.wid);
    for (const [wid, f] of view.frames) if (wid !== view.wid && !pops.includes(wid)) { f.remove(); view.frames.delete(wid); view.wins.delete(wid); }
    for (const wid of pops) frame(wid);
    place();
  }
  // Pop-ups where the computer has them over their window, whose picture is fitted in the page.
  function place() {
    const me = view && windows.find((w) => w.wid === view.wid);
    if (!me || !me.w || !me.h) return;
    const W = view.body.clientWidth, H = view.body.clientHeight, s = Math.min(W / me.w, H / me.h);
    for (const [wid, f] of view.frames) {
      const w = wid !== view.wid && windows.find((x) => x.wid === wid);
      if (!w) continue;
      f.style.cssText = `left:${(W - me.w * s) / 2 + (w.x || 0) * s}px;top:${(H - me.h * s) / 2 + (w.y || 0) * s}px;width:${Math.max(1, w.w * s)}px;height:${Math.max(1, w.h * s)}px`;
    }
  }

  function on(m) {
    switch (m.t) {
      case 'closed': shut(); windows = []; sessions.clear(); pending.clear(); opening.clear(); accepting = false; asked = false; paint(); return;
      case 'papps.result':
        apps = (m.apps || []).filter((a) => a && a.id).map((a) => ({ ...a, name: String(a.name || a.id) })).sort((a, b) => a.name.localeCompare(b.name));
        why = apps.length ? '' : m.why === 'off' ? tr('Opening apps is turned off for this device on {name}.', { name: pcName() }) : tr('{name} doesn’t share its apps. In TwinDesk on {name}, turn on Apps › Share apps.', { name: pcName() });
        return paint();
      case 'papp.launched':
        if (!m.ok) { opening.delete(m.id); policy(); toast(m.why || tr('Couldn’t open {app}.', { app: ((apps || []).find((a) => a.id === m.id) || {}).name || '' })); paint(); }
        return;
      case 'papp.windows': {
        const before = new Set(windows.map((w) => w.wid));
        windows = (m.windows || []).filter((w) => w && w.wid != null);
        if (m.taken) { shut(); accepting = false; asked = false; toast(tr('Another device uses {name}’s apps now.', { name: pcName() })); }
        // A new window of an app opened from here opens here (its first one, a second document).
        for (const w of windows) if (!w.popup && !before.has(w.wid) && opening.has(w.id)) { opening.delete(w.id); open(w); }
        for (const k of [...pending.keys()]) if (!windows.some((w) => w.wid === k)) pending.delete(k);
        shown();
        policy();
        return paint();
      }
      case 'rtc2.offer': case 'rtc2.ice': case 'rtc2.stop': {
        if (m.win !== 'send' && !(m.t === 'rtc2.offer' && m.kind === 'window')) return;
        if (m.t === 'rtc2.offer' && m.wid != null) sessions.set(m.session, m.wid);
        const wid = sessions.get(m.session);
        if (wid == null) return;
        const { win, kind, ...rest } = m;
        if (m.t === 'rtc2.stop') sessions.delete(m.session);
        to(wid, m.t === 'rtc2.stop' ? { t: 'stream.stop', session: m.session } : { ...rest, t: m.t.replace('rtc2', 'rtc') });
        return;
      }
      default:
    }
  }
  return { build, on, host };
};
