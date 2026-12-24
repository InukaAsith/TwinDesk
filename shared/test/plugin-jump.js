// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.control.kvm.to(id, {display, side, offset}): the landing place, and what each app's jumpTo sends (kvm.take).
'use strict';
const assert = require('assert');
const Module = require('module');
const load = Module._load;
Module._load = function (n, ...a) { return n === 'electron' ? { screen: { on() {}, getAllDisplays: () => [], getPrimaryDisplay: () => null } } : load.call(this, n, ...a); };
const Portals = require('../cursor-portals.js');
const theirs = [{ id: '3', name: 'A', x: 0, y: 0, w: 100, h: 100 }, { id: '4', name: 'B', x: 100, y: 0, w: 100, h: 100 }];

const at = Portals.landing(theirs, { display: '4', side: 'top', offset: 0.5 });
assert.deepStrictEqual(at, { portal: { target: { display: '4', side: 'top', from: 0, to: 1 }, offset: 0.5 }, side: 'top', offset: 0.75 });
assert.strictEqual(Portals.landing(theirs, { display: '3', side: 'left', offset: 9 }).portal.offset, 1, 'kept on the edge');
for (const bad of [null, {}, { display: '9', side: 'top' }, { display: '3', side: 'middle' }]) assert.strictEqual(Portals.landing(theirs, bad), null);
assert.strictEqual(Portals.landing([], { display: '3', side: 'top' }), null, 'nothing known of it');

const kvm = { mouse: true, keyboard: true, driveOther: true, pcSide: 'right', along: null };
for (const os of ['windows', 'linux', 'mac']) {
  for (const mesh of [false, true]) {
    const mod = require(`../../${os}/${mesh ? 'mesh/' : ''}kvm.js`);
    const { prototype: p } = mod.Kvm || mod;
    const did = [];
    const k = {
      mode: 'home', locked: false, cfg: kvm, crossingSide: 'left', partner: null, helper: { send: (c) => did.push(c) }, map: { theirs, peerPortalVersion: 3 }, server: { current: { deviceId: 'b' } },
      hub: { selectedId: 'x', select: () => { did.push('select'); return true; } }, home: () => did.push('home'),
      _peerSession: () => ({ id: 'b' }), _canDrive: () => true, _canDriveTo: (id) => id === 'b', _theirDisplays: () => theirs, _sideOf: () => 'right',
      _take: (w) => did.push(w.where || w), jumpTo: p.jumpTo,
    };
    const last = () => did[did.length - 1];
    const name = `${os} ${mesh ? 'mesh' : 'one'}`;
    assert.strictEqual(k.jumpTo('b'), true, name);
    assert.ok(['left', 'right'].includes(last().side) && last().offset === 0.5 && !last().portal, name);
    assert.strictEqual(k.jumpTo('b', { display: '4', side: 'top', offset: 0.5 }), true, name);
    assert.deepStrictEqual(last(), at, name);
    did.length = 0;
    assert.strictEqual(k.jumpTo('b', { display: 'gone', side: 'top' }), false, name);
    assert.strictEqual(k.jumpTo('c'), false, name);
    k.locked = true;
    assert.strictEqual(k.jumpTo('b'), false, name);
    k.locked = false; k.mode = 'driven';
    k._canDrive = () => false;
    assert.strictEqual(k.jumpTo('b'), false, name);
    assert.deepStrictEqual(did, [], `${name}: nothing sent when it can’t`);
    k.jumpTo('self');
    assert.deepStrictEqual(did, ['home'], name);
  }
}
console.log('plugin-jump: ok');
