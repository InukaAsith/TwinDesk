// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The device bar (docs/plugins-proposal.md, devices and plugins, step 2): every device at the top of the page, the one
// being managed always in sight, and the sidebar left to the features. Every window (Mac, Windows, Linux; one-to-one
// and Multi-device) loads it. It doesn't draw devices itself: each window's own lists (#phones, #pcs, #webdevs: their
// tiles, wallpapers, ping, via, Forget and what a click does) move into the bar, which lays them out as chips.
//   - "This computer" first: General (this computer's own settings); lit while a page about no other device is open.
//   - Many devices: the strip scrolls sideways (the wheel scrolls it too), with ‹ › while there's more to see, and the
//     selected device is scrolled into sight when it changes.
//   - Ctrl+1 (⌘1 on the Mac): This computer; Ctrl+2…9: the devices in their order.
// Labels and roles are fixed (role toolbar, each chip a button with its device's name), so an agent driving the
// window through Computer use finds the same bar a person sees.
'use strict';

(function () {
  const t = (text, vars) => (window.I18n ? window.I18n.t(text, vars) : String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)));
  const LISTS = ['phones', 'pcs', 'webdevs'];
  // Pages about no other device: This computer is lit while one of them is open.
  const SELF_PAGES = ['general', 'about', 'connection', 'setup', 'debug', 'plugins', 'activity'];
  const mk = (tag, cls, attrs = {}) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };

  let bar = null;
  let strip = null;
  let self = null;
  let prev = null;
  let next = null;
  let lastSel = null; // the selected chip last scrolled into sight

  const chips = () => (strip ? [...strip.querySelectorAll('button.phone-tile')] : []);

  // The page open now (the sidebar's lit tab), by its id.
  function openPage() {
    const a = document.querySelector('#nav .nav-item.active, #nav [aria-selected="true"]');
    const c = a && a.getAttribute('aria-controls');
    return c ? c.replace(/^page-/, '') : '';
  }

  function selfName() {
    const s = window.UI && UI.state;
    return (s && (s.macName || s.pcName || s.name || (s.device && s.device.name))) || '';
  }

  // While the strip overflows both arrows keep their place (only shown or not), so nothing shifts as it scrolls;
  // with everything in sight they go.
  function arrows() {
    if (!strip) return;
    const more = strip.scrollWidth - strip.clientWidth > 2;
    prev.hidden = next.hidden = !more;
    const atStart = strip.scrollLeft <= 1;
    const atEnd = strip.scrollLeft >= strip.scrollWidth - strip.clientWidth - 1;
    prev.classList.toggle('off', atStart);
    next.classList.toggle('off', atEnd);
    prev.disabled = atStart;
    next.disabled = atEnd;
  }

  function refresh() {
    if (!bar) return;
    const name = selfName();
    const sub = self.querySelector('.phone-sub');
    if (sub.textContent !== name) sub.textContent = name;
    const page = openPage();
    // A plugin's own page counts as this computer's unless a device's chip is lit for it.
    const mine = SELF_PAGES.includes(page) || (/^plugin-/.test(page) && !chips().some((c) => c.classList.contains('active')));
    self.classList.toggle('active', mine);
    self.setAttribute('aria-pressed', mine ? 'true' : 'false');
    // The selected device in sight when it changes (Multi-device: data-selected; one-to-one: the connected one).
    const sel = chips().find((c) => c.dataset.selected === '1') || chips().find((c) => c.classList.contains('active'));
    for (const c of chips()) { // the device being managed, said to a screen reader as it's ringed on screen
      const cur = c === sel ? 'true' : null;
      if (c.getAttribute('aria-current') !== cur) { if (cur) c.setAttribute('aria-current', cur); else c.removeAttribute('aria-current'); }
    }
    if (sel && sel !== lastSel) { // only the strip scrolls, never the page under it
      const r = strip.getBoundingClientRect();
      const b = sel.getBoundingClientRect();
      if (b.left < r.left + 12) strip.scrollLeft -= r.left + 12 - b.left;
      else if (b.right > r.right - 12) strip.scrollLeft += b.right - (r.right - 12);
    }
    lastSel = sel || null;
    arrows();
  }

  function mount() {
    const content = document.getElementById('content');
    if (!content || document.getElementById('devbar')) return;
    bar = mk('div', '', { id: 'devbar', role: 'toolbar', 'aria-label': t('Devices') });
    self = mk('button', 'phone-tile devbar-self', { type: 'button', title: t('This computer'), 'aria-pressed': 'false' });
    const wall = mk('span', 'phone-wall computer-wall');
    if (window.UI && UI.icon) wall.append(UI.icon('display'));
    const text = mk('span', 'phone-text');
    const nm = mk('span', 'phone-name');
    nm.textContent = t('This computer');
    text.append(nm, mk('span', 'phone-sub'));
    self.append(wall, text);
    self.onclick = () => { if (window.UI && UI.go) UI.go('general'); };
    prev = mk('button', 'devbar-arrow prev', { type: 'button', 'aria-label': t('Scroll left'), title: t('Scroll left') });
    prev.textContent = '‹';
    next = mk('button', 'devbar-arrow next', { type: 'button', 'aria-label': t('Scroll right'), title: t('Scroll right') });
    next.textContent = '›';
    strip = mk('div', 'devbar-strip');
    for (const id of LISTS) { const l = document.getElementById(id); if (l) strip.append(l); }
    bar.append(self, prev, strip, next);
    content.prepend(bar);
    document.body.classList.add('has-devbar');

    const page = () => Math.max(160, strip.clientWidth * 0.8);
    // Smoothly; a window that isn't drawing (hidden, minimized) never moves it, so it jumps there if it hasn't.
    const go = (by) => {
      const from = strip.scrollLeft;
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      strip.scrollBy({ left: by, behavior: reduce ? 'auto' : 'smooth' });
      setTimeout(() => { if (strip.scrollLeft === from) strip.scrollLeft = from + by; arrows(); }, 450);
    };
    prev.onclick = () => go(-page());
    next.onclick = () => go(page());
    strip.addEventListener('scroll', arrows, { passive: true });
    // A mouse wheel scrolls the strip sideways (a trackpad's own sideways swipe is left alone).
    strip.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || strip.scrollWidth <= strip.clientWidth) return;
      strip.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
    window.addEventListener('resize', arrows);
    // The windows draw their tiles when the state changes, and light a tab when a page opens: follow both.
    new MutationObserver(refresh).observe(strip, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-selected'] });
    const nav = document.getElementById('nav');
    if (nav) new MutationObserver(refresh).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected'] });
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !/^[1-9]$/.test(e.key)) return;
      const all = [self, ...chips()];
      const c = all[Number(e.key) - 1];
      if (!c) return;
      e.preventDefault();
      c.click();
      c.focus();
    });
    refresh();
  }

  // Loaded at the end of the page, before the window's own script: mounted now, so that script finds the bar (and its
  // lists in it); a page that loads it earlier gets it once the page is there.
  if (document.getElementById('content')) mount();
  else document.addEventListener('DOMContentLoaded', mount);
  window.DevBar = { mount, refresh, chips };
})();
