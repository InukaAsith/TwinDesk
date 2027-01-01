// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// rzlive.cpp against shared/rzlive.js: the same WebDAV requests to both, each over a folder that's the same; then each one mounts what the
// other shares. node rzlive.js <program> [requests] [seed]
'use strict';
const assert = require('node:assert/strict'), cp = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), https = require('node:https'), readline = require('node:readline');
const [, , exe, count = 600, seed = 1] = process.argv;
const { r, pick, chance } = require('./fakenet.js').random(seed);
const { LiveShare, volumeOf } = require('../../../shared/rzlive.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rzlive-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k'), '-out', path.join(dir, 'c'), '-days', '9', '-subj', '/CN=x'], { stdio: 'ignore' });
const tls = { key: fs.readFileSync(path.join(dir, 'k'), 'utf8'), cert: fs.readFileSync(path.join(dir, 'c'), 'utf8') };
const log = console.log; console.log = () => {};
const child = cp.spawn(exe, [JSON.stringify(tls)], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const heard = async () => { const x = await lines.next(); assert(!x.done, 'the program ended'); return JSON.parse(x.value); };
const cpp = (m) => { child.stdin.write(JSON.stringify(m) + '\n'); return heard(); };

function ask(base, method, url, headers = {}, body = null) {
  return new Promise((ok, no) => {
    const o = new URL(base), q = (o.protocol === 'https:' ? https : http).request({ host: o.hostname, port: o.port, method, path: url, headers, rejectUnauthorized: false }, (res) => {
      const l = [];
      res.on('data', (d) => l.push(d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(l) })); res.on('error', no);
    });
    q.on('error', no); q.end(body);
  });
}
const files = (d) => Object.fromEntries(fs.readdirSync(d).sort().map((f) => [f, fs.readFileSync(path.join(d, f)).toString('latin1')]));
const sides = [];
(async () => {
  for (const n of ['A report.docx', '.hidden', 'a/b:c*?.txt', 'x'.repeat(90) + '.pdf', ' .txt', 'Ω#%.md', 'noext']) assert.equal((await cpp({ volume: '/d/' + n })).volume, volumeOf('/d/' + n), n);
  for (const n of ['js', 'cpp']) {
    const d = path.join(dir, n); fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'My docüment.txt'), 'hello world, this is the document');
    fs.writeFileSync(path.join(d, 'secret.txt'), 'not shared');
    fs.utimesSync(path.join(d, 'My docüment.txt'), 1e9 + 0.25, 1e9 + 0.25);
  }
  const fake = { n: 0, mount: async (url) => { fake.url = url; return '/mnt/' + ++fake.n; }, unmount: async () => {}, unmountSync() {} };
  const js = new LiveShare({ tls: () => tls, mounter: fake });
  const doc = (n) => path.join(dir, n, 'My docüment.txt');
  const a = await js.share(doc('js')), { info: b } = await cpp({ share: doc('cpp') });
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  assert.deepEqual([a.volume, a.file, a.cert, a.hosts], [b.volume, b.file, b.cert, b.hosts]);
  sides.push(['js', `https://127.0.0.1:${a.port}`, a.token], ['cpp', `https://127.0.0.1:${b.port}`, b.token]);
  const NAMES = ['My docüment.txt', 'secret.txt', '~$ docüment.txt', 'tmp1.txt', 'tmp2.bin', '.DS_Store', '._My', 'Thumbs.db', '.Trash-1000', 'autorun.inf', "it's & <b>.txt", '', '..'];
  const plain = (res, token) => {
    const s = res.body.toString('utf8').replaceAll(token, 'TOKEN').replace(/&apos;/g, "'").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'UUID')
      .replace(/<D:getlastmodified>[^<]*<\/D:getlastmodified><D:creationdate>[^<]*<\/D:creationdate><D:getetag>("[0-9a-f]+-)[0-9a-f]+/g, (x, k) => (x.includes('2001') ? x : k));
    const h = Object.fromEntries(['content-type', 'content-range', 'accept-ranges', 'dav', 'allow', 'ms-author-via', 'last-modified'].map((k) => [k, res.headers[k]]).filter(([k, v]) => v && !(k === 'last-modified' && !/2001/.test(v)) && !(k === 'content-type' && !s)));
    return { status: res.status, length: res.headers['content-length'] && String(s.length), h, s };
  };
  for (let k = 0; k < +count; k++) {
    const method = pick(['PROPFIND', 'PROPFIND', 'GET', 'GET', 'HEAD', 'PUT', 'PUT', 'PUT', 'MOVE', 'MOVE', 'COPY', 'DELETE', 'LOCK', 'UNLOCK', 'OPTIONS', 'PROPPATCH', 'MKCOL', 'POST']);
    const name = pick(NAMES), to = pick(NAMES.filter((x) => x !== name)), where = r();
    const url = (token, n) => (where < 0.03 ? '/' : where < 0.06 ? `/${token}` : where < 0.09 ? '/' + 'a'.repeat(32) + '/x' : where < 0.11 ? `/${token}/other/x` : where < 0.13 ? `/${token}/%zz` : `/${token}/${encodeURIComponent(a.volume)}/${encodeURIComponent(n)}`);
    // onto itself: today's loses one that's kept in memory
    const size = pick([0, 3, 40, 300000]), body = method === 'PUT' ? Buffer.alloc(size, 97 + k % 26) : null, h = {};
    if (method === 'PROPFIND' && chance(0.5)) h.depth = pick(['0', '1']);
    if (method === 'GET' && chance(0.5)) h.range = pick(['bytes=0-4', 'bytes=5-', 'bytes=-6', 'bytes=900000-', 'bytes=3-2', 'x', 'bytes=0-999999']);
    if (chance(0.3)) h.overwrite = pick(['F', 'T']);
    const got = [];
    for (const [, base, token] of sides) got.push(plain(await ask(base, method, url(token, name), { ...h, ...(/MOVE|COPY/.test(method) && !(k % 19 === 0) ? { destination: (k % 2 ? base : '') + url(token, to) } : {}) }, body), token));
    assert.deepEqual(got[1], got[0], `${k} ${method} ${name} → ${to} ${JSON.stringify(h)}`);
    assert.deepEqual(files(path.join(dir, 'cpp')), files(path.join(dir, 'js')), `${k} the folder after ${method} ${name} → ${to}`);
  }
  assert.equal(files(path.join(dir, 'cpp'))['secret.txt'], 'not shared');
  // Each mounts the other's.
  for (const n of ['js', 'cpp']) fs.writeFileSync(doc(n), 'the shared document of ' + n);
  const local = ['127.0.0.1'], bad = ['127.0.0.9', '127.0.0.1'];
  const mine = await cpp({ mount: { ...(await js.share(doc('js'))), hosts: bad } });
  assert.equal(mine.why, ''); assert.equal(mine.path, '/mnt/1/My docüment.txt');
  const p1 = await js.mount({ ...(await cpp({ share: doc('cpp') })).info, hosts: local });
  assert.equal(p1, '/mnt/1/My docüment.txt');
  for (const [url, n] of [[mine.url, 'js'], [fake.url, 'cpp']]) {
    const u = new URL(url), at = u.pathname + '/' + encodeURIComponent('My docüment.txt');
    assert.equal((await ask(url, 'GET', at)).body.toString(), 'the shared document of ' + n);
    const big = Buffer.alloc(5e6, n);
    assert.equal((await ask(url, 'PUT', at + '.new', {}, big)).status, 201);
    assert.equal((await ask(url, 'MOVE', at + '.new', { destination: url + '/' + encodeURIComponent('My docüment.txt') })).status, 204);
    assert(fs.readFileSync(doc(n)).equals(big));
    assert((await ask(url, 'GET', at)).body.equals(big));
  }
  // Another certificate than the one that came through the session, nobody there, nonsense.
  const other = { ...b, hosts: local, cert: b.cert.slice(0, 200) + (b.cert[200] === 'A' ? 'B' : 'A') + b.cert.slice(201) };
  assert.match((await cpp({ mount: other })).why, /could not be reached/);
  assert.match((await cpp({ mount: { ...b, port: 1, hosts: local } })).why, /could not be reached/);
  assert.match((await cpp({ mount: { ...b, hosts: [] } })).why, /could not be reached/);
  for (const m of [{ token: 'x' }, { port: 0 }, { file: '../x' }, { volume: 'a/b' }, { cert: '' }, { hosts: 4 }]) assert.match((await cpp({ mount: { ...b, ...m } })).why, /could not be opened/);
  // At most three, the oldest goes; the end of the session takes them all, and what's shared.
  const now = { ...(await cpp({ share: doc('cpp') })).info, hosts: local };
  assert.equal((await cpp({ mount: now })).path, '/mnt/2/My docüment.txt'); assert.equal((await cpp({ mount: now })).path, '/mnt/3/My docüment.txt');
  assert.deepEqual(await cpp({ mount: now }), { unmount: '/mnt/1' }); assert.equal((await heard()).path, '/mnt/4/My docüment.txt');
  const over = [await cpp({ stop: true }), await heard(), await heard(), await heard()];
  assert.deepEqual(over.filter((x) => x !== true).map((x) => x.unmount).sort(), ['/mnt/2', '/mnt/3', '/mnt/4']);
  let there = true; // its thread closes it a moment later
  for (let k = 0; k < 100 && there; k++) { there = await ask(sides[1][1], 'GET', '/').then(() => true, () => false); await new Promise((ok) => setTimeout(ok, 20)); }
  assert(!there);
  js.stop();
  child.stdin.end();
  assert.equal(await new Promise((ok) => child.on('exit', ok)), 0);
  log(`${count} requests to a shared document and its mounts the same, seed ${seed}`);
  process.exit(0);
})().catch((e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
