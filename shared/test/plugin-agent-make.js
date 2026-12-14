// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent plugin making the person's own plugins (Make plugins; shared/plugins/agent, ctx.plugins in
// shared/plugin-host.js): the skills, files written only into the person's plugins folder, a folder checked,
// its test run, loaded afresh and switched off, its errors and log, the page's Your plugins, and nothing of it
// while Make plugins is off. Run with: node shared/test/plugin-agent-make.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agent-make-'));
process.env.TWINDESK_AGENT_SDK_DIR = path.join(tmp, 'sdk');
process.env.TWINDESK_API_FILE = path.join(tmp, 'local-api.json');
const userDir = path.join(tmp, 'plugins');

const MANIFEST = { id: 'hello', name: 'Hello', version: '0.1.0', description: 'Says hello.', engines: { api: 1 }, platforms: ['mac', 'win', 'linux'], main: 'main.js', needs: [], page: { title: 'Hello', icon: 'apps' } };
const MAIN = (word) => `exports.activate = (ctx) => {
  ctx.log('${word} up');
  ctx.handle('${word}', async () => ({ said: '${word}' }));
  ctx.page(() => [{ title: 'Hello', rows: [{ label: '${word}' }] }]);
};\n`;

(async () => {
  try {
    const host = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(__dirname, '..', 'plugins'), userDir, dataDir: tmp, services: {}, push: () => {}, log: () => {} });
    host.start();
    assert.ok((await host.act({ do: 'set', id: 'agent', on: true })).ok);
    const call = (op, args) => host.act({ do: 'call', id: 'agent', op, args });
    const ok = async (op, args) => { const r = await call(op, args); assert.ok(r.ok, `${op}: ${r.error}`); return r.value; };
    const bad = async (op, args, re) => { const r = await call(op, args); assert.strictEqual(r.ok, false, `${op} refused`); assert.match(r.error, re); };
    const cards = () => host.view().list.find((p) => p.id === 'agent').cards;

    // The manifest: the tools, the capability (first-party: only the Agent gets it), the switch.
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'agent', 'twindesk-plugin.json'), 'utf8'));
    for (const op of ['skills', 'plugins', 'plugin_files', 'plugin_read', 'plugin_write', 'plugin_delete', 'plugin_check', 'plugin_test', 'plugin_load', 'plugin_state']) {
      assert.ok(m.tools.some((t) => t.op === op && !t.remote), `tool ${op}, this computer only`);
    }
    assert.ok(m.wants.includes('plugins'));
    assert.strictEqual(m.settings.find((x) => x.key === 'makePlugins').default, false, 'Make plugins: off at first');
    assert.ok(host.view().list.find((p) => p.id === 'agent').granted.includes('plugins'));

    // Off: every tool says so, and the page has no Your plugins.
    for (const op of ['skills', 'plugins', 'plugin_write', 'plugin_load']) await bad(op, { id: 'hello', file: 'x.js', text: '' }, /making plugins is off/);
    assert.ok(!cards().some((c) => c.title === 'Your plugins'));
    assert.ok(cards().find((c) => c.title === 'What it may use').rows.some((r) => r.setting === 'makePlugins'));
    await host.act({ do: 'setting', id: 'agent', key: 'makePlugins', value: true });

    // The skills: the list and SKILL.md, a file of it; nothing outside them, no PDF.
    const sk = await ok('skills', {});
    assert.ok(sk.files.some((f) => f.file === 'twindesk-plugin/reference/manifest.md'));
    assert.ok(!sk.files.some((f) => /\.pdf$/.test(f.file)), 'text files only');
    assert.match(sk.skill, /^---\nname: twindesk-plugin/);
    assert.strictEqual(sk.folder, userDir);
    assert.match((await ok('skills', { file: 'twindesk-plugin/templates/main.js' })).text, /activate/);
    await bad('skills', { file: '../plugins/agent/main.js' }, /path inside the folder/);
    await bad('skills', { file: 'TwinDesk-plugin-guide.pdf' }, /only text files/);

    // Writing: only the person's plugins, inside their folder, text files.
    let list = await ok('plugins', {});
    assert.deepStrictEqual(list.yours, []);
    assert.ok(list.taken.includes('agent') && list.taken.includes('computer-use'));
    await bad('plugin_write', { id: 'agent', file: 'main.js', text: 'x' }, /comes with TwinDesk/);
    await bad('plugin_write', { id: 'Bad_Id', file: 'main.js', text: 'x' }, /plugin id/);
    for (const file of ['../evil.js', '/etc/x.js', 'a/../../b.js', 'node_modules/x.js', 'C:/x.js']) await bad('plugin_write', { id: 'hello', file, text: 'x' }, /path inside the folder/);
    await bad('plugin_write', { id: 'hello', file: 'run.exe', text: 'x' }, /only text files/);
    await bad('plugin_write', { id: 'hello', file: 'main.js' }, /the whole file/);
    await bad('plugin_read', { id: 'nope', file: 'main.js' }, /no plugin nope/);
    assert.ok(!fs.existsSync(path.join(tmp, 'evil.js')));

    await ok('plugin_write', { id: 'hello', file: 'twindesk-plugin.json', text: JSON.stringify(MANIFEST, null, 2) });
    await ok('plugin_write', { id: 'hello', file: 'main.js', text: 'exports.activate = (ctx) => { ctx.handle(\'hi\', async () => 1) ' }); // broken
    let c = await ok('plugin_check', { id: 'hello' });
    assert.strictEqual(c.ok, false);
    assert.ok(c.problems.some((x) => /^main\.js: /.test(x)), c.problems.join(' | '));
    const nl = await ok('plugin_load', { id: 'hello' });
    assert.ok(!nl.ok && nl.problems.some((x) => /^main\.js: /.test(x)), 'not loaded while it doesn’t parse');
    await ok('plugin_write', { id: 'hello', file: 'main.js', text: MAIN('hi') });
    await ok('plugin_write', { id: 'hello', file: 'lib/words.js', text: 'module.exports = 1;\n' });
    c = await ok('plugin_check', { id: 'hello' });
    assert.deepStrictEqual([c.ok, c.problems, c.id], [true, [], 'hello']);
    assert.deepStrictEqual((await ok('plugin_files', { id: 'hello' })).files.map((f) => f.file), ['lib/words.js', 'main.js', 'twindesk-plugin.json']);
    assert.strictEqual((await ok('plugin_read', { id: 'hello', file: 'main.js' })).text, MAIN('hi'));
    await ok('plugin_delete', { id: 'hello', file: 'lib/words.js' });
    await bad('plugin_delete', { id: 'hello', file: 'lib/words.js' }, /no file/);

    // Its test, with TwinDesk's Node: passing, failing, missing.
    await bad('plugin_test', { id: 'hello' }, /no test\.js/);
    await ok('plugin_write', { id: 'hello', file: 'test.js', text: "require('./main.js'); console.log('fine');\n" });
    let t = await ok('plugin_test', { id: 'hello' });
    assert.deepStrictEqual([t.ok, t.code, t.output], [true, 0, 'fine']);
    await ok('plugin_write', { id: 'hello', file: 'test.js', text: "console.error('broke'); process.exit(3);\n" });
    t = await ok('plugin_test', { id: 'hello' });
    assert.deepStrictEqual([t.ok, t.code, t.output], [false, 3, 'broke']);

    // Loading: found, enabled and on, running its code; loaded again it runs the new code; off; an error.
    let r = await ok('plugin_load', { id: 'hello' });
    assert.ok(r.ok && r.plugin.running, JSON.stringify(r));
    assert.deepStrictEqual(r.plugin.ops, ['hi']);
    assert.ok(r.plugin.log.some((l) => /hi up$/.test(l)), 'its ctx.log');
    assert.deepStrictEqual((await host.act({ do: 'call', id: 'hello', op: 'hi' })).value, { said: 'hi' });
    const w = await ok('plugin_write', { id: 'hello', file: 'main.js', text: MAIN('hey') });
    assert.match(w.note, /old code/);
    r = await ok('plugin_load', { id: 'hello' });
    assert.deepStrictEqual(r.plugin.ops, ['hey'], 'its files read again');
    assert.deepStrictEqual((await host.act({ do: 'call', id: 'hello', op: 'hey' })).value, { said: 'hey' });
    r = await ok('plugin_load', { id: 'hello', on: false });
    assert.deepStrictEqual([r.ok, r.plugin.running, r.plugin.on], [true, false, false]);
    assert.ok(!Object.keys(require.cache).some((f) => f.startsWith(path.join(userDir, 'hello'))), 'out of require’s cache');
    await ok('plugin_write', { id: 'hello', file: 'main.js', text: "exports.activate = async () => { throw new Error('no wifi here'); };\n" });
    r = await ok('plugin_load', { id: 'hello' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.plugin.error, 'no wifi here');
    assert.ok(r.plugin.log.some((l) => /failed: Error: no wifi here/.test(l)));
    assert.strictEqual((await ok('plugin_state', { id: 'hello' })).error, 'no wifi here');

    // Its own page (page.html): the file must be there.
    await ok('plugin_write', { id: 'framed', file: 'twindesk-plugin.json', text: JSON.stringify({ ...MANIFEST, id: 'framed', name: 'Framed', page: { title: 'Framed', html: 'ui/index.html' } }) });
    await ok('plugin_write', { id: 'framed', file: 'main.js', text: MAIN('x') });
    assert.ok((await ok('plugin_check', { id: 'framed' })).problems.includes('no ui/index.html (its page.html) in the folder'));
    await ok('plugin_write', { id: 'framed', file: 'ui/index.html', text: '<!doctype html><script src="/_td/page.js"></script>' });
    assert.strictEqual((await ok('plugin_check', { id: 'framed' })).ok, true);

    // A plugin added by hand can't have first-party capabilities.
    await ok('plugin_write', { id: 'peek', file: 'twindesk-plugin.json', text: JSON.stringify({ ...MANIFEST, id: 'peek', name: 'Peek', needs: ['screen'] }) });
    await ok('plugin_write', { id: 'peek', file: 'main.js', text: MAIN('x') });
    c = await ok('plugin_check', { id: 'peek' });
    assert.ok(!c.ok && c.problems.some((x) => /Only plugins that come with TwinDesk can use: screen/.test(x)), c.problems.join(' | '));
    await ok('plugin_write', { id: 'other', file: 'twindesk-plugin.json', text: JSON.stringify(MANIFEST) });
    assert.ok((await ok('plugin_check', { id: 'other' })).problems.some((x) => /says id hello, but its folder is other/.test(x)));

    // The page: Your plugins, each with its state and Load again.
    await ok('plugin_write', { id: 'hello', file: 'main.js', text: MAIN('hi') });
    await ok('plugin_load', { id: 'hello' });
    const yours = cards().find((x) => x.title === 'Your plugins');
    const row = yours.rows.find((x) => x.label === 'Hello 0.1.0');
    assert.deepStrictEqual([row.hint, row.button.label, row.button.op, row.button.args], ['hello · on', 'Load again', 'plugin_load', { id: 'hello' }]);
    assert.ok(yours.rows.some((x) => x.label === 'Peek 0.1.0' && /Only plugins that come with TwinDesk/.test(x.hint)), 'one that can’t run says why');
    assert.strictEqual((await host.act({ do: 'call', id: 'agent', op: 'plugin_load', args: { id: 'hello' } })).value.plugin.running, true, 'the button');

    // Off again: refused, and the agent's MCP server leaves the tools out.
    await host.act({ do: 'setting', id: 'agent', key: 'makePlugins', value: false });
    await bad('plugin_load', { id: 'hello' }, /making plugins is off/);
    assert.ok(!cards().some((x) => x.title === 'Your plugins'));

    console.log('plugin-agent-make: ok');
    process.exit(0);
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
})();
