// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins in the window (docs/plugins.md, shared/plugin-host.js): the Plugins page (what's installed,
// on and off, what each one asked for, install and remove) and a page for every plugin that has one.
// A plugin never runs code here: its page is data (state.plugins.list[].cards, shared/plugin-model.js
// page()) drawn with the window's own parts, its buttons call its handlers in the main process, and
// its settings are drawn from its manifest.
// The plugin pages come in the window's query (?plugins=[{id, title, icon, desc}]): pages are
// registered at load, so one installed while the window is open is there after a restart.
'use strict';

(function () {
  if (typeof UI === 'undefined' || !UI.tab || !window.TdPlugins) return;
  const t = (...args) => (typeof I18n === 'undefined' ? args[0] : I18n.t(...args));
  const TP = window.TdPlugins;
  const call = (a) => (UI.api && UI.api.plugin ? UI.api.plugin(a) : Promise.resolve(null));
  const of = (s, id) => ((s && s.plugins && s.plugins.list) || []).find((p) => p.id === id) || null;
  const lit = { literal: true };
  // A plugin's own words: translated for the ones that come with TwinDesk (their text is in shared/lang),
  // shown as written for the rest; vars fill {names} either way.
  const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
  const tx = (p, text, vars) => (!text ? text : p.bundled ? t(text, vars || {}) : fill(text, vars));

  // Shortcuts (shared/plugin-shortcuts.js): an accelerator as people read it here ("Ctrl+Alt+M", "⌃⌥M" on the
  // Mac), '' for none. TdShortcutText(state, key) gives an action's keys as they are now (the Apps page's hint).
  const MAC = /Mac/i.test(navigator.platform || '');
  const keysText = (acc) => {
    if (!acc) return '';
    const parts = acc.split('+');
    const k = parts.pop();
    const name = { Control: MAC ? '⌃' : 'Ctrl', CommandOrControl: MAC ? '⌘' : 'Ctrl', Command: '⌘', Alt: MAC ? '⌥' : 'Alt', AltGr: 'AltGr', Shift: MAC ? '⇧' : 'Shift', Super: MAC ? '⌘' : 'Win' };
    const mods = parts.map((m) => name[m] || m);
    return MAC ? mods.join('') + k : [...mods, k].join('+');
  };
  window.TdShortcutText = (s, key) => {
    const a = (((s && s.plugins && s.plugins.shortcuts) || {}).list || []).find((x) => x.key === key);
    return a ? keysText(a.keys) : null;
  };
  // A key pressed while a shortcut is being set, as an accelerator: null while only modifiers are down.
  const CODES = { Space: 'Space', Tab: 'Tab', Enter: 'Enter', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`' };
  const pressed = (e) => {
    const c = e.code || '';
    const k = /^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) : /^F\d{1,2}$/.test(c) ? c : CODES[c];
    if (!k) return null;
    const mods = [];
    if (e.ctrlKey) mods.push('Control');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push(MAC ? 'Command' : 'Super');
    return [...mods, k].join('+');
  };

  // Plugins' buttons on a device's row in Overview (ctx.devices.actions): the apps' Overview pages call
  // TdPluginActions(state, deviceId, online) → {buttons: [elements], hint: '' (replaces the row's line)}.
  window.TdPluginActions = (s, id, online) => {
    const list = ((s && s.plugins && s.plugins.devices) || {})[id] || [];
    const shown = list.filter((a) => a.when === 'any' || a.when === (online ? 'online' : 'offline'));
    const buttons = shown.map((a) => {
      const b = UI.button(tx(a, a.label, a.vars), () => { b.disabled = true; call({ do: 'call', id: a.plugin, op: a.op, args: a.args }); }, 'small');
      b.disabled = a.busy;
      return b;
    });
    const busy = shown.find((a) => a.busy && a.hint);
    return { buttons, hint: busy ? tx(busy, busy.hint, busy.vars) : '' };
  };
  window.TdPluginActions.key = (s) => JSON.stringify((s && s.plugins && s.plugins.devices) || {});

  // A list drawn again under the focus: the control in the same place gets it back, so a keyboard user isn't
  // sent to the top of the window. Held back only while something is being written in it (editing).
  const editing = (root) => { const a = document.activeElement; return !!(a && root.contains(a) && a.matches('textarea, select, input:not([type="checkbox"])')); };
  const CONTROLS = 'button, input, select, textarea, summary, a[href]';
  function keepFocus(root, draw) {
    const a = document.activeElement;
    const at = a && root.contains(a) ? [...root.querySelectorAll(CONTROLS)].indexOf(a) : -1;
    draw();
    if (at < 0 || root.contains(a)) return;
    const b = root.querySelectorAll(CONTROLS)[at];
    if (b) b.focus({ preventScroll: true });
  }
  // Read out by screen readers, not shown.
  const spoken = () => UI.el('div', { attrs: { role: 'status', 'aria-live': 'polite', style: 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap' } });

  // One control per setting, from its definition; set() follows the state unless the person is in it.
  function settingRow(p, d) {
    const save = (value) => call({ do: 'setting', id: p.id, key: d.key, value });
    let ctl;
    if (d.type === 'bool') ctl = UI.switch((v) => save(v), { label: tx(p, d.label) });
    else if (d.type === 'choice') {
      ctl = UI.select(d.options.map((o) => ({ ...o, label: tx(p, o.label) })), (v) => save(v));
      ctl.el.setAttribute('aria-label', tx(p, d.label)); // the row's label isn't tied to it
    } else {
      const input = UI.el('input', { type: d.type === 'number' ? 'number' : d.secret ? 'password' : 'text', spellcheck: false, autocomplete: 'off', attrs: { 'aria-label': tx(p, d.label) } });
      if (d.type === 'number') { input.min = d.min; input.max = d.max; }
      input.onchange = () => save(d.type === 'number' ? Number(input.value) : input.value);
      ctl = { el: input, set: (v) => { if (document.activeElement !== input) input.value = d.secret ? '' : v; } };
      if (d.secret) input.placeholder = '';
    }
    const row = UI.row(tx(p, d.label), tx(p, d.hint), [ctl], lit);
    row.update = (pl) => {
      const v = pl.values[d.key];
      ctl.set(v);
      if (d.secret && ctl.el.tagName === 'INPUT') ctl.el.placeholder = v ? t('Saved') : '';
      if (ctl.disable) ctl.disable(!pl.running);
      else ctl.el.disabled = !pl.running;
    };
    return row;
  }

  // Markdown, drawn as elements with text in them (never as HTML): # headings, paragraphs, lists (nested,
  // numbered, [ ] tasks), > quotes, tables, --- rules, ``` code with a Copy button; **bold**, *italic*,
  // ~~struck~~, `code`, [links](…) and bare URLs (opened through onLink: the window doesn't follow them),
  // images as their link (nothing is loaded).
  const INLINE = new RegExp([
    '(`+)([^`]|[^`][\\s\\S]*?[^`])\\1(?!`)', // 1, 2: code
    '!\\[([^\\]]*)\\]\\(<?([^)\\s>]+)>?(?:\\s+"[^"]*")?\\)', // 3, 4: image
    '\\[((?:[^\\[\\]]|\\[[^\\]]*\\])+)\\]\\(<?([^)\\s>]+)>?(?:\\s+"[^"]*")?\\)', // 5, 6: link
    '<(https?:\\/\\/[^>\\s]+)>', // 7: autolink
    '(https?:\\/\\/[^\\s<]*[^\\s<.,;:!?)\\]\'"*_~])', // 8: a bare URL
    '\\*\\*\\*(?=\\S)([\\s\\S]*?\\S)\\*\\*\\*', // 9: bold italic
    '\\*\\*(?=\\S)([\\s\\S]*?\\S)\\*\\*', // 10: bold
    '(?<![\\w\\\\])__(?=\\S)([\\s\\S]*?\\S)__(?!\\w)', // 11: bold
    '~~(?=\\S)([\\s\\S]*?\\S)~~', // 12: struck
    '\\*(?=[^\\s*])([\\s\\S]*?[^\\s*])\\*', // 13: italic
    '(?<![\\w\\\\])_(?=[^\\s_])([\\s\\S]*?[^\\s_])_(?!\\w)', // 14: italic
    '\\\\([\\\\`*_{}\\[\\]()#+\\-.!~|>])', // 15: an escaped character
  ].join('|'), 'g');
  function inline(text, onLink, depth = 0) {
    const out = [];
    const src = String(text);
    let at = 0;
    const link = (label, url) => {
      if (!/^https?:\/\//i.test(url)) return UI.el('span', {}, label);
      const a = UI.el('a', { class: 'pchat-link', href: url, title: url }, label);
      a.onclick = (e) => { e.preventDefault(); if (onLink) onLink(url); };
      return a;
    };
    const inner = (s) => (depth < 6 ? inline(s, onLink, depth + 1) : [document.createTextNode(s)]);
    const re = new RegExp(INLINE.source, 'g'); // its own: the calls for **bold** and the like nest
    for (let m = re.exec(src); m; m = re.exec(src)) {
      if (m.index > at) out.push(document.createTextNode(src.slice(at, m.index)));
      at = re.lastIndex;
      if (m[2] !== undefined) out.push(UI.el('code', { text: m[2].length > 2 && m[2][0] === ' ' && m[2].at(-1) === ' ' ? m[2].slice(1, -1) : m[2] }));
      else if (m[4] !== undefined) out.push(link([document.createTextNode(m[3] || m[4])], m[4]));
      else if (m[6] !== undefined) out.push(link(inner(m[5]), m[6]));
      else if (m[7] !== undefined) out.push(link([document.createTextNode(m[7])], m[7]));
      else if (m[8] !== undefined) out.push(link([document.createTextNode(m[8])], m[8]));
      else if (m[9] !== undefined) out.push(UI.el('strong', {}, [UI.el('em', {}, inner(m[9]))]));
      else if (m[10] !== undefined || m[11] !== undefined) out.push(UI.el('strong', {}, inner(m[10] !== undefined ? m[10] : m[11])));
      else if (m[12] !== undefined) out.push(UI.el('del', {}, inner(m[12])));
      else if (m[13] !== undefined || m[14] !== undefined) out.push(UI.el('em', {}, inner(m[13] !== undefined ? m[13] : m[14])));
      else if (m[15] !== undefined) out.push(document.createTextNode(m[15]));
      if (m[0] === '') re.lastIndex++;
    }
    if (at < src.length) out.push(document.createTextNode(src.slice(at)));
    return out;
  }
  // Lines with breaks between them (a chat's single line breaks are meant).
  const lines = (list, onLink) => list.flatMap((l, i) => [...(i ? [UI.el('br')] : []), ...inline(l.trim(), onLink)]);

  const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
  const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  const HEAD = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
  const QUOTE = /^ {0,3}>/;
  const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
  const ROW_SEP = /^ *\|? *:?-{1,}:? *(\| *:?-{1,}:? *)*\|? *$/;
  const cells = (l) => {
    let s = l.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  };
  const starts = (l, next) => FENCE.test(l) || HR.test(l) || HEAD.test(l) || QUOTE.test(l) || ITEM.test(l) || (l.includes('|') && next !== undefined && ROW_SEP.test(next) && next.includes('-'));

  function copyButton(text) {
    const b = UI.el('button', { class: 'pchat-copy', type: 'button', text: t('Copy') });
    b.onclick = () => {
      Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => {
        b.textContent = t('Copied');
        setTimeout(() => { b.textContent = t('Copy'); }, 1500);
      }, () => {});
    };
    return b;
  }

  function blocks(src, onLink, depth = 0) {
    const L = src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    const out = [];
    let i = 0;
    while (i < L.length) {
      const l = L[i];
      if (!l.trim()) { i++; continue; }
      let m = FENCE.exec(l);
      if (m) {
        const fence = m[1];
        const body = [];
        for (i++; i < L.length && !new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`).test(L[i]); i++) body.push(L[i]);
        i++;
        const code = body.join('\n');
        out.push(UI.el('div', { class: 'pchat-code' }, [
          UI.el('div', { class: 'pchat-code-head' }, [UI.el('span', { text: m[2] || '' }), copyButton(code)]),
          UI.el('pre', {}, [UI.el('code', { text: code })]),
        ]));
        continue;
      }
      if (HR.test(l)) { out.push(UI.el('hr')); i++; continue; }
      m = HEAD.exec(l);
      if (m) { out.push(UI.el('h' + m[1].length, { class: 'pchat-h' }, inline(m[2] || '', onLink))); i++; continue; }
      if (QUOTE.test(l)) {
        const body = [];
        while (i < L.length && L[i].trim() && (QUOTE.test(L[i]) || !starts(L[i], L[i + 1]))) { body.push(L[i].replace(/^ {0,3}> ?/, '')); i++; }
        out.push(UI.el('blockquote', {}, depth < 8 ? blocks(body.join('\n'), onLink, depth + 1) : lines(body, onLink)));
        continue;
      }
      if (l.includes('|') && i + 1 < L.length && ROW_SEP.test(L[i + 1]) && L[i + 1].includes('-')) {
        const head = cells(l);
        const align = cells(L[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:/.test(c) ? 'left' : ''));
        const row = (list, tag) => UI.el('tr', {}, head.map((_, k) => {
          const td = UI.el(tag, {}, inline(list[k] || '', onLink));
          if (align[k]) td.style.textAlign = align[k];
          return td;
        }));
        const body = [];
        for (i += 2; i < L.length && L[i].trim() && L[i].includes('|'); i++) body.push(row(cells(L[i]), 'td'));
        out.push(UI.el('div', { class: 'pchat-table' }, [UI.el('table', {}, [UI.el('thead', {}, [row(head, 'th')]), UI.el('tbody', {}, body)])]));
        continue;
      }
      m = ITEM.exec(l);
      if (m) {
        const ordered = /\d/.test(m[2]);
        const list = UI.el(ordered ? 'ol' : 'ul');
        if (ordered && parseInt(m[2], 10) !== 1) list.start = parseInt(m[2], 10);
        const indent = m[1].length;
        let loose = false;
        let gap = false; // a blank line after the last item: loose if another item follows
        while (i < L.length) {
          const im = ITEM.exec(L[i]);
          if (!im || im[1].length !== indent || /\d/.test(im[2]) !== ordered) break;
          if (gap) loose = true;
          const pad = indent + im[2].length + 1;
          const body = [im[3] || ''];
          let blank = false;
          for (i++; i < L.length; i++) {
            const x = L[i];
            if (!x.trim()) { blank = true; body.push(''); continue; }
            const lead = x.length - x.trimStart().length;
            if (lead >= Math.min(pad, indent + 2)) { body.push(x.slice(Math.min(lead, pad))); blank = false; continue; }
            if (!blank && !starts(x, L[i + 1])) { body.push(x.trim()); continue; } // the paragraph goes on
            break;
          }
          gap = false;
          while (body.length && !body[body.length - 1].trim()) { body.pop(); gap = true; }
          const li = UI.el('li');
          const task = /^\[([ xX])\][ \t]+/.exec(body[0]);
          if (task) {
            body[0] = body[0].slice(task[0].length);
            li.classList.add('pchat-task');
            li.append(UI.el('input', { type: 'checkbox', checked: task[1] !== ' ', disabled: true }));
          }
          li.append(...(depth < 8 ? blocks(body.join('\n'), onLink, depth + 1) : lines(body, onLink)));
          list.append(li);
        }
        if (loose) list.classList.add('loose');
        out.push(list);
        continue;
      }
      const para = [];
      while (i < L.length && L[i].trim() && !(para.length && starts(L[i], L[i + 1]))) { para.push(L[i]); i++; }
      out.push(UI.el('p', {}, lines(para, onLink)));
    }
    return out;
  }
  const markdown = (text, onLink) => blocks(String(text || ''), onLink);

  // A chat card (TdPlugins.page chat): the conversation, the busy line, the box. Kept across state
  // pushes and changed in place, so what's being written, the scroll and the opened steps stay.
  function chatView(p) {
    let model = null;
    const status = UI.el('span', { class: 'pchat-status' });
    const actions = UI.el('span', { class: 'pchat-actions' });
    const head = UI.el('div', { class: 'pchat-head' }, [status, actions]);
    // Not live itself: a reply is redrawn as it's written, so it's read out once done (sayDone).
    const list = UI.el('div', { class: 'pchat-list', attrs: { 'data-literal': '', role: 'log', 'aria-live': 'off' } });
    const said = spoken();
    const busy = UI.el('div', { class: 'pchat-busy' }, [UI.el('span', { class: 'pchat-dots' }, [UI.el('i'), UI.el('i'), UI.el('i')]), UI.el('span')]);
    busy.hidden = true;
    const scroll = UI.el('div', { class: 'pchat-scroll' }, [list, busy]);
    const box = UI.el('textarea', { class: 'pchat-input', rows: 1, spellcheck: true, attrs: { 'aria-label': t('Message') } });
    const send = UI.button(t('Send'), () => submit(), 'primary');
    const why = UI.el('div', { class: 'pchat-why', attrs: { 'aria-live': 'polite' } });
    why.hidden = true;
    const compose = UI.el('div', { class: 'pchat-compose' }, [box, send]);
    const foot = UI.el('div', { class: 'pchat-foot' }, [why, compose, UI.el('div', { class: 'pchat-tip', text: t('Enter to send · Shift+Enter for a new line') })]);
    const card = UI.el('div', { class: 'card pchat' }, [head, scroll, foot, said]);
    const wrap = UI.el('div', { class: 'card-wrap' }, [card]);

    const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 200) + 'px'; };
    const atEnd = () => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 40;
    let err = ''; // why the last message didn't go, until the box changes
    const say = () => {
      const text = err || (model && model.disabled) || '';
      if (why.textContent !== text) why.textContent = text;
      why.hidden = !text;
      why.classList.toggle('bad', !!err);
    };
    box.addEventListener('input', () => { grow(); if (err) { err = ''; say(); } });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!model || !model.busy) submit(); }
    });
    function submit() {
      if (!model) return;
      if (model.busy && model.stop) { send.disabled = true; call({ do: 'call', id: p.id, op: model.stop.op, args: model.stop.args }).then(() => { send.disabled = false; }); return; }
      const text = box.value.trim();
      if (!text || !model.send || model.disabled) return;
      send.disabled = true;
      call({ do: 'call', id: p.id, op: model.send.op, args: { [model.send.arg]: text } }).then((res) => {
        send.disabled = false;
        if (res && !res.ok) { err = res.error || t('It didn’t start.'); say(); return; }
        box.value = '';
        grow();
        scroll.scrollTop = scroll.scrollHeight;
      });
    }

    const openLink = (url) => { if (model && model.link) call({ do: 'call', id: p.id, op: model.link.op, args: { url } }); };
    const made = new Map(); // a message's key -> { sig, el }: unchanged ones are kept (an opened step stays open)
    const STATE = { running: '', ok: '✓', failed: '✕', stopped: '–' };
    function message(m, key) {
      const sig = JSON.stringify(m);
      const had = made.get(key);
      if (had && had.sig === sig) return had.el;
      let el;
      const when = m.at ? new Date(m.at).toLocaleString() : '';
      if (m.from === 'step') {
        const mark = UI.el('span', { class: `pchat-mark ${m.state}`, text: STATE[m.state] || '' });
        const sum = UI.el('summary', {}, [mark, UI.el('span', { class: 'pchat-step-name', text: m.label || m.text }), m.sub ? UI.el('span', { class: 'pchat-step-sub', text: m.sub }) : null,
          m.result ? UI.el('span', { class: 'pchat-step-result', text: m.result.replace(/\s+/g, ' ') }) : null]);
        el = UI.el('details', { class: `pchat-step ${m.state}`, title: when }, [sum,
          m.detail ? UI.el('pre', { class: 'pchat-pre', text: m.detail }) : null,
          m.result ? UI.el('pre', { class: 'pchat-pre result', text: m.result }) : null]);
        if (had && had.el.open) el.open = true;
      } else if (m.from === 'agent') el = UI.el('div', { class: 'pchat-msg agent', title: when }, markdown(m.text, openLink));
      else if (m.from === 'you') el = UI.el('div', { class: 'pchat-msg you', title: when, text: m.text });
      else if (m.from === 'error') el = UI.el('div', { class: 'pchat-msg error', title: when, text: m.text });
      else el = UI.el('div', { class: 'pchat-note', title: when }, [UI.el('span', { text: m.text })]);
      made.set(key, { sig, el });
      return el;
    }
    function empty(c) {
      const chips = c.suggestions.map((s) => {
        const b = UI.el('button', { class: 'pchat-chip', text: s, type: 'button' });
        b.onclick = () => { box.value = s; grow(); box.focus(); };
        return b;
      });
      return UI.el('div', { class: 'pchat-empty' }, [
        c.empty && c.empty.title ? UI.el('div', { class: 'pchat-empty-title', text: c.empty.title }) : null,
        c.empty && c.empty.text ? UI.el('div', { class: 'pchat-empty-text', text: c.empty.text }) : null,
        chips.length ? UI.el('div', { class: 'pchat-chips' }, chips) : null,
      ]);
    }
    let listKey = '';
    let actionsKey = '';
    // The agent's replies and the errors, read out once each, when done (not while written): a reply is done once
    // something follows it or the agent isn't busy. The ones there at the first draw aren't.
    let shownMsgs = [];
    let heard = null;
    function sayDone(c) {
      const done = shownMsgs.filter((x, i) => x.m.from === 'error' || (x.m.from === 'agent' && (i < shownMsgs.length - 1 || !c.busy)));
      if (!heard) { heard = new Set(done.map((x) => x.key)); return; }
      const fresh = done.filter((x) => !heard.has(x.key));
      heard = new Set(done.map((x) => x.key));
      if (fresh.length) said.textContent = fresh.map((x) => x.m.text).join('\n').slice(0, 4000);
    }
    wrap.update = (c) => {
      model = c;
      status.textContent = c.status ? c.status.text : '';
      status.className = `pchat-status${c.status && c.status.kind ? ' ' + c.status.kind : ''}${c.busy ? ' busy' : ''}`;
      const ak = JSON.stringify(c.actions);
      if (ak !== actionsKey) {
        actionsKey = ak;
        actions.replaceChildren(...c.actions.map((a) => {
          const b = UI.button(a.label, () => { b.disabled = true; call({ do: 'call', id: p.id, op: a.op, args: a.args }).then(() => { b.disabled = false; }); }, a.primary ? 'small primary' : 'small');
          return b;
        }));
      }
      const end = atEnd();
      const lk = JSON.stringify([c.messages, c.messages.length ? 0 : [c.suggestions, c.empty]]);
      if (lk !== listKey) {
        listKey = lk;
        const keep = new Set();
        const nodes = [];
        shownMsgs = [];
        let steps = null;
        const seen = new Map();
        c.messages.forEach((m) => {
          const base = `${m.at}:${m.from}`;
          const n = (seen.get(base) || 0) + 1;
          seen.set(base, n);
          const key = `${base}:${n}`;
          keep.add(key);
          shownMsgs.push({ m, key });
          const el = message(m, key);
          if (m.from === 'step') {
            if (!steps) { steps = UI.el('div', { class: 'pchat-steps' }); nodes.push(steps); }
            steps.append(el);
          } else { steps = null; nodes.push(el); }
        });
        for (const k of made.keys()) if (!keep.has(k)) made.delete(k);
        list.replaceChildren(...(nodes.length ? nodes : [empty(c)]));
      }
      sayDone(c);
      busy.hidden = !c.busy;
      if (c.busy) busy.lastChild.textContent = c.busy.text;
      const off = !!c.disabled || !c.send;
      box.disabled = off && !c.busy;
      box.placeholder = (c.send && c.send.placeholder) || '';
      say();
      const stopping = !!(c.busy && c.stop);
      send.textContent = stopping ? c.stop.label : (c.send && c.send.label) || t('Send');
      send.className = `btn ${stopping ? 'pchat-stop' : 'primary'}`;
      send.disabled = !stopping && off;
      if (end) scroll.scrollTop = scroll.scrollHeight;
    };
    return wrap;
  }

  // A plugin's own cards (TdPlugins.page): rows with a value, a button or one of its settings.
  function cardsOf(p, defs, chats) {
    return p.cards.map((c, i) => {
      if (c.chat) {
        if (!chats.has(i)) chats.set(i, chatView(p));
        return chats.get(i);
      }
      const rows = [];
      if (c.note && c.note.text) rows.push(UI.note(c.note.kind, tx(p, c.note.text), lit));
      for (const r of c.rows) {
        let controls = [];
        if (r.value) controls = [UI.el('span', { class: `value${r.value.kind ? ' ' + r.value.kind : ''}`, text: tx(p, r.value.text, r.vars), attrs: { 'data-literal': '' } })];
        else if (r.toggle) {
          const sw = UI.switch((on) => call({ do: 'call', id: p.id, op: r.toggle.op, args: { on } }), { label: tx(p, r.label, r.vars), disabled: r.toggle.disabled || !p.running });
          sw.set(r.toggle.on);
          controls = [sw];
        }
        else if (r.button) {
          const b = UI.button(tx(p, r.button.label), () => {
            b.disabled = true;
            call({ do: 'call', id: p.id, op: r.button.op, args: r.button.args }).then((res) => {
              b.disabled = false;
              if (res && !res.ok && res.error) b.title = res.error;
            });
          }, r.button.primary ? 'small primary' : 'small');
          controls = [b];
        } else if (r.setting) {
          const d = defs.find((x) => x.key === r.setting);
          if (d) { const row = settingRow(p, d); row.update(p); rows.push(row); continue; }
        }
        rows.push(UI.row(tx(p, r.label, r.vars), tx(p, r.hint, r.vars), controls, lit));
      }
      return UI.card(tx(p, c.title), rows, { cls: 'keep-on' });
    });
  }

  // Other devices (a plugin with tools other devices may use here): who may, for how long, who's using
  // it now (Stop takes every permission back), who asked and wasn't allowed.
  function remoteCard(p) {
    if (!p.grants) return null;
    const rows = [];
    const ops = p.tools.filter((x) => x.remote).map((x) => x.op).join(', ');
    rows.push(UI.note('info', t('A device switched on here can use {plugin} on this computer ({tools}). Nothing else of this computer is opened to it.', { plugin: p.name, tools: ops }), lit));
    if (p.use && p.use.now) {
      rows.push(UI.row(t('In use by {name}', { name: p.use.name }), t('Last: {op}', { op: p.use.op }), [UI.button(t('Stop'), () => call({ do: 'stopUse', id: p.id }), 'small primary')], lit));
    }
    if (p.refused && Date.now() - p.refused.at < 10 * 60e3 && !p.grants.some((g) => g.name === p.refused.name && g.allowed)) {
      rows.push(UI.note('warn', t('{name} asked to use it here and wasn’t allowed.', { name: p.refused.name }), lit));
    }
    const forSel = UI.select([{ value: 'hour', label: t('For an hour') }, { value: 'always', label: t('Until I switch it off') }], (v) => call({ do: 'grantFor', id: p.id, value: v }));
    forSel.el.setAttribute('aria-label', t('Allow'));
    forSel.set(p.grantFor);
    rows.push(UI.row(t('Allow'), t('How long a device you switch on below may use it'), [forSel]));
    for (const g of p.grants) {
      const sw = UI.switch((on) => call({ do: 'grant', id: p.id, device: g.id, on }), { label: g.name, disabled: !p.running });
      sw.set(g.allowed);
      const hint = g.allowed ? (g.until ? t('Allowed until {time}', { time: new Date(g.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }) : t('Allowed until you switch it off'))
        : !g.has ? t('{plugin} isn’t on there', { plugin: p.name }) : '';
      rows.push(UI.row(g.name, hint, [sw], lit));
    }
    if (!p.grants.length) rows.push(UI.row(t('No other device connected'), ''));
    return UI.card(t('Other devices'), rows);
  }
  const remoteKey = (p) => (p.grants ? [p.grantFor, p.grants, p.use && [p.use.name, p.use.op, p.use.now], p.refused && [p.refused.name, p.refused.at]] : null);

  // What a plugin asked for, in words.
  const capsText = (p) => {
    const names = (list) => list.map((c) => t(TP.CAPS[c] ? TP.CAPS[c].label : c)).join(', ');
    const parts = [];
    if (p.needs.length) parts.push(t('Needs: {list}', { list: names(p.needs) }));
    if (p.wants.length) parts.push(t('Uses when there: {list}', { list: names(p.wants) }));
    if (p.tools && p.tools.length) parts.push(t('Tools for agents: {list}', { list: p.tools.map((x) => x.op).join(', ') }));
    return parts.join(' · ');
  };
  const statusOf = (p) => (!p.ok ? p.why : p.error ? t('Stopped: {why}', { why: p.error }) : p.running ? (p.devices ? t('On, and on {n} of your devices', { n: p.devices }) : t('On')) : p.enabled && p.page ? t('In the sidebar, off') : t('Off'));

  // ---- one page per plugin that has one ----

  let pages = [];
  try { pages = JSON.parse(new URLSearchParams(location.search).get('plugins') || '[]'); } catch (_) { pages = []; }
  for (const pg of Array.isArray(pages) ? pages.slice(0, 30) : []) {
    if (!pg || !TP.ID.test(pg.id || '') || pg.page === false) continue; // window scripts only (shared/plugin-ui.js)
    UI.tab({
      id: 'plugin-' + pg.id,
      order: 90,
      title: String(pg.title || pg.id).slice(0, 40),
      icon: TP.ICONS.includes(pg.icon) ? pg.icon : 'apps',
      color: 'linear-gradient(#a78bfa, #6d28d9)',
      desc: String(pg.desc || '').slice(0, 300),
      master: { get: (s) => { const p = of(s, pg.id); return !!(p && p.on); }, set: (v) => call({ do: 'set', id: pg.id, on: v }), disabled: (s) => { const p = of(s, pg.id); return !p || !p.ok || !p.enabled; } },
      hidden: (s) => { const p = of(s, pg.id); return !(p && p.ok && p.enabled); }, // in the sidebar once enabled on the Plugins page
      badge: (s) => { const p = of(s, pg.id); return p && p.running ? 'on' : ''; },
      build(body) {
        body.setAttribute('data-literal', '');
        const note = UI.note('info', '', lit);
        note.hidden = true;
        note.setAttribute('role', 'status');
        const box = UI.el('div');
        body.append(note, box);
        let key = '';
        const chats = new Map(); // card index -> its chat, kept while the page is open
        return (s) => {
          const p = of(s, pg.id);
          note.set(!p ? t('This plugin isn’t installed any more.') : !p.ok ? p.why : p.error ? t('Stopped: {why}', { why: p.error }) : '');
          if (!p) { box.replaceChildren(); chats.clear(); key = ''; return; }
          // A chat changes in place (below), so only the other cards count here, and writing in a chat
          // doesn't hold them back.
          const k = JSON.stringify([p.running, p.cards.map((c) => (c.chat ? 'chat' : c)), p.settings, remoteKey(p)]);
          const typing = editing(box) && !document.activeElement.closest('.pchat');
          if (k !== key && !typing) keepFocus(box, () => {
            key = k;
            const shown = new Set(p.cards.flatMap((c) => [...c.rows.map((r) => r.setting).filter(Boolean), ...(c.hide || [])]));
            const rest = p.settings.filter((d) => !shown.has(d.key)).map((d) => settingRow(p, d));
            const remote = remoteCard(p);
            for (const i of [...chats.keys()]) if (!(p.cards[i] && p.cards[i].chat)) chats.delete(i);
            const nodes = [...(remote ? [remote] : []), ...cardsOf(p, p.settings, chats), ...(rest.length ? [UI.card(t('Settings'), rest)] : [])];
            // In place: a chat that stays isn't moved, so its box keeps the focus.
            for (const n of [...box.children]) if (!nodes.includes(n)) n.remove();
            nodes.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null); });
          });
          p.cards.forEach((c, i) => { if (c.chat && chats.has(i)) chats.get(i).update(c.chat); });
          for (const row of box.querySelectorAll('.row')) if (row.update) row.update(p);
        };
      },
    });
  }

  // ---- the Plugins page ----

  UI.tab({
    id: 'plugins',
    order: 99,
    bottom: true,
    title: 'Plugins',
    icon: 'apps',
    color: 'linear-gradient(#a78bfa, #6d28d9)',
    desc: 'Features you add to TwinDesk. Each one runs on this computer and, when it talks to your other devices, on theirs too.',
    build(body) {
      const list = UI.el('div');
      const folderRow = UI.row(t('Install a plugin'), t('Pick a plugin’s folder (one with twindesk-plugin.json). It’s copied into TwinDesk and stays off until you switch it on.'), [
        UI.button(t('Choose folder…'), () => call({ do: 'install' }).then((r) => { installNote.set(r && !r.ok && r.error ? r.error : ''); }), 'small primary'),
      ]);
      const installNote = UI.note('bad', '', lit);
      installNote.hidden = true;
      installNote.setAttribute('role', 'status');
      // Skills for Claude Code: how plugins are made and checked here, and the guide (shared/plugin-skills).
      const skillsNote = UI.note('good', '', lit);
      skillsNote.hidden = true;
      skillsNote.setAttribute('role', 'status');
      const skillsRow = UI.row(t('Make a plugin with Claude'), t('Skills that teach Claude how TwinDesk plugins are made and checked, and the guide (PDF), in one zip. Give it to Claude Code and ask it to install them.'), [
        UI.button(t('Download skills for plugins'), () => call({ do: 'skills' }).then((r) => {
          skillsNote.set(r && r.ok ? t('Saved: {path}', { path: r.path }) : r && r.error ? r.error : '');
          skillsNote.className = 'note ' + (r && r.ok ? 'good' : 'bad');
        }), 'small'),
      ]);
      const add = UI.card(t('Add plugins'), [
        folderRow,
        installNote,
        skillsRow,
        skillsNote,
        UI.row(t('Plugins folder'), '', [UI.button(t('Open'), () => call({ do: 'folder' }), 'small'), UI.button(t('Look again'), () => call({ do: 'reload' }), 'small')]),
        UI.note('warn', t('A plugin you add runs with TwinDesk’s own access to this computer. Install only plugins you trust.')),
      ]);
      const systems = UI.card(t('Where plugins run'), Object.values(TP.SYSTEMS).map((sys) => UI.row(t(sys.label), sys.runs ? '' : t(sys.why), [
        UI.el('span', { class: `value${sys.runs ? ' good' : ''}`, text: sys.runs ? t('Runs plugins') : t('Built-in features only') }),
      ])));
      // Keyboard shortcuts: a key anywhere on this computer for the app's and the plugins' actions, with the device each
      // one goes to where it takes one. A row's key button listens for the next keys pressed (Esc: as it was,
      // Backspace: none); Default puts back the one it came with.
      const scBox = UI.el('div');
      const scNote = UI.note('bad', '', lit);
      scNote.hidden = true;
      scNote.setAttribute('role', 'status');
      const shortcutsCard = UI.card(t('Keyboard shortcuts'), [
        UI.el('p', { class: 'hint', text: t('Keys that work anywhere on this computer, for TwinDesk’s actions and its plugins’. Pick the device an action goes to where it asks for one.') }),
        scBox,
        scNote,
      ]);
      let recording = null; // the button listening for keys
      const setKeys = (key, keys) => call({ do: 'shortcut', key, keys }).then((r) => {
        scNote.set(r && r.error ? r.error : '');
      });
      const drawShortcuts = (v) => {
        const sc = v.shortcuts || { list: [], devices: [] };
        shortcutsCard.hidden = !sc.list.length;
        scBox.replaceChildren(...sc.list.map((a) => {
          const owner = v.list.find((p) => p.id === a.source);
          const mine = a.source === 'app' || (owner && owner.bundled);
          const label = mine ? t(a.label) : a.label;
          const name = a.source === 'app' ? '' : owner ? tx(owner, owner.name) : a.sourceName;
          const btn = UI.button(keysText(a.keys) || t('None'), () => {
            if (recording) return;
            recording = btn;
            btn.textContent = t('Press keys…');
            btn.classList.add('primary');
            const done = (keys) => {
              btn.removeEventListener('keydown', onKey, true);
              btn.removeEventListener('blur', onBlur);
              recording = null;
              btn.classList.remove('primary');
              btn.textContent = keysText(a.keys) || t('None');
              if (keys !== undefined) setKeys(a.key, keys);
            };
            const onKey = (e) => {
              e.preventDefault();
              e.stopPropagation();
              if (e.key === 'Escape') return done(undefined);
              if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey && !e.metaKey) return done('');
              const acc = pressed(e);
              if (acc) done(acc);
            };
            const onBlur = () => done(undefined);
            btn.addEventListener('keydown', onKey, true);
            btn.addEventListener('blur', onBlur);
          }, 'small');
          btn.setAttribute('aria-label', t('Keys for {action}: {keys}. Press Enter, then the new keys', { action: label, keys: keysText(a.keys) || t('None') }));
          const controls = [btn];
          if (a.custom) {
            controls.push(UI.button(a.default ? t('Default') : t('Clear'), () => setKeys(a.key, null), 'small'));
          }
          if (a.device) {
            const sel = UI.select([{ value: '', label: t('Every device') }, ...sc.devices.map((d) => ({ value: d.id, label: d.name })),
              ...(a.deviceId && !sc.devices.some((d) => d.id === a.deviceId) ? [{ value: a.deviceId, label: t('{name} (not connected)', { name: a.deviceName }) }] : [])],
            (dev) => call({ do: 'shortcut', key: a.key, device: dev }));
            sel.set(a.deviceId);
            if (sel.el) sel.el.setAttribute('aria-label', t('Where {action} goes', { action: label }));
            controls.unshift(sel.el || sel);
          }
          const hint = a.error || (!a.active ? t('Not now: it works while its feature is on') : name);
          const row = UI.row(label, hint, controls, lit);
          if (a.error) row.classList.add('bad');
          return row;
        }));
      };
      body.append(list, shortcutsCard, add, systems);
      let key = '';
      let scKey = '';
      return (s) => {
        const v = s && s.plugins;
        if (!v) return;
        const sk = JSON.stringify(v.shortcuts || null) + JSON.stringify(v.list.map((p) => [p.id, p.bundled, p.name]));
        if (sk !== scKey && !recording && !editing(scBox)) keepFocus(scBox, () => { scKey = sk; drawShortcuts(v); });
        const k = JSON.stringify(v.list.map((p) => [p.id, p.version, p.enabled, p.on, p.running, p.ok, p.why, p.error, p.devices, p.page ? 1 : [p.settings, remoteKey(p)]]));
        if (k !== key && !editing(list)) keepFocus(list, () => {
          key = k;
          const rows = v.list.map((p) => {
            const sw = UI.switch((on) => call({ do: 'enable', id: p.id, on }), { label: tx(p, p.name), disabled: !p.ok });
            sw.set(p.enabled);
            const controls = [sw];
            // A row each: the buttons say whose they are.
            const named = (b, label) => { b.setAttribute('aria-label', label); return b; };
            if (p.page && p.enabled) controls.unshift(named(UI.button(t('Open'), () => UI.go('plugin-' + p.id), 'small'), t('Open {app}', { app: tx(p, p.name) })));
            if (p.source === 'user') controls.unshift(named(UI.button(t('Remove'), () => call({ do: 'remove', id: p.id }), 'small'), t('Remove {name}', { name: tx(p, p.name) })));
            const meta = `${p.version}${p.author ? ' · ' + p.author : ''}${p.source === 'user' ? ' · ' + t('added by you') : ''}`;
            controls.unshift(UI.el('span', { class: `value${!p.ok || p.error ? ' bad' : p.running ? ' good' : ''}`, text: statusOf(p) }));
            return UI.row(tx(p, p.name), [tx(p, p.description), meta, capsText(p)].filter(Boolean).join(' — '), controls, lit);
          });
          // A plugin without a page of its own: its settings and Other devices here, a card each.
          const own = v.list.filter((p) => !p.page).flatMap((p) => [
            ...(p.settings.length ? [UI.card(tx(p, p.name), p.settings.map((d) => {
              const r = settingRow(p, d);
              r.plugin = p.id;
              r.update(p);
              return r;
            }))] : []),
            ...(p.grants ? [remoteCard(p)] : []),
          ]);
          list.replaceChildren(UI.card(t('Installed'), rows.length ? rows : [UI.row(t('No plugins yet'), t('Plugins that come with TwinDesk and the ones you add are listed here.'))]), ...own);
        });
        for (const row of list.querySelectorAll('.row')) { const p = row.update && v.list.find((x) => x.id === row.plugin); if (p) row.update(p); }
      };
    },
  });
})();
