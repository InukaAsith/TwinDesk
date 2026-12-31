// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// firewall.cpp, startlogin.cpp and inputaccess_linux.cpp against windows/{firewall,ps,portable,fetchfile}.js, linux/{system,autostart}.js and
// mac/login.js, with firewalls, answers and a /dev, /etc and /proc made up here. The input access only on Linux.
// node systembits.js <program> [seed] [scripts]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 400;
const T = require('./pretend.js')(seed), { r, int, pick, many, w, say, quiet } = T;
const ROOT = path.join(__dirname, '../../..'), LINUX = process.platform === 'linux', UID = process.getuid ? process.getuid() : 0;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-bits-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v)), yes = (p = 0.5) => r() < p;
const lines = [], want = [], seen = {};

// ---- today's, with its /dev, /etc, /proc, /run and /usr/local in our folder ----
const at = (p) => (typeof p === 'string' && /^\/(dev|etc|proc|run|usr\/local)(\/|$)/.test(p) ? root + p : typeof p === 'string' && p.includes('linux-helper' + path.sep + 'bin') ? path.join(root, 'bin', path.basename(p)) : p);
const one = ['existsSync', 'readFileSync', 'statSync', 'accessSync', 'readdirSync', 'copyFileSync'];
const pretended = { ...fs, constants: fs.constants };
for (const k of one) pretended[k] = (p, ...a) => fs[k](at(p), ...a);
const app = { isPackaged: true, getLoginItemSettings: () => ({ openAtLogin: false }), setLoginItemSettings() {} };
const errOf = ({ code, err }) => Object.assign(new Error('Command failed'), { code: code < 0 ? null : code });
const execFile = (file, args, o, done) => {
  if (/powershell/.test(file)) return T.ask('ps', { command: args, ms: o.timeout }).then((out) => done(null, out, ''), (e) => done(Object.assign(new Error('x'), { code: 1 }), '', e.message));
  return T.ask('run', { command: [file, ...args], ms: o.timeout }).then((a) => done(a.code ? errOf(a) : null, a.out, a.err));
};
const back = T.stand({ fs: pretended, electron: { app }, child_process: { execFile, spawnSync: () => ({ status: 1 }) } });
const system = require(ROOT + '/linux/system.js'), Ports = require(ROOT + '/shared/ports.js'), firewall = require(ROOT + '/windows/firewall.js'), ps = require(ROOT + '/windows/ps.js');
back();
const { reason } = require(ROOT + '/windows/fetchfile.js');
const cutOf = (file, name) => { const all = fs.readFileSync(path.join(ROOT, file), 'utf8'), k = all.indexOf(`\nasync function ${name}(`); return all.slice(k, all.indexOf('\n}\n', k) + 2); };
const cutFixed = () => { const all = fs.readFileSync(path.join(ROOT, 'linux/main.js'), 'utf8'), k = all.indexOf('\nfunction fixedFor('); return all.slice(k, all.indexOf('\n}\n', k) + 2); };
const make = (file, extra) => new Function('system', 'firewall', 'store', 'pushed', `'use strict'; let fw = { checking: true, ok: null, message: 'Checking…' }; const pushState = () => pushed(fw);${extra}${cutOf(file, 'checkFirewall')}${cutOf(file, 'fixFirewall')}
  return { check: checkFirewall, fix: fixFirewall, view: () => fw };`);
