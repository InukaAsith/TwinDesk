// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonepicture.cpp against today's shared/hevc-h264.js and what linux/phoneview.js does with an iPhone's picture: the same frames, the same
// moments the window asks for H.264, the same bytes of ffmpeg's in the same pieces to both. Then, where there's an ffmpeg with x265 and x264,
// the same film through the real one.  node test/phonepicture.js <the test's program> [how many] [seed]
'use strict';
const { spawn, spawnSync } = require('child_process');
const { EventEmitter } = require('events');
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module'), readline = require('readline');
const ROOT = path.join(__dirname, '../../..'), bin = path.resolve(process.argv[2]), count = Number(process.argv[3] || 200), seed = Number(process.argv[4] || Date.now() % 1e6);
let s = seed >>> 0;
const r = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = (l) => l[int(0, l.length - 1)], chance = (p) => r() < p;

let said = [], ffmpeg = null;
const real = spawn;
const child = { ...require('child_process'), spawn: (cmd, args, o) => {
  if (cmd !== 'ffmpeg') return real(cmd, args, o);
  said.push(['spawn', [cmd, ...args]]);
  const p = new EventEmitter();
  Object.assign(p, { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { write: (b) => said.push(['write', b.toString('hex')]), end() {} }), kill() {} });
  return (ffmpeg = p);
} };
const electron = { app: Object.assign(new EventEmitter(), { getPath: () => '/nowhere', getAppPath: () => '/app' }), BrowserWindow: class {}, ipcMain: new EventEmitter(), screen: {}, shell: {}, clipboard: {}, nativeImage: {} };
const load = Module._load;
Module._load = function (id, parent, ...rest) {
  if (id === 'electron') return electron;
  if (id === 'child_process' && parent && /hevc-h264\.js$/.test(parent.filename)) return child;
  return load.call(this, id, parent, ...rest);
};
const { HevcToH264, nals } = require(path.join(ROOT, 'shared/hevc-h264.js')), { PhoneViews } = require(path.join(ROOT, 'linux/phoneview.js'));
const log = console.log;

const START = [[0, 0, 0, 1], [0, 0, 1]];
const nal = (t) => Buffer.from([...pick(START), t, ...Array.from({ length: pick([0, 1, 3, 20, 300]) }, () => pick([0, 0, 0, 1, 1, 2, 3, int(0, 255)]))]);
const AUD = () => Buffer.concat([Buffer.from([...pick(START), 9]), Buffer.from(chance(0.9) ? [0xf0] : [])]);
const film = () => { // units, some with nothing in them, some with rubbish
  const l = chance(0.2) ? [nal(int(0, 255))] : [];
  for (let i = int(0, 8); i > 0; i--) { l.push(AUD()); if (chance(0.3)) l.push(nal(0x67), nal(0x68)); if (chance(0.9)) l.push(nal(pick([0x65, 0x41, 0x41, 0x06, int(0, 255)]))); if (chance(0.3)) l.push(nal(0x41)); }
  return Buffer.concat(l);
};

