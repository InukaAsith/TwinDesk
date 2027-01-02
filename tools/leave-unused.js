// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk 4's package without the scripts only Node.js ran: the engine has their work in it, and no page loads them.
//   node tools/leave-unused.js <the package's app folder> [-n]   (after join-scripts.js; -n only says which)
// One goes only when it's a module of Node's (module.exports or require), and neither a page, nor a script that stays, nor
// the engine or the window (core/) names it in its code. Anything in doubt stays. So do those the twindesk command runs
// (the plugin TwinDesk CLI, cli/offline.js): it changes the settings of a TwinDesk that isn't running with TwinDesk's own code.
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const walk = (d, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) { if (!/^(node_modules|test|out|target|dist|build)$/.test(e.name)) walk(f, out); } else out.push(f);
  }
  return out;
};
const read = (f) => fs.readFileSync(f, 'utf8');
// Every file name with .js in quotes or in an address: "…/x.js", 'x.js?a', `${p}/x.js`, src=x.js. Not those in a comment's line.
const NAME = /(?:["'`/\\=(])([\w@.-]+\.js)(?=["'`?#\\)\s>])/g;
const names = (text, into) => {
  for (const line of text.split('\n')) if (!/^\s*(\/\/|\*|\/\*|#)/.test(line)) for (const m of line.replace(/\s\/\/ .*$/, '').matchAll(NAME)) into.add(m[1]);
};

// All the scripts and styles a page names, also the ones for when a module is off: join-scripts.js has those in an attribute (data-else), as &#34;…&#34;.
const named = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c)).match(/(?<=["'=\s])[\w@./-]+\.(?:js|css)(?=["'\s>])/g) || [];
// A page may name none that isn't there: with a module off its window would stay empty.
function whole(app) {
  const gone = [];
  for (const d of ['windows', 'linux', 'mac']) for (const f of fs.existsSync(path.join(app, d)) ? walk(path.join(app, d)) : []) {
    if (!f.endsWith('.html')) continue;
    const html = read(f), base = path.join(path.dirname(f), (/<base href="([^"]+)"/.exec(html) || [])[1] || '.');
    for (const n of new Set(named(html))) if (!fs.existsSync(path.join(base, n))) gone.push(`${path.relative(app, f)}: ${n}`);
  }
  if (gone.length) throw new Error(`Pages name files that aren't in the package:\n${gone.join('\n')}`);
}

const COMMAND = ['shared/plugin-control.js', 'shared/plugin-services.js', 'shared/mesh-layout-api.js', 'shared/protocol.js', 'mac/store.js', 'mac/mesh/layout-sync.js', 'mac/pairsync.js',
  ...['windows', 'linux'].flatMap((d) => ['settings.js', 'mesh/settings.js', 'mesh/layout-sync.js', 'pairsync.js'].map((f) => `${d}/${f}`))];

function leave(app, dry) {
  const files = walk(app).filter((f) => !f.includes(`${path.sep}plugins${path.sep}`)), known = new Set();
  for (const f of files) if (f.endsWith('.html')) for (const n of named(read(f))) known.add(path.basename(n));
  const scripts = files.filter((f) => f.endsWith('.js'));
  for (const f of files) if (/\.(html|css|json)$/.test(f) && path.basename(f) !== 'package.json') names(read(f), known);
  for (const f of walk(path.join(ROOT, 'core'))) if (/\.(cpp|h|mm|js|json)$/.test(f) && !f.includes(`${path.sep}quickjs${path.sep}`) && !f.includes(`${path.sep}node${path.sep}`)) names(read(f), known);
  // Ours to judge: what's straight in the app's folders and shared/; the web's, the phone's and the languages' stay whole.
  const mine = scripts.filter((f) => /^(shared|windows|linux)[\\/]([\w.-]+[\\/])*[\w.-]+\.js$/.test(path.relative(app, f)) && !/^shared[\\/](lang|web|gi)[\\/]/.test(path.relative(app, f)));
  const code = new Map(mine.map((f) => [f, read(f)]));
  const maybe = new Set(mine.filter((f) => /\bmodule\.exports\b|\brequire\(/.test(code.get(f))));
  for (const f of scripts) if (!maybe.has(f)) names(read(f), known);
  // The app's own beginning in Node.js. ("main.js" is also what a plugin's is called, which is why the engine says it.)
  const start = new Set([...maybe].filter((f) => /^(windows|linux)[\\/](mesh[\\/])?main\.js$/.test(path.relative(app, f))));
  for (let more = true; more;) { // one that stays keeps those it names
    more = false;
    for (const f of maybe) if (!start.has(f) && known.has(path.basename(f))) { maybe.delete(f), names(code.get(f), known), more = true; }
  }
  // With all they load; of plugin-services.js only what it loads as it starts: the rest is for a running app.
  const todo = COMMAND.map((f) => path.join(app, f)), seen = new Set();
  for (const f of todo) { // grows
    if (seen.has(f) || !code.has(f)) continue;
    seen.add(f), maybe.delete(f);
    for (const line of code.get(f).split('\n')) if (/^\S/.test(line) || !f.endsWith('plugin-services.js')) for (const m of line.matchAll(/\brequire\('(\.[^']+?)(?:\.js)?'\)/g)) todo.push(path.resolve(path.dirname(f), m[1] + '.js'));
  }
  let bytes = 0;
  const gone = [...maybe].map((f) => path.relative(app, f)).sort();
  for (const f of gone) { bytes += fs.statSync(path.join(app, f)).size; if (!dry) fs.rmSync(path.join(app, f)); }
  if (!dry) whole(app);
  return { gone, bytes, left: scripts.length - gone.length };
}

module.exports = { leave, whole, COMMAND };
if (require.main === module) {
  const r = leave(path.resolve(process.argv[2]), process.argv.includes('-n'));
  if (process.argv.includes('-n')) console.log(r.gone.join('\n'));
  console.log(`${r.gone.length} scripts of Node's ${process.argv.includes('-n') ? 'to leave out' : 'left out'} (${(r.bytes / 1e6).toFixed(1)} MB), ${r.left} stay`);
}