const mains = { linux: make('linux/main.js', cutFixed()), win: make('windows/main.js', '') };
// Loaded anew each time: what starts the app is read from the process.
const fresh = (file, self) => {
  const was = process.execPath, b = T.stand({ electron: { app } });
  delete require.cache[require.resolve(file)];
  process.execPath = self;
  const m = require(file);
  b();
  return new Proxy(m, { get: (o, k) => (...a) => { process.execPath = self; try { return o[k](...a); } finally { process.execPath = was; } } });
};
const portable = (on, admin) => { // windows/portable.js as it would be
  const b = T.stand({ child_process: { spawnSync: () => ({ status: admin ? 0 : 1 }) } }), was = process.env.TWINDESK_PORTABLE, f = ROOT + '/windows/portable.js';
  if (on) process.env.TWINDESK_PORTABLE = '1';
  delete require.cache[require.resolve(f)];
  const m = require(f);
  b();
  if (was === undefined) delete process.env.TWINDESK_PORTABLE;
  delete require.cache[require.resolve(f)];
  return m;
};
const psOf = (fn) => { let got; const b = T.stand({ child_process: { execFile: (f, a) => { got = a; } } }); delete require.cache[require.resolve(ROOT + '/windows/ps.js')]; const m = require(ROOT + '/windows/ps.js'); b(); fn(m); return got; };
const SCRIPTS = path.join(ROOT, 'windows', 'scripts');
T.clock();
process.on('unhandledRejection', (e) => { console.error(e); process.exit(1); });

let main, store;
const note = async (p, how) => { try { await p; say('done', ''); } catch (e) { say('done', e.message); } };
const DO = {
  interpret: firewall.interpret, zones: (s) => system.activeZones(s), covers: (l, p, x) => system.portsCover(l, p, x), quote: (s) => ps.quote(s), reason: (m) => reason(new Error(m), 'github.com'),
  argv: (a) => psOf((m) => m.script('x', a)).slice(6), refuse: (on, admin, name) => portable(on, admin).refuse(name) || '',
  env(v) { for (const [k, x] of Object.entries(v)) if (x === null) delete process.env[k]; else process.env[k] = x; return null; },
  entry(self) { const a = fresh(ROOT + '/linux/autostart.js', self); a.set(true); const f = path.join(process.env.XDG_CONFIG_HOME, 'autostart/twindesk.desktop'), t = fs.readFileSync(f, 'utf8'); fs.rmSync(f); return t; },
  plist: (l) => fresh(ROOT + '/mac/login.js', '/x').plist(l),
  start(what, self, mac) {
    const m = fresh(ROOT + (mac ? '/mac/login.js' : '/linux/autostart.js'), self), file = mac ? path.join(os.homedir(), 'Library/LaunchAgents/org.macshare.mac.plist') : path.join(process.env.XDG_CONFIG_HOME, 'autostart/twindesk.desktop');
    if (what === 'on') mac ? m.apply(true) : m.set(true);
    if (what === 'off') mac ? m.apply(false) : m.set(false);
    if (what === 'refresh' && !mac) m.refresh();
    return [mac ? m.isOn() : m.get(), fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null];
  },
  firewall(v) {
    T.fresh();
    store = v.kept;
    Ports.use({ tcpPort: v.tcp, udpPort: v.udp });
    fs.rmSync(root + '/etc/NIXOS', { force: true });
    if (v.nixos) fs.writeFileSync(root + '/etc/NIXOS', '');
    process.execPath = v.exe;
    main = mains[v.win ? 'win' : 'linux'](system, firewall, { read: (_, d) => store || d, write: (_, x) => { say('keep', x); store = x; } }, (fw) => say('changed', fw));
  },
  check() { main.check(); }, fix() { main.fix(); },
  answer(k, why, v) { if (w.asked.has(k)) T.answer(k, why, v); else say('never asked', k); },
  kinds: (s) => system.inputKinds(s),
  access() {
    T.fresh();
    const a = system.inputAccess(), b = ['macshare-linuxhelper', 'macshare-linuxhelper-multi'].map((n) => { const p = path.join(ROOT, 'linux-helper', 'bin', n), h = system.helperBin(p); return h === p ? path.join(root, 'bin', n) : root + h; });
    return [system.session(), a, system.inputMissing(a), system.staleNote(), system.inputBlocker(system.session()), ...b];
  },
  input(what) { note(what === 'fix' ? system.fixInput() : what === 'leave' ? system.leaveInputGroup() : system.removeInput()); },
};
const PURE = ['interpret', 'zones', 'covers', 'quote', 'argv', 'refuse', 'reason', 'env', 'entry', 'plist', 'start', 'kinds', 'access'];
async function ask(op, ...a) {
  w.log = [];
  lines.push(JSON.stringify([op, ...J(a)]));
  const out = await DO[op](...J(a));
  if (PURE.includes(op)) return void want.push(J(out));
  await quiet();
  want.push(J([w.log, main ? main.view() : null]));
  for (const l of w.log) seen[l[0]] = (seen[l[0]] || 0) + 1;
}

