// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone window's tray, its page (main process: shared/phonetray.js): over the bottom of the picture,
// the phone's latest photos, its newest downloads and what it just sent here. A tile dragged out of the
// window is a file for the desktop, a folder or an app. Opened by the side rail's button
// (shared/mirror-rail.js); closed, nothing here runs and the phone isn't asked anything.
//   const tray = PhoneTray({ api, canvas, i18n });  tray.toggle()
'use strict';

(function (root) {
  const SMALL = 12 * 1024 * 1024; // fetched as soon as the pointer rests on it
  const REST_MS = 250;

  function PhoneTray({ api, canvas, i18n = root.PlayerI18n }) {
    const t = (k, vars) => (i18n && i18n.t ? i18n.t(k, vars) : k.replace(/\{(\w+)\}/g, (m, n) => (vars && n in vars ? vars[n] : m)));
    const el = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const TITLE = { photos: 'Latest photos', files: 'Downloads', shared: 'Sent here' };
    const WHAT = { photos: 'media', files: 'files' };
    // What to do about a section that can't show anything: [text, button, what it asks for].
    const WHY = {
      photos: {
        off: ['Photos is off on this computer.', 'Turn on', 'on'], ask: ['Allow Photos in TwinDesk on the phone.', 'Ask the phone', 'ask'],
        none: ['The TwinDesk on this phone can’t share its photos.'], old: ['Update TwinDesk on the phone to drag its photos out.'],
      },
      files: {
        off: ['Phone Files is off on this computer.', 'Turn on', 'on'], ask: ['Allow All files access for TwinDesk on the phone.', 'Ask the phone', 'ask'],
        none: ['The TwinDesk on this phone can’t share its files.'], old: ['Update TwinDesk on the phone, or set up wireless debugging, to drag its downloads out.'],
      },
      any: {
        loading: ['Asking the phone…'], wait: ['Asking the phone…'], error: ['The phone didn’t show them. Allow All files access for TwinDesk on the phone.'],
        ble: ['Connect the phone over Wi-Fi to see them.'], other: ['TwinDesk is showing another phone’s photos and files now. Pick this phone on the Mirroring page.'],
      },
      empty: { photos: 'No photos yet.', files: 'Nothing in Downloads.', shared: 'What the phone sends to this computer appears here.' },
    };

    let box = null, body = null, last = null, rest = 0;
    const tiles = new Map(); // key → {el, bar, note, stop, item}
    const thumbs = new Map(); // key → ImageBitmap
    const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 0 ? `${Math.max(1, Math.round(n / 1000))} KB` : '');

    function open() {
      if (box) return;
      box = el('section', 'td-tray');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', t('Files from the phone'));
      const head = el('header');
      const x = el('button', 'x');
      x.innerHTML = '<svg viewBox="0 0 20 20"><path d="M5 5l10 10 M15 5L5 15"/></svg>';
      x.title = t('Close');
      x.setAttribute('aria-label', x.title);
      x.onclick = close;
      head.append(el('strong', '', t('Files from the phone')), el('span', 'how', t('Drag one onto the desktop, a folder or an app.')), x);
      body = el('div', 'secs');
      box.append(head, body);
      // Its keys, clicks and wheel stay here: the window sends its own to the phone.
      for (const n of ['keydown', 'keyup', 'keypress', 'wheel', 'pointerdown', 'pointerup', 'pointermove', 'contextmenu', 'paste']) {
        box.addEventListener(n, (e) => { if (n === 'keydown' && e.key === 'Escape') close(); if (n === 'pointerup') api.send({ t: 'tray', a: 'up' }); e.stopPropagation(); });
      }
      document.addEventListener('pointerup', up, true);
      document.body.append(box);
      document.body.classList.add('trayopen');
      x.focus();
      api.send({ t: 'tray', a: 'open' });
    }
    function up(e) { if (box && !box.contains(e.target)) api.send({ t: 'tray', a: 'up' }); }

    function close() {
      if (!box) return;
      clearTimeout(rest);
      box.remove();
      box = body = last = null;
      tiles.clear();
      for (const b of thumbs.values()) b.close();
      thumbs.clear();
      document.removeEventListener('pointerup', up, true);
      document.body.classList.remove('trayopen');
      api.send({ t: 'tray', a: 'shut' });
      canvas.focus();
    }

    function draw(sections) {
      last = sections;
      const focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : '';
      const live = new Set();
      body.replaceChildren(...sections.map((s) => {
        const sec = el('section', 'sec');
        sec.append(el('h2', '', t(TITLE[s.id])));
        if (s.state === 'ok' && s.items.length) {
          const strip = el('div', 'strip');
          for (const i of s.items) { live.add(i.key); strip.append(tile(i)); }
          sec.append(strip);
          return sec;
        }
        const w = s.state === 'ok' ? [WHY.empty[s.id]] : (WHY[s.id] && WHY[s.id][s.state]) || WHY.any[s.state] || WHY.any.loading;
        const p = el('p', '', t(w[0]));
        if (w[1]) {
          const b = el('button', 'act', t(w[1]));
          b.onclick = () => { b.disabled = true; api.send({ t: 'tray', a: w[2], what: WHAT[s.id] }); };
          p.append(' ', b);
        }
        sec.append(p);
        return sec;
      }));
      for (const k of [...tiles.keys()]) if (!live.has(k)) { tiles.delete(k); const b = thumbs.get(k); if (b) { b.close(); thumbs.delete(k); } }
      if (focus && tiles.has(focus)) tiles.get(focus).el.focus();
    }

    function tile(item) {
      let x = tiles.get(item.key);
      if (!x) {
        const e = el('div', 'file');
        e.dataset.key = item.key;
        e.draggable = true;
        e.tabIndex = 0;
        e.setAttribute('role', 'button');
        const pic = el('div', 'pic', (/\.([A-Za-z0-9]{1,5})$/.exec(item.name) || [])[1] || '');
        const bar = el('progress');
        bar.max = 1;
        const stop = el('button', 'stop', t('Stop'));
        const note = el('span', 'note');
        e.append(pic, bar, el('span', 'name', item.name), note, stop);
        x = { el: e, pic, bar, stop, note, item };
        const ask = (a) => api.send({ t: 'tray', a, key: item.key });
        stop.onclick = (ev) => { ev.stopPropagation(); ask('stop'); };
        stop.onkeydown = (ev) => ev.stopPropagation();
        e.onclick = () => ask('fetch');
        e.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ask('fetch'); } };
        // The native drag takes over (webContents.startDrag); a file that isn't here yet is fetched, and
        // its drag starts if it's still held then.
        e.ondragstart = (ev) => { ev.preventDefault(); clearTimeout(rest); ask('drag'); };
        e.onpointerenter = () => {
          clearTimeout(rest);
          if (x.item.state === '' && x.item.size > 0 && x.item.size <= SMALL) rest = setTimeout(() => ask('fetch'), REST_MS);
        };
        e.onpointerleave = () => clearTimeout(rest);
        tiles.set(item.key, x);
      }
      paint(x, item);
      return x.el;
    }

    function paint(x, item) {
      x.item = item;
      x.el.classList.toggle('ready', item.state === 'ready');
      x.el.classList.toggle('wait', item.state === 'wait');
      x.bar.hidden = x.stop.hidden = item.state !== 'wait';
      if (item.total > 0 && item.got > 0) x.bar.value = Math.min(1, item.got / item.total); else x.bar.removeAttribute('value');
      x.note.textContent = item.state === 'wait' ? (item.got ? `${size(item.got)} / ${size(item.total)}` : t('Fetching…')) : item.state === 'failed' ? t('Didn’t arrive') : item.state === 'ready' ? t('Ready to drag') : size(item.size);
      const label = `${item.name}, ${x.note.textContent}`;
      x.el.title = label;
      x.el.setAttribute('aria-label', label);
    }

    // The window's CSP takes no data: pictures: the phone's thumbnail is drawn on a canvas.
    async function thumb({ key, data }) {
      const x = tiles.get(key);
      const m = /^data:image\/(\w+);base64,(.+)$/.exec(data || '');
      if (!x || !m || thumbs.has(key)) return;
      try {
        const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes], { type: `image/${m[1]}` }));
        if (!tiles.has(key) || thumbs.has(key)) return bmp.close();
        thumbs.set(key, bmp);
        const c = document.createElement('canvas');
        const s = Math.min(bmp.width, bmp.height);
        c.width = c.height = 144;
        c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 144, 144);
        x.pic.replaceChildren(c);
        if (x.item.video) x.pic.classList.add('video');
      } catch (_) {}
    }

    api.on('tray', (m) => {
      if (!box || !m) return;
      if (m.sections) draw(m.sections);
      else if (m.item) { const x = tiles.get(m.item.key); if (x) paint(x, m.item); if (last) for (const s of last) s.items = s.items.map((i) => (i.key === m.item.key ? m.item : i)); }
      else if (m.thumb) thumb(m.thumb);
    });
    if (i18n && i18n.onChange) i18n.onChange(() => { if (box) { close(); open(); } });
    return { toggle: () => (box ? close() : open()), close, get open() { return !!box; } };
  }

  root.PhoneTray = PhoneTray;
})(typeof window !== 'undefined' ? window : globalThis);
