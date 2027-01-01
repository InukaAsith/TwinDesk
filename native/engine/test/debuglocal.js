// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// debuglocal.cpp against shared/debuglocal.js, each asked the same, with stand-ins for the system's programs that say anything, fail,
// are missing or never end: what's answered, and what's left of an update that was sent. node debuglocal.js <program> [steps] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const [bin, steps = '300', seed = '1'] = process.argv.slice(2);
const print = console.log.bind(console);
console.log = () => {};
let s = Number(seed) | 0;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const n = (k) => Math.floor(r() * k), chance = (p) => r() < p, pick = (l) => l[n(l.length)];

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'debuglocal-'));
const at = (...p) => path.join(top, ...p);
for (const d of ['say', 'all', 'root/var/log', 'js', 'cpp', 'logs']) fs.mkdirSync(at(d), { recursive: true });
const TOOLS = ['ip', 'nmcli', 'ethtool', 'iw', 'journalctl', 'ping', 'ss', 'firewall-cmd', 'ufw', 'ps', 'systemctl', 'rc-service', 'ifconfig', 'networksetup', 'pmset', 'lsof', 'ipconfig', 'netsh', 'netstat', 'tasklist', 'spectacle', 'grim', 'gnome-screenshot'];
fs.writeFileSync(at('tool'), `#!/bin/sh
D='${at('say')}'; n=\${0##*/}
case $n in spectacle|grim|gnome-screenshot) for f; do :; done; [ -f $D/picture ] && /bin/cp $D/picture "$f";; esac
[ -f $D/$n.out ] && /bin/cat $D/$n.out
[ -f $D/$n.err ] && /bin/cat $D/$n.err >&2
[ -f $D/$n.end ] && kill -9 $$
exit $(/bin/cat $D/$n.code 2>/dev/null || echo 0)
`, { mode: 0o755 });

// Its log files are looked for in /var/log: here, in ours.
const mine = (f) => (typeof f === 'string' && f.startsWith('/var/log/') ? at('root', f) : f);
for (const k of ['accessSync', 'statSync', 'openSync']) { const was = fs[k]; fs[k] = (f, ...a) => was(mine(f), ...a); }
const { DebugLocal } = require('../../../shared/debuglocal.js');

const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let rest = '', over = false;
const lines = [], wakes = [];
child.stdin.on('error', () => {});
child.stdout.setEncoding('utf8').on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) { const w = wakes.shift(); if (w) w(x); else lines.push(x); } });
child.on('close', (c, sig) => { fs.rmSync(top, { recursive: true, force: true }); if (over && !c) return; print(`FAIL debuglocal: the program ended: ${c} ${sig} (seed ${seed})`); process.exit(1); });
const line = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((w) => wakes.push(w)));

