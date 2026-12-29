// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Texts without their comments (tools/lean-js.js): the same program on the same lines, one byte a letter, or left alone.
//   node shared/test/lean-js.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { lean } = require('../../tools/lean-js.js');

const is = (a, b) => assert.strictEqual(lean(a), b, a);
const same = (code) => { const src = `'${'long '.repeat(60)}'; ${code}`, t = lean(src); assert(t !== null, src); assert(!/[^\x00-\xff]/.test(t), t); assert.deepEqual(vm.runInNewContext(t), vm.runInNewContext(src), src); };

is('a; // x — y\nb;', 'a;\nb;');
is('a; /* one\ntwo */ b;', 'a; \n b;');
is('a /* x */ + b', 'a   + b');
is("'// not one' /* — */;", "'// not one'  ;");
is('`/* ${ a /* — */ } // in ${`${b}//`}`; // out', '`/* ${ a   } // in ${`${b}//`}`;');
is('x = a / b / c; // d', 'x = a / b / c;');
is('return /[/*]\\/\\/x/.test(s) // y', 'return /[/*]\\/\\/x/.test(s)');
is('if (a) /b//* c */.test(d); (a) / b / c;', 'if (a) /b/ .test(d); (a) / b / c;');
is('o.return / 2 // x', 'o.return / 2');
is("s = '— é';", "s = '\\u2014 é';");
is("s = '\\—';", "s = '\\u2014';");
is("s = '\\\\—';", "s = '\\\\\\u2014';");
is('String.raw`—` // c', 'String.raw`—`'); // its raw letters are what it gives
is("s = 'سلام دنیا';", "s = 'سلام دنیا';"); // shorter as it is
is('a = {} / 2', null);
is('naïvé = 1', null);
is("a = 'open", null);
is('<!-- old', null);
same("['’', '→😀', `“${'…'}”`, 'a\\\n—b', \"\\\\’\"]");
same("['x😀y'.replace(/😀/u, ''), 'a’b'.split(/[’‘]/), /—+/.test('a——b'), '\\u2014' === '—', 'C:\\\\–'.length]");
same("(() => { /* a\nb */ return 1 /* c\n*/ })()");
same("(function f() { return\n/* x */ 1; })()"); // a line's end still ends it

// Every module and page script there is: understood, still a script, on as many lines.
let n = 0;
for (const dir of ['linux', 'windows', 'mac', 'shared', 'web', 'linux/mesh', 'windows/mesh', 'mac/mesh', 'shared/web', 'shared/airplay']) {
  for (const f of fs.readdirSync(path.join(__dirname, '../..', dir))) {
    if (!f.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(__dirname, '../..', dir, f), 'utf8').replace(/^#!.*/, '');
    const t = lean(src);
    assert(t !== null, `${dir}/${f}: left as it is`);
    assert.strictEqual(t.split('\n').length, src.split('\n').length, `${dir}/${f}: lines`);
    assert(!/^\s*\/\//m.test(t) || /`/.test(t), `${dir}/${f}: a comment is left`);
    if (!/^(import|export)\s/m.test(src)) new vm.Script(`(async function () {${t}\n})`, { filename: f });
    n++;
  }
}
console.log(`lean-js: ok (${n} scripts)`);
