// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files carried over the edge, not flicked: the edge lights up where they cross, and where they come in the file shows right
// there for a moment. Only moved and faded, by the browser itself: no script runs while it plays.
'use strict';

const glow = document.getElementById('glow'), file = document.getElementById('file');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEEP = 46; // the file's middle, from the edge
let playing = [];

function dress(f) {
  const i = file.querySelector('i');
  i.className = f.dir ? 'dir' : '';
  i.style.backgroundImage = f.thumb && !f.dir ? `url("${f.thumb}")` : '';
  i.textContent = f.thumb || f.dir ? '' : ((/\.([a-z0-9]{1,5})$/i.exec(f.name) || [])[1] || '').toUpperCase();
}

function play(m) {
  for (const a of playing) a.cancel();
  // Round at the middle of the light, flat along the edge.
  const flat = m.dx ? 'scale(.62, 1)' : 'scale(1, .62)', small = m.dx ? 'scale(.3, .55)' : 'scale(.55, .3)';
  Object.assign(glow.style, { left: m.x + 'px', top: m.y + 'px' });
  const ms = m.leaving ? 420 : 900;
  playing = [glow.animate([{ opacity: 0, transform: still ? flat : small }, { opacity: 0.9, transform: flat, offset: 0.3 }, { opacity: 0, transform: flat }], { duration: m.leaving ? ms : 620, easing: 'ease-out' })];
  if (!m.leaving) {
    const keep = (v, max) => Math.min(Math.max(v, 50), Math.max(50, max - 50));
    file.innerHTML = '<i></i>';
    dress(m.files[0] || { name: '' });
    if (m.count > 1) file.append(Object.assign(document.createElement('b'), { textContent: m.count > 99 ? '99+' : m.count }));
    Object.assign(file.style, { left: (m.dx ? m.x + m.dx * DEEP : keep(m.x, m.width)) + 'px', top: (m.dy ? m.y + m.dy * DEEP : keep(m.y, m.height)) + 'px' });
    const from = still ? 'none' : `translate(${-m.dx * 40}px, ${-m.dy * 40}px) scale(.8)`;
    playing.push(file.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none', offset: 0.2, easing: 'linear' }, { opacity: 1, transform: 'none', offset: 0.72 }, { opacity: 0, transform: 'none' }], { duration: ms, easing: 'ease-out' }));
  }
  playing.at(-1).onfinish = () => { playing = []; TwinDesk.close(); };
}

TwinDesk.onMessage((m) => {
  if (!m) return;
  if (m.do === 'go') play(m);
  else if (m.do === 'pics' && playing.length > 1 && m.files[0]) dress(m.files[0]);
  else if (m.do === 'off') { for (const a of playing) a.cancel(); playing = []; TwinDesk.close(); }
});
