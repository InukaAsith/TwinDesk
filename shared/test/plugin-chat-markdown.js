// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Markdown of a plugin page's chat (shared/ui-plugins.js): what it draws, as a tree of elements
// with text in them (never HTML), with a stand-in for the window's UI.el. Run: node shared/test/plugin-chat-markdown.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'ui-plugins.js'), 'utf8');
const from = src.indexOf('  // Markdown, drawn as elements');
const to = src.indexOf('  // A chat card (TdPlugins.page chat)');
assert.ok(from > 0 && to > from, 'the Markdown part of ui-plugins.js');

class El {
  constructor(tag) { this.tag = tag; this.kids = []; this.props = {}; this.style = {}; this.classList = { add: (c) => { this.props.class = `${this.props.class || ''} ${c}`.trim(); } }; }
  append(...k) { this.kids.push(...k); }
  set textContent(v) { this.kids = [String(v)]; }
  get text() { return this.kids.map((k) => (typeof k === 'string' ? k : k.text)).join(''); }
}
const UI = {
  el(tag, props = {}, kids = []) {
    const e = new El(tag);
    for (const [k, v] of Object.entries(props)) if (k === 'text') e.kids.push(String(v)); else e.props[k] = v;
    for (const k of [].concat(kids)) if (k != null && k !== false) e.kids.push(k);
    return e;
  },
};
// eslint-disable-next-line no-new-func
const markdown = new Function('UI', 'document', 't', 'navigator', `${src.slice(from, to)}\nreturn markdown;`)(UI, { createTextNode: (s) => s }, (s) => s, {});
const opened = [];
const md = (s) => markdown(s, (url) => opened.push(url));
const tags = (list) => list.map((e) => e.tag);
const find = (list, tag) => {
  for (const e of list) {
    if (typeof e === 'string') continue;
    if (e.tag === tag) return e;
    const f = find(e.kids, tag);
    if (f) return f;
  }
  return null;
};

// Blocks.
assert.deepStrictEqual(tags(md('# A\n\ntext\nmore\n\n---\n\n> q')), ['h1', 'p', 'hr', 'blockquote']);
assert.deepStrictEqual(find(md('text\nmore'), 'p').kids.map((k) => (typeof k === 'string' ? k : k.tag)), ['text', 'br', 'more'], 'a line break is kept');
const list = md('1. one\n2. two:\n   - a\n   - b\n3. three');
assert.deepStrictEqual(tags(list), ['ol']);
assert.strictEqual(list[0].kids.length, 3);
assert.strictEqual(find(list[0].kids[1].kids, 'ul').kids.length, 2, 'a list in a list');
assert.ok(!list[0].props.class, 'tight');
assert.strictEqual(md('- a\n\n- b')[0].props.class, 'loose', 'items apart: loose');
assert.strictEqual(md('3. c')[0].start, 3);
const task = md('- [x] done\n- [ ] not')[0];
assert.deepStrictEqual(task.kids.map((li) => find([li], 'input').props.checked), [true, false]);
const table = md('| a | b |\n|:-|-:|\n| 1 | 2 |\n| 3 |')[0];
assert.strictEqual(find([table], 'tbody').kids.length, 2);
assert.strictEqual(find([table], 'th').style.textAlign, 'left');
assert.strictEqual(find([table], 'tbody').kids[1].kids.length, 2, 'a short row filled out');
const code = md('```js\nconst a = "**not bold**";\n```')[0];
assert.strictEqual(find([code], 'code').text, 'const a = "**not bold**";');
assert.strictEqual(find([code], 'span').text, 'js');
assert.ok(find([code], 'button'), 'Copy');

// Inline.
const p = find(md('**b** *i* ***bi*** ~~s~~ `c` _u_ snake_case_name \\*no\\*'), 'p');
assert.deepStrictEqual(p.kids.filter((k) => typeof k !== 'string').map((k) => k.tag), ['strong', 'em', 'strong', 'del', 'code', 'em']);
assert.ok(p.text.endsWith('snake_case_name *no*'), 'underscores in words and escapes stay text');
const links = find(md('[docs](https://x.com/a) and https://y.org/b. and [bad](javascript:alert(1)) ![pic](https://z.net/i.png)'), 'p');
const as = links.kids.filter((k) => typeof k !== 'string');
assert.deepStrictEqual(as.map((a) => [a.tag, a.props.href || '']), [['a', 'https://x.com/a'], ['a', 'https://y.org/b'], ['span', ''], ['a', 'https://z.net/i.png']]);
as[0].onclick({ preventDefault() {} });
assert.deepStrictEqual(opened, ['https://x.com/a'], 'a link goes to the plugin, not the window');
assert.ok(!as.some((a) => a.tag === 'img'), 'pictures aren’t loaded');
assert.strictEqual(find(md('<img src=x onerror=alert(1)>'), 'p').text, '<img src=x onerror=alert(1)>', 'HTML stays text');

// Deep or broken input ends quickly.
const t0 = Date.now();
md(`${'> '.repeat(200)}x\n${'- '.repeat(200)}y\n${'**'.repeat(2000)}\n${'['.repeat(2000)}\n\`\`\`\nnever closed`);
md('*a '.repeat(3000) + '_b '.repeat(3000));
assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);

// The windows' CSP (style-src 'self') drops inline style attributes: the chat's copy for screen readers was
// hidden by one and showed as raw text under the chat. Hidden by a class of ui-plugins.css (linked in every window).
for (const f of fs.readdirSync(path.join(__dirname, '..')).filter((x) => /^ui-.*\.js$/.test(x))) {
  const code = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.ok(!/attrs:\s*\{[^}]*\bstyle:/.test(code), `${f}: no inline style attribute (the CSP drops it)`);
}
assert.match(src, /const spoken = \(\) => UI\.el\('div', \{ class: 'pchat-said'/);
const css = fs.readFileSync(path.join(__dirname, '..', 'ui-plugins.css'), 'utf8');
assert.match(css, /\.pchat-said \{[^}]*position: absolute;[^}]*clip: rect\(0 0 0 0\)/, 'pchat-said hides it');
for (const html of ['windows/app.html', 'windows/mesh/app.html', 'linux/app.html', 'linux/mesh/app.html', 'mac/control.html', 'mac/mesh/control.html']) {
  assert.ok(fs.readFileSync(path.join(__dirname, '..', '..', html), 'utf8').includes('ui-plugins.css'), `${html} links ui-plugins.css`);
}

// Plugins › Remove deletes a plugin's folder and its settings: it asks first, and does nothing on Cancel.
const rm = /UI\.button\(t\('Remove'\), \(\) => \{\s*if \(!window\.confirm\(t\('Remove \{name\} from this computer\?[^;]*\) return;\s*call\(\{ do: 'remove', id: p\.id \}\);/;
assert.match(src, rm, 'Remove asks before it deletes');
assert.strictEqual((src.match(/do: 'remove'/g) || []).length, 1, 'no other way to remove from the window');

console.log('plugin-chat-markdown: ok');
