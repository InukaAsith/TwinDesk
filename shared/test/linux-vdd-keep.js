// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Extend on GNOME leaves the other monitors as they were (linux/vdd.js KEEP, #758): run in Python with
// GetCurrentState's answers. Without Python here, only that the script is in the one it runs in.
'use strict';
const assert = require('assert');
const { spawnSync } = require('child_process');
const { KEEP, VIRTUAL } = require('../../linux/vdd.js').PY;

assert.ok(VIRTUAL.includes(KEEP) && VIRTUAL.indexOf('keep()\n        try:') > 0);
const py = ['python3', 'python'].find((c) => /^Python 3/.test((spawnSync(c, ['--version'], { encoding: 'utf8' }).stdout) || ''));
if (!py) { console.log('linux-vdd-keep: no Python, skipped'); process.exit(0); }

const T = `
import ast, json, sys
${KEEP}
ast.parse(sys.stdin.read())
def mode(i, w, h): return (i, w, h, 60.0, 1.0, [1.0], {'is-current': True})
def mon(c, vendor, w, h): return ((c, vendor, 'p', 's'), [mode(c + '-m', w, h)], {})
def lm(c, x, y, s, primary=False, t=0): return (x, y, s, t, primary, [(c, 'v', 'p', 's')], {})
L = {'layout-mode': 1}
P = {'layout-mode': 2, 'global-scale-required': True}
A, V = mon('eDP-1', 'BOE', 2560, 1600), mon('Meta-0', 'MetaVendor', 1920, 1080)
before = (1, [A], [lm('eDP-1', 0, 0, 1.0, True)], L)
r = {}
r['scale'] = kept(before, (2, [A, V], [lm('eDP-1', 0, 0, 1.33, True), lm('Meta-0', 1925, 0, 1.0)], L))
r['same'] = kept(before, (2, [A, V], [lm('eDP-1', 0, 0, 1.0, True), lm('Meta-0', 2560, 0, 1.0)], L))
r['unplugged'] = kept(before, (2, [V], [lm('Meta-0', 0, 0, 1.0, True)], L))
r['none'] = kept(before, (2, [A], [lm('eDP-1', 0, 0, 1.33, True)], L))
two = (1, [A, mon('DP-1', 'DEL', 1920, 1080)], [lm('eDP-1', 1080, 0, 2.0, True), lm('DP-1', 0, 0, 1.0, False, 1)], L)
r['two'] = kept(two, (2, two[1] + [V], [lm('eDP-1', 0, 0, 1.0, True), lm('DP-1', 2560, 0, 1.0), lm('Meta-0', 4480, 0, 1.0)], L))
r['physical'] = kept((1, [A], [lm('eDP-1', 0, 0, 2.0, True)], P), (2, [A, V], [lm('eDP-1', 0, 0, 1.0, True), lm('Meta-0', 2560, 0, 1.0)], P))
print(json.dumps(r))
`;
const o = spawnSync(py, ['-c', T], { input: VIRTUAL, encoding: 'utf8' });
assert.strictEqual(o.status, 0, o.stderr);
const r = JSON.parse(o.stdout);
const main = [0, 0, 1, 0, true, [['eDP-1', 'eDP-1-m', {}]]];
assert.deepStrictEqual(r.scale, [main, [2560, 0, 1, 0, false, [['Meta-0', 'Meta-0-m', {}]]]], '100% again, the new one on the right');
assert.strictEqual(r.same, null);
assert.strictEqual(r.unplugged, null);
assert.strictEqual(r.none, null);
assert.deepStrictEqual(r.two.map((l) => l.slice(0, 5)), [[1080, 0, 2, 0, true], [0, 0, 1, 1, false], [2360, 0, 1, 0, false]], 'a turned monitor and its place');
assert.deepStrictEqual(r.physical.map((l) => l.slice(0, 3)), [[0, 0, 2], [2560, 0, 2]], 'one scale for all where the desktop needs it');
console.log('linux-vdd-keep ok');
