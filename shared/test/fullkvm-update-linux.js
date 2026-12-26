// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Exercise the Linux preload, manager and version handshake without a real service or pkexec.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { SvcLink } = require('../fullkvm/svc-link.js');
const { EventEmitter } = require('events');

if (process.platform === 'win32') { console.log('fullkvm-update-linux: skipped (needs Unix paths)'); process.exit(0); }
const unit = '/etc/systemd/system/twindesk-fullkvm.service';
const conf = '/etc/twindesk/fullkvm.json';
const runtime = '/usr/local/lib/twindesk/runtime';
const manifest = runtime + '/resources/app/package.json';
const files = new Map([[unit, 'ExecStart=' + runtime + '/twindesk launcher'], [conf, '{"mode":"system"}'], [manifest, '{"version":"3.3.5"}']]);
const exists = (p) => files.has(p);
const read = (p, ...args) => {
  if (files.has(p)) return files.get(p);
  if (p === manifest) throw Object.assign(new Error('no manifest'), { code: 'ENOENT' });
  return fs.readFileSync(p, ...args);
};
let api, handler, denied = false;
const requests = [];
const manifestHash = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname, '../../linux/package.json'))).digest('hex');
const electron = {
  app: { getPath: () => '/mock/user-data', getVersion: () => '3.5.1' },
  ipcMain: { handle(channel, fn) { assert.strictEqual(channel, 'fullkvm'); handler = fn; } },
  session: { defaultSession: { registerPreloadScript() {} } },
  contextBridge: { exposeInMainWorld(name, obj) { assert.strictEqual(name, 'tdFullKvm'); api = obj; } },
  ipcRenderer: { invoke(channel, ...args) { assert.strictEqual(channel, 'fullkvm'); return handler({}, ...args); } },
};
const processes = {
  spawn: () => ({ on() {}, unref() {} }), // no seat guard
  execFile(cmd, args, opts, cb) {
    if (cmd === 'systemctl') return cb(null, 'active', '');
    assert.strictEqual(cmd, 'pkexec');
    requests.push(args.slice(4));
    setImmediate(() => cb(denied ? { code: 126 } : null, '', ''));
  },
};
const svc = new SvcLink('/mock/socket');
const helper = { svc, get viaService() { return svc.connected; } };
const original = Module._load;
const appImage = process.env.APPIMAGE;
async function test() {
  Module._load = function (id, parent, ...rest) {
    if (id === 'electron') return electron;
    if (id === 'child_process') return processes;
    if (id === 'fs') return { ...fs, existsSync: exists, readFileSync: read };
    if (id === '../../shared/pkexec.js') return { command: (cmd, args) => [cmd, args] };
    if (id === '../../shared/fullkvm/unlock-host.js') return { unlockHost: () => ({}) };
    return original.call(this, id, parent, ...rest);
  };
  const manager = require('../../linux/fullkvm/manager.js');
  manager.attach({ helper });
  require('../../linux/fullkvm/preload.js');
  Module._load = original;

  process.env.APPIMAGE = '/mock/AppImage without extension';
  assert.deepStrictEqual((await api.state()).update, { installed: '3.3.5', current: '3.5.1', canUpdate: true });
  await api.set('system');
  assert.strictEqual(requests.length, 0);
  const updating = api.update();
  await assert.rejects(api.update(), /already in progress/);
  assert.strictEqual((await updating).mode, 'system');
  assert.deepStrictEqual(requests.pop(), ['update', process.env.APPIMAGE, '@APPDIR', manifestHash]);
  files.set(unit, 'ExecStart=/usr/local/lib/twindesk/TwinDesk-FullKVM.AppImage launcher');
  assert.strictEqual((await api.state()).update.installed, '');
  denied = true;
  assert.match((await api.update()).error, /approval/);
  denied = false;
  requests.pop();
  files.set(conf, '{"mode":"simple"}');
  delete process.env.APPIMAGE;
  const link = new EventEmitter();
  link.setEncoding = () => {};
  const net = require('net');
  const connect = net.connect;
  try {
    net.connect = () => link;
    svc.exists = () => true;
    svc.start();
  } finally { net.connect = connect; }
  const version = (v) => link.emit('data', JSON.stringify({ event: 'serviceVersion', version: v }) + '\n');
  version('3.5.1');
  link.emit('data', '{"event":"ready","backend":"uinput"}\n');
  assert.strictEqual((await api.state()).update.installed, '3.5.1');
  assert.strictEqual((await api.update()).mode, 'simple');
  assert.deepStrictEqual(requests.pop(), ['update', process.execPath, path.resolve(__dirname, '../..'), manifestHash]);
  version('3.6.0');
  assert.strictEqual((await api.state()).update.canUpdate, false);
  assert.match((await api.update()).error, /unavailable/);
  svc.stopped = true;
  link.emit('close');
  assert.strictEqual(svc.serviceVersion, '');
  files.set(conf, '{"mode":"system","declarative":true}');
  assert.strictEqual((await api.state()).update, null);
  assert.match((await api.update()).error, /NixOS/);
  files.delete(unit);
  files.delete(conf);
  assert.strictEqual((await api.state()).update, null);
  assert.match((await api.update()).error, /unavailable/);
  assert.strictEqual(requests.length, 0);
}
test().finally(() => {
  Module._load = original;
  if (appImage === undefined) delete process.env.APPIMAGE;
  else process.env.APPIMAGE = appImage;
}).then(() => console.log('fullkvm-update-linux: ok')).catch((err) => { console.error(err); process.exitCode = 1; });
