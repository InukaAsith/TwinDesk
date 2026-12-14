// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent plugin's Install (shared/plugins/agent/providers.js) without a terminal's PATH: npm found in
// a folder of its own (as the Mac's Homebrew is to an app opened from the Dock), a node too old passed
// over, and with no npm anywhere Node.js from a stand-in for nodejs.org (index.json, SHASUMS256.txt, the
// tarball), its checksum checked, then npm run from it with --os and --cpu. Run: node shared/test/plugin-agent-install.js
'use strict';

if (process.platform === 'win32') { console.log('plugin-agent-install: skipped on Windows (sh stand-ins)'); return; }

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agent-install-'));
process.env.TWINDESK_NO_LOGIN_SHELL = '1';
process.env.TWINDESK_NPM_ONLY = '1'; // only the folders named here, whatever this computer has
process.env.PATH = '/usr/bin:/bin'; // as an app gets it
const P = require('../plugins/agent/providers.js');

// A stand-in npm: writes the package it's asked for into --prefix, and what it was given beside it.
const NPM_CLI = `
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
if (a[0] === '-v') { console.log('10.0.0'); process.exit(0); }
const dir = a[a.indexOf('--prefix') + 1];
const spec = a[a.length - 1];
const at = spec.lastIndexOf('@');
const name = spec.slice(0, at), version = spec.slice(at + 1);
const pkg = path.join(dir, 'node_modules', ...name.split('/'));
fs.mkdirSync(pkg, { recursive: true });
fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name, version }));
fs.writeFileSync(path.join(dir, 'npm-args.json'), JSON.stringify({ args: a, path: process.env.PATH }));
console.log('added 1 package');
`;
// A stand-in node: says its version, else is this test's node.
const nodeScript = (v) => `#!/bin/sh\nif [ "$1" = "-v" ]; then echo ${v}; exit 0; fi\nexec "${process.execPath}" "$@"\n`;
const write = (f, body, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); if (mode) fs.chmodSync(f, mode); };
// A folder like Homebrew's bin: node, and npm (its script, run by that node).
function binDir(dir, v) {
  write(path.join(dir, 'node'), nodeScript(v), 0o755);
  write(path.join(dir, 'npm-cli.js'), NPM_CLI);
  write(path.join(dir, 'npm'), `#!/bin/sh\nexec node "$(dirname "$0")/npm-cli.js" "$@"\n`, 0o755); // as npm's: node from PATH
  return dir;
}

(async () => {
  try {

    // 1. Found in a folder of its own; one with an old node passed over.
    const old = binDir(path.join(tmp, 'old'), 'v16.20.0');
    const brew = binDir(path.join(tmp, 'brew'), 'v22.3.0');
    process.env.TWINDESK_NPM_DIRS = [old, brew].join(path.delimiter);
    const f = P.findNpm(path.join(tmp, 'd1'));
    assert.deepStrictEqual([f.where, f.cmd], [brew, path.join(brew, 'npm')], 'the first good one, node 16 passed over');
    const v = await P.install(path.join(tmp, 'd1'), 'claude', () => {});
    assert.strictEqual(v, P.PROVIDERS.claude.version);
    const got = JSON.parse(fs.readFileSync(path.join(tmp, 'd1', 'sdk', 'npm-args.json'), 'utf8'));
    assert.ok(got.args.includes(`--os=${process.platform}`) && got.args.includes(`--cpu=${process.arch}`), 'this system’s native binary');
    assert.strictEqual(got.path.split(path.delimiter)[0], brew, 'npm’s folder first on PATH (its #!/usr/bin/env node)');

    // 2. No npm anywhere: Node.js from "nodejs.org", checked, unpacked, used, and found again later.
    delete process.env.TWINDESK_NPM_DIRS;
    if (P.findNpm(path.join(tmp, 'd2'))) { console.log('plugin-agent-install: npm is in /usr/bin here, step 2 skipped'); return finish(); }
    const arch = process.arch;
    const sys = process.platform === 'darwin' ? 'darwin' : 'linux';
    const ver = 'v99.1.0';
    const name = `node-${ver}-${sys}-${arch}`;
    const stage = path.join(tmp, 'dist', name);
    write(path.join(stage, 'bin', 'node'), nodeScript(ver), 0o755);
    write(path.join(stage, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), NPM_CLI);
    const tarball = path.join(tmp, 'dist', `${name}.tar.gz`);
    execFileSync('tar', ['-czf', tarball, '-C', path.join(tmp, 'dist'), name]);
    let sum = crypto.createHash('sha256').update(fs.readFileSync(tarball)).digest('hex');
    const key = sys === 'darwin' ? `osx-${arch}-tar` : `linux-${arch}`;
    const server = http.createServer((req, res) => {
      if (req.url === '/index.json') return res.end(JSON.stringify([{ version: 'v100.0.0', lts: false, files: [key] }, { version: ver, lts: 'Test', files: [key] }]));
      if (req.url === `/${ver}/SHASUMS256.txt`) return res.end(`${'0'.repeat(64)}  other.tar.gz\n${sum}  ${name}.tar.gz\n`);
      if (req.url === `/${ver}/${name}.tar.gz`) return res.end(fs.readFileSync(tarball));
      res.statusCode = 404;
      res.end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    process.env.TWINDESK_NODE_DIST = `http://127.0.0.1:${server.address().port}`;

    sum = 'f'.repeat(64); // a tarball that doesn't match: refused, nothing left
    await assert.rejects(P.install(path.join(tmp, 'd2'), 'claude', () => {}), /didn’t match its checksum/);
    assert.ok(!fs.existsSync(path.join(tmp, 'd2', 'node', 'current')));
    sum = crypto.createHash('sha256').update(fs.readFileSync(tarball)).digest('hex');

    const lines = [];
    assert.strictEqual(await P.install(path.join(tmp, 'd2'), 'codex', (l) => lines.push(l)), P.PROVIDERS.codex.version);
    assert.ok(lines.some((l) => /getting Node\.js from nodejs\.org/.test(l)) && lines.some((l) => l === `Node.js ${ver} ready, in this plugin’s folder`), lines.join(' | '));
    assert.ok(!lines.some((l) => /v100/.test(l)), 'the newest LTS, not the newest');
    const own = P.findNpm(path.join(tmp, 'd2'));
    assert.deepStrictEqual([own.where, own.cmd], ['Node.js in this plugin’s folder', path.join(tmp, 'd2', 'node', 'current', 'bin', 'node')], 'found again next time');
    assert.deepStrictEqual(fs.readdirSync(path.join(tmp, 'd2', 'node')), ['current'], 'the download and the unpacking folder gone');
    server.close();
    finish();
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
})();

function finish() {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-agent-install: ok');
}
