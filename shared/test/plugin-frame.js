// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's own HTML page (manifest page.html, shared/plugin-frame.js): the manifest's check, what
// tdplugin://<id>/… serves (its files while it runs, the helper, each with TwinDesk's Content-Security-Policy)
// and refuses (another plugin's or one off, paths out of its folder, encoded or through a link, files a page
// doesn't use); the window's side: the frame's sandbox, the policy allowing tdplugin: frames, the bridge.
// Run with: node shared/test/plugin-frame.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../plugin-model.js');
const F = require('../plugin-frame.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-frame-'));

// ---- the manifest ----
const base = { id: 'notes', name: 'Notes', version: '1.0.0', engines: { api: 1 }, platforms: ['linux'], main: 'main.js', needs: [] };
const html = (h) => M.manifest({ ...base, page: { title: 'Notes', html: h } });
assert.strictEqual(html('ui/index.html').m.page.html, 'ui/index.html');
assert.strictEqual(html('ui\\index.html').m.page.html, 'ui/index.html', 'Windows separators');
assert.strictEqual(M.manifest({ ...base, page: { title: 'Notes' } }).m.page.html, undefined, 'none: cards only, as before');
for (const h of ['../x.html', '/abs.html', 'a//b.html', 'a/./b.html', 'x.js', '_td/x.html', '', 5, 'C:/x.html']) {
  assert.strictEqual(html(h).ok, false, `refused: ${h}`);
}

// ---- what tdplugin:// serves ----
const dir = path.join(tmp, 'plugins', 'notes');
fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
fs.writeFileSync(path.join(dir, 'ui', 'index.html'), '<!doctype html><script src="app.js"></script>');
fs.writeFileSync(path.join(dir, 'ui', 'app.js'), 'TwinDesk.call("hi")');
fs.writeFileSync(path.join(dir, 'ui', 'dot.png'), Buffer.from('89504e47', 'hex'));
fs.writeFileSync(path.join(dir, 'main.js'), 'exports.activate = () => {};');
fs.writeFileSync(path.join(dir, 'secret.key'), 'nope');
fs.writeFileSync(path.join(tmp, 'outside.js'), 'outside');
try { fs.symlinkSync(path.join(tmp, 'outside.js'), path.join(dir, 'ui', 'link.js')); } catch (_) { /* no links here */ }
const plugin = (o = {}) => ({ m: { id: 'notes', name: 'Notes', page: { title: 'Notes', html: 'ui/index.html' } }, dir, live: {}, ...o });
const host = { plugins: new Map([['notes', plugin()], ['cards', { m: { id: 'cards', name: 'Cards', page: { title: 'Cards' } }, dir, live: {} }]]) };
const get = (url, h = host) => F.respond(h, url);

let r = get('tdplugin://notes/ui/index.html');
assert.deepStrictEqual([r.status, r.headers['content-type'], String(r.body)], [200, 'text/html; charset=utf-8', '<!doctype html><script src="app.js"></script>']);
const policy = r.headers['content-security-policy'];
for (const part of ["default-src 'none'", "script-src tdplugin://notes 'unsafe-inline'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'", "object-src 'none'", "worker-src 'none'"]) {
  assert.ok(policy.includes(part), `its policy: ${part}`);
}
assert.ok(!/tdplugin:\/\/(?!notes)|tdplugin: /.test(policy), 'only its own files, not other plugins\'');
assert.deepStrictEqual([r.headers['x-content-type-options'], r.headers['cache-control']], ['nosniff', 'no-store']);
assert.deepStrictEqual([get('tdplugin://notes/ui/app.js').status, get('tdplugin://notes/ui/app.js').headers['content-type']], [200, 'text/javascript; charset=utf-8']);
assert.strictEqual(get('tdplugin://notes/ui/dot.png').headers['content-type'], 'image/png');
assert.strictEqual(get('tdplugin://notes/main.js').status, 200, 'its own files, wherever they are in its folder');

// The helper.
r = get('tdplugin://notes/_td/page.js');
assert.strictEqual(r.status, 200);
assert.ok(String(r.body).includes('window.TwinDesk') && String(r.body).includes("parent.postMessage(m, '*')") && String(r.body).includes('e.source !== parent'));

// Refused.
const no = (url, status, why, h) => assert.strictEqual(get(url, h).status, status, `${why}: ${url}`);
no('tdplugin://notes/secret.key', 404, 'a file a page doesn\'t use');
no('tdplugin://notes/ui/../../outside.js', 404, 'out of its folder');
no('tdplugin://notes/ui/%2e%2e/%2e%2e/outside.js', 404, 'out of its folder, encoded');
no('tdplugin://notes/..%2f..%2foutside.js', 404, 'out of its folder, encoded slashes');
no('tdplugin://notes/ui%5c..%5c..%5coutside.js', 404, 'backslashes');
no('tdplugin://notes/nothing.html', 404, 'not there');
no('tdplugin://notes/', 404, 'no file');
no('tdplugin://notes/ui', 404, 'a folder');
if (fs.existsSync(path.join(dir, 'ui', 'link.js'))) no('tdplugin://notes/ui/link.js', 404, 'a link out of its folder');
no('tdplugin://cards/ui/index.html', 404, 'a plugin without page.html');
no('tdplugin://ghost/ui/index.html', 404, 'no such plugin');
no('http://notes/ui/index.html', 400, 'another scheme');
no('tdplugin://notes/ui/index.html', 409, 'the plugin off', { plugins: new Map([['notes', plugin({ live: null })]]) });
no('tdplugin://notes/%E0%A4%A.html', 400, 'a bad escape');

// ---- the window ----
const ui = fs.readFileSync(path.join(__dirname, '..', 'ui-plugins.js'), 'utf8');
assert.match(ui, /sandbox: 'allow-scripts allow-forms'/, 'scripts and forms only: no same-origin, popups, top navigation, downloads');
assert.ok(!/allow-same-origin|allow-top-navigation|allow-popups/.test(ui), 'never more');
assert.match(ui, /if \(!frame\.contentWindow \|\| e\.source !== frame\.contentWindow\) return; \/\/ its own frame only/);
assert.match(ui, /call\(\{ do: 'call', id: pg\.id, op, args: m\.args \|\| \{\} \}\)/, 'it calls its own plugin\'s ops only');
assert.match(ui, /if \(!TP\.OP\.test\(op\) \|\| size > MAX_ARGS/, 'a bad op or too much refused');
for (const f of ['windows/app.html', 'windows/mesh/app.html', 'linux/app.html', 'linux/mesh/app.html', 'mac/control.html', 'mac/mesh/control.html']) {
  const h = fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
  assert.match(h, /Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src tdplugin:"/, `${f}: frames from tdplugin: only`);
}
for (const f of ['windows/main.js', 'linux/main.js', 'mac/main.js']) {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
  const at = src.indexOf("require('../shared/plugin-frame.js').register()");
  assert.ok(at > 0 && at < src.indexOf("require('./multi').on()"), `${f}: the scheme registered before ready, for both modes`);
}
assert.match(fs.readFileSync(path.join(__dirname, '..', 'plugin-host.js'), 'utf8'), /require\('\.\/plugin-frame\.js'\)\.handle\(host\)/);

console.log('plugin-frame: ok');
