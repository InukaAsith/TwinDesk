// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A package's main window reads its hundred page scripts as a few files: asking for each by itself is a fifth of a start.
//   node tools/join-scripts.js <staging folder> <page.html>…   (paths in it; run before make-apppack.js)
// Scripts that follow each other become one, in their order, in shared/ui/ (where the ones that look for files from there are).
// Those a module can switch off (shared/ui/modload.js) are joined among themselves: with one of them off, each loads alone, as from source.
// With every module on, all that follow shared/modules.js (it knows which are off) are one file, and those groups are for the other times.
// The style sheets that follow each other are one file too.
// The scripts themselves stay in the package. What's joined is what runs from source, without its comments (lean-js.js).
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { lean } = require('./lean-js.js');

const SHEET = /^[ \t]*<link rel="stylesheet" href="([^"]+)">[ \t]*$/;
const TAG = /^[ \t]*<script src="([^"]+)"(?: data-src="([^"]+)")?( data-if="[^"]+")?><\/script>[ \t]*$/;
const ALONE = /(^|\/)(look-early|boot|modload|lang\/pick)\.js$/; // before the first picture, or what loads others by its own address (joined, pick.js would load the joined file again, without end)
const strict = (text) => /^\s*(['"])use strict\1/.test(text.replace(/^(\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/))*/, ''));

// base: the folder the page's addresses start from (its own, or its <base href>)
function join(root, page) {
  const file = path.join(root, page), html = fs.readFileSync(file, 'utf8');
  const base = path.join(path.dirname(file), (/<base href="([^"]+)"/.exec(html) || [])[1] || '.');
  const shared = path.relative(base, path.join(root, 'shared', 'ui')).split(path.sep).join('/');
  const name = 'ui-page-' + page.replace(/\.html$/, '').replace(/[^a-z]+/gi, '-');
  const out = [];
  let run = null, n = 0, count = 0, sheets = 0;
  let from = -1, to = -1; // the lines of `out` that one file stands for
  const all = [], modules = [];
  let css = [];
  const endCss = () => {
    if (css.length < 2) out.push(...css.map((x) => x.line));
    else {
      const file = `${name}-${++sheets}.css`;
      fs.writeFileSync(path.join(root, 'shared', 'ui', file), css.map(({ href }) => {
        const at = path.join(base, href), text = fs.readFileSync(at, 'utf8');
        if (/@(import|charset)\b/.test(text)) throw new Error(`${href} can't be joined`);
        // Its pictures, from where it is now.
        return text.replace(/url\((["']?)(?!["']|data:|#)([^)"']+)\1\)/g, (_, q, u) => `url(${q}${path.relative(path.join(root, 'shared', 'ui'), path.join(path.dirname(at), u)).split(path.sep).join('/')}${q})`);
      }).join('\n'));
      out.push(`  <link rel="stylesheet" href="${shared}/${file}">`);
    }
    css = [];
  };
  const end = () => {
    if (!run) return;
    if (run.list.length < 2) out.push(...run.lines);
    else {
      const to = `${name}-${++n}.js`, text = run.list.map((s) => lean(run.text.get(s)) ?? run.text.get(s)).join('\n;\n');
      new vm.Script(text, { filename: to }); // the same name twice, or half a file: the build stops
      fs.writeFileSync(path.join(root, 'shared', 'ui', to), text);
      out.push(run.module ? `  <script src="${shared}/modload.js" data-src="${run.list.join(' ')}" data-joined="${shared}/${to}"></script>` : `  <script src="${shared}/${to}"></script>`);
      count += run.list.length;
    }
    run = null;
  };
  for (const line of html.split('\n')) {
    const sheet = SHEET.exec(line.replace(/\r$/, ''));
    if (sheet) { end(); css.push({ href: sheet[1], line }); continue; }
    endCss();
    const m = TAG.exec(line.replace(/\r$/, '')), module = !!(m && m[2]), src = m && (m[2] || m[1]);
    if (!m || m[3] || (!module && ALONE.test(src))) {
      if (m || line.trim()) end();
      if (from >= 0 && to < 0) to = out.length;
      out.push(line);
      continue;
    }
    const text = fs.readFileSync(path.join(base, src), 'utf8');
    if (run && (run.module !== module || run.strict !== strict(text))) end(); // 'use strict' at the top counts for all of it
    run ||= { module, strict: strict(text), list: [], lines: [], text: new Map() };
    run.list.push(src);
    run.lines.push(line);
    run.text.set(src, text);
    if (from >= 0 && to < 0) { all.push(lean(text) ?? text); if (module) modules.push(src); }
    if (/(^|\/)modules\.js$/.test(src)) { end(); from = out.length; }
  }
  end();
  if (from >= 0 && to > from && modules.length) {
    const one = `${name}-all.js`, text = ["'use strict';", ...all].join('\n;\n');
    new vm.Script(text, { filename: one });
    fs.writeFileSync(path.join(root, 'shared', 'ui', one), text);
    const rest = out.slice(from, to).join('\n').replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
    out.splice(from, to - from, `  <script src="${shared}/modload.js" data-src="${modules.join(' ')}" data-joined="${shared}/${one}" data-else="${rest}"></script>`);
  }
  fs.writeFileSync(file, out.join('\n'));
  return { count, files: n };
}

module.exports = { join };
if (require.main === module) for (const p of process.argv.slice(3)) { const r = join(path.resolve(process.argv[2]), p); console.log(`${p}: ${r.count} scripts in ${r.files} files`); }
