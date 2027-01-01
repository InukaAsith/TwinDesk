// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files dragged to the edge, slowly and thrown (DropEdge.cs), with Windows' own drag and drop: each has to cross once, with
// its files, and be let go over there. After windows-helper\build.cmd: node windows-helper/test/edge-drag.js
// It takes the mouse: for a PC nobody is at (the Native release's run).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const bin = path.join(__dirname, '..', 'bin');
const drag = path.join(os.tmpdir(), 'EdgeDrag.exe');
execFileSync(path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', `/out:${drag}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', path.join(__dirname, 'EdgeDrag.cs')], { stdio: 'inherit' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;

async function one(multi, side, name, start, steps, hold) {
  const h = spawn(path.join(bin, `macshare-winhelper${multi ? '-multi' : ''}.exe`), [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const events = [], began = Date.now(), times = [], note = (who, x) => { for (const l of String(x).split(/\r?\n/)) if (l.trim()) times.push(`${String(Date.now() - began).padStart(5)} ${who} ${l.slice(0, 200)}`); }; // what came when, for a wrong one
  let buf = '', log = '';
  h.stderr.on('data', (d) => { log += d; note('helper', d); });
  h.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.event) { events.push(m); note('event', JSON.stringify(m)); } } });
  const send = (cmd, a = {}) => h.stdin.write(JSON.stringify({ ...a, cmd }) + '\n');
  for (const end = Date.now() + 8000; Date.now() < end && !events.some((e) => e.event === 'ready');) await sleep(20);
  send('kvmConfig', { ...(multi ? { sides: ['left', 'right', 'top'], dragSides: ['left', 'right'] } : { side }), resistancePx: 120, hotkey: 'AltRight', driveOther: true, keyboard: true, deadmanMs: 6000, dragFiles: true, flash: false });
  await sleep(300);
  let said = '';
  const d = spawn(drag, [side, start, steps, hold].map(String), { stdio: ['ignore', 'pipe', 'inherit'] });
  d.stdout.on('data', (x) => { said += x; note('hand', x); });
  const stop = setTimeout(() => d.kill(), 15000);
  await new Promise((r) => d.on('exit', r));
  clearTimeout(stop);
  await sleep(200);
  const hung = /let go, (\d+) ms/.exec(said), when = (x) => parseInt(times.find((t) => t.includes(x)) || 'x', 10); // a hook that doesn't answer holds the mouse up
  const edges = events.filter((e) => e.event === 'edge'), ups = events.map((e, i) => (e.event === 'ev' && e.ev.t === 'k.mu' && e.ev.b === 0 ? i : -1)).filter((i) => i >= 0);
  const files = edges[0] && edges[0].drag ? edges[0].drag.paths.map((f) => path.win32.basename(f)).join() : '';
  const ok = edges.length === 1 && files === 'a b.txt,c.txt' && ups.length === 1 && ups[0] > events.indexOf(edges[0]) && edges[0].side === side && !!hung && Number(hung[1]) < 200
    && (hold < 400 || when('"event":"edge"') < when('hand let go')); // held there long enough: it crosses before it's let go
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${multi ? 'several devices' : 'one device'}, ${side}: ${name}${ok ? '' : `\n  crossed ${edges.length} (${files}), let go ${ups.length}; ${said.trim().replace(/\r?\n/g, '; ')}\n${log.split(/\r?\n/).filter((l) => /drag/.test(l)).slice(-12).map((l) => '  ' + l).join('\n')}`}`);
  if (!ok || process.env.TIMES) console.log(times.map((t) => `    ${t}`).join('\n'));
  send('capture', { on: false });
  await sleep(100);
  h.stdin.end();
  await Promise.race([new Promise((r) => h.on('exit', r)), sleep(1500)]);
  h.kill();
}

(async () => {
  for (const [multi, side] of [[false, 'right'], [true, 'left'], [true, 'right']]) {
    await one(multi, side, 'carried there', 20, 60, 400);
    await one(multi, side, 'thrown', 10, 8, 60);
    await one(multi, side, 'thrown, let go as it lands', 10, 8, 8);
    await one(multi, side, 'there before the drag began', 200, 6, 700);
  }
  console.log(bad ? `${bad} wrong` : 'every drag crossed');
  process.exit(bad ? 1 : 0);
})();
