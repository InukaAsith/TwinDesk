// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick on Wayland (linux/flick-layer.js) without a screen: what its helper is told and when, one that dies or isn't there, and
// what the real one (linux-helper/build.sh; FLICK_BIN for another) makes of bad messages. Run: node linux/test/flick-layer.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { FlickLayer, check } = require('../flick-layer.js');
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f) => { for (let i = 0; i < 200 && !f(); i++) await tick(10); assert(f(), String(f)); };

// A helper that writes down what it's told, says "done" late of the one before, and of this one after an `off`, and dies of kind DIE.
const FAKE = `let id; require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l);
  require('fs').appendFileSync(process.argv[1], l + '\\n'); if (m.kind0 === 'DIE') process.exit(3); if (m.id) { console.log('done ' + (m.id - 1)); id = m.id; } if (m.do === 'off') console.log('done ' + id); }).on('close', () => process.exit(0));`;

(async () => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'flick-'));
  const out = path.join(dir, 'told'), logs = [];
  const told = () => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const make = (o) => new FlickLayer({ bin: process.execPath, args: ['-e', FAKE, out], linger: 80, log: (m) => logs.push(m), ...o });
  try {
    let w = make();
    await w.show({ do: 'at', at: 0.2 }); await w.show({ do: 'go' });
    assert.equal(w.p, null, 'about nothing: not started');
    await w.show({ do: 'hold', side: 'right', at: 0.5, count: 2, leaving: false, files: [{ name: 'secret.txt', dir: false }, { name: 'd', dir: true }] }, { id: 'plugin' });
    assert.equal(w.holding, true);
    await w.show({ do: 'at', at: 0.6 });
    await w.show({ do: 'pics', files: [{ name: 'secret.txt', dir: false, thumb: 'AAAA' }] });
    await w.show({ do: 'off' });
    assert.equal(w.holding, false);
    await w.show({ do: 'at', at: 0.7 }); // over: not said
    await until(() => told().length === 4);
    assert.deepEqual(told().map((m) => m.do), ['hold', 'at', 'pics', 'off']);
    assert.deepEqual([told()[0].kind0, told()[0].dir1, told()[2].thumb0], ['TXT', true, 'AAAA']);
    assert(!JSON.stringify(told()).includes('secret'), 'no names');
    await until(() => !w.p);
    assert.deepEqual(logs, [], 'it went by itself after the animation');

    // The next one before it's gone: the same helper. close(): it goes.
    w = make();
    const go = { do: 'go', side: 'left', at: 0.5, count: 1, files: [] };
    await w.show(go);
    const p = w.p;
    await w.show({ do: 'off' });
    await until(() => !w.e);
    await w.show(go);
    await tick(150);
    assert(w.e, 'a late word of the one before');
    assert.equal(w.p, p, 'not taken away in the middle of it');
    w.close();
    await until(() => p.exitCode === 0);

    // Dies, or isn't there: said once, and not started again.
    w = make();
    await w.show({ ...go, files: [{ name: 'a.die', dir: false }] });
    await until(() => w.broken);
    await w.show(go);
    assert.equal(w.p, null);
    w = make({ bin: path.join(dir, 'none') });
    await w.show(go);
    await until(() => w.broken);
    assert.equal(logs.length, 2);
    assert.equal(await check(path.join(dir, 'none')), false);

    const bin = process.env.FLICK_BIN || path.join(__dirname, '..', '..', 'linux-helper', 'bin', 'twindesk-flick');
    if (!fs.existsSync(bin)) return void console.log('flick-layer: ok (without the helper: not built)');
    const jpeg = '/9j/' + 'A'.repeat(2000); // starts as one, and isn't
    const cases = [
      ['{"do":"hold","side":"left","at":0.25,"count":7,"files":1,"kind0":"tx/t"}', 'hold side=0 at=0.25 count=7 files=1 pics=0 kind=TXT'],
      ['{"do":"go"}', 'go side=-1 at=0.50 count=1 files=0 pics=0 kind='],
      ['{"do":"go","side":"top","at":1e999,"count":-5,"files":99,"thumb0":"!!","thumb1":"' + jpeg + '","thumb2":7}', 'go side=2 at=0.50 count=1 files=3 pics=0 kind='],
      ['{"do":"pics","files":1,"thumb0":"' + 'A'.repeat(70000) + '"}', 'pics side=-1 at=0.50 count=1 files=1 pics=0 kind='],
      ['{"do":"hold"}', '-'], ['{"do":"hold","side":"up"}', '-'], ['{"do":7}', '-'], ['nonsense', '-'], ['{"do":"go"', '-'], ['{'.repeat(5000), '-'], ['"\\u12', '-'], ['{"a":"\\', '-'],
      ['x'.repeat(500000), null], // too long: nothing said, and the next one is read
      ['{"do":"off"}', 'off side=-1 at=0.50 count=1 files=0 pics=0 kind='],
    ];
    const r = spawnSync(bin, ['--parse'], { input: cases.map((c) => c[0]).join('\n') + '\n', encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split('\n'), cases.map((c) => c[1]).filter((x) => x !== null));
    console.log('flick-layer: ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((err) => { console.error(err); process.exit(1); });
