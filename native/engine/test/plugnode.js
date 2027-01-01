// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plugnode/ against Node: each part below runs in Node and in our engine, and must print the same.
// node plugnode.js <program> [part]
'use strict';
const cp = require('child_process');
const PARTS = {
  async streams({ out, fs, path, tmp, assert }) {
    const { Transform, Readable, Writable, PassThrough, pipeline: p0 } = require('stream'), { pipeline } = require('stream/promises');
    const up = () => new Transform({ transform(c, _e, cb) { cb(null, c); } });
    for (const size of [0, 1, 65535, 65536, 70000, 300000, 3000000]) {
      const a = path.join(tmp, `a${size}`), b = path.join(tmp, `b${size}`);
      fs.writeFileSync(a, Buffer.alloc(size, 'xyz'));
      await pipeline(fs.createReadStream(a), up(), fs.createWriteStream(b, { flags: 'wx' }), { signal: new AbortController().signal });
      out(size, fs.statSync(b).size, fs.readFileSync(b).equals(fs.readFileSync(a)));
      let n = 0;
      for await (const c of fs.createReadStream(a, { start: 1, end: 99999, highWaterMark: 1000 })) n += c.length;
      out(n);
    }
    const many = Array.from({ length: 40 }, (_, k) => pipeline(Readable.from([Buffer.alloc(k * 1000), Buffer.alloc(70000)]), up(), new PassThrough(), fs.createWriteStream(path.join(tmp, `m${k}`))));
    await Promise.all(many);
    out(Array.from({ length: 40 }, (_, k) => fs.statSync(path.join(tmp, `m${k}`)).size).join());
    await pipeline(Readable.from(['a', 'b']), up(), fs.createWriteStream(path.join(tmp, 'a0', 'no'))).catch((e) => out(e.code));
    await pipeline(Readable.from((async function* g() { yield 'a'; throw new Error('mine'); })()), new PassThrough(), new Writable({ write(c, e, cb) { cb(); } })).catch((e) => out(e.message));
    const ac = new AbortController(), slow = pipeline(new Readable({ read() {} }), new PassThrough(), new Writable({ write(c, e, cb) { cb(); } }), { signal: ac.signal });
    ac.abort(); await slow.catch((e) => out(e.name, e.code));
    const said = [], w = new Writable({ highWaterMark: 3, write(c, e, cb) { said.push(String(c)); setTimeout(cb, 1); }, final(cb) { said.push('final'); cb(); } });
    for (const k of ['error', 'finish', 'close', 'drain']) w.on(k, () => said.push(k));
    out(w.write('ab'), w.write('cd'), w.writableLength); w.end('e');
    await new Promise((r) => w.on('close', r)); out(said.join());
    const r = new Readable({ encoding: 'utf8', read() {} }); r.push(Buffer.from([0xc3])); r.push(Buffer.from([0xa9, 65])); r.push(null);
    let t = ''; r.on('data', (c) => { t += c; }); await new Promise((d) => r.on('end', d)); out(t);
    const seen = []; p0(Readable.from([1, 2, 3]), new Transform({ objectMode: true, transform(c, e, cb) { cb(null, { c }); }, flush(cb) { this.push({ end: 1 }); cb(); } }), new Writable({ objectMode: true, write(c, e, cb) { seen.push(c); cb(); } }), (e) => out(e, seen));
    const now = [], th = new PassThrough(); th.on('data', (c) => now.push(String(c))); await new Promise((d) => setTimeout(d, 5)); for (const k of 'abc') th.write(k, () => now.push(`${k} went`)); now.push('after'); th.end(() => now.push('ended')); await new Promise((d) => th.on('close', d)); out(now);
    await new Promise((d) => setTimeout(d, 20)); assert.ok(1);
  },
  async files({ out, fs, path, tmp }) {
    const f = path.join(tmp, 'f'), bad = (fn) => { try { fn(); return 'fine'; } catch (e) { return [e.code, e.syscall, e.message.replace(tmp, 'T').replace(tmp, 'T')]; } };
    fs.writeFileSync(f, 'héllo'); fs.appendFileSync(f, ' w'); out(fs.readFileSync(f, 'utf8'), fs.readFileSync(f, { encoding: 'latin1' }), fs.readFileSync(f).length);
    out(bad(() => fs.readFileSync(path.join(tmp, 'no'))), bad(() => fs.mkdirSync(tmp)), bad(() => fs.rmdirSync(f)), bad(() => fs.writeFileSync(f, 'x', { flag: 'wx' })), bad(() => fs.unlinkSync(path.join(tmp, 'no'))), bad(() => fs.accessSync(path.join(tmp, 'no'))), bad(() => fs.readdirSync(f)), bad(() => fs.rmSync(path.join(tmp, 'no'))), bad(() => fs.rmSync(path.join(tmp, 'no'), { force: true })), bad(() => fs.renameSync(path.join(tmp, 'no'), f)));
    out(fs.mkdirSync(path.join(tmp, 'd/e/f'), { recursive: true }).replace('\\\\?\\', '').replace(tmp, 'T'), fs.mkdirSync(path.join(tmp, 'd/e/f'), { recursive: true }));
    fs.writeFileSync(path.join(tmp, 'd/e/x.txt'), '1'); out(fs.readdirSync(path.join(tmp, 'd'), { recursive: true }).sort(), fs.readdirSync(path.join(tmp, 'd'), { withFileTypes: true }).map((d) => [d.name, d.isDirectory(), d.isFile()]));
    const fd = fs.openSync(f, 'r+'); fs.writeSync(fd, 'HE', 0); const b = Buffer.alloc(4); out(fs.readSync(fd, b, 0, 4, 0), b, fs.fstatSync(fd).size); fs.ftruncateSync(fd, 3); fs.closeSync(fd); out(fs.statSync(f).size, fs.existsSync(f), fs.statSync(path.join(tmp, 'no'), { throwIfNoEntry: false }));
    const h = await fs.promises.open(path.join(tmp, 'h'), 'w+'); await h.write(Buffer.from('abcdef')); await h.write('Z', 1); const r = await h.read(Buffer.alloc(3), 0, 3, 0); out(r.bytesRead, r.buffer, (await h.stat()).size); await h.close();
    await fs.promises.utimes(f, 1, 2.5); out(fs.statSync(f).mtimeMs, fs.statSync(f).mtime); fs.copyFileSync(f, path.join(tmp, 'g')); fs.cpSync(path.join(tmp, 'd'), path.join(tmp, 'd2'), { recursive: true }); out(fs.readdirSync(tmp).sort());
    await fs.promises.rm(path.join(tmp, 'd2'), { recursive: true }); out(await fs.promises.access(path.join(tmp, 'd2')).catch((e) => e.code), await new Promise((d) => fs.readFile(path.join(tmp, 'zz'), (e, v) => d([e.code, v]))));
    out(fs.mkdtempSync(path.join(tmp, 'q-')).length - tmp.length);
    if (process.platform !== 'win32') { fs.symlinkSync('f', path.join(tmp, 'l')); out(fs.readlinkSync(path.join(tmp, 'l')), fs.lstatSync(path.join(tmp, 'l')).isSymbolicLink(), fs.realpathSync(path.join(tmp, 'l')) === fs.realpathSync(f)); fs.chmodSync(f, 0o600); out(fs.statSync(f).mode.toString(8)); }
  },
  async web({ out, fs, path, tmp }) {
    for (const [n, highWaterMark] of [[1, 1], [3, 0], [4, 2]]) { // a page's answer made as it's asked for
      const asked = []; let i = 0;
      const s = new ReadableStream({ async pull(c) { asked.push([i, c.desiredSize]); await 0; c.enqueue(new Uint8Array(2).fill(++i)); if (i >= n) c.close(); } }, { highWaterMark });
      await new Promise((d) => setTimeout(d, 5)); const before = asked.length;
      out(before, Buffer.from(await new Response(s, { status: 206 }).arrayBuffer()).toString('hex'), asked.map((x) => x[0]));
    }
    out(await new Response(new ReadableStream({ start(c) { c.enqueue(Buffer.from('he')); c.enqueue(Buffer.from('y')); c.close(); } })).text(), await new Response(new ReadableStream({ pull(c) { c.error(new Error('gone')); } })).text().catch((e) => e.message));
    const http = require('http'), agent = new http.Agent({ keepAlive: true }), got = [];
    const s = http.createServer((q, r) => { const b = []; q.on('data', (c) => b.push(c)); q.on('end', () => { got.push(`${q.method} ${q.url} ${Buffer.concat(b).length}`); if (q.url === '/slow') return; if (q.url === '/big') { r.writeHead(200, { 'Content-Type': 'x/y' }); for (let k = 0; k < 30; k++) r.write(Buffer.alloc(50000, k)); r.end(); return; } if (q.url === '/go') { r.writeHead(302, { Location: '/ok' }); r.end(); return; } r.setHeader('X-A', ['1', '2']); r.statusCode = q.url === '/ok' ? 200 : 404; r.end(JSON.stringify({ m: q.method, n: Buffer.concat(b).length, h: q.headers['x-t'] })); }); });
    await new Promise((d) => s.listen(0, '127.0.0.1', d)); const { port } = s.address(), u = `http://127.0.0.1:${port}`;
    const ask = (p, o = {}, body) => new Promise((ok, no) => { const q = http.request({ host: '127.0.0.1', port, path: p, ...o }, (r) => { const b = []; r.on('data', (c) => b.push(c)); r.on('end', () => ok([r.statusCode, r.headers['x-a'], Buffer.concat(b).length, r.statusMessage])); r.on('error', no); }); q.on('error', no); if (o.timeout) q.on('timeout', () => q.destroy(new Error('timed out'))); q.end(body); });
    for (const a of [{}, { agent }, { agent: false }]) { out(await ask('/ok', a)); out(await ask('/big', a)); out(await ask('/no', { ...a, method: 'POST', headers: { 'x-t': 'e' } }, 'x'.repeat(200000))); out(await Promise.all(Array.from({ length: 12 }, (_, k) => ask(`/ok?${k}`, { ...a, method: 'PUT' }, Buffer.alloc(k * 9999))))); }
    out(await ask('/slow', { timeout: 60 }).catch((e) => e.message));
    for (const x of ['/ok', '/big']) { const l = []; await new Promise((d) => { const q = http.get(`${u}${x}`, { agent }, (a) => { l.push('answer'); a.on('end', () => l.push('end')); a.on('close', () => l.push('answer closed')); a.resume(); }); for (const k of ['finish', 'close', 'socket']) q.on(k, () => l.push(k)); q.on('close', () => setTimeout(d, 5)); }); out(l); }
    let r = await fetch(`${u}/ok`, { headers: { 'X-T': 'q' } }); out(r.status, r.ok, r.headers.get('x-a'), await r.json()); r = await fetch(`${u}/go`); out(r.url.replace(u, ''), r.redirected, (await r.text()).length);
    r = await fetch(`${u}/no`, { method: 'POST', body: new URLSearchParams({ a: 'b c' }) }); out(r.status, await r.json()); r = await fetch(`${u}/big`); let n = 0; for await (const c of r.body) n += c.length; out(n, r.headers.get('content-type'));
    out(await fetch(`${u}/slow`, { signal: AbortSignal.timeout(50) }).catch((e) => e.name)); out(await fetch('http://127.0.0.1:1/').catch((e) => [e.name, e.message, e.cause && e.cause.code])); out(got.length);
    agent.destroy(); s.closeAllConnections(); await new Promise((d) => s.close(d)); fs.writeFileSync(path.join(tmp, 'x'), ''); out(s.listening);
  },
  async sockets({ out }) {
    const net = require('net'), dgram = require('dgram');
    const s = net.createServer({ allowHalfOpen: true }, (c) => { const b = []; c.on('data', (x) => b.push(x)); c.on('end', () => c.end(Buffer.concat(b))); });
    await new Promise((d) => s.listen(0, '127.0.0.1', d));
    const go = (n) => new Promise((ok, no) => { const c = net.connect(s.address().port, '127.0.0.1'); let k = 0; c.on('data', (x) => { k += x.length; }); c.on('close', (e) => ok([k, e])); c.on('error', no); c.end(Buffer.alloc(n)); });
    out(await Promise.all([0, 1, 100000, 5000000].map(go)));
    // One that reads slowly: what still waits when the other side is done goes too.
    const slow = (n) => new Promise((ok, no) => { const c = net.connect(s.address().port, '127.0.0.1'); let k = 0; c.on('data', (x) => { k += x.length; c.pause(); setTimeout(() => c.resume(), 2); }); c.on('close', (e) => ok([k, e])); c.on('error', no); c.end(Buffer.alloc(n)); });
    out(await Promise.all(Array.from({ length: 24 }, (_, k) => 3000000 + k * 90001).map(slow)));
    const cut = net.createServer((c) => { c.on('error', () => {}); c.once('data', () => c.destroy()); }); await new Promise((d) => cut.listen(0, '127.0.0.1', d)); // let go of in the middle: said, not taken for an end
    out(await new Promise((d) => { const l = [], c = net.connect(cut.address().port, '127.0.0.1'); c.on('error', (e) => l.push(['ECONNRESET', 'EPIPE'].includes(e.code))); c.on('close', (e) => d([l, e])); c.resume(); c.end(Buffer.alloc(20000000)); })); cut.close(); s.close(); out(await go(1).catch((e) => [e.code, e.syscall]));
    const a = dgram.createSocket('udp4'), b = dgram.createSocket({ type: 'udp4', reuseAddr: true }); await new Promise((d) => a.bind(0, '127.0.0.1', d));
    const m = new Promise((d) => a.once('message', (x, r) => d([String(x), r.address, r.family, r.size]))); b.send('hey', a.address().port, '127.0.0.1', (e) => out(e)); out(await m); a.close(); b.close(() => out('closed'));
    out(['1.2.3.4', '::1', 'a.b', '1.2.3', '::ffff:1.2.3.4'].map(net.isIP));
  },
  async programs({ out, tmp, path, fs }) {
    const c = require('child_process'), me = process.execPath, util = require('util');
    const run = (code, o = {}, input) => new Promise((ok) => { const p = c.spawn(me, ['-e', code, 'x', 'ü "q" \\'], { ...o, env: { ...process.env, ...o.env } }); let a = '', b = ''; p.stdout.on('data', (d) => { a += d; }); p.stderr.on('data', (d) => { b += d; }); p.on('close', (n, s) => ok([a, b, n, s])); if (input) p.stdin.end(input); if (o.kill) setTimeout(() => p.kill(), 200); });
    out(await run('console.log(process.argv.slice(1).join("|")); console.error("e"); process.exitCode = 3'));
    out(await run('process.stdin.on("data", (d) => process.stdout.write(String(d).toUpperCase())); process.stdin.on("end", () => console.log("end"))', {}, 'abc'));
    out((await run('console.log(process.cwd(), process.env.QQ)', { cwd: tmp, env: { QQ: 'é' } }))[0].replace(fs.realpathSync(tmp), 'T'), (await run('setInterval(() => {}, 1000)', { kill: 1 })).slice(2));
    // Our own stdout, handed on; and one that ends itself by the signal it heard (Windows has none).
    out(await new Promise((d) => c.spawn(me, ['-e', 'console.log("on the same one", process.stdin === undefined)'], { stdio: 'inherit' }).on('close', (n, s) => d([n, s]))));
    out(process.platform === 'win32' || (await run('const f = () => { process.removeListener("SIGINT", f); process.kill(process.pid, "SIGINT"); }; process.on("SIGINT", f); setInterval(() => {}, 1000); process.kill(process.pid, "SIGINT")')).slice(2));
    out(await new Promise((d) => c.spawn(path.join(tmp, 'none')).on('error', (e) => d([e.code, e.syscall.replace(tmp, 'T')]))));
    out(await util.promisify(c.execFile)(me, ['-e', 'console.log(1)']), await util.promisify(c.execFile)(me, ['-e', 'process.exit(4)']).catch((e) => [e.code, e.killed]));
    out(c.execFileSync(me, ['-e', 'process.stdin.pipe(process.stdout)'], { input: 'in', encoding: 'utf8' }), c.spawnSync(me, ['-e', 'process.exit(5)']).status, c.spawnSync(path.join(tmp, 'none')).error.code);
    out((await util.promisify(c.exec)('echo hi')).stdout.trim(), process.kill(process.pid, 0), (() => { try { return process.kill(2 ** 22 + 5, 0); } catch (e) { return [e.code, e.syscall, e.message]; } })());
    out((await run('process.on("exit", (c) => console.log("bye", c)); setTimeout(() => process.exit(2), 5)')).slice(0, 3), (await run('Promise.reject(new Error("lost"))')).slice(2), (await run('null.x')).slice(2), (await run('process.on("uncaughtException", (e) => console.log("got", e.message)); setTimeout(() => console.log("on"), 5); throw new Error("m")')).slice(0, 3));
  },
  async numbers({ out }) {
    const c = require('crypto'), z = require('zlib');
    out(c.createHash('sha256').update('a').update(Buffer.from('b')).digest('hex'), c.createHash('md5').update('é').digest('base64'), c.createHmac('sha1', 'k').update('x').digest('base64url'), c.randomBytes(9).length, c.randomUUID().length, c.timingSafeEqual(Buffer.from('a'), Buffer.from('a')));
    const big = Buffer.from('abc123'.repeat(20000)); for (const [a, b] of [['gzipSync', 'gunzipSync'], ['deflateSync', 'inflateSync'], ['deflateRawSync', 'inflateRawSync']]) out(z[b](z[a](big)).equals(big), z[a](big).length < 5000); out(String(z.gunzipSync(Buffer.from('H4sIAAAAAAAAA8tIzcnJBwCGphA2BQAAAA==', 'base64'))));
    out(z.crc32 ? z.crc32('hello') : 0);
  },
  async words({ out, path }) {
    const util = require('util'), { URL: U } = require('url'), os = require('os');
    out(util.format('%s %d %i %j %% %s', 'a', 1.5, 2.9, { a: 1 }, { b: { c: { d: {} } } }), util.inspect({ a: [1, 'x', null, undefined, new Map([[1, { a: 2 }]]), new Set([1]), new Date(0), /x/g, Symbol('s'), 10n, () => 1, class A {}], b: { c: { d: { e: 1 } } }, 'x-y': -0 }), util.inspect('it\'s'), util.inspect(Buffer.from('ab')), util.inspect(new Error('x')).split('\n')[0], util.inspect({ a: 'x'.repeat(100), b: 1 }));
    out(util.types.isDate(new Date()), util.isDeepStrictEqual({ a: [1, NaN] }, { a: [1, NaN] }), util.inspect(new Proxy({}, {})), util.inspect([, 1, , 2]), util.inspect(Object.create(null)));
    for (const p of [path.posix, path.win32]) out(['a/../b//c', '/a/b.tar.gz', 'C:\\x\\..\\y', '..', '', 'a/', '\\\\h\\s\\f'].map((x) => [p.normalize(x), p.basename(x), p.dirname(x), p.extname(x), p.isAbsolute(x), p.parse(x)]), p.join('a', '..', '/b', './c'), p.relative('/a/b/c', '/a/d'), p.resolve('/a', '../b', 'c'), p.relative('C:\\a\\b', 'c:\\A\\d'));
    for (const u of ['http://ü.de:80/a b?q=ä#h', 'https://u:p@x.y:444/../z', 'file:///C:/a%20b', 'data:,x', 'HTTP://A.B/%7e', 'http://[::1]:3/', 'http://1.2.3/', 'mailto:a@b']) { const x = new U(u); out(x.href, x.host, x.origin, x.pathname, x.search, x.hash, x.username); }
    out(['x', 'http://', 'http://a b/', '//x'].map((u) => { try { return new U(u).href; } catch (e) { return [e.code, e.name]; } }), new U('../q?1', 'http://a/b/c/d').href, [...new URLSearchParams('a=1&a=2&b=%20+')], String(new URLSearchParams({ a: 'ä ~*' })), require('querystring').parse('a=1&a=2&b=x%20y'), require('querystring').stringify({ a: [1, 2], b: 'ä' }));
    out(Buffer.from('héß🎉').toString('hex'), Buffer.from('ff0g', 'hex'), Buffer.from('a-_b', 'base64'), Buffer.from([1, 2, 300, -1]), Buffer.concat([Buffer.from('a'), Buffer.from('b')], 5), Buffer.from('abcabc').indexOf('ca'), Buffer.from('abc').compare(Buffer.from('abd')), Buffer.from('x').toJSON(), Buffer.from([255, 128]).toString(), Buffer.from('é', 'latin1'), Buffer.from('ab', 'utf16le'), Buffer.byteLength('é'));
    const b = Buffer.alloc(24); b.writeUInt32BE(1e9, 0); b.writeInt16LE(-5, 4); b.writeDoubleLE(1.5, 6); b.writeBigUInt64BE(9n, 14); out(b, b.readUInt32BE(0), b.readInt16LE(4), b.readDoubleLE(6), b.readBigUInt64BE(14), b.readUIntBE(1, 3)); try { b.readUInt8(99); } catch (e) { out(e.code, e.message); }
    out(new TextDecoder('utf-8').decode(new Uint8Array([0xef, 0xbb, 0xbf, 65, 0xff])), new TextDecoder('utf-16le').decode(new Uint8Array([65, 0])), btoa('a\xff'), atob('Yf8='), structuredClone({ a: new Date(0), b: new Map([[1, new Uint8Array(2)]]) }), os.EOL, path.sep);
    const E = require('events'), e = new E(); e.once('a', (x) => out('once', x)); e.on('a', (x) => out('on', x)); e.prependListener('a', () => out('first')); out(e.emit('a', 1), e.emit('a', 2), e.emit('b'), e.listenerCount('a'), e.eventNames()); try { e.emit('error', new Error('boo')); } catch (x) { out(x.message); } setTimeout(() => e.emit('z', 5), 1); out(await E.once(e, 'z'));
    const at = new Date(Date.UTC(2026, 2, 8, 7, 5, 9)); for (const l of ['en-US', 'en-GB']) out(at.toLocaleDateString(l, { timeZone: 'UTC' }), at.toLocaleTimeString(l, { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' }), at.toLocaleDateString(l, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }), (1234567.891).toLocaleString(l));
    out(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' }).format(at), ['b', 'a', 'Z', 'ä', '10', '9'].sort((x, y) => x.localeCompare(y)), ['a10', 'a9', 'A1'].sort(new Intl.Collator('en', { numeric: true }).compare));
  },
  async threads({ out, fs, path, tmp }) {
    const { Worker } = require('worker_threads'), f = path.join(tmp, 'w.js');
    fs.writeFileSync(f, "const { parentPort: p, workerData: d, isMainThread } = require('worker_threads'); p.postMessage({ d, isMainThread }); p.on('message', (m) => { if (m === 'end') p.close(); else if (m === 'bad') throw new Error('bad'); else if (m === 'hang') for (;;); else p.postMessage({ m, n: new Uint8Array([1, 2]) }); });");
    const go = (say) => new Promise((ok) => { const l = [], w = new Worker(f, { workerData: { a: new Map([[1, 2]]) } }); w.on('message', (m) => l.push(m)); w.on('error', (e) => l.push(e.message)); w.on('exit', (c) => ok([say[0] === 'bad' ? l.sort((a, b) => (typeof a === 'string') - (typeof b === 'string')) : l, c])); /* which is heard first there is the system's */ for (const s of say) w.postMessage(s); if (say.includes('hang')) setTimeout(() => w.terminate().then((c) => l.push(c)), 400); });
    for (const s of [['end'], [{ x: 1 }, 'end'], ['bad'], ['hang']]) out(await go(s));
  },
  databases: async ({ out, path, tmp }) => { // another program's SQLite file, as Notchie reads Windows' notifications
    const { DatabaseSync } = require('node:sqlite'), f = path.join(tmp, 'a é.db');
    const e = (fn) => { try { const x = fn(); return x === undefined ? 'nothing' : x; } catch (x) { return `${x.code}: ${x.message}`; } };
    out(e(() => new DatabaseSync(path.join(tmp, 'none.db'), { readOnly: true }) && 'opened'));
    require('child_process').execFileSync('python3', ['-c', "import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);d.execute('create table t(id integer, name text, n real, b blob, x)');d.executemany('insert into t values(?,?,?,?,?)',[(1,'one é 😀',1.5,b'\\x00\\xff<toast>',None),(2,'',-3.25,b'',7),(133000000000000000,'big',1e300,b'x',2)]);d.commit()", f]);
    const d = new DatabaseSync(f, { readOnly: true });
    out(e(() => d.exec('PRAGMA busy_timeout = 200')));
    const q = d.prepare("SELECT id, name, n, b, x, CAST(id / 10000 - 11644473600000 AS INTEGER) AS at FROM t WHERE id < 100 ORDER BY id DESC");
    out(q.all(), q.get(), Object.getPrototypeOf(q.get()));
    const p = d.prepare('SELECT name FROM t WHERE id = ? AND n > ?');
    out(p.get(1, 1.25), p.all(1, 9), e(() => p.get(9, 9)), e(() => p.get(1, 1, 1)), e(() => d.prepare('SELEC')), e(() => d.prepare('SELECT * FROM none')), e(() => d.exec('DELETE FROM t')));
    d.close(); out(e(() => d.prepare('SELECT 1')), e(() => d.close()));
  },
};
const inner = async (name) => {
  const fs = require('fs'), path = require('path'), tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'td-plugnode-'));
  const plain = (x) => {
    if (typeof x === 'string') return JSON.stringify(x);
    if (x === null || typeof x !== 'object') return typeof x === 'function' ? 'fn' : Object.is(x, -0) ? '-0' : String(x);
    if (x instanceof Error) return `${x.name}: ${x.message}`;
    if (Buffer.isBuffer(x)) return `<${x.toString('hex')}>`;
    if (ArrayBuffer.isView(x) || x instanceof Set || Array.isArray(x)) return `${Array.isArray(x) ? '' : x.constructor.name}[${Array.from(x, plain).join()}]`;
    if (x instanceof Date) return `Date ${x.getTime()}`;
    return x instanceof Map ? `Map${plain([...x])}` : `{${Object.keys(x).map((k) => `${k}:${plain(x[k])}`).join()}}`;
  };
  const out = (...a) => a.forEach((x) => console.log(plain(x)));
  process.on('exit', (c) => console.log('exit', c));
  try { await PARTS[name]({ out, fs, path, tmp, assert: require('assert') }); } finally { console.log('over'); fs.rmSync(tmp, { recursive: true, force: true }); }
};
if (process.argv[2] === 'inner') inner(process.argv[3]);
else {
  let bad = 0;
  const run = (exe, part) => new Promise((ok) => cp.execFile(exe, [__filename, 'inner', part], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1', NO_COLOR: '1' }, timeout: 40000, maxBuffer: 1e8 }, (e, a, b) => ok(`${a}${b ? `\nERR ${b}` : ''}${e ? `\nend ${e.code} ${e.signal}` : ''}`)));
  Promise.all(Object.keys(PARTS).filter((p) => !process.argv[3] || p === process.argv[3]).map(async (part) => {
    const [want, got] = (await Promise.all([run(process.execPath, part), run(require('path').resolve(process.argv[2]), part)])).map((t) => t.split('\n'));
    let l = 0;
    for (let k = 0; k < Math.max(want.length, got.length) && l < 8; k++) if (want[k] !== got[k]) { bad++; l++; console.log(`${part} ${k + 1}\n   Node ${want[k]}\n   ours ${got[k]}`); }
    if (!l) console.log(`${part}: ${want.length} lines the same`);
  })).then(() => process.exit(bad ? 1 : 0));
}
