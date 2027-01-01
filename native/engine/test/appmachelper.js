// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Mac's helper is asked to watch and to draw (appmachelper.h) against today's app: the watch of ReZume as mac/main.js and
// mac/mesh/main.js have it, shared/usbadb.js' watch and shared/crossanim.js, with made-up events, answers, ends and restarts.
// node appmachelper.js <program> [scenes] [seed]
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), path = require('path');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..'), [, , exe, count = 3000, seed = 11] = process.argv;
let n = +seed;
const rnd = (m) => (n = (n * 48271) % 2147483647) % m, pick = (l) => l[rnd(l.length)];
const turn = () => new Promise((ok) => setImmediate(ok));
const copy = (x) => JSON.parse(JSON.stringify(x));
const watchOf = (file) => { // the (() => { … })() after `watch:`
  const s = fs.readFileSync(path.join(ROOT, file), 'utf8'), at = s.indexOf('watch: (() => {\n'), end = s.indexOf('\n      })(),', at);
  const code = s.slice(at + 7, end) + '\n      })()';
  assert(at > 0 && end > at && /frontWatch/.test(code) && code.length < 1200, `${file}: no watch`);
  return new Function('svc', `return ${code};`);
};
const watches = ['mac/main.js', 'mac/mesh/main.js'].map(watchOf);
const USB = require.resolve('../../../shared/usbadb.js'), { CrossAnim } = require('../../../shared/crossanim.js');
const CLIP = { html: '<p>x', ms: 300, size: 200 };

async function today(c, watchOf1) {
  const said = [], waiting = [];
  const helper = Object.assign(new EventEmitter(), {
    proc: c.up ? {} : null,
    send: (cmd, args) => { said.push(['send', cmd, copy(args)]); return true; },
    request: (cmd, args, ms = 3000) => { said.push(['request', cmd, copy(args), ms]); return new Promise((ok, no) => waiting.push([ok, no])); },
  });
  delete require.cache[USB];
  const usb = require(USB), watch = watchOf1({ helper });
  usb.on('change', (on) => said.push(['cable', on]));
  usb.watch(helper);
  const anim = new CrossAnim({ d: { helper } });
  let k = 0;
  for (const [what, a, b] of c.steps) {
    said.push(what);
    if (what === 'watch') { const me = ++k; watch.start(() => said.push(['changed', me])).then((ax) => said.push(['watched', me, ax === true]), () => said.push(['watched', me, false])); }
    else if (what === 'unwatch') watch.stop();
    else if (what === 'anim') { anim.anim = a; anim._tell(); }
    else if (what === 'event') helper.emit('event', a, b);
    else if (what === 'ready') helper.emit('ready');
    else if (what === 'exit') helper.emit('exit');
    else if (what === 'answer' && waiting.length) { const [ok, no] = waiting.shift(); a ? no(new Error(a)) : ok(b); }
    await turn();
  }
  return said;
}
const scene = () => {
  const steps = [];
  for (let k = 4 + rnd(24); k > 0; k--) steps.push(pick([
    () => ['watch'], () => ['watch'], () => ['unwatch'], () => ['ready'], () => ['ready'], () => ['exit'],
    () => ['anim', pick([null, { leave: CLIP, arrive: CLIP }])],
    () => ['event', 'front', pick([{}, { who: 'plugins' }])], () => ['event', 'front', {}],
    () => ['event', 'usbAdb', pick([{ present: true }, { present: false }, {}])], () => ['event', pick(['drag', 'notif', 'sys']), {}],
    () => ['answer', '', pick([{ ax: true }, { ax: false }, { present: true }, { present: false }, {}])],
    () => ['answer', '', pick([{ ax: true, present: true }, {}])], () => ['answer', pick(['unknown cmd', 'helper exited']), {}],
  ])());
  return { up: rnd(2) === 0, steps };
};

(async () => {
  const all = Array.from({ length: +count }, scene);
  const r = cp.spawnSync(exe, { input: all.map((c) => JSON.stringify(c)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28, timeout: 50000 });
  assert.strictEqual(r.status, 0, r.stderr || r.signal);
  const got = r.stdout.trim().split('\n');
  const seen = {};
  for (const [k, c] of all.entries()) {
    const want = await today(c, watches[k % 2]);
    for (const x of want) if (Array.isArray(x)) { const w = x[0] === 'request' || x[0] === 'send' ? x[1] : x[0]; seen[w] = (seen[w] || 0) + 1; }
    assert.deepStrictEqual(JSON.parse(got[k]), want, `scene ${k}: ${JSON.stringify(c)}`);
  }
  for (const w of ['frontWatch', 'usbWatch', 'crossAnim', 'changed', 'watched', 'cable']) assert(seen[w] > 20, `too few ${w}`);
  console.log(`the Mac's helper: ${all.length} scenes the same as today's (${Object.entries(seen).map(([a, b]) => `${a} ${b}`).join(', ')})`);
})().catch((e) => { console.error(e.message); process.exit(1); });
