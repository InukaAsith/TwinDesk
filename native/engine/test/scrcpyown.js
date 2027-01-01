// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's own TwinDesk instead of scrcpy's server (scrcpy.cpp, Options::own), against a made-up phone: the picture comes now
// through adb, now over TdStream, in order; and wherever it can't do it, scrcpy's server does, without a word to who asked.
// node scrcpyown.js <program of test/scrcpy.cpp>
'use strict';
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn) => { for (const t = Date.now(); !fn(); await wait(15)) if (Date.now() - t > 20000) throw new Error(`nothing: ${what}`); };
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'own-'));
process.on('exit', () => fs.rmSync(top, { recursive: true, force: true }));

const child = cp.spawn(process.argv[2], [], { stdio: ['pipe', 'pipe', 'inherit'] });
let next = 0, rest = '';
const waits = new Map();
child.stdout.on('data', (d) => {
  rest += d;
  const l = rest.split('\n');
  rest = l.pop();
  for (const x of l) { const m = JSON.parse(x); const fn = waits.get(m.id); if (fn) fn(m.r); }
});
child.on('exit', (c, sig) => { if (c || sig) { console.error(`the program ended: ${c} ${sig}`); process.exit(1); } });
const cpp = (op, m = {}, fn) => new Promise((done) => {
  const id = ++next;
  waits.set(id, fn || ((r) => { waits.delete(id); done(r); }));
  child.stdin.write(JSON.stringify({ op, id, ...m }) + '\n');
});

const APK = '/data/app/~~a1B2==/com.twindesk.android-Zz9==/base.apk';
const FAKE = `#!/bin/sh
d=\${0%/*}
printf '%s\\n' "$*" >>$d/log
case "$*" in
  *' forward tcp:0'*) cat $d/forward.out;;
  *'pm path'*) [ -e $d/apk ] && cat $d/apk; exit 0;;
  *PhoneServer*) read k; echo "$k" >$d/key; [ -e $d/broken ] && { echo 'ERROR: no class'; exit 1; }; echo "TDSTREAM 4242$(cat $d/hands 2>/dev/null)"; [ -e $d/sound ] && echo "SOUND 4343 5"; exec cat >/dev/null;;
  *'scrcpy.Server'*) exec sleep 60;;
esac
`;
const u32 = (...l) => { const b = Buffer.alloc(4 * l.length); l.forEach((v, i) => b.writeUInt32BE(v >>> 0, 4 * i)); return b; };
const size = (w, h) => u32(0x80000000, w, h);
const picture = (pts, text, flags = 0n) => { const b = Buffer.alloc(12); b.writeBigUInt64BE((flags << 61n) | BigInt(pts), 0); b.writeUInt32BE(text.length, 8); return Buffer.concat([b, Buffer.from(text)]); };

let numbers = 0;
async function run(files, { serial = '192.168.1.7:5555', host = '', udp = true, dir, opts = {} } = {}) {
  if (!dir) {
    dir = fs.mkdtempSync(path.join(top, 'd'));
    fs.mkdirSync(path.join(dir, 'vendor'));
    for (const [f, v] of Object.entries({ adb: FAKE, log: '', 'vendor/scrcpy-server': 'x', ...files })) fs.writeFileSync(path.join(dir, f), v, { mode: 0o755 });
    await new Promise((r) => cpp('adb', { dir }, r));
  }
  fs.writeFileSync(path.join(dir, 'log'), '');
  const log = () => fs.readFileSync(path.join(dir, 'log'), 'utf8');
  const socks = [];
  const server = net.createServer((c) => {
    c.on('error', () => {});
    if (!(fs.existsSync(path.join(dir, 'broken')) ? /scrcpy\.Server/ : /app_process/).test(log())) return void c.end(); // adb's forward is there before it is, and one that doesn't start sends nothing
    c.data = Buffer.alloc(0), c.on('data', (b) => { c.data = Buffer.concat([c.data, b]); });
    socks.push(c);
    if (socks.length > 1) return;
    c.write(Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 'x'), u32(0x68323634), size(100, 200), picture(0, 'setup', 2n), picture(10, 'tcp10', 1n), picture(11, 'tcp11')]));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(dir, 'forward.out'), `${server.address().port}\n`);
  const said = [], n = ++numbers;
  await new Promise((r) => cpp('make', { n, dir, serial, host, udp, opts: { own: true, ...opts } }, ([k, v]) => (k === 'id' ? r() : said.push([k, v]))));
  const started = await cpp('start', { n });
  return { said, started, log, socks, dir, n, of: (k) => said.filter((x) => x[0] === k).map((x) => x[1]), end: async () => { await cpp('stop', { n }); await cpp('drop', { n }); server.close(); for (const c of socks) c.destroy(); } };
}

