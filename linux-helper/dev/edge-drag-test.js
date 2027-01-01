// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files dragged to the edge, slowly and thrown (drop.c, X11): each has to cross once, with its files, and let go over there.
// `Xvfb :3 -screen 0 1920x1080x24 &`, then `DISPLAY=:3 node linux-helper/dev/edge-drag-test.js [the helper's folder]`.
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const bin = path.join(__dirname, '..', 'bin');
const from = process.argv[2] || bin;
for (const [n, libs] of [['xt', ['-lX11', '-lXtst']], ['dnd', ['-lX11']]]) execFileSync('gcc', ['-O2', '-o', path.join(bin, n), path.join(__dirname, n + '.c'), ...libs]);
const env = { ...process.env, DISPLAY: process.env.DISPLAY || ':3', MACSHARE_HELPER_TEST_XTEST: '1' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;

// how: start (the drag begins so long after the press), answer (its files come so long after they're asked for), steps
// (moves to the edge, 8 ms apart), hold (held at the edge so long), push (pressed on against it meanwhile).
async function one(multi, side, name, how) {
  const h = spawn(path.join(from, 'macshare-linuxhelper' + (multi ? '-multi' : '')), [], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  const events = [];
  let buf = '';
  h.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.event) events.push(m); } });
  const send = (cmd, a = {}) => h.stdin.write(JSON.stringify({ ...a, cmd }) + '\n');
  await sleep(150);
  send('kvmConfig', { side: multi ? 'left' : side, ...(multi ? { sideList: 'left,right,top', dragSideList: 'left,right' } : {}), resistancePx: 120, hotkey: 'AltRight', driveOther: true, keyboard: true, deadmanMs: 4000, dragFiles: true });
  const d = spawn(path.join(bin, 'dnd'), ['900', '500', String(how.start), String(how.answer)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  d.stdout.on('data', (x) => { said += x; });
  await sleep(120);
  const to = side === 'left' ? 0 : 1919, at = (k) => Math.round(930 + (to - 930) * k / how.steps);
  const moves = ['move', 930, 530, 'sleep', 30, 'down', 1];
  for (let k = 1; k <= how.steps; k++) moves.push('move', at(k), 530, 'sleep', 8);
  if (how.push) for (let t = 0; t < how.hold; t += 10) moves.push('rel', side === 'left' ? -10 : 10, 0, 'sleep', 10); else moves.push('sleep', how.hold);
  moves.push('up', 1);
  await new Promise((r) => spawn(path.join(bin, 'xt'), moves.map(String), { env, stdio: 'inherit' }).on('exit', r));
  await sleep(1300);
  const edges = events.filter((e) => e.event === 'edge'), ups = events.map((e, i) => (e.event === 'ev' && e.ev.t === 'k.mu' && e.ev.b === 0 ? i : -1)).filter((i) => i >= 0);
  const files = edges[0] && edges[0].drag && edges[0].drag.paths.join();
  const ok = edges.length === 1 && files === '/tmp/a b.txt,/tmp/c.txt' && ups.length === 1 && ups[0] > events.indexOf(edges[0]) && (!multi || edges[0].side === side) && /finished 1/.test(said);
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${multi ? 'several devices' : 'one device'}, ${side}: ${name}${ok ? '' : `  crossed ${edges.length}, let go ${ups.length}, the drag: ${said.trim().split('\n').join(' ')}`}`);
  h.stdin.end(); h.kill(); d.kill();
  await sleep(80);
}

(async () => {
  for (const [multi, side] of [[false, 'right'], [false, 'left'], [true, 'left'], [true, 'right']]) {
    await one(multi, side, 'carried there', { start: 20, answer: 5, steps: 60, hold: 300 });
    await one(multi, side, 'thrown, let go as it lands', { start: 10, answer: 30, steps: 6, hold: 12 });
    await one(multi, side, 'thrown, its files slow to come', { start: 10, answer: 300, steps: 6, hold: 40 });
    await one(multi, side, 'there before the drag began, still', { start: 150, answer: 5, steps: 4, hold: 500 });
    await one(multi, side, 'there before the drag began, pushed on', { start: 150, answer: 5, steps: 4, hold: 500, push: true });
  }
  console.log(bad ? `${bad} wrong` : 'every drag crossed');
  process.exit(bad ? 1 : 0);
})();
