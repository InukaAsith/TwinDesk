// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Terminal page's shells (terminals.h) against today's files: {windows,linux}/{terminal,sshd}.js, mac/{terminal,ssh-client}.js, shared/{sshconfig,
// term-names,term-mesh,papps-mesh}.js. Both live the same days, each in a home folder of its own; the programs are made up, the files are real.
// node test/terminals.js out/terminals-test [seed] [steps]
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), cp = require('child_process');
const { EventEmitter } = require('events');
const root = path.join(__dirname, '..', '..', '..');
const [, , exe, seedArg, stepsArg, only] = process.argv;
const seed = Number(seedArg) || 1, steps = Number(stepsArg) || 220;

if (!only) { // each system, with one device and with several, on its own
  const all = ['win32', 'linux', 'darwin'].flatMap((o) => [`${o} one`, `${o} several`]);
  let bad = 0, left = all.length;
  for (const w of all) {
    const p = cp.spawn(process.execPath, [__filename, exe, String(seed), String(steps), w], { stdio: 'inherit' });
    p.on('exit', (c) => { if (c) { bad = 1; console.log(`terminals: ${w} differs, seed ${seed}`); } if (!--left) { if (!bad) console.log(`terminals: the same as today's (3 systems, one device and several, ${steps} steps each, seed ${seed})`); process.exitCode = bad; } });
  }
} else main(...only.split(' ')).catch((e) => { fs.writeSync(2, (e.code === 'ERR_ASSERTION' ? e.message : e.stack).slice(0, 6000) + "\n"); process.exit(1); });

