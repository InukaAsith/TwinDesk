// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The intro on a first start (shared/ui/ui-welcome.js), in the main window: TwinDesk's icon, then a phone,
// a laptop, a PC, a tablet and a TV around it, linked to it one by one, and "All your devices. TwinDesk"
// with Get started, Show me around and Skip. About 3 seconds.
// Light on purpose: one small SVG (flat shapes, no filters, no blur, no 3D) and the icon; only opacity,
// transform and a few lines' dash offset move, and it is removed when it ends.
//   TwinIntro.play(root, { icon: 'assets/sidebar-icon@4x.png', onDone(choice) {} })  choice: 'start' | 'tour' | 'skip'
'use strict';

(function () {
  const t = (s) => (window.I18n ? I18n.t(s) : s);
  const NS = 'http://www.w3.org/2000/svg';


  // The devices, flat, in a 760 × 400 scene; each screen in the manner of its system (no logos).
  const C = ['#ffd166', '#06d6a0', '#4cc9f0', '#f472b6', '#a78bfa', '#fb923c'];
  const DEV = {
    tv: `<g transform="translate(250 0)"><rect width="260" height="148" rx="5" fill="#111318"/><rect x="5" y="5" width="250" height="138" rx="3" fill="#151b2e"/>
      <rect x="18" y="20" width="224" height="66" rx="6" fill="#6d3fd1"/><rect x="30" y="56" width="80" height="9" rx="2" fill="#fff"/>
      ${[0, 1, 2, 3, 4].map((i) => `<rect x="${18 + i * 46}" y="96" width="40" height="32" rx="4" fill="${C[i]}"/>`).join('')}
      <rect x="120" y="148" width="20" height="12" fill="#2b2e35"/><rect x="85" y="158" width="90" height="7" rx="3.5" fill="#2b2e35"/></g>`,
    monitor: `<g transform="translate(0 140)"><rect width="210" height="134" rx="6" fill="#1c1f27"/><rect x="6" y="6" width="198" height="122" rx="3" fill="#1e5fd0"/>
      <rect x="36" y="22" width="110" height="74" rx="4" fill="#f2f3f7"/><path d="M126 29h6M137 26h5v5h-5zM147 26l5 5m0-5l-5 5" stroke="#555" stroke-width="1.2" fill="none"/>
      <rect x="6" y="117" width="198" height="11" fill="#14203c"/>${[0, 1, 2, 3].map((i) => `<rect x="${88 + i * 9}" y="119" width="6" height="7" rx="1.5" fill="#ffffffaa"/>`).join('')}
      <rect x="95" y="134" width="20" height="26" fill="#2b2e35"/><rect x="66" y="158" width="78" height="8" rx="4" fill="#2b2e35"/></g>`,
    laptop: `<g transform="translate(548 178)"><rect width="180" height="114" rx="8" fill="#1c1f27"/><rect x="6" y="6" width="168" height="102" rx="4" fill="#4a5bd6"/>
      <rect x="6" y="6" width="168" height="7" fill="#ffffff40"/><rect x="40" y="24" width="96" height="62" rx="5" fill="#f2f3f7"/>
      <circle cx="47" cy="30" r="2" fill="#ff5f57"/><circle cx="53" cy="30" r="2" fill="#febc2e"/><circle cx="59" cy="30" r="2" fill="#28c840"/>
      <rect x="52" y="94" width="76" height="9" rx="4" fill="#ffffff55"/><path d="M-14 114h208l-12 12H-2z" fill="#b8bcc6"/></g>`,
    tablet: `<g transform="translate(196 246)"><rect width="104" height="136" rx="11" fill="#1c1f27"/><rect x="6" y="6" width="92" height="124" rx="7" fill="#7a49b8"/>
      ${Array.from({ length: 12 }, (_, i) => `<rect x="${16 + (i % 4) * 19}" y="${18 + Math.floor(i / 4) * 22}" width="12" height="12" rx="3" fill="${C[i % 6]}"/>`).join('')}
      <rect x="18" y="108" width="68" height="14" rx="5" fill="#ffffff44"/></g>`,
    phone: `<g transform="translate(345 246)"><rect width="70" height="140" rx="13" fill="#1c1f27"/><rect x="4" y="4" width="62" height="132" rx="10" fill="#2f4866"/>
      <text x="35" y="34" text-anchor="middle" font-size="15" font-weight="300" fill="#fff" font-family="system-ui,sans-serif">12:30</text>
      ${[0, 1, 2, 3].map((i) => `<circle cx="${15 + i * 13.5}" cy="90" r="4.5" fill="${C[i]}"/>`).join('')}
      <rect x="12" y="118" width="46" height="6" rx="3" fill="#ffffffcc"/></g>`,
  };
  // Each device's line, from the icon at the centre of the scene (380, 200); in the order they come.
  const ORDER = [['phone', 380, 250], ['laptop', 600, 232], ['monitor', 160, 202], ['tablet', 260, 266], ['tv', 380, 136]];

  function iconEl(src) {
    if (src) { const i = document.createElement('img'); i.src = src; i.alt = ''; i.draggable = false; return i; }
    const s = document.createElementNS(NS, 'svg'); // no icon given: a plain mark
    s.setAttribute('viewBox', '0 0 100 100');
    s.innerHTML = '<rect width="100" height="100" rx="22" fill="#15171c"/><rect x="18" y="24" width="40" height="32" rx="5" fill="#9a9da6"/><rect x="42" y="42" width="40" height="32" rx="5" fill="#5b5f69"/>';
    return s;
  }

  function play(root = document.body, { onDone = () => {}, icon = '', reduce = matchMedia('(prefers-reduced-motion: reduce)').matches } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'ti';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', 'TwinDesk');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ti-scene');
    svg.setAttribute('viewBox', '0 0 760 400');
    svg.setAttribute('aria-hidden', 'true');
    // Back to front: the TV and the lines first, the phone last.
    const paint = ['tv', 'monitor', 'laptop', 'tablet', 'phone'];
    svg.innerHTML = ORDER.map(([k, x, y]) => `<path class="ti-link" data-k="${k}" d="M380 200L${x} ${y}"/>`).join('') + paint.map((k) => `<g class="ti-dev" data-k="${k}">${DEV[k]}</g>`).join('');
    const ic = document.createElement('div');
    ic.className = 'ti-icon';
    ic.append(iconEl(icon));
    const title = document.createElement('div');
    title.className = 'ti-title';
    const pre = document.createElement('p'); pre.textContent = t('All your devices.');
    const h1 = document.createElement('h1'); h1.textContent = 'TwinDesk';
    const btns = document.createElement('div'); btns.className = 'ti-btns';
    const mk = (label, choice, cls) => { const b = document.createElement('button'); b.textContent = t(label); if (cls) b.className = cls; b.onclick = () => end(choice); return b; };
    const start = mk('Get started', 'start', 'pri');
    btns.append(start, mk('Show me around', 'tour'), mk('Skip', 'skip'));
    title.append(pre, h1, btns);
    const skip = document.createElement('button'); skip.className = 'ti-skip'; skip.textContent = t('Skip intro');
    wrap.append(svg, ic, title, skip);
    root.append(wrap);

    const anims = [];
    const A = (node, frames, o) => { const a = node.animate(frames, { fill: 'both', easing: 'cubic-bezier(.2,.8,.2,1)', ...o }); anims.push(a); return a; };
    // The icon in the middle of the window, then to the centre of the scene, smaller (the lines start there).
    const r = svg.getBoundingClientRect();
    const dy = r.top + r.height / 2 - innerHeight / 2;
    A(ic, [{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'scale(1)', offset: .55 }, { opacity: 1, transform: `translateY(${dy}px) scale(.6)` }], { duration: 1150 });
    ORDER.forEach(([k], i) => {
      const at = 900 + i * 280;
      const l = svg.querySelector(`.ti-link[data-k="${k}"]`);
      const n = l.getTotalLength();
      l.style.strokeDasharray = String(n);
      A(l, [{ strokeDashoffset: n }, { strokeDashoffset: 0 }], { delay: at, duration: 380 });
      A(svg.querySelector(`.ti-dev[data-k="${k}"]`), [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { delay: at + 160, duration: 380 });
    });
    A(title, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { delay: 2400, duration: 450 });
    A(skip, [{ opacity: 1 }, { opacity: 0, visibility: 'hidden' }], { delay: 2400, duration: 250 });
    const focus = setTimeout(() => start.focus(), 2500);

    function finishNow() { for (const a of anims) { try { a.finish(); } catch (_) { /* gone */ } } start.focus(); }
    if (reduce) finishNow();
    skip.onclick = finishNow;
    let ended = false;
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); if (anims.some((a) => a.playState === 'running')) finishNow(); else end('skip'); } };
    document.addEventListener('keydown', key);
    function end(choice) {
      if (ended) return;
      ended = true;
      clearTimeout(focus);
      document.removeEventListener('keydown', key);
      for (const a of anims) a.cancel();
      wrap.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' }).onfinish = () => wrap.remove();
      onDone(choice);
    }
    return { el: wrap, end, skipToEnd: finishNow };
  }

  window.TwinIntro = { play };
})();
