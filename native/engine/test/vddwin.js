// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// vddwin.cpp against windows/vdd.js on a made-up PC with the Virtual Display Driver: what each asks of Windows, of the helper and of the
// administrator, the driver's settings as they leave them, what's said, and when.   node vddwin.js <program> [seed] [PCs]
'use strict';
const fs = require('fs'), path = require('path');
const count = Number(process.argv[3]) || 400, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, many, w, say, quiet } = T, pick = (...l) => T.pick(l);
const FILE = path.join(__dirname, '../../../windows/vdd.js'), XML = 'C:\\VirtualDisplayDriver\\vdd_settings.xml';
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
let x;

const nofile = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
const short = (p) => String(p).replace(/^[\\/]data[\\/]/, '');
const myfs = {
  readFileSync(p) { if (!(p in x.files)) throw nofile(); return x.files[p]; },
  writeFileSync(p, t) { if (x.locked) throw new Error('EPERM'); say('write', p, t); x.files[p] = t; }, unlinkSync(p) { say('remove', short(p)); delete x.files[short(p)]; if (p) throw nofile(); },
};
const args = (a) => Object.entries(a || {}).map(([k, v]) => [k, short(v)]);
const script = (admin) => (name, a, ms = admin ? 120000 : 60000) => T.ask('script', [name, args(a), admin, ms]);
T.stand({
  electron: { app: { getPath: () => '/data' } }, fs: myfs,
  child_process: { execFile: (cmd, a, o, done) => T.ask('run', [[cmd.replace(/\\/g, '/'), ...a], o.timeout]).then(() => done(null), () => done(new Error(`Command failed: ${[cmd, ...a].join(' ')}\nmore`))) },
  './ps': { script: script(false), scriptElevated: script(true) }, './helper': { EXE: 'helper.exe' }, './portable': { refuse: () => x.refuse || null },
  './fetchfile': { fetchFile: (url, sha, file) => T.ask('fetch', [url, sha, short(file)]), readResult: (f, missing) => (short(f) in x.files ? x.files[short(f)].trim() : missing) },
});
// Its path for schtasks is Linux' here.
process.env.SystemRoot = '/w';
const SCH = JSON.stringify(require('path').join('/w', 'System32', 'schtasks.exe')).slice(1, -1); // a PC's own slashes, when this runs on one
const Vdd = require(FILE);
T.clock();

const mon = (m) => (m && m !== true ? [m.name, m.x, m.y, m.width, m.height] : null);
const lines = [], want = [], seen = {};
const DO = {
  new(o) { T.fresh(); x = { files: o.files, refuse: o.refuse, locked: o.locked }; x.vdd = new Vdd({ helper: { request: (c, a) => T.ask('helper', [c, a || null]) }, onChange: () => say('changed', { ...x.vdd.state }) }); },
  file(k, t) { if (t === null) delete x.files[k]; else x.files[k] = t; },
  check() { x.vdd.check().then(() => say('checked')); }, install() { x.vdd.install().then(() => say('installed')); }, remove() { x.vdd.remove().then(() => say('removed')); },
  on(on) { x.vdd.setOn(on).then((m) => say('turned', on, !!m, mon(m))); }, extras(l) { x.vdd.setExtras(l).then(() => say('extras', x.vdd.extrasView())); },
  size(a, b) { say('again', x.vdd.addMode(a, b)); }, restart() { x.vdd.restart().then(() => say('restarted')); }, find() { x.vdd.find().catch(() => null).then((m) => say('found', mon(m))); },
  mode(a, b) { x.vdd.setMode({ name: 'M' }, a, b).catch(() => null).then((m) => say('mode', mon(m))); }, shutdown() { x.vdd.shutdown(); },
  view() { say('view', x.vdd.view(), x.vdd.extrasView()); },
  answer: T.answer, tick: T.tick,
};
async function step(...q) {
  q = J(q);
  w.log = [];
  lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1));
  await quiet();
  for (const m of w.log) {
    const k = m[0] === 'ask' ? `${m[2]} ${m[3][0]}`.slice(0, 40) : m[0] === 'turned' ? `turned ${m[1]}: ${m[2]}` : m[0] === 'changed' && m[1].message ? m[1].message.replace(/: .*/, '') : m[0];
    seen[k] = (seen[k] || 0) + 1;
  }
  want.push(JSON.parse(JSON.stringify(w.log).split(SCH).join('/w/System32/schtasks.exe')));
}

// ---- the PC ----
const res = (a, b) => `        <resolution>\n            <width>${a}</width>\n            <height>${b}</height>\n            <refresh_rate>60</refresh_rate>\n        </resolution>\n`;
const settings = () => pick(
  `<?xml version='1.0' encoding='utf-8'?>\n<vdd_settings>\n    <monitors>\n        <count>${int(1, 3)}</count>\n    </monitors>\n    <resolutions>\n${many(int(0, 4), () => res(...pick([1920, 1080], [2560, 1440], [1280, 720], [540, 1200], [600, 400], [1024, 768]))).join('')}    </resolutions>\n</vdd_settings>\n`,
  '<monitors><count> 1 </count></monitors><resolutions><resolution><width> 400</width> <height>300 </height></resolution></resolutions>', '<monitors><count>x</count></monitors><resolutions><resolution><width>5</width></resolution>', '<monitors>\n<count>2</count></monitors>\n<monitors><count>1</count></monitors>', '');
