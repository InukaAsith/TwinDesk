// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/textbackup.js: every conversation, every page of it oldest first, and the call history, from the
// phone's answers to the questions the Messages and Calls pages ask; then the file.
// Run: node shared/test/textbackup.js
'use strict';

const assert = require('assert');
const { collect, fileOf, PAGE } = require('../textbackup.js');

// A phone with two conversations: one of 450 messages (three pages), one of 2. Three messages share
// each time (an MMS's time is whole seconds, a restored thread's can repeat), so a page ends in the
// middle of one time: paging by that time alone would drop the rest of it from the backup.
const msgs = { 7: Array.from({ length: 450 }, (_, i) => ({ id: 'm' + i, body: 'hi ' + i, at: 1000 + Math.floor(i / 3), out: i % 2 === 0 })), 9: [{ id: 'x', body: 'yo', at: 50 }, { id: 'y', body: 'ok', at: 60, out: true }] };
const asked = [];
const request = async (m, type, match) => {
  asked.push(m);
  let a;
  if (m.t === 'sms.threads') a = { t: type, items: [{ id: '7', name: 'Ann', addrs: ['+1'] }, { id: '9', addrs: ['+2'] }] };
  else if (m.t === 'call.log') a = { t: type, items: [{ number: '+1', name: 'Ann', type: 'missed', at: 5, dur: 0 }] };
  else {
    const all = msgs[m.id].filter((x) => !m.before || x.at < m.before).sort((p, q) => q.at - p.at);
    a = { t: type, id: m.id, before: m.before, items: all.slice(0, m.n), more: all.length > m.n };
  }
  assert.ok(!match || match(a), 'the answer is the one asked for');
  return a;
};

(async () => {
  const progress = [];
  const d = await collect({ request, onProgress: (p) => progress.push(p) });
  assert.strictEqual(d.threads.length, 2);
  assert.strictEqual(d.threads[0].messages.length, 450, 'every page');
  assert.deepStrictEqual(d.threads[0].messages.slice(0, 2).map((m) => m.body), ['hi 0', 'hi 1'], 'oldest first');
  assert.strictEqual(d.threads[0].name, 'Ann');
  assert.strictEqual(d.messages, 452);
  assert.deepStrictEqual(d.calls, [{ number: '+1', name: 'Ann', type: 'missed', at: 5, duration: 0 }]);
  assert.strictEqual(asked.filter((m) => m.t === 'sms.thread' && m.id === '7').length, 3);
  assert.ok(asked.every((m) => m.t !== 'sms.thread' || m.n === PAGE));
  assert.deepStrictEqual(progress.pop(), { threads: 2, of: 2, messages: 452 });
  // Calls only: no texts asked.
  asked.length = 0;
  const c = await collect({ request, texts: false });
  assert.deepStrictEqual(asked.map((m) => m.t), ['call.log']);
  assert.strictEqual(c.threads.length, 0);
  const file = JSON.parse(fileOf(d, { phone: 'Pixel', at: 0 }));
  assert.strictEqual(file.kind, 'texts-and-calls');
  assert.strictEqual(file.phone, 'Pixel');
  assert.strictEqual(file.conversations[1].messages[1].body, 'ok');
  // Messages with no id: the overlap page repeats them and they are dropped, but identical
  // messages are kept as many times as they really came (the first page was cut among three).
  const pages = {
    0: { items: [{ body: 'same', at: 100 }, { body: 'same', at: 100 }, { body: 'new', at: 101 }], more: true },
    101: { items: [{ body: 'older', at: 99 }, { body: 'same', at: 100 }, { body: 'same', at: 100 }, { body: 'same', at: 100 }], more: false },
  };
  const noId = await collect({
    calls: false,
    request: async (m, type) => (m.t === 'sms.threads'
      ? { t: type, items: [{ id: '5' }] }
      : { t: type, id: m.id, before: m.before, ...pages[m.before] }),
  });
  assert.deepStrictEqual(noId.threads[0].messages.map((m) => m.body), ['older', 'same', 'same', 'same', 'new']);
  console.log('textbackup: ok');
})().catch((e) => { console.error(e); process.exit(1); });