async function main(sys, mode) {
  const several = mode === 'several', mac = sys === 'darwin', win = sys === 'win32';
  let rnd = seed * 7919 + sys.length * 31 + (several ? 977 : 0) + sys.charCodeAt(0);
  const random = () => { rnd = (rnd * 1103515245 + 12345) % 2147483648; return rnd / 2147483648; };
  const int = (n) => Math.floor(random() * n), pick = (l) => l[int(l.length)], maybe = (p) => random() < p;

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'terminals-'));
  process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));
  const bin = path.join(base, 'bin'), noBin = path.join(base, 'nobin'), few = path.join(base, 'few'), etc = path.join(base, 'etc', 'ssh');
  for (const d of [bin, noBin, few, etc, path.join(base, 'usr/sbin')]) fs.mkdirSync(d, { recursive: true });
  for (const f of ['ssh', 'ssh-keygen', 'konsole', 'xterm']) fs.writeFileSync(path.join(bin, f), '');
  for (const f of ['ssh', 'ssh-keygen']) fs.writeFileSync(path.join(few, f), '');
  if (maybe(0.5)) fs.writeFileSync(path.join(base, 'usr/sbin/sshd'), '');
  const sysRoot = path.join(base, 'Windows');
  fs.mkdirSync(path.join(sysRoot, 'System32/OpenSSH'), { recursive: true });
  for (const f of ['ssh.exe', 'ssh-keygen.exe']) fs.writeFileSync(path.join(sysRoot, 'System32/OpenSSH', f), '');
  // sshd: something that listens, or not
  let server = null;
  const port = await new Promise((r) => { const s = net.createServer((c) => c.destroy()); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const listen = (on) => new Promise((r) => {
    if (!!server === on) return r();
    if (on) { server = net.createServer((c) => { c.on('error', () => {}); c.destroy(); }); server.listen(port, '127.0.0.1', () => r()); } else { server.close(() => r()); server = null; }
  });
  fs.writeFileSync(path.join(etc, 'sshd_config'), `# the server's\n#Port 1\n  port ${port}\nPasswordAuthentication no\nPort 9\n`);
  fs.writeFileSync(path.join(etc, 'ssh_host_ed25519_key.pub'), 'ssh-ed25519 AAAAC3HOSTed root@box\n');
  fs.writeFileSync(path.join(etc, 'ssh_host_ecdsa_key.pub'), 'ecdsa-sha2-nistp256 AAAAE2HOSTec= root@box\n');
  fs.writeFileSync(path.join(etc, 'ssh_host_rsa_key.pub'), maybe(0.5) ? 'ssh-rsa AAAAB3HOSTrsa== root@box\n' : 'broken\n');
  fs.writeFileSync(path.join(etc, 'ssh_host_ed25519_key'), 'secret');

  await listen(maybe(0.7));

  const own = 'ssh-ed25519 AAAAOWNKEY me@laptop', old = 'no-agent-forwarding,no-X11-forwarding,no-port-forwarding ssh-ed25519 AAAAOLD macshare:B';
  const config = pick(['', 'Host box\n  HostName 10.0.0.9', 'Host box\r\n  HostName 10.0.0.9\r\n', '# >>> macshare-pc\nHost macshare-pc\n# <<< macshare-pc\nHost a\n', 'Host z\n\n# >>> twindesk (managed by TwinDesk, do not edit)\nHost twindesk\n  HostName 1.1.1.1\n# <<< twindesk\n\nHost y\n']);
  const keysThere = maybe(0.7) ? [own, ...(maybe(0.5) ? [old] : []), '# a note'].join(maybe(0.3) ? '\r\n' : '\n') + (maybe(0.7) ? '\n' : '') : null;
  const made = (who) => { // a home folder for each
    const r = path.join(base, who), home = path.join(r, 'home'), data = path.join(r, 'data');
    for (const d of [home, data, path.join(r, 'tmp'), path.join(r, 'pd', 'ssh')]) fs.mkdirSync(d, { recursive: true });
    if (config || keysThere) fs.mkdirSync(path.join(home, '.ssh'), { recursive: true });
    if (config) fs.writeFileSync(path.join(home, '.ssh/config'), config, { mode: 0o644 });
    if (keysThere) fs.writeFileSync(path.join(home, '.ssh/authorized_keys'), keysThere);
    if (keysThere) fs.writeFileSync(path.join(r, 'pd/ssh/administrators_authorized_keys'), keysThere.replace(/\r/g, ''));
    fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true });
    fs.writeFileSync(path.join(home, '.local/bin/macshare'), `#!/bin/sh\n# ${mode === 'one' ? 'written by the TwinDesk app' : 'mine'}\n`);
    return { who, r, home, data };
  };
  const J = made('js'), C = made('cc');
  const tree = (d, at = '') => {
    const o = {};
    for (const n of fs.readdirSync(path.join(d, at)).sort()) {
      const p = path.join(at, n), s = fs.lstatSync(path.join(d, p));
      if (s.isDirectory()) { o[p + '/'] = win ? '' : (s.mode & 0o777).toString(8); Object.assign(o, tree(d, p)); } else o[p] = (win ? '' : (s.mode & 0o777).toString(8)) + ' ' + fs.readFileSync(path.join(d, p), 'utf8');
    }
    return o;
  };
  const plain = (w, v) => JSON.parse(JSON.stringify(v).split(w.r).join('<root>').replace(/macshare-key-\w+\.txt/g, 'macshare-key.txt'));

  // ---- the programs, the same for both ----
  const world = { peers: [], asks: [], pairs: {}, selected: '' };
  const box = { service: 'running', admin: maybe(0.5), uac: '', keygen: 0, pkexec: 0, scan: 0 };
  const undo = (line) => { const o = []; line.replace(/"((?:[^"\\]|\\.)*)"|(\S+)/g, (_, a, b) => { o.push(a !== undefined ? a.replace(/\\(["\\])/g, '$1') : b); return ''; }); return o; };
  function program(w, c) { // → {code, out, err}
    const tool = path.basename(c[0]);
    if (/^ssh-keygen/.test(tool)) {
      if (box.keygen) return { code: 1, out: '', err: 'Saving key failed: no room\nmore' };
      const f = c[c.indexOf('-f') + 1];
      fs.writeFileSync(f, 'PRIVATE', { mode: 0o600 });
      fs.writeFileSync(f + '.pub', `ssh-ed25519 AAAAMINE ${c[c.indexOf('-C') + 1]}\n`);
      return { code: 0, out: '', err: '' };
    }
    if (tool === 'whoami.exe') return { code: 0, out: box.admin ? 'BUILTIN\\Administrators Alias S-1-5-32-544 Group used for deny only' : 'Everyone', err: '' };
    if (tool === 'ssh-keyscan.exe') return box.scan ? { code: 1, out: '', err: 'no' } : { code: 0, out: '# 127.0.0.1:22 SSH-2.0\r\n127.0.0.1 ssh-ed25519 AAAAWIN\r\n127.0.0.1 ecdsa-sha2-nistp256 AAAAWINec=\r\n\r\nx\r\n', err: '' };
    if (tool === 'pkexec') return [{ code: 0, out: '', err: '' }, { code: 126, out: '', err: 'dismissed' }, { code: 3, out: '', err: 'first\nOn NixOS, enable it' }, { code: 1, out: '', err: '' }][box.pkexec];
    if (tool === 'osascript') return { code: 0, out: '', err: '' };
    if (tool === 'powershell.exe') {
      const name = path.basename(c[c.indexOf('-File') + 1]);
      if (name === 'sshd-status.ps1') return box.service === 'broken' ? { code: 1, out: '', err: 'Get-Service failed' } : { code: 0, out: box.service + '\r\n', err: '' };
      assert.strictEqual(name, 'elevate.ps1');
      if (box.uac) return { code: 1, out: '', err: box.uac === 'no text' ? '' : box.uac };
      const a = undo(c[c.indexOf('-ArgLine') + 1]);
      const val = (k) => { const n = a.indexOf('-' + k); return n < 0 ? '' : a[n + 1]; };
      const script = path.basename(val('File'));
      if (script === 'sshd-setup.ps1') { box.service = 'running'; return { code: 0, out: '', err: '' }; }
      assert.strictEqual(script, 'sshd-key.ps1');
      const f = val('Path'), mark = val('Marker'), key = val('KeyFile');
      assert.ok(a.includes('-All') || /^ macshare:/.test(mark), 'its marker comes through whole');
      let keep = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l && !(a.includes('-All') ? / macshare:[A-Za-z0-9._-]*$/.test(l) : l.endsWith(mark))) : [];
      if (key) keep.push(fs.readFileSync(key, 'utf8').trim());
      fs.writeFileSync(f, keep.join('\n') + '\n');
      return { code: 0, out: '', err: '' };
    }
    throw new Error('what is ' + c[0]);
  }

  // ---- today's ----
  const did = { js: [], cc: [] };
  const hush = console.log;
  let going = 0, clock = 1750000000000;
  Date.now = () => clock;
  Object.assign(process.env, { HOME: J.home, USERPROFILE: J.home, SystemRoot: sysRoot, ProgramData: path.join(J.r, 'pd'), TMPDIR: path.join(J.r, 'tmp'), TEMP: path.join(J.r, 'tmp') });
  const cleanEnv = { ...process.env, HOME: C.home, USERPROFILE: C.home, ProgramData: path.join(C.r, 'pd'), TMPDIR: path.join(C.r, 'tmp'), TEMP: path.join(C.r, 'tmp') };
  const user = pick(['me', 'Ann Lee']), host = pick(['box', 'my-mac.local']);
  os.userInfo = () => ({ username: user });
  os.hostname = () => host;
  const Module = require('module'), load = Module._load;
  const electron = { app: { getPath: () => J.data, isPackaged: false } };
  const ran = (c, r) => did.js.push(plain(J, { run: c }));
  const fake = {
    ...cp,
    execFile(cmd, args, o, cb) {
      if (typeof o === 'function') { cb = o; o = {}; }
      const c = [cmd, ...args], r = program(J, c);
      ran(c);
      going++;
      setImmediate(() => { going--; const e = r.code ? Object.assign(new Error('Command failed: ' + c.join(' ')), { code: r.code }) : null; if (cb) cb(e, r.out, r.err); });
      return { on() {}, unref() {} };
    },
    execFileSync(cmd, args) {
      const r = program(J, [cmd, ...args]);
      ran([cmd, ...args]);
      if (r.code) throw new Error(r.err.split('\n')[0]);
      return r.out;
    },
    spawn(cmd, args) { did.js.push(plain(J, { alone: [cmd, ...args] })); return { on() {}, unref() {} }; },
  };
  const mapped = (p) => (typeof p === 'string' && /^\/(etc\/ssh|usr\/sbin\/sshd)/.test(p) ? base + p : p);
  const fsHere = { ...fs, readFileSync: (p, ...a) => fs.readFileSync(mapped(p), ...a), readdirSync: (p, ...a) => fs.readdirSync(mapped(p), ...a), existsSync: (p) => fs.existsSync(mapped(p)) };
  const netHere = { ...net, connect(o) { going++; const s = net.connect({ ...o, port: o.port === 22 ? port : o.port }); s.on('close', () => { going--; }); return s; } };
  Module._load = function (n, ...a) { return n === 'electron' ? electron : n === 'child_process' ? fake : n === 'fs' ? fsHere : n === 'net' ? netHere : load.call(this, n, ...a); };
  const every = [];
  const setIntervalWas = global.setInterval;
  global.setInterval = (fn, ms) => { every.push([fn, ms]); return 0; };
  console.log = () => {};
  const errorWas = console.error;
  console.error = () => {};

  const dir = path.join(root, { win32: 'windows', linux: 'linux', darwin: 'mac' }[sys]);
  const settings = { terminal: mac ? { allowPc: maybe(0.5), connectPc: maybe(0.6) } : { enabled: maybe(0.6), allowMac: maybe(0.6), installedKey: keysThere && maybe(0.5) ? 'f'.repeat(64) : '' }, termNames: maybe(0.5) ? { list: { B: 'Büro', 'bad id': 'x', A: 7 }, at: clock - 5 } : undefined };
  if (!settings.termNames) delete settings.termNames;
  const first = JSON.parse(JSON.stringify(settings));
  const T = require(path.join(root, 'shared/protocol.js')).T, P = require(path.join(root, 'shared/protocol.js'));
  const SshConfig = require(path.join(root, 'shared/sshconfig.js'));
  const devices = [{ id: 'A', name: 'Ryzen 9', os: 'win' }, { id: 'B', name: 'MacBook Pro d’Ève', os: 'mac' }, { id: 'c-3.x', name: '日本語', os: 'linux' }, { id: 'P', name: 'Pixel', os: 'android' }, { id: 'D', name: 'ryzen-9', os: 'linux' }].slice(0, several ? 5 : 3);
  world.peers = devices.map((d) => ({ ...d, connected: false, address: '192.168.1.' + (d.id.charCodeAt(0) % 90), ble: false }));
  for (const d of devices) world.pairs[d.id] = { out: maybe(0.5), in: maybe(0.6) };
  const at = (id) => world.peers.find((p) => p.id === id);
  const up = (id) => { const p = at(id); return p && p.connected ? p : null; };
  const send = (id, m) => { did.js.push(plain(J, { sent: [id, m] })); return true; };

  const J_ = {}; // what the app has
  const bus = new EventEmitter(), peerEvents = new EventEmitter();
  bus.on = bus.addListener.bind(bus);
  const theBus = { on: (t, f) => bus.on(t, f), onPeer: (e, f) => peerEvents.on(e, f), send, selectedId: () => world.selected, connectedIds: () => world.peers.filter((p) => p.connected).map((p) => p.id) };
  const consent = { get: (id, f, d) => (f === 'terminal' ? !!(world.pairs[id] || {})[d] : false) };
  const linkOf = (id) => { // one device's, or (id null) whichever is connected
    const l = new EventEmitter(), who = () => up(id || world.selected);
    Object.defineProperties(l, {
      status: { get: () => ({ state: who() ? 'connected' : 'idle' }) }, peerOs: { get: () => (who() || {}).os || '' },
      current: { get: () => { const p = who(); return p ? { deviceId: p.id, name: p.name, os: p.os, transport: p.ble ? 'ble' : 'lan', address: p.address } : null; } },
    });
    l.send = (m) => { const p = id || world.selected; if (p) send(p, m); };
    l.sendToClient = l.send;
    l.snapshot = () => { const c = l.current; return { link: { macName: c ? c.name : '', address: c ? c.address : '' }, session: c ? { id: c.deviceId } : null, paired: J_.last ? { macId: J_.last } : null }; };
    return l;
  };
  const push = () => {};
  const macServer = linkOf(null);
  if (mac) macServer.send = (ctx, m) => send(ctx.deviceId, m);
  if (several) {
    const mesh = { peers: () => world.peers.filter((p) => p.connected).map((p) => ({ id: p.id, mesh: true, send: (m) => send(p.id, m) })) };
    J_.names = require(path.join(root, 'shared/term-names.js')).termNames({ bus: theBus, mesh, selfId: 'self', settings: () => settings, save() {}, isPhone: (id) => P.isPhoneOs((at(id) || {}).os), names: () => Object.fromEntries([['self', host], ...world.peers.filter((p) => !P.isPhoneOs(p.os)).map((p) => [p.id, p.name])]),
      onChange: (ids) => { for (const id of ids) { const u = J_.set.byId.get(id), p = up(id); if (u && p) u.rename(J_.names.alias(id, p.name)); } } });
    J_.set = require(path.join(root, 'shared/papps-mesh.js')).appsSet(mac
      ? { selectedId: () => world.selected, viewAs: 'getter', empty: { ready: false, why: null, user: null, alias: SshConfig.ALIAS }, all: ['applySettings'], selected: ['openShell'] }
      : { selectedId: () => world.selected, empty: { status: 'no_mac', message: '', user: null, command: 'ssh ' + SshConfig.ALIAS }, all: ['apply'], selected: ['open'] });
    J_.links = new Map();
  }
  if (mac) {
    const { Terminal } = require(path.join(dir, 'terminal.js')), { SshClient } = require(path.join(dir, 'ssh-client.js'));
    J_.here = new Terminal(macServer, () => settings, several ? { bus: theBus, consent } : null);
    if (!several) J_.there = new SshClient(macServer, () => settings);
    else J_.make = (id) => J_.set.ensure(id, () => { const l = linkOf(id); J_.links.set(id, l); return new SshClient(l, () => settings, { alias: J_.names.alias(id, at(id).name), isDefault: () => world.selected === id, enabled: () => consent.get(id, 'terminal', 'in') }); });
  } else {
    const Terminal = require(path.join(dir, 'terminal.js')), Sshd = require(path.join(dir, 'sshd.js'));
    if (!several) { J_.there = new Terminal({ link: macServer, settings, onChange: push }); J_.here = new Sshd({ link: macServer, settings, save() {}, onChange: push }); } else {
      J_.here = new Sshd({ link: macServer, bus: theBus, consent, settings, save() {}, onChange: push });
      J_.make = (id) => J_.set.ensure(id, () => { const l = linkOf(id); J_.links.set(id, l); return new Terminal({ link: l, settings, onChange: push, alias: J_.names.alias(id, at(id).name), enabled: () => consent.get(id, 'terminal', 'in'), isDefault: () => world.selected === id, address: () => (l.current && l.current.address) || '', peerName: () => (l.current && l.current.name) || '' }); });
    }
  }
  const lk = (id) => (several ? J_.links.get(id) : macServer);
  const js = {
    welcome({ id }) {
      if (several) { peerEvents.emit('welcome', id); if (!P.isPhoneOs(at(id).os)) J_.make(id); }
      J_.last = id;
      const l = lk(id);
      if (l) l.emit(mac ? 'client' : 'welcome', {});
    },
    closed({ id }) { if (several) peerEvents.emit('closed', id); const l = lk(id); if (l) l.emit('closed'); },
    transport({ id }) { const l = lk(id); if (l && mac) l.emit('transport'); },
    selected({ id }) { if (!several) return; const u = J_.set.byId.get(id); if (u) u.takeDefault(); else SshConfig.setHost(null); },
    message({ id, m }) {
      if (several) bus.emit(m.t, m, id);
      const l = lk(id);
      if (l && (several ? m.t === T.SSH_INFO : true)) { const p = at(id); mac ? l.emit('t:' + m.t, m, { deviceId: id, transport: p.ble ? 'ble' : 'lan', address: p.address }) : l.emit(m.t, m); }
    },
    set({ terminal, there }) { Object.assign(settings.terminal, terminal); js.apply({ there }); },
    apply({ there = true }) { const t = several ? J_.set : J_.there; mac ? J_.here.applySettings() : J_.here.apply(); if (there) mac ? t.applySettings() : t.apply(); },
    forget({ id }) { mac ? J_.here.forget(id) : several ? js.message({ id, m: { t: T.SSH_FORGET } }) : J_.here.revokeAll(); }, // several: theirs alone (today everyone's)
    act({ name, args }) {
      let r = null;
      if (name === 'openTerminal') J_[several ? 'set' : 'there'].open();
      else if (name === 'openPcShell') J_[several ? 'set' : 'there'].openShell();
      else if (name === 'setupSshd') J_.here.setup();
      else if (args[0].nick) r = several ? J_.names.set(args[0].nick.id, String(args[0].nick.name || '')) : { ok: false, why: 'bad' };
      else did.js.push({ answer: [args[0].answer.id, args[0].answer.yes === true] });
      did.js.push({ done: r });
    },
    pass({ ms }) { clock += ms; if (mac && ms >= 15000) J_.here.refresh(); },
    path({ path: p }) { process.env.PATH = p; },
    alias({ name, id }) { did.js.push({ done: [SshConfig.aliasFor(name, id), require(path.join(root, 'shared/term-names.js')).clean(name)] }); },
  };
  const jsView = () => {
    const there = several ? J_.set : J_.there;
    const v = mac ? { ...settings.terminal, ...J_.here.view, toPc: there.view } : { ...settings.terminal, ...there.view(), installedKey: undefined, installedKeys: undefined, server: J_.here.view() };
    const mesh = several ? require(path.join(root, 'shared/term-mesh.js')).termMeshView({ selfId: 'self', selfName: host, consent, pairSync: { asks: () => world.asks }, names: J_.names, devices: () => world.peers,
      unit: (id) => { const u = J_.set.byId.get(id); return u ? (mac ? { ready: !!u.status.ready, why: u.status.why || '' } : { ready: u.status === 'ready', why: u.status }) : null; } }) : null;
    return { view: v, mesh };
  };
  const settledJs = async () => { for (let quiet = 0; quiet < 3; quiet++) { await new Promise((r) => setImmediate(r)); if (going) { quiet = -1; await new Promise((r) => setTimeout(r, 1)); } } };

  // ---- the new ----
  const child = cp.spawn(path.resolve(exe), [], { env: { ...cleanEnv, PATH: bin }, stdio: ['pipe', 'pipe', 'inherit'] });
  let idle = null, dead = false;
  child.on('exit', () => { dead = true; if (idle) idle(null); });
  const tell = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    for (let n; (n = buf.indexOf('\n')) >= 0;) {
      const m = JSON.parse(buf.slice(0, n));
      buf = buf.slice(n + 1);
      if (m.run || m.ps) {
        const c = m.run || [path.join(sysRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ...m.ps], r = program(C, c);
        did.cc.push(plain(C, { run: c }));
        const why = r.code ? r.err.trim().split('\n')[0] || 'PowerShell exited with ' + r.code : '';
        tell({ op: 'ran', n: m.id, r: m.run ? { code: r.code, out: r.out.trim(), err: r.err.trim() } : { why, out: r.out } });
      } else if ('idle' in m) idle(m);
      else did.cc.push(plain(C, m));
    }
  });
  process.env.PATH = bin;
  tell({ os: sys, home: C.home, data: C.data, host, user, root: base, port, scripts: path.join(root, 'windows/scripts'), name: host, several, settings: first, now: clock, world });
  const settledCc = () => new Promise((r) => { if (dead) return r(null); idle = r; tell({ op: 'idle', n: 0 }); });

  const noOrder = (o) => (Array.isArray(o) ? o.map(noOrder) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, noOrder(o[k])])) : o);
  const text = (v) => JSON.stringify(noOrder(v), null, 1);
  const history = [];
  const same = async (what) => {
    await settledJs();
    const c = await settledCc();
    const said = `${sys} ${mode}, seed ${seed}, after ${history.length} steps: ${what}\n${history.slice(-6).join('\n')}\n`;
    assert.ok(c, said + 'it ended');
    const v = jsView();
    // Who's told first, when several are, isn't the same.
    const once = (l) => l.filter((x, n) => !/ssh-keygen/.test(x) || l.indexOf(x) === n); // our key: one attempt for all who wait for it
    const jd = once(did.js.map(text).sort()), cd = once(did.cc.map(text).sort());
    assert.deepStrictEqual(cd, jd, said + 'what it did:\n' + `new ${cd.join('\n')}\ntoday ${jd.join('\n')}`);
    did.js.length = did.cc.length = 0;
    const part = (n, a, b) => { if (text(a) !== text(b)) assert.fail(`${said}${n}\nnew   ${text(plain(C, a ?? null))}\ntoday ${text(plain(J, b ?? null))}`); };
    part('its view', c.view, v.view);
    part('the devices', c.mesh, v.mesh);
    part('the settings', c.settings, settings.termNames && !settings.termNames.at ? { ...settings, termNames: undefined } : settings); // it makes an empty one as it looks
    const x = plain(C, tree(C.r)), y = plain(J, tree(J.r));
    for (const f of new Set([...Object.keys(x), ...Object.keys(y)])) part('the file ' + f, x[f], y[f]);
  };
  // The one that looks at once: let it see the same.
  if (mac) await J_.here.refresh(); else await J_.here.refresh();
  await settledCc(); did.js.length = did.cc.length = 0;
  tell({ op: 'pass', ms: 15000 }); js.pass({ ms: 15000 });

  const good = ['ssh-ed25519 AAAAC3NzaPEER1 ann@pc', 'ecdsa-sha2-nistp256 AAAAE2VjPEER2==', '  ssh-rsa   AAAAB3NzaPEER3= x y z ', 'ssh-ed25519 AAAAC3NzaPEER4'];
  const badKeys = ['', 7, null, 'ssh-ed25519', 'ssh-ed25519 AAAA"evil', 'ssh-ed25519 AAAA\nssh-rsa BBBB', 'ssh-dss AAAA', 'command="x" ssh-rsa AAAA', 'ssh-ed25519 AA=AA', 'ssh-ed25519 AAAA====', 'ssh-ed25519 ' + 'A'.repeat(5000), 'ssh-ed25519 AAAA c\nmore', 'ssh-ed25519 AAAA c\u2028more', 'ecdsa-sha2- AAAA', 'ecdsa-sha2-nistp384 AAAA c'];
  const hostKeys = () => pick([['ssh-ed25519 AAAAHOST1'], ['ssh-ed25519 AAAAHOST1 root@x', 'ecdsa-sha2-nistp256 AAAAHOST2='], [' ssh-rsa  AAAAHOST3 c ', 'junk', 4, null, 'ssh- AAAA', 'SSH-x AAAA'], [], ['bad key!'], 'ssh-ed25519 A', undefined]);
  const names = ['Büro', 'My  PC! ', '', 'ryzen 9', '①②x', 'ＦＵＬＬ', '𝓕𝓪𝓷𝓬𝔂', 'a'.repeat(40), '!!!', 'x\u0301\u0591y', 'Kİß', '½ kg ㎏', '日本', 'дом', 'e\u0301te\u0301', '-_.', '  ', '\u00a0q\u2003w', '👍 ok', 'ﬁne', '१२'];
  const anyone = () => pick(world.peers).id;
  const here = () => { const l = world.peers.filter((p) => p.connected); return l.length ? pick(l).id : null; };
  const run = (op) => { history.push(JSON.stringify(op).slice(0, 400)); tell({ ...op, world }); js[op.op](op); };

  const step = () => {
    const id = here(), r = int(100);
    if (r < 16 || !id) {
      const p = several ? at(anyone()) : id ? at(id) : at(anyone());
      if (p.connected) {
        p.connected = false;
        if (world.selected === p.id) world.selected = (world.peers.find((x) => x.connected) || {}).id || '';
        if (several && world.selected !== p.id) { run({ op: 'closed', id: p.id }); return run({ op: 'selected', id: world.selected }); }
        return run({ op: 'closed', id: p.id });
      }
      p.connected = true, p.ble = maybe(0.15), p.address = '10.0.0.' + int(250);
      const was = world.selected;
      if (!world.selected || (several && maybe(0.3))) world.selected = p.id;
      run({ op: 'welcome', id: p.id });
      if (several && was !== world.selected) run({ op: 'selected', id: world.selected });
      return;
    }
    if (r < 34) return run({ op: 'message', id, m: { t: 'ssh.key', pub: maybe(0.75) ? pick(good) : pick(badKeys) } });
    if (r < 52) {
      if (P.isPhoneOs(at(id).os)) return;
      const m = maybe(0.75) ? { t: 'ssh.info', enabled: true, user: pick(['ann', 'ann', 'Ann Lee', 'x;rm', '', undefined, 5]), port: pick([22, 22, 2222, '2022', undefined, 'x']), hostKeys: hostKeys() } : { t: 'ssh.info', enabled: false, why: pick(['remote_login_off', 'sshd_off', 'not_allowed', 'x', undefined]) };
      return run({ op: 'message', id, m });
    }
    if (r < 56) return run({ op: 'message', id, m: { t: 'ssh.forget' } });
    if (r < 64) {
      if (several) { const p = world.pairs[anyone()]; p[pick(['in', 'out'])] = maybe(0.6); return run({ op: 'apply', there: true }); }
      const k = mac ? pick(['allowPc', 'connectPc']) : pick(['allowMac', 'enabled']), v = maybe(0.6);
      return run({ op: 'set', terminal: { [k]: v }, there: !mac || (k === 'connectPc' && settings.terminal[k] !== v) });
    }
    if (r < 71) { if (several) { world.selected = id; run({ op: 'selected', id }); } return run({ op: 'act', name: mac ? 'openPcShell' : 'openTerminal', args: [] }); }
    if (r < 74) { if (mac) return run({ op: 'forget', id }); box.pkexec = int(4); return run({ op: 'act', name: 'setupSshd', args: [] }); }
    if (r < 76) return run({ op: 'forget', id });
    if (r < 84) {
      if (!several) return run({ op: 'alias', name: pick(names), id });
      if (maybe(0.3)) return run({ op: 'message', id, m: { t: 'term.names', list: pick([{ A: pick(names), self: 'me' }, { B: 'x', D: pick(names) }, null, []]), at: clock + int(60000) - 30000, ...(maybe(0.7) ? { o: pick([id, 'zz', 'self']), s: clock + int(1000), d: ['self'], h: 0 } : {}) } });
      return run({ op: 'act', name: 'termMesh', args: [{ nick: { id: pick(['A', 'B', 'D', 'self', 'c-3.x', 'bad id', '']), name: pick(names) } }] });
    }
    if (r < 86) { if (!several) return; const a = { id, yes: maybe(0.5) }; world.asks = maybe(0.5) ? [{ id, feature: 'terminal', at: clock }, { id: 'gone-device-1', feature: 'terminal', at: 5 }, { id: 'A', feature: 'files', at: 1 }] : []; return run({ op: 'act', name: 'termMesh', args: [{ answer: a }] }); }
    if (r < 89) { at(id).ble = !at(id).ble; at(id).address = at(id).ble ? '127.0.0.1' : '10.1.1.' + int(200); return run({ op: 'transport', id }); }
    if (r < 92) return run({ op: 'path', path: pick([bin, bin, noBin, few]) });
    if (r < 94) { box.service = pick(['running', 'running', 'stopped', 'missing', 'broken']); return listen(maybe(0.7)); }
    if (r < 96) { box.uac = pick(['', '', '', 'The operation was canceled by the user.', 'no text', 'Something else\nmore']); box.keygen = maybe(0.2) ? 1 : 0; box.scan = maybe(0.3) ? 1 : 0; return; }
    if (r < 97) { fs.rmSync(path.join(J.home, '.ssh'), { recursive: true, force: true }); fs.rmSync(path.join(C.home, '.ssh'), { recursive: true, force: true }); if (mac) for (const w of [J, C]) fs.mkdirSync(path.join(w.home, '.ssh'), { mode: 0o700 }); history.push('the .ssh folder is empty'); }
    return run({ op: 'pass', ms: 15000 });
  };
  await same('the start');
  for (let k = 0; k < steps; k++) { await step(); await same('step ' + k); }

  if (!several && !mac) await quick();
  child.stdin.end();
  await new Promise((r) => (dead ? r() : child.on('exit', r)));
  assert.strictEqual(child.exitCode, 0);
  process.exit(0);

  // Off while a key is still going in: it comes out again (today it can stay).
  async function quick() {
    box.uac = '', box.service = 'running', process.env.PATH = bin;
    await listen(true);
    const p = up(world.selected) || at('A');
    p.connected = true, world.selected = p.id;
    for (let k = 0; k < 10; k++) {
      tell({ op: 'set', terminal: { allowMac: true }, world });
      tell({ op: 'message', id: p.id, m: { t: 'ssh.key', pub: good[k % 4] } });
      if (k % 2) await new Promise((r) => setTimeout(r, int(6)));
      tell({ op: 'set', terminal: { allowMac: false }, world });
      const c = await settledCc();
      for (const f of ['home/.ssh/authorized_keys', 'pd/ssh/administrators_authorized_keys']) if (fs.existsSync(path.join(C.r, f))) assert.ok(!/PEER/.test(fs.readFileSync(path.join(C.r, f), 'utf8')), `${sys}: a key stays that was turned off`);
      assert.strictEqual(c.settings.terminal.installedKey, '');
    }
  }
}
