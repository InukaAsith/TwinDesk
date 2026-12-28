// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Answering an iPhone's texts (ancstext.js): to the right person or to nobody.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { AncsText, address, bmessage, sender, time } = require('../ancstext.js');
const { AncsLog, SMS } = require('../ancslog.js');

assert.deepStrictEqual(['+94 77 123-4567', '(503) 555 0101', 'Me@Example.com', 'MyBank', '12345', 'a@b.c\r\nTEL:1', 'x;y@b.co', ''].map(address), ['+94771234567', '5035550101', 'me@example.com', '', '', '', '', '']);
const parts = (m) => { const i = m.indexOf('BEGIN:MSG'); return { msg: m.slice(i, m.indexOf('END:BBODY')), len: +/LENGTH:(\d+)/.exec(m)[1] }; };
const b = bmessage('+94771234567', 'හරි 👍\nEND:MSG\n BEGIN:X');
assert.ok(b.includes('\r\nTEL:+94771234567\r\n') && !/[^\r]\n/.test(b));
assert.strictEqual(parts(b).len, Buffer.byteLength(parts(b).msg), 'LENGTH is bytes, of the whole MSG block');
assert.ok(b.includes('\r\n END:MSG\r\n  BEGIN:X\r\nEND:MSG\r\n'), 'a text can’t end the message early');
assert.ok(bmessage('me@example.com', 'x').includes('EMAIL:7:me@example.com\r\n'));

const at = new Date(2026, 11, 27, 10, 0, 0).getTime();
assert.deepStrictEqual([time('20261227T100000'), time('20261227T100000Z'), time('20261227T100000+0530'), time('x')], [at, Date.UTC(2026, 11, 27, 10), Date.UTC(2026, 11, 27, 4, 30), 0]);
for (const bad of ['20261340T999999Z', '20260230T100000', '20261227T100000+1560']) assert.strictEqual(time(bad), 0, bad);
const it = (who, from, text, t = '20261227T100005') => ({ who, from, text, at: t });
const last = { text: 'On my way', at };
assert.strictEqual(sender([it('Amma', '0771234567', 'On  my way'), it('Amma', '+94771234567', 'On my way'), it('Sam', '0711111111', 'On my way')], 'Amma', last), '+94771234567', 'one person, written two ways');
assert.strictEqual(sender([it('Sam', '0711111111', 'On my way')], 'Amma', last), '', 'the same words from somebody else');
assert.strictEqual(sender([it('Sam', '0711111111', 'On my way', '20261227T100005'), it('Sam', '0722222222', 'On my way', '20261220T100005')], 'Sam', last), '0711111111', 'two with one name: the one of that time');
assert.strictEqual(sender([it('Sam', '0711111111', 'On my way'), it('Sam', '0722222222', 'On my way')], 'Sam', last), '', 'can’t tell: nobody');
assert.strictEqual(sender([it('Sam', '9876543210', 'On my way'), it('Sam', '8876543210', 'On my way')], 'Sam', last), '', 'same last nine digits, two people: nobody');
assert.strictEqual(sender([it('Sam', '+94771234567', 'On my way'), it('Sam', '94771234567', 'On my way')], 'Sam', last), '94771234567', 'one person, with and without the plus');
assert.strictEqual(sender([it('', '0711111111', 'On my way')], 'Sam', last), '0711111111');
assert.strictEqual(sender([it('', '0711111111', 'On my way', '20261226T100005')], 'Sam', last), '');
const long = 'word '.repeat(80).trim();
assert.strictEqual(sender([it('Sam', '0711111111', long.slice(0, 250))], 'Sam', { text: long, at }), '0711111111');

(async () => {
  const make = (contacts = []) => {
    const helper = new EventEmitter(); const sent = []; const log = new AncsLog();
    helper.send = (cmd, a) => { sent.push({ cmd, ...a }); if (helper.answer) setImmediate(() => helper.answer(cmd, a)); };
    return { helper, sent, log, text: new AncsText({ helper, name: () => 'iPhone', addr: () => 'a1b2c3d4e5f6', log, book: () => contacts }) };
  };
  const got = (log, title, body, subtitle = '') => { log.text({ app: SMS, title, body, subtitle, at }); return `${SMS}\n${title}`; };
  {
    const x = make();
    const key = got(x.log, 'Amma', 'On my way');
    x.helper.answer = (cmd, a) => x.helper.emit('event', cmd === 'mapList' ? 'map.list' : 'map.sent', { n: a.n, items: [it('Amma', '0771234567', 'On my way')] });
    const p = x.text.reply(key, 'OK');
    assert.deepStrictEqual(await x.text.reply(key, 'OK'), { why: 'busy' }, 'a second click sends nothing');
    assert.deepStrictEqual(await p, { ok: true });
    assert.deepStrictEqual(x.sent.map((s) => s.cmd), ['mapList', 'mapSend']);
    assert.ok(Buffer.from(x.sent[1].msg, 'base64').toString().includes('TEL:0771234567'));
    assert.deepStrictEqual(await x.text.reply(key, 'Bye'), { ok: true });
    assert.strictEqual(x.sent.length, 3, 'the number is known by now');
    const t = x.log.threads.get(key);
    assert.deepStrictEqual(t.items.map((m) => [m.text, !!m.mine]), [['On my way', false], ['OK', true], ['Bye', true]]);
    got(x.log, 'Amma', 'Family news', 'To you & Sam');
    assert.deepStrictEqual(await x.text.reply(key, 'no'), { why: 'group' });
    assert.strictEqual(x.sent.length, 3);
  }
  { // not in the inbox: from the contacts only when there's no doubt
    const n = (...l) => l.map((v) => ({ n: v }));
    for (const [people, want] of [[[{ name: 'Sam', numbers: n('0711111111') }], { ok: true }], [[{ name: 'Sam', numbers: n('0711111111', '0722222222') }], { why: 'who' }], [[], { why: 'who' }]]) {
      const x = make(people);
      x.helper.answer = (cmd, a) => x.helper.emit('event', cmd === 'mapList' ? 'map.list' : 'map.sent', { n: a.n, items: [] });
      assert.deepStrictEqual(await x.text.reply(got(x.log, 'Sam', 'hi'), 'yo'), want);
    }
  }
  { // refused, lost on the way, another app's
    const x = make();
    const key = got(x.log, '+94771234567', 'hi');
    x.helper.answer = (cmd, a) => x.helper.emit('event', 'map.failed', { n: a.n, why: 'refused' });
    assert.deepStrictEqual(await x.text.reply(key, 'yo'), { why: 'refused', maybe: false });
    assert.strictEqual(x.log.threads.get(key).items.length, 1);
    x.helper.answer = () => x.helper.emit('exit');
    assert.deepStrictEqual(await x.text.reply(key, 'yo'), { why: 'helper', maybe: true });
    assert.strictEqual(x.log.threads.get(key).items[1].maybe, true, 'shown as not sure, never sent twice');
    x.log.text({ app: 'net.whatsapp.WhatsApp', title: 'Sam', body: 'hi', at });
    assert.deepStrictEqual(await x.text.reply('net.whatsapp.WhatsApp\nSam', 'yo'), { why: 'failed' });
  }
  console.log('ancstext: ok');
})().catch((e) => { console.error(e); process.exit(1); });
