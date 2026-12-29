// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// app.pack (shared/apppack.js, tools/make-apppack.js): modules from it behave as from their files, and what's
// missing, damaged or of another version falls back to them.
//   node shared/test/apppack.js
'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { make } = require('../../tools/make-apppack.js');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-pack-'))); // a Mac's own is behind a link
const root = path.join(tmp, 'app'), cache = path.join(tmp, 'settings');
const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
fs.mkdirSync(cache, { recursive: true });

put('linux/main.js', `'use strict';
const save = +process.env.SAVE;
const P = require(${JSON.stringify(path.resolve(__dirname, '../apppack.js'))});
P.use.saveAfter = save || 1e6;
const used = P.use(require('path').join(__dirname, '..'), process.env.CACHE);
const a = require('../shared/a.js');
const out = { used, a: a.name(), same: require('../shared/a') === a, main: a.main === module, loop: require('../shared/loop1.js').ok(), dep: require('dep').v, sub: require('../shared/sub/index.js').up, json: require('../shared/x.json').n, res: require.resolve('../shared/a'), left: require('../shared/late.js').v };
try { require('../shared/none.js'); } catch (e) { out.none = e.code; }
try { a.boom(); } catch (e) { out.at = /shared.a\\.js:(\\d+):\\d+/.exec(e.stack)[1]; }
a.lazy().then((m) => { out.lazy = m.default.v; if (!save) console.log(JSON.stringify(out)); else setTimeout(() => console.log(JSON.stringify(out)), 600); });
`);
put('shared/a.js', "// first line\n'use strict';\nconst path = require('path');\nmodule.exports = { name: () => path.basename(__filename) + ' ' + path.basename(__dirname) + ' ñ✓', main: require.main,\n  boom() {\n    throw new Error('x');\n  },\n  lazy: () => require('./esm.js').load() };\n");
put('shared/loop1.js', "exports.one = 1;\nconst b = require('./loop2.js');\nexports.ok = () => b.seen === 1;\n");
put('shared/loop2.js', "exports.seen = require('./loop1.js').one;\n");
put('shared/sub/index.js', "exports.up = require('../late').v;\n");
put('shared/late.js', "exports.v = 'packed';\n");
put('shared/esm.js', "exports.load = () => import('./late.js');\n"); // import() is Node's own loader's: not in the pack
put('shared/x.json', '{"n": 7}');
put('shared/ui-page.js', 'window.x = 1;\n');
put('shared/test/t.js', 'x\n');
put('node_modules/dep/package.json', '{"name":"dep","main":"lib/i.js"}');
put('node_modules/dep/lib/i.js', "module.exports = { v: 'dep' };\n");

const run = (env = {}) => JSON.parse(execFileSync(process.execPath, [path.join(root, 'linux/main.js')], { env: { ...process.env, CACHE: cache, ...env }, encoding: 'utf8' }));
const want = { used: true, a: 'a.js shared ñ✓', same: true, main: true, loop: true, dep: 'dep', sub: 'packed', json: 7, res: path.join(root, 'shared/a.js'), left: 'packed', none: 'MODULE_NOT_FOUND', at: '6', lazy: 'packed' };

(async () => {
  try {
    assert.deepStrictEqual(run(), { ...want, used: false }, 'no pack: from the files');
    const r = await make(root);
    assert.strictEqual(r.count, 7, 'the modules of the main process; no page, no test');
    assert.deepStrictEqual(run(), want, 'from the pack, all as before');
    put('shared/late.js', "exports.v = 'file';\n");
    assert.strictEqual(run().left, 'packed', 'it is the pack that is read');
    assert.deepStrictEqual(run({ SAVE: '50' }), want);
    const code = path.join(cache, 'code.cache');
    assert(fs.statSync(code).size > 500, 'what was compiled is kept');
    assert.deepStrictEqual(fs.readdirSync(cache), ['code.cache'], 'and nothing else');
    const at = fs.statSync(code).mtimeMs;
    assert.deepStrictEqual(run({ SAVE: '50' }), want, 'and used');
    assert.strictEqual(fs.statSync(code).mtimeMs, at, 'not written again');
    const good = fs.readFileSync(code);
    fs.writeFileSync(code, good.subarray(0, good.length - 200)); // cut short
    assert.deepStrictEqual(run(), want, 'a damaged cache: compiled');
    fs.writeFileSync(code, 'nonsense');
    assert.deepStrictEqual(run(), want);
    fs.writeFileSync(code, good);
    await make(root); // an update: another pack, so another cache
    assert.strictEqual(run().left, 'file');
    fs.writeFileSync(path.join(root, 'app.pack'), 'TDPACK1\nxxxxxx');
    assert.strictEqual(run().used, false, 'a damaged pack: from the files');
    console.log('apppack: from the pack as from the files, the cache kept once, damaged ones passed over');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
