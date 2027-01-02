// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which of the old app's code (mac, windows, linux, shared, core/shell/node) TwinDesk 4 doesn't use: marked in docs/unused-code.txt, nothing is moved or deleted.
//   node tools/unused.js            writes the list anew
//   node tools/unused.js --check    fails if the list is out of date
//   node tools/unused.js --opened <file>   one path a line, as seen opened by the running app: fails if one of them is marked
// Used is: what the native programs name, the pages those load and what these load in turn, what the phone apps and the installers are made from, and all of web/.
// Where it can't tell, a file is under "look first", not under "unused".
'use strict';
const cp = require('child_process'), fs = require('fs'), path = require('path').posix;
process.chdir(path.join(__dirname, '..'));
const OUT = 'docs/unused-code.txt', all = cp.execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter((f) => f && fs.existsSync(f)), here = new Set(all);
const read = (f) => fs.readFileSync(f, 'utf8'), OLD = /^(mac|windows|linux|shared|core\/shell\/node)\//, TEST = /\/(test|dev)\//;
const old = all.filter((f) => OLD.test(f) && /\.(js|html|css)$/.test(f)), app = old.filter((f) => !TEST.test(f)), tests = old.filter((f) => TEST.test(f));
const names = new Map();
for (const f of app) names.set(path.basename(f), [...(names.get(path.basename(f)) || []), f]);
const strip = (t) => t.replace(/^\s*(\/\/|#(?!include|!)|\*).*$/gm, '').replace(/\s\/\/\s.*$/gm, '');

const used = new Map(), q = [];
const use = (f, why) => { f = path.normalize(f); if (here.has(f) && OLD.test(f) && /\.(js|html|css)$/.test(f) && !TEST.test(f) && !used.has(f)) used.set(f, why), q.push(f); };
const node = (t) => /\brequire\(/.test(t) && /\bmodule\.exports\b|require\(['"](electron|fs|net|child_process|path|http|https|tls|os|dgram)['"]\)/.test(t);
const asked = new Map(); // what a page's script would require in Node: no page does, but look
function follow(tools) {
  while (q.length) {
    const f = q.pop(), t = read(f), dir = path.dirname(f);
    if (f.endsWith('.html')) {
      const base = (/<base href="([^"]+)"/.exec(t) || [, ''])[1]; // a page of several devices: everything from the folder above
      for (const m of t.matchAll(/(?:data-src|src|href)="([^"?#:]+)"/g)) use(path.join(dir, base, m[1]), f);
    } else if (f.endsWith('.css')) for (const m of t.matchAll(/(?:@import\s+(?:url\()?|url\()["']?([^"')]+)/g)) use(path.join(dir, m[1]), f);
    else {
      for (const m of strip(t).matchAll(/["'`]([\w./-]+\.(?:js|html|css))["'`]/g)) for (const d of [dir, path.join(dir, '..')]) use(path.join(d, m[1]), f);
      for (const m of strip(t).matchAll(/\brequire\(["'](\.[^"']+)["']\)/g)) for (const e of ['', '.js', '/index.js']) { const x = path.join(dir, m[1]) + e; if (tools) use(x, f); else if (here.has(x)) asked.set(x, f); }
    }
  }
}
// The native programs: a file's name in them, a folder's too (mesh/…).
for (const f of all.filter((x) => x.startsWith('core/') && !/\/test\//.test(x) && !x.startsWith('core/shell/node/') && /\.(cpp|h|mm|rs|js|html)$/.test(x)))
  for (const m of strip(read(f)).matchAll(/["'/]([\w.-]+\.(?:js|html|css))\b/g)) if (m[1] !== 'main.js') for (const x of names.get(m[1]) || []) if (!x.startsWith('core/shell/node/')) use(x, f); // main.js there: a plugin's
follow();
const pages = used.size;
// What the phone apps, the plugins' kit, TwinDesk Web and the installers are made from; then what only the old app's packages are (Electron's main.js, its pack, NixOS).
const ONLY_OLD = /^(nix\/|tools\/make-apppack\.js$|tools\/twindesk-mcp\/test\.js$)/, MAIN = /^(mac|windows|linux)\/main\.js$/;
const makers = all.filter((x) => /^(android|android-tv|ios|web|relay|plugins|tools|nix|packaging|(windows|linux)\/installer)\//.test(x) && x !== 'tools/unused.js' && /\.(js|sh|kts|yml|nix|json|html|py)$/.test(x) && fs.statSync(x).size < 2e6);
function made(l, what) {
  for (const f of l) {
    const t = strip(read(f)), to = (x) => { if (what === 'old' || !MAIN.test(x)) use(x, f); };
    for (const m of t.matchAll(/(?:\.\.\/)*((?:shared|mac|windows|linux)\/[\w./-]+\.(?:js|html|css))/g)) to(m[1]);
    for (const m of t.matchAll(/["'](shared|mac|windows|linux)["'], *["']([\w./-]+\.(?:js|html|css))["']/g)) to(`${m[1]}/${m[2]}`);
  }
  follow(true);
}
for (const f of makers) if (/^(windows|linux)\/installer\//.test(f)) used.set(f, 'an installer'); // itself; what it needs is found by name below
made(makers.filter((f) => !ONLY_OLD.test(f)), 'new');
for (const f of makers) if (/^(windows|linux)\/installer\/.*\.js$/.test(f)) for (const m of strip(read(f)).matchAll(/\brequire\(["'](\.[^"']+)["']\)/g)) for (const e of ['', '.js']) { const x = path.join(path.dirname(f), m[1]) + e; if (!ONLY_OLD.test(x)) use(x, f); }
follow(true);
const COMMAND = require('./leave-unused').COMMAND, load = [...COMMAND]; // what the twindesk command (the plugin TwinDesk CLI) loads when TwinDesk isn't running: all of it has to be here
for (const f of load) { // grows
  if (!here.has(f)) { console.error(`FAIL the twindesk command loads ${f}, and it isn't here`); process.exit(1); }
  for (const l of read(f).split('\n')) if (/^\S/.test(l)) for (const m of l.matchAll(/\brequire\('(\.[^']+?)(?:\.js)?'\)/g)) { const x = path.join(path.dirname(f), m[1]) + '.js'; if (!load.includes(x)) load.push(x); }
}
for (const f of load) use(f, 'the twindesk command');
follow(true);
const inUse = used.size;
made(makers, 'old');
for (const f of app) if (f.startsWith('core/shell/node/')) use(f, 'core/shell/*/main'); // the window without an engine, in a checkout
const builds = [...used.keys()].slice(inUse);

const why = (f) => { // not reached: can we be sure?
  const t = read(f);
  if (asked.has(f)) return 'a page’s script names it';
  if (f.endsWith('.js') && node(t)) return '';
  if (f.endsWith('.js') && /\brequire\(|\bmodule\.exports\b/.test(t) && !/\bwindow\.|\bself\.|\bglobalThis\.|typeof window|\bdocument\./.test(t)) return '';
  return 'a page’s';
};
const unused = [], look = [];
for (const f of app) if (!used.has(f)) (why(f) ? look : unused).push(f);
// A page's part that only what's unused loads is unused with it.
for (let again = true; again;) {
  again = false;
  for (const f of [...look]) {
    const by = app.filter((x) => x !== f && !f.startsWith(x) && new RegExp(`["'\`/]${path.basename(f).replace(/\./g, '\\.')}["'\`]`).test(strip(read(x))));
    if (by.length && by.every((x) => unused.includes(x) || builds.includes(x))) look.splice(look.indexOf(f), 1), unused.push(f), again = true;
  }
}
// The old app's own tests: of something unused, they go with it.
const gone = new Set([...unused, ...builds]), goes = [];
for (const f of tests.filter((x) => x.endsWith('.js'))) {
  const t = read(f), l = [...t.matchAll(/["'`]((?:\.\.?\/)+[\w./-]+)["'`]/g)].flatMap((m) => ['', '.js'].map((e) => path.join(path.dirname(f), m[1]) + e));
  if (l.some((x) => gone.has(x))) goes.push(f);
}
const lines = (l) => l.reduce((n, f) => n + read(f).split('\n').length - 1, 0), part = (title, l) => `# ${title}: ${l.length} files, ${lines(l)} lines\n${l.sort().join('\n')}\n`;
const out = `# Written by tools/unused.js. The old app's code that TwinDesk 4 doesn't use; it stays where it is until the old app has its own branch.
# The tests in core/ still compare with much of it: point them at that branch before anything here goes.
# In use: ${inUse} files (${pages} by the native programs and their pages, the rest by the phone apps and the installers).\n
${part('Unused', unused)}\n${part('Unused by TwinDesk 4, but the old app’s own packages name it (the installers’ Electron part, NixOS), or the window’s start without an engine does: change those first', builds)}\n${part('Tests of unused code', goes)}\n${part('Look first: no use found, but it is a page’s', look)}`;
const arg = process.argv[2];
if (arg === '--opened') {
  const bad = fs.readFileSync(process.argv[3], 'utf8').split('\n').filter((f) => gone.has(f));
  const seen = fs.readFileSync(process.argv[3], 'utf8').split('\n').filter((f) => look.includes(f));
  if (seen.length) console.log('in use after all, from "look first":\n' + seen.join('\n'));
  if (bad.length) console.log('FAIL marked, and opened:\n' + bad.join('\n')), process.exit(1);
  console.log('ok   nothing marked was opened');
} else if (arg === '--check') {
  if (fs.readFileSync(OUT, 'utf8') !== out) console.log(`FAIL ${OUT} is out of date: node tools/unused.js`), process.exit(1);
  console.log('ok   ' + OUT);
} else {
  fs.writeFileSync(OUT, out);
  console.log(out.split('\n').filter((l) => l.startsWith('# ')).slice(2).join('\n'));
}
