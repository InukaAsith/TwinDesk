// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonelinks.js: sms: and tel: links as TwinDesk opens them.
// Run: node shared/test/phonelinks.js
'use strict';

const assert = require('assert');
const { parse, fromArgv } = require('../phonelinks.js');

assert.deepStrictEqual(parse('tel:+1-555-0100'), { kind: 'tel', number: '+1-555-0100', body: '' });
assert.deepStrictEqual(parse('tel:+15550100;ext=2'), { kind: 'tel', number: '+15550100', body: '' });
assert.deepStrictEqual(parse('callto://+44 20 7946 0000'), { kind: 'tel', number: '+44 20 7946 0000', body: '' });
assert.deepStrictEqual(parse('sms:+15550100?body=Hello%20there'), { kind: 'sms', number: '+15550100', body: 'Hello there' });
assert.deepStrictEqual(parse('sms:+15550100,+15550111?&body=hi+you'), { kind: 'sms', number: '+15550100', body: 'hi you' });
assert.deepStrictEqual(parse('SMSTO:5550100'), { kind: 'sms', number: '5550100', body: '' });
assert.deepStrictEqual(parse('sms:?body=just%20text'), { kind: 'sms', number: '', body: 'just text' });
assert.strictEqual(parse('tel:'), null);
assert.strictEqual(parse('https://example.com'), null);
assert.strictEqual(parse('tel:<script>'), null, 'only what a number can hold');
assert.strictEqual(parse('sms:1?body=a%00b%07c').body, 'abc');
assert.deepStrictEqual(fromArgv(['/opt/TwinDesk/twindesk', '--hidden', 'tel:123']), { kind: 'tel', number: '123', body: '' });
assert.strictEqual(fromArgv(['/opt/TwinDesk/twindesk', '--no-sandbox']), null);

// Both Linux mains' openPhoneLink: Messages or Calls with the link while its plugin is on; Plugins, told
// which one is off, while it is switched off (shared/ui-plugins.js says so at its switch).
const fs = require('fs');
const path = require('path');
for (const main of ['linux/main.js', 'linux/mesh/main.js']) {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', main), 'utf8');
  const fn = /\nfunction openPhoneLink\(argv\) \{[\s\S]*?\n\}\n/.exec(src);
  assert.ok(fn, main);
  const run = (wanted, argv) => {
    const went = [], sent = [];
    const host = { plugins: new Map(['messages', 'calls'].map((id) => [id, { fit: { ok: true }, id }])), wanted: (p) => wanted.includes(p.id) };
    const wc = { isDestroyed: () => false, isLoading: () => false, send: (ch, l) => sent.push([ch, l]) };
    // eslint-disable-next-line no-new-func
    const open = new Function('require', 'plugins', 'goTab', 'mainWin', `${fn[0]}; return openPhoneLink;`)(
      (p) => require(path.join(__dirname, '..', '..', path.dirname(main), p)), host, (t) => went.push(t), { isDestroyed: () => false, webContents: wc });
    return { ok: open(argv), went, sent };
  };
  let r = run(['messages', 'calls'], ['twindesk', 'sms:5550100?body=hi']);
  assert.deepStrictEqual([r.ok, r.went, r.sent], [true, ['messages'], [['phone-link', { kind: 'sms', number: '5550100', body: 'hi' }]]], main);
  r = run(['calls'], ['twindesk', 'sms:5550100']);
  assert.deepStrictEqual([r.went, r.sent[0][1].off], [['plugins'], 'messages'], `${main}: Messages off`);
  r = run(['messages'], ['twindesk', 'tel:5550100']);
  assert.deepStrictEqual([r.went, r.sent[0][1].off], [['plugins'], 'calls'], `${main}: Calls off`);
  assert.strictEqual(run([], ['twindesk', '--hidden']).ok, false, main);
}
console.log('phonelinks: ok');
