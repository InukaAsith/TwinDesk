// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The engine by itself (engine.cpp), as a person would try it: another device (screen/test/both.cpp) pairs, says yes to the
// code, sees the screen and clicks on it, goes away and comes back. The helper here only writes down what it's told.
// node engine.js <engine> <both-test> <tdscreen>   Linux: under xvfb-run.
'use strict';

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [engine, both, tdscreen] = process.argv.slice(2).map((p) => path.resolve(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine ')), told = path.join(dir, 'told');
const helper = path.join(dir, 'helper');
fs.writeFileSync(helper, `#!/bin/sh\necho '{"event":"ready"}'\nexec cat >>'${told}'\n`, { mode: 0o755 });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 20000) => { for (const end = Date.now() + ms; ; await sleep(20)) { const x = fn(); if (x) return x; if (Date.now() > end) throw new Error(`never ${what}\n${said.join('')}\n${heard.slice(-15).map((m) => JSON.stringify(m)).join('\n')}`); } };
const said = [], heard = [], running = [];
process.on('exit', () => { for (const p of running) p.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
const start = () => {
  const p = cp.spawn(engine, [`data=${dir}`, `screen=${tdscreen}`, `helper=${helper}`, 'tcp=0', 'udp=47931', 'name=Tried']);
  running.push(p);
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => said.push(String(d)));
  return p;
};
const text = () => said.join('');

(async () => {
  let e = start();
  const port = Number((await until('ready', () => /port (\d+)\)/.exec(text())))[1]);
  const g = cp.spawn(both, ['guest', '-', tdscreen], { stdio: ['pipe', 'pipe', 'inherit'] });
  running.push(g);
  require('readline').createInterface({ input: g.stdout }).on('line', (l) => heard.push(JSON.parse(l)));
  const op = (o, m) => g.stdin.write(`${JSON.stringify({ op: o, ...m })}\n`);
  op('pair', { port });
  const code = (await until('a code', () => /both: (\d{6})/.exec(text())))[1];
  await until('the same code there', () => heard.some((m) => m[0] === 'pair' && m[2] === code));
  op('confirm'); e.stdin.write('\n');
  await until('connected', () => heard.some((m) => m[0] === 'connected') && /Connected: Guest, with TdStream/.test(text()));
  console.log('ok   paired, with the same code on both');

  op('open');
  await until('its state', () => heard.some((m) => m[0] === 'sent' && m[1].t === 'screen.ctl' && m[1].share));
  await until('the picture', () => heard.some((m) => m[0] === 'view' && m[1].in && m[1].in.width > 0));
  await until('said so', () => /Screen: mirror live, H.26[45]/.test(text()));
  console.log('ok   its screen, through TdStream');
  op('close');
  await until('stopped', () => /Screen: \w+ off/.test(text().split('live').pop()));
  assert.ok(fs.readFileSync(told, 'utf8') !== undefined);

  op('disconnect');
  await until('gone', () => /Disconnected: Guest/.test(text()));
  e.stdin.write('q\n');
  await until('ended', () => e.exitCode !== null);
  assert.strictEqual(e.exitCode, 0, text());
  const before = ['device.json', 'paired.json'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  said.length = 0; e = start();
  await until('ready again', () => /port (\d+)\)/.exec(text()));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'device.json'), 'utf8'), before[0]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'paired.json'), 'utf8')).length, JSON.parse(before[1]).length);
  e.stdin.end();
  await until('ended with its input', () => e.exitCode !== null);
  console.log('ok   it ends clean, and knows the device the next time');
  process.exit(0);
})().catch((x) => { console.error('FAIL', x.message); process.exit(1); });
