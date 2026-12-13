// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Send window's menu (shared/sendwin.html): the items from the query ({label, enabled?, type?, pick?}, words already
// translated by the main process), arrow keys between them, Enter or a click picks, Esc closes. It answers through
// its address (#pick-N, #close), which shared/sendwin.js hears: the page needs nothing else from the app.
'use strict';

(function () {
  const q = new URLSearchParams(location.search);
  let list = [];
  try { list = JSON.parse(q.get('items') || '[]'); } catch (_) { list = []; }
  if (q.get('dir') === 'rtl') document.documentElement.dir = 'rtl';
  const menu = document.getElementById('menu');
  const say = (h) => { location.hash = h; };
  for (const x of list) {
    if (x.type === 'separator') { menu.append(Object.assign(document.createElement('div'), { className: 'sep', role: 'separator' })); continue; }
    if (x.head) { // the heading: what's sent, or why nothing can be
      const h = Object.assign(document.createElement('div'), { className: 'head', textContent: x.label });
      h.id = 'head';
      menu.setAttribute('aria-labelledby', 'head');
      menu.append(h);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = x.label;
    b.disabled = x.enabled === false;
    if (b.disabled) b.setAttribute('aria-disabled', 'true');
    b.onclick = () => say('pick-' + x.pick);
    menu.append(b);
  }
  const items = () => [...menu.querySelectorAll('button:not(:disabled)')];
  document.addEventListener('keydown', (e) => {
    const all = items();
    const at = all.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); say('close'); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!all.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      all[(at + step + all.length) % all.length].focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      if (all.length) all[e.key === 'Home' ? 0 : all.length - 1].focus();
    }
  });
  const first = items()[0];
  if (first) first.focus();
  else { menu.tabIndex = -1; menu.focus(); } // nothing to pick: Esc still closes it
})();
