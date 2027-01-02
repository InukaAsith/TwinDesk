// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › Flick (Mac, Windows, Linux; shared/flick.js): files over the screen edge, and the
// animation where they leave and come in. The Flick plugin's own card comes right under it.
//   const f = UI.flickCard(api, dragRow); cards: [..., f.card]; f.update(s.files, s);
'use strict';

{
// The animations as they look, one beside the other (made from the Flick plugin's own; only drawn when they're on the screen).
const SHEET = document.currentScript.src.replace(/[^/]*$/, '../flick-styles.webp');
const photo = (n) => {
  const e = UI.el('span', { class: 'px', attrs: { 'aria-hidden': 'true' } });
  Object.assign(e.style, { backgroundImage: `url("${SHEET}")`, backgroundSize: '1000% 100%', backgroundPosition: `${(n / 9) * 100}% 0` });
  return e;
};

// Where the other devices are, as set on Cursor or Multi-device: a small desk with this computer and the ones beside it.
//   desk(s, t) -> { el (null: nothing is placed yet), text }
const PHONE = new Set(['ios', 'ipados', 'android']);
const OPPOSITE = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
function desk(s, boxes) { // boxes: [{x, y, w, h, name, self, phone, off}]
  const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
  const w = Math.max(...boxes.map((b) => b.x + b.w)) - x0, h = Math.max(...boxes.map((b) => b.y + b.h)) - y0, k = Math.min(300 / w, 130 / h);
  const el = svg('svg', { viewBox: `0 0 ${w * k + 8} ${h * k + 8}`, width: w * k + 8, height: h * k + 8, role: 'img', 'aria-label': boxes.map((b) => b.name).join(', '), 'data-literal': '' });
  boxes.forEach((b) => {
    const g = svg('g', { opacity: b.off ? 0.45 : 1 }), bx = (b.x - x0) * k + 5, by = (b.y - y0) * k + 5, bw = Math.max(6, b.w * k - 2), bh = Math.max(6, b.h * k - 2);
    g.append(svg('rect', { x: bx, y: by, width: bw, height: bh, rx: b.phone ? Math.min(9, bw / 5) : 5, class: b.self ? 'fd-me' : 'fd-dev' }));
    if (b.phone) g.append(svg('rect', { x: bx + bw * 0.36, y: by + 3.5, width: bw * 0.28, height: 2.4, rx: 1.2, class: 'fd-cut' }));
    const label = svg('text', { x: bx + bw / 2, y: by + bh / 2 + 3.5, class: 'fd-name' });
    const most = Math.max(3, Math.floor(bw / 6.2));
    label.textContent = b.name.length > most ? `${b.name.slice(0, most - 1)}…` : b.name;
    g.append(label);
    el.append(g);
  });
  return el;
}
function boxes(s, mesh) {
  if (mesh) {
    const l = s.layout && s.layout.map, me = s.device && s.device.id;
    if (!l || !Array.isArray(l.monitors)) return [];
    const by = new Map((s.peers || []).filter((d) => d && d.id).map((d) => [d.id, d]));
    const out = l.monitors.filter((m) => m.dev === me || by.has(m.dev)).map((m) => {
      const d = by.get(m.dev);
      return { x: m.x, y: m.y, w: m.w, h: m.h, self: !d, name: d ? d.name || '' : (s.device.name || ''), phone: !!d && PHONE.has(d.os), off: !!d && !d.connected };
    });
    return out.some((b) => !b.self) ? out : [];
  }
  // One other device: on the Mac kvm.pcSide is its side, elsewhere it's this computer's, seen from there.
  const p = UI.peer(s), k = s.kvm || {}, side = /^Mac/.test(navigator.platform) ? k.pcSide : OPPOSITE[k.pcSide];
  if (!side) return [];
  const phone = !!(p.phone || (UI.isPhone && UI.isPhone(s))), me = { x: 0, y: 0, w: 1600, h: 1000, self: true, name: p.me }, w = phone ? 560 : 1600;
  const at = { left: [-w, 0], right: [1600, 0], top: [(1600 - w) / 2, -1000], bottom: [(1600 - w) / 2, 1000] }[side];
  return [me, { x: at[0], y: at[1], w, h: 1000, name: p.Name, phone }];
}

UI.flickCard = (api, dragRow) => {
  const t = (k, v) => I18n.t(k, v);
  let has = false; // the Flick plugin is on: its card, with its animations, is over this one (ui-plugins.js)
  try { has = JSON.parse(new URLSearchParams(location.search).get('plug') || '[]').some((p) => p.id === 'flick'); } catch (_) { /* none */ }
  const theirs = has ? [] : [['ufo', t('UFO')], ['rocket', t('Rocket')], ['hole', t('Black hole')], ['portal', t('Portal')], ['comet', t('Comet')], ['plane', t('Paper plane')], ['wave', t('Wave')], ['storm', t('Thunderstorm')], ['bubble', t('Water bubble')]];
  // One of the plugin's: what it takes, and the way there.
  const need = UI.row('', t('Install it from the plugin store, then pick your animation here.'), [UI.button(t('Open in plugin store'), () => UI.openPlugins('flick'), 'small primary')]);
  need.hidden = true;
  const anim = UI.pictures([{ value: 'glow', label: t('Bend and glow'), image: photo(0) }, { value: 'none', label: t('None'), pic: 'none' }, ...theirs.map(([value, label], n) => ({ value, label, image: photo(n + 1) }))], (v) => {
    const one = theirs.find((x) => x[0] === v);
    need.hidden = !one;
    if (one) { need.label.textContent = t('{name} needs the Flick plugin', { name: one[1] }); need.scrollIntoView({ block: 'nearest' }); } else api.setFiles({ flick: v });
  }, t('Flick animation'));
  const throwSw = UI.switch((v) => api.setFiles({ flickThrow: v }), { label: t('Flick without a shared cursor') });
  const throwRow = UI.row(t('Flick without a shared cursor'), t('Dragging a file, pull it away from the edge, then throw it at the edge and let go. It goes to Downloads there'), [throwSw]);
  // On: which edge leads where, and where that's changed.
  const pic = UI.el('div', { class: 'fd' });
  const go = UI.button(t('Open'), () => UI.go(mesh ? 'multi' : 'cursor'), 'small');
  const placeRow = UI.row(t('Where your devices are'), ' ', [go]);
  placeRow.querySelector('.text').prepend(pic);
  placeRow.hidden = true;
  let mesh = false, drawn = '';
  const animRow = UI.row(t('Flick animation'), t('Where files leave this computer, and where they come in. For this computer only'), [anim.el]);
  const see = async (arriving) => { const why = await api.flickPreview(arriving); tryRow.setHint(why ? t(why) : t('At the side of the screen nearest to the pointer')); };
  const tryRow = UI.row(t('Preview'), t('At the side of the screen nearest to the pointer'), [UI.button(t('Sending'), () => see(false), 'small'), UI.button(t('Receiving'), () => see(true), 'small')]);
  // Files only dragged over: a small animation of its own.
  const dragSw = UI.switch((v) => api.setFiles({ dragShow: v }), { label: t('Show animations when dragging files') });
  const dragShowRow = UI.row(t('Show animations when dragging files'), t('Only at the edge, as a file goes over. Dragged back, nothing shows'), [dragSw]);
  const dragStyle = UI.segmented([{ value: 'edge', label: t('Edge only') }, { value: 'glow', label: t('Bend and glow') }], (v) => api.setFiles({ dragStyle: v }), t('Drag animation'));
  const seeDrag = async () => { const why = await api.flickPreview(true, true); dragStyleRow.setHint(why ? t(why) : ''); };
  const dragStyleRow = UI.row(t('Drag animation'), '', [dragStyle.el, UI.button(t('Preview'), seeDrag, 'small')]);
  const openSw = UI.switch((v) => api.setFiles({ flickOpen: v }), { label: t('Drop flicked files into what’s open') });
  const openRow = UI.row(t('Drop flicked files into what’s open'), t('Into the folder or the app in front here. An app gets them pasted, through the clipboard. Off: they go to Downloads'), [openSw]);
  const phone = UI.row(t('From your phone'), t('In TwinDesk on the phone, open Flick and drag a photo off any side of the screen. It comes in on the opposite side here.'), []);
  const card = UI.card(t('Flick (file drags)'), [dragRow, throwRow, placeRow, animRow, need, tryRow, dragShowRow, dragStyleRow, openRow, phone], { cls: 'keep-on' });
  card.dataset.flick = '';
  return {
    card,
    update: (f, s) => {
      mesh = !!(UI.inMesh && UI.inMesh());
      const l = f.flickThrow === true && s ? boxes(s, mesh) : [];
      placeRow.hidden = f.flickThrow !== true;
      const key = f.flickThrow === true ? `${mesh}${JSON.stringify(l)}` : '';
      if (key !== drawn) {
        drawn = key;
        if (key) {
          pic.replaceChildren(...(l.length ? [desk(s, l)] : []));
          placeRow.setHint(!l.length ? t('Connect a device, then set where it sits on the {page} page.', { page: t(mesh ? 'Multi-device' : 'Cursor') })
            : t('Throw at the edge where the device is. Change where it sits on the {page} page.', { page: t(mesh ? 'Multi-device' : 'Cursor') }));
        }
      }
      dragSw.set(f.dragShow !== false);
      dragStyle.set(f.dragStyle === 'glow' ? 'glow' : 'edge');
      dragStyleRow.hidden = f.dragShow === false;
      openSw.set(f.flickOpen === true);
      throwSw.set(f.flickThrow === true);
      const on = f.flick !== 'none';
      anim.set(on ? 'glow' : 'none');
      tryRow.hidden = !on;
    },
  };
};
}
