// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins › Download skills for plugins (shared/plugin-skills, shared/zipstore.js): the zip opens and holds both
// skills and the guide; the skills are valid Claude Code skills whose references are there; the starter plugin is
// a valid manifest that really runs in two hosts over a mesh, and its own test passes; every build ships the
// folder; the Plugins page has the button. Run with: node shared/test/plugin-skills.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const Z = require('../zipstore.js');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');

const ROOT = path.join(__dirname, '..', '..');
const SKILLS = path.join(__dirname, '..', 'plugin-skills');
const TEMPLATE = path.join(SKILLS, 'twindesk-plugin', 'templates');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-skills-'));
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

// A zip's entries back (stored ones), from its central directory, checking each one's CRC.
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'an end of central directory');
  const n = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = new Map();
  for (let i = 0; i < n; i++) {
    assert.strictEqual(buf.readUInt32LE(at), 0x02014b50);
    const crc = buf.readUInt32LE(at + 16), size = buf.readUInt32LE(at + 24), nlen = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42);
    const name = buf.slice(at + 46, at + 46 + nlen).toString('utf8');
    const data = buf.slice(local + 30 + buf.readUInt16LE(local + 26), local + 30 + buf.readUInt16LE(local + 26) + size);
    assert.strictEqual(Z.crc32(data), crc, name + ' crc');
    out.set(name, data);
    at += 46 + nlen;
  }
  return out;
}