const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
const plain = (v) => JSON.stringify(sorted(v)).replace(/connected in \d+ ms/g, 'connected in N ms').replace(/time[=<][\d.]+ ?ms/g, 'time=N ms').replace(/(round-trip|rtt) [^"\\]*/g, 'round-trip N').replace(/twindesk-shot-\d+-\d+/g, 'twindesk-shot-N')
  .replace(/\\n *\d+ +\d+ \S+ +[\d:-]+ +\d+ [^"\\]*-test[^"\\]*/g, ''); // the other tests' programs, which come and go
const made = (b) => { let t = ''; for (let k = 0; t.length < b.n; k++) t += crypto.createHash('sha256').update(b.of + k).digest('hex'); return Buffer.from(t.slice(0, b.n)); };
let env, L, said, kind, install, PATH, count = 0, su, last;
const tree = (d) => { try { return fs.readdirSync(path.join(d, 'mesh-update')).sort().map((f) => { const b = fs.readFileSync(path.join(d, 'mesh-update', f)); return `${f} ${b.length} ${crypto.createHash('sha256').update(b).digest('hex')}`; }).join('\n'); } catch (_) { return ''; } };
async function same(m, fn) {
  count++, last = m, said = [];
  child.stdin.write(JSON.stringify({ ...m, kind, install, path: PATH }) + '\n');
  const theirs = line();
  let asked = 'c++';
  const stuck = setTimeout(() => { // neither takes this long: who, and where
    print(`FAIL debuglocal: no answer in 90 s from ${asked}, seed ${seed}, step ${count}: ${JSON.stringify(m).slice(0, 600)}`);
    print(cp.spawnSync('/bin/ps', ['-axo', 'pid,ppid,stat,etime,command'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => !/\]$/.test(l)).slice(-60).join('\n'));
    if (process.platform === 'darwin') print(cp.spawnSync('/usr/bin/sample', [String(child.pid), '1', '-mayDie'], { encoding: 'utf8' }).stdout.slice(0, 20000));
    child.kill('SIGKILL'), process.exit(1);
  }, 90000);
  const soon = (s) => s.replace(/"uptime":\d+/g, (x) => (Number(x.slice(9)) < 5 ? '"uptime":0' : x)); // asked one after the other: a second may pass between
  const W = soon(plain(JSON.parse(JSON.stringify(await (asked = 'js', fn()))))), H = (asked = 'c++', soon(plain(JSON.parse(await theirs))));
  clearTimeout(stuck);
  const fail = (a, b) => { let k = 0; while (a[k] === b[k] && k < a.length) k++; print(`FAIL debuglocal (${env && env.platform}), seed ${seed}, step ${count}: ${JSON.stringify(m).slice(0, 600)}\n js  ${a.slice(Math.max(0, k - 200), k + 300)}\n cpp ${b.slice(Math.max(0, k - 200), k + 300)}`); process.exit(1); };
  // How long it has run, in whole seconds: one may be over the half already.
  const secs = (s) => [...s.matchAll(/"uptime":(\d+)/g)].map((x) => +x[1]), bare = (s) => s.replace(/"uptime":\d+/g, '"uptime":0'), w = secs(W), h = secs(H);
  if (bare(W) !== bare(H) || w.some((x, k) => Math.abs(x - h[k]) > 2)) fail(W, H);
  const a = tree(at('js')), b = tree(at('cpp'));
  if (a !== b) fail(a, b);
}
const answer = async (p) => { try { const v = await p; const b = v && v.bin; return { data: b ? v.data : v, bin: b && b.length ? crypto.createHash('sha256').update(b).digest('hex') : '', said }; } catch (e) { return { error: e.message, said }; } };
const act = (op, args, b) => same({ op, args, bin: b }, () => answer(op === 'put' ? L.put(args, b ? made(b) : Buffer.alloc(0)) : L[op](args)));

const two = (k) => String(k).padStart(2, '0');
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
function when() { // well away from any whole hour asked for
  const h = pick([0.5, 1.5, 2.5, 5.5, 30.5, 40.5, 60.5, 24 * 200, -0.5, -48]);
  return new Date(Date.now() - h * 3600000);
}
function output(name) {
  const l = [];
  for (let k = pick([0, 1, 3, 12]); k--;) {
    const d = when(), z = pick(['+0000', '+0530', '-0800']), off = (z[0] === '-' ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3)));
    const u = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19).replace('T', ' ');
    l.push(pick([
      `${u} ${z} ${pick(['Sleep', 'Wake', 'DarkWake', 'Wake Requests', 'Assertions'])}  \tEntering Sleep state`, '2026-13-45 99:99:99 +0000 Sleep  odd', 'Sleep', '$ something', '',
      `tcp ESTAB 0 0 users:(("${pick(['TwinDesk', 'electron', 'sshd'])}",pid=${n(99)}))`, `  TCP  0.0.0.0:47800  LISTENING  ${pick([env.pid, env.ppid, 99, `${env.pid}0`])}${pick(['', ' ', '\r'])}`,
      `1 0 me 01:00 999 /opt/${pick(['twindesk', 'macshare', 'x'])} --hidden`, 'Configuraci\u00f3n   ', 'plain text\t ',
    ]));
  }
  return Buffer.concat([Buffer.from(l.join('\n') + pick(['', '\n', '\n\n  '])), chance(0.05) ? Buffer.from([0xa2, 0xff, 10]) : Buffer.alloc(0), chance(0.01) ? Buffer.alloc(pick([1024 * 1024 + 5, 2.5 * 1024 * 1024]), 'x') : Buffer.alloc(0)]);
}
function programs() {
  for (const f of fs.readdirSync(at('say'))) fs.unlinkSync(at('say', f));
  for (const t of TOOLS) {
    if (chance(0.9)) fs.writeFileSync(at('say', `${t}.out`), output(t));
    if (chance(0.15)) fs.writeFileSync(at('say', `${t}.err`), pick(['Error: it can’t\n', 'warning']));
    if (chance(0.2)) fs.writeFileSync(at('say', `${t}.code`), String(pick([1, 3, 127])));
    if (chance(0.04)) fs.writeFileSync(at('say', `${t}.end`), '');
  }
  if (chance(0.7)) fs.writeFileSync(at('say/picture'), made({ n: 1 + n(9000), of: 'p' + count }));
  const d = at(`path${count}`); // which of them there are
  fs.mkdirSync(d);
  for (const t of TOOLS) if (chance(0.8)) fs.symlinkSync(at('tool'), path.join(d, t));
  PATH = [d, '/nowhere', '', '/usr/bin-none'].join(':');
  process.env.PATH = PATH;
  for (const f of ['syslog', 'messages']) {
    fs.rmSync(at('root/var/log', f), { force: true });
    if (chance(0.6)) {
      const l = [];
      for (let k = n(40); k--;) {
        const d = when(), what = pick(['NetworkManager[1]: wlan0 up', 'kernel: docker0: link is up', 'kernel: veth12ab: carrier lost', 'systemd: PM: suspend entry', 'cron: nothing', 'kernel: eth0: Link is down', 'x twindesk y', 'é wpa_supplicant ü']);
        l.push(pick([`${d.toISOString()} pc ${what}`, `${d.toISOString().replace('Z', '000+00:00')} pc ${what}`, `${MON[d.getMonth()]} ${String(d.getDate()).padStart(2)} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())} pc ${what}`, 'kernel: eth0: Link is down', `Foo 99 aa:bb:cc pc ${what}`]));
      }
      if (chance(0.05)) l.unshift(...Array(2500).fill('kernel: eth1: link up'));
      fs.writeFileSync(at('root/var/log', f), l.join('\n') + pick(['', '\n']));
    }
  }
}
// Ours writes its log on a thread of its own, into the folder both look at: until it stands still.
async function written() {
  const size = () => { try { return fs.statSync(at('logs', 'TwinDesk.log')).size; } catch (_) { return -1; } };
  for (let was = size(), still = Date.now(), end = still + 5000; Date.now() - still < 100 && Date.now() < end;) { await new Promise((r) => setTimeout(r, 10)); if (size() !== was) was = size(), still = Date.now(); }
}
let port, shut;
async function begin() {
  for (const d of ['js', 'cpp']) fs.rmSync(at(d), { recursive: true, force: true }), fs.mkdirSync(at(d));
  const platform = pick(['linux', 'linux', 'darwin', 'win32']);
  env = {
    platform, data: at('cpp'), root: at('root'), logs: at('logs'), pid: String(process.pid), ppid: String(process.ppid), wayland: platform === 'linux', edition: pick(['fullkvm', 'standard']), self: chance(0.8),
    fullkvm: chance(0.6) ? (chance(0.2) ? { error: 'no service' } : { on: true, list: [1, { a: 'é' }], none: null, empty: {} }) : null, updates: pick([null, {}, { auto: false, install: true }]),
    peers: [{ id: 'aa', name: 'Mäc', address: `127.0.0.1:${port}`, port }, { id: 'bb', name: 'PC', address: '127.0.0.1', port: shut }, { id: 'cc', name: 'None', address: '', port: 1 }],
  };
  process.env.WAYLAND_DISPLAY = env.wayland ? 'x' : '';
  su = { quitMs: 300, check: async () => kind, fits: (d) => d.name.endsWith({ win: '.exe', mac: '.dmg', deb: '.deb' }[kind] || '.AppImage'), install: async (f) => { said.push(['install', path.basename(f), su.quitMs]); if (install) throw new Error(install); } };
  kind = 'appimage', install = '';
  L = new DebugLocal({
    platform, app: { getPath: () => at('js'), getVersion: () => '3.2.1' }, applog: { dir: () => at('logs'), verbose: (tags, until) => ({ tags, until }), verboseState: () => null }, name: () => 'me', edition: () => env.edition,
    saveVerbose: (v) => said.push(['verbose', v.tags]), peers: () => env.peers, fullkvm: env.fullkvm ? { state: async () => { if (env.fullkvm.error) throw new Error(env.fullkvm.error); return env.fullkvm; } } : null, ps: null,
    selfUpdate: () => (env.self ? su : null), updatesCfg: () => env.updates,
  });
  L.part('one', async () => ({ a: 1 }));
  await same({ op: 'begin', args: env }, async () => true);
}
const NAMES = ['TwinDesk-3.3.0.AppImage', 'TwinDesk-FullKVM-3.3.0.AppImage', 'TwinDesk Full-KVM 1.exe', 'TwinDesk-1.dmg', 'twindesk_1.deb'];
async function sent() { // an update from another device, as debug-start.js sends it
  const P = pick([1000, 4096]), size = 1 + n(P * 9), name = pick([...NAMES, '../x/' + NAMES[0]]), body = { n: size, of: 'b' + count }, whole = made(body), sha256 = crypto.createHash('sha256').update(whole).digest('hex');
  const bad = chance(0.15), offs = [];
  for (let a = 0; a < size; a += P) offs.push(a);
  const piece = (a) => ({ n: Math.min(P, size - a), of: `${body.of}/${a}` });
  const real = crypto.createHash('sha256').update(Buffer.concat(offs.map((a) => made(piece(a))))).digest('hex');
  const args = (a) => ({ name, size, sha256: bad ? sha256 : chance(0.1) ? real.toUpperCase() : real, at: a });
  const one = (a) => act('put', args(a), piece(a));
  const may = (op, x) => same({ op: 'granted', args: { op, args: x } }, async () => L.granted(op, x));
  if (chance(0.1)) await one(offs[offs.length - 1]); // the first one never came
  await one(0);
  await may('put', args(0)), await may('put', { name: 'other.exe', sha256: real }), await may('put', { ...args(0), sha256: 'a'.repeat(64) });
  const mid = offs.slice(1, -1);
  for (let k = 0; k < mid.length; k += 3) {
    const l = mid.slice(k, k + 3).map((a) => ({ args: args(a), bin: piece(a) }));
    if (chance(0.2)) l.push(l[0]);
    await same({ op: 'puts', args: l }, () => Promise.all(l.map((x) => L.put(x.args, made(x.bin)).then((v) => v.done, (e) => e.message))));
  }
  if (offs.length > 1 && chance(0.9)) await one(offs[offs.length - 1]);
  await may('update', { name }), await may('update', { name: 'other' }), await may('put', args(0));
  for (let k = 1 + n(3); k--;) {
    kind = pick(['appimage', 'appimage', 'win', 'mac', 'deb', '']), install = chance(0.1) ? 'it broke' : '';
    await act('update', { name: pick([name, name, name, 'none.exe', '', undefined]), force: pick([true, false, undefined]) });
  }
}

