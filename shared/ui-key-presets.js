// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Keyboard tab, one-to-one and Multi-device. Keep the original modifier table as the default.
// State pushes update the summary, never rebuild an open editor under the user's hands.
'use strict';

UI.modMapCard = () => {
  const { api } = UI;
  const { modKeys, mods, codes, groups, lookup, legalName, encodeProfile, decodeProfile } = KeyPresets;
  const host = /Mac/.test(navigator.platform) ? 'mac' : /Win/.test(navigator.platform) ? 'win' : 'linux';
  const system = (os) => ({ mac: 'Mac', win: 'Windows', linux: 'Linux' })[os] || 'PC';
  let peer = host === 'mac' ? 'win' : 'mac',
    peerId;
  const t = (key, vars) => I18n.t(key, vars);
  const picker = UI.select([], choose);
  picker.el.setAttribute('aria-label', t('Presets'));
  const create = UI.button(
    t('New preset'),
    () => {
      newForm = null;
      editProfile('create');
    },
    'small'
  );
  create.dataset.act = 'create';
  const use = UI.button(t('Use preset'), apply, 'small primary');
  use.dataset.act = 'apply';
  use.hidden = true;
  const entry = UI.el(
    'button',
    {
      type: 'button',
      class: 'kp-toggle',
      attrs: {
        'aria-label': t('Preset settings'),
        'aria-expanded': 'false',
        'aria-controls': 'kp-settings',
      },
    },
    [UI.el('span', { class: 'dir-chev', text: '›' })]
  );
  const header = UI.row(t('Key presets'), '', [picker, use, create, entry], { onClick: toggle, literalHint: true });
  const badge = UI.el('span', { class: 'kp-badge' });
  const previewLabel = UI.el('span', { class: 'kp-preview', text: t('Preview'), hidden: true });
  header.label.append(previewLabel);
  header.prepend(badge);
  const sheet = UI.el('div', { class: 'td-details', hidden: true });
  const editor = UI.el('div', { class: 'td-editor', hidden: true });
  const live = UI.el('span', { class: 'td-announce', attrs: { 'aria-live': 'polite' } });
  const everyone = UI.el('div', { class: 'td-mod-hint kp-everyone', hidden: true }); // Multi-device: whose keys work, and whose names they have
  const region = UI.el('div', { id: 'kp-settings', class: 'kp-body dir-more', hidden: true }, [everyone, editor, sheet]);
  const root = UI.card('', [header, region, live], { cls: 'keep-on' });
  root.classList.add('kp-host');
  const $ = (s) => root.querySelector(s),
    all = (s) => [...root.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]);

  const msg = (key, vars) => esc(t(key, vars));
  const sourceLabel = () => (peer === host ? msg('The other computer') : msg('Press on {os}', { os: system(peer) }));
  const targetLabel = () => (peer === host ? msg('This computer') : msg('Run on {os}', { os: system(host) }));
  const direction = () => (peer === host ? sourceLabel() + ' → ' + targetLabel() : system(peer) + ' → ' + system(host));
  const symbols = {
    'briefcase-business': 'folder',
    music: 'headphones',
    'code-xml': 'terminal',
    'pen-tool': 'build',
    'gamepad-2': 'grid',
    scan: 'crop',
    'panels-top-left': 'switcher',
    monitor: 'display',
    clipboard: 'paste',
    'undo-2': 'left',
    'skip-back': 'prev',
    'skip-forward': 'next',
    'volume-x': 'mute',
    'volume-1': 'volumeDown',
    'volume-2': 'volume',
    ban: 'none',
    'arrow-right': 'right',
    'clipboard-paste': 'paste',
    layers: 'layers',
    'circle-check': 'check',
    'circle-plus': 'plus',
    'arrow-big-up': 'up',
    'trash-2': 'trash',
  };
  const paths = {
    layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
    plus: 'M12 5v14M5 12h14',
    check: 'M4 12l5 5L20 6',
    pencil: 'M4 16L16 4l4 4L8 20H4z M14 6l4 4',
    trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
    share: 'M12 14V2m-5 5 5-5 5 5M7 10H4v11h16V10h-3',
    'chevron-right': 'm9 5 7 7-7 7',
    'chevron-up': 'm5 15 7-7 7 7',
    'chevrons-up-down': 'm7 9 5-5 5 5M7 15l5 5 5-5',
    option: 'M3 5h5l7 14h6M14 5h7',
    info: 'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18 M12 8h.01M12 11v5',
  };
  const icon = (name) => {
    const key = symbols[name] || name;
    return paths[key]
      ? '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="' +
          paths[key] +
          '"/></svg>'
      : DeckIcons.svg(key, 16).outerHTML;
  };
  const tile = (n, c = 'blue') => '<span class="td-tile" data-color="' + c + '">' + icon(n) + '</span>';
  const say = (text) => {
    live.textContent = text;
  };
  const button = (act, text, cls = '', sym = '', attrs = '') =>
    '<button type="button" data-act="' + act + '" class="' + cls + '" ' + attrs + '>' + (sym ? icon(sym) : '') + text + '</button>';
  const tool = (act, name, sym, cls = '') => button(act, '', 'td-plain ' + cls, sym, 'aria-label="' + esc(name) + '" title="' + esc(name) + '"');
  const opt = (v, lab, on) => '<option value="' + esc(v) + '"' + (on ? ' selected' : '') + '>' + esc(lab) + '</option>';
  const profileIcons = [
    ['keyboard', 'gray', t('Keyboard')],
    ['briefcase-business', 'blue', t('Work')],
    ['music', 'purple', t('Media')],
    ['code-xml', 'green', t('Development')],
    ['pen-tool', 'orange', t('Creative')],
    ['gamepad-2', 'red', t('Gaming')],
    ['globe', 'cyan', t('Language')],
    ['star', 'orange', t('Favorite')],
  ];
  const actions = {
    ime: [t('Switch input source'), 'globe', 'blue'],
    shot: [t('Capture a region'), 'scan', 'purple'],
    apps: [t('Switch apps'), 'panels-top-left', 'cyan'],
    desk: [t('Show desktop'), 'monitor', 'orange'],
    copy: [t('Copy'), 'copy', 'blue'],
    paste: [t('Paste'), 'clipboard', 'green'],
    undo: [t('Undo'), 'undo-2', 'orange'],
    search: [t('Search'), 'search', 'gray'],
    prev: [t('Previous track'), 'skip-back', 'purple'],
    play: [t('Play / pause'), 'play', 'purple'],
    next: [t('Next track'), 'skip-forward', 'purple'],
    mute: [t('Mute'), 'volume-x', 'gray'],
    quieter: [t('Volume down'), 'volume-1', 'blue'],
    louder: [t('Volume up'), 'volume-2', 'blue'],
    lock: [t('Lock screen'), 'lock', 'red'],
    none: [t('Disable key'), 'ban', 'gray'],
  };

  for (const [action, info] of Object.entries(actions)) {
    const combo = KeyPresets.actionKeys(host)[action];
    info[3] = combo?.includes('+') && !(host === 'mac' && ['desk', 'lock'].includes(action)) ? combo : null;
  }
  const alias = {
    ContextMenu: t('Menu key'),
    Space: t('Spacebar'),
    Escape: 'Esc',
    CapsLock: 'Caps Lock',
    PageUp: 'Page Up',
    PageDown: 'Page Down',
    PrintScreen: 'Print Screen',
    ScrollLock: 'Scroll Lock',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: String.fromCharCode(92),
    Semicolon: ';',
    Quote: "'",
    Backquote: String.fromCharCode(96),
    Comma: ',',
    Period: '.',
    Slash: '/',
  };

  function labels(part, target = false) {
    const os = target ? host : peer;
    const names =
      os === 'mac'
        ? { Control: '⌃ Control', Meta: '⌘ Command', Alt: '⌥ Option', Shift: '⇧ Shift' }
        : { Control: 'Ctrl', Meta: os === 'win' ? 'Win' : 'Super', Alt: 'Alt', Shift: 'Shift' };
    if (modKeys.includes(part)) return t(part.endsWith('Left') ? 'Left {key}' : 'Right {key}', { key: names[KeyPresets.kind(part)] });
    return names[part] || alias[part] || part;
  }
  const keyName = (key, target = false) =>
    key
      .split('+')
      .map((k) => labels(k, target))
      .join(' + ');
  const keycaps = (key) =>
    '<span class="td-combo">' +
    key
      .split('+')
      .map((k) => '<kbd>' + esc(labels(k)) + '</kbd>')
      .join('<span>+</span>') +
    '</span>';
  const keySelect = (id, key, target = false, noMods = false) =>
    '<select id="' +
    id +
    '" aria-label="' +
    (target ? msg('Target key') : msg('Source key')) +
    '">' +
    (target && !KeyPresets.supportsTarget(host, 'key:' + key) ? '<option disabled selected>' + msg('Not on Linux yet') + ' (Fn)</option>' : '') +
    (!target && noMods ? opt('only', t('Modifiers only'), key === 'only') : '') +
    groups
      .map(
        ([label, group]) =>
          '<optgroup label="' +
          esc(t(label)) +
          '">' +
          group
            .filter((k) => (!noMods || !modKeys.includes(k)) && (!target || KeyPresets.supportsTarget(host, 'key:' + k)))
            .map((k) => opt(k, labels(k, target), k === key))
            .join('') +
          '</optgroup>'
      )
      .join('') +
    '</select>';

  create.innerHTML = icon('plus') + msg('New preset');
  let state,
    signature = '',
    view = 'home',
    choice = 'base',
    draft,
    capture = null,
    pane = 'actions',
    lastMod = 'ControlLeft';
  let recentCode = '',
    trialKey = 'F8',
    newForm = null,
    importForm = null;
  function save() {
    const { settings, profiles, active } = state;
    renderHome();
    return api.setKeys({ modMap: { on: settings.mods, keys: settings.map }, presets: { active, profiles } });
  }
  // The picker previews a preset. Only Use preset changes what incoming keys do.
  function renderHome() {
    const p = selected();
    const preview = p.id !== state.active;
    const [sym, color] = p.id === 'base' ? ['layers', 'blue'] : profileIcons[p.icon];
    badge.innerHTML = tile(sym, color);
    const rows = p.id === 'base' ? defaultsFor(p).rules : p.rules.filter(([src]) => p.mods || !modKeys.includes(src));
    const ime = rows.filter(([, dst]) => dst === 'ime').map(([key]) => keyName(key));
    const hints = [];
    if (rows.length > ime.length) hints.push(t('{count} mappings', { count: rows.length }));
    if (ime.length) hints.push(t('Switch input source') + ' · ' + ime.join(' / '));
    const hint = hints.join(' · ') || t('Customize modifier keys, shortcuts and actions');
    header.hint.title = preview ? t('Using {name}', { name: active().name }) : hint;
    header.setHint(header.hint.title);
    picker.options(profiles().map((q) => ({ value: q.id, label: q.name })));
    picker.set(p.id);
    picker.el.title = p.name;
    use.hidden = previewLabel.hidden = !preview;
    const busy = !editor.hidden;
    picker.el.disabled = create.disabled = use.disabled = busy;
    entry.setAttribute('aria-expanded', String(!region.hidden));
    entry.title = t(region.hidden ? 'Show' : 'Hide');
  }

  function choose(id) {
    if (!editor.hidden || !profiles().some((p) => p.id === id)) return;
    choice = id;
    trialKey = 'F8';
    if (region.hidden) renderHome();
    else presetList();
  }

  // Whose keyboard the page shows. One-to-one: the other computer. Multi-device: presets work for every
  // computer that types here, shown as the selected one's keys (or a connected one's, with a phone selected).
  function source(s) {
    if (!s.mesh) return UI.peer(s).phone ? null : { os: UI.peer(s).os, ...pick(host === 'mac' ? s.client : s.peer) };
    const computers = (s.peers || []).filter((p) => ['mac', 'win', 'linux'].includes(p.os));
    const p = computers.find((x) => x.selected) || computers.find((x) => x.connected) || computers[0];
    return p ? { os: p.os, name: p.name, ...pick(p) } : null;
  }
  const pick = (d) => ({ id: d?.id || d?.name || '' });

  function update(s) {
    const other = source(s);
    root.hidden = !other;
    if (root.hidden) {
      if (!region.hidden) collapse();
      return;
    }
    everyone.hidden = !s.mesh;
    if (s.mesh) everyone.textContent = t('Works with every computer that types here. Keys are named as on {name}.', { name: other.name || t('the other computer') });
    const keys = s.keys || {},
      map = keys.modMap || {};
    // A recorder belongs to one input source, even between two peers with the same OS.
    const id = other.id;
    const next = JSON.stringify([keys.presets, keys.swapCtrlCmd, map, other.os, id]);
    if (signature === next) return;
    signature = next;
    const previous = state;
    const oldPeer = peer;
    if (peerId !== id || peer !== other.os) endCapture();
    peerId = id;
    peer = other.os || (host === 'mac' ? 'win' : 'mac');
    const swap = keys.swapCtrlCmd !== false && UI.P.keySwapNeeded(host, peer);
    const presets = KeyPresets.clean(keys.presets) || KeyPresets.defaults(t);
    state = { ...presets, settings: { mods: !!map.on, map: { ...map.keys }, swap } };
    const removed = !profiles().some((p) => p.id === choice);
    if (!previous || removed || previous.active !== state.active) choice = state.active;
    if (removed && !region.hidden) collapse();
    else {
      renderHome();
      if (region.hidden || (oldPeer === peer && previous?.settings.swap === swap)) return;
      if (!sheet.hidden) renderRows();
      if (view === 'rule') {
        if (draft.fork) {
          const initial = materialize(base());
          Object.assign(draft.fork, { rules: initial.rules, mods: initial.mods, explicitIME: initial.explicitIME });
        }
        paintRule(false);
      } else if (!editor.hidden) {
        editor.querySelector('.td-context').innerHTML = direction();
        if ($('#td-start')) refreshInitial();
      }
    }
  }
  function normal(key) {
    return state.settings.swap ? UI.P.mapKeyFromOtherPlatform(key) : key;
  }
  function base() {
    const s = state.settings;
    const rules = modKeys.filter((k) => modKeys.includes(s.map[k])).map((k) => [k, 'key:' + s.map[k]]);
    return { id: 'base', name: t('Default settings'), icon: 0, mods: s.mods, rules };
  }
  function mappedMod(p, k) {
    const dst = p.mods && lookup(p, k);
    return dst && KeyPresets.supportsTarget(host, dst) ? dst : 'key:' + normal(k);
  }
  const cleanSide = KeyPresets.kind;
  function outputFor(p, key, physical = []) {
    if (modKeys.includes(key)) return mappedMod(p, key);
    const parts = key.split('+');
    const modifiersOnly = mods.includes(parts.at(-1));
    const src = modifiersOnly ? null : parts.pop();
    const match = modifiersOnly ? { dst: lookup(p, key), shortcut: true } : KeyPresets.matchKey(p, src, parts.join('+'));
    const dst = match.dst && KeyPresets.supportsTarget(host, match.dst) ? match.dst : null;
    if (dst && (match.shortcut || !parts.length || dst === 'none')) return dst;
    if (src === 'Fn' && !dst && host !== 'linux') return p.explicitIME ? 'none' : 'ime';
    const translated = [];
    for (const k of parts) {
      const from = physical.find((c) => cleanSide(c) === k) || k + 'Left';
      const target = mappedMod(p, from);
      // A tap action on a modifier is not fired when it is held with a key.
      if (target.startsWith('key:') && !target.includes('+')) translated.push(cleanSide(target.slice(4)));
    }
    if (src) translated.push(dst ? dst.slice(4) : src);
    if (host === 'mac' && !p.explicitIME && modifiersOnly && KeyPresets.isInputChord(translated)) return 'ime';
    return translated.length ? 'key:' + translated.join('+') : 'none';
  }
  function defaultsFor(p) {
    return KeyPresets.inputDefaults(host, (k) => mappedMod(p, k).slice(4));
  }
  function materialize(p) {
    const result = structuredClone(p);
    if (p.id === 'base') {
      const { rules, explicitIME } = defaultsFor(p);
      result.rules.push(...rules);
      result.explicitIME = explicitIME;
    }
    return result;
  }
  const profiles = () => [base(), ...state.profiles];
  const find = (id) => profiles().find((p) => p.id === id) || base();
  const active = () => find(state.active),
    selected = () => find(choice);
  const nameOf = (dst) => (dst.startsWith('key:') ? keyName(dst.slice(4), true) : actions[dst][0]);
  function result(dst, extra = false) {
    let data = actions[dst];
    if (dst.startsWith('key:')) {
      const k = dst.slice(4);
      const symbol = k.startsWith('Meta')
        ? 'command'
        : k.startsWith('Alt')
          ? 'option'
          : k.startsWith('Control')
            ? 'chevron-up'
            : k.startsWith('Shift')
              ? 'arrow-big-up'
              : k === 'Fn'
                ? 'globe'
                : 'keyboard';
      data = KeyPresets.supportsTarget(host, dst) ? [keyName(k, true), symbol, 'gray'] : ['Fn · ' + t('Not on Linux yet'), 'ban', 'red'];
    }
    return (
      '<span class="td-result">' +
      tile(data[1], data[2]) +
      '<span>' +
      esc(data[0]) +
      (extra && data[3] ? '<small>' + esc(keyName(data[3], true)) + '</small>' : '') +
      '</span></span>'
    );
  }

  let returnFocus = null;
  function toggle() {
    if (!region.hidden) return collapse();
    presetList();
    reveal(root);
  }
  function clearEditor() {
    if (view === 'test' || capture) stopCapture();
    clearHeld();
    editor.hidden = true;
    editor.removeAttribute('data-recording');
    editor.replaceChildren();
    sheet.inert = false;
    draft = newForm = importForm = null;
  }
  function collapse() {
    clearEditor();
    view = 'home';
    region.hidden = sheet.hidden = true;
    sheet.replaceChildren();
    renderHome();
    if (!root.closest('[hidden]')) entry.focus({ preventScroll: true });
  }

  // Scroll only the settings pane. A tall rule editor should open at its heading.
  function reveal(element) {
    const scroller = root.closest('#content');
    if (!scroller) return;
    const rect = element.getBoundingClientRect();
    const bounds = scroller.getBoundingClientRect();
    const available = bounds.height - 56;
    if (rect.top < bounds.top + 20 || rect.bottom > bounds.bottom - 12) {
      scroller.scrollTop += rect.height > available || rect.top < bounds.top + 20 ? rect.top - bounds.top - 28 : rect.bottom - bounds.bottom + 12;
    }
  }

  function cancelEditor(restoreFocus = true) {
    const focus = returnFocus;
    if (sheet.hidden) {
      collapse();
      if (restoreFocus) focus?.focus({ preventScroll: true });
      return;
    }
    const reopen = view === 'rule' && draft.fixed;
    clearEditor();
    view = 'list';
    renderHome();
    if (reopen) presetList('[data-map=' + reopen + ']');
    else if (restoreFocus && focus?.isConnected) focus.focus();
  }

  // Keep the keyboard page, its selector, and the original row visible during edits.
  const paint = (html, focus) => {
    const opening = editor.hidden;
    if (opening) {
      returnFocus = document.activeElement;
      region.hidden = false;
      editor.hidden = false;
      sheet.inert = true;
      renderHome();
    }
    editor.innerHTML = html;
    editor.toggleAttribute('data-recording', view === 'test' || !!capture);
    const el = focus === false ? null : editor.querySelector(focus || 'button');
    el?.focus({ preventScroll: true });
    if (el?.type === 'text') el.select();
    if (opening) reveal(editor);
  };
  const top = (title) =>
    '<div class="td-flex td-top"><h4 class="td-grow">' + esc(title) + '</h4><span class="td-context">' + direction() + '</span></div>';
  const foot = (html) => '<div class="td-flex td-foot">' + html + '</div>';
  const grow = '<span class="td-grow"></span>';
  const cancel = () => button('back', t('Cancel'));
  const errorBox = '<div role="alert" class="td-error"></div>';
  function warn(t) {
    $('.td-error').textContent = t;
  }
  const modSymbols = { Control: 'chevron-up', Alt: 'option', Meta: 'command', Shift: 'arrow-big-up' };
  function modField(p, key) {
    const explicit = lookup(p, key),
      dst = mappedMod(p, key);
    const target = dst.startsWith('key:') ? dst.slice(4) : '';
    const standard = modKeys.includes(target);
    const color = explicit && p.mods ? ' td-override' : p.mods ? '' : ' td-inherit';
    const sym = standard ? modSymbols[cleanSide(target)] : actions[dst]?.[1] || 'keyboard';
    const display = standard ? labels(target, true).replace(/[⌘⌃⇧⌥] /, '') : nameOf(dst);
    const selectedValue = explicit && p.mods ? (standard ? target : 'alt-action') : '';
    const opts =
      opt('', t('Use default ({key})', { key: labels(normal(key), true) }), selectedValue === '') +
      modKeys.map((k) => opt(k, labels(k, true), selectedValue === k)).join('') +
      (selectedValue === 'alt-action' ? opt('alt-action', display, true) : '') +
      (p.id !== 'base' ? opt('more', t('Other key or action…'), false) : '');
    return (
      '<div><span class="td-side-label">' +
      esc(labels(key)) +
      '</span>' +
      '<label class="td-target' +
      color +
      '">' +
      icon(sym) +
      '<span class="td-target-name">' +
      esc(display) +
      '</span>' +
      icon('chevrons-up-down') +
      '<select aria-label="' +
      msg('Map {key} to', { key: labels(key) }) +
      '" data-map="' +
      key +
      '"' +
      (!p.mods ? ' disabled' : '') +
      '>' +
      opts +
      '</select></label></div>'
    );
  }
  function modPanel(p) {
    const count = p.rules.filter(([k]) => modKeys.includes(k)).length;
    const hint = p.mods
      ? count
        ? msg('{count} custom mappings highlighted below', { count })
        : msg('Choose a key for each side.')
      : count
        ? msg('{count} saved mappings are off.', { count })
        : msg('Turn on to change the assignments below.');
    const rows = ['Control', 'Meta', 'Alt', 'Shift']
      .map((kind) => {
        const short = { Control: '⌃ Ctrl', Meta: '⌘ Cmd', Alt: '⌥ Opt', Shift: '⇧ Shift' };
        const label = peer === 'mac' ? short[kind] : labels(kind);
        return (
          '<div class="td-mod-grid"><kbd title="' +
          esc(labels(kind)) +
          '">' +
          label +
          '</kbd>' +
          modField(p, kind + 'Left') +
          modField(p, kind + 'Right') +
          '</div>'
        );
      })
      .join('');
    return (
      '<div class="td-group"><label class="td-flex td-mod-enable">' +
      '<span class="td-grow">' +
      msg('Map modifier keys') +
      '<small>' +
      hint +
      '</small></span>' +
      '<input type="checkbox" class="switch td-switch" role="switch" aria-label="' +
      msg('Map modifier keys') +
      '" id="td-mod-enable"' +
      (p.mods ? ' checked' : '') +
      '></label>' +
      '<div class="td-mod-grid td-headings"><span>' +
      system(peer) +
      '</span><span>' +
      msg('Left keys') +
      (peer === host ? '' : ' → ' + system(host)) +
      '</span><span>' +
      msg('Right keys') +
      (peer === host ? '' : ' → ' + system(host)) +
      '</span></div>' +
      rows +
      '</div>' +
      '<div class="td-mod-hint">' +
      icon('info') +
      '<span>' +
      (state.settings.swap
        ? msg('Custom mappings take priority over Swap Ctrl and Command.')
        : msg('Unassigned keys keep their original behavior.')) +
      '</span></div>'
    );
  }
  function updateModifier(p, k, val) {
    const i = p.rules.findIndex(([from]) => from === k);
    if (val === 'more' && p.id !== 'base') {
      editRule(i, k);
      return;
    }
    if (val && !modKeys.includes(val)) return;
    if (p.id === 'base') {
      if (val) state.settings.map[k] = val;
      else delete state.settings.map[k];
    } else if (val) {
      if (i === -1 && p.rules.length >= KeyPresets.maxRules) {
        say(t('Too many presets or mappings. Remove an unused entry first.'));
        presetList();
        return;
      }
      if (i === -1) p.rules.push([k, 'key:' + val]);
      else p.rules[i][1] = 'key:' + val;
    } else if (i !== -1) p.rules.splice(i, 1);
    lastMod = k;
    save();
    presetList('[data-map=' + k + ']');
    say(labels(k) + ' → ' + nameOf(mappedMod(selected(), k)));
  }
  function presetList(focus) {
    const editing = !editor.hidden;
    clearEditor();
    view = 'list';
    region.hidden = sheet.hidden = false;
    renderHome();
    renderRows();
    if (focus) sheet.querySelector(focus)?.focus({ preventScroll: true });
    else if (editing) {
      entry.focus({ preventScroll: true });
      reveal(root);
    }
    say(selected().name + ' · ' + t('Using {name}', { name: active().name }));
  }
  function renderRows() {
    const p = selected(),
      custom = p.id !== 'base';
    const tools =
      button('test', t('Try keys'), '', 'keyboard') +
      (custom
        ? tool('edit', t('Edit name and icon'), 'pencil') +
          tool('duplicate', t('Duplicate preset'), 'copy') +
          tool('delete', t('Delete preset'), 'trash-2', 'td-danger')
        : '') +
      button('export', t('Export code'), '', 'share');
    const tabs = [
      ['mods', t('Modifier keys'), 'command'],
      ['actions', t('Keys and actions'), 'keyboard'],
    ]
      .map(([id, label, sym]) => button('pane', label, '', sym, 'data-pane="' + id + '" aria-pressed="' + (pane === id) + '"'))
      .join('');
    const rows = (custom ? p.rules : defaultsFor(p).rules)
      .map(([src, dst], i) => {
        if (modKeys.includes(src)) return '';
        const html = keycaps(src) + icon('arrow-right') + result(dst) + (custom ? icon('chevron-right') : '<span></span>');
        return custom
          ? button(
              'rule',
              html,
              'td-map',
              '',
              'data-index="' + i + '" aria-label="' + msg('Edit {key} → {target}', { key: keyName(src), target: nameOf(dst) }) + '"'
            )
          : '<div class="td-map">' + html + '</div>';
      })
      .join('');
    const actionContent =
      '<div class="td-captions"><span>' +
      sourceLabel() +
      '</span><span></span><span>' +
      targetLabel() +
      '</span></div>' +
      '<div class="td-group">' +
      (rows || '<div class="td-empty">' + msg('No other keys mapped yet') + '</div>') +
      (custom
        ? button('add', t('Add mapping'), 'td-plain td-blue td-newrule', 'plus')
        : button('quick', t('Add a custom key'), 'td-plain td-blue td-newrule', 'circle-plus')) +
      '</div>' +
      (!rows
        ? ''
        : custom
          ? '<small class="td-caption">' + msg('Select a row to edit its mapping.') + '</small>'
          : '<div class="td-default-legend">' +
            icon('layers') +
            '<span>' +
            msg('Saving creates a preset with the shortcuts above.') +
            '</span></div>');
    sheet.innerHTML =
      '<div class="kp-toolbar"><div class="td-tabs td-modes" role="group" aria-label="' +
      msg('Preset settings') +
      '">' +
      tabs +
      '</div><div class="td-flex td-subhead">' +
      tools +
      '</div></div>' +
      (pane === 'mods' ? modPanel(p) : actionContent);
  }
  const nextId = () => crypto.randomUUID();
  const taken = (name) => profiles().some((p) => p.name === name);
  function nextName() {
    let n = 1;
    while (taken(t('New preset') + ' ' + n)) n++;
    return t('New preset') + ' ' + n;
  }
  function uniqueName(raw, duplicate = false) {
    if (!duplicate && !taken(raw)) return raw;

    const suffix = ' ' + t('Preset copy');
    const pos = raw.lastIndexOf(suffix);
    if (pos > 0 && /^([ ]+[0-9]+)?$/.test(raw.slice(pos + suffix.length))) raw = raw.slice(0, pos);
    let n = 1,
      name;
    do {
      const tail = suffix + (n > 1 ? ' ' + n : '');
      const head = raw
        .slice(0, 20 - tail.length)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trimEnd();
      name = head + tail;
      n++;
    } while (taken(name));
    return name;
  }

  function roomFor(p) {
    return p.rules.length <= KeyPresets.maxRules && (state.profiles.length < KeyPresets.maxProfiles || state.profiles.some((q) => q.id === p.id));
  }
  function quotaError() {
    warn(t('Too many presets or mappings. Remove an unused entry first.'));
  }
  function sourceTabs(importing) {
    return (
      '<div class="td-tabs" role="group" aria-label="' +
      msg('Create from') +
      '">' +
      button('from-default', t('From settings'), '', 'layers', 'aria-pressed="' + !importing + '"') +
      button('from-code', t('Import code'), '', 'clipboard-paste', 'aria-pressed="' + importing + '"') +
      '</div>'
    );
  }
  function summary(p) {
    const n = p.rules.filter(([key]) => modKeys.includes(key)).length;
    return (
      msg('Modifiers {count}', { count: n }) +
      (p.mods ? '' : ' (' + msg('Off') + ')') +
      ' · ' +
      msg('Other keys {count}', { count: p.rules.length - n })
    );
  }
  function refreshInitial() {
    const p = materialize(find($('#td-start').value));
    const ime = p.rules.filter(([src, dst]) => !modKeys.includes(src) && dst === 'ime');
    $('.td-initial-note').innerHTML =
      p.id === 'base' && ime.length
        ? '<div class="td-initial"><small>' + msg('Switch input source') + '</small>' + ime.map(([k]) => keycaps(k)).join('') + '</div>'
        : '<small>' + summary(p) + '</small>';
  }
  function editProfile(mode) {
    const p = selected(),
      edit = mode === 'edit',
      copy = mode === 'duplicate',
      fresh = mode === 'create';
    view = 'profile';
    const name = edit ? p.name : copy ? uniqueName(p.name, true) : (newForm?.name ?? nextName());
    draft = { mode, icon: edit || copy ? p.icon : (newForm?.icon ?? 3) };
    const source = copy ? p.id : newForm?.from || 'base';
    const tiles = profileIcons
      .map(([s, c, n], i) =>
        button('icon', tile(s, c), '', '', 'aria-label="' + esc(n) + '" data-index="' + i + '" aria-pressed="' + (draft.icon === i) + '"')
      )
      .join('');
    const from = edit
      ? ''
      : '<div class="td-field"><label for="td-start" class="td-form-label">' +
        msg('Starting mappings') +
        '</label><select id="td-start">' +
        opt('base', host === 'linux' ? t('Default settings') : t('Default modifiers and input shortcuts'), source === 'base') +
        state.profiles.map((q) => opt(q.id, t('Copy mappings from {name}', { name: q.name }), source === q.id)).join('') +
        '</select><div class="td-initial-note"></div></div>';
    paint(
      top(edit ? t('Edit preset') : copy ? t('Duplicate preset') : t('New preset')) +
        '<div class="td-pad td-form">' +
        (fresh ? sourceTabs(false) : '') +
        '<label class="td-field"><span>' +
        msg('Preset name') +
        '</span><input id="td-name" type="text" autocomplete="off" maxlength="20" value="' +
        esc(name) +
        '" placeholder="' +
        msg('For example, coding') +
        '"></label>' +
        '<div class="td-field"><span>' +
        msg('Icon') +
        '</span><div class="td-icons">' +
        tiles +
        '</div></div>' +
        from +
        errorBox +
        '</div>' +
        foot(cancel() + button('store', edit ? t('Save') : t('Create preset'), 'td-primary')),
      '#td-name'
    );
    if (!edit) refreshInitial();
  }
  function storeProfile() {
    const name = $('#td-name').value.trim(),
      edit = draft.mode === 'edit';
    if (!legalName(name)) return warn(t('Enter a name of 1 to 20 characters.'));
    if (profiles().some((p) => p.name === name && !(edit && p.id === choice))) return warn(t('A preset already has that name.'));
    const next = { ...(edit ? selected() : materialize(find($('#td-start').value))), id: edit ? choice : nextId(), name, icon: draft.icon };
    if (!roomFor(next)) return quotaError();
    if (edit) Object.assign(selected(), next);
    else {
      state.profiles.push(next);
      choice = next.id;
      trialKey = 'F8';
      if (draft.mode === 'create') pane = 'actions';
    }
    newForm = null;
    save();
    presetList();
  }
  function profileSummary(p, preview = false) {
    const cells =
      preview && p.rules.length
        ? '<details><summary>' +
          msg('View all {count} mappings', { count: p.rules.length }) +
          '</summary>' +
          p.rules.map(([src, dst]) => '<div class="td-map">' + keycaps(src) + icon('arrow-right') + result(dst) + '</div>').join('') +
          '</details>'
        : '';
    return (
      '<div class="td-group"><div class="td-sample">' +
      tile(...profileIcons[p.icon]) +
      '<div class="td-grow">' +
      esc(p.name) +
      '<small>' +
      summary(p) +
      '</small></div></div>' +
      cells +
      '</div>'
    );
  }
  function showExport() {
    view = 'export';
    const p = materialize(selected());
    recentCode = encodeProfile(p);
    paint(
      top(t('Export preset')) +
        '<div class="td-pad td-form">' +
        profileSummary(p) +
        '<label class="td-field"><span>' +
        msg('Preset code') +
        '</span><textarea readonly rows="3" spellcheck="false" class="td-code" id="td-export-code">' +
        recentCode +
        '</textarea></label>' +
        '<div aria-live="polite" class="td-hintline" id="td-copy-note">' +
        icon('info') +
        '<span>' +
        msg('Paste this code in New preset → Import code to restore this preset.') +
        '</span></div></div>' +
        foot(button('back', t('Done')) + button('copy-code', t('Copy code'), 'td-primary', 'copy')),
      '[data-act=copy-code]'
    );
  }

  async function copyCode() {
    const box = $('#td-export-code'),
      note = $('#td-copy-note'),
      btn = $('[data-act=copy-code]');
    try {
      await api.copyLiteral(box.value);
      note.classList.add('ok');
      note.textContent = t('Preset code copied');
      btn.innerHTML = icon('check') + msg('Copied');
    } catch {
      box.focus();
      box.select();
      note.textContent = t('Copy the selected code with Ctrl+C or ⌘C.');
    }
  }
  function showImport() {
    view = 'import';
    draft = { profile: null };
    paint(
      top(t('New preset')) +
        '<div class="td-pad td-form">' +
        sourceTabs(true) +
        '<div class="td-field"><div class="td-flex td-form-label"><label class="td-grow" for="td-import-code">' +
        msg('Preset code') +
        '</label>' +
        (recentCode ? button('recent', t('Use last export'), 'td-plain td-blue', 'clipboard') : '') +
        '</div>' +
        '<textarea class="td-code" maxlength="8192" rows="3" id="td-import-code" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="none" placeholder="' +
        msg('Paste a code starting with TD1-') +
        '"></textarea></div>' +
        '<div class="td-import-result" aria-live="polite"></div>' +
        errorBox +
        '<div class="td-hintline">' +
        icon('info') +
        '<span>' +
        msg('Importing adds a new preset without switching to it.') +
        '</span></div></div>' +
        foot(cancel() + button('confirm-import', t('Import preset'), 'td-primary', '', 'disabled')),
      '#td-import-code'
    );
    if (importForm) {
      $('#td-import-code').value = importForm.code;
      inspectCode();
      if (importForm.name != null && $('#td-import-name')) $('#td-import-name').value = importForm.name;
    }
  }
  function inspectCode() {
    const raw = $('#td-import-code').value.trim(),
      panel = $('.td-import-result'),
      confirm = $('[data-act=confirm-import]');
    warn('');
    panel.replaceChildren();
    draft.profile = null;
    confirm.disabled = true;
    if (!raw) return;
    let p;
    try {
      p = decodeProfile(raw);
    } catch {
      return warn(
        /^TD(?!1-)\d+-/.test(raw) ? t('Unsupported version. Use a TD1- code.') : t('Invalid or incomplete code. Copy the entire code again.')
      );
    }
    if (p.rules.some(([, dst]) => !KeyPresets.supportsTarget(host, dst))) return warn('Fn · ' + t('Not on Linux yet'));
    const name = uniqueName(p.name);
    draft.profile = p;
    panel.innerHTML =
      profileSummary(p, true) +
      '<div class="td-field"><label for="td-import-name" class="td-form-label">' +
      msg('Imported name') +
      '</label>' +
      '<input type="text" maxlength="20" id="td-import-name" autocomplete="off" value="' +
      esc(name) +
      '">' +
      (name !== p.name ? '<small>' + msg('This name is in use. A suffix was added.') + '</small>' : '') +
      '</div>';
    confirm.disabled = false;
  }
  function confirmImport() {
    if (!draft.profile) return;
    const name = $('#td-import-name').value.trim();
    if (!legalName(name)) return warn(t('Enter a name of 1 to 20 characters.'));
    if (taken(name)) return warn(t('A preset already has that name.'));
    const p = { ...draft.profile, id: nextId(), name };
    if (!roomFor(p)) return quotaError();
    state.profiles.push(p);
    choice = p.id;
    newForm = null;
    pane = p.rules.length && p.rules.every(([k]) => modKeys.includes(k)) ? 'mods' : 'actions';
    trialKey = 'F8';
    save();
    presetList();
  }
  function removeProfile() {
    view = 'delete';
    paint(
      top(t('Delete preset')) +
        '<div class="td-pad"><div class="td-footer-text">' +
        msg('Delete {name} and its {count} mappings?', { name: selected().name, count: selected().rules.length }) +
        (state.active === choice ? ' ' + msg('This will switch back to the default settings.') : '') +
        '</div></div>' +
        foot(cancel() + button('remove', msg('Delete preset'), 'td-danger')),
      '[data-act=back]'
    );
  }
  const objKey = (key) => {
    const parts = key.split('+'),
      keycode = parts.every((x) => mods.includes(x)) ? 'only' : parts.pop();
    return { keycode, mods: parts };
  };
  const combine = (obj) => [...mods.filter((k) => obj.mods.includes(k)), ...(obj.keycode === 'only' ? [] : [obj.keycode])].join('+');
  function editRule(index, fixed = '', quick = false) {
    view = 'rule';
    capture = null;
    const from = quick ? materialize(base()) : selected(),
      r = from.rules[index];
    const key = fixed || r?.[0] || ['F8', 'CapsLock', 'F9', 'F7', 'F10', ...codes].find((k) => !from.rules.some((t) => t[0] === k)) || 'F1';
    const dst = r?.[1] || (quick ? 'shot' : 'ime'),
      isKey = dst.startsWith('key:'),
      out = objKey(isKey ? dst.slice(4) : 'AltLeft');
    const fork = quick ? { ...from, id: nextId(), name: nextName(), icon: 7 } : null;
    draft = { fork, fixed, index, src: objKey(key), out, action: isKey ? 'ime' : dst, kind: !isKey ? 'action' : out.mods.length ? 'combo' : 'key' };
    paintRule();
  }
  function comboControls(which) {
    const target = which === 'out',
      obj = draft[which],
      combo = target ? draft.kind === 'combo' : obj.mods.length > 0;

    const text = mods.map((m) => labels(m, target));
    const m = mods
      .map((key, i) =>
        button('mod', text[i], '', '', 'data-part="' + which + '" data-key="' + key + '" aria-pressed="' + obj.mods.includes(key) + '"')
      )
      .join('');
    return '<div class="td-combobox">' + (target && !combo ? '' : m) + keySelect('td-' + which, obj.keycode, target, combo) + '</div>';
  }
  function paintRule(focus) {
    const d = draft;
    const choose = Object.entries(actions)
      .map(([v, [name, s, c]]) => button('action', tile(s, c) + esc(name), '', '', 'data-item="' + v + '" aria-pressed="' + (d.action === v) + '"'))
      .join('');
    const tabs = [
      ['action', t('Actions')],
      ['key', t('Single key')],
      ['combo', t('Key combination')],
    ]
      .map(([k, n]) => button('kind', n, '', '', 'data-kind="' + k + '" aria-pressed="' + (k === d.kind) + '"'))
      .join('');
    paint(
      top(d.fork ? t('Add a custom key') : d.index === -1 ? t('Add mapping') : t('Edit mapping')) +
        '<div class="td-pad">' +
        (d.fork
          ? '<div class="td-new-info">' +
            icon('layers') +
            '<span>' +
            msg('Saving creates and activates {name} with your current defaults.', { name: d.fork.name }) +
            '</span></div>'
          : '') +
        (d.fixed
          ? '<div class="td-group td-locked-src">' + sourceLabel() + keycaps(d.fixed) + '</div>'
          : '<div class="td-field"><div class="td-flex"><span class="td-grow">' +
            sourceLabel() +
            '</span>' +
            button('record', capture ? t('Press keys…') : t('Record keys'), 'td-rec', 'keyboard', 'aria-pressed="' + !!capture + '"') +
            '</div>' +
            comboControls('src') +
            '<small class="td-rule-tip">' +
            (capture ? t('Press a key or combination. Esc cancels.') : ruleTip()) +
            '</small></div>') +
        '<div class="td-field"><span>' +
        targetLabel() +
        '</span><div class="td-tabs" role="group" aria-label="' +
        msg('Target type') +
        '">' +
        tabs +
        '</div>' +
        (d.kind === 'action' ? '<div class="td-actions">' + choose + '</div>' : comboControls('out')) +
        '</div>' +
        errorBox +
        '</div>' +
        foot(
          (d.index !== -1 ? button('drop', t('Remove mapping'), 'td-plain td-danger', 'trash-2') : '') +
            grow +
            cancel() +
            button('save-rule', d.fork ? t('Save and use') : t('Save mapping'), 'td-primary')
        ),
      focus ?? (d.fixed ? '[data-kind=' + d.kind + ']' : '#td-src')
    );
  }
  function ruleTip() {
    return modKeys.includes(draft.src.keycode)
      ? t('Saving enables modifier mapping for this preset.')
      : t('Add modifiers or choose a left or right key or Fn from the menu.');
  }
  // Preserve an explicit disable when the native helper would otherwise
  // bring back a removed or reassigned input shortcut.
  function removeRule(p, index) {
    const [[src, dst]] = p.rules.splice(index, 1);
    if (!p.explicitIME && dst !== 'none' && (src === 'Fn' || src.split('+').every((key) => mods.includes(key))) && outputFor(p, src) === 'ime')
      p.rules.push([src, 'none']);
  }
  function saveRule() {
    const d = draft,
      src = combine(d.src),
      p = d.fork || selected();
    if (d.src.keycode === 'only' && d.src.mods.length < 2) return warn(t('Add another modifier or select a left or right key.'));
    if (d.kind === 'combo' && !d.out.mods.length) return warn(t('Select a modifier or switch to Single key.'));
    const dst = d.kind === 'action' ? d.action : 'key:' + (d.kind === 'combo' ? combine(d.out) : d.out.keycode);
    if (p.rules.some((r, i) => r[0] === src && i !== d.index))
      return warn(t('{key} is already mapped. Choose another key or edit its existing mapping.', { key: keyName(src) }));
    const next = structuredClone(p);
    if (!KeyPresets.supportsTarget(host, dst)) return warn('Fn · ' + t('Not on Linux yet'));
    if (!KeyPresets.validRule([src, dst])) return warn(t('Choose a valid shortcut.'));
    if (d.index !== -1 && next.rules[d.index][0] === src) next.rules[d.index][1] = dst;
    else {
      if (d.index !== -1) removeRule(next, d.index);
      next.rules.splice(d.index === -1 ? next.rules.length : d.index, 0, [src, dst]);
    }
    if (modKeys.includes(src)) next.mods = true;
    if (!roomFor(next)) return quotaError();
    if (d.fork) {
      choice = next.id;
      state.profiles.push(next);
      state.active = choice;
    } else Object.assign(p, next);
    if (modKeys.includes(src)) {
      pane = 'mods';
      lastMod = src;
    } else trialKey = src;
    save();
    presetList();
    if (d.fork) say(t('Using {name}', { name: next.name }));
  }
  function trial() {
    view = 'test';
    capture = null;
    clearHeld();
    const p = selected(),
      modMode = pane === 'mods';
    const keys = modMode
      ? ['ControlLeft', 'MetaLeft', 'AltLeft', 'ShiftLeft', 'ControlRight', 'MetaRight', 'AltRight', 'ShiftRight']
      : [
          ...new Set([
            ...(p.id === 'base' ? defaultsFor(p).rules : p.rules).map((r) => r[0]).filter((k) => !modKeys.includes(k)),
            'F8',
            'CapsLock',
            'Fn',
          ]),
        ];
    const starter = modMode ? lastMod : keys.includes(trialKey) ? trialKey : 'F8';
    paint(
      top(t('Try keys') + ' · ' + p.name) +
        '<div class="td-pad"><div class="td-group td-test" tabindex="0" role="group" aria-label="' +
        msg('Try keys') +
        '" aria-describedby="td-test-help">' +
        '<div class="td-test-output" aria-live="polite"></div><small id="td-test-help">' +
        msg('Press a key or click a key below. Esc ends the preview.') +
        '</small></div>' +
        '<div class="' +
        (modMode ? 'td-mod-test' : 'td-icons') +
        '">' +
        keys.map((key) => button('try', esc(keyName(key)), '', '', 'data-input="' + key + '" aria-pressed="false"')).join('') +
        '</div></div>' +
        foot(button('back', t('Done')) + (state.active === p.id ? '' : button('apply', t('Use preset'), 'td-primary'))),
      '.td-test'
    );
    tryKey(starter);
    listen();
  }
  function tryKey(key, physical = []) {
    const dst = outputFor(selected(), key, physical);
    $('.td-test-output').innerHTML = keycaps(key) + icon('arrow-right') + result(dst, true);
    all('[data-input]').forEach((el) => el.setAttribute('aria-pressed', el.dataset.input === key));
  }

  function apply() {
    state.active = choice;
    save();
    if (!region.hidden) presetList();
    entry.focus({ preventScroll: true });
    say(t('Using {name}', { name: active().name }));
  }
  // A focused recorder reads the original keyboard, even across Ctrl/Command swapping.
  let request = 0;
  function stopCapture() {
    request++;
    capture = null;
    if (api.recordPresetKey) api.recordPresetKey(false).catch(() => {});
  }
  function listen() {
    if (!api.recordPresetKey) return;
    const seq = ++request;
    api
      .recordPresetKey(true)
      .catch(() => '')
      .then((recorded) => {
        if (seq !== request) return;
        const key = typeof recorded === 'string' ? recorded : recorded?.key;
        if (view === 'rule' && capture) {
          capture = null;
          if (key) draft.src = objKey(key);
          paintRule('[data-act=record]');
        } else if (view === 'test' && key) {
          tryKey(key, recorded.physical);
          listen();
        } else if (view === 'test' && document.hasFocus()) cancelEditor();
      });
  }
  entry.onclick = toggle;
  // Inline controls do not trap focus. Leaving the editor must release the remote
  // keyboard, including when a sidebar change hides the whole settings page.
  function endCapture() {
    if (view === 'test') cancelEditor(false);
    else if (capture) {
      stopCapture();
      clearHeld();
      paintRule(false);
    }
  }
  window.addEventListener('blur', endCapture);
  editor.addEventListener('focusout', (e) => {
    if (editor.contains(e.relatedTarget)) return;
    queueMicrotask(() => {
      if (!editor.contains(document.activeElement)) endCapture();
    });
  });
  const observer = new MutationObserver(() => {
    if (!region.hidden && root.closest('[hidden]')) collapse();
  });
  const page = document.getElementById('page-keyboard');
  if (page) observer.observe(page, { attributes: true, attributeFilter: ['hidden'] });

  region.addEventListener('input', (e) => {
    if (e.target.id === 'td-import-code') inspectCode();
    if (e.target.id === 'td-name' || e.target.id === 'td-import-name') warn('');
  });
  region.addEventListener('change', (e) => {
    if (e.target.id === 'td-start') {
      refreshInitial();
      return;
    }
    if (view === 'list') {
      if (e.target.id === 'td-mod-enable') {
        const p = selected(),
          enabled = e.target.checked;
        if (p.id === 'base') state.settings.mods = enabled;
        else p.mods = enabled;
        save();
        presetList('#td-mod-enable');
      } else if (e.target.dataset.map) updateModifier(selected(), e.target.dataset.map, e.target.value);
      return;
    }
    if (view !== 'rule') return;
    if (e.target.id === 'td-src') {
      draft.src.keycode = e.target.value;
      if (capture) {
        stopCapture();
        paintRule();
        return;
      }
      if ($('.td-rule-tip')) $('.td-rule-tip').textContent = ruleTip();
    }
    if (e.target.id === 'td-out') draft.out.keycode = e.target.value;
    warn('');
  });
  region.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const d = b.dataset,
      i = Number(d.index),
      act = d.act;
    if (act !== 'record' && capture) {
      stopCapture();
      if (act === 'action') {
        draft.action = d.item;
        paintRule();
        return;
      }
    }
    switch (act) {
      case 'back':
        cancelEditor();
        break;
      case 'pane':
        pane = d.pane;
        presetList('[data-pane=' + pane + ']');
        break;
      case 'apply':
        apply();
        break;
      case 'test':
        trial();
        break;
      case 'try':
        tryKey(d.input);
        if (e.detail) $('.td-test').focus({ preventScroll: true });
        break;
      case 'edit':
      case 'duplicate':
        newForm = null;
        editProfile(act);
        break;
      case 'quick':
        editRule(-1, '', true);
        break;
      case 'export':
        showExport();
        break;
      case 'copy-code':
        copyCode();
        break;
      case 'recent':
        $('#td-import-code').value = recentCode;
        inspectCode();
        break;
      case 'confirm-import':
        confirmImport();
        break;
      case 'from-code':
        if (view !== 'import') {
          newForm = { name: $('#td-name').value, icon: draft.icon, from: $('#td-start').value };
          showImport();
        }
        break;
      case 'from-default':
        if (view === 'import') {
          importForm = { code: $('#td-import-code').value, name: $('#td-import-name')?.value };
          editProfile('create');
        }
        break;
      case 'icon':
        draft.icon = i;
        all('[data-act=icon]').forEach((el) => el.setAttribute('aria-pressed', el === b));
        break;
      case 'store':
        storeProfile();
        break;
      case 'delete':
        removeProfile();
        break;
      case 'remove':
        state.profiles = state.profiles.filter((p) => p.id !== choice);
        if (state.active === choice) state.active = 'base';
        choice = state.active;
        save();
        presetList();
        break;
      case 'rule':
        editRule(i);
        break;
      case 'add':
        editRule(-1);
        break;
      case 'record':
        clearHeld();
        if (capture) stopCapture();
        else {
          capture = true;
          listen();
        }
        paintRule('[data-act=record]');
        break;
      case 'action':
        draft.action = d.item;
        all('[data-act=action]').forEach((el) => el.setAttribute('aria-pressed', el === b));
        warn('');
        break;
      case 'kind':
        draft.kind = d.kind;
        if (d.kind === 'combo') {
          if (!draft.out.mods.length) draft.out.mods = ['Meta'];
          if (modKeys.includes(draft.out.keycode)) draft.out.keycode = 'C';
        }
        paintRule('[data-kind=' + d.kind + ']');
        break;
      case 'mod': {
        const obj = draft[d.part];
        if (obj.mods.includes(d.key)) obj.mods = obj.mods.filter((k) => k !== d.key);
        else obj.mods.push(d.key);
        if (obj.mods.length && modKeys.includes(obj.keycode)) obj.keycode = 'F8';
        if (obj.keycode === 'only' && !obj.mods.length) obj.keycode = 'F8';
        paintRule('[data-part=' + d.part + '][data-key=' + d.key + ']');
        break;
      }
      case 'drop':
        removeRule(selected(), draft.index);
        save();
        presetList();
        break;
      case 'save-rule':
        saveRule();
        break;
    }
  });
  let held = new Set(),
    pending = null,
    chordCodes = [];
  function clearHeld() {
    held.clear();
    pending = null;
    chordCodes = [];
  }
  window.addEventListener('blur', clearHeld);
  root.addEventListener('keydown', (e) => {
    // Enter and Escape can confirm or cancel an IME candidate in a text field.
    if ((e.isComposing || e.keyCode === 229) && e.target.matches('input, textarea')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      clearHeld();
      if (capture) {
        stopCapture();
        paintRule('[data-act=record]');
      } else if (!editor.hidden) cancelEditor();
      else if (!region.hidden) collapse();
      else if (choice !== state.active) {
        picker.el.value = state.active;
        choose(state.active);
      }
      return;
    }
    if (view === 'profile' && e.key === 'Enter' && e.target.id === 'td-name') {
      e.preventDefault();
      storeProfile();
      return;
    }
    if (view === 'import' && e.key === 'Enter' && e.target.id === 'td-import-name') {
      e.preventDefault();
      confirmImport();
      return;
    }
    if (!capture && view !== 'test') return;
    // In the focused test pad, Tab itself is a test key. Shift+Tab still
    // navigates out, and buttons keep their native activation shortcuts.
    if (e.key === 'Tab' && !capture && (e.shiftKey || !e.target.closest('.td-test'))) return;
    if (!capture && (e.key === 'Enter' || e.key === ' ') && e.target.closest('button')) return;
    const code = KeyPresets.shortCode(e.code);
    if (!codes.includes(code)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    held.add(code);
    if (modKeys.includes(code)) {
      const chord = mods.filter((k) => [...held].some((c) => c.startsWith(k)));
      pending = chord.length > 1 ? chord.join('+') : code;
      chordCodes = [...held];
      return;
    }
    const m = mods.filter((v, j) => [e.ctrlKey, e.altKey, e.shiftKey, e.metaKey][j]);
    pending = null;
    if (capture) {
      draft.src = { keycode: code, mods: m };
      stopCapture();
      paintRule('[data-act=record]');
    } else tryKey([...m, code].join('+'), [...held]);
  });
  root.addEventListener('keyup', (e) => {
    held.delete(e.code);
    if (!pending || !modKeys.includes(e.code)) return;
    const key = pending;
    pending = null;
    if (capture) {
      stopCapture();
      draft.src = objKey(key);
      paintRule('[data-act=record]');
    } else if (view === 'test') tryKey(key, chordCodes);
  });
  return { el: root, update };
};
