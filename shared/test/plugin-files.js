// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files as a plugin (shared/plugins/files): the engines stay the app's and read their switches through
// shared/files-gate.js, which reads them off while the plugin is off.
//   positive  turned on, it tells the app Files runs (ctx.app 'files' running); on, Send files sends or keeps what
//             waits, files sent here are taken, the shared folder is offered and the other's connected, and what
//             waited goes once it's on again
//   negative  until the main serves it, nothing; while off: the view reads every switch off (the settings untouched),
//             Send files keeps nothing and sends nothing, Monitor 2 drops and drags out are refused, a device's
//             unasked Send is refused (a Save asked for and ReZume's still come), the shortcuts are off, the shared
//             folder isn't offered or connected and the other side is told to let go, without removing the share;
//             turned off: the app told
//   manifest  it fits each system and lights up File Sharing; General › Modules' Files off keeps it off; no longer
//             a module; each main turns the gate off until it runs and serves running(); its tab, Overview's rows
//             and the device pages' Send files go
// Run with: node shared/test/plugin-files.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const FilesGate = require('../files-gate.js');
const { Outbox } = require('../outbox.js');
const main = require('../plugins/files/main.js');

const T = P.T;
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-files-'));
const load = Module._load;
Module._load = function (id, ...a) {
  if (id === 'electron') {
    return {
      app: { getPath: () => dir },
      shell: {},
      safeStorage: { isEncryptionAvailable: () => false, decryptStringAsync: async () => ({ result: 'pw', shouldReEncrypt: false }) },
    };
  }
  return load.call(this, id, ...a);
};
const FileRecv = require('../../linux/filerecv.js');
const FileDrop = require('../../linux/filedrop.js');
const LinuxSmb = require('../../linux/smb.js');
const { Smb: MacSmb } = require('../../mac/smb.js');
Module._load = load;

async function plugin() {
  Hooks._reset();
  const running = [];
  const c = { stops: [] };
  const ctx = { app: { ready: (n) => Hooks.ready(n) }, onStop: (fn) => c.stops.unshift(fn) };
  const started = main.activate(ctx);
  await tick();
  assert.deepStrictEqual(running, [], 'waits for the app');
  Hooks.serve('files', { running: (v) => running.push(v) });
  await started;
  assert.deepStrictEqual(running, [true]);
  for (const fn of c.stops.splice(0)) fn();
  assert.deepStrictEqual(running, [true, false]);
}

function gate() {
  assert.strictEqual(FilesGate.on, true, 'on by default: an engine without a main is as it was');
  const files = { dropToMac: true, acceptFromMac: true, edgeDrag: true, shortcuts: true, shelf: true, mountMac: true, plain: true, outboxHours: 24, acceptDrops: true, dragEdge: true };
  assert.strictEqual(FilesGate.view(files), files, 'on: the settings themselves');
  assert.strictEqual(FilesGate.set(false), true);
  assert.strictEqual(FilesGate.set(false), false, 'no change');
  const v = FilesGate.view(files);
  for (const k of ['dropToMac', 'acceptFromMac', 'edgeDrag', 'shortcuts', 'shelf', 'mountMac', 'acceptDrops', 'dragEdge']) assert.strictEqual(v[k], false, `off: ${k}`);
  assert.strictEqual(v.plain, true, 'what isn’t a switch of its own stays (the transport’s encryption, kept for ReZume and the phones)');
  assert.strictEqual(v.outboxHours, 24);
  assert.strictEqual(files.dropToMac, true, 'the settings untouched');
  assert.strictEqual(FilesGate.view(undefined), undefined);
  FilesGate.set(true);
}

function outbox() {
  const sent = [];
  let peer = null;
  const box = new Outbox({ send: (e) => { sent.push(e); return true; }, peer: () => peer });
  FilesGate.set(false);
  peer = { id: 'pc', name: 'PC' };
  assert.strictEqual(box.add([__filename]), null, 'off: Send files neither sends nor keeps');
  assert.deepStrictEqual(sent, []);
  FilesGate.set(true);
  box.connected(); // the device was here once
  peer = null;
  assert.strictEqual(box.add([__filename]), 'queued', 'on, nothing connected: kept for the device');
  FilesGate.set(false);
  peer = { id: 'pc', name: 'PC' };
  box.connected();
  assert.deepStrictEqual(sent, [], 'off: what waits doesn’t go');
  assert.strictEqual(box.entries.length, 1, 'it still waits');
  FilesGate.set(true);
  box.connected(); // the main, once the plugin runs again
  assert.strictEqual(sent.length, 1, 'on again: it goes');
  assert.strictEqual(box.add([__filename]), 'sent', 'on, connected: sent now');
}

function link() {
  const l = new EventEmitter();
  l.sent = [];
  l.send = (m) => { l.sent.push(m); return true; };
  l.status = { state: 'connected' };
  l.snapshot = () => ({ link: { address: '192.168.1.2' }, session: { name: 'PC' } });
  return l;
}

