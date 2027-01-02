// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A release's notes (GitHub Markdown, with the HTML our releases use) as safe HTML for the update window
// (shared/ui/ui-updater-modal.js). Everything is escaped first; only the tags made here are in the result, so nothing
// in the notes can run or load: pictures are left out, and a link is its words (this window opens no other).
//   ReleaseNotes.html(raw, t) -> HTML; t: the translator
'use strict';

(function () {
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function inline(text) {
    const codes = [];
    let s = esc(text).replace(/`([^`]+)`/g, (m, c) => `\u0000${codes.push(c) - 1}\u0000`);
    s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '') // a picture
      .replace(/&lt;img\s(?:(?!&gt;).)*?src=&quot;https:(?:(?!&gt;).)*&gt;/gi, '')
      .replace(/\[((?:[^[\]]|\[[^\]]*\])+)\]\(https?:\/\/[^\s)]+\)/g, '$1'); // a link: its words
    s = s.replace(/&lt;(b|strong)&gt;(.*?)&lt;\/\1&gt;/gi, '<strong>$2</strong>').replace(/&lt;(i|em)&gt;(.*?)&lt;\/\1&gt;/gi, '<em>$2</em>')
      .replace(/&lt;(?:code|kbd)&gt;(.*?)&lt;\/(?:code|kbd)&gt;/gi, '<code class="mono">$1</code>').replace(/&lt;br\s*\/?&gt;/gi, '<br>')
      .replace(/&lt;\/?(?:a|p|div|span|center|picture|source|sub|sup|b|i|strong|em|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6])(?:\s(?:(?!&gt;).)*)?\/?&gt;/gi, ''); // the rest: only its words
    s = s.replace(/\*\*([^*]+(?:\*[^*]+\*[^*]*)*)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>');
    s = s.replace(/(^|[\s(])#(\d+)(?=[\s),.:;]|$)/g, '$1<span class="updater-issue">#$2</span>')
      .replace(/(^|[\s(])@([a-zA-Z0-9_-]+)(?=[\s),.:;]|$)/g, '$1<span class="updater-mention">@$2</span>');
    return s.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code class="mono">${codes[i]}</code>`).trim();
  }

  const ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.+)$/;
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));

  function html(raw, t = (s) => s) {
    if (typeof raw !== 'string' || !raw.trim()) return `<p class="updater-empty-notes">${esc(t('No release notes provided for this version.'))}</p>`;
    const lines = raw.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
    const out = [];
    let list = ''; // 'ul' | 'ol' while in one
    let text = null; // the paragraph or list item being put together: { open, close, words }
    let folds = 0; // <details> open
    const flush = () => {
      if (!text) return;
      const w = inline(text.words);
      if (w && w !== '<br>') out.push(text.open + w + text.close);
      text = null;
    };
    const end = () => { flush(); if (list) out.push(`</${list}>`); list = ''; };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      let m;
      if (!line) { // a list goes on after an empty line when its next item comes
        flush();
        const next = lines.slice(i + 1).find((l) => l.trim());
        if (list && !(next && ITEM.test(next))) end();
      } else if (/^<details[\s>]/i.test(line)) { end(); folds++; out.push('<details class="updater-more">'); } else if (/^<\/details>/i.test(line)) { end(); if (folds) { folds--; out.push('</details>'); } } else if ((m = /^<summary>(.*?)(?:<\/summary>)?$/i.exec(line)) && folds) { end(); out.push(`<summary>${inline(m[1])}</summary>`); } else if ((m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/))) {
        end();
        const level = Math.min(m[1].length + 2, 6);
        out.push(`<h${level} class="updater-heading">${inline(m[2])}</h${level}>`);
      } else if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) { end(); out.push('<hr>'); } else if (/^```/.test(line)) {
        end();
        const code = [];
        while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
        out.push(`<pre class="mono">${esc(code.join('\n'))}</pre>`);
      } else if (line[0] === '>') { // a quote, or GitHub's [!NOTE] box
        end();
        const said = [];
        for (; i < lines.length && lines[i].trim()[0] === '>'; i++) said.push(lines[i].trim().replace(/^>\s?/, ''));
        i--;
        if (/^\[!\w+\]$/.test(said[0])) said.shift();
        out.push(`<blockquote>${inline(said.join(' '))}</blockquote>`);
      } else if (line.includes('|') && /^\|?[\s:|-]*-{3}[\s:|-]*$/.test((lines[i + 1] || '').trim())) {
        end();
        const row = (l, tag) => `<tr>${cells(l).map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
        const rows = [row(line, 'th')];
        for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) rows.push(row(lines[i], 'td'));
        i--;
        out.push(`<div class="updater-table"><table>${rows.join('')}</table></div>`);
      } else if ((m = ITEM.exec(lines[i]))) {
        flush();
        const kind = m[2] ? 'ol' : 'ul';
        if (list && list !== kind) end();
        if (!list) { list = kind; const start = kind === 'ol' && Number(m[2]) !== 1 ? ` start="${Number(m[2])}"` : ''; out.push(`<${kind} class="updater-list"${start}>`); }
        text = { open: m[1].length >= 2 ? '<li class="sub">' : '<li>', close: '</li>', words: m[3] };
      } else if (text) text.words += ' ' + line; // the sentence goes on
      else text = list ? { open: '<li class="on">', close: '</li>', words: line } : { open: '<p class="updater-p">', close: '</p>', words: line };
    }
    end();
    while (folds--) out.push('</details>');
    return out.join('\n');
  }

  const api = { html };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.ReleaseNotes = api;
})();