const print1 = (k) => pick([undefined, k]);
(async () => {
  const srv = net.createServer((c) => c.destroy()), other = net.createServer();
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)), await new Promise((ok) => other.listen(0, '127.0.0.1', ok));
  port = srv.address().port, shut = other.address().port;
  await new Promise((ok) => other.close(ok));
  for (const f of ['crash.log', 'link-stats.1.log']) fs.writeFileSync(at('logs', f), made({ n: 5000, of: f }));
  while (count < Number(steps)) {
    await begin();
    for (let q = 25; q--;) {
      if (chance(0.5)) programs();
      const c = r();
      if (c < 0.62) await act('diag', { name: pick(['network', 'adapter-power', 'events', 'events', 'reach', 'reach', 'sockets', 'firewall', 'processes', 'fullkvm', 'odd', undefined]), peer: pick(['aa', 'bb', 'cc', 'Mäc', 'zz', undefined]), hours: pick([undefined, 0, 1, 2, '4', 24, 47, 1000, -3, 'x', null]) });
      else if (c < 0.7 && env.platform !== 'win32') await act('run', { cmd: pick(['echo hi', 'echo é; echo "$((1+2))" >&2; exit 4', 'exit 3', 'kill -9 $$', 'printf "\\377\\n"', '', '  ', 5, undefined, 'nothing-like-this', 'printf \'\\357\\273\\277bom\'']), timeout: pick([undefined, 5, '7', -4, 999]) });
      else if (c < 0.71 && env.platform !== 'win32') await act('run', { cmd: pick(['echo first; /bin/sleep 8', '/bin/sleep 8', '/usr/bin/yes', '/usr/bin/head -c 1500000 /dev/zero | /usr/bin/tr "\\0" "ü"']), timeout: 1 });
      else if (c < 0.77 && env.wayland) await act('shot', print1({ display: 1 }));
      else if (c < 0.8) await same({ op: 'hello' }, async () => { const h = await L.hello(); return { data: h, bin: '', said }; });
      else if (c < 0.83) await act('restart', { what: pick(['service', undefined, 'App']) });
      else if (c < 0.86) await written(), await same({ op: 'files' }, async () => ({ data: (await L.files()).map(({ name, size }) => ({ name, size })), bin: '', said }));
      else if (c < 0.9) await (async () => { const a = { file: pick(['crash.log', 'link-stats.1.log', '../js', 'service', 'crash.1.log2']), from: pick([0, 4000, 9999]), len: pick([1, 100, 3000]) }; await same({ op: 'read', args: a }, () => answer(/log$/.test(a.file) ? Promise.resolve({ bin: fs.readFileSync(at('logs', a.file)).subarray(a.from, a.from + a.len) }) : L.read(a.file, a.from, a.len)).then((v) => (v.bin === '' && !v.error ? { data: null, bin: '', said } : v.error ? v : { ...v, data: null }))); })();
      else if (c < 0.93) await act('put', { name: pick(['x.exe', 'x.sh', 'a/b.dmg', 'ü.deb', 'x.exe.', 'X.EXE', undefined]), size: pick([10, 0, -1, 1.5, '10', 2 ** 31, 'x', undefined]), sha256: pick(['a'.repeat(64), 'zz', undefined]), at: pick([0, 5, -1, 0.5, 9, undefined]) }, { n: pick([1, 5, 6]), of: 'x' });
      else await sent();
    }
  }
  over = true, srv.close();
  child.stdin.end();
  print(`debuglocal: ok, ${count} steps (seed ${seed})`);
})().catch((e) => { print('FAIL debuglocal', JSON.stringify(last), e); process.exit(1); });