// ---- made up ----
const PROFILE = ['Any', 'Private', 'Public', 'Domain', 'Domain, Private', 'Private,Public', '', undefined], CAT = ['Public', 'Private', 'DomainAuthenticated', undefined];
const some = (l) => (l.length === 1 && yes() ? l[0] : l);
const payload = () => ({ rules: some(many(int(0, 4), () => ({ enabled: pick(['True', 'False', true, false, undefined]), protocol: pick(['Any', 'UDP', 'TCP', undefined, '']), action: pick(['Allow', 'Allow', 'Block', undefined]), profile: pick(PROFILE) }))),
  networks: some(many(int(0, 3), (k) => ({ ipv4: pick(['Internet', 'LocalNetwork', undefined]), category: pick(CAT), index: k + 7, alias: pick(['Wi-Fi', 'Büro']) }))), admin: pick([true, false, undefined]), readable: pick([true, false, undefined, undefined]) });
const ZONES = ['FedoraWorkstation (default)\n  interfaces: wlp2s0\n', 'public\n  interfaces: eth0\nhome\n  sources: 1.2.3.4', 'docker\n\tx\n my\nli.b-virt', '', 'bad;zone\n  x', '\n\n'];
const PORTS = ['1025-65535/tcp 1025-65535/udp', '47800/tcp 47801/udp', '47800/tcp', '', '80/tcp 47800-47801/tcp 47801-47801/udp', '1-/tcp x/udp 47801/udp', '50000/tcp 50001/udp 47801/udp'];
const ERR = ['Request dismissed', '', 'The operation was canceled by the user.', 'a\nb'];
async function wall() {
  const win = yes(), exe = pick(['C:\\Program Files\\TwinDesk\\TwinDesk.exe', 'C:\\t\\']);
  await ask('firewall', { win, exe, scripts: SCRIPTS, kept: pick([{}, { fixed: true }, { fixed: true, ports: '50000/47801' }, { fixed: false }]), tcp: pick([47800, 47800, 50000]), udp: pick([47801, 47801, 50001]), nixos: yes(0.08) });
  for (let n = int(1, 3); n--;) {
    await ask(n && yes() ? 'check' : pick(['check', 'fix']));
    for (let k = 0; k < 14 && w.asked.size; k++) {
      const [id, a] = [...w.asked][0], c = a.args.command.join(' ');
      if (a.what === 'ps') await ask('answer', id, yes(0.2) ? pick(ERR.filter(Boolean)).split('\n')[0] : '', c.includes('elevate') ? '' : pick([JSON.stringify(payload()), JSON.stringify(payload()), '']));
      else await ask('answer', id, '', { code: c.startsWith('pkexec') ? pick([0, 0, 0, 126, 1]) : pick([0, 0, 0, 0, 3, -1]), err: pick(ERR), out: c.includes('is-active') ? pick(['active', 'inactive', 'inactive']) : c.includes('--state') ? pick(['running', 'running', 'not running'])
        : c.includes('active-zones') ? pick(ZONES) : c.includes('default-zone') ? pick(['public', '']) : c.includes('query') ? pick(['yes', 'yes', 'no']) : c.includes('list-ports') ? pick(PORTS) : '' });
    }
  }
}
const DEVICES = () => many(int(0, 5), (k) => `I: Bus=0003\nN: Name="x"\nH: Handlers=${pick(['sysrq kbd event' + k + ' leds', 'mouse0 event' + k, 'kbd event' + k, 'js0', 'event' + k + ' mouse1 kbd', 'kbd'])} ${pick(['', '\r'])}\nB: PROP=0\nB: EV=${pick(['120013', '17', '3', '100013', 'zz', '120013 '])}`).join(pick(['\n\n', '\n \n', '\n\n\n']));
const put = (p, text, mode = 0o644) => { const f = root + p; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.rmSync(f, { force: true }); fs.writeFileSync(f, text); fs.chmodSync(f, mode); };
async function access() {
  for (const d of ['dev', 'etc', 'proc', 'run', 'usr', 'bin']) fs.rmSync(path.join(root, d), { recursive: true, force: true });
  const input = pick([process.getgid(), process.getgid(), 4242]), dev = many(6, (k) => k).filter(() => yes(0.8)), mode = () => pick([0o660, 0o600, 0o620, 0o000]);
  for (const d of ['etc', 'dev/input', 'proc', 'bin']) fs.mkdirSync(path.join(root, d), { recursive: true });
  put('/etc/group', pick(['root:x:0:\n', '']) + (yes(0.9) ? `input:x:${input}:me\n` : 'video:x:4:\n'));
  if (yes(0.9)) put('/dev/uinput', '', mode());
  for (const k of dev) put('/dev/input/event' + k, '', mode());
  if (yes(0.85)) put('/proc/bus/input/devices', DEVICES());
  if (yes()) put('/proc/version', pick(['Linux 6 Microsoft', 'Linux 6']));
  if (yes(0.1)) put('/etc/NIXOS', '');
  for (const [k, n] of ['macshare-linuxhelper', 'macshare-linuxhelper-multi'].entries()) {
    if (yes(0.9)) put('/bin/' + n, 'helper ' + k, 0o755); else if (!k && yes()) put('/bin/' + n, 'other');
    if (yes(0.7) && fs.existsSync(root + '/bin/' + n)) put(`/usr/local/libexec/twindesk/${UID}/${n}`, pick(['helper ' + k, 'helper ' + k, 'older']), pick([0o2510, 0o2510, 0o2550, 0o550]) | 0o400);
    if (yes(0.2)) put('/usr/local/libexec/twindesk/' + n, 'old', 0o2555);
    if (yes(0.2)) put('/run/wrappers/bin/' + n.replace('macshare', 'twindesk'), 'x', 0o2555);
  }
  await ask('env', { XDG_SESSION_TYPE: pick(['wayland', 'wayland', 'wayland', 'x11', 'tty', null]), WAYLAND_DISPLAY: pick(['wayland-0', null]), DISPLAY: pick([':0', null]), XDG_CURRENT_DESKTOP: pick(['KDE', null]) });
  await ask('access');
  await ask('input', pick(['fix', 'fix', 'leave', 'remove']));
  for (const id of [...w.asked.keys()]) await ask('answer', id, '', { code: pick([0, 0, 126, 1]), out: '', err: pick(ERR) });
}
(async () => {
  for (let k = 0; k < 4000; k++) await ask('interpret', payload());
  for (const z of ZONES) await ask('zones', z);
  for (const l of PORTS) for (const p of [47800, 47801, 80, 1025]) for (const x of ['tcp', 'udp']) await ask('covers', l, p, x);
  for (const s of ['plain', '', 'with space', 'a"b', 'C:\\x\\', 'C:\\my x\\', 'a\\"b', 'tab\tx', 'nb\u00a0x', '\\\\"', 'é']) { await ask('quote', s); await ask('argv', { A: s, B: true, C: false, D: null, E: 5, F: s }); }
  for (const m of ['net::ERR_NAME_NOT_RESOLVED', 'net::ERR_CONNECTION_RESET', 'getaddrinfo ENOTFOUND x', 'This operation was aborted', 'other', 'net::ERR_SSL_' + 'X'.repeat(99), 'net::ERR_X timeout']) await ask('reason', m);
  for (const on of [true, false]) for (const admin of [true, false]) for (const n of ['vdd-install', 'vigem-install', 'firewall-fix', 'sshd-setup', 'vcam-install', 'x']) await ask('refuse', on, admin, n);
  for (const s of [['/A&B/<x>', '--hidden'], ['/x']]) await ask('plist', s);
  const home = root + '/home', SELF = ['/opt/TwinDesk/twindesk', '/home/me/My Apps/it\'s "x"/T`w$i\\n%.AppImage', '/opt/ü/t', '/Applications/TwinDesk.app/Contents/MacOS/TwinDesk', '/Volumes/TwinDesk/t', '/private/AppTranslocation/x/t'];
  await ask('env', { HOME: home, XDG_CONFIG_HOME: home + '/.config', APPIMAGE: null, TWINDESK_BIN: null });
  lines.push(JSON.stringify(['env', { HOME: home + '2', XDG_CONFIG_HOME: home + '2/.config' }])), want.push(null); // its own: both write there
  for (const s of SELF) await ask('entry', s);
  for (let k = 0; k < 200; k++) {
    if (yes(0.1)) await ask('env', { APPIMAGE: pick([null, '/home/me/T w.AppImage']), TWINDESK_BIN: pick([null, null, '/nix/t']) });
    await ask('start', pick(['on', 'off', 'refresh', 'see', 'on']), pick(SELF), yes());
  }
  fs.mkdirSync(root + '/etc', { recursive: true });
  for (let k = 0; k < count; k++) await wall();
  const same = (a) => JSON.parse(JSON.stringify(a).replace(/twindesk-fix-\w+/g, 'twindesk-fix-X'));
  const check = () => T.compare(path.resolve(process.argv[2]), lines, want, same);
  if (LINUX) {
    process.env.TMPDIR = root;
    lines.push(JSON.stringify(['env', { TMPDIR: root }])), want.push(null);
    for (let k = 0; k < 400; k++) await ask('kinds', DEVICES());
  }
  // What is on the disk counts here, so the program is asked while it's as it was.
  const cp = require('child_process'), p = cp.spawn(path.resolve(process.argv[2]), [root], { stdio: ['pipe', 'pipe', 'inherit'] }), rl = require('readline').createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  check();
  const from = lines.length;
  const beside = async () => { for (let n = beside.n; n < lines.length; n++) { p.stdin.write(lines[n] + '\n'); const g = same(JSON.parse((await rl.next()).value)), b = same(want[n]); try { assert.deepStrictEqual(g, b); } catch (e) { console.error(`FAIL seed ${seed}, line ${n}\n${lines.slice(Math.max(from, n - 6), n + 1).join('\n')}\n${e.message.slice(0, 3000)}`); process.exit(1); } } beside.n = lines.length; };
  beside.n = from;
  main = null;
  if (LINUX) for (let k = 0; k < count; k++) {
    await access();
    await beside();
  }
  p.stdin.end();
  if (LINUX) { // the pad's driver, with a program that keeps what it's given
    const pad = root + '/pad';
    fs.writeFileSync(pad, '#!/bin/sh\necho "$@" > "$0.args"; cat > "$0.got"; echo over > "$0.over"\n', { mode: 0o755 });
    const out = cp.execFileSync(path.resolve(process.argv[2]), ['feed', pad], { encoding: 'utf8' }), { motionBytes } = require(ROOT + '/shared/phone-remote.js');
    assert.deepStrictEqual(JSON.parse(out), ['{"supported":true,"installed":true}The password prompt was closed', false]);
    assert.strictEqual(fs.readFileSync(pad + '.args', 'utf8'), 'ds4 motion\n');
    assert(fs.readFileSync(pad + '.got').equals(Buffer.concat([motionBytes({ b: 1 }), motionBytes({})])));
    assert.strictEqual(fs.readFileSync(pad + '.over', 'utf8'), 'over\n');
  }
  console.log(`system bits: ${lines.length} answers the same (seed ${seed}); ${Object.entries(seen).map(([k, n]) => n + ' ' + k).join(', ')}`);
})();
