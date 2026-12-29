// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// app.pack for a package's staging folder (shared/apppack.js reads it): the text of every module the main
// process may load, without its comments and in one byte a letter where it can be (lean-js.js: the process
// keeps it all in memory). The files themselves stay in the package too: windows, workers and helpers read them.
//   node tools/make-apppack.js <staging folder>
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { write } = require('../shared/apppack.js');
const { lean } = require('./lean-js.js');

const DIRS = ['linux', 'windows', 'mac', 'shared', 'web', 'node_modules'];
const SKIP = new Set(['test', 'dev', 'scripts', 'vendor', 'installer', 'dist', 'assets', 'icon', 'lang']); // lang: a start reads one or two of its 9 MB, from their files
// What only a window's page loads. (One of them required after all is read from disk.)
const PAGE = /^(ui-.*|preload.*|.*-renderer|.*-page|.*-worklet|app|modload|look-early|pick)\.js$/;

function list(root, dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) list(root, rel, out); } else if (/\.js$/.test(e.name) && !PAGE.test(e.name)) out.push(rel);
  }
  return out;
}

async function make(root) {
  const files = {};
  const parts = [];
  const hash = crypto.createHash('sha256');
  let at = 0;
  for (const rel of DIRS.filter((d) => fs.existsSync(path.join(root, d))).flatMap((d) => list(root, d)).sort()) {
    const b = fs.readFileSync(path.join(root, rel));
    if (b.length > 2 && b[0] === 0x23 && b[1] === 0x21) continue; // #!: a program, not a module
    if (/^(import|export)\s/m.test(b.toString('latin1')) && !/\brequire\(|module\.exports/.test(b.toString('latin1'))) continue; // an ES module
    if (/(^|[^.\w])import\(/m.test(b.toString('latin1'))) continue; // import() needs Node's own loader
    const s = b.toString('utf8'), text = lean(s) ?? s;
    const latin = !/[^\x00-\xff]/.test(text); // 1: one byte a letter, in the file as in memory
    const t = Buffer.from(text, latin ? 'latin1' : 'utf8');
    files[rel] = latin ? [at, t.length, 1] : [at, t.length];
    parts.push(t);
    at += t.length;
    hash.update(rel + '\0' + t.length + '\0').update(t);
  }
  await write(path.join(root, 'app.pack'), 'TDPACK1\n', { hash: hash.digest('hex').slice(0, 32), files }, parts);
  return { count: parts.length, bytes: at };
}

module.exports = { make };
if (require.main === module) make(path.resolve(process.argv[2])).then((r) => console.log(`app.pack: ${r.count} modules, ${(r.bytes / 1e6).toFixed(1)} MB`), (e) => { console.error(e); process.exit(1); });
