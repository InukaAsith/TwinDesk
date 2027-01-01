// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's README on its page in the Plugins window: headings, text, lists, tables and code, built as elements. HTML in it
// shows as it's written, a link opens in the browser, and nothing is loaded.
//   PluginReadme(text) → [elements]
'use strict';

window.PluginReadme = (md) => {
  const el = (tag, kids = [], cls = '') => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
  function inline(text) {
    const out = [];
    let at = 0;
    for (const m of text.matchAll(/`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      out.push(text.slice(at, m.index));
      at = m.index + m[0].length;
      if (m[1] !== undefined) out.push(el('code', [m[1]]));
      else if (m[2] !== undefined) out.push(el('b', inline(m[2])));
      else if (m[3] !== undefined) out.push(el('i', inline(m[3])));
      else if (/^https:\/\//i.test(m[5])) { const a = el('a', inline(m[4])); a.href = m[5]; a.target = '_blank'; out.push(a); } else out.push(...inline(m[4]));
    }
    out.push(text.slice(at));
    return out.filter((x) => x !== '');
  }
  const out = [];
  const lines = String(md || '').split('\n');
  const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
  const special = (l) => !l.trim() || /^#{1,6} /.test(l) || /^```/.test(l) || item.test(l) || /^\|/.test(l);
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const h = /^(#{1,6}) (.*)$/.exec(l);
    if (h) { out.push(el(h[1].length < 3 ? 'h3' : 'h4', inline(h[2]))); i++; continue; }
    if (/^```/.test(l) || /^ {4}/.test(l)) {
      const fence = l.startsWith('`');
      const code = [];
      if (fence) { for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]); i++; } else for (; i < lines.length && /^ {4}/.test(lines[i]); i++) code.push(lines[i].slice(4));
      out.push(el('pre', [code.join('\n')]));
      continue;
    }
    if (/^\|/.test(l)) {
      const rows = [];
      for (; i < lines.length && /^\|/.test(lines[i]); i++) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')));
      const head = rows[1] && rows[1].every((c) => /^:?-+:?$/.test(c)) ? rows.splice(0, 2)[0] : [];
      out.push(el('table', [...(head.some(Boolean) ? [el('tr', head.map((c) => el('th', inline(c))))] : []), ...rows.map((r) => el('tr', r.map((c) => el('td', inline(c)))))]));
      continue;
    }
    const first = item.exec(l);
    if (first) {
      const list = el(/\d/.test(first[2]) ? 'ol' : 'ul');
      if (list.tagName === 'OL') list.start = parseInt(first[2], 10); // a list that starts at 3 stays 3
      while (i < lines.length) {
        const m = item.exec(lines[i]);
        if (!m) break;
        const text = [m[3]];
        for (i++; i < lines.length && /^\s+\S/.test(lines[i]) && !item.test(lines[i]); i++) text.push(lines[i].trim());
        list.append(el('li', inline(text.join(' '))));
      }
      out.push(list);
      continue;
    }
    const text = [l.trim()];
    for (i++; i < lines.length && !special(lines[i]); i++) text.push(lines[i].trim());
    out.push(el('p', inline(text.join(' '))));
  }
  return out;
};
