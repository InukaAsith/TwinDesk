// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen › the sharing map (Multi-device, phase 3 of the 2026-11-28 plan): this computer's screens on
// the left, every device of the mesh on the right. Drag a screen onto a device (or select a screen, then
// the device) and that device's window opens with it: a real screen is mirrored, TwinDesk Virtual Display
// is TwinDesk's virtual display (one device at a time). Each device says what it gets; Stop sharing here, and
// Stop all in the bar below. Devices not connected are shown with Wake. Mac, Windows and Linux; each page
// maps its own state into the model below (docs/screen-mesh.md, the stream table).
//
//   const m = ShareMap.create({ assign(id, {mode: 'off'|'mirror'|'extend', displayId}), wake(id), add?(size), remove?(slot) })
//   body.append(m.el)
//   m.render({ displays: [{id, name, w, h, primary}], virtual: {can, why} | null,
//              extras?: [{slot, name, w, h, displayId}], extrasWhy?: text for one not there yet, add?: {can, why},
//              targets: [{id, name, os, mode, displayId, status, place?, monitors?: [{id, x, y, w, h}]}], offline: [{id, name, os}], selected: id })
// extras: virtual displays added on this page (Mac, Multi-device): each is a screen like the others once
// it exists (displayId, '' while it doesn't), shared by mirroring it; add and remove need opts.add/remove.
// virtual null: no TwinDesk Virtual Display tile (Extend); the added ones take its place.
// The selected device (the one in use: where the pointer is, Multi-device's selection) comes first, marked.
'use strict';

