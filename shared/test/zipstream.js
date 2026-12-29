// Tests for shared/zipstream.js: a folder streamed as a ZIP that unzip tools read back whole.
// Run with: node shared/test/zipstream.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { zipFolder, listFolder, zipSize, crc32 } = require('../zipstream.js');

(async () => {
  assert.strictEqual(crc32(Buffer.from('123456789')), 0xcbf43926, 'CRC-32 check value');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-zip-'));
  const dir = path.join(tmp, 'Holiday photos');
  fs.mkdirSync(path.join(dir, 'sub', 'empty'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
  fs.writeFileSync(path.join(dir, 'café ü.txt'), 'unicode name');
  fs.writeFileSync(path.join(dir, 'sub', 'big.bin'), Buffer.alloc(3 * 1024 * 1024 + 7, 0x5a));
  fs.writeFileSync(path.join(dir, 'zero'), '');
  try { fs.symlinkSync('/etc/passwd', path.join(dir, 'link')); } catch (_) { /* no symlinks here */ }

  const list = await listFolder(dir);
  assert.ok(!list.some((e) => e.rel === 'link'), 'a link is never listed');
  const chunks = [];
  for await (const c of zipFolder(dir)) chunks.push(c);
  const zip = Buffer.concat(chunks);
  assert.strictEqual(zip.length, zipSize(list, 'Holiday photos'), 'zipSize matches what is written');
  const out = path.join(tmp, 'out.zip');
  fs.writeFileSync(out, zip);

  // Python's zipfile checks every CRC; unzip -t too where it's there.
  const py = `import zipfile,sys
z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); assert bad is None, bad
names=sorted(z.namelist()); print('\\n'.join(names))
assert z.read('Holiday photos/a.txt')==b'hello'
assert z.read('Holiday photos/café ü.txt')==b'unicode name'
assert len(z.read('Holiday photos/sub/big.bin'))==3*1024*1024+7
assert 'Holiday photos/sub/empty/' in names
assert not any(n.endswith('/link') for n in names)`;
  const names = execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', py, out]).toString();
  assert.ok(names.includes('Holiday photos/zero'));
  try { execFileSync('unzip', ['-tq', out], { stdio: 'pipe' }); } catch (e) { if (e.code !== 'ENOENT') throw new Error('unzip -t: ' + e.stdout); }

  // A file that grows while it's read ends the stream with an error.
  const stale = list.map((e) => (e.rel === 'a.txt' ? { ...e, size: 2 } : e));
  await assert.rejects(async () => { for await (const _ of zipFolder(dir, { entries: stale })) { /* drain */ } }, /changed while it was shared/);

  // A ZIP64 archive is sized right without writing 4 GB: entries only, no file reads.
  const huge = [{ rel: 'x.bin', size: 5 * 1024 ** 3, dir: false }, { rel: 'y.txt', size: 1, dir: false }];
  assert.strictEqual(zipSize(huge, ''), (30 + 5 + 20 + 5 * 1024 ** 3 + 24) + (30 + 5 + 1 + 16) + (46 + 5 + 20) + (46 + 5 + 12) + 76 + 22);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('zipstream: ok');
})().catch((e) => { console.error(e); process.exit(1); });
