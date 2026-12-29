// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A package's main window reads its hundred page scripts as a few files: asking for each by itself is a fifth of a start.
//   node tools/join-scripts.js <staging folder> <page.html>…   (paths in it; run before make-apppack.js)
// Scripts that follow each other become one, in their order, in shared/ (where the ones that look for files beside them are).
// Those a module can switch off (shared/modload.js) are joined among themselves: with one of them off, each loads alone, as from source.
// The scripts themselves stay in the package. What's joined is what runs from source, without its comments (lean-js.js).
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { lean } = require('./lean-js.js');

const TAG = /^[ \t]*<script src="([^"]+)"(?: data-src="([^"]+)")?( data-if="[^"]+")?><\/script>[ \t]*$/;
const ALONE = /(^|\/)(look-early|boot|modload)\.js$/; // before the first picture, or what loads the others
const strict = (text) => /^\s*(['"])use strict\1/.test(text.replace(/^(\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/))*/, ''));

// base: the folder the page's addresses start from (its own, or its <base href>)
function join(root, page) {
  const file = path.join(root, page), html = fs.readFileSync(file, 'utf8');
  const base = path.join(path.dirname(file), (/<base href="([^"]+)"/.exec(html) || [])[1] || '.');
  const shared = path.relative(base, path.join(root, 'shared')).split(path.sep).join('/');
  const name = 'ui-page-' + page.replace(/\.html$/, '').replace(/[^a-z]+/gi, '-');
  const out = [];
  let run = null, n = 0, count = 0;
  const end = () => {
    if (!run) return;
    if (run.list.length < 2) out.push(...run.lines);
    else {
      const to = `${name}-${++n}.js`, text = run.list.map((s) => lean(run.text.get(s)) ?? run.text.get(s)).join('\n;\n');
      new vm.Script(text, { filename: to }); // the same name twice, or half a file: the build stops
      fs.writeFileSync(path.join(root, 'shared', to), text);
      out.push(run.module ? `  <script src="${shared}/modload.js" data-src="${run.list.join(' ')}" data-joined="${shared}/${to}"></script>` : `  <script src="${shared}/${to}"></script>`);
      count += run.list.length;
    }
    run = null;
  };
  for (const line of html.split('\n')) {
    const m = TAG.exec(line.replace(/\r$/, '')), module = !!(m && m[2]), src = m && (m[2] || m[1]);
    if (!m || m[3] || (!module && ALONE.test(src))) { if (m || line.trim()) end(); out.push(line); continue; }
    const text = fs.readFileSync(path.join(base, src), 'utf8');
    if (run && (run.module !== module || run.strict !== strict(text))) end(); // 'use strict' at the top counts for all of it
    run ||= { module, strict: strict(text), list: [], lines: [], text: new Map() };
    run.list.push(src);
    run.lines.push(line);
    run.text.set(src, text);
  }
  end();
  fs.writeFileSync(file, out.join('\n'));
  return { count, files: n };
}

module.exports = { join };
if (require.main === module) for (const p of process.argv.slice(3)) { const r = join(path.resolve(process.argv[2]), p); console.log(`${p}: ${r.count} scripts in ${r.files} files`); }
