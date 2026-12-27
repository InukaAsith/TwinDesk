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
assert.deepStrictEqual(parse('sms:+15550100?body=2%2B2=4'), { kind: 'sms', number: '+15550100', body: '2+2=4' }, 'an = in the body is the body\'s, not a separator');
assert.deepStrictEqual(parse('sms:+15550100&body=Hello%20there'), { kind: 'sms', number: '+15550100', body: 'Hello there' }, 'an & before body, as Apple writes it');
assert.strictEqual(parse('tel:'), null);
assert.strictEqual(parse('https://example.com'), null);
assert.strictEqual(parse('tel:<script>'), null, 'only what a number can hold');
assert.strictEqual(parse('sms:1?body=a%00b%07c').body, 'abc');
assert.deepStrictEqual(fromArgv(['/opt/TwinDesk/twindesk', '--hidden', 'tel:123']), { kind: 'tel', number: '123', body: '' });
assert.strictEqual(fromArgv(['/opt/TwinDesk/twindesk', '--no-sandbox']), null);
console.log('phonelinks: ok');
