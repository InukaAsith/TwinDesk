// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The decisions of TwinDesk Drive's engine (shared/drive.js) as data, for the phone's own engine
// (android/.../SyncEngine.kt): every way two versions of a file can meet, made with the real engine in a
// temp folder. drive-vectors.json is what it decides; the Android unit test SyncVectorsTest does the same
// with the Kotlin engine and must decide the same. This test fails when shared/drive.js decides
// something else than the file says: then the phone has to change with it.
// Run: node shared/test/drive-vectors.js          (node shared/test/drive-vectors.js --write: make the file again)
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Drive, cleanRel, cleanEntry, cmp, ignored, conflictName } = require('../drive.js');

const FILE = path.join(__dirname, 'drive-vectors.json');
const NOW = 1800000000000;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const unstamp = (n) => n.replace(/\d{4}-\d\d-\d\d \d{4}/, 'STAMP');

const RELS = ['a.txt', 'docs/Résumé.txt'.normalize('NFD'), '../x', '/etc/x', 'a/../../b', 'a\\b', '', 'a//b', '.twindesk/x', 'x/./y', 'a\u0000b', 'x/.DS_Store', '._x', 'thumbs.DB', 'Desktop.ini',
  '~$r.docx', '.~lock.a#', 'v.mp4.PART', 'v.partial', 'v.partials', 'v.download', '.Trash-1000/x', '$RECYCLE.BIN/x', 'system volume information/x', 'a b/c d.txt', '.hidden', 'x'.repeat(1025), Array(33).fill('d').join('/'), Array(32).fill('d').join('/')];
const VECTORS = [[{ a: 2 }, { a: 1 }], [{ a: 1 }, { a: 1, b: 1 }], [{ a: 2 }, { a: 1, b: 1 }], [{}, {}], [{ a: 1 }, { a: 1 }], [{}, { a: 1 }], [{ a: 1 }, { b: 1 }]];
const H = sha('x');
const ENTRIES = [
  { p: 'a', s: 1, m: 5.9, h: H, d: false, v: { a: 1 }, by: 'a' }, { p: 'a', s: 1.5, m: 5, h: H, v: { a: 1 } }, { p: 'a', s: 3, m: -1, h: H, v: { a: 1 } }, { p: 'a', s: -1, m: 1, h: H, v: { a: 1 } },
  { p: 'a', s: 1, m: 1, h: H.toUpperCase(), v: { a: 1 } }, { p: 'a', s: 9, m: 1, h: 'junk', d: true, v: { a: 1, b: 0, c: 1.5, d: '2' }, by: 7 }, { p: 'a', s: 1, m: 1, h: H, v: {} }, { p: 'a', s: 1, m: 1, h: H }, { p: '../a', s: 1, m: 1, h: H, v: { a: 1 } },
  { p: 'a', s: 1, m: 1, h: H, d: 'true', v: { a: 1 }, by: 'z'.repeat(80) }, { p: 'a', s: 4503599627370496, m: 1, h: H, v: { a: 9007199254740991, b: 9007199254740992 } },
];
const NAMES = [['r.txt', 'Mac'], ['d/r', 'Mac'], ['d/.env', 'A/B:C\\D'], ['a.tar.gz', ''], ['x.y/z', 'n'.repeat(60)]];

// What is here (L) and what comes (R): v by how R's version relates to ours.
const MINE = { me: 2, pc: 1 };
const THEIRS = { eq: MINE, gt: { me: 2, pc: 2 }, lt: { me: 1, pc: 1 }, cc: { me: 1, pc: 2 } };
async function decide(base, L, R) {
  const dir = path.join(base, 'c' + Math.random().toString(36).slice(2));
  const folder = path.join(dir, 'Drive');
  fs.mkdirSync(folder, { recursive: true });
  const f = path.join(folder, 'f.txt');
  if (L && !L.d) { fs.writeFileSync(f, L.text); fs.utimesSync(f, new Date(L.m), new Date(L.m)); }
  const entry = (x, v, by) => ({ p: 'f.txt', s: x.d ? 0 : x.text.length, m: x.m, h: x.d ? '' : sha(x.text), d: !!x.d, v, by });
  const mine = L ? entry(L, MINE, 'me') : null;
  fs.writeFileSync(path.join(dir, 'i.json'), JSON.stringify({ v: 1, folder, entries: mine ? [mine] : [] }));
  let trashed = 0;
  const d = new Drive({ me: 'me', meName: 'Phone', folder: () => folder, indexFile: path.join(dir, 'i.json'), watch: false, now: () => NOW, platform: 'linux', trash: async (a) => { trashed++; fs.rmSync(a); } });
  const theirs = entry(R, THEIRS[R.v], R.by || 'pc');
  await d.start();
  const pulls = await d.merge([theirs], 'PC');
  clearTimeout(d.retryTimer);
  const files = fs.readdirSync(folder).filter((n) => n !== '.twindesk').map(unstamp).sort();
  const after = d.index.get('f.txt') || null;
  const out = { mine, text: L && !L.d ? L.text : null, theirs, pulls: pulls.map((p) => ({ p: p.p, h: p.h, v: p.entry.v })), deferred: pulls.deferred, files, trashed, after };
  await d.stop();
  return out;
}

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drivevec-'));
  const M = NOW - 1000000;
  const cases = [];
  for (const L of [null, { text: 'mine', m: M }, { d: true, m: M }]) {
    for (const v of L ? ['eq', 'gt', 'lt', 'cc'] : ['gt']) {
      for (const R of [{ text: 'mine', m: M + 5000 }, { text: 'theirs', m: M + 5000 }, { text: 'theirs', m: M - 5000 }, { text: 'theirs', m: M }, { text: 'theirs', m: M, by: 'aa' }, { d: true, m: M + 5000 }]) {
        cases.push(await decide(base, L, { ...R, v }));
      }
    }
  }
  const now = JSON.parse(JSON.stringify({
    now: NOW,
    rels: RELS.map((r) => [r, cleanRel(r)]),
    ignored: ['a', '.DS_Store', '._a', 'Thumbs.db', 'Icon\r', 'Icon', '.fseventsd', '.Spotlight-V100', '.Trashes', 'x.crdownload'].map((n) => [n, ignored(n)]),
    cmp: VECTORS.map(([a, b]) => [a, b, cmp(a, b)]),
    entries: ENTRIES.map((e) => [e, cleanEntry(e)]),
    names: NAMES.map(([r, w]) => [r, w, unstamp(conflictName(r, w, NOW))]),
    cases,
  }));
  fs.rmSync(base, { recursive: true, force: true });
  if (process.argv.includes('--write')) {
    fs.writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n');
    console.log(`drive-vectors: wrote ${cases.length} cases`);
    return;
  }
  assert.deepStrictEqual(now, JSON.parse(fs.readFileSync(FILE, 'utf8')), 'shared/drive.js decides otherwise than drive-vectors.json: change SyncEngine.kt too, then --write');
  console.log('drive-vectors: ok');
})().catch((e) => { console.error(e); process.exit(1); });