(function () {
  const OSNAME = { mac: 'macOS', win: 'Windows', windows: 'Windows', linux: 'Linux', android: 'Android', ios: 'iOS', ipados: 'iPadOS' };
  const VIRTUAL = '\u0000virtual';

  function create(opts) {
    const t = (k, v) => I18n.t(k, v);
    const el = UI.el('div', { class: 'sm' });
    const side = UI.el('div', { class: 'sm-side' });
    const grid = UI.el('div', { class: 'sm-grid' });
    const count = UI.el('span', { class: 'sm-count' });
    const main = UI.el('div', { class: 'sm-main' }, [UI.el('div', { class: 'sm-head' }, [UI.el('h3', { text: t('Devices') }), count]), grid]);
    const bar = UI.el('div', { class: 'sm-bar' });
    el.append(UI.el('div', { class: 'sm-body' }, [side, main]), bar);
    let m = null, key = '', picked = null, dragging = null;

    const screenName = (id) => {
      if (id === VIRTUAL) return t('TwinDesk Virtual Display');
      const x = (m.extras || []).find((e) => e.displayId && e.displayId === id);
      if (x) return x.name;
      const d = (m.displays || []).find((x) => x.id === id);
      return d ? UI.monitorLabel(d.name) : t('Screen');
    };
    // What a target gets, as a screen key: a display id, VIRTUAL, or ''.
    const gets = (x) => (x.mode === 'mirror' ? String(x.displayId || '') : x.mode === 'extend' ? VIRTUAL : '');
    const give = (id, screen, place = '') => {
      if (screen === VIRTUAL) opts.assign(id, { mode: 'extend', place });
      else opts.assign(id, { mode: 'mirror', displayId: screen, place });
      picked = null;
    };

    // o: {off, why, virtual}: a tile that can't be shared now (and why), drawn as a virtual display.
    function tile(screen, label, sub, to, o = {}) {
      const off = o.off !== undefined ? o.off : screen === VIRTUAL && !m.virtual.can;
      const why = o.why !== undefined ? o.why : (m.virtual && m.virtual.why) || '';
      const b = UI.el('button', { class: 'sm-tile' + (screen === VIRTUAL || o.virtual ? ' virtual' : '') + (to.length ? ' on' : '') + (picked === screen ? ' picked' : ''), attrs: { draggable: off ? 'false' : 'true', 'data-literal': '', 'aria-pressed': String(picked === screen) }, disabled: off }, [
        UI.el('span', { class: 'sm-screen' }, [UI.el('b', { text: label })]),
        UI.el('small', { text: off ? why : to.length ? t('Shared to {devices}', { devices: to.join(', ') }) : sub }),
      ]);
      b.addEventListener('dragstart', (e) => { dragging = screen; e.dataTransfer.setData('text/plain', 'td-screen'); e.dataTransfer.effectAllowed = 'copy'; el.classList.add('dragging'); });
      b.addEventListener('dragend', () => { dragging = null; el.classList.remove('dragging'); grid.querySelectorAll('.over').forEach((x) => x.classList.remove('over')); });
      b.onclick = () => { picked = picked === screen ? null : screen; draw(); };
      return b;
    }

    // A device: its monitors drawn as they're arranged (the layout's monitor map), each one a drop target.
    // The screen dropped on a monitor fills it there (screen.state place; several from different computers
    // share it). A device whose monitors aren't known (a phone, an older app) is one box.
    function card(x) {
      const now = gets(x);
      const phone = /^(android|ios|ipados)$/.test(x.os || '');
      const mons = Array.isArray(x.monitors) && x.monitors.length ? x.monitors : [phone ? { id: '', x: 0, y: 0, w: 9, h: 19 } : { id: '', x: 0, y: 0, w: 16, h: 10 }];
      const on = now ? (mons.some((d) => d.id === x.place) ? x.place : mons[0].id) : null; // where it shows now
      const box = UI.el('div', { class: 'sm-mons' });
      const minX = Math.min(...mons.map((d) => d.x)), minY = Math.min(...mons.map((d) => d.y));
      const W = Math.max(...mons.map((d) => d.x + d.w)) - minX, H = Math.max(...mons.map((d) => d.y + d.h)) - minY;
      box.style.aspectRatio = `${Math.max(W, 1)} / ${Math.max(H, 1)}`;
      box.style.width = `min(100%, ${Math.round(Math.min(170, mons.length > 1 ? 170 : 130) * W / H)}px)`; // as wide as fits, at most 170 px tall (one monitor 130)
      const boxes = [];
      const fill = () => {
        const s = dragging || picked;
        for (const [d, b] of boxes) {
          b.textContent = '';
          const here = on === d.id;
          b.classList.toggle('has', here);
          const n = mons.length > 1 ? String(mons.indexOf(d) + 1) : '';
          if (s && !(here && s === now)) b.append(UI.el('b', { text: here || !now ? t('Drop here') : t('Replaces {screen}', { screen: screenName(now) }) }));
          else if (!here && n) b.append(UI.el('small', { class: 'sm-mon-n', text: n }));
          else if (here) b.append(UI.el('b', { text: now === VIRTUAL ? t('TwinDesk Virtual Display (Extend)') : screenName(now) }),
            UI.el('span', { text: x.status === 'starting' ? t('Starting…') : n ? t('Fills monitor {number}', { number: n }) : t('Window open on {name}', { name: x.name }) }));
        }
      };
      for (const d of mons) {
        const b = UI.el('div', { class: 'sm-mon', attrs: { role: 'button', tabindex: '0', 'data-literal': '', title: d.name || '' } });
        b.style.cssText = `left:${(d.x - minX) / W * 100}%;top:${(d.y - minY) / H * 100}%;width:${d.w / W * 100}%;height:${d.h / H * 100}%`;
        if (d.w / W < 0.3 || d.h / H < 0.45) b.classList.add('small');
        const put = (screen) => { if (screen && !(screen === now && on === d.id)) give(x.id, screen, d.id); };
        b.addEventListener('dragover', (e) => { if (!dragging) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; b.classList.add('over'); });
        b.addEventListener('dragleave', () => b.classList.remove('over'));
        b.addEventListener('drop', (e) => { e.preventDefault(); b.classList.remove('over'); put(dragging); dragging = null; });
        b.onclick = () => put(picked);
        b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); put(picked); } };
        boxes.push([d, b]);
        box.append(b);
      }
      fill();
      const current = x.id === m.selected;
      const c = UI.el('div', { class: 'sm-card' + (mons.length > 2 ? ' many' : '') + (now ? ' sharing' : '') + (picked ? ' target' : '') + (current ? ' current' : ''), attrs: { 'data-literal': '' } }, [
        UI.el('div', { class: 'sm-card-head' }, [
          UI.el('b', { text: x.name }),
          ...(current ? [UI.el('span', { class: 'sm-badge', text: t('In use') })] : []),
          UI.el('span', { class: 'sm-os on', text: mons.length > 1 ? t('{count} monitors', { count: mons.length }) : OSNAME[x.os] || t('Connected') }),
        ]),
        box,
        ...(x.error ? [UI.el('div', { class: 'sm-err', text: t(x.error) })] : []),
        ...(now ? [UI.button(t('Stop sharing here'), () => opts.assign(x.id, { mode: 'off' }), 'small danger')] : []),
      ]);
      c.refill = fill;
      return c;
    }

    function offlineCard(x) {
      return UI.el('div', { class: 'sm-card offline', attrs: { 'data-literal': '' } }, [
        UI.el('div', { class: 'sm-card-head' }, [UI.el('b', { text: x.name }), UI.el('span', { class: 'sm-os', text: t('Not connected') })]),
        UI.el('div', { class: 'sm-drop' }, [UI.el('span', { text: t('Not connected') })]),
        ...(opts.wake && !/^(android|ios|ipados)$/.test(x.os || '') ? [UI.button(t('Wake'), () => opts.wake(x.id), 'small')] : []),
      ]);
    }

    // Add virtual display: a size, then Add. Inline, under the screens.
    let addSize = 1;
    function addRow() {
      const SIZES = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]];
      const sel = UI.select(SIZES.map(([w, h], i) => ({ value: i, label: `${w} × ${h}` })), (v) => { addSize = Number(v); });
      sel.set(addSize);
      const add = UI.button(t('Add virtual display'), () => { const [w, h] = SIZES[addSize] || SIZES[1]; opts.add({ width: w, height: h }); }, 'small');
      add.disabled = !m.add.can;
      const row = UI.el('div', { attrs: { 'data-literal': '' } }, [sel.el || sel, add]);
      row.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap';
      return m.add.can ? row : UI.el('div', {}, [row, UI.el('small', { class: 'sm-tip', text: m.add.why || '' })]);
    }

    function draw() {
      const targets = (m.targets || []).slice().sort((a, b) => (b.id === m.selected) - (a.id === m.selected));
      const sharedTo = (screen) => targets.filter((x) => gets(x) === screen).map((x) => x.name);
      side.textContent = '';
      side.append(UI.el('div', { class: 'sm-side-title', text: t('Screens on this computer') }), UI.el('div', { class: 'sm-tip', text: t('Drag a screen onto a monitor of a device. A screen can go to several devices.') }));
      for (const d of m.displays || []) side.append(tile(d.id, UI.monitorLabel(d.name) + (d.primary ? t(' (main)') : ''), `${d.w} × ${d.h}`, sharedTo(d.id)));
      if (m.virtual) side.append(tile(VIRTUAL, t('TwinDesk Virtual Display'), t('A new screen beside these'), sharedTo(VIRTUAL)));
      for (const x of m.extras || []) {
        side.append(tile(x.displayId || `\u0000extra${x.slot}`, x.name, `${x.w} × ${x.h}`, x.displayId ? sharedTo(x.displayId) : [],
          { virtual: true, off: !x.displayId, why: m.extrasWhy || t('Appears while this Mac’s screen is shared') }));
        if (opts.remove) {
          const rm = UI.button(t('Remove'), () => opts.remove(x.slot), 'small');
          rm.setAttribute('data-literal', '');
          rm.style.alignSelf = 'flex-end';
          rm.style.marginTop = '-6px';
          side.append(rm);
        }
      }
      if (opts.add && m.add) side.append(addRow());

      grid.textContent = '';
      const phones = targets.filter((x) => /^(android|ios|ipados)$/.test(x.os || '')).length;
      count.textContent = targets.length + (m.offline || []).length ? t('{connected} connected', { connected: targets.length }) + (phones ? ', ' + t(phones === 1 ? '1 phone' : '{count} phones', { count: phones }) : '') : '';
      for (const x of targets) grid.append(card(x));
      for (const x of m.offline || []) grid.append(offlineCard(x));
      if (!targets.length && !(m.offline || []).length) grid.append(UI.el('div', { class: 'sm-empty', text: t('No devices connected') }));

      bar.textContent = '';
      const live = targets.filter((x) => gets(x));
      bar.append(UI.el('b', { text: t('Sharing now') }));
      if (!live.length) bar.append(UI.el('span', { class: 'sm-none', text: t('Nothing') }));
      for (const x of live) bar.append(UI.el('span', { class: 'sm-chip', attrs: { 'data-literal': '' }, text: `${screenName(gets(x))} → ${x.name}` }));
      bar.append(UI.el('span', { class: 'sm-grow' }));
      if (live.length) bar.append(UI.button(t('Stop all'), () => { for (const x of live) opts.assign(x.id, { mode: 'off' }); }, 'small danger'));
    }

    // While dragging, every card says where the screen would go.
    el.addEventListener('dragstart', () => setTimeout(() => grid.querySelectorAll('.sm-card').forEach((c) => c.refill && c.refill()), 0));
    el.addEventListener('dragend', () => grid.querySelectorAll('.sm-card').forEach((c) => c.refill && c.refill()));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && picked) { picked = null; draw(); } });

    return {
      el,
      render(model) {
        const k = JSON.stringify(model || null);
        if (k === key || dragging) return;
        key = k;
        m = model || {};
        el.hidden = !model;
        if (model) draw();
      },
    };
  }

  // A device's monitors from the shared layout's monitor map (state.layout.map.monitors: {dev, id, x, y, w, h}),
  // ids being that device's own display ids (what screen.state place names).
  function monitorsOf(s, dev) {
    const all = s && s.layout && s.layout.map && Array.isArray(s.layout.map.monitors) ? s.layout.map.monitors : [];
    return all.filter((d) => d.dev === dev && d.w > 0 && d.h > 0).slice(0, 8).map((d) => ({ id: String(d.id), x: d.x, y: d.y, w: d.w, h: d.h }));
  }

  window.ShareMap = { create, monitorsOf };
})();
