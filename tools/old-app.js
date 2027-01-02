// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The tests in core/ compare with the old app's code. Once that's gone from here, this puts it back in its place from the branch
// it's kept on, for the tests only: what this checkout has stays as it is, and git doesn't see what's put.
//   node tools/old-app.js [branch or commit]   puts it (old-app of origin, which it fetches)
// Its tests look for the windows' scripts straight in shared/: they get a copy of today's, from shared/ui/.
//   node tools/old-app.js --away               takes away what it put, except what was changed since
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), path = require('path');
process.chdir(path.join(__dirname, '..'));
const git = (...a) => cp.execFileSync('git', a, { maxBuffer: 1 << 30 }), line = (...a) => String(git(...a)).trim();
const LIST = line('rev-parse', '--git-path', 'old-app.json'), EXCLUDE = line('rev-parse', '--git-path', 'info/exclude'), MARK = '# tools/old-app.js';
const FOLDERS = ['mac', 'windows', 'linux', 'shared', 'native/shell/node'], now = (f) => f.replace(/^native\//, 'core/'); // the folder's name there
const id = (b) => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex'); // as git names it
const put = fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')) : {};
const excluded = (l) => {
  const was = fs.existsSync(EXCLUDE) ? fs.readFileSync(EXCLUDE, 'utf8').split(MARK)[0] : '';
  fs.mkdirSync(path.dirname(EXCLUDE), { recursive: true });
  fs.writeFileSync(EXCLUDE, was + (l.length ? `${MARK}\n${l.map((f) => '/' + f.replace(/[\\*?[\] ]/g, '\\$&')).join('\n')}\n` : ''));
};

if (process.argv[2] === '--away') {
  let kept = 0;
  for (const [f, h] of Object.entries(put)) {
    if (!fs.existsSync(f)) continue;
    if (id(fs.readFileSync(f)) !== h) { kept++; console.log('changed since, stays:', f); continue; }
    fs.unlinkSync(f);
    for (let d = path.dirname(f); d !== '.' && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
  }
  fs.rmSync(LIST, { force: true }), excluded([]);
  console.log(`${Object.keys(put).length - kept} files of the old app taken away`);
} else {
  let from = process.argv[2];
  if (!from) git('fetch', '-q', ...(line('rev-parse', '--is-shallow-repository') === 'true' ? ['--depth=1'] : []), 'origin', 'old-app'), from = line('rev-parse', 'FETCH_HEAD');
  const tracked = new Set(String(git('ls-files', '-z')).split('\0'));
  const want = String(git('ls-tree', '-r', '-z', from, '--', ...FOLDERS)).split('\0').filter(Boolean).map((l) => /^(\d+) (\w+) (\w+)\t([^]*)$/.exec(l)).map((m) => m && [...m.slice(0, 4), now(m[4])]).filter((m) => m && m[2] === 'blob' && m[1] !== '120000' && !tracked.has(m[4]) && !fs.existsSync(m[4]));
  const all = want.length && cp.execFileSync('git', ['cat-file', '--batch'], { input: want.map((m) => m[3]).join('\n') + '\n', maxBuffer: 1 << 30 });
  let at = 0;
  for (const [, mode, , h, f] of want) {
    const e = all.indexOf(10, at), size = +all.toString('latin1', at, e).split(' ')[2], b = all.subarray(e + 1, e + 1 + size);
    if (id(b) !== h) throw new Error(`${f}: not what git has`);
    const ours = f.replace(/^shared\/(?=[^/]+$)/, 'shared/ui/'), text = ours !== f && tracked.has(ours) ? fs.readFileSync(ours) : b;
    fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, text, { mode: mode === '100755' ? 0o755 : 0o644 });
    put[f] = id(text), at = e + size + 2;
  }
  fs.writeFileSync(LIST, JSON.stringify(put)), excluded(Object.keys(put));
  console.log(`${want.length} files of the old app put back for the tests`);
}