async function sendAndReceive() {
  // Sending (linux/filedrop.js): Monitor 2 drops and drags out follow the gate; ReZume's batches don't read it.
  const settings = { files: { dropToMac: true, acceptFromMac: true, outboxHours: 24 } };
  const l = link();
  const drop = new FileDrop({ link: l, settings, onProgress() {} });
  FilesGate.set(false);
  assert.strictEqual(drop._sends(), false, 'off: nothing dropped or dragged out');
  assert.strictEqual(drop.prepareDrag([__filename]), null, 'off: no drag out');
  assert.strictEqual(drop.send([__filename]), null, 'off: Send files refused');
  FilesGate.set(true);
  assert.strictEqual(drop._sends(), true, 'on: as its switch says');
  settings.files.dropToMac = false;
  assert.strictEqual(drop._sends(), false, 'on, its switch off: off');

  // Receiving (linux/filerecv.js): a device's unasked Send is refused while off; asked for, it comes.
  const r = link();
  const recv = new FileRecv({ link: r, settings, helper: { request: async () => ({ path: dir }) }, onChange() {} });
  const offer = (batch, drop) => r.emit(T.FILE_OFFER, { id: batch + '-0', batch, drop, name: 'a.txt', rel: 'a.txt', size: 1, count: 1 });
  FilesGate.set(false);
  offer('b1', 'send');
  await tick();
  assert.deepStrictEqual(r.sent.filter((m) => m.t === T.FILE_REFUSE).map((m) => m.why), ['not_allowed'], 'off: refused');
  recv.askedSends();
  offer('b2', 'send');
  recv.expectBatch('rz-1', dir);
  offer('rz-1', 'rezume');
  await tick();
  assert.strictEqual(r.sent.filter((m) => m.t === T.FILE_REFUSE).length, 1, 'a Save asked for, and ReZume’s, still come');
  FilesGate.set(true);
  recv.askedUntil = 0;
  offer('b3', 'send');
  await tick();
  assert.strictEqual(r.sent.filter((m) => m.t === T.FILE_REFUSE).length, 1, 'on: taken');
  r.emit('closed');
  l.emit('closed');
}

async function sharedFolder() {
  // Linux (linux/smb.js): off, the other computer is told to let go, the share stays; on, it's offered again.
  const settings = { files: { shareOn: true, mountMac: true } };
  const l = link();
  const smb = new LinuxSmb({ link: l, settings, save() {}, onChange() {} });
  smb._creds = () => ({ user: 'macshare', password: 'pw' });
  let removed = 0;
  smb.unshare = async () => { removed += 1; };
  let mounted = 0;
  smb.mounted = { uri: 'smb://x', path: '/x' };
  smb._unmount = async () => { smb.mounted = null; };
  FilesGate.set(false);
  smb.applyFiles();
  await tick();
  assert.ok(l.sent.some((m) => m.t === T.SMB_REVOKE), 'off: the other computer lets go');
  assert.ok(!l.sent.some((m) => m.t === T.SMB_OFFER), 'off: not offered');
  assert.strictEqual(removed, 0, 'the share and its account stay (no password prompt)');
  assert.strictEqual(settings.files.shareOn, true, 'its switch stays on');
  assert.strictEqual(smb.mounted, null, 'off: the other computer’s folder here goes');
  l.emit(T.SMB_OFFER, { share: 'MacShare', user: 'u', password: 'p' });
  smb.mount = async () => { mounted += 1; };
  await tick();
  l.emit('welcome');
  assert.ok(!l.sent.some((m) => m.t === T.SMB_OFFER), 'off: a new session isn’t offered it either');
  l.sent.length = 0;
  FilesGate.set(true);
  smb.applyFiles();
  await tick();
  assert.ok(l.sent.some((m) => m.t === T.SMB_OFFER && m.password === 'pw'), 'on: offered again');
  assert.strictEqual(mounted, 1, 'on: the other computer’s folder connects again');

  // The Mac (mac/smb.js): the same, and Stop sharing (an administrator's prompt) never runs.
  const server = new EventEmitter();
  server.current = { name: 'PC' };
  server.server = { current: { address: '192.168.1.3', transport: 'tcp' } };
  server.sent = [];
  server.sendToClient = (m) => server.sent.push(m);
  const ms = { smb: { sharing: true, folder: '/tmp/x', secret: Buffer.from('s').toString('base64'), connectPc: true } };
  const mac = new MacSmb({ server, helper: { on() {}, request: async () => ({}) }, getSettings: () => ms, saveSettings() {} });
  let stopped = 0;
  mac.stopSharing = async () => { stopped += 1; };
  FilesGate.set(false);
  mac.applyFiles();
  server.emit('client');
  await tick();
  assert.ok(server.sent.some((m) => m.t === T.SMB_REVOKE), 'the Mac, off: the PC lets go');
  assert.ok(!server.sent.some((m) => m.t === T.SMB_OFFER), 'the Mac, off: not offered');
  assert.strictEqual(stopped, 0, 'the share stays');
  assert.strictEqual(ms.smb.sharing, true);
  mac.offer = { share: 'PcShare', user: 'u', password: 'p', port: 445, host: '192.168.1.3' };
  await mac.mountPc();
  assert.strictEqual(mac.mount.busy, false, 'the Mac, off: the PC’s folder isn’t connected');
  server.sent.length = 0;
  FilesGate.set(true);
  mac.mountPc = async () => {};
  mac.applyFiles();
  await tick();
  assert.ok(server.sent.some((m) => m.t === T.SMB_OFFER), 'the Mac, on: offered again');
}

