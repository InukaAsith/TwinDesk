// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's contacts and calls (ancsbook.js), and what its app is told (ancsapp.js).
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { AncsBook, parse } = require('../ancsbook.js');
const { AncsApp } = require('../ancsapp.js');

const pb = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Amma\\, home', 'N:;Amma;;;', 'TEL;TYPE=CELL:+94 77 123 4567', 'item1.TEL;TYPE="HOME,VOICE":011 234', '  5678', 'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'FN:', 'N:Perera;Sam;;;', 'TEL:0711111111', 'END:VCARD', 'BEGIN:VCARD', 'FN:No number', 'END:VCARD'].join('\r\n');
const call = (type, at, tel) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:\r\nN:\r\nTEL:${tel}\r\nX-IRMC-CALL-DATETIME;${type}:${at}\r\nEND:VCARD\r\n`;
const c = parse(pb);
assert.strictEqual(c[0].name, 'Amma, home');
assert.deepStrictEqual(c[0].numbers, [{ n: '+94 77 123 4567', label: 'mobile' }, { n: '011 234 5678', label: 'home' }]);
assert.strictEqual(c[1].name, 'Sam Perera');
assert.deepStrictEqual(parse(call('TYPE=MISSED', '20261227T101112Z', '1234567')).map((x) => [x.type, x.at]), [['missed', Date.UTC(2026, 11, 27, 10, 11, 12)]]);
assert.strictEqual(parse(call('MISSED', '20261227T100000+0530', '1234567'))[0].at, Date.UTC(2026, 11, 27, 4, 30), 'an offset is not the computer\'s own time');
assert.strictEqual(parse(call('MISSED', '20261227T100000-0500', '1234567'))[0].at, Date.UTC(2026, 11, 27, 15, 0));
for (const bad of ['20261340T999999Z', '20260230T100000', '20261227T246000+0530', '20261227T100000+1560']) assert.strictEqual(parse(call('MISSED', bad, '1234567'))[0].at, 0, bad);

const helper = new EventEmitter();
const sent = [];
helper.send = (cmd, a) => sent.push([cmd, a.what]);
let allowed = false;
const book = new AncsBook({ helper, name: () => 'iPhone', allowed: () => allowed, allow: (v) => { allowed = v; } });
const say = (e, m) => helper.emit('event', e, m);
book.linked();
assert.strictEqual(sent.length, 0, 'not before the iPhone allowed it once');
book.pull();
assert.deepStrictEqual(sent, [['pbapPull', 'pb'], ['pbapPull', 'cch']]);
say('pbap.failed', { what: 'pb', why: 'refused' }); say('pbap.failed', { what: 'cch', why: 'refused' });
assert.deepStrictEqual([book.state, allowed], ['refused', false]);
book.pull();
say('pbap.data', { what: 'pb', text: pb.slice(0, 60) }); say('pbap.data', { what: 'pb', text: pb.slice(60) }); say('pbap.done', { what: 'pb' });
assert.strictEqual(book.state, 'reading');
say('pbap.data', { what: 'cch', text: call('RECEIVED', '20261227T100000', '0771234567') + call('DIALED', '20261226T090000', '999') }); say('pbap.done', { what: 'cch' });
assert.deepStrictEqual([book.state, allowed, book.contacts.length, book.calls.length], ['ok', true, 2, 2]);
assert.strictEqual(book.nameOf('0771234567'), 'Amma, home', 'a local number is the international one');
assert.strictEqual(book.nameOf('119'), '');
{ // two numbers sharing their last nine digits are different people
  const h2 = new EventEmitter(); h2.send = () => {};
  const b2 = new AncsBook({ helper: h2, name: () => 'iPhone', allowed: () => true, allow: () => {} });
  const pb2 = ['BEGIN:VCARD', 'FN:Asha', 'TEL:+91 98765 43210', 'END:VCARD', 'BEGIN:VCARD', 'FN:Bala', 'TEL:+91 88765 43210', 'END:VCARD'].join('\r\n');
  b2.pull();
  h2.emit('event', 'pbap.data', { what: 'pb', text: pb2 }); h2.emit('event', 'pbap.done', { what: 'pb' }); h2.emit('event', 'pbap.done', { what: 'cch' });
  assert.strictEqual(b2.nameOf('+919876543210'), 'Asha');
  assert.strictEqual(b2.nameOf('9876543210'), 'Asha');
  assert.strictEqual(b2.nameOf('+918876543210'), 'Bala');
  assert.strictEqual(b2.nameOf('876543210'), '', 'only the shared nine: nobody, not the wrong one');
}
const at = new Date(2026, 11, 27, 10, 0, 20).getTime();
const m = book.merge([{ type: 'in', name: '', number: '+94771234567', at, dur: 60, app: '' }]);
assert.deepStrictEqual(m.map((x) => [x.name, x.dur]), [['Amma, home', 60], ['', 0]], 'the same call once, with its length and name');
sent.length = 0; book.pull(); assert.strictEqual(sent.length, 0, 'fresh: not read again');

{ // the app: only the iPhone it is
  const server = new EventEmitter(); const out = [];
  server.send = (ctx, x) => out.push([ctx.deviceId, x]);
  let paired = [{ id: 'a', os: P.OS.IOS, name: 'One' }];
  const ancs = { addr: 'aabbccddeeff', linked: true, log: { stamp: 3 }, book: null, view: () => ({ name: 'Two' }), act: (r) => (r.do === 'log' ? { calls: [{ type: 'in', name: 'Sam', at: 1, dur: 0 }], threads: [] } : undefined) };
  const app = new AncsApp({ ancs, server, paired: () => paired, mode: () => 'hybrid' });
  const a = { os: P.OS.IOS, deviceId: 'a' }; const b = { os: P.OS.IOS, deviceId: 'b' };
  server.emit('client', { os: P.OS.ANDROID, deviceId: 'x' });
  server.emit('client', a);
  app.tell();
  assert.deepStrictEqual(out, [['a', { t: 'ancs.state', mode: 'hybrid', on: true, stamp: 3 }]], 'once, until it changes');
  server.emit('t:ancs.ask', { do: 'log' }, a);
  assert.strictEqual(out[1][1].calls[0].name, 'Sam');
  paired = [...paired, { id: 'b', os: P.OS.IOS, name: 'Two' }];
  out.length = 0;
  server.emit('client', b);
  assert.deepStrictEqual(out.map(([id, x]) => [id, x.on]), [['a', false], ['b', true]], 'with two paired, the one of that name');
  out.length = 0;
  server.emit('t:ancs.ask', { do: 'log' }, a);
  assert.strictEqual(out.length, 0, 'another iPhone never gets the lists');
}
console.log('ancs book: ok');
