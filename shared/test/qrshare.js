// Tests for shared/qrshare.js: the page, downloads, the folder ZIP, files sent back, and the link's end.
// Run with: node shared/test/qrshare.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { QrShare, safeName, human } = require('../qrshare.js');

function req(url, { method = 'GET', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    r.on('error', reject);
    if (body != null) r.end(body); else r.end();
  });
}

(async () => {
  assert.strictEqual(safeName('../../etc/passwd'), '__.._etc_passwd');
  assert.strictEqual(safeName('CON.txt'), '_CON.txt');
  assert.strictEqual(safeName('a\u202eb.txt'), 'ab.txt');
  assert.strictEqual(safeName(''), 'file');
  assert.ok(Buffer.byteLength(safeName('\u{1F600}'.repeat(100) + '.png')) <= 200 && safeName('\u{1F600}'.repeat(100) + '.png').endsWith('.png'), 'capped in bytes, extension kept');
  assert.strictEqual(human(0), '0 B');
  assert.strictEqual(human(1023), '1023 B');
  assert.strictEqual(human(1024), '1.0 KB');
  assert.strictEqual(human(1047552), '1023 KB');
  assert.strictEqual(human(1048575), '1.0 MB', 'just under 1 MB rounds up a unit, not to 1024 KB');
  assert.strictEqual(human(1073741823), '1.0 GB', 'just under 1 GB rounds up a unit, not to 1024 MB');
  assert.strictEqual(human(1099511627775), '1.0 TB', 'just under 1 TB rounds up a unit, not to 1024 GB');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-qr-'));
  const save = path.join(tmp, 'save'); fs.mkdirSync(save);
  const f = path.join(tmp, 'report <1>.pdf'); fs.writeFileSync(f, 'PDFDATA');
  const dir = path.join(tmp, 'Album'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'p.jpg'), 'JPG');
  fs.writeFileSync(path.join(save, 'note.txt'), 'already here');
  let changes = 0; const got = [];
  const q = new QrShare({ saveDir: () => save, onChange: () => changes++, onReceived: (p) => got.push(p) });

  assert.strictEqual((await q.start({ files: [f], addresses: [] })).why, 'No network', 'no address: no link');
  const v = await q.start({ files: [f, '/nope/x', 'relative.txt'], folder: dir, text: 'hi <b>there</b>', upload: true, addresses: ['127.0.0.1'], from: 'Desk' });
  assert.ok(v.on && /^http:\/\/127\.0\.0\.1:\d+\/[\w-]{22}\/$/.test(v.url), v.url);
  assert.deepStrictEqual(v.items.map((i) => i.kind), ['file', 'folder'], 'missing and relative files are left out');

  const page = await req(v.url);
  assert.strictEqual(page.status, 200);
  const html = page.body.toString();
  assert.ok(html.includes('report &lt;1&gt;.pdf') && html.includes('hi &lt;b&gt;there&lt;/b&gt;'), 'names and text are escaped');
  assert.ok(page.headers['content-security-policy'] && page.headers['cache-control'] === 'no-store');

  const file = await req(v.url + 'f/0');
  assert.strictEqual(file.body.toString(), 'PDFDATA');
  assert.ok(/filename\*=UTF-8''report%20%3C1%3E\.pdf/.test(file.headers['content-disposition']));
  assert.strictEqual((await req(v.url + 'f/9')).status, 404);
  assert.strictEqual((await req(v.url + 'f/0x')).status, 404);

  const zip = await req(v.url + 'zip');
  assert.strictEqual(zip.status, 200);
  assert.strictEqual(zip.body.length, Number(zip.headers['content-length']), 'the ZIP is the size it said');
  assert.strictEqual(zip.body.readUInt32LE(0), 0x04034b50);

  // Wrong code: nothing, not even that something is there.
  const port = new URL(v.url).port;
  assert.strictEqual((await req(`http://127.0.0.1:${port}/AAAAAAAAAAAAAAAAAAAAAA/`)).status, 404);
  assert.strictEqual((await req(`http://127.0.0.1:${port}/`)).status, 404);

  // A file sent here: a free name beside one already there, never a path out of the folder.
  const up = await req(v.url + 'up?n=' + encodeURIComponent('../note.txt'), { method: 'POST', body: 'NEW', headers: { 'Content-Length': 3 } });
  assert.strictEqual(up.status, 200, up.body.toString());
  assert.strictEqual(fs.readFileSync(path.join(save, '__note.txt'), 'utf8'), 'NEW');
  const up2 = await req(v.url + 'up?n=note.txt', { method: 'POST', body: 'TWO', headers: { 'Content-Length': 3 } });
  assert.strictEqual(up2.status, 200);
  assert.strictEqual(fs.readFileSync(path.join(save, 'note 2.txt'), 'utf8'), 'TWO');
  assert.strictEqual(fs.readFileSync(path.join(save, 'note.txt'), 'utf8'), 'already here', 'never over a file');
  assert.strictEqual(got.length, 2);
  assert.ok(!fs.readdirSync(save).some((n) => n.endsWith('.twindesk-qr-part')), 'no part file left');
  assert.strictEqual((await req(v.url + 'up?n=big', { method: 'POST', body: '', headers: { 'Content-Length': String(65 * 1024 ** 3) } })).status, 413);
  assert.deepStrictEqual(q.view().received.map((r) => r.name), ['__note.txt', 'note 2.txt']);

  // A share that doesn't take files refuses them.
  const v2 = await q.start({ text: 'only text', addresses: ['127.0.0.1'] });
  assert.strictEqual((await req(v2.url + 'up?n=a', { method: 'POST', body: 'A', headers: { 'Content-Length': 1 } })).status, 403);
  q.stop();
  assert.strictEqual(q.view().on, false);
  await assert.rejects(req(v2.url), /ECONNREFUSED|socket hang up|ECONNRESET/);

  // The link ends by itself.
  let t = 1000;
  const q2 = new QrShare({ saveDir: () => save, now: () => t });
  const v3 = await q2.start({ text: 'x', addresses: ['127.0.0.1'] });
  t += 11 * 60000;
  assert.strictEqual((await req(v3.url)).status, 410);
  assert.strictEqual(q2.view().on, false);
  assert.ok(changes > 0);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('qrshare: ok');
})().catch((e) => { console.error(e); process.exit(1); });
