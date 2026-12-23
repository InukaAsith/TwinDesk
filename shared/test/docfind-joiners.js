// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const docfind = require('../docfind.js');

for (const [kind, filename] of [
  ['zero-width joiner', 'ශ්\u200Dරී.pdf'],
  ['zero-width non-joiner', 'گزارش\u200Cنهایی.pdf'],
]) {
  test(`document handoff preserves a filename containing a ${kind}`, (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'td-doc-joiner-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const file = path.join(directory, filename);
    fs.writeFileSync(file, 'fixture');
    const title = `\u200E${filename}\u200E - Viewer`;
    assert.deepEqual(docfind.titleNames(title), [filename]);
    assert.equal(docfind.nameMatch(title, [file]), file);
    assert.equal(docfind.inFolders(title, [directory]), file);
  });
}

test('ordinary filenames still discard surrounding title formatting marks', () => {
  assert.equal(docfind.clean('\u200Ereport.pdf\u200E - Viewer'), 'report.pdf - Viewer');
  assert.deepEqual(docfind.titleNames('\u200Freport.pdf\u200F - Viewer'), ['report.pdf']);
  assert.equal(docfind.clean('\u200Breport.pdf\uFEFF'), 'report.pdf');
});

test('preserving joining controls does not offer a file that is absent', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'td-doc-absent-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filename = 'report\u200Dname.pdf';
  assert.equal(docfind.nameMatch(`${filename} - Viewer`, [path.join(directory, filename)]), null);
  assert.equal(docfind.inFolders(`${filename} - Viewer`, [directory]), null);
});
