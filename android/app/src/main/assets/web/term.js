// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's terminal on this phone: the Terminal page, and full screen (Term.kt, Term.swift). xterm.js draws it and knows
// its codes; here is what a phone adds: tabs, typing with its keyboard, a bar with the keys that has not (Ctrl, Alt, Esc, Tab,
// the arrows …), a finger to scroll, hold to select, two to size the text.
// To the app (TD.send): term.* as docs/protocol.md has them, for the computer, and tui.* for the app itself:
//   tui.ids {ids}  tui.copy {text}  tui.paste  tui.ssh  tui.size {size}  tui.keys {open}
// From it (tdRecv): term.*, and tui.state {connected, name, can: {on, allowed, ssh: {user, host, port}}?, ids, full, light, size, keys, again}, tui.paste {text}, tui.nossh
'use strict';
(() => {
  const TD = window.TD;
  const $ = (id) => document.getElementById(id);
  const t = (text, vars) => (TD && TD.tr ? TD.tr(text, JSON.stringify(vars || {})) : text.replace(/\{(\w+)\}/g, (x, k) => (vars && k in vars ? vars[k] : x)));
  const send = (o) => TD.send(JSON.stringify(o));
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const I = {
    term: 'M5 7l5 5-5 5M12.5 17.5H19', plus: 'M12 5v14M5 12h14', x: 'M5 5l14 14M19 5L5 19', more: 'M5 12h.01M12 12h.01M19 12h.01',
    full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', small: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
    kbd: 'M3 6.5h18v11H3zM6.5 10h.01M10 10h.01M13.500 10h.01M17 10h.01M7.500 14h9',
    chev: 'M6 9.500l6 6 6-6', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', left: 'M19 12H5M11 6l-6 6 6 6', right: 'M5 12h14M13 6l6 6-6 6',
    paste: 'M9 4.500H6.500v15.500h11V4.500H15M9 3h6v3.500H9z', out: 'M13 5h6v6M19 5l-8 8M17 14v5H5V7h5', copy: 'M9 9h10v11H9zM15 9V4H5v11h4', size: 'M4 18l5-12 5 12M5.800 14h6.400M15 18l2.800-7 2.800 7M16 15.800h3.600',
  };
  const DARK = { background: '#0b0b0d', foreground: '#e8e8ed', cursor: '#e8e8ed', cursorAccent: '#0b0b0d', selectionBackground: '#0a84ff66', black: '#2b2b30', red: '#ff6961', green: '#4cd964', yellow: '#ffd60a', blue: '#4aa3ff', magenta: '#d086f5', cyan: '#5ad7e6', white: '#d8d8dd', brightBlack: '#7d7d86', brightRed: '#ff8a83', brightGreen: '#7ee78f', brightYellow: '#ffe45c', brightBlue: '#7fbfff', brightMagenta: '#e0a8fa', brightCyan: '#8be8f2', brightWhite: '#ffffff' };
  const LIGHT = { background: '#ffffff', foreground: '#1c1c1e', cursor: '#1c1c1e', cursorAccent: '#ffffff', selectionBackground: '#0a84ff44', black: '#1c1c1e', red: '#c4231a', green: '#1d7d34', yellow: '#8a6100', blue: '#0060c7', magenta: '#9132b8', cyan: '#0b7285', white: '#8e8e93', brightBlack: '#6c6c72', brightRed: '#d9362c', brightGreen: '#2b9546', brightYellow: '#a07200', brightBlue: '#1f7ae0', brightMagenta: '#a94fce', brightCyan: '#148a9f', brightWhite: '#3a3a3c' };

  let st = { connected: false, name: '', can: null, ids: [], full: false, light: false, size: 13 };
  let all = []; // {id, term, box, name, state: 'opening'|'wait'|'on'|'end', why, text}
  let cur = null;
  let size = 13;
  let known = false; // the app has said how things are
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = (s) => btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join(''));
  const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  // ---- the shells ----
  function make(id) {
    const box = document.createElement('div');
    box.className = 'one';
    $('terms').append(box);
    const term = new window.Terminal({
      fontSize: size, fontFamily: 'ui-monospace, Menlo, "Roboto Mono", "Droid Sans Mono", monospace', theme: st.light ? LIGHT : DARK, scrollback: 5000, cursorBlink: false,
      cursorInactiveStyle: 'block', minimumContrastRatio: st.light ? 3 : 1, allowProposedApi: true, macOptionIsMeta: true, scrollbar: { showScrollbar: false },
    });
    term.open(box);
    const one = { id, term, box, name: '', state: 'opening', why: '', text: '' };
    term.onData((d) => give(one, d)); // its answers to programs, a paste, the mouse
    term.onBinary((d) => one.state === 'on' && send({ t: 'term.in', id, d: btoa(d) }));
    term.onTitleChange((n) => { one.name = String(n).slice(0, 60); tabs(); });
    term.onSelectionChange(() => { if (one === cur) chip(); });
    all.push(one);
    return one;
  }
  const give = (one, d) => { if (one && one.state === 'on' && d) send({ t: 'term.in', id: one.id, d: b64(d) }); };
  function start(one) {
    one.state = 'opening', one.why = one.text = '';
    send({ t: 'term.open', id: one.id, cols: one.term.cols, rows: one.term.rows });
    show();
  }
  function add() {
    if (!able()) return;
    const one = make(newId());
    pick(one), ids(), fit(), start(one);
  }
  const ids = () => send({ t: 'tui.ids', ids: all.map((x) => x.id) });
  function pick(one) {
    if (cur && cur !== one) cur.term.clearSelection();
    cur = one;
    for (const x of all) x.box.classList.toggle('on', x === one);
    fresh(), fit(), tabs(), show();
  }
  function gone(one, tell) {
    const at = all.indexOf(one);
    if (at < 0) return;
    if (tell) send({ t: 'term.close', id: one.id });
    all.splice(at, 1), one.term.dispose(), one.box.remove(), ids();
    if (cur === one) { cur = null; if (all.length) pick(all[Math.min(at, all.length - 1)]); }
    tabs(), show();
  }
  const able = () => st.connected && st.can && st.can.on;

  function tabs() {
    const at = $('tabs');
    at.textContent = '';
    all.forEach((x, n) => {
      const el = document.createElement('div');
      el.className = 'tab' + (x === cur ? ' on' : '');
      const name = document.createElement('button');
      name.className = 'name', name.textContent = x.name || (all.length > 1 ? `${st.name || t('Terminal')} ${n + 1}` : st.name || t('Terminal'));
      name.setAttribute('role', 'tab'), name.setAttribute('aria-selected', String(x === cur));
      name.onclick = () => pick(x);
      el.append(name);
      if (x === cur) {
        const c = document.createElement('button');
        c.className = 'x', c.innerHTML = svg(I.x), c.setAttribute('aria-label', t('Close')), c.onclick = () => gone(x, true);
        el.append(c);
        requestAnimationFrame(() => el.scrollIntoView({ inline: 'nearest', block: 'nearest' }));
      }
      at.append(el);
    });
    $('b-new').hidden = !able() || all.length >= 6;
  }

  // What's in the terminal's place while there is none: what is missing, and what to do about it.
  function show() {
    const name = st.name || t('the computer');
    let title = '', text = '', label = '', act = null;
    if (!known) title = ' ';
    else if (!st.connected) title = t('Not connected'), text = t('The terminal opens here as soon as a computer is connected.');
    else if (!st.can) title = ' ';
    else if (!st.can.on) title = t('Terminal is off on {name}', { name }), text = t('Turn it on in TwinDesk on {name}: General › Modules › Terminal.', { name });
    else if (!cur) title = t('Terminal on {name}', { name }), label = t('New terminal'), act = add;
    else if (cur.state === 'wait') title = t('Allow this phone on {name}', { name }), text = t('{name} is asking whether this phone may use its terminal. It asks only once.', { name });
    else if (cur.state === 'end' && cur.why === 'not_allowed') title = t('{name} didn’t allow it', { name }), label = t('Try again'), act = () => start(cur);
    else if (cur.state === 'end' && cur.why === 'many') title = t('Too many terminals are open'), text = t('Close one of them first.'), label = t('Try again'), act = () => start(cur);
    else if (cur.state === 'end') title = t('The terminal couldn’t start'), text = cur.text, label = t('Try again'), act = () => start(cur);
    $('say').hidden = !title;
    $('say-title').textContent = title, $('say-text').textContent = text;
    $('say-do').hidden = !act, $('say-do').textContent = label, $('say-do').onclick = act;
    const on = !title && cur;
    $('bar').hidden = !on;
    $('b-kbd').hidden = !on;
    if (!on) chip();
  }

  // ---- its size ----
  let sizing = 0;
  function fit() {
    if (!cur) return;
    const c = cur.term._core._renderService.dimensions.css.cell, r = $('terms').getBoundingClientRect();
    if (!c.width || !c.height || r.width < 20 || r.height < 10) return;
    const cols = Math.max(2, Math.min(500, Math.floor(r.width / c.width))), rows = Math.max(2, Math.min(300, Math.floor(r.height / c.height)));
    if (cols === cur.term.cols && rows === cur.term.rows) return;
    cur.term.resize(cols, rows), cur.term.scrollToBottom();
    clearTimeout(sizing); // the keyboard slides in over many frames: the computer hears where it ended
    const one = cur;
    sizing = setTimeout(() => one.state === 'on' && send({ t: 'term.size', id: one.id, cols: one.term.cols, rows: one.term.rows }), 120);
  }
  function text(n) {
    n = Math.max(7, Math.min(28, Math.round(n)));
    if (n === size) return;
    size = n;
    for (const x of all) x.term.options.fontSize = n;
    fit(), send({ t: 'tui.size', size: n });
  }
  // The room over the phone's keyboard, where the app hasn't made it itself.
  const vv = window.visualViewport;
  function room() {
    document.body.style.height = (vv ? vv.height : innerHeight) + 'px';
    document.body.classList.toggle('wide', innerWidth > innerHeight);
    if (vv && vv.offsetTop) scrollTo(0, 0);
    fit();
  }
  new ResizeObserver(fit).observe($('terms'));
  addEventListener('resize', room);
  if (vv) vv.addEventListener('resize', room), vv.addEventListener('scroll', room);

  // ---- keys ----
  const mods = { ctrl: 0, alt: 0, shift: 0 }; // 0 off, 1 for the next key, 2 until tapped again
  const marks = () => { for (const k of Object.keys(mods)) { const el = document.querySelector(`.k[data-mod=${k}]`); if (el) el.classList.toggle('once', mods[k] === 1), el.classList.toggle('held', mods[k] === 2), el.setAttribute('aria-pressed', String(!!mods[k])); } };
  const used = () => { for (const k of Object.keys(mods)) if (mods[k] === 1) mods[k] = 0; marks(); };
  const CSI = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F', F1: 'P', F2: 'Q', F3: 'R', F4: 'S' };
  const TILDE = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24 };
  function named(key, m) { // a key with a name, as xterm sends it
    const n = 1 + (m.shift ? 1 : 0) + (m.alt ? 2 : 0) + (m.ctrl ? 4 : 0);
    if (CSI[key]) return n > 1 ? `\x1b[1;${n}${CSI[key]}` : (/^F/.test(key) || cur.term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + CSI[key];
    if (TILDE[key]) return `\x1b[${TILDE[key]}${n > 1 ? ';' + n : ''}~`;
    const a = m.alt ? '\x1b' : '';
    if (key === 'Escape') return a + '\x1b';
    if (key === 'Tab') return m.shift ? '\x1b[Z' : a + '\t';
    if (key === 'Enter') return a + '\r';
    if (key === 'Backspace') return a + (m.ctrl ? '\b' : '\x7f');
    return '';
  }
  function plain(c, m) { // a character, with Ctrl and Alt
    if (m.ctrl) {
      const u = c.toUpperCase().charCodeAt(0);
      if (c === ' ' || c === '2') c = '\0';
      else if (c === '?' || c === '8') c = '\x7f';
      else if (c === '/' || c === '7') c = '\x1f';
      else if (c >= '3' && c <= '6') c = String.fromCharCode(0x1b + Number(c) - 3);
      else if (u >= 64 && u < 96) c = String.fromCharCode(u - 64);
    }
    return (m.alt ? '\x1b' : '') + c;
  }
  function put(d) { if (!cur || !d) return; cur.term.clearSelection(), cur.term.scrollToBottom(), give(cur, d); }
  function press(key) { put(named(key, mods)), used(), fresh(); }
  function char(c) { put(plain(mods.shift ? c.toUpperCase() : c, mods)), used(), fresh(); }

  // The phone's keyboard: it writes words, puts them right and takes them back, so what counts is what changed in the field
  // since the last look: so many back, then the new.
  const box = $('in'), PAD = ' '.repeat(8); // something for Backspace to take
  let was = PAD;
  function fresh() { box.value = was = PAD; box.setSelectionRange(PAD.length, PAD.length); }
  function typed() {
    const now = box.value;
    if (now.length > was.length && now.endsWith(was)) { const d = now.slice(0, -was.length); fresh(), put(d.replace(/\r?\n/g, '\r')); return; } // the cursor wasn't at the end
    let n = 0;
    while (n < now.length && n < was.length && now[n] === was[n]) n++;
    if (n && /[\ud800-\udbff]/.test(was[n - 1])) n--; // not between the halves of an emoji
    // All of the padding that one Backspace took (held, it takes words) is one.
    const typedOff = [...was.slice(Math.max(n, PAD.length))].length, off = typedOff + (n < PAD.length ? 1 : 0);
    const more = now.slice(n).replace(/\r?\n/g, '\r');
    was = now;
    const modded = mods.ctrl || mods.alt || mods.shift;
    if (modded && !off && more) { const [c, ...rest] = [...more]; c === '\r' ? press('Enter') : char(c); if (rest.length) put(rest.join('')); return; }
    if (modded && off === 1 && !more) return press('Backspace');
    put('\x7f'.repeat(off) + more);
    if (n < PAD.length || more.includes('\r') || now.length > 400) fresh();
  }
  box.addEventListener('input', typed);
  box.addEventListener('focus', fresh);
  box.addEventListener('paste', (e) => { e.preventDefault(), paste(e.clipboardData.getData('text')); });
  // A real keyboard, and what a phone's sends as keys.
  box.addEventListener('keydown', (e) => {
    if (!cur || e.isComposing || e.keyCode === 229 || e.key === 'Unidentified') return;
    const m = { ctrl: e.ctrlKey || mods.ctrl, alt: e.altKey || mods.alt, shift: e.shiftKey || mods.shift };
    if (e.metaKey || (e.ctrlKey && e.shiftKey)) {
      const k = e.key.toLowerCase();
      if (k === 'c' && cur.term.hasSelection()) e.preventDefault(), copy();
      else if (k === 'v') e.preventDefault(), send({ t: 'tui.paste' });
      return;
    }
    const d = named(e.key, m);
    if (d) { e.preventDefault(), put(d), used(), fresh(); return; }
    if ((e.ctrlKey || e.altKey) && !e.getModifierState('AltGraph') && [...e.key].length === 1) {
      // Option writes signs on a Mac's keyboard: the letter under it is meant.
      const c = e.altKey && /^Key[A-Z]$/.test(e.code) ? e.code[3].toLowerCase() : e.key;
      e.preventDefault(), put(plain(c, m)), used(), fresh();
    }
  });
  const typing = () => document.activeElement === box;
  function keyboard(on) { if (on) { if (!typing()) fresh(); box.focus({ preventScroll: true }), TD.event('keyboard'); } else box.blur(), TD.event('keyboardOff'); }

  // ---- the bar ----
  const ROWS = [
    [['Esc', 'Escape'], ['Tab', 'Tab'], ['Ctrl', '', 0, 'ctrl'], ['Alt', '', 0, 'alt'], [I.left, 'ArrowLeft', 1], [I.up, 'ArrowUp', 1], [I.down, 'ArrowDown', 1], [I.right, 'ArrowRight', 1]],
    [['/'], ['-'], ['|'], ['⇧', '', 0, 'shift'], ['Home', 'Home'], ['End', 'End'], ['PgUp', 'PageUp', 1], ['PgDn', 'PageDown', 1]],
  ];
  const LONG = [['Ctrl C', '\x03'], ['Ctrl D', '\x04'], ['Ctrl Z', '\x1a'], ['Ctrl R', '\x12'], ['Ctrl L', '\x0c'], ['~'], ['`'], ['$'], ['&'], ['*'], ['_'], ['\\'], ['"'], ["'"], ['{'], ['}'], ['['], [']'], ['<'], ['>'], ['Ins', 'Insert'], ['Del', 'Delete', 1],
    ...Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, `F${i + 1}`])];
  const KEYNAME = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
  function keyOf([face, key, again, mod]) {
    const el = document.createElement('button');
    el.className = 'k', el.tabIndex = -1;
    if (KEYNAME[key]) el.innerHTML = svg(face), el.setAttribute('aria-label', KEYNAME[key]); else el.textContent = face;
    if (mod) el.dataset.mod = mod, el.setAttribute('aria-label', { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' }[mod]);
    const go = () => { if (!key) char(face); else if (key < ' ') put(key), used(), fresh(); else press(key); };
    let timer = 0, last = 0, x0 = 0, y0 = 0, down = false;
    const stop = () => { clearTimeout(timer), timer = 0, down = false, el.classList.remove('down'); };
    // mousedown is what would take the phone's keyboard away.
    el.addEventListener('mousedown', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(), down = true, x0 = e.clientX, y0 = e.clientY, el.classList.add('down');
      if (TD.tick) TD.tick();
      if (again) { go(); const more = () => { go(), timer = setTimeout(more, 60); }; timer = setTimeout(more, 400); }
    });
    el.addEventListener('pointermove', (e) => { if (down && !again && Math.hypot(e.clientX - x0, e.clientY - y0) > 12) stop(); });
    el.addEventListener('pointercancel', stop), el.addEventListener('pointerleave', stop);
    el.addEventListener('pointerup', (e) => {
      const was = down;
      stop();
      if (!was || again) return;
      if (!mod) return go();
      const quick = e.timeStamp - last < 350; // twice: it stays down
      last = e.timeStamp, mods[mod] = quick && mods[mod] === 1 ? 2 : mods[mod] ? 0 : 1, marks();
    });
    el.addEventListener('click', (e) => { if (e.detail === 0) mod ? (mods[mod] = mods[mod] ? 0 : 1, marks()) : go(); }); // a screen reader's
    return el;
  }
  for (const [n, r] of [...ROWS, LONG].entries()) {
    const el = document.createElement('div');
    el.className = n === 2 ? 'row long' : 'row';
    el.append(...r.map(keyOf));
    $('bar').append(el);
  }
  // The first row is always there; the others under it once they're asked for, until put away again.
  const toggle = document.createElement('button');
  toggle.id = 'b-rows', toggle.className = 'k', toggle.tabIndex = -1, toggle.innerHTML = svg(I.chev);
  toggle.addEventListener('mousedown', (e) => e.preventDefault());
  toggle.onclick = () => { rows(!$('bar').classList.contains('open')), send({ t: 'tui.keys', open: $('bar').classList.contains('open') }); };
  $('bar').firstChild.append(toggle);
  function rows(open) {
    $('bar').classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open)), toggle.setAttribute('aria-label', open ? t('Fewer keys') : t('More keys'));
    if (!open && mods.shift) mods.shift = 0, marks(); // its key is out of sight
  }
  rows(false);

  // ---- fingers on the terminal ----
  const on = new Map();
  let held = 0, mode = '', from = null, rest = 0, speed = 0, lastAt = 0, rolling = 0, pinch = 0, pinchSize = 0;
  const cell = (x, y) => {
    const c = cur.term._core._renderService.dimensions.css.cell, r = $('terms').getBoundingClientRect(), b = cur.term.buffer.active;
    return { x: Math.max(0, Math.min(cur.term.cols - 1, Math.floor((x - r.left) / c.width))), y: b.viewportY + Math.max(0, Math.min(cur.term.rows - 1, Math.floor((y - r.top) / c.height))) };
  };
  // A program that fills the screen scrolls itself: by the arrows (less), or by a wheel's turn if it takes the mouse (htop, tmux).
  function roll(px, at) {
    const h = cur.term._core._renderService.dimensions.css.cell.height;
    rest += px;
    const lines = Math.trunc(rest / h);
    if (!lines) return;
    rest -= lines * h;
    if (cur.term.modes.mouseTrackingMode === 'none') {
      if (cur.term.buffer.active.type === 'normal') return cur.term.scrollLines(lines);
      return give(cur, named(lines < 0 ? 'ArrowUp' : 'ArrowDown', {}).repeat(Math.min(Math.abs(lines), 20)));
    }
    const el = cur.box.querySelector('.xterm-screen') || cur.box;
    for (let n = Math.min(Math.abs(lines), 10); n-- > 0;) el.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.sign(lines) * 1, deltaMode: 1, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }));
  }
  function word(p) {
    const line = cur.term.buffer.active.getLine(p.y), s = line ? line.translateToString(false) : '';
    let a = p.x, b = p.x;
    const ok = (c) => c && /[^\s"'`()[\]{}<>|;,]/.test(c);
    if (ok(s[a])) { while (ok(s[a - 1])) a--; while (ok(s[b + 1])) b++; }
    return { a: { x: a, y: p.y }, b: { x: b, y: p.y } };
  }
  function select(a, b) {
    if (b.y < a.y || (b.y === a.y && b.x < a.x)) [a, b] = [b, a];
    cur.term.select(a.x, a.y, (b.y - a.y) * cur.term.cols + b.x - a.x + 1);
  }
  const far = () => [...on.values()].reduce((a, b) => Math.hypot(a.x - b.x, a.y - b.y));
  const screen = $('room');
  const ours = (e) => !e.target.closest('#chip');
  screen.addEventListener('mousedown', (e) => { if (ours(e) && e.isTrusted) e.preventDefault(), e.stopPropagation(); }, true);
  for (const k of ['touchstart', 'touchmove', 'touchend']) screen.addEventListener(k, (e) => { if (ours(e)) e.preventDefault(), e.stopPropagation(); }, { capture: true, passive: false });
  screen.addEventListener('pointerdown', (e) => {
    if (!ours(e) || !cur) return;
    e.stopPropagation(), cancelAnimationFrame(rolling);
    screen.setPointerCapture(e.pointerId);
    on.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (on.size === 2) { clearTimeout(held), mode = 'pinch', pinch = far(), pinchSize = size; return; }
    if (on.size > 2) return;
    mode = 'tap', from = { x: e.clientX, y: e.clientY }, rest = speed = 0, lastAt = e.timeStamp;
    if (e.pointerType === 'mouse') { if (e.button === 0) mode = 'mouse'; return; }
    held = setTimeout(() => {
      mode = 'select', from.word = word(cell(from.x, from.y));
      select(from.word.a, from.word.b), chip(), TD.haptic && TD.haptic();
    }, 450);
  }, true);
  screen.addEventListener('pointermove', (e) => {
    const p = on.get(e.pointerId);
    if (!p || !cur) return;
    e.stopPropagation();
    const dy = p.y - e.clientY;
    p.x = e.clientX, p.y = e.clientY;
    if (mode === 'pinch') { if (on.size === 2) text(pinchSize * far() / (pinch || 1)); return; }
    const moved = Math.hypot(e.clientX - from.x, e.clientY - from.y);
    if (mode === 'mouse' && moved > 4) from.word = { a: cell(from.x, from.y), b: cell(from.x, from.y) }, mode = 'select';
    if (mode === 'tap' && moved > 8) { clearTimeout(held), mode = 'scroll', cur.term.clearSelection(); roll(from.y - e.clientY, p); lastAt = e.timeStamp; return; }
    if (mode === 'select') { const at = cell(p.x, p.y), w = from.word, back = at.y < w.a.y || (at.y === w.a.y && at.x < w.a.x); return select(back ? w.b : w.a, back ? at : at.y > w.b.y || at.x > w.b.x ? at : w.b); }
    if (mode !== 'scroll') return;
    const dt = Math.max(1, e.timeStamp - lastAt);
    speed = speed * 0.6 + (dy / dt) * 0.4, lastAt = e.timeStamp;
    roll(dy, p);
  }, true);
  const up = (e) => {
    const p = on.get(e.pointerId);
    if (!p) return;
    e.stopPropagation(), on.delete(e.pointerId), clearTimeout(held);
    if (on.size || !cur) return;
    const m = mode;
    mode = '';
    if (m === 'select') return chip();
    if (m === 'scroll' && e.type === 'pointerup' && e.timeStamp - lastAt < 60 && Math.abs(speed) > 0.25) {
      let v = speed, at = performance.now();
      const step = (now) => { const dt = Math.min(40, now - at); at = now, roll(v * dt, p), v *= Math.pow(0.996, dt); if (Math.abs(v) > 0.03 && cur) rolling = requestAnimationFrame(step); };
      rolling = requestAnimationFrame(step);
      return;
    }
    if ((m !== 'tap' && m !== 'mouse') || e.type !== 'pointerup') return;
    if (cur.term.hasSelection()) return cur.term.clearSelection();
    if (cur.term.modes.mouseTrackingMode !== 'none') { // a program that takes the mouse: a click there
      const el = cur.box.querySelector('.xterm-screen');
      for (const k of ['mousedown', 'mouseup']) (k === 'mouseup' ? document : el).dispatchEvent(new MouseEvent(k, { clientX: p.x, clientY: p.y, button: 0, buttons: k === 'mousedown' ? 1 : 0, bubbles: true, cancelable: true }));
    }
    if (e.pointerType === 'mouse') { if (!typing()) box.focus({ preventScroll: true }); } else keyboard(true);
  };
  screen.addEventListener('pointerup', up, true), screen.addEventListener('pointercancel', up, true);
  screen.addEventListener('wheel', (e) => { if (e.isTrusted && cur) e.preventDefault(), e.stopPropagation(), roll(e.deltaMode ? e.deltaY * 16 : e.deltaY, { x: e.clientX, y: e.clientY }); }, { capture: true, passive: false });
  screen.addEventListener('contextmenu', (e) => { e.preventDefault(); if (ours(e) && cur && e.pointerType === 'mouse') send({ t: 'tui.paste' }); });

  function chip() {
    const el = $('chip'), s = cur && cur.term.getSelectionPosition();
    el.hidden = !s || $('bar').hidden;
    if (el.hidden) return;
    const c = cur.term._core._renderService.dimensions.css.cell, r = screen.getBoundingClientRect(), top = (s.start.y - cur.term.buffer.active.viewportY) * c.height + 6;
    el.style.top = Math.max(4, Math.min(r.height - 44, top > 50 ? top - 46 : top + (s.end.y - s.start.y + 1) * c.height + 8)) + 'px';
    el.style.left = Math.max(6, Math.min(r.width - el.offsetWidth - 6, s.start.x * c.width)) + 'px';
  }
  function copy() { const s = cur && cur.term.getSelection(); if (!s) return; send({ t: 'tui.copy', text: s }), cur.term.clearSelection(), toast(t('Copied')); }
  function paste(s) { if (s && cur) cur.term.scrollToBottom(), cur.term.paste(s), fresh(); }
  $('b-copy').onclick = copy;
  $('b-paste2').onclick = () => { cur.term.clearSelection(), send({ t: 'tui.paste' }); };
  let toasting = 0;
  function toast(s) { $('toast').textContent = s, $('toast').hidden = false, clearTimeout(toasting), toasting = setTimeout(() => { $('toast').hidden = true; }, 1600); }

  // ---- the buttons at the top ----
  const ssh = () => { const s = st.can && st.can.ssh; return s && s.user && s.host ? s : null; };
  const quoted = (s) => (/^[\w.@:%-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
  const command = (s) => `ssh ${s.port && s.port !== 22 ? `-p ${s.port} ` : ''}${quoted(`${s.user}@${s.host}`)}`;
  function menu() {
    const m = $('menu'), b = document.createElement('div');
    b.className = 'box';
    const item = (icon, label, act) => { const el = document.createElement('button'); el.className = 'it', el.innerHTML = svg(icon), el.append(label), el.onclick = () => { m.hidden = true, act(); }; b.append(el); };
    if (cur && cur.state === 'on') item(I.paste, t('Paste'), () => send({ t: 'tui.paste' }));
    const row = document.createElement('div');
    row.className = 'size', row.innerHTML = svg(I.size);
    const name = document.createElement('span');
    name.textContent = t('Text size'), row.append(name);
    for (const [s, by, label] of [['−', -1, t('Smaller')], ['+', 1, t('Larger')]]) { const el = document.createElement('button'); el.textContent = s, el.setAttribute('aria-label', label), el.onclick = () => text(size + by); row.append(el); }
    b.append(row);
    const s = ssh();
    if (able() && (s || !st.can.ssh)) {
      b.append(document.createElement('hr'));
      if (s) {
        item(I.out, t('Open in another terminal app'), () => send({ t: 'tui.ssh' }));
        item(I.copy, t('Copy the ssh command'), () => { send({ t: 'tui.copy', text: command(s) }), toast(t('Copied')); });
      } else if (!st.can.ssh) {
        const p = document.createElement('div');
        p.className = 'hint', p.textContent = t('For another terminal app, turn on an SSH server on {name}.', { name: st.name });
        b.append(p);
      }
    }
    m.textContent = '', m.append(b), m.hidden = false;
  }
  $('menu').addEventListener('mousedown', (e) => e.preventDefault()); // nor does the menu take it away
  $('menu').addEventListener('pointerdown', (e) => { if (e.target === $('menu')) e.preventDefault(), $('menu').hidden = true; });
  for (const el of [$('top'), $('chip')]) el.addEventListener('mousedown', (e) => e.preventDefault()); // the keyboard stays
  $('b-new').innerHTML = svg(I.plus), $('b-kbd').innerHTML = svg(I.kbd), $('b-more').innerHTML = svg(I.more), $('say-icon').innerHTML = svg(I.term);
  $('b-more').querySelector('svg').style.strokeWidth = 2.6;
  $('b-new').onclick = add, $('b-more').onclick = menu;
  $('b-kbd').onclick = () => keyboard(!typing());
  $('b-full').onclick = () => TD.event('full');

  // ---- from the app ----
  const ON = {
    'tui.state'(m) {
      const before = st, first = !known;
      st = { ...m, can: m.can || null, ids: m.ids || [] }, known = true;
      document.documentElement.classList.toggle('light', !!st.light);
      for (const x of all) x.term.options.theme = st.light ? LIGHT : DARK, x.term.options.minimumContrastRatio = st.light ? 3 : 1;
      if (first && st.size) size = st.size;
      if (first) rows(!!st.keys);
      $('b-full').innerHTML = svg(st.full ? I.small : I.full), $('b-full').setAttribute('aria-label', st.full ? t('Exit full screen') : t('Full screen'));
      for (const id of st.ids) if (!all.some((x) => x.id === id)) make(id);
      for (const x of [...all]) if (!st.ids.includes(x.id)) gone(x, false);
      if (!cur && all.length) pick(all[all.length - 1]);
      const now = able(), could = !first && before.connected && before.can && before.can.on;
      if (now && (!could || m.again)) { // again: this page was away, or another had them meanwhile
        if (all.length) { for (const x of all) x.box.classList.toggle('on', x === cur); for (const x of all) { if (x !== cur) x.term.resize(cur.term.cols, cur.term.rows); start(x); } } else add(); // one tap and it's there
      }
      tabs(), show(), fit();
    },
    // No app here opens an ssh link: the command, for whichever takes it.
    'tui.nossh'() { const s = ssh(); if (s) send({ t: 'tui.copy', text: command(s) }), toast(t('No app here opens ssh links. The command is copied.')); },
    'tui.paste'(m) { paste(String(m.text || '')); },
    'term.wait'(m, x) { x.state = 'wait', show(); },
    'term.opened'(m, x) { x.term.write('\x1bc'), x.state = 'on', send({ t: 'term.size', id: x.id, cols: x.term.cols, rows: x.term.rows }), fresh(), show(); },
    'term.out'(m, x) { const b = bytes(m.d); x.term.write(b, () => send({ t: 'term.ack', id: x.id, n: b.length })); },
    'term.end'(m, x) {
      if (m.why === 'not_allowed' || m.why === 'many' || m.why === 'failed') return x.state = 'end', x.why = m.why, x.text = String(m.text || ''), show();
      gone(x, false); // exit, or ended while away
    },
  };
  window.tdRecv = (m) => {
    const f = ON[m && m.t];
    if (!f) return;
    if (m.t.startsWith('tui.')) return f(m);
    const x = all.find((y) => y.id === m.id);
    if (x) f(m, x);
  };
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.textContent.trim());
  for (const el of document.querySelectorAll('[aria-label]')) if (!el.closest('#bar')) el.setAttribute('aria-label', t(el.getAttribute('aria-label')));
  if (TD.lang) document.documentElement.lang = TD.lang();
  if (/^(ar|fa|he)\b/.test(document.documentElement.lang)) document.documentElement.dir = 'rtl';
  room(), show(), TD.ready();
  window.tdTerm = { get cur() { return cur; }, get all() { return all; } }; // for the tests
})();
