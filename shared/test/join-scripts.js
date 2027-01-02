// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The packages' joined page scripts (tools/join-scripts.js, shared/ui/modload.js): every script still runs, once and in its order, also
// with a module off. Run: node shared/test/join-scripts.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { join } = require('../../tools/join-scripts.js');
const { lean } = require('../../tools/lean-js.js'); // a joined script has no comments
const { SCRIPTS } = require('../modules.js');

const ROOT = path.join(__dirname, '..', '..');
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'join-'));
const modload = fs.readFileSync(path.join(ROOT, 'shared', 'ui/modload.js'), 'utf8');

// What a page runs with these modules off: [the scripts' texts in order], what modload.js said was left out.
function runs(root, page, off, plug) {
  const file = path.join(root, page), html = fs.readFileSync(file, 'utf8');
  const base = path.join(path.dirname(file), (/<base href="([^"]+)"/.exec(html) || [])[1] || '.');
  const out = [], TdModules = { off, SCRIPTS, skipped: [], scriptOn: require('../modules.js').scriptOn };
  const read = (page) => { for (const [, attrs] of page.matchAll(/<script ([^>]*)>/g)) {
    const at = (n) => (new RegExp(`(?:^| )${n}="([^"]*)"`).exec(attrs) || [])[1];
    if (!at('data-src')) { out.push(at('src')); continue; }
    const other = at('data-else') && at('data-else').replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c));
    const document = { currentScript: { dataset: { src: at('data-src'), if: at('data-if'), joined: at('data-joined'), else: other } }, write: (h) => { if (h === other) return read(h); for (const m of h.matchAll(/src="([^"]+)"/g)) out.push(m[1]); } };
    const c = { document, TdModules, URLSearchParams, location: { search: plug ? '?plug=1' : '' } };
    c.window = c;
    vm.runInNewContext(modload, c);
  } };
  read(html);
  return { text: out.map((s) => lean(fs.readFileSync(path.join(base, s), 'utf8')).replace(/^'use strict';\n;\n/, '')).join('\n;\n'), files: out.length, skipped: TdModules.skipped };
}

try {
  for (const d of ['linux', 'windows', 'mac', 'shared']) fs.cpSync(path.join(ROOT, d), path.join(stage, d), { recursive: true, filter: (f) => !/[\\/](node_modules|dist|test|lang|assets|vendor|icon|gi)([\\/]|$)/.test(path.relative(ROOT, f)) || /[\\/]lang([\\/](en|pick)\.js)?$/.test(f) });
  for (const page of ['linux/app.html', 'linux/mesh/app.html', 'windows/app.html', 'windows/mesh/app.html', 'mac/control.html', 'mac/mesh/control.html']) {
    const r = join(stage, page);
    for (const [off, plug] of [[[], false], [['terminal'], true], [['clipboard', 'deck', 'cursor'], false]]) {
      const a = runs(ROOT, page, off, plug), b = runs(stage, page, off, plug);
      assert(a.text === b.text, `${page}, off: ${off}: not the same scripts in the same order`);
      assert.deepEqual(b.skipped, a.skipped);
      if (!off.length) assert(b.files < a.files / 2, `${page}: ${b.files} files of ${a.files}`);
    }
    assert(r.count > 80, page);
    // It finds the language's file by its own address: joined, it would load the joined file again, without end.
    assert(/<script src="[^"]*shared\/lang\/pick\.js"><\/script>/.test(fs.readFileSync(path.join(stage, page), 'utf8')) || !/lang\/pick\.js/.test(fs.readFileSync(path.join(ROOT, page), 'utf8')), `${page}: lang/pick.js must stay by itself`);
  }
  console.log('join-scripts: ok');
} finally { fs.rmSync(stage, { recursive: true, force: true }); }