async function pc() {
  const d = { driver: r() < 0.75, tasks: r() < 0.95, on: r() < 0.2, names: [], dup: 0, arm: r() < 0.2, stuck: r() < 0.1 };
  const files = r() < 0.9 ? { [XML]: settings() } : {};
  await step('new', { files, refuse: r() < 0.08 ? 'Not here' : '', locked: r() < 0.06 });
  const made = () => { const m = /<count>\s*(\d+)/.exec(x.files[XML] || ''); return m ? Number(m[1]) : 1; };
  const start = () => { if (!d.on) { d.on = true; d.dup = r() < 0.4 ? int(1, 3) : 0; const from = int(1, 9); d.names = many(made(), (k) => ({ name: `\\\\.\\DISPLAY${from + k}`, adapter: 'Virtual Display Driver by MTT', x: 1920 * (k + 1), y: k * 5, width: 1280, height: 720 })); } };
  if (d.on) d.on = false, start();
  const A = { name: '\\\\.\\DISPLAY1', adapter: 'Some Card', x: 0, y: 0, width: 1920, height: 1080 };
  const reply = async (k, a) => {
    const [q, more] = a.args, no = r() < 0.06;
    if (a.what === 'helper') {
      if (no) return step('answer', k, 'The helper is gone');
      if (q === 'displayExtend') { if (d.dup > 0) d.dup--; return step('answer', k, '', {}); }
      if (q === 'displayMode') { const m = d.names.find((v) => v.name === more.name); if (m) m.width = more.width, m.height = more.height; return step('answer', k, '', {}); }
      const l = d.on && !d.dup && d.driver ? d.names.slice() : [];
      if (r() < 0.5) l.reverse();
      return step('answer', k, '', r() < 0.03 ? {} : { displays: [A, ...l] });
    }
    if (a.what === 'run') { // the task
      if (no) return step('answer', k, 'no');
      if (q.at(-1).endsWith('on')) start(); else if (!d.stuck || r() < 0.3) d.on = false;
      return step('answer', k, '', '');
    }
    if (a.what === 'fetch') return step('answer', k, no ? 'couldn’t download' : '', '');
    if (q === 'vdd-status') return step('answer', k, no ? 'PowerShell exited with 1' : '', r() < 0.05 ? '' : JSON.stringify({ device: d.driver, status: d.on ? 'OK' : 'Error', tasks: d.tasks }) + '\r\n');
    if (q === 'vdd-whoami') return step('answer', k, no ? 'nobody' : '', r() < 0.06 ? 'what' : `S-1-5-21-77-1001 ${d.arm ? 12 : 9}\r\n`);
    const end = r();
    if (end < 0.15) return step('answer', k, 'The operation was canceled by the user.');
    if (end < 0.8) { await step('file', 'vdd-result.txt', 'ok\r\n'); d.driver = q === 'vdd-install' && r() < 0.9; if (q === 'vdd-install') d.tasks = true; } else if (end < 0.9) await step('file', 'vdd-result.txt', 'error: pnputil 0x800B0109');
    return step('answer', k, '', '');
  };
  const SIZES = [[1920, 1080], [2560, 1440], [1280, 720], [540, 1200], [1179, 2556], [1700, 1000]];
  const acts = [['on', true], ['on', true], ['on', false], ['find'], ['restart'], ['view'], ['check'], ['install'], ['remove'], () => ['size', ...pick(...SIZES)], () => ['mode', ...pick(...SIZES)],
    ...many(3, () => () => ['extras', many(int(0, 3), (k) => ({ slot: k + 1, ...(([width, height]) => ({ width, height }))(pick(...SIZES.slice(0, 3))) }))])];
  await step('check');
  for (let n = int(20, 70); n > 0; n--) {
    const open = [...w.asked.entries()];
    if (open.length && r() < 0.85) await reply(...(r() < 0.85 ? open[0] : pick(...open)));
    else if (w.timers.length && r() < 0.75) await step('tick', pick(500, 500, 1000, 6000, 21000));
    else { const a = pick(...acts); await step(...(typeof a === 'function' ? a() : a)); }
  }
  if (r() < 0.5) await step('shutdown');
  await step('view');
}
(async () => {
  for (let k = 0; k < count; k++) await pc();
  T.compare(process.argv[2], lines, want, (l) => l);
  for (const k of ['turned true: true', 'turned true: false', 'turned false: true', 'The virtual monitor didn’t appear', 'extras', 'write', 'fetch https', 'Installing the display driver failed', 'The administrator prompt was declined'])
    if (!Object.keys(seen).some((v) => v.startsWith(k))) { console.error(`never: ${k}`); process.exit(1); }
  console.log(`vddwin: ok, ${count} PCs, ${lines.length} steps (seed ${seed})${process.env.SEEN ? JSON.stringify(seen) : ''}`);
})();
