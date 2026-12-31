// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share by QR code against today's (shared/qrshare.js, zipstream.js): the same things asked of both over HTTP.
//   node test/qrshare.js out/qrshare-test [seed]
'use strict';
const assert = require('assert'), fs = require('fs'), http = require('http'), net = require('net'), os = require('os'), path = require('path');
const { spawn, execFileSync } = require('child_process');
const { QrShare, safeName, human } = require('../../../shared/qrshare.js');
const seed = Number(process.argv[3] || Date.now() % 1e6);
let r = seed; const rnd = (n) => { r = (r * 1103515245 + 12345) % 2147483648; return Math.floor(r / 2147483648 * n); };
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'td-qr-')));
const at = (...p) => path.join(root, ...p);
const until = async (what, fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error('never: ' + what); await new Promise((d) => setTimeout(d, 10)); } };

(async () => {
  for (const d of ['share/sub/deep', 'share/leer', 'js', 'cpp']) fs.mkdirSync(at(d), { recursive: true });
  const file = (n, size) => { const b = Buffer.alloc(size); for (let k = 0; k < size; k++) b[k] = rnd(256); fs.writeFileSync(at('share', n), b); fs.utimesSync(at('share', n), 1.7e9 + rnd(1e6), 1.7e9 + rnd(1e6) + 0.37); return at('share', n); };
  const files = [file('a.txt', 10), file(process.platform === 'win32' ? 'Größe & b \'x\'.jpg' : 'Größe & <b> \'x\'.jpg', 70000), file('leer.bin', 0), file('sub/z😀.dat', 3000000 + rnd(1000)), file('sub/ｚ.dat', 5), file('sub/deep/n', 1048576)];
  try { fs.symlinkSync(at('share', 'a.txt'), at('share', 'link')); } catch { /* Windows: not everyone may */ }
  for (let k = 0; k < 40; k++) file('sub/f' + rnd(1000), rnd(300));

  const p = spawn(path.resolve(process.argv[2]), [at('cpp')], { stdio: ['pipe', 'pipe', 'inherit'] });
  const got = { js: [], cpp: [] }, views = [];
  let rest = ''; p.stdout.setEncoding('utf8');
  p.stdout.on('data', (b) => { rest += b; const l = rest.split('\n'); rest = l.pop(); for (const x of l) { const m = JSON.parse(x); if (m.view) views.shift()(m.view); else got.cpp.push(m.change ? 'change' : 'in ' + path.basename(m.received)); } });
  const cpp = (op, o = {}) => new Promise((done) => { views.push(done); p.stdin.write(JSON.stringify({ op, ...o }) + '\n'); });
  const js = new QrShare({ saveDir: () => at('js'), onChange: () => got.js.push('change'), onReceived: (f) => got.js.push('in ' + path.basename(f)) });

  // Names and sizes.
  const names = ['', '..', ' .a. ', 'con', 'CON.txt', 'com1', 'com12.x', 'LPT9.a.b', 'a/b\\c:d*e?f"g<h>i|j', 'x\u202egnp.exe', '\u00a0\u3000x\u2009', 'e\u0301.txt', '😀'.repeat(300) + '.jpeg', 'x'.repeat(300), '\ufeff', 'a.' + 'b'.repeat(40), 'aux.', '\x07'];
  const bits = ['.', ' ', 'con', 'é', 'e\u0301', '\u200d', '😀', '/', '\u2028', 'nul', 'a', '1', '\t', '\\', '\u3000'];
  for (let k = 0; k < 3000; k++) names.push(Array.from({ length: rnd(8) }, () => bits[rnd(bits.length)]).join(''));
  assert.deepStrictEqual(await cpp('names', { list: names }), names.map((n) => safeName(n)));
  const sizes = [0, 1, 1023, 1024, 1048575, 1048576, 1280, 10239, 10240, 2 ** 40, 2 ** 50]; for (let k = 0; k < 3000; k++) sizes.push(rnd(2 ** 31) * (k % 3 ? 1 : 977) >>> 0);
  assert.deepStrictEqual(await cpp('human', { list: sizes }), sizes.map((n) => human(n)));

  const plain = (v) => { const s = JSON.stringify(v, (k, x) => (k === 'until' || k === 'at' ? 1 : x)); return JSON.parse(s.replace(/http:\/\/([\d.]+):\d+\/[\w-]{22}\//g, '$1')); };
  const same = async (what) => { await until(what + ' ' + JSON.stringify(got), () => JSON.stringify(got.js) === JSON.stringify(got.cpp)); assert.deepStrictEqual(plain(await cpp('view')), plain(js.view())); };
  let urls = {};
  const start = async (o) => { const a = await js.start(o), b = await cpp('start', o); assert.deepStrictEqual(plain(b), plain(a)); urls = { js: a.url, cpp: b.url }; await same('start'); };
  const ask = (url, method, rel, { body = null, headers = {} } = {}) => new Promise((done, bad) => {
    const u = new URL(url), q = http.request({ host: '127.0.0.1', port: u.port, method, path: rel.startsWith('/') ? rel : u.pathname + rel, headers, agent: false }, (s) => {
      const l = []; s.on('data', (b) => l.push(b)); s.on('error', () => done({ cut: true })); s.on('aborted', () => done({ cut: true }));
      s.on('end', () => done({ status: s.statusCode, body: Buffer.concat(l), headers: Object.fromEntries(['cache-control', 'x-content-type-options', 'referrer-policy', 'x-frame-options', 'content-type', 'content-disposition', 'content-security-policy'].map((h) => [h, s.headers[h]])), length: s.headers['content-length'] }));
    });
    q.on('error', bad); q.end(body);
  });
  const both = async (what, method, rel, o) => {
    const [a, b] = await Promise.all([ask(urls.js, method, rel, o), ask(urls.cpp, method, rel, o)]);
    const t = (x) => (x.cut ? x : { ...x, length: undefined, body: /html/.test(x.headers['content-type']) ? x.body.toString().replace(/Date\.now\(\)\+\d+/, '') : x.body.length > 2000 ? require('crypto').createHash('sha1').update(x.body).digest('hex') : x.body.toString('latin1') });
    assert.deepStrictEqual(t(b), t(a), what); if (a.length && b.status === 200) assert.strictEqual(b.length, a.length, what);
    await same(what); return b;
  };

  await start({}); await start({ files: ['relative', at('gone')] }); await start({ folder: at('gone') }); await start({ files: [files[0]], addresses: ['::1', 'x'] });
  const addresses = ['192.168.1.4', '10.0.0.1', '1.1.1.1', '2.2.2.2', '3.3.3.3'];
  await start({ files: [...files, at('share'), at('share', 'link')], folder: at('share'), text: 'Hé <b>&"\' 😀\n@from@ @body@', upload: true, addresses, from: 'My "PC" <x> @left@' });
  await both('the page', 'GET', '');
  for (let k = 0; k < files.length; k++) await both('file ' + k, 'GET', 'f/' + k);
  for (const x of ['f/99', 'f/x', 'f/', 'f/-1', 'zip2', '/nothing/', '/', 'f']) await both(x, 'GET', x);
  await both('POST to the page', 'POST', '', { body: 'x' });
  const z = await both('the folder', 'GET', 'zip');
  fs.writeFileSync(at('z.zip'), z.body);
  if (process.platform === 'linux') execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(len(z.namelist()), "files in the ZIP")', at('z.zip')], { stdio: 'inherit' });

  // Files sent here.
  for (const n of ['a.txt', 'a.txt', '../../x', 'con', 'Grö%C3%9Fe 1+1.bin', '%zz', '', '😀'.repeat(200) + '.png']) {
    const body = Buffer.alloc(rnd(300000), rnd(256));
    await both('up ' + n, 'POST', 'up?n=' + (n.includes('%') ? encodeURI(n).replace(/%25/g, '%') : encodeURIComponent(n)), { body, headers: { 'Content-Length': body.length } });
  }
  await both('nothing in it', 'POST', 'up?n=empty', { body: '', headers: { 'Content-Length': 0 } });
  await both('no size', 'POST', 'up?n=x', { body: 'abc', headers: { 'Transfer-Encoding': 'chunked' } });
  const list = (d) => fs.readdirSync(at(d)).sort().map((f) => [f, fs.readFileSync(at(d, f)).toString('base64').slice(0, 50), fs.statSync(at(d, f)).size]);
  assert.deepStrictEqual(list('cpp'), list('js'));
  // Cut short, and too many at once.
  for (const w of ['js', 'cpp']) {
    const u = new URL(urls[w]), l = [];
    for (let k = 0; k < 4; k++) { const s = net.connect(Number(u.port), '127.0.0.1'); s.on('error', () => {}); s.write(`POST ${u.pathname}up?n=half${k} HTTP/1.1\r\nHost: x\r\nContent-Length: 5000\r\n\r\nabc`); l.push(s); }
    await until('four halves', () => fs.readdirSync(at(w)).filter((f) => f.endsWith('.twindesk-qr-part')).length === 4);
    const no = await ask(urls[w], 'POST', 'up?n=fifth', { body: 'abc', headers: { 'Content-Length': 3 } });
    assert.strictEqual(no.status + no.body.toString(), '429Wait for the other files to finish.');
    for (const s of l) s.destroy();
    await until('their parts go', () => !fs.readdirSync(at(w)).some((f) => f.endsWith('-part')));
    assert.strictEqual((await ask(urls[w], 'POST', 'up?n=after', { body: 'abc', headers: { 'Content-Length': 3 } })).status, 200);
  }
  await same('after them');
  fs.rmSync(at('js'), { recursive: true }); fs.rmSync(at('cpp'), { recursive: true });
  { const no = await ask(urls.cpp, 'POST', 'up?n=x', { body: 'abc', headers: { 'Content-Length': 3 } }); assert.strictEqual(no.status + no.body.toString(), '500Couldn’t save it.'); } // today's writes to an answer it has ended, and throws
  fs.rmSync(files[0]);
  await both('a file that’s gone', 'GET', 'f/0');
  // Someone who stops in the middle, and Stop itself while one goes.
  { const u = new URL(urls.cpp), s = net.connect(Number(u.port), '127.0.0.1'); s.on('error', () => {}); s.write(`GET ${u.pathname}zip HTTP/1.1\r\nHost: x\r\n\r\n`); await new Promise((d) => s.once('data', d)); s.pause();
    const t = net.connect(Number(u.port), '127.0.0.1'); t.on('error', () => {}); t.write(`GET ${u.pathname}zip HTTP/1.1\r\nHost: x\r\n\r\n`); await new Promise((d) => t.once('data', d)); t.destroy(); await cpp('view');
    const end = new Promise((d) => s.once('close', d)); s.resume(); await cpp('stop'); js.stop(); await end;
    await assert.rejects(ask(urls.cpp, 'GET', '')); await cpp('view'); got.js = []; got.cpp = []; }
  await start({ text: 'only this', addresses }); await both('a text', 'GET', ''); await both('no uploads', 'POST', 'up?n=x', { body: 'abc', headers: { 'Content-Length': 3 } }); await both('no folder', 'GET', 'zip');
  js.stop(true); p.stdin.end();
  const code = await new Promise((d) => p.on('close', d));
  assert.strictEqual(code, 0);
  console.log(`Share by QR code: the same as today's, seed ${seed}`);
})().then(() => { fs.rmSync(root, { recursive: true, force: true }); process.exit(0); }, (e) => { console.error(`FAIL qrshare, seed ${seed}:`, e.message.slice(0, 3000)); fs.rmSync(root, { recursive: true, force: true }); process.exit(1); });