(async () => {
  const udp = Buffer.concat([size(300, 400), picture(0, 'setup', 2n), picture(20, 'udp20', 1n), picture(21, 'udp21')]);
  await Promise.all([
    (async () => { // over adb first, then TdStream, then adb again
      const s = await run({ apk: `package:${APK}\npackage:${path.dirname(APK)}/split.apk\n`, 'udp.bin': udp, hands: ' hands' });
      assert.strictEqual(s.started, true);
      // What it's told goes both ways, with its number there; on the connection alone once TdStream has ended.
      await until('the line', () => s.of('take').length);
      await cpp('tell', { n: s.n, calls: [['backOrScreenOn', [0]], ['text', ['x'.repeat(300)]], ['backOrScreenOn', [1]]] });
      await until('the quick way', () => s.of('line').length >= 3);
      const typed = Buffer.concat([Buffer.from([1, 0, 0, 1, 44]), Buffer.alloc(300, 'x')]);
      const quick = (n, w) => Buffer.concat([Buffer.from('W'), u32(n), Buffer.from(w)]).toString('base64');
      assert.deepStrictEqual(s.of('line'), [quick(1, [4, 0]), quick(2, typed), quick(3, [4, 1])]);
      await until('the end of TdStream', () => s.of('untaken').length);
      // One that was late, left out with its setup; then a new start through adb.
      s.socks[0].write(Buffer.concat([size(100, 200), picture(0, 'setup', 2n), picture(15, 'late', 1n), picture(30, 'x', 0n), size(300, 400), picture(0, 'setup', 2n), picture(31, 'tcp31', 1n)]));
      await until('all pictures', () => s.of('video').length >= 9);
      assert.deepStrictEqual(s.of('video').map((v) => (v.config ? 'setup' : v.pts)), ['setup', 10, 11, 'setup', 20, 21, 30, 'setup', 31]);
      assert.deepStrictEqual(s.of('size'), [[100, 200], [300, 400]], 'the size, only as it changes');
      assert.deepStrictEqual(s.of('take'), [['192.168.1.7', 4242, 64]]);
      assert.match(fs.readFileSync(path.join(s.dir, 'key'), 'utf8'), /^[0-9a-f]{64}\n$/, 'its key goes through its stdin');
      assert.ok(s.log().includes(`CLASSPATH=${APK} app_process / com.twindesk.android.PhoneServer`) && !/scrcpy\.Server|push| cp /.test(s.log()), 'nothing is copied');
      await cpp('tell', { n: s.n, calls: [['backOrScreenOn', [0]]] });
      await until('what it’s told', () => s.socks[1] && s.socks[1].data.equals(Buffer.concat([Buffer.from([4, 0]), typed, Buffer.from([4, 1, 4, 0])])));
      assert.strictEqual(s.of('line').length, 3);
      await s.end();
      assert.ok(!/rm -f/.test(s.log()), 'the app is never deleted');
    })(),
    (async () => { // its address only from the session; none on the cable
      const s = await run({ apk: `package:${APK}\n`, 'udp.bin': udp }, { serial: 'adb-X-y._adb-tls-connect._tcp', host: '100.64.0.9' });
      await until('TdStream', () => s.of('take').length);
      assert.deepStrictEqual(s.of('take')[0][0], '100.64.0.9');
      await s.end();
      // Its sound by the lane, with a key made of the picture's; for as long as the session lives.
      const l = await run({ apk: `package:${APK}\n`, sound: '' }, { serial: '192.168.1.8:5555', opts: { video: false, audio: true, control: false } });
      await until('the sound lane', () => l.of('sound').length);
      const key = fs.readFileSync(path.join(l.dir, 'key'), 'utf8').trim();
      assert.deepStrictEqual(l.of('sound'), [['192.168.1.8', 4343, 5, require('crypto').createHash('sha256').update('twindesk phone sound ' + key).digest('hex')]]);
      assert.strictEqual(l.of('unsound').length, 0);
      await l.end();
      assert.strictEqual(l.of('unsound').length, 1);
      assert.strictEqual(s.of('sound').length, 0, 'nobody asked for sound');
      const c = await run({ apk: `package:${APK}\n` }, { serial: 'R58M123', host: '192.168.1.7' });
      await until('a picture, and what its stdin said', () => c.of('video').length >= 3 && fs.existsSync(path.join(c.dir, 'key')) && fs.statSync(path.join(c.dir, 'key')).size);
      assert.deepStrictEqual([c.of('take'), fs.readFileSync(path.join(c.dir, 'key'), 'utf8')], [[], '\n']);
      await c.end();
    })(),
    (async () => { // it isn't there, or doesn't start, or isn't a path at all: scrcpy's, and from then on at once
      for (const [k, files] of [{}, { apk: `package:${APK}\n`, broken: '' }, { apk: 'package:/data/app/$(id)/base.apk\n' }].entries()) {
        const s = await run(files, { serial: `10.0.0.${k}:1` });
        assert.strictEqual(s.started, true);
        await until('a picture', () => s.of('video').length >= 3);
        assert.deepStrictEqual([s.of('closed'), s.of('take'), /scrcpy\.Server/.test(s.log())], [[], [], true]);
        await s.end();
        const again = await run({}, { serial: `10.0.0.${k}:1`, dir: s.dir });
        assert.ok(again.started === true && !/pm path|PhoneServer/.test(again.log()), 'not tried twice');
        await again.end();
      }
    })(),
  ]);
  child.stdin.end();
  console.log('the phone’s own TwinDesk: both ways in order, and scrcpy’s where it can’t');
})().catch((e) => { console.error(e); process.exit(1); });
