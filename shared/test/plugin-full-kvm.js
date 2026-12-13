// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Login & admin as a plugin (shared/plugins/full-kvm; Windows and Linux, TwinDesk Professional): whether this app uses
// the Full KVM service is shared/fullkvm-gate.js, switched live; shared/edition.js says only whether the build has it.
//   positive  turned on, it tells the app it runs (ctx.app 'fullKvm' running); on, the helper connects to the
//             service, and the unlock host answers
//   negative  until the main serves it, nothing; off, the helper doesn't connect, and when it's turned off while
//             connected it lets the service go and ours is ready again (the input back); the unlock host answers
//             no one; the service isn't removed; turned off: the app told
//   manifest  it fits Windows and Linux and lights up Login & admin and Phone unlock; General › Modules' Login &
//             admin off keeps it off; no longer a module (edition.js has no module switch any more); each main turns
//             the gate off before the helper, serves running() and no longer reads the old module
// Run with: node shared/test/plugin-full-kvm.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const Gate = require('../fullkvm-gate.js');
const main = require('../plugins/full-kvm/main.js');

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

async function plugin() {
  Hooks._reset();
  const running = [];
  const stops = [];
  const started = main.activate({ app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => stops.unshift(fn) });
  await tick();
  assert.deepStrictEqual(running, [], 'waits for the app');
  Hooks.serve('fullKvm', { running: (v) => running.push(v) });
  await started;
  for (const fn of stops) fn();
  assert.deepStrictEqual(running, [true, false]);
}

// A stand-in service on a Unix socket: it says ready, as the service's helper does once it has the mouse and keyboard.
async function helper() {
  if (process.platform === 'win32') return;
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-fullkvm-')), 'kvm.sock');
  const clients = new Set();
  const server = net.createServer((c) => { clients.add(c); c.on('close', () => clients.delete(c)); c.write(JSON.stringify({ event: 'ready', backend: 'test' }) + '\n'); });
  await new Promise((r) => server.listen(sock, r));
  process.env.TWINDESK_KVM_SOCK = sock;
  delete require.cache[require.resolve('../fullkvm/route.js')];
  class Base extends EventEmitter {
    constructor() { super(); this.proc = {}; this.sent = []; }
    request(cmd, args) { return Promise.resolve({ cmd, ...args, port: 4242 }); }
    send(cmd, args) { this.sent.push(cmd); return true; }
  }
  const Helper = require('../fullkvm/route.js')(Base);

  Gate.set(false);
  const h = new Helper();
  let ready = 0;
  h.on('ready', () => { ready += 1; });
  await tick(200);
  assert.strictEqual(h.svc, null, 'off: the service isn’t connected');
  assert.strictEqual(clients.size, 0);
  Gate.set(true);
  h.useService(true);
  for (let i = 0; i < 50 && !h.viaService; i++) await tick();
  assert.strictEqual(h.viaService, true, 'on: the service has the mouse and keyboard');
  assert.ok(h.sent.includes('releaseAll'), 'ours lets go while the service has them');
  const before = ready;
  h.useService(false);
  for (let i = 0; i < 50 && h.svc; i++) await tick();
  assert.strictEqual(h.svc, null, 'off: the service let go');
  assert.ok(ready > before, 'ours is ready again (the mouse and keyboard back)');
  assert.strictEqual((await h.request('lane', { op: 'bind', lane: 1 })).port, 4242, 'its own lane again');
  await new Promise((r) => server.close(r));
  delete process.env.TWINDESK_KVM_SOCK;
}

function manifest() {
  const r = M.manifest(JSON.parse(read('shared/plugins/full-kvm/twindesk-plugin.json')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.ok(!M.fit(r.m, 'mac', '3.3.4').ok, 'not on the Mac (no Full KVM there)');
  assert.deepStrictEqual(r.m.places, ['fullkvm', 'biounlock']);
  assert.deepStrictEqual(main.migrate({ modules: { off: ['fullkvm'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['cursor'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'fullkvm') && Mods.MOVED.includes('fullkvm'), 'no longer a module');
  assert.ok(Mods.scriptOn(['fullkvm'], 'ui-fullkvm.js'), 'its page script always loads');
  assert.ok(!/moduleOff/.test(read('shared/edition.js')), 'edition.js has no module switch any more');
  assert.ok(/id: 'fullkvm',\n    hidden: \(s\) => !!window\.TdPlugin && !window\.TdPlugin\('full-kvm'\)\.running\(s\)/.test(read('shared/ui-fullkvm.js')), 'its page goes while it’s off');
  for (const f of ['linux/fullkvm/manager.js', 'windows/fullkvm/manager.js']) assert.ok(read(f).includes("on: () => require('../../shared/fullkvm-gate.js').on && "), `${f}: the unlock host answers no one while it's off`);
  for (const f of ['linux/main.js', 'windows/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js']) {
    const src = read(f);
    assert.ok(!/moduleOff\(/.test(src), `${f}: the old module no longer read`);
    assert.ok(/const FullKvmGate = require\('[./]+\/shared\/fullkvm-gate\.js'\);\nFullKvmGate\.set\(false\);/.test(src), `${f}: off until it runs, before the helper`);
    assert.ok(/Hooks\.serve\('fullKvm', \{\n    running: \(on\) => \{\n      if \(!FullKvmGate\.set\(on\)\) return;\n      if \(helper && helper\.useService\) helper\.useService\(on\);/.test(src), `${f} serves running(): the helper uses the service or lets it go`);
  }
}

(async () => {
  await plugin();
  await helper();
  manifest();
  console.log('plugin-full-kvm: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
