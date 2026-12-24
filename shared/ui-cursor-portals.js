// TwinDesk — Copyright (C) 2026 pengusto, inukaasith. GPL-3.0, see LICENSE.
// The Cursor portals card (Mouse, at the bottom), for one-to-one and Multi-device alike: a switch, and
// when it's on a drawing of this computer's displays and the other computer's. Click an edge on each side, drag
// the two handles to pick the part of it, choose the keys to hold, Add — or click any existing portal (graphic
// or list) to edit it in place, drag its line to move it, or right-click for actions.
//
//   const p = CursorPortalsUI.create();  body.append(p.el);  p.update(state)
//   state.input.portals (the Mac) or state.kvmState.portals (Windows, Linux) = { supported, on, mine: [displays], peers: [{ id, name, os, displays, rules }] }
//   api.setPortals({ rules, peer }) saves one computer's list; api.setKvm({ portalsOn }) the switch.
// Phones never show: a portal leads to a computer.
'use strict';

const CursorPortalsUI = {
  create() {
    const { el, api } = UI;
    const t = (s, v) => (window.I18n ? I18n.t(s, v) : s);
    const NS = 'http://www.w3.org/2000/svg';
    const svgEl = (tag, attrs = {}) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
      return e;
    };
    const setStyleVar = (node, name, value) => {
      if (!node || !node.style) return;
      if (typeof node.style.setProperty === 'function') node.style.setProperty(name, value);
      else node.style[name] = value;
    };

    const VW = 300, VH = 180, PAD = 16;
    const COLORS = ['#bf5af2', '#ff9f0a', '#30d158', '#64d2ff', '#ff375f', '#ffd60a'];
    const SIDE_NAMES = { top: t('top'), bottom: t('bottom'), left: t('left'), right: t('right') };
    // Each computer's own names: Command is the Windows key on a PC and Super on Linux (shared/crossing.js).
    const plat = typeof navigator !== 'undefined' ? navigator.platform || '' : 'Mac';
    const OS = /Mac/.test(plat) ? 'mac' : /Win/.test(plat) ? 'win' : 'linux';
    const MODS = OS === 'mac' ? [
      { name: 'Command', label: '⌘', title: t('Command') },
      { name: 'Control', label: '⌃', title: t('Control') },
      { name: 'Alt', label: '⌥', title: t('Option') },
      { name: 'Shift', label: '⇧', title: t('Shift') },
    ] : [
      { name: 'Command', label: OS === 'win' ? 'Win' : 'Super', title: OS === 'win' ? t('Windows key') : 'Super' },
      { name: 'Control', label: 'Ctrl', title: t('Control') },
      { name: 'Alt', label: 'Alt', title: 'Alt' },
      { name: 'Shift', label: 'Shift', title: t('Shift') },
    ];
    const HERE = OS === 'mac' ? t('This Mac') : OS === 'win' ? t('This PC') : t('This computer');
    const MAX_HISTORY = 25;
    // 20x20 stroke icons matching mac/control.js and shared/ui-*.js (fill: none, stroke: currentColor).
    const ICONS = {
      edit: 'M13.5 3.5l3 3L7 16H4v-3z M11.5 5.5l3 3',
      target: 'M10 4.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z M10 2v3 M10 15v3 M2 10h3 M15 10h3 M10 9.9v.2',
      reverse: 'M4 7h12 M13 4l3 3-3 3 M16 13H4 M7 10l-3 3 3 3',
      expand: 'M12 3.5h4.5V8 M16.5 3.5 11.5 8.5 M8 16.5H3.5V12 M3.5 16.5l5-5',
      trash: 'M4 5.5h12 M8 5.5V3.5h4v2 M5.5 5.5l.8 11h7.4l.8-11 M8.5 8.5v5 M11.5 8.5v5',
      laptop: 'M4.5 5h11v8h-11z M2 15.5h16',
      monitor: 'M3 4h14v9H3z M7 17h6 M10 13v4',
      portrait: 'M5.5 2.5h9v12h-9z M7.5 17.5h5 M10 14.5v3',
      warn: 'M8.8 3.6 2.1 15.2a1.4 1.4 0 0 0 1.2 2.1h13.4a1.4 1.4 0 0 0 1.2-2.1L11.2 3.6a1.4 1.4 0 0 0-2.4 0z M10 8v3.8 M10 14.5v.1',
    };
    const icon = (name, cls = 'cp-ico') => {
      const v = svgEl('svg', { viewBox: '0 0 20 20', class: cls, 'aria-hidden': 'true', 'data-icon': name });
      v.append(svgEl('path', { d: ICONS[name] || '' }));
      return v;
    };
    // SVG elements have no hidden property in the DOM, so the attribute alone does not hide them
    const showIcon = (node, show) => {
      node.hidden = !show;
      if (node.style) node.style.display = show ? '' : 'none';
    };

    let state = null; // the last s.input.portals
    let where = 'home';
    let peerId = '';
    const pick = { src: null, dst: null, mods: new Set(['Command']), key: '' };
    let editingId = '';
    let retargetMode = false;
    let hoveredId = '';
    let conflictIds = new Set();
    const historyByPeer = new Map();
    let drawKey = '';
    let openMenuId = '';
    let menuTrigger = null;
    let menuItems = [];
    let menuIndex = -1;
    const rowControls = new Map();
    const portalEls = new Map();

    // ---- the switch and the card ----
    const sw = UI.switch((v) => api.setKvm({ portalsOn: v }), { label: t('Cursor portals') });
    const intro = UI.row(t('Use cursor portals'), t('Send the pointer from part of an edge here to a chosen place on another computer’s screen. Each portal has its own key to hold, so Hold key to switch is off while portals are on.'), [sw]);
    const note = el('div', { class: 'cp-note', attrs: { role: 'status' } });

    const peerSeg = el('div', { class: 'seg cp-peers', attrs: { role: 'radiogroup', 'aria-label': t('Computer') } });

    // ---- the drawing: two panels ----
    const panel = (cls, roleLabel, label) => {
      const svg = svgEl('svg', { viewBox: `0 0 ${VW} ${VH}`, class: 'cp-svg', role: 'group', 'aria-label': `${roleLabel}: ${label}` });
      const role = el('span', { class: 'cp-panel-role', text: roleLabel });
      const title = el('span', { class: 'cp-panel-title', text: label });
      const head = el('div', { class: 'cp-panel-head' }, [role, title]);
      return { svg, role, title, head, el: el('div', { class: `cp-panel ${cls}` }, [head, svg]), box: null, displays: [] };
    };
    const mineP = panel('cp-mine', t('Source'), HERE);
    const theirsP = panel('cp-theirs', t('Destination'), t('Other computer'));
    const arrow = el('div', { class: 'cp-arrow', text: '→', attrs: { 'aria-hidden': 'true' } });
    const stage = el('div', { class: 'cp-stage' }, [mineP.el, arrow, theirsP.el]);
    const stageHint = el('div', { class: 'cp-hint', text: t('Click an edge on each side, then drag the handles to set how much of it the portal covers.') });

    // ---- keys and add ----
    const chips = MODS.map((m) => {
      const b = el('button', { class: 'cp-chip', text: m.label, title: m.title, attrs: { type: 'button', 'aria-label': m.name, 'aria-pressed': 'false' } });
      b.onclick = () => {
        ensureCardFocus();
        if (pick.mods.has(m.name)) pick.mods.delete(m.name); else pick.mods.add(m.name);
        paintChips();
        if (editingId) applyEdit(); else check();
      };
      return { m, b };
    });
    const paintChips = () => { for (const { m, b } of chips) { b.classList.toggle('on', pick.mods.has(m.name)); b.setAttribute('aria-pressed', String(pick.mods.has(m.name))); } };
    const keyOptions = [{ value: '', label: t('No other key') }, ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => ({ value: `Key${c}`, label: c })),
      ...'0123456789'.split('').map((c) => ({ value: `Digit${c}`, label: c })),
      ...Array.from({ length: 20 }, (_, i) => ({ value: `F${i + 1}`, label: `F${i + 1}` })),
      ...['Space', 'Tab', 'Escape', 'Enter', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown',
        'Backquote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash',
        'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map((value) => ({ value, label: value }))];
    const key = UI.select(keyOptions, (v) => { pick.key = v; if (editingId) applyEdit(); else check(); });
    key.el.setAttribute('aria-label', t('Additional shortcut key'));
    const keysRow = UI.row(t('Hold to go through'), t('Held while the pointer reaches the portal. Needed on an edge that touches another display here.'), [el('div', { class: 'cp-chips' }, chips.map((c) => c.b)), key.el]);
    const editDot = el('span', { class: 'cp-dot' });
    const editLabel = el('span', { class: 'cp-edit-label' });
    const editBanner = el('div', { class: 'cp-edit-banner', hidden: true, attrs: { role: 'status' } }, [editDot, editLabel]);
    const keysGroup = el('div', { class: 'cp-keys-group' }, [editBanner, keysRow]);
    // Multi-device on the Mac: when the keys are held (kvm.portalKeys); coming back works through any of the portals there
    const way = UI.select([{ value: 'there', label: t('Going there') }, { value: 'back', label: t('Coming back') }, { value: 'both', label: t('Both ways') }],
      (v) => api.setKvm({ portalKeys: v }));
    way.el.setAttribute('aria-label', t('When to hold the keys'));
    const wayRow = UI.row(t('When to hold the keys'), t('Coming back works through any portal on the other computer, each to its own place here.'), [way.el]);
    const statusIcon = icon('warn', 'cp-warn-ico');
    showIcon(statusIcon, false);
    const statusText = el('span', { class: 'cp-status-text' });
    const status = el('span', { class: 'cp-status', attrs: { role: 'status' } }, [statusIcon, statusText]);
    const makeRoomBtn = UI.button(t('Make room'), () => doMakeRoom(), 'cp-make-room');
    makeRoomBtn.hidden = true;
    const add = UI.button(t('Add portal'), () => addRule());
    const doneBtn = UI.button(t('Done'), () => cancelDraft(), 'cp-done');
    doneBtn.hidden = true;
    const addRow = el('div', { class: 'cp-add' }, [status, makeRoomBtn, add, doneBtn]);
    const warnIcon = icon('warn', 'cp-warn-ico');
    const warnText = el('span', { class: 'cp-warn-text' });
    const splitBtn = UI.button(t('Split edge'), () => doSplitTarget(), 'cp-split');
    const warnRow = el('div', { class: 'cp-warn', hidden: true, attrs: { role: 'status' } }, [warnIcon, warnText, splitBtn]);
    const listStatusIcon = icon('warn', 'cp-warn-ico');
    showIcon(listStatusIcon, false);
    const listStatusText = el('span', { class: 'cp-list-status-text' });
    const listStatus = el('span', { class: 'cp-list-status', hidden: true, attrs: { role: 'status' } }, [listStatusIcon, listStatusText]);
    const undoBtn = UI.button(t('Undo'), () => undo(), 'cp-undo');
    undoBtn.hidden = true;
    const listStatusBar = el('div', { class: 'cp-list-bar', hidden: true }, [listStatus, undoBtn]);
    const list = el('div', { class: 'cp-list' });
    // Save a computer's portals as text (display names, no machine ids) and bring them back later:
    // the same box shows the export to copy or save as a file, and takes a paste to import.
    const exportBtn = UI.button(t('Export portals'), () => showExport(), 'cp-export-portals');
    const importBtn = UI.button(t('Import portals'), () => showImport(), 'cp-import-portals');
    const transferRow = el('div', { class: 'cp-transfer' }, [exportBtn, importBtn]);
    const transferBox = el('textarea', { class: 'cp-transfer-text', value: '', attrs: { rows: 6, 'aria-label': t('Portal export') } });
    const applyImportBtn = UI.button(t('Apply import'), () => applyImport(), 'cp-apply-import');
    const cancelTransferBtn = UI.button(t('Cancel'), () => hideTransfer(), 'cp-cancel-transfer');
    const transferActions = el('div', { class: 'cp-transfer-actions' }, [applyImportBtn, cancelTransferBtn]);
    const transferBoxRow = el('div', { class: 'cp-transfer-box', hidden: true }, [transferBox, transferActions]);
    const menuId = 'cp-portal-menu';
    const menu = el('div', { class: 'cp-menu', hidden: true, attrs: { id: menuId, role: 'menu', 'aria-label': t('Portal actions') } });
    const editor = el('div', { class: 'cp-editor' }, [peerSeg, stage, stageHint, keysGroup, wayRow, addRow, warnRow, listStatusBar, list, transferRow, transferBoxRow, menu]);

    const wrap = UI.card(t('Cursor portals'), [intro, note, editor]);
    wrap.classList.add('cp-card');
    wrap.setAttribute('tabindex', '-1');

    // ---- geometry & naming ----
    const fit = (displays) => {
      if (!displays.length) return null;
      const x0 = Math.min(...displays.map((d) => d.x)), y0 = Math.min(...displays.map((d) => d.y));
      const x1 = Math.max(...displays.map((d) => d.x + d.w)), y1 = Math.max(...displays.map((d) => d.y + d.h));
      const k = Math.min((VW - 2 * PAD) / Math.max(1, x1 - x0), (VH - 2 * PAD) / Math.max(1, y1 - y0));
      const ox = (VW - (x1 - x0) * k) / 2 - x0 * k, oy = (VH - (y1 - y0) * k) / 2 - y0 * k;
      return { k, ox, oy, rect: (d) => ({ x: ox + d.x * k, y: oy + d.y * k, w: d.w * k, h: d.h * k }) };
    };
    // An edge as a line in the drawing: start point, direction along it, length, and the outward normal.
    const edgeLine = (r, side) => {
      if (side === 'top') return { x: r.x, y: r.y, dx: 1, dy: 0, len: r.w, nx: 0, ny: -1 };
      if (side === 'bottom') return { x: r.x, y: r.y + r.h, dx: 1, dy: 0, len: r.w, nx: 0, ny: 1 };
      if (side === 'left') return { x: r.x, y: r.y, dx: 0, dy: 1, len: r.h, nx: -1, ny: 0 };
      return { x: r.x + r.w, y: r.y, dx: 0, dy: 1, len: r.h, nx: 1, ny: 0 };
    };
    const offsetLine = (L, inset) => (inset ? { ...L, x: L.x - L.nx * inset, y: L.y - L.ny * inset } : L);
    const at = (e, f) => ({ x: e.x + e.dx * e.len * f, y: e.y + e.dy * e.len * f });
    const order = (displays) => displays.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const rawDispName = (d) => (d && typeof d.name === 'string' && d.name.trim() && d.name.trim() !== String(d.id) ? d.name.trim() : '');
    const isBuiltInDisp = (d) => {
      if (!d) return false;
      if (d.internal) return true;
      const named = rawDispName(d);
      if (!named) return false;
      return /^built[- ]?in\b/i.test(named) ||
        /^color lcd$/i.test(named) ||
        /^(?:integriert\w*|eingebaut\w*|intern\w*)\s+.*(?:display|bildschirm)/i.test(named) ||
        named === t('Built-in display') || named === t('Built-in screen');
    };
    // A saved end whose display wasn't found again by name (cursor-portals.js resolve) reads as unavailable.
    const endId = (e) => (e.unmatched ? '' : e.display);
    const dispName = (displays, id) => {
      const ds = Array.isArray(displays) ? displays : [];
      const d = ds.find((x) => x.id === id);
      if (!d) return t('Display unavailable');
      const named = rawDispName(d);
      if (named) return named;
      const i = order(ds).findIndex((x) => x.id === id);
      return `${t('display')} ${i + 1}`;
    };
    const shortDispName = (displays, id, os = OS) => {
      const ds = Array.isArray(displays) ? displays : [];
      const d = ds.find((x) => x.id === id);
      if (!d) return t('Display unavailable');
      if (isBuiltInDisp(d)) return os === 'mac' ? 'MacBook' : t('Built-in');
      return dispName(displays, id);
    };
    const dispSvgLabel = (displays, id, rectW, os = OS) => {
      const ds = Array.isArray(displays) ? displays : [];
      const d = ds.find((x) => x.id === id);
      if (!d) return '?';
      const named = isBuiltInDisp(d) ? (os === 'mac' ? 'MacBook' : t('Built-in')) : rawDispName(d);
      if (named) {
        const maxChars = Math.max(4, Math.floor((rectW - 8) / 5.5));
        return named.length > maxChars ? `${named.slice(0, maxChars - 1)}…` : named;
      }
      const i = order(ds).findIndex((x) => x.id === id);
      return `${i + 1}`;
    };
    const dispIconKind = (d) => {
      if (!d) return '';
      if (isBuiltInDisp(d)) return 'laptop';
      if (Number.isFinite(d.w) && Number.isFinite(d.h) && d.h > d.w) return 'portrait';
      return 'monitor';
    };
    const snap = (v) => Math.round(Math.max(0, Math.min(1, v)) * 20) / 20;
    const snap1 = (v) => Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
    const pct = (e) => `${Math.round(e.from * 100)}–${Math.round(e.to * 100)}%`;
    const rangeLabel = (e) => {
      const f = Math.round(e.from * 100), u = Math.round(e.to * 100);
      if (f === 0 && u === 100) return '';
      const vertical = e.side === 'left' || e.side === 'right';
      if (f === 0 && u === 50) return vertical ? t('top half') : t('left half');
      if (f === 50 && u === 100) return vertical ? t('bottom half') : t('right half');
      return `${f}–${u}%`;
    };

    const peer = () => (state && state.peers || []).find((p) => p.id === peerId) || null;
    const peerName = (p) => (!p ? t('Other computer') : p.local ? HERE : p.name);
    const peerOs = (p) => (!p || p.local ? OS : (p.os || ''));
    const rules = () => { const p = peer(); return p && Array.isArray(p.rules) ? p.rules : []; };
    const awayMessage = () => (OS === 'mac' ? t('Bring the pointer back to this Mac to change portals.') : OS === 'win' ? t('Bring the pointer back to this PC to change portals.') : t('Bring the pointer back to this computer to change portals.'));

    // Same-Mac two-way portal pair helpers: two normalized local rules with swapped endpoints and identical keys.
    const sameEnd = (a, b) => !!a && !!b && a.display === b.display && a.side === b.side &&
      Math.abs(a.from - b.from) < 1e-6 && Math.abs(a.to - b.to) < 1e-6;
    const sameMods = (a, b) => {
      const ma = [...(a || [])].sort(), mb = [...(b || [])].sort();
      return ma.length === mb.length && ma.every((m, i) => m === mb[i]);
    };
    const isReversePair = (a, b) => !!a && !!b && a.id !== b.id &&
      sameEnd(a.source, b.target) && sameEnd(a.target, b.source) &&
      (a.key || '') === (b.key || '') && sameMods(a.modifiers, b.modifiers);
    const localPairOf = (rule, list = rules(), p = peer()) => {
      if (!p || !p.local || !rule) return null;
      return list.find((other) => isReversePair(rule, other)) || null;
    };
    const makeReverseId = (baseId, existing) => {
      const used = new Set((existing || []).map((r) => r.id));
      const cand = `${baseId}_r`;
      if (cand.length <= 64 && !used.has(cand)) return cand;
      for (let i = 0; i < 10; i++) {
        const alt = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        if (!used.has(alt)) return alt;
      }
      return `${baseId.slice(0, 60)}_rev`;
    };
    const portalEntries = (list = rules(), p = peer()) => {
      const seen = new Set();
      const out = [];
      for (const rule of list) {
        if (seen.has(rule.id)) continue;
        const pair = localPairOf(rule, list, p);
        seen.add(rule.id);
        if (pair) seen.add(pair.id);
        out.push({ rule, pair, color: COLORS[out.length % COLORS.length] });
      }
      return out;
    };
    const canonicalEntry = (id, list = rules(), p = peer()) =>
      portalEntries(list, p).find((e) => e.rule.id === id || (e.pair && e.pair.id === id)) || null;
    const canonicalId = (id, list = rules(), p = peer()) => {
      const entry = canonicalEntry(id, list, p);
      return entry ? entry.rule.id : id;
    };
    const ruleColor = (id) => {
      const entry = canonicalEntry(id);
      return entry ? entry.color : COLORS[0];
    };
    const ruleParts = (rule, p = peer(), list = rules()) => {
      const mine = (state && state.mine) || [];
      const theirs = (p && p.displays) || [];
      return {
        srcKind: dispIconKind(mine.find((x) => x.id === endId(rule.source))),
        dstKind: dispIconKind(theirs.find((x) => x.id === endId(rule.target))),
        srcEnd: [shortDispName(mine, endId(rule.source), OS), SIDE_NAMES[rule.source.side], rangeLabel(rule.source)].filter(Boolean).join(' '),
        dstEnd: [shortDispName(theirs, endId(rule.target), peerOs(p)), SIDE_NAMES[rule.target.side], rangeLabel(rule.target)].filter(Boolean).join(' '),
        arrow: !p || !p.local || !!localPairOf(rule, list, p) ? '↔' : '→',
      };
    };
    const compactRuleLabel = (rule, p = peer(), list = rules()) => {
      const { srcEnd, dstEnd, arrow } = ruleParts(rule, p, list);
      return `${srcEnd} ${arrow} ${dstEnd}`;
    };
    const fullRuleLabel = (rule, p = peer()) => {
      const mine = (state && state.mine) || [];
      const theirs = (p && p.displays) || [];
      const srcText = `${HERE} ${dispName(mine, endId(rule.source))} ${SIDE_NAMES[rule.source.side]} ${pct(rule.source)}`;
      const dstText = `${p ? peerName(p) : ''} ${dispName(theirs, endId(rule.target))} ${SIDE_NAMES[rule.target.side]} ${pct(rule.target)}`;
      return t('Source: {source} → Destination: {destination}', { source: srcText, destination: dstText });
    };
    const ruleSummary = (rule, p = peer()) => compactRuleLabel(rule, p);
    const ruleLabelNode = (rule, p = peer(), list = rules()) => {
      const { srcKind, dstKind, srcEnd, dstEnd, arrow } = ruleParts(rule, p, list);
      return el('span', { class: 'cp-rule-text' }, [
        srcKind ? icon(srcKind, 'cp-disp-ico') : null,
        el('span', { class: 'cp-rule-end', text: srcEnd }),
        el('span', { class: 'cp-rule-sep', text: ` ${arrow} ` }),
        dstKind ? icon(dstKind, 'cp-disp-ico') : null,
        el('span', { class: 'cp-rule-end', text: dstEnd }),
      ]);
    };
    const setListStatus = (msg, { undo = false, warn = false } = {}) => {
      listStatusText.textContent = msg || '';
      showIcon(listStatusIcon, !!msg && !!warn);
      listStatus.hidden = !msg;
      undoBtn.hidden = !undo;
      listStatusBar.hidden = !msg && !undo;
    };

    const isNodeIn = (node, root) => !!(node && root && typeof root.contains === 'function' && root.contains(node));
    const isInCard = (node) => isNodeIn(node, wrap);
    const getAttr = (node, name) => {
      if (!node) return '';
      if (typeof node.getAttribute === 'function') return node.getAttribute(name) || '';
      return (node.attributes && node.attributes[name]) || '';
    };
    const hasClass = (node, cls) => {
      if (!node) return false;
      if (node.classList && typeof node.classList.contains === 'function' && node.classList.contains(cls)) return true;
      const raw = (typeof node.className === 'string' && node.className) || getAttr(node, 'class');
      return !!raw && raw.split(/\s+/).includes(cls);
    };
    const ensureCardFocus = () => {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (!isInCard(active) && typeof wrap.focus === 'function') wrap.focus({ preventScroll: true });
    };
    const isInputNode = (node) => {
      if (!node) return false;
      const tag = String(node.tagName || node.tag || '').toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || !!node.isContentEditable;
    };
    const isButtonNode = (node) => {
      if (!node) return false;
      const tag = String(node.tagName || node.tag || '').toLowerCase();
      return tag === 'button';
    };
    const cloneRules = (list) => (Array.isArray(list) ? list : []).map((r) => ({
      id: r.id,
      source: { ...r.source },
      target: { ...r.target },
      modifiers: [...(r.modifiers || [])],
      key: r.key || '',
    }));
    const historyFor = (pid = peerId) => {
      if (!pid) return null;
      let h = historyByPeer.get(pid);
      if (!h) { h = { undo: [], redo: [] }; historyByPeer.set(pid, h); }
      return h;
    };
    const pushUndo = (pid, snapshot) => {
      const h = historyFor(pid);
      if (!h) return;
      h.undo.push(cloneRules(snapshot));
      if (h.undo.length > MAX_HISTORY) h.undo.shift();
      h.redo.length = 0;
    };

    const ensurePortalEntry = (id, color) => {
      const keyId = canonicalId(id);
      let entry = portalEls.get(keyId);
      if (!entry) { entry = { lines: [], hits: {}, row: null, color }; portalEls.set(keyId, entry); }
      if (color) entry.color = color;
      return entry;
    };
    function paintHighlight() {
      const hoverKey = hoveredId ? canonicalId(hoveredId) : '';
      const editKey = editingId ? canonicalId(editingId) : '';
      const conflictKeys = new Set([...conflictIds].map((id) => canonicalId(id)));
      for (const [id, entry] of portalEls.entries()) {
        const isHover = !!hoverKey && id === hoverKey;
        const isEdit = !!editKey && id === editKey;
        const isConflict = conflictKeys.has(id);
        for (const line of entry.lines) {
          if (!line) continue;
          line.classList.toggle('cp-hover', isHover);
          line.classList.toggle('cp-conflict', isConflict);
          line.classList.toggle('cp-editing', isEdit);
        }
        if (entry.row) {
          entry.row.classList.toggle('cp-hover', isHover);
          entry.row.classList.toggle('cp-conflict', isConflict);
          entry.row.classList.toggle('cp-editing', isEdit);
          setStyleVar(entry.row, '--cp-color', entry.color || COLORS[0]);
        }
      }
    }
    const setHover = (id) => { const k = canonicalId(id); if (hoveredId !== k) { hoveredId = k; paintHighlight(); } };
    const clearHover = (id) => { const k = canonicalId(id); if (hoveredId === k) { hoveredId = ''; paintHighlight(); } };

    // Nearest display edge in SVG space for dragging a portal onto another edge or display.
    function nearestEdge(displays, g, vx, vy) {
      let best = null;
      for (const d of displays) {
        const r = g.rect(d);
        for (const side of ['top', 'bottom', 'left', 'right']) {
          const L = edgeLine(r, side);
          const rawF = L.dx ? (vx - L.x) / Math.max(1, L.len) : (vy - L.y) / Math.max(1, L.len);
          const f = Math.max(0, Math.min(1, rawF));
          const q = at(L, f);
          const dist = Math.hypot(vx - q.x, vy - q.y);
          if (!best || dist < best.dist) best = { display: d.id, side, f, dist, L };
        }
      }
      return best;
    }

    function commitRules(next, { recordHistory = true } = {}) {
      const prev = rules();
      if (recordHistory && JSON.stringify(prev) !== JSON.stringify(next)) {
        pushUndo(peerId, prev);
      }
      if (state && Array.isArray(state.peers)) {
        state = { ...state, peers: state.peers.map((x) => (x.id === peerId ? { ...x, rules: next } : x)) };
      }
      drawKey = '';
      api.setPortals({ rules: next, peer: peerId });
    }

    let transferMode = ''; // '' | 'export' | 'import'
    function syncTransfer() {
      const p = peer();
      exportBtn.disabled = !p || where !== 'home' || !rules().length;
      importBtn.disabled = !p || where !== 'home';
      if (where !== 'home') hideTransfer();
    }
    function hideTransfer() {
      transferMode = '';
      transferBoxRow.hidden = true;
    }
    function showExport() {
      const p = peer();
      if (!p || where !== 'home') return;
      const bundle = CursorPortals.exportRules(rules(), {
        mine: (state && state.mine) || [], theirs: p.displays || [],
        local: !!p.local, peerName: p.local ? null : peerName(p),
      });
      if (!bundle) {
        setListStatus(t('These portals cannot be exported because a display has no name or two displays share one.'), { warn: true });
        return;
      }
      transferMode = 'export';
      transferBox.value = JSON.stringify(bundle, null, 2);
      transferBox.readOnly = true;
      transferBox.setAttribute('aria-label', t('Portal export'));
      applyImportBtn.hidden = true;
      transferBoxRow.hidden = false;
      setListStatus(t('Portal export ready. Copy it or save it as a .json file.'), { undo: false });
      if (transferBox.focus) transferBox.focus();
    }
    function showImport() {
      if (!peer() || where !== 'home') return;
      transferMode = 'import';
      transferBox.value = '';
      transferBox.readOnly = false;
      transferBox.setAttribute('aria-label', t('Portal export to import'));
      applyImportBtn.hidden = false;
      transferBoxRow.hidden = false;
      if (transferBox.focus) transferBox.focus();
    }
    function applyImport() {
      const p = peer();
      if (!p || where !== 'home' || transferMode !== 'import') return;
      const refuse = () => setListStatus(
        t('Import refused: a display named in it is not here (or is not unique), or a portal would overlap another one.'), { warn: true });
      const imported = CursorPortals.importRules(transferBox.value, {
        mine: (state && state.mine) || [], theirs: p.displays || [],
        local: !!p.local, peerName: p.local ? null : peerName(p),
      });
      if (!imported) return refuse();
      const reserved = ((state && state.peers) || []).filter((x) => x.id !== peerId)
        .flatMap((x) => (x.rules || []).map((r) => r.source));
      if (imported.some((r) => reserved.some((s) => CursorPortals.overlaps(s, r.source)))) return refuse();
      hideTransfer();
      editingId = '';
      retargetMode = false;
      pick.src = null;
      pick.dst = null;
      commitRules(imported);
      redraw();
      setListStatus(t('Imported {count} portals.', { count: imported.length }), { undo: true });
    }

    function startEdit(rule, { retarget = false } = {}) {
      if (!rule) return;
      ensureCardFocus();
      editingId = rule.id;
      retargetMode = !!retarget;
      pick.src = { ...rule.source };
      pick.dst = retarget ? null : { ...rule.target };
      pick.mods = new Set(rule.modifiers || []);
      pick.key = rule.key || '';
      paintChips();
      if (key.el.value !== pick.key) key.set(pick.key);
      setListStatus('');
      closeMenu();
      redraw();
    }

    function cancelDraft() {
      ensureCardFocus();
      editingId = '';
      retargetMode = false;
      pick.src = null;
      pick.dst = null;
      pick.mods = new Set(['Command']);
      pick.key = '';
      conflictIds = new Set();
      paintChips();
      if (key.el.value !== pick.key) key.set(pick.key);
      closeMenu();
      redraw();
    }

    function buildEditedList(cur, candidate, baseRules = rules()) {
      const pair = localPairOf(cur, baseRules);
      if (!pair) return { next: baseRules.map((r) => (r.id === cur.id ? candidate : r)), pair: null, updatedPair: null };
      const updatedPair = {
        id: pair.id,
        source: { ...candidate.target },
        target: { ...candidate.source },
        modifiers: [...candidate.modifiers],
        key: candidate.key,
      };
      const next = baseRules.map((r) => (r.id === cur.id ? candidate : r.id === pair.id ? updatedPair : r));
      return { next, pair, updatedPair };
    }

    function applyEdit() {
      if (!editingId) return;
      const cur = rules().find((r) => r.id === editingId);
      if (!cur) { editingId = ''; redraw(); return; }
      if (!pick.src || !pick.dst) { redraw(); return; }
      const candidate = {
        id: editingId,
        source: { ...pick.src },
        target: { ...pick.dst },
        modifiers: [...pick.mods].sort(),
        key: pick.key,
      };
      const { next } = buildEditedList(cur, candidate);
      const why = problem(candidate, next, editingId);
      if (why) { redraw(); return; }
      const p = peer();
      const norm = CursorPortals.normalize(next, { local: !!(p && p.local) });
      if (!norm) { redraw(); return; }
      if (JSON.stringify(rules()) !== JSON.stringify(norm)) {
        retargetMode = false;
        setListStatus('');
        commitRules(norm);
      }
      redraw();
    }

    function startLineDrag(ev, P, end, sel, ruleForDrag, bar, handles) {
      if (!ev || (ev.button !== undefined && ev.button !== 0)) return;
      if (ev.preventDefault) ev.preventDefault();
      const svg = P.svg;
      const g = P.box;
      if (!g || typeof svg.getBoundingClientRect !== 'function') {
        if (ruleForDrag) startEdit((canonicalEntry(ruleForDrag.id) || { rule: ruleForDrag }).rule);
        return;
      }
      const target = ev.currentTarget || bar;
      if (target && target.setPointerCapture && ev.pointerId !== undefined) target.setPointerCapture(ev.pointerId);
      const toSvg = (e) => {
        const rect = svg.getBoundingClientRect();
        return {
          vx: (e.clientX - rect.left) * VW / Math.max(1, rect.width),
          vy: (e.clientY - rect.top) * VH / Math.max(1, rect.height),
        };
      };
      const startPt = toSvg(ev);
      let activeSel = sel;
      const span = Math.max(0.05, snap(activeSel.to - activeSel.from));
      const initFrom = activeSel.from;
      const initDisp = activeSel.display;
      const initSide = activeSel.side;
      const initDispObj = P.displays.find((x) => x.id === initDisp);
      const initL = initDispObj ? edgeLine(g.rect(initDispObj), initSide) : null;
      let moved = false;

      const move = (e) => {
        const pt = toSvg(e);
        if (!moved && Math.hypot(pt.vx - startPt.vx, pt.vy - startPt.vy) < 3) return;
        if (!moved) {
          moved = true;
          if (ruleForDrag && editingId !== ruleForDrag.id) {
            editingId = ruleForDrag.id;
            retargetMode = false;
            pick.src = { ...ruleForDrag.source };
            pick.dst = { ...ruleForDrag.target };
            pick.mods = new Set(ruleForDrag.modifiers || []);
            pick.key = ruleForDrag.key || '';
            activeSel = pick[end];
            paintChips();
            if (key.el.value !== pick.key) key.set(pick.key);
          }
        }
        const near = nearestEdge(P.displays, g, pt.vx, pt.vy);
        const curDispObj = P.displays.find((x) => x.id === activeSel.display);
        const curL = curDispObj ? edgeLine(g.rect(curDispObj), activeSel.side) : null;
        let curDist = Infinity;
        if (curL) {
          const cf = Math.max(0, Math.min(1, curL.dx ? (pt.vx - curL.x) / Math.max(1, curL.len) : (pt.vy - curL.y) / Math.max(1, curL.len)));
          const cq = at(curL, cf);
          curDist = Math.hypot(pt.vx - cq.x, pt.vy - cq.y);
        }
        if (near && (near.display !== activeSel.display || near.side !== activeSel.side) && curDist > 18 && near.dist < 28) {
          activeSel.display = near.display;
          activeSel.side = near.side;
          const f0 = snap(Math.max(0, Math.min(1 - span, near.f - span / 2)));
          activeSel.from = f0;
          activeSel.to = snap(Math.min(1, f0 + span));
          if (activeSel.to <= activeSel.from) activeSel.to = snap(Math.min(1, activeSel.from + 0.05));
          const nL = near.L;
          if (bar) {
            const a2 = at(nL, activeSel.from), b2 = at(nL, activeSel.to);
            bar.setAttribute('x1', a2.x); bar.setAttribute('y1', a2.y); bar.setAttribute('x2', b2.x); bar.setAttribute('y2', b2.y);
          }
          if (handles) {
            const p0 = at(nL, activeSel.from), p1 = at(nL, activeSel.to);
            if (handles.from) { handles.from.setAttribute('cx', p0.x); handles.from.setAttribute('cy', p0.y); }
            if (handles.to) { handles.to.setAttribute('cx', p1.x); handles.to.setAttribute('cy', p1.y); }
          }
          return;
        }
        const L = curL || initL;
        if (!L) return;
        let f0;
        if (activeSel.display === initDisp && activeSel.side === initSide && initL) {
          const df = initL.dx ? (pt.vx - startPt.vx) / Math.max(1, initL.len) : (pt.vy - startPt.vy) / Math.max(1, initL.len);
          f0 = snap(Math.max(0, Math.min(1 - span, initFrom + df)));
        } else {
          const cf = L.dx ? (pt.vx - L.x) / Math.max(1, L.len) : (pt.vy - L.y) / Math.max(1, L.len);
          f0 = snap(Math.max(0, Math.min(1 - span, cf - span / 2)));
        }
        activeSel.from = f0;
        activeSel.to = snap(Math.min(1, f0 + span));
        if (activeSel.to <= activeSel.from) activeSel.to = snap(Math.min(1, activeSel.from + 0.05));
        const a2 = at(L, activeSel.from), b2 = at(L, activeSel.to);
        if (bar) { bar.setAttribute('x1', a2.x); bar.setAttribute('y1', a2.y); bar.setAttribute('x2', b2.x); bar.setAttribute('y2', b2.y); }
        if (handles) {
          if (handles.from) { handles.from.setAttribute('cx', a2.x); handles.from.setAttribute('cy', a2.y); }
          if (handles.to) { handles.to.setAttribute('cx', b2.x); handles.to.setAttribute('cy', b2.y); }
        }
      };
      const up = () => {
        if (target) { target.onpointermove = null; target.onpointerup = null; target.onpointercancel = null; }
        if (moved) {
          if (editingId) applyEdit(); else redraw();
        } else if (ruleForDrag) {
          startEdit((canonicalEntry(ruleForDrag.id) || { rule: ruleForDrag }).rule);
        }
      };
      if (target) {
        target.onpointermove = move;
        target.onpointerup = up;
        target.onpointercancel = up;
      }
    }

    // ---- drawing one panel ----
    function computeSegmentInsets(segments) {
      const insets = new Map();
      const oppositeCoincident = (u, v) => {
        if (u.L.dx !== v.L.dx || u.L.dy !== v.L.dy || u.L.nx !== -v.L.nx || u.L.ny !== -v.L.ny) return false;
        if (u.L.dx) return Math.abs(u.L.y - v.L.y) < 1.5 && Math.max(u.a.x, v.a.x) < Math.min(u.b.x, v.b.x) - 0.5;
        return Math.abs(u.L.x - v.L.x) < 1.5 && Math.max(u.a.y, v.a.y) < Math.min(u.b.y, v.b.y) - 0.5;
      };
      const sameEdgeOverlaps = (u, v) =>
        u.display === v.display && u.side === v.side && Math.max(u.from, v.from) < Math.min(u.to, v.to) - 1e-6;
      const slots = new Map();
      for (let i = 0; i < segments.length; i++) {
        const u = segments[i];
        const hasOpposite = segments.some((v, j) => j !== i && oppositeCoincident(u, v));
        const usedSlots = new Set();
        for (let j = 0; j < i; j++) {
          if (sameEdgeOverlaps(u, segments[j])) usedSlots.add(slots.get(segments[j].key));
        }
        let slot = 0;
        while (usedSlots.has(slot)) slot++;
        slots.set(u.key, slot);
        const perp = u.L.dx ? u.r.h : u.r.w;
        const base = hasOpposite ? Math.min(4, Math.max(2, perp * 0.18)) : 0;
        const extra = slot > 0 ? slot * Math.min(4.5, Math.max(2, perp * 0.14)) : 0;
        insets.set(u.key, { inset: base + extra, coincident: hasOpposite || slot > 0 });
      }
      return insets;
    }

    function drawPanel(P, displays, end, otherRules, mine) {
      P.displays = displays;
      const svg = P.svg;
      svg.replaceChildren();
      const g = fit(displays);
      P.box = g;
      if (!g) {
        const txt = svgEl('text', { x: VW / 2, y: VH / 2, 'text-anchor': 'middle', class: 'cp-empty' });
        txt.textContent = t('No displays yet');
        svg.append(txt);
        return;
      }
      const p = peer();
      const panelOs = mine ? OS : peerOs(p);
      for (const d of order(displays)) {
        const r = g.rect(d);
        const rect = svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 4, class: 'cp-disp' });
        const titleEl = svgEl('title');
        titleEl.textContent = dispName(displays, d.id);
        rect.append(titleEl);
        svg.append(rect);
        const labelText = dispSvgLabel(displays, d.id, r.w, panelOs);
        const kind = dispIconKind(d);
        const showGlyph = !!kind && r.w >= 24 && r.h >= 32;
        if (showGlyph) {
          const gSize = 12;
          const gx = r.x + r.w / 2 - gSize / 2;
          const gy = r.y + r.h / 2 - gSize;
          const glyph = svgEl('g', {
            class: 'cp-disp-glyph',
            'data-icon': kind,
            'aria-hidden': 'true',
            transform: `translate(${gx} ${gy}) scale(${gSize / 20})`,
          });
          glyph.append(svgEl('path', { d: ICONS[kind] }));
          svg.append(glyph);
        }
        const labelY = showGlyph ? r.y + r.h / 2 + 10 : r.y + r.h / 2 + 4;
        const label = svgEl('text', { x: r.x + r.w / 2, y: labelY, 'text-anchor': 'middle', class: (rawDispName(d) || isBuiltInDisp(d)) ? 'cp-disp-n cp-disp-name' : 'cp-disp-n' });
        label.textContent = labelText;
        svg.append(label);
      }
      // the edges to click (drawn before saved portals so clicking/dragging a saved portal takes priority)
      const chooseWhole = (dispId, sideName) => {
        ensureCardFocus();
        pick[end] = { display: dispId, side: sideName, from: 0, to: 1 };
        if (editingId && pick.src && pick.dst) applyEdit();
        else redraw();
      };
      for (const d of order(displays)) {
        const r = g.rect(d);
        for (const side of ['top', 'bottom', 'left', 'right']) {
          const L = edgeLine(r, side);
          const b = at(L, 1);
          const hit = svgEl('line', { x1: L.x, y1: L.y, x2: b.x, y2: b.y, class: 'cp-edge', tabindex: 0, role: 'button',
            'aria-label': `${mine ? HERE : (p && p.local ? t('Destination') : t('Other computer'))}, ${dispName(displays, d.id)}, ${SIDE_NAMES[side]} ${t('edge')}` });
          const choose = () => {
            ensureCardFocus();
            const cur = pick[end];
            pick[end] = cur && cur.display === d.id && cur.side === side ? cur : { display: d.id, side, from: 0, to: 1 };
            if (editingId && pick.src && pick.dst) applyEdit();
            else redraw();
          };
          hit.onclick = choose;
          hit.ondblclick = (ev) => {
            if (ev && ev.stopPropagation) ev.stopPropagation();
            chooseWhole(d.id, side);
          };
          hit.onkeydown = (ev) => {
            if (!ev) return;
            if (ev.key === ' ') {
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
              choose();
            } else if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey) {
              const cur = pick[end];
              const alreadyPicked = !!(cur && cur.display === d.id && cur.side === side);
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
              if (!alreadyPicked) choose();
              else if (editingId) cancelDraft();
              else if (!add.disabled && !add.hidden) addRule();
            }
          };
          svg.append(hit);
        }
      }
      // Collect visible portal segments (saved + active selection) so coincident edges offset inward into each display.
      const editingCur = editingId ? otherRules.find((r) => r.id === editingId) : null;
      const editingPair = editingCur ? localPairOf(editingCur, otherRules, p) : null;
      const hiddenEditIds = new Set(editingId ? (editingPair ? [editingId, editingPair.id] : [editingId]) : []);
      const segments = [];
      for (const rule of otherRules) {
        if (hiddenEditIds.has(rule.id)) continue;
        const e = mine ? rule.source : rule.target;
        const d = !e.unmatched && displays.find((x) => x.id === e.display);
        if (!d) continue;
        const r = g.rect(d);
        const L = edgeLine(r, e.side);
        segments.push({ key: rule.id, display: e.display, side: e.side, from: e.from, to: e.to, r, L, a: at(L, e.from), b: at(L, e.to) });
      }
      const sel = pick[end];
      const selDisp = sel && displays.find((x) => x.id === sel.display);
      if (selDisp) {
        const r = g.rect(selDisp);
        const L = edgeLine(r, sel.side);
        segments.push({ key: '__sel__', display: sel.display, side: sel.side, from: sel.from, to: sel.to, r, L, a: at(L, sel.from), b: at(L, sel.to) });
      }
      const insets = computeSegmentInsets(segments);

      // saved portals, each in its colour: click to edit, right-click for menu, hover to highlight, drag to move
      otherRules.forEach((rule) => {
        const color = ruleColor(rule.id);
        const entry = ensurePortalEntry(rule.id, color);
        if (hiddenEditIds.has(rule.id)) return; // drawn below as the active editable range with handles
        const e = mine ? rule.source : rule.target;
        const d = !e.unmatched && displays.find((x) => x.id === e.display);
        if (!d) return;
        const info = insets.get(rule.id) || { inset: 0, coincident: false };
        const L = offsetLine(edgeLine(g.rect(d), e.side), info.inset);
        const a = at(L, e.from), b = at(L, e.to);
        const summary = ruleSummary(rule);
        const line = svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'cp-saved', stroke: color, 'data-rule-id': rule.id });
        setStyleVar(line, '--cp-color', color);
        const hitAttrs = {
          x1: a.x, y1: a.y, x2: b.x, y2: b.y,
          class: 'cp-saved-hit', tabindex: 0, role: 'button',
          'data-rule-id': rule.id,
          'data-end': end,
          'aria-label': `${t('Edit portal')}: ${summary}`,
        };
        if (info.coincident) hitAttrs['data-coincident'] = 'true';
        const hitLine = svgEl('line', hitAttrs);
        const tip = svgEl('title');
        tip.textContent = summary;
        hitLine.append(tip);
        const primary = (canonicalEntry(rule.id, otherRules, p) || { rule }).rule;
        hitLine.onclick = (ev) => { if (ev && ev.stopPropagation) ev.stopPropagation(); startEdit(primary); };
        hitLine.ondblclick = (ev) => {
          if (ev && ev.stopPropagation) ev.stopPropagation();
          if (editingId !== primary.id) startEdit(primary);
          chooseWhole(e.display, e.side);
        };
        hitLine.oncontextmenu = (ev) => {
          if (ev && ev.preventDefault) ev.preventDefault();
          if (ev && ev.stopPropagation) ev.stopPropagation();
          openMenu(primary, { trigger: hitLine, x: ev && ev.clientX, y: ev && ev.clientY, focus: 'first' });
        };
        hitLine.onpointerenter = () => setHover(rule.id);
        hitLine.onpointerleave = () => clearHover(rule.id);
        hitLine.onfocus = () => setHover(rule.id);
        hitLine.onblur = () => clearHover(rule.id);
        hitLine.onkeydown = (ev) => {
          if (!ev) return;
          if (ev.key === 'Enter' || ev.key === ' ') {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            startEdit(primary);
          } else if (ev.key === 'Tab' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
            if (stepPortalFocus(ev.shiftKey ? -1 : 1, hitLine)) {
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
            }
          } else if (ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey)) {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            openMenu(primary, { trigger: hitLine, focus: 'first' });
          }
        };
        hitLine.onpointerdown = (ev) => startLineDrag(ev, P, end, { ...e }, rule, line, null);
        entry.lines.push(line);
        entry.hits[end] = hitLine;
        svg.append(line, hitLine);
      });
      // the chosen edge (new draft or active in-place edit): its range and two handles
      const d = selDisp;
      P.handles = null;
      if (!d) { if (sel) pick[end] = null; return; }
      const activeColor = editingId ? ruleColor(editingId) : COLORS[0];
      const baseL = edgeLine(g.rect(d), sel.side);
      const selInfo = insets.get('__sel__') || { inset: 0, coincident: false };
      const L = offsetLine(baseL, selInfo.inset);
      const a = at(L, sel.from), b = at(L, sel.to);
      svg.append(svgEl('line', { x1: baseL.x, y1: baseL.y, x2: at(baseL, 1).x, y2: at(baseL, 1).y, class: 'cp-edge-on' }));
      const bar = svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'cp-range', 'data-end': end });
      setStyleVar(bar, '--cp-color', activeColor);
      if (editingId) {
        const entry = ensurePortalEntry(editingId, activeColor);
        entry.lines.push(bar);
      }
      svg.append(bar);
      // the portal shape that opens in the preview
      const mid = at(L, (sel.from + sel.to) / 2);
      const len = Math.max(6, (sel.to - sel.from) * L.len);
      const portal = svgEl('ellipse', { cx: mid.x, cy: mid.y, rx: L.dx ? len / 2 : 4, ry: L.dy ? len / 2 : 4, class: 'cp-portal' });
      svg.append(portal);
      P.portal = portal;
      P.line = L;
      P.sel = sel;
      const handles = {};
      P.handles = handles;
      bar.onpointerdown = (ev) => startLineDrag(ev, P, end, sel, null, bar, handles);
      bar.ondblclick = (ev) => {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        chooseWhole(sel.display, sel.side);
      };
      bar.oncontextmenu = (ev) => {
        if (!editingId) return;
        const r = rules().find((x) => x.id === editingId);
        if (!r) return;
        if (ev && ev.preventDefault) ev.preventDefault();
        if (ev && ev.stopPropagation) ev.stopPropagation();
        openMenu(r, { trigger: bar, x: ev && ev.clientX, y: ev && ev.clientY, focus: 'first' });
      };
      bar.onpointerenter = () => { if (editingId) setHover(editingId); };
      bar.onpointerleave = () => { if (editingId) clearHover(editingId); };
      for (const which of ['from', 'to']) {
        const p = at(L, sel[which]);
        const h = svgEl('circle', { cx: p.x, cy: p.y, r: 6.5, class: 'cp-handle', tabindex: 0, role: 'slider',
          'data-end': end, 'data-handle': which,
          'aria-label': `${end === 'src' ? t('Source') : t('Destination')} ${which === 'from' ? t('start') : t('end')}`,
          'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(sel[which] * 100) });
        setStyleVar(h, '--cp-color', activeColor);
        handles[which] = h;
        const setTo = (v, fine = false) => {
          const minSpan = fine ? 0.01 : Math.min(0.05, Math.max(0.01, snap1(sel.to - sel.from)));
          const val = snap1(v);
          if (which === 'from') sel.from = Math.max(0, Math.min(val, snap1(sel.to - minSpan)));
          else sel.to = Math.min(1, Math.max(val, snap1(sel.from + minSpan)));
          if (editingId) applyEdit(); else redraw();
        };
        h.onkeydown = (ev) => {
          if (!ev || ev.metaKey || ev.ctrlKey) return;
          if (ev.altKey) {
            if (nudgePortal(end, ev.key, !!ev.shiftKey)) {
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
            }
            return;
          }
          const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[ev.key];
          if (dir === undefined) return;
          if (ev.preventDefault) ev.preventDefault();
          if (ev.stopPropagation) ev.stopPropagation();
          const fine = !!ev.shiftKey;
          setTo(sel[which] + dir * (fine ? 0.01 : 0.05), fine);
        };
        h.onpointerdown = (ev) => {
          if (ev.preventDefault) ev.preventDefault();
          if (ev.stopPropagation) ev.stopPropagation();
          if (h.setPointerCapture && ev.pointerId !== undefined) h.setPointerCapture(ev.pointerId);
          const move = (e) => {
            if (typeof svg.getBoundingClientRect !== 'function') return;
            const rect = svg.getBoundingClientRect();
            const vx = (e.clientX - rect.left) * VW / Math.max(1, rect.width), vy = (e.clientY - rect.top) * VH / Math.max(1, rect.height);
            const f = L.dx ? (vx - L.x) / L.len : (vy - L.y) / L.len;
            const v = snap(f);
            if (which === 'from') sel.from = Math.max(0, Math.min(v, sel.to - 0.05));
            else sel.to = Math.min(1, Math.max(v, sel.from + 0.05));
            const q = at(L, sel[which]);
            h.setAttribute('cx', q.x); h.setAttribute('cy', q.y);
            const a2 = at(L, sel.from), b2 = at(L, sel.to);
            bar.setAttribute('x1', a2.x); bar.setAttribute('y1', a2.y); bar.setAttribute('x2', b2.x); bar.setAttribute('y2', b2.y);
          };
          const up = () => {
            h.onpointermove = null; h.onpointerup = null; h.onpointercancel = null;
            if (editingId) applyEdit(); else redraw();
          };
          h.onpointermove = move;
          h.onpointerup = up;
          h.onpointercancel = up;
        };
        svg.append(h);
      }
    }

    // ---- the preview: pointer closes in, the portal opens, through, out the other side ----
    const cursorM = svgEl('path', { d: 'M0 0 L0 13 L3.5 9.5 L6 15 L8 14 L5.5 8.5 L10 8.5 Z', class: 'cp-cursor' });
    const cursorT = svgEl('path', { d: 'M0 0 L0 13 L3.5 9.5 L6 15 L8 14 L5.5 8.5 L10 8.5 Z', class: 'cp-cursor' });
    let anim = 0;
    const ease = (x) => x * x * (3 - 2 * x);
    function frame(now) {
      anim = 0;
      if (!wrap.isConnected || !state || !state.on || !mineP.sel || !theirsP.sel || !pick.src || !pick.dst) return;
      const T = 3200, p = (now % T) / T;
      const L1 = mineP.line, L2 = theirsP.line;
      const m1 = at(L1, (pick.src.from + pick.src.to) / 2), m2 = at(L2, (pick.dst.from + pick.dst.to) / 2);
      const IN = 46; // how far inside the display the pointer starts / ends
      const place = (c, x, y, o) => { c.setAttribute('transform', `translate(${x} ${y})`); c.style.opacity = String(o); };
      let open1 = 0, open2 = 0;
      if (p < 0.45) { // approaching: inward start, moving out to the edge
        const q = ease(p / 0.45);
        place(cursorM, m1.x - L1.nx * IN * (1 - q), m1.y - L1.ny * IN * (1 - q), 1);
        open1 = Math.max(0, (q - 0.55) / 0.45); // opens when close
        place(cursorT, m2.x, m2.y, 0);
      } else if (p < 0.55) { // through
        open1 = 1 - (p - 0.45) / 0.1; open2 = (p - 0.45) / 0.1;
        place(cursorM, m1.x, m1.y, 0);
        place(cursorT, m2.x, m2.y, 0);
      } else if (p < 0.9) { // coming out on the other computer
        const q = ease((p - 0.55) / 0.35);
        open2 = Math.max(0, 1 - q * 1.6);
        place(cursorT, m2.x - L2.nx * IN * q, m2.y - L2.ny * IN * q, 1);
        place(cursorM, m1.x, m1.y, 0);
      } else {
        place(cursorT, m2.x - L2.nx * IN, m2.y - L2.ny * IN, 1 - (p - 0.9) / 0.1);
        place(cursorM, m1.x, m1.y, 0);
      }
      mineP.portal.style.opacity = String(open1);
      theirsP.portal.style.opacity = String(open2);
      const sc = (P, o) => { const c = at(P.line, (P.sel.from + P.sel.to) / 2); P.portal.setAttribute('transform', `translate(${c.x} ${c.y}) scale(${0.3 + 0.7 * o}) translate(${-c.x} ${-c.y})`); };
      sc(mineP, open1); sc(theirsP, open2);
      anim = requestAnimationFrame(frame);
    }
    const play = () => {
      if (typeof requestAnimationFrame !== 'function' || anim) return;
      if (!mineP.sel || !theirsP.sel) return;
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { // shown open, no motion
        mineP.portal.style.opacity = '1'; theirsP.portal.style.opacity = '1';
        return;
      }
      mineP.svg.append(cursorM);
      theirsP.svg.append(cursorT);
      anim = requestAnimationFrame(frame);
    };

    const xIcon = () => { const v = svgEl('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' }); v.append(svgEl('path', { d: 'M5 5 15 15 M15 5 5 15' })); return v; };
    const moreIcon = () => {
      const v = svgEl('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' });
      v.append(svgEl('circle', { cx: 4.5, cy: 10, r: 1.5 }), svgEl('circle', { cx: 10, cy: 10, r: 1.5 }), svgEl('circle', { cx: 15.5, cy: 10, r: 1.5 }));
      return v;
    };

    // ---- checks, conflicts, make room, shared target warning, add, edit, reverse, remove, undo ----
    function reservedSourcesFor(p) {
      if (!state || !p) return [];
      const peers = state.peers || [];
      if (p.local) {
        const explicit = Array.isArray(p.reservedSources) ? p.reservedSources : [];
        const remote = peers.filter((other) => !other.local).flatMap((other) => (other.rules || []).map((r) => r.source));
        return [...explicit, ...remote];
      }
      const localPeer = peers.find((other) => other.local);
      return localPeer && Array.isArray(localPeer.rules) ? localPeer.rules.map((r) => r.source) : [];
    }
    function draft() {
      if (!pick.src || !pick.dst) return null;
      return {
        id: editingId || `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        source: { ...pick.src }, target: { ...pick.dst }, modifiers: [...pick.mods].sort(), key: pick.key,
      };
    }
    function excludeIdsFor(excludeId) {
      const ids = new Set();
      if (!excludeId) return ids;
      ids.add(excludeId);
      const cur = rules().find((r) => r.id === excludeId);
      const pair = cur ? localPairOf(cur) : null;
      if (pair) ids.add(pair.id);
      return ids;
    }
    function sourceConflicts(src, excludeId = editingId) {
      if (!src) return { own: [], reserved: false };
      const p = peer();
      const skip = excludeId instanceof Set ? excludeId : excludeIdsFor(excludeId);
      const own = rules().filter((r) => !skip.has(r.id) && CursorPortals.overlaps(r.source, src));
      const reserved = reservedSourcesFor(p).some((source) => CursorPortals.overlaps(source, src));
      return { own, reserved };
    }
    function makeRoomPlan(src, excludeId = editingId) {
      const p = peer();
      if (!p || !src || where !== 'home') return null;
      const skip = excludeIdsFor(excludeId);
      const { own, reserved } = sourceConflicts(src, skip);
      if (reserved || !own.length) return null;
      const mine = (state && state.mine) || [];
      let adjustedSrc = { ...src };
      const updates = new Map();
      const pairTargetUpdates = new Map();
      for (const r of own) {
        const eFrom = r.source.from, eTo = r.source.to;
        const iFrom = adjustedSrc.from, iTo = adjustedSrc.to;
        const leftLen = iFrom - eFrom, rightLen = eTo - iTo;
        let nextSrc;
        if (leftLen >= 0.05 || rightLen >= 0.05) {
          nextSrc = leftLen >= rightLen
            ? { ...r.source, to: Math.min(iFrom, snap(iFrom)) }
            : { ...r.source, from: Math.max(iTo, snap(iTo)) };
          if (!(nextSrc.to - nextSrc.from >= 0.049)) return null;
        } else if (own.length === 1 && eTo - eFrom >= 0.1) {
          const mid = snap((eFrom + eTo) / 2);
          if (!(mid > eFrom && mid < eTo)) return null;
          nextSrc = { ...r.source, from: eFrom, to: mid };
          adjustedSrc = { ...adjustedSrc, from: mid, to: eTo };
        } else {
          return null;
        }
        updates.set(r.id, { ...r, source: nextSrc });
        const rp = localPairOf(r);
        if (rp && !skip.has(rp.id) && !updates.has(rp.id)) {
          pairTargetUpdates.set(rp.id, { ...rp, target: { ...nextSrc } });
        }
      }
      const nextBase = rules().map((r) => updates.get(r.id) || pairTargetUpdates.get(r.id) || r);
      let forNorm = nextBase;
      if (excludeId) {
        const cur = nextBase.find((r) => r.id === excludeId);
        if (cur) {
          const cand = { ...cur, source: adjustedSrc, ...(pick.dst ? { target: { ...pick.dst } } : {}), modifiers: [...pick.mods].sort(), key: pick.key };
          forNorm = buildEditedList(cur, cand, nextBase).next;
        }
      }
      if (!CursorPortals.normalize(forNorm, { local: !!p.local })) return null;
      for (const updated of updates.values()) {
        if (!CursorPortals.usableSource(mine, updated)) return null;
      }
      return { nextBase, adjustedSrc };
    }
    function doMakeRoom() {
      const plan = makeRoomPlan(pick.src, editingId);
      if (!plan) return;
      ensureCardFocus();
      const p = peer();
      pick.src = { ...plan.adjustedSrc };
      if (editingId && pick.dst) {
        const cur = plan.nextBase.find((r) => r.id === editingId);
        const candidate = {
          id: editingId, source: { ...pick.src }, target: { ...pick.dst },
          modifiers: [...pick.mods].sort(), key: pick.key,
        };
        const next = cur ? buildEditedList(cur, candidate, plan.nextBase).next : plan.nextBase.map((r) => (r.id === editingId ? candidate : r));
        const norm = CursorPortals.normalize(next, { local: !!(p && p.local) });
        if (norm && !problem(candidate, norm, editingId)) {
          commitRules(norm);
        } else {
          const normBase = CursorPortals.normalize(plan.nextBase, { local: !!(p && p.local) });
          if (normBase) commitRules(normBase);
        }
      } else {
        const normBase = CursorPortals.normalize(plan.nextBase, { local: !!(p && p.local) });
        if (normBase) commitRules(normBase);
      }
      setListStatus('');
      redraw();
    }

    function sharedTargetGroup() {
      const p = peer();
      if (p && p.local) return null; // local portals have explicit reverse rules rather than remote return exits
      const listRules = rules();
      const entries = listRules.map((r) => ({
        id: r.id,
        target: (editingId === r.id && pick.dst) ? pick.dst : r.target,
        isDraft: false,
      }));
      if (!editingId && pick.dst) entries.push({ id: '__draft__', target: pick.dst, isDraft: true });
      for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
          if (CursorPortals.overlaps(entries[i].target, entries[j].target)) {
            const seed = entries[i].target;
            const group = entries.filter((e) => e.target.display === seed.display && e.target.side === seed.side &&
              entries.some((other) => other !== e && CursorPortals.overlaps(other.target, e.target)));
            return group;
          }
        }
      }
      return null;
    }
    function doSplitTarget() {
      const p = peer();
      const group = sharedTargetGroup();
      if (!p || !group || group.length < 2 || where !== 'home') return;
      ensureCardFocus();
      const lo = Math.min(...group.map((g) => g.target.from));
      const hi = Math.max(...group.map((g) => g.target.to));
      const span = hi - lo;
      if (span < group.length * 0.05) return;
      const updates = new Map();
      for (let i = 0; i < group.length; i++) {
        const f0 = i === 0 ? lo : snap(lo + (span * i) / group.length);
        const f1 = i === group.length - 1 ? hi : snap(lo + (span * (i + 1)) / group.length);
        if (!(f1 > f0)) return;
        updates.set(group[i].id, { ...group[i].target, from: f0, to: f1 });
      }
      if (updates.has('__draft__')) pick.dst = updates.get('__draft__');
      if (editingId && updates.has(editingId)) pick.dst = updates.get(editingId);
      const next = rules().map((r) => (updates.has(r.id) ? { ...r, target: updates.get(r.id) } : r));
      const norm = CursorPortals.normalize(next, { local: !!p.local });
      if (norm) commitRules(norm);
      redraw();
    }

    function problem(rule, next = null, excludeId = editingId) {
      const p = peer();
      if (!state || !state.supported) return t('Update TwinDesk on both computers to use portals.');
      if (where !== 'home') return awayMessage();
      if (!p) return t('Connect a computer to set up a portal.');
      if (!rule) return !pick.src ? (OS === 'mac' ? t('Click an edge of a display on this Mac.') : OS === 'win' ? t('Click an edge of a display on this PC.') : t('Click an edge of a display on this computer.')) : t('Click an edge of a display on {name}.', { name: peerName(p) });
      if (p.local && rule.source.display === rule.target.display) return t('Choose a different display for the destination.');
      const cur = excludeId ? rules().find((r) => r.id === excludeId) : null;
      const pair = cur ? localPairOf(cur) : null;
      const skip = excludeIdsFor(excludeId);
      const candidateList = next || (cur ? buildEditedList(cur, rule).next : [...rules(), rule]);
      const { own, reserved } = sourceConflicts(rule.source, skip);
      if (reserved || own.length || !CursorPortals.normalize(candidateList, { local: !!p.local })) {
        return t('This part of the edge already has a portal. Move the handles or remove the other one.');
      }
      if (p.local && !CursorPortals.usableTarget(state.mine || [], rule.source)) return t('That display isn’t available on {name}.', { name: HERE });
      if (!CursorPortals.usableSource(state.mine || [], rule)) return t('This edge touches another display here: choose a key to hold.');
      if (!CursorPortals.usableTarget(p.displays || [], rule.target)) return t('That display isn’t available on {name}.', { name: peerName(p) });
      if (pair) {
        const updatedPair = { id: pair.id, source: { ...rule.target }, target: { ...rule.source }, modifiers: [...rule.modifiers], key: rule.key };
        const pairConf = sourceConflicts(updatedPair.source, skip);
        if (pairConf.reserved || pairConf.own.length) {
          return t('This part of the edge already has a portal. Move the handles or remove the other one.');
        }
        if (!CursorPortals.usableSource(state.mine || [], updatedPair)) return t('This edge touches another display here: choose a key to hold.');
      }
      return '';
    }
    function updateEditUI() {
      const cur = editingId ? rules().find((r) => r.id === editingId) : null;
      const isEditing = !!cur;
      editBanner.hidden = !isEditing;
      keysGroup.classList.toggle('cp-editing', isEditing);
      if (isEditing) {
        const color = ruleColor(cur.id);
        editDot.style.background = color;
        setStyleVar(keysGroup, '--cp-color', color);
        editLabel.textContent = t('Editing: {portal}', { portal: compactRuleLabel(cur) });
        if (keysRow.label) keysRow.label.textContent = t('Keys for this portal');
        if (typeof keysRow.setHint === 'function') keysRow.setHint(t('Changes apply immediately to this portal.'));
      } else {
        editLabel.textContent = '';
        if (keysRow.label) keysRow.label.textContent = t('Hold to go through');
        if (typeof keysRow.setHint === 'function') keysRow.setHint(t('Held while the pointer reaches the portal. Needed on an edge that touches another display here.'));
      }
    }
    function check() {
      updateEditUI();
      const d = draft();
      const skip = excludeIdsFor(editingId);
      const srcConf = pick.src ? sourceConflicts(pick.src, skip) : { own: [], reserved: false };
      const cur = editingId ? rules().find((r) => r.id === editingId) : null;
      const dstPairConf = (cur && localPairOf(cur) && pick.dst) ? sourceConflicts(pick.dst, skip) : { own: [], reserved: false };
      conflictIds = new Set([...srcConf.own, ...dstPairConf.own].map((r) => r.id));
      const hasOverlap = !!(srcConf.own.length || srcConf.reserved || dstPairConf.own.length || dstPairConf.reserved);
      let why = problem(d);
      if (!d && pick.src && (srcConf.own.length || srcConf.reserved)) {
        why = t('This part of the edge already has a portal. Move the handles or remove the other one.');
      }
      statusText.textContent = why;
      showIcon(statusIcon, !!why && hasOverlap);
      status.classList.toggle('cp-status-warn', !!why && hasOverlap);
      const roomPlan = pick.src ? makeRoomPlan(pick.src, editingId) : null;
      makeRoomBtn.hidden = !roomPlan;
      add.hidden = !!editingId;
      doneBtn.hidden = !editingId;
      add.disabled = !!why;

      const shared = sharedTargetGroup();
      if (shared) {
        warnText.textContent = t('Return path is ambiguous: two portals share this destination edge.');
        const lo = Math.min(...shared.map((g) => g.target.from));
        const hi = Math.max(...shared.map((g) => g.target.to));
        splitBtn.hidden = where !== 'home' || (hi - lo) < shared.length * 0.05;
        warnRow.hidden = false;
      } else {
        warnText.textContent = '';
        warnRow.hidden = true;
      }
      paintHighlight();
    }
    function addRule() {
      const rule = draft();
      if (problem(rule)) return check();
      const p = peer();
      const isLocal = !!(p && p.local);
      let next = CursorPortals.normalize([...rules(), rule], { local: isLocal });
      if (isLocal && next) {
        const rev = {
          id: makeReverseId(rule.id, next),
          source: { ...rule.target },
          target: { ...rule.source },
          modifiers: [...rule.modifiers],
          key: rule.key,
        };
        const revConf = sourceConflicts(rev.source, '');
        if (!revConf.own.length && !revConf.reserved && CursorPortals.usableLocal((state && state.mine) || [], rev)) {
          const paired = CursorPortals.normalize([...next, rev], { local: true });
          if (paired) next = paired;
        }
      }
      setListStatus('');
      closeMenu();
      pick.src = null; pick.dst = null;
      ensureCardFocus();
      commitRules(next);
      redraw();
    }
    function removeRule(id) {
      ensureCardFocus();
      if (where !== 'home') {
        setListStatus(awayMessage(), { warn: true });
        closeMenu({ restoreFocus: true });
        return;
      }
      const prev = rules();
      const removed = prev.find((r) => r.id === id) || null;
      if (!removed) return;
      const pair = localPairOf(removed, prev);
      const removeIds = new Set(pair ? [removed.id, pair.id] : [removed.id]);
      const next = prev.filter((r) => !removeIds.has(r.id));
      if (removeIds.has(editingId)) {
        editingId = '';
        retargetMode = false;
        pick.src = null;
        pick.dst = null;
      }
      closeMenu();
      commitRules(next);
      setListStatus(t('Portal removed.'), { undo: true });
      redraw();
    }
    function syncEditingAfterHistory(restored) {
      if (!editingId) return;
      const cur = restored.find((r) => r.id === editingId) || null;
      if (cur) {
        pick.src = { ...cur.source };
        pick.dst = { ...cur.target };
        pick.mods = new Set(cur.modifiers || []);
        pick.key = cur.key || '';
        retargetMode = false;
      } else {
        editingId = '';
        retargetMode = false;
        pick.src = null;
        pick.dst = null;
        pick.mods = new Set(['Command']);
        pick.key = '';
      }
      paintChips();
      if (key.el.value !== pick.key) key.set(pick.key);
    }
    function undo() {
      const h = historyFor(peerId);
      if (!h || !h.undo.length) return;
      if (where !== 'home') { setListStatus(awayMessage(), { warn: true }); return; }
      const prev = h.undo.pop();
      const cur = cloneRules(rules());
      const p = peer();
      const restored = CursorPortals.normalize(prev, { local: !!(p && p.local) });
      if (!restored) return;
      h.redo.push(cur);
      if (h.redo.length > MAX_HISTORY) h.redo.shift();
      syncEditingAfterHistory(restored);
      setListStatus('');
      closeMenu();
      ensureCardFocus();
      commitRules(restored, { recordHistory: false });
      redraw();
    }
    function redo() {
      const h = historyFor(peerId);
      if (!h || !h.redo.length) return;
      if (where !== 'home') { setListStatus(awayMessage(), { warn: true }); return; }
      const next = h.redo.pop();
      const cur = cloneRules(rules());
      const p = peer();
      const restored = CursorPortals.normalize(next, { local: !!(p && p.local) });
      if (!restored) return;
      h.undo.push(cur);
      if (h.undo.length > MAX_HISTORY) h.undo.shift();
      syncEditingAfterHistory(restored);
      setListStatus('');
      closeMenu();
      ensureCardFocus();
      commitRules(restored, { recordHistory: false });
      redraw();
    }
    function nudgePortal(end, keyName, fine = false) {
      const sel = end ? pick[end] : (pick.src || pick.dst);
      if (!sel) return false;
      const vertical = sel.side === 'left' || sel.side === 'right';
      const dir = vertical
        ? { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 }[keyName]
        : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[keyName];
      if (dir === undefined) return false;
      const step = fine ? 0.01 : 0.05;
      const span = snap1(sel.to - sel.from);
      const nextFrom = snap1(Math.max(0, Math.min(1 - span, sel.from + dir * step)));
      const nextTo = snap1(Math.min(1, nextFrom + span));
      if (nextFrom === sel.from && nextTo === sel.to) return true;
      sel.from = nextFrom;
      sel.to = nextTo;
      if (editingId) applyEdit(); else redraw();
      return true;
    }
    function portalRowList() {
      return portalEntries()
        .map((e) => ({ id: e.rule.id, rule: e.rule, row: (rowControls.get(e.rule.id) || {}).row }))
        .filter((x) => x.row);
    }
    function stepPortalFocus(dir, activeNode) {
      const rows = portalRowList();
      if (!rows.length) return false;
      const rid = getAttr(activeNode, 'data-rule-id');
      let idx = -1;
      if (rid) idx = rows.findIndex((x) => x.id === canonicalId(rid));
      else if (editingId) idx = rows.findIndex((x) => x.id === canonicalId(editingId));
      const nextIdx = idx < 0
        ? (dir > 0 ? 0 : rows.length - 1)
        : (idx + dir + rows.length) % rows.length;
      const target = rows[nextIdx];
      if (target.row && typeof target.row.focus === 'function') target.row.focus();
      setHover(target.id);
      return true;
    }
    function reverseRule(rule) {
      if (!peer() || !peer().local) return;
      ensureCardFocus();
      const swapped = { ...rule, source: { ...rule.target }, target: { ...rule.source } };
      const { next } = buildEditedList(rule, swapped);
      const why = problem(swapped, next, rule.id);
      setListStatus(why, { warn: !!why });
      closeMenu({ restoreFocus: true });
      if (!why) {
        if (editingId === rule.id) { pick.src = { ...swapped.source }; pick.dst = { ...swapped.target }; }
        commitRules(next);
        redraw();
      }
    }
    function wholeEdgeRule(rule) {
      ensureCardFocus();
      if (where !== 'home') {
        setListStatus(awayMessage(), { warn: true });
        closeMenu({ restoreFocus: true });
        return;
      }
      const expanded = {
        ...rule,
        source: { ...rule.source, from: 0, to: 1 },
        target: { ...rule.target, from: 0, to: 1 },
      };
      const { next } = buildEditedList(rule, expanded);
      const why = problem(expanded, next, rule.id);
      closeMenu({ restoreFocus: true });
      if (!why) {
        setListStatus('');
        if (editingId === rule.id) { pick.src = { ...expanded.source }; pick.dst = { ...expanded.target }; }
        commitRules(next);
        redraw();
      } else {
        // Open in place with the requested 0–1 range so the conflicting portal highlights red and "Make room" appears.
        editingId = rule.id;
        retargetMode = false;
        pick.src = { ...expanded.source };
        pick.dst = { ...expanded.target };
        pick.mods = new Set(rule.modifiers || []);
        pick.key = rule.key || '';
        paintChips();
        if (key.el.value !== pick.key) key.set(pick.key);
        redraw();
      }
    }

    // ---- per-portal context menu ----
    function syncMenuExpanded() {
      for (const [id, entry] of rowControls.entries()) {
        const isOpen = !menu.hidden && id === openMenuId;
        entry.actions.setAttribute('aria-expanded', String(isOpen));
        entry.row.classList.toggle('cp-rule-open', isOpen);
      }
    }
    function focusMenuItem(index) {
      if (!menuItems.length || index < 0 || index >= menuItems.length) return;
      menuIndex = index;
      menuItems.forEach((item, i) => item.setAttribute('tabindex', i === index ? '0' : '-1'));
      const item = menuItems[index];
      if (item && typeof item.focus === 'function') item.focus();
    }
    function enabledMenuIndexes() {
      const out = [];
      for (let i = 0; i < menuItems.length; i++) if (!menuItems[i].disabled) out.push(i);
      return out;
    }
    function moveMenuFocus(dir) {
      const enabled = enabledMenuIndexes();
      if (!enabled.length) return;
      const pos = enabled.indexOf(menuIndex);
      const nextPos = pos < 0 ? (dir > 0 ? 0 : enabled.length - 1) : (pos + dir + enabled.length) % enabled.length;
      focusMenuItem(enabled[nextPos]);
    }
    function closeMenu({ restoreFocus = false } = {}) {
      const trigger = menuTrigger;
      openMenuId = '';
      menuTrigger = null;
      menuItems = [];
      menuIndex = -1;
      menu.hidden = true;
      delete menu.dataset.ruleId;
      menu.replaceChildren();
      syncMenuExpanded();
      if (restoreFocus && trigger && typeof trigger.focus === 'function') trigger.focus();
    }
    function handleMenuKey(ev) {
      if (menu.hidden || !ev) return;
      const k = ev.key;
      if (k === 'Escape') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        closeMenu({ restoreFocus: true });
      } else if (k === 'ArrowDown') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        moveMenuFocus(1);
      } else if (k === 'ArrowUp') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        moveMenuFocus(-1);
      } else if (k === 'Home') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        const enabled = enabledMenuIndexes();
        if (enabled.length) focusMenuItem(enabled[0]);
      } else if (k === 'End') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        const enabled = enabledMenuIndexes();
        if (enabled.length) focusMenuItem(enabled[enabled.length - 1]);
      } else if (k === 'Tab') {
        closeMenu();
      } else if (k === 'Enter' || k === ' ') {
        const current = menuItems[menuIndex];
        if (current && !current.disabled) {
          if (ev.preventDefault) ev.preventDefault();
          if (ev.stopPropagation) ev.stopPropagation();
          current.click();
        }
      }
    }
    menu.onkeydown = handleMenuKey;

    function positionMenu(x, y, anchor) {
      let left = Number.isFinite(x) ? x : null;
      let top = Number.isFinite(y) ? y : null;
      if ((left === null || top === null) && anchor && typeof anchor.getBoundingClientRect === 'function') {
        const rect = anchor.getBoundingClientRect();
        left = rect.left;
        top = rect.bottom + 4;
      }
      if (left !== null && top !== null) {
        const vw = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 0;
        const vh = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? window.innerHeight : 0;
        if (vw > 0) left = Math.max(8, Math.min(left, vw - 220));
        if (vh > 0) top = Math.max(8, Math.min(top, vh - 220));
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
      }
    }
    function openMenu(rule, { trigger = null, x = NaN, y = NaN, focus = 'first' } = {}) {
      const p = peer();
      const isLocal = !!(p && p.local);
      const lockedAway = where !== 'home';
      const canReverse = isLocal && !lockedAway;
      const remoteNoteText = !isLocal ? t('Reverse is only available for local portals on this computer.') : '';

      const makeItem = (cls, icoName, label, onClick, { disabled = false, title = '', hint = '', extraAttrs = {} } = {}) => {
        const kids = [
          icon(icoName, 'cp-ico'),
          el('span', { class: 'cp-menu-label', text: label }),
        ];
        if (hint) kids.push(el('span', { class: 'cp-menu-hint', text: hint, attrs: { 'aria-hidden': 'true' } }));
        const btn = el('button', {
          class: `cp-menu-item ${cls}`.trim(),
          ...(title ? { title } : {}),
          disabled,
          attrs: { type: 'button', role: 'menuitem', tabindex: '-1', 'aria-disabled': String(disabled), ...extraAttrs },
        }, kids);
        btn.onclick = () => { if (!disabled) onClick(); };
        btn.onkeydown = handleMenuKey;
        return btn;
      };

      const editHint = OS === 'mac' ? '⏎' : 'Enter';
      const delHint = OS === 'mac' ? '⌫' : 'Del';
      const editBtn = makeItem('cp-menu-edit', 'edit', t('Edit'), () => startEdit(rule), {
        hint: editHint,
        extraAttrs: { 'aria-keyshortcuts': 'Enter' },
      });
      const retargetBtn = makeItem('cp-menu-retarget', 'target', t('Choose new target'), () => startEdit(rule, { retarget: true }), { disabled: lockedAway });

      const reverseAttrs = {};
      let availNote = null;
      if (remoteNoteText) {
        const noteId = 'cp-reverse-note';
        reverseAttrs['aria-describedby'] = noteId;
        availNote = el('div', { class: 'cp-menu-note', text: remoteNoteText, attrs: { id: noteId } });
      }
      const reverseBtn = makeItem('cp-menu-reverse', 'reverse', t('Reverse direction'), () => reverseRule(rule), {
        disabled: !canReverse,
        title: remoteNoteText || t('Swap source and destination'),
        extraAttrs: reverseAttrs,
      });
      const wholeBtn = makeItem('cp-menu-whole', 'expand', t('Whole edge'), () => wholeEdgeRule(rule), { disabled: lockedAway });
      // Remove is always enabled; if away from home, clicking explains why instead of silently graying out.
      const deleteBtn = makeItem('cp-menu-delete danger', 'trash', t('Remove'), () => removeRule(rule.id), {
        hint: delHint,
        extraAttrs: { 'aria-keyshortcuts': 'Backspace Delete' },
      });

      const nodes = availNote
        ? [editBtn, retargetBtn, reverseBtn, availNote, wholeBtn, deleteBtn]
        : [editBtn, retargetBtn, reverseBtn, wholeBtn, deleteBtn];
      menu.replaceChildren(...nodes);
      menuItems = [editBtn, retargetBtn, reverseBtn, wholeBtn, deleteBtn];
      menuIndex = -1;
      openMenuId = canonicalId(rule.id);
      menuTrigger = trigger;
      menu.dataset.ruleId = rule.id;
      menu.hidden = false;
      positionMenu(x, y, trigger);
      syncMenuExpanded();

      const enabled = enabledMenuIndexes();
      if (enabled.length) {
        focusMenuItem(focus === 'last' ? enabled[enabled.length - 1] : enabled[0]);
      }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('pointerdown', (ev) => {
        if (menu.hidden) return;
        const target = ev && ev.target;
        if (target && typeof menu.contains === 'function' && menu.contains(target)) return;
        if (target && menuTrigger && typeof menuTrigger.contains === 'function' && menuTrigger.contains(target)) return;
        closeMenu();
      });
      document.addEventListener('keydown', (ev) => {
        if (!ev) return;
        const target = ev.target;
        const hasRealTarget = !!(target && target !== document && target !== window && String(target.tagName || target.tag || '').toLowerCase() !== 'body');
        const activeNode = hasRealTarget ? target : (typeof document !== 'undefined' ? document.activeElement : null);
        if (ev.key === 'Escape') {
          if (!menu.hidden) {
            if (ev.preventDefault) ev.preventDefault();
            closeMenu({ restoreFocus: true });
            return;
          }
          if (!wrap.isConnected || wrap.hidden || editor.hidden || !isInCard(activeNode) || isInputNode(activeNode)) return;
          if (editingId || pick.src || pick.dst) {
            if (ev.preventDefault) ev.preventDefault();
            cancelDraft();
          }
          return;
        }
        if (!menu.hidden) return;
        if (!wrap.isConnected || wrap.hidden || editor.hidden || !isInCard(activeNode) || isInputNode(activeNode)) return;

        const mod = OS === 'mac' ? (ev.metaKey && !ev.ctrlKey) : (ev.ctrlKey && !ev.metaKey);
        if (mod && !ev.altKey) {
          if ((ev.key === 'z' || ev.key === 'Z') && !ev.shiftKey) {
            const h = historyFor(peerId);
            if (h && h.undo.length) {
              if (ev.preventDefault) ev.preventDefault();
              undo();
            }
            return;
          }
          if (((ev.key === 'z' || ev.key === 'Z') && ev.shiftKey) || (OS !== 'mac' && (ev.key === 'y' || ev.key === 'Y') && !ev.shiftKey)) {
            const h = historyFor(peerId);
            if (h && h.redo.length) {
              if (ev.preventDefault) ev.preventDefault();
              redo();
            }
            return;
          }
        }

        if (ev.altKey && !ev.metaKey && !ev.ctrlKey && /^Arrow(?:Up|Down|Left|Right)$/.test(ev.key) && (editingId || pick.src || pick.dst)) {
          const targetEnd = isNodeIn(activeNode, theirsP.el) ? 'dst'
            : isNodeIn(activeNode, mineP.el) ? 'src'
              : (pick.src ? 'src' : 'dst');
          if (nudgePortal(targetEnd, ev.key, !!ev.shiftKey)) {
            if (ev.preventDefault) ev.preventDefault();
          }
          return;
        }

        if ((ev.key === 'Delete' || ev.key === 'Backspace') && !ev.metaKey && !ev.ctrlKey && !ev.altKey && editingId) {
          if (ev.preventDefault) ev.preventDefault();
          removeRule(editingId);
          return;
        }

        if (ev.key === 'Tab' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isButtonNode(activeNode)) {
          if (stepPortalFocus(ev.shiftKey ? -1 : 1, activeNode)) {
            if (ev.preventDefault) ev.preventDefault();
          }
          return;
        }

        if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !isButtonNode(activeNode)) {
          const rid = getAttr(activeNode, 'data-rule-id');
          if (rid) {
            const entry = canonicalEntry(rid);
            if (entry) {
              if (ev.preventDefault) ev.preventDefault();
              if (editingId && canonicalId(editingId) === entry.rule.id) cancelDraft();
              else startEdit(entry.rule);
              return;
            }
          }
          if (editingId) {
            if (ev.preventDefault) ev.preventDefault();
            cancelDraft();
          } else if (!add.disabled && !add.hidden) {
            if (ev.preventDefault) ev.preventDefault();
            addRule();
          }
        }
      });
    }

    const dot = (c) => { const d = el('span', { class: 'cp-dot' }); d.style.background = c; return d; };
    function drawList() {
      const p = peer();
      const currentRules = rules();
      const entries = portalEntries(currentRules, p);
      if (openMenuId) closeMenu(); // rows and their action callbacks belong to this state snapshot
      rowControls.clear();
      list.replaceChildren(...entries.map(({ rule, color }) => {
        const shortcutText = [...rule.modifiers.map((m) => (MODS.find((x) => x.name === m) || { label: m }).label), rule.key].filter(Boolean).join(' ');
        const keysEl = shortcutText
          ? el('span', { class: 'cp-keys', text: shortcutText })
          : el('span', { class: 'cp-keys cp-keys-none', text: '—', title: t('No key'), attrs: { 'aria-label': t('No key') } });
        const fullText = fullRuleLabel(rule, p);

        const actions = el('button', {
          class: 'cp-actions',
          title: t('Portal actions'),
          attrs: {
            type: 'button',
            'aria-label': t('Portal actions'),
            'aria-haspopup': 'menu',
            'aria-expanded': String(!menu.hidden && openMenuId === rule.id),
            'aria-controls': menuId,
          },
        }, [moreIcon()]);
        actions.onclick = (ev) => {
          if (ev && ev.stopPropagation) ev.stopPropagation();
          if (!menu.hidden && openMenuId === rule.id) closeMenu({ restoreFocus: false });
          else openMenu(rule, { trigger: actions, focus: 'first' });
        };
        actions.onkeydown = (ev) => {
          if (!ev) return;
          if (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ') {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            openMenu(rule, { trigger: actions, focus: 'first' });
          } else if (ev.key === 'ArrowUp') {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            openMenu(rule, { trigger: actions, focus: 'last' });
          } else if (ev.key === 'Escape' && !menu.hidden && openMenuId === rule.id) {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            closeMenu({ restoreFocus: true });
          }
        };

        const remove = el('button', { class: 'cp-remove', title: t('Remove'), attrs: { type: 'button', 'aria-label': t('Remove') } }, [xIcon()]);
        remove.disabled = false;
        remove.onclick = (ev) => { if (ev && ev.stopPropagation) ev.stopPropagation(); removeRule(rule.id); };

        const row = el('div', {
          class: 'cp-rule',
          title: fullText,
          attrs: { tabindex: '0', 'data-rule-id': rule.id, 'aria-label': fullText },
        }, [
          dot(color),
          ruleLabelNode(rule, p, currentRules),
          keysEl,
          actions,
          remove,
        ]);
        setStyleVar(row, '--cp-color', color);
        row.onclick = () => startEdit(rule);
        row.onpointerenter = () => setHover(rule.id);
        row.onpointerleave = () => clearHover(rule.id);
        row.onfocus = () => setHover(rule.id);
        row.onblur = () => clearHover(rule.id);
        row.oncontextmenu = (ev) => {
          if (ev && ev.preventDefault) ev.preventDefault();
          openMenu(rule, { trigger: actions, x: ev && ev.clientX, y: ev && ev.clientY, focus: 'first' });
        };
        row.onkeydown = (ev) => {
          if (!ev) return;
          if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey) {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            if (editingId && canonicalId(editingId) === canonicalId(rule.id)) cancelDraft();
            else startEdit(rule);
          } else if (ev.key === ' ') {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            startEdit(rule);
          } else if (ev.key === 'Tab' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
            if (stepPortalFocus(ev.shiftKey ? -1 : 1, row)) {
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
            }
          } else if (ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey)) {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            openMenu(rule, { trigger: row, focus: 'first' });
          } else if (ev.key === 'Escape' && !menu.hidden && openMenuId === rule.id) {
            if (ev.preventDefault) ev.preventDefault();
            if (ev.stopPropagation) ev.stopPropagation();
            closeMenu({ restoreFocus: true });
          }
        };

        rowControls.set(rule.id, { row, actions });
        ensurePortalEntry(rule.id, color).row = row;
        return row;
      }));
      syncMenuExpanded();
    }
    function captureFocus() {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (!isInCard(active)) return null;
      if (hasClass(active, 'cp-handle')) {
        return { kind: 'handle', end: getAttr(active, 'data-end'), which: getAttr(active, 'data-handle') };
      }
      if (hasClass(active, 'cp-rule')) {
        return { kind: 'row', id: canonicalId(getAttr(active, 'data-rule-id')) };
      }
      if (hasClass(active, 'cp-saved-hit')) {
        return { kind: 'hit', id: canonicalId(getAttr(active, 'data-rule-id')), end: getAttr(active, 'data-end') };
      }
      return { kind: 'node', node: active };
    }
    function restoreFocus(savedFocus) {
      if (!savedFocus) return;
      if (savedFocus.kind === 'handle') {
        const P = savedFocus.end === 'dst' ? theirsP : mineP;
        const h = P.handles && P.handles[savedFocus.which];
        if (h && typeof h.focus === 'function') { h.focus(); return; }
      } else if (savedFocus.kind === 'row') {
        const entry = rowControls.get(savedFocus.id);
        if (entry && entry.row && typeof entry.row.focus === 'function') { entry.row.focus(); setHover(savedFocus.id); return; }
      } else if (savedFocus.kind === 'hit') {
        const entry = portalEls.get(savedFocus.id);
        const hit = entry && entry.hits && entry.hits[savedFocus.end];
        if (hit && typeof hit.focus === 'function') { hit.focus(); setHover(savedFocus.id); return; }
      } else if (savedFocus.kind === 'node' && isInCard(savedFocus.node)) {
        return;
      }
      if (typeof wrap.focus === 'function') wrap.focus({ preventScroll: true });
    }
    function redraw() {
      const savedFocus = captureFocus();
      const p = peer();
      const targetName = peerName(p);
      theirsP.title.textContent = targetName;
      theirsP.svg.setAttribute('aria-label', `${t('Destination')}: ${targetName}`);
      if (editingId && !rules().some((r) => r.id === editingId)) {
        editingId = '';
        retargetMode = false;
        pick.src = null;
        pick.dst = null;
      }
      portalEls.clear();
      mineP.sel = null; theirsP.sel = null;
      drawPanel(mineP, (state && state.mine) || [], 'src', rules(), true);
      drawPanel(theirsP, (p && p.displays) || [], 'dst', rules(), false);
      if (anim && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(anim);
      anim = 0;
      play();
      drawList();
      check();
      syncTransfer();
      restoreFocus(savedFocus);
    }

    return {
      el: wrap,
      // state: the whole app state (s.input.portals, s.kvm.portalsOn)
      update(s) {
        // The Mac: s.input (kvm.view); Windows and Linux: s.kvmState (s.input is the mode there).
        const kv = s.input && typeof s.input === 'object' ? s.input : s.kvmState || {};
        const ps = kv.portals || null;
        const on = !!(s.kvm && s.kvm.portalsOn);
        const peers = ((ps && ps.peers) || []).filter((x) => !P_isPhone(x.os));
        // Always there while the helper can tell: with only a phone (or nothing) connected it says to connect a computer.
        wrap.hidden = !ps;
        if (!ps) { closeMenu(); return; }
        state = { ...ps, peers, on };
        where = kv.where || kv.mode || 'home';
        sw.set(on);
        editor.hidden = !on || !peers.length;
        if (!peers.some((x) => x.id === peerId)) {
          peerId = peers.length ? peers[0].id : '';
          editingId = ''; retargetMode = false;
          pick.dst = null;
          setListStatus(''); closeMenu();
        }
        wayRow.hidden = !ps.keys || !!(peer() && peer().local);
        if (ps.keys) way.set(ps.keys);
        // the computer picker (Multi-device: several)
        peerSeg.hidden = peers.length < 2;
        const segKey = JSON.stringify(peers.map((x) => [x.id, peerName(x)])) + peerId;
        if (peerSeg.dataset.k !== segKey) {
          peerSeg.dataset.k = segKey;
          peerSeg.replaceChildren(...peers.map((x) => {
            const b = el('button', { text: peerName(x), attrs: { role: 'radio', type: 'button', 'aria-checked': String(x.id === peerId) } });
            b.classList.toggle('on', x.id === peerId);
            b.onclick = () => {
              peerId = x.id; editingId = ''; retargetMode = false;
              pick.src = null; pick.dst = null; drawKey = ''; peerSeg.dataset.k = '';
              setListStatus(''); closeMenu();
              this.update(s);
            };
            return b;
          }));
        }
        note.textContent = !peers.length ? t('Connect a computer to set up a portal.') : !on ? '' : !ps.supported ? t('Update TwinDesk on both computers to use portals.') : '';
        note.hidden = !note.textContent;
        paintChips();
        if (key.el.value !== pick.key) key.set(pick.key);
        if (!on) { closeMenu(); if (anim && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(anim); anim = 0; return; }
        const k = JSON.stringify([ps.mine, peers, peerId, where, ps.supported]);
        if (k === drawKey) return;
        drawKey = k;
        redraw();
      },
    };
  }
};

function P_isPhone(os) { return os === 'android' || os === 'ios'; }