function manifest() {
  const root = path.join(__dirname, '..', '..');
  const dirOf = path.join(__dirname, '..', 'plugins', 'files');
  const r = M.manifest(JSON.parse(fs.readFileSync(path.join(dirOf, 'twindesk-plugin.json'), 'utf8')), { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.places, ['files', 'airplay'], 'its page and AirPlay & SMB’s folder card');
  assert.deepStrictEqual(main.migrate({ modules: { off: ['files'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['mirror'] } }), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'files') && Mods.MOVED.includes('files'), 'no longer a module');
  for (const s of ['ui-files.js', 'ui-drive.js']) assert.ok(Mods.scriptOn(['mirror'], s), `${s} always loads`);
  for (const sys of ['linux', 'windows', 'mac']) {
    assert.ok(/hidden: \(s\) => !!FilesPlugin\(\) && !FilesPlugin\(\)\.running\(s\)/.test(fs.readFileSync(path.join(root, sys, 'ui-files.js'), 'utf8')), `${sys}: its tab goes while it's off`);
    assert.ok(/PLUGGED = \[[^\]]*'files'/.test(fs.readFileSync(path.join(root, sys, 'mesh', 'ui-overview.js'), 'utf8')), `${sys}: Overview's Shared folder rows go while it's off`);
  }
  for (const f of ['ui-device-pc.js', 'ui-device-android.js', 'ui-device-ios.js', 'ui-device-parts.js']) {
    assert.ok(/window\.TdPlugin\('files'\)\.running\(s\)/.test(fs.readFileSync(path.join(root, 'shared', f), 'utf8')), `${f}: Send files goes while it's off`);
  }
  for (const f of ['linux/main.js', 'windows/main.js', 'linux/mesh/main.js', 'windows/mesh/main.js', 'mac/main.js', 'mac/mesh/main.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(/const FilesGate = require\('[./]+\/shared\/files-gate\.js'\);\nFilesGate\.set\(false\);/.test(src), `${f}: off until it runs`);
    assert.ok(/Hooks\.serve\('files', \{\n    running: \(on\) => \{\n      if \(!FilesGate\.set\(on\)\) return;/.test(src), `${f} serves running()`);
    assert.ok(/smb\.applyFiles\(\);/.test(src) && /outbox\.connected\(\);/.test(src) && /drive\.stop\(\);/.test(src) && /drive\.resume\(\);/.test(src), `${f}: the shared folder, what waits and Drive follow it`);
    assert.ok(!/modulesAtStart\.includes\('files'\)/.test(src) && /on: \(\) => settings\.files\.shelf === true && FilesGate\.on/.test(src), `${f}: the File Shelf follows it`);
    assert.ok(/if \(FilesGate\.on && \(settings\.drive\.on/.test(src) && /\(\) => \(FilesGate\.on \? (svc\.)?loadDrive\(\) : null\)/.test(src), `${f}: Drive loads only while it runs`);
    assert.ok(/\.\.\.\(FilesGate\.on \? \[\] : \['files'\]\)/.test(src), `${f}: the tray's Files items go while it's off`);
  }
  for (const f of ['linux/filedrop.js', 'windows/filedrop.js', 'linux/filerecv.js', 'windows/filerecv.js', 'linux/dragrecv.js', 'windows/dragrecv.js', 'mac/drop.js']) {
    assert.ok(/if \(!FilesGate\.on\) return false;/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} reads the gate`);
  }
  for (const f of ['linux/kvm.js', 'windows/kvm.js', 'linux/mesh/kvm.js', 'windows/mesh/kvm.js']) {
    assert.ok(!/this\.settings\.files[^)]/.test(fs.readFileSync(path.join(root, f), 'utf8').replace(/FilesGate\.view\(this\.settings\.files\)/g, '')), `${f}: every read through the gate`);
  }
  for (const f of ['linux/fclip.js', 'windows/fclip.js', 'mac/fclip.js', 'mac/dragin.js', 'mac/filesend.js', 'mac/mesh/sendset.js']) {
    assert.ok(/FilesGate\.view\(this\.(settings\.files|getSettings\(\)\.files)\)/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f} reads through the gate`);
  }
  for (const f of ['shared/smb-mesh.js', 'mac/mesh/smbset.js']) assert.ok(/applyFiles\(\) \{/.test(fs.readFileSync(path.join(root, f), 'utf8')), `${f}: every device's`);
  const host = fs.readFileSync(path.join(root, 'shared', 'drive-host.js'), 'utf8');
  assert.ok(/resume: \(\) => \(cfg\(\)\.on \|\| cfg\(\)\.folders\.length \? start\(\) : undefined\)/.test(host), 'Drive resumes what was on');
}

(async () => {
  await plugin();
  gate();
  outbox();
  await sendAndReceive();
  await sharedFolder();
  manifest();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('plugin-files: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