(async () => {
  // ---- the zip writer ----
  assert.strictEqual(Z.crc32(Buffer.from('123456789')), 0xcbf43926, 'the standard CRC-32 check value');
  const small = unzip(Z.zip([{ name: 'a/b.txt', data: 'héllo' }, { name: 'c.bin', data: Buffer.from([0, 1, 2]) }]));
  assert.strictEqual(small.get('a/b.txt').toString(), 'héllo');
  assert.deepStrictEqual([...small.get('c.bin')], [0, 1, 2]);
  assert.throws(() => Z.zip([{ name: '../evil', data: 'x' }]), /bad name/, 'no way out of the folder');
  assert.throws(() => Z.zip([{ name: '', data: 'x' }]), /bad name/);

  // ---- the host saves it ----
  const host = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(__dirname, '..', 'plugins'), userDir: path.join(tmp, 'plugins'), dataDir: tmp, services: {}, push: () => {}, log: () => {} });
  host.start();
  assert.deepStrictEqual(await host.act({ do: 'skills' }), { ok: false, error: '' }, 'no place picked (no save dialog here): nothing');
  const to = path.join(tmp, 'skills.zip');
  const r = await host.act({ do: 'skills', path: to });
  assert.ok(r.ok && r.path === to, 'saved');
  const files = unzip(fs.readFileSync(to));
  for (const f of ['README.md', 'TwinDesk-plugin-guide.pdf', 'twindesk-plugin/SKILL.md', 'twindesk-plugin-review/SKILL.md',
    'twindesk-plugin/templates/twindesk-plugin.json', 'twindesk-plugin/templates/main.js', 'twindesk-plugin/templates/test.js']) {
    assert.ok(files.has('twindesk-plugin-skills/' + f), f + ' in the zip');
  }
  assert.strictEqual(files.get('twindesk-plugin-skills/TwinDesk-plugin-guide.pdf').slice(0, 5).toString(), '%PDF-', 'the guide is a PDF');
  assert.ok(fs.readFileSync(path.join(ROOT, 'docs', 'plugin-guide.pdf')).equals(fs.readFileSync(path.join(SKILLS, 'TwinDesk-plugin-guide.pdf'))), 'docs/ and the zip hold the same guide');

  // ---- the skills: valid Claude Code skills, every reference they name is there ----
  for (const skill of ['twindesk-plugin', 'twindesk-plugin-review']) {
    const md = fs.readFileSync(path.join(SKILLS, skill, 'SKILL.md'), 'utf8');
    const fm = /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/.exec(md);
    assert.ok(fm, skill + ': frontmatter with name and description');
    assert.strictEqual(fm[1], skill, 'its name is its folder');
    assert.ok(fm[2].length > 80 && fm[2].length < 1024, skill + ': a description that says when to use it');
  }
  const main = fs.readFileSync(path.join(SKILLS, 'twindesk-plugin', 'SKILL.md'), 'utf8');
  for (const ref of new Set(main.match(/reference\/[a-z-]+\.md/g))) assert.ok(fs.existsSync(path.join(SKILLS, 'twindesk-plugin', ref)), ref + ' is there');
  // What the skills say must stay true of the plugin system: the first-party list, the engines, the id rule.
  const ctxMd = fs.readFileSync(path.join(SKILLS, 'twindesk-plugin', 'reference', 'ctx.md'), 'utf8');
  const firstParty = Object.entries(M.CAPS).filter(([, c]) => c.firstParty).map(([k]) => k).sort();
  assert.ok(firstParty.length >= 10, 'the model marks its first-party capabilities');
  for (const cap of Object.keys(M.CAPS)) assert.ok(ctxMd.includes('`' + cap + '`'), 'ctx.md names ' + cap);
  // The lists of first-party capabilities in the skills are the model's, no more, no less.
  const listed = (f, re) => { const m = re.exec(fs.readFileSync(path.join(SKILLS, f), 'utf8')); assert.ok(m, f + ': its list'); return m[1].match(/[a-z]+/gi).sort(); };
  assert.deepStrictEqual(listed('twindesk-plugin/SKILL.md', /also the first-party ones \(([^)]*)\)/), firstParty, 'SKILL.md’s list');
  assert.deepStrictEqual(listed('twindesk-plugin-review/SKILL.md', /no first-party capability \(([^)]*)\)/), firstParty, 'the review’s list');
  assert.deepStrictEqual(listed('twindesk-plugin/templates/test.js', /const firstParty = \[([^\]]*)\]/), firstParty, 'the starter test’s list');

  // ---- the starter: a valid manifest for a hand-added plugin, on every system ----
  const raw = JSON.parse(fs.readFileSync(path.join(TEMPLATE, 'twindesk-plugin.json'), 'utf8'));
  const v = M.manifest(raw);
  assert.ok(v.ok, v.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(v.m, sys, '3.3.4').ok, 'fits ' + sys);

  // It installs and runs in two real hosts over a mesh: a hello goes and comes back.
  const nodes = new Map();
  const node = (id) => {
    const n = { id, handlers: new Map(), peer: new Map(), connected: new Set() };
    nodes.set(id, n);
    n.hub = {
      bus: {
        on: (t, fn) => { if (!n.handlers.has(t)) n.handlers.set(t, []); n.handlers.get(t).push(fn); },
        onPeer: (e, fn) => { if (!n.peer.has(e)) n.peer.set(e, []); n.peer.get(e).push(fn); },
        send: (to, m) => { if (!n.connected.has(to)) return false; const j = JSON.stringify(m); setImmediate(() => { for (const fn of nodes.get(to).handlers.get(m.t) || []) fn(JSON.parse(j), id); }); return true; },
        connectedIds: () => [...n.connected],
      },
      peers: () => [...n.connected].map((x) => ({ id: x, name: x.toUpperCase(), os: 'linux', connected: true })),
    };
    return n;
  };
  const mk = (name, system) => {
    const dir = path.join(tmp, name);
    fs.mkdirSync(dir, { recursive: true });
    return new PluginHost({ system, version: '3.3.4', bundledDir: path.join(tmp, 'none'), userDir: path.join(dir, 'plugins'), dataDir: dir, services: {}, push: () => {}, log: () => {} });
  };
  const a = node('a'), b = node('b');
  const A = mk('A', 'linux'), B = mk('B', 'win');
  for (const [H, n] of [[A, a], [B, b]]) {
    H.start();
    H.attach({ hub: n.hub });
    const ins = H.install(TEMPLATE);
    assert.ok(ins.ok, ins.error);
    await H.act({ do: 'set', id: 'hello-devices', on: true });
  }
  a.connected.add('b'); b.connected.add('a');
  for (const fn of a.peer.get('welcome') || []) fn('b');
  for (const fn of b.peer.get('welcome') || []) fn('a');
  await tick(30);
  const said = await A.act({ do: 'call', id: 'hello-devices', op: 'hello' });
  assert.ok(said.ok, said.error);
  assert.strictEqual(said.value.length, 1);
  assert.match(said.value[0].text, /^Hello from /, 'the other host answered with its greeting');
  const card = A.view().list.find((p) => p.id === 'hello-devices').cards[0];
  assert.strictEqual(card.title, 'Devices');
  await A.act({ do: 'set', id: 'hello-devices', on: false });
  assert.strictEqual(A.view().list.find((p) => p.id === 'hello-devices').running, false, 'off');

  // Its own standalone test passes.
  const work = path.join(tmp, 'starter');
  fs.mkdirSync(work);
  for (const f of fs.readdirSync(TEMPLATE)) fs.copyFileSync(path.join(TEMPLATE, f), path.join(work, f));
  assert.match(execFileSync(process.execPath, [path.join(work, 'test.js')], { encoding: 'utf8' }), /hello-devices: ok/);

  // ---- every build ships the folder; the Plugins page has the button ----
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(/name === 'plugin-skills'/.test(read('windows/installer/build.js')), 'Windows build');
  assert.ok(/name === 'plugin-skills'/.test(read('linux/installer/build.js')), 'Linux build');
  assert.ok(/cp -R "\$ROOT\/shared\/plugin-skills"/.test(read('mac/build-app.sh')), 'Mac build');
  assert.ok(/call\(\{ do: 'skills' \}\)/.test(read('shared/ui-plugins.js')) && /t\('Download skills for plugins'\)/.test(read('shared/ui-plugins.js')), 'the button');
  const en = require('../lang/en.js');
  for (const k of ['Download skills for plugins', 'Make a plugin with Claude', 'Saved: {path}']) assert.ok(k in en, k + ' translated');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('plugin-skills: ok');
})().catch((e) => { console.error(e); process.exit(1); });
