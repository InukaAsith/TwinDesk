// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const { soloLink } = require('../../../shared/rezume-solo.js');
const { EventEmitter } = require('events');
const assert = require('assert');
const { spawnSync } = require('child_process');
const [, , exe, count = 200, seed = 1] = process.argv;
let n = +seed;
const rand = max => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) >>> 8) % max;
const devices = { a: { os: 'linux', name: 'Desk' }, b: { os: 'darwin', name: '' }, c: { os: 'android', name: 'Phone' }, d: { os: 'ios', name: '' } };
const ids = Object.keys(devices);
function scene() {
  let c = [];
  const steps = Array.from({ length: 48 }, (_, now) => {
    const d = ids[rand(4)], a = rand(5);
    if (!a && !c.includes(d)) c = c.concat(d);
    if (a === 1) c = c.filter(k => k !== d);
    return { d: a === 2 && !rand(4) ? '' : d, a, c, now, m: { t: 'rz.partner', on: [false, true, true, 1][rand(4)], again: !!rand(2), at: [null, '4', now, now - 8, now + 2][rand(5)] } };
  });
  return { devices, steps, partner: !!rand(5) };
}
function play({ steps, partner }) {
  const bus = new EventEmitter();
  let events, saved, c;
  bus.onPeer = bus.on;
  bus.connectedIds = () => c;
  bus.send = (...args) => events.push(args);
  const s = soloLink({ bus, sessions: new Map(ids.map(k => [k, { ...devices[k], peerOs: devices[k].os }])),
    partner: partner && { get: () => saved, set: v => { saved = v; events.push(['save', v]); } } });
  s.link.welcome(() => events.push('up'));
  s.link.closed(() => events.push('down'));
  return steps.map(step => {
    const { a, d, m, now } = step;
    Date.now = () => now;
    c = step.c;
    events = [];
    [() => bus.emit('welcome', d), () => bus.emit('closed', d), () => s.choose(d), () => bus.emit(m.t, m, d), () => s.link.send(m)][a]();
    return [events, s.id() || '', s.blocked(), s.view(), s.link.peer()];
  });
}
const scenes = Array.from({ length: +count }, scene);
const r = spawnSync(exe, [], { input: scenes.map(x => JSON.stringify(x)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 128 << 20 });
assert.strictEqual(r.status, 0, r.stderr || String(r.error));
const lines = r.stdout.trim().split('\n');
assert.strictEqual(lines.length, scenes.length);
scenes.forEach((x, i) => assert.deepStrictEqual(JSON.parse(lines[i]), play(x), 'scene ' + i));
console.log('ReZume partners: ' + count + ' scenes the same, seed ' + seed);