(async () => {
  const cpp = spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] }), lines = readline.createInterface({ input: cpp.stdout })[Symbol.asyncIterator]();
  const ask = async (m) => { cpp.stdin.write(JSON.stringify(m) + '\n'); const l = await lines.next(); if (l.done) throw new Error('it ended'); return JSON.parse(l.value); };
  let steps = 0;
  const same = (js, c, past) => { steps++; try { assert.deepStrictEqual(c, js); } catch { console.error(`FAIL phonepicture, seed ${seed}: ${JSON.stringify(past.slice(-3)).slice(0, 1500)}\n js  ${JSON.stringify(js).slice(0, 1500)}\n c++ ${JSON.stringify(c).slice(0, 1500)}`); process.exit(1); } };
  for (let n = 0; n < count; n++) {
    // Its window, as PhoneViews has it: _start listens to the session, _h264 begins the conversion.
    const android = chance(0.15), show = Object.assign(new EventEmitter(), { os: android ? 'android' : 'ios', closed: false, start: async () => {}, simple() {} });
    const v = { id: 1, relay: {}, kind: 'screen', title: 'x', win: { isDestroyed: () => false, isAlwaysOnTop: () => false } };
    const self = Object.assign(Object.create(PhoneViews.prototype), { views: new Map([[1, v]]), bridge: {}, makeRelay: () => show, getSettings: () => ({ phone: {} }), emit() {},
      _send: (w, ch, m) => { if (ch === 'phoneview:video') said.push(['out', !!m.config, !!m.key, m.pts, Buffer.from(m.data).toString('hex')]); else if (m.error) said.push(['ended', /^Install/.test(m.error) ? 'missing' : m.error]); } });
    said = []; ffmpeg = null;
    await self._start(v, {});
    const past = [];
    const step = async (m, js) => { past.push(m); said = []; console.log = () => {}; js(); console.log = log; same(said, await ask(m), past); };
    await step(['new', !android], () => {});
    let left = Buffer.alloc(0), pts = 0;
    const long = chance(0.02);
    for (let k = long ? 3700 : int(5, 60); k > 0; k--) {
      const x = r();
      if (long && k > 50 ? x < 0.9999 : x < 0.45) {
        const f = [chance(long ? 0.0005 : 0.15), chance(long ? 0.0005 : 0.2), pts += int(0, 40000), Buffer.from(Array.from({ length: int(0, 12) }, () => int(0, 255)))];
        await step(['frame', f[0], f[1], f[2], f[3].toString('hex')], () => show.emit('video', { config: f[0], key: f[1], pts: f[2], data: f[3] }));
      } else if (x < 0.55) await step(['h264'], () => self._h264(v));
      else if (x < 0.6) { const b = film(); await step(['nals', b.toString('hex')], () => said.push(nals(b))); }
      else if (v.h264 && x < 0.95) {
        if (!left.length) left = film();
        const b = left.subarray(0, chance(0.5) ? int(1, 5) : int(1, left.length || 1)); left = left.subarray(b.length);
        if (b.length) await step(['piece', b.toString('hex')], () => ffmpeg.stdout.emit('data', Buffer.from(b)));
      } else if (v.h264 && x < 0.97) {
        const why = pick(['missing', 'ffmpeg ended (1)', 'ffmpeg ended (null)', 'spawn ffmpeg EACCES']), code = /\((.*)\)/.exec(why); left = Buffer.alloc(0);
        await step(['over', why], () => (code ? ffmpeg.emit('exit', code[1] === 'null' ? null : 1) : ffmpeg.emit('error', Object.assign(new Error(why), { code: why === 'missing' ? 'ENOENT' : 'EACCES' }))));
      }
    }
  }
  cpp.stdin.end();

  // The real one.
  let how = 'no ffmpeg here';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-hevc-')), f = path.join(dir, 'film.hevc');
  try {
    const none = spawnSync(bin, [__filename], { env: { ...process.env, PATH: dir }, encoding: 'utf8' });
    assert.deepStrictEqual(none.stdout.trim().split('\n').map((l) => JSON.parse(l)), [{ why: 'missing' }]);
    const made = spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x480:rate=30,noise=alls=20:allf=t', '-frames:v', '60', '-c:v', 'libx265', '-x265-params', 'log-level=none:bframes=0', '-f', 'hevc', f], { encoding: 'utf8' });
    if (!made.error && made.status === 0) { // ffmpeg looks at the first 64 KB before it begins
      assert(fs.statSync(f).size > 200000);
      const js = [], t = new (class extends HevcToH264 {})({ bin: process.platform === 'win32' ? 'ffmpeg.exe' : spawnSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).stdout.trim() });
      t.on('video', (p) => js.push(['out', p.config, p.key, p.pts, p.data.toString('hex')]));
      t.push({ key: true, data: fs.readFileSync(f) });
      for (let was = -1, n = 0; (was !== js.length || !js.length) && n < 12; n++) { was = js.length; await new Promise((ok) => setTimeout(ok, 1500)); }
      t.close();
      const c = spawnSync(bin, [f], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout.trim().split('\n').map((l) => JSON.parse(l));
      assert.deepStrictEqual(c.pop(), { why: '' });
      assert(js.length > 20 && js[0][0] === 'out');
      same(js, c, ['the real one']);
      how = `and ${js.length} packets of the real one's`;
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  log(`phonepicture: ${count} windows the same, ${steps} steps, ${how} (seed ${seed})`);
  process.exit(0);
})().catch((e) => { console.error('FAIL phonepicture, seed', seed, e); process.exit(1); });
