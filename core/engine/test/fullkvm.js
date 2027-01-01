// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// fullkvm.cpp against linux/fullkvm/manager.js and windows/fullkvm/manager.js: turned on, off and between, updated, phones added, on NixOS, with
// files missing and programs that fail; what's handed to the administrator's program is compared whole, files and all.
// node fullkvm.js <program> [seed] [scripts]
'use strict';
if (!process.getuid) process.getuid = () => 0; // Windows, for Linux' and the Mac's scripts
const fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 1500;
const T = require('./pretend.js')(seed), { r, pick, int, w, say, quiet } = T;
const ROOT = path.join(__dirname, '../../..'), J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v)), yes = (p = 0.5) => r() < p, may = (v, p = 0.5) => (r() < p ? v : undefined);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fk-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
process.on('unhandledRejection', (e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
const lines = [], want = [], seen = {};
let x = null, made = 0;

// ---- a pretend disk but for the temporary folder ----
const real = { ...fs }, mine = (p) => !x || x.loading || String(p).startsWith(TMP);
fs.existsSync = (p) => (mine(p) ? real.existsSync(p) : p in x.facts.files);
fs.readFileSync = (p, e) => {
  if (mine(p)) return real.readFileSync(p, e);
  if (!(p in x.facts.files)) throw Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' });
  return e ? x.facts.files[p] : Buffer.from(x.facts.files[p]);
};
fs.copyFileSync = (a, b) => real.writeFileSync(b, x.facts.files[a]);
fs.mkdtempSync = (p) => { const d = path.join(TMP, path.basename(p) + ++made); real.mkdirSync(d); return d; };
const held = (dir) => real.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => real.statSync(f).isFile()).sort().map((f) => [f.slice(dir.length), real.readFileSync(f, 'utf8')]);
const execFile = (cmd, args, o, cb) => {
  const c = [cmd, ...args];
  T.ask('run', [[...c, ...c.filter((a) => a.startsWith(TMP)).map((a) => held(path.join(TMP, a.slice(TMP.length + 1).split(/[\\/]/)[0])))], o.timeout]).then((a) => cb(a.code ? Object.assign(new Error('x'), { code: a.code < 0 ? 'ENOENT' : a.code }) : null, a.out, a.err));
};
let spawned;
const spawn = (...a) => { spawned = [a[0], ...a[1]]; return Object.assign(new EventEmitter(), { unref() {} }); };
let handle;
const electron = { app: { getPath: () => '/data', getVersion: () => x.version }, ipcMain: { handle: (_n, f) => { handle = f; } }, session: { defaultSession: { registerPreloadScript() {} } }, screen: { getAllDisplays: () => x.facts.displays.map((d) => ({ ...d, more: 1 })) } };
const unlockHost = require(ROOT + '/shared/fullkvm/unlock-host.js').unlockHost;
const back = T.stand({ electron, child_process: { ...require('child_process'), execFile, spawn }, '../identity.js': { readPass: () => 'secret words' }, '../../shared/fullkvm/unlock-host.js': { unlockHost: (o) => { x.o = o; return unlockHost(o); } },
  '../../shared/pkexec.js': { command: (c, a) => [c, a] } });
const dir = { linux: ROOT + '/linux/fullkvm/manager.js', win32: ROOT + '/windows/fullkvm/manager.js' };
os.hostname = () => 'desk'; os.userInfo = () => ({ username: 'me' });
const print = console.log; console.warn = () => {}; console.log = (...a) => { if (!x) print(...a); };

const ENV = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'APPIMAGE', 'HOME', 'PATH', 'LANG'];
const said = (p) => { p.then((s) => say('said', '', s), (e) => say('said', e.message, null)); };
const DO = {
  new(v) {
    T.fresh(); made = 0; x = v;
    if (v.appImage) process.env.APPIMAGE = v.appImage; else delete process.env.APPIMAGE;
    process.env.USERDOMAIN = v.domain;
    const f = dir[v.windows ? 'win32' : 'linux'];
    delete require.cache[path.resolve(f)];
    const svc = Object.assign(new EventEmitter(), { send: (c, a) => say('tell', c, a), request: (c, a, ms) => T.ask(c, { ...a, ms }) });
    Object.defineProperty(svc, 'connected', { get: () => x.facts.service }); Object.defineProperty(svc, 'serviceVersion', { get: () => x.facts.version });
    const helper = { svc }; Object.defineProperty(helper, 'viaService', { get: () => x.facts.service });
    const hub = { peers: () => [], sessions: new Map(), bus: { send: () => false, on() {}, onPeer() {} } };
    x.loading = true; const M = require(f); x.loading = false;
    M.attach({ helper, hub, name: () => 'desk', settings: () => ({ get fullkvm() { return x.facts.settings || undefined; }, set fullkvm(s) { x.facts.settings = J(s); } }), save: () => say('saved', x.facts.settings) });
  },
  facts(v) { Object.assign(x.facts, v); },
  op(op, a, b) { said(handle(null, op, a === null ? undefined : a, b === null ? undefined : b)); },
  enroll(k) { x.o.enroll(k).then(() => say('enrolled', ''), (e) => say('enrolled', e.message)); }, remove(k) { x.o.remove(k).then(() => say('removed', ''), (e) => say('removed', e.message)); },
  answer: T.answer,
};
async function ask(op, ...a) {
  w.log = []; lines.push(JSON.stringify([op, ...J(a)]));
  await DO[op](...J(a)); await quiet();
  want.push(J(w.log));
  for (const l of w.log) if (l[0] === 'said') { const n = l[1] || (l[2] && l[2].error) || 'fine'; seen[n] = (seen[n] || 0) + 1; }
}
const UNIT = '/etc/systemd/system/twindesk-fullkvm.service', CONF = '/etc/twindesk/fullkvm.json', RT = '/usr/local/lib/twindesk/runtime';
const F = path.join(ROOT, 'linux/fullkvm'), WF = path.join(ROOT, 'windows/fullkvm');
const json = (o) => JSON.stringify(o);
const etc = () => pick([{}, {}, { [UNIT]: 'ExecStart=/x', [CONF]: '{"mode":"simple"}' }, { [UNIT]: `[Service]\nExecStart=${RT}/twindesk /b\n`, [CONF]: '{"mode":"system"}' }, { [UNIT]: `ExecStart=${RT}/twindesk /b`, [CONF]: 'junk' }, { [UNIT]: '', [CONF]: '{"mode":"system","declarative":true}' }, { '/etc/NIXOS': '' }, { [UNIT]: '' }]);
const VERSIONS = ['4.0.0', '3.9', '4.0.0-beta.2', '4.1.0', '', 'dev'];
const both = (d, name, text) => ({ [d + '/bin/' + name]: text, [path.join(d, 'bin', name)]: text }); // as either writes it on Windows
const files = () => ({ ...etc(), [ROOT + '/linux/package.json']: '{"version":"4.0.0"}', [path.join(ROOT, 'linux/package.json')]: '{"version":"4.0.0"}', [F + '/install.sh']: '#!/bin/sh\necho "é"\n', [path.join(F, 'install.sh')]: '#!/bin/sh\necho "é"\n', [ROOT + '/linux/fullkvm/install.sh']: '#!/bin/sh\necho "é"\n', ...(yes(0.9) ? both(F, 'pam_twindesk.so', '\x7fELF module') : {}), ...(yes(0.8) ? { [RT + '/resources/app/package.json']: pick([json({ version: pick(VERSIONS) }), 'junk', '{"version":[]}']) } : {}),
  ...(yes(0.95) ? both(WF, 'twindesk-fullkvm.exe', '') : {}), ...(yes(0.9) ? both(WF, 'TwinDeskUnlock.dll', '') : {}), '/data/device.json': '{"id":"d"}', ...(yes() ? { '/data/pairings.json': '[]', '/data/settings.json': '{"é":1}' } : {}), ...(yes(0.8) ? { '/data/identity/identity.pfx': 'pfx', '/data/identity/identity.pass': 'sealed' } : {}) });
