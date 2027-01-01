// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const seed = Number(process.argv[3] || 247916);
const { w, say, clock, tick, fresh, pick, int, compare } = require('./pretend')(seed);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drag-'));
process.env.TMPDIR = root;
process.env.HOME = root;
const { DragIn } = require('../../../mac/dragin.js');
const lines = [], want = [], log = console.log;
console.log = () => {};
clock();
async function run(steps, edge = true, accept = true) {
  fresh();
  const server = new EventEmitter(), helper = new EventEmitter();
  server.sendToClient = m => say('send', m);
  helper.send = (cmd, m) => say(cmd, m);
  helper.request = async (cmd, m = {}) => say(cmd, m);
  const d = new DragIn({ server, helper, getSettings: () => ({ files: { dragEdge: edge, acceptDrops: accept } }),
    remember: m => say('remember', m.name, m.path || '', m.size, m.error || '') });
  d.onStarted = () => say('started');
  d.onAbort = id => say('abort', id);
  d.replayOffer = m => say('replay', m);
  for (const [op, m, ok] of steps) {
    if (op === 'start') server.emit('t:drag.start', m);
    else if (op === 'drive') d.isDriven = () => true, d.onDriven();
    else if (op === 'home') d.expectHome();
    else if (op === 'hold') say('hold', d.holdOffer(m));
    else if (op === 'tick') await tick(m);
    else if (op === 'cancel') d.cancel();
    else if (op === 'gone') helper.emit('exit');
    else if (op === 'offer') {
      const p = d.tmpFor(m);
      say('offer', !!p);
      if (p) fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, 'test');
    } else if (op === 'arrive') d.arrived(m, ok);
    else helper.emit('event', op, m);
    say('state', d.dragging ? d.cur.id : '', d.arming);
  }
  lines.push(JSON.stringify([root, edge, accept, steps]));
  want.push(w.log);
}
(async () => {
  for (let i = 0; i < 450; i++) {
    const drag = 'd' + i, f = { drag, id: 'x', rel: 'A/café', size: 4 };
    const m = { drag, items: [{ name: 'A', dir: true }], list: [f], dirs: ['A', 'A/empty'] };
    const start = ['start', m], hold = ['hold', f], drive = ['drive'];
    if (i === 0) m.list = Array(10001).fill(f);
    else if (i < 100) m.list.push({ rel: pick(['A/Café', 'A/café', 'A/../b', 'A/./x', 'A/xx:y', 'A//b', 'A/\\', 'A/' + 'b'.repeat(256), 'A/' + 'x/'.repeat(31) + 'z', 'A/café', 'B/other']), size: 1 });
    else if (i < 130) f.size = pick([-1, 17592186044417, 'nan']);
    const steps = pick([[start, hold, ['tick', pick([1499, 1500])], drive], [drive, start], [['home'], ['tick', pick([2999, 3000])], start, hold, drive]]);
    const write = ['dragWrite', { drag, index: 0, path: root + '/out/' + i }];
    const arrive = ['arrive', f, int(0, 4) > 0], ended = ['dragEnded', { drag, result: 'dropped' }];
    steps.push(['dragStarted', { drag }], ['offer', f], ['offer', f], ...pick([
      [ended, write, arrive], [arrive, write, ended], [ended, ['tick', 120000]], [['cancel']],
      [['gone']], [['dragEnded', { drag, result: 'none' }]], [write, ['cancel'], arrive],
      [['dragWrite', { drag, index: 1, path: '/bad' }], ['gone']]
    ]));
    await run(steps, i < 130 || int(0, 15) !== 0, i < 130 || int(0, 12) !== 0);
  }
  fs.rmSync(root + '/out', { recursive: true, force: true });
  compare(process.argv[2], lines, want);
  log('Mac drag receiver, seed ' + seed + ': ' + lines.length + ' scripts matched');
})().finally(() => fs.rmSync(root, { recursive: true, force: true }));
