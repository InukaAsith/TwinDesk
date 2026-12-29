// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's Deck: the computer's tiles (shared/deck.js, over webhub.js's deckBus), as the phone apps show them
// (Deck.kt). Loaded by web/app.js when the page is first opened, after shared/deck-model.js, deck-catalog.js and
// deck-icons.js, and the catalog's names in this language (/deck-lang/<language>.js).
//   Tiles run, slide and show their state; pages by swipe, spaces by three fingers or the names on top; full screen;
//   Edit adds, moves, resizes and sets up tiles, saved on the computer. The window space arranges its windows.
// The computer is asked for its state only while the page is looked at: 3 s, its windows 4 s.
'use strict';

(window.TDParts = window.TDParts || {}).deck = (kit) => {
  const { el, btn, seg, sw, toast, haptic, send, pcName, online, tr } = kit;
  const M = window.DeckModel, C = window.DeckCatalog, Icons = window.DeckIcons;
  const words = window.TwinDeskDeckWords || {};
  const dt = (s, v) => (words[s] || s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] !== undefined ? v[k] : m));
  const STATE_MS = 3000, WINS_MS = 4000, HIST = 60;

  let full = null; // the layout as this screen shows it (its long side the screen's)
  let orient = 'landscape'; // the computer's own
  let why = ''; // no Deck: the reason
  let can = [], caps = {}, platform = '', mac = false;
  let st = null, wins = null, apps = null;
  let spaceId = '', pageId = '', selId = '', editing = false, big = false;
  let root = null, stage = null, bars = null, tools = null, desc = null;
  let failed = {}; // tile id → the reason
  const drag = new Map(); // slider → the level under the finger
  const hist = { cpu: [], ram: [], temp: [] };
  let saveTimer = null, stTimer = null, winTimer = null, greeted = false, dialog = null, lock = null;

  const shapeNow = () => (innerWidth > innerHeight ? 'landscape' : 'portrait');
  const copyOf = (x) => JSON.parse(JSON.stringify(x));
  const text = (v) => dt(C.text(v, platform));
  const nameOf = (a) => dt(C.name(a, platform));
  const spaces = () => (full ? full.spaces : []);
  const space = () => spaces().find((s) => s.id === spaceId) || spaces()[0];
  const page = () => { const s = space(); return s && s.kind === 'tiles' ? s.pages.find((p) => p.id === pageId) || s.pages[0] : null; };
  const svg = (name, size) => Icons.svg(name, size) || el('span', { class: 'dk-emoji', style: `font-size:${Math.round(size * 0.85)}px`, text: name });
  const shown = () => !!root && root.isConnected && !document.hidden && online();
  // A node made again only when what it shows changed.
  const keep = (n, key, make) => { const k = JSON.stringify(key); if (n.dkKey === k) return; n.dkKey = k; n.replaceChildren(...[].concat(make()).filter(Boolean)); };

  // ---- the computer ----
  const ask = () => send({ t: 'deck.state', ...(dialog && dialog.asks ? dialog.asks : {}) });
  const askWins = () => send({ t: 'deck.wins' });
  function start() {
    if (!shown()) return;
    if (!greeted) { greeted = true; send({ t: 'deck.hello' }); }
    if (!stTimer) { stTimer = setInterval(() => (shown() ? full && ask() : stop()), STATE_MS); if (full) ask(); }
    const w = full && space().kind === 'windows';
    if (w && !winTimer) { winTimer = setInterval(() => (shown() && space().kind === 'windows' ? askWins() : stopWins()), WINS_MS); askWins(); }
  }
  function stopWins() { clearInterval(winTimer); winTimer = null; }
  function stop() { clearInterval(stTimer); stTimer = null; stopWins(); greeted = false; }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else { start(); if (big) keepAwake(); } });
  addEventListener('resize', () => { if (full && full.orient !== shapeNow()) { full = M.normalize({ ...full, orient: shapeNow() }); draw(); } });

  function on(m) {
    switch (m.t) {
      case 'closed': stop(); greeted = false; return;
      case 'deck.layout': {
        if (m.off) { full = null; why = m.why || 'off'; draw(); return; }
        why = '';
        can = m.can || []; caps = m.caps || {}; platform = m.platform || 'win'; mac = !!m.mac;
        if (saveTimer) return; // an edit of this device is on its way
        orient = m.layout.orient === 'portrait' ? 'portrait' : 'landscape';
        const next = M.normalize({ ...m.layout, orient: shapeNow() });
        // Whether a file's tile has its file: only the computer knows (forDevice's set).
        const set = new Map();
        for (const s of m.layout.spaces || []) for (const p of s.pages || []) for (const t of p.tiles || []) if (M.LOCAL.includes(t.action.k)) set.set(t.id, !!t.action.set);
        filed = set;
        if (JSON.stringify(next) !== JSON.stringify(full)) { full = next; draw(); }
        start();
        if (!st) ask();
        return;
      }
      case 'deck.state':
        st = m.state || {};
        for (const k of Object.keys(hist)) { const v = st.perf && st.perf[k]; if (typeof v === 'number') { hist[k].push(k === 'temp' ? v / 100 : v); if (hist[k].length > HIST) hist[k].shift(); } }
        faces();
        if (dialog && dialog.state) dialog.state();
        return;
      case 'deck.apps': apps = m.apps || []; if (dialog && dialog.apps) dialog.apps(); return;
      case 'deck.wins': wins = m; if (full && space().kind === 'windows' && !lifting) drawWindows(); return;
      case 'deck.clip': kit.offerCopy(m.text || ''); return;
      case 'deck.done':
        if (m.id === 'place' || m.id === 'arrange') { if (!m.ok) toast(dt(m.why || 'It didn’t work')); setTimeout(askWins, 400); return; }
        delete failed[m.id];
        if (m.ok) haptic();
        else if (m.why !== 'busy') { failed[m.id] = 1; toast(dt(m.why || 'It didn’t work')); setTimeout(() => { delete failed[m.id]; faces(); }, 3000); }
        faces();
        return;
      default:
    }
  }
  let filed = new Map();

  // An edit of this device: shown now, kept on the computer a moment later (the way round it has it there).
  function change(fn) {
    fn();
    full = M.normalize(full);
    draw();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; send({ t: 'deck.save', layout: M.normalize({ ...copyOf(full), orient }) }); }, 400);
  }

  // ---- the page ----
  function build(host) {
    desc = host.querySelector('.desc');
    root = el('div', { class: 'dk' });
    bars = el('div', { class: 'dk-bars' });
    stage = el('div', { class: 'dk-stage' });
    tools = el('div', { class: 'dk-tools' });
    root.append(bars, stage, tools);
    host.append(root);
    root.classList.toggle('big', big);
    if (full && full.orient !== shapeNow()) full = M.normalize({ ...full, orient: shapeNow() });
    greeted = false;
    draw();
    return render;
  }
  function render() { if (!online()) stop(); start(); if (!full) draw(); faces(); }

  function draw() {
    if (!root) return;
    const has = !!full && online();
    bars.hidden = tools.hidden = !has;
    if (!has) {
      if (big) setBig(false);
      stage.className = 'dk-stage';
      stage.dkKey = '';
      stage.replaceChildren(el('div', { class: 'card empty' }, [kit.tile('deck', kit.color('deck'), 54),
        el('div', { text: !online() ? tr('Not connected to {name}', { name: pcName() }) : why ? tr('The Deck is off on {name}. Turn it on in TwinDesk there, on its Deck page.', { name: pcName() }) : tr('Loading…') })]));
      return;
    }
    if (desc) { desc.textContent = tr('Tiles for shortcuts, media, sound and windows on {name}', { name: pcName() }); desc.hidden = false; }
    drawBars();
    if (space().kind === 'windows') { grid = null; drawWindows(); start(); } else { stopWins(); drawGrid(); }
    drawTools();
  }

  const chip = (label, on1, fn, ico) => el('button', { type: 'button', class: `dk-chip${on1 ? ' on' : ''}`, 'aria-pressed': String(!!on1), onclick: fn }, [ico ? svg(ico, 15) : null, el('span', { text: label })]);
  function drawBars() {
    const s = space(), p = page();
    const many = spaces().length > 1 || editing, rows = [];
    const right = el('div', { class: 'dk-act' }, [
      iconBtn(editing ? 'check' : 'edit', editing ? tr('Done') : tr('Edit'), () => { editing = !editing; selId = ''; draw(); }, editing),
      iconBtn(big ? 'close' : 'full', big ? tr('Close') : tr('Full screen'), () => setBig(!big)),
    ]);
    rows.push(el('div', { class: 'dk-bar' }, [el('div', { class: 'dk-chips' }, [
      ...(many ? spaces().map((x) => chip(x.name, x.id === s.id, () => toSpace(x.id), x.kind === 'windows' ? 'display' : 'grid')) : [el('b', { class: 'dk-title', text: s.name })]),
      editing ? chip('+', false, addSpace) : null,
    ]), right]));
    if (p && (s.pages.length > 1 || editing)) rows.push(el('div', { class: 'dk-bar pages' }, [el('div', { class: 'dk-chips' }, [
      ...s.pages.map((x) => { const c = chip(x.name, x.id === p.id, () => toPage(x.id)); c.dataset.page = x.id; return c; }),
      editing ? chip('+', false, () => change(() => { const id = M.newId('p'); s.pages.push({ id, name: tr('Page {n}', { n: s.pages.length + 1 }), cols: p.cols, rows: p.rows, fit: full.orient, tiles: [] }); pageId = id; })) : null,
    ])]));
    bars.replaceChildren(...rows);
  }
  const iconBtn = (ico, label, fn, on1) => el('button', { type: 'button', class: `dk-ib${on1 ? ' on' : ''}`, title: label, 'aria-label': label, onclick: fn }, [kit.icon(ico, 18)]);
  function toPage(id) { pageId = id; selId = ''; draw(); }
  function toSpace(id) { spaceId = id; pageId = ''; selId = ''; picked = []; draw(); }
  const step = (list, id, by) => list[(Math.max(0, list.findIndex((x) => x.id === id)) + by + list.length) % list.length].id;

  function drawTools() {
    const s = space(), p = page();
    if (!editing) return tools.replaceChildren();
    return tools.replaceChildren(
      el('p', { class: 'dk-tip', text: p ? tr('Tap a tile to edit it, an empty slot to add one. Drag a tile to move it, its corner to resize it.') : '' }),
      el('div', { class: 'dk-btns' }, [
        p ? btn(tr('Page'), () => pageDialog(), 'small') : null,
        btn(tr('Space'), () => spaceDialog(), 'small'),
      ]),
    );
  }

  // Full screen: the page alone, the screen kept on (where the browser lets it: the secure page).
  function setBig(v) {
    big = v;
    if (root) root.classList.toggle('big', big);
    document.documentElement.classList.toggle('dk-full', big);
    if (big) {
      if (document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      keepAwake();
    } else {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      if (lock) lock.release().catch(() => {});
      lock = null;
    }
    if (full) draw();
  }
  async function keepAwake() { try { lock = navigator.wakeLock ? await navigator.wakeLock.request('screen') : null; if (!big && lock) { lock.release(); lock = null; } } catch (_) { lock = null; } }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && big) setBig(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && big && !dialog) setBig(false); });

  // ---- the tiles ----
  let grid = null; // {el, nodes: id → node}
  const luminance = (hex) => { const n = parseInt(String(hex).slice(1), 16) || 0; return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; };
  const runs = (a) => { const x = C.entry(a); return M.DEVICE.includes(a.k) || (can.includes(a.k) && (!x || C.available(x, caps, platform).ok)); };

  function paintLook(box) {
    const k = full.look, bg = k.bg;
    box.classList.toggle('own-bg', !!bg);
    box.style.background = bg || '';
    for (const [n, v] of [['--gap', `${k.gap}px`], ['--rad', `${k.radius}px`], ['--txt', k.text]]) box.style.setProperty(n, v);
  }
  function drawGrid() {
    const p = page(), k = full.look;
    const g = el('div', { class: `dk-grid ${full.orient}${editing ? ' editing' : ''}` });
    g.style.setProperty('--cols', p.cols);
    g.style.setProperty('--rows', p.rows);
    grid = { el: g, nodes: new Map() };
    if (editing) for (let y = 0; y < p.rows; y++) for (let x = 0; x < p.cols; x++) {
      if (p.tiles.some((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h)) continue;
      const c = el('button', { type: 'button', class: 'dk-cell', 'aria-label': tr('Add a tile here'), onclick: () => addAt(x, y) }, [el('span', { text: '+' })]);
      c.style.gridArea = `${y + 1} / ${x + 1}`;
      g.append(c);
    }
    for (const t of [...p.tiles].sort((a, b) => a.y - b.y || a.x - b.x)) {
      const n = tileEl(t, k);
      grid.nodes.set(t.id, n);
      g.append(n);
    }
    const box = el('div', { class: 'dk-box' }, [g]);
    paintLook(box);
    swipes(box);
    stage.className = 'dk-stage';
    stage.replaceChildren(box);
    if (!p.tiles.length && !editing) box.append(el('div', { class: 'dk-none', text: tr('No tiles on this page yet.') }));
    faces();
  }
  function tileEl(t, k) {
    const a = t.action, w = a.k === 'widget', list = w && ['mixer', 'media'].includes(a.what);
    const slider = a.k === 'slider' && !editing && runs(a);
    const n = el(list && !editing ? 'div' : 'button', { class: `dk-tile ${k.style}${w ? ' widget' : ''}${t.w > 1 ? ' w' : ''}${t.h > 1 ? ' h' : ''}` });
    if (n.tagName === 'BUTTON') n.type = 'button';
    n.style.gridArea = `${t.y + 1} / ${t.x + 1} / span ${t.h} / span ${t.w}`;
    n.style.setProperty('--tile', t.color);
    if (k.alpha) n.style.setProperty('--alpha', `${k.style === 'glass' ? k.alpha * 0.6 : k.alpha}%`);
    n.classList.toggle('light', k.style === 'solid' && luminance(t.color) > 0.6);
    n.classList.toggle('cant', !runs(a));
    n.classList.toggle('sel', editing && t.id === selId);
    n.dataset.id = t.id;
    if (editing) { editTile(n, t); return n; }
    if (slider) slide(n, () => level(a), (v) => { drag.set(t.id, v); send({ t: 'deck.set', id: t.id, value: v }); face(t, n); }, () => { drag.delete(t.id); face(t, n); });
    else if (!list) n.onclick = () => tap(t);
    return n;
  }
  function tap(t) {
    const a = t.action;
    if (a.k === 'nav') {
      haptic();
      const s = space(), p = page();
      if (a.what === 'page') { if (a.to && s.pages.some((x) => x.id === a.to)) toPage(a.to); }
      else if (a.what === 'space') { if (a.to) toSpace(a.to); }
      else if (/space/.test(a.what)) toSpace(step(spaces(), s.id, a.what === 'nextspace' ? 1 : -1));
      else toPage(step(s.pages, p.id, a.what === 'next' ? 1 : -1));
      return;
    }
    if (a.k === 'none' || (a.k === 'widget' && a.what !== 'build') || !runs(a)) return;
    send({ t: 'deck.run', id: t.id });
    const n = grid && grid.nodes.get(t.id);
    if (n) { n.classList.remove('hit'); void n.offsetWidth; n.classList.add('hit'); }
  }
  // A level under a finger, the mouse or the arrow keys: at most one message in 50 ms, and the last one always.
  function slide(n, get, set, done) {
    let down = false, at = 0, timer = null, last = 0;
    const flush = () => { timer = null; last = Date.now(); set(at); };
    const to = (v) => { at = Math.round(Math.max(0, Math.min(1, v)) * 100) / 100; if (!timer) { const w = 50 - (Date.now() - last); if (w <= 0) flush(); else timer = setTimeout(flush, w); } };
    const x = (e) => { const r = n.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
    n.setAttribute('role', 'slider');
    n.setAttribute('aria-valuemin', '0');
    n.setAttribute('aria-valuemax', '100');
    n.tabIndex = 0;
    n.style.touchAction = 'pan-y';
    n.onpointerdown = (e) => { if (e.button) return; e.stopPropagation(); down = true; n.setPointerCapture(e.pointerId); to(x(e)); };
    n.onpointermove = (e) => { if (down) to(x(e)); };
    n.onpointerup = n.onpointercancel = () => { if (!down) return; down = false; if (timer) { clearTimeout(timer); flush(); } setTimeout(done, 700); };
    n.onkeydown = (e) => { const d = { ArrowLeft: -0.05, ArrowDown: -0.05, ArrowRight: 0.05, ArrowUp: 0.05 }[e.key]; if (!d) return; e.preventDefault(); to((get() || 0) + d); clearTimeout(n.dkT); n.dkT = setTimeout(done, 900); };
  }

  // A swipe across turns the page, three fingers the space (the layout's swipe settings).
  function swipes(box) {
    let s = null;
    box.ontouchstart = (e) => { if (e.target.closest && e.target.closest('[role=slider]')) { s = null; return; } const t = e.touches[0]; s = { x: t.clientX, y: t.clientY, n: Math.max(e.touches.length, s ? s.n : 1), at: Date.now() }; };
    box.ontouchend = (e) => {
      if (!s || e.touches.length || editing || !full) return;
      const t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y, g = s;
      s = null;
      if (Date.now() - g.at > 700 || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      const by = dx < 0 ? 1 : -1, sp = space();
      if (g.n >= 3) { if (full.swipe.spaces && spaces().length > 1) toSpace(step(spaces(), sp.id, by)); } else if (g.n === 1 && full.swipe.pages && sp.kind === 'tiles' && sp.pages.length > 1) toPage(step(sp.pages, page().id, by));
    };
  }

  function level(a) {
    if (!st) return null;
    if (a.what === 'volume') return st.volume;
    if (a.what === 'mic') return st.micVolume;
    if (a.what === 'app') { const x = (st.mix || []).find((v) => v.name.toLowerCase() === String(a.name).toLowerCase()); return x ? (x.muted ? 0 : x.level) : null; }
    const d = (st.displays || []).filter((x) => !a.display || x.id === a.display);
    return d.length ? d[0].level : null;
  }
  const pct = (v) => `${Math.round((Number(v) || 0) * 100)}%`;
  const KEY_NAME = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', Enter: '↩', Backspace: '⌫', Delete: '⌦', Tab: '⇥' };
  const comboText = (c) => M.combo(c).split('+').filter(Boolean).map((p) => ({ Mod: mac ? '⌘' : 'Ctrl', Meta: mac ? '⌘' : 'Win', Ctrl: mac ? '⌃' : 'Ctrl', Alt: mac ? '⌥' : 'Alt', Shift: mac ? '⇧' : 'Shift' }[p] || KEY_NAME[p] || p.replace(/^Key|^Digit/, ''))).join(mac ? '' : '+');
  function stateText(a) {
    if (a.k === 'keys') return comboText(a.combo);
    if (!st) return '';
    if (a.k === 'volume' && /toggle|mute|unmute/.test(a.what)) return st.muted ? tr('Muted') : pct(st.volume);
    if (a.k === 'mic') return st.micMuted ? tr('Muted') : tr('Live');
    if (a.k === 'mix') { const x = (st.mix || []).find((v) => v.name.toLowerCase() === String(a.name).toLowerCase()); return x ? (x.muted ? tr('Muted') : pct(x.level)) : ''; }
    if (a.k === 'output' || a.k === 'input') { const d = (st[a.k === 'output' ? 'outputs' : 'inputs'] || []).find((x) => (a.id ? x.id === a.id : x.on)); return d ? d.name : ''; }
    if (a.k === 'bt' && a.id) { const d = ((st.bt && st.bt.devices) || []).find((x) => x.id === a.id); return d ? (d.connected ? tr('Connected') : tr('Not connected')) : ''; }
    if (a.k === 'bt') return st.bt ? (st.bt.radio ? tr('On') : tr('Off')) : '';
    if (a.k === 'sys' && a.what === 'darkmode') return st.dark ? tr('Dark') : tr('Light');
    if (a.k === 'obs' && st.obs) {
      const o = st.obs;
      if (!o.on) return tr('OBS is off');
      if (a.what === 'record') return o.record ? (o.paused ? tr('Paused') : tr('Recording')) : tr('Not recording');
      if (a.what === 'stream') return o.stream ? tr('Live') : tr('Not live');
      if (a.what === 'vcam') return o.vcam ? tr('On') : tr('Off');
      if (a.what === 'scene' && a.name) return o.scene === a.name ? tr('Showing') : '';
    }
    return '';
  }

  // Every tile's face, made again only where what it shows changed.
  function faces() {
    if (!grid || !full) return;
    const p = page();
    if (p) for (const t of p.tiles) { const n = grid.nodes.get(t.id); if (n) face(t, n); }
    const clock = p && p.tiles.some((t) => t.action.k === 'widget' && t.action.what === 'clock');
    if (clock && !clockT && shown()) clockT = setTimeout(() => { clockT = null; if (shown()) faces(); }, 60000 - (Date.now() % 60000) + 50);
  }
  let clockT = null;
  function face(t, n) {
    const a = t.action, label = t.label || (a.k === 'none' ? '' : nameOf(a));
    n.classList.toggle('bad', !!failed[t.id]);
    const box = n.dkFace || (n.dkFace = n.insertBefore(el('span', { class: 'dk-face' }), n.firstChild));
    if (a.k === 'widget') { widget(t, a, box, n); return; }
    const lv = a.k === 'slider' ? (drag.has(t.id) ? drag.get(t.id) : level(a)) : null;
    const sub = a.k === 'slider' ? (lv == null ? '' : pct(lv)) : stateText(a);
    if (a.k === 'slider') { n.setAttribute('aria-valuenow', String(Math.round((lv || 0) * 100))); n.setAttribute('aria-label', label); }
    keep(box, [t.icon, label, sub, a.k === 'slider' ? lv : 0, t.w, t.h], () => [
      el('span', { class: 'dk-ico' }, [svg(M.iconOf(t), t.w > 1 || t.h > 1 ? 26 : 22)]),
      el('span', { class: 'dk-txt' }, [label ? el('span', { class: 'dk-lbl', text: label }) : null, sub && (t.w > 1 || t.h > 1) ? el('span', { class: 'dk-sub', text: sub }) : null]),
      a.k === 'slider' ? bar(lv) : null,
    ]);
  }
  const bar = (v, color) => { const b = el('span', { class: 'dk-meter' }, [el('i')]); b.firstChild.style.width = pct(v); if (color) b.firstChild.style.background = color; return b; };
  const dur = (ms) => {
    const m = Math.round(Math.max(0, ms) / 60000);
    if (m < 1) return tr('now');
    if (m < 60) return tr('{n} min', { n: m });
    const h = Math.floor(m / 60);
    return m % 60 ? tr('{h} h {m} min', { h, m: m % 60 }) : tr('{h} h', { h });
  };
  const AGENT = { claude: 'Claude Code', codex: 'Codex' };
  const hot = (v) => (v > 0.9 ? '#ff453a' : v > 0.7 ? '#ff9f0a' : '');
  function widget(t, a, box, n) {
    const large = t.w > 1 || t.h > 1, rows = t.h * 2 + (t.h > 1 ? 1 : 0);
    const hd = (title) => el('span', { class: 'dk-hd' }, [svg(M.iconOf(t), 16), el('span', { text: t.label || title })]);
    const dim = (s) => el('span', { class: 'dk-sub', text: s });
    const dot = (c) => el('i', { class: `dk-dot ${c}` });
    if (a.what === 'clock') {
      const d = new Date(), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), day = d.toLocaleDateString(kit.lang, large ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
      return keep(box, [time, day], () => el('span', { class: 'dk-clock' }, [el('b', { text: time }), el('span', { text: day })]));
    }
    if (a.what === 'media') {
      const m = kit.media() || {}, title = m.title || tr('Nothing playing');
      const b = (ico, act, label, size) => el('button', { type: 'button', class: 'dk-mb', 'aria-label': label, onclick: (e) => { e.stopPropagation(); if (!editing) { haptic(); send({ t: 'media.do', cmd: act }); } } }, [svg(ico, size)]);
      const pp = () => b(m.playing ? 'pause' : 'play', 'toggle', nameOf({ k: 'media', what: 'playpause' }), 26);
      return keep(box, [title, m.artist, m.playing, !!m.art && m.art.length, m.title], () => (!large ? el('span', { class: 'dk-media s' }, [pp(), el('span', { class: 'dk-lbl', text: title })]) : el('span', { class: `dk-media${t.h > 1 && m.art ? ' tall' : ''}` }, [
        m.art ? el('img', { src: m.art, alt: '' }) : null,
        el('span', { class: 'dk-mt' }, [el('b', { text: title }), m.artist ? dim(m.artist) : null, el('span', { class: 'dk-mbs' }, [b('prev', 'prev', nameOf({ k: 'media', what: 'prev' }), 20), pp(), b('next', 'next', nameOf({ k: 'media', what: 'next' }), 20)])]),
      ])));
    }
    if (a.what === 'mixer') {
      if (n.dkBusy) return undefined; // under a finger
      const list = ((st && st.mix) || []).slice(0, rows);
      return keep(box, [list, !!st], () => [hd(tr('Volume mixer')), ...(list.length ? list.map((x) => {
        const lv = el('span', { class: 'dk-lv' }, [bar(x.muted ? 0 : x.level)]);
        if (!editing) slide(lv, () => x.level, (v) => { n.dkBusy = true; lv.firstChild.firstChild.style.width = pct(v); send({ t: 'deck.set', id: t.id, app: x.name, value: v }); }, () => { n.dkBusy = false; });
        lv.setAttribute('aria-label', x.name);
        return el('span', { class: `dk-row${x.muted ? ' off' : ''}` }, [
          el('button', { type: 'button', class: 'dk-mb', 'aria-label': `${nameOf({ k: 'volume', what: 'toggle' })}: ${x.name}`, onclick: () => { if (!editing) { haptic(); send({ t: 'deck.set', id: t.id, app: x.name, mute: !x.muted }); } } }, [svg(x.muted ? 'mute' : 'volume', 16)]),
          el('span', { class: 'dk-two' }, [el('b', { text: x.name }), lv])]);
      }) : [dim(st ? tr('No app is playing sound') : tr('Loading…'))])]);
    }
    if (a.what === 'agents' || a.what === 'quota') {
      const all = st && st.agents && st.agents[a.what === 'agents' ? 'sessions' : 'usage'], list = (all || []).filter((x) => !a.tool || x.tool === a.tool).slice(0, rows);
      const word = (x) => ({ working: tr('Working'), waiting: tr('Your turn') }[x.state] || tr('Idle'));
      return keep(box, [a.tool, list.map((x) => ({ ...x, ago: x.ago && dur(x.ago), left: x.left && dur(x.left) })), !!all], () => [hd(a.what === 'quota' ? tr('Agent usage') : AGENT[a.tool] || tr('Coding agents')),
        ...(!all ? [dim(tr('Loading…'))] : !list.length ? [dim(a.what === 'agents' ? tr('No sessions in the last 6 hours') : tr('No usage window open'))] : list.map((x) => (a.what === 'agents'
          ? el('span', { class: 'dk-row' }, [dot({ working: 'run', waiting: 'ok' }[x.state] || ''), el('span', { class: 'dk-two' }, [el('b', { text: x.title || x.project || AGENT[x.tool] }), dim([x.title ? x.project : '', word(x), x.state === 'working' || x.ago == null ? '' : dur(x.ago)].filter(Boolean).join(', '))])])
          : el('span', { class: 'dk-two' }, [el('b', { text: `${AGENT[x.tool]}, ${dt(x.label)}` }), x.left == null ? null : dim(x.limited ? tr('Limit reached, resets in {time}', { time: dur(x.left) }) : tr('Resets in {time}', { time: dur(x.left) })), x.used == null ? null : bar(x.used, hot(x.used))]))))]);
    }
    if (a.what === 'build') {
      const b = ((st && st.builds) || []).find((x) => x.repo === a.repo && (!a.branch || x.branch === a.branch));
      const cls = (c) => (c === 'success' ? 'ok' : c === 'failure' || c === 'timed_out' ? 'bad' : /queued|in_progress|waiting|pending|requested/.test(c) ? 'run' : '');
      return keep(box, [a.repo, b && { ...b, ago: b.ago && dur(b.ago) }], () => {
        const out = [hd(a.repo ? a.repo.split('/')[1] : tr('Build status'))];
        if (!a.repo) out.push(dim(tr('Choose a repository')));
        else if (!b) out.push(dim(tr('Loading…')));
        else if (b.error) out.push(dim(dt(b.error)));
        else {
          const done = b.status === 'completed', c = done ? b.conclusion : b.status;
          const word = !done ? tr('Running') : c === 'success' ? tr('Passed') : c === 'failure' ? tr('Failed') : c === 'cancelled' ? tr('Cancelled') : tr('Skipped');
          out.push(el('span', { class: 'dk-row' }, [dot(cls(c)), el('b', { text: `${word}, ${b.name}` })]));
          if (t.h > 1) out.push(dim(b.title || ''));
          out.push(dim([b.branch, b.ago == null ? '' : dur(b.ago)].filter(Boolean).join(', ')));
          if (t.w > 1) out.push(el('span', { class: 'dk-dots' }, (b.runs || []).slice().reverse().map((r) => dot(cls(r)))));
        }
        return out;
      });
    }
    const v = st && st.perf ? st.perf[a.what] : null, f = typeof v !== 'number' ? null : a.what === 'temp' ? v / 100 : v;
    const label = { cpu: tr('CPU'), ram: tr('Memory'), temp: tr('Temperature') }[a.what] || '';
    return keep(box, [f, t.w > 1 ? hist[a.what] : 0], () => [hd(label), el('b', { class: 'dk-num', text: f == null ? '—' : a.what === 'temp' ? `${Math.round(v)}°` : pct(f) }), t.w > 1 && hist[a.what] && hist[a.what].length > 1 ? graph(hist[a.what], hot(f || 0)) : bar(f || 0, hot(f || 0))]);
  }
  function graph(list, color) {
    const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), W = 100, H = 30, dx = W / (HIST - 1), x0 = W - dx * (list.length - 1);
    s.setAttribute('viewBox', `0 0 ${W} ${H}`);
    s.setAttribute('preserveAspectRatio', 'none');
    s.setAttribute('class', 'dk-graph');
    if (color) s.style.color = color;
    const pts = list.map((v, i) => `${(x0 + dx * i).toFixed(1)} ${(H - Math.max(0, Math.min(1, v)) * (H - 2) - 1).toFixed(1)}`).join('L');
    for (const [d, c] of [[`M${pts}L${W} ${H}L${x0.toFixed(1)} ${H}z`, 'f'], [`M${pts}`, 'l']]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('class', c); s.append(p); }
    return s;
  }

  // ---- editing ----
  function editTile(n, t) {
    const cellAt = (e) => { const r = grid.el.getBoundingClientRect(), p = page(); return { x: Math.floor(((e.clientX - r.left) / r.width) * p.cols), y: Math.floor(((e.clientY - r.top) / r.height) * p.rows) }; };
    let d = null;
    n.setAttribute('aria-label', t.label || nameOf(t.action) || tr('Tile'));
    n.style.touchAction = 'none';
    n.onclick = () => { if (n.dkMoved) { n.dkMoved = false; return; } selId = t.id; tileDialog(t.id); };
    n.onpointerdown = (e) => { if (e.button || e.target.closest('.dk-size')) return; const c = cellAt(e); d = { x: e.clientX, y: e.clientY, dx: c.x - t.x, dy: c.y - t.y, on: false }; n.setPointerCapture(e.pointerId); };
    n.onpointermove = (e) => { if (!d) return; if (!d.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return; d.on = true; n.classList.add('moving'); n.style.transform = `translate(${e.clientX - d.x}px, ${e.clientY - d.y}px)`; };
    n.onpointercancel = () => { d = null; n.classList.remove('moving'); n.style.transform = ''; };
    n.onpointerup = (e) => {
      const was = d;
      n.onpointercancel();
      if (!was || !was.on) return;
      n.dkMoved = true;
      setTimeout(() => { n.dkMoved = false; }, 50);
      n.style.pointerEvents = 'none';
      const over = document.elementFromPoint(e.clientX, e.clientY), pg = over && over.closest && over.closest('[data-page]');
      n.style.pointerEvents = '';
      const c = cellAt(e);
      change(() => { full = pg ? M.move(full, t.id, pg.dataset.page) : M.move(full, t.id, page().id, Math.max(0, c.x - was.dx), Math.max(0, c.y - was.dy)); });
    };
    n.onkeydown = (e) => {
      const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!v) return;
      e.preventDefault();
      change(() => { full = e.shiftKey ? M.resize(full, t.id, t.w + v[0], t.h + v[1]) : M.move(full, t.id, page().id, t.x + v[0], t.y + v[1]); });
      const m = grid.nodes.get(t.id);
      if (m) m.focus();
    };
    const h = el('span', { class: 'dk-size', 'aria-hidden': 'true' });
    let sz = null;
    h.onpointerdown = (e) => { e.stopPropagation(); h.setPointerCapture(e.pointerId); sz = { w: t.w, h: t.h }; };
    h.onpointermove = (e) => { if (!sz) return; const c = cellAt(e), w = Math.max(1, Math.min(M.SPAN, c.x - t.x + 1)), hh = Math.max(1, Math.min(M.SPAN, c.y - t.y + 1)); if (!M.fits(page(), t.x, t.y, w, hh, t.id)) return; sz = { w, h: hh }; n.style.gridArea = `${t.y + 1} / ${t.x + 1} / span ${hh} / span ${w}`; };
    h.onpointerup = () => { const s = sz; sz = null; n.dkMoved = true; setTimeout(() => { n.dkMoved = false; }, 50); if (s && (s.w !== t.w || s.h !== t.h)) change(() => { full = M.resize(full, t.id, s.w, s.h); }); };
    h.onclick = (e) => e.stopPropagation();
    n.append(h);
  }
  function addAt(x, y) {
    picker(null, (a, entry) => {
      const id = M.newId();
      change(() => { page().tiles.push({ id, x, y, w: entry.wide && M.fits(page(), x, y, 2, 1) ? 2 : 1, h: 1, label: '', icon: '', color: M.COLORS[0], action: a }); });
      if (options(id).length) tileDialog(id);
    });
  }
  function addSpace() {
    const hasWin = spaces().some((s) => s.kind === 'windows') || caps.windows === false;
    const tiles = () => change(() => { const id = M.newId('s'); full.spaces.push({ id, name: tr('Space {n}', { n: spaces().length + 1 }), kind: 'tiles', pages: [{ id: M.newId('p'), name: tr('Page 1'), ...M.fit(4, full.orient), fit: full.orient, tiles: [] }] }); spaceId = id; });
    if (hasWin) return tiles();
    return open(tr('Add space'), (close) => [
      choice('grid', tr('Tile space'), tr('Pages of tiles of your own'), () => { close(); tiles(); }),
      choice('display', tr('Window space'), tr('Running apps, your window layouts, your displays'), () => { close(); change(() => { const id = M.newId('s'); full.spaces.push({ id, name: tr('Windows'), kind: 'windows', layouts: M.starterLayouts() }); spaceId = id; }); }),
    ]);
  }

  // A sheet over the page. asks: what deck.state should bring while it's open.
  function open(title, fill, o = {}) {
    if (dialog) dialog.close();
    const d = el('dialog', { class: 'dk-dialog', 'aria-label': title });
    const body = el('div', { class: 'dk-body' });
    const me = { el: d, close: () => d.close(), draw: () => { const y = body.scrollTop; body.replaceChildren(...[].concat(fill(me.close, me)).filter(Boolean)); body.scrollTop = y; } };
    d.append(el('header', {}, [el('h2', { text: title }), btn(o.done || tr('Done'), me.close, 'small')]), body);
    d.onclick = (e) => { if (e.target === d) d.close(); };
    d.onclose = () => { d.remove(); if (dialog === me) dialog = null; if (selId) { selId = ''; if (full) draw(); } };
    dialog = Object.assign(me, o);
    root.append(d); // inside it: full screen shows only what's in there
    me.draw();
    d.showModal();
    return me;
  }
  const choice = (ico, name, hint, fn, disabled) => el('button', { type: 'button', class: 'dk-choice', disabled: !!disabled, onclick: fn }, [el('span', { class: 'dk-ci' }, [svg(ico, 20)]), el('span', { class: 't' }, [el('b', { text: name }), hint ? el('span', { text: hint }) : null])]);
  const field = (label, ctl, hint) => el('label', { class: 'dk-field' }, [el('span', { class: 'l', text: label }), ctl, hint ? el('span', { class: 'h', text: hint }) : null]);
  const group = (label, ctl, hint) => el('div', { class: 'dk-field', role: 'group', 'aria-label': label }, [el('span', { class: 'l', text: label }), ctl, hint ? el('span', { class: 'h', text: hint }) : null]);
  const input = (value, set, props = {}) => { const i = el('input', { class: 'field', type: 'text', value: value || '', autocomplete: 'off', ...props }); i.onchange = () => set(i.value); return i; };
  const select = (list, value, set) => { const s = el('select', { class: 'field' }, list.map(([v, l]) => el('option', { value: v, text: l }))); s.value = value; s.onchange = () => set(s.value); return s; };
  const range = (value, min, max, set) => { const out = el('output', { text: `${value}%` }), i = el('input', { type: 'range', min: String(min), max: String(max), value: String(value) }); i.oninput = () => { out.textContent = `${i.value}%`; }; i.onchange = () => set(Number(i.value)); return el('span', { class: 'dk-range' }, [i, out]); };

  const find = (id) => { for (const s of spaces()) for (const p of s.pages || []) for (const t of p.tiles) if (t.id === id) return t; return null; };
  const setTile = (id, fn) => { change(() => { const t = find(id); if (t) fn(t); }); if (dialog) dialog.draw(); };
  function options(id) {
    const t = find(id), a = t.action, act = (patch) => setTile(id, (x) => { x.action = { ...x.action, ...patch }; });
    const opt = (list, value, none, name) => [['', none], ...list.map((x) => [x.id, x.name]), ...(value && !list.some((x) => x.id === value) ? [[value, name || value]] : [])];
    const mix = () => { const now = ((st && st.mix) || []).map((x) => x.name), i = input(a.name, (v) => act({ name: v.trim() }), { list: 'dk-mix', placeholder: tr('App name, such as Spotify') }); return [field(tr('App'), i, now.length ? tr('Playing sound now: {apps}', { apps: now.join(', ') }) : tr('Start the app’s sound once to see its name here.')), el('datalist', { id: 'dk-mix' }, now.map((n) => el('option', { value: n })))]; };
    switch (a.k) {
      case 'keys': return [group(tr('Shortcut'), comboPick(a.combo, (c) => act({ combo: c })))];
      case 'text': { const ta = el('textarea', { class: 'field', rows: '4', maxlength: '4000', placeholder: tr('Text') }); ta.value = a.text || ''; ta.onchange = () => act({ text: ta.value }); const s = sw((v) => act({ enter: v })); s.checked = !!a.enter; return [field(tr('Text'), ta), el('label', { class: 'dk-check' }, [el('span', { text: tr('Press Return after it') }), s])]; }
      case 'macro': return [steps(id, a)];
      case 'volume': return a.what === 'up' || a.what === 'down' ? [field(tr('Step'), range(a.step, 1, 25, (v) => act({ step: v })))] : a.what === 'set' ? [field(tr('Level'), range(a.level, 0, 100, (v) => act({ level: v })))] : [];
      case 'output': case 'input': { const list = (st && st[a.k === 'output' ? 'outputs' : 'inputs']) || []; return [field(a.k === 'output' ? tr('Output') : tr('Input'), select(opt(list, a.id, a.k === 'output' ? tr('The next one, in turn') : tr('Choose a microphone'), a.name), a.id, (v) => act({ id: v, name: (list.find((x) => x.id === v) || {}).name || '' })))]; }
      case 'bt': { if (['on', 'off', 'toggle'].includes(a.what)) return []; const list = (st && st.bt && st.bt.devices) || []; return [field(tr('Device'), select(opt(list, a.id, tr('Choose a paired device'), a.name), a.id, (v) => setTile(id, (x) => { const d = list.find((y) => y.id === v); x.action = { ...x.action, id: v, name: d ? d.name : '' }; if (d && !x.label) x.label = d.name; })), tr('Pair it in the system’s Bluetooth settings first.'))]; }
      case 'bright': case 'slider': {
        const out = [];
        if (a.k === 'bright' || a.what === 'bright') out.push(field(tr('Display'), select(opt((st && st.displays) || [], a.display, tr('All displays')), a.display, (v) => act({ display: v }))));
        if (a.k === 'bright' && a.what === 'set') out.push(field(tr('Level'), range(a.level, 0, 100, (v) => act({ level: v }))));
        return a.k === 'slider' && a.what === 'app' ? [...out, ...mix()] : out;
      }
      case 'mix': return mix();
      case 'app': if (!apps) send({ t: 'deck.apps' }); return [field(tr('App'), select(opt(apps || [], a.id, apps ? tr('Choose an app') : tr('Loading apps…'), a.name), a.id, (v) => setTile(id, (x) => { const p = apps.find((y) => y.id === v); if (p) { x.action = { k: 'app', id: p.id, name: p.name }; if (!x.label) x.label = p.name; } })))];
      case 'spotify': return a.what === 'play' ? [field(tr('Playlist, album or song'), input(a.uri, (v) => act({ uri: v }), { placeholder: 'https://open.spotify.com/playlist/…', dir: 'ltr' }), tr('In Spotify: Share › Copy link, then paste it here.'))] : [];
      case 'url': return [field(tr('Address'), input(a.url, (v) => act({ url: v }), { placeholder: 'https://', inputmode: 'url', dir: 'ltr' }), tr('Only http and https addresses.'))];
      case 'open': case 'script': return [group(a.k === 'script' ? tr('Script') : tr('File or folder'), el('span', { text: filed.get(id) ? '✓' : '—' }), tr('Set this one up on {name}’s Deck page.', { name: pcName() }))];
      case 'obs': { if (!['scene', 'mute'].includes(a.what)) return []; const o = st && st.obs, list = ((o && (a.what === 'scene' ? o.scenes : o.inputs)) || []).map((n) => ({ id: n, name: n })); return [field(a.what === 'scene' ? tr('Scene') : tr('Source'), select(opt(list, a.name, !o || !o.on ? tr('Open OBS Studio to choose') : a.what === 'scene' ? tr('Choose a scene') : tr('Choose a source')), a.name || '', (v) => act({ name: v })))]; }
      case 'widget':
        if (a.what === 'agents' || a.what === 'quota') return [field(tr('Agent'), select([['', tr('All of them')], ['claude', 'Claude Code'], ['codex', 'Codex']], a.tool || '', (v) => act({ tool: v })))];
        if (a.what === 'build') return [field(tr('Repository'), input(a.repo, (v) => act({ repo: v }), { placeholder: tr('owner/repository or its GitHub link'), dir: 'ltr' })), field(tr('Branch'), input(a.branch, (v) => act({ branch: v.trim() }), { placeholder: tr('Every branch'), dir: 'ltr' }))];
        return [];
      case 'nav':
        if (a.what === 'page') { const s = spaces().find((x) => (x.pages || []).some((p) => p.tiles.some((y) => y.id === id))) || space(); return [field(tr('Page'), select([['', tr('Choose a page')], ...s.pages.map((x) => [x.id, x.name])], a.to || '', (v) => act({ to: v })))]; }
        if (a.what === 'space') return [field(tr('Space'), select([['', tr('Choose a space')], ...spaces().map((x) => [x.id, x.name])], a.to || '', (v) => act({ to: v })))];
        return [];
      default: return [];
    }
  }
  // A shortcut: its modifiers and key picked (a phone has no keys to press), or pressed on a keyboard.
  const KEYS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => [`Key${c}`, c]).concat([...'0123456789'].map((c) => [`Digit${c}`, c]), ['Enter', 'Escape', 'Tab', 'Space', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Minus', 'Equal', 'Comma', 'Period', 'Slash', 'Backquote', 'BracketLeft', 'BracketRight', 'Semicolon', 'Quote', 'Backslash'].map((k) => [k, KEY_NAME[k] || { Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backquote: '`', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backslash: '\\' }[k] || k]), Array.from({ length: 24 }, (_, i) => [`F${i + 1}`, `F${i + 1}`]));
  function comboPick(combo, set) {
    const parts = M.combo(combo).split('+').filter(Boolean), key = parts.find((p) => !M.MODS.includes(p)) || '';
    let mods = parts.filter((p) => M.MODS.includes(p));
    const put = (k) => set(M.combo([...M.MODS.filter((m) => mods.includes(m)), ...(k ? [k] : [])].join('+')));
    const names = mac ? [['Mod', '⌘'], ['Ctrl', '⌃'], ['Alt', '⌥'], ['Shift', '⇧']] : [['Mod', 'Ctrl'], ['Alt', 'Alt'], ['Shift', 'Shift'], ['Meta', 'Win']];
    const rec = btn(tr('Record'), () => { rec.dkOn = !rec.dkOn; rec.textContent = rec.dkOn ? tr('Press the keys…') : tr('Record'); }, 'small');
    rec.onkeydown = (e) => { if (!rec.dkOn) return; e.preventDefault(); e.stopPropagation(); if (/^(Control|Alt|Shift|Meta)/.test(e.code)) return; set(M.combo([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', e.code].filter(Boolean).join('+'))); };
    return el('div', { class: 'dk-combo', dir: 'ltr' }, [
      ...names.map(([m, l]) => chip(l, mods.includes(m), () => { mods = mods.includes(m) ? mods.filter((x) => x !== m) : [...mods, m]; put(key); })),
      select([['', '—'], ...KEYS, ...(key && !KEYS.some(([k]) => k === key) ? [[key, key]] : [])], key, put), kit.mobile ? null : rec,
    ]);
  }
  function steps(id, a) {
    const list = a.steps || [], set = (fn) => setTile(id, (x) => fn(x.action.steps));
    return group(tr('Steps'), el('div', { class: 'dk-steps' }, [
      ...list.map((s, i) => {
        const x = s.action, upd = (patch) => set((v) => { v[i].action = { ...v[i].action, ...patch }; });
        const w = el('input', { class: 'field dk-wait', type: 'number', min: '0', max: '10000', step: '50', value: String(s.wait), 'aria-label': tr('Pause before it, in milliseconds') });
        w.onchange = () => set((v) => { v[i].wait = Number(w.value) || 0; });
        const own = x.k === 'keys' ? comboPick(x.combo, (c) => upd({ combo: c })) : x.k === 'text' ? input(x.text, (v) => upd({ text: v }), { placeholder: tr('Text') }) : x.k === 'url' ? input(x.url, (v) => upd({ url: v }), { placeholder: 'https://', dir: 'ltr' })
          : x.k === 'app' ? (apps || send({ t: 'deck.apps' }), select([['', tr('Choose an app')], ...(apps || []).map((p) => [p.id, p.name]), ...(x.id && !(apps || []).some((p) => p.id === x.id) ? [[x.id, x.name]] : [])], x.id, (v) => upd({ id: v, name: ((apps || []).find((p) => p.id === v) || {}).name || '' }))) : null;
        return el('div', { class: 'dk-step' }, [
          el('div', { class: 'dk-sh' }, [el('b', { text: nameOf(x) || tr('Nothing') }), el('span', { class: 'h', text: tr('Wait') }), w, el('span', { class: 'h', text: 'ms' }),
            i ? el('button', { type: 'button', class: 'dk-ib', 'aria-label': tr('Earlier'), onclick: () => set((v) => { v.splice(i - 1, 0, v.splice(i, 1)[0]); }) }, ['↑']) : null,
            el('button', { type: 'button', class: 'dk-ib', 'aria-label': tr('Remove'), onclick: () => set((v) => { v.splice(i, 1); }) }, ['✕'])]), own]);
      }),
      list.length ? null : el('span', { class: 'h', text: tr('No steps yet.') }),
      list.length < 20 ? btn(tr('Add a step…'), () => picker(null, (na) => { change(() => { find(id).action.steps.push({ action: na, wait: 0 }); }); tileDialog(id); }, true, () => tileDialog(id)), 'small') : null,
    ]));
  }

  function tileDialog(id) {
    selId = id;
    if (grid) for (const [k, n] of grid.nodes) n.classList.toggle('sel', k === id);
    const heavy = (find(id) || { action: {} }).action;
    const me = open(tr('Tile'), (close) => {
      const t = find(id);
      if (!t) return [];
      const a = t.action, x = C.entry(a);
      const change1 = choice(M.symbolOf(a) || 'none', x ? text(x.name) : tr('Choose an action'), x ? text(x.desc) : '', () => picker(a, (na, ne) => { change(() => { const v = find(id); v.action = na; if (ne.wide && v.w === 1 && M.fits(page(), v.x, v.y, 2, 1, id)) v.w = 2; }); tileDialog(id); }, false, () => tileDialog(id)));
      change1.append(el('span', { class: 'act', text: tr('Change') }));
      const p = page(), here = p.tiles.some((v) => v.id === id);
      return [change1, ...options(id),
        field(tr('Label'), input(t.label, (v) => setTile(id, (y) => { y.label = v; }), { maxlength: '40', placeholder: nameOf(a) })),
        group(tr('Symbol'), el('div', { class: 'dk-syms' }, ['', ...M.SYMBOLS.filter((s) => s !== 'none')].map((s) => el('button', { type: 'button', class: `dk-sym${t.icon === s ? ' on' : ''}`, 'aria-label': s || tr('The action’s own'), title: s || tr('The action’s own'), onclick: () => setTile(id, (y) => { y.icon = s; }) }, [svg(s || M.symbolOf(a) || 'none', 18)])))),
        field(tr('Or an emoji'), input(t.icon && !M.SYMBOLS.includes(t.icon) ? t.icon : '', (v) => setTile(id, (y) => { y.icon = v.trim(); }), { maxlength: '16' })),
        group(tr('Colour'), el('div', { class: 'dk-colors' }, M.COLORS.map((c) => el('button', { type: 'button', class: `dk-color${c === t.color ? ' on' : ''}`, 'aria-label': c, style: `background:${c}`, onclick: () => setTile(id, (y) => { y.color = c; }) })))),
        here ? group(tr('Size'), el('div', { class: 'dk-chips wrap' }, [[1, 1], [2, 1], [1, 2], [2, 2], [3, 1], [4, 1], [3, 2], [4, 2]].filter(([w, h]) => (w === t.w && h === t.h) || M.fits(p, t.x, t.y, w, h, id)).map(([w, h]) => chip(`${w}×${h}`, w === t.w && h === t.h, () => { change(() => { full = M.resize(full, id, w, h); }); me.draw(); })))) : null,
        el('div', { class: 'dk-btns' }, [
          here && M.free(p, 1, 1) ? btn(tr('Duplicate'), () => { close(); change(() => { const f = M.free(page(), t.w, t.h), g = f || M.free(page(), 1, 1); if (g) page().tiles.push({ ...copyOf(t), id: M.newId(), ...g, ...(f ? {} : { w: 1, h: 1 }) }); }); }, 'small') : null,
          btn(tr('Delete'), () => { close(); change(() => { for (const s of spaces()) for (const q of s.pages || []) q.tiles = q.tiles.filter((v) => v.id !== id); }); }, 'small danger'),
        ])];
    }, { asks: { ...(heavy.k === 'obs' ? { obs: true } : {}), ...(heavy.k === 'mix' || heavy.what === 'app' ? { mix: true } : {}) },
      apps: () => me.draw(), state: () => { if (!me.fed) { me.fed = true; if (!me.el.contains(document.activeElement) || !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) me.draw(); } } });
    ask();
    return me;
  }
  function pageDialog() {
    const me = open(tr('Page'), (close) => {
      const s = space(), p = page(), i = s.pages.indexOf(p), short = full.orient === 'portrait' ? p.cols : p.rows;
      const move = (by) => { change(() => { const v = space().pages; v.splice(i + by, 0, v.splice(i, 1)[0]); }); me.draw(); };
      return [field(tr('Name'), input(p.name, (v) => change(() => { page().name = v; }), { maxlength: '30' })),
        group(full.orient === 'portrait' ? tr('Columns') : tr('Rows'), seg([2, 3, 4].map((n) => [n, String(n)]), () => short, (n) => { change(() => { Object.assign(page(), M.fit(n, full.orient)); }); me.draw(); }), tr('A smaller grid cuts tiles past its edge, and removes those that start past it.')),
        el('div', { class: 'dk-btns' }, [i > 0 ? btn(tr('Earlier'), () => move(-1), 'small') : null, i < s.pages.length - 1 ? btn(tr('Later'), () => move(1), 'small') : null,
          s.pages.length > 1 ? btn(tr('Delete page'), () => { close(); change(() => { const v = space(); v.pages = v.pages.filter((x) => x.id !== p.id); pageId = ''; }); }, 'small danger') : null])];
    });
  }
  function spaceDialog() {
    open(tr('Space'), (close) => { const s = space(); return [field(tr('Name'), input(s.name, (v) => change(() => { space().name = v; }), { maxlength: '30' })),
      spaces().length > 1 ? el('div', { class: 'dk-btns' }, [btn(tr('Delete space'), () => { close(); change(() => { full.spaces = spaces().filter((x) => x.id !== s.id); spaceId = ''; pageId = ''; }); }, 'small danger')]) : null]; });
  }

  // The actions by group, found by name; what this computer can't do says why.
  function picker(current, onPick, forStep, back) {
    const list = C.ENTRIES.filter((x) => !x.local && !(forStep && (x.device || ['slider', 'macro'].includes(x.action.k))));
    const curId = current ? (C.entry(current) || {}).id : '';
    let q = '', g = '', took = false;
    const out = el('div', { class: 'dk-pick' });
    const paint = () => {
      const w = q.toLowerCase().split(/\s+/).filter(Boolean), hits = list.filter((x) => (w.length ? w.every((v) => `${text(x.name)} ${text(x.desc)} ${dt(C.GROUPS.find((y) => y.id === x.group).name)}`.toLowerCase().includes(v)) : !g || x.group === g));
      out.replaceChildren(...C.GROUPS.flatMap((y) => { const its = hits.filter((x) => x.group === y.id); return its.length ? [el('h3', { text: dt(y.name) }), ...its.map((x) => {
        const av = C.available(x, caps, platform), ok = av.ok && (x.device || can.includes(x.action.k));
        const c = choice(M.symbolOf(x.action) || 'none', text(x.name), ok ? text(x.desc) : dt(av.why || 'Not on this computer'), () => { took = true; me.close(); onPick(M.action(copyOf(x.action)), x); }, !ok);
        c.classList.toggle('on', x.id === curId);
        return c;
      })] : []; }));
      if (!hits.length) out.append(el('p', { class: 'dk-tip', text: tr('No action matches “{q}”.', { q }) }));
    };
    const find1 = el('input', { type: 'search', class: 'field', placeholder: tr('Search actions'), 'aria-label': tr('Search actions') });
    find1.oninput = () => { q = find1.value; paint(); };
    const groups = el('div', { class: 'dk-chips' });
    const paintG = () => groups.replaceChildren(...[['', tr('All')], ...C.GROUPS.filter((y) => list.some((x) => x.group === y.id)).map((y) => [y.id, dt(y.name)])].map(([id, n]) => chip(n, g === id, () => { g = id; q = find1.value = ''; paintG(); paint(); })));
    const me = open(forStep ? tr('Add a step') : current ? tr('Change action') : tr('New tile'), () => { paintG(); paint(); return [el('div', { class: 'dk-find' }, [find1, groups]), out]; }, { done: tr('Cancel') });
    const closed = me.el.onclose;
    me.el.onclose = () => { closed(); if (!took && back) back(); };
  }

  // ---- the window space ----
  let picked = []; // the apps picked, in order: keys
  let several = false; // taps add and take out
  let display = ''; // the display shown
  let one = null; // the window picked on the display
  let lifting = null; // an app or window under the finger
  let lastSet = null; // what was arranged last, for Save
  const zoneCss = (z) => `left:${(z.x / 12) * 100}%;top:${(z.y / 12) * 100}%;width:${(z.w / 12) * 100}%;height:${(z.h / 12) * 100}%`;
  const mini = (zones) => el('span', { class: 'dk-mini', 'aria-hidden': 'true' }, zones.map((z) => el('i', { style: zoneCss(z) })));
  // Where a drop at x, y (fractions) puts a window: a corner a quarter, a side a half, the middle all of it.
  function snap(x, y) {
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    const l = x < 0.3, r = x > 0.7, t = y < 0.3, b = y > 0.7;
    return { x: r ? 6 : 0, y: b ? 6 : 0, w: l || r ? 6 : 12, h: t || b ? 6 : 12 };
  }
  const z4 = (list) => list.map(([x, y, w, h]) => ({ x, y, w, h }));
  const Q = [[0, 0, 6, 6], [6, 0, 6, 6], [0, 6, 6, 6], [6, 6, 6, 6]], SIX = [[0, 0, 4, 6], [4, 0, 4, 6], [8, 0, 4, 6], [0, 6, 4, 6], [4, 6, 4, 6], [8, 6, 4, 6]];
  const MADE = {
    1: [[[0, 0, 12, 12]], [[0, 0, 6, 12]], [[6, 0, 6, 12]], [[2, 1, 8, 10]]],
    2: [[[0, 0, 6, 12], [6, 0, 6, 12]], [[0, 0, 8, 12], [8, 0, 4, 12]], [[0, 0, 4, 12], [4, 0, 8, 12]], [[0, 0, 12, 6], [0, 6, 12, 6]]],
    3: [[[0, 0, 4, 12], [4, 0, 4, 12], [8, 0, 4, 12]], [[0, 0, 6, 12], [6, 0, 6, 6], [6, 6, 6, 6]], [[0, 0, 6, 6], [0, 6, 6, 6], [6, 0, 6, 12]], Q, [[0, 0, 12, 6], [0, 6, 6, 6], [6, 6, 6, 6]]],
    4: [Q, [[0, 0, 3, 12], [3, 0, 3, 12], [6, 0, 3, 12], [9, 0, 3, 12]], [[0, 0, 6, 12], [6, 0, 6, 4], [6, 4, 6, 4], [6, 8, 6, 4]]],
    5: [[[0, 0, 4, 6], [4, 0, 4, 6], [8, 0, 4, 6], [0, 6, 6, 6], [6, 6, 6, 6]], [[0, 0, 6, 12], [6, 0, 3, 6], [9, 0, 3, 6], [6, 6, 3, 6], [9, 6, 3, 6]]],
    6: [SIX, [[0, 0, 6, 4], [6, 0, 6, 4], [0, 4, 6, 4], [6, 4, 6, 4], [0, 8, 6, 4], [6, 8, 6, 4]]],
  };
  const appIcon = (a, size) => (a.icon ? el('img', { class: 'dk-app-i', src: a.icon, alt: '', draggable: 'false', style: `width:${size}px;height:${size}px` }) : el('span', { class: 'dk-app-i letter', style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.45)}px`, text: (a.name || '?').slice(0, 1).toUpperCase() }));

  function drawWindows() {
    const box = el('div', { class: 'dk-wins' });
    const y = root.scrollTop;
    stage.className = 'dk-stage win';
    if (caps.windows === false || !wins) { stage.replaceChildren(el('div', { class: 'card empty', text: caps.windows === false ? tr('Not on this computer') : tr('Loading windows…') })); return; }
    const all = wins.apps || [], ds = wins.displays || [], known = wins.known || [];
    const by = (k) => all.find((a) => a.key === k);
    picked = picked.filter(by);
    const windowOf = (a) => { const w = a.windows || []; return w.find((x) => one && x.wid === one) || w.find((x) => x.wid === wins.front) || w.find((x) => !x.min) || w[0]; };
    if (one && !all.some((a) => a.windows.some((w) => w.wid === one))) one = null;
    const d = ds.find((x) => x.id === display) || ds.find((x) => x.main) || ds[0];
    if (!d) { stage.replaceChildren(el('div', { class: 'card empty', text: wins.why ? dt(wins.why) : tr('Not on this computer') })); return; }
    const place = (wid, zone, to = d.id) => { haptic(); send({ t: 'deck.place', wid, display: to, ...(zone ? { zone } : {}) }); picked = []; one = null; several = false; drawWindows(); };
    const op = (what) => { haptic(); send({ t: 'deck.place', wid: one, op: what }); one = null; drawWindows(); };

    // The display, its windows where they are: one is tapped to choose it, or dragged to a place.
    const pic = el('div', { class: 'dk-screen', style: `aspect-ratio:${Math.max(0.5, Math.min(3, d.w / d.h || 1.6))}`, 'aria-label': d.name });
    const ghost = el('div', { class: 'dk-ghost' });
    ghost.hidden = true;
    const desks = (wins.desks || []).filter((x) => !x.display || x.display === d.id), deskCan = wins.deskCan || {};
    const lift = (n, get) => {
      n.style.touchAction = 'none';
      n.onpointerdown = (e) => { if (e.button) return; n.setPointerCapture(e.pointerId); lifting = { x: e.clientX, y: e.clientY, on: false }; };
      const target = (e) => { const r = pic.getBoundingClientRect(); return snap((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); };
      const deskAt = (e) => { const hit = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.dataset && x.dataset.desk); return hit && deskCan.move ? hit.dataset.desk : ''; };
      n.onpointermove = (e) => {
        if (!lifting || (!lifting.on && Math.hypot(e.clientX - lifting.x, e.clientY - lifting.y) < 8)) return;
        lifting.on = true;
        n.classList.add('moving');
        n.style.transform = `translate(${e.clientX - lifting.x}px, ${e.clientY - lifting.y}px)`;
        const z = target(e);
        ghost.hidden = !z;
        if (z) ghost.style.cssText = zoneCss(z);
      };
      const end = () => { const was = lifting; lifting = null; n.classList.remove('moving'); n.style.transform = ''; ghost.hidden = true; return was; };
      n.onpointercancel = end;
      n.onpointerup = (e) => {
        const was = end();
        if (!was || !was.on) return;
        n.dkMoved = true;
        setTimeout(() => { n.dkMoved = false; }, 50);
        const desk = deskAt(e), wid = get(), z = target(e);
        if (desk && wid) { haptic(); send({ t: 'deck.place', wid, desk }); setTimeout(askWins, 500); } else if (z && wid) place(wid, z);
      };
    };
    const order = all.flatMap((a) => a.windows.map((w) => ({ a, w }))).filter(({ w }) => w.f && w.display === d.id && !w.min);
    for (const { a, w } of [...order].reverse()) {
      const n = el('button', { type: 'button', class: `dk-win${w.wid === one || picked.includes(a.key) ? ' on' : ''}`, 'aria-label': `${a.name}: ${w.title || ''}`, title: w.title || a.name, style: `left:${w.f[0] * 100}%;top:${w.f[1] * 100}%;width:${w.f[2] * 100}%;height:${w.f[3] * 100}%` }, [appIcon(a, 26)]);
      n.onclick = () => { if (n.dkMoved) return; if (several) return pickApp(a.key); one = one === w.wid ? null : w.wid; picked = one ? [a.key] : []; return drawWindows(); };
      lift(n, () => w.wid);
      pic.append(n);
    }
    pic.append(ghost);
    const pickApp = (k) => { if (several) picked = picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k].slice(-6); else picked = picked.includes(k) && !one ? [] : [k]; one = null; drawWindows(); };

    // The apps: a tap picks one (Select: several), a drag onto the display puts its window there.
    const row = el('div', { class: 'dk-apps' }, all.map((a) => {
      const n = el('button', { type: 'button', class: `dk-app${picked.includes(a.key) ? ' on' : ''}${a.min ? ' min' : ''}`, 'aria-pressed': String(picked.includes(a.key)), title: a.name }, [appIcon(a, 38), el('span', { text: a.name }), picked.length > 1 && picked.includes(a.key) ? el('i', { text: String(picked.indexOf(a.key) + 1) }) : null]);
      n.onclick = () => { if (!n.dkMoved) pickApp(a.key); };
      lift(n, () => (windowOf(a) || {}).wid);
      return n;
    }));

    const sp = space(), kids = [];
    if (ds.length > 1) kids.push(el('div', { class: 'dk-chips' }, ds.map((x) => chip(x.name, x.id === d.id, () => { display = x.id; drawWindows(); }, 'display'))));
    if (desks.length > 1 || (desks.length && deskCan.add)) kids.push(el('div', { class: 'dk-chips' }, [
      ...desks.map((x, i) => { const c = chip(x.name || tr('Desktop {n}', { n: i + 1 }), x.on, () => { haptic(); send({ t: 'deck.place', desk: x.id }); setTimeout(askWins, 700); }, 'windows'); if (!x.on) c.dataset.desk = x.id; return c; }),
      deskCan.add ? chip('+', false, () => { send({ t: 'deck.place', desk: 'new' }); setTimeout(askWins, 700); }) : null]));
    kids.push(pic, row);

    const chosen = picked.map(by), w1 = chosen.length === 1 ? windowOf(chosen[0]) : null;
    const bar1 = el('div', { class: 'dk-btns' });
    bar1.append(btn(tr('Select several'), () => { several = !several; one = null; if (!several) picked = picked.slice(0, 1); drawWindows(); }, `small${several ? ' primary' : ''}`));
    if (w1) {
      one = w1.wid;
      if (w1.min) bar1.append(btn(tr('Restore'), () => { haptic(); send({ t: 'deck.place', wid: w1.wid, restore: true }); picked = []; one = null; drawWindows(); }, 'small'));
      else bar1.append(btn(tr('Minimize'), () => op('min'), 'small'), btn(nameOf({ k: 'win', what: 'max' }), () => op('max'), 'small'));
      for (const x of ds) if (x.id !== (w1.display || d.id)) bar1.append(btn(`→ ${x.name}`, () => place(w1.wid, null, x.id), 'small'));
      bar1.append(btn(nameOf({ k: 'win', what: 'close' }), () => op('close'), 'small danger'));
    }
    kids.push(bar1);
    if (w1 && chosen[0].windows.length > 1) kids.push(el('div', { class: 'dk-chips wrap' }, chosen[0].windows.map((w) => chip(w.title || chosen[0].name, w.wid === one, () => { one = w.wid; if (w.display) display = w.display; drawWindows(); }))));
    if (chosen.length) {
      const own = (sp.layouts || []).map((l) => l.zones).filter((z) => z.length === chosen.length), made = z4x(MADE[chosen.length] || []), seen = new Set();
      kids.push(el('div', { class: 'dk-layouts' }, [...own, ...made].filter((z) => { const k = JSON.stringify(z); return !seen.has(k) && seen.add(k); }).map((z) => el('button', { type: 'button', 'aria-label': tr('Layout'), onclick: () => {
        haptic();
        const items = chosen.map((a, i) => ({ key: a.key, wid: (windowOf(a) || {}).wid || 0, zone: z[i] })).filter((x) => x.zone);
        send({ t: 'deck.arrange', display: d.id, items });
        lastSet = { display: d.id, items: chosen.map((a, i) => ({ key: a.key, name: a.name, zone: z[i] })).filter((x) => x.zone) };
        picked = []; one = null; several = false;
        drawWindows();
      } }, [mini(z)]))));
    } else kids.push(el('p', { class: 'dk-tip', text: `${tr('Tap an app, then a layout.')} ${tr('Or drag an app to a corner, side or the middle.')}` }));
    const sets = sp.sets || [];
    if (sets.length || lastSet) kids.push(el('div', { class: 'dk-sets' }, [el('div', { class: 'dk-hd2', text: tr('Saved sets') }),
      lastSet ? btn(tr('Save'), () => { const x = lastSet; lastSet = null; change(() => { const s = space(); s.sets = [...(s.sets || []), { id: M.newId('w'), ...x }]; }); }, 'small') : null,
      ...sets.map((x) => el('div', { class: 'dk-set' }, [
        el('button', { type: 'button', class: 'dk-choice', onclick: () => { haptic(); send({ t: 'deck.arrange', display: ds.some((v) => v.id === x.display) ? x.display : d.id, items: x.items.map((it) => ({ key: it.key, zone: it.zone })) }); } }, [mini(x.items.map((it) => it.zone)), el('span', { class: 'dk-icons' }, x.items.map((it) => appIcon(by(it.key) || known.find((k) => k.key === it.key) || it, 22))), el('span', { class: 't' }, [el('b', { text: x.name || x.items.map((it) => it.name).join(', ') })])]),
        editing ? btn(tr('Remove'), () => change(() => { const s = space(); s.sets = s.sets.filter((v) => v.id !== x.id); }), 'small danger') : null]))]));
    box.append(...kids);
    const scroll = stage.querySelector('.dk-apps'), sx = scroll ? scroll.scrollLeft : 0;
    stage.replaceChildren(box);
    row.scrollLeft = sx;
    root.scrollTop = y;
    paintLook(box);
    box.style.background = '';
  }
  const z4x = (list) => list.map(z4);

  return { build, on, left: () => { if (big) setBig(false); } };
};