const KEY = () => ({ user: 'me', key: 'key_phone1', pub: 'A'.repeat(90), kind: pick(['fingerprint', 'hello']), name: pick(['Pixel 9', '', 'Ann’s “phone” ' + 'x'.repeat(80), '<>', undefined]), secret: pick(['pass"word é', 'x', '']), k: may('a2V5'), wrapped: may('d3JhcA==') });
async function script() {
  const windows = yes(0.4) || process.platform === 'win32'; // Linux' paths come out a PC's there
  await ask('new', { windows, program: process.execPath, appImage: !windows && yes(0.4) ? '/home/me/Twin Desk.AppImage' : '', app: ROOT, version: pick(VERSIONS.slice(0, 4)), domain: 'DOM', tmp: TMP, facts: { files: files(), service: yes(0.6), version: pick(VERSIONS), settings: pick([null, { unlock: true }, { unlock: true, unlockAsk: true, unlockPhones: true }]), displays: [{ id: 1, label: 'Main', bounds: { x: 0, y: 0, width: 10, height: 5 }, scaleFactor: 1.5 }] } });
  let mode = pick(['off', 'simple', 'system']);
  const answer = async (p = 0.9) => { for (const [id, a] of [...w.asked]) if (yes(p)) {
    let v;
    if (a.what === 'run') {
      const c = a.args[0];
      if (c[1] === '--state') v = { code: 0, out: pick([json({ mode, active: yes() }), json({ mode, active: yes() }), json({ mode, active: yes() }), 'junk', '{"mode":"odd"}']), err: '' };
      else if (c[0] === 'systemctl') v = { code: pick([0, 3]), out: pick(['active\n', 'inactive\n', '']), err: '' };
      else { const code = pick([0, 0, 0, 0, 1, 4, 5, 126, 127, -1]); v = { code, out: 'installed\n', err: code ? pick(['', 'fullkvm: bad', 'one\ntwo\nfullkvm: the last']) : '' }; if (!code && c[1] === '--setup' && ['off', 'simple', 'system'].includes(c[2])) mode = c[2]; }
      await ask('answer', id, '', v);
    } else if (yes(0.8)) await ask('answer', id, '', { ok: true, pam: true, seat: 'user', locked: yes(), keys: yes() ? [{ id: 'key_phone1', name: 'P', kind: 'face', added: 1, fp: 'x' }] : [] }); else await ask('answer', id, 'no', null);
  } };
  for (let n = int(4, 14); n--;) {
    const what = pick(['set', 'set', 'set', 'set', 'state', 'update', 'update', 'unlock', 'switch', 'switch', 'enroll', 'enroll', 'remove', 'facts', 'drop', 'add']);
    if (what === 'set') await ask('op', 'set', pick(['off', 'simple', 'system', 'system', 'odd', 7]));
    else if (what === 'state' || what === 'update' || what === 'unlock') await ask('op', what);
    else if (what === 'switch') await ask('op', pick(['unlockOn', 'unlockAsk', 'unlockPhones', 'unlockComputers']), pick([true, false, 1]));
    else if (what === 'enroll') await ask('enroll', KEY());
    else if (what === 'remove') await ask('remove', 'key_phone1');
    else if (what === 'drop') await ask('op', 'unlockDrop', 'key_phone1');
    else if (what === 'add') await ask('op', 'unlockAdd', 'nobody', may('pw'));
    else await ask('facts', yes() ? { files: files() } : { service: yes(), version: pick(VERSIONS) });
    await answer(); if (yes(0.8)) { await answer(1); await answer(1); }
  }
  for (let k = 0; k < 5; k++) await answer(1);
}
(async () => {
  for (let k = 0; k < count; k++) await script();
  // The watch over the seat: the shell's text, whole, and what starts it.
  const M = dir.linux, argv = process.argv;
  for (let k = 0; k < 20; k++) {
    const env = Object.fromEntries(ENV.filter(() => yes()).map((n) => [n, pick(['x y', ':0', "it's"])])), args = pick([[], ['--hidden'], ["it's", 'a b']]);
    x = { facts: { files: yes(0.8) ? { [pick(['/usr/bin/systemd-run', '/bin/systemd-run'])]: '' } : {} }, version: '1' };
    const keep = { ...process.env }; for (const n of ENV) delete process.env[n]; Object.assign(process.env, env);
    process.argv = [argv[0], ...args];
    delete require.cache[path.resolve(M)]; x.loading = true; const today = require(M); x.loading = false;
    today.attach({ helper: { svc: Object.assign(new EventEmitter(), { connected: false }) }, hub: { peers: () => [], sessions: new Map(), bus: { on() {}, onPeer() {} } } });
    lines.push(JSON.stringify(['guard', { pid: process.pid, uid: process.getuid(), from: process.cwd(), again: [env.APPIMAGE || process.execPath, ...args], run: Object.keys(x.facts.files)[0] || '', env }]));
    want.push(J(spawned)); process.argv = argv; process.env = keep; await quiet();
  }
  x = null; back();
  T.compare(path.resolve(process.argv[2]), lines, want);
  console.log(`Full KVM’s tab: ${count} scripts, ${lines.length} lines the same (seed ${seed}); ${Object.entries(seen).map(([k, n]) => n + ' ' + k).join(', ')}`);
})();
