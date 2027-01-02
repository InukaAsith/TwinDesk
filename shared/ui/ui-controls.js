// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The controls every page is made of, after shared/ui/ui-look.js in each app's window:
//   UI.button: its icon before its words, by what it says (ICONS below), and again when the words change. What takes
//     something away is red. cls 'grow': the icon alone, its words out when it's pointed at or has the focus.
//   Every <select>, a plugin's too, opens a menu of TwinDesk's own instead of the system's: icons, a tick, letters to
//     find by. The <select> stays, with its value and its change event, so pages use it as before.
//   UI.langPicker(onPick): the languages as in the first setup, for General › Language.
//   The sidebar opens a page when the mouse goes down on it, as native apps do, not when it comes up again.
//   Connect and Disconnect have a loading ring from the press until it's done (.turning, shared/ui/ui-look.css).
// One listener for all the menus, and a menu exists only while it's open.
'use strict';

(function () {
  const t = (s, v) => (window.I18n ? window.I18n.t(s, v) : s);
  const { el } = UI;

  // ---- an icon by the English words; looked up by the words in the window's language ----
  const ICONS = {
    open: ['Open', 'Open with…', 'Show file', 'Show in folder', 'Open log folder', 'Open TwinDesk Web', 'Open the shelf', 'Show Window', 'Open General', 'Open Bluetooth settings', 'Pop out'],
    all: ['See all', 'All computers', 'Continue', 'Use'],
    apps: ['All apps', 'Extensions…', 'Plugins & Modules', 'Arrange…'],
    edit: ['Customize', 'Edit', 'Rename', 'Change…', 'Change', 'Configure'],
    gear: ['Settings', 'Options', 'Manage…', 'Mouse Settings', 'Cursor Settings', 'Location settings', 'AirPlay settings', 'Set up', 'Set Up'],
    trash: ['Remove', 'Delete', 'Forget', 'Unlink', 'Unlink this iPhone?', 'Uninstall', 'Delete space', 'Delete page', 'Delete layout'],
    clear: ['Clear', 'Clear All', 'Clear list', 'Clear finished'],
    archive: ['Archive', 'Unarchive'],
    close: ['Close', 'Cancel', 'Dismiss', 'Cancel all', 'Revoke'],
    unlink: ['Disconnect', 'Leave the group'],
    disk: ['Storage'],
    globe: ['Address'],
    cursor: ['Control'],
    devices: ['TwinDesk'],
    link: ['Open Connection', 'TwinDesk’s connection', 'Link', 'Connection', 'Connect', 'Pair', 'Join', 'Switch', 'Connect full', 'Connect with hotspot'],
    wifi: ['Connect with Wi-Fi Direct', 'Use Wi-Fi Direct', 'Wi-Fi', 'Network', 'Signal'],
    bluetooth: ['Back to Bluetooth', 'Bluetooth'],
    power: ['Wake', 'Waking…', 'Turn on', 'Turn off', 'Shut down', 'Quit', 'Off'],
    refresh: ['Refresh', 'Refresh all', 'Refresh now', 'Try Again', 'Try again', 'Check now', 'Check again', 'Search again', 'Restart', 'Restart TwinDesk', 'Restore', 'Resend', 'Automatic', 'Auto', 'Auto-rotate', 'Rotate'],
    undo: ['Reset', 'Undo', 'Start over'],
    back: ['Back'],
    copy: ['Copy', 'Duplicate'],
    folder: ['Choose…', 'Choose folder…', 'Downloads', 'Share a folder', 'New Folder', 'Received files', 'Phone Files'],
    save: ['Save', 'Save…', 'Download', 'Install', 'Update', 'Back up now', 'Photo backup', 'Import…', 'Import portals', 'Install Apps'],
    share: ['Export this page', 'Export the Deck', 'Export portals', 'Share', 'Share…', 'Upload…'],
    send: ['Send', 'Send files'],
    check: ['Paired', 'Done', 'Apply', 'Accept', 'Allow', 'Codes match'],
    pick: ['Select', 'Choose', 'All'],
    fix: ['Fix', 'Fix firewall'],
    show: ['Now', 'Show', 'Show me how', 'Show more', 'Show steps'],
    hide: ['Hide', 'Hidden', 'Off for now'],
    phone: ['The phone', 'Back to the phone', 'Show Phone Screen', 'Show screen'],
    system: ['System', 'Share screen', 'Screen', 'This computer'],
    ring: ['Ring', 'Sound', 'Stop ringing', 'Alerts'],
    quiet: ['Silent', 'Do not disturb', 'Never'],
    vibrate: ['Vibrate'],
    lock: ['Lock'],
    sleep: ['Sleep', 'Dark'],
    sun: ['Light'],
    battery: ['Battery saver'],
    data: ['Mobile data', 'Hotspot'],
    torch: ['Torch'],
    call: ['Call', 'Answer'],
    mic: ['Microphone'],
    keypad: ['Keypad'],
    speaker: ['Sound here', 'Set up sound', 'Default', 'System default'],
    camera: ['Take a photo', 'Camera', 'Snapshot'],
    doc: ['Scan document', 'What’s New'],
    code: ['Show QR Code', 'New Code'],
    shelf: ['File Shelf'],
    terminal: ['Open Terminal', 'Wireless Debugging'],
    add: ['Add', 'Create', 'New message', 'Add a step…', 'Add portal', 'Add virtual display', 'Pair a Device…'],
    search: ['Find', 'Find voice chats'],
    stop: ['Stop', 'Stop all', 'Stop sharing', 'Stop screen', 'Stop preview'],
    hold: ['Pause', 'Pause all', 'Hold'],
    resume: ['Resume', 'Resume all', 'Start', 'Run', 'Mount', 'Record', 'Retry'],
    up: ['Up'],
    down: ['Down'],
    top: ['To the top'],
    eject: ['Unmount', 'Eject'],
  };
  const RED = ['Remove', 'Delete', 'Forget', 'Unlink', 'Unlink this iPhone?', 'Uninstall', 'Delete space', 'Delete page', 'Delete layout'];
  let byWords = null;
  let red = null;
  const iconFor = (words) => {
    if (!byWords) {
      byWords = new Map();
      for (const [icon, list] of Object.entries(ICONS)) for (const w of list) for (const x of [t(w), w]) if (!byWords.has(x)) byWords.set(x, icon);
      red = new Set(RED.flatMap((w) => [w, t(w)]));
    }
    return byWords.get(words) || '';
  };
  UI.iconFor = iconFor; // the search's commands too
  // One fact of a device's card: its icon, what it is, its value (or the dd for it), and how full (0 to 1) as a bar.
  const FACT = { disk: ['drive', '#ffc46b', '#f0803c'], cursor: ['cursor', '#c79bff', '#7a4dff'], link: ['link', '#5ac8fa', '#0a84ff'], wifi: ['bars', '#63e6c8', '#1f9dd8'],
    globe: ['globe', '#6ff0c0', '#1f8bff'], devices: ['multi', '#7fb2ff', '#6a4dff'], system: ['display', '#7fb2ff', '#6a4dff'] };
  UI.fact = (k, v, share) => {
    const icon = iconFor(k);
    const [name, a, b] = FACT[icon] || ['about', '#aeaeb2', '#7c7c84'];
    const pic = el('span', { class: 'dv-fact-ic', 'aria-hidden': 'true' });
    if (UI.glassIcon) UI.glassIcon(pic, `linear-gradient(${a}, ${b})`, name);
    const dd = v instanceof Node ? v : el('dd', { text: v });
    if (share > 0) {
      const fill = el('i');
      fill.style.width = Math.min(100, share * 100) + '%';
      dd.append(el('span', { class: 'dv-share' + (share > 0.9 ? ' full' : '') }, [fill]));
    }
    return el('div', { class: 'dv-fact' }, [el('dt', {}, [pic, UI.lineIcon(icon), k]), dd]);
  };

  // ---- buttons ----
  const words = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  function dress(b, text, grow) {
    const icon = iconFor(text);
    words.set.call(b, '');
    delete b.dataset.ic;
    b.classList.remove('ico');
    b.classList.toggle('red', red.has(text));
    b.classList.toggle('grow', grow && !!icon);
    if (!text) return;
    b.append(grow && icon ? el('span', { class: 'w', text }) : text);
    if (icon) UI.btnIcon(b, icon);
  }
  const plain = UI.button;
  UI.button = function (label, onClick, cls = '') {
    const b = plain.call(UI, label, onClick, cls);
    const grow = /\bgrow\b/.test(cls);
    dress(b, String(label ?? ''), grow);
    // b.textContent = '…', as the pages do: the icon follows the words.
    Object.defineProperty(b, 'textContent', {
      configurable: true,
      get() { return words.get.call(this); },
      set(v) { const s = String(v ?? ''); if (words.get.call(this) !== s) dress(this, s, grow); },
    });
    return b;
  };

  // ---- the sidebar: on the press ----
  let pressed = null; // opened on the press: the click that follows is the same one
  document.addEventListener('pointerdown', (e) => {
    pressed = null;
    if (e.button !== 0 || e.pointerType !== 'mouse' || e.ctrlKey) return; // a finger may be scrolling; Ctrl-click is a Mac's right click
    const b = e.target.closest && e.target.closest('#nav .nav-item[aria-controls^="page-"]');
    if (!b || b.disabled) return;
    b.click();
    pressed = b;
  }, true);
  document.addEventListener('click', (e) => {
    if (!pressed || !e.detail) return; // detail 0: the keyboard, or a page's own click()
    const b = pressed;
    pressed = null;
    if (b.contains(e.target)) e.stopImmediatePropagation();
  }, true);

  // ---- Connect and Disconnect: a loading ring at once ----
  // From the press until it's done: the button says something else or goes, or nothing is connecting any more.
  const LINKS = new Set(['Connect', 'Disconnect', 'Reconnect', 'Connect full', 'Pair', 'Take over', 'Switch'].map((x) => t(x)));
  const TRYING = new Set(['Connecting…', 'Reconnecting…', 'Pairing…', 'Taking over…'].map((x) => t(x)));
  const LEAST = 500, SETTLE = 1500, MOST = 20000; // ms: long enough to be seen; for the state to say it's trying; a link that never answers
  const turning = new Map(); // button -> {at, label}
  let watch = 0;
  const trying = (s) => !!(s && ((s.link && /connecting/.test(s.link.state || '')) || (s.phone && s.phone.connecting) || s.pairing
    || (s.peers || []).some((p) => p && /connecting/.test(p.state || ''))));
  function look() {
    for (const [b, x] of turning) {
      const ms = Date.now() - x.at, now = b.textContent.trim();
      const over = !b.isConnected || ms > MOST || (ms > LEAST && ((now !== x.label && !TRYING.has(now)) || (ms > SETTLE && !TRYING.has(now) && !trying(UI.state))));
      if (over) { b.classList.remove('turning'); turning.delete(b); }
    }
    if (!turning.size) { clearInterval(watch); watch = 0; }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button');
    if (!b || b.disabled) return;
    const tile = b.matches('.phone-tile:not(.connected, .web-tile, .away)') && b.dataset.near !== '' && !b.dataset.connected;
    const label = b.textContent.trim();
    if (!tile && !LINKS.has(label)) return;
    b.classList.add('turning');
    turning.set(b, { at: Date.now(), label });
    if (!watch) watch = setInterval(look, 150);
  }, true);

  // ---- menus ----
  let open = null;
  const shut = (focus) => {
    if (!open) return;
    const { pop, sel } = open;
    open = null;
    pop.remove();
    sel.removeAttribute('aria-expanded');
    if (focus) sel.focus({ preventScroll: true });
  };
  function choose(sel, o) {
    shut(true);
    if (sel.value === o.value && sel.selectedOptions[0] === o) return;
    o.selected = true;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function menu(sel) {
    if (open) { const same = open.sel === sel; shut(true); if (same) return; }
    if (sel.disabled || !sel.options.length) return;
    sel.focus({ preventScroll: true });
    const opts = [...sel.options];
    const icons = opts.every((o) => iconFor(o.text)); // all of them or none: no gaps
    const items = [];
    const nodes = [];
    let group = null;
    for (const o of opts) {
      if (o.hidden) continue;
      const g = o.parentElement !== sel ? o.parentElement : null;
      if (g !== group) { group = g; if (g) nodes.push(el('div', { class: 'menu-title', text: g.label })); }
      const it = el('div', { class: 'menu-item', attrs: { role: 'option', 'aria-selected': String(o.selected), 'data-literal': '' } }, [el('span', { class: 'menu-words', text: o.text })]);
      const off = o.disabled || (g && g.disabled);
      if (off) it.setAttribute('aria-disabled', 'true');
      if (icons) it.prepend(UI.lineIcon(iconFor(o.text)));
      if (o.selected) it.append(UI.lineIcon('check'));
      it.onclick = () => { if (!off) choose(sel, o); };
      it.onmousemove = () => mark(items.findIndex((x) => x.it === it));
      items.push({ it, o, off });
      nodes.push(it);
    }
    const pop = el('div', { class: 'menu', tabIndex: -1, attrs: { role: 'listbox', popover: 'manual', 'aria-label': sel.getAttribute('aria-label') || '' } }, nodes);
    let at = -1;
    function mark(i, scroll) {
      if (i < 0 || i === at) return;
      if (items[at]) items[at].it.classList.remove('on');
      at = i;
      items[at].it.classList.add('on');
      if (scroll) items[at].it.scrollIntoView({ block: 'nearest' });
    }
    const step = (d) => { let i = at; do i += d; while (items[i] && items[i].off); if (items[i]) mark(i, true); };
    let typed = '';
    let last = 0;
    pop.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Tab') return void shut(true);
      if (e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      if (e.key === 'ArrowDown') step(1);
      else if (e.key === 'ArrowUp') step(-1);
      else if (e.key === 'Home') { at = at < 0 ? -1 : at; mark(items.findIndex((x) => !x.off), true); }
      else if (e.key === 'End') mark(items.findLastIndex((x) => !x.off), true);
      else if (e.key === 'Escape') shut(true);
      else if (e.key === 'Enter' || (e.key === ' ' && !typed)) { if (items[at] && !items[at].off) choose(sel, items[at].o); }
      else if (e.key.length === 1) {
        const now = Date.now();
        typed = now - last > 800 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
        last = now;
        mark(items.findIndex((x) => !x.off && x.o.text.toLowerCase().replace(/^[^\p{L}\p{N}]+/u, '').startsWith(typed)), true);
      }
    });
    pop.addEventListener('focusout', (e) => { if (open && open.pop === pop && !pop.contains(e.relatedTarget)) shut(false); });
    (sel.closest('dialog') || document.body).append(pop);
    pop.showPopover(); // over everything, a dialog too
    const box = sel.getBoundingClientRect();
    pop.style.minWidth = `${Math.round(box.width)}px`;
    const size = pop.getBoundingClientRect();
    const below = window.innerHeight - box.bottom - 12;
    const up = size.height > below && box.top > below;
    pop.style.maxHeight = `${Math.max(120, Math.round((up ? box.top - 12 : below) - 4))}px`;
    const h = pop.getBoundingClientRect().height;
    pop.style.top = `${Math.round(up ? box.top - h - 5 : box.bottom + 5)}px`;
    pop.style.left = `${Math.round(Math.min(Math.max(8, document.documentElement.dir === 'rtl' ? box.left : box.right - size.width), window.innerWidth - size.width - 8))}px`;
    open = { pop, sel };
    sel.setAttribute('aria-expanded', 'true');
    pop.focus({ preventScroll: true });
    mark(Math.max(0, items.findIndex((x) => x.o.selected)), true);
  }
  const isSelect = (e) => (e.target instanceof HTMLSelectElement && !e.target.multiple && e.target.size < 2 ? e.target : null);
  const mac = /^Mac/.test(navigator.platform);
  document.addEventListener('mousedown', (e) => {
    const sel = isSelect(e);
    if (sel) { e.preventDefault(); if (e.button === 0) menu(sel); } else if (open && !open.pop.contains(e.target)) shut(false);
  }, true);
  document.addEventListener('keydown', (e) => {
    const sel = isSelect(e);
    if (!sel || e.ctrlKey || e.metaKey) return;
    const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp';
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'F4' || (arrow && (e.altKey || mac))) { e.preventDefault(); menu(sel); }
  }, true);
  window.addEventListener('blur', () => shut(false));
  window.addEventListener('resize', () => shut(false));
  document.addEventListener('scroll', (e) => { if (open && !open.pop.contains(e.target)) shut(false); }, true);

  // ---- the languages (as the first setup has them, shared/ui/ui-welcome.js) ----
  // A new one restarts TwinDesk, so picking only marks it: the button under them does it.
  UI.langPicker = (onPick) => {
    const box = el('div', { class: 'lang-picks', attrs: { role: 'radiogroup', 'aria-label': t('Language') } });
    let now = '';
    let want = '';
    const go = UI.button(t('Restart TwinDesk'), () => { go.disabled = true; onPick(want); }, 'primary');
    const foot = el('div', { class: 'lang-go', hidden: true }, [go]);
    const draw = () => {
      for (const b of box.children) { const on = b.lang === want; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
      foot.hidden = want === now;
    };
    box.append(...UI.LANGS.map(([id, name, en, flag]) => {
      const b = el('button', { class: 'lang-pick', lang: id, attrs: { role: 'radio', type: 'button', 'data-literal': '' } }, [
        flag ? el('span', { class: 'lang-flag', text: flag, attrs: { 'aria-hidden': 'true' } }) : UI.lineIcon('globe'),
        el('b', { text: name }), name === en ? null : el('small', { text: en })]);
      b.onclick = () => { want = id; draw(); };
      return b;
    }));
    return { el: el('div', { class: 'lang-wrap' }, [box, foot]), set: (v) => { now = want = v; draw(); } };
  };
})();
